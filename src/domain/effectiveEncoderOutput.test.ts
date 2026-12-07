import { describe, expect, it } from "vitest";
import type { NativeRuntimeTelemetry } from "./nativeRuntime";
import type { QualityProfile } from "./profiles";
import {
  hasSufficientEffectiveEncoderFpsEvidence,
  isEffectiveEncoderFpsWithinTolerance,
  minimumEffectiveEncoderFrameSamples,
  selectEffectiveEncoderOutput
} from "./effectiveEncoderOutput";

const landscape30: QualityProfile = {
  id: "720p30",
  name: "720p 30",
  width: 1280,
  height: 720,
  fps: 30,
  videoBitrateKbps: 4_500,
  audioBitrateKbps: 128
};

const runtime = ({
  width = 1280,
  height = 720,
  sampleCount = 60,
  measuredFps = 29.97,
  probeStatus = "pass",
  stale = false,
  videoOutputs = 240,
  audioOutputs = 190
}: {
  width?: number;
  height?: number;
  sampleCount?: number;
  measuredFps?: number;
  probeStatus?: "unknown" | "pass" | "warn" | "fail";
  stale?: boolean;
  videoOutputs?: number;
  audioOutputs?: number;
} = {}): NativeRuntimeTelemetry =>
  ({
    stale,
    encoderProbe: {
      status: probeStatus,
      checkedAt: 1_800_000_000_000,
      activeEncoderInstancesVerified: true,
      videoEncodedOutputCount: videoOutputs,
      audioEncodedOutputCount: audioOutputs,
      videoBackend: "native-h264",
      audioBackend: "native-aac",
      videoCodecName: "H.264",
      audioCodecName: "AAC",
      videoMime: "video/avc",
      audioMime: "audio/mp4a-latm",
      videoConfigured: true,
      audioConfigured: true,
      videoColorFormat: "surface",
      videoBitrateMode: "cbr",
      videoWidth: width,
      videoHeight: height,
      videoFps: 30,
      videoMeasuredFps: measuredFps,
      videoMeasuredFrameIntervalSampleCount: sampleCount,
      audioSampleRate: 44_100,
      audioChannelCount: 2,
      message: "Active output"
    },
    publisher: {}
  }) as NativeRuntimeTelemetry;

