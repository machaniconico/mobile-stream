import { describe, expect, it, vi } from "vitest";
import {
  applyCustomQualitySettings,
  createDefaultStudioProfile,
  qualityProfiles,
  saveCustomQualityPreset,
  type StudioProfile
} from "../domain/profiles";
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

const sentPayloads = async (platform: PlatformName, profile: StudioProfile): Promise<Array<Record<string, any>>> => {
  const module = installNative(platform);
  const caster = await loadCaster(platform);
  await caster.prepare(createDefaultScene(), profile, "prep-1");
  await caster.updateQuality(profile);
  return [
    JSON.parse(String(module.prepare.mock.calls[0]?.[1])),
    JSON.parse(String(module.updateQuality.mock.calls[0]?.[0]))
  ];
};

const advancedProfile = (): StudioProfile => {
  let profile = applyCustomQualitySettings(createDefaultStudioProfile(), { keyframeIntervalSec: 4, bitrateMode: "vbr" });
  for (const name of ["One", "Two"]) {
    const result = saveCustomQualityPreset(profile, { name });
    if (!result.ok) {
      throw new Error(`Expected preset "${name}" to be saved`);
    }
    profile = result.profile;
  }
  return profile;
};

describe("quality native payload", () => {
  it("NP-01 sends the legacy seven-key quality for a default profile", async () => {
    for (const platform of platforms) {
      for (const payload of await sentPayloads(platform, createDefaultStudioProfile())) {
        expect(payload.quality, platform).toEqual(qualityProfiles[0]);
        expect(Object.keys(payload.quality).sort()).toEqual([...LEGACY7].sort());
      }
    }
  });

  it("NP-02 sends the quality object, plus the publisher mode on Android, to encoder inspection", async () => {
    for (const platform of platforms) {
      const module = installNative(platform);
      const caster = await loadCaster(platform);
      await caster.inspectEncoder(createDefaultStudioProfile());
      expect(JSON.parse(String(module.inspectEncoder.mock.calls[0]?.[0])), platform).toEqual(
        platform === "android"
          ? { quality: qualityProfiles[0], androidPublisherMode: "rootencoder" }
          : { quality: qualityProfiles[0] }
      );
    }
  });

  it("NP-03 keeps the native-required fields intact with advanced settings and presets", async () => {
    const profile = advancedProfile();
    for (const platform of platforms) {
      const baseline = await sentPayloads(platform, createDefaultStudioProfile());
      const payloads = await sentPayloads(platform, profile);
      payloads.forEach((payload, index) => {
        const { quality } = payload;
        for (const key of ["width", "height", "fps", "videoBitrateKbps", "audioBitrateKbps"] as const) {
          expect(Number.isInteger(quality[key]), `${platform} ${key}`).toBe(true);
          expect(quality[key]).toBe(profile.quality[key]);
        }
        expect(quality.width).toBeGreaterThanOrEqual(360);
        expect(quality.width).toBeLessThanOrEqual(3840);
        expect(quality.height).toBeGreaterThanOrEqual(360);
        expect(quality.height).toBeLessThanOrEqual(2160);
        expect(payload.destination).toEqual(baseline[index].destination);
        expect(payload.micEffects).toEqual(baseline[index].micEffects);
      });
    }
  });

  it("NP-04 does not rewrite the caller's profile", async () => {
    const profile = advancedProfile();
    const before = JSON.parse(JSON.stringify(profile));
    for (const platform of platforms) {
      await sentPayloads(platform, profile);
    }
    expect(JSON.parse(JSON.stringify(profile))).toEqual(before);
    expect(before.quality).toMatchObject({ keyframeIntervalSec: 4, bitrateMode: "vbr" });
    expect(before.customQualityPresets).toHaveLength(2);
  });
});
