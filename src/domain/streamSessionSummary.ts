import {
  normalizeNativeVoicePitchEngineTelemetry,
  normalizeVoicePitchEngineFailureCount,
  normalizeVoicePitchEngineFallbackReason,
  type NativeVoicePitchEngineTelemetry,
  type VoicePitchEngineFallbackReason
} from "./voicePitchEngine";
import {
  summarizeStreamHealthHistory,
  streamHealthHistoryStartedAt,
  type StreamHealthHistorySummary,
  type StreamHealthSample
} from "./streamHealthHistory";
import {
  androidPlaybackCaptureBackend,
  androidPlaybackCaptureMinimumDurationSeconds,
  assessAndroidPlaybackCapture,
  isProductionNativeAudioEncoderBackend,
  isProductionNativeVideoEncoderBackend,
  isProductionVrmRendererBackend,
  normalizeNativeRuntimeAvSync,
  normalizeNativeRuntimeBitrateAdaptation,
  normalizeNativeRuntimeContinuity,
  normalizeNativeRuntimeNetwork,
  normalizeNativeVrmRenderFailureCode,
  type NativeRuntimeAvSyncStatus,
  type NativeRuntimeBitrateAdaptationControlOwner,
  type NativeRuntimeBitrateAdaptationStatus,
  type NativeRuntimeContinuityStatus,
  type NativeRuntimeNetwork,
  type NativeRuntimeTelemetry,
  type NativeVrmRenderFailureCode
} from "./nativeRuntime";
import { hasLive2DReleaseProof } from "./live2dRendererEvidence";
import { redactSecretsFromText } from "./persistencePrivacy";
import type { StreamSessionEvent } from "./streamSessionLog";
import {
  broadcastMicActivityFreshnessMs,
  broadcastMicActivityWindowMs,
  createBroadcastMicActivityProof,
  isBroadcastMicActivityProofPass,
  type BroadcastMicActivityProof,
  type RetainedBroadcastMicActivityProof
} from "./streamMicActivityProof";

export type StreamSessionEndReason = "stopped" | "failed";
export type StreamSessionOutcome = "clean" | "warn" | "fail";
export type StreamSessionNativeRuntimeStatus = "pass" | "warn" | "fail";
export type StreamAudioLevelSource = "manual" | "face-tracking" | "native-pcm";
type StreamSessionNativeRuntimeEncoderProbeStatus =
  NonNullable<NativeRuntimeTelemetry["encoderProbe"]>["status"] | "missing";

export interface StreamAudioLevelSample {
  at: string;
  level: number;
  peakLevel?: number;
  pcmSampleCount?: number;
  clippedPcmSampleCount?: number;
  source: StreamAudioLevelSource;
}

export interface StreamAudioLevelSampleDetails {
  peakLevel?: number;
  pcmSampleCount?: number;
  clippedPcmSampleCount?: number;
}

export interface StreamSessionAudioLevelSummary {
  evidenceSource: "native-pcm" | "simulated" | "none";
  sampleCount: number;
  pcmSampleCount: number;
  averageLevel: number;
  peakLevel: number;
  activeSampleCount: number;
  activePercent: number;
  clippedSampleCount: number;
  clippedPcmSampleCount: number;
  summary: string;
  recommendation: string;
}

export interface StreamSessionNativeRuntimeSummary {
  platform: NativeRuntimeTelemetry["platform"];
  network?: NativeRuntimeNetwork;
  status: StreamSessionNativeRuntimeStatus;
  runtimeStatus: string;
  publisherState: string;
  publisherPublishGeneration: number;
  currentPublishVideoFrames: number;
  currentPublishAudioFrames: number;
  videoEncoderBackend: string;
  audioEncoderBackend: string;
  encoderProbeStatus: StreamSessionNativeRuntimeEncoderProbeStatus;
  encoderProbeActiveEncoderInstancesVerified: boolean;
  encoderProbeVideoEncodedOutputCount: number;
  encoderProbeAudioEncodedOutputCount: number;
  encoderProbeVideoBackend: string;
  encoderProbeAudioBackend: string;
  encoderProbeVideoConfigured: boolean;
  encoderProbeAudioConfigured: boolean;
  encoderProbeVideoWidth: number;
  encoderProbeVideoHeight: number;
  encoderProbeVideoFps: number;
  encoderProbeVideoMeasurementReported: boolean;
  encoderProbeVideoMeasuredFps: number;
  encoderProbeVideoMeasuredFrameIntervalSampleCount: number;
  encoderProbeMessage: string;
  compositionStatus: NativeRuntimeTelemetry["composition"]["status"];
  compositionAppliedCount: number;
  compositionAppliedKinds: string[];
  compositionSkippedCount: number;
  compositionSkippedKinds: string[];
  stillImageAssetCount: number;
  stillImageAssetLoadedCount: number;
  stillImageAssetMissingCount: number;
  stillImageAssetMissingKinds: string[];
  stillImageAssetDecodedCount: number;
  stillImageAssetDecodedPixelCount: number;
  stillImageAssetCompositedCount: number;
  stillImageAssetCompositedPixelCount: number;
  runtimeCompositorBackend: string;
  runtimeCompositedFrameCount: number;
  runtimeDroppedFrameCount: number;
  runtimeCompositionFailureCount: number;
  liveRenderGraphReloadCount: number;
  liveRenderGraphRejectedUpdateCount: number;
  transitionStatus: NonNullable<NativeRuntimeTelemetry["composition"]["transitionStatus"]>;
  transitionId: string;
  transitionKind: NonNullable<NativeRuntimeTelemetry["composition"]["transitionKind"]>;
  transitionDurationMs: number;
  transitionProgress: number;
  transitionCompletedCount: number;
  transitionInterruptedCount: number;
  transitionDowngradedCount: number;
  transitionLastCompletedAt: number;
  stillImageAssetAppGroupCount: number;
  stillImageAssetAppGroupLoadedCount: number;
  stillImageAssetAppGroupDecodedCount: number;
  stillImageAssetAppGroupDecodedPixelCount: number;
  stillImageAssetAppGroupCompositedCount: number;
  stillImageAssetAppGroupCompositedPixelCount: number;
  live2dSourceCount: number;
  live2dPosePayloadCount: number;
  live2dActivePoseCount: number;
  live2dMissingPoseCount?: number;
  live2dRuntimeStatuses: string[];
  live2dRendererStatus: NonNullable<NativeRuntimeTelemetry["composition"]["live2dRendererStatus"]>;
  live2dRendererBackend: string;
  live2dSdkAvailable: boolean;
  live2dSdkCoreVersion: number;
  live2dSdkFingerprintVerified: boolean;
  live2dSdkMode: "none" | "development" | "release";
  live2dSdkReleaseTrustVerified: boolean;
  live2dModelLoadedCount: number;
  live2dRenderedSourceCount: number;
  live2dRenderMissingCount: number;
  live2dRenderFailureCount?: number;
  live2dRenderAttemptCount: number;
  live2dRenderSuccessCount: number;
  live2dRenderedPixelCount: number;
  live2dPoseAppliedSourceCount: number;
  vrmSourceCount: number;
  vrmPosePayloadCount: number;
  vrmActivePoseCount: number;
  vrmMissingPoseCount: number;
  vrmModelUriCount: number;
  vrmModelVersions: string[];
  vrmHumanoidBoneCount: number;
  vrmExpressionCount: number;
  vrmMeshPrimitiveCount: number;
  vrmSkinnedMeshPrimitiveCount: number;
  vrmSkinJointCount: number;
  vrmPositionAccessorCount: number;
  vrmVertexCount: number;
  vrmIndexCount: number;
  vrmBoundsAccessorCount: number;
  vrmSkinningAttributePrimitiveCount: number;
  vrmTrianglePrimitiveCount: number;
  vrmUnsupportedPrimitiveModeCount: number;
  vrmNormalAccessorCount: number;
  vrmTexcoordAccessorCount: number;
  vrmMorphTargetCount: number;
  vrmMaterialCount: number;
  vrmTextureCount: number;
  vrmImageCount: number;
  vrmUnsupportedImageMimeCount: number;
  vrmTransparentMaterialCount: number;
  vrmPoseBoneCount: number;
  vrmPoseBoneAppliedCount: number;
  vrmPoseBoneUnsupportedCount: number;
  vrmPoseExpressionCount: number;
  vrmPoseExpressionAppliedCount: number;
  vrmPoseExpressionUnsupportedCount: number;
  vrmRuntimeStatuses: string[];
  vrmRendererStatus: NonNullable<NativeRuntimeTelemetry["composition"]["vrmRendererStatus"]>;
  vrmRendererBackend: string;
  vrmModelLoadedCount: number;
  vrmRenderedSourceCount: number;
  vrmRenderMissingCount: number;
  vrmRenderFailureCount: number;
  vrmRenderAttemptCount: number;
  vrmRenderSuccessCount: number;
  vrmRenderFailureAttemptCount: number;
  vrmRenderCoalescedRequestCount: number;
  vrmLastRenderDurationMs: number;
  vrmMaxRenderDurationMs: number;
  vrmLastRenderFailureCode: NativeVrmRenderFailureCode;
  stale: boolean;
  congested: boolean;
  queuedItems: number;
  cacheSize: number;
  bitrateAdaptationStatus: NativeRuntimeBitrateAdaptationStatus;
  controlOwner: NativeRuntimeBitrateAdaptationControlOwner;
  controllerState: string;
  baselineTargetKbps: number;
  effectiveTargetKbps: number;
  floorTargetKbps: number;
  pendingTargetKbps: number;
  automaticReductionCount: number;
  automaticRestorationCount: number;
  pressureSampleCount: number;
  healthySampleCount: number;
  cooldownRemainingMs: number;
  recoveryEligibleInMs: number;
  publishGeneration: number;
  cumulativeReconnectCount: number;
  lastDecisionAt: number;
  lastDecisionReason: string;
  initialVideoBitrateKbps: number;
  requestedVideoBitrateKbps: number;
  appliedVideoBitrateKbps: number;
  minimumAppliedVideoBitrateKbps: number;
  liveVideoBitrateUpdateCount: number;
  liveVideoBitrateUpdateFailureCount: number;
  lastVideoBitrateUpdateAt: number;
  sentVideoFrames: number;
  sentAudioFrames: number;
  droppedVideoFrames: number;
  droppedAudioFrames: number;
  bytesWritten: number;
  videoFrameIntervalSampleCount: number;
  videoFrameIntervalAverageMs: number;
  videoFrameIntervalMaxMs: number;
  videoFrameIntervalJitterMs: number;
  encodedBytes: number;
  micEffectsEnabled: boolean;
  micEffectsPresetId: string;
  micEffectsVoicePitchEngineRequested?: NativeVoicePitchEngineTelemetry;
  micEffectsVoicePitchEngineActive?: NativeVoicePitchEngineTelemetry;
  micEffectsVoicePitchEngineFallbackReason?: VoicePitchEngineFallbackReason;
  micEffectsVoicePitchEngineFailureCount?: number;
  monitorEnabled: boolean;
  monitorRunning: boolean;
  monitorRoute: string;
  monitorOutputName: string;
  monitorHeadphonesConnected: boolean;
  monitorWrittenFrames: number;
  monitorDroppedFrames: number;
  monitorWrittenBuffers: number;
  monitorDroppedBuffers: number;
  monitorEstimatedLatencyMs: number;
  monitorLatencySource: string;
  monitorLifecycleEventCount: number;
  monitorRouteChangeCount: number;
  monitorInterruptionCount: number;
  monitorRecoveryCount: number;
  monitorRecoveryFailureCount: number;
  monitorLastRecoveryReason: string;
  monitorLastRecoveryAt: number;
  monitorSuspended: boolean;
  micRmsLevel?: number;
  micPeakLevel?: number;
  micSampleCount?: number;
  micClippedSampleCount?: number;
  micLevelUpdatedAt?: number;
  appAudioRmsLevel?: number;
  appAudioPeakLevel?: number;
  appAudioSampleCount?: number;
  appAudioClippedSampleCount?: number;
  appAudioLevelUpdatedAt?: number;
  mixedAudioRmsLevel?: number;
  mixedAudioPeakLevel?: number;
  mixedAudioSampleCount?: number;
  mixedAudioClippedSampleCount?: number;
  mixedAudioLevelUpdatedAt?: number;
  micCaptureStatus?: string;
  micCaptureBackend?: string;
  micCaptureSampleRate?: number;
  micCaptureFallbackFrames?: number;
  micCaptureLifecycleEventCount?: number;
  micCaptureRouteChangeCount?: number;
  micCaptureInterruptionCount?: number;
  micCaptureRecoveryCount?: number;
  micCaptureRecoveryFailureCount?: number;
  micCaptureUnrecoveredEventCount?: number;
  micCaptureLastRecoveryReason?: string;
  micCaptureLastRecoveryAt?: number;
  micCaptureSuspended?: boolean;
  playbackCaptureStatus?: string;
  playbackCaptureBackend?: string;
  playbackCaptureSampleRate?: number;
  playbackCapturedFrames?: number;
  playbackDroppedFrames?: number;
  playbackUnderrunFrames?: number;
  playbackBufferedFrames?: number;
  playbackCaptureTelemetryComplete?: boolean;
  playbackCaptureLifecycleEventCount?: number;
  playbackCaptureRouteChangeCount?: number;
  playbackCaptureInterruptionCount?: number;
  playbackCaptureRecoveryCount?: number;
  playbackCaptureRecoveryFailureCount?: number;
  playbackCaptureUnrecoveredEventCount?: number;
  playbackCaptureLastRecoveryReason?: string;
  playbackCaptureLastRecoveryAt?: number;
  playbackCaptureSuspended?: boolean;
  continuityStatus: NativeRuntimeContinuityStatus;
  videoStalled: boolean;
  audioStalled: boolean;
  videoLastAdvancedAt: number;
  audioLastAdvancedAt: number;
  videoStallDurationMs: number;
  audioStallDurationMs: number;
  videoStallCount: number;
  audioStallCount: number;
  maxVideoStallDurationMs: number;
  maxAudioStallDurationMs: number;
  stallThresholdMs: number;
  avSyncStatus: NativeRuntimeAvSyncStatus;
  avSyncLatestVideoTimestampMs: number;
  avSyncLatestAudioTimestampMs: number;
  avSyncSkewMs: number;
  avSyncMaxAbsSkewMs: number;
  avSyncSampleCount: number;
  avSyncOutOfSyncSampleCount: number;
  avSyncIncidentCount: number;
  avSyncCriticalIncidentCount: number;
  avSyncConsecutiveOutOfSyncSamples: number;
  avSyncMaxConsecutiveOutOfSyncSamples: number;
  avSyncWarningThresholdMs: number;
  avSyncCriticalThresholdMs: number;
  avSyncCritical: boolean;
  issueCount: number;
  summary: string;
  recommendation: string;
}

export interface StreamSessionSummary {
  id: string;
  startedAt: string;
  endedAt: string;
  endReason: StreamSessionEndReason;
  outcome: StreamSessionOutcome;
  durationSeconds: number;
  eventCount: number;
  warningCount: number;
  failureCount: number;
  recoveryEventCount: number;
  operationFailureCount: number;
  platformApiEventCount: number;
  platformApiFailureCount: number;
  qualityEventCount: number;
  qualityLiveUpdateCount: number;
  qualityNextTargetCount: number;
  qualityUpdateFailureCount: number;
  chatEventCount: number;
  chatReconnectEventCount: number;
  chatReconnectFailureCount: number;
  chatSpeechStartedCount: number;
  chatSpeechSpokenCount: number;
  chatSpeechFailureCount: number;
  health: StreamHealthHistorySummary;
  audioLevel: StreamSessionAudioLevelSummary;
  micActivityProof?: RetainedBroadcastMicActivityProof | null;
  nativeRuntime: StreamSessionNativeRuntimeSummary | null;
  summary: string;
  recommendation: string;
}

export interface StreamSessionSummaryInput {
  events: StreamSessionEvent[];
  healthSamples: StreamHealthSample[];
  target: {
    bitrateKbps: number;
    fps: number;
  };
  endReason: StreamSessionEndReason;
  endedAt?: Date;
  nativeRuntime?: NativeRuntimeTelemetry | null;
  audioLevelSamples?: StreamAudioLevelSample[];
  micExpected?: boolean;
}

export const maxStreamSessionSummaries = 10;
export const maxStreamAudioLevelSamples = 600;

export const createStreamAudioLevelSample = (
  level: number,
  source: StreamAudioLevelSource,
  now: Date = new Date(),
  details: StreamAudioLevelSampleDetails = {}
): StreamAudioLevelSample => ({
  at: now.toISOString(),
  level: clamp01(level),
  ...(details.peakLevel === undefined ? {} : { peakLevel: clamp01(details.peakLevel) }),
  ...(details.pcmSampleCount === undefined
    ? {}
    : { pcmSampleCount: normalizeNonNegativeInteger(details.pcmSampleCount) }),
  ...(details.clippedPcmSampleCount === undefined
    ? {}
    : { clippedPcmSampleCount: normalizeNonNegativeInteger(details.clippedPcmSampleCount) }),
  source
});

export const appendStreamAudioLevelSample = (
  samples: StreamAudioLevelSample[],
  sample: StreamAudioLevelSample,
  maxSamples = maxStreamAudioLevelSamples
): StreamAudioLevelSample[] => [...samples, sample].slice(-Math.max(1, maxSamples));

export const summarizeStreamAudioLevels = (
  samples: StreamAudioLevelSample[]
): StreamSessionAudioLevelSummary => {
  const normalized = samples
    .map(normalizeAudioLevelSample)
    .filter((sample): sample is StreamAudioLevelSample => Boolean(sample));

  if (normalized.length === 0) {
    return {
      evidenceSource: "none",
      sampleCount: 0,
      pcmSampleCount: 0,
      averageLevel: 0,
      peakLevel: 0,
      activeSampleCount: 0,
      activePercent: 0,
      clippedSampleCount: 0,
      clippedPcmSampleCount: 0,
      summary: "No audio level samples were retained.",
      recommendation: "Capture a spoken private stream segment so the broadcast audio path can be reviewed."
    };
  }

  const sampleCount = normalized.length;
  const nativeSamples = normalized.filter((sample) => sample.source === "native-pcm");
  const pcmSampleCount = nativeSamples.reduce(
    (total, sample) => total + normalizeNonNegativeInteger(sample.pcmSampleCount),
    0
  );
  const clippedPcmSampleCount = nativeSamples.reduce(
    (total, sample) => total + normalizeNonNegativeInteger(sample.clippedPcmSampleCount),
    0
  );
  const totalLevel = normalized.reduce((total, sample) => total + sample.level, 0);
  const averageLevel = roundLevel(totalLevel / sampleCount);
  const peakLevel = roundLevel(Math.max(...normalized.map((sample) => sample.peakLevel ?? sample.level)));
  const activeSampleCount = normalized.filter((sample) => sample.level >= 0.05).length;
  const activePercent = Math.round((activeSampleCount / sampleCount) * 100);
  const clippedSampleCount = nativeSamples.length > 0
    ? clippedPcmSampleCount
    : normalized.filter((sample) => (sample.peakLevel ?? sample.level) >= 0.98).length;

  return {
    evidenceSource: normalized.some((sample) => sample.source === "native-pcm") ? "native-pcm" : "simulated",
    sampleCount,
    pcmSampleCount,
    averageLevel,
    peakLevel,
    activeSampleCount,
    activePercent,
    clippedSampleCount,
    clippedPcmSampleCount,
    summary: `Audio meter retained ${sampleCount} sample${sampleCount === 1 ? "" : "s"}${pcmSampleCount > 0 ? ` / ${pcmSampleCount} PCM samples` : ""}; average ${Math.round(averageLevel * 100)}%, peak ${Math.round(peakLevel * 100)}%, active ${activePercent}%.`,
    recommendation:
      clippedSampleCount > 0
        ? "Lower mic gain or compression and repeat the private audio monitor check."
        : "Keep this audio-level baseline with the release-candidate validation run."
  };
};

