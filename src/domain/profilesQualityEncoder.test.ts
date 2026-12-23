import { describe, expect, it } from "vitest";
import {
  applyCustomQualitySettings,
  applyQualityOrientation,
  createDefaultStudioProfile,
  defaultQualityEncoderSettings,
  getUnappliedQualityEncoderSettings,
  matchesQualityPreset,
  normalizeQualityProfile,
  qualityAudioChannelOptions,
  qualityAudioSampleRateOptions,
  qualityBitrateModeOptions,
  qualityEncoderSettingsNativeSupport,
  qualityKeyframeIntervalOptions,
  qualityProfiles,
  qualityVideoProfileOptions,
  resolveQualityEncoderSettings,
  selectQualityPresetPreservingOrientation
} from "./profiles";

const P = qualityProfiles;
const LEGACY7 = ["id", "name", "width", "height", "fps", "videoBitrateKbps", "audioBitrateKbps"];
const DEFAULTS = {
  keyframeIntervalSec: 2,
  videoProfile: "baseline",
  bitrateMode: "cbr",
  audioSampleRateHz: 44100,
  audioChannels: 2
} as const;
const balanced = { width: 1280, height: 720, fps: 30, videoBitrateKbps: 3500, audioBitrateKbps: 128 } as const;
const customBalanced = { id: "quality-custom", name: "Custom 720p30", ...balanced } as const;
const sortedKeys = (value: object) => Object.keys(value).sort();

const validValues: Array<[keyof typeof DEFAULTS, number | string]> = [
  ["keyframeIntervalSec", 1],
  ["keyframeIntervalSec", 2],
  ["keyframeIntervalSec", 3],
  ["keyframeIntervalSec", 4],
  ["videoProfile", "baseline"],
  ["videoProfile", "main"],
  ["videoProfile", "high"],
  ["bitrateMode", "cbr"],
  ["bitrateMode", "vbr"],
  ["audioSampleRateHz", 44100],
  ["audioSampleRateHz", 48000],
  ["audioChannels", 1],
  ["audioChannels", 2]
];

const invalidValues: Array<[keyof typeof DEFAULTS, unknown[]]> = [
  ["keyframeIntervalSec", [0, 5, 2.5, "2", Number.NaN, Number.POSITIVE_INFINITY, null, true, -1]],
  ["videoProfile", ["High", "HIGH", "", 5, null, "constrained-baseline"]],
  ["bitrateMode", ["CBR", "abr", null, 1]],
  ["audioSampleRateHz", [22050, "48000", 48000.5, Number.NaN, null]],
  ["audioChannels", [0, 3, "2", 1.5, null]]
];

const persisted = (extra: Record<string, unknown>) =>
  normalizeQualityProfile({ id: "x", ...balanced, ...extra } as never);

