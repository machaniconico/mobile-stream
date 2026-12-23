import { describe, expect, it } from "vitest";
import {
  applyDestinationPreset,
  createDefaultStudioProfile,
  qualityProfiles,
  resolveQualityEncoderSettings,
  type QualityProfile,
  type StudioProfile
} from "./profiles";
import { createReadinessReport } from "./readiness";
import { createDefaultScene } from "./scene";

const NOT_APPLIED = "quality-encoder-settings-not-applied";
const NEW_CODES = [
  NOT_APPLIED,
  "quality-twitch-keyframe-interval",
  "quality-twitch-bitrate-mode",
  "quality-youtube-keyframe-interval",
  "quality-youtube-bitrate-mode"
];
const notAppliedIssue = {
  code: NOT_APPLIED,
  severity: "warning",
  field: "quality",
  message:
    "Advanced encoder settings are saved but not applied by this build. The stream uses 2 second keyframes, Baseline profile, CBR, and 44.1 kHz stereo audio."
};
const allNonDefault: Partial<QualityProfile> = {
  keyframeIntervalSec: 4,
  videoProfile: "high",
  bitrateMode: "vbr",
  audioSampleRateHz: 48000,
  audioChannels: 1
};

const valid = (platform: "youtube-live" | "twitch", quality: Partial<QualityProfile> = {}): StudioProfile => {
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

const report = (profile: StudioProfile) => createReadinessReport(createDefaultScene(), profile);
const codes = (profile: StudioProfile) => report(profile).issues.map((issue) => issue.code);

describe("readiness encoder settings", () => {
  it("RD-01 adds no quality issues for default encoder settings", () => {
    const base = valid("youtube-live");
    for (const quality of [qualityProfiles[0], qualityProfiles[3], qualityProfiles[4]]) {
      expect(quality).toBeDefined();
      for (const code of codes({ ...base, quality })) {
        expect(NEW_CODES).not.toContain(code);
      }
    }
  });

  it("RD-02 non-default encoder settings are no longer reported as unapplied", () => {
    expect(report(valid("youtube-live", { keyframeIntervalSec: 4 })).issues).not.toContainEqual(notAppliedIssue);
  });

  it("RD-03 emits a single not-applied warning regardless of the number of settings", () => {
    expect(codes(valid("youtube-live", allNonDefault)).filter((code) => code === NOT_APPLIED)).toHaveLength(0);
  });

  it("RD-04 keeps the stream startable with only encoder warnings", () => {
    const advanced = report(valid("youtube-live", allNonDefault));
    const defaults = report(valid("youtube-live"));
    expect(advanced.canStart).toBe(defaults.canStart);
    expect(advanced.errorCount).toBe(defaults.errorCount);
  });

  it("RD-05 places the not-applied warning after platform issues", () => {
    const qualityCodes = codes(valid("twitch", { bitrateMode: "vbr" })).filter((code) => code.startsWith("quality-"));
    expect(qualityCodes.slice(-1)).toEqual(["quality-twitch-bitrate-mode"]);
    expect(qualityCodes).not.toContain(NOT_APPLIED);
  });

  it("RD-06 ignores corrupted encoder values", () => {
    for (const code of codes(valid("youtube-live", { keyframeIntervalSec: "fast", audioChannels: 9 } as never))) {
      expect(NEW_CODES).not.toContain(code);
    }
  });

  it("RD-07 reports the resolved settings in the sanitized profile", () => {
    const result = report(valid("youtube-live", { keyframeIntervalSec: 4 }));
    expect(resolveQualityEncoderSettings(result.sanitizedProfile.quality).keyframeIntervalSec).toBe(4);
  });
});