const createFinalSessionMicActivityProof = ({
  samples,
  micExpected,
  endedAt
}: {
  samples: StreamAudioLevelSample[];
  micExpected: boolean;
  endedAt: Date;
}): RetainedBroadcastMicActivityProof => {
  const endedAtMs = endedAt.getTime();
  const finalNativePcmSamples = samples.filter((sample) => {
    const observedAtMs = Date.parse(sample.at);
    return sample.source === "native-pcm" &&
      Number.isFinite(observedAtMs) &&
      observedAtMs >= endedAtMs - broadcastMicActivityWindowMs &&
      observedAtMs <= endedAtMs;
  });
  const audioLevel = summarizeStreamAudioLevels(finalNativePcmSamples);
  const latestObservedAtMs = finalNativePcmSamples.reduce<number | null>((latest, sample) => {
    const observedAtMs = Date.parse(sample.at);
    return latest === null || observedAtMs > latest ? observedAtMs : latest;
  }, null);
  const observedAt = latestObservedAtMs === null ? null : new Date(latestObservedAtMs).toISOString();
  const freshAtEnd = !micExpected ||
    (latestObservedAtMs !== null && endedAtMs - latestObservedAtMs <= broadcastMicActivityFreshnessMs);
  const candidate = createBroadcastMicActivityProof({
    micExpected,
    status: freshAtEnd ? "pass" : "warn",
    evidenceSource: audioLevel.evidenceSource,
    sampleCount: audioLevel.sampleCount,
    peakLevel: audioLevel.peakLevel,
    activePercent: audioLevel.activePercent
  });

  return {
    ...candidate,
    activityStatus:
      micExpected && !isBroadcastMicActivityProofPass(candidate) ? "warn" : candidate.activityStatus,
    observedAt: micExpected ? observedAt : null,
    freshAtEnd
  };
};

export interface StreamSessionHistorySummary {
  totalSessions: number;
  cleanCount: number;
  warningCount: number;
  failureCount: number;
  cleanRate: number;
  averageDurationSeconds: number;
  totalWarningEvents: number;
  totalFailureEvents: number;
  totalRecoveryEvents: number;
  totalPlatformApiEvents: number;
  totalPlatformApiFailures: number;
  totalQualityEvents: number;
  totalQualityLiveUpdates: number;
  totalQualityNextTargets: number;
  totalQualityUpdateFailures: number;
  totalChatEvents: number;
  totalChatReconnectEvents: number;
  totalChatReconnectFailures: number;
  totalChatSpeechStarted: number;
  totalChatSpeechSpoken: number;
  totalChatSpeechFailures: number;
  stability: "unknown" | "baseline" | "watch" | "unstable";
  summary: string;
  recommendation: string;
}

export const normalizeStreamSessionSummaries = (
  value: unknown,
  maxSummaries = maxStreamSessionSummaries
): StreamSessionSummary[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  const summaries = value
    .map(normalizeStreamSessionSummary)
    .filter((summary): summary is StreamSessionSummary => Boolean(summary));

  return summaries.slice(0, Math.max(1, maxSummaries));
};

export const appendStreamSessionSummary = (
  summaries: StreamSessionSummary[],
  summary: StreamSessionSummary | null,
  maxSummaries = maxStreamSessionSummaries
): StreamSessionSummary[] => {
  if (!summary) {
    return summaries;
  }

  if (summaries.some((item) => item.id === summary.id)) {
    return summaries;
  }

  return [summary, ...summaries].slice(0, Math.max(1, maxSummaries));
};

export const mergeStreamSessionSummaries = (
  primarySummaries: StreamSessionSummary[],
  secondarySummaries: unknown,
  maxSummaries = maxStreamSessionSummaries
): StreamSessionSummary[] => {
  const maxCount = Math.max(1, maxSummaries);
  const merged: StreamSessionSummary[] = [];
  const seen = new Set<string>();

  for (const summary of [
    ...normalizeStreamSessionSummaries(primarySummaries, maxCount),
    ...normalizeStreamSessionSummaries(secondarySummaries, maxCount)
  ]) {
    if (seen.has(summary.id)) {
      continue;
    }

    seen.add(summary.id);
    merged.push(summary);
    if (merged.length >= maxCount) {
      break;
    }
  }

  return merged;
};

export const createStreamSessionHistorySummary = (
  summaries: StreamSessionSummary[]
): StreamSessionHistorySummary => {
  const normalized = normalizeStreamSessionSummaries(summaries);
  const totalSessions = normalized.length;

  if (totalSessions === 0) {
    return {
      totalSessions: 0,
      cleanCount: 0,
      warningCount: 0,
      failureCount: 0,
      cleanRate: 0,
      averageDurationSeconds: 0,
      totalWarningEvents: 0,
      totalFailureEvents: 0,
      totalRecoveryEvents: 0,
      totalPlatformApiEvents: 0,
      totalPlatformApiFailures: 0,
      totalQualityEvents: 0,
      totalQualityLiveUpdates: 0,
      totalQualityNextTargets: 0,
      totalQualityUpdateFailures: 0,
      totalChatEvents: 0,
      totalChatReconnectEvents: 0,
      totalChatReconnectFailures: 0,
      totalChatSpeechStarted: 0,
      totalChatSpeechSpoken: 0,
      totalChatSpeechFailures: 0,
      stability: "unknown",
      summary: "No completed stream history yet.",
      recommendation: "Complete a test stream to establish a local quality baseline."
    };
  }

  const cleanCount = normalized.filter((summary) => summary.outcome === "clean").length;
  const warningCount = normalized.filter((summary) => summary.outcome === "warn").length;
  const failureCount = normalized.filter((summary) => summary.outcome === "fail").length;
  const totalWarningEvents = normalized.reduce((total, summary) => total + summary.warningCount, 0);
  const totalFailureEvents = normalized.reduce((total, summary) => total + summary.failureCount, 0);
  const totalRecoveryEvents = normalized.reduce((total, summary) => total + summary.recoveryEventCount, 0);
  const totalPlatformApiEvents = normalized.reduce((total, summary) => total + summary.platformApiEventCount, 0);
  const totalPlatformApiFailures = normalized.reduce((total, summary) => total + summary.platformApiFailureCount, 0);
  const totalQualityEvents = normalized.reduce((total, summary) => total + summary.qualityEventCount, 0);
  const totalQualityLiveUpdates = normalized.reduce((total, summary) => total + summary.qualityLiveUpdateCount, 0);
  const totalQualityNextTargets = normalized.reduce((total, summary) => total + summary.qualityNextTargetCount, 0);
  const totalQualityUpdateFailures = normalized.reduce((total, summary) => total + summary.qualityUpdateFailureCount, 0);
  const totalChatEvents = normalized.reduce((total, summary) => total + summary.chatEventCount, 0);
  const totalChatReconnectEvents = normalized.reduce((total, summary) => total + summary.chatReconnectEventCount, 0);
  const totalChatReconnectFailures = normalized.reduce((total, summary) => total + summary.chatReconnectFailureCount, 0);
  const totalChatSpeechStarted = normalized.reduce((total, summary) => total + summary.chatSpeechStartedCount, 0);
  const totalChatSpeechSpoken = normalized.reduce((total, summary) => total + summary.chatSpeechSpokenCount, 0);
  const totalChatSpeechFailures = normalized.reduce((total, summary) => total + summary.chatSpeechFailureCount, 0);
  const averageDurationSeconds = Math.round(
    normalized.reduce((total, summary) => total + summary.durationSeconds, 0) / totalSessions
  );
  const cleanRate = Math.round((cleanCount / totalSessions) * 100);
  const stability = createHistoryStability({
    totalSessions,
    cleanRate,
    failureCount,
    warningCount,
    totalRecoveryEvents,
    totalChatReconnectFailures
  });

  return {
    totalSessions,
    cleanCount,
    warningCount,
    failureCount,
    cleanRate,
    averageDurationSeconds,
    totalWarningEvents,
    totalFailureEvents,
    totalRecoveryEvents,
    totalPlatformApiEvents,
    totalPlatformApiFailures,
    totalQualityEvents,
    totalQualityLiveUpdates,
    totalQualityNextTargets,
    totalQualityUpdateFailures,
    totalChatEvents,
    totalChatReconnectEvents,
    totalChatReconnectFailures,
    totalChatSpeechStarted,
    totalChatSpeechSpoken,
    totalChatSpeechFailures,
    stability,
    summary: createHistorySummaryText(stability, totalSessions, cleanRate, failureCount, warningCount),
    recommendation: createHistoryRecommendation(
      stability,
      failureCount,
      warningCount,
      totalRecoveryEvents,
      totalChatReconnectEvents,
      totalChatReconnectFailures
    )
  };
};

export const createStreamSessionSummary = ({
  events,
  healthSamples,
  target,
  endReason,
  nativeRuntime: nativeRuntimeTelemetry = null,
  audioLevelSamples = [],
  micExpected = true,
  endedAt = new Date()
}: StreamSessionSummaryInput): StreamSessionSummary | null => {
  if (healthSamples.length === 0) {
    return null;
  }

  const startedAt = streamHealthHistoryStartedAt(healthSamples) ?? healthSamples[0].at;
  const endedAtIso = endedAt.toISOString();
  const health = summarizeStreamHealthHistory(healthSamples, target);
  const sessionEvents = events.filter((event) => event.at >= startedAt && event.at <= endedAtIso);
  const warningCount = sessionEvents.filter((event) => event.severity === "warn").length;
  const failureCount = sessionEvents.filter((event) => event.severity === "fail").length;
  const recoveryEventCount = sessionEvents.filter((event) => event.kind === "recovery").length;
  const operationFailureCount = sessionEvents.filter((event) => event.kind === "operation" && event.severity === "fail").length;
  const platformApiEventCount = sessionEvents.filter((event) => event.kind === "platform-api").length;
  const platformApiFailureCount = sessionEvents.filter((event) => event.kind === "platform-api" && event.severity === "fail").length;
  const nativeRuntime = createNativeRuntimeSessionSummary(nativeRuntimeTelemetry);
  const nativeAutomaticUpdateCount =
    (nativeRuntime?.automaticReductionCount ?? 0) + (nativeRuntime?.automaticRestorationCount ?? 0);
  const nativeQualityFailureCount = nativeRuntime?.liveVideoBitrateUpdateFailureCount ?? 0;
  const qualityLiveUpdateCount = Math.max(
    sessionEvents.filter(isQualityLiveUpdateEvent).length,
    nativeAutomaticUpdateCount
  );
  const qualityNextTargetCount = sessionEvents.filter(isQualityNextTargetEvent).length;
  const qualityUpdateFailureCount = Math.max(
    sessionEvents.filter(isQualityUpdateFailureEvent).length,
    nativeQualityFailureCount
  );
  const qualityEventCount = Math.max(
    sessionEvents.filter((event) => event.kind === "quality").length,
    nativeAutomaticUpdateCount + nativeQualityFailureCount
  );
  const chatEventCount = sessionEvents.filter((event) => event.kind === "chat").length;
  const chatReconnectEventCount = sessionEvents.filter(isChatReconnectEvent).length;
  const chatReconnectFailureCount = sessionEvents.filter(isChatReconnectFailureEvent).length;
  const chatSpeechStartedCount = sessionEvents.filter(isChatSpeechStartedEvent).length;
  const chatSpeechSpokenCount = sessionEvents.filter(isChatSpeechSpokenEvent).length;
  const chatSpeechFailureCount = sessionEvents.filter(isChatSpeechFailureEvent).length;
  const currentAudioLevelSamples = audioLevelSamples.filter(
    (sample) => sample.at >= startedAt && sample.at <= endedAtIso
  );
  const audioLevel = summarizeStreamAudioLevels(
    nativeRuntimeTelemetry
      ? currentAudioLevelSamples.filter((sample) => sample.source === "native-pcm")
      : currentAudioLevelSamples
  );
  const micActivityProof = createFinalSessionMicActivityProof({
    samples: currentAudioLevelSamples,
    micExpected: micExpected === false ? false : true,
    endedAt
  });
  const outcome = createOutcome(
    endReason,
    health,
    warningCount,
    failureCount,
    nativeRuntime,
    audioLevel,
    chatSpeechFailureCount,
    micActivityProof
  );

  return {
    id: createSummaryId(startedAt, endedAtIso, endReason),
    startedAt,
    endedAt: endedAtIso,
    endReason,
    outcome,
    durationSeconds: health.durationSeconds,
    eventCount: sessionEvents.length,
    warningCount,
    failureCount,
    recoveryEventCount,
    operationFailureCount,
    platformApiEventCount,
    platformApiFailureCount,
    qualityEventCount,
    qualityLiveUpdateCount,
    qualityNextTargetCount,
    qualityUpdateFailureCount,
    chatEventCount,
    chatReconnectEventCount,
    chatReconnectFailureCount,
    chatSpeechStartedCount,
    chatSpeechSpokenCount,
    chatSpeechFailureCount,
    health,
    audioLevel,
    micActivityProof,
    nativeRuntime,
    summary: createSummaryText(
      outcome,
      endReason,
      health,
      nativeRuntime,
      audioLevel,
      chatReconnectEventCount,
      chatSpeechSpokenCount,
      chatSpeechFailureCount,
      qualityLiveUpdateCount,
      qualityNextTargetCount,
      qualityUpdateFailureCount,
      platformApiEventCount,
      platformApiFailureCount,
      micActivityProof
    ),
    recommendation: createRecommendation(
      outcome,
      endReason,
      health,
      failureCount,
      recoveryEventCount,
      nativeRuntime,
      chatReconnectEventCount,
      chatReconnectFailureCount,
      audioLevel,
      chatSpeechFailureCount,
      qualityLiveUpdateCount,
      qualityUpdateFailureCount,
      platformApiFailureCount,
      micActivityProof
    )
  };
};

const createOutcome = (
  endReason: StreamSessionEndReason,
  health: StreamHealthHistorySummary,
  warningCount: number,
  failureCount: number,
  nativeRuntime: StreamSessionNativeRuntimeSummary | null,
  audioLevel: StreamSessionAudioLevelSummary,
  chatSpeechFailureCount: number,
  micActivityProof: RetainedBroadcastMicActivityProof | null
): StreamSessionOutcome => {
  if (endReason === "failed" || failureCount > 0 || health.stability === "unstable" || nativeRuntime?.status === "fail") {
    return "fail";
  }

  if (
    warningCount > 0 ||
    health.stability === "watch" ||
    nativeRuntime?.status === "warn" ||
    audioLevel.clippedSampleCount > 0 ||
    chatSpeechFailureCount > 0 ||
    !micActivityProof ||
    !isBroadcastMicActivityProofPass(micActivityProof)
  ) {
    return "warn";
  }

  return "clean";
};

const createSummaryText = (
  outcome: StreamSessionOutcome,
  endReason: StreamSessionEndReason,
  health: StreamHealthHistorySummary,
  nativeRuntime: StreamSessionNativeRuntimeSummary | null,
  audioLevel: StreamSessionAudioLevelSummary,
  chatReconnectEventCount = 0,
  chatSpeechSpokenCount = 0,
  chatSpeechFailureCount = 0,
  qualityLiveUpdateCount = 0,
  qualityNextTargetCount = 0,
  qualityUpdateFailureCount = 0,
  platformApiEventCount = 0,
  platformApiFailureCount = 0,
  micActivityProof: RetainedBroadcastMicActivityProof | null = null
): string => {
  const prefix =
    outcome === "clean" ? "Clean session" : outcome === "warn" ? "Session needs review" : "Session ended with issues";
  const chatSummary =
    chatReconnectEventCount > 0
      ? ` Chat readout reconnect events: ${chatReconnectEventCount}.`
      : "";
  const speechSummary =
    chatSpeechSpokenCount > 0 || chatSpeechFailureCount > 0
      ? ` Chat speech: ${chatSpeechSpokenCount} spoken / ${chatSpeechFailureCount} failed.`
      : "";
  const qualitySummary =
    qualityLiveUpdateCount > 0 || qualityNextTargetCount > 0 || qualityUpdateFailureCount > 0
      ? ` Quality automation: ${qualityLiveUpdateCount} live update${qualityLiveUpdateCount === 1 ? "" : "s"} / ${qualityNextTargetCount} next-start target${qualityNextTargetCount === 1 ? "" : "s"} / ${qualityUpdateFailureCount} failed.`
      : "";
  const platformApiSummary =
    platformApiEventCount > 0
      ? ` Platform API: ${platformApiEventCount} event${platformApiEventCount === 1 ? "" : "s"} / ${platformApiFailureCount} failed.`
      : "";
  const audioSummary = audioLevel.sampleCount > 0 ? ` ${audioLevel.summary}` : "";
  const micActivitySummary = !micActivityProof
    ? " Mic activity proof is missing."
    : micActivityProof.micExpected
      ? isBroadcastMicActivityProofPass(micActivityProof)
        ? ` Mic activity proof passed with ${micActivityProof.observationCount} native PCM observations.`
        : " Mic activity proof did not meet the final-session thresholds."
      : " Mic activity proof was not required because the session was intentionally muted.";
  return `${prefix}. Ended ${endReason}. ${health.summary}${audioSummary}${micActivitySummary}${nativeRuntime ? ` ${nativeRuntime.summary}` : ""}${chatSummary}${speechSummary}${qualitySummary}${platformApiSummary}`;
};

