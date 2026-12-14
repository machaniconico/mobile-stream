#!/usr/bin/env bash
# Mirrors the RTMP transport and MediaProjection flow in e2e-android-emulator.sh.
set -euo pipefail

cd "$(dirname "$0")/.."
source scripts/rn-env.sh

fail() { echo "Live2D E2E failed: $*" >&2; exit 1; }

[[ -n "${MLC_LIVE2D_SDK_ROOT:-}" ]] || fail "MLC_LIVE2D_SDK_ROOT is required"
[[ "${MLC_LIVE2D_SDK_LICENSE_ACCEPTED:-}" == 1 ]] || fail "MLC_LIVE2D_SDK_LICENSE_ACCEPTED=1 is required"
haru="$MLC_LIVE2D_SDK_ROOT/Samples/Resources/Haru"
[[ -f "$haru/Haru.model3.json" ]] || fail "Haru fixture is missing from the SDK"
export MLC_LIVE2D_NATIVE_REQUIRED=1

avd="${E2E_ANDROID_AVD:-Medium_Phone_API_36.1}"
emulator_port="${E2E_ANDROID_EMULATOR_PORT:-5580}"
[[ "$emulator_port" =~ ^[1-9][0-9]{0,4}$ ]] && (( emulator_port < 65535 )) ||
  fail "Invalid emulator port: $emulator_port"
metro_port="${E2E_ANDROID_METRO_PORT:-18081}"
serial="emulator-$emulator_port"
app="com.mobilelivecaster"
artifacts="$(mkdir -p .artifacts/e2e-android-live2d && mktemp -d .artifacts/e2e-android-live2d/run.XXXXXX)"
avd_runtime="$PWD/$artifacts/avd"
output="$artifacts/stream.flv"
ui_path="/data/local/tmp/mobile-stream-live2d-e2e.xml"
stage="/data/local/tmp/mobile-stream-live2d-e2e-stage"
model_package="live2d-package-haru-00000000-0000-4000-8000-000000000001"
app_installed=0
stage_requested=0
reverse_active=0
proof_status=
emulator_pid=
metro_pid=
ffmpeg_pid=
logcat_pid=
emulator_lock=

device() {
  device_with_timeout 45 "$@"
}

device_with_timeout() {
  local timeout_seconds=$1
  shift
  python3 -c '
import subprocess, sys
try:
    sys.exit(subprocess.run(sys.argv[2:], timeout=int(sys.argv[1])).returncode)
except subprocess.TimeoutExpired:
    sys.exit("Timed out: " + " ".join(sys.argv[2:]))
' "$timeout_seconds" adb -s "$serial" "$@"
}

dump_ui() {
  device shell "rm -f $ui_path && uiautomator dump $ui_path" >> "$artifacts/uiautomator.log" 2>&1 &&
    device shell cat "$ui_path" > "$artifacts/uiautomator.tmp" 2>> "$artifacts/uiautomator.log" &&
    grep -q '<hierarchy' "$artifacts/uiautomator.tmp" &&
    mv "$artifacts/uiautomator.tmp" "$artifacts/uiautomator.xml"
}

owns_emulator() {
  [[ -n "$emulator_pid" ]] &&
    lsof -nP -a -p "$emulator_pid" -iTCP:"$emulator_port" -sTCP:LISTEN > /dev/null
}

stop_logcat() {
  if [[ -n "$logcat_pid" ]]; then
    kill "$logcat_pid" 2>/dev/null || true
    wait "$logcat_pid" 2>/dev/null || true
    logcat_pid=
  fi
}

