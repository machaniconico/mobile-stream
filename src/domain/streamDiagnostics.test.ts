import { describe, expect, it } from "vitest";
import { assessPlatformPublishingFreshness } from "./platformPublishingFreshness";
import { createDefaultLiveCaptionState, ingestLiveCaptionCue, setLiveCaptionStatus, updateLiveCaptionSettings } from "./liveCaption";
import { applyDestinationPreset, createDefaultStudioProfile, redactStreamKey } from "./profiles";
import { createPublicLaunchChecklist } from "./publicLaunchChecklist";
import { createReadinessReport } from "./readiness";
import {
  describeLive2DRendererTelemetry,
  formatLive2DPoseMetricLabel,
  formatLive2DRendererMetric,
  hasLive2DReleaseProof,
  sanitizeLive2DExportTree
} from "./live2dRendererEvidence";
import { createSupportBundle, formatSupportBundle, serializeSupportBundle } from "./supportBundle";
import { createDefaultScene, createLiveCaptionTextSource, setVisibility, updateSource } from "./scene";
import {
  createStreamDiagnosticReport,
  createStreamDiagnostics,
  formatBroadcastPcmMeter,
  formatStreamDiagnosticReport,
  serializeStreamDiagnosticReport
} from "./streamDiagnostics";
import { createStreamAudioLevelSample, createStreamSessionSummary } from "./streamSessionSummary";
import { createStreamStartPreflightReport } from "./streamStartPreflight";
import { createStreamValidationRun } from "./streamValidationEvidence";
import { initialStreamState, type StreamHealth } from "./streamState";
import type { NativeRuntimeTelemetry } from "./nativeRuntime";

const health = (update: Partial<StreamHealth> = {}): StreamHealth => ({
  ...initialStreamState.health,
  ...update
});
const demoStreamKey = "stream-demo";
const nativeReadyAvatarUri = "file:///private/var/mobile/Containers/Shared/AppGroup/ABCDEF/avatar.png";
const nativeReadyScene = () =>
  updateSource(setVisibility(createDefaultScene(), "source-background", false), "source-avatar", (source) =>
    source.kind === "pngtuber"
      ? {
          ...source,
          imageUri: nativeReadyAvatarUri
        }
      : source
  );

const healthyContinuity = (
  overrides: Partial<NonNullable<NativeRuntimeTelemetry["continuity"]>> = {}
): NonNullable<NativeRuntimeTelemetry["continuity"]> => ({
  status: "healthy",
  videoStalled: false,
  audioStalled: false,
  videoLastAdvancedAt: Date.parse("2026-06-23T00:00:09.800Z"),
  audioLastAdvancedAt: Date.parse("2026-06-23T00:00:09.900Z"),
  videoStallDurationMs: 200,
  audioStallDurationMs: 100,
  videoStallCount: 0,
  audioStallCount: 0,
  maxVideoStallDurationMs: 0,
  maxAudioStallDurationMs: 0,
  stallThresholdMs: 5_000,
  ...overrides
});

const healthyAvSync = (
  overrides: Partial<NonNullable<NativeRuntimeTelemetry["avSync"]>> = {}
): NonNullable<NativeRuntimeTelemetry["avSync"]> => ({
  status: "in-sync",
  latestVideoTimestampMs: 9_966,
  latestAudioTimestampMs: 9_958,
  skewMs: 8,
  maxAbsSkewMs: 34,
  sampleCount: 770,
  outOfSyncSampleCount: 0,
  outOfSyncIncidentCount: 0,
  criticalIncidentCount: 0,
  consecutiveOutOfSyncSamples: 0,
  maxConsecutiveOutOfSyncSamples: 0,
  warningThresholdMs: 150,
  criticalThresholdMs: 500,
  critical: false,
  ...overrides
});

const nativeRuntimeWithAudioProcessing = (
  audioProcessing: NativeRuntimeTelemetry["audioProcessing"]
): NativeRuntimeTelemetry => ({
  platform: "ios",
  runtimeStatus: "live",
  updatedAt: Date.parse("2026-06-23T00:00:10.000Z"),
  stale: false,
  elapsedSeconds: 10,
  videoFrames: 300,
  encodedBytes: 4_500_000,
  droppedFrames: 0,
  publisher: {
    state: "published",
    videoEncoderBackend: "videotoolbox-h264",
    audioEncoderBackend: "audiotoolbox-aac",
    reconnectAttempts: 0,
    sentVideoFrames: 300,
    sentAudioFrames: 470,
    droppedVideoFrames: 0,
    droppedAudioFrames: 0,
    bytesWritten: 4_500_000,
    cacheSize: 120,
    itemsInCache: 0,
    congested: false,
    lastError: ""
  },
  composition: {
    status: "applied",
    appliedCount: 4,
    appliedKinds: ["caption", "chat", "pngtuber", "text"],
    skippedCount: 0,
    skippedKinds: [],
    stillImageAssetCount: 1,
    stillImageAssetLoadedCount: 1,
    stillImageAssetMissingCount: 0,
    stillImageAssetMissingKinds: [],
    stillImageAssetDecodedCount: 1,
    stillImageAssetDecodedPixelCount: 921_600,
    stillImageAssetCompositedCount: 1,
    stillImageAssetCompositedPixelCount: 921_600,
    runtimeCompositorBackend: "ios-replaykit-coregraphics",
    runtimeCompositedFrameCount: 300,
    runtimeDroppedFrameCount: 0,
    runtimeCompositionFailureCount: 0,
    stillImageAssetAppGroupCount: 1,
    stillImageAssetAppGroupLoadedCount: 1,
    stillImageAssetAppGroupDecodedCount: 1,
    stillImageAssetAppGroupDecodedPixelCount: 921_600,
    stillImageAssetAppGroupCompositedCount: 1,
    stillImageAssetAppGroupCompositedPixelCount: 921_600,
    message: "Native overlays applied"
  },
  audioProcessing,
  continuity: healthyContinuity(),
  avSync: healthyAvSync(),
  message: "Native runtime live"
});

const nativeRuntimeWithHealthyVrm = (
  overrides: Partial<NativeRuntimeTelemetry["composition"]> = {}
): NativeRuntimeTelemetry => {
  const runtime = nativeRuntimeWithAudioProcessing(nativeAudioProcessing());
  return {
    ...runtime,
    composition: {
      ...runtime.composition,
      vrmSourceCount: 1,
      vrmPosePayloadCount: 1,
      vrmActivePoseCount: 1,
      vrmMissingPoseCount: 0,
      vrmModelUriCount: 1,
      vrmRuntimeStatuses: ["active"],
      vrmRendererStatus: "ready",
      vrmRendererBackend: "filament-metal",
      vrmModelLoadedCount: 0,
      vrmRenderedSourceCount: 1,
      vrmRenderMissingCount: 0,
      vrmRenderFailureCount: 0,
      vrmRenderAttemptCount: 3,
      vrmRenderSuccessCount: 3,
      vrmRenderFailureAttemptCount: 0,
      vrmRenderCoalescedRequestCount: 8,
      vrmLastRenderDurationMs: 180,
      vrmMaxRenderDurationMs: 260,
      vrmLastRenderFailureCode: "none",
      ...overrides
    }
  };
};

const nativeRuntimeWithHealthyLive2D = (
  platform: NativeRuntimeTelemetry["platform"] = "ios",
  overrides: Partial<NativeRuntimeTelemetry["composition"]> = {}
): NativeRuntimeTelemetry => {
  const runtime = nativeRuntimeWithAudioProcessing(nativeAudioProcessing());
  const android = platform === "android";
  return {
    ...runtime,
    platform,
    publisher: {
      ...runtime.publisher,
      videoEncoderBackend: android ? "mediacodec-h264" : "videotoolbox-h264",
      audioEncoderBackend: android ? "mediacodec-aac" : "audiotoolbox-aac"
    },
    composition: {
      ...runtime.composition,
      runtimeCompositorBackend: android ? "android-canvas-mediacodec" : "ios-replaykit-coregraphics",
      live2dSourceCount: 1,
      live2dPosePayloadCount: 1,
      live2dActivePoseCount: 1,
      live2dMissingPoseCount: 0,
      live2dRuntimeStatuses: ["active"],
      live2dRendererStatus: "ready",
      live2dRendererBackend: android ? "cubism-native-opengles" : "cubism-native-metal",
      live2dSdkAvailable: true,
      live2dSdkCoreVersion: 83_886_080,
      live2dSdkFingerprintVerified: true,
      live2dSdkMode: "release",
      live2dSdkReleaseTrustVerified: true,
      live2dModelLoadedCount: 1,
      live2dRenderedSourceCount: 1,
      live2dRenderMissingCount: 0,
      live2dRenderFailureCount: 0,
      live2dRenderAttemptCount: 3,
      live2dRenderSuccessCount: 3,
      live2dRenderedPixelCount: 120_000,
      live2dPoseAppliedSourceCount: 1,
      live2dRenderCoalescedRequestCount: 8,
      live2dLastRenderDurationMs: 180,
      live2dMaxRenderDurationMs: 260,
      live2dLastRenderFailureCode: "none",
      message: "",
      ...overrides
    }
  };
};

const diagnosticsForRuntime = (nativeRuntime: NativeRuntimeTelemetry) => {
  const scene = createDefaultScene();
  const profile = createDefaultStudioProfile();
  return createStreamDiagnostics(scene, profile, createReadinessReport(scene, profile), {
    state: { status: "live" },
    health: health({ bitrateKbps: 3_500, fps: 30, message: "Live" }),
    nativeRuntime
  });
};

const nativeRuntimeCheckFor = (nativeRuntime: NativeRuntimeTelemetry) =>
  diagnosticsForRuntime(nativeRuntime).checks.find((check) => check.label === "Native runtime");

const live2dNumericFields = [
  "live2dSourceCount",
  "live2dPosePayloadCount",
  "live2dActivePoseCount",
  "live2dMissingPoseCount",
  "live2dSdkCoreVersion",
  "live2dModelLoadedCount",
  "live2dRenderedSourceCount",
  "live2dRenderMissingCount",
  "live2dRenderFailureCount",
  "live2dRenderAttemptCount",
  "live2dRenderSuccessCount",
  "live2dRenderedPixelCount",
  "live2dPoseAppliedSourceCount",
  "live2dRenderCoalescedRequestCount",
  "live2dLastRenderDurationMs",
  "live2dMaxRenderDurationMs",
  "live2dEvidenceSampleCount",
  "live2dEvidenceReadySampleCount"
] as const;

// Native telemetry is untyped at runtime, so these deliberately bypass the declared field types.
const untrustedComposition = (values: Record<string, unknown>) =>
  values as Partial<NativeRuntimeTelemetry["composition"]>;

const live2dExports = (nativeRuntime: NativeRuntimeTelemetry) => {
  const diagnostics = diagnosticsForRuntime(nativeRuntime);
  const report = createStreamDiagnosticReport(diagnostics);
  const json = serializeStreamDiagnosticReport(report);
  return {
    check: diagnostics.checks.find((check) => check.label === "Native runtime"),
    text: formatStreamDiagnosticReport(report),
    json,
    composition: JSON.parse(json).diagnostics.nativeRuntime.composition as Record<string, unknown>,
    metric: formatLive2DRendererMetric(nativeRuntime.composition)
  };
};

const live2dRendererReportLine = (nativeRuntime: NativeRuntimeTelemetry): string | undefined =>
  formatStreamDiagnosticReport(createStreamDiagnosticReport(diagnosticsForRuntime(nativeRuntime)))
    .split("\n")
    .find((line) => line.startsWith("- Composition Live2D renderer:"));

const nativeAudioProcessing = (overrides: Partial<NonNullable<NativeRuntimeTelemetry["audioProcessing"]>> = {}) => ({
  micEffectsEnabled: true,
  micEffectsPresetId: "broadcast",
  micEffectsProcessedFrames: 48,
  micEffectsProcessedSamples: 24_576,
  micEffectsGatedSamples: 0,
  micEffectsCompressedSamples: 6_144,
  micEffectsMaximumCompressorGainReductionDb: 5.5,
  micEffectsLimitedSamples: 2,
  monitorEnabled: true,
  monitorRunning: true,
  monitorVolume: 0.45,
  monitorHeadphonesOnly: true,
  monitorRoute: "wired-headphones",
  monitorOutputName: "Wired headphones",
  monitorHeadphonesConnected: true,
  monitorWrittenFrames: 24_576,
  monitorDroppedFrames: 0,
  monitorWrittenBuffers: 48,
  monitorDroppedBuffers: 0,
  monitorEstimatedLatencyMs: 0,
  monitorLatencySource: "",
  monitorLastError: "",
  ...overrides
});

