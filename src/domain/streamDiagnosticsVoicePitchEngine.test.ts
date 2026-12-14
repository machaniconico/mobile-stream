import { describe, expect, it } from "vitest";
import {
  normalizeNativeRuntimeAudioProcessing,
  type NativeRuntimeAudioProcessing,
  type NativeRuntimeNetwork,
  type NativeRuntimeTelemetry
} from "./nativeRuntime";
import { createDefaultStudioProfile } from "./profiles";
import { createReadinessReport } from "./readiness";
import { createDefaultScene } from "./scene";
import {
  createStreamDiagnosticReport,
  createStreamDiagnostics,
  formatStreamDiagnosticReport,
  serializeStreamDiagnosticReport
} from "./streamDiagnostics";
import { initialStreamState } from "./streamState";

// Acceptance tests for the voice pitch engine telemetry in stream diagnostics (PR B, SPEC §3.7 / §7.6).
// The four telemetry keys are not part of the pre-change type surface, so they are read and written through records.

const RUNTIME_UPDATED_AT = Date.parse("2026-06-23T00:00:04.000Z");
const REPORT_NOW = new Date("2026-06-23T00:00:06.000Z");
const REPORT_LINE_PREFIX = "- Native voice pitch engine:";

const runtimeNetwork: NativeRuntimeNetwork = {
  status: "available",
  transport: "wifi",
  constrained: false,
  metered: false,
  expensive: false,
  downstreamKbps: 80_000,
  upstreamKbps: 20_000,
  changeCount: 0,
  changedAt: 900,
  sampledAt: 1_000
};

const audioProcessingWith = (fields: Record<string, unknown>): NativeRuntimeAudioProcessing =>
  normalizeNativeRuntimeAudioProcessing(fields as unknown as Partial<NativeRuntimeAudioProcessing>);

const runtimeTelemetry = (audio: Record<string, unknown> | null, updatedAt = RUNTIME_UPDATED_AT): NativeRuntimeTelemetry => ({
  platform: "android",
  runtimeStatus: "live",
  updatedAt,
  stale: false,
  elapsedSeconds: 10,
  videoFrames: 300,
  encodedBytes: 1_000_000,
  droppedFrames: 0,
  publisher: {
    state: "published",
    videoEncoderBackend: "mediacodec-h264",
    audioEncoderBackend: "mediacodec-aac",
    reconnectAttempts: 0,
    sentVideoFrames: 300,
    sentAudioFrames: 500,
    droppedVideoFrames: 0,
    droppedAudioFrames: 0,
    bytesWritten: 1_000_000,
    cacheSize: 120,
    itemsInCache: 0,
    congested: false,
    lastError: ""
  },
  encoderProbe: {
    status: "pass",
    checkedAt: 900,
    activeEncoderInstancesVerified: true,
    videoEncodedOutputCount: 300,
    audioEncodedOutputCount: 500,
    videoBackend: "mediacodec-h264",
    audioBackend: "mediacodec-aac",
    videoCodecName: "h264",
    audioCodecName: "aac",
    videoMime: "video/avc",
    audioMime: "audio/mp4a-latm",
    videoConfigured: true,
    audioConfigured: true,
    videoColorFormat: "surface",
    videoBitrateMode: "cbr",
    videoWidth: 1280,
    videoHeight: 720,
    videoFps: 30,
    videoMeasuredFps: 29.97,
    videoMeasuredFrameIntervalSampleCount: 119,
    audioSampleRate: 48_000,
    audioChannelCount: 2,
    message: "pass"
  },
  device: {
    thermalState: "nominal",
    thermalStatusCode: 0,
    batteryLevelPercent: 80,
    charging: false,
    lowPowerMode: false,
    powerSource: "battery",
    memoryPressureState: "normal",
    availableMemoryBytes: 1_000_000_000,
    memoryThresholdBytes: 100_000_000,
    network: runtimeNetwork,
    sampledAt: 1_000
  },
  composition: {
    status: "screen-only",
    appliedCount: 0,
    skippedCount: 0,
    skippedKinds: [],
    message: "screen only"
  },
  continuity: {
    status: "healthy",
    videoStalled: false,
    audioStalled: false,
    videoLastAdvancedAt: 1_000,
    audioLastAdvancedAt: 1_000,
    videoStallDurationMs: 0,
    audioStallDurationMs: 0,
    videoStallCount: 0,
    audioStallCount: 0,
    maxVideoStallDurationMs: 0,
    maxAudioStallDurationMs: 0,
    stallThresholdMs: 5_000
  },
  avSync: {
    status: "in-sync",
    latestVideoTimestampMs: 1_000,
    latestAudioTimestampMs: 1_000,
    skewMs: 0,
    maxAbsSkewMs: 0,
    sampleCount: 100,
    outOfSyncSampleCount: 0,
    outOfSyncIncidentCount: 0,
    criticalIncidentCount: 0,
    consecutiveOutOfSyncSamples: 0,
    maxConsecutiveOutOfSyncSamples: 0,
    warningThresholdMs: 150,
    criticalThresholdMs: 500,
    critical: false
  },
  message: "Live",
  ...(audio ? { audioProcessing: audioProcessingWith(audio) } : {})
});

