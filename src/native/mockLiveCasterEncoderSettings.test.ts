import { describe, expect, it } from "vitest";
import { applyCustomQualitySettings, createDefaultStudioProfile, type StudioProfile } from "../domain/profiles";
import { MockLiveCaster } from "./MockLiveCaster";

const ADV = {
  keyframeIntervalSec: 4,
  videoProfile: "high",
  bitrateMode: "vbr",
  audioSampleRateHz: 48000,
  audioChannels: 1
} as const;

const inspect = async (profile: StudioProfile) => await new MockLiveCaster().inspectEncoder(profile);

describe("mock live caster encoder settings", () => {
  it("MK-01 confirms advanced settings in the mock encoder check", async () => {
    const report = await inspect(applyCustomQualitySettings(createDefaultStudioProfile(), ADV));
    expect(report.status).toBe("supported");
    expect(report.observed.audioSampleRate).toBe(48000);
    expect(report.observed.audioChannelCount).toBe(1);
  });

  it("MK-02 keeps the default mock payload values", async () => {
    const report = await inspect(createDefaultStudioProfile());
    expect(report.status).toBe("supported");
    expect(report.observed.audioSampleRate).toBe(44100);
    expect(report.observed.audioChannelCount).toBe(2);
  });
});