describe("stream diagnostics", () => {
  it("combines readiness, target, and redacted publish URL details", () => {
    const scene = createDefaultScene();
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        streamKey: demoStreamKey
      }
    };
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "idle" },
      health: health()
    });

    expect(diagnostics.status).toBe("warn");
    expect(diagnostics.target.platform).toBe("YouTube Live");
    expect(diagnostics.target.host).toBe("a.rtmps.youtube.com");
    expect(diagnostics.target.publishUrlPreview).toContain(redactStreamKey(demoStreamKey));
    expect(diagnostics.target.publishUrlPreview).not.toContain(demoStreamKey);
    expect(diagnostics.telemetry.enginePlatform).toBe("unknown");
    expect(diagnostics.quality.estimatedUploadKbps).toBe(4535);
    expect(diagnostics.quality).toMatchObject({
      resolution: "1280x720",
      width: 1280,
      height: 720,
      fps: 30
    });
    expect(diagnostics.recovery.mode).toBe("idle");
    expect(diagnostics.recovery.attemptsRemaining).toBe(5);
    expect(diagnostics.platformPublishing.status).toBe("info");
    expect(diagnostics.platformPublishing.summary).toContain("No YouTube dashboard");
    expect(diagnostics.validation.status).toBe("needs-test");
    expect(diagnostics.validation.items.find((item) => item.id === "ingest-not-run")?.status).toBe("pending");
    expect(diagnostics.validationEvidence.status).toBe("none");
    expect(diagnostics.validationEvidence.totalRuns).toBe(0);
    expect(diagnostics.nativeComposition.status).toBe("warn");
    expect(diagnostics.nativeComposition.coverage).toBe("preview-only-overlays");
    expect(diagnostics.nativeComposition.assetIssueCount).toBe(1);
    expect(diagnostics.checks.some((check) => check.code === "native-composition-preview-only-overlays")).toBe(true);
    expect(diagnostics.textOverlay).toMatchObject({
      status: "pass",
      visibleSourceCount: 2,
      visibleManualSourceCount: 2,
      emptyVisibleManualSourceCount: 0,
      sensitiveContentIssueCount: 0
    });
    expect(diagnostics.checks.find((check) => check.code === "text-overlay-pass")?.status).toBe("pass");
  });

  it("retains the active engine platform from the native snapshot", () => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      platform: "mock",
      state: { status: "idle" },
      health: health()
    });

    expect(diagnostics.telemetry.enginePlatform).toBe("mock");
  });

  it("fails diagnostics when enabled live captions have no visible caption source", () => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health()
      },
      [],
      [],
      [],
      [],
      null,
      {
        liveCaption: updateLiveCaptionSettings(createDefaultLiveCaptionState(), { enabled: true })
      }
    );

    expect(diagnostics.liveCaption.status).toBe("fail");
    expect(diagnostics.checks.find((check) => check.code === "live-caption-fail")?.status).toBe("fail");
  });

  it("passes live caption diagnostics after a visible final caption cue", () => {
    const scene = {
      ...createDefaultScene(),
      sources: [...createDefaultScene().sources, createLiveCaptionTextSource()]
    };
    const profile = createDefaultStudioProfile();
    const readiness = createReadinessReport(scene, profile);
    const liveCaption = ingestLiveCaptionCue(
      setLiveCaptionStatus(updateLiveCaptionSettings(createDefaultLiveCaptionState(), { enabled: true }), "listening"),
      { text: "final caption", isFinal: true, timestampMs: 1000 },
      1000
    );
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health()
      },
      [],
      [],
      [],
      [],
      null,
      {
        liveCaption,
        now: 1200
      }
    );

    expect(diagnostics.liveCaption.status).toBe("pass");
    expect(diagnostics.liveCaption.finalCueCount).toBe(1);
    expect(diagnostics.checks.find((check) => check.code === "live-caption-pass")?.status).toBe("pass");
  });

  it("warns when the broadcast mic channel is muted", () => {
    const scene = createDefaultScene();
    const profile = {
      ...createDefaultStudioProfile(),
      broadcastMixer: {
        ...createDefaultStudioProfile().broadcastMixer,
        mic: {
          volume: 0,
          muted: true
        }
      }
    };
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "idle" },
      health: health()
    });

    expect(diagnostics.audio.broadcastMixerSummary).toContain("Mic muted");
    expect(diagnostics.checks.find((check) => check.code === "broadcast-mixer-mic-muted")?.status).toBe("warn");
  });

  it("fails diagnostics when every broadcast audio channel is silent", () => {
    const scene = createDefaultScene();
    const profile = {
      ...createDefaultStudioProfile(),
      broadcastMixer: {
        mic: { volume: 0, muted: true },
        appAudio: { volume: 0, muted: true },
        chatReadout: { volume: 0, muted: true }
      }
    };
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "idle" },
      health: health()
    });

    expect(diagnostics.status).toBe("fail");
    expect(diagnostics.checks.find((check) => check.code === "broadcast-mixer-silent")?.status).toBe("fail");
  });

  it("fails diagnostics when native mic limiting is above the public-stream threshold", () => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3500, fps: 30 }),
      nativeRuntime: nativeRuntimeWithAudioProcessing(
        nativeAudioProcessing({
          micEffectsProcessedSamples: 10_000,
          micEffectsCompressedSamples: 2_500,
          micEffectsMaximumCompressorGainReductionDb: 7.25,
          micEffectsLimitedSamples: 620
        })
      )
    });

    expect(diagnostics.audio.audioGuard.status).toBe("fail");
    expect(diagnostics.audio.audioGuard.nativeCompressedSamplePercent).toBe(25);
    expect(diagnostics.audio.audioGuard.nativeMaximumCompressorGainReductionDb).toBe(7.3);
    expect(diagnostics.audio.audioGuard.nativeLimitedSamplePercent).toBe(6.2);
    expect(diagnostics.checks.find((check) => check.code === "broadcast-audio-guard-fail")?.status).toBe("fail");
  });

  it("retains configured and native-applied advanced compressor settings", () => {
    const scene = createDefaultScene();
    const profile = {
      ...createDefaultStudioProfile(),
      micEffects: {
        ...createDefaultStudioProfile().micEffects,
        enabled: true,
        compressorAdvancedEnabled: true,
        compressorThresholdDb: -20,
        compressorRatio: 8,
        compressorKneeDb: 3,
        compressorAttackMs: 5,
        compressorReleaseMs: 240,
        compressorMakeupGainDb: 2.5
      }
    };
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3500, fps: 30 }),
      nativeRuntime: nativeRuntimeWithAudioProcessing(
        nativeAudioProcessing({
          micEffectsCompressorAdvancedEnabled: true,
          micEffectsCompressorThresholdDb: -20,
          micEffectsCompressorRatio: 8,
          micEffectsCompressorKneeDb: 3,
          micEffectsCompressorAttackMs: 5,
          micEffectsCompressorReleaseMs: 240,
          micEffectsCompressorMakeupGainDb: 2.5
        })
      )
    });

    expect(diagnostics.audio).toMatchObject({
      compressorAdvancedEnabled: true,
      compressorThresholdDb: -20,
      compressorRatio: 8,
      compressorKneeDb: 3,
      compressorAttackMs: 5,
      compressorReleaseMs: 240,
      compressorMakeupGainDb: 2.5
    });
    expect(diagnostics.nativeRuntime?.audioProcessing).toMatchObject({
      micEffectsCompressorAdvancedEnabled: true,
      micEffectsCompressorThresholdDb: -20,
      micEffectsCompressorRatio: 8,
      micEffectsCompressorKneeDb: 3,
      micEffectsCompressorAttackMs: 5,
      micEffectsCompressorReleaseMs: 240,
      micEffectsCompressorMakeupGainDb: 2.5
    });
  });

  it("fails diagnostics when measured broadcast PCM is clipping", () => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3500, fps: 30 }),
      nativeRuntime: nativeRuntimeWithAudioProcessing(
        nativeAudioProcessing({
          mixedAudioSampleCount: 10_000,
          mixedAudioClippedSampleCount: 120,
          mixedAudioPeakLevel: 1,
          mixedAudioLevelUpdatedAt: Date.parse("2026-06-23T00:00:10.000Z")
        })
      )
    });

    expect(diagnostics.audio.audioGuard.status).toBe("fail");
    expect(diagnostics.audio.audioGuard.nativeClippedSamplePercent).toBe(1.2);
    expect(diagnostics.audio.audioGuard.summary).toContain("PCM is clipping");
    expect(formatStreamDiagnosticReport(createStreamDiagnosticReport(diagnostics))).toContain(
      "Native PCM mix: RMS 0% / peak 100% / samples 10000 / clipped 120"
    );
  });

  it.each([
    { clipped: 199, limited: 0, status: "warn", summary: "recorded 199 clipped" },
    { clipped: 200, limited: 0, status: "fail", summary: "PCM is clipping at 1%" },
    { clipped: 0, limited: 199, status: "pass", summary: "below threshold at <1%" },
    { clipped: 0, limited: 200, status: "warn", summary: "limiter is catching 1%" },
    { clipped: 10, limited: 1000, status: "fail", summary: "limiter is catching 5%" },
    { clipped: 0, limited: 999, status: "warn", summary: "limiter is catching <5%" },
    { clipped: 200, limited: 1000, status: "fail", summary: "PCM is clipping at 1%" }
  ])("classifies $clipped clipped and $limited limited out of 20000 samples as $status", ({ clipped, limited, status, summary }) => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    const diagnostics = createStreamDiagnostics(scene, profile, createReadinessReport(scene, profile), {
      state: { status: "live" },
      health: health({ bitrateKbps: 3500, fps: 30 }),
      nativeRuntime: nativeRuntimeWithAudioProcessing(nativeAudioProcessing({
        micEffectsProcessedSamples: 20_000,
        micEffectsLimitedSamples: limited,
        mixedAudioSampleCount: 20_000,
        mixedAudioClippedSampleCount: clipped,
        mixedAudioLevelUpdatedAt: Date.parse("2026-06-23T00:00:10.000Z")
      }))
    });

    expect(diagnostics.audio.audioGuard.status).toBe(status);
    expect(diagnostics.audio.audioGuard.summary).toContain(summary);
  });

  it("prints sustained Android playback capture quality metrics", () => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    const readiness = createReadinessReport(scene, profile);
    const nativeRuntime = nativeRuntimeWithAudioProcessing(
      nativeAudioProcessing({
        playbackCaptureStatus: "capturing",
        playbackCaptureBackend: "android-audio-playback-capture",
        playbackCaptureSampleRate: 44_100,
        playbackCapturedFrames: 132_300,
        playbackDroppedFrames: 441,
        playbackUnderrunFrames: 441,
        playbackBufferedFrames: 882,
        micCaptureUnrecoveredEventCount: 2,
        playbackCaptureUnrecoveredEventCount: 3
      })
    );
    nativeRuntime.platform = "android";
    nativeRuntime.publisher.videoEncoderBackend = "mediacodec-h264";
    nativeRuntime.publisher.audioEncoderBackend = "mediacodec-aac";
    nativeRuntime.composition.runtimeCompositorBackend = "android-canvas-mediacodec";

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3500, fps: 30 }),
      nativeRuntime
    });

    expect(formatStreamDiagnosticReport(createStreamDiagnosticReport(diagnostics))).toContain(
      "Android playback capture: ready / capturing android-audio-playback-capture / 44100 Hz / 3.0s / captured 132300 / dropped 441 (0.33%) / underrun 441 (0.34%) / buffered 882 frames (20ms)"
    );
    expect(formatStreamDiagnosticReport(createStreamDiagnosticReport(diagnostics))).toContain(
      "Mic capture recovery: events 0 / routes 0 / interruptions 0 / recovered 0 / failed 0 / unrecovered 2 / suspended no"
    );
    expect(formatStreamDiagnosticReport(createStreamDiagnosticReport(diagnostics))).toContain(
      "Playback capture recovery: events 0 / routes 0 / interruptions 0 / recovered 0 / failed 0 / unrecovered 3 / suspended no"
    );
  });

  it("does not pass an old clean PCM peak window as current evidence", () => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3500, fps: 30 }),
      nativeRuntime: nativeRuntimeWithAudioProcessing(
        nativeAudioProcessing({
          micRmsLevel: 0.18,
          micPeakLevel: 0.62,
          micSampleCount: 44_100,
          micClippedSampleCount: 0,
          micLevelUpdatedAt: Date.parse("2026-06-23T00:00:05.000Z")
        })
      )
    });

    expect(diagnostics.audio.audioGuard.status).toBe("warn");
    expect(diagnostics.audio.audioGuard.nativeMeterStale).toBe(true);
    expect(diagnostics.audio.audioGuard.summary).toContain("stale");
    expect(formatBroadcastPcmMeter(diagnostics.audio.audioGuard)).toBe("stale / clip n/a");
  });

  it.each([
    { processed: 10_000, limited: 0, mixed: 0, status: "info", summary: "No current native PCM peak measurement" },
    { processed: 0, limited: 0, mixed: 20_000, status: "pass", summary: "Current broadcast PCM has no measured clipping" },
    { processed: 10_000, limited: 300, mixed: 20_000, status: "warn", summary: "Native mic limiter is catching 3%" }
  ])("distinguishes $mixed PCM samples and $limited/$processed limited samples", ({ processed, limited, mixed, status, summary }) => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    const diagnostics = createStreamDiagnostics(scene, profile, createReadinessReport(scene, profile), {
      state: { status: "live" },
      health: health(),
      nativeRuntime: nativeRuntimeWithAudioProcessing(nativeAudioProcessing({
        micEffectsProcessedSamples: processed,
        micEffectsLimitedSamples: limited,
        mixedAudioSampleCount: mixed,
        mixedAudioLevelUpdatedAt: Date.parse("2026-06-23T00:00:10.000Z")
      }))
    });

    expect(diagnostics.audio.audioGuard.status).toBe(status);
    expect(diagnostics.audio.audioGuard.summary).toContain(summary);
    expect(formatBroadcastPcmMeter(diagnostics.audio.audioGuard)).toBe(mixed > 0 ? "fresh / clip 0%" : "unmeasured / clip n/a");
  });

  it("distinguishes retained clipping warnings and clean history from current peak evidence", () => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    const readiness = createReadinessReport(scene, profile);
    const summary = createStreamSessionSummary({
      events: [],
      healthSamples: [
        {
          at: "2026-06-23T00:00:00.000Z",
          status: "live",
          elapsedSeconds: 0,
          bitrateKbps: 3500,
          fps: 30,
          droppedFrames: 0,
          reconnectAttempts: 0
        },
        {
          at: "2026-06-23T00:00:05.000Z",
          status: "live",
          elapsedSeconds: 5,
          bitrateKbps: 3500,
          fps: 30,
          droppedFrames: 0,
          reconnectAttempts: 0
        }
      ],
      target: { bitrateKbps: 3500, fps: 30 },
      endReason: "stopped",
      endedAt: new Date("2026-06-23T00:00:06.000Z"),
      audioLevelSamples: [
        createStreamAudioLevelSample(0.62, "manual", new Date("2026-06-23T00:00:02.000Z")),
        createStreamAudioLevelSample(1, "manual", new Date("2026-06-23T00:00:03.000Z"))
      ]
    });

    if (!summary) throw new Error("Expected a session summary");
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health()
      },
      [],
      [],
      [summary]
    );

    expect(diagnostics.audio.audioGuard.status).toBe("warn");
    expect(diagnostics.audio.audioGuard.lastSessionClippedSampleCount).toBe(1);
    expect(diagnostics.checks.find((check) => check.code === "broadcast-audio-guard-warn")?.status).toBe("warn");

    const cleanRetained = { ...summary, audioLevel: { ...summary.audioLevel, clippedSampleCount: 0 } };
    const clean = createStreamDiagnostics(scene, profile, readiness, { state: { status: "idle" }, health: health() }, [], [], [cleanRetained]);
    expect(clean.audio.audioGuard.status).toBe("info");
    expect(clean.audio.audioGuard.summary).toContain("Last session peak");
    expect(formatBroadcastPcmMeter(clean.audio.audioGuard)).toBe("unmeasured / clip n/a");
  });

  it("warns when the live mic has no current audio activity samples", () => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "live" },
        health: health({ bitrateKbps: 3500, fps: 30, elapsedSeconds: 30 })
      },
      [],
      [
        {
          at: "2026-06-23T00:00:00.000Z",
          status: "live",
          elapsedSeconds: 1,
          bitrateKbps: 3500,
          fps: 30,
          droppedFrames: 0,
          reconnectAttempts: 0
        }
      ],
      [],
      [],
      null,
      {
        audioLevelSamples: [],
        now: new Date("2026-06-23T00:00:30.000Z")
      }
    );

    expect(diagnostics.audio.audioSilenceGuard.status).toBe("warn");
    expect(diagnostics.audio.audioSilenceGuard.sampleCount).toBe(0);
    expect(diagnostics.checks.find((check) => check.code === "broadcast-audio-silence-guard-warn")?.status).toBe("warn");
  });

  it("passes the live mic silence guard when current audio activity is present", () => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "live" },
        health: health({ bitrateKbps: 3500, fps: 30, elapsedSeconds: 30 })
      },
      [],
      [
        {
          at: "2026-06-23T00:00:00.000Z",
          status: "live",
          elapsedSeconds: 1,
          bitrateKbps: 3500,
          fps: 30,
          droppedFrames: 0,
          reconnectAttempts: 0
        }
      ],
      [],
      [],
      null,
      {
        audioLevelSamples: [
          createStreamAudioLevelSample(0.12, "manual", new Date("2026-06-23T00:00:27.000Z")),
          createStreamAudioLevelSample(0.18, "manual", new Date("2026-06-23T00:00:28.000Z")),
          createStreamAudioLevelSample(0.24, "manual", new Date("2026-06-23T00:00:29.000Z"))
        ],
        now: new Date("2026-06-23T00:00:30.000Z")
      }
    );

    expect(diagnostics.audio.audioSilenceGuard.status).toBe("pass");
    expect(diagnostics.audio.audioSilenceGuard.activePercent).toBe(100);
    expect(diagnostics.checks.find((check) => check.code === "broadcast-audio-silence-guard-pass")?.status).toBe("pass");
  });

  it("summarizes YouTube dashboard status for validation evidence", () => {
    const scene = createDefaultScene();
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        streamKey: demoStreamKey
      },
      platformPublishing: {
        ...createDefaultStudioProfile().platformPublishing,
        youtubeBroadcastId: "broadcast-1",
        youtubeStreamId: "stream-1",
        youtubeBroadcastBoundStreamId: "stream-1",
        youtubeBroadcastStatus: "live",
        youtubeBroadcastPrivacyStatus: "private" as const,
        youtubeStreamStatus: "active",
        youtubeStreamHealthStatus: "ok",
        youtubeStreamHealthIssues: [],
        youtubeStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3500, fps: 30 })
    });
    const report = formatStreamDiagnosticReport(createStreamDiagnosticReport(diagnostics, new Date("2026-06-23T00:05:00.000Z")));

    expect(diagnostics.platformPublishing.status).toBe("pass");
    expect(diagnostics.platformPublishing.youtube?.broadcastPrivacyStatus).toBe("private");
    expect(diagnostics.platformPublishing.youtube?.healthStatus).toBe("ok");
    expect(diagnostics.platformPublishing.youtube?.statusCheckedAt).toBe("2026-06-23T00:00:00.000Z");
    expect(report).toContain("Platform Publishing");
    expect(report).toContain(
      "YouTube dashboard: broadcast live, bound stream stream-1 (app stream-1), privacy private (app private), stream active, health ok, issues 0, checked 2026-06-23T00:00:00.000Z."
    );
    expect(report).toContain("- Freshness: fresh / YouTube dashboard status was checked 5 minutes ago.");
  });

  it("fails YouTube dashboard diagnostics when broadcast privacy differs from the app setting", () => {
    const scene = createDefaultScene();
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        streamKey: demoStreamKey
      },
      platformPublishing: {
        ...createDefaultStudioProfile().platformPublishing,
        privacyStatus: "public" as const,
        youtubeBroadcastId: "broadcast-1",
        youtubeStreamId: "stream-1",
        youtubeBroadcastStatus: "testing",
        youtubeBroadcastPrivacyStatus: "unlisted" as const,
        youtubeStreamStatus: "active",
        youtubeStreamHealthStatus: "ok",
        youtubeStreamHealthIssues: [],
        youtubeStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "idle" },
      health: health({ bitrateKbps: 3500, fps: 30 })
    });

    expect(diagnostics.platformPublishing.status).toBe("fail");
    expect(diagnostics.platformPublishing.summary).toContain("privacy unlisted (app public)");
    expect(diagnostics.platformPublishing.recommendation).toContain("dashboard privacy matches");
  });

  it("fails YouTube dashboard diagnostics when the bound stream differs from the app stream ID", () => {
    const scene = createDefaultScene();
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        streamKey: demoStreamKey
      },
      platformPublishing: {
        ...createDefaultStudioProfile().platformPublishing,
        youtubeBroadcastId: "broadcast-1",
        youtubeStreamId: "saved-stream",
        youtubeBroadcastBoundStreamId: "bound-stream",
        youtubeBroadcastStatus: "testing",
        youtubeBroadcastPrivacyStatus: "private" as const,
        youtubeStreamStatus: "active",
        youtubeStreamHealthStatus: "ok",
        youtubeStreamHealthIssues: [],
        youtubeStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "idle" },
      health: health({ bitrateKbps: 3500, fps: 30 })
    });

    expect(diagnostics.platformPublishing.status).toBe("fail");
    expect(diagnostics.platformPublishing.summary).toContain("bound stream bound-stream (app saved-stream)");
    expect(diagnostics.platformPublishing.recommendation).toContain("bound stream matches");
  });

  it("warns when YouTube dashboard proof lacks broadcast privacy or bound stream evidence", () => {
    const scene = createDefaultScene();
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        streamKey: demoStreamKey
      },
      platformPublishing: {
        ...createDefaultStudioProfile().platformPublishing,
        privacyStatus: "public" as const,
        youtubeBroadcastId: "broadcast-1",
        youtubeStreamId: "stream-1",
        youtubeBroadcastStatus: "live",
        youtubeStreamStatus: "active",
        youtubeStreamHealthStatus: "ok",
        youtubeStreamHealthIssues: [],
        youtubeStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3500, fps: 30 })
    });

    expect(diagnostics.platformPublishing.status).toBe("warn");
    expect(diagnostics.platformPublishing.summary).toContain("bound stream unknown (app stream-1)");
    expect(diagnostics.platformPublishing.summary).toContain("privacy unknown (app public)");
  });

  it("fails Twitch dashboard diagnostics when channel metadata differs from app settings", () => {
    const scene = createDefaultScene();
    const baseProfile = applyDestinationPreset(createDefaultStudioProfile(), "twitch-auto");
    const profile = {
      ...baseProfile,
      destination: {
        ...baseProfile.destination,
        streamKey: demoStreamKey
      },
      platformPublishing: {
        ...baseProfile.platformPublishing,
        title: "App title",
        twitchCategory: "Just Chatting",
        twitchCategoryId: "509658",
        twitchLanguage: "ja",
        twitchChannelTitle: "Dashboard title",
        twitchChannelCategory: "Art",
        twitchChannelCategoryId: "509660",
        twitchChannelLanguage: "en",
        twitchLiveStatus: "offline",
        twitchViewerCount: 0,
        twitchStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "idle" },
      health: health({ bitrateKbps: 3500, fps: 30 })
    });

    expect(diagnostics.platformPublishing.status).toBe("fail");
    expect(diagnostics.platformPublishing.twitch?.channelCategoryId).toBe("509660");
    expect(diagnostics.platformPublishing.summary).toContain("title Dashboard title (app App title)");
    expect(diagnostics.platformPublishing.summary).toContain("category Art (509660) (app Just Chatting (509658))");
    expect(diagnostics.platformPublishing.summary).toContain("language en (app ja)");
    expect(diagnostics.platformPublishing.recommendation).toContain("Apply Twitch metadata");
  });

  it("does not fail Twitch dashboard diagnostics when matching category IDs have different display names", () => {
    const scene = createDefaultScene();
    const baseProfile = applyDestinationPreset(createDefaultStudioProfile(), "twitch-auto");
    const profile = {
      ...baseProfile,
      destination: {
        ...baseProfile.destination,
        streamKey: demoStreamKey
      },
      platformPublishing: {
        ...baseProfile.platformPublishing,
        title: "App title",
        twitchCategory: "Stale local category name",
        twitchCategoryId: "509660",
        twitchLanguage: "ja",
        twitchChannelTitle: "App title",
        twitchChannelCategory: "Art",
        twitchChannelCategoryId: "509660",
        twitchChannelLanguage: "ja",
        twitchLiveStatus: "offline",
        twitchViewerCount: 0,
        twitchStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "idle" },
      health: health({ bitrateKbps: 3500, fps: 30 })
    });

    expect(diagnostics.platformPublishing.status).toBe("warn");
    expect(diagnostics.platformPublishing.recommendation).not.toContain("Apply Twitch metadata");
  });

  it("exports retained native runtime proof frame and byte counts in validation evidence", () => {
    const scene = nativeReadyScene();
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        streamKey: demoStreamKey
      }
    };
    const readiness = createReadinessReport(scene, profile);
    const nativeRuntime = {
      platform: "ios" as const,
      runtimeStatus: "live" as const,
      updatedAt: Date.parse("2026-06-23T00:00:45.000Z"),
      stale: false,
      elapsedSeconds: 45,
      videoFrames: 0,
      encodedBytes: 0,
      droppedFrames: 0,
      publisher: {
        state: "published" as const,
        videoEncoderBackend: "videotoolbox-h264",
        audioEncoderBackend: "audiotoolbox-aac",
        reconnectAttempts: 0,
        sentVideoFrames: 0,
        sentAudioFrames: 0,
        droppedVideoFrames: 0,
        droppedAudioFrames: 0,
        bytesWritten: 0,
        cacheSize: 120,
        itemsInCache: 0,
        congested: false,
        lastError: ""
      },
      composition: {
        status: "applied" as const,
        appliedCount: 4,
        appliedKinds: ["caption", "chat", "pngtuber", "text"],
        skippedCount: 0,
        skippedKinds: [],
        stillImageAssetCount: 1,
        stillImageAssetLoadedCount: 1,
        stillImageAssetMissingCount: 0,
        stillImageAssetMissingKinds: [],
        stillImageAssetDecodedCount: 1,
        stillImageAssetDecodedPixelCount: 921_600,
        stillImageAssetCompositedCount: 1,
        stillImageAssetCompositedPixelCount: 921_600,
        runtimeCompositorBackend: "ios-replaykit-coregraphics",
        runtimeCompositedFrameCount: 45,
        runtimeDroppedFrameCount: 0,
        runtimeCompositionFailureCount: 0,
        stillImageAssetAppGroupCount: 1,
        stillImageAssetAppGroupLoadedCount: 1,
        stillImageAssetAppGroupDecodedCount: 1,
        stillImageAssetAppGroupDecodedPixelCount: 921_600,
        stillImageAssetAppGroupCompositedCount: 1,
        stillImageAssetAppGroupCompositedPixelCount: 921_600,
        message: "Native overlays applied"
      },
      message: "Native runtime live"
    };
    const baseDiagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3500, fps: 30 }),
      nativeRuntime
    });
    const run = createStreamValidationRun({
      diagnostics: baseDiagnostics,
      devicePlatform: "ios",
      result: "pass",
      now: new Date("2026-06-23T00:01:00.000Z")
    });
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health()
      },
      [],
      [],
      [],
      [run],
      null,
      { now: new Date("2026-06-23T00:05:00.000Z") }
    );
    const report = formatStreamDiagnosticReport(createStreamDiagnosticReport(diagnostics, new Date("2026-06-23T00:05:00.000Z")));

    expect(diagnostics.validationEvidence.nativeRuntimeRunCount).toBe(1);
    expect(diagnostics.validationEvidence.nativeRuntimeReadyCount).toBe(0);
    expect(report).toContain("Evidence Android publisher mode: missing");
    expect(report).toContain("android publisher -");
    expect(report).toContain(
      "Evidence monitor hold: 1 retained / 0 ready / 1 warn / 0 fail / iOS missing / Android missing / latest warn 0s 0 samples"
    );
    expect(report).toContain(
      "Evidence native runtime: 1 retained / 0 ready / 1 warn / 0 fail / iOS missing / Android missing / latest warn ios / sent 0 video 0 audio / bytes 0"
    );
    expect(report).toContain(
      "primitives 0 triangles 0 unsupported modes 0 skinned 0 joints 0 position accessors 0 normals 0 uvs 0 vertices 0 indices 0 bounds 0 skin attrs 0 morphs 0 materials 0 transparent materials 0 textures 0 images 0 unsupported image mimes 0 pose bones 0/0 pose expressions 0/0"
    );
  });

  it("exports retained Android direct MediaCodec publisher proof in diagnostic reports", () => {
    const scene = nativeReadyScene();
    const profile = {
      ...createDefaultStudioProfile(),
      androidPublisherMode: "mediacodec" as const,
      destination: {
        ...createDefaultStudioProfile().destination,
        streamKey: demoStreamKey
      },
      broadcastMixer: {
        ...createDefaultStudioProfile().broadcastMixer,
        mic: {
          ...createDefaultStudioProfile().broadcastMixer.mic,
          muted: true
        }
      }
    };
    const readiness = createReadinessReport(scene, profile);
    const baseDiagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health(),
      nativeRuntime: {
        ...nativeRuntimeWithAudioProcessing(undefined),
        platform: "android",
        encoderProbe: {
          status: "pass",
          checkedAt: Date.parse("2026-06-23T00:00:01.000Z"),
          activeEncoderInstancesVerified: true,
          videoEncodedOutputCount: 120,
          audioEncodedOutputCount: 190,
          videoBackend: "mediacodec-h264",
          audioBackend: "mediacodec-aac",
          videoCodecName: "c2.android.avc.encoder",
          audioCodecName: "c2.android.aac.encoder",
          videoMime: "video/avc",
          audioMime: "audio/mp4a-latm",
          videoConfigured: true,
          audioConfigured: true,
          videoColorFormat: "surface",
          videoBitrateMode: "cbr",
          videoWidth: 1280,
          videoHeight: 720,
          videoFps: 30,
          audioSampleRate: 44_100,
          audioChannelCount: 2,
          message: "Active MediaCodec output formats confirmed."
        }
      }
    });
    const run = {
      ...createStreamValidationRun({
        diagnostics: baseDiagnostics,
        devicePlatform: "android",
        deviceName: "Pixel 8 Pro",
        osVersion: "Android 15",
        result: "pass",
        now: new Date("2026-06-23T00:01:00.000Z")
      }),
      result: "pass" as const
    };
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health()
      },
      [],
      [],
      [],
      [run],
      null,
      { now: new Date("2026-06-23T00:05:00.000Z") }
    );
    const report = formatStreamDiagnosticReport(createStreamDiagnosticReport(diagnostics, new Date("2026-06-23T00:05:00.000Z")));

    expect(diagnostics.validationEvidence.androidPublisherModeAndroidPass).toBe(true);
    expect(report).toContain("Evidence Android publisher mode: pass");
    expect(report).toContain("android publisher mediacodec");
  });

  it("reports blocking checks when the stream key is missing", () => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "idle" },
      health: health()
    });

    expect(diagnostics.status).toBe("fail");
    expect(diagnostics.checks.some((check) => check.code === "stream-key-missing")).toBe(true);
    expect(diagnostics.summary).toContain("blocking");
  });

  it("surfaces face tracking production diagnostics", () => {
    const scene = updateSource(createDefaultScene(), "source-avatar", (source) =>
      source.kind === "pngtuber"
        ? {
            ...source,
            imageUri: "file:///shared/avatar.png",
            motion: { ...source.motion, headYaw: 0.24, confidence: 0.9 }
          }
        : source
    );
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        streamKey: demoStreamKey
      },
      faceTracking: {
        ...createDefaultStudioProfile().faceTracking,
        enabled: true,
        inputMode: "native-camera" as const
      }
    };
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health()
      },
      [],
      [],
      [],
      [],
      {
        status: "tracking",
        yaw: 0.24,
        pitch: 0.08,
        roll: 0.02,
        mouthOpen: 0.42,
        blink: 0,
        smile: 0.4,
        browRaise: 0.3,
        confidence: 0.9,
        faceLandmarkConfidence: 0.78,
        expression: "neutral",
        lastFrameAt: 2_000
      },
      { now: 2_200 }
    );
    const report = formatStreamDiagnosticReport(createStreamDiagnosticReport(diagnostics));

    expect(diagnostics.faceTracking.status).toBe("pass");
    expect(diagnostics.faceTracking.preparedPngTuberCount).toBe(1);
    expect(diagnostics.checks.find((check) => check.code === "face-tracking-ready")?.status).toBe("pass");
    expect(report).toContain("Face Tracking");
    expect(report).toContain("- Runtime: tracking");
    expect(report).toContain("- Runtime age: 200 ms / fresh yes");
    expect(report).toContain("- Native landmarks: 78% / ready yes");
    expect(report).toContain("- Motion attenuation: motion 87% / controls 87%");
    expect(report).toContain(
      "- Rig high fidelity: 100/100 ready / parts 100/100 / depth 100/100 / semantic segments 100/100 / eye-mouth segments 100/100"
    );
  });

  it("flags weak live telemetry against the configured quality target", () => {
    const scene = createDefaultScene();
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        streamKey: demoStreamKey
      }
    };
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({
        bitrateKbps: 1200,
        fps: 18,
        droppedFrames: 3,
        reconnectAttempts: 1,
        elapsedSeconds: 12,
        message: "Live"
      })
    });

    expect(diagnostics.status).toBe("fail");
    expect(diagnostics.recovery.recommendedAction).toBe("reconnect");
    expect(diagnostics.qualityIncidents.summary).toContain("critical");
    expect(diagnostics.qualityAdvisor.action).toBe("lower-quality");
    expect(diagnostics.qualityAdvisor.suggestedTarget?.profileId).toBeNull();
    expect(diagnostics.qualityAdvisor.suggestedTarget?.videoBitrateKbps).toBe(2500);
    expect(diagnostics.qualityIncidents.incidents.map((incident) => incident.code)).toEqual(
      expect.arrayContaining(["bitrate-critical", "fps-low", "dropped-frames", "reconnects"])
    );
    expect(diagnostics.checks.map((check) => check.code)).toEqual(
      expect.arrayContaining([
        "telemetry-bitrate-low",
        "telemetry-fps-low",
        "telemetry-drops-present",
        "telemetry-reconnects",
        "quality-incidents-critical",
        "quality-advisor-lower-quality",
        "recovery-watching"
      ])
    );
  });

  it("surfaces native runtime telemetry without leaking stream keys", () => {
    const scene = createDefaultScene();
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        streamKey: demoStreamKey
      }
    };
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({
        bitrateKbps: 4500,
        fps: 30,
        elapsedSeconds: 20,
        message: "Live"
      }),
      nativeRuntime: {
        platform: "ios",
        runtimeStatus: "live",
        updatedAt: Date.now(),
        stale: false,
        elapsedSeconds: 20,
        videoFrames: 600,
        encodedBytes: 10_000_000,
        droppedFrames: 0,
        publisher: {
          state: "published",
          videoEncoderBackend: "videotoolbox-h264",
          audioEncoderBackend: "audiotoolbox-aac",
          reconnectAttempts: 0,
          sentVideoFrames: 600,
          sentAudioFrames: 940,
          droppedVideoFrames: 0,
          droppedAudioFrames: 0,
          bytesWritten: 10_000_000,
          cacheSize: 100,
          itemsInCache: 0,
          congested: false,
          encoderFailurePolicy: {
            videoConsecutiveFailureCount: 0,
            audioConsecutiveFailureCount: 0,
            terminalFailureCount: 0,
            terminalFailureIssued: false,
            lastFailureMedia: "",
            lastFailureReason: ""
          },
          lastError: ""
        },
        composition: {
          status: "applied",
          appliedCount: 2,
          skippedCount: 0,
          skippedKinds: [],
          stillImageAssetCount: 2,
          stillImageAssetLoadedCount: 2,
          stillImageAssetMissingCount: 0,
          stillImageAssetMissingKinds: [],
          stillImageAssetDecodedCount: 2,
          stillImageAssetDecodedPixelCount: 1_843_200,
          stillImageAssetCompositedCount: 2,
          stillImageAssetCompositedPixelCount: 1_843_200,
          runtimeCompositorBackend: "ios-replaykit-coregraphics",
          runtimeCompositedFrameCount: 600,
          runtimeDroppedFrameCount: 0,
          runtimeCompositionFailureCount: 0,
          stillImageAssetAppGroupCount: 0,
          stillImageAssetAppGroupLoadedCount: 0,
          stillImageAssetAppGroupDecodedCount: 0,
          stillImageAssetAppGroupDecodedPixelCount: 0,
          stillImageAssetAppGroupCompositedCount: 0,
          stillImageAssetAppGroupCompositedPixelCount: 0,
          vrmSourceCount: 1,
          vrmPosePayloadCount: 1,
          vrmActivePoseCount: 1,
          vrmMissingPoseCount: 0,
          vrmModelUriCount: 1,
          vrmModelVersions: ["1.0"],
          vrmHumanoidBoneCount: 55,
          vrmExpressionCount: 8,
          vrmMeshPrimitiveCount: 4,
          vrmSkinnedMeshPrimitiveCount: 4,
          vrmSkinJointCount: 55,
          vrmPositionAccessorCount: 4,
          vrmVertexCount: 12_480,
          vrmIndexCount: 36_240,
          vrmBoundsAccessorCount: 4,
          vrmSkinningAttributePrimitiveCount: 4,
          vrmTrianglePrimitiveCount: 4,
          vrmUnsupportedPrimitiveModeCount: 0,
          vrmNormalAccessorCount: 4,
          vrmTexcoordAccessorCount: 4,
          vrmMorphTargetCount: 8,
          vrmMaterialCount: 3,
          vrmTextureCount: 3,
          vrmImageCount: 3,
          vrmUnsupportedImageMimeCount: 0,
          vrmTransparentMaterialCount: 1,
          vrmPoseBoneCount: 7,
          vrmPoseBoneAppliedCount: 7,
          vrmPoseBoneUnsupportedCount: 0,
          vrmPoseExpressionCount: 3,
          vrmPoseExpressionAppliedCount: 3,
          vrmPoseExpressionUnsupportedCount: 0,
          vrmRuntimeStatuses: ["active"],
          vrmRendererStatus: "ready",
          vrmRendererBackend: "metal-scene-kit",
          vrmModelLoadedCount: 1,
          vrmRenderedSourceCount: 1,
          vrmRenderMissingCount: 0,
          vrmRenderFailureCount: 0,
          message: `Native overlays applied for ${demoStreamKey}`
        },
        continuity: healthyContinuity({
          videoLastAdvancedAt: Date.now() - 200,
          audioLastAdvancedAt: Date.now() - 100
        }),
        avSync: healthyAvSync(),
        message: `iOS extension live for ${demoStreamKey}`
      }
    });

    expect(diagnostics.nativeRuntime?.platform).toBe("ios");
    expect(diagnostics.nativeRuntime?.message).toContain(redactStreamKey(demoStreamKey));
    expect(diagnostics.nativeRuntime?.message).not.toContain(demoStreamKey);
    expect(diagnostics.nativeRuntime?.composition.message).toContain(redactStreamKey(demoStreamKey));
    expect(diagnostics.checks.find((check) => check.code === "native-runtime-ios")?.status).toBe("pass");
    const report = formatStreamDiagnosticReport(createStreamDiagnosticReport(diagnostics));
    expect(report).toContain("Native Runtime");
    expect(report).toContain(
      "Composition assets: 2/2 loaded / 2 decoded / decoded pixels 1843200 / 2 composited / composited pixels 1843200 / runtime ios-replaykit-coregraphics 600 frames 0 dropped 0 failures live reloads 0 rejected 0 / 0 missing"
    );
    expect(report).toContain("Composition VRM: 1/1 active / payloads 1 / missing 0");
    expect(report).toContain("Media continuity: healthy");
    expect(report).toContain("Encoder fail-closed: terminal 0 / issued no / consecutive 0 video 0 audio");
  });

  it("surfaces consecutive native encoder failures before the continuity watchdog fires", () => {
    const scene = nativeReadyScene();
    const profile = createDefaultStudioProfile();
    const runtime = nativeRuntimeWithAudioProcessing(nativeAudioProcessing());
    const diagnostics = createStreamDiagnostics(scene, profile, createReadinessReport(scene, profile), {
      state: { status: "live" },
      health: health({ bitrateKbps: 4_500, fps: 30, elapsedSeconds: 20 }),
      nativeRuntime: {
        ...runtime,
        publisher: {
          ...runtime.publisher,
          encoderFailurePolicy: {
            videoConsecutiveFailureCount: 2,
            audioConsecutiveFailureCount: 0,
            terminalFailureCount: 0,
            terminalFailureIssued: false,
            lastFailureMedia: "video",
            lastFailureReason: "VideoToolbox output callback failed (-12911)."
          }
        }
      }
    });

    expect(diagnostics.checks).toContainEqual(
      expect.objectContaining({
        code: "native-runtime-encoder-transient-failure",
        status: "warn",
        message: expect.stringContaining("2 consecutive failure")
      })
    );
  });

  it("classifies a terminal encoder decision before the generic publisher failure", () => {
    const scene = nativeReadyScene();
    const profile = createDefaultStudioProfile();
    const runtime = nativeRuntimeWithAudioProcessing(nativeAudioProcessing());
    const diagnostics = createStreamDiagnostics(scene, profile, createReadinessReport(scene, profile), {
      state: { status: "failed" },
      health: health({ message: "Native publisher failed" }),
      nativeRuntime: {
        ...runtime,
        runtimeStatus: "failed",
        publisher: {
          ...runtime.publisher,
          state: "failed",
          lastError: "Encoder output was lost.",
          encoderFailurePolicy: {
            videoConsecutiveFailureCount: 3,
            audioConsecutiveFailureCount: 0,
            terminalFailureCount: 1,
            terminalFailureIssued: true,
            lastFailureMedia: "video",
            lastFailureReason: "VideoToolbox frame encode failed (-12911)."
          }
        }
      }
    });

    expect(diagnostics.checks).toContainEqual(
      expect.objectContaining({
        code: "native-runtime-encoder-fail-closed",
        status: "fail",
        message: expect.stringContaining("VideoToolbox frame encode failed")
      })
    );
  });

  it("warns when native video stops advancing and retains the incident duration", () => {
    const scene = nativeReadyScene();
    const profile = createDefaultStudioProfile();
    const diagnostics = createStreamDiagnostics(scene, profile, createReadinessReport(scene, profile), {
      state: { status: "live" },
      health: health({ bitrateKbps: 4_500, fps: 30, elapsedSeconds: 20 }),
      nativeRuntime: {
        ...nativeRuntimeWithAudioProcessing(nativeAudioProcessing()),
        continuity: healthyContinuity({
          status: "video-stalled",
          videoStalled: true,
          videoStallDurationMs: 6_200,
          videoStallCount: 1,
          maxVideoStallDurationMs: 6_200
        })
      }
    });

    expect(diagnostics.checks.find((check) => check.code === "native-runtime-continuity-video-stalled")).toMatchObject({
      status: "warn",
      message: expect.stringContaining("video has stopped advancing for 6200 ms")
    });
  });

  it("warns on sustained native RTMP A/V timestamp drift", () => {
    const scene = nativeReadyScene();
    const profile = createDefaultStudioProfile();
    const diagnostics = createStreamDiagnostics(scene, profile, createReadinessReport(scene, profile), {
      state: { status: "live" },
      health: health({ bitrateKbps: 4_500, fps: 30, elapsedSeconds: 20 }),
      nativeRuntime: {
        ...nativeRuntimeWithAudioProcessing(nativeAudioProcessing()),
        avSync: healthyAvSync({
          status: "video-leading",
          skewMs: 620,
          maxAbsSkewMs: 720,
          outOfSyncSampleCount: 8,
          outOfSyncIncidentCount: 1,
          criticalIncidentCount: 1,
          consecutiveOutOfSyncSamples: 5,
          maxConsecutiveOutOfSyncSamples: 8,
          critical: true
        })
      }
    });

    expect(diagnostics.checks.find((check) => check.code === "native-runtime-av-sync-critical")).toMatchObject({
      status: "warn",
      message: expect.stringContaining("reached 720 ms")
    });
    expect(formatStreamDiagnosticReport(createStreamDiagnosticReport(diagnostics))).toContain(
      "A/V sync: video-leading / skew 620ms / max 720ms"
    );
  });

  it("surfaces device resource pressure and feeds it into the quality advisor", () => {
    const scene = createDefaultScene();
    const profile = {
      ...createDefaultStudioProfile(),
      quality: {
        ...createDefaultStudioProfile().quality,
        id: "quality-motion",
        name: "Motion 720p60",
        fps: 60 as const,
        videoBitrateKbps: 5500,
        audioBitrateKbps: 160
      }
    };
    const readiness = createReadinessReport(scene, profile);
    const nativeRuntime = nativeRuntimeWithAudioProcessing(undefined);
    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 5500, fps: 60, elapsedSeconds: 20, message: "Live" }),
      nativeRuntime: {
        ...nativeRuntime,
        device: {
          thermalState: "serious",
          thermalStatusCode: 3,
          batteryLevelPercent: 42,
          charging: false,
          lowPowerMode: false,
          powerSource: "battery",
          memoryPressureState: "warning",
          availableMemoryBytes: 96 * 1024 * 1024,
          memoryThresholdBytes: 128 * 1024 * 1024,
          network: {
            status: "available",
            transport: "wifi",
            constrained: false,
            metered: false,
            expensive: false,
            downstreamKbps: 48_000,
            upstreamKbps: 12_000,
            changeCount: 2,
            changedAt: Date.parse("2026-07-12T23:59:30.000Z"),
            sampledAt: Date.parse("2026-07-13T00:00:00.000Z")
          },
          sampledAt: Date.parse("2026-07-13T00:00:00.000Z")
        }
      }
    });

    expect(diagnostics.nativeRuntime?.device).toMatchObject({
      thermalState: "serious",
      batteryLevelPercent: 42,
      powerSource: "battery",
      network: expect.objectContaining({ transport: "wifi", status: "available", changeCount: 2 })
    });
    expect(diagnostics.qualityIncidents.incidents).toContainEqual(
      expect.objectContaining({ code: "thermal-serious", severity: "fail" })
    );
    expect(diagnostics.qualityIncidents.incidents).toContainEqual(
      expect.objectContaining({ code: "memory-warning", severity: "warn" })
    );
    expect(diagnostics.qualityAdvisor.action).toBe("lower-quality");
    expect(diagnostics.qualityAdvisor.suggestedTarget?.profileId).toBe("quality-balanced");
    expect(formatStreamDiagnosticReport(createStreamDiagnosticReport(diagnostics))).toContain(
      "Device resources: thermal serious (3) / memory warning (96 MiB available, 128 MiB threshold) / battery 42% / charging no / source battery / low power no / network wifi available / constrained no / metered no / expensive no / down 48000 kbps / up 12000 kbps / switches 2 / changed 2026-07-12T23:59:30.000Z / network sampled 2026-07-13T00:00:00.000Z / sampled 2026-07-13T00:00:00.000Z"
    );
  });

  it("keeps active encoder output proof separate from the reported publisher backend", () => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    const readiness = createReadinessReport(scene, profile);
    const baseRuntime = nativeRuntimeWithAudioProcessing(undefined);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3500, fps: 30, message: "Live" }),
      nativeRuntime: {
        ...baseRuntime,
        platform: "android",
        publisher: {
          ...baseRuntime.publisher,
          videoEncoderBackend: "rootencoder",
          audioEncoderBackend: "rootencoder"
        },
        encoderProbe: {
          status: "pass",
          checkedAt: Date.parse("2026-06-23T00:00:01.000Z"),
          activeEncoderInstancesVerified: true,
          videoEncodedOutputCount: 120,
          audioEncodedOutputCount: 190,
          videoBackend: "mediacodec-h264",
          audioBackend: "mediacodec-aac",
          videoCodecName: "c2.android.avc.encoder",
          audioCodecName: "c2.android.aac.encoder",
          videoMime: "video/avc",
          audioMime: "audio/mp4a-latm",
          videoConfigured: true,
          audioConfigured: true,
          videoColorFormat: "surface",
          videoBitrateMode: "cbr",
          videoWidth: 1280,
          videoHeight: 720,
          videoFps: 30,
          audioSampleRate: 44100,
          audioChannelCount: 2,
          message: "Configured first-party MediaCodec H.264/AAC encoders for the requested stream profile."
        }
      }
    });

    const nativeCheck = diagnostics.checks.find((check) => check.code === "native-runtime-encoder-backend");

    expect(diagnostics.nativeRuntime?.encoderProbe?.status).toBe("pass");
    expect(nativeCheck?.status).toBe("warn");
    expect(nativeCheck?.message).toContain("Active encoder output probe passed");
    expect(nativeCheck?.message).toContain("publisher backend still reports rootencoder/rootencoder");
  });

  it("warns when the native runtime is missing VRM pose payloads", () => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3200, fps: 30, message: "Live" }),
      nativeRuntime: {
        platform: "android",
        runtimeStatus: "live",
        updatedAt: Date.now(),
        stale: false,
        elapsedSeconds: 12,
        videoFrames: 330,
        encodedBytes: 4_400_000,
        droppedFrames: 0,
        publisher: {
          state: "published",
          videoEncoderBackend: "mediacodec-h264",
          audioEncoderBackend: "mediacodec-aac",
          reconnectAttempts: 0,
          sentVideoFrames: 330,
          sentAudioFrames: 500,
          droppedVideoFrames: 0,
          droppedAudioFrames: 0,
          bytesWritten: 4_400_000,
          cacheSize: 100,
          itemsInCache: 0,
          congested: false,
          lastError: ""
        },
        composition: {
          status: "applied",
          appliedCount: 1,
          skippedCount: 0,
          skippedKinds: [],
          stillImageAssetCount: 0,
          stillImageAssetLoadedCount: 0,
          stillImageAssetMissingCount: 0,
          stillImageAssetMissingKinds: [],
          stillImageAssetDecodedCount: 0,
          stillImageAssetDecodedPixelCount: 0,
          stillImageAssetCompositedCount: 0,
          stillImageAssetCompositedPixelCount: 0,
          runtimeCompositorBackend: "android-canvas-mediacodec",
          runtimeCompositedFrameCount: 330,
          runtimeDroppedFrameCount: 0,
          runtimeCompositionFailureCount: 0,
          vrmSourceCount: 1,
          vrmPosePayloadCount: 0,
          vrmActivePoseCount: 0,
          vrmMissingPoseCount: 1,
          vrmModelUriCount: 1,
          vrmRuntimeStatuses: ["missing"],
          message: ""
        },
        message: "Android runtime live"
      }
    });

    const nativeCheck = diagnostics.checks.find((check) => check.code === "native-runtime-composition-applied");
    expect(nativeCheck?.status).toBe("warn");
    expect(nativeCheck?.message).toContain("missing 1 VRM pose payload");
    expect(formatStreamDiagnosticReport(createStreamDiagnosticReport(diagnostics))).toContain(
      "Composition VRM: 0/1 active / payloads 0 / missing 1"
    );
  });

  it("warns when the native runtime is missing Live2D pose payloads", () => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3200, fps: 30, message: "Live" }),
      nativeRuntime: {
        platform: "android",
        runtimeStatus: "live",
        updatedAt: Date.now(),
        stale: false,
        elapsedSeconds: 12,
        videoFrames: 330,
        encodedBytes: 4_400_000,
        droppedFrames: 0,
        publisher: {
          state: "published",
          videoEncoderBackend: "mediacodec-h264",
          audioEncoderBackend: "mediacodec-aac",
          reconnectAttempts: 0,
          sentVideoFrames: 330,
          sentAudioFrames: 500,
          droppedVideoFrames: 0,
          droppedAudioFrames: 0,
          bytesWritten: 4_400_000,
          cacheSize: 100,
          itemsInCache: 0,
          congested: false,
          lastError: ""
        },
        composition: {
          status: "applied",
          appliedCount: 1,
          skippedCount: 0,
          skippedKinds: [],
          stillImageAssetCount: 0,
          stillImageAssetLoadedCount: 0,
          stillImageAssetMissingCount: 0,
          stillImageAssetMissingKinds: [],
          stillImageAssetDecodedCount: 0,
          stillImageAssetDecodedPixelCount: 0,
          stillImageAssetCompositedCount: 0,
          stillImageAssetCompositedPixelCount: 0,
          runtimeCompositorBackend: "android-canvas-mediacodec",
          runtimeCompositedFrameCount: 330,
          runtimeDroppedFrameCount: 0,
          runtimeCompositionFailureCount: 0,
          live2dSourceCount: 1,
          live2dPosePayloadCount: 0,
          live2dActivePoseCount: 0,
          live2dMissingPoseCount: 1,
          live2dRuntimeStatuses: ["missing"],
          message: ""
        },
        message: "Android runtime live"
      }
    });

    const nativeCheck = diagnostics.checks.find((check) => check.code === "native-runtime-composition-applied");
    expect(nativeCheck?.status).toBe("warn");
    expect(nativeCheck?.message).toContain("missing 1 Live2D pose payload");
    expect(formatStreamDiagnosticReport(createStreamDiagnosticReport(diagnostics))).toContain(
      "Composition Live2D: 0/1 active / payloads 0 / missing 1"
    );
  });

  it.each([
    ["ios", "cubism-native-metal"],
    ["android", "cubism-native-opengles"]
  ] as const)("passes the %s runtime with full production Cubism renderer proof", (platform, backend) => {
    const runtime = nativeRuntimeWithHealthyLive2D(platform);

    expect(runtime.composition.live2dRendererBackend).toBe(backend);
    expect(nativeRuntimeCheckFor(runtime)).toMatchObject({ code: `native-runtime-${platform}`, status: "pass" });
  });

  it.each([
    ["unavailable status", { live2dRendererStatus: "unavailable" }, "renderer is unavailable"],
    ["loading status", { live2dRendererStatus: "loading" }, "renderer is loading"],
    ["failed status", { live2dRendererStatus: "failed" }, "renderer is failed"],
    ["missing renderer binding", { live2dRendererStatus: "sdk-bound-renderer-missing" }, "renderer is sdk-bound-renderer-missing"],
    ["absent status", { live2dRendererStatus: undefined }, "renderer is unavailable"],
    ["unavailable SDK", { live2dSdkAvailable: false }, "sdk unavailable"],
    ["unloaded model", { live2dModelLoadedCount: 0 }, "models 0/1"],
    ["unrendered source", { live2dRenderedSourceCount: 0 }, "0/1 rendered"],
    ["reported missing render", { live2dRenderMissingCount: 1 }, "missing 1"],
    ["failed source", { live2dRenderFailureCount: 1 }, "failed 1"],
    ["zero rendered pixels", { live2dRenderedPixelCount: 0 }, "pixels 0"],
    ["absent rendered pixels", { live2dRenderedPixelCount: undefined }, "pixels 0"]
  ] as const)("warns on Live2D renderer evidence with %s", (_name, overrides, message) => {
    expect(nativeRuntimeCheckFor(nativeRuntimeWithHealthyLive2D("ios", overrides))).toMatchObject({
      code: "native-runtime-composition-applied",
      status: "warn",
      message: expect.stringContaining(message)
    });
  });

  it.each([
    ["ios", "cubism-native-opengles"],
    ["ios", "cubism-native-metal-binding"],
    ["ios", "none"],
    ["android", "cubism-native-metal"],
    ["android", "cubism-native-opengles-binding"]
  ] as const)("rejects the %s Live2D renderer backend %s as production evidence", (platform, backend) => {
    expect(
      nativeRuntimeCheckFor(nativeRuntimeWithHealthyLive2D(platform, { live2dRendererBackend: backend }))
    ).toMatchObject({
      status: "warn",
      message: `Native Live2D renderer backend ${backend} is not accepted as production evidence for ${platform}.`
    });
  });

  it.each(["ios", "android"] as const)("warns on %s only when Live2D rendering exceeds the 1000 ms latency budget", (platform) => {
    expect(
      nativeRuntimeCheckFor(nativeRuntimeWithHealthyLive2D(platform, { live2dMaxRenderDurationMs: 1_240 }))
    ).toMatchObject({
      code: "native-runtime-live2d-render-latency",
      status: "warn",
      message: expect.stringContaining("1240 ms")
    });
    expect(
      nativeRuntimeCheckFor(nativeRuntimeWithHealthyLive2D(platform, { live2dMaxRenderDurationMs: 1_000 }))?.status
    ).toBe("pass");
  });

  it.each([
    ["ios", 5, 4],
    ["ios", 4, 4],
    ["ios", 6, 4],
    ["android", 5, 4]
  ] as const)("warns on a recovered %s Live2D failure with %i attempts and %i successes", (platform, attempts, successes) => {
    expect(
      nativeRuntimeCheckFor(
        nativeRuntimeWithHealthyLive2D(platform, {
          live2dRenderAttemptCount: attempts,
          live2dRenderSuccessCount: successes,
          live2dLastRenderFailureCode: "model-io"
        })
      )
    ).toMatchObject({
      code: "native-runtime-live2d-render-recovered-failures",
      status: "warn",
      message: "Native Live2D rendering recovered from a render failure; last failure model-io."
    });
  });

  it.each([
    ["iOS cancelling in-flight renders on model swap", "ios", 3, 1],
    ["a single in-flight render", "android", 5, 4]
  ] as const)("does not infer a Live2D failure from %s", (_name, platform, attempts, successes) => {
    const runtime = nativeRuntimeWithHealthyLive2D(platform, {
      live2dRenderAttemptCount: attempts,
      live2dRenderSuccessCount: successes,
      live2dRenderFailureCount: 0,
      live2dRenderCoalescedRequestCount: 120,
      live2dLastRenderFailureCode: "none"
    });

    expect(nativeRuntimeCheckFor(runtime)).toMatchObject({ code: `native-runtime-${platform}`, status: "pass" });
    expect(live2dRendererReportLine(runtime)).toContain(
      `/ failed 0 / attempts ${attempts} success ${successes} coalesced 120 /`
    );
  });

  it("ignores Live2D renderer telemetry when the scene has no Live2D source", () => {
    const runtime = nativeRuntimeWithHealthyLive2D("ios", {
      live2dSourceCount: 0,
      live2dRendererStatus: "not-required",
      live2dRendererBackend: "none",
      live2dSdkAvailable: false,
      live2dRenderedPixelCount: 0,
      live2dRenderAttemptCount: 5,
      live2dRenderSuccessCount: 0,
      live2dMaxRenderDurationMs: 5_000
    });

    expect(nativeRuntimeCheckFor(runtime)?.status).toBe("pass");
    expect(formatLive2DRendererMetric(runtime.composition)).toBe("");
    expect(formatLive2DRendererMetric({})).toBe("");
  });

  it("formats Live2D renderer evidence in the diagnostic report", () => {
    const runtime = nativeRuntimeWithHealthyLive2D("ios", {
      live2dRenderAttemptCount: 5,
      live2dRenderSuccessCount: 4,
      live2dLastRenderFailureCode: "model-io"
    });
    const report = formatStreamDiagnosticReport(createStreamDiagnosticReport(diagnosticsForRuntime(runtime)));

    expect(report).toContain(
      "- Composition Live2D: 1/1 active / payloads 1 / missing 0\n- Composition Live2D renderer: ready / cubism-native-metal / sdk available version 83886080 trust release-trusted / rendered 1/1 / models 1/1 / rendered pixels 120000 / missing 0 / failed 0 / attempts 5 success 4 coalesced 8 / last-max 180-260ms / last failure model-io\n"
    );
  });

  it.each([
    [{ live2dSdkReleaseTrustVerified: false }, "trust release-unverified"],
    [{ live2dSdkFingerprintVerified: false }, "trust release-unverified"],
    [{ live2dSdkMode: "development" }, "trust development"],
    [{ live2dSdkMode: "none" }, "trust none"]
  ] as const)("reports the Live2D SDK trust level for %o", (overrides, expected) => {
    expect(live2dRendererReportLine(nativeRuntimeWithHealthyLive2D("ios", overrides))).toContain(expected);
  });

  it("never echoes arbitrary Live2D renderer strings into the report, health check, or Studio label", () => {
    const leakedPath = "/private/var/mobile/Containers/Shared/AppGroup/ABCDEF/secret.model3.json";
    const runtime = nativeRuntimeWithHealthyLive2D("ios", {
      live2dRendererStatus: leakedPath as NativeRuntimeTelemetry["composition"]["live2dRendererStatus"],
      live2dRendererBackend: "rtmps://ingest.example/live2/private-key-value",
      live2dLastRenderFailureCode: `open failed: ${leakedPath}`
    });
    const outputs = [
      live2dRendererReportLine(runtime),
      nativeRuntimeCheckFor(runtime)?.message,
      formatLive2DRendererMetric(runtime.composition),
      nativeRuntimeCheckFor({
        ...runtime,
        composition: { ...runtime.composition, live2dRendererStatus: "ready" }
      })?.message
    ];

    expect(outputs[0]).toContain("unavailable / unrecognized /");
    expect(outputs[0]).toContain("last failure render-failure");
    expect(outputs[2]).toBe("renderer unavailable unrecognized rendered 1/1 failed 0 last failure render-failure");
    expect(outputs[3]).toContain("backend unrecognized is not accepted");
    for (const output of outputs) {
      expect(output).not.toContain("secret.model3.json");
      expect(output).not.toContain("private-key-value");
    }
  });

  it.each(live2dNumericFields)("never leaks a runtime string in %s and fails closed", (field) => {
    const { check, text, json, composition, metric } = live2dExports(
      nativeRuntimeWithHealthyLive2D("ios", untrustedComposition({ [field]: "PRIVATE_MARKER" }))
    );

    expect(check).toMatchObject({
      status: "warn",
      message: "Native Live2D renderer telemetry has non-numeric or negative values and cannot be accepted as evidence."
    });
    for (const output of [check?.message, text, json, metric]) {
      expect(output).not.toContain("PRIVATE_MARKER");
    }
    expect(composition).not.toHaveProperty(field);
  });

  it.each([
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["a negative number", -7],
    ["a numeric string", "7"],
    ["null", null]
  ] as const)("rejects %s in every Live2D numeric field", (_name, value) => {
    for (const field of live2dNumericFields) {
      const runtime = nativeRuntimeWithHealthyLive2D("ios", untrustedComposition({ [field]: value }));
      const view = describeLive2DRendererTelemetry(runtime.composition);

      expect(view.malformedTelemetry, field).toBe(true);
      expect(Object.values(view).filter((entry) => typeof entry === "number" && !(entry >= 0)), field).toEqual([]);
      expect(nativeRuntimeCheckFor(runtime)?.status, field).toBe("warn");
      expect(live2dRendererReportLine(runtime), field).not.toMatch(/NaN|Infinity|-7|null/);
    }
  });

  it("bounds every Live2D field in the JSON export", () => {
    const marker = "PRIVATE_MARKER";
    const { text, json, composition, metric, check } = live2dExports(
      nativeRuntimeWithHealthyLive2D(
        "ios",
        untrustedComposition({
          ...Object.fromEntries(live2dNumericFields.map((field) => [field, marker])),
          live2dSourceCount: 1,
          live2dRendererStatus: marker,
          live2dRendererBackend: marker,
          live2dLastRenderFailureCode: marker,
          live2dSdkMode: marker,
          live2dSdkTrustLevel: marker,
          live2dSdkAvailable: marker,
          live2dSdkFingerprintVerified: marker,
          live2dSdkReleaseTrustVerified: marker,
          live2dRuntimeStatuses: ["active", marker],
          live2dEvidenceVerdict: marker,
          live2dEvidenceViolations: ["pending-renders", marker],
          live2dUnknownField: marker
        })
      )
    );

    for (const output of [check?.message, text, json, metric]) {
      expect(output).not.toContain(marker);
    }
    expect(composition).toMatchObject({
      live2dSourceCount: 1,
      live2dRendererStatus: "unavailable",
      live2dRendererBackend: "unrecognized",
      live2dLastRenderFailureCode: "render-failure",
      live2dSdkMode: "none",
      live2dSdkTrustLevel: "none",
      live2dSdkAvailable: false,
      live2dSdkFingerprintVerified: false,
      live2dSdkReleaseTrustVerified: false,
      live2dRuntimeStatuses: ["active", "unrecognized"],
      live2dEvidenceVerdict: "unsettled",
      live2dEvidenceViolations: ["pending-renders", "unrecognized"]
    });
    expect(composition).not.toHaveProperty("live2dUnknownField");
  });

  it("keeps valid Live2D telemetry unchanged in the JSON export", () => {
    const runtime = nativeRuntimeWithHealthyLive2D("android", {
      live2dEvidenceVerdict: "settled",
      live2dEvidenceSampleCount: 4,
      live2dEvidenceReadySampleCount: 3
    });
    const diagnostics = diagnosticsForRuntime(runtime);
    const exported = JSON.parse(serializeStreamDiagnosticReport(createStreamDiagnosticReport(diagnostics)));

    expect(exported.diagnostics.nativeRuntime.composition).toEqual(
      JSON.parse(JSON.stringify(diagnostics.nativeRuntime?.composition))
    );
  });

  it.each([
    ["a failed source", { live2dRenderFailureCount: 1 }, "Native Live2D renderer is ready"],
    ["unsettled evidence", { live2dEvidenceVerdict: "unsettled" }, "evidence unsettled"],
    ["a rejected backend", { live2dRendererBackend: "none" }, "backend none is not accepted"],
    ["a failed composition", { status: "failed", live2dRendererStatus: "failed" }, "Native Live2D renderer is failed"],
    ["slow rendering", { live2dMaxRenderDurationMs: 1_240 }, "rendering reached 1240 ms"],
    ["a recovered failure", { live2dLastRenderFailureCode: "model-io" }, "recovered from a render failure"]
  ] as const)("does not let the native message override the Live2D warning for %s", (_name, overrides, expected) => {
    const check = nativeRuntimeCheckFor(
      nativeRuntimeWithHealthyLive2D("ios", { ...overrides, message: "PRIVATE_MARKER raw native detail" })
    );

    expect(check?.status).toBe("warn");
    expect(check?.message).toContain(expected);
    expect(check?.message).not.toContain("PRIVATE_MARKER");
  });

  it.each([1, 3])("treats an omitted missing count as %i missing sources, matching the support bundle", (sources) => {
    const runtime = nativeRuntimeWithHealthyLive2D("ios", {
      live2dSourceCount: sources,
      live2dPosePayloadCount: sources,
      live2dActivePoseCount: sources,
      live2dModelLoadedCount: sources,
      live2dRenderedSourceCount: sources,
      live2dPoseAppliedSourceCount: sources,
      live2dRenderMissingCount: undefined
    });
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3_500, fps: 30, message: "Live" }),
      nativeRuntime: runtime
    });
    const preflight = createStreamStartPreflightReport({ readiness, streamStatus: "live" });
    const bundle = createSupportBundle({ scene, profile, readiness, preflight, diagnostics });

    expect(bundle.summary.nativeRuntimeLive2dRenderMissingCount).toBe(sources);
    expect(describeLive2DRendererTelemetry(runtime.composition).missingCount).toBe(sources);
    expect(nativeRuntimeCheckFor(runtime)).toMatchObject({
      status: "warn",
      message: expect.stringContaining(`missing ${sources},`)
    });
  });

  it.each([
    ["unsettled evidence with no attempts", { live2dRenderAttemptCount: 0, live2dRenderSuccessCount: 0, live2dEvidenceVerdict: "unsettled" }],
    ["unsettled evidence with successful renders", { live2dEvidenceVerdict: "unsettled" }],
    ["no attempts or successes", { live2dRenderAttemptCount: 0, live2dRenderSuccessCount: 0 }],
    ["no successful render", { live2dRenderSuccessCount: 0 }],
    ["successes without attempts", { live2dRenderAttemptCount: 0 }],
    ["an omitted attempt count", { live2dRenderAttemptCount: undefined }],
    ["an omitted success count", { live2dRenderSuccessCount: undefined }]
  ] as const)("warns on Live2D rendering without settled success proof: %s", (_name, overrides) => {
    expect(nativeRuntimeCheckFor(nativeRuntimeWithHealthyLive2D("ios", overrides))).toMatchObject({
      code: "native-runtime-composition-applied",
      status: "warn",
      message: expect.stringContaining("Native Live2D renderer is ready")
    });
  });

  it("passes settled Live2D evidence", () => {
    expect(
      nativeRuntimeCheckFor(nativeRuntimeWithHealthyLive2D("ios", { live2dEvidenceVerdict: "settled" }))?.status
    ).toBe("pass");
  });

  it("summarizes the Live2D renderer compactly for Studio telemetry", () => {
    expect(formatLive2DRendererMetric(nativeRuntimeWithHealthyLive2D("android").composition)).toBe(
      "renderer ready cubism-native-opengles rendered 1/1 failed 0"
    );
  });

  it("withholds the native composition message from text and JSON reports while Live2D rendering is failing", () => {
    const { text, json, composition } = live2dExports(
      nativeRuntimeWithHealthyLive2D("ios", { live2dRenderFailureCount: 1, message: "PRIVATE_MARKER" })
    );

    expect(text).not.toContain("PRIVATE_MARKER");
    expect(json).not.toContain("PRIVATE_MARKER");
    expect(text).toContain("- Composition: applied / Native Live2D renderer reported a failure; native message withheld.");
    expect(composition.message).toBe("Native Live2D renderer reported a failure; native message withheld.");
  });

  it("withholds the native composition message from the runbook review item while Live2D rendering is failing", () => {
    const nativeRuntime = nativeRuntimeWithHealthyLive2D("ios", {
      live2dRenderFailureCount: 1,
      message: "PRIVATE_MARKER"
    });
    const diagnostics = diagnosticsForRuntime(nativeRuntime);
    const review = diagnostics.validationRunbook.items.find((item) => item.id === "runbook-native-runtime-review");
    const { text, json } = live2dExports(nativeRuntime);

    expect(review).toMatchObject({
      status: "warn",
      detail: "Native Live2D renderer reported a failure; native message withheld."
    });
    expect(diagnostics.validationRunbook.items).not.toContainEqual(expect.objectContaining({
      id: "runbook-native-runtime-ready"
    }));
    expect(text).not.toContain("PRIVATE_MARKER");
    expect(json).not.toContain("PRIVATE_MARKER");
  });

  it.each(["live2dRuntimeStatus", "live2dRuntimePoseJson"])(
    "drops a native %s string from top-level runtime diagnostic exports",
    (key) => {
      const nativeRuntime = nativeRuntimeWithHealthyLive2D("ios");
      const { text, json } = live2dExports({
        ...nativeRuntime,
        [key]: "PRIVATE_MARKER",
        composition: { ...nativeRuntime.composition, [key]: "PRIVATE_MARKER" }
      } as NativeRuntimeTelemetry);

      expect(text).not.toContain("PRIVATE_MARKER");
      expect(json).not.toContain("PRIVATE_MARKER");
    }
  );

  it("keeps scene render-node payload pose strings while dropping the same keys elsewhere", () => {
    const sanitized = sanitizeLive2DExportTree({
      scene: { renderGraph: [{ kind: "live2d", payload: {
        live2dRuntimeStatus: "active", live2dRuntimePoseJson: "{\"status\":\"active\"}"
      } }] },
      nativeRuntime: { live2dRuntimeStatus: "PRIVATE_MARKER", live2dRuntimePoseJson: "PRIVATE_MARKER" }
    });

    expect(sanitized.scene.renderGraph[0]?.payload).toEqual({
      live2dRuntimeStatus: "active",
      live2dRuntimePoseJson: "{\"status\":\"active\"}"
    });
    expect(sanitized.nativeRuntime).toEqual({});
  });

  it("keeps native runtime and composition messages when Live2D telemetry is healthy", () => {
    const runtime = nativeRuntimeWithHealthyLive2D("ios", { message: "Compositor healthy" });
    const { text, json, composition } = live2dExports({ ...runtime, message: "Runtime healthy" });

    expect(text).toContain("- Composition: applied / Compositor healthy");
    expect(text).toContain("- Message: Runtime healthy");
    expect(composition.message).toBe("Compositor healthy");
    expect(JSON.parse(json).diagnostics.nativeRuntime.message).toBe("Runtime healthy");
  });

  it.each([
    ["a fractional source count", { live2dSourceCount: 0.5 }],
    ["a fractional failure count", { live2dRenderFailureCount: 0.5 }],
    ["a fractional pose-applied count", { live2dPoseAppliedSourceCount: 1.5 }],
    ["a negative duration", { live2dMaxRenderDurationMs: -1 }],
    ["a non-finite duration", { live2dLastRenderDurationMs: Number.POSITIVE_INFINITY }],
    ["a string duration", { live2dMaxRenderDurationMs: "260" }]
  ] as const)("fails closed on %s instead of truncating it", (_name, overrides) => {
    const runtime = nativeRuntimeWithHealthyLive2D("ios", untrustedComposition(overrides));

    expect(describeLive2DRendererTelemetry(runtime.composition).malformedTelemetry).toBe(true);
    expect(nativeRuntimeCheckFor(runtime)).toMatchObject({
      status: "warn",
      message: "Native Live2D renderer telemetry has non-numeric or negative values and cannot be accepted as evidence."
    });
  });

  it("compares the unrounded Live2D max render duration against the 1000 ms budget", () => {
    const check = nativeRuntimeCheckFor(nativeRuntimeWithHealthyLive2D("ios", { live2dMaxRenderDurationMs: 1000.9 }));

    expect(check).toMatchObject({ code: "native-runtime-live2d-render-latency", status: "warn" });
    expect(check?.message).toContain("1000.9 ms");
    expect(
      nativeRuntimeCheckFor(nativeRuntimeWithHealthyLive2D("ios", { live2dMaxRenderDurationMs: 999.5 }))?.status
    ).toBe("pass");
  });

  it("requires an explicit zero Live2D render failure count before passing", () => {
    const runtime = nativeRuntimeWithHealthyLive2D("ios");
    const { live2dRenderFailureCount: _omitted, ...composition } = runtime.composition;
    const check = nativeRuntimeCheckFor({ ...runtime, composition });

    expect(check?.status).toBe("warn");
    expect(check?.message).toContain("failed unreported");
  });

  it.each([
    ["omitted", undefined],
    ["zero", 0]
  ] as const)("does not pass a Live2D source whose pose-applied count is %s", (_name, value) => {
    const runtime = nativeRuntimeWithHealthyLive2D("ios");
    const check = nativeRuntimeCheckFor({
      ...runtime,
      composition: { ...runtime.composition, live2dPoseAppliedSourceCount: value }
    });

    expect(check?.status).toBe("warn");
    expect(check?.message).toContain("pose applied 0/1");
  });

  it.each([
    ...live2dNumericFields.map((field) => [field, { [field]: "PRIVATE_MARKER" }] as const),
    ["live2dRuntimeStatuses", { live2dRuntimeStatuses: ["PRIVATE_MARKER"] }] as const,
    ["live2dRendererBackend", { live2dRendererBackend: "PRIVATE_MARKER" }] as const,
    ["live2dRendererStatus", { live2dRendererStatus: "PRIVATE_MARKER" }] as const,
    ["live2dSdkMode", { live2dSdkMode: "PRIVATE_MARKER" }] as const,
    ["live2dLastRenderFailureCode", { live2dLastRenderFailureCode: "PRIVATE_MARKER" }] as const,
    ["message", { live2dRenderFailureCount: 1, message: "PRIVATE_MARKER" }] as const
  ])("never leaks a raw Live2D %s value into support bundle exports", (_field, overrides) => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3_500, fps: 30, message: "Live" }),
      nativeRuntime: nativeRuntimeWithHealthyLive2D("ios", untrustedComposition(overrides))
    });
    const preflight = createStreamStartPreflightReport({ readiness, streamStatus: "live" });
    const bundle = createSupportBundle({ scene, profile, readiness, preflight, diagnostics });

    expect(formatSupportBundle(bundle)).not.toContain("PRIVATE_MARKER");
    expect(serializeSupportBundle(bundle)).not.toContain("PRIVATE_MARKER");
  });

  it("keeps valid Live2D support bundle summary values", () => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3_500, fps: 30, message: "Live" }),
      nativeRuntime: nativeRuntimeWithHealthyLive2D("ios", { live2dRuntimeStatuses: ["active", "missing"] })
    });
    const preflight = createStreamStartPreflightReport({ readiness, streamStatus: "live" });
    const bundle = createSupportBundle({ scene, profile, readiness, preflight, diagnostics });
    const json = JSON.parse(serializeSupportBundle(bundle));

    expect(bundle.summary).toMatchObject({
      nativeRuntimeLive2dSourceCount: 1,
      nativeRuntimeLive2dActivePoseCount: 1,
      nativeRuntimeLive2dRuntimeStatuses: ["active", "missing"],
      nativeRuntimeLive2dRendererBackend: "cubism-native-metal",
      nativeRuntimeLive2dRenderFailureCount: 0,
      nativeRuntimeLive2dPoseAppliedSourceCount: 1
    });
    expect(json.diagnostics.nativeRuntime.composition.live2dRuntimeStatuses).toEqual(["active", "missing"]);
  });

  const live2dSummaryFields = [
    "live2dSourceCount",
    "live2dPosePayloadCount",
    "live2dActivePoseCount",
    "live2dMissingPoseCount",
    "live2dRuntimeStatuses",
    "live2dRendererStatus",
    "live2dRendererBackend",
    "live2dSdkCoreVersion",
    "live2dSdkMode",
    "live2dModelLoadedCount",
    "live2dRenderedSourceCount",
    "live2dRenderMissingCount",
    "live2dRenderFailureCount",
    "live2dRenderAttemptCount",
    "live2dRenderSuccessCount",
    "live2dRenderedPixelCount",
    "live2dPoseAppliedSourceCount"
  ] as const;

  type Live2DSummaryTarget = "last session" | "session summaries" | "validation evidence" | "run manifest";
  const live2dSummaryTargets: Live2DSummaryTarget[] = [
    "last session",
    "session summaries",
    "validation evidence",
    "run manifest"
  ];

  // Builds diagnostics through the real session-summary and validation-run pipeline from raw native composition
  // values. Persisted summaries are reloaded untrusted, so `injected` then overwrites one target's Live2D fields.
  const diagnosticsWithLive2DSummaries = (
    compositionOverrides: Record<string, unknown> = {},
    injected?: { target: Live2DSummaryTarget; values: Record<string, unknown> }
  ) => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeRuntimeWithHealthyLive2D(
      "ios",
      untrustedComposition({ live2dRuntimeStatuses: ["active", "missing"], ...compositionOverrides })
    );
    const summary = createStreamSessionSummary({
      events: [],
      healthSamples: [0, 5].map((elapsedSeconds) => ({
        at: `2026-06-23T00:00:0${elapsedSeconds}.000Z`,
        status: "live" as const,
        elapsedSeconds,
        bitrateKbps: 3500,
        fps: 30,
        droppedFrames: 0,
        reconnectAttempts: 0
      })),
      target: { bitrateKbps: 3500, fps: 30 },
      endReason: "stopped",
      endedAt: new Date("2026-06-23T00:00:06.000Z"),
      nativeRuntime: runtime
    });
    if (!summary?.nativeRuntime) {
      throw new Error("Expected a native runtime session summary.");
    }
    const run = createStreamValidationRun({
      diagnostics: createStreamDiagnostics(scene, profile, readiness, {
        state: { status: "live" },
        health: health({ bitrateKbps: 3_500, fps: 30, message: "Live" }),
        nativeRuntime: runtime
      }),
      devicePlatform: "ios",
      result: "pass",
      now: new Date("2026-06-23T00:00:07.000Z")
    });
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      { state: { status: "idle" }, health: health() },
      [],
      [],
      [summary],
      [run],
      null,
      { now: new Date("2026-06-23T00:01:00.000Z") }
    );
    const lastSummary = diagnostics.session.lastSummary;
    const manifestItem = diagnostics.validationEvidence.runManifest[0];
    if (!lastSummary?.nativeRuntime || !diagnostics.validationEvidence.latestNativeRuntime || !manifestItem) {
      throw new Error("Expected Live2D session, validation evidence, and manifest coverage.");
    }
    if (injected?.target === "last session") {
      Object.assign(lastSummary.nativeRuntime, injected.values);
    } else if (injected?.target === "session summaries") {
      diagnostics.session.summaries = [
        { ...lastSummary, nativeRuntime: { ...lastSummary.nativeRuntime, ...injected.values } }
      ];
    } else if (injected?.target === "validation evidence") {
      Object.assign(diagnostics.validationEvidence.latestNativeRuntime, injected.values);
    } else if (injected?.target === "run manifest") {
      Object.assign(
        manifestItem,
        Object.fromEntries(
          Object.entries(injected.values).map(([key, value]) => [`nativeRuntimeL${key.slice(1)}`, value])
        )
      );
    }
    return { diagnostics, scene, profile, readiness };
  };

  const supportBundleWithLive2DSummaries = (...args: Parameters<typeof diagnosticsWithLive2DSummaries>) => {
    const { diagnostics, scene, profile, readiness } = diagnosticsWithLive2DSummaries(...args);
    const preflight = createStreamStartPreflightReport({ readiness, streamStatus: "idle" });
    return createSupportBundle({ scene, profile, readiness, preflight, diagnostics });
  };

  const live2dSummaryExports = (...args: Parameters<typeof diagnosticsWithLive2DSummaries>) => {
    const { diagnostics } = diagnosticsWithLive2DSummaries(...args);
    const report = createStreamDiagnosticReport(diagnostics);
    const bundle = supportBundleWithLive2DSummaries(...args);
    return [
      formatStreamDiagnosticReport(report),
      serializeStreamDiagnosticReport(report),
      formatSupportBundle(bundle),
      serializeSupportBundle(bundle)
    ];
  };

  it("retains an omitted missing-pose count as unreported in both historical Live2D summaries", () => {
    const bundle = supportBundleWithLive2DSummaries({ live2dMissingPoseCount: undefined });
    const json = JSON.parse(serializeSupportBundle(bundle));
    expect(json.summary).toMatchObject({
      lastSessionNativeRuntimeLive2dSourceCount: 1,
      lastSessionNativeRuntimeLive2dMissingPoseCount: null,
      validationEvidenceLatestNativeRuntimeLive2dSourceCount: 1,
      validationEvidenceLatestNativeRuntimeLive2dMissingPoseCount: null
    });
    const text = formatSupportBundle(bundle);
    expect(text).toMatch(/Last native runtime: [^\n]*live2d 1\/1 active payloads 1 missing unreported/);
    expect(text).toMatch(/Evidence native runtime: [^\n]*live2d 1\/1 active payloads 1 missing unreported/);
  });

  it.each([
    ["live2dRuntimeStatuses", ["active", "PRIVATE_MARKER"]],
    ["live2dRendererBackend", "PRIVATE_MARKER"],
    ["live2dSdkMode", "PRIVATE_MARKER"],
    ["live2dRendererStatus", "PRIVATE_MARKER"],
    ["live2dRuntimeStatus", "PRIVATE_MARKER"],
    ["live2dRuntimePoseJson", "PRIVATE_MARKER"]
  ] as const)(
    "never leaks a raw native composition %s through session summaries, validation runs, or the run manifest",
    (field, marker) => {
      for (const output of live2dSummaryExports({ [field]: marker })) {
        expect(output).not.toContain("PRIVATE_MARKER");
      }
    }
  );

  it.each(
    live2dSummaryTargets.flatMap((target) => live2dSummaryFields.map((field) => [target, field] as const))
  )("never leaks a raw %s Live2D %s value into diagnostic report or support bundle exports", (target, field) => {
    const marker = field === "live2dRuntimeStatuses" ? ["PRIVATE_MARKER"] : "PRIVATE_MARKER";
    for (const output of live2dSummaryExports({}, { target, values: { [field]: marker } })) {
      expect(output).not.toContain("PRIVATE_MARKER");
    }
  });

  it.each(
    live2dSummaryTargets.flatMap((target) =>
      ["live2dRuntimeStatus", "live2dRuntimePoseJson"].map((field) => [target, field] as const)
    )
  )("never leaks a raw %s native %s string into diagnostic report or support bundle exports", (target, field) => {
    for (const output of live2dSummaryExports({}, { target, values: { [field]: "PRIVATE_MARKER" } })) {
      expect(output).not.toContain("PRIVATE_MARKER");
    }
  });

  it.each([
    ["a fractional count", { live2dActivePoseCount: 0.5 }, "lastSessionNativeRuntimeLive2dActivePoseCount", 0],
    ["a non-array status list", { live2dRuntimeStatuses: "active" }, "lastSessionNativeRuntimeLive2dRuntimeStatuses", []]
  ] as const)("normalizes %s in the last session Live2D summary", (_name, values, key, expected) => {
    expect(supportBundleWithLive2DSummaries({}, { target: "last session", values }).summary[key]).toEqual(expected);
  });

  const unknownLive2DKeys = ["live2dRendererDetail", "Live2DRendererDetail", "nativeRuntimeLive2dExtra"] as const;

  // Exports for a live native runtime whose top-level telemetry object is untrusted.
  const runtimeExports = (nativeRuntime: NativeRuntimeTelemetry) => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3_500, fps: 30, message: "Live" }),
      nativeRuntime
    });
    const report = createStreamDiagnosticReport(diagnostics);
    const preflight = createStreamStartPreflightReport({ readiness, streamStatus: "idle" });
    const bundle = createSupportBundle({ scene, profile, readiness, preflight, diagnostics });
    return { report, bundle };
  };

  it.each(unknownLive2DKeys)("never exports an unknown %s key from the top level of the native runtime", (key) => {
    const { report, bundle } = runtimeExports({
      ...nativeRuntimeWithHealthyLive2D("ios"),
      [key]: "PRIVATE_MARKER"
    } as NativeRuntimeTelemetry);
    for (const output of [
      formatStreamDiagnosticReport(report),
      serializeStreamDiagnosticReport(report),
      formatSupportBundle(bundle),
      serializeSupportBundle(bundle)
    ]) {
      expect(output).not.toContain("PRIVATE_MARKER");
    }
  });

  it.each(unknownLive2DKeys)("never exports an unknown composition %s key", (key) => {
    for (const output of live2dSummaryExports({ [key]: "PRIVATE_MARKER" })) {
      expect(output).not.toContain("PRIVATE_MARKER");
    }
    expect(live2dExports(nativeRuntimeWithHealthyLive2D("ios", untrustedComposition({ [key]: "PRIVATE_MARKER" }))).json)
      .not.toContain("PRIVATE_MARKER");
  });

  it.each(live2dSummaryTargets.flatMap((target) => unknownLive2DKeys.map((key) => [target, key] as const)))(
    "never exports an unknown %s %s key",
    (target, key) => {
      for (const output of live2dSummaryExports({}, { target, values: { [key]: "PRIVATE_MARKER" } })) {
        expect(output).not.toContain("PRIVATE_MARKER");
      }
    }
  );

  it("never throws from either JSON serializer and never leaks on a cyclic native composition", () => {
    const runtime = nativeRuntimeWithHealthyLive2D(
      "ios",
      untrustedComposition({ live2dRendererDetail: "PRIVATE_MARKER", operatorNote: "token SECRET_TOKEN_VALUE_123" })
    );
    (runtime.composition as unknown as Record<string, unknown>).self = runtime.composition;
    const { report, bundle } = runtimeExports(runtime);
    const secrets = ["SECRET_TOKEN_VALUE_123"];

    expect(formatStreamDiagnosticReport(report)).not.toContain("PRIVATE_MARKER");
    expect(formatSupportBundle(bundle)).not.toContain("PRIVATE_MARKER");
    expect(() => serializeStreamDiagnosticReport(report, { secrets })).not.toThrow();
    expect(() => serializeSupportBundle(bundle, { secrets })).not.toThrow();
    for (const output of [serializeStreamDiagnosticReport(report, { secrets }), serializeSupportBundle(bundle, { secrets })]) {
      expect(output).not.toContain("PRIVATE_MARKER");
      expect(output).not.toContain("SECRET_TOKEN_VALUE_123");
      expect(JSON.parse(output)).toBeTruthy();
    }
  });

  it.each(["live2dRenderFailureCount", "live2dRenderMissingCount", "live2dActivePoseCount"] as const)(
    "drops an invalid run manifest %s instead of exporting an explicit zero",
    (field) => {
      const { diagnostics, scene, profile, readiness } = diagnosticsWithLive2DSummaries(
        {},
        { target: "run manifest", values: { [field]: "invalid" } }
      );
      const manifestKey = `nativeRuntimeL${field.slice(1)}`;
      const preflight = createStreamStartPreflightReport({ readiness, streamStatus: "idle" });
      const bundle = createSupportBundle({ scene, profile, readiness, preflight, diagnostics });
      const bundleJson = JSON.parse(serializeSupportBundle(bundle));
      const reportJson = JSON.parse(serializeStreamDiagnosticReport(createStreamDiagnosticReport(diagnostics)));

      for (const json of [bundleJson, reportJson]) {
        const manifestItem = json.diagnostics.validationEvidence.runManifest[0];
        expect(manifestItem).toBeDefined();
        expect(manifestItem).not.toHaveProperty(manifestKey);
      }
    }
  );

  it.each(live2dSummaryTargets.filter((target) => target !== "run manifest"))(
    "drops an invalid %s live2dRenderFailureCount instead of exporting an explicit zero",
    (target) => {
      const { diagnostics } = diagnosticsWithLive2DSummaries({}, { target, values: { live2dRenderFailureCount: "invalid" } });
      const json = serializeStreamDiagnosticReport(createStreamDiagnosticReport(diagnostics));
      expect(json).not.toContain('"invalid"');
      const parsed = JSON.parse(json);
      const nativeSummary =
        target === "validation evidence"
          ? parsed.diagnostics.validationEvidence.latestNativeRuntime
          : target === "last session"
            ? parsed.diagnostics.session.lastSummary.nativeRuntime
            : parsed.diagnostics.session.summaries[0].nativeRuntime;
      expect(nativeSummary).not.toHaveProperty("live2dRenderFailureCount");
    }
  );

  it("reports no live failure count in the bundle summary when the composition count is invalid", () => {
    const { bundle } = runtimeExports(
      nativeRuntimeWithHealthyLive2D("ios", untrustedComposition({ live2dRenderFailureCount: "invalid" }))
    );
    expect(bundle.summary.nativeRuntimeLive2dRenderFailureCount).toBeNull();
    expect(JSON.parse(serializeSupportBundle(bundle)).summary.nativeRuntimeLive2dRenderFailureCount).toBeNull();
  });

  const nativePayloadMarker = {
    payload: { live2dRuntimePoseJson: "PRIVATE_MARKER", live2dRuntimeStatus: "PRIVATE_MARKER" }
  };

  it("never leaks a native composition payload.live2dRuntimePoseJson through the live composition export", () => {
    const runtime = nativeRuntimeWithHealthyLive2D("ios", untrustedComposition(nativePayloadMarker));
    const exported = live2dExports(runtime);
    const { report, bundle } = runtimeExports(runtime);
    for (const output of [
      exported.json,
      exported.text,
      serializeStreamDiagnosticReport(report),
      formatSupportBundle(bundle),
      serializeSupportBundle(bundle)
    ]) {
      expect(output).not.toContain("PRIVATE_MARKER");
    }
  });

  it.each(live2dSummaryTargets.filter((target) => target !== "run manifest"))(
    "never leaks a native %s payload.live2dRuntimePoseJson string",
    (target) => {
      for (const output of live2dSummaryExports(nativePayloadMarker, { target, values: nativePayloadMarker })) {
        expect(output).not.toContain("PRIVATE_MARKER");
      }
    }
  );

  it("never leaks a run manifest native payload.live2dRuntimePoseJson string", () => {
    const { diagnostics } = diagnosticsWithLive2DSummaries();
    Object.assign(diagnostics.validationEvidence.runManifest[0], nativePayloadMarker);
    const report = createStreamDiagnosticReport(diagnostics);
    expect(serializeStreamDiagnosticReport(report)).not.toContain("PRIVATE_MARKER");
  });

  it("never throws from the formatters on a cyclic last session summary", () => {
    const { diagnostics } = diagnosticsWithLive2DSummaries();
    const nativeSummary = diagnostics.session.lastSummary?.nativeRuntime as unknown as Record<string, unknown>;
    nativeSummary.self = nativeSummary;
    const report = createStreamDiagnosticReport(diagnostics);

    expect(() => formatStreamDiagnosticReport(report)).not.toThrow();
  });

  it("keeps valid last session and validation evidence Live2D summary values", () => {
    const bundle = supportBundleWithLive2DSummaries();
    const json = JSON.parse(serializeSupportBundle(bundle));

    expect(bundle.summary).toMatchObject({
      lastSessionNativeRuntimeLive2dSourceCount: 1,
      lastSessionNativeRuntimeLive2dPosePayloadCount: 1,
      lastSessionNativeRuntimeLive2dActivePoseCount: 1,
      lastSessionNativeRuntimeLive2dMissingPoseCount: 0,
      lastSessionNativeRuntimeLive2dRuntimeStatuses: ["active", "missing"],
      validationEvidenceLatestNativeRuntimeLive2dSourceCount: 1,
      validationEvidenceLatestNativeRuntimeLive2dPosePayloadCount: 1,
      validationEvidenceLatestNativeRuntimeLive2dActivePoseCount: 1,
      validationEvidenceLatestNativeRuntimeLive2dMissingPoseCount: 0,
      validationEvidenceLatestNativeRuntimeLive2dRuntimeStatuses: ["active", "missing"]
    });
    for (const nativeSummary of [
      json.diagnostics.session.lastSummary.nativeRuntime,
      json.diagnostics.validationEvidence.latestNativeRuntime
    ]) {
      expect(nativeSummary).toMatchObject({
        live2dSourceCount: 1,
        live2dRuntimeStatuses: ["active", "missing"],
        live2dRendererStatus: "ready",
        live2dRendererBackend: "cubism-native-metal",
        live2dSdkMode: "release",
        live2dRenderFailureCount: 0,
        live2dPoseAppliedSourceCount: 1
      });
    }
  });

  it("round-trips native missing/invalid Live2D runtime statuses in the JSON export", () => {
    const { composition } = live2dExports(
      nativeRuntimeWithHealthyLive2D("ios", { live2dRuntimeStatuses: ["missing", "invalid"] })
    );

    expect(composition.live2dRuntimeStatuses).toEqual(["missing", "invalid"]);
  });

  describe("formatLive2DPoseMetricLabel", () => {
    it("keeps the existing concise format for valid telemetry", () => {
      expect(formatLive2DPoseMetricLabel(nativeRuntimeWithHealthyLive2D("android").composition)).toBe(
        "live2d 1/1 active payloads 1 missing 0 statuses active renderer ready cubism-native-opengles rendered 1/1 failed 0"
      );
      expect(formatLive2DPoseMetricLabel({})).toBe("live2d 0/0 active payloads 0 missing 0");
    });

    it("never echoes a raw active pose count", () => {
      const label = formatLive2DPoseMetricLabel(untrustedComposition({ live2dActivePoseCount: "PRIVATE_MARKER" }));

      expect(label).not.toContain("PRIVATE_MARKER");
      expect(label).toBe("live2d invalid/0 active payloads 0 missing 0");
    });

    it("maps unknown runtime statuses to unrecognized and keeps native statuses", () => {
      const label = formatLive2DPoseMetricLabel({ live2dRuntimeStatuses: ["PRIVATE_MARKER", "missing", "invalid"] });

      expect(label).not.toContain("PRIVATE_MARKER");
      expect(label).toBe("live2d 0/0 active payloads 0 missing 0 statuses unrecognized/missing/invalid");
    });

    it.each([null, undefined, "PRIVATE_MARKER", 7])("does not throw on non-object telemetry %s", (value) => {
      const label = () => formatLive2DPoseMetricLabel(value as unknown as Parameters<typeof formatLive2DPoseMetricLabel>[0]);

      expect(label).not.toThrow();
      expect(label()).toBe("live2d 0/0 active payloads 0 missing 0");
    });

    it("does not throw on non-array runtime statuses", () => {
      const label = () => formatLive2DPoseMetricLabel(untrustedComposition({ live2dRuntimeStatuses: "active" }));

      expect(label).not.toThrow();
      expect(label()).toBe("live2d 0/0 active payloads 0 missing 0 statuses unrecognized");
    });

    it.each([
      ["a fractional count", 0.5],
      ["a negative count", -1],
      ["NaN", Number.NaN]
    ] as const)("marks %s as invalid", (_name, value) => {
      expect(formatLive2DPoseMetricLabel(untrustedComposition({ live2dSourceCount: value }))).toBe(
        "live2d 0/invalid active payloads 0 missing 0"
      );
    });
  });

  it("warns when VRM poses arrive but the native VRM renderer has not rendered the source", () => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3200, fps: 30, message: "Live" }),
      nativeRuntime: {
        platform: "ios",
        runtimeStatus: "live",
        updatedAt: Date.now(),
        stale: false,
        elapsedSeconds: 12,
        videoFrames: 330,
        encodedBytes: 4_400_000,
        droppedFrames: 0,
        publisher: {
          state: "published",
          videoEncoderBackend: "videotoolbox-h264",
          audioEncoderBackend: "audiotoolbox-aac",
          reconnectAttempts: 0,
          sentVideoFrames: 330,
          sentAudioFrames: 500,
          droppedVideoFrames: 0,
          droppedAudioFrames: 0,
          bytesWritten: 4_400_000,
          cacheSize: 100,
          itemsInCache: 0,
          congested: false,
          lastError: ""
        },
        composition: {
          status: "applied",
          appliedCount: 1,
          skippedCount: 0,
          skippedKinds: [],
          stillImageAssetCount: 0,
          stillImageAssetLoadedCount: 0,
          stillImageAssetMissingCount: 0,
          stillImageAssetMissingKinds: [],
          stillImageAssetDecodedCount: 0,
          stillImageAssetDecodedPixelCount: 0,
          stillImageAssetCompositedCount: 0,
          stillImageAssetCompositedPixelCount: 0,
          runtimeCompositorBackend: "ios-replaykit-coregraphics",
          runtimeCompositedFrameCount: 330,
          runtimeDroppedFrameCount: 0,
          runtimeCompositionFailureCount: 0,
          vrmSourceCount: 1,
          vrmPosePayloadCount: 1,
          vrmActivePoseCount: 1,
          vrmMissingPoseCount: 0,
          vrmModelUriCount: 1,
          vrmRuntimeStatuses: ["active"],
          vrmRendererStatus: "unavailable",
          vrmRendererBackend: "none",
          vrmModelLoadedCount: 0,
          vrmRenderedSourceCount: 0,
          vrmRenderMissingCount: 1,
          vrmRenderFailureCount: 0,
          message: ""
        },
        message: "iOS runtime live"
      }
    });

    const nativeCheck = diagnostics.checks.find((check) => check.code === "native-runtime-composition-applied");
    expect(nativeCheck?.status).toBe("warn");
    expect(nativeCheck?.message).toContain("Native VRM renderer is unavailable");
    expect(formatStreamDiagnosticReport(createStreamDiagnosticReport(diagnostics))).toContain(
      "Composition VRM renderer: unavailable / none / rendered 0/1 / models 0/1 / versions - / bones 0 / expressions 0 / primitives 0 / triangles 0 / unsupported modes 0 / skinned 0 / joints 0 / position accessors 0 / normals 0 / uvs 0 / vertices 0 / indices 0 / bounds 0 / skin attrs 0 / morphs 0 / materials 0 / transparent materials 0 / textures 0 / images 0 / unsupported image mimes 0 / pose bones 0/0 / pose expressions 0/0 / missing 1 / failed 0"
    );
  });

  it("warns when an otherwise healthy VRM renderer exceeds the render latency budget", () => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    const diagnostics = createStreamDiagnostics(scene, profile, createReadinessReport(scene, profile), {
      state: { status: "live" },
      health: health({ bitrateKbps: 3_500, fps: 30, message: "Live" }),
      nativeRuntime: nativeRuntimeWithHealthyVrm({
        vrmLastRenderDurationMs: 1_140,
        vrmMaxRenderDurationMs: 1_240
      })
    });

    expect(diagnostics.checks.find((check) => check.code === "native-runtime-vrm-render-latency")).toMatchObject({
      status: "warn",
      message: expect.stringContaining("1240 ms")
    });
  });

  it("warns on recovered VRM failures but does not treat normal coalescing as an issue", () => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    const readiness = createReadinessReport(scene, profile);
    const recovered = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3_500, fps: 30, message: "Live" }),
      nativeRuntime: nativeRuntimeWithHealthyVrm({
        vrmRenderAttemptCount: 5,
        vrmRenderSuccessCount: 4,
        vrmRenderFailureAttemptCount: 1,
        vrmRenderCoalescedRequestCount: 18,
        vrmLastRenderFailureCode: "model-io"
      })
    });
    const coalescedOnly = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3_500, fps: 30, message: "Live" }),
      nativeRuntime: nativeRuntimeWithHealthyVrm({ vrmRenderCoalescedRequestCount: 120 })
    });

    expect(
      recovered.checks.find((check) => check.code === "native-runtime-vrm-render-recovered-failures")
    ).toMatchObject({ status: "warn", message: expect.stringContaining("last failure model-io") });
    expect(coalescedOnly.checks.find((check) => check.code === "native-runtime-ios")?.status).toBe("pass");
    expect(formatStreamDiagnosticReport(createStreamDiagnosticReport(recovered))).toContain(
      "attempts 5 success 4 failed 1 coalesced 18 / last-max 180-260ms / last failure model-io"
    );
  });

  it("warns when the native runtime reports missing still-image assets", () => {
    const scene = createDefaultScene();
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        streamKey: demoStreamKey
      }
    };
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3200, fps: 30, message: "Live" }),
      nativeRuntime: {
        platform: "ios",
        runtimeStatus: "live",
        updatedAt: Date.now(),
        stale: false,
        elapsedSeconds: 12,
        videoFrames: 330,
        encodedBytes: 4_400_000,
        droppedFrames: 0,
        publisher: {
          state: "published",
          videoEncoderBackend: "videotoolbox-h264",
          audioEncoderBackend: "audiotoolbox-aac",
          reconnectAttempts: 0,
          sentVideoFrames: 330,
          sentAudioFrames: 500,
          droppedVideoFrames: 0,
          droppedAudioFrames: 0,
          bytesWritten: 4_400_000,
          cacheSize: 100,
          itemsInCache: 0,
          congested: false,
          lastError: ""
        },
        composition: {
          status: "pending",
          appliedCount: 2,
          skippedCount: 0,
          skippedKinds: [],
          stillImageAssetCount: 2,
          stillImageAssetLoadedCount: 1,
          stillImageAssetMissingCount: 1,
          stillImageAssetMissingKinds: ["pngtuber"],
          stillImageAssetDecodedCount: 1,
          stillImageAssetDecodedPixelCount: 921_600,
          stillImageAssetCompositedCount: 1,
          stillImageAssetCompositedPixelCount: 921_600,
          stillImageAssetAppGroupCount: 1,
          stillImageAssetAppGroupLoadedCount: 1,
          stillImageAssetAppGroupDecodedCount: 1,
          stillImageAssetAppGroupDecodedPixelCount: 921_600,
          stillImageAssetAppGroupCompositedCount: 1,
          stillImageAssetAppGroupCompositedPixelCount: 921_600,
          message: "Native overlays applied: 2; image assets 1/2, missing 1: pngtuber"
        },
        message: "iOS extension live"
      }
    });

    const nativeCheck = diagnostics.checks.find((check) => check.code === "native-runtime-composition-pending");
    expect(nativeCheck?.status).toBe("warn");
    expect(nativeCheck?.message).toContain("missing 1");
    expect(formatStreamDiagnosticReport(createStreamDiagnosticReport(diagnostics))).toContain(
      "Composition assets: 1/2 loaded / 1 decoded / decoded pixels 921600 / 1 composited / composited pixels 921600 / runtime none 0 frames 0 dropped 0 failures live reloads 0 rejected 0 / 1 missing"
    );
  });

  it("keeps native runtime failures blocking even when telemetry is stale", () => {
    const scene = createDefaultScene();
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        streamKey: demoStreamKey
      }
    };
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "failed" },
      health: health({
        bitrateKbps: 0,
        fps: 0,
        message: "Failed"
      }),
      nativeRuntime: {
        platform: "android",
        runtimeStatus: "failed",
        updatedAt: Date.now() - 30_000,
        stale: true,
        elapsedSeconds: 5,
        videoFrames: 0,
        encodedBytes: 0,
        droppedFrames: 0,
        publisher: {
          state: "failed",
          videoEncoderBackend: "mediacodec-h264",
          audioEncoderBackend: "mediacodec-aac",
          reconnectAttempts: 0,
          sentVideoFrames: 0,
          sentAudioFrames: 0,
          droppedVideoFrames: 0,
          droppedAudioFrames: 0,
          bytesWritten: 0,
          cacheSize: 100,
          itemsInCache: 0,
          congested: false,
          lastError: `RTMP auth failed for ${demoStreamKey}`
        },
        composition: {
          status: "applied",
          appliedCount: 1,
          skippedCount: 0,
          skippedKinds: [],
          runtimeCompositorBackend: "android-canvas-mediacodec",
          runtimeCompositedFrameCount: 540,
          runtimeDroppedFrameCount: 2,
          runtimeCompositionFailureCount: 0,
          message: "Native screen capture ready"
        },
        message: "Android native runtime failed"
      }
    });

    const nativeCheck = diagnostics.checks.find((check) => check.code === "native-runtime-failed");
    expect(nativeCheck?.status).toBe("fail");
    expect(nativeCheck?.message).toContain(redactStreamKey(demoStreamKey));
    expect(nativeCheck?.message).not.toContain(demoStreamKey);
    expect(diagnostics.checks.some((check) => check.code === "native-runtime-stale")).toBe(false);
  });

  it("warns when the native publisher reports congestion", () => {
    const scene = createDefaultScene();
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        streamKey: demoStreamKey
      }
    };
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({
        bitrateKbps: 4500,
        fps: 30,
        elapsedSeconds: 20,
        message: "Live"
      }),
      nativeRuntime: {
        platform: "android",
        runtimeStatus: "live",
        updatedAt: Date.now(),
        stale: false,
        elapsedSeconds: 20,
        videoFrames: 540,
        encodedBytes: 9_200_000,
        droppedFrames: 2,
        publisher: {
          state: "published",
          videoEncoderBackend: "mediacodec-h264",
          audioEncoderBackend: "mediacodec-aac",
          reconnectAttempts: 0,
          sentVideoFrames: 540,
          sentAudioFrames: 910,
          droppedVideoFrames: 2,
          droppedAudioFrames: 1,
          bytesWritten: 9_200_000,
          cacheSize: 120,
          itemsInCache: 80,
          congested: true,
          lastError: ""
        },
        composition: {
          status: "applied",
          appliedCount: 1,
          skippedCount: 0,
          skippedKinds: [],
          message: "Native screen capture ready"
        },
        message: "Android native runtime live"
      }
    });

    const nativeCheck = diagnostics.checks.find((check) => check.code === "native-runtime-congested");
    expect(nativeCheck?.status).toBe("warn");
    expect(nativeCheck?.message).toContain("80/120");
  });

  it("warns when the native encoder rejects a live video bitrate update", () => {
    const scene = nativeReadyScene();
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        streamKey: demoStreamKey
      }
    };
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeRuntimeWithAudioProcessing(nativeAudioProcessing());
    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      platform: "ios",
      state: { status: "live" },
      health: health({ bitrateKbps: 3_500, fps: 30, elapsedSeconds: 20 }),
      nativeRuntime: {
        ...runtime,
        publisher: {
          ...runtime.publisher,
          bitrateAdaptation: {
            status: "failed",
            initialTargetKbps: 3_500,
            requestedTargetKbps: 2_500,
            appliedTargetKbps: 3_500,
            minimumAppliedKbps: 3_500,
            updateCount: 0,
            failureCount: 1,
            lastUpdatedAt: Date.parse("2026-06-23T00:00:09.900Z")
          }
        }
      }
    });

    const nativeCheck = diagnostics.checks.find((check) => check.code === "native-runtime-live-video-bitrate-failed");
    expect(nativeCheck?.status).toBe("warn");
    expect(nativeCheck?.message).toContain("requested 2500 kbps");
    expect(nativeCheck?.message).toContain("3500 kbps remained applied");
  });

  it("reports native adaptive bitrate controller metrics and its last decision", () => {
    const scene = nativeReadyScene();
    const profile = createDefaultStudioProfile();
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeRuntimeWithAudioProcessing(nativeAudioProcessing());
    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      platform: "ios",
      state: { status: "live" },
      health: health({ bitrateKbps: 2_800, fps: 30, elapsedSeconds: 20 }),
      nativeRuntime: {
        ...runtime,
        publisher: {
          ...runtime.publisher,
          bitrateAdaptation: {
            status: "reduced",
            initialTargetKbps: 3_500,
            requestedTargetKbps: 2_800,
            appliedTargetKbps: 2_800,
            minimumAppliedKbps: 2_100,
            updateCount: 3,
            failureCount: 0,
            lastUpdatedAt: Date.parse("2026-06-23T00:00:09.500Z"),
            controlOwner: "native",
            controllerState: "cooldown",
            baselineTargetKbps: 3_500,
            effectiveTargetKbps: 2_800,
            floorTargetKbps: 2_100,
            pendingTargetKbps: 2_800,
            automaticReductionCount: 2,
            automaticRestorationCount: 1,
            pressureSampleCount: 4,
            healthySampleCount: 2,
            cooldownRemainingMs: 7_500,
            recoveryEligibleInMs: 19_500,
            publishGeneration: 4,
            cumulativeReconnectCount: 3,
            lastDecisionAt: Date.parse("2026-06-23T00:00:09.500Z"),
            lastDecisionReason: "Queue pressure persisted for three samples."
          }
        }
      }
    });

    expect(diagnostics.nativeRuntime?.publisher.bitrateAdaptation).toMatchObject({
      controlOwner: "native",
      controllerState: "cooldown",
      baselineTargetKbps: 3_500,
      effectiveTargetKbps: 2_800,
      floorTargetKbps: 2_100,
      automaticReductionCount: 2,
      automaticRestorationCount: 1,
      pressureSampleCount: 4,
      healthySampleCount: 2,
      cooldownRemainingMs: 7_500,
      recoveryEligibleInMs: 19_500,
      publishGeneration: 4,
      cumulativeReconnectCount: 3
    });
    const report = formatStreamDiagnosticReport(createStreamDiagnosticReport(diagnostics));
    expect(report).toContain(
      "Adaptive bitrate controller: owner native / state cooldown / effective 2800 kbps vs baseline 3500 kbps / floor 2100 kbps / pending 2800 kbps / reductions 2 / restorations 1 / generation 4 / reconnects 3"
    );
    expect(report).toContain(
      "Adaptive bitrate samples: pressure 4 / healthy 2 / cooldown 7500ms / recovery eligible in 19500ms"
    );
    expect(report).toContain(
      "Adaptive bitrate last decision: 2026-06-23T00:00:09.500Z / Queue pressure persisted for three samples."
    );
  });

  it("keeps adaptive controller telemetry unreported for older native runtime payloads", () => {
    const scene = nativeReadyScene();
    const profile = createDefaultStudioProfile();
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      platform: "ios",
      state: { status: "live" },
      health: health({ bitrateKbps: 3_500, fps: 30, elapsedSeconds: 20 }),
      nativeRuntime: nativeRuntimeWithAudioProcessing(nativeAudioProcessing())
    });

    expect(diagnostics.nativeRuntime?.publisher.bitrateAdaptation).toBeUndefined();
    const report = formatStreamDiagnosticReport(createStreamDiagnosticReport(diagnostics));
    expect(report).toContain("Adaptive bitrate controller: not reported");
    expect(report).toContain("Adaptive bitrate samples: not reported");
    expect(report).toContain("Adaptive bitrate last decision: not reported");
  });

  it("normalizes hostile adaptive bitrate telemetry without leaking controller secrets", () => {
    const scene = nativeReadyScene();
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        streamKey: demoStreamKey
      }
    };
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeRuntimeWithAudioProcessing(nativeAudioProcessing());
    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      platform: "ios",
      state: { status: "live" },
      health: health({ bitrateKbps: 3_500, fps: 30, elapsedSeconds: 20 }),
      nativeRuntime: {
        ...runtime,
        publisher: {
          ...runtime.publisher,
          bitrateAdaptation: {
            status: "unsafe" as "steady",
            initialTargetKbps: Number.NaN,
            requestedTargetKbps: -1,
            appliedTargetKbps: Number.POSITIVE_INFINITY,
            minimumAppliedKbps: Number.MAX_VALUE,
            updateCount: -2,
            failureCount: 1.6,
            lastUpdatedAt: Number.NaN,
            controlOwner: "javascript" as "native",
            controllerState: "pressure\nAuthorization: Bearer controller-secret-value",
            baselineTargetKbps: Number.POSITIVE_INFINITY,
            effectiveTargetKbps: Number.MAX_VALUE,
            floorTargetKbps: -1,
            pendingTargetKbps: Number.NaN,
            automaticReductionCount: -1,
            automaticRestorationCount: Number.NEGATIVE_INFINITY,
            pressureSampleCount: 2.6,
            healthySampleCount: -2,
            cooldownRemainingMs: Number.POSITIVE_INFINITY,
            recoveryEligibleInMs: Number.MAX_VALUE,
            publishGeneration: -4,
            cumulativeReconnectCount: 3.4,
            lastDecisionAt: Number.NaN,
            lastDecisionReason: `Authorization: Bearer adaptive-secret-value ${demoStreamKey}\n${"x".repeat(300)}`
          }
        }
      }
    });

    const adaptation = diagnostics.nativeRuntime?.publisher.bitrateAdaptation;
    expect(adaptation).toMatchObject({
      status: "unknown",
      controlOwner: "none",
      baselineTargetKbps: 0,
      effectiveTargetKbps: Number.MAX_SAFE_INTEGER,
      floorTargetKbps: 0,
      pendingTargetKbps: 0,
      automaticReductionCount: 0,
      automaticRestorationCount: 0,
      pressureSampleCount: 3,
      healthySampleCount: 0,
      cooldownRemainingMs: 0,
      recoveryEligibleInMs: Number.MAX_SAFE_INTEGER,
      publishGeneration: 0,
      cumulativeReconnectCount: 3,
      lastDecisionAt: 0
    });
    expect((adaptation?.lastDecisionReason ?? "").length).toBeLessThanOrEqual(160);
    const report = formatStreamDiagnosticReport(createStreamDiagnosticReport(diagnostics));
    expect(report).toContain("Adaptive bitrate controller: owner none");
    expect(report).toContain("Adaptive bitrate last decision: none / Authorization: Bearer [redacted]");
    expect(report).not.toContain("adaptive-secret-value");
    expect(report).not.toContain("controller-secret-value");
    expect(report).not.toContain(demoStreamKey);
  });

  it("redacts stream keys that appear before the final publish URL segment", () => {
    const scene = createDefaultScene();
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        platform: "custom" as const,
        presetId: "custom-rtmps" as const,
        serverUrl: "rtmps://live.example.test/app/{stream_key}/primary",
        streamKey: demoStreamKey
      }
    };
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "idle" },
      health: health()
    });

    expect(diagnostics.target.publishUrlPreview).toContain(redactStreamKey(demoStreamKey));
    expect(diagnostics.target.publishUrlPreview).not.toContain(demoStreamKey);
  });

  it("normalizes likely embedded stream keys from server URLs before diagnostics", () => {
    const embeddedStreamKey = "demo-1234-segment";
    const scene = createDefaultScene();
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        platform: "youtube-live" as const,
        presetId: "youtube-live-rtmps" as const,
        serverUrl: `rtmps://a.rtmps.youtube.com/live2/${embeddedStreamKey}`,
        streamKey: ""
      }
    };
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "idle" },
      health: health({ message: "Waiting for stream key cleanup." })
    });
    const report = createStreamDiagnosticReport(diagnostics, new Date("2026-06-22T00:00:00.000Z"));
    const json = serializeStreamDiagnosticReport(report);
    const text = formatStreamDiagnosticReport(report);

    expect(readiness.sanitizedProfile.destination.serverUrl).toBe("rtmps://a.rtmps.youtube.com/live2");
    expect(readiness.sanitizedProfile.destination.streamKey).toBe(embeddedStreamKey);
    expect(diagnostics.target.application).toBe("live2");
    expect(diagnostics.target.streamKeyPreview).toContain(redactStreamKey(embeddedStreamKey));
    expect(diagnostics.target.publishUrlPreview).toContain(redactStreamKey(embeddedStreamKey));
    expect(json).not.toContain(embeddedStreamKey);
    expect(text).not.toContain(embeddedStreamKey);
  });

  it("redacts stream keys from endpoint application paths", () => {
    const scene = createDefaultScene();
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        platform: "custom" as const,
        presetId: "custom-rtmps" as const,
        serverUrl: `rtmps://live.example.test/app/${demoStreamKey}`,
        streamKey: demoStreamKey
      }
    };
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "idle" },
      health: health()
    }, [
      {
        id: `event-${demoStreamKey}`,
        at: "2026-06-22T00:00:00.000Z",
        kind: "operation",
        severity: "fail",
        title: "Start failed",
        message: `RTMP rejected ${demoStreamKey}`
      }
    ]);
    const report = serializeStreamDiagnosticReport(createStreamDiagnosticReport(diagnostics, new Date("2026-06-22T00:00:00.000Z")));

    expect(diagnostics.target.application).toContain(redactStreamKey(demoStreamKey));
    expect(diagnostics.target.application).not.toContain(demoStreamKey);
    expect(diagnostics.session.events[0].id).toContain(redactStreamKey(demoStreamKey));
    expect(diagnostics.session.events[0].id).not.toContain(demoStreamKey);
    expect(diagnostics.session.events[0].message).toContain(redactStreamKey(demoStreamKey));
    expect(diagnostics.session.events[0].message).not.toContain(demoStreamKey);
    expect(report).not.toContain(demoStreamKey);
  });

  it("redacts chat event details from diagnostic exports", () => {
    const scene = createDefaultScene();
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        streamKey: demoStreamKey
      }
    };
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3500, fps: 30 })
    }, [
      {
        id: "chat-private-1",
        at: "2026-06-22T00:00:00.000Z",
        kind: "chat",
        severity: "warn",
        title: `Viewer Alice ${demoStreamKey}`,
        message: `Alice says private phone 555-1234 and ${demoStreamKey}`
      }
    ]);
    const report = createStreamDiagnosticReport(diagnostics, new Date("2026-06-22T00:00:00.000Z"));
    const json = serializeStreamDiagnosticReport(report);
    const text = formatStreamDiagnosticReport(report);

    expect(diagnostics.session.events[0]).toMatchObject({
      kind: "chat",
      severity: "warn",
      title: "Chat readout event",
      message: "Chat readout event details redacted for viewer privacy."
    });
    expect(json).toContain("Chat readout event details redacted for viewer privacy.");
    expect(text).toContain("Chat readout event details redacted for viewer privacy.");
    expect(json).not.toContain("Alice");
    expect(text).not.toContain("Alice");
    expect(json).not.toContain("555-1234");
    expect(text).not.toContain("555-1234");
    expect(json).not.toContain("private phone");
    expect(text).not.toContain("private phone");
    expect(json).not.toContain(demoStreamKey);
    expect(text).not.toContain(demoStreamKey);
  }, 10_000);

  it("redacts sensitive values during final diagnostic report export", () => {
    const scene = createDefaultScene();
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        streamKey: demoStreamKey
      }
    };
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "failed" },
      health: health({
        message: `Authorization: Bearer diagnostic-access-token-secret with ${demoStreamKey}`
      })
    });
    const report = createStreamDiagnosticReport(diagnostics, new Date("2026-06-22T00:00:00.000Z"));
    const mutableReport = report as unknown as {
      diagnostics: {
        summary: string;
        telemetry: { message: string };
        session: { historySummary: { summary: string; recommendation: string } };
        api?: { serialized: string };
      };
      publicLaunchChecklist?: { summary: string; primaryAction: string } | null;
    };
    mutableReport.diagnostics.summary = `Failed Authorization: Bearer diagnostic-access-token-secret with ${demoStreamKey}`;
    mutableReport.diagnostics.telemetry.message =
      "Contact viewer@example.com / 090-1234-5678 / discord.gg/privateRoom / https://discord.com/api/webhooks/123456789012345678/diagnosticWebhookTokenValue1234567890";
    mutableReport.diagnostics.session.historySummary.summary =
      "Inspect www.example.org/private, example.tv/show, a.rtmps.youtube.com/private, and https://www.twitch.tv/activate?public=true&device-code=DIAG-CODE";
    mutableReport.diagnostics.session.historySummary.recommendation =
      "callback mobilelivecaster://oauth/twitch?access_token=diagnostic-oauth-token-secret";
    mutableReport.diagnostics.api = {
      serialized:
        '{"apiKey":"diagnostic-api-key-secret","nestedClientSecret":"diagnostic-client-secret"} customOauthToken=diagnostic-custom-token-secret https://id.twitch.tv/oauth2/authorize?client_id=tw-client&redirect_uri=mobilelivecaster%3A%2F%2Foauth%2Ftwitch&response_type=token&scope=chat%3Aread&state=diagnostic-state-secret'
    };

    const json = serializeStreamDiagnosticReport(report, { secrets: [demoStreamKey] });
    const text = formatStreamDiagnosticReport(report, { secrets: [demoStreamKey] });
    const exported = `${json}\n${text}`;

    expect(exported).toContain("[redacted]");
    expect(json).toContain("\"host\": \"a.rtmps.youtube.com\"");
    expect(text).toContain("Endpoint: a.rtmps.youtube.com");
    expect(exported).not.toContain(demoStreamKey);
    expect(exported).not.toContain("diagnostic-access-token-secret");
    expect(exported).not.toContain("diagnostic-oauth-token-secret");
    expect(exported).not.toContain("diagnostic-api-key-secret");
    expect(exported).not.toContain("diagnostic-client-secret");
    expect(exported).not.toContain("diagnostic-custom-token-secret");
    expect(exported).not.toContain("id.twitch.tv/oauth2/authorize");
    expect(exported).not.toContain("diagnostic-state-secret");
    expect(exported).not.toContain("www.twitch.tv/activate");
    expect(exported).not.toContain("DIAG-CODE");
    expect(exported).not.toContain("mobilelivecaster://oauth");
    expect(exported).not.toContain("viewer@example.com");
    expect(exported).not.toContain("090-1234-5678");
    expect(exported).not.toContain("discord.gg/privateRoom");
    expect(exported).not.toContain("diagnosticWebhookTokenValue1234567890");
    expect(exported).not.toContain("discord.com/api/webhooks/123456789012345678");
    expect(exported).not.toContain("www.example.org");
    expect(exported).not.toContain("example.tv");
    expect(exported).not.toContain("a.rtmps.youtube.com/private");
  });

  it("preserves generated evidence fingerprints in diagnostic exports unless explicitly secret", () => {
    const scene = createDefaultScene();
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        streamKey: demoStreamKey
      }
    };
    const readiness = createReadinessReport(scene, profile);
    const baseDiagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "idle" },
      health: health()
    });
    const run = createStreamValidationRun({
      diagnostics: baseDiagnostics,
      devicePlatform: "android",
      result: "pass",
      now: new Date("2026-06-22T00:00:00.000Z")
    });
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health()
      },
      [],
      [],
      [],
      [run],
      null,
      { now: new Date("2026-06-22T00:01:00.000Z") }
    );
    const sceneFingerprint = "scene1-12345678-999";
    const evidenceFingerprint = "sve1-87654321-777";
    const runFingerprint = "svr1-97471090-868";
    const latestRun = diagnostics.validationEvidence.latestRun;
    if (!latestRun) {
      throw new Error("Expected a retained validation run for fingerprint export coverage.");
    }
    diagnostics.validationEvidence.latestEligibleRun = { ...latestRun };
    diagnostics.validationEvidence.latestPassingRun = { ...latestRun };
    diagnostics.scene.fingerprint = sceneFingerprint;
    diagnostics.validationEvidence.fingerprint = evidenceFingerprint;
    diagnostics.validationEvidence.requiredSceneFingerprint = sceneFingerprint;
    diagnostics.validationEvidence.runManifest[0].fingerprint = runFingerprint;
    diagnostics.validationEvidence.runManifest[0].sceneFingerprint = sceneFingerprint;
    for (const retainedRun of [
      diagnostics.validationEvidence.latestRun,
      diagnostics.validationEvidence.latestEligibleRun,
      diagnostics.validationEvidence.latestPassingRun
    ]) {
      if (retainedRun) {
        retainedRun.fingerprint = runFingerprint;
        retainedRun.sceneFingerprint = sceneFingerprint;
      }
    }
    const report = createStreamDiagnosticReport(diagnostics, new Date("2026-06-22T00:02:00.000Z"));

    const json = serializeStreamDiagnosticReport(report);
    const text = formatStreamDiagnosticReport(report);
    const exported = JSON.parse(json) as typeof report;

    expect(text).toContain(sceneFingerprint);
    expect(text).toContain(evidenceFingerprint);
    expect(text).toContain(runFingerprint);
    expect(exported.diagnostics.scene.fingerprint).toBe(sceneFingerprint);
    expect(exported.diagnostics.validationEvidence.fingerprint).toBe(evidenceFingerprint);
    expect(exported.diagnostics.validationEvidence.requiredSceneFingerprint).toBe(sceneFingerprint);
    expect(exported.diagnostics.validationEvidence.runManifest[0].fingerprint).toBe(runFingerprint);
    expect(exported.diagnostics.validationEvidence.latestRun?.fingerprint).toBe(runFingerprint);
    expect(exported.diagnostics.validationEvidence.latestEligibleRun?.fingerprint).toBe(runFingerprint);
    expect(exported.diagnostics.validationEvidence.latestPassingRun?.fingerprint).toBe(runFingerprint);
    expect(formatStreamDiagnosticReport(report, { secrets: [runFingerprint] })).not.toContain(runFingerprint);
    expect(serializeStreamDiagnosticReport(report, { secrets: [runFingerprint] })).not.toContain(runFingerprint);
  });

  it("keeps stream-stop chat disconnect events while redacting details", () => {
    const scene = createDefaultScene();
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        streamKey: demoStreamKey
      }
    };
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "idle" },
      health: health()
    }, [
      {
        id: "chat-stop-1",
        at: "2026-06-22T00:00:00.000Z",
        kind: "chat",
        severity: "info",
        title: "Chat auto-disconnect stopped",
        message: `Stopped chat with private moderator note and ${demoStreamKey}`
      }
    ]);
    const report = createStreamDiagnosticReport(diagnostics, new Date("2026-06-22T00:00:00.000Z"));
    const text = formatStreamDiagnosticReport(report);

    expect(diagnostics.session.events[0]).toMatchObject({
      title: "Chat auto-disconnect stopped",
      message: "Chat readout disconnected when the stream stopped. Details redacted for viewer privacy."
    });
    expect(text).toContain("Chat auto-disconnect stopped");
    expect(text).not.toContain("private moderator note");
    expect(text).not.toContain(demoStreamKey);
  });

  it("fails diagnostics when the engine snapshot is failed", () => {
    const scene = createDefaultScene();
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        streamKey: demoStreamKey
      }
    };
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "failed" },
      health: health({ message: "RTMP handshake failed" })
    });

    expect(diagnostics.status).toBe("fail");
    expect(diagnostics.summary).toContain("blocking");
    expect(diagnostics.checks.some((check) => check.code === "engine-failed")).toBe(true);
    expect(diagnostics.recovery.mode).toBe("failed");
    expect(diagnostics.recovery.nextRetryDelayMs).toBe(1000);
  });

  it("redacts stream keys from engine health messages", () => {
    const baseScene = createDefaultScene();
    const scene = {
      ...baseScene,
      sources: baseScene.sources.map((source) =>
        source.id === "source-background" ? { ...source, name: `background ${demoStreamKey}` } : source
      )
    };
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        streamKey: demoStreamKey
      }
    };
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "failed" },
      health: health({ message: `RTMP handshake failed for ${demoStreamKey}` })
    });

    expect(diagnostics.telemetry.message).toContain(redactStreamKey(demoStreamKey));
    expect(diagnostics.telemetry.message).not.toContain(demoStreamKey);
    expect(diagnostics.checks.find((check) => check.code === "engine-failed")?.message).not.toContain(demoStreamKey);
    expect(diagnostics.nativeComposition.issues.find((issue) => issue.sourceId === "source-background")?.sourceName).toContain(
      redactStreamKey(demoStreamKey)
    );
    expect(diagnostics.nativeComposition.issues.find((issue) => issue.sourceId === "source-background")?.sourceName).not.toContain(
      demoStreamKey
    );
  });

  it("redacts OAuth and API secrets from diagnostics messages and session events", () => {
    const scene = createDefaultScene();
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        streamKey: demoStreamKey
      }
    };
    const readiness = createReadinessReport(scene, profile);

    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "failed" },
        health: health({
          message:
            `Authorization: Bearer engine-access-token-secret ${demoStreamKey} mobilelivecaster://oauth/youtube?code=engine-code-secret`
        })
      },
      [
        {
          id: "platform-api-secret",
          at: "2026-06-22T00:00:02.000Z",
          kind: "platform-api",
          severity: "fail",
          title: "OAuth callback exchange failed",
          message:
            "Authorization: Bearer session-access-token-secret refresh_token=session-refresh-secret client_secret=session-client-secret"
        }
      ]
    );
    const json = JSON.stringify(diagnostics);

    expect(json).not.toContain("engine-access-token-secret");
    expect(json).not.toContain("engine-code-secret");
    expect(json).not.toContain("mobilelivecaster://oauth");
    expect(json).not.toContain("session-access-token-secret");
    expect(json).not.toContain("session-refresh-secret");
    expect(json).not.toContain("session-client-secret");
    expect(json).not.toContain(demoStreamKey);
    expect(diagnostics.telemetry.message).toContain("Authorization: Bearer [redacted]");
    expect(diagnostics.telemetry.message).toContain("[oauth callback redacted]");
    expect(diagnostics.session.events[0]?.message).toContain("refresh_token=[redacted]");
    expect(diagnostics.session.events[0]?.message).toContain("client_secret=[redacted]");
  });

  it("serializes a shareable diagnostic report without raw stream keys", () => {
    const scene = createDefaultScene();
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        streamKey: demoStreamKey
      }
    };
    const readiness = createReadinessReport(scene, profile);
    const healthSamples = [
      {
        at: "2026-06-22T00:00:01.000Z",
        status: "live" as const,
        elapsedSeconds: 1,
        bitrateKbps: 3600,
        fps: 30,
        droppedFrames: 0,
        reconnectAttempts: 0
      },
      {
        at: "2026-06-22T00:00:05.000Z",
        status: "live" as const,
        elapsedSeconds: 5,
        bitrateKbps: 3500,
        fps: 30,
        droppedFrames: 0,
        reconnectAttempts: 0
      }
    ];
    const sessionSummary = createStreamSessionSummary({
      events: [
        {
          id: "platform-api-started",
          at: "2026-06-22T00:00:02.000Z",
          kind: "platform-api",
          severity: "info",
          title: "Platform publishing status refresh started",
          message: "Platform publishing status refresh started."
        },
        {
          id: "platform-api-succeeded",
          at: "2026-06-22T00:00:03.000Z",
          kind: "platform-api",
          severity: "info",
          title: "Platform publishing status refresh succeeded",
          message: "Platform publishing status refresh completed."
        }
      ],
      healthSamples,
      target: { bitrateKbps: 3500, fps: 30 },
      endReason: "stopped",
      endedAt: new Date("2026-06-22T00:00:06.000Z"),
      micExpected: false
    });
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "live" },
        health: health({ message: `Publishing with ${demoStreamKey}`, bitrateKbps: 3600, fps: 30 })
      },
      [],
      healthSamples,
      sessionSummary ? [sessionSummary] : []
    );

    const preflight = createStreamStartPreflightReport({
      readiness,
      streamStatus: "idle",
      profile,
      validation: diagnostics.validation
    });
    const publicLaunchChecklist = createPublicLaunchChecklist({
      preflight,
      diagnostics,
      platformPublishingFreshness: assessPlatformPublishingFreshness(diagnostics.platformPublishing, new Date("2026-06-22T00:00:00.000Z")),
      profile
    });
    const report = createStreamDiagnosticReport(diagnostics, new Date("2026-06-22T00:00:00.000Z"), publicLaunchChecklist);
    const json = serializeStreamDiagnosticReport(report);
    const text = formatStreamDiagnosticReport(report);

    expect(report.app).toEqual({ name: "MobileLiveCaster", reportVersion: 2 });
    expect(report.generatedAt).toBe("2026-06-22T00:00:00.000Z");
    expect(report.publicLaunchChecklist?.status).toBe(publicLaunchChecklist.status);
    expect(json).toContain("MobileLiveCaster");
    expect(text).toContain("MobileLiveCaster Diagnostics");
    expect(text).toContain("Public Launch Checklist");
    expect(text).toContain("Start lock: off / blocked no");
    expect(text).toContain("Recovery");
    expect(text).toContain("Active Quality Incidents");
    expect(text).toContain("Quality Advisor");
    expect(text).toContain("Health History");
    expect(text).toContain("Audio Validation");
    expect(text).toContain("Chat Readout");
    expect(text).toContain("Text Overlays");
    expect(text).toContain("Sources: 2/2 on program / 2 enabled / 2/2 manual / 0/0 live-caption");
    expect(text).toContain("Timed manual: 0 active / 0 queued / 0 expired / 2 pinned");
    expect(text).toContain("Completed Sessions");
    expect(text).toContain("Platform API: 2 events / 0 failed");
    expect(text).toContain("Chat readout: 0 events / 0 reconnects / 0 exhausted");
    expect(text).toContain("Last platform API: 2 events / 0 failed");
    expect(text).toContain("Last chat readout: 0 events / 0 reconnects / 0 exhausted");
    expect(text).toContain("Commercial Validation");
    expect(text).toContain("Validate mic FX and monitor");
    expect(text).toContain("Validate chat readout");
    expect(text).toContain("Evidence audio");
    expect(text).toContain("Evidence chat readout");
    expect(text).toContain("Evidence run manifest: -");
    expect(text).toContain("Session Events");
    expect(json).toContain("backoffWindow");
    expect(json).toContain("qualityIncidents");
    expect(json).toContain("qualityAdvisor");
    expect(json).toContain("textOverlay");
    expect(json).toContain("history");
    expect(json).toContain("historySummary");
    expect(json).toContain("lastSummary");
    expect(json).toContain("validation");
    expect(json).toContain("validationEvidence");
    expect(json).toContain("runManifest");
    expect(report.diagnostics.session.lastSummary?.outcome).toBe("clean");
    expect(report.diagnostics.session.historySummary.totalSessions).toBe(1);
    expect(report.diagnostics.session.historySummary.cleanRate).toBe(100);
    expect(report.diagnostics.validation.status).toBe("needs-test");
    expect(report.diagnostics.validationEvidence.summary).toContain("No physical validation");
    expect(text).toContain("History recommendation");
    expect(json).toContain(redactStreamKey(demoStreamKey));
    expect(text).toContain(redactStreamKey(demoStreamKey));
    expect(json).not.toContain(demoStreamKey);
    expect(text).not.toContain(demoStreamKey);
  });
});

