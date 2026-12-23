import { describe, expect, it } from "vitest";
import {
  applyDestinationPreset,
  createDefaultStudioProfile,
  getUnappliedQualityEncoderSettings,
  qualityEncoderSettingsNativeSupport,
  qualityProfiles,
  type QualityProfile,
  type StudioProfile
} from "./profiles";
import { createReadinessReport } from "./readiness";
import { createDefaultScene } from "./scene";

const KEYS = ["keyframeIntervalSec", "videoProfile", "bitrateMode", "audioSampleRateHz", "audioChannels"];
const NOT_APPLIED = "quality-encoder-settings-not-applied";
const ADV = {
  keyframeIntervalSec: 4,
  videoProfile: "high",
  bitrateMode: "vbr",
  audioSampleRateHz: 48000,
  audioChannels: 1
} as const;

const valid = (platform: "youtube-live" | "twitch", quality: Partial<QualityProfile>): StudioProfile => {
  const profile = applyDestinationPreset(
    createDefaultStudioProfile(),
    platform === "twitch" ? "twitch-tokyo" : "youtube-live-rtmps"
  );
  return {
    ...profile,
    destination: { ...profile.destination, streamKey: "aaaa-1111-aaaa-1111" },
    quality: { ...profile.quality, id: "quality-custom", ...quality }
  };
};

const codes = (profile: StudioProfile) =>
  createReadinessReport(createDefaultScene(), profile).issues.map((issue) => issue.code);

describe("quality encoder native support", () => {
  it("NS-01 keeps the support map frozen with every key enabled", () => {
    expect(Object.isFrozen(qualityEncoderSettingsNativeSupport)).toBe(true);
    expect(Object.keys(qualityEncoderSettingsNativeSupport)).toEqual(KEYS);
    expect(Object.values(qualityEncoderSettingsNativeSupport)).toEqual([true, true, true, true, true]);
  });

  it("NS-02 never reports unapplied settings", () => {
    const invalid = { keyframeIntervalSec: 9, videoProfile: "High", audioChannels: "1" } as never;
    for (const quality of [qualityProfiles[0], ADV, invalid]) {
      expect(getUnappliedQualityEncoderSettings(quality)).toEqual([]);
    }
  });

  it("NS-03 emits no not-applied readiness issue for any encoder combination", () => {
    const entries = Object.entries(ADV);
    expect(entries).toHaveLength(5);
    for (const [key, value] of entries) {
      expect(codes(valid("youtube-live", { [key]: value } as Partial<QualityProfile>)), key).not.toContain(
        NOT_APPLIED
      );
    }
  });

  it("NS-04 keeps platform guidance warnings independent of native support", () => {
    expect(codes(valid("twitch", { bitrateMode: "vbr" }))).toContain("quality-twitch-bitrate-mode");
  });
});