describe("quality encoder settings", () => {
  it("QE-01 exposes frozen current-native defaults", () => {
    expect(defaultQualityEncoderSettings).toEqual(DEFAULTS);
    expect(Object.isFrozen(defaultQualityEncoderSettings)).toBe(true);
  });

  it("QE-02 exposes the supported option lists", () => {
    expect(qualityKeyframeIntervalOptions).toEqual([1, 2, 3, 4]);
    expect(qualityVideoProfileOptions).toEqual(["baseline", "main", "high"]);
    expect(qualityBitrateModeOptions).toEqual(["cbr", "vbr"]);
    expect(qualityAudioSampleRateOptions).toEqual([44100, 48000]);
    expect(qualityAudioChannelOptions).toEqual([1, 2]);
  });

  it("QE-03 resolves defaults for a legacy seven-key quality", () => {
    expect(resolveQualityEncoderSettings(P[0])).toEqual(DEFAULTS);
  });

  it("QE-04 resolves defaults for missing input", () => {
    expect(resolveQualityEncoderSettings(null)).toEqual(DEFAULTS);
    expect(resolveQualityEncoderSettings(undefined)).toEqual(DEFAULTS);
    expect(resolveQualityEncoderSettings({})).toEqual(DEFAULTS);
  });

  it.each(validValues)("QE-05 resolves every supported value as-is (%s=%s)", (key, value) => {
    expect(resolveQualityEncoderSettings({ [key]: value } as never)[key]).toBe(value);
  });

  it.each(invalidValues)("QE-06 falls back to the default for unsupported values (%s)", (key, values) => {
    for (const value of values) {
      expect(resolveQualityEncoderSettings({ [key]: value } as never)[key], String(value)).toBe(DEFAULTS[key]);
    }
  });

  it("QE-07 omits default-valued encoder keys from a normalized custom quality", () => {
    const normalized = persisted({ ...DEFAULTS });
    expect(normalized).toEqual(customBalanced);
    expect(sortedKeys(normalized)).toEqual([...LEGACY7].sort());
  });

  it("QE-08 keeps only non-default encoder keys", () => {
    const normalized = persisted({ ...DEFAULTS, keyframeIntervalSec: 4, videoProfile: "high" });
    expect(sortedKeys(normalized)).toEqual([...LEGACY7, "keyframeIntervalSec", "videoProfile"].sort());
    expect(normalized).toMatchObject({ keyframeIntervalSec: 4, videoProfile: "high" });
  });

  it("QE-09 drops invalid persisted encoder values without touching valid ones", () => {
    const normalized = persisted({ keyframeIntervalSec: 9, videoProfile: "main", audioChannels: "1" });
    expect(normalized).toMatchObject({ videoProfile: "main" });
    expect("keyframeIntervalSec" in normalized).toBe(false);
    expect("audioChannels" in normalized).toBe(false);
  });

  it("QE-10 treats a non-default encoder-only quality as custom on the Balanced base", () => {
    expect(normalizeQualityProfile({ bitrateMode: "vbr" } as never)).toEqual({ ...customBalanced, bitrateMode: "vbr" });
  });

  it("QE-11 keeps Balanced identity for default or invalid encoder-only input", () => {
    expect(normalizeQualityProfile({ keyframeIntervalSec: 2 } as never)).toBe(P[0]);
    expect(normalizeQualityProfile({ keyframeIntervalSec: "x" } as never)).toBe(P[0]);
  });

  it("QE-12 discards encoder overrides on a built-in preset id", () => {
    expect(normalizeQualityProfile({ ...P[0], keyframeIntervalSec: 4 } as never)).toBe(P[0]);
  });

  it("QE-13 applies an encoder update as a custom quality without mutating the source", () => {
    const source = createDefaultStudioProfile();
    const updated = applyCustomQualitySettings(source, { keyframeIntervalSec: 3 });
    expect(updated.quality).toEqual({ ...customBalanced, keyframeIntervalSec: 3 });
    expect(source.quality).toBe(P[0]);
  });

  it("QE-14 preserves encoder settings across unrelated updates", () => {
    let profile = createDefaultStudioProfile();
    profile = applyCustomQualitySettings(profile, { videoProfile: "high", audioSampleRateHz: 48000 });
    profile = applyCustomQualitySettings(profile, { width: 1920, height: 1080 });
    profile = applyCustomQualitySettings(profile, { videoBitrateKbps: 6000 });
    expect(resolveQualityEncoderSettings(profile.quality)).toEqual({
      ...DEFAULTS,
      videoProfile: "high",
      audioSampleRateHz: 48000
    });
    expect(profile.quality).toMatchObject({ width: 1920, videoBitrateKbps: 6000 });
  });

  it("QE-15 retains the current encoder value for an unsupported update", () => {
    const current = applyCustomQualitySettings(createDefaultStudioProfile(), { keyframeIntervalSec: 3 });
    const updated = applyCustomQualitySettings(current, { keyframeIntervalSec: 7, videoProfile: "ultra" } as never);
    expect(resolveQualityEncoderSettings(updated.quality)).toMatchObject({ keyframeIntervalSec: 3, videoProfile: "baseline" });
  });

  it("QE-16 removes the key when an update restores the default", () => {
    const current = applyCustomQualitySettings(createDefaultStudioProfile(), { keyframeIntervalSec: 3 });
    expect("keyframeIntervalSec" in current.quality).toBe(true);
    const updated = applyCustomQualitySettings(current, { keyframeIntervalSec: 2 });
    expect("keyframeIntervalSec" in updated.quality).toBe(false);
  });

  it("QE-17 ignores undefined entries in an update", () => {
    const current = applyCustomQualitySettings(createDefaultStudioProfile(), { bitrateMode: "vbr" });
    const updated = applyCustomQualitySettings(current, { bitrateMode: undefined, fps: 60 });
    expect(resolveQualityEncoderSettings(updated.quality).bitrateMode).toBe("vbr");
    expect(updated.quality.fps).toBe(60);
  });

  it("QE-18 preserves encoder settings when swapping orientation", () => {
    const current = applyCustomQualitySettings(createDefaultStudioProfile(), { bitrateMode: "vbr" });
    const updated = applyQualityOrientation(current, "portrait");
    expect(updated.quality).toMatchObject({ width: 720, height: 1280 });
    expect(resolveQualityEncoderSettings(updated.quality).bitrateMode).toBe("vbr");
  });

  it("QE-19 resets encoder settings when a built-in preset is selected", () => {
    const landscape = { ...customBalanced, keyframeIntervalSec: 4 as const };
    const portrait = { ...landscape, width: 720, height: 1280 };
    expect(selectQualityPresetPreservingOrientation(landscape, P[1])).toBe(P[1]);
    expect(sortedKeys(selectQualityPresetPreservingOrientation(portrait, P[1]))).toEqual([...LEGACY7].sort());
  });

  it("QE-20 does not match a built-in preset when an encoder setting differs", () => {
    const custom = { ...P[0], id: "quality-custom" };
    expect(matchesQualityPreset({ ...custom, keyframeIntervalSec: 4 }, P[0])).toBe(false);
    expect(matchesQualityPreset(custom, P[0])).toBe(true);
  });

  it("QE-21 round-trips a normalized quality through JSON without loss", () => {
    const normalized = persisted({ keyframeIntervalSec: 4, videoProfile: "high" });
    expect(normalized).toMatchObject({ keyframeIntervalSec: 4, videoProfile: "high" });
    expect(JSON.parse(JSON.stringify(normalized))).toEqual(normalized);
    expect(Object.values(normalized)).not.toContain(undefined);
  });

  it("QE-22 normalizes idempotently and without mutating input", () => {
    const input = { id: "x", name: "n", ...balanced, fps: 60 as const, bitrateMode: "vbr" as const, audioChannels: 1 as const };
    const copy = JSON.parse(JSON.stringify(input));
    const once = normalizeQualityProfile(input);
    expect(once).toMatchObject({ bitrateMode: "vbr", audioChannels: 1 });
    expect(normalizeQualityProfile(once)).toEqual(once);
    expect(input).toEqual(copy);
  });

  it("QE-23 reports no native support for advanced settings in Phase 1", () => {
    expect(qualityEncoderSettingsNativeSupport).toEqual({
      keyframeIntervalSec: false,
      videoProfile: false,
      bitrateMode: false,
      audioSampleRateHz: false,
      audioChannels: false
    });
  });

  it("QE-24 lists unapplied settings in a fixed order", () => {
    expect(getUnappliedQualityEncoderSettings(P[0])).toEqual([]);
    expect(getUnappliedQualityEncoderSettings({ keyframeIntervalSec: 4, audioChannels: 1 })).toEqual([
      "keyframeIntervalSec",
      "audioChannels"
    ]);
    expect(
      getUnappliedQualityEncoderSettings({
        audioChannels: 1,
        audioSampleRateHz: 48000,
        bitrateMode: "vbr",
        videoProfile: "high",
        keyframeIntervalSec: 4
      })
    ).toEqual(["keyframeIntervalSec", "videoProfile", "bitrateMode", "audioSampleRateHz", "audioChannels"]);
  });
});