describe("Live2D native runtime health check parity with the commercial release gate", () => {
  it("passes a release-ready Live2D composition", () => {
    expect(nativeRuntimeCheckFor(nativeRuntimeWithHealthyLive2D("ios"))?.status).toBe("pass");
  });

  it.each([
    ["pending", "model-io"],
    ["failed", "model-io"],
    ["applied", "model-io"]
  ] as const)(
    "never adopts a raw composition message for status %s with Live2D failure code %s",
    (status, failureCode) => {
      const exported = live2dExports(
        nativeRuntimeWithHealthyLive2D(
          "ios",
          untrustedComposition({ status, live2dLastRenderFailureCode: failureCode, message: "PRIVATE_MARKER" })
        )
      );
      expect(exported.check?.status).toBe("warn");
      expect(exported.check?.message).not.toContain("PRIVATE_MARKER");
      expect(exported.text).not.toContain("PRIVATE_MARKER");
      expect(exported.json).not.toContain("PRIVATE_MARKER");
    }
  );

  it.each([
    ["a development SDK", { live2dSdkMode: "development" }, "development"],
    ["an unverified release SDK", { live2dSdkReleaseTrustVerified: false }, "release-unverified"],
    ["no SDK mode", { live2dSdkMode: "none" }, "none"]
  ] as const)("warns on %s for a Live2D stream", (_name, overrides, trustLevel) => {
    const check = nativeRuntimeCheckFor(nativeRuntimeWithHealthyLive2D("ios", untrustedComposition(overrides)));
    expect(check?.status).toBe("warn");
    expect(check?.message).toContain(trustLevel);
  });

  it.each([
    ["zero active poses", { live2dActivePoseCount: 0 }],
    ["fewer active poses than sources", { live2dSourceCount: 2, live2dModelLoadedCount: 2, live2dRenderedSourceCount: 2, live2dPoseAppliedSourceCount: 2, live2dPosePayloadCount: 2, live2dActivePoseCount: 1 }]
  ] as const)("warns on %s for a Live2D stream", (_name, overrides) => {
    const check = nativeRuntimeCheckFor(nativeRuntimeWithHealthyLive2D("ios", untrustedComposition(overrides)));
    expect(check?.status).toBe("warn");
  });

  it.each(["live2dMaxRenderDurationMs", "live2dRenderFailureCount", "live2dRenderAttemptCount"] as const)(
    "does not warn on a malformed %s when the stream has a valid zero Live2D source count",
    (field) => {
      const baseline = nativeRuntimeWithHealthyLive2D("ios", untrustedComposition({ live2dSourceCount: 0 }));
      const malformed = nativeRuntimeWithHealthyLive2D(
        "ios",
        untrustedComposition({ live2dSourceCount: 0, [field]: "PRIVATE_MARKER" })
      );
      expect(nativeRuntimeCheckFor(baseline)?.status).toBe("pass");
      expect(nativeRuntimeCheckFor(malformed)?.status).toBe("pass");
      const exported = live2dExports(malformed);
      expect(exported.json).not.toContain("PRIVATE_MARKER");
      expect(exported.text).not.toContain("PRIVATE_MARKER");
    }
  );

  it.each([0.5, -1, "1"] as const)(
    "still warns on malformed renderer telemetry when the Live2D source count itself is invalid (%s)",
    (sourceCount) => {
      const check = nativeRuntimeCheckFor(
        nativeRuntimeWithHealthyLive2D(
          "ios",
          untrustedComposition({ live2dSourceCount: sourceCount, live2dMaxRenderDurationMs: "bad" })
        )
      );
      expect(check?.status).toBe("warn");
    }
  );
});

