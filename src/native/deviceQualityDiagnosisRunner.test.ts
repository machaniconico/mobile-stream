import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeviceCapabilityReport, DeviceQualityDiagnosisTrigger } from "../domain/deviceQualityDiagnosis";
import {
  normalizeNativeEncoderCompatibilityReport,
  type NativeEncoderCompatibilityReport
} from "../domain/encoderCompatibility";
import { createDefaultStudioProfile, qualityProfiles, type StudioProfile } from "../domain/profiles";
import {
  runDeviceQualityDiagnosis,
  type DeviceQualityDiagnosisDeps,
  type DeviceQualityDiagnosisOutcome
} from "./deviceQualityDiagnosisRunner";
import { MockLiveCaster } from "./MockLiveCaster";

type Kind = "supported" | "warning" | "unsupported" | "error";

const caps = (extra: Partial<DeviceCapabilityReport> = {}): DeviceCapabilityReport => ({
  source: "android",
  sampledAt: 1_720_000_000_000,
  memoryGb: 11.5,
  cpuCores: 8,
  lowRamDevice: false,
  apiLevel: 34,
  osMajorVersion: null,
  webgl2: null,
  lowPowerMode: false,
  thermalState: "nominal",
  ...extra
});

const reportFor = (profile: StudioProfile, kind: Kind): NativeEncoderCompatibilityReport => {
  const { quality } = profile;
  const failed = kind === "unsupported";
  return normalizeNativeEncoderCompatibilityReport(profile, {
    schemaVersion: 1,
    evidenceKind: "compatibility-preflight",
    status: failed ? "fail" : kind === "warning" ? "warn" : "pass",
    failureKind: failed ? "unsupported" : "none",
    checkedAt: Date.now(),
    activeEncoderInstancesVerified: !failed,
    videoEncodedOutputCount: failed ? 0 : 1,
    audioEncodedOutputCount: failed ? 0 : 1,
    videoBackend: "mediacodec-h264",
    audioBackend: "mediacodec-aac",
    videoCodecName: "hardware-avc",
    audioCodecName: "hardware-aac",
    videoMime: "video/avc",
    audioMime: "audio/mp4a-latm",
    videoConfigured: !failed,
    audioConfigured: true,
    videoColorFormat: "surface",
    videoBitrateMode: "cbr",
    videoWidth: quality.width,
    videoHeight: quality.height,
    videoFps: quality.fps,
    videoBitrateKbps: quality.videoBitrateKbps,
    audioBitrateKbps: quality.audioBitrateKbps,
    audioSampleRate: 44_100,
    audioChannelCount: 2,
    hardwareVideoEncoderRequired: false,
    hardwareVideoEncoderVerified: false,
    videoHardwareAccelerated: null,
    videoSoftwareOnly: null,
    videoProfileLevels: [],
    failedStage: "",
    nativeStatusCode: failed ? -1 : 0,
    message: failed ? "Unsupported" : "Encoder preflight passed.",
    // Applied settings that contradict a default request make the report "unknown".
    ...(kind === "error"
      ? {
          appliedEncoderSettings: {
            keyframeIntervalSec: 4,
            videoProfile: "high",
            bitrateMode: "vbr",
            audioSampleRateHz: 48000,
            audioChannels: 1
          }
        }
      : {})
  });
};

const sequence = (kinds: Kind[]) => {
  let index = 0;
  return vi.fn(async (profile: StudioProfile) => reportFor(profile, kinds[Math.min(index++, kinds.length - 1)]));
};

const deps = (overrides: Partial<DeviceQualityDiagnosisDeps> = {}): DeviceQualityDiagnosisDeps => ({
  getCapabilities: async () => caps(),
  inspect: sequence(["supported"]),
  canContinue: () => true,
  now: () => Date.now(),
  ...overrides
});

const run = (
  runnerDeps: DeviceQualityDiagnosisDeps,
  options: {
    trigger?: DeviceQualityDiagnosisTrigger;
    profile?: StudioProfile;
    enginePlatform?: "mock" | "ios" | "android";
  } = {}
) =>
  runDeviceQualityDiagnosis(runnerDeps, {
    trigger: options.trigger ?? "manual",
    profile: options.profile ?? createDefaultStudioProfile(),
    enginePlatform: options.enginePlatform ?? "android"
  });

const completedResult = (outcome: DeviceQualityDiagnosisOutcome) => {
  if (outcome.status !== "completed") throw new Error(`diagnosis failed: ${outcome.failure}`);
  return outcome.result;
};

const failed = (failure: string) => ({ status: "failed", failure });