const diagnosticsFor = (nativeRuntime: NativeRuntimeTelemetry | null) => {
  const scene = createDefaultScene();
  const profile = createDefaultStudioProfile();
  return createStreamDiagnostics(
    scene,
    profile,
    createReadinessReport(scene, profile),
    {
      state: { status: "live" },
      health: { ...initialStreamState.health },
      nativeRuntime
    },
    [],
    [],
    [],
    [],
    null,
    { now: REPORT_NOW }
  );
};

const reportLines = (nativeRuntime: NativeRuntimeTelemetry | null): string[] =>
  formatStreamDiagnosticReport(createStreamDiagnosticReport(diagnosticsFor(nativeRuntime), REPORT_NOW)).split("\n");

const audioOf = (value: unknown): Record<string, unknown> | undefined =>
  (value as { audioProcessing?: Record<string, unknown> } | null | undefined)?.audioProcessing;

describe("voice pitch engine telemetry in stream diagnostics", () => {
  it("carries the voice pitch engine telemetry through diagnostics sanitization", () => {
    const diagnostics = diagnosticsFor(
      runtimeTelemetry({
        micEffectsVoicePitchEngineRequested: "signalsmith",
        micEffectsVoicePitchEngineActive: "signalsmith",
        micEffectsVoicePitchEngineFallbackReason: "",
        micEffectsVoicePitchEngineFailureCount: 4
      })
    );
    const audio = audioOf(diagnostics.nativeRuntime);

    expect(audio).toMatchObject({
      micEffectsVoicePitchEngineRequested: "signalsmith",
      micEffectsVoicePitchEngineActive: "signalsmith",
      micEffectsVoicePitchEngineFallbackReason: "",
      micEffectsVoicePitchEngineFailureCount: 4
    });

    // The exported JSON keeps the same four values.
    const exported = JSON.parse(
      serializeStreamDiagnosticReport(createStreamDiagnosticReport(diagnostics, REPORT_NOW))
    ) as { diagnostics: { nativeRuntime: unknown } };
    expect(audioOf(exported.diagnostics.nativeRuntime)).toMatchObject({
      micEffectsVoicePitchEngineRequested: "signalsmith",
      micEffectsVoicePitchEngineActive: "signalsmith",
      micEffectsVoicePitchEngineFallbackReason: "",
      micEffectsVoicePitchEngineFailureCount: 4
    });

    // Telemetry that was never reported sanitizes to the legacy defaults instead of disappearing.
    expect(audioOf(diagnosticsFor(runtimeTelemetry({})).nativeRuntime)).toMatchObject({
      micEffectsVoicePitchEngineRequested: "legacy",
      micEffectsVoicePitchEngineActive: "legacy",
      micEffectsVoicePitchEngineFallbackReason: "",
      micEffectsVoicePitchEngineFailureCount: 0
    });
  });

  it("omits the voice pitch engine report line for default telemetry", () => {
    const withDefaults = reportLines(
      runtimeTelemetry({
        micEffectsVoicePitchEngineRequested: "legacy",
        micEffectsVoicePitchEngineActive: "legacy",
        micEffectsVoicePitchEngineFallbackReason: "",
        micEffectsVoicePitchEngineFailureCount: 0
      })
    );
    const withoutFields = reportLines(runtimeTelemetry({}));
    const withoutRuntime = reportLines(null);

    for (const lines of [withDefaults, withoutFields, withoutRuntime]) {
      expect(lines.some((line) => line.includes("Native voice pitch engine"))).toBe(false);
    }
    // The neighbouring DSP latency line is still reported, so the report body itself is intact.
    expect(withDefaults.some((line) => line.startsWith("- Native mic DSP latency:"))).toBe(true);
  });

  it("reports the voice pitch engine line when telemetry is not default", () => {
    const lines = reportLines(
      runtimeTelemetry({
        micEffectsVoicePitchEngineRequested: "signalsmith",
        micEffectsVoicePitchEngineActive: "legacy",
        micEffectsVoicePitchEngineFallbackReason: "engine-create-failed",
        micEffectsVoicePitchEngineFailureCount: 0
      })
    );
    const matching = lines.filter((line) => line.includes("Native voice pitch engine"));

    expect(matching).toEqual([
      `${REPORT_LINE_PREFIX} requested signalsmith / active legacy / fallback engine-create-failed / failures 0`
    ]);
    // The line directly follows the native mic DSP latency line.
    const latencyIndex = lines.findIndex((line) => line.startsWith("- Native mic DSP latency:"));
    expect(latencyIndex).toBeGreaterThanOrEqual(0);
    expect(lines[latencyIndex + 1]).toBe(matching[0]);

    const active = reportLines(
      runtimeTelemetry({
        micEffectsVoicePitchEngineRequested: "signalsmith",
        micEffectsVoicePitchEngineActive: "signalsmith",
        micEffectsVoicePitchEngineFallbackReason: "",
        micEffectsVoicePitchEngineFailureCount: 2
      })
    );
    expect(active).toContain(`${REPORT_LINE_PREFIX} requested signalsmith / active signalsmith / fallback none / failures 2`);
  });
});