describe("Live2D export privacy and release parity regressions", () => {
  const exportsWithSupportBundle = (nativeRuntime: NativeRuntimeTelemetry) => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3_500, fps: 30, message: "Live" }),
      nativeRuntime
    });
    const report = createStreamDiagnosticReport(diagnostics);
    const preflight = createStreamStartPreflightReport({ readiness, streamStatus: "live" });
    const bundle = createSupportBundle({ scene, profile, readiness, preflight, diagnostics });
    return {
      check: diagnostics.checks.find((check) => check.label === "Native runtime"),
      text: formatStreamDiagnosticReport(report),
      json: serializeStreamDiagnosticReport(report),
      bundleText: formatSupportBundle(bundle),
      bundleJson: serializeSupportBundle(bundle)
    };
  };

  it("drops a cyclic composition reference so the raw native message never leaks", () => {
    const runtime = nativeRuntimeWithHealthyLive2D("ios", {
      status: "failed",
      live2dRendererStatus: "failed",
      message: "PRIVATE_MARKER"
    });
    (runtime.composition as unknown as Record<string, unknown>).self = runtime.composition;

    const exported = exportsWithSupportBundle(runtime);

    expect(exported.check?.message).not.toContain("PRIVATE_MARKER");
    expect(exported.text).not.toContain("PRIVATE_MARKER");
    expect(exported.json).not.toContain("PRIVATE_MARKER");
    expect(exported.bundleText).not.toContain("PRIVATE_MARKER");
    expect(exported.bundleJson).not.toContain("PRIVATE_MARKER");
  });

  it("withholds the raw native message when a Live2D pose payload is missing", () => {
    const exported = exportsWithSupportBundle(
      nativeRuntimeWithHealthyLive2D("ios", { live2dMissingPoseCount: 1, message: "PRIVATE_MARKER" })
    );

    expect(exported.check?.status).toBe("warn");
    expect(exported.check?.message).toContain("missing 1 Live2D pose payload");
    expect(exported.text).not.toContain("PRIVATE_MARKER");
    expect(exported.json).not.toContain("PRIVATE_MARKER");
    expect(exported.bundleJson).not.toContain("PRIVATE_MARKER");
  });

  it.each([
    ["a zero SDK core version", { live2dSdkCoreVersion: 0 }],
    ["zero pose payloads", { live2dPosePayloadCount: 0 }],
    ["an omitted missing pose count", { live2dMissingPoseCount: undefined }]
  ] as const)("does not pass a 1-source Live2D stream with %s, matching the commercial release gate", (_name, overrides) => {
    const runtime = nativeRuntimeWithHealthyLive2D("ios", { ...overrides, message: "PRIVATE_MARKER" });
    const exported = exportsWithSupportBundle(runtime);

    expect(exported.check?.status).toBe("warn");
    expect(exported.check?.message).not.toContain("PRIVATE_MARKER");
    expect(exported.json).not.toContain("PRIVATE_MARKER");
  });
});