describe("selectEffectiveEncoderOutput", () => {
  it("shares a finite two-second tolerance contract with release evidence", () => {
    expect(minimumEffectiveEncoderFrameSamples(24)).toBe(48);
    expect(minimumEffectiveEncoderFrameSamples(25)).toBe(50);
    expect(minimumEffectiveEncoderFrameSamples(30)).toBe(60);
    expect(minimumEffectiveEncoderFrameSamples(50)).toBe(100);
    expect(minimumEffectiveEncoderFrameSamples(60)).toBe(120);
    expect(minimumEffectiveEncoderFrameSamples(Number.NaN)).toBe(0);
    for (const [target, measured] of [
      [24, 23.976],
      [25, 24.975],
      [30, 29.97],
      [50, 49.95],
      [60, 59.94]
    ] as const) {
      expect(isEffectiveEncoderFpsWithinTolerance(target, measured)).toBe(true);
      expect(hasSufficientEffectiveEncoderFpsEvidence(target, measured, target * 2)).toBe(true);
    }
    expect(isEffectiveEncoderFpsWithinTolerance(30, 24)).toBe(false);
    expect(hasSufficientEffectiveEncoderFpsEvidence(30, 29.97, 60)).toBe(true);
    expect(hasSufficientEffectiveEncoderFpsEvidence(30, 29.97, 59)).toBe(false);
  });

  it("does not present native evidence as active while the stream is idle", () => {
    expect(selectEffectiveEncoderOutput(landscape30, "idle", runtime())).toMatchObject({
      status: "idle",
      activeWidth: 0,
      activeHeight: 0,
      measuredFps: null,
      resolutionMatches: null,
      fpsMatches: null
    });
  });

  it("fails missing, stale, and failed native evidence closed", () => {
    expect(selectEffectiveEncoderOutput(landscape30, "live", null).status).toBe("unverified");
    expect(selectEffectiveEncoderOutput(landscape30, "live", runtime({ stale: true })).status).toBe("unverified");
    expect(selectEffectiveEncoderOutput(landscape30, "live", runtime({ probeStatus: "fail" })).status).toBe("unverified");
  });

  it("waits for verified encoder instances and a two-second measurement window", () => {
    expect(
      selectEffectiveEncoderOutput(landscape30, "live", runtime({ probeStatus: "unknown" }))
    ).toMatchObject({ status: "measuring", sampleCount: 60, minimumSampleCount: 60 });
    expect(
      selectEffectiveEncoderOutput(landscape30, "live", runtime({ sampleCount: 59 }))
    ).toMatchObject({
      status: "measuring",
      sampleCount: 59,
      minimumSampleCount: 60,
      fpsMatches: null
    });
    expect(
      selectEffectiveEncoderOutput(landscape30, "live", runtime({ videoOutputs: 0, sampleCount: 0, measuredFps: 0 }))
    ).toMatchObject({ status: "measuring" });
  });

  it.each([0, 1, 60])("does not trust 60 measured intervals from %i encoded frames", (videoOutputs) => {
    expect(
      selectEffectiveEncoderOutput(landscape30, "live", runtime({ videoOutputs }))
    ).toMatchObject({ status: "unverified", measuredFps: null, sampleCount: 60, fpsMatches: null });
  });

  it("accepts the exact minimum output count for a measured window", () => {
    expect(
      selectEffectiveEncoderOutput(landscape30, "live", runtime({ videoOutputs: 61 }))
    ).toMatchObject({ status: "matched", measuredFps: 29.97, fpsMatches: true });
  });

  it("keeps independent resolution and probe failures visible when cadence counters conflict", () => {
    expect(selectEffectiveEncoderOutput(landscape30, "live", runtime({ videoOutputs: 60, width: 1920 })))
      .toMatchObject({ status: "mismatch", resolutionMatches: false, fpsMatches: null });
    expect(selectEffectiveEncoderOutput(landscape30, "live", runtime({ videoOutputs: 60, probeStatus: "fail" })).message)
      .toContain("output-proof failure");
  });

  it("accepts fractional measured output for every operator frame rate", () => {
    expect(selectEffectiveEncoderOutput(landscape30, "live", runtime())).toMatchObject({
      status: "matched",
      activeWidth: 1280,
      activeHeight: 720,
      measuredFps: 29.97,
      resolutionMatches: true,
      fpsMatches: true
    });

    const quality60: QualityProfile = { ...landscape30, id: "720p60", name: "720p 60", fps: 60 };
    expect(
      selectEffectiveEncoderOutput(
        quality60,
        "reconnecting",
        runtime({ sampleCount: 120, measuredFps: 59.94 })
      )
    ).toMatchObject({ status: "matched", measuredFps: 59.94, minimumSampleCount: 120 });

    for (const [fps, measuredFps] of [
      [24, 23.976],
      [25, 24.975],
      [50, 49.95]
    ] as const) {
      const quality: QualityProfile = { ...landscape30, id: `720p${fps}`, name: `720p ${fps}`, fps };
      expect(
        selectEffectiveEncoderOutput(
          quality,
          "live",
          runtime({ sampleCount: fps * 2, measuredFps })
        )
      ).toMatchObject({
        status: "matched",
        measuredFps,
        minimumSampleCount: fps * 2
      });
    }
  });

  it("supports portrait targets without rotating the active dimensions", () => {
    const portrait: QualityProfile = {
      ...landscape30,
      id: "portrait-720p30",
      name: "Portrait 720p 30",
      width: 720,
      height: 1280
    };
    expect(
      selectEffectiveEncoderOutput(portrait, "live", runtime({ width: 720, height: 1280 }))
    ).toMatchObject({ status: "matched", resolutionMatches: true });
  });

  it("reports resolution and sustained frame-rate mismatches", () => {
    expect(
      selectEffectiveEncoderOutput(landscape30, "live", runtime({ width: 1920, height: 1080 }))
    ).toMatchObject({ status: "mismatch", resolutionMatches: false });
    expect(
      selectEffectiveEncoderOutput(landscape30, "live", runtime({ measuredFps: 24 }))
    ).toMatchObject({ status: "mismatch", measuredFps: 24, fpsMatches: false });

    expect(
      selectEffectiveEncoderOutput(
        landscape30,
        "live",
        runtime({ width: 1920, height: 1080, probeStatus: "fail" })
      )
    ).toMatchObject({ status: "mismatch", resolutionMatches: false });
    expect(
      selectEffectiveEncoderOutput(
        landscape30,
        "live",
        runtime({ measuredFps: 24, probeStatus: "unknown" })
      )
    ).toMatchObject({ status: "mismatch", fpsMatches: false });
  });

  it("rejects malformed output dimensions, counters, and frame intervals", () => {
    const malformed = runtime({ width: Number.NaN, sampleCount: 60, measuredFps: Number.NaN });
    if (malformed.encoderProbe) {
      malformed.encoderProbe.videoHeight = 720.5;
    }
    if (malformed.encoderProbe) {
      malformed.encoderProbe.videoMeasuredFrameIntervalSampleCount = 60.5;
    }

    expect(selectEffectiveEncoderOutput(landscape30, "live", malformed)).toMatchObject({
      status: "unverified",
      activeWidth: 0,
      activeHeight: 0,
      measuredFps: null,
      sampleCount: 0,
      resolutionMatches: null,
      fpsMatches: null
    });
  });
});
