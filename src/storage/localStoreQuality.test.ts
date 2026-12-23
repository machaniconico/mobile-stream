import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyCustomQualitySettings,
  createDefaultStudioProfile,
  qualityProfiles,
  resolveQualityEncoderSettings,
  saveCustomQualityPreset,
  type StudioProfile
} from "../domain/profiles";
import { loadProfile, saveProfile } from "./localStore";

const profileStorageKey = "mobile-live-caster.profile";

const createMemoryStorage = (): Storage => {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => Array.from(values.keys())[index] ?? null,
    removeItem: (key: string) => {
      values.delete(key);
    },
    setItem: (key: string, value: string) => {
      values.set(key, value);
    }
  };
};

const stubStorage = (): Storage => {
  const storage = createMemoryStorage();
  vi.stubGlobal("localStorage", storage);
  return storage;
};

const save = (profile: StudioProfile, name: string): StudioProfile => {
  const result = saveCustomQualityPreset(profile, { name });
  if (!result.ok) {
    throw new Error(`Expected preset "${name}" to be saved`);
  }
  return result.profile;
};

describe("web store quality settings", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("LS-01 round-trips presets and encoder settings through the web store", () => {
    stubStorage();
    const base = applyCustomQualitySettings(createDefaultStudioProfile(), { bitrateMode: "vbr" });
    const profile = save(
      save({ ...base, destination: { ...base.destination, streamKey: "browser-profile-secret" } }, "One"),
      "Two"
    );

    saveProfile(profile);
    const loaded = loadProfile();

    expect(loaded?.customQualityPresets).toHaveLength(2);
    expect(loaded?.customQualityPresets).toEqual(profile.customQualityPresets);
    expect(resolveQualityEncoderSettings(loaded?.quality).bitrateMode).toBe("vbr");
    expect(loaded?.destination.streamKey).toBe("");
  });

  it("LS-02 loads a stored legacy profile JSON string", () => {
    const storage = stubStorage();
    const legacy = JSON.parse(JSON.stringify(createDefaultStudioProfile()));
    delete legacy.customQualityPresets;
    storage.setItem(profileStorageKey, JSON.stringify(legacy));

    const loaded = loadProfile();

    expect(loaded?.customQualityPresets).toEqual([]);
    expect(loaded?.quality).toBe(qualityProfiles[0]);
  });

  it("LS-03 recovers from corrupted new fields in storage", () => {
    const storage = stubStorage();
    const stored = JSON.parse(JSON.stringify(createDefaultStudioProfile()));
    stored.customQualityPresets = "oops";
    stored.quality.id = "quality-custom";
    stored.quality.keyframeIntervalSec = "fast";
    storage.setItem(profileStorageKey, JSON.stringify(stored));

    const loaded = loadProfile();

    expect(loaded?.customQualityPresets).toEqual([]);
    expect(loaded).not.toBeNull();
    expect("keyframeIntervalSec" in (loaded?.quality ?? {})).toBe(false);
  });
});
