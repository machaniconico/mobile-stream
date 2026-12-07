import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const file = "android/app/src/main/java/com/mobilelivecaster/streaming/LiveCasterFaceTrackerModule.kt";

describe("Android camera lifecycle integration", () => {
  it("uses a Camera2 device close callback to confirm the same run", () => {
    const source = readFileSync(file, "utf8");
    expect(/override fun onClosed\(camera: CameraDevice\)/.test(source)).toBe(true);
    expect(/owner\.deviceClosed\([^\n]*camera\)/.test(source)).toBe(true);
    expect(/owner\.stop\s*\{\s*promise\.resolve\(true\)/.test(source)).toBe(true);
  });

  it("reports camera readiness only after repeating capture is set up", () => {
    const source = readFileSync(file, "utf8");
    const repeating = source.indexOf("session.setRepeatingRequest");
    const ready = source.indexOf("owner.captureReady");
    expect(repeating).toBeGreaterThan(-1);
    expect(ready).toBeGreaterThan(repeating);
  });

  it("passes each detection back to its run and closes the acquired image on completion", () => {
    const source = readFileSync(file, "utf8");
    expect(/\.addOnCompleteListener\([\s\S]*?owner\.publish\([\s\S]*?finally\s*\{\s*image\.close\(\)/.test(source)).toBe(true);
  });

  it("routes the camera prompt independently of React Native's shared permission listener", () => {
    const activity = readFileSync("android/app/src/main/java/com/mobilelivecaster/MainActivity.kt", "utf8");
    const source = readFileSync(file, "utf8");
    expect(activity.includes("ActivityResultContracts.RequestPermission()")).toBe(true);
    expect(source.includes("requestFaceTrackingCameraPermission")).toBe(true);
    expect(source.includes("PermissionAwareActivity")).toBe(false);
  });

  it("creates a fresh React Native face payload at the polling boundary", () => {
    const source = readFileSync(file, "utf8");
    expect(source).not.toContain("val faceLandmarkAnalysis: WritableMap?");
    expect(source).toMatch(/owner\.readFrame\(\)\?\.let\s*\{\s*Arguments\.makeNativeMap\(it\.bridgeValues\(\)\)/);
  });

  it("keeps the capture admission time through ML Kit success and loss", () => {
    const source = readFileSync(file, "utf8");
    expect(source).toMatch(/val observedAt = System\.currentTimeMillis\(\)\.toDouble\(\)[\s\S]*?\.process\(input\)/);
    expect(source).toContain("faceToFrame(it, width, height, observedAt)");
    expect(source.match(/lostFrame\(observedAt\)/g)).toHaveLength(2);
    expect(source.match(/timestamp = observedAt/g)).toHaveLength(2);
  });
});
