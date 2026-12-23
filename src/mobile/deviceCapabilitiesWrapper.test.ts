import { describe, expect, it, vi } from "vitest";
import type { DeviceCapabilityReport } from "../domain/deviceQualityDiagnosis";
import { MockLiveCaster } from "../native/MockLiveCaster";

const native = vi.hoisted(() => ({ modules: {} as Record<string, unknown>, platform: { OS: "android" } as { OS: string } }));

vi.mock("react-native", () => ({
  NativeModules: native.modules,
  Platform: native.platform,
  NativeEventEmitter: class {
    addListener() {
      return { remove: () => undefined };
    }
  }
}));

type PlatformName = "android" | "ios";
const platforms: PlatformName[] = ["android", "ios"];
const GIB = 2 ** 30;

const payloadFor = (platform: PlatformName) => ({
  schemaVersion: 1,
  platform,
  sampledAt: 1_720_000_000_000,
  totalMemoryBytes: 6 * GIB,
  cpuCoreCount: 8,
  lowRamDevice: platform === "android" ? false : null,
  apiLevel: platform === "android" ? 34 : -1,
  osMajorVersion: platform === "ios" ? 18 : -1,
  lowPowerMode: false,
  thermalState: "nominal"
});

const reportFor = (platform: PlatformName): DeviceCapabilityReport => ({
  source: platform,
  sampledAt: 1_720_000_000_000,
  memoryGb: 6,
  cpuCores: 8,
  lowRamDevice: platform === "android" ? false : null,
  apiLevel: platform === "android" ? 34 : null,
  osMajorVersion: platform === "ios" ? 18 : null,
  webgl2: null,
  lowPowerMode: false,
  thermalState: "nominal"
});

const loadCaster = async (platform: PlatformName, getDeviceCapabilities?: () => Promise<unknown>) => {
  for (const key of Object.keys(native.modules)) {
    delete native.modules[key];
  }
  native.platform.OS = platform;
  native.modules.LiveCasterNative = {
    addListener: vi.fn(),
    removeListeners: vi.fn(),
    ...(getDeviceCapabilities ? { getDeviceCapabilities } : {})
  };
  vi.resetModules();
  if (platform === "android") {
    const { AndroidLiveCaster } = await import("./AndroidLiveCaster");
    return new AndroidLiveCaster();
  }
  const { IOSLiveCaster } = await import("./IOSLiveCaster");
  return new IOSLiveCaster();
};

describe("native device capability wrappers", () => {
  it("NP-01 returns a normalized Android report", async () => {
    const caster = await loadCaster("android", async () => payloadFor("android"));
    await expect(caster.getDeviceCapabilities()).resolves.toEqual(reportFor("android"));
  });

  it("NP-02 returns null for a missing method, a rejection or an invalid payload", async () => {
    for (const platform of platforms) {
      const missing = await loadCaster(platform);
      await expect(missing.getDeviceCapabilities(), `${platform} missing`).resolves.toBeNull();

      const rejecting = await loadCaster(platform, async () => {
        throw new Error("device_capabilities_failed");
      });
      await expect(rejecting.getDeviceCapabilities(), `${platform} reject`).resolves.toBeNull();

      const invalid = await loadCaster(platform, async () => ({ ...payloadFor(platform), schemaVersion: 2 }));
      await expect(invalid.getDeviceCapabilities(), `${platform} invalid`).resolves.toBeNull();
    }
  });

  it("NP-03 rejects an Android payload on iOS", async () => {
    const caster = await loadCaster("ios", async () => payloadFor("android"));
    await expect(caster.getDeviceCapabilities()).resolves.toBeNull();
  });

  it("NP-04 returns the default, injected or null report from MockLiveCaster", async () => {
    const defaults = await new MockLiveCaster().getDeviceCapabilities();
    expect(defaults).toEqual({
      source: "mock",
      sampledAt: expect.any(Number),
      memoryGb: 4,
      cpuCores: 8,
      lowRamDevice: false,
      apiLevel: null,
      osMajorVersion: null,
      webgl2: null,
      lowPowerMode: false,
      thermalState: "nominal"
    });

    const injected = reportFor("android");
    await expect(new MockLiveCaster({ deviceCapabilities: injected }).getDeviceCapabilities()).resolves.toEqual(
      injected
    );
    await expect(new MockLiveCaster({ deviceCapabilities: null }).getDeviceCapabilities()).resolves.toBeNull();
  });
});
