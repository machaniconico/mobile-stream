import { describe, expect, it } from "vitest";
import {
  applyPlatformQualityRecommendation,
  createPlatformQualityRecommendation,
  createPlatformQualitySafetyIssues
} from "./platformQualityRecommendation";
import {
  applyDestinationPreset,
  createDefaultStudioProfile,
  type QualityProfile,
  type StreamPlatform,
  type StudioProfile
} from "./profiles";

const mk = (platform: StreamPlatform, quality: Partial<QualityProfile> = {}): StudioProfile => {
  const base = createDefaultStudioProfile();
  const profile = applyDestinationPreset(base, platform === "twitch" ? "twitch-tokyo" : "youtube-live-rtmps");
  return {
    ...profile,
    destination: { ...profile.destination, platform },
    quality: {
      id: "quality-test",
      name: "Test quality",
      width: 1280,
      height: 720,
      fps: 30,
      videoBitrateKbps: 3500,
      audioBitrateKbps: 128,
      ...quality
    }
  };
};

const codes = (profile: StudioProfile) => createPlatformQualitySafetyIssues(profile).map((issue) => issue.code);

const newIssues = {
  "quality-twitch-keyframe-interval": "Twitch guidance expects a 2 second keyframe interval.",
  "quality-twitch-bitrate-mode": "Twitch guidance expects CBR rate control.",
  "quality-youtube-keyframe-interval": "YouTube guidance recommends a 2 second keyframe interval.",
  "quality-youtube-bitrate-mode": "YouTube guidance recommends CBR rate control."
};
const issue = (code: keyof typeof newIssues) => ({ code, severity: "warning", message: newIssues[code] });

const youtube4000 = { videoBitrateKbps: 4000 };