const track = (promise: Promise<DeviceQualityDiagnosisOutcome>) => {
  const tracked: { outcome?: DeviceQualityDiagnosisOutcome } = {};
  void promise.then((outcome) => {
    tracked.outcome = outcome;
  });
  return tracked;
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("runDeviceQualityDiagnosis", () => {
  it("DR-01 adopts quality-ultra after a single supported probe", async () => {
    const inspect = sequence(["supported"]);
    const result = completedResult(await run(deps({ inspect })));
    expect(inspect).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      schemaVersion: 1,
      trigger: "manual",
      completedAt: Date.now(),
      capabilities: caps(),
      hardwareTier: "ultra",
      tier: "ultra",
      presetId: "quality-ultra"
    });
    expect(result.reasons).toEqual(["memory-ultra", "encoder-verified"]);
  });

  it("DR-02 steps down until the first supported preset", async () => {
    const inspect = sequence(["unsupported", "unsupported", "supported"]);
    const result = completedResult(await run(deps({ inspect })));
    expect(inspect).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({ presetId: "quality-motion", tier: "high", hardwareTier: "ultra" });
    expect(result.reasons).toContain("encoder-verified");
    expect(result.reasons).toContain("encoder-stepped-down");
    expect(result.probes).toEqual([
      { presetId: "quality-ultra", outcome: "unsupported" },
      { presetId: "quality-sharp", outcome: "unsupported" },
      { presetId: "quality-motion", outcome: "supported" }
    ]);
  });

  it("DR-03 rejects warnings above balanced and accepts them from balanced down", async () => {
    const high = completedResult(
      await run(deps({ getCapabilities: async () => caps({ memoryGb: 5 }), inspect: sequence(["warning"]) }))
    );
    expect(high.probes).toEqual([
      { presetId: "quality-sharp", outcome: "warning" },
      { presetId: "quality-motion", outcome: "warning" },
      { presetId: "quality-balanced", outcome: "warning" }
    ]);
    expect(high).toMatchObject({ presetId: "quality-balanced", tier: "standard" });
    expect(high.reasons).toContain("encoder-warning");
    expect(high.reasons).toContain("encoder-stepped-down");
    expect(high.reasons).not.toContain("encoder-verified");

    const entry = completedResult(
      await run(deps({ getCapabilities: async () => caps({ memoryGb: 2 }), inspect: sequence(["warning"]) }))
    );
    expect(entry).toMatchObject({ presetId: "quality-lightweight", tier: "entry" });
    expect(entry.reasons).toContain("encoder-warning");
    expect(entry.reasons).not.toContain("encoder-stepped-down");
  });

  it("DR-04 fails on an error report without further probes", async () => {
    const inspect = sequence(["error", "supported"]);
    await expect(run(deps({ inspect }))).resolves.toEqual(failed("probe-error"));
    expect(inspect).toHaveBeenCalledTimes(1);
  });

  it("DR-05 converts an inspect rejection into probe-error", async () => {
    const inspect = vi.fn(async (): Promise<NativeEncoderCompatibilityReport> => {
      throw new Error("native failure");
    });
    await expect(run(deps({ inspect }))).resolves.toEqual(failed("probe-error"));
    expect(inspect).toHaveBeenCalledTimes(1);
  });

  it("DR-06 times out a probe after 8 seconds without further probes", async () => {
    const inspect = vi.fn(() => new Promise<NativeEncoderCompatibilityReport>(() => {}));
    const tracked = track(run(deps({ inspect })));
    await vi.advanceTimersByTimeAsync(7_999);
    expect(tracked.outcome).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(tracked.outcome).toEqual(failed("timeout"));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(inspect).toHaveBeenCalledTimes(1);
  });

  it("DR-07 cuts off at the 20 second budget", async () => {
    const inspect = vi.fn(
      (profile: StudioProfile) =>
        new Promise<NativeEncoderCompatibilityReport>((resolve) => {
          setTimeout(() => resolve(reportFor(profile, "unsupported")), 7_000);
        })
    );
    const tracked = track(run(deps({ inspect })));
    await vi.advanceTimersByTimeAsync(19_999);
    expect(tracked.outcome).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(tracked.outcome).toEqual(failed("timeout"));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(inspect).toHaveBeenCalledTimes(3);
  });

  it("DR-07 issues no probe once the budget is already spent", async () => {
    let clock = 0;
    const inspect = vi.fn(async (profile: StudioProfile) => {
      clock += 20_000;
      return reportFor(profile, "unsupported");
    });
    await expect(run(deps({ inspect, now: () => clock }))).resolves.toEqual(failed("timeout"));
    expect(inspect).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["null", async () => null],
    [
      "rejection",
      async (): Promise<DeviceCapabilityReport | null> => {
        throw new Error("native failure");
      }
    ]
  ])("DR-08 reports capabilities-unavailable on %s", async (_name, getCapabilities) => {
    const inspect = sequence(["supported"]);
    await expect(run(deps({ getCapabilities, inspect }))).resolves.toEqual(failed("capabilities-unavailable"));
    expect(inspect).not.toHaveBeenCalled();
  });

  it("DR-08 reports capabilities-unavailable after 3 seconds", async () => {
    const inspect = sequence(["supported"]);
    const tracked = track(
      run(deps({ getCapabilities: () => new Promise<DeviceCapabilityReport | null>(() => {}), inspect }))
    );
    await vi.advanceTimersByTimeAsync(2_999);
    expect(tracked.outcome).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(tracked.outcome).toEqual(failed("capabilities-unavailable"));
    expect(inspect).not.toHaveBeenCalled();
  });

  it("DR-09 reports insufficient-signals for fallback confidence", async () => {
    const inspect = sequence(["supported"]);
    await expect(
      run(deps({ getCapabilities: async () => caps({ memoryGb: null, cpuCores: null }), inspect }))
    ).resolves.toEqual(failed("insufficient-signals"));
    expect(inspect).not.toHaveBeenCalled();
  });

  it("DR-10 reports no-supported-preset after the whole ladder", async () => {
    const inspect = sequence(["unsupported"]);
    await expect(run(deps({ inspect }))).resolves.toEqual(failed("no-supported-preset"));
    expect(inspect).toHaveBeenCalledTimes(5);
  });

  it("DR-11 supersedes when canContinue is false at the start", async () => {
    const inspect = sequence(["supported"]);
    await expect(run(deps({ inspect, canContinue: () => false }))).resolves.toEqual(failed("superseded"));
    expect(inspect).not.toHaveBeenCalled();
  });

  it("DR-11 supersedes when canContinue turns false between probes", async () => {
    let allowed = true;
    const inspect = vi.fn(async (profile: StudioProfile) => {
      allowed = false;
      return reportFor(profile, "unsupported");
    });
    await expect(run(deps({ inspect, canContinue: () => allowed }))).resolves.toEqual(failed("superseded"));
    expect(inspect).toHaveBeenCalledTimes(1);
  });

  it.each(["rootencoder", "mediacodec"] as const)("DR-12 keeps the %s publisher mode in candidates", async (mode) => {
    const inspect = sequence(["unsupported"]);
    const profile: StudioProfile = { ...createDefaultStudioProfile(), androidPublisherMode: mode };
    await run(deps({ inspect }), { profile });
    expect(inspect).toHaveBeenCalledTimes(5);
    for (const [candidate] of inspect.mock.calls) {
      expect(candidate.androidPublisherMode).toBe(mode);
    }
  });

  it("DR-13 probes swapped dimensions for a portrait profile", async () => {
    const profile: StudioProfile = {
      ...createDefaultStudioProfile(),
      quality: { ...qualityProfiles[0], id: "quality-custom", width: 720, height: 1280 }
    };
    const inspect = sequence(["unsupported", "supported"]);
    const result = completedResult(await run(deps({ inspect }), { profile }));
    expect(inspect.mock.calls.map(([candidate]) => [candidate.quality.width, candidate.quality.height])).toEqual([
      [1080, 1920],
      [1080, 1920]
    ]);
    expect(result.presetId).toBe("quality-sharp");
    expect(result.quality).toMatchObject({ width: 1080, height: 1920, fps: 30, videoBitrateKbps: 6000 });
  });

  it("DR-14 records only preset ids and outcomes for probes", async () => {
    const result = completedResult(await run(deps({ inspect: sequence(["unsupported", "supported"]) })));
    for (const probe of result.probes) {
      expect(Object.keys(probe).sort()).toEqual(["outcome", "presetId"]);
    }
    expect(JSON.stringify(result)).not.toContain("hardware-avc");
    expect(JSON.stringify(result)).not.toContain("hardware-aac");
  });

  it("DR-15 adopts quality-balanced on the default MockLiveCaster", async () => {
    const engine = new MockLiveCaster();
    const result = completedResult(
      await run(
        deps({
          getCapabilities: () => engine.getDeviceCapabilities(),
          inspect: (profile) => engine.inspectEncoder(profile)
        }),
        { enginePlatform: "mock" }
      )
    );
    expect(result).toMatchObject({ hardwareTier: "standard", tier: "standard", presetId: "quality-balanced" });
  });

  it("DR-16 stops an initial run after three unsupported probes", async () => {
    const inspect = sequence(["unsupported", "unsupported", "unsupported", "supported"]);
    await expect(run(deps({ inspect }), { trigger: "initial" })).resolves.toEqual(failed("no-supported-preset"));
    expect(inspect).toHaveBeenCalledTimes(3);
  });
});