const createRecommendation = (
  outcome: StreamSessionOutcome,
  endReason: StreamSessionEndReason,
  health: StreamHealthHistorySummary,
  failureCount: number,
  recoveryEventCount: number,
  nativeRuntime: StreamSessionNativeRuntimeSummary | null,
  chatReconnectEventCount = 0,
  chatReconnectFailureCount = 0,
  audioLevel: StreamSessionAudioLevelSummary,
  chatSpeechFailureCount = 0,
  qualityLiveUpdateCount = 0,
  qualityUpdateFailureCount = 0,
  platformApiFailureCount = 0,
  micActivityProof: RetainedBroadcastMicActivityProof | null = null
): string => {
  if (outcome === "clean") {
    if (nativeRuntime?.controlOwner === "native" && qualityLiveUpdateCount > 0) {
      return "Keep this run as evidence that the native-owned bitrate controller applied automatic live bitrate changes.";
    }
    return "Keep this profile as a known-good baseline for the destination.";
  }

  if (chatReconnectFailureCount > 0) {
    return "Review platform chat credentials and network stability before relying on comment readout in public streams.";
  }

  if (chatSpeechFailureCount > 0) {
    return "Review device TTS output and chat reader settings before relying on spoken comments in public streams.";
  }

  if (qualityUpdateFailureCount > 0) {
    return nativeRuntime?.controlOwner === "native"
      ? "Review the native-owned bitrate controller's failed live updates before relying on automatic bitrate relief in public streams."
      : "Review native live quality-update support before relying on automatic bitrate/FPS relief in public streams.";
  }

  if (platformApiFailureCount > 0) {
    return "Review OAuth scopes, token freshness, and platform dashboard state before changing stream keys or broadcast lifecycle again.";
  }

  if (nativeRuntime?.status === "fail") {
    return nativeRuntime.recommendation;
  }

  if (endReason === "failed" || failureCount > 0) {
    return "Review the failed operation and platform ingest status before the next stream.";
  }

  if (!micActivityProof || !isBroadcastMicActivityProofPass(micActivityProof)) {
    return "Repeat a private spoken segment and stop within three seconds of the latest native PCM observation before treating this session as clean.";
  }

  if (recoveryEventCount > 0 || health.observedReconnectAttempts > 0) {
    return "Check network stability and lower bitrate if reconnects repeat.";
  }

  if (chatReconnectEventCount > 0) {
    return "Watch platform chat stability and keep a manual comment-monitoring fallback ready.";
  }

  if (qualityLiveUpdateCount > 0) {
    return nativeRuntime?.controlOwner === "native"
      ? "Keep this run as evidence that the native-owned bitrate controller changed the live target. Lower bitrate/FPS if pressure returns."
      : "Keep this run as evidence that live quality automation lowered encoder pressure; repeat if drops continue.";
  }

  if (audioLevel.clippedSampleCount > 0) {
    return audioLevel.recommendation;
  }

  if (health.droppedFrameIncrease > 0 || health.stability === "watch") {
    return "Watch the next session and consider reducing bitrate/FPS if drops continue.";
  }

  if (nativeRuntime?.status === "warn") {
    return nativeRuntime.recommendation;
  }

  return "Review warnings before the next long session.";
};

const isChatReconnectEvent = (event: StreamSessionEvent): boolean =>
  event.kind === "chat" && (event.title === "Chat reconnect scheduled" || event.title === "Chat reconnect exhausted");

const isChatReconnectFailureEvent = (event: StreamSessionEvent): boolean =>
  event.kind === "chat" && event.title === "Chat reconnect exhausted";

const isChatSpeechStartedEvent = (event: StreamSessionEvent): boolean =>
  event.kind === "chat" && event.title === "Chat speech started";

const isChatSpeechSpokenEvent = (event: StreamSessionEvent): boolean =>
  event.kind === "chat" && event.title === "Chat speech spoken";

const isChatSpeechFailureEvent = (event: StreamSessionEvent): boolean =>
  event.kind === "chat" && event.title === "Chat speech failed";

const isQualityLiveUpdateEvent = (event: StreamSessionEvent): boolean =>
  event.kind === "quality" && event.title === "Live quality target lowered";

const isQualityNextTargetEvent = (event: StreamSessionEvent): boolean =>
  event.kind === "quality" && event.title === "Auto quality target lowered";

const isQualityUpdateFailureEvent = (event: StreamSessionEvent): boolean =>
  event.kind === "quality" && (event.severity === "fail" || event.title === "Live quality update failed");