cleanup() {
  local result=$?
  trap - EXIT INT TERM
  if (( result != 0 )); then
    if [[ "$app_installed" == 1 ]] && [[ "$(device get-state 2>/dev/null)" == device ]]; then
      if [[ ! -f "$artifacts/logcat.txt" ]]; then
        device logcat -d -s LiveCasterLive2DEvidence:I 'ReactNativeJS:*' 'AndroidRuntime:*' > "$artifacts/logcat.txt" || true
      fi
      dump_ui || true
    fi
    echo "Failure artifacts: $artifacts" >&2
  fi

  stop_logcat
  if [[ -n "$ffmpeg_pid" ]]; then
    kill "$ffmpeg_pid" 2>/dev/null || true
    wait "$ffmpeg_pid" 2>/dev/null || true
  fi
  if [[ -n "$metro_pid" ]]; then
    kill "$metro_pid" 2>/dev/null || true
    wait "$metro_pid" 2>/dev/null || true
  fi
  if [[ "$reverse_active" == 1 ]]; then
    device reverse --remove tcp:8081 >/dev/null 2>&1 || true
  fi
  if [[ "$stage_requested" == 1 ]] && ! device shell "rm -rf $stage" >/dev/null; then
    echo "Live2D E2E cleanup failed to remove the SDK stage from $serial" >&2
    result=1
  fi
  if [[ "$app_installed" == 1 ]]; then
    device shell "rm -f $ui_path" >/dev/null || true
    if ! device shell pm clear "$app" | grep -qx Success; then
      echo "Live2D E2E cleanup failed to clear app data on $serial" >&2
      result=1
    fi
  fi
  if [[ -n "$emulator_pid" ]]; then
    if owns_emulator && device_with_timeout 10 emu kill >/dev/null 2>&1; then
      for _ in 1 2 3 4 5; do
        kill -0 "$emulator_pid" 2>/dev/null || break
        sleep 1
      done
    fi
    kill "$emulator_pid" 2>/dev/null || true
    for _ in 1 2 3 4 5; do
      kill -0 "$emulator_pid" 2>/dev/null || break
      sleep 1
    done
    kill -KILL "$emulator_pid" 2>/dev/null || true
    wait "$emulator_pid" 2>/dev/null || true
  fi
  rm -rf -- "$avd_runtime"
  if [[ -n "$emulator_lock" ]]; then
    rmdir "$emulator_lock"
  fi
  if (( result == 0 )); then
    echo "PASS: live2d e2e $proof_status"
  fi
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

for tool in adb emulator ffmpeg ffprobe curl lsof python3; do
  command -v "$tool" >/dev/null || fail "Missing $tool"
done
lock_path="/tmp/mobilelivecaster-e2e-android-emulator-$emulator_port.lock"
mkdir "$lock_path" 2>/dev/null || fail "$serial is locked by another E2E run ($lock_path)"
emulator_lock="$lock_path"

require_free_emulator_port() {
  if adb devices | awk -v serial="$serial" '$1 == serial {found=1} END {exit !found}' ||
     lsof -nP -iTCP:"$emulator_port" -iTCP:"$((emulator_port + 1))" -sTCP:LISTEN > /dev/null; then
    fail "$serial is already in use. Another run may be booting or installing the app. Choose a free emulator port."
  fi
}

require_free_emulator_port
for port in "$metro_port" 1935; do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN > /dev/null; then
    fail "Host TCP port $port is in use"
  fi
done

avd_home="$HOME/.android/avd"
if [[ -n "${ANDROID_USER_HOME:-}" ]]; then
  avd_home="$ANDROID_USER_HOME/avd"
fi
avd_home="${ANDROID_AVD_HOME:-$avd_home}"
avd_ini="$avd_home/$avd.ini"
[[ -f "$avd_ini" ]] || fail "Missing AVD configuration: $avd_ini"
avd_source="$(sed -n 's/^path=//p' "$avd_ini")"
[[ -f "$avd_source/config.ini" ]] || fail "Missing hardware configuration for $avd"
abi="$(sed -n 's/^abi\.type *= *//p' "$avd_source/config.ini")"
[[ -n "$abi" ]] || fail "Missing ABI in $avd hardware configuration"

echo "Building $abi debug APK (log: $artifacts/build.log)"
( cd android && ./gradlew :app:assembleDebug "-PreactNativeArchitectures=$abi" -PMLC_LIVE2D_NATIVE_REQUIRED=1 ) > "$artifacts/build.log" 2>&1 || {
  tail -25 "$artifacts/build.log" >&2
  fail "Gradle debug build failed"
}

echo "Booting $avd on $serial"
# Use the AVD's hardware profile with fresh writable images for this run.
mkdir -p "$avd_runtime/$avd.avd"
cp "$avd_source/config.ini" "$avd_runtime/$avd.avd/config.ini"
printf 'path=%s\n' "$avd_runtime/$avd.avd" > "$avd_runtime/$avd.ini"
require_free_emulator_port
# Keep the Android sound device enabled and avoid opening the host microphone.
ANDROID_AVD_HOME="$avd_runtime" QEMU_AUDIO_DRV=none emulator -avd "$avd" -port "$emulator_port" -no-snapshot -no-window \
  -cores 4 -gpu host \
  > "$artifacts/emulator.log" 2>&1 &
emulator_pid=$!
deadline=$((SECONDS + 240))
until owns_emulator && [[ "$(device shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == 1 ]]; do
  kill -0 "$emulator_pid" 2>/dev/null || fail "Emulator exited during boot. Check $artifacts/emulator.log for port conflicts."
  (( SECONDS < deadline )) || fail "Emulator boot timed out on $serial"
  sleep 2
done
owns_emulator || fail "Lost ownership of $serial before app installation"

# Free app and instrumentation storage before installing this run's APK.
for package in "$app" "$app.test"; do
  if device shell pm path "$package" | grep -q '^package:'; then
    device uninstall "$package" | grep -qx Success || fail "Unable to uninstall $package"
  fi
done

# Use a dedicated Metro port and reverse device port 8081 to it. Metro serves
# a development bundle. Disable file watching for a single test invocation.
node - "$metro_port" > "$artifacts/metro.log" 2>&1 <<'JS' &
const Metro = require("metro");

async function start() {
  const config = await Metro.loadConfig({ port: Number(process.argv[2]) });
  await Metro.runServer(config, {
    host: "127.0.0.1",
    watch: false,
    unstable_extraMiddleware: [(request, response, next) => {
      if (request.url === "/status") response.end("packager-status:running");
      else next();
    }]
  });
}

start().catch((error) => { console.error(error); process.exitCode = 1; });
JS
metro_pid=$!
deadline=$((SECONDS + 60))
until [[ "$(curl -fsS --max-time 2 "http://127.0.0.1:$metro_port/status" 2>/dev/null)" == packager-status:running ]]; do
  kill -0 "$metro_pid" 2>/dev/null || fail "Metro exited before it was ready"
  (( SECONDS < deadline )) || fail "Metro startup timed out"
  sleep 1
done

device shell input keyevent KEYCODE_WAKEUP
device shell wm dismiss-keyguard
device_with_timeout 240 install -r android/app/build/outputs/apk/debug/app-debug.apk
app_installed=1
device shell pm clear "$app" | grep -qx Success || fail "Unable to clear app data"
stage_requested=1
device shell "rm -rf $stage && mkdir -p $stage"
device_with_timeout 120 push "$haru" "$stage/Haru" > "$artifacts/adb-push.log" 2>&1 ||
  fail "Unable to push the Haru fixture"
device shell "run-as $app sh -c 'mkdir -p files/scene-assets shared_prefs && cp -R $stage/Haru files/scene-assets/$model_package'"
app_data="$(device shell run-as "$app" pwd | tr -d '\r')"
model="$app_data/files/scene-assets/$model_package/Haru.model3.json"
device shell run-as "$app" test -f "$model" || fail "Haru fixture is missing from the app's scene assets"
node - "$model" <<'JS' | device shell -T "run-as $app sh -c 'cat > shared_prefs/mobile_live_caster_scene_store.xml'"
const scene = {
  version: 1,
  id: "scene-main",
  name: "Live2D E2E",
  canvas: { width: 1920, height: 1080, fps: 30 },
  sources: [
    { id: "source-screen", kind: "screen", visible: true, captureMode: "android-media-projection" },
    {
      id: "source-live2d", kind: "live2d", visible: true, modelId: "e2e-live2d",
      modelJsonUri: `file://${process.argv[2]}`, expression: "neutral", mouthOpen: 0.35,
      transform: { x: 0.62, y: 0.2, width: 0.35, height: 0.75, rotation: 0, opacity: 1 },
    },
  ],
};
const xmlText = JSON.stringify(scene).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
console.log(`<map><string name="scene_json">${xmlText}</string></map>`);
JS
device reverse tcp:8081 "tcp:$metro_port"
reverse_active=1
device shell -T "run-as $app sh -c 'mkdir -p shared_prefs && cat > shared_prefs/${app}_preferences.xml'" <<'XML'
<map><string name="debug_http_host">127.0.0.1:8081</string></map>
XML
device shell pm grant "$app" android.permission.RECORD_AUDIO
sdk="$(device shell getprop ro.build.version.sdk | tr -d '\r')"
if (( sdk >= 33 )); then
  device shell pm grant "$app" android.permission.POST_NOTIFICATIONS
fi

ffmpeg -nostdin -hide_banner -listen 1 -i rtmp://127.0.0.1:1935/live/test -c copy -t 32 "$output" \
  > "$artifacts/ffmpeg.log" 2>&1 &
ffmpeg_pid=$!
deadline=$((SECONDS + 15))
# A TCP probe would consume ffmpeg's single ingest connection.
until lsof -nP -a -p "$ffmpeg_pid" -iTCP:1935 -sTCP:LISTEN > /dev/null; do
  kill -0 "$ffmpeg_pid" 2>/dev/null || fail "ffmpeg exited before listening"
  (( SECONDS < deadline )) || fail "ffmpeg listen timed out"
  sleep 1
done

device shell am start -W -n "$app/.MainActivity" \
  --es e2e_rtmp_url rtmp://10.0.2.2:1935/live/test | tee "$artifacts/launch.log"
grep -qx 'Status: ok' "$artifacts/launch.log" || fail "Activity launch failed"
app_pid="$(device shell pidof -s "$app" | tr -d '\r')"
[[ -n "$app_pid" ]] || fail "App PID missing after launch"
adb -s "$serial" logcat --pid="$app_pid" -s LiveCasterLive2DEvidence:I 'ReactNativeJS:*' 'AndroidRuntime:*' > "$artifacts/logcat.txt" 2>&1 &
logcat_pid=$!

ui_action() {
  python3 - "$artifacts/uiautomator.xml" "$1" <<'PY'
import re
import sys
import xml.etree.ElementTree as ET

try:
    hierarchy = ET.parse(sys.argv[1])
except ET.ParseError:
    sys.exit(0)
entire = {"entire screen", "share entire screen", "record entire screen"}
single = {"a single app", "single app", "share a single app", "record a single app", "share one app"}
stop_labels = {"stop", "配信停止"}

def label(node):
    return (node.get("text") or node.get("content-desc", "")).strip().casefold()

def action(name, node):
    coords = list(map(int, re.findall(r"\d+", node.get("bounds", ""))))
    if len(coords) == 4:
        x1, y1, x2, y2 = coords
        print(name, (x1 + x2) // 2, (y1 + y2) // 2)

if sys.argv[2] == "stop":
    for node in hierarchy.iter("node"):
        if (node.get("package") == "com.mobilelivecaster"
                and node.get("enabled") == "true"
                and node.get("clickable") == "true"
                and label(node.attrib) in stop_labels):
            action("stop", node.attrib)
            break
    sys.exit(0)

nodes = [node.attrib for node in hierarchy.iter("node") if node.get("package") == "com.android.systemui"]
if sys.argv[2] == "0":
    for node in nodes:
        if label(node) in entire:
            action("entire", node)
            break
    else:
        for node in nodes:
            if label(node) in single:
                action("dropdown", node)
                break
        else:
            for node in nodes:
                if node.get("resource-id", "").endswith(":id/screen_share_mode_options"):
                    action("dropdown", node)
                    break
            else:
                for node in nodes:
                    if label(node) in {"start now", "start", "share screen"}:
                        action("start", node)
                        break
else:
    for node in nodes:
        if label(node) in {"start now", "start", "share screen"}:
            action("start", node)
            break
PY
}

echo "Waiting for MediaProjection consent"
deadline=$((SECONDS + 150))
selected_entire=0
while [[ ! -s "$output" ]]; do
  kill -0 "$metro_pid" 2>/dev/null || fail "Metro exited before the app started publishing"
  kill -0 "$ffmpeg_pid" 2>/dev/null || fail "ffmpeg exited before ingest"
  (( SECONDS < deadline )) || fail "No media after app launch and MediaProjection consent"
  if dump_ui; then
    action="$(ui_action "$selected_entire")"
    if [[ -n "$action" ]]; then
      read -r step x y <<< "$action"
      cp "$artifacts/uiautomator.xml" "$artifacts/consent-$step.xml"
      echo "MediaProjection: $step"
      device shell input tap "$x" "$y"
      case "$step" in
        entire) selected_entire=1 ;;
        start) break ;;
      esac
    fi
  fi
  sleep 1
done

echo "Waiting for ffmpeg to capture at least 30 seconds"
deadline=$((SECONDS + 90))
while kill -0 "$ffmpeg_pid" 2>/dev/null; do
  (( SECONDS < deadline )) || fail "ffmpeg capture timed out"
  sleep 1
done
wait "$ffmpeg_pid" || fail "ffmpeg capture failed"
ffmpeg_pid=

# The studio's Stop control releases the compositor and flushes pending evidence.
echo "Stopping the stream and saving the Live2D evidence snapshot"
stream_service="$app/.streaming.MediaProjectionService"
deadline=$((SECONDS + 30))
stop_requested=0
while :; do
  services="$(device shell dumpsys activity services "$stream_service")" ||
    fail "Unable to check the streaming service"
  [[ "$services" == *'ServiceRecord{'* ]] || break
  (( SECONDS < deadline )) || fail "Streaming service did not stop after capture"
  if [[ "$stop_requested" == 0 ]] && dump_ui; then
    action="$(ui_action stop)"
    if [[ -n "$action" ]]; then
      read -r step x y <<< "$action"
      device shell input tap "$x" "$y"
      stop_requested=1
    fi
  fi
  sleep 1
done
device shell am force-stop "$app" || fail "Unable to stop the app"
stop_logcat
snapshot="$artifacts/evidence-logcat.txt"
device logcat -d --pid="$app_pid" -s LiveCasterLive2DEvidence:I > "$snapshot" ||
  fail "Unable to dump the settled Live2D evidence"

ffprobe -v error -show_format -show_streams -show_packets \
  -show_entries format=duration:stream=index,codec_name,codec_type:packet=stream_index,pts_time,dts_time,duration_time \
  -of json "$output" > "$artifacts/ffprobe.json"

node --input-type=module - "$artifacts/ffprobe.json" <<'JS' || fail "RTMP capture failed the ffprobe assertions"
import { readFileSync } from "node:fs";

const probe = JSON.parse(readFileSync(process.argv[2], "utf8"));
const duration = Number(probe.format?.duration);
console.log(`ffprobe capture duration: ${duration.toFixed(3)} s`);
if (!(duration >= 30)) process.exitCode = 1;

const ranges = [];
for (const [type, codec] of [["video", "h264"], ["audio", "aac"]]) {
  const stream = probe.streams?.find((stream) => stream.codec_type === type && stream.codec_name === codec);
  const packets = (probe.packets ?? [])
    .filter((packet) => packet.stream_index === stream?.index)
    .map((packet) => ({
      time: Number(packet.pts_time ?? packet.dts_time),
      duration: Number(packet.duration_time),
    }))
    .filter((packet) => Number.isFinite(packet.time))
    .sort((first, second) => first.time - second.time);
  const times = packets.map((packet) => packet.time);
  const first = times[0];
  const last = times.at(-1);
  const span = times.length ? last - first : 0;
  const maxGap = times.reduce((gap, time, i) => i > 0 ? Math.max(gap, time - times[i - 1]) : gap, 0);
  console.log(`ffprobe ${type}: ${stream?.codec_name ?? "missing"}, ${times.length} packets, ${span.toFixed(3)} s span, ${maxGap.toFixed(3)} s max gap`);
  if (span < 10 || maxGap > 1) process.exitCode = 1;
  if (times.length) ranges.push({ first, last, packets });
}
if (ranges.length === 2) {
  const packetDuration = Math.max(...ranges.map((range) => range.last)) -
    Math.min(...ranges.map((range) => range.first));
  const overlap = Math.min(...ranges.map((range) => range.last)) -
    Math.max(...ranges.map((range) => range.first));
  if (packetDuration < 15 || overlap < 10) process.exitCode = 1;

  // Measure distinct AAC playback time inside the video timeline.
  // Missing durations contribute zero because timestamp spacing can include silence.
  const [video, audio] = ranges;
  let audioCoverage = 0;
  let coveredUntil = video.first;
  for (const { time, duration } of audio.packets) {
    if (!Number.isFinite(duration) || duration <= 0) continue;
    const start = Math.max(coveredUntil, time);
    const end = Math.min(video.last, time + duration);
    if (end <= start) continue;
    audioCoverage += end - start;
    coveredUntil = end;
  }
  console.log(`ffprobe AAC coverage during video: ${audioCoverage.toFixed(3)} s`);
  if (audioCoverage < 10) process.exitCode = 1;
}
JS
node scripts/verify-android-live2d-e2e-evidence.mjs \
  --evidence="$snapshot" --expected-sources=1 --report-json="$artifacts/evidence-report.json" ||
  fail "Live2D evidence did not satisfy the gate criteria"
proof_status="$(node -p 'require(process.argv[1]).status' "./$artifacts/evidence-report.json")"
echo "Artifacts: $artifacts"
