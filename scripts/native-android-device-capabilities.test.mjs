import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";

const mainRoot = "android/app/src/main";
const MANIFEST_PATH = `${mainRoot}/AndroidManifest.xml`;
/** Commit the SPEC was written against; the permission set must stay equal to it. */
const BASE_COMMIT = "402bb80";

const source = (name) => {
  const entry = readdirSync(mainRoot, { recursive: true }).find((path) => basename(String(path)) === name);
  expect(entry, name).toBeDefined();
  return readFileSync(join(mainRoot, String(entry)), "utf8");
};

const permissions = (manifest) =>
  [...manifest.matchAll(/<uses-permission(?:-sdk-23)?\b[^>]*?android:name="([^"]+)"/g)]
    .map((match) => match[1])
    .sort();

describe("Android native device capabilities wiring", () => {
  it("AWD-01 exposes getDeviceCapabilities with a fixed failure", () => {
    const module = source("LiveCasterNativeModule.kt");
    expect(module).toMatch(/@ReactMethod\s+fun getDeviceCapabilities\(promise: Promise\)/);
    expect(module).toContain('"device_capabilities_failed"');
    expect(module + source("AndroidDeviceCapabilities.kt")).toContain('"Device capabilities could not be sampled."');
  });

  it("AWD-02 never reads device identifiers", () => {
    for (const name of ["AndroidDeviceCapabilities.kt", "LiveCasterNativeModule.kt"]) {
      const text = source(name);
      for (const forbidden of [
        "Build.MODEL",
        "Build.MANUFACTURER",
        "Build.DEVICE",
        "Build.FINGERPRINT",
        "Build.SERIAL",
        "ANDROID_ID",
        "getSerial"
      ]) {
        expect(text, `${name}: ${forbidden}`).not.toContain(forbidden);
      }
    }
  });

  it("AWD-03 extracts the thermal normalizer to a top-level internal function", () => {
    const monitor = source("DeviceResourceMonitor.kt");
    expect(monitor).toMatch(/^internal fun normalizeAndroidThermalState\(/m);
    expect(monitor).not.toContain("private fun normalizeThermalState");
  });

  it("AWD-04 keeps the manifest permission set unchanged", () => {
    const base = spawnSync("git", ["show", `${BASE_COMMIT}:${MANIFEST_PATH}`], { encoding: "utf8" });
    expect(base.status, base.stderr).toBe(0);
    const expected = permissions(base.stdout);
    expect(expected.length).toBeGreaterThan(0);
    expect(permissions(readFileSync(MANIFEST_PATH, "utf8"))).toEqual(expected);
  });
});