describe("Astra review regressions: Live2D export aliasing, malformed telemetry and deep nesting", () => {
  const allExports = (nativeRuntime: NativeRuntimeTelemetry, extend?: (diagnostics: object) => void) => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3_500, fps: 30, message: "Live" }),
      nativeRuntime
    });
    extend?.(diagnostics);
    const report = createStreamDiagnosticReport(diagnostics);
    const preflight = createStreamStartPreflightReport({ readiness, streamStatus: "live" });
    const bundle = createSupportBundle({ scene, profile, readiness, preflight, diagnostics });
    return { diagnostics, report, bundle };
  };

  it.each(["PRIVATE_MARKER", "PRIVATE_RUNTIME"])(
    "withholds the top-level runtime message %s during a Live2D render failure",
    (message) => {
      const runtime = nativeRuntimeWithHealthyLive2D("ios", {
        live2dRenderFailureCount: 1,
        message: "PRIVATE_MARKER"
      });
      const { report, bundle } = allExports({ ...runtime, message });
      const withheld = "Native Live2D renderer reported a failure; native message withheld.";
      expect(formatStreamDiagnosticReport(report)).toContain(`- Message: ${withheld}`);
      for (const json of [serializeStreamDiagnosticReport(report), serializeSupportBundle(bundle)]) {
        expect(json).not.toMatch(/PRIVATE_MARKER|PRIVATE_RUNTIME/);
        expect(JSON.parse(json).diagnostics.nativeRuntime.message).toBe(withheld);
      }
    }
  );

  it("strips Live2D strings from arbitrary diagnostics payloads", () => {
    const { report, bundle } = allExports(nativeRuntimeWithHealthyLive2D("ios"), (diagnostics) => {
      Object.assign(diagnostics, {
        extra: {
          payload: { live2dRuntimePoseJson: "PRIVATE_PAYLOAD", live2dRuntimeStatus: "PRIVATE_STATUS", count: 1 },
          scene: { renderGraph: [{ payload: { live2dRuntimePoseJson: "PRIVATE_NESTED_SCENE" } }] }
        }
      });
    });

    for (const json of [serializeStreamDiagnosticReport(report), serializeSupportBundle(bundle)]) {
      expect(json).not.toMatch(/PRIVATE_PAYLOAD|PRIVATE_STATUS|PRIVATE_NESTED_SCENE/);
      expect(JSON.parse(json).diagnostics.extra.payload).toEqual({ count: 1 });
    }
  });

  it("exports a failed Live2D runtime with a circular class instance", () => {
    class Box {
      self = this;
      message = "PRIVATE_MARKER";
      next?: Box;
    }
    const extra = new Box();
    let node = extra;
    for (let index = 0; index < 100; index += 1) {
      node.next = new Box();
      node = node.next;
    }
    const runtime = nativeRuntimeWithHealthyLive2D("ios", {
      live2dRenderFailureCount: 1,
      message: "PRIVATE_MARKER"
    });
    const { report, bundle } = allExports(Object.assign(runtime, { extra }));
    for (const json of [serializeStreamDiagnosticReport(report), serializeSupportBundle(bundle)]) {
      expect(json).not.toContain("PRIVATE_MARKER");
      const exported = JSON.parse(json).diagnostics.nativeRuntime.extra;
      expect(exported.message).toContain("native message withheld");
      expect(exported).not.toHaveProperty("self");
      expect(exported.next).toBeDefined();
      expect(JSON.stringify(exported).match(/"next"/g)?.length).toBeLessThan(100);
    }
  });

  it.each([
    ["without a self reference", false],
    ["with runtime.self = runtime", true]
  ] as const)("never leaks the native message through runtime.extra = runtime.composition (%s)", (_name, withSelf) => {
    const runtime = nativeRuntimeWithHealthyLive2D("ios", {
      status: "failed",
      live2dRendererStatus: "failed",
      message: "PRIVATE_MARKER"
    });
    const untyped = runtime as unknown as Record<string, unknown>;
    untyped.extra = runtime.composition;
    if (withSelf) {
      untyped.self = runtime;
    }

    const { report, bundle } = allExports(runtime);
    const json = serializeStreamDiagnosticReport(report);
    const bundleJson = serializeSupportBundle(bundle);

    expect(json).not.toContain("PRIVATE_MARKER");
    expect(bundleJson).not.toContain("PRIVATE_MARKER");
    expect(JSON.parse(json).diagnostics.nativeRuntime.extra?.message).not.toBe("PRIVATE_MARKER");
    expect(JSON.parse(bundleJson).diagnostics.nativeRuntime.extra?.message).not.toBe("PRIVATE_MARKER");
  });

  it("treats a non-string live2dLastRenderFailureCode as a render failure and withholds the native message", () => {
    expect(describeLive2DRendererTelemetry(untrustedComposition({ live2dLastRenderFailureCode: 7 })).lastFailureCode).toBe(
      "render-failure"
    );
    expect(describeLive2DRendererTelemetry(untrustedComposition({ live2dLastRenderFailureCode: null })).lastFailureCode).toBe(
      "none"
    );
    const runtime = nativeRuntimeWithHealthyLive2D(
      "ios",
      untrustedComposition({ live2dLastRenderFailureCode: 7, message: "PRIVATE_MARKER" })
    );
    const { diagnostics, report, bundle } = allExports(runtime);
    const check = diagnostics.checks.find((item) => item.label === "Native runtime");

    expect(check?.message).not.toContain("PRIVATE_MARKER");
    expect(formatStreamDiagnosticReport(report)).not.toContain("PRIVATE_MARKER");
    expect(serializeStreamDiagnosticReport(report)).not.toContain("PRIVATE_MARKER");
    expect(formatSupportBundle(bundle)).not.toContain("PRIVATE_MARKER");
    expect(serializeSupportBundle(bundle)).not.toContain("PRIVATE_MARKER");
    expect(JSON.parse(serializeStreamDiagnosticReport(report)).diagnostics.nativeRuntime.composition.live2dLastRenderFailureCode).toBe(
      "render-failure"
    );
  });

  describe("omitted Live2D failure and missing-pose counts", () => {
    const omitted = { live2dRenderFailureCount: undefined, live2dMissingPoseCount: undefined };
    const reportLines = (runtime: NativeRuntimeTelemetry) =>
      formatStreamDiagnosticReport(createStreamDiagnosticReport(diagnosticsForRuntime(runtime))).split("\n");

    it("reports them as unreported in the diagnostic text for an active Live2D source", () => {
      const lines = reportLines(nativeRuntimeWithHealthyLive2D("ios", omitted));
      const poseLine = lines.find((line) => line.startsWith("- Composition Live2D:"));
      const rendererLine = lines.find((line) => line.startsWith("- Composition Live2D renderer:"));

      expect(poseLine).toContain("missing unreported");
      expect(poseLine).not.toContain("missing 0");
      expect(rendererLine).toContain("failed unreported");
      expect(rendererLine).not.toContain("failed 0");
    });

    it("keeps explicit zeros and zero-source lines as 0 in the diagnostic text", () => {
      const healthy = reportLines(nativeRuntimeWithHealthyLive2D("ios"));
      expect(healthy.find((line) => line.startsWith("- Composition Live2D:"))).toContain("missing 0");
      expect(healthy.find((line) => line.startsWith("- Composition Live2D renderer:"))).toContain("failed 0");

      const noSources = reportLines(nativeRuntimeWithHealthyLive2D("ios", { ...omitted, live2dSourceCount: 0 }));
      expect(noSources.find((line) => line.startsWith("- Composition Live2D:"))).toContain("missing 0");
      expect(noSources.find((line) => line.startsWith("- Composition Live2D renderer:"))).toContain("failed 0");
    });

    it("labels an omitted missing-pose count as unreported in the Studio pose label", () => {
      const label = formatLive2DPoseMetricLabel(nativeRuntimeWithHealthyLive2D("ios", omitted).composition);
      expect(label).toContain("missing unreported");
      expect(label).not.toContain("missing 0");
      expect(formatLive2DPoseMetricLabel({ live2dSourceCount: 0 })).toContain("missing 0");
      expect(formatLive2DPoseMetricLabel(nativeRuntimeWithHealthyLive2D("ios").composition)).toContain("missing 0");
    });

    it("reports a null support bundle missing-pose count instead of an explicit zero", () => {
      const { bundle } = allExports(nativeRuntimeWithHealthyLive2D("ios", omitted));
      expect(bundle.summary.nativeRuntimeLive2dMissingPoseCount).toBeNull();
      expect(JSON.parse(serializeSupportBundle(bundle)).summary.nativeRuntimeLive2dMissingPoseCount).toBeNull();
      expect(formatSupportBundle(bundle)).toContain("missing unreported");

      const invalid = allExports(
        nativeRuntimeWithHealthyLive2D("ios", untrustedComposition({ live2dMissingPoseCount: "invalid" }))
      );
      expect(invalid.bundle.summary.nativeRuntimeLive2dMissingPoseCount).toBeNull();

      expect(allExports(nativeRuntimeWithHealthyLive2D("ios")).bundle.summary.nativeRuntimeLive2dMissingPoseCount).toBe(0);
      expect(
        allExports(nativeRuntimeWithHealthyLive2D("ios", { ...omitted, live2dSourceCount: 0 })).bundle.summary
          .nativeRuntimeLive2dMissingPoseCount
      ).toBe(0);
    });
  });

  it("rejects 2**53 Live2D counts as malformed, matching the release proof", () => {
    const unsafe = 2 ** 53;
    const runtime = nativeRuntimeWithHealthyLive2D("ios", {
      live2dSourceCount: unsafe,
      live2dModelLoadedCount: unsafe,
      live2dRenderedSourceCount: unsafe,
      live2dPoseAppliedSourceCount: unsafe,
      live2dPosePayloadCount: unsafe,
      live2dActivePoseCount: unsafe,
      message: "PRIVATE_MARKER"
    });

    expect(hasLive2DReleaseProof(runtime.composition, runtime.platform)).toBe(false);
    expect(describeLive2DRendererTelemetry(runtime.composition).malformedTelemetry).toBe(true);
    const check = nativeRuntimeCheckFor(runtime);
    expect(check?.status).not.toBe("pass");
    expect(check?.message).not.toContain("PRIVATE_MARKER");
    const { report } = allExports(runtime);
    const composition = JSON.parse(serializeStreamDiagnosticReport(report)).diagnostics.nativeRuntime.composition;
    expect(composition).not.toHaveProperty("live2dSourceCount");
    expect(composition.message).not.toBe("PRIVATE_MARKER");
  });

  it.each([
    ["without a cycle", false],
    ["with a cycle back to the root", true]
  ] as const)("serializes 20,000 nested objects under extra.next without a RangeError (%s)", (_name, withCycle) => {
    const { report, bundle } = allExports(nativeRuntimeWithHealthyLive2D("ios"), (diagnostics) => {
      const root: Record<string, unknown> = {};
      let node = root;
      for (let index = 0; index < 20_000; index += 1) {
        const next: Record<string, unknown> = { level: index };
        node.next = next;
        node = next;
      }
      if (withCycle) {
        node.next = root;
      }
      (diagnostics as Record<string, unknown>).extra = root;
    });
    (bundle as unknown as Record<string, unknown>).extra = (report.diagnostics as unknown as Record<string, unknown>).extra;

    let json = "";
    let bundleJson = "";
    expect(() => {
      json = serializeStreamDiagnosticReport(report, { secrets: ["live_secret_key"] });
    }).not.toThrow();
    expect(() => {
      bundleJson = serializeSupportBundle(bundle, { secrets: ["live_secret_key"] });
    }).not.toThrow();
    expect(JSON.parse(json).diagnostics.extra.next.level).toBe(0);
    expect(JSON.parse(bundleJson).generatedAt).toBe(bundle.generatedAt);
  });
});