export const createNativeRuntimeSessionSummary = (
  runtime: NativeRuntimeTelemetry | null | undefined
): StreamSessionNativeRuntimeSummary | null => {
  if (!runtime) {
    return null;
  }

  const failed = Boolean(
    runtime.publisher.lastError ||
    runtime.publisher.state === "failed" ||
    runtime.runtimeStatus === "failed" ||
    runtime.composition.status === "failed"
  );
  const stale = runtime.stale;
  const congested = runtime.publisher.congested;
  const bitrateAdaptation = normalizeNativeRuntimeBitrateAdaptation(runtime.publisher.bitrateAdaptation);
  const bitrateAdaptationIssue = bitrateAdaptation.status === "failed" || bitrateAdaptation.failureCount > 0;
  const controllerState = normalizeBoundedSafeSummaryString(bitrateAdaptation.controllerState, "idle", 64);
  const lastDecisionReason = normalizeBoundedSafeSummaryString(bitrateAdaptation.lastDecisionReason, "", 160);
  const bitrateControllerSummary =
    bitrateAdaptation.controlOwner === "native"
      ? ` Native-owned bitrate controller ${controllerState}: baseline ${bitrateAdaptation.baselineTargetKbps} kbps, effective ${bitrateAdaptation.effectiveTargetKbps} kbps, floor ${bitrateAdaptation.floorTargetKbps} kbps, pending ${bitrateAdaptation.pendingTargetKbps} kbps; ${bitrateAdaptation.automaticReductionCount} automatic reductions / ${bitrateAdaptation.automaticRestorationCount} restorations; generation ${bitrateAdaptation.publishGeneration}, reconnects ${bitrateAdaptation.cumulativeReconnectCount}.${lastDecisionReason ? ` Last decision: ${lastDecisionReason}.` : ""}`
      : "";
  const videoEncoderBackend = normalizeSafeSummaryString(runtime.publisher.videoEncoderBackend, "none");
  const audioEncoderBackend = normalizeSafeSummaryString(runtime.publisher.audioEncoderBackend, "none");
  const completedNormally = runtime.runtimeStatus === "idle" || runtime.runtimeStatus === "stopped";
  const encoderProbe =
    completedNormally && runtime.lastActiveEncoderProbe?.status === "pass"
      ? runtime.lastActiveEncoderProbe
      : runtime.encoderProbe;
  const encoderProbeStatus = normalizeNativeRuntimeEncoderProbeStatus(encoderProbe?.status);
  const encoderProbeActiveEncoderInstancesVerified = encoderProbe?.activeEncoderInstancesVerified === true;
  const encoderProbeVideoEncodedOutputCount = normalizeNonNegativeEvidenceInteger(encoderProbe?.videoEncodedOutputCount);
  const encoderProbeAudioEncodedOutputCount = normalizeNonNegativeEvidenceInteger(encoderProbe?.audioEncodedOutputCount);
  const encoderProbeVideoBackend = normalizeSafeSummaryString(encoderProbe?.videoBackend, "none");
  const encoderProbeAudioBackend = normalizeSafeSummaryString(encoderProbe?.audioBackend, "none");
  const encoderProbeVideoConfigured = encoderProbe?.videoConfigured === true;
  const encoderProbeAudioConfigured = encoderProbe?.audioConfigured === true;
  const encoderProbeVideoWidth = normalizeNonNegativeEvidenceInteger(encoderProbe?.videoWidth);
  const encoderProbeVideoHeight = normalizeNonNegativeEvidenceInteger(encoderProbe?.videoHeight);
  const encoderProbeVideoFps = normalizeNonNegativeEvidenceInteger(encoderProbe?.videoFps);
  const encoderProbeVideoMeasurementReported = Boolean(
    encoderProbe &&
      (typeof encoderProbe.videoMeasurementReported === "boolean"
        ? encoderProbe.videoMeasurementReported
        : Object.prototype.hasOwnProperty.call(encoderProbe, "videoMeasuredFps") ||
          Object.prototype.hasOwnProperty.call(encoderProbe, "videoMeasuredFrameIntervalSampleCount"))
  );
  const encoderProbeVideoMeasuredFps = normalizeEncoderProbeVideoMeasuredFps(encoderProbe?.videoMeasuredFps);
  const encoderProbeVideoMeasuredFrameIntervalSampleCount = normalizeNonNegativeEvidenceInteger(
    encoderProbe?.videoMeasuredFrameIntervalSampleCount
  );
  const encoderProbeMeasuredSummary = encoderProbeVideoMeasurementReported
    ? ` Encoder probe measured ${encoderProbeVideoMeasuredFps}fps/${encoderProbeVideoMeasuredFrameIntervalSampleCount} samples.`
    : " Encoder probe measured output is unavailable in legacy evidence.";
  const encoderProbeMessage = normalizeSafeSummaryString(encoderProbe?.message, "");
  const incompleteNativeEncoderProbe = !hasCompleteNativeEncoderProbe({
    platform: runtime.platform,
    status: encoderProbeStatus,
    activeEncoderInstancesVerified: encoderProbeActiveEncoderInstancesVerified,
    videoEncodedOutputCount: encoderProbeVideoEncodedOutputCount,
    audioEncodedOutputCount: encoderProbeAudioEncodedOutputCount,
    videoBackend: encoderProbeVideoBackend,
    audioBackend: encoderProbeAudioBackend,
    videoConfigured: encoderProbeVideoConfigured,
    audioConfigured: encoderProbeAudioConfigured,
    videoWidth: encoderProbeVideoWidth,
    videoHeight: encoderProbeVideoHeight,
    videoFps: encoderProbeVideoFps
  });
  const invalidNativeEncoderBackends =
    !isProductionNativeVideoEncoderBackend(runtime.platform, videoEncoderBackend) ||
    !isProductionNativeAudioEncoderBackend(runtime.platform, audioEncoderBackend);
  const pendingComposition = runtime.composition.status === "pending";
  const stillImageAssetCount = normalizeNonNegativeInteger(runtime.composition.stillImageAssetCount);
  const stillImageAssetLoadedCount = normalizeNonNegativeInteger(runtime.composition.stillImageAssetLoadedCount);
  const missingAssetCount = normalizeNonNegativeInteger(runtime.composition.stillImageAssetMissingCount);
  const missingAssets = missingAssetCount > 0;
  const stillImageAssetDecodedCount = normalizeNonNegativeInteger(runtime.composition.stillImageAssetDecodedCount);
  const stillImageAssetDecodedPixelCount = normalizeNonNegativeInteger(runtime.composition.stillImageAssetDecodedPixelCount);
  const missingDecodedStillImageAssets =
    stillImageAssetCount > 0 &&
    (stillImageAssetDecodedCount < stillImageAssetCount || stillImageAssetDecodedPixelCount <= 0);
  const stillImageAssetCompositedCount = normalizeNonNegativeInteger(runtime.composition.stillImageAssetCompositedCount);
  const stillImageAssetCompositedPixelCount = normalizeNonNegativeInteger(runtime.composition.stillImageAssetCompositedPixelCount);
  const missingCompositedStillImageAssets =
    stillImageAssetCount > 0 &&
    (stillImageAssetCompositedCount < stillImageAssetCount || stillImageAssetCompositedPixelCount <= 0);
  const runtimeCompositorBackend = normalizeSafeSummaryString(runtime.composition.runtimeCompositorBackend, "none");
  const runtimeCompositedFrameCount = normalizeNonNegativeInteger(runtime.composition.runtimeCompositedFrameCount);
  const runtimeDroppedFrameCount = normalizeNonNegativeInteger(runtime.composition.runtimeDroppedFrameCount);
  const runtimeCompositionFailureCount = normalizeNonNegativeInteger(runtime.composition.runtimeCompositionFailureCount);
  const liveRenderGraphReloadCount = normalizeNonNegativeInteger(runtime.composition.liveRenderGraphReloadCount);
  const liveRenderGraphRejectedUpdateCount = normalizeNonNegativeInteger(runtime.composition.liveRenderGraphRejectedUpdateCount);
  const transitionDowngradedCount = normalizeNonNegativeInteger(runtime.composition.transitionDowngradedCount);
  const transitionDowngraded = transitionDowngradedCount > 0;
  const missingAndroidMediaCodecCompositorProof =
    runtime.platform === "android" &&
    isProductionNativeVideoEncoderBackend(runtime.platform, videoEncoderBackend) &&
    (runtimeCompositorBackend !== "android-canvas-mediacodec" ||
      runtimeCompositedFrameCount <= 0 ||
      runtimeCompositionFailureCount > 0);
  const missingIosReplayKitCompositorProof =
    runtime.platform === "ios" &&
    normalizeNonNegativeInteger(runtime.composition.appliedCount) > 0 &&
    (runtimeCompositorBackend !== "ios-replaykit-coregraphics" ||
      runtimeCompositedFrameCount <= 0 ||
      runtimeCompositionFailureCount > 0);
  const stillImageAssetAppGroupCount = normalizeNonNegativeInteger(runtime.composition.stillImageAssetAppGroupCount);
  const stillImageAssetAppGroupLoadedCount = normalizeNonNegativeInteger(runtime.composition.stillImageAssetAppGroupLoadedCount);
  const stillImageAssetAppGroupDecodedCount = normalizeNonNegativeInteger(runtime.composition.stillImageAssetAppGroupDecodedCount);
  const stillImageAssetAppGroupDecodedPixelCount = normalizeNonNegativeInteger(runtime.composition.stillImageAssetAppGroupDecodedPixelCount);
  const stillImageAssetAppGroupCompositedCount = normalizeNonNegativeInteger(runtime.composition.stillImageAssetAppGroupCompositedCount);
  const stillImageAssetAppGroupCompositedPixelCount = normalizeNonNegativeInteger(
    runtime.composition.stillImageAssetAppGroupCompositedPixelCount
  );
  const missingIosAppGroupStillImageProof =
    runtime.platform === "ios" &&
    stillImageAssetCount > 0 &&
    (stillImageAssetAppGroupCount < stillImageAssetCount ||
      stillImageAssetAppGroupLoadedCount < stillImageAssetCount ||
      stillImageAssetAppGroupDecodedCount < stillImageAssetCount ||
      stillImageAssetAppGroupDecodedPixelCount <= 0 ||
      stillImageAssetAppGroupCompositedCount < stillImageAssetCount ||
      stillImageAssetAppGroupCompositedPixelCount <= 0);
  const live2dSourceCount = normalizeNonNegativeInteger(runtime.composition.live2dSourceCount);
  const missingLive2DPoseCount = normalizeLive2DZeroProofCount(
    runtime.composition.live2dMissingPoseCount,
    live2dSourceCount
  );
  const missingLive2DPoses = (missingLive2DPoseCount ?? 0) > 0 && live2dSourceCount > 0;
  const live2dRendererStatus = normalizeLive2DRendererStatus(
    runtime.composition.live2dRendererStatus,
    live2dSourceCount
  );
  const live2dRenderedSourceCount = normalizeNonNegativeInteger(runtime.composition.live2dRenderedSourceCount);
  const live2dRenderMissingCount = normalizeNonNegativeInteger(
    runtime.composition.live2dRenderMissingCount ?? Math.max(0, live2dSourceCount - live2dRenderedSourceCount)
  );
  const live2dRenderFailureCount = normalizeLive2DZeroProofCount(
    runtime.composition.live2dRenderFailureCount,
    live2dSourceCount
  );
  const live2dModelLoadedCount = normalizeNonNegativeInteger(runtime.composition.live2dModelLoadedCount);
  const live2dRenderAttemptCount = normalizeNonNegativeInteger(runtime.composition.live2dRenderAttemptCount);
  const live2dRenderSuccessCount = normalizeNonNegativeInteger(runtime.composition.live2dRenderSuccessCount);
  const live2dRenderedPixelCount = normalizeNonNegativeInteger(runtime.composition.live2dRenderedPixelCount);
  const live2dPoseAppliedSourceCount = normalizeNonNegativeInteger(runtime.composition.live2dPoseAppliedSourceCount);
  const incompleteLive2DRendering = !hasLive2DReleaseProof(runtime.composition, runtime.platform);
  const { live2dEvidenceVerdict, live2dEvidenceReadySampleCount, live2dEvidenceSampleCount } = runtime.composition;
  const live2dEvidenceSummary =
    live2dEvidenceVerdict === "settled" &&
    live2dEvidenceReadySampleCount !== undefined &&
    live2dEvidenceSampleCount !== undefined
      ? ` Live2D evidence: ${live2dEvidenceReadySampleCount} ready / ${live2dEvidenceSampleCount} samples.`
      : "";
  const missingVrmPoseCount = normalizeNonNegativeInteger(runtime.composition.vrmMissingPoseCount);
  const vrmSourceCount = normalizeNonNegativeInteger(runtime.composition.vrmSourceCount);
  const missingVrmPoses = missingVrmPoseCount > 0 && vrmSourceCount > 0;
  const vrmRendererStatus = normalizeVrmRendererStatus(
    runtime.composition.vrmRendererStatus,
    vrmSourceCount
  );
  const vrmRenderedSourceCount = normalizeNonNegativeInteger(runtime.composition.vrmRenderedSourceCount);
  const vrmRenderMissingCount = normalizeNonNegativeInteger(
    runtime.composition.vrmRenderMissingCount ?? Math.max(0, vrmSourceCount - vrmRenderedSourceCount)
  );
  const vrmRenderFailureCount = normalizeNonNegativeInteger(runtime.composition.vrmRenderFailureCount);
  const vrmRenderAttemptCount = normalizeNonNegativeInteger(runtime.composition.vrmRenderAttemptCount);
  const vrmRenderSuccessCount = normalizeNonNegativeInteger(runtime.composition.vrmRenderSuccessCount);
  const vrmRenderFailureAttemptCount = normalizeNonNegativeInteger(runtime.composition.vrmRenderFailureAttemptCount);
  const vrmRenderCoalescedRequestCount = normalizeNonNegativeInteger(
    runtime.composition.vrmRenderCoalescedRequestCount
  );
  const vrmLastRenderDurationMs = normalizeNonNegativeInteger(runtime.composition.vrmLastRenderDurationMs);
  const vrmMaxRenderDurationMs = normalizeNonNegativeInteger(runtime.composition.vrmMaxRenderDurationMs);
  const vrmLastRenderFailureCode = normalizeNativeVrmRenderFailureCode(
    runtime.composition.vrmLastRenderFailureCode
  );
  const vrmModelLoadedCount = normalizeNonNegativeInteger(runtime.composition.vrmModelLoadedCount);
  const vrmHumanoidBoneCount = normalizeNonNegativeInteger(runtime.composition.vrmHumanoidBoneCount);
  const vrmExpressionCount = normalizeNonNegativeInteger(runtime.composition.vrmExpressionCount);
  const vrmMeshPrimitiveCount = normalizeNonNegativeInteger(runtime.composition.vrmMeshPrimitiveCount);
  const vrmSkinnedMeshPrimitiveCount = normalizeNonNegativeInteger(runtime.composition.vrmSkinnedMeshPrimitiveCount);
  const vrmSkinJointCount = normalizeNonNegativeInteger(runtime.composition.vrmSkinJointCount);
  const vrmPositionAccessorCount = normalizeNonNegativeInteger(runtime.composition.vrmPositionAccessorCount);
  const vrmVertexCount = normalizeNonNegativeInteger(runtime.composition.vrmVertexCount);
  const vrmIndexCount = normalizeNonNegativeInteger(runtime.composition.vrmIndexCount);
  const vrmBoundsAccessorCount = normalizeNonNegativeInteger(runtime.composition.vrmBoundsAccessorCount);
  const vrmSkinningAttributePrimitiveCount = normalizeNonNegativeInteger(runtime.composition.vrmSkinningAttributePrimitiveCount);
  const vrmTrianglePrimitiveCount = normalizeNonNegativeInteger(runtime.composition.vrmTrianglePrimitiveCount);
  const vrmUnsupportedPrimitiveModeCount = normalizeNonNegativeInteger(runtime.composition.vrmUnsupportedPrimitiveModeCount);
  const vrmNormalAccessorCount = normalizeNonNegativeInteger(runtime.composition.vrmNormalAccessorCount);
  const vrmTexcoordAccessorCount = normalizeNonNegativeInteger(runtime.composition.vrmTexcoordAccessorCount);
  const vrmMorphTargetCount = normalizeNonNegativeInteger(runtime.composition.vrmMorphTargetCount);
  const vrmMaterialCount = normalizeNonNegativeInteger(runtime.composition.vrmMaterialCount);
  const vrmTextureCount = normalizeNonNegativeInteger(runtime.composition.vrmTextureCount);
  const vrmImageCount = normalizeNonNegativeInteger(runtime.composition.vrmImageCount);
  const vrmUnsupportedImageMimeCount = normalizeNonNegativeInteger(runtime.composition.vrmUnsupportedImageMimeCount);
  const vrmTransparentMaterialCount = normalizeNonNegativeInteger(runtime.composition.vrmTransparentMaterialCount);
  const vrmPoseBoneCount = normalizeNonNegativeInteger(runtime.composition.vrmPoseBoneCount);
  const vrmPoseBoneAppliedCount = normalizeNonNegativeInteger(runtime.composition.vrmPoseBoneAppliedCount);
  const vrmPoseBoneUnsupportedCount = normalizeNonNegativeInteger(
    runtime.composition.vrmPoseBoneUnsupportedCount ?? Math.max(0, vrmPoseBoneCount - vrmPoseBoneAppliedCount)
  );
  const vrmPoseExpressionCount = normalizeNonNegativeInteger(runtime.composition.vrmPoseExpressionCount);
  const vrmPoseExpressionAppliedCount = normalizeNonNegativeInteger(runtime.composition.vrmPoseExpressionAppliedCount);
  const vrmPoseExpressionUnsupportedCount = normalizeNonNegativeInteger(
    runtime.composition.vrmPoseExpressionUnsupportedCount ??
      Math.max(0, vrmPoseExpressionCount - vrmPoseExpressionAppliedCount)
  );
  const incompleteVrmModelMetadata = vrmModelLoadedCount > 0 && (vrmHumanoidBoneCount === 0 || vrmExpressionCount === 0);
  const incompleteVrmRenderability =
    vrmModelLoadedCount > 0 &&
    (vrmMeshPrimitiveCount === 0 ||
      vrmSkinnedMeshPrimitiveCount === 0 ||
      vrmSkinJointCount === 0 ||
      vrmPositionAccessorCount === 0 ||
      vrmVertexCount === 0 ||
      vrmSkinningAttributePrimitiveCount < vrmSkinnedMeshPrimitiveCount ||
      vrmTrianglePrimitiveCount < vrmMeshPrimitiveCount ||
      vrmUnsupportedPrimitiveModeCount > 0 ||
      vrmUnsupportedImageMimeCount > 0 ||
      (vrmImageCount > 0 && vrmTexcoordAccessorCount === 0));
  const incompleteVrmPoseMapping =
    vrmModelLoadedCount > 0 && (vrmPoseBoneUnsupportedCount > 0 || vrmPoseExpressionUnsupportedCount > 0);
  const vrmRendererBackend = normalizeSafeSummaryString(runtime.composition.vrmRendererBackend, "none");
  const hasProductionVrmRendererBackend = isProductionVrmRendererBackend(runtime.platform, vrmRendererBackend);
  const invalidProductionVrmRendererBackend =
    vrmSourceCount > 0 && vrmRendererStatus === "ready" && !hasProductionVrmRendererBackend;
  const incompleteVrmRendering =
    vrmSourceCount > 0 &&
    (vrmRendererStatus !== "ready" ||
      invalidProductionVrmRendererBackend ||
      vrmRenderedSourceCount < vrmSourceCount ||
      vrmRenderMissingCount > 0 ||
      vrmRenderFailureCount > 0 ||
      incompleteVrmModelMetadata ||
      incompleteVrmRenderability ||
      incompleteVrmPoseMapping);
  const hasVrmRenderTelemetry = vrmRenderAttemptCount > 0;
  const recoveredVrmRenderFailure = hasVrmRenderTelemetry && vrmRenderFailureAttemptCount > 0;
  const slowVrmRendering = hasVrmRenderTelemetry && vrmMaxRenderDurationMs > 1_000;
  const mixedAudioSampleCount = normalizeNonNegativeInteger(runtime.audioProcessing?.mixedAudioSampleCount);
  const mixedAudioLevelUpdatedAt = normalizeNonNegativeInteger(runtime.audioProcessing?.mixedAudioLevelUpdatedAt);
  const micSampleCount = normalizeNonNegativeInteger(runtime.audioProcessing?.micSampleCount);
  const micLevelUpdatedAt = normalizeNonNegativeInteger(runtime.audioProcessing?.micLevelUpdatedAt);
  const nativeAudioMeterReported =
    runtime.audioProcessing?.micSampleCount !== undefined ||
    runtime.audioProcessing?.micLevelUpdatedAt !== undefined;
  const nativeMicExpected =
    runtime.audioProcessing?.broadcastMicMuted !== true &&
    (runtime.audioProcessing?.broadcastMicVolume ?? 1) > 0;
  const nativeAudioMeterMissing =
    nativeAudioMeterReported && nativeMicExpected && (micSampleCount <= 0 || micLevelUpdatedAt <= 0);
  const nativeAudioMeterStale =
    nativeAudioMeterReported &&
    nativeMicExpected &&
    micLevelUpdatedAt > 0 &&
    (runtime.updatedAt - micLevelUpdatedAt > 3_000 || micLevelUpdatedAt - runtime.updatedAt > 3_000);
  const appAudioSampleCount = normalizeNonNegativeInteger(runtime.audioProcessing?.appAudioSampleCount);
  const appAudioLevelUpdatedAt = normalizeNonNegativeInteger(runtime.audioProcessing?.appAudioLevelUpdatedAt);
  const appAudioPeakLevel = normalizeAudioMeterLevel(runtime.audioProcessing?.appAudioPeakLevel);
  const nativeAndroidAppAudioExpected =
    runtime.platform === "android" &&
    isProductionNativeAudioEncoderBackend(runtime.platform, audioEncoderBackend) &&
    runtime.audioProcessing?.broadcastAppAudioMuted !== true &&
    (runtime.audioProcessing?.broadcastAppAudioVolume ?? 0.85) > 0;
  const micCaptureStatus = normalizeSafeSummaryString(runtime.audioProcessing?.micCaptureStatus, "unavailable");
  const micCaptureBackend = normalizeSafeSummaryString(runtime.audioProcessing?.micCaptureBackend, "none");
  const micCaptureSampleRate = normalizeNonNegativeInteger(runtime.audioProcessing?.micCaptureSampleRate);
  const playbackCaptureStatus = normalizeSafeSummaryString(
    runtime.audioProcessing?.playbackCaptureStatus,
    "unavailable"
  );
  const playbackCaptureBackend = normalizeSafeSummaryString(runtime.audioProcessing?.playbackCaptureBackend, "none");
  const playbackCaptureSampleRate = normalizeNonNegativeInteger(runtime.audioProcessing?.playbackCaptureSampleRate);
  const playbackCapturedFrames = normalizeNonNegativeInteger(runtime.audioProcessing?.playbackCapturedFrames);
  const playbackDroppedFrames = normalizeNonNegativeInteger(runtime.audioProcessing?.playbackDroppedFrames);
  const playbackUnderrunFrames = normalizeNonNegativeInteger(runtime.audioProcessing?.playbackUnderrunFrames);
  const playbackBufferedFrames = normalizeNonNegativeInteger(runtime.audioProcessing?.playbackBufferedFrames);
  const playbackCaptureAssessment = assessAndroidPlaybackCapture(runtime.audioProcessing);
  const nativeAndroidPlaybackCaptureMissing =
    nativeAndroidAppAudioExpected &&
    (!(playbackCaptureStatus === "capturing" || playbackCaptureStatus === "stopped") ||
      playbackCaptureBackend !== androidPlaybackCaptureBackend ||
      playbackCaptureSampleRate <= 0 ||
      playbackCaptureAssessment.durationSeconds < androidPlaybackCaptureMinimumDurationSeconds);
  const nativeAndroidPlaybackCaptureUnstable =
    nativeAndroidAppAudioExpected && !nativeAndroidPlaybackCaptureMissing && !playbackCaptureAssessment.ready;
  const nativeAndroidAppAudioMissing =
    nativeAndroidAppAudioExpected &&
    (appAudioSampleCount <= 0 ||
      appAudioLevelUpdatedAt <= 0 ||
      appAudioPeakLevel <= 0.001 ||
      mixedAudioSampleCount <= 0 ||
      mixedAudioLevelUpdatedAt <= 0);
  const nativeAndroidAppAudioStale =
    nativeAndroidAppAudioExpected &&
    appAudioLevelUpdatedAt > 0 &&
    mixedAudioLevelUpdatedAt > 0 &&
    (Math.abs(runtime.updatedAt - appAudioLevelUpdatedAt) > 3_000 ||
      Math.abs(runtime.updatedAt - mixedAudioLevelUpdatedAt) > 3_000);
  const nativeAudioClippedSampleCount = mixedAudioSampleCount > 0
    ? normalizeNonNegativeInteger(runtime.audioProcessing?.mixedAudioClippedSampleCount)
    : normalizeNonNegativeInteger(runtime.audioProcessing?.micClippedSampleCount);
  const nativeAudioClipping = nativeAudioClippedSampleCount > 0;
  const continuity = normalizeNativeRuntimeContinuity(runtime.continuity);
  const continuityMissing = continuity.status === "unknown";
  const continuityCurrentStall = continuity.videoStalled || continuity.audioStalled;
  const continuityIncident = continuity.videoStallCount > 0 || continuity.audioStallCount > 0;
  const continuityIssue = continuityMissing || continuityCurrentStall || continuityIncident;
  const avSync = normalizeNativeRuntimeAvSync(runtime.avSync);
  const avSyncMissing = avSync.status === "unknown" || avSync.status === "warming-up" || avSync.sampleCount <= 0;
  const avSyncCurrentIssue = avSync.status === "video-leading" || avSync.status === "audio-leading";
  const avSyncIncident = avSync.outOfSyncIncidentCount > 0 || avSync.criticalIncidentCount > 0;
  const avSyncTransient =
    avSync.outOfSyncSampleCount > 0 ||
    avSync.maxAbsSkewMs > avSync.warningThresholdMs ||
    avSync.maxConsecutiveOutOfSyncSamples > 0;
  const avSyncIssue = avSyncMissing || avSyncCurrentIssue || avSyncIncident || avSyncTransient || avSync.critical;
  const network = normalizeNativeRuntimeNetwork(runtime.device?.network);
  const networkUnavailable = network?.status === "unavailable";
  const networkLimited = network?.status === "limited";
  const networkConstrained = network?.constrained === true;
  const networkFlags = network
    ? [
        network.constrained ? "constrained" : null,
        network.metered ? "metered" : null,
        network.expensive ? "expensive" : null
      ].filter((flag): flag is string => flag !== null)
    : [];
  const networkPathSummary = network
    ? ` Network path: ${network.transport}/${network.status}${networkFlags.length > 0 ? `, ${networkFlags.join(", ")}` : ""}, ${network.changeCount} switch${network.changeCount === 1 ? "" : "es"}.`
    : "";
  const status: StreamSessionNativeRuntimeStatus = failed || networkUnavailable
    ? "fail"
    : stale ||
        congested ||
        bitrateAdaptationIssue ||
        pendingComposition ||
        missingAssets ||
        missingDecodedStillImageAssets ||
        missingCompositedStillImageAssets ||
        missingAndroidMediaCodecCompositorProof ||
        missingIosReplayKitCompositorProof ||
        transitionDowngraded ||
        missingIosAppGroupStillImageProof ||
        invalidNativeEncoderBackends ||
        incompleteNativeEncoderProbe ||
        missingLive2DPoses ||
        incompleteLive2DRendering ||
        missingVrmPoses ||
        incompleteVrmRendering ||
        recoveredVrmRenderFailure ||
        slowVrmRendering ||
        nativeAudioMeterMissing ||
        nativeAudioMeterStale ||
        nativeAndroidPlaybackCaptureMissing ||
        nativeAndroidPlaybackCaptureUnstable ||
        nativeAndroidAppAudioMissing ||
        nativeAndroidAppAudioStale ||
        nativeAudioClipping ||
        continuityIssue ||
        avSyncIssue ||
        networkLimited ||
        networkConstrained
      ? "warn"
      : "pass";
  const issueCount = [
    failed,
    stale,
    congested,
    bitrateAdaptationIssue,
    pendingComposition,
    missingAssets,
    missingDecodedStillImageAssets,
    missingCompositedStillImageAssets,
    missingAndroidMediaCodecCompositorProof,
    missingIosReplayKitCompositorProof,
    transitionDowngraded,
    missingIosAppGroupStillImageProof,
    invalidNativeEncoderBackends,
    incompleteNativeEncoderProbe,
    missingLive2DPoses,
    incompleteLive2DRendering,
    missingVrmPoses,
    incompleteVrmRendering,
    recoveredVrmRenderFailure,
    slowVrmRendering,
    nativeAudioMeterMissing,
    nativeAudioMeterStale,
    nativeAndroidPlaybackCaptureMissing,
    nativeAndroidPlaybackCaptureUnstable,
    nativeAndroidAppAudioMissing,
    nativeAndroidAppAudioStale,
    nativeAudioClipping,
    continuityIssue,
    avSyncIssue,
    networkUnavailable,
    networkLimited,
    networkConstrained
  ].filter(Boolean).length;
  const queue = `${runtime.publisher.itemsInCache}/${runtime.publisher.cacheSize}`;

  return {
    platform: runtime.platform,
    ...(network ? { network } : {}),
    status,
    runtimeStatus: normalizeSafeSummaryString(runtime.runtimeStatus, "unknown"),
    publisherState: normalizeSafeSummaryString(runtime.publisher.state, ""),
    publisherPublishGeneration: normalizeNonNegativeEvidenceInteger(runtime.publisher.publishGeneration),
    currentPublishVideoFrames: normalizeNonNegativeEvidenceInteger(runtime.publisher.currentPublishVideoFrames),
    currentPublishAudioFrames: normalizeNonNegativeEvidenceInteger(runtime.publisher.currentPublishAudioFrames),
    videoEncoderBackend,
    audioEncoderBackend,
    encoderProbeStatus,
    encoderProbeActiveEncoderInstancesVerified,
    encoderProbeVideoEncodedOutputCount,
    encoderProbeAudioEncodedOutputCount,
    encoderProbeVideoBackend,
    encoderProbeAudioBackend,
    encoderProbeVideoConfigured,
    encoderProbeAudioConfigured,
    encoderProbeVideoWidth,
    encoderProbeVideoHeight,
    encoderProbeVideoFps,
    encoderProbeVideoMeasurementReported,
    encoderProbeVideoMeasuredFps,
    encoderProbeVideoMeasuredFrameIntervalSampleCount,
    encoderProbeMessage,
    compositionStatus: runtime.composition.status,
    compositionAppliedCount: normalizeNonNegativeInteger(runtime.composition.appliedCount),
    compositionAppliedKinds: normalizeStringArray(runtime.composition.appliedKinds),
    compositionSkippedCount: normalizeNonNegativeInteger(runtime.composition.skippedCount),
    compositionSkippedKinds: normalizeStringArray(runtime.composition.skippedKinds),
    stillImageAssetCount,
    stillImageAssetLoadedCount,
    stillImageAssetMissingCount: missingAssetCount,
    stillImageAssetMissingKinds: normalizeStringArray(runtime.composition.stillImageAssetMissingKinds),
    stillImageAssetDecodedCount,
    stillImageAssetDecodedPixelCount,
    stillImageAssetCompositedCount,
    stillImageAssetCompositedPixelCount,
    runtimeCompositorBackend,
    runtimeCompositedFrameCount,
    runtimeDroppedFrameCount,
    runtimeCompositionFailureCount,
    liveRenderGraphReloadCount,
    liveRenderGraphRejectedUpdateCount,
    transitionStatus: normalizeTransitionStatus(runtime.composition.transitionStatus),
    transitionId: normalizeSafeSummaryString(runtime.composition.transitionId, ""),
    transitionKind: runtime.composition.transitionKind === "fade" ? "fade" : "cut",
    transitionDurationMs: normalizeNonNegativeInteger(runtime.composition.transitionDurationMs),
    transitionProgress: clamp01(runtime.composition.transitionProgress ?? 0),
    transitionCompletedCount: normalizeNonNegativeInteger(runtime.composition.transitionCompletedCount),
    transitionInterruptedCount: normalizeNonNegativeInteger(runtime.composition.transitionInterruptedCount),
    transitionDowngradedCount,
    transitionLastCompletedAt: normalizeNonNegativeInteger(runtime.composition.transitionLastCompletedAt),
    stillImageAssetAppGroupCount,
    stillImageAssetAppGroupLoadedCount,
    stillImageAssetAppGroupDecodedCount,
    stillImageAssetAppGroupDecodedPixelCount,
    stillImageAssetAppGroupCompositedCount,
    stillImageAssetAppGroupCompositedPixelCount,
    live2dSourceCount,
    live2dPosePayloadCount: normalizeNonNegativeInteger(runtime.composition.live2dPosePayloadCount),
    live2dActivePoseCount: normalizeNonNegativeInteger(runtime.composition.live2dActivePoseCount),
    live2dMissingPoseCount: missingLive2DPoseCount,
    live2dRuntimeStatuses: normalizeStringArray(runtime.composition.live2dRuntimeStatuses),
    live2dRendererStatus,
    live2dRendererBackend: normalizeSafeSummaryString(runtime.composition.live2dRendererBackend, "none"),
    live2dSdkAvailable: runtime.composition.live2dSdkAvailable === true,
    live2dSdkCoreVersion: normalizeNonNegativeInteger(runtime.composition.live2dSdkCoreVersion),
    live2dSdkFingerprintVerified: runtime.composition.live2dSdkFingerprintVerified === true,
    live2dSdkMode: normalizeLive2DSdkMode(runtime.composition.live2dSdkMode),
    live2dSdkReleaseTrustVerified: runtime.composition.live2dSdkReleaseTrustVerified === true,
    live2dModelLoadedCount,
    live2dRenderedSourceCount,
    live2dRenderMissingCount,
    live2dRenderFailureCount,
    live2dRenderAttemptCount,
    live2dRenderSuccessCount,
    live2dRenderedPixelCount,
    live2dPoseAppliedSourceCount,
    vrmSourceCount,
    vrmPosePayloadCount: normalizeNonNegativeInteger(runtime.composition.vrmPosePayloadCount),
    vrmActivePoseCount: normalizeNonNegativeInteger(runtime.composition.vrmActivePoseCount),
    vrmMissingPoseCount: missingVrmPoseCount,
    vrmModelUriCount: normalizeNonNegativeInteger(runtime.composition.vrmModelUriCount),
    vrmModelVersions: normalizeStringArray(runtime.composition.vrmModelVersions),
    vrmHumanoidBoneCount,
    vrmExpressionCount,
    vrmMeshPrimitiveCount,
    vrmSkinnedMeshPrimitiveCount,
    vrmSkinJointCount,
    vrmPositionAccessorCount,
    vrmVertexCount,
    vrmIndexCount,
    vrmBoundsAccessorCount,
    vrmSkinningAttributePrimitiveCount,
    vrmTrianglePrimitiveCount,
    vrmUnsupportedPrimitiveModeCount,
    vrmNormalAccessorCount,
    vrmTexcoordAccessorCount,
    vrmMorphTargetCount,
    vrmMaterialCount,
    vrmTextureCount,
    vrmImageCount,
    vrmUnsupportedImageMimeCount,
    vrmTransparentMaterialCount,
    vrmPoseBoneCount,
    vrmPoseBoneAppliedCount,
    vrmPoseBoneUnsupportedCount,
    vrmPoseExpressionCount,
    vrmPoseExpressionAppliedCount,
    vrmPoseExpressionUnsupportedCount,
    vrmRuntimeStatuses: normalizeStringArray(runtime.composition.vrmRuntimeStatuses),
    vrmRendererStatus,
    vrmRendererBackend,
    vrmModelLoadedCount,
    vrmRenderedSourceCount,
    vrmRenderMissingCount,
    vrmRenderFailureCount,
    vrmRenderAttemptCount,
    vrmRenderSuccessCount,
    vrmRenderFailureAttemptCount,
    vrmRenderCoalescedRequestCount,
    vrmLastRenderDurationMs,
    vrmMaxRenderDurationMs,
    vrmLastRenderFailureCode,
    stale,
    congested,
    queuedItems: normalizeNonNegativeInteger(runtime.publisher.itemsInCache),
    cacheSize: normalizeNonNegativeInteger(runtime.publisher.cacheSize),
    bitrateAdaptationStatus: bitrateAdaptation.status,
    controlOwner: bitrateAdaptation.controlOwner,
    controllerState,
    baselineTargetKbps: bitrateAdaptation.baselineTargetKbps,
    effectiveTargetKbps: bitrateAdaptation.effectiveTargetKbps,
    floorTargetKbps: bitrateAdaptation.floorTargetKbps,
    pendingTargetKbps: bitrateAdaptation.pendingTargetKbps,
    automaticReductionCount: bitrateAdaptation.automaticReductionCount,
    automaticRestorationCount: bitrateAdaptation.automaticRestorationCount,
    pressureSampleCount: bitrateAdaptation.pressureSampleCount,
    healthySampleCount: bitrateAdaptation.healthySampleCount,
    cooldownRemainingMs: bitrateAdaptation.cooldownRemainingMs,
    recoveryEligibleInMs: bitrateAdaptation.recoveryEligibleInMs,
    publishGeneration: bitrateAdaptation.publishGeneration,
    cumulativeReconnectCount: bitrateAdaptation.cumulativeReconnectCount,
    lastDecisionAt: bitrateAdaptation.lastDecisionAt,
    lastDecisionReason,
    initialVideoBitrateKbps: bitrateAdaptation.initialTargetKbps,
    requestedVideoBitrateKbps: bitrateAdaptation.requestedTargetKbps,
    appliedVideoBitrateKbps: bitrateAdaptation.appliedTargetKbps,
    minimumAppliedVideoBitrateKbps: bitrateAdaptation.minimumAppliedKbps,
    liveVideoBitrateUpdateCount: bitrateAdaptation.updateCount,
    liveVideoBitrateUpdateFailureCount: bitrateAdaptation.failureCount,
    lastVideoBitrateUpdateAt: bitrateAdaptation.lastUpdatedAt,
    sentVideoFrames: normalizeNonNegativeInteger(runtime.publisher.sentVideoFrames),
    sentAudioFrames: normalizeNonNegativeInteger(runtime.publisher.sentAudioFrames),
    droppedVideoFrames: normalizeNonNegativeInteger(runtime.publisher.droppedVideoFrames),
    droppedAudioFrames: normalizeNonNegativeInteger(runtime.publisher.droppedAudioFrames),
    bytesWritten: normalizeNonNegativeInteger(runtime.publisher.bytesWritten),
    videoFrameIntervalSampleCount: normalizeNonNegativeInteger(runtime.publisher.videoFrameIntervalSampleCount),
    videoFrameIntervalAverageMs: normalizeNonNegativeNumber(runtime.publisher.videoFrameIntervalAverageMs),
    videoFrameIntervalMaxMs: normalizeNonNegativeNumber(runtime.publisher.videoFrameIntervalMaxMs),
    videoFrameIntervalJitterMs: normalizeNonNegativeNumber(runtime.publisher.videoFrameIntervalJitterMs),
    encodedBytes: normalizeNonNegativeInteger(runtime.encodedBytes),
    micEffectsEnabled: runtime.audioProcessing?.micEffectsEnabled ?? false,
    micEffectsPresetId: normalizeSafeSummaryString(runtime.audioProcessing?.micEffectsPresetId, "clean"),
    micEffectsVoicePitchEngineRequested: normalizeNativeVoicePitchEngineTelemetry(
      runtime.audioProcessing?.micEffectsVoicePitchEngineRequested
    ),
    micEffectsVoicePitchEngineActive: normalizeNativeVoicePitchEngineTelemetry(
      runtime.audioProcessing?.micEffectsVoicePitchEngineActive
    ),
    micEffectsVoicePitchEngineFallbackReason: normalizeVoicePitchEngineFallbackReason(
      runtime.audioProcessing?.micEffectsVoicePitchEngineFallbackReason
    ),
    micEffectsVoicePitchEngineFailureCount: normalizeVoicePitchEngineFailureCount(
      runtime.audioProcessing?.micEffectsVoicePitchEngineFailureCount
    ),
    monitorEnabled: runtime.audioProcessing?.monitorEnabled ?? false,
    monitorRunning: runtime.audioProcessing?.monitorRunning ?? false,
    monitorRoute: normalizeSafeSummaryString(runtime.audioProcessing?.monitorRoute, "unknown"),
    monitorOutputName: normalizeSafeSummaryString(runtime.audioProcessing?.monitorOutputName, "Unknown"),
    monitorHeadphonesConnected: runtime.audioProcessing?.monitorHeadphonesConnected ?? false,
    monitorWrittenFrames: normalizeNonNegativeInteger(runtime.audioProcessing?.monitorWrittenFrames),
    monitorDroppedFrames: normalizeNonNegativeInteger(runtime.audioProcessing?.monitorDroppedFrames),
    monitorWrittenBuffers: normalizeNonNegativeInteger(runtime.audioProcessing?.monitorWrittenBuffers),
    monitorDroppedBuffers: normalizeNonNegativeInteger(runtime.audioProcessing?.monitorDroppedBuffers),
    monitorEstimatedLatencyMs: normalizeNonNegativeInteger(runtime.audioProcessing?.monitorEstimatedLatencyMs),
    monitorLatencySource: normalizeSafeSummaryString(runtime.audioProcessing?.monitorLatencySource, ""),
    monitorLifecycleEventCount: normalizeNonNegativeInteger(runtime.audioProcessing?.monitorLifecycleEventCount),
    monitorRouteChangeCount: normalizeNonNegativeInteger(runtime.audioProcessing?.monitorRouteChangeCount),
    monitorInterruptionCount: normalizeNonNegativeInteger(runtime.audioProcessing?.monitorInterruptionCount),
    monitorRecoveryCount: normalizeNonNegativeInteger(runtime.audioProcessing?.monitorRecoveryCount),
    monitorRecoveryFailureCount: normalizeNonNegativeInteger(runtime.audioProcessing?.monitorRecoveryFailureCount),
    monitorLastRecoveryReason: normalizeSafeSummaryString(runtime.audioProcessing?.monitorLastRecoveryReason, ""),
    monitorLastRecoveryAt: normalizeNonNegativeInteger(runtime.audioProcessing?.monitorLastRecoveryAt),
    monitorSuspended: runtime.audioProcessing?.monitorSuspended === true,
    micRmsLevel: normalizeAudioMeterLevel(runtime.audioProcessing?.micRmsLevel),
    micPeakLevel: normalizeAudioMeterLevel(runtime.audioProcessing?.micPeakLevel),
    micSampleCount,
    micClippedSampleCount: normalizeNonNegativeInteger(runtime.audioProcessing?.micClippedSampleCount),
    micLevelUpdatedAt,
    appAudioRmsLevel: normalizeAudioMeterLevel(runtime.audioProcessing?.appAudioRmsLevel),
    appAudioPeakLevel,
    appAudioSampleCount,
    appAudioClippedSampleCount: normalizeNonNegativeInteger(runtime.audioProcessing?.appAudioClippedSampleCount),
    appAudioLevelUpdatedAt,
    mixedAudioRmsLevel: normalizeAudioMeterLevel(runtime.audioProcessing?.mixedAudioRmsLevel),
    mixedAudioPeakLevel: normalizeAudioMeterLevel(runtime.audioProcessing?.mixedAudioPeakLevel),
    mixedAudioSampleCount,
    mixedAudioClippedSampleCount: normalizeNonNegativeInteger(runtime.audioProcessing?.mixedAudioClippedSampleCount),
    mixedAudioLevelUpdatedAt,
    micCaptureStatus,
    micCaptureBackend,
    micCaptureSampleRate,
    micCaptureFallbackFrames: normalizeNonNegativeInteger(runtime.audioProcessing?.micCaptureFallbackFrames),
    micCaptureLifecycleEventCount: normalizeNonNegativeInteger(
      runtime.audioProcessing?.micCaptureLifecycleEventCount
    ),
    micCaptureRouteChangeCount: normalizeNonNegativeInteger(runtime.audioProcessing?.micCaptureRouteChangeCount),
    micCaptureInterruptionCount: normalizeNonNegativeInteger(runtime.audioProcessing?.micCaptureInterruptionCount),
    micCaptureRecoveryCount: normalizeNonNegativeInteger(runtime.audioProcessing?.micCaptureRecoveryCount),
    micCaptureRecoveryFailureCount: normalizeNonNegativeInteger(
      runtime.audioProcessing?.micCaptureRecoveryFailureCount
    ),
    micCaptureUnrecoveredEventCount: normalizeNonNegativeInteger(
      runtime.audioProcessing?.micCaptureUnrecoveredEventCount
    ),
    micCaptureLastRecoveryReason: normalizeSafeSummaryString(
      runtime.audioProcessing?.micCaptureLastRecoveryReason,
      ""
    ),
    micCaptureLastRecoveryAt: normalizeNonNegativeInteger(runtime.audioProcessing?.micCaptureLastRecoveryAt),
    micCaptureSuspended: runtime.audioProcessing?.micCaptureSuspended === true,
    playbackCaptureStatus,
    playbackCaptureBackend,
    playbackCaptureSampleRate,
    playbackCapturedFrames,
    playbackDroppedFrames,
    playbackUnderrunFrames,
    playbackBufferedFrames,
    playbackCaptureTelemetryComplete: playbackCaptureAssessment.telemetryComplete,
    playbackCaptureLifecycleEventCount: normalizeNonNegativeInteger(
      runtime.audioProcessing?.playbackCaptureLifecycleEventCount
    ),
    playbackCaptureRouteChangeCount: normalizeNonNegativeInteger(
      runtime.audioProcessing?.playbackCaptureRouteChangeCount
    ),
    playbackCaptureInterruptionCount: normalizeNonNegativeInteger(
      runtime.audioProcessing?.playbackCaptureInterruptionCount
    ),
    playbackCaptureRecoveryCount: normalizeNonNegativeInteger(
      runtime.audioProcessing?.playbackCaptureRecoveryCount
    ),
    playbackCaptureRecoveryFailureCount: normalizeNonNegativeInteger(
      runtime.audioProcessing?.playbackCaptureRecoveryFailureCount
    ),
    playbackCaptureUnrecoveredEventCount: normalizeNonNegativeInteger(
      runtime.audioProcessing?.playbackCaptureUnrecoveredEventCount
    ),
    playbackCaptureLastRecoveryReason: normalizeSafeSummaryString(
      runtime.audioProcessing?.playbackCaptureLastRecoveryReason,
      ""
    ),
    playbackCaptureLastRecoveryAt: normalizeNonNegativeInteger(
      runtime.audioProcessing?.playbackCaptureLastRecoveryAt
    ),
    playbackCaptureSuspended: runtime.audioProcessing?.playbackCaptureSuspended === true,
    continuityStatus: continuity.status,
    videoStalled: continuity.videoStalled,
    audioStalled: continuity.audioStalled,
    videoLastAdvancedAt: continuity.videoLastAdvancedAt,
    audioLastAdvancedAt: continuity.audioLastAdvancedAt,
    videoStallDurationMs: continuity.videoStallDurationMs,
    audioStallDurationMs: continuity.audioStallDurationMs,
    videoStallCount: continuity.videoStallCount,
    audioStallCount: continuity.audioStallCount,
    maxVideoStallDurationMs: continuity.maxVideoStallDurationMs,
    maxAudioStallDurationMs: continuity.maxAudioStallDurationMs,
    stallThresholdMs: continuity.stallThresholdMs,
    avSyncStatus: avSync.status,
    avSyncLatestVideoTimestampMs: avSync.latestVideoTimestampMs,
    avSyncLatestAudioTimestampMs: avSync.latestAudioTimestampMs,
    avSyncSkewMs: avSync.skewMs,
    avSyncMaxAbsSkewMs: avSync.maxAbsSkewMs,
    avSyncSampleCount: avSync.sampleCount,
    avSyncOutOfSyncSampleCount: avSync.outOfSyncSampleCount,
    avSyncIncidentCount: avSync.outOfSyncIncidentCount,
    avSyncCriticalIncidentCount: avSync.criticalIncidentCount,
    avSyncConsecutiveOutOfSyncSamples: avSync.consecutiveOutOfSyncSamples,
    avSyncMaxConsecutiveOutOfSyncSamples: avSync.maxConsecutiveOutOfSyncSamples,
    avSyncWarningThresholdMs: avSync.warningThresholdMs,
    avSyncCriticalThresholdMs: avSync.criticalThresholdMs,
    avSyncCritical: avSync.critical,
    issueCount,
    summary: (
      status === "fail"
        ? `Native runtime ended with a failure on ${runtime.platform}.${bitrateControllerSummary}${encoderProbeMeasuredSummary}${networkPathSummary}`
        : status === "warn"
          ? `Native runtime needs review on ${runtime.platform}: queue ${queue}, live bitrate ${bitrateAdaptation.status}, composition ${runtime.composition.status}, continuity ${continuity.status}, A/V sync ${avSync.status}.${bitrateControllerSummary}${encoderProbeMeasuredSummary}${networkPathSummary}`
          : `Native runtime ended clean on ${runtime.platform}.${bitrateControllerSummary}${encoderProbeMeasuredSummary}${networkPathSummary}`
    ) + live2dEvidenceSummary,
    recommendation:
      networkUnavailable
        ? failed
          ? "Restore network connectivity and reconnect the native publisher, then review publisher/compositor status in a private ingest test."
          : "Restore network connectivity and reconnect the native publisher before another private ingest test."
        : networkLimited || networkConstrained
          ? failed
            ? "Use a stable, unconstrained network connection, then review native runtime publisher/compositor status before going public."
            : "Use a stable, unconstrained network connection before a long public stream."
          : status === "fail"
            ? "Review native runtime publisher/compositor status and run a private ingest test before going public."
            : congested
          ? "Lower bitrate/FPS or improve network stability before a long public stream."
          : bitrateAdaptationIssue
            ? "Repeat the private ingest run after the native encoder accepts every requested live video bitrate update."
          : stale
          ? "Confirm the native runtime is still reporting current telemetry during device validation."
          : invalidNativeEncoderBackends
            ? "Retain native runtime evidence only after iOS uses VideoToolbox/AudioToolbox and Android uses first-party MediaCodec video/audio encoders."
          : missingAssets
            ? "Confirm App Group-copied PNGTuber/image assets load inside the iOS Broadcast Upload Extension before public streams."
              : missingDecodedStillImageAssets
                ? "Confirm PNGTuber/image assets decode to non-zero pixels inside the native compositor before retaining production evidence."
                  : missingCompositedStillImageAssets
                    ? "Confirm PNGTuber/image assets are composited by the native overlay pipeline before retaining production evidence."
                    : missingAndroidMediaCodecCompositorProof
                      ? "Repeat Android direct MediaCodec validation until runtime telemetry reports the android-canvas-mediacodec compositor backend, non-zero composited frames, and zero composition failures."
                      : missingIosReplayKitCompositorProof
                        ? "Repeat iOS ReplayKit validation until runtime telemetry reports the ios-replaykit-coregraphics compositor backend, non-zero composited frames, and zero composition failures."
                        : transitionDowngraded
                          ? "Repeat scene-transition validation with a native compositor backend that supports program-output fades; this run downgraded one or more Fade transitions to Cut."
                        : missingIosAppGroupStillImageProof
                          ? "Confirm App Group-copied PNGTuber/image assets load and render inside the iOS Broadcast Upload Extension before public streams."
                          : incompleteLive2DRendering
                          ? "Confirm the licensed native Cubism renderer loads every Live2D model, applies pose data, and produces non-zero composited pixels before retaining production evidence."
                          : missingLive2DPoses
                          ? "Confirm Live2D runtime pose payloads reach the native compositor before retaining production evidence."
                          : missingVrmPoses
                          ? "Confirm VRM runtime pose payloads reach the native compositor before retaining production evidence."
                          : incompleteVrmModelMetadata
                            ? "Use VRM/GLB files with humanoid bones and expression metadata before retaining production renderer evidence."
                            : incompleteVrmRenderability
                              ? "Use VRM/GLB files with triangle primitives, POSITION vertices, UVs for textured models, supported PNG/JPEG images, skinned meshes, skin joints, and JOINTS_0/WEIGHTS_0 attributes before retaining production renderer evidence."
                              : incompleteVrmPoseMapping
                                ? "Confirm VRM pose bones and expression weights map to the imported model before retaining production evidence."
                                : invalidProductionVrmRendererBackend
                                  ? "Use a production VRM renderer backend for this platform before retaining production evidence."
                                : incompleteVrmRendering
                                  ? "Confirm the native VRM renderer loads and renders every visible VRM source before retaining production evidence."
                                  : slowVrmRendering
                                    ? "Reduce VRM renderer load and repeat validation until the maximum render attempt stays at or below 1000 ms."
                                    : recoveredVrmRenderFailure
                                      ? `Repeat VRM validation after resolving the retained ${vrmLastRenderFailureCode} render failure.`
                                  : nativeAndroidPlaybackCaptureMissing
                                    ? "Repeat Android direct MediaCodec validation on Android 10+ until the playback capture backend reports at least two seconds of captured game/media frames."
                                    : nativeAndroidPlaybackCaptureUnstable
                                      ? "Resolve Android playback capture drops, underruns, or excess buffering before retaining production evidence."
                                  : nativeAndroidAppAudioMissing
                                    ? "Play capturable game/media audio during Android direct MediaCodec validation until app-audio and final-mix PCM meters report fresh non-zero samples and peak level."
                                    : nativeAndroidAppAudioStale
                                      ? "Repeat Android internal-audio validation until app-audio and final-mix PCM meters remain current throughout the private stream."
                                      : nativeAudioMeterMissing || nativeAudioMeterStale
                                        ? "Repeat the private stream until fresh native microphone PCM meter evidence is retained."
                                        : nativeAudioClipping
                                          ? "Lower microphone or app-audio gain and repeat validation with zero clipped final-mix samples."
                                  : pendingComposition
                                    ? "Review native compositor coverage before treating this scene as production-ready."
                                    : continuityIssue
                                      ? continuityMissing
                                        ? "Update the native app and repeat the private ingest run so video/audio continuity watchdog evidence is retained."
                                        : "Repeat the private ingest run after resolving video/audio publisher stalls; production evidence requires zero continuity incidents."
                                      : avSyncIssue
                                        ? avSyncMissing
                                          ? "Repeat the private ingest run with a production native publisher so RTMP A/V timestamp drift evidence is retained."
                                          : "Resolve RTMP A/V timestamp drift and repeat the private ingest run; production evidence requires zero sync incidents."
                                        : incompleteNativeEncoderProbe
                                          ? "Repeat the private ingest run until the native encoder probe reports passing video/audio configuration with positive output width, height, and FPS."
                                          : "Keep this native runtime result as supporting evidence for the destination."
  };
};

