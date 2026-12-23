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
type PublisherMode = StudioProfile["androidPublisherMode"];
const MODES: PublisherMode[] = ["rootencoder", "mediacodec"];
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

const advancedProfile = (mode: PublisherMode): StudioProfile =>
  applyCustomQualitySettings({ ...createDefaultStudioProfile(), androidPublisherMode: mode }, ADV);

const inspectionPayload = async (platform: PlatformName, profile: StudioProfile): Promise<Record<string, unknown>> => {
  const module = installNative(platform);
  const caster = await loadCaster(platform);
  await caster.inspectEncoder(profile);
  return JSON.parse(String(module.inspectEncoder.mock.calls[0]?.[0]));
};

describe("encoder inspection native payload", () => {
  it("NP-07 sends the selected Android publisher mode to encoder inspection", async () => {
    for (const mode of MODES) {
      const profile = advancedProfile(mode);
      expect(profile.androidPublisherMode).toBe(mode);
      expect(await inspectionPayload("android", profile), mode).toEqual({
        quality: profile.quality,
        androidPublisherMode: mode
      });
    }
  });

  it("NP-08 keeps iOS encoder inspection free of Android-only keys", async () => {
    const profile = advancedProfile("mediacodec");
    expect(await inspectionPayload("ios", profile)).toEqual({ quality: profile.quality });
  });

  it("NP-09 inspects and prepares with the same publisher mode", async () => {
    for (const mode of MODES) {
      const profile = advancedProfile(mode);
      const module = installNative("android");
      const caster = await loadCaster("android");
      await caster.prepare(createDefaultScene(), profile, "prep-1");
      await caster.inspectEncoder(profile);
      const prepared = JSON.parse(String(module.prepare.mock.calls[0]?.[1]));
      const inspected = JSON.parse(String(module.inspectEncoder.mock.calls[0]?.[0]));
      expect(inspected.androidPublisherMode, mode).toBe(prepared.androidPublisherMode);
      expect(inspected.androidPublisherMode, mode).toBe(mode);
    }
  });
});
