import { describe, expect, it } from "vitest";
import { createPlatformQualitySafetyIssues } from "./platformQualityRecommendation";
import {
  applyCustomQualitySettings,
  applyDestinationPreset,
  createDefaultStudioProfile,
  getQualityResolutionOptions,
  matchesQualityPreset,
  normalizeQualityProfile,
  qualityProfiles,
  qualityResolutionOptions,
  qualitySettingsLimits,
  selectQualityPresetPreservingOrientation,
  type QualityProfile,
  type StudioProfile
} from "./profiles";

const P = qualityProfiles;
const LEGACY7 = ["id", "name", "width", "height", "fps", "videoBitrateKbps", "audioBitrateKbps"];

const landscape = [
  ["360p", 640, 360],
  ["480p", 848, 480],
  ["540p", 960, 540],
  ["720p", 1280, 720],
  ["900p", 1600, 900],
  ["1080p", 1920, 1080]
] as const;

const landscapeOptions = landscape.map(([id, width, height]) => ({ id, label: id, width, height }));
const portraitOptions = landscape.map(([id, width, height]) => ({ id, label: id, width: height, height: width }));
const allResolutions = [...landscapeOptions, ...portraitOptions];

const onPlatform = (presetId: "youtube-live-rtmps" | "twitch-tokyo", quality: QualityProfile): StudioProfile => ({
  ...applyDestinationPreset(createDefaultStudioProfile(), presetId),
  quality
});

describe("quality catalog", () => {
  it("QC-01 exposes six landscape resolutions in ascending order", () => {
    expect(qualityResolutionOptions).toEqual(landscapeOptions);
  });

  it("QC-02 flips all six resolutions for portrait", () => {
    expect(getQualityResolutionOptions("portrait")).toEqual(portraitOptions);
  });

  it("QC-03 keeps every catalog resolution unchanged through custom normalization", () => {
    for (const { width, height } of allResolutions) {
      const { quality } = applyCustomQualitySettings(createDefaultStudioProfile(), { width, height });
      expect([quality.width, quality.height]).toEqual([width, height]);
      expect(quality.width % 2).toBe(0);
      expect(quality.height % 2).toBe(0);
    }
  });

  it("QC-04 uses the mod-16 safe 848x480 for 480p", () => {
    const option = qualityResolutionOptions.find((item) => String(item.id) === "480p");
    expect(option?.width).toBe(848);
    expect(option?.height).toBe(480);
    expect((option?.width ?? 1) % 16).toBe(0);
    expect((option?.height ?? 1) % 16).toBe(0);
  });

  it("QC-05 keeps every catalog resolution inside the native bridge range", () => {
    const options = [...qualityResolutionOptions, ...getQualityResolutionOptions("portrait")];
    expect(options).toHaveLength(12);
    for (const { width, height } of options) {
      expect(width).toBeGreaterThanOrEqual(360);
      expect(width).toBeLessThanOrEqual(3840);
      expect(height).toBeGreaterThanOrEqual(360);
      expect(height).toBeLessThanOrEqual(2160);
    }
  });

  it("QC-06 keeps the three legacy presets first with unchanged values", () => {
    expect(P.slice(0, 3)).toEqual([
      { id: "quality-balanced", name: "Balanced 720p", width: 1280, height: 720, fps: 30, videoBitrateKbps: 3500, audioBitrateKbps: 128 },
      { id: "quality-sharp", name: "Sharp 1080p", width: 1920, height: 1080, fps: 30, videoBitrateKbps: 6000, audioBitrateKbps: 160 },
      { id: "quality-motion", name: "Motion 720p60", width: 1280, height: 720, fps: 60, videoBitrateKbps: 5500, audioBitrateKbps: 160 }
    ]);
  });

  it("QC-07 appends Lightweight 480p and Ultra 1080p60", () => {
    expect(P).toHaveLength(5);
    expect(P[3]).toEqual({
      id: "quality-lightweight",
      name: "Lightweight 480p",
      width: 848,
      height: 480,
      fps: 30,
      videoBitrateKbps: 1500,
      audioBitrateKbps: 96
    });
    expect(P[4]).toEqual({
      id: "quality-ultra",
      name: "Ultra 1080p60",
      width: 1920,
      height: 1080,
      fps: 60,
      videoBitrateKbps: 9000,
      audioBitrateKbps: 160
    });
  });

  it("QC-08 gives built-in presets exactly the seven legacy keys", () => {
    expect(P).toHaveLength(5);
    for (const preset of P) {
      expect(Object.keys(preset).sort()).toEqual([...LEGACY7].sort());
    }
  });

  it("QC-09 canonicalizes persisted new preset ids to the preset object", () => {
    expect(P[3]).toBeDefined();
    expect(P[4]).toBeDefined();
    expect(normalizeQualityProfile({ ...P[3], width: 9999 })).toBe(P[3]);
    expect(normalizeQualityProfile({ ...P[4], fps: 24 })).toBe(P[4]);
  });

  it("QC-10 applies Lightweight in portrait as a custom 480x848 quality", () => {
    const applied = selectQualityPresetPreservingOrientation({ width: 720, height: 1280 }, P[3]);
    expect(applied).toEqual({
      id: "quality-custom",
      name: "Custom 480p30 Portrait",
      width: 480,
      height: 848,
      fps: 30,
      videoBitrateKbps: 1500,
      audioBitrateKbps: 96
    });
    expect(matchesQualityPreset(applied, P[3])).toBe(true);
  });

  it("QC-11 reports only the existing Twitch bitrate warning for Ultra", () => {
    expect(P[3]).toBeDefined();
    expect(P[4]).toBeDefined();
    expect(createPlatformQualitySafetyIssues(onPlatform("twitch-tokyo", P[4])).map((issue) => issue.code)).toEqual([
      "quality-twitch-video-bitrate"
    ]);
    expect(createPlatformQualitySafetyIssues(onPlatform("youtube-live-rtmps", P[4]))).toEqual([]);
    expect(createPlatformQualitySafetyIssues(onPlatform("twitch-tokyo", P[3]))).toEqual([]);
    expect(createPlatformQualitySafetyIssues(onPlatform("youtube-live-rtmps", P[3]))).toEqual([]);
  });

  it("QC-12 uses a 50 kbps video step and keeps ranges", () => {
    expect(qualitySettingsLimits).toEqual({
      videoBitrateKbps: { min: 900, max: 12000, step: 50 },
      audioBitrateKbps: { min: 64, max: 320, step: 32 }
    });
  });

  it("QC-13 does not snap bitrate to the step during normalization", () => {
    for (const videoBitrateKbps of [6001, 925]) {
      const updated = applyCustomQualitySettings(createDefaultStudioProfile(), { videoBitrateKbps });
      expect(updated.quality.videoBitrateKbps).toBe(videoBitrateKbps);
    }
  });
});