const createSummaryId = (startedAt: string, endedAt: string, endReason: StreamSessionEndReason): string =>
  [startedAt, endedAt, endReason].join(":");

const createHistoryStability = ({
  totalSessions,
  cleanRate,
  failureCount,
  warningCount,
  totalRecoveryEvents,
  totalChatReconnectFailures
}: {
  totalSessions: number;
  cleanRate: number;
  failureCount: number;
  warningCount: number;
  totalRecoveryEvents: number;
  totalChatReconnectFailures: number;
}): StreamSessionHistorySummary["stability"] => {
  if (failureCount > 0 || totalChatReconnectFailures > 0 || (totalSessions >= 3 && cleanRate < 70)) {
    return "unstable";
  }

  if (warningCount > 0 || totalRecoveryEvents > 0 || cleanRate < 100) {
    return "watch";
  }

  return totalSessions >= 3 ? "baseline" : "watch";
};

const createHistorySummaryText = (
  stability: StreamSessionHistorySummary["stability"],
  totalSessions: number,
  cleanRate: number,
  failureCount: number,
  warningCount: number
): string => {
  if (stability === "baseline") {
    return `Known-good baseline: ${totalSessions} clean sessions retained.`;
  }

  if (stability === "unstable") {
    return `Recent stream history is unstable: ${cleanRate}% clean, ${failureCount} failed, ${warningCount} warning sessions.`;
  }

  return `Recent stream history needs watch: ${cleanRate}% clean across ${totalSessions} sessions.`;
};

