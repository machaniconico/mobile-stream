import { describe, expect, it } from "vitest";
import {
  normalizeNativeRuntimeAudioProcessing,
  type NativeRuntimeAudioProcessing,
  type NativeRuntimeNetwork,
  type NativeRuntimeTelemetry
} from "./nativeRuntime";
import { createNativeRuntimeSessionSummary, normalizeNativeRuntimeSessionSummary } from "./streamSessionSummary";

// Acceptance tests for the voice pitch engine telemetry carried in the session runtime summary (PR B, SPEC §3.6 / §7.4).
// The four telemetry keys are not part of the pre-change type surface, so they are read and written through records.

const RUNTIME_UPDATED_AT = Date.parse("2026-06-23T00:00:04.000Z");
const TELEMETRY_KEYS = [
  "micEffectsVoicePitchEngineRequested",
  "micEffectsVoicePitchEngineActive",
  "micEffectsVoicePitchEngineFallbackReason",
  "micEffectsVoicePitchEngineFailureCount"
] as const;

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

const asRecord = (value: unknown): Record<string, unknown> => value as Record<string, unknown>;

const pickTelemetry = (value: unknown): Record<string, unknown> => {
  const record = asRecord(value);
  return Object.fromEntries(TELEMETRY_KEYS.map((key) => [key, record[key]]));
};

const signalsmithTelemetry = {
  micEffectsVoicePitchEngineRequested: "signalsmith",
  micEffectsVoicePitchEngineActive: "signalsmith",
  micEffectsVoicePitchEngineFallbackReason: "",
  micEffectsVoicePitchEngineFailureCount: 3
};

describe("voice pitch engine telemetry in the session runtime summary", () => {
  it("bakes the voice pitch engine telemetry into the session runtime summary", () => {
    const summary = createNativeRuntimeSessionSummary(runtimeTelemetry(signalsmithTelemetry));

    expect(summary).not.toBeNull();
    expect(pickTelemetry(summary)).toEqual({
      micEffectsVoicePitchEngineRequested: "signalsmith",
      micEffectsVoicePitchEngineActive: "signalsmith",
      micEffectsVoicePitchEngineFallbackReason: "",
      micEffectsVoicePitchEngineFailureCount: 3
    });

    const fellBack = createNativeRuntimeSessionSummary(
      runtimeTelemetry({
        micEffectsVoicePitchEngineRequested: "signalsmith",
        micEffectsVoicePitchEngineActive: "legacy",
        micEffectsVoicePitchEngineFallbackReason: "engine-create-failed",
        micEffectsVoicePitchEngineFailureCount: 0
      })
    );
    expect(pickTelemetry(fellBack)).toEqual({
      micEffectsVoicePitchEngineRequested: "signalsmith",
      micEffectsVoicePitchEngineActive: "legacy",
      micEffectsVoicePitchEngineFallbackReason: "engine-create-failed",
      micEffectsVoicePitchEngineFailureCount: 0
    });

    // The retained summary survives a JSON round trip (as persisted) and a second normalization.
    const persisted = JSON.parse(JSON.stringify(summary)) as unknown;
    expect(pickTelemetry(normalizeNativeRuntimeSessionSummary(persisted))).toEqual(pickTelemetry(summary));
  });

  it("normalizes legacy summaries without the fields to defaults", () => {
    const summary = createNativeRuntimeSessionSummary(runtimeTelemetry(signalsmithTelemetry));
    const legacyJson = JSON.parse(JSON.stringify(summary)) as Record<string, unknown>;
    for (const key of TELEMETRY_KEYS) {
      delete legacyJson[key];
    }
    for (const key of TELEMETRY_KEYS) {
      expect(key in legacyJson).toBe(false);
    }

    const normalized = normalizeNativeRuntimeSessionSummary(legacyJson);

    expect(normalized).not.toBeNull();
    expect(pickTelemetry(normalized)).toEqual({
      micEffectsVoicePitchEngineRequested: "legacy",
      micEffectsVoicePitchEngineActive: "legacy",
      micEffectsVoicePitchEngineFallbackReason: "",
      micEffectsVoicePitchEngineFailureCount: 0
    });

    // A summary created from a runtime without any audio processing block also lands on the defaults.
    expect(pickTelemetry(createNativeRuntimeSessionSummary(runtimeTelemetry(null)))).toEqual(
      pickTelemetry(normalized)
    );
  });

  it("preserves unrecognized active values as unknown", () => {
    const summary = createNativeRuntimeSessionSummary(
      runtimeTelemetry({
        micEffectsVoicePitchEngineRequested: "signalsmith",
        micEffectsVoicePitchEngineActive: "Signalsmith",
        micEffectsVoicePitchEngineFallbackReason: "secret-token",
        micEffectsVoicePitchEngineFailureCount: 1
      })
    );
    expect(asRecord(summary).micEffectsVoicePitchEngineActive).toBe("unknown");
    expect(asRecord(summary).micEffectsVoicePitchEngineFallbackReason).toBe("unknown");
    expect(JSON.stringify(summary)).not.toContain("secret-token");

    for (const unrecognized of ["Signalsmith", "", null, 1, {}, " signalsmith"]) {
      const persisted = JSON.parse(JSON.stringify(summary)) as Record<string, unknown>;
      persisted.micEffectsVoicePitchEngineActive = unrecognized;
      const normalized = normalizeNativeRuntimeSessionSummary(persisted);
      expect(asRecord(normalized).micEffectsVoicePitchEngineActive).toBe("unknown");
      // Normalizing again never launders the value back to legacy.
      const again = normalizeNativeRuntimeSessionSummary(JSON.parse(JSON.stringify(normalized)) as unknown);
      expect(asRecord(again).micEffectsVoicePitchEngineActive).toBe("unknown");
    }
  });
});
