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
import { createStreamDiagnostics } from "./streamDiagnostics";
import { createStreamSessionSummary, type StreamSessionSummary } from "./streamSessionSummary";
import { initialStreamState } from "./streamState";
import {
  createStreamValidationRun,
  normalizeStreamValidationRuns,
  summarizeStreamValidationEvidence,
  type StreamValidationRun
} from "./streamValidationEvidence";

// Acceptance tests for the voice pitch engine evidence carried by validation runs (PR B, SPEC §3.6 / §7.5).
// The four telemetry keys and the manifest key are not part of the pre-change type surface, so they are
// read and written through records.

// Fingerprint of the default-engine fixture below, measured on main@bcae0a5 before any voice pitch engine
// change. It must never be re-measured against the implementation (SPEC §9).
const GOLDEN_DEFAULT_ENGINE_FINGERPRINT = "svr1-3feb31f2-ayb";

const RUNTIME_UPDATED_AT = Date.parse("2026-06-23T00:00:04.000Z");
const RUN_NOW = new Date("2026-06-23T00:00:06.000Z");
const EVIDENCE_NOW = new Date("2026-06-23T00:02:00.000Z");
const TELEMETRY_KEYS = [
  "micEffectsVoicePitchEngineRequested",
  "micEffectsVoicePitchEngineActive",
  "micEffectsVoicePitchEngineFallbackReason",
  "micEffectsVoicePitchEngineFailureCount"
] as const;
const MANIFEST_KEY = "nativeRuntimeVoicePitchEngineActive";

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

// Without an explicit route the diagnostics stamp the wall clock into the run, which would make the fingerprint drift.
const FIXED_AUDIO_ROUTE = {
  route: "wired-headphones" as const,
  outputName: "Wired headphones",
  headphonesConnected: true,
  checkedAt: "2026-06-23T00:00:00.000Z",
  stale: false,
  summary: "Wired headphones route is active; headphones connected.",
  recommendation: "Keep headphones connected while self-monitoring is enabled."
};

const asRecord = (value: unknown): Record<string, unknown> => value as Record<string, unknown>;

const DEFAULT_AUDIO = {
  micEffectsEnabled: true,
  micEffectsPresetId: "broadcast",
  micSampleCount: 44_100,
  micLevelUpdatedAt: RUNTIME_UPDATED_AT
};

const withEngine = (engine: Record<string, unknown>) => ({ ...DEFAULT_AUDIO, ...engine });

const SIGNALSMITH_AUDIO = withEngine({
  micEffectsVoicePitchEngineRequested: "signalsmith",
  micEffectsVoicePitchEngineActive: "signalsmith",
  micEffectsVoicePitchEngineFallbackReason: "",
  micEffectsVoicePitchEngineFailureCount: 0
});

const healthSample = (elapsedSeconds: number) => ({
  at: new Date(Date.parse("2026-06-23T00:00:00.000Z") + elapsedSeconds * 1_000).toISOString(),
  status: "live" as const,
  elapsedSeconds,
  bitrateKbps: 3500,
  fps: 30,
  droppedFrames: 0,
  reconnectAttempts: 0
});

const diagnosticsFor = (
  nativeRuntime: NativeRuntimeTelemetry | null,
  status: "live" | "idle",
  sessionSummaries: StreamSessionSummary[] = []
) => {
  const scene = createDefaultScene();
  const profile = createDefaultStudioProfile();
  return createStreamDiagnostics(
    scene,
    profile,
    createReadinessReport(scene, profile),
    { state: { status }, health: { ...initialStreamState.health }, nativeRuntime },
    [],
    [],
    sessionSummaries,
    [],
    null,
    { now: RUN_NOW, audioRoute: FIXED_AUDIO_ROUTE }
  );
};

const runFrom = (diagnostics: ReturnType<typeof diagnosticsFor>, now: Date = RUN_NOW): StreamValidationRun =>
  createStreamValidationRun({
    diagnostics,
    devicePlatform: "android",
    deviceName: "Pixel 8 Pro",
    osVersion: "Android 15",
    appBuild: "rc-1",
    result: "pass",
    now
  });

const liveRun = (audio: Record<string, unknown>, now: Date = RUN_NOW): StreamValidationRun =>
  runFrom(diagnosticsFor(runtimeTelemetry(audio), "live"), now);

const retainedSession = (audio: Record<string, unknown>): StreamSessionSummary => {
  const summary = createStreamSessionSummary({
    events: [],
    healthSamples: [healthSample(0), healthSample(5)],
    target: { bitrateKbps: 3500, fps: 30 },
    endReason: "stopped",
    endedAt: new Date("2026-06-23T00:00:05.000Z"),
    nativeRuntime: runtimeTelemetry(audio)
  });
  if (!summary) {
    throw new Error("Expected a retained session summary.");
  }
  return summary;
};

const retainedRun = (audio: Record<string, unknown>): StreamValidationRun =>
  runFrom(diagnosticsFor(null, "idle", [retainedSession(audio)]));

