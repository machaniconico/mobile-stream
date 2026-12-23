import { describe, expect, it, vi } from "vitest";
import { applyCustomQualitySettings, createDefaultStudioProfile, type StudioProfile } from "../domain/profiles";
import { createDefaultScene } from "../domain/scene";
import { initialStreamState } from "../domain/streamState";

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
const LEGACY7 = ["id", "name", "width", "height", "fps", "videoBitrateKbps", "audioBitrateKbps"];
const ADV = {
  keyframeIntervalSec: 4,
  videoProfile: "high",
  bitrateMode: "vbr",
  audioSampleRateHz: 48000,
  audioChannels: 1
} as const;

const snapshotOf = (platform: PlatformName) => ({
  platform,
  snapshotSequence: 1,
  state: { ...initialStreamState, status: "preparing" as const },
  health: initialStreamState.health,
  nativeRuntime: null
});

const installNative = (platform: PlatformName) => {
  for (const key of Object.keys(native.modules)) {
    delete native.modules[key];
  }
  native.platform.OS = platform;
  const module = {
    prepare: vi.fn(async (..._args: unknown[]) => snapshotOf(platform)),
    updateQuality: vi.fn(async (..._args: unknown[]) => snapshotOf(platform)),
    getSnapshot: vi.fn(async () => snapshotOf(platform)),
    inspectEncoder: vi.fn(async (..._args: unknown[]) => ({})),
    addListener: vi.fn(),
    removeListeners: vi.fn()
  };
  native.modules.LiveCasterNative = module;
  return module;
};

const loadCaster = async (platform: PlatformName) => {
  vi.resetModules();
  if (platform === "android") {
    const { AndroidLiveCaster } = await import("./AndroidLiveCaster");
    return new AndroidLiveCaster();
  }
  const { IOSLiveCaster } = await import("./IOSLiveCaster");
  return new IOSLiveCaster();
};

/** Quality objects sent by prepare, updateQuality and inspectEncoder, in that order. */
const sentQualities = async (platform: PlatformName, profile: StudioProfile): Promise<Array<Record<string, unknown>>> => {
  const module = installNative(platform);
  const caster = await loadCaster(platform);
  await caster.prepare(createDefaultScene(), profile, "prep-1");
  await caster.updateQuality(profile);
  await caster.inspectEncoder(profile);
  return [
    JSON.parse(String(module.prepare.mock.calls[0]?.[1])).quality,
    JSON.parse(String(module.updateQuality.mock.calls[0]?.[0])).quality,
    JSON.parse(String(module.inspectEncoder.mock.calls[0]?.[0])).quality
  ];
};

describe("quality native payload encoder settings", () => {
  it("NP-05 passes non-default encoder keys through unchanged on both platforms", async () => {
    const profile = applyCustomQualitySettings(createDefaultStudioProfile(), ADV);
    for (const platform of platforms) {
      for (const quality of await sentQualities(platform, profile)) {
        for (const [key, value] of Object.entries(ADV)) {
          expect(quality[key], `${platform} ${key}`).toBe(value);
        }
      }
    }
  });

  it("NP-06 omits default-valued encoder keys from the native payload", async () => {
    const changed = applyCustomQualitySettings(createDefaultStudioProfile(), { keyframeIntervalSec: 4 });
    const restored = applyCustomQualitySettings(changed, { keyframeIntervalSec: 2 });
    for (const platform of platforms) {
      for (const quality of await sentQualities(platform, restored)) {
        expect(Object.keys(quality).sort(), platform).toEqual([...LEGACY7].sort());
      }
    }
  });
});