const createHistoryRecommendation = (
  stability: StreamSessionHistorySummary["stability"],
  failureCount: number,
  warningCount: number,
  totalRecoveryEvents: number,
  totalChatReconnectEvents: number,
  totalChatReconnectFailures: number
): string => {
  if (stability === "baseline") {
    return "Keep this destination and quality profile as the reference baseline.";
  }

  if (totalChatReconnectFailures > 0) {
    return "Review platform chat credentials and network stability before treating comment readout as production-ready.";
  }

  if (failureCount > 0) {
    return "Run a private ingest test and review failed sessions before the next public stream.";
  }

  if (totalRecoveryEvents > 0) {
    return "Watch network stability and lower bitrate if recovery events repeat.";
  }

  if (totalChatReconnectEvents > 0) {
    return "Run another private stream and confirm platform chat stays connected without readout recovery.";
  }

  if (warningCount > 0) {
    return "Review warning sessions and avoid increasing quality until another clean test passes.";
  }

  return "Capture at least three clean sessions before treating this setup as a baseline.";
};

const normalizeStreamSessionSummary = (value: unknown): StreamSessionSummary | null => {
  if (!isRecord(value)) {
    return null;
  }

  const endReason = normalizeEndReason(value.endReason);
  const storedOutcome = normalizeOutcome(value.outcome);
  const health = normalizeHealthSummary(value.health);
  const startedAt = normalizeDateString(value.startedAt);
  const endedAt = normalizeDateString(value.endedAt);
  if (!endReason || !storedOutcome || !health || !startedAt || !endedAt) {
    return null;
  }
  const fallbackId = createSummaryId(startedAt, endedAt, endReason);
  const nativeRuntime = normalizeNativeRuntimeSessionSummary(value.nativeRuntime);
  const micActivityProof = normalizeRetainedMicActivityProof(value.micActivityProof, endedAt);
  const audioLevel = normalizeAudioLevelSummary(value.audioLevel);
  const micActivityOutcomeDowngraded =
    storedOutcome === "clean" &&
    (!micActivityProof || !isBroadcastMicActivityProofPass(micActivityProof));
  const outcome: StreamSessionOutcome = micActivityOutcomeDowngraded ? "warn" : storedOutcome;
  const nativeAutomaticUpdateCount =
    (nativeRuntime?.automaticReductionCount ?? 0) + (nativeRuntime?.automaticRestorationCount ?? 0);
  const nativeQualityFailureCount = nativeRuntime?.liveVideoBitrateUpdateFailureCount ?? 0;
  const qualityLiveUpdateCount = Math.max(
    normalizeNonNegativeInteger(value.qualityLiveUpdateCount),
    nativeAutomaticUpdateCount
  );
  const qualityUpdateFailureCount = Math.max(
    normalizeNonNegativeInteger(value.qualityUpdateFailureCount),
    nativeQualityFailureCount
  );
  const qualityEventCount = Math.max(
    normalizeNonNegativeInteger(value.qualityEventCount),
    nativeAutomaticUpdateCount + nativeQualityFailureCount
  );

  return {
    id:
      typeof value.id === "string" && value.id.trim()
        ? normalizeSafeSummaryString(value.id.trim(), fallbackId)
        : fallbackId,
    startedAt,
    endedAt,
    endReason,
    outcome,
    durationSeconds: normalizeNonNegativeNumber(value.durationSeconds),
    eventCount: normalizeNonNegativeInteger(value.eventCount),
    warningCount: normalizeNonNegativeInteger(value.warningCount),
    failureCount: normalizeNonNegativeInteger(value.failureCount),
    recoveryEventCount: normalizeNonNegativeInteger(value.recoveryEventCount),
    operationFailureCount: normalizeNonNegativeInteger(value.operationFailureCount),
    platformApiEventCount: normalizeNonNegativeInteger(value.platformApiEventCount),
    platformApiFailureCount: normalizeNonNegativeInteger(value.platformApiFailureCount),
    qualityEventCount,
    qualityLiveUpdateCount,
    qualityNextTargetCount: normalizeNonNegativeInteger(value.qualityNextTargetCount),
    qualityUpdateFailureCount,
    chatEventCount: normalizeNonNegativeInteger(value.chatEventCount),
    chatReconnectEventCount: normalizeNonNegativeInteger(value.chatReconnectEventCount),
    chatReconnectFailureCount: normalizeNonNegativeInteger(value.chatReconnectFailureCount),
    chatSpeechStartedCount: normalizeNonNegativeInteger(value.chatSpeechStartedCount),
    chatSpeechSpokenCount: normalizeNonNegativeInteger(value.chatSpeechSpokenCount),
    chatSpeechFailureCount: normalizeNonNegativeInteger(value.chatSpeechFailureCount),
    health,
    audioLevel,
    micActivityProof,
    nativeRuntime,
    summary:
      typeof value.summary === "string" && !micActivityOutcomeDowngraded
        ? normalizeSafeSummaryString(value.summary, "")
        : createSummaryText(
            outcome,
            endReason,
            health,
            nativeRuntime,
            audioLevel,
            normalizeNonNegativeInteger(value.chatReconnectEventCount),
            normalizeNonNegativeInteger(value.chatSpeechSpokenCount),
            normalizeNonNegativeInteger(value.chatSpeechFailureCount),
            qualityLiveUpdateCount,
            normalizeNonNegativeInteger(value.qualityNextTargetCount),
            qualityUpdateFailureCount,
            normalizeNonNegativeInteger(value.platformApiEventCount),
            normalizeNonNegativeInteger(value.platformApiFailureCount),
            micActivityProof
          ),
    recommendation:
      typeof value.recommendation === "string" && !micActivityOutcomeDowngraded
        ? normalizeSafeSummaryString(value.recommendation, "")
        : createRecommendation(
            outcome,
            endReason,
            health,
            0,
            0,
            nativeRuntime,
            normalizeNonNegativeInteger(value.chatReconnectEventCount),
            normalizeNonNegativeInteger(value.chatReconnectFailureCount),
            audioLevel,
            normalizeNonNegativeInteger(value.chatSpeechFailureCount),
            qualityLiveUpdateCount,
            qualityUpdateFailureCount,
            normalizeNonNegativeInteger(value.platformApiFailureCount),
            micActivityProof
          )
  };
};

const normalizeAudioLevelSample = (value: unknown): StreamAudioLevelSample | null => {
  if (!isRecord(value)) {
    return null;
  }
  const at = normalizeDateString(value.at);
  if (!at) {
    return null;
  }
  return {
    at,
    level: clamp01(typeof value.level === "number" ? value.level : 0),
    ...(typeof value.peakLevel === "number" ? { peakLevel: clamp01(value.peakLevel) } : {}),
    ...(value.pcmSampleCount === undefined
      ? {}
      : { pcmSampleCount: normalizeNonNegativeInteger(value.pcmSampleCount) }),
    ...(value.clippedPcmSampleCount === undefined
      ? {}
      : { clippedPcmSampleCount: normalizeNonNegativeInteger(value.clippedPcmSampleCount) }),
    source:
      value.source === "native-pcm"
        ? "native-pcm"
        : value.source === "face-tracking"
          ? "face-tracking"
          : "manual"
  };
};

const normalizeAudioLevelSummary = (value: unknown): StreamSessionAudioLevelSummary => {
  if (!isRecord(value)) {
    return summarizeStreamAudioLevels([]);
  }
  return {
    evidenceSource:
      value.evidenceSource === "native-pcm"
        ? "native-pcm"
        : value.evidenceSource === "simulated" || normalizeNonNegativeInteger(value.sampleCount) > 0
          ? "simulated"
          : "none",
    sampleCount: normalizeNonNegativeInteger(value.sampleCount),
    pcmSampleCount: normalizeNonNegativeInteger(value.pcmSampleCount),
    averageLevel: clamp01(typeof value.averageLevel === "number" ? value.averageLevel : 0),
    peakLevel: clamp01(typeof value.peakLevel === "number" ? value.peakLevel : 0),
    activeSampleCount: normalizeNonNegativeInteger(value.activeSampleCount),
    activePercent: Math.min(100, normalizeNonNegativeInteger(value.activePercent)),
    clippedSampleCount: normalizeNonNegativeInteger(value.clippedSampleCount),
    clippedPcmSampleCount: normalizeNonNegativeInteger(value.clippedPcmSampleCount),
    summary:
      typeof value.summary === "string"
        ? normalizeSafeSummaryString(value.summary, "")
        : "No lip-sync audio level samples were retained.",
    recommendation:
      typeof value.recommendation === "string"
        ? normalizeSafeSummaryString(value.recommendation, "")
        : "Capture a spoken private stream segment so mic FX and mouth-motion levels can be reviewed."
  };
};

const normalizeRetainedMicActivityProof = (
  value: unknown,
  endedAt: string
): RetainedBroadcastMicActivityProof | null => {
  if (!isRecord(value) || typeof value.micExpected !== "boolean") {
    return null;
  }
  if (
    value.activityStatus !== "pass" &&
    value.activityStatus !== "warn" &&
    value.activityStatus !== "info" &&
    value.activityStatus !== "not-required"
  ) {
    return null;
  }
  if (value.activitySource !== "native-pcm" && value.activitySource !== "none") {
    return null;
  }
  if (
    !isNonNegativeEvidenceInteger(value.observationCount) ||
    !isUnitIntervalEvidenceNumber(value.peakLevel) ||
    !isPercentEvidenceInteger(value.activePercent) ||
    typeof value.freshAtEnd !== "boolean"
  ) {
    return null;
  }

  const observedAt = value.observedAt === null ? null : normalizeDateString(value.observedAt);
  if (value.observedAt !== null && !observedAt) {
    return null;
  }
  const hasNativeObservations = value.activitySource === "native-pcm" && value.observationCount > 0;
  if (
    hasNativeObservations !== Boolean(observedAt) ||
    (value.activitySource === "none" &&
      (value.observationCount !== 0 || value.peakLevel !== 0 || value.activePercent !== 0))
  ) {
    return null;
  }

  const endedAtMs = Date.parse(endedAt);
  const observedAtMs = observedAt ? Date.parse(observedAt) : null;
  const observationAgeMs = observedAtMs === null ? null : endedAtMs - observedAtMs;
  if (
    observationAgeMs !== null &&
    (observationAgeMs < 0 || observationAgeMs > broadcastMicActivityWindowMs)
  ) {
    return null;
  }
  const freshAtEnd = !value.micExpected ||
    (observationAgeMs !== null && observationAgeMs <= broadcastMicActivityFreshnessMs);
  if (value.freshAtEnd !== freshAtEnd) {
    return null;
  }

  const passCandidate: BroadcastMicActivityProof = {
    micExpected: value.micExpected,
    activityStatus: value.micExpected ? "pass" : "not-required",
    activitySource: value.activitySource,
    observationCount: value.observationCount,
    peakLevel: value.peakLevel,
    activePercent: value.activePercent
  };
  const activityStatus = value.micExpected
    ? freshAtEnd && isBroadcastMicActivityProofPass(passCandidate)
      ? "pass"
      : "warn"
    : "not-required";
  if (value.activityStatus !== activityStatus) {
    return null;
  }

  return {
    ...passCandidate,
    activityStatus,
    observedAt,
    freshAtEnd
  };
};