const runtimeOf = (run: StreamValidationRun | undefined): Record<string, unknown> => {
  const nativeRuntime = run?.nativeRuntime;
  if (!nativeRuntime) {
    throw new Error("Expected native runtime evidence on the run.");
  }
  return asRecord(nativeRuntime);
};

const withoutTelemetryKeys = (run: StreamValidationRun): StreamValidationRun => {
  const copy = JSON.parse(JSON.stringify(run)) as StreamValidationRun;
  const nativeRuntime = asRecord(copy.nativeRuntime);
  for (const key of TELEMETRY_KEYS) {
    delete nativeRuntime[key];
  }
  return copy;
};

const normalizeOne = (value: unknown): StreamValidationRun => {
  const [run] = normalizeStreamValidationRuns([value]);
  if (!run) {
    throw new Error("Expected the run to survive normalization.");
  }
  return run;
};

describe("voice pitch engine evidence on validation runs", () => {
  it("records the active engine on a run captured while live", () => {
    const run = liveRun(SIGNALSMITH_AUDIO);

    expect(run.nativeRuntime).not.toBeNull();
    expect(runtimeOf(run)).toMatchObject({
      micEffectsVoicePitchEngineRequested: "signalsmith",
      micEffectsVoicePitchEngineActive: "signalsmith",
      micEffectsVoicePitchEngineFallbackReason: "",
      micEffectsVoicePitchEngineFailureCount: 0
    });

    // The value survives the normalization pass that stored runs go through.
    expect(runtimeOf(normalizeOne(JSON.parse(JSON.stringify(run))))).toMatchObject({
      micEffectsVoicePitchEngineActive: "signalsmith"
    });
  });

  it("records the active engine from the retained session summary after stop", () => {
    const diagnostics = diagnosticsFor(null, "idle", [retainedSession(SIGNALSMITH_AUDIO)]);
    // After stop there is no current runtime; only the retained session summary remains.
    expect(diagnostics.nativeRuntime).toBeNull();
    expect(diagnostics.session.lastSummary).not.toBeNull();

    const run = runFrom(diagnostics);

    expect(run.nativeRuntimeSessionId).toBe(diagnostics.session.lastSummary?.id);
    expect(runtimeOf(run)).toMatchObject({ micEffectsVoicePitchEngineActive: "signalsmith" });
    expect(runtimeOf(normalizeOne(JSON.parse(JSON.stringify(run))))).toMatchObject({
      micEffectsVoicePitchEngineActive: "signalsmith"
    });
  });

  it("keeps the fingerprint of default-engine runs identical to the pre-change value", () => {
    const run = liveRun(DEFAULT_AUDIO);
    expect(run.fingerprint).toBe(GOLDEN_DEFAULT_ENGINE_FINGERPRINT);

    // Explicit default telemetry hashes the same as telemetry that was never reported.
    expect(
      liveRun(
        withEngine({
          micEffectsVoicePitchEngineRequested: "legacy",
          micEffectsVoicePitchEngineActive: "legacy",
          micEffectsVoicePitchEngineFallbackReason: "",
          micEffectsVoicePitchEngineFailureCount: 0
        })
      ).fingerprint
    ).toBe(GOLDEN_DEFAULT_ENGINE_FINGERPRINT);

    // A stored run without the four keys re-normalizes to the same fingerprint.
    const stripped = withoutTelemetryKeys(run);
    for (const key of TELEMETRY_KEYS) {
      expect(key in asRecord(stripped.nativeRuntime)).toBe(false);
    }
    expect(normalizeOne(stripped).fingerprint).toBe(GOLDEN_DEFAULT_ENGINE_FINGERPRINT);
    expect(normalizeOne(JSON.parse(JSON.stringify(run))).fingerprint).toBe(GOLDEN_DEFAULT_ENGINE_FINGERPRINT);
  });

  it("changes the fingerprint when the engine telemetry is not default", () => {
    const defaultFingerprint = liveRun(DEFAULT_AUDIO).fingerprint;
    const variants: Array<[string, Record<string, unknown>]> = [
      ["active signalsmith", { micEffectsVoicePitchEngineActive: "signalsmith" }],
      ["requested signalsmith", { micEffectsVoicePitchEngineRequested: "signalsmith" }],
      ["failures 1", { micEffectsVoicePitchEngineFailureCount: 1 }],
      ["non-empty fallback reason", { micEffectsVoicePitchEngineFallbackReason: "engine-create-failed" }],
      ["unrecognized active value", { micEffectsVoicePitchEngineActive: "Signalsmith" }]
    ];

    const fingerprints = variants.map(([label, engine]) => {
      const fingerprint = liveRun(withEngine(engine)).fingerprint;
      expect(fingerprint, label).not.toBe(defaultFingerprint);
      return fingerprint;
    });
    expect(new Set(fingerprints).size).toBe(new Set(variants.map(([label]) => label)).size);

    // Normalizing the stored run recomputes the same differing fingerprint.
    const signalsmith = liveRun(SIGNALSMITH_AUDIO);
    expect(normalizeOne(JSON.parse(JSON.stringify(signalsmith))).fingerprint).toBe(signalsmith.fingerprint);
  });

  it("keeps unrecognized engine telemetry through normalization", () => {
    const run = liveRun(withEngine({ micEffectsVoicePitchEngineActive: "Signalsmith" }));
    expect(runtimeOf(run).micEffectsVoicePitchEngineActive).toBe("unknown");

    const roundTripped = normalizeStreamValidationRuns(JSON.parse(JSON.stringify([run])) as unknown);
    expect(roundTripped).toHaveLength(1);
    expect(runtimeOf(roundTripped[0]).micEffectsVoicePitchEngineActive).toBe("unknown");

    // A hand-edited record with a near-miss spelling is demoted to unknown, never back to legacy.
    for (const nearMiss of ["Signalsmith", " signalsmith", "signalsmith ", "", null, 1, {}]) {
      const edited = JSON.parse(JSON.stringify(liveRun(SIGNALSMITH_AUDIO))) as StreamValidationRun;
      asRecord(edited.nativeRuntime).micEffectsVoicePitchEngineActive = nearMiss;
      expect(runtimeOf(normalizeOne(edited)).micEffectsVoicePitchEngineActive).toBe("unknown");
    }
  });

  it("exposes the active engine on the evidence run manifest", () => {
    const signalsmithRun = liveRun(SIGNALSMITH_AUDIO, new Date("2026-06-23T00:00:06.000Z"));
    const legacyRun = liveRun(DEFAULT_AUDIO, new Date("2026-06-23T00:00:07.000Z"));
    const unknownRun = liveRun(
      withEngine({ micEffectsVoicePitchEngineActive: "Signalsmith" }),
      new Date("2026-06-23T00:00:08.000Z")
    );
    const noRuntimeRun = runFrom(diagnosticsFor(null, "idle"), new Date("2026-06-23T00:00:09.000Z"));
    expect(noRuntimeRun.nativeRuntime).toBeNull();

    const runs = [signalsmithRun, legacyRun, unknownRun, noRuntimeRun];
    expect(new Set(runs.map((run) => run.id)).size).toBe(runs.length);
    const manifest = summarizeStreamValidationEvidence(runs, { now: EVIDENCE_NOW }).runManifest;
    const manifestValue = (run: StreamValidationRun) =>
      asRecord(manifest.find((item) => item.id === run.id))[MANIFEST_KEY];

    expect(manifest).toHaveLength(runs.length);
    expect(manifestValue(signalsmithRun)).toBe("signalsmith");
    expect(manifestValue(signalsmithRun)).toBe(runtimeOf(signalsmithRun).micEffectsVoicePitchEngineActive);
    expect(manifestValue(legacyRun)).toBe("legacy");
    expect(manifestValue(unknownRun)).toBe("unknown");
    expect(manifestValue(unknownRun)).toBe(runtimeOf(unknownRun).micEffectsVoicePitchEngineActive);
    // A run without native runtime evidence reports the legacy default.
    expect(manifestValue(noRuntimeRun)).toBe("legacy");
  });

  it("leaves evidence pass results independent of the engine telemetry", () => {
    const legacyRun = liveRun(DEFAULT_AUDIO);
    const experimentalRuns = [
      liveRun(SIGNALSMITH_AUDIO),
      liveRun(
        withEngine({
          micEffectsVoicePitchEngineRequested: "signalsmith",
          micEffectsVoicePitchEngineActive: "legacy",
          micEffectsVoicePitchEngineFallbackReason: "build-flag-disabled",
          micEffectsVoicePitchEngineFailureCount: 2
        })
      ),
      liveRun(withEngine({ micEffectsVoicePitchEngineActive: "Signalsmith" }))
    ];
    // The telemetry really differs between the runs being compared.
    expect(runtimeOf(experimentalRuns[0]).micEffectsVoicePitchEngineActive).toBe("signalsmith");
    expect(experimentalRuns[0]?.fingerprint).not.toBe(legacyRun.fingerprint);

    const passFields = (run: StreamValidationRun) => {
      const summary = summarizeStreamValidationEvidence([run], { now: EVIDENCE_NOW });
      const topLevel = Object.fromEntries(
        Object.entries(summary).filter(
          ([key, value]) => key !== "fingerprint" && ["number", "boolean", "string"].includes(typeof value)
        )
      );
      const manifest = summary.runManifest.map((item) =>
        Object.fromEntries(
          Object.entries(item).filter(([key]) => key !== "fingerprint" && key !== MANIFEST_KEY)
        )
      );
      return {
        runResult: run.result,
        runDiagnosticStatus: run.diagnosticStatus,
        runAudioStatus: run.audio?.status ?? null,
        topLevel,
        manifest,
        latestRunResult: summary.latestRun?.result ?? null
      };
    };

    const expected = passFields(legacyRun);
    for (const run of experimentalRuns) {
      expect(passFields(run)).toEqual(expected);
    }
  });
});
