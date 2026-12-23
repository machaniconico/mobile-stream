import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultStudioProfile, normalizeCustomQualityPresets, type StudioProfile } from "../domain/profiles";

const native = vi.hoisted(() => ({ modules: {} as Record<string, unknown> }));

vi.mock("react-native", () => ({ NativeModules: native.modules }));

const installStore = (stored: string | null = null) => {
  const store = {
    saveProfile: vi.fn(async (_profileJson: string) => true),
    loadProfile: vi.fn(async () => stored),
    clearProfile: vi.fn(async () => true)
  };
  native.modules.LiveCasterSecureStore = store;
  return store;
};

// The wrapper captures NativeModules at import time, so every test loads a fresh copy.
const loadStore = async () => {
  vi.resetModules();
  return import("./secureProfileStore");
};

describe("secure profile store quality settings", () => {
  beforeEach(() => {
    delete native.modules.LiveCasterSecureStore;
  });

  it("SS-01 writes normalized presets to the secure store", async () => {
    const store = installStore();
    const { saveSecureProfile } = await loadStore();
    const presets = [
      { id: "bad", name: "  Spaced   name ", width: 99999, height: 720, fps: 30, videoBitrateKbps: 3500, audioBitrateKbps: 128 }
    ];

    await saveSecureProfile({ ...createDefaultStudioProfile(), customQualityPresets: presets } as unknown as StudioProfile);

    expect(store.saveProfile).toHaveBeenCalledTimes(1);
    const written = JSON.parse(String(store.saveProfile.mock.calls[0]?.[0]));
    expect(written.customQualityPresets).toHaveLength(1);
    expect(written.customQualityPresets).toEqual(normalizeCustomQualityPresets(presets));
  });

  it("SS-02 loads a legacy secure profile", async () => {
    const legacy = JSON.parse(JSON.stringify(createDefaultStudioProfile()));
    delete legacy.customQualityPresets;
    const store = installStore(JSON.stringify(legacy));
    const { loadSecureProfile } = await loadStore();

    const loaded = await loadSecureProfile();

    expect(loaded?.customQualityPresets).toEqual([]);
    expect(store.clearProfile).not.toHaveBeenCalled();
  });
});
