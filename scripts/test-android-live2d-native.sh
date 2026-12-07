#!/usr/bin/env bash
# Developer-only real-device acceptance run for the Android Cubism OpenGL ES backend.
#   MLC_LIVE2D_SDK_ROOT=<sdk> MLC_LIVE2D_SDK_LICENSE_ACCEPTED=1 npm run test:android-live2d-native
#   npm run test:android-live2d-native -- --no-sdk
# Requires exactly one adb device. The Haru sample is pushed from the licensed SDK checkout for the
# run and removed on exit; it is never copied into the repository.
set -euo pipefail

cd "$(dirname "$0")/.."
source scripts/rn-env.sh

app="com.mobilelivecaster"
instrumentation="com.mobilelivecaster.test/androidx.test.runner.AndroidJUnitRunner"
package_name="live2d-package-haru-00000000-0000-4000-8000-000000000001"
fixture_cache_dir="cache/live2d-device-test"
work_cache_dir="cache/live2d-device-test-work"
stage="/data/local/tmp/live2d-device-test-stage"
device_class="com.mobilelivecaster.streaming.CubismNativeLive2DDeviceTest"
no_sdk_class="com.mobilelivecaster.streaming.CubismNativeLive2DNoSdkDeviceTest"
device_test_count=15
no_sdk_test_count=2

mode="sdk"
for argument in "$@"; do
  case "$argument" in
    --no-sdk) mode="no-sdk" ;;
    *) echo "Unknown argument: $argument (supported: --no-sdk)" >&2; exit 2 ;;
  esac
done

fail() { echo "test-android-live2d-native failed: $*" >&2; exit 1; }

serial=""
log="$(mktemp -t live2d-native-instrument.XXXXXX)"

cleanup() {
  local result=$?
  trap - EXIT INT TERM
  set +e
  if [[ -n "$serial" ]]; then
    adb -s "$serial" shell "run-as $app rm -rf $fixture_cache_dir $work_cache_dir" >/dev/null 2>&1
    adb -s "$serial" shell "rm -rf $stage" >/dev/null 2>&1
  fi
  if (( result != 0 )) && [[ -s "$log" ]]; then
    echo "--- instrumentation output (tail) ---" >&2
    tail -n 60 "$log" >&2
  fi
  rm -f "$log"
  exit "$result"
}
trap cleanup EXIT INT TERM

command -v adb >/dev/null 2>&1 || fail "adb is not on PATH"
devices=()
while IFS= read -r line; do
  [[ -n "$line" ]] && devices+=("$line")
done < <(adb devices | awk 'NR > 1 && $2 == "device" { print $1 }')
(( ${#devices[@]} == 1 )) || fail "exactly one adb device is required, found ${#devices[@]}"
serial="${devices[0]}"
export ANDROID_SERIAL="$serial"

if [[ "$mode" == "sdk" ]]; then
  [[ -n "${MLC_LIVE2D_SDK_ROOT:-}" ]] || fail "MLC_LIVE2D_SDK_ROOT is required"
  [[ "${MLC_LIVE2D_SDK_LICENSE_ACCEPTED:-}" == "1" ]] || fail "MLC_LIVE2D_SDK_LICENSE_ACCEPTED=1 is required"
  haru="$MLC_LIVE2D_SDK_ROOT/Samples/Resources/Haru"
  [[ -f "$haru/Haru.model3.json" ]] || fail "Haru fixture is missing: $haru"
  export MLC_LIVE2D_NATIVE_REQUIRED=1
  test_class="$device_class"
  expected="$device_test_count"
else
  unset MLC_LIVE2D_NATIVE_REQUIRED MLC_LIVE2D_SDK_ROOT MLC_LIVE2D_SDK_LICENSE_ACCEPTED
  test_class="$no_sdk_class"
  expected="$no_sdk_test_count"
fi

(cd android && ./gradlew :app:installDebug :app:installDebugAndroidTest) ||
  fail "gradle install failed"

if [[ "$mode" == "sdk" ]]; then
  adb shell "rm -rf $stage && mkdir -p $stage" || fail "cannot prepare $stage"
  adb push "$haru" "$stage/Haru" >/dev/null || fail "adb push failed"
  adb shell "run-as $app sh -c 'rm -rf $fixture_cache_dir $work_cache_dir && mkdir -p $fixture_cache_dir && cp -R $stage/Haru $fixture_cache_dir/$package_name'" ||
    fail "run-as copy into the app cache failed (a debuggable build is required)"
  adb shell "run-as $app test -f $fixture_cache_dir/$package_name/Haru.model3.json" ||
    fail "fixture was not placed in the app cache"
fi

set +e
adb shell am instrument -w -r -e class "$test_class" "$instrumentation" 2>&1 | tee "$log"
instrument_status=${PIPESTATUS[0]}
set -e
(( instrument_status == 0 )) || fail "am instrument exited with $instrument_status"

ok_line="$(grep -E '^OK \([0-9]+ tests?\)' "$log" | tail -n 1 || true)"
[[ -n "$ok_line" ]] || fail "no 'OK (n tests)' line in the instrumentation output"
actual="$(sed -E 's/^OK \(([0-9]+) tests?\).*/\1/' <<<"$ok_line")"
[[ "$actual" == "$expected" ]] || fail "expected OK ($expected tests) but got: $ok_line"

if grep -Eq '^INSTRUMENTATION_STATUS_CODE: (-2|-3|-4)$' "$log"; then
  fail "instrumentation reported failed, ignored or assumption-skipped tests"
fi
grep -Eq '^INSTRUMENTATION_CODE: -1$' "$log" || fail "instrumentation did not finish with RESULT_OK"

echo "PASS: $test_class OK ($actual tests), 0 skipped"
