#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
source scripts/rn-env.sh

avd="${E2E_ANDROID_AVD:-Medium_Phone_API_36.1}"
emulator_port="${E2E_ANDROID_EMULATOR_PORT:-5580}"
metro_port="${E2E_ANDROID_METRO_PORT:-18081}"
serial="emulator-$emulator_port"
app="com.mobilelivecaster"
artifacts="$(mkdir -p .artifacts/e2e-android && mktemp -d .artifacts/e2e-android/run.XXXXXX)"
output="$artifacts/stream.flv"
ui_path="/data/local/tmp/mobile-stream-e2e.xml"
emulator_pid=
metro_pid=
ffmpeg_pid=
logcat_pid=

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
fail() { echo "E2E failed: $*" >&2; exit 1; }

dump_ui() {
  device shell "rm -f $ui_path && uiautomator dump $ui_path" >> "$artifacts/uiautomator.log" 2>&1 &&
    device shell cat "$ui_path" > "$artifacts/uiautomator.tmp" 2>> "$artifacts/uiautomator.log" &&
    grep -q '<hierarchy' "$artifacts/uiautomator.tmp" &&
    mv "$artifacts/uiautomator.tmp" "$artifacts/uiautomator.xml"
}

cleanup() {
  local result=$?
  trap - EXIT INT TERM
  if (( result != 0 )); then
    if [[ -n "$emulator_pid" ]] && [[ "$(device get-state 2>/dev/null)" == device ]]; then
      if [[ -z "$logcat_pid" ]]; then
        device logcat -d -s ReactNativeJS AndroidRuntime MediaProjectionService ActivityTaskManager |
          awk '/com\.mobilelivecaster|ReactNativeJS|MediaProjectionService/' > "$artifacts/logcat.txt" || true
      fi
      dump_ui || true
    fi
    echo "Failure artifacts: $artifacts" >&2
  fi

  if [[ -n "$logcat_pid" ]]; then
    kill "$logcat_pid" 2>/dev/null || true
    wait "$logcat_pid" 2>/dev/null || true
  fi
  if [[ -n "$ffmpeg_pid" ]]; then
    kill "$ffmpeg_pid" 2>/dev/null || true
    wait "$ffmpeg_pid" 2>/dev/null || true
  fi
  if [[ -n "$metro_pid" ]]; then
    kill "$metro_pid" 2>/dev/null || true
    wait "$metro_pid" 2>/dev/null || true
  fi
  if [[ -n "$emulator_pid" ]]; then
    if device_with_timeout 10 emu kill >/dev/null 2>&1; then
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
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

for tool in adb emulator ffmpeg ffprobe curl lsof python3; do
  command -v "$tool" >/dev/null || fail "Missing $tool"
done
if adb devices | awk '$1 ~ /^emulator-[0-9]+$/ {found=1} END {exit !found}'; then
  fail "An Android emulator is already running"
fi
for port in "$emulator_port" "$((emulator_port + 1))" "$metro_port" 1935; do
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
( cd android && ./gradlew assembleDebug "-PreactNativeArchitectures=$abi" ) > "$artifacts/build.log" 2>&1 || {
  tail -25 "$artifacts/build.log" >&2
  fail "Gradle debug build failed"
}

echo "Booting $avd on $serial"
# Keep the Android sound device enabled and avoid opening the host microphone.
QEMU_AUDIO_DRV=none emulator -avd "$avd" -port "$emulator_port" -read-only -no-snapshot-save -no-window \
  -cores 4 -gpu host \
  > "$artifacts/emulator.log" 2>&1 &
emulator_pid=$!
deadline=$((SECONDS + 240))
until [[ "$(device shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == 1 ]]; do
  kill -0 "$emulator_pid" 2>/dev/null || fail "Emulator exited during boot"
  (( SECONDS < deadline )) || fail "Emulator boot timed out"
  sleep 2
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
device shell pm clear "$app" | grep -qx Success
device reverse tcp:8081 "tcp:$metro_port"
device shell -T "run-as $app sh -c 'mkdir -p shared_prefs && cat > shared_prefs/${app}_preferences.xml'" <<'XML'
<map><string name="debug_http_host">127.0.0.1:8081</string></map>
XML
device shell pm grant "$app" android.permission.RECORD_AUDIO
sdk="$(device shell getprop ro.build.version.sdk | tr -d '\r')"
if (( sdk >= 33 )); then
  device shell pm grant "$app" android.permission.POST_NOTIFICATIONS
fi

ffmpeg -nostdin -hide_banner -listen 1 -i rtmp://127.0.0.1:1935/live/test -c copy -t 30 "$output" \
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
adb -s "$serial" logcat --pid="$app_pid" > "$artifacts/logcat.txt" 2>&1 &
logcat_pid=$!

consent_action() {
  python3 - "$artifacts/uiautomator.xml" "$1" <<'PY'
import re
import sys
import xml.etree.ElementTree as ET

try:
    hierarchy = ET.parse(sys.argv[1])
except ET.ParseError:
    sys.exit(0)
nodes = [node.attrib for node in hierarchy.iter("node") if node.get("package") == "com.android.systemui"]
entire = {"entire screen", "share entire screen", "record entire screen"}
single = {"a single app", "single app", "share a single app", "record a single app", "share one app"}

def label(node):
    return (node.get("text") or node.get("content-desc", "")).strip().casefold()

def action(name, node):
    coords = list(map(int, re.findall(r"\d+", node.get("bounds", ""))))
    if len(coords) == 4:
        x1, y1, x2, y2 = coords
        print(name, (x1 + x2) // 2, (y1 + y2) // 2)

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
    action="$(consent_action "$selected_entire")"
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

echo "Waiting for ffmpeg to finish the 30-second capture"
deadline=$((SECONDS + 90))
while kill -0 "$ffmpeg_pid" 2>/dev/null; do
  (( SECONDS < deadline )) || fail "ffmpeg capture timed out"
  sleep 1
done
wait "$ffmpeg_pid" || fail "ffmpeg capture failed"
ffmpeg_pid=

ffprobe -v error -show_format -show_streams -show_packets \
  -show_entries format=duration:stream=index,codec_name,codec_type:packet=stream_index,pts_time,dts_time,duration_time \
  -of json "$output" > "$artifacts/ffprobe.json"

node --input-type=module - "$artifacts/ffprobe.json" <<'JS'
import { readFileSync } from "node:fs";

const probe = JSON.parse(readFileSync(process.argv[2], "utf8"));
const duration = Number(probe.format?.duration);
console.log(`ffprobe capture duration: ${duration.toFixed(3)} s`);
if (!(duration >= 15)) process.exitCode = 1;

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
echo "E2E passed. Artifacts: $artifacts"