export const normalizeNativeRuntimeSessionSummary = (value: unknown): StreamSessionNativeRuntimeSummary | null => {
  if (!isRecord(value)) {
    return null;
  }

  const platform = value.platform === "ios" || value.platform === "android" ? value.platform : null;
  const status = normalizeNativeRuntimeStatus(value.status);
  const compositionStatus = normalizeCompositionStatus(value.compositionStatus);
  if (!platform || !status || !compositionStatus) {
    return null;
  }
  const live2dSourceCount = normalizeNonNegativeInteger(value.live2dSourceCount);
  const avSyncWarningThresholdMs = Math.max(
    1,
    normalizeNonNegativeInteger(value.avSyncWarningThresholdMs) || 150
  );
  const controlOwner: NativeRuntimeBitrateAdaptationControlOwner = value.controlOwner === "native" ? "native" : "none";
  const controllerState = normalizeBoundedSafeSummaryString(value.controllerState, "idle", 64);
  const baselineTargetKbps = normalizeNonNegativeInteger(value.baselineTargetKbps);
  const effectiveTargetKbps = normalizeNonNegativeInteger(value.effectiveTargetKbps);
  const floorTargetKbps = normalizeNonNegativeInteger(value.floorTargetKbps);
  const pendingTargetKbps = normalizeNonNegativeInteger(value.pendingTargetKbps);
  const automaticReductionCount = normalizeNonNegativeInteger(value.automaticReductionCount);
  const automaticRestorationCount = normalizeNonNegativeInteger(value.automaticRestorationCount);
  const lastDecisionReason = normalizeBoundedSafeSummaryString(value.lastDecisionReason, "", 160);
  const encoderProbeStatus = normalizeNativeRuntimeEncoderProbeStatus(value.encoderProbeStatus);
  const encoderProbeActiveEncoderInstancesVerified = value.encoderProbeActiveEncoderInstancesVerified === true;
  const encoderProbeVideoEncodedOutputCount = normalizeNonNegativeEvidenceInteger(value.encoderProbeVideoEncodedOutputCount);
  const encoderProbeAudioEncodedOutputCount = normalizeNonNegativeEvidenceInteger(value.encoderProbeAudioEncodedOutputCount);
  const encoderProbeVideoBackend = normalizeSafeSummaryString(value.encoderProbeVideoBackend, "none");
  const encoderProbeAudioBackend = normalizeSafeSummaryString(value.encoderProbeAudioBackend, "none");
  const encoderProbeVideoConfigured = value.encoderProbeVideoConfigured === true;
  const encoderProbeAudioConfigured = value.encoderProbeAudioConfigured === true;
  const encoderProbeVideoWidth = normalizeNonNegativeEvidenceInteger(value.encoderProbeVideoWidth);
  const encoderProbeVideoHeight = normalizeNonNegativeEvidenceInteger(value.encoderProbeVideoHeight);
  const encoderProbeVideoFps = normalizeNonNegativeEvidenceInteger(value.encoderProbeVideoFps);
  const encoderProbeVideoMeasurementReported =
    typeof value.encoderProbeVideoMeasurementReported === "boolean"
      ? value.encoderProbeVideoMeasurementReported
      : Object.prototype.hasOwnProperty.call(value, "encoderProbeVideoMeasuredFps") ||
        Object.prototype.hasOwnProperty.call(value, "encoderProbeVideoMeasuredFrameIntervalSampleCount");
  const encoderProbeVideoMeasuredFps = normalizeEncoderProbeVideoMeasuredFps(value.encoderProbeVideoMeasuredFps);
  const encoderProbeVideoMeasuredFrameIntervalSampleCount = normalizeNonNegativeEvidenceInteger(
    value.encoderProbeVideoMeasuredFrameIntervalSampleCount
  );
  const encoderProbeMeasuredSummary = encoderProbeVideoMeasurementReported
    ? ` Encoder probe measured ${encoderProbeVideoMeasuredFps}fps/${encoderProbeVideoMeasuredFrameIntervalSampleCount} samples.`
    : " Encoder probe measured output is unavailable in legacy evidence.";
  const incompleteNativeEncoderProbe = !hasCompleteNativeEncoderProbe({
    platform,
    status: encoderProbeStatus,
    activeEncoderInstancesVerified: encoderProbeActiveEncoderInstancesVerified,
    videoEncodedOutputCount: encoderProbeVideoEncodedOutputCount,
    audioEncodedOutputCount: encoderProbeAudioEncodedOutputCount,
    videoBackend: encoderProbeVideoBackend,
    audioBackend: encoderProbeAudioBackend,
    videoConfigured: encoderProbeVideoConfigured,
    audioConfigured: encoderProbeAudioConfigured,
    videoWidth: encoderProbeVideoWidth,
    videoHeight: encoderProbeVideoHeight,
    videoFps: encoderProbeVideoFps
  });
  const network = isRecord(value.network)
    ? normalizeNativeRuntimeNetwork(value.network as Partial<NativeRuntimeNetwork>)
    : undefined;
  const networkUnavailable = network?.status === "unavailable";
  const networkWarning = network?.status === "limited" || network?.constrained === true;
  const persistedContinuityStatus = normalizePersistedContinuityStatus(value.continuityStatus);
  const completePersistedContinuityEvidence = hasCompletePersistedContinuityEvidence(
    value,
    persistedContinuityStatus
  );
  const continuityStatus: NativeRuntimeContinuityStatus = completePersistedContinuityEvidence
    ? persistedContinuityStatus
    : "unknown";
  const persistedVideoStallCount = normalizePersistedContinuityInteger(value.videoStallCount);
  const persistedAudioStallCount = normalizePersistedContinuityInteger(value.audioStallCount);
  const persistedMaxVideoStallDurationMs = normalizePersistedContinuityInteger(value.maxVideoStallDurationMs);
  const persistedMaxAudioStallDurationMs = normalizePersistedContinuityInteger(value.maxAudioStallDurationMs);
  const transitionDowngradedCount = normalizeNonNegativeInteger(value.transitionDowngradedCount);
  const transitionDowngraded = transitionDowngradedCount > 0;
  const persistedVrmSourceCount = normalizeNonNegativeInteger(value.vrmSourceCount);
  const persistedVrmRenderAttemptCount = normalizeNonNegativeInteger(value.vrmRenderAttemptCount);
  const persistedVrmRenderFailureAttemptCount = normalizeNonNegativeInteger(value.vrmRenderFailureAttemptCount);
  const persistedVrmMaxRenderDurationMs = normalizeNonNegativeInteger(value.vrmMaxRenderDurationMs);
  const persistedVrmTelemetryIssueCount = persistedVrmRenderAttemptCount > 0
    ? Number(persistedVrmRenderFailureAttemptCount > 0) + Number(persistedVrmMaxRenderDurationMs > 1_000)
    : 0;
  const networkIssueCount = network
    ? Number(networkUnavailable) + Number(network.status === "limited") + Number(network.constrained)
    : 0;
  const normalizedStatus: StreamSessionNativeRuntimeStatus =
    status === "fail" || networkUnavailable
      ? "fail"
      : status === "warn" ||
          incompleteNativeEncoderProbe ||
          !completePersistedContinuityEvidence ||
          networkWarning ||
          transitionDowngraded ||
          persistedVrmTelemetryIssueCount > 0
        ? "warn"
        : "pass";

  return {
    platform,
    ...(network ? { network } : {}),
    status: normalizedStatus,
    runtimeStatus: normalizeSafeSummaryString(value.runtimeStatus, "unknown"),
    publisherState: normalizeSafeSummaryString(value.publisherState, ""),
    publisherPublishGeneration: normalizeNonNegativeEvidenceInteger(value.publisherPublishGeneration),
    currentPublishVideoFrames: normalizeNonNegativeEvidenceInteger(value.currentPublishVideoFrames),
    currentPublishAudioFrames: normalizeNonNegativeEvidenceInteger(value.currentPublishAudioFrames),
    videoEncoderBackend: normalizeSafeSummaryString(value.videoEncoderBackend, "none"),
    audioEncoderBackend: normalizeSafeSummaryString(value.audioEncoderBackend, "none"),
    encoderProbeStatus,
    encoderProbeActiveEncoderInstancesVerified,
    encoderProbeVideoEncodedOutputCount,
    encoderProbeAudioEncodedOutputCount,
    encoderProbeVideoBackend,
    encoderProbeAudioBackend,
    encoderProbeVideoConfigured,
    encoderProbeAudioConfigured,
    encoderProbeVideoWidth,
    encoderProbeVideoHeight,
    encoderProbeVideoFps,
    encoderProbeVideoMeasurementReported,
    encoderProbeVideoMeasuredFps,
    encoderProbeVideoMeasuredFrameIntervalSampleCount,
    encoderProbeMessage: normalizeSafeSummaryString(value.encoderProbeMessage, ""),
    compositionStatus,
    compositionAppliedCount: normalizeNonNegativeInteger(value.compositionAppliedCount),
    compositionAppliedKinds: normalizeStringArray(value.compositionAppliedKinds),
    compositionSkippedCount: normalizeNonNegativeInteger(value.compositionSkippedCount),
    compositionSkippedKinds: normalizeStringArray(value.compositionSkippedKinds),
    stillImageAssetCount: normalizeNonNegativeInteger(value.stillImageAssetCount),
    stillImageAssetLoadedCount: normalizeNonNegativeInteger(value.stillImageAssetLoadedCount),
    stillImageAssetMissingCount: normalizeNonNegativeInteger(value.stillImageAssetMissingCount),
    stillImageAssetMissingKinds: normalizeStringArray(value.stillImageAssetMissingKinds),
    stillImageAssetDecodedCount: normalizeNonNegativeInteger(value.stillImageAssetDecodedCount),
    stillImageAssetDecodedPixelCount: normalizeNonNegativeInteger(value.stillImageAssetDecodedPixelCount),
    stillImageAssetCompositedCount: normalizeNonNegativeInteger(value.stillImageAssetCompositedCount),
    stillImageAssetCompositedPixelCount: normalizeNonNegativeInteger(value.stillImageAssetCompositedPixelCount),
    runtimeCompositorBackend: normalizeSafeSummaryString(value.runtimeCompositorBackend, "none"),
    runtimeCompositedFrameCount: normalizeNonNegativeInteger(value.runtimeCompositedFrameCount),
    runtimeDroppedFrameCount: normalizeNonNegativeInteger(value.runtimeDroppedFrameCount),
    runtimeCompositionFailureCount: normalizeNonNegativeInteger(value.runtimeCompositionFailureCount),
    liveRenderGraphReloadCount: normalizeNonNegativeInteger(value.liveRenderGraphReloadCount),
    liveRenderGraphRejectedUpdateCount: normalizeNonNegativeInteger(value.liveRenderGraphRejectedUpdateCount),
    transitionStatus: normalizeTransitionStatus(value.transitionStatus),
    transitionId: normalizeSafeSummaryString(value.transitionId, ""),
    transitionKind: value.transitionKind === "fade" ? "fade" : "cut",
    transitionDurationMs: normalizeNonNegativeInteger(value.transitionDurationMs),
    transitionProgress: clamp01(typeof value.transitionProgress === "number" ? value.transitionProgress : 0),
    transitionCompletedCount: normalizeNonNegativeInteger(value.transitionCompletedCount),
    transitionInterruptedCount: normalizeNonNegativeInteger(value.transitionInterruptedCount),
    transitionDowngradedCount,
    transitionLastCompletedAt: normalizeNonNegativeInteger(value.transitionLastCompletedAt),
    stillImageAssetAppGroupCount: normalizeNonNegativeInteger(value.stillImageAssetAppGroupCount),
    stillImageAssetAppGroupLoadedCount: normalizeNonNegativeInteger(value.stillImageAssetAppGroupLoadedCount),
    stillImageAssetAppGroupDecodedCount: normalizeNonNegativeInteger(value.stillImageAssetAppGroupDecodedCount),
    stillImageAssetAppGroupDecodedPixelCount: normalizeNonNegativeInteger(value.stillImageAssetAppGroupDecodedPixelCount),
    stillImageAssetAppGroupCompositedCount: normalizeNonNegativeInteger(value.stillImageAssetAppGroupCompositedCount),
    stillImageAssetAppGroupCompositedPixelCount: normalizeNonNegativeInteger(value.stillImageAssetAppGroupCompositedPixelCount),
    live2dSourceCount,
    live2dPosePayloadCount: normalizeNonNegativeInteger(value.live2dPosePayloadCount),
    live2dActivePoseCount: normalizeNonNegativeInteger(value.live2dActivePoseCount),
    live2dMissingPoseCount: normalizeLive2DZeroProofCount(value.live2dMissingPoseCount, live2dSourceCount),
    live2dRuntimeStatuses: normalizeStringArray(value.live2dRuntimeStatuses),
    live2dRendererStatus: normalizeLive2DRendererStatus(
      value.live2dRendererStatus,
      live2dSourceCount
    ),
    live2dRendererBackend: normalizeSafeSummaryString(value.live2dRendererBackend, "none"),
    live2dSdkAvailable: value.live2dSdkAvailable === true,
    live2dSdkCoreVersion: normalizeNonNegativeInteger(value.live2dSdkCoreVersion),
    live2dSdkFingerprintVerified: value.live2dSdkFingerprintVerified === true,
    live2dSdkMode: normalizeLive2DSdkMode(value.live2dSdkMode),
    live2dSdkReleaseTrustVerified: value.live2dSdkReleaseTrustVerified === true,
    live2dModelLoadedCount: normalizeNonNegativeInteger(value.live2dModelLoadedCount),
    live2dRenderedSourceCount: normalizeNonNegativeInteger(value.live2dRenderedSourceCount),
    live2dRenderMissingCount: normalizeNonNegativeInteger(value.live2dRenderMissingCount),
    live2dRenderFailureCount: normalizeLive2DZeroProofCount(value.live2dRenderFailureCount, live2dSourceCount),
    live2dRenderAttemptCount: normalizeNonNegativeInteger(value.live2dRenderAttemptCount),
    live2dRenderSuccessCount: normalizeNonNegativeInteger(value.live2dRenderSuccessCount),
    live2dRenderedPixelCount: normalizeNonNegativeInteger(value.live2dRenderedPixelCount),
    live2dPoseAppliedSourceCount: normalizeNonNegativeInteger(value.live2dPoseAppliedSourceCount),
    vrmSourceCount: persistedVrmSourceCount,
    vrmPosePayloadCount: normalizeNonNegativeInteger(value.vrmPosePayloadCount),
    vrmActivePoseCount: normalizeNonNegativeInteger(value.vrmActivePoseCount),
    vrmMissingPoseCount: normalizeNonNegativeInteger(value.vrmMissingPoseCount),
    vrmModelUriCount: normalizeNonNegativeInteger(value.vrmModelUriCount),
    vrmModelVersions: normalizeStringArray(value.vrmModelVersions),
    vrmHumanoidBoneCount: normalizeNonNegativeInteger(value.vrmHumanoidBoneCount),
    vrmExpressionCount: normalizeNonNegativeInteger(value.vrmExpressionCount),
    vrmMeshPrimitiveCount: normalizeNonNegativeInteger(value.vrmMeshPrimitiveCount),
    vrmSkinnedMeshPrimitiveCount: normalizeNonNegativeInteger(value.vrmSkinnedMeshPrimitiveCount),
    vrmSkinJointCount: normalizeNonNegativeInteger(value.vrmSkinJointCount),
    vrmPositionAccessorCount: normalizeNonNegativeInteger(value.vrmPositionAccessorCount),
    vrmVertexCount: normalizeNonNegativeInteger(value.vrmVertexCount),
    vrmIndexCount: normalizeNonNegativeInteger(value.vrmIndexCount),
    vrmBoundsAccessorCount: normalizeNonNegativeInteger(value.vrmBoundsAccessorCount),
    vrmSkinningAttributePrimitiveCount: normalizeNonNegativeInteger(value.vrmSkinningAttributePrimitiveCount),
    vrmTrianglePrimitiveCount: normalizeNonNegativeInteger(value.vrmTrianglePrimitiveCount),
    vrmUnsupportedPrimitiveModeCount: normalizeNonNegativeInteger(value.vrmUnsupportedPrimitiveModeCount),
    vrmNormalAccessorCount: normalizeNonNegativeInteger(value.vrmNormalAccessorCount),
    vrmTexcoordAccessorCount: normalizeNonNegativeInteger(value.vrmTexcoordAccessorCount),
    vrmMorphTargetCount: normalizeNonNegativeInteger(value.vrmMorphTargetCount),
    vrmMaterialCount: normalizeNonNegativeInteger(value.vrmMaterialCount),
    vrmTextureCount: normalizeNonNegativeInteger(value.vrmTextureCount),
    vrmImageCount: normalizeNonNegativeInteger(value.vrmImageCount),
    vrmUnsupportedImageMimeCount: normalizeNonNegativeInteger(value.vrmUnsupportedImageMimeCount),
    vrmTransparentMaterialCount: normalizeNonNegativeInteger(value.vrmTransparentMaterialCount),
    vrmPoseBoneCount: normalizeNonNegativeInteger(value.vrmPoseBoneCount),
    vrmPoseBoneAppliedCount: normalizeNonNegativeInteger(value.vrmPoseBoneAppliedCount),
    vrmPoseBoneUnsupportedCount: normalizeNonNegativeInteger(value.vrmPoseBoneUnsupportedCount),
    vrmPoseExpressionCount: normalizeNonNegativeInteger(value.vrmPoseExpressionCount),
    vrmPoseExpressionAppliedCount: normalizeNonNegativeInteger(value.vrmPoseExpressionAppliedCount),
    vrmPoseExpressionUnsupportedCount: normalizeNonNegativeInteger(value.vrmPoseExpressionUnsupportedCount),
    vrmRuntimeStatuses: normalizeStringArray(value.vrmRuntimeStatuses),
    vrmRendererStatus: normalizeVrmRendererStatus(value.vrmRendererStatus, normalizeNonNegativeInteger(value.vrmSourceCount)),
    vrmRendererBackend: normalizeSafeSummaryString(value.vrmRendererBackend, "none"),
    vrmModelLoadedCount: normalizeNonNegativeInteger(value.vrmModelLoadedCount),
    vrmRenderedSourceCount: normalizeNonNegativeInteger(value.vrmRenderedSourceCount),
    vrmRenderMissingCount: normalizeNonNegativeInteger(value.vrmRenderMissingCount),
    vrmRenderFailureCount: normalizeNonNegativeInteger(value.vrmRenderFailureCount),
    vrmRenderAttemptCount: persistedVrmRenderAttemptCount,
    vrmRenderSuccessCount: normalizeNonNegativeInteger(value.vrmRenderSuccessCount),
    vrmRenderFailureAttemptCount: persistedVrmRenderFailureAttemptCount,
    vrmRenderCoalescedRequestCount: normalizeNonNegativeInteger(value.vrmRenderCoalescedRequestCount),
    vrmLastRenderDurationMs: normalizeNonNegativeInteger(value.vrmLastRenderDurationMs),
    vrmMaxRenderDurationMs: persistedVrmMaxRenderDurationMs,
    vrmLastRenderFailureCode: normalizeNativeVrmRenderFailureCode(value.vrmLastRenderFailureCode),
    stale: value.stale === true,
    congested: value.congested === true,
    queuedItems: normalizeNonNegativeInteger(value.queuedItems),
    cacheSize: normalizeNonNegativeInteger(value.cacheSize),
    bitrateAdaptationStatus:
      value.bitrateAdaptationStatus === "steady" ||
      value.bitrateAdaptationStatus === "reduced" ||
      value.bitrateAdaptationStatus === "restored" ||
      value.bitrateAdaptationStatus === "failed"
        ? value.bitrateAdaptationStatus
        : "unknown",
    controlOwner,
    controllerState,
    baselineTargetKbps,
    effectiveTargetKbps,
    floorTargetKbps,
    pendingTargetKbps,
    automaticReductionCount,
    automaticRestorationCount,
    pressureSampleCount: normalizeNonNegativeInteger(value.pressureSampleCount),
    healthySampleCount: normalizeNonNegativeInteger(value.healthySampleCount),
    cooldownRemainingMs: normalizeNonNegativeInteger(value.cooldownRemainingMs),
    recoveryEligibleInMs: normalizeNonNegativeInteger(value.recoveryEligibleInMs),
    publishGeneration: normalizeNonNegativeInteger(value.publishGeneration),
    cumulativeReconnectCount: normalizeNonNegativeInteger(value.cumulativeReconnectCount),
    lastDecisionAt: normalizeNonNegativeInteger(value.lastDecisionAt),
    lastDecisionReason,
    initialVideoBitrateKbps: normalizeNonNegativeInteger(value.initialVideoBitrateKbps),
    requestedVideoBitrateKbps: normalizeNonNegativeInteger(value.requestedVideoBitrateKbps),
    appliedVideoBitrateKbps: normalizeNonNegativeInteger(value.appliedVideoBitrateKbps),
    minimumAppliedVideoBitrateKbps: normalizeNonNegativeInteger(value.minimumAppliedVideoBitrateKbps),
    liveVideoBitrateUpdateCount: normalizeNonNegativeInteger(value.liveVideoBitrateUpdateCount),
    liveVideoBitrateUpdateFailureCount: normalizeNonNegativeInteger(value.liveVideoBitrateUpdateFailureCount),
    lastVideoBitrateUpdateAt: normalizeNonNegativeInteger(value.lastVideoBitrateUpdateAt),
    sentVideoFrames: normalizeNonNegativeInteger(value.sentVideoFrames),
    sentAudioFrames: normalizeNonNegativeInteger(value.sentAudioFrames),
    droppedVideoFrames: normalizeNonNegativeInteger(value.droppedVideoFrames),
    droppedAudioFrames: normalizeNonNegativeInteger(value.droppedAudioFrames),
    bytesWritten: normalizeNonNegativeInteger(value.bytesWritten),
    videoFrameIntervalSampleCount: normalizeNonNegativeInteger(value.videoFrameIntervalSampleCount),
    videoFrameIntervalAverageMs: normalizeNonNegativeNumber(value.videoFrameIntervalAverageMs),
    videoFrameIntervalMaxMs: normalizeNonNegativeNumber(value.videoFrameIntervalMaxMs),
    videoFrameIntervalJitterMs: normalizeNonNegativeNumber(value.videoFrameIntervalJitterMs),
    encodedBytes: normalizeNonNegativeInteger(value.encodedBytes),
    micEffectsEnabled: value.micEffectsEnabled === true,
    micEffectsPresetId: normalizeSafeSummaryString(value.micEffectsPresetId, "clean"),
    micEffectsVoicePitchEngineRequested: normalizeNativeVoicePitchEngineTelemetry(
      value.micEffectsVoicePitchEngineRequested
    ),
    micEffectsVoicePitchEngineActive: normalizeNativeVoicePitchEngineTelemetry(
      value.micEffectsVoicePitchEngineActive
    ),
    micEffectsVoicePitchEngineFallbackReason: normalizeVoicePitchEngineFallbackReason(
      value.micEffectsVoicePitchEngineFallbackReason
    ),
    micEffectsVoicePitchEngineFailureCount: normalizeVoicePitchEngineFailureCount(
      value.micEffectsVoicePitchEngineFailureCount
    ),
    monitorEnabled: value.monitorEnabled === true,
    monitorRunning: value.monitorRunning === true,
    monitorRoute: normalizeSafeSummaryString(value.monitorRoute, "unknown"),
    monitorOutputName: normalizeSafeSummaryString(value.monitorOutputName, "Unknown"),
    monitorHeadphonesConnected: value.monitorHeadphonesConnected === true,
    monitorWrittenFrames: normalizeNonNegativeInteger(value.monitorWrittenFrames),
    monitorDroppedFrames: normalizeNonNegativeInteger(value.monitorDroppedFrames),
    monitorWrittenBuffers: normalizeNonNegativeInteger(value.monitorWrittenBuffers),
    monitorDroppedBuffers: normalizeNonNegativeInteger(value.monitorDroppedBuffers),
    monitorEstimatedLatencyMs: normalizeNonNegativeInteger(value.monitorEstimatedLatencyMs),
    monitorLatencySource: normalizeSafeSummaryString(value.monitorLatencySource, ""),
    monitorLifecycleEventCount: normalizeNonNegativeInteger(value.monitorLifecycleEventCount),
    monitorRouteChangeCount: normalizeNonNegativeInteger(value.monitorRouteChangeCount),
    monitorInterruptionCount: normalizeNonNegativeInteger(value.monitorInterruptionCount),
    monitorRecoveryCount: normalizeNonNegativeInteger(value.monitorRecoveryCount),
    monitorRecoveryFailureCount: normalizeNonNegativeInteger(value.monitorRecoveryFailureCount),
    monitorLastRecoveryReason: normalizeSafeSummaryString(value.monitorLastRecoveryReason, ""),
    monitorLastRecoveryAt: normalizeNonNegativeInteger(value.monitorLastRecoveryAt),
    monitorSuspended: value.monitorSuspended === true,
    micRmsLevel: normalizeAudioMeterLevel(value.micRmsLevel),
    micPeakLevel: normalizeAudioMeterLevel(value.micPeakLevel),
    micSampleCount: normalizeNonNegativeInteger(value.micSampleCount),
    micClippedSampleCount: normalizeNonNegativeInteger(value.micClippedSampleCount),
    micLevelUpdatedAt: normalizeNonNegativeInteger(value.micLevelUpdatedAt),
    appAudioRmsLevel: normalizeAudioMeterLevel(value.appAudioRmsLevel),
    appAudioPeakLevel: normalizeAudioMeterLevel(value.appAudioPeakLevel),
    appAudioSampleCount: normalizeNonNegativeInteger(value.appAudioSampleCount),
    appAudioClippedSampleCount: normalizeNonNegativeInteger(value.appAudioClippedSampleCount),
    appAudioLevelUpdatedAt: normalizeNonNegativeInteger(value.appAudioLevelUpdatedAt),
    mixedAudioRmsLevel: normalizeAudioMeterLevel(value.mixedAudioRmsLevel),
    mixedAudioPeakLevel: normalizeAudioMeterLevel(value.mixedAudioPeakLevel),
    mixedAudioSampleCount: normalizeNonNegativeInteger(value.mixedAudioSampleCount),
    mixedAudioClippedSampleCount: normalizeNonNegativeInteger(value.mixedAudioClippedSampleCount),
    mixedAudioLevelUpdatedAt: normalizeNonNegativeInteger(value.mixedAudioLevelUpdatedAt),
    micCaptureStatus: normalizeSafeSummaryString(value.micCaptureStatus, "unavailable"),
    micCaptureBackend: normalizeSafeSummaryString(value.micCaptureBackend, "none"),
    micCaptureSampleRate: normalizeNonNegativeInteger(value.micCaptureSampleRate),
    micCaptureFallbackFrames: normalizeNonNegativeInteger(value.micCaptureFallbackFrames),
    micCaptureLifecycleEventCount: normalizeNonNegativeInteger(value.micCaptureLifecycleEventCount),
    micCaptureRouteChangeCount: normalizeNonNegativeInteger(value.micCaptureRouteChangeCount),
    micCaptureInterruptionCount: normalizeNonNegativeInteger(value.micCaptureInterruptionCount),
    micCaptureRecoveryCount: normalizeNonNegativeInteger(value.micCaptureRecoveryCount),
    micCaptureRecoveryFailureCount: normalizeNonNegativeInteger(value.micCaptureRecoveryFailureCount),
    micCaptureUnrecoveredEventCount: normalizeNonNegativeInteger(value.micCaptureUnrecoveredEventCount),
    micCaptureLastRecoveryReason: normalizeSafeSummaryString(value.micCaptureLastRecoveryReason, ""),
    micCaptureLastRecoveryAt: normalizeNonNegativeInteger(value.micCaptureLastRecoveryAt),
    micCaptureSuspended: value.micCaptureSuspended === true,
    playbackCaptureStatus: normalizeSafeSummaryString(value.playbackCaptureStatus, "unavailable"),
    playbackCaptureBackend: normalizeSafeSummaryString(value.playbackCaptureBackend, "none"),
    playbackCaptureSampleRate: normalizeNonNegativeInteger(value.playbackCaptureSampleRate),
    playbackCapturedFrames: normalizeNonNegativeInteger(value.playbackCapturedFrames),
    playbackDroppedFrames: normalizeNonNegativeInteger(value.playbackDroppedFrames),
    playbackUnderrunFrames: normalizeNonNegativeInteger(value.playbackUnderrunFrames),
    playbackBufferedFrames: normalizeNonNegativeInteger(value.playbackBufferedFrames),
    playbackCaptureTelemetryComplete: value.playbackCaptureTelemetryComplete === true,
    playbackCaptureLifecycleEventCount: normalizeNonNegativeInteger(value.playbackCaptureLifecycleEventCount),
    playbackCaptureRouteChangeCount: normalizeNonNegativeInteger(value.playbackCaptureRouteChangeCount),
    playbackCaptureInterruptionCount: normalizeNonNegativeInteger(value.playbackCaptureInterruptionCount),
    playbackCaptureRecoveryCount: normalizeNonNegativeInteger(value.playbackCaptureRecoveryCount),
    playbackCaptureRecoveryFailureCount: normalizeNonNegativeInteger(value.playbackCaptureRecoveryFailureCount),
    playbackCaptureUnrecoveredEventCount: normalizeNonNegativeInteger(
      value.playbackCaptureUnrecoveredEventCount
    ),
    playbackCaptureLastRecoveryReason: normalizeSafeSummaryString(value.playbackCaptureLastRecoveryReason, ""),
    playbackCaptureLastRecoveryAt: normalizeNonNegativeInteger(value.playbackCaptureLastRecoveryAt),
    playbackCaptureSuspended: value.playbackCaptureSuspended === true,
    continuityStatus,
    videoStalled: value.videoStalled === true,
    audioStalled: value.audioStalled === true,
    videoLastAdvancedAt: normalizeNonNegativeInteger(value.videoLastAdvancedAt),
    audioLastAdvancedAt: normalizeNonNegativeInteger(value.audioLastAdvancedAt),
    videoStallDurationMs: normalizeNonNegativeInteger(value.videoStallDurationMs),
    audioStallDurationMs: normalizeNonNegativeInteger(value.audioStallDurationMs),
    videoStallCount: persistedVideoStallCount,
    audioStallCount: persistedAudioStallCount,
    maxVideoStallDurationMs: persistedMaxVideoStallDurationMs,
    maxAudioStallDurationMs: persistedMaxAudioStallDurationMs,
    stallThresholdMs: Math.max(1_000, normalizeNonNegativeInteger(value.stallThresholdMs) || 5_000),
    avSyncStatus:
      value.avSyncStatus === "warming-up" ||
      value.avSyncStatus === "in-sync" ||
      value.avSyncStatus === "video-leading" ||
      value.avSyncStatus === "audio-leading"
        ? value.avSyncStatus
        : "unknown",
    avSyncLatestVideoTimestampMs: normalizeNonNegativeInteger(value.avSyncLatestVideoTimestampMs),
    avSyncLatestAudioTimestampMs: normalizeNonNegativeInteger(value.avSyncLatestAudioTimestampMs),
    avSyncSkewMs: normalizeInteger(value.avSyncSkewMs),
    avSyncMaxAbsSkewMs: normalizeNonNegativeInteger(value.avSyncMaxAbsSkewMs),
    avSyncSampleCount: normalizeNonNegativeInteger(value.avSyncSampleCount),
    avSyncOutOfSyncSampleCount: normalizeNonNegativeInteger(value.avSyncOutOfSyncSampleCount),
    avSyncIncidentCount: normalizeNonNegativeInteger(value.avSyncIncidentCount),
    avSyncCriticalIncidentCount: normalizeNonNegativeInteger(value.avSyncCriticalIncidentCount),
    avSyncConsecutiveOutOfSyncSamples: normalizeNonNegativeInteger(value.avSyncConsecutiveOutOfSyncSamples),
    avSyncMaxConsecutiveOutOfSyncSamples: normalizeNonNegativeInteger(value.avSyncMaxConsecutiveOutOfSyncSamples),
    avSyncWarningThresholdMs,
    avSyncCriticalThresholdMs: Math.max(
      avSyncWarningThresholdMs,
      normalizeNonNegativeInteger(value.avSyncCriticalThresholdMs) || 500
    ),
    avSyncCritical: value.avSyncCritical === true,
    issueCount: Math.max(
      normalizeNonNegativeInteger(value.issueCount),
      incompleteNativeEncoderProbe ? 1 : 0,
      completePersistedContinuityEvidence ? 0 : 1,
      networkIssueCount,
      transitionDowngraded ? 1 : 0,
      persistedVrmTelemetryIssueCount
    ),
    summary:
      typeof value.summary === "string"
        ? normalizeSafeSummaryString(value.summary, "")
        : controlOwner === "native"
          ? `Native runtime ${normalizedStatus} on ${platform}. Native-owned bitrate controller ${controllerState}: baseline ${baselineTargetKbps} kbps, effective ${effectiveTargetKbps} kbps, floor ${floorTargetKbps} kbps, pending ${pendingTargetKbps} kbps; ${automaticReductionCount} automatic reductions / ${automaticRestorationCount} restorations.${lastDecisionReason ? ` Last decision: ${lastDecisionReason}.` : ""}${encoderProbeMeasuredSummary}`
          : `Native runtime ${normalizedStatus} on ${platform}.${encoderProbeMeasuredSummary}`,
    recommendation:
      typeof value.recommendation === "string"
        ? normalizeSafeSummaryString(value.recommendation, "")
        : controlOwner === "native"
          ? "Review native-owned bitrate controller evidence before public launch."
          : "Review native runtime evidence before public launch."
  };
};

