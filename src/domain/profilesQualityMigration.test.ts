import { describe, expect, it } from "vitest";
import {
  applyCustomQualitySettings,
  createDefaultStudioProfile,
  normalizeStudioProfile,
  qualityProfiles,
  resolveQualityEncoderSettings,
  saveCustomQualityPreset,
  type StudioProfile
} from "./profiles";
import { sanitizeStudioProfile } from "./readiness";

const P = qualityProfiles;
const LEGACY7 = ["id", "name", "width", "height", "fps", "videoBitrateKbps", "audioBitrateKbps"];
const DEFAULTS = {
  keyframeIntervalSec: 2,
  videoProfile: "baseline",
  bitrateMode: "cbr",
  audioSampleRateHz: 44100,
  audioChannels: 2
};

const legacy = (): Partial<StudioProfile> => {
  const profile = JSON.parse(JSON.stringify(createDefaultStudioProfile())) as Partial<StudioProfile>;
  delete profile.customQualityPresets;
  return profile;
};

describe("quality settings migration", () => {
  it("MG-01 loads a legacy profile without the new fields", () => {
    const profile = normalizeStudioProfile(legacy());
    expect(profile.quality).toBe(P[0]);
    expect(profile.customQualityPresets).toEqual([]);
    expect(resolveQualityEncoderSettings(profile.quality)).toEqual(DEFAULTS);
  });

  it("MG-02 keeps a legacy custom quality byte-compatible", () => {
    const quality = {
      id: "quality-custom",
      name: "Custom 720p60 Portrait",
      width: 720,
      height: 1280,
      fps: 60 as const,
      videoBitrateKbps: 5500,
      audioBitrateKbps: 160
    };
    const profile = normalizeStudioProfile({ ...legacy(), quality });
    expect(profile.quality).toEqual(quality);
    expect(Object.keys(profile.quality).sort()).toEqual([...LEGACY7].sort());
  });

  it("MG-03 converts legacy platform and advisor ids to custom without adding keys", () => {
    for (const id of ["quality-platform-twitch", "quality-advisor-custom"]) {
      const profile = normalizeStudioProfile({ ...legacy(), quality: { ...P[0], id } });
      expect(profile.quality.id).toBe("quality-custom");
      expect(Object.keys(profile.quality)).toHaveLength(7);
    }
  });

  it("MG-04 adds only customQualityPresets to the serialized default profile", () => {
    const serialized = JSON.parse(JSON.stringify(normalizeStudioProfile(createDefaultStudioProfile())));
    expect(Object.keys(serialized).sort()).toEqual([...Object.keys(legacy()), "customQualityPresets"].sort());
    expect(serialized.quality).toEqual(P[0]);
    expect(Object.keys(serialized.quality).sort()).toEqual([...LEGACY7].sort());
  });

  it("MG-05 survives a null, array, or primitive quality", () => {
    for (const quality of [null, [], "x", 7]) {
      const profile = normalizeStudioProfile({ ...legacy(), quality: quality as never });
      expect(profile.quality).toBe(P[0]);
    }
  });

  it("MG-06 keeps presets and encoder settings in the sanitized readiness profile", () => {
    const base = applyCustomQualitySettings(createDefaultStudioProfile(), { keyframeIntervalSec: 4 });
    const saved = saveCustomQualityPreset(base, { name: "Kept" });
    if (!saved.ok) {
      throw new Error("Expected the preset to be saved");
    }
    const sanitized = sanitizeStudioProfile(saved.profile);
    expect(sanitized.customQualityPresets).toEqual([saved.preset]);
    expect(resolveQualityEncoderSettings(sanitized.quality).keyframeIntervalSec).toBe(4);
  });
});