describe("platform recommendation encoder settings", () => {
  it("PR-01 keeps the seven-key target for a legacy-shaped quality", () => {
    const recommendation = createPlatformQualityRecommendation(
      mk("twitch", { fps: 60, videoBitrateKbps: 5500, audioBitrateKbps: 160 })
    );
    expect(recommendation.target).toEqual({
      id: "quality-platform-twitch",
      name: "Twitch 720p60",
      width: 1280,
      height: 720,
      fps: 60,
      videoBitrateKbps: 4500,
      audioBitrateKbps: 96
    });
  });

  it("PR-02 asks to restore a 2 second keyframe interval", () => {
    const recommendation = createPlatformQualityRecommendation(
      mk("youtube-live", { ...youtube4000, keyframeIntervalSec: 4 })
    );
    expect(recommendation.changes).toEqual(["Keyframe interval: 4 s to 2 s"]);
    expect(recommendation.status).toBe("adjust");
    expect("keyframeIntervalSec" in (recommendation.target ?? {})).toBe(false);
  });

  it("PR-03 asks to restore CBR", () => {
    const recommendation = createPlatformQualityRecommendation(mk("youtube-live", { ...youtube4000, bitrateMode: "vbr" }));
    expect(recommendation.changes).toEqual(["Rate control: VBR to CBR"]);
  });

  it("PR-04 orders encoder changes after the four legacy changes", () => {
    const recommendation = createPlatformQualityRecommendation(
      mk("youtube-live", {
        width: 1600,
        height: 900,
        videoBitrateKbps: 7000,
        audioBitrateKbps: 192,
        keyframeIntervalSec: 1,
        bitrateMode: "vbr"
      })
    );
    expect(recommendation.changes).toEqual([
      "Resolution: 1600x900 to 1920x1080",
      "Video bitrate: 7000 kbps to 10000 kbps",
      "Audio bitrate: 192 kbps to 128 kbps",
      "Keyframe interval: 1 s to 2 s",
      "Rate control: VBR to CBR"
    ]);
  });

  it("PR-05 carries profile and audio format settings without flagging them", () => {
    const profile = mk("twitch", {
      videoBitrateKbps: 3000,
      audioBitrateKbps: 96,
      videoProfile: "high",
      audioSampleRateHz: 48000,
      audioChannels: 1
    });
    const recommendation = createPlatformQualityRecommendation(profile);
    expect(recommendation.status).toBe("matched");
    expect(recommendation.changes).toEqual([]);
    expect(applyPlatformQualityRecommendation(profile)).toBe(profile);
  });

  const carried = () => mk("youtube-live", { keyframeIntervalSec: 4, bitrateMode: "vbr", videoProfile: "high" });

  it("PR-06 applies the target while keeping carried-over settings", () => {
    expect(applyPlatformQualityRecommendation(carried()).quality).toEqual({
      id: "quality-platform-youtube-live",
      name: "YouTube Live 720p30",
      width: 1280,
      height: 720,
      fps: 30,
      videoBitrateKbps: 4000,
      audioBitrateKbps: 128,
      videoProfile: "high"
    });
  });

  it("PR-07 leaves custom destinations not applicable", () => {
    const recommendation = createPlatformQualityRecommendation(
      mk("custom", { keyframeIntervalSec: 4, bitrateMode: "vbr" })
    );
    expect(recommendation.status).toBe("not-applicable");
    expect(recommendation.target).toBeNull();
    expect(recommendation.changes).toEqual([]);
  });

  it("PR-08 keeps the upload estimate formula", () => {
    expect(createPlatformQualityRecommendation(carried()).estimatedUploadKbps).toBe(Math.round((4000 + 128) * 1.25));
  });

  it("PR-09 keeps the existing resolution tiers for the new low resolutions", () => {
    for (const [width, height] of [[640, 360], [848, 480]]) {
      const recommendation = createPlatformQualityRecommendation(mk("youtube-live", { width, height }));
      expect(recommendation.target).toMatchObject({ width: 960, height: 540, videoBitrateKbps: 4000 });
    }
  });

  it("PS-01 warns when Twitch keyframe interval is not 2 seconds", () => {
    for (const keyframeIntervalSec of [1, 3, 4] as const) {
      expect(createPlatformQualitySafetyIssues(mk("twitch", { keyframeIntervalSec }))).toContainEqual(
        issue("quality-twitch-keyframe-interval")
      );
    }
    expect(codes(mk("twitch", { keyframeIntervalSec: 2 }))).not.toContain("quality-twitch-keyframe-interval");
  });

  it("PS-02 warns when Twitch rate control is VBR", () => {
    expect(codes(mk("twitch", { bitrateMode: "vbr" }))).toContain("quality-twitch-bitrate-mode");
    expect(codes(mk("twitch", { bitrateMode: "cbr" }))).not.toContain("quality-twitch-bitrate-mode");
  });

  it("PS-03 warns when YouTube keyframe interval exceeds 2 seconds", () => {
    for (const keyframeIntervalSec of [3, 4] as const) {
      expect(codes(mk("youtube-live", { keyframeIntervalSec }))).toContain("quality-youtube-keyframe-interval");
    }
    for (const keyframeIntervalSec of [1, 2] as const) {
      expect(codes(mk("youtube-live", { keyframeIntervalSec }))).not.toContain("quality-youtube-keyframe-interval");
    }
  });

  it("PS-04 warns when YouTube rate control is VBR", () => {
    expect(codes(mk("youtube-live", { bitrateMode: "vbr" }))).toContain("quality-youtube-bitrate-mode");
  });

  it("PS-05 appends Twitch encoder issues after the existing ones", () => {
    const profile = mk("twitch", {
      width: 2560,
      height: 1440,
      videoBitrateKbps: 6001,
      audioBitrateKbps: 161,
      keyframeIntervalSec: 4,
      bitrateMode: "vbr"
    });
    expect(codes(profile)).toEqual([
      "quality-twitch-video-bitrate",
      "quality-twitch-audio-bitrate",
      "quality-twitch-resolution",
      "quality-twitch-keyframe-interval",
      "quality-twitch-bitrate-mode"
    ]);
  });

  it("PS-06 appends YouTube encoder issues after the resolution issue", () => {
    const profile = mk("youtube-live", { width: 2560, height: 1440, keyframeIntervalSec: 4, bitrateMode: "vbr" });
    expect(codes(profile)).toEqual([
      "quality-youtube-mobile-resolution",
      "quality-youtube-keyframe-interval",
      "quality-youtube-bitrate-mode"
    ]);
  });

  it("PS-07 reports nothing for custom destinations", () => {
    const profile = mk("custom", {
      keyframeIntervalSec: 4,
      videoProfile: "high",
      bitrateMode: "vbr",
      audioSampleRateHz: 48000,
      audioChannels: 1
    });
    expect(createPlatformQualitySafetyIssues(profile)).toEqual([]);
  });

  it("PS-08 never flags video profile or audio format", () => {
    for (const platform of ["twitch", "youtube-live"] as const) {
      const profile = mk(platform, { videoProfile: "high", audioSampleRateHz: 48000, audioChannels: 1 });
      expect(createPlatformQualitySafetyIssues(profile)).toEqual([]);
    }
  });

  it("PS-09 uses the fixed message and warning severity for each new code", () => {
    const issues = [
      ...createPlatformQualitySafetyIssues(mk("twitch", { keyframeIntervalSec: 4, bitrateMode: "vbr" })),
      ...createPlatformQualitySafetyIssues(mk("youtube-live", { keyframeIntervalSec: 4, bitrateMode: "vbr" }))
    ];
    expect(issues).toEqual([
      issue("quality-twitch-keyframe-interval"),
      issue("quality-twitch-bitrate-mode"),
      issue("quality-youtube-keyframe-interval"),
      issue("quality-youtube-bitrate-mode")
    ]);
  });
});