const normalizeHealthSummary = (value: unknown): StreamHealthHistorySummary | null => {
  if (!isRecord(value)) {
    return null;
  }

  const stability = normalizeStability(value.stability);
  if (!stability) {
    return null;
  }

  return {
    sampleCount: normalizeNonNegativeInteger(value.sampleCount),
    durationSeconds: normalizeNonNegativeNumber(value.durationSeconds),
    averageBitrateKbps: normalizeNonNegativeInteger(value.averageBitrateKbps),
    minimumBitrateKbps: normalizeNonNegativeInteger(value.minimumBitrateKbps),
    maximumBitrateKbps: normalizeNonNegativeInteger(value.maximumBitrateKbps),
    averageFps: normalizeNonNegativeNumber(value.averageFps),
    minimumFps: normalizeNonNegativeNumber(value.minimumFps),
    droppedFrameIncrease: normalizeNonNegativeInteger(value.droppedFrameIncrease),
    observedDroppedFrames: normalizeNonNegativeInteger(value.observedDroppedFrames),
    observedReconnectAttempts: normalizeNonNegativeInteger(value.observedReconnectAttempts),
    stability,
    summary:
      typeof value.summary === "string"
        ? normalizeSafeSummaryString(value.summary, "")
        : "No stream health history captured yet."
  };
};

const normalizeEndReason = (value: unknown): StreamSessionEndReason | null =>
  value === "stopped" || value === "failed" ? value : null;

const normalizeOutcome = (value: unknown): StreamSessionOutcome | null =>
  value === "clean" || value === "warn" || value === "fail" ? value : null;

const normalizeNativeRuntimeStatus = (value: unknown): StreamSessionNativeRuntimeStatus | null =>
  value === "pass" || value === "warn" || value === "fail" ? value : null;

const normalizeCompositionStatus = (
  value: unknown
): NativeRuntimeTelemetry["composition"]["status"] | null =>
  value === "unknown" || value === "screen-only" || value === "applied" || value === "pending" || value === "failed"
    ? value
    : null;

const normalizePersistedContinuityStatus = (value: unknown): NativeRuntimeContinuityStatus =>
  value === "inactive" ||
  value === "warming-up" ||
  value === "healthy" ||
  value === "video-stalled" ||
  value === "audio-stalled" ||
  value === "both-stalled"
    ? value
    : "unknown";

const normalizeTransitionStatus = (
  value: unknown
): NonNullable<NativeRuntimeTelemetry["composition"]["transitionStatus"]> =>
  value === "running" || value === "completed" || value === "cut" || value === "downgraded"
    ? value
    : "idle";

const normalizeVrmRendererStatus = (
  value: unknown,
  sourceCount: number
): NonNullable<NativeRuntimeTelemetry["composition"]["vrmRendererStatus"]> =>
  value === "not-required" || value === "unavailable" || value === "loading" || value === "ready" || value === "failed"
    ? value
    : sourceCount > 0
      ? "unavailable"
      : "not-required";

const normalizeLive2DRendererStatus = (
  value: unknown,
  sourceCount: number
): NonNullable<NativeRuntimeTelemetry["composition"]["live2dRendererStatus"]> =>
  value === "not-required" ||
  value === "unavailable" ||
  value === "sdk-bound-renderer-missing" ||
  value === "loading" ||
  value === "ready" ||
  value === "failed"
    ? value
    : sourceCount > 0
      ? "unavailable"
      : "not-required";

const normalizeLive2DSdkMode = (value: unknown): "none" | "development" | "release" =>
  value === "development" || value === "release" ? value : "none";

const normalizeStability = (value: unknown): StreamHealthHistorySummary["stability"] | null =>
  value === "unknown" || value === "stable" || value === "watch" || value === "unstable" ? value : null;

const normalizeNonNegativeInteger = (value: unknown): number =>
  Math.max(0, Math.round(typeof value === "number" && Number.isFinite(value) ? value : 0));

const isNonNegativeEvidenceInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const normalizeLive2DZeroProofCount = (value: unknown, sourceCount: number): number | undefined =>
  isNonNegativeEvidenceInteger(value) ? value : sourceCount > 0 ? undefined : 0;

const isUnitIntervalEvidenceNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;

const isPercentEvidenceInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 100;

const normalizeNonNegativeEvidenceInteger = (value: unknown): number =>
  isNonNegativeEvidenceInteger(value) ? value : 0;

const isNonNegativePersistedContinuityInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const normalizePersistedContinuityInteger = (value: unknown): number =>
  isNonNegativePersistedContinuityInteger(value) ? value : 0;

const persistedContinuityCounterFields = [
  "videoStallCount",
  "audioStallCount",
  "maxVideoStallDurationMs",
  "maxAudioStallDurationMs"
] as const;

const hasCompletePersistedContinuityEvidence = (
  value: Record<string, unknown>,
  continuityStatus: NativeRuntimeContinuityStatus
): boolean =>
  continuityStatus !== "unknown" &&
  Object.prototype.hasOwnProperty.call(value, "continuityStatus") &&
  persistedContinuityCounterFields.every(
    (field) =>
      Object.prototype.hasOwnProperty.call(value, field) &&
      isNonNegativePersistedContinuityInteger(value[field])
  );

const normalizeEncoderProbeVideoMeasuredFps = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(240, Math.max(0, value)) : 0;

const normalizeNativeRuntimeEncoderProbeStatus = (value: unknown): StreamSessionNativeRuntimeEncoderProbeStatus =>
  value === "pass" || value === "warn" || value === "fail" || value === "unknown" ? value : "missing";

const hasCompleteNativeEncoderProbe = ({
  platform,
  status,
  activeEncoderInstancesVerified,
  videoEncodedOutputCount,
  audioEncodedOutputCount,
  videoBackend,
  audioBackend,
  videoConfigured,
  audioConfigured,
  videoWidth,
  videoHeight,
  videoFps
}: {
  platform: "ios" | "android";
  status: StreamSessionNativeRuntimeEncoderProbeStatus;
  activeEncoderInstancesVerified: boolean;
  videoEncodedOutputCount: number;
  audioEncodedOutputCount: number;
  videoBackend: string;
  audioBackend: string;
  videoConfigured: boolean;
  audioConfigured: boolean;
  videoWidth: number;
  videoHeight: number;
  videoFps: number;
}): boolean =>
  status === "pass" &&
  isProductionNativeVideoEncoderBackend(platform, videoBackend) &&
  isProductionNativeAudioEncoderBackend(platform, audioBackend) &&
  activeEncoderInstancesVerified &&
  videoEncodedOutputCount > 0 &&
  audioEncodedOutputCount > 0 &&
  videoConfigured &&
  audioConfigured &&
  videoWidth > 0 &&
  videoHeight > 0 &&
  videoFps > 0;

const normalizeInteger = (value: unknown): number =>
  Math.round(typeof value === "number" && Number.isFinite(value) ? value : 0);

const normalizeNonNegativeNumber = (value: unknown): number =>
  Math.max(0, typeof value === "number" && Number.isFinite(value) ? value : 0);

const normalizeAudioMeterLevel = (value: unknown): number =>
  clamp01(typeof value === "number" ? value : 0);

const normalizeSafeSummaryString = (value: unknown, fallback: string): string =>
  typeof value === "string" && value.trim() ? redactSecretsFromText(value) : fallback;

const normalizeBoundedSafeSummaryString = (value: unknown, fallback: string, maxLength: number): string =>
  normalizeSafeSummaryString(value, fallback).slice(0, Math.max(0, maxLength));

const normalizeStringArray = (value: unknown): string[] =>
  Array.isArray(value)
    ? value
        .filter((item): item is string => typeof item === "string")
        .map((item) => normalizeSafeSummaryString(item, ""))
    : [];

const normalizeDateString = (value: unknown): string | null => {
  if (typeof value !== "string") {
    return null;
  }
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
};

const clamp01 = (value: number): number => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));

const roundLevel = (value: number): number => Math.round(clamp01(value) * 1000) / 1000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
