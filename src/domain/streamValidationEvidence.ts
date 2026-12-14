import {
  normalizeNativeVoicePitchEngineTelemetry,
  type NativeVoicePitchEngineTelemetry
} from "./voicePitchEngine";
import type { StreamDiagnostics } from "./streamDiagnostics";
import type { AudioOutputRouteKind, AudioRouteMonitorStatus } from "./audioRoute";
import { hasSufficientEffectiveEncoderFpsEvidence } from "./effectiveEncoderOutput";
import { hasLive2DReleaseProof } from "./live2dRendererEvidence";
import {
  assessPlatformPublishingFreshness,
  isPlatformPublishingFreshEnoughForRelease,
  platformPublishingDashboardMaxAgeMinutes,
  resolvePlatformPublishingFreshnessPlatform,
  type PlatformPublishingFreshness,
  type PlatformPublishingFreshnessStatus
} from "./platformPublishingFreshness";
import {
  createNativeRuntimeSessionSummary,
  normalizeNativeRuntimeSessionSummary,
  type StreamSessionNativeRuntimeSummary
} from "./streamSessionSummary";
import type { StreamHealthHistoryStability, StreamHealthHistorySummary } from "./streamHealthHistory";
import {
  minimumValidationMonitorDurationSeconds,
  minimumValidationMonitorSampleCount
} from "./streamValidationThresholds";
import {
  assessAndroidPlaybackCapture,
  isProductionNativeAudioEncoderBackend,
  isProductionNativeVideoEncoderBackend,
  isProductionVrmRendererBackend,
  type NativeRuntimeNetwork
} from "./nativeRuntime";
import {
  broadcastMicActivityFreshnessMs,
  createBroadcastMicActivityProof,
  isBroadcastMicActivityProofPass,
  type BroadcastMicActivityProof,
  type BroadcastMicActivityProofStatus
} from "./streamMicActivityProof";

export type StreamValidationDevicePlatform = "ios" | "android";
export type StreamValidationRunResult = "pass" | "warn" | "fail";
export type StreamValidationFeatureStatus = "pass" | "warn" | "fail" | "pending";

const nativeRuntimeEvidenceMaxAgeMs = 30 * 60 * 1_000;
const nativeRuntimeEvidenceFutureSkewMs = 60 * 1_000;

export interface StreamValidationFaceTrackingSummary {
  status: StreamDiagnostics["faceTracking"]["status"];
  enabled: boolean;
  inputMode: StreamDiagnostics["faceTracking"]["inputMode"];
  rigMode: StreamDiagnostics["faceTracking"]["rigMode"];
  runtimeStatus: StreamDiagnostics["faceTracking"]["runtimeStatus"];
  runtimeAgeMs: number | null;
  runtimeFresh: boolean;
  faceLandmarkConfidence: number;
  faceLandmarkReady: boolean;
  landmarkMotionScale: number;
  faceControlScale: number;
  visibleAvatarCount: number;
  preparedPngTuberCount: number;
  visibleVrmCount: number;
  nativeVrmRendererReady: boolean;
  activeMotionCount: number;
  rigIssueCount: number;
  rigIssueSummary: string;
  rigQualityScore: number;
  rigQualityGrade: StreamDiagnostics["faceTracking"]["rigQualityGrade"];
  rigPartSeparationScore: number;
  rigDepthContinuityScore: number;
  rigSemanticSegmentScore: number;
  rigEyeMouthSegmentScore: number;
  rigHorizontalAnchorScore: number;
  rigHighFidelityScore: number;
  rigHighFidelityGrade: StreamDiagnostics["faceTracking"]["rigQualityGrade"];
  summary: string;
  recommendation: string;
}

export interface StreamValidationAudioSummary {
  status: StreamValidationFeatureStatus;
  micExpected: boolean;
  micActivityStatus: BroadcastMicActivityProofStatus;
  micActivitySource: BroadcastMicActivityProof["activitySource"];
  micActivityObservationCount: number;
  micActivityPeakLevel: number;
  micActivityActivePercent: number;
  micActivitySessionId: string | null;
  micActivityObservedAt: string | null;
  micActivitySessionStartedAt: string | null;
  micActivitySessionEndedAt: string | null;
  micActivityFreshAtEnd: boolean;
  micEffectsEnabled: boolean;
  presetId: string;
  micEffectsSettingsSource: "native-applied" | "profile-requested";
  micEffectsSettingsMatchProfile: boolean;
  inputGainDb: number;
  noiseGateDb: number;
  compression: number;
  compressorAdvancedEnabled: boolean;
  compressorThresholdDb: number;
  compressorRatio: number;
  compressorKneeDb: number;
  compressorAttackMs: number;
  compressorReleaseMs: number;
  compressorMakeupGainDb: number;
  eqLowDb: number;
  eqMidDb: number;
  eqHighDb: number;
  voicePitchSemitones: number;
  reverbMix: number;
  duckingEnabled: boolean;
  duckingThresholdDb: number;
  duckingAttenuationDb: number;
  duckingAttackMs: number;
  duckingHoldMs: number;
  duckingReleaseMs: number;
  duckingSupported: boolean;
  duckingActive: boolean;
  duckedFrames: number;
  duckingCurrentGain: number;
  maximumDuckingReductionDb: number;
  duckingBackend: string;
  monitorEnabled: boolean;
  monitorVolume: number;
  monitorHeadphonesOnly: boolean;
  monitorRouteStatus: AudioRouteMonitorStatus;
  outputRoute: AudioOutputRouteKind;
  outputName: string;
  headphonesConnected: boolean;
  routeCheckedAt: string | null;
  routeStale: boolean;
  nativeMonitorReported: boolean;
  nativeMonitorRunning: boolean;
  nativeMonitorRoute: string;
  nativeMonitorOutputName: string;
  nativeMonitorRouteMatchesOutput: boolean;
  nativeMonitorHeadphonesConnected: boolean;
  nativeMonitorWrittenFrames: number;
  nativeMonitorDroppedFrames: number;
  nativeMonitorWrittenBuffers: number;
  nativeMonitorDroppedBuffers: number;
  monitorRecoveryCount?: number;
  monitorRecoveryFailureCount?: number;
  monitorLastRecoveryReason?: string;
  monitorSuspended?: boolean;
  monitorLatencyMs: number | null;
  monitorLatencyBudgetMs: number;
  monitorLatencyStatus: StreamValidationFeatureStatus;
  monitorLatencySource: string;
  bluetoothRoute: boolean;
  bluetoothTuningReviewed: boolean;
  monitorTuningNote: string;
  levelSource: "native-pcm" | "simulated" | "none";
  levelSampleCount: number;
  averageLevel: number;
  peakLevel: number;
  activeLevelPercent: number;
  clippedLevelCount: number;
  summary: string;
  recommendation: string;
}

export interface StreamValidationChatReadoutSummary {
  status: StreamValidationFeatureStatus;
  platformChatEnabled: boolean;
  readerEnabled: boolean;
  connectionPhase: string;
  connectionLabel: string;
  connectionMessage: string;
  spokenMessageCount: number;
  speechFailureCount: number;
  summary: string;
  recommendation: string;
}

export interface StreamValidationQualityAutomationSummary {
  status: StreamValidationFeatureStatus;
  eventCount: number;
  liveUpdateCount: number;
  nextTargetCount: number;
  failureCount: number;
  summary: string;
  recommendation: string;
}

export interface StreamValidationMonitorHoldSummary {
  status: StreamValidationFeatureStatus;
  sampleCount: number;
  durationSeconds: number;
  stability: StreamHealthHistoryStability;
  averageBitrateKbps: number;
  minimumBitrateKbps: number;
  averageFps: number;
  minimumFps: number;
  droppedFrameIncrease: number;
  observedReconnectAttempts: number;
  summary: string;
  recommendation: string;
}

export interface StreamValidationRun {
  id: string;
  fingerprint: string;
  createdAt: string;
  devicePlatform: StreamValidationDevicePlatform;
  androidPublisherMode: StreamDiagnostics["target"]["androidPublisherMode"] | null;
  deviceName: string;
  osVersion: string;
  physicalDevice: boolean;
  physicalDeviceStatus: StreamValidationFeatureStatus;
  physicalDeviceSummary: string;
  physicalDeviceRecommendation: string;
  appBuild: string;
  networkProfile: string;
  sceneFingerprint: string;
  targetPlatform: string;
  transport: string;
  requestedVideoWidth: number;
  requestedVideoHeight: number;
  requestedVideoFps: number;
  result: StreamValidationRunResult;
  diagnosticStatus: StreamDiagnostics["status"];
  checklistStatus: StreamDiagnostics["validation"]["status"];
  sessionOutcome: NonNullable<StreamDiagnostics["session"]["lastSummary"]>["outcome"] | null;
  healthSampleCount: number;
  completedSessionCount: number;
  nativeRuntimeSessionId: string | null;
  nativeRuntimeSessionStartedAt: string | null;
  nativeRuntimeSessionEndedAt: string | null;
  nativeRuntime: StreamSessionNativeRuntimeSummary | null;
  monitorHold: StreamValidationMonitorHoldSummary | null;
  faceTracking: StreamValidationFaceTrackingSummary | null;
  audio: StreamValidationAudioSummary | null;
  chatReadout: StreamValidationChatReadoutSummary | null;
  qualityAutomation: StreamValidationQualityAutomationSummary | null;
  platformPublishing: StreamDiagnostics["platformPublishing"] | null;
  platformPublishingFreshness: PlatformPublishingFreshness | null;
  validationItemStatuses: Array<{
    id: string;
    status: StreamDiagnostics["validation"]["items"][number]["status"];
  }>;
  summary: string;
  recommendation: string;
}

export interface StreamValidationRunInput {
  diagnostics: StreamDiagnostics;
  devicePlatform: StreamValidationDevicePlatform;
  deviceName?: string;
  osVersion?: string;
  appBuild?: string;
  networkProfile?: string;
  audioMonitorTuning?: StreamValidationAudioMonitorTuningInput;
  result?: StreamValidationRunResult;
  now?: Date;
  secrets?: string[];
}

export interface StreamValidationAudioMonitorTuningInput {
  measuredLatencyMs?: number | null;
  note?: string;
}

export const invalidMonitorLatencyMessage = "Monitor latency must be a positive whole number in milliseconds.";

const isPositiveMonitorLatency = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

export const parseMonitorLatencyInput = (value: string): { value: number | null; invalid: boolean } => {
  const clean = value.trim();
  if (!clean) return { value: null, invalid: false };
  const parsed = Number(clean);
  return /^\d+$/.test(clean) && isPositiveMonitorLatency(parsed)
    ? { value: parsed, invalid: false }
    : { value: null, invalid: true };
};

export interface StreamValidationEvidenceRunManifestItem {
  id: string;
  fingerprint: string;
  createdAt: string;
  ageDays: number;
  fresh: boolean;
  matchesScope: boolean;
  eligible: boolean;
  devicePlatform: StreamValidationDevicePlatform;
  androidPublisherMode: StreamValidationRun["androidPublisherMode"];
  deviceName: string;
  osVersion: string;
  physicalDevice: boolean;
  physicalDeviceStatus: StreamValidationFeatureStatus;
  appBuild: string;
  networkProfile: string;
  sceneFingerprint: string;
  targetPlatform: string;
  transport: string;
  requestedVideoWidth: number;
  requestedVideoHeight: number;
  requestedVideoFps: number;
  result: StreamValidationRunResult;
  nativeRuntimePlatform: StreamSessionNativeRuntimeSummary["platform"] | null;
  nativeRuntimeSessionId: string | null;
  nativeRuntimeVoicePitchEngineActive?: NativeVoicePitchEngineTelemetry;
  nativeRuntimeSessionStartedAt: string | null;
  nativeRuntimeSessionEndedAt: string | null;
  nativeRuntimeStatus: StreamSessionNativeRuntimeSummary["status"] | null;
  nativeRuntimePublisherState: string | null;
  nativeRuntimePublisherPublishGeneration: number;
  nativeRuntimeCurrentPublishVideoFrames: number;
  nativeRuntimeCurrentPublishAudioFrames: number;
  nativeRuntimeNetworkReported: boolean;
  nativeRuntimeNetworkStatus: NativeRuntimeNetwork["status"] | null;
  nativeRuntimeNetworkTransport: NativeRuntimeNetwork["transport"] | null;
  nativeRuntimeNetworkConstrained: boolean;
  nativeRuntimeNetworkMetered: boolean;
  nativeRuntimeNetworkExpensive: boolean;
  nativeRuntimeNetworkDownstreamKbps: number;
  nativeRuntimeNetworkUpstreamKbps: number;
  nativeRuntimeNetworkChangeCount: number;
  nativeRuntimeNetworkChangedAt: number;
  nativeRuntimeNetworkSampledAt: number;
  nativeRuntimeContinuityStatus: StreamSessionNativeRuntimeSummary["continuityStatus"] | null;
  nativeRuntimeVideoStallCount: number;
  nativeRuntimeAudioStallCount: number;
  nativeRuntimeMaxVideoStallDurationMs: number;
  nativeRuntimeMaxAudioStallDurationMs: number;
  nativeRuntimeAvSyncStatus: StreamSessionNativeRuntimeSummary["avSyncStatus"] | null;
  nativeRuntimeAvSyncSkewMs: number;
  nativeRuntimeAvSyncMaxAbsSkewMs: number;
  nativeRuntimeAvSyncSampleCount: number;
  nativeRuntimeAvSyncOutOfSyncSampleCount: number;
  nativeRuntimeAvSyncIncidentCount: number;
  nativeRuntimeAvSyncCriticalIncidentCount: number;
  nativeRuntimeAvSyncMaxConsecutiveOutOfSyncSamples: number;
  nativeRuntimeVideoEncoderBackend: string | null;
  nativeRuntimeAudioEncoderBackend: string | null;
  nativeRuntimeEncoderProbeStatus: string | null;
  nativeRuntimeEncoderProbeActiveEncoderInstancesVerified: boolean;
  nativeRuntimeEncoderProbeVideoEncodedOutputCount: number;
  nativeRuntimeEncoderProbeAudioEncodedOutputCount: number;
  nativeRuntimeEncoderProbeVideoBackend: string | null;
  nativeRuntimeEncoderProbeAudioBackend: string | null;
  nativeRuntimeEncoderProbeVideoConfigured: boolean;
  nativeRuntimeEncoderProbeAudioConfigured: boolean;
  nativeRuntimeEncoderProbeVideoWidth: number;
  nativeRuntimeEncoderProbeVideoHeight: number;
  nativeRuntimeEncoderProbeVideoFps: number;
  nativeRuntimeEncoderProbeVideoMeasurementReported?: boolean;
  nativeRuntimeEncoderProbeVideoMeasuredFps?: number;
  nativeRuntimeEncoderProbeVideoMeasuredFrameIntervalSampleCount?: number;
  nativeRuntimeEncoderProbeMatchesRequestedOutput: boolean;
  nativeRuntimeCongested: boolean;
  nativeRuntimeQueuedItems: number;
  nativeRuntimeCacheSize: number;
  nativeRuntimeBitrateAdaptationStatus: StreamSessionNativeRuntimeSummary["bitrateAdaptationStatus"] | null;
  nativeRuntimeControlOwner: StreamSessionNativeRuntimeSummary["controlOwner"] | null;
  nativeRuntimeControllerState: string | null;
  nativeRuntimeBaselineTargetKbps: number;
  nativeRuntimeEffectiveTargetKbps: number;
  nativeRuntimeFloorTargetKbps: number;
  nativeRuntimePendingTargetKbps: number;
  nativeRuntimeAutomaticReductionCount: number;
  nativeRuntimeAutomaticRestorationCount: number;
  nativeRuntimePressureSampleCount: number;
  nativeRuntimeHealthySampleCount: number;
  nativeRuntimeCooldownRemainingMs: number;
  nativeRuntimeRecoveryEligibleInMs: number;
  nativeRuntimePublishGeneration: number;
  nativeRuntimeCumulativeReconnectCount: number;
  nativeRuntimeLastDecisionAt: string;
  nativeRuntimeLastDecisionReason: string;
  nativeRuntimeInitialVideoBitrateKbps: number;
  nativeRuntimeRequestedVideoBitrateKbps: number;
  nativeRuntimeAppliedVideoBitrateKbps: number;
  nativeRuntimeMinimumAppliedVideoBitrateKbps: number;
  nativeRuntimeLiveVideoBitrateUpdateCount: number;
  nativeRuntimeLiveVideoBitrateUpdateFailureCount: number;
  nativeRuntimeLastVideoBitrateUpdateAt: string;
  nativeRuntimeDroppedVideoFrames: number;
  nativeRuntimeDroppedAudioFrames: number;
  nativeRuntimeCompositionStatus: StreamSessionNativeRuntimeSummary["compositionStatus"] | null;
  nativeRuntimeCompositionAppliedCount: number;
  nativeRuntimeCompositionAppliedKinds: string[];
  nativeRuntimeCompositionSkippedCount: number;
  nativeRuntimeCompositionSkippedKinds: string[];
  nativeRuntimeSentVideoFrames: number;
  nativeRuntimeSentAudioFrames: number;
  nativeRuntimeBytesWritten: number;
  nativeRuntimeMicCaptureStatus?: string | null;
  nativeRuntimeMicCaptureBackend?: string | null;
  nativeRuntimeMicCaptureSampleRate?: number;
  nativeRuntimeMicCaptureFallbackFrames?: number;
  nativeRuntimeMicCaptureLifecycleEventCount?: number;
  nativeRuntimeMicCaptureRouteChangeCount?: number;
  nativeRuntimeMicCaptureInterruptionCount?: number;
  nativeRuntimeMicCaptureRecoveryCount?: number;
  nativeRuntimeMicCaptureRecoveryFailureCount?: number;
  nativeRuntimeMicCaptureUnrecoveredEventCount?: number;
  nativeRuntimeMicCaptureLastRecoveryReason?: string;
  nativeRuntimeMicCaptureLastRecoveryAt?: number;
  nativeRuntimeMicCaptureSuspended?: boolean;
  nativeRuntimePlaybackCaptureStatus: string | null;
  nativeRuntimePlaybackCaptureBackend: string | null;
  nativeRuntimePlaybackCaptureSampleRate: number;
  nativeRuntimePlaybackCapturedFrames: number;
  nativeRuntimePlaybackDroppedFrames: number;
  nativeRuntimePlaybackUnderrunFrames: number;
  nativeRuntimePlaybackBufferedFrames: number;
  nativeRuntimePlaybackCaptureLifecycleEventCount?: number;
  nativeRuntimePlaybackCaptureRouteChangeCount?: number;
  nativeRuntimePlaybackCaptureInterruptionCount?: number;
  nativeRuntimePlaybackCaptureRecoveryCount?: number;
  nativeRuntimePlaybackCaptureRecoveryFailureCount?: number;
  nativeRuntimePlaybackCaptureUnrecoveredEventCount?: number;
  nativeRuntimePlaybackCaptureLastRecoveryReason?: string;
  nativeRuntimePlaybackCaptureLastRecoveryAt?: number;
  nativeRuntimePlaybackCaptureSuspended?: boolean;
  nativeRuntimeVideoFrameIntervalSampleCount: number;
  nativeRuntimeVideoFrameIntervalAverageMs: number;
  nativeRuntimeVideoFrameIntervalMaxMs: number;
  nativeRuntimeVideoFrameIntervalJitterMs: number;
  nativeRuntimeStillImageAssetCount: number;
  nativeRuntimeStillImageAssetLoadedCount: number;
  nativeRuntimeStillImageAssetMissingCount: number;
  nativeRuntimeStillImageAssetDecodedCount: number;
  nativeRuntimeStillImageAssetDecodedPixelCount: number;
  nativeRuntimeStillImageAssetCompositedCount: number;
  nativeRuntimeStillImageAssetCompositedPixelCount: number;
  nativeRuntimeCompositorBackend: string | null;
  nativeRuntimeCompositedFrameCount: number;
  nativeRuntimeDroppedFrameCount: number;
  nativeRuntimeCompositionFailureCount: number;
  nativeRuntimeLiveRenderGraphReloadCount: number;
  nativeRuntimeLiveRenderGraphRejectedUpdateCount: number;
  nativeRuntimeStillImageAssetAppGroupCount: number;
  nativeRuntimeStillImageAssetAppGroupLoadedCount: number;
  nativeRuntimeStillImageAssetAppGroupDecodedCount: number;
  nativeRuntimeStillImageAssetAppGroupDecodedPixelCount: number;
  nativeRuntimeStillImageAssetAppGroupCompositedCount: number;
  nativeRuntimeStillImageAssetAppGroupCompositedPixelCount: number;
  nativeRuntimeLive2dSourceCount: number;
  nativeRuntimeLive2dPosePayloadCount: number;
  nativeRuntimeLive2dActivePoseCount: number;
  nativeRuntimeLive2dMissingPoseCount?: number;
  nativeRuntimeLive2dRuntimeStatuses: string[];
  nativeRuntimeLive2dRendererStatus?: NonNullable<StreamSessionNativeRuntimeSummary["live2dRendererStatus"]> | null;
  nativeRuntimeLive2dRendererBackend?: string | null;
  nativeRuntimeLive2dSdkAvailable?: boolean;
  nativeRuntimeLive2dSdkCoreVersion?: number;
  nativeRuntimeLive2dSdkFingerprintVerified?: boolean;
  nativeRuntimeLive2dSdkMode?: "none" | "development" | "release";
  nativeRuntimeLive2dSdkReleaseTrustVerified?: boolean;
  nativeRuntimeLive2dModelLoadedCount?: number;
  nativeRuntimeLive2dRenderedSourceCount?: number;
  nativeRuntimeLive2dRenderMissingCount?: number;
  nativeRuntimeLive2dRenderFailureCount?: number;
  nativeRuntimeLive2dRenderAttemptCount?: number;
  nativeRuntimeLive2dRenderSuccessCount?: number;
  nativeRuntimeLive2dRenderedPixelCount?: number;
  nativeRuntimeLive2dPoseAppliedSourceCount?: number;
  nativeRuntimeVrmSourceCount: number;
  nativeRuntimeVrmPosePayloadCount: number;
  nativeRuntimeVrmActivePoseCount: number;
  nativeRuntimeVrmMissingPoseCount: number;
  nativeRuntimeVrmRendererStatus: NonNullable<StreamSessionNativeRuntimeSummary["vrmRendererStatus"]> | null;
  nativeRuntimeVrmRendererBackend: string | null;
  nativeRuntimeVrmModelLoadedCount: number;
  nativeRuntimeVrmModelVersions: string[];
  nativeRuntimeVrmHumanoidBoneCount: number;
  nativeRuntimeVrmExpressionCount: number;
  nativeRuntimeVrmMeshPrimitiveCount: number;
  nativeRuntimeVrmSkinnedMeshPrimitiveCount: number;
  nativeRuntimeVrmSkinJointCount: number;
  nativeRuntimeVrmPositionAccessorCount: number;
  nativeRuntimeVrmVertexCount: number;
  nativeRuntimeVrmIndexCount: number;
  nativeRuntimeVrmBoundsAccessorCount: number;
  nativeRuntimeVrmSkinningAttributePrimitiveCount: number;
  nativeRuntimeVrmTrianglePrimitiveCount: number;
  nativeRuntimeVrmUnsupportedPrimitiveModeCount: number;
  nativeRuntimeVrmNormalAccessorCount: number;
  nativeRuntimeVrmTexcoordAccessorCount: number;
  nativeRuntimeVrmMorphTargetCount: number;
  nativeRuntimeVrmMaterialCount: number;
  nativeRuntimeVrmTextureCount: number;
  nativeRuntimeVrmImageCount: number;
  nativeRuntimeVrmUnsupportedImageMimeCount: number;
  nativeRuntimeVrmTransparentMaterialCount: number;
  nativeRuntimeVrmPoseBoneCount: number;
  nativeRuntimeVrmPoseBoneAppliedCount: number;
  nativeRuntimeVrmPoseBoneUnsupportedCount: number;
  nativeRuntimeVrmPoseExpressionCount: number;
  nativeRuntimeVrmPoseExpressionAppliedCount: number;
  nativeRuntimeVrmPoseExpressionUnsupportedCount: number;
  nativeRuntimeVrmRenderedSourceCount: number;
  nativeRuntimeVrmRenderMissingCount: number;
  nativeRuntimeVrmRenderFailureCount: number;
  nativeRuntimeVrmRenderAttemptCount: number;
  nativeRuntimeVrmRenderSuccessCount: number;
  nativeRuntimeVrmRenderFailureAttemptCount: number;
  nativeRuntimeVrmRenderCoalescedRequestCount: number;
  nativeRuntimeVrmLastRenderDurationMs: number;
  nativeRuntimeVrmMaxRenderDurationMs: number;
  nativeRuntimeVrmLastRenderFailureCode: string;
  monitorHoldStatus: StreamValidationMonitorHoldSummary["status"] | null;
  monitorHoldSampleCount: number;
  monitorHoldDurationSeconds: number;
  monitorHoldStability: StreamValidationMonitorHoldSummary["stability"] | null;
  monitorHoldAverageBitrateKbps: number;
  monitorHoldMinimumBitrateKbps: number;
  monitorHoldAverageFps: number;
  monitorHoldMinimumFps: number;
  monitorHoldDroppedFrameIncrease: number;
  monitorHoldObservedReconnectAttempts: number;
  faceTrackingStatus: StreamValidationFaceTrackingSummary["status"] | null;
  faceTrackingRuntimeFresh: boolean | null;
  faceTrackingRuntimeAgeMs: number | null;
  faceTrackingFaceLandmarkConfidence: number;
  faceTrackingFaceLandmarkReady: boolean;
  faceTrackingLandmarkMotionScale: number;
  faceTrackingFaceControlScale: number;
  faceTrackingPreparedPngTuberCount: number;
  faceTrackingVisibleVrmCount: number;
  faceTrackingNativeVrmRendererReady: boolean;
  faceTrackingActiveMotionCount: number;
  faceTrackingRigIssueCount: number;
  faceTrackingRigQualityScore: number;
  faceTrackingRigQualityGrade: StreamValidationFaceTrackingSummary["rigQualityGrade"] | null;
  faceTrackingRigPartSeparationScore: number;
  faceTrackingRigDepthContinuityScore: number;
  faceTrackingRigSemanticSegmentScore: number;
  faceTrackingRigEyeMouthSegmentScore: number;
  faceTrackingRigHorizontalAnchorScore: number;
  faceTrackingRigHighFidelityScore: number;
  faceTrackingRigHighFidelityGrade: StreamValidationFaceTrackingSummary["rigQualityGrade"] | null;
  audioStatus: StreamValidationAudioSummary["status"] | null;
  audioMicExpected: boolean;
  audioMicActivityStatus: StreamValidationAudioSummary["micActivityStatus"] | null;
  audioMicActivitySource: StreamValidationAudioSummary["micActivitySource"] | null;
  audioMicActivityObservationCount: number;
  audioMicActivityPeakLevel: number;
  audioMicActivityActivePercent: number;
  audioMicActivitySessionId: string | null;
  audioMicActivityObservedAt: string | null;
  audioMicActivitySessionStartedAt: string | null;
  audioMicActivitySessionEndedAt: string | null;
  audioMicActivityFreshAtEnd: boolean;
  audioOutputRoute: StreamValidationAudioSummary["outputRoute"] | null;
  audioMonitorHeadphonesOnly: boolean;
  audioNativeMonitorRunning?: boolean;
  audioNativeMonitorRoute: string;
  audioNativeMonitorRouteMatchesOutput: boolean;
  audioNativeMonitorHeadphonesConnected: boolean;
  audioNativeMonitorWrittenFrames: number;
  audioNativeMonitorDroppedFrames: number;
  audioNativeMonitorWrittenBuffers: number;
  audioNativeMonitorDroppedBuffers: number;
  audioMonitorRecoveryCount?: number;
  audioMonitorRecoveryFailureCount?: number;
  audioMonitorLastRecoveryReason?: string;
  audioMonitorSuspended?: boolean;
  audioMonitorLatencyStatus: StreamValidationAudioSummary["monitorLatencyStatus"] | null;
  audioMonitorLatencyMs: number | null;
  audioMonitorLatencyBudgetMs: number;
  audioMonitorLatencySource: string;
  audioMonitorTuningNote: string;
  audioBluetoothRoute: boolean;
  audioBluetoothTuningReviewed: boolean;
  chatReadoutStatus: StreamValidationChatReadoutSummary["status"] | null;
  chatReadoutPlatformChatEnabled: boolean;
  chatReadoutReaderEnabled: boolean;
  chatReadoutConnectionPhase: string;
  chatReadoutConnectionLabel: string;
  chatReadoutConnectionMessage: string;
  chatReadoutSpokenMessageCount: number;
  chatReadoutSpeechFailureCount: number;
  qualityAutomationStatus: StreamValidationQualityAutomationSummary["status"] | null;
  qualityAutomationLiveUpdateCount: number;
  qualityAutomationNextTargetCount: number;
  qualityAutomationFailureCount: number;
  platformPublishingPlatform: StreamDiagnostics["platformPublishing"]["platform"] | null;
  platformPublishingStatus: StreamDiagnostics["platformPublishing"]["status"] | null;
  platformPublishingFreshnessStatus: PlatformPublishingFreshnessStatus | null;
  platformPublishingCheckedAt: string;
  platformPublishingFreshnessAgeMinutes: number | null;
  platformPublishingObservedAgeMinutes: number | null;
  platformPublishingYoutubeHasBroadcastId: boolean;
  platformPublishingYoutubeHasStreamId: boolean;
  platformPublishingYoutubeBroadcastStatus: string;
  platformPublishingYoutubeBoundStreamId: string;
  platformPublishingYoutubeBroadcastPrivacyStatus: string;
  platformPublishingYoutubeStreamStatus: string;
  platformPublishingYoutubeHealthStatus: string;
  platformPublishingYoutubeHealthIssueCount: number;
  platformPublishingTwitchLiveStatus: string;
  platformPublishingTwitchStartedAt: string;
  platformPublishingTwitchHasCategoryId: boolean;
  platformPublishingTwitchChannelTitle: string;
  platformPublishingTwitchChannelCategory: string;
  platformPublishingTwitchChannelCategoryId: string;
  platformPublishingTwitchChannelLanguage: string;
  platformPublishingTwitchViewerCount: number;
  summary: string;
  recommendation: string;
}

export interface StreamValidationEvidenceSummary {
  fingerprint: string;
  runManifest: StreamValidationEvidenceRunManifestItem[];
  requiredSceneFingerprint: string;
  requiredVideoWidth: number;
  requiredVideoHeight: number;
  requiredVideoFps: number;
  totalRuns: number;
  eligibleRunCount: number;
  staleRunCount: number;
  passCount: number;
  warningCount: number;
  failureCount: number;
  physicalDeviceRunCount: number;
  physicalDeviceReadyCount: number;
  physicalDeviceWarningCount: number;
  physicalDeviceFailureCount: number;
  physicalDeviceIosPass: boolean;
  physicalDeviceAndroidPass: boolean;
  androidPublisherModeAndroidPass: boolean;
  nativeRuntimeRunCount: number;
  nativeRuntimeReadyCount: number;
  nativeRuntimeWarningCount: number;
  nativeRuntimeFailureCount: number;
  nativeRuntimeIosPass: boolean;
  nativeRuntimeAndroidPass: boolean;
  monitorHoldRunCount: number;
  monitorHoldReadyCount: number;
  monitorHoldWarningCount: number;
  monitorHoldFailureCount: number;
  monitorHoldIosPass: boolean;
  monitorHoldAndroidPass: boolean;
  faceTrackingRunCount: number;
  faceTrackingWarningCount: number;
  faceTrackingReadyCount: number;
  faceTrackingIosPass: boolean;
  faceTrackingAndroidPass: boolean;
  audioRunCount: number;
  audioReadyCount: number;
  audioWarningCount: number;
  audioIosPass: boolean;
  audioAndroidPass: boolean;
  chatReadoutRunCount: number;
  chatReadoutReadyCount: number;
  chatReadoutWarningCount: number;
  chatReadoutIosPass: boolean;
  chatReadoutAndroidPass: boolean;
  qualityAutomationRunCount: number;
  qualityAutomationLiveUpdateCount: number;
  qualityAutomationNextTargetCount: number;
  qualityAutomationFailureCount: number;
  platformPublishingRunCount: number;
  platformPublishingReadyCount: number;
  platformPublishingFreshCount: number;
  platformPublishingFreshnessWarningCount: number;
  platformPublishingWarningCount: number;
  platformPublishingFailureCount: number;
  platformPublishingIosPass: boolean;
  platformPublishingAndroidPass: boolean;
  platformIngestRunCount: number;
  platformIngestReadyCount: number;
  platformIngestWarningCount: number;
  platformIngestFailureCount: number;
  platformIngestIosPass: boolean;
  platformIngestAndroidPass: boolean;
  status: "none" | "partial" | "failing" | "ready" | "stale";
  iosPass: boolean;
  androidPass: boolean;
  appBuildMismatch: boolean;
  consistentAppBuild: string | null;
  passedTargetPlatforms: string[];
  latestRun: StreamValidationRun | null;
  latestEligibleRun: StreamValidationRun | null;
  latestPassingRun: StreamValidationRun | null;
  latestNativeRuntime: StreamSessionNativeRuntimeSummary | null;
  latestMonitorHold: StreamValidationMonitorHoldSummary | null;
  latestFaceTracking: StreamValidationFaceTrackingSummary | null;
  latestAudio: StreamValidationAudioSummary | null;
  latestChatReadout: StreamValidationChatReadoutSummary | null;
  latestQualityAutomation: StreamValidationQualityAutomationSummary | null;
  latestPlatformPublishing: StreamDiagnostics["platformPublishing"] | null;
  latestPlatformPublishingFreshness: PlatformPublishingFreshness | null;
  latestRunAgeDays: number | null;
  maxAgeDays: number;
  summary: string;
  recommendation: string;
}

export interface StreamValidationEvidenceOptions {
  now?: Date;
  maxAgeDays?: number;
  requiredTargetPlatform?: string;
  requiredTransport?: string;
  requiredAppBuild?: string;
  requiredSceneFingerprint?: string;
  requiredVideoWidth?: number;
  requiredVideoHeight?: number;
  requiredVideoFps?: number;
}

export const maxStreamValidationRuns = 20;
export const defaultStreamValidationEvidenceMaxAgeDays = 14;
export const defaultMonitorLatencyBudgetMs = 180;
export const bluetoothMonitorLatencyBudgetMs = 250;
export const defaultMonitorLatencyFailureLimitMs = 350;
export const bluetoothMonitorLatencyFailureLimitMs = 500;

export const formatStreamValidationRunAudioLabel = (run: StreamValidationRun): string | null => {
  if (!run.audio) {
    return null;
  }

  const audio = run.audio;
  const nativeMonitor = audio.nativeMonitorReported
    ? ` / native monitor ${audio.nativeMonitorRunning ? "running" : "reported"} ${audio.nativeMonitorWrittenFrames}/${audio.nativeMonitorDroppedFrames} frames ${audio.nativeMonitorOutputName} route-match ${audio.nativeMonitorRouteMatchesOutput ? "yes" : "no"}`
    : "";
  const latency = ` / latency ${audio.monitorLatencyMs === null ? "missing" : `${audio.monitorLatencyMs}ms`} ${
    audio.monitorLatencyStatus
  }/${audio.monitorLatencyBudgetMs}ms${audio.bluetoothRoute ? " bluetooth" : ""}${
    audio.monitorLatencySource ? ` ${audio.monitorLatencySource}` : ""
  }`;
  const micEffectsSettings = ` / mic-fx ${audio.micEffectsSettingsSource} match ${
    audio.micEffectsSettingsMatchProfile ? "yes" : "no"
  }`;
  const micActivity = ` / mic ${audio.micExpected ? "expected" : "muted"} / activity ${
    audio.micActivityStatus
  } ${audio.micActivitySource} / observations ${audio.micActivityObservationCount} / activity peak ${Math.round(
    audio.micActivityPeakLevel * 100
  )}% / active ${audio.micActivityActivePercent}%`;
  return `audio ${audio.status} / ${audio.presetId}${micEffectsSettings}${micActivity} / monitor ${audio.monitorEnabled ? "on" : "off"} / headphones-only ${
    audio.monitorHeadphonesOnly ? "yes" : "no"
  } / route ${audio.monitorRouteStatus} ${audio.outputName} / headphones ${audio.headphonesConnected ? "yes" : "no"} / stale ${
    audio.routeStale ? "yes" : "no"
  }${nativeMonitor}${latency} / meter ${audio.levelSource} / samples ${audio.levelSampleCount} / peak ${Math.round(audio.peakLevel * 100)}%`;
};

export type StreamValidationAudioMonitorPreview = Pick<
  StreamValidationAudioSummary,
  | "monitorLatencyMs"
  | "monitorLatencyBudgetMs"
  | "monitorLatencyStatus"
  | "monitorLatencySource"
  | "bluetoothRoute"
  | "bluetoothTuningReviewed"
  | "monitorTuningNote"
> & {
  summary: string;
  recommendation: string;
};

export interface StreamValidationNativeRuntimePreview {
  status: StreamValidationFeatureStatus;
  expectedPlatform: StreamValidationDevicePlatform;
  runtimePlatform: StreamSessionNativeRuntimeSummary["platform"] | null;
  runtimeStatus: StreamSessionNativeRuntimeSummary["status"] | null;
  publisherReady: boolean;
  encoderReady: boolean;
  encoderOutputReady: boolean;
  videoFrameIntervalReady: boolean;
  compositorReady: boolean;
  playbackAudioReady: boolean;
  stillImageOverlayReady: boolean;
  iosAppGroupStillImageReady: boolean;
  live2dPoseReady: boolean;
  live2dRendererReady: boolean;
  vrmRendererReady: boolean;
  summary: string;
  recommendation: string;
}

export const createStreamValidationAudioMonitorPreview = (
  diagnostics: StreamDiagnostics,
  audioMonitorTuning: StreamValidationAudioMonitorTuningInput | null | undefined = null,
  secrets: string[] = []
): StreamValidationAudioMonitorPreview => createMonitorLatencyEvidence(diagnostics, audioMonitorTuning, secrets);

export const createStreamValidationNativeRuntimePreview = (
  diagnostics: StreamDiagnostics,
  expectedPlatform: StreamValidationDevicePlatform
): StreamValidationNativeRuntimePreview => {
  const currentRuntime = createNativeRuntimeSessionSummary(diagnostics.nativeRuntime);
  const nativeRuntime =
    currentRuntime ?? normalizeNativeRuntimeSessionSummary(diagnostics.session.lastSummary?.nativeRuntime);
  if (!nativeRuntime) {
    return {
      status: "pending",
      expectedPlatform,
      runtimePlatform: null,
      runtimeStatus: null,
      publisherReady: false,
      encoderReady: false,
      encoderOutputReady: false,
      videoFrameIntervalReady: false,
      compositorReady: false,
      playbackAudioReady: expectedPlatform !== "android",
      stillImageOverlayReady: false,
      iosAppGroupStillImageReady: expectedPlatform !== "ios",
      live2dPoseReady: false,
      live2dRendererReady: false,
      vrmRendererReady: false,
      summary: `No native runtime proof is available for ${expectedPlatform} validation.`,
      recommendation:
        "Start a native private RTMP/RTMPS stream on the selected device, keep the current scene live long enough to send video/audio frames, then record validation evidence after publisher and compositor telemetry appears."
    };
  }

  const platformMatches = nativeRuntime.platform === expectedPlatform;
  const publisherReady =
    nativeRuntime.sentVideoFrames > 0 && nativeRuntime.sentAudioFrames > 0 && nativeRuntime.bytesWritten > 0;
  const encoderReady =
    isProductionNativeVideoEncoderBackend(nativeRuntime.platform, nativeRuntime.videoEncoderBackend) &&
    isProductionNativeAudioEncoderBackend(nativeRuntime.platform, nativeRuntime.audioEncoderBackend);
  const encoderOutputReady = hasExactNativeEncoderProbeOutput(
    nativeRuntime,
    normalizeNonNegativeEvidenceInteger(diagnostics.quality.width),
    normalizeNonNegativeEvidenceInteger(diagnostics.quality.height),
    normalizeNonNegativeEvidenceInteger(diagnostics.quality.fps)
  );
  const videoFrameIntervalReady = hasNativeRuntimeVideoFrameIntervalProof(nativeRuntime);
  const compositorReady =
    hasNativeRuntimeAndroidMediaCodecCompositorProof(nativeRuntime) &&
    hasNativeRuntimeIosReplayKitCompositorProof(nativeRuntime);
  const playbackAudioReady = hasNativeRuntimeAndroidPlaybackAudioProof(nativeRuntime);
  const stillImageOverlayReady = hasNativeRuntimeStillImageOverlayProof(nativeRuntime);
  const iosAppGroupStillImageReady = hasNativeRuntimeIosAppGroupStillImageProof(nativeRuntime, expectedPlatform);
  const live2dPoseReady = hasNativeRuntimeLive2DPoseProof(nativeRuntime);
  const live2dRendererReady = currentRuntime && diagnostics.nativeRuntime
    ? hasLive2DReleaseProof(diagnostics.nativeRuntime.composition, expectedPlatform)
    : hasNativeRuntimeLive2DRendererProof(nativeRuntime, expectedPlatform);
  const vrmRendererReady = hasNativeRuntimeVrmReleaseProof(nativeRuntime);
  const pass = isNativeRuntimeEvidencePass(nativeRuntime, expectedPlatform) && encoderOutputReady;
  const status: StreamValidationFeatureStatus = pass
    ? "pass"
    : nativeRuntime.status === "fail"
      ? "fail"
      : "warn";

  return {
    status,
    expectedPlatform,
    runtimePlatform: nativeRuntime.platform,
    runtimeStatus: nativeRuntime.status,
    publisherReady,
    encoderReady,
    encoderOutputReady,
    videoFrameIntervalReady,
    compositorReady,
    playbackAudioReady,
    stillImageOverlayReady,
    iosAppGroupStillImageReady,
    live2dPoseReady,
    live2dRendererReady,
    vrmRendererReady,
    summary: createNativeRuntimePreviewSummary(nativeRuntime, expectedPlatform, platformMatches, status),
    recommendation: createNativeRuntimePreviewRecommendation(nativeRuntime, expectedPlatform, {
      platformMatches,
      publisherReady,
      encoderReady,
      encoderOutputReady,
      videoFrameIntervalReady,
      compositorReady,
      playbackAudioReady,
      stillImageOverlayReady,
      iosAppGroupStillImageReady,
      live2dPoseReady,
      live2dRendererReady,
      vrmRendererReady,
      pass
    })
  };
};

export const createStreamValidationRun = ({
  diagnostics,
  devicePlatform,
  deviceName = "",
  osVersion = "",
  appBuild = "",
  networkProfile = "",
  audioMonitorTuning,
  result = defaultResultForDiagnostics(diagnostics),
  now = new Date(),
  secrets = []
}: StreamValidationRunInput): StreamValidationRun => {
  const createdAt = now.toISOString();
  const requestedVideoWidth = normalizeNonNegativeEvidenceInteger(diagnostics.quality.width);
  const requestedVideoHeight = normalizeNonNegativeEvidenceInteger(diagnostics.quality.height);
  const requestedVideoFps = normalizeNonNegativeEvidenceInteger(diagnostics.quality.fps);
  const sanitizedDeviceName = sanitizeStoredText(deviceName, secrets) || defaultDeviceName(devicePlatform);
  const sanitizedOsVersion = sanitizeStoredText(osVersion, secrets) || "-";
  const sanitizedAppBuild = sanitizeStoredText(appBuild, secrets) || "-";
  const sanitizedNetworkProfile = sanitizeStoredText(networkProfile, secrets) || "private test";
  const physicalDevice = createPhysicalDeviceEvidence(devicePlatform, sanitizedDeviceName, sanitizedOsVersion, secrets);
  const nativeRuntimeEvidence = createValidationNativeRuntimeEvidence(diagnostics, now);
  const nativeRuntime = enforceRequestedNativeEncoderOutputProof(
    nativeRuntimeEvidence?.runtime ?? null,
    requestedVideoWidth,
    requestedVideoHeight,
    requestedVideoFps
  );
  const monitorHold = createMonitorHoldValidationSummary(diagnostics, secrets);
  const faceTracking = createFaceTrackingValidationSummary(diagnostics.faceTracking, secrets);
  const audio = createAudioValidationSummary(
    diagnostics,
    audioMonitorTuning,
    secrets,
    nativeRuntimeEvidence
  );
  const chatReadout = createChatReadoutValidationSummary(diagnostics, secrets);
  const qualityAutomation = createQualityAutomationValidationSummary(diagnostics, secrets, now, nativeRuntimeEvidence);
  const platformPublishing = diagnostics.platformPublishing;
  const platformPublishingFreshness = createPlatformPublishingValidationFreshness(diagnostics, now);
  const effectiveResult = createEffectiveValidationResult(
    result,
    devicePlatform,
    diagnostics.target.androidPublisherMode,
    physicalDevice.physicalDeviceStatus,
    nativeRuntime,
    monitorHold,
    faceTracking,
    audio,
    chatReadout,
    platformPublishing,
    platformPublishingFreshness
  );
  const runBase = {
    createdAt,
    devicePlatform,
    androidPublisherMode: diagnostics.target.androidPublisherMode,
    deviceName: sanitizedDeviceName,
    physicalDevice: physicalDevice.physicalDevice,
    physicalDeviceStatus: physicalDevice.physicalDeviceStatus,
    targetPlatform: diagnostics.target.platform,
    transport: diagnostics.target.protocol,
    result: effectiveResult
  };

  const runWithoutFingerprint: Omit<StreamValidationRun, "fingerprint"> = {
    id: createValidationRunId(runBase),
    createdAt,
    devicePlatform,
    androidPublisherMode: diagnostics.target.androidPublisherMode,
    deviceName: sanitizedDeviceName,
    osVersion: sanitizedOsVersion,
    physicalDevice: physicalDevice.physicalDevice,
    physicalDeviceStatus: physicalDevice.physicalDeviceStatus,
    physicalDeviceSummary: physicalDevice.physicalDeviceSummary,
    physicalDeviceRecommendation: physicalDevice.physicalDeviceRecommendation,
    appBuild: sanitizedAppBuild,
    networkProfile: sanitizedNetworkProfile,
    sceneFingerprint: diagnostics.scene.fingerprint,
    targetPlatform: diagnostics.target.platform,
    transport: diagnostics.target.protocol,
    requestedVideoWidth,
    requestedVideoHeight,
    requestedVideoFps,
    result: effectiveResult,
    diagnosticStatus: diagnostics.status,
    checklistStatus: diagnostics.validation.status,
    sessionOutcome: diagnostics.session.lastSummary?.outcome ?? null,
    healthSampleCount: diagnostics.history.sampleCount,
    completedSessionCount: diagnostics.session.summaries.length,
    nativeRuntimeSessionId: nativeRuntimeEvidence?.sessionId ?? null,
    nativeRuntimeSessionStartedAt: nativeRuntimeEvidence?.startedAt ?? null,
    nativeRuntimeSessionEndedAt: nativeRuntimeEvidence?.endedAt ?? null,
    nativeRuntime,
    monitorHold,
    faceTracking,
    audio,
    chatReadout,
    qualityAutomation,
    platformPublishing,
    platformPublishingFreshness,
    validationItemStatuses: diagnostics.validation.items.map((item) => ({
      id: item.id,
      status: item.status
    })),
    summary: createRunSummary(
      effectiveResult,
      sanitizedDeviceName,
      diagnostics.target.platform,
      diagnostics.validation.status,
      physicalDevice,
      nativeRuntime,
      monitorHold,
      faceTracking,
      audio,
      chatReadout,
      qualityAutomation,
      platformPublishing,
      platformPublishingFreshness
    ),
    recommendation: createRunRecommendation(
      effectiveResult,
      diagnostics.validation.recommendedNextStep,
      devicePlatform,
      diagnostics.target.androidPublisherMode,
      physicalDevice,
      nativeRuntime,
      monitorHold,
      faceTracking,
      audio,
      chatReadout,
      qualityAutomation,
      platformPublishing,
      platformPublishingFreshness
    )
  };

  return {
    ...runWithoutFingerprint,
    fingerprint: createStreamValidationRunFingerprint(runWithoutFingerprint)
  };
};

export const appendStreamValidationRun = (
  runs: StreamValidationRun[],
  run: StreamValidationRun,
  maxRuns = maxStreamValidationRuns
): StreamValidationRun[] => {
  const normalized = normalizeStreamValidationRuns(runs, maxRuns);
  if (normalized.some((item) => item.id === run.id)) {
    return normalized;
  }
  return normalizeStreamValidationRuns([run, ...normalized], maxRuns);
};

export const mergeStreamValidationRuns = (
  primaryRuns: StreamValidationRun[],
  secondaryRuns: unknown,
  maxRuns = maxStreamValidationRuns
): StreamValidationRun[] => {
  const merged: StreamValidationRun[] = [];
  const seen = new Set<string>();

  for (const run of [
    ...normalizeStreamValidationRuns(primaryRuns, maxRuns),
    ...normalizeStreamValidationRuns(secondaryRuns, maxRuns)
  ]) {
    if (seen.has(run.id)) {
      continue;
    }
    seen.add(run.id);
    merged.push(run);
  }

  return normalizeStreamValidationRuns(merged, maxRuns);
};

export const normalizeStreamValidationRuns = (
  value: unknown,
  maxRuns = maxStreamValidationRuns
): StreamValidationRun[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map(normalizeStreamValidationRun)
    .filter((run): run is StreamValidationRun => Boolean(run))
    .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))
    .slice(0, Math.max(1, maxRuns));
};

export const summarizeStreamValidationEvidence = (
  runs: StreamValidationRun[],
  options: StreamValidationEvidenceOptions = {}
): StreamValidationEvidenceSummary => {
  const normalized = normalizeStreamValidationRuns(runs);
  const now = normalizeNow(options.now);
  const maxAgeDays = normalizeMaxAgeDays(options.maxAgeDays);
  const requiredTargetPlatform = normalizeRequirement(options.requiredTargetPlatform);
  const requiredTransport = normalizeRequirement(options.requiredTransport).toUpperCase();
  const requiredAppBuild = normalizeRequirement(options.requiredAppBuild);
  const requiredSceneFingerprint = normalizeRequirement(options.requiredSceneFingerprint);
  const requiredVideoWidth = normalizeNonNegativeEvidenceInteger(options.requiredVideoWidth);
  const requiredVideoHeight = normalizeNonNegativeEvidenceInteger(options.requiredVideoHeight);
  const requiredVideoFps = normalizeNonNegativeEvidenceInteger(options.requiredVideoFps);
  const scopedRuns = normalized.filter((run) => {
    if (requiredTargetPlatform && run.targetPlatform !== requiredTargetPlatform) {
      return false;
    }
    if (requiredTransport && run.transport.toUpperCase() !== requiredTransport) {
      return false;
    }
    if (requiredAppBuild && run.appBuild !== requiredAppBuild) {
      return false;
    }
    if (requiredSceneFingerprint && run.sceneFingerprint !== requiredSceneFingerprint) {
      return false;
    }
    if (requiredVideoWidth > 0 && run.requestedVideoWidth !== requiredVideoWidth) {
      return false;
    }
    if (requiredVideoHeight > 0 && run.requestedVideoHeight !== requiredVideoHeight) {
      return false;
    }
    if (requiredVideoFps > 0 && run.requestedVideoFps !== requiredVideoFps) {
      return false;
    }
    return true;
  });
  const evaluatedRuns = scopedRuns.map((run) => ({
    run,
    ageDays: ageInDays(run.createdAt, now),
    isFresh: ageInDays(run.createdAt, now) <= maxAgeDays
  }));
  const runManifest = normalized.map((run) =>
    createEvidenceRunManifestItem(run, {
      ageDays: ageInDays(run.createdAt, now),
      fresh: ageInDays(run.createdAt, now) <= maxAgeDays,
      matchesScope: scopedRuns.includes(run)
    })
  );
  const fingerprint = createStreamValidationEvidenceFingerprint(normalized, scopedRuns, {
    maxAgeDays,
    requiredAppBuild,
    requiredSceneFingerprint,
    requiredTargetPlatform,
    requiredTransport,
    requiredVideoWidth,
    requiredVideoHeight,
    requiredVideoFps
  });
  const eligibleRuns = evaluatedRuns.filter((item) => item.isFresh).map((item) => item.run);
  const totalRuns = normalized.length;
  const eligibleRunCount = eligibleRuns.length;
  const staleRunCount = evaluatedRuns.filter((item) => !item.isFresh).length;
  const passCount = normalized.filter((run) => run.result === "pass").length;
  const warningCount = normalized.filter((run) => run.result === "warn").length;
  const failureCount = normalized.filter((run) => run.result === "fail").length;
  const physicalDeviceRuns = scopedRuns.filter((run) => run.physicalDeviceStatus);
  const physicalDeviceRunCount = physicalDeviceRuns.length;
  const physicalDeviceReadyCount = physicalDeviceRuns.filter((run) => isPhysicalDeviceEvidencePass(run)).length;
  const physicalDeviceWarningCount = physicalDeviceRuns.filter((run) => run.physicalDeviceStatus === "warn").length;
  const physicalDeviceFailureCount = physicalDeviceRuns.filter((run) => run.physicalDeviceStatus === "fail").length;
  const nativeRuntimeRuns = scopedRuns.filter((run) => run.nativeRuntime);
  const nativeRuntimeRunCount = nativeRuntimeRuns.length;
  const nativeRuntimeReadyCount = nativeRuntimeRuns.filter((run) =>
    isNativeRuntimeEvidencePass(run.nativeRuntime, run.devicePlatform)
  ).length;
  const nativeRuntimeWarningCount = nativeRuntimeRuns.filter((run) => run.nativeRuntime?.status === "warn").length;
  const nativeRuntimeFailureCount = nativeRuntimeRuns.filter((run) => run.nativeRuntime?.status === "fail").length;
  const monitorHoldRuns = scopedRuns.filter((run) => run.monitorHold);
  const monitorHoldRunCount = monitorHoldRuns.length;
  const monitorHoldReadyCount = monitorHoldRuns.filter((run) => isMonitorHoldEvidencePass(run.monitorHold)).length;
  const monitorHoldWarningCount = monitorHoldRuns.filter((run) => run.monitorHold?.status === "warn" || run.monitorHold?.status === "pending").length;
  const monitorHoldFailureCount = monitorHoldRuns.filter((run) => run.monitorHold?.status === "fail").length;
  const faceTrackingRuns = scopedRuns.filter((run) => run.faceTracking && run.faceTracking.status !== "info");
  const faceTrackingRunCount = faceTrackingRuns.length;
  const faceTrackingWarningCount = faceTrackingRuns.filter((run) => run.faceTracking?.status === "warn").length;
  const faceTrackingReadyCount = faceTrackingRuns.filter((run) =>
    isAvatarMotionEvidencePass(run.faceTracking, run.nativeRuntime, run.devicePlatform)
  ).length;
  const audioRuns = scopedRuns.filter((run) => run.audio);
  const audioRunCount = audioRuns.length;
  const audioReadyCount = audioRuns.filter((run) => isAudioEvidencePass(run.audio)).length;
  const audioWarningCount = audioRuns.filter((run) => !isAudioEvidencePass(run.audio)).length;
  const chatReadoutRuns = scopedRuns.filter((run) => run.chatReadout);
  const chatReadoutRunCount = chatReadoutRuns.length;
  const chatReadoutReadyCount = chatReadoutRuns.filter((run) => isChatReadoutEvidencePass(run.chatReadout)).length;
  const chatReadoutWarningCount = chatReadoutRuns.filter((run) => !isChatReadoutEvidencePass(run.chatReadout)).length;
  const qualityAutomationRuns = scopedRuns.filter((run) => run.qualityAutomation);
  const qualityAutomationRunCount = qualityAutomationRuns.length;
  const qualityAutomationLiveUpdateCount = qualityAutomationRuns.reduce(
    (total, run) => total + (run.qualityAutomation?.liveUpdateCount ?? 0),
    0
  );
  const qualityAutomationNextTargetCount = qualityAutomationRuns.reduce(
    (total, run) => total + (run.qualityAutomation?.nextTargetCount ?? 0),
    0
  );
  const qualityAutomationFailureCount = qualityAutomationRuns.reduce(
    (total, run) => total + (run.qualityAutomation?.failureCount ?? 0),
    0
  );
  const platformPublishingRuns = scopedRuns.filter((run) => run.platformPublishing && run.platformPublishing.status !== "info");
  const platformPublishingRunCount = platformPublishingRuns.length;
  const platformPublishingFreshnessRuns = scopedRuns.filter((run) =>
    isPlatformPublishingFreshnessRequired(getRunPlatformPublishingFreshness(run))
  );
  const platformPublishingReadyCount = platformPublishingFreshnessRuns.filter((run) =>
    isPlatformPublishingRunEvidencePass(run)
  ).length;
  const platformPublishingFreshCount = platformPublishingFreshnessRuns.filter((run) =>
    isPlatformPublishingFreshEnoughForRelease(getRunPlatformPublishingFreshness(run))
  ).length;
  const platformPublishingFreshnessWarningCount = platformPublishingFreshnessRuns.filter(
    (run) => !isPlatformPublishingFreshEnoughForRelease(getRunPlatformPublishingFreshness(run))
  ).length;
  const platformPublishingWarningCount = platformPublishingRuns.filter((run) => run.platformPublishing?.status === "warn").length;
  const platformPublishingFailureCount = platformPublishingRuns.filter((run) => run.platformPublishing?.status === "fail").length;
  const platformIngestRuns = scopedRuns.filter((run) => isPlatformIngestProofRequired(run));
  const platformIngestRunCount = platformIngestRuns.length;
  const platformIngestReadyCount = platformIngestRuns.filter((run) => getPlatformIngestEvidenceStatus(run) === "pass").length;
  const platformIngestWarningCount = platformIngestRuns.filter((run) => getPlatformIngestEvidenceStatus(run) === "warn").length;
  const platformIngestFailureCount = platformIngestRuns.filter((run) => getPlatformIngestEvidenceStatus(run) === "fail").length;
  const latestRun = normalized[0] ?? null;
  const latestEligibleRun = eligibleRuns[0] ?? null;
  const latestPassingRun = eligibleRuns.find((run) => run.result === "pass") ?? null;
  const latestNativeRuntime =
    eligibleRuns.find((run) => run.nativeRuntime)?.nativeRuntime ?? scopedRuns.find((run) => run.nativeRuntime)?.nativeRuntime ?? null;
  const latestMonitorHold =
    eligibleRuns.find((run) => run.monitorHold)?.monitorHold ?? scopedRuns.find((run) => run.monitorHold)?.monitorHold ?? null;
  const latestFaceTracking =
    eligibleRuns.find((run) => run.faceTracking && run.faceTracking.status !== "info")?.faceTracking ??
    scopedRuns.find((run) => run.faceTracking && run.faceTracking.status !== "info")?.faceTracking ??
    null;
  const latestAudio =
    eligibleRuns.find((run) => run.audio)?.audio ?? scopedRuns.find((run) => run.audio)?.audio ?? null;
  const latestChatReadout =
    eligibleRuns.find((run) => run.chatReadout)?.chatReadout ??
    scopedRuns.find((run) => run.chatReadout)?.chatReadout ??
    null;
  const latestQualityAutomation =
    eligibleRuns.find((run) => run.qualityAutomation)?.qualityAutomation ??
    scopedRuns.find((run) => run.qualityAutomation)?.qualityAutomation ??
    null;
  const latestPlatformPublishing =
    eligibleRuns.find((run) => run.platformPublishing && run.platformPublishing.status !== "info")?.platformPublishing ??
    scopedRuns.find((run) => run.platformPublishing && run.platformPublishing.status !== "info")?.platformPublishing ??
    null;
  const latestPlatformPublishingFreshness =
    getLatestPlatformPublishingFreshness(eligibleRuns) ?? getLatestPlatformPublishingFreshness(scopedRuns);
  const latestDeviceRuns = latestRunsByDevicePlatform(eligibleRuns);
  const iosLatestRun = latestDeviceRuns.find((run) => run.devicePlatform === "ios") ?? null;
  const androidLatestRun = latestDeviceRuns.find((run) => run.devicePlatform === "android") ?? null;
  const iosPass = iosLatestRun?.result === "pass";
  const androidPass = androidLatestRun?.result === "pass";
  const physicalDeviceIosPass = iosPass && isPhysicalDeviceEvidencePass(iosLatestRun);
  const physicalDeviceAndroidPass = androidPass && isPhysicalDeviceEvidencePass(androidLatestRun);
  const androidPublisherModeAndroidPass = androidPass && androidLatestRun?.androidPublisherMode === "mediacodec";
  const nativeRuntimeIosPass = iosPass && isNativeRuntimeEvidencePass(iosLatestRun?.nativeRuntime, "ios");
  const nativeRuntimeAndroidPass = androidPass && isNativeRuntimeEvidencePass(androidLatestRun?.nativeRuntime, "android");
  const monitorHoldIosPass = iosPass && isMonitorHoldEvidencePass(iosLatestRun?.monitorHold);
  const monitorHoldAndroidPass = androidPass && isMonitorHoldEvidencePass(androidLatestRun?.monitorHold);
  const faceTrackingIosPass = iosPass &&
    isAvatarMotionEvidencePass(iosLatestRun.faceTracking, iosLatestRun.nativeRuntime, "ios");
  const faceTrackingAndroidPass = androidPass &&
    isAvatarMotionEvidencePass(androidLatestRun.faceTracking, androidLatestRun.nativeRuntime, "android");
  const audioIosPass = iosPass && isAudioEvidencePass(iosLatestRun?.audio);
  const audioAndroidPass = androidPass && isAudioEvidencePass(androidLatestRun?.audio);
  const chatReadoutIosPass = iosPass && isChatReadoutEvidencePass(iosLatestRun?.chatReadout);
  const chatReadoutAndroidPass = androidPass && isChatReadoutEvidencePass(androidLatestRun?.chatReadout);
  const platformPublishingIosPass = iosPass && isPlatformPublishingRunEvidencePass(iosLatestRun);
  const platformPublishingAndroidPass = androidPass && isPlatformPublishingRunEvidencePass(androidLatestRun);
  const platformIngestIosPass = iosPass && isPlatformIngestRunEvidencePass(iosLatestRun);
  const platformIngestAndroidPass = androidPass && isPlatformIngestRunEvidencePass(androidLatestRun);
  const appBuildMismatch = Boolean(
    iosPass &&
      androidPass &&
      androidLatestRun &&
      iosLatestRun &&
      normalizeBuildLabel(iosLatestRun.appBuild) !== normalizeBuildLabel(androidLatestRun.appBuild)
  );
  const consistentAppBuild = iosPass && androidPass && !appBuildMismatch && iosLatestRun ? iosLatestRun.appBuild : null;
  const latestTargetRuns = latestRunsByTargetPlatform(eligibleRuns);
  const passedTargetPlatforms = latestTargetRuns
    .filter((run) => run.result === "pass")
    .map((run) => run.targetPlatform);
  const status = createEvidenceStatus({
    totalRuns,
    eligibleRunCount,
    latestEligibleRun,
    latestDeviceRuns,
    iosPass,
    androidPass,
    appBuildMismatch,
    physicalDeviceIosPass,
    physicalDeviceAndroidPass,
    androidPublisherModeAndroidPass,
    nativeRuntimeIosPass,
    nativeRuntimeAndroidPass,
    monitorHoldIosPass,
    monitorHoldAndroidPass,
    faceTrackingIosPass,
    faceTrackingAndroidPass,
    audioIosPass,
    audioAndroidPass,
    chatReadoutIosPass,
    chatReadoutAndroidPass,
    platformPublishingIosPass,
    platformPublishingAndroidPass,
    platformIngestIosPass,
    platformIngestAndroidPass
  });

  return {
    fingerprint,
    runManifest,
    requiredSceneFingerprint,
    requiredVideoWidth,
    requiredVideoHeight,
    requiredVideoFps,
    totalRuns,
    eligibleRunCount,
    staleRunCount,
    passCount,
    warningCount,
    failureCount,
    physicalDeviceRunCount,
    physicalDeviceReadyCount,
    physicalDeviceWarningCount,
    physicalDeviceFailureCount,
    physicalDeviceIosPass,
    physicalDeviceAndroidPass,
    androidPublisherModeAndroidPass,
    nativeRuntimeRunCount,
    nativeRuntimeReadyCount,
    nativeRuntimeWarningCount,
    nativeRuntimeFailureCount,
    nativeRuntimeIosPass,
    nativeRuntimeAndroidPass,
    monitorHoldRunCount,
    monitorHoldReadyCount,
    monitorHoldWarningCount,
    monitorHoldFailureCount,
    monitorHoldIosPass,
    monitorHoldAndroidPass,
    faceTrackingRunCount,
    faceTrackingWarningCount,
    faceTrackingReadyCount,
    faceTrackingIosPass,
    faceTrackingAndroidPass,
    audioRunCount,
    audioReadyCount,
    audioWarningCount,
    audioIosPass,
    audioAndroidPass,
    chatReadoutRunCount,
    chatReadoutReadyCount,
    chatReadoutWarningCount,
    chatReadoutIosPass,
    chatReadoutAndroidPass,
    qualityAutomationRunCount,
    qualityAutomationLiveUpdateCount,
    qualityAutomationNextTargetCount,
    qualityAutomationFailureCount,
    platformPublishingRunCount,
    platformPublishingReadyCount,
    platformPublishingFreshCount,
    platformPublishingFreshnessWarningCount,
    platformPublishingWarningCount,
    platformPublishingFailureCount,
    platformPublishingIosPass,
    platformPublishingAndroidPass,
    platformIngestRunCount,
    platformIngestReadyCount,
    platformIngestWarningCount,
    platformIngestFailureCount,
    platformIngestIosPass,
    platformIngestAndroidPass,
    status,
    iosPass,
    androidPass,
    appBuildMismatch,
    consistentAppBuild,
    passedTargetPlatforms,
    latestRun,
    latestEligibleRun,
    latestPassingRun,
    latestNativeRuntime,
    latestMonitorHold,
    latestFaceTracking,
    latestAudio,
    latestChatReadout,
    latestQualityAutomation,
    latestPlatformPublishing,
    latestPlatformPublishingFreshness,
    latestRunAgeDays: latestRun ? ageInDays(latestRun.createdAt, now) : null,
    maxAgeDays,
    summary: createEvidenceSummary(status, {
      totalRuns,
      eligibleRunCount,
      staleRunCount,
      passCount,
      warningCount,
      failureCount,
      iosPass,
      androidPass,
      physicalDeviceIosPass,
      physicalDeviceAndroidPass,
      androidPublisherModeAndroidPass,
      nativeRuntimeIosPass,
      nativeRuntimeAndroidPass,
      monitorHoldIosPass,
      monitorHoldAndroidPass,
      faceTrackingIosPass,
      faceTrackingAndroidPass,
      audioIosPass,
      audioAndroidPass,
      chatReadoutIosPass,
      chatReadoutAndroidPass,
      platformPublishingIosPass,
      platformPublishingAndroidPass,
      platformIngestIosPass,
      platformIngestAndroidPass,
      appBuildMismatch,
      iosAppBuild: iosLatestRun?.appBuild ?? null,
      androidAppBuild: androidLatestRun?.appBuild ?? null,
      consistentAppBuild,
      maxAgeDays
    }),
    recommendation: createEvidenceRecommendation(status, latestEligibleRun ?? latestRun, {
      appBuildMismatch,
      maxAgeDays,
      iosPass,
      androidPass,
      physicalDeviceIosPass,
      physicalDeviceAndroidPass,
      androidPublisherModeAndroidPass,
      nativeRuntimeIosPass,
      nativeRuntimeAndroidPass,
      monitorHoldIosPass,
      monitorHoldAndroidPass,
      faceTrackingIosPass,
      faceTrackingAndroidPass,
      audioIosPass,
      audioAndroidPass,
      chatReadoutIosPass,
      chatReadoutAndroidPass,
      platformPublishingIosPass,
      platformPublishingAndroidPass,
      platformIngestIosPass,
      platformIngestAndroidPass
    })
  };
};

const defaultResultForDiagnostics = (diagnostics: StreamDiagnostics): StreamValidationRunResult => {
  if (diagnostics.validation.status === "ready") {
    return "pass";
  }
  if (diagnostics.validation.status === "blocked") {
    return "fail";
  }
  return "warn";
};

const normalizeStreamValidationRun = (value: unknown): StreamValidationRun | null => {
  if (!isRecord(value)) {
    return null;
  }

  const devicePlatform = normalizeDevicePlatform(value.devicePlatform);
  const storedResult = normalizeResult(value.result);
  const createdAt = normalizeDateString(value.createdAt);
  if (!devicePlatform || !storedResult || !createdAt) {
    return null;
  }

  const targetPlatform = normalizeText(value.targetPlatform, "Unknown target");
  const transport = normalizeText(value.transport, "RTMP");
  const requestedVideoWidth = normalizeNonNegativeEvidenceInteger(value.requestedVideoWidth);
  const requestedVideoHeight = normalizeNonNegativeEvidenceInteger(value.requestedVideoHeight);
  const requestedVideoFps = normalizeNonNegativeEvidenceInteger(value.requestedVideoFps);
  const androidPublisherMode = normalizeAndroidPublisherMode(value.androidPublisherMode);
  const deviceName = normalizeText(value.deviceName, defaultDeviceName(devicePlatform));
  const osVersion = normalizeText(value.osVersion, "-");
  const physicalDevice = normalizePhysicalDeviceEvidence(value, devicePlatform, deviceName, osVersion);
  const checklistStatus = normalizeChecklistStatus(value.checklistStatus);
  const diagnosticStatus = normalizeDiagnosticStatus(value.diagnosticStatus);
  const sessionOutcome = normalizeSessionOutcome(value.sessionOutcome);
  const nativeRuntime = enforceRequestedNativeEncoderOutputProof(
    normalizeNativeRuntimeSessionSummary(value.nativeRuntime),
    requestedVideoWidth,
    requestedVideoHeight,
    requestedVideoFps
  );
  const outputProofDowngraded =
    storedResult === "pass" &&
    !hasExactNativeEncoderProbeOutput(nativeRuntime, requestedVideoWidth, requestedVideoHeight, requestedVideoFps);
  const nativeRuntimeSessionId = normalizeText(value.nativeRuntimeSessionId, "") || null;
  const nativeRuntimeSessionStartedAt = normalizeDateString(value.nativeRuntimeSessionStartedAt);
  const nativeRuntimeSessionEndedAt = normalizeDateString(value.nativeRuntimeSessionEndedAt);
  const monitorHold = normalizeMonitorHoldValidationSummary(value.monitorHold);
  const faceTracking = normalizeFaceTrackingValidationSummary(value.faceTracking);
  const audio = normalizeAudioValidationSummary(value.audio, {
    sessionId: nativeRuntimeSessionId,
    startedAt: nativeRuntimeSessionStartedAt,
    endedAt: nativeRuntimeSessionEndedAt,
    createdAt
  });
  const audioActivityProofDowngraded =
    storedResult === "pass" &&
    audio !== null &&
    !isRetainedMicActivityEvidencePass(audio, {
      sessionId: nativeRuntimeSessionId,
      startedAt: nativeRuntimeSessionStartedAt,
      endedAt: nativeRuntimeSessionEndedAt,
      createdAt
    });
  const proofDowngraded = outputProofDowngraded || audioActivityProofDowngraded;
  const result: StreamValidationRunResult = proofDowngraded ? "warn" : storedResult;
  const chatReadout = normalizeChatReadoutValidationSummary(value.chatReadout);
  const qualityAutomation = normalizeQualityAutomationValidationSummary(value.qualityAutomation);
  const platformPublishing = normalizePlatformPublishingDiagnostics(value.platformPublishing);
  const platformPublishingFreshness = normalizePlatformPublishingFreshness(
    value.platformPublishingFreshness,
    platformPublishing,
    targetPlatform,
    createdAt
  );
  const normalizedWithoutFingerprint: Omit<StreamValidationRun, "fingerprint"> = {
    id: normalizeText(value.id, createValidationRunId({
      createdAt,
      devicePlatform,
      deviceName,
      targetPlatform,
      transport,
      result
    })),
    createdAt,
    devicePlatform,
    androidPublisherMode,
    deviceName,
    osVersion,
    physicalDevice: physicalDevice.physicalDevice,
    physicalDeviceStatus: physicalDevice.physicalDeviceStatus,
    physicalDeviceSummary: physicalDevice.physicalDeviceSummary,
    physicalDeviceRecommendation: physicalDevice.physicalDeviceRecommendation,
    appBuild: normalizeText(value.appBuild, "-"),
    networkProfile: normalizeText(value.networkProfile, "private test"),
    sceneFingerprint: normalizeText(value.sceneFingerprint, ""),
    targetPlatform,
    transport,
    requestedVideoWidth,
    requestedVideoHeight,
    requestedVideoFps,
    result,
    diagnosticStatus,
    checklistStatus,
    sessionOutcome,
    healthSampleCount: normalizeCount(value.healthSampleCount),
    completedSessionCount: normalizeCount(value.completedSessionCount),
    nativeRuntimeSessionId,
    nativeRuntimeSessionStartedAt,
    nativeRuntimeSessionEndedAt,
    nativeRuntime,
    monitorHold,
    faceTracking,
    audio,
    chatReadout,
    qualityAutomation,
    platformPublishing,
    platformPublishingFreshness,
    validationItemStatuses: normalizeValidationItemStatuses(value.validationItemStatuses),
    summary: normalizeText(
      proofDowngraded ? undefined : value.summary,
      createRunSummary(
        result,
        deviceName,
        targetPlatform,
        checklistStatus,
        physicalDevice,
        nativeRuntime,
        monitorHold,
        faceTracking,
        audio,
        chatReadout,
        qualityAutomation,
        platformPublishing,
        platformPublishingFreshness
      )
    ),
    recommendation: normalizeText(
      proofDowngraded ? undefined : value.recommendation,
      createRunRecommendation(
        result,
        "Run another private validation pass.",
        devicePlatform,
        androidPublisherMode,
        physicalDevice,
        nativeRuntime,
        monitorHold,
        faceTracking,
        audio,
        chatReadout,
        qualityAutomation,
        platformPublishing,
        platformPublishingFreshness
      )
    )
  };

  return {
    ...normalizedWithoutFingerprint,
    fingerprint: createStreamValidationRunFingerprint(normalizedWithoutFingerprint)
  };
};

const createEvidenceStatus = ({
  totalRuns,
  eligibleRunCount,
  latestEligibleRun,
  latestDeviceRuns,
  iosPass,
  androidPass,
  appBuildMismatch,
  physicalDeviceIosPass,
  physicalDeviceAndroidPass,
  androidPublisherModeAndroidPass,
  nativeRuntimeIosPass,
  nativeRuntimeAndroidPass,
  monitorHoldIosPass,
  monitorHoldAndroidPass,
  faceTrackingIosPass,
  faceTrackingAndroidPass,
  audioIosPass,
  audioAndroidPass,
  chatReadoutIosPass,
  chatReadoutAndroidPass,
  platformPublishingIosPass,
  platformPublishingAndroidPass,
  platformIngestIosPass,
  platformIngestAndroidPass
}: {
  totalRuns: number;
  eligibleRunCount: number;
  latestEligibleRun: StreamValidationRun | null;
  latestDeviceRuns: StreamValidationRun[];
  iosPass: boolean;
  androidPass: boolean;
  appBuildMismatch: boolean;
  physicalDeviceIosPass: boolean;
  physicalDeviceAndroidPass: boolean;
  androidPublisherModeAndroidPass: boolean;
  nativeRuntimeIosPass: boolean;
  nativeRuntimeAndroidPass: boolean;
  monitorHoldIosPass: boolean;
  monitorHoldAndroidPass: boolean;
  faceTrackingIosPass: boolean;
  faceTrackingAndroidPass: boolean;
  audioIosPass: boolean;
  audioAndroidPass: boolean;
  chatReadoutIosPass: boolean;
  chatReadoutAndroidPass: boolean;
  platformPublishingIosPass: boolean;
  platformPublishingAndroidPass: boolean;
  platformIngestIosPass: boolean;
  platformIngestAndroidPass: boolean;
}): StreamValidationEvidenceSummary["status"] => {
  if (totalRuns === 0) {
    return "none";
  }
  if (eligibleRunCount === 0) {
    return "stale";
  }
  if (latestEligibleRun?.result === "fail" || latestDeviceRuns.some((run) => run.result === "fail")) {
    return "failing";
  }
  if (
    iosPass &&
    androidPass &&
    !appBuildMismatch &&
    physicalDeviceIosPass &&
    physicalDeviceAndroidPass &&
    androidPublisherModeAndroidPass &&
    nativeRuntimeIosPass &&
    nativeRuntimeAndroidPass &&
    monitorHoldIosPass &&
    monitorHoldAndroidPass &&
    faceTrackingIosPass &&
    faceTrackingAndroidPass &&
    audioIosPass &&
    audioAndroidPass &&
    chatReadoutIosPass &&
    chatReadoutAndroidPass &&
    platformPublishingIosPass &&
    platformPublishingAndroidPass &&
    platformIngestIosPass &&
    platformIngestAndroidPass
  ) {
    return "ready";
  }
  return "partial";
};

const latestRunsByDevicePlatform = (runs: StreamValidationRun[]): StreamValidationRun[] => {
  const latestRuns: StreamValidationRun[] = [];
  const seenPlatforms = new Set<StreamValidationDevicePlatform>();

  for (const run of runs) {
    if (seenPlatforms.has(run.devicePlatform)) {
      continue;
    }
    seenPlatforms.add(run.devicePlatform);
    latestRuns.push(run);
  }

  return latestRuns;
};

const latestRunsByTargetPlatform = (runs: StreamValidationRun[]): StreamValidationRun[] => {
  const latestRuns: StreamValidationRun[] = [];
  const seenTargets = new Set<string>();

  for (const run of runs) {
    if (seenTargets.has(run.targetPlatform)) {
      continue;
    }
    seenTargets.add(run.targetPlatform);
    latestRuns.push(run);
  }

  return latestRuns;
};

const isPhysicalDeviceEvidencePass = (run: StreamValidationRun | null | undefined): boolean =>
  run?.physicalDeviceStatus === "pass" && run.physicalDevice;

const isAvatarMotionEvidencePass = (
  faceTracking: StreamValidationFaceTrackingSummary | null | undefined,
  nativeRuntime: StreamSessionNativeRuntimeSummary | null | undefined,
  expectedPlatform: StreamValidationDevicePlatform
): boolean =>
  Boolean(
    faceTracking?.status === "pass" &&
      faceTracking.runtimeFresh &&
      faceTracking.faceLandmarkReady &&
      faceTracking.faceLandmarkConfidence >= 0.55 &&
      faceTracking.activeMotionCount > 0 &&
      (hasReadyPngTuberMotionEvidence(faceTracking) ||
        hasReadyVrmMotionEvidence(faceTracking) ||
        (nativeRuntime && nativeRuntime.live2dSourceCount > 0 &&
          hasNativeRuntimeLive2DReleaseProof(nativeRuntime, expectedPlatform)))
  );

const hasReadyPngTuberMotionEvidence = (faceTracking: StreamValidationFaceTrackingSummary): boolean =>
  faceTracking.preparedPngTuberCount > 0 &&
  faceTracking.rigIssueCount === 0 &&
  faceTracking.rigQualityGrade === "ready" &&
  faceTracking.rigQualityScore >= 90 &&
  faceTracking.rigHighFidelityGrade === "ready" &&
  faceTracking.rigHighFidelityScore >= 90 &&
  faceTracking.rigPartSeparationScore >= 90 &&
  faceTracking.rigDepthContinuityScore >= 90 &&
  faceTracking.rigSemanticSegmentScore >= 90 &&
  faceTracking.rigEyeMouthSegmentScore >= 90 &&
  faceTracking.rigHorizontalAnchorScore >= 90;

const hasReadyVrmMotionEvidence = (faceTracking: StreamValidationFaceTrackingSummary): boolean =>
  faceTracking.visibleVrmCount > 0 && faceTracking.nativeVrmRendererReady;

const isAvatarMotionEvidenceIncomplete = (
  faceTracking: StreamValidationFaceTrackingSummary | null | undefined,
  nativeRuntime: StreamSessionNativeRuntimeSummary | null | undefined,
  expectedPlatform: StreamValidationDevicePlatform
): boolean =>
  Boolean(faceTracking && faceTracking.status !== "info" &&
    !isAvatarMotionEvidencePass(faceTracking, nativeRuntime, expectedPlatform));

export const isNativeRuntimeContinuityEvidencePass = (
  nativeRuntime:
    | Partial<
        Pick<
          StreamSessionNativeRuntimeSummary,
          | "continuityStatus"
          | "videoStallCount"
          | "audioStallCount"
          | "maxVideoStallDurationMs"
          | "maxAudioStallDurationMs"
        >
      >
    | null
    | undefined
): boolean =>
  nativeRuntime?.continuityStatus === "healthy" &&
  nativeRuntime.videoStallCount === 0 &&
  nativeRuntime.audioStallCount === 0 &&
  nativeRuntime.maxVideoStallDurationMs === 0 &&
  nativeRuntime.maxAudioStallDurationMs === 0;

const isNativeRuntimeEvidencePass = (
  nativeRuntime: StreamSessionNativeRuntimeSummary | null | undefined,
  expectedPlatform: StreamValidationDevicePlatform
): boolean =>
  nativeRuntime?.status === "pass" &&
  nativeRuntime.platform === expectedPlatform &&
  isNativeRuntimeContinuityEvidencePass(nativeRuntime) &&
  nativeRuntime.sentVideoFrames > 0 &&
  nativeRuntime.sentAudioFrames > 0 &&
  nativeRuntime.bytesWritten > 0 &&
  isProductionNativeVideoEncoderBackend(nativeRuntime.platform, nativeRuntime.videoEncoderBackend) &&
  isProductionNativeAudioEncoderBackend(nativeRuntime.platform, nativeRuntime.audioEncoderBackend) &&
  hasNativeRuntimeVideoFrameIntervalProof(nativeRuntime) &&
  hasNativeRuntimeAndroidMediaCodecCompositorProof(nativeRuntime) &&
  hasNativeRuntimeIosReplayKitCompositorProof(nativeRuntime) &&
  hasNativeRuntimeAndroidPlaybackAudioProof(nativeRuntime) &&
  (nativeRuntime.compositionStatus === "applied" || nativeRuntime.compositionStatus === "screen-only") &&
  hasNativeRuntimeStillImageOverlayProof(nativeRuntime) &&
  hasNativeRuntimeIosAppGroupStillImageProof(nativeRuntime, expectedPlatform) &&
  hasNativeRuntimeLive2DReleaseProof(nativeRuntime, expectedPlatform) &&
  hasNativeRuntimeVrmReleaseProof(nativeRuntime);

const hasNativeRuntimeVideoFrameIntervalProof = (
  nativeRuntime: StreamSessionNativeRuntimeSummary | null | undefined
): boolean =>
  Boolean(
    nativeRuntime &&
      nativeRuntime.sentVideoFrames > 1 &&
      nativeRuntime.videoFrameIntervalSampleCount > 0 &&
      nativeRuntime.videoFrameIntervalAverageMs > 0 &&
      nativeRuntime.videoFrameIntervalMaxMs > 0 &&
      nativeRuntime.videoFrameIntervalJitterMs >= 0
  );

const hasNativeRuntimeStillImageOverlayProof = (
  nativeRuntime: StreamSessionNativeRuntimeSummary | null | undefined
): boolean => {
  if (!nativeRuntime || nativeRuntime.stillImageAssetCount <= 0) {
    return true;
  }

  return (
    nativeRuntime.compositionStatus === "applied" &&
    nativeRuntime.compositionAppliedCount >= nativeRuntime.stillImageAssetCount &&
    nativeRuntime.compositionSkippedCount === 0 &&
    nativeRuntime.stillImageAssetMissingCount === 0 &&
    nativeRuntime.stillImageAssetLoadedCount >= nativeRuntime.stillImageAssetCount &&
    nativeRuntime.stillImageAssetDecodedCount >= nativeRuntime.stillImageAssetCount &&
    nativeRuntime.stillImageAssetDecodedPixelCount > 0 &&
    nativeRuntime.stillImageAssetCompositedCount >= nativeRuntime.stillImageAssetCount &&
    nativeRuntime.stillImageAssetCompositedPixelCount > 0
  );
};

const hasNativeRuntimeAndroidMediaCodecCompositorProof = (
  nativeRuntime: StreamSessionNativeRuntimeSummary | null | undefined
): boolean => {
  if (
    !nativeRuntime ||
    nativeRuntime.platform !== "android" ||
    !isProductionNativeVideoEncoderBackend(nativeRuntime.platform, nativeRuntime.videoEncoderBackend)
  ) {
    return true;
  }

  return (
    nativeRuntime.runtimeCompositorBackend === "android-canvas-mediacodec" &&
    nativeRuntime.runtimeCompositedFrameCount > 0 &&
    nativeRuntime.runtimeCompositionFailureCount === 0
  );
};

const hasNativeRuntimeAndroidPlaybackAudioProof = (
  nativeRuntime: StreamSessionNativeRuntimeSummary | null | undefined
): boolean => {
  if (!nativeRuntime || nativeRuntime.platform !== "android") {
    return true;
  }

  return (
    assessAndroidPlaybackCapture(nativeRuntime).ready &&
    (nativeRuntime.appAudioSampleCount ?? 0) > 0 &&
    (nativeRuntime.appAudioPeakLevel ?? 0) > 0.001 &&
    (nativeRuntime.appAudioLevelUpdatedAt ?? 0) > 0 &&
    (nativeRuntime.mixedAudioSampleCount ?? 0) > 0 &&
    (nativeRuntime.mixedAudioLevelUpdatedAt ?? 0) > 0 &&
    (nativeRuntime.mixedAudioClippedSampleCount ?? 0) === 0
  );
};

const hasNativeRuntimeIosReplayKitCompositorProof = (
  nativeRuntime: StreamSessionNativeRuntimeSummary | null | undefined
): boolean => {
  if (!nativeRuntime || nativeRuntime.platform !== "ios" || nativeRuntime.compositionAppliedCount <= 0) {
    return true;
  }

  return (
    nativeRuntime.runtimeCompositorBackend === "ios-replaykit-coregraphics" &&
    nativeRuntime.runtimeCompositedFrameCount > 0 &&
    nativeRuntime.runtimeCompositionFailureCount === 0
  );
};

const hasNativeRuntimeIosAppGroupStillImageProof = (
  nativeRuntime: StreamSessionNativeRuntimeSummary | null | undefined,
  expectedPlatform: StreamValidationDevicePlatform
): boolean => {
  if (!nativeRuntime || expectedPlatform !== "ios" || nativeRuntime.stillImageAssetCount <= 0) {
    return true;
  }

  return (
    nativeRuntime.stillImageAssetAppGroupCount >= nativeRuntime.stillImageAssetCount &&
    nativeRuntime.stillImageAssetAppGroupLoadedCount >= nativeRuntime.stillImageAssetCount &&
    nativeRuntime.stillImageAssetAppGroupDecodedCount >= nativeRuntime.stillImageAssetCount &&
    nativeRuntime.stillImageAssetAppGroupDecodedPixelCount > 0 &&
    nativeRuntime.stillImageAssetAppGroupCompositedCount >= nativeRuntime.stillImageAssetCount &&
    nativeRuntime.stillImageAssetAppGroupCompositedPixelCount > 0
  );
};

const hasNativeRuntimeLive2DPoseProof = (
  nativeRuntime: StreamSessionNativeRuntimeSummary | null | undefined
): boolean => {
  if (!nativeRuntime || nativeRuntime.live2dSourceCount <= 0) {
    return true;
  }

  return (
    nativeRuntime.live2dPosePayloadCount >= nativeRuntime.live2dSourceCount &&
    nativeRuntime.live2dActivePoseCount >= nativeRuntime.live2dSourceCount &&
    nativeRuntime.live2dMissingPoseCount === 0
  );
};

const hasNativeRuntimeLive2DRendererProof = (
  nativeRuntime: StreamSessionNativeRuntimeSummary | null | undefined,
  expectedPlatform: StreamValidationDevicePlatform
): boolean =>
  !nativeRuntime || hasLive2DReleaseProof(
    {
      ...nativeRuntime,
      status: nativeRuntime.compositionStatus,
      appliedCount: nativeRuntime.compositionAppliedCount,
      skippedCount: nativeRuntime.compositionSkippedCount,
      skippedKinds: nativeRuntime.compositionSkippedKinds,
      message: nativeRuntime.summary
    },
    expectedPlatform
  );

const hasNativeRuntimeLive2DReleaseProof = (
  nativeRuntime: StreamSessionNativeRuntimeSummary | null | undefined,
  expectedPlatform: StreamValidationDevicePlatform
): boolean => hasNativeRuntimeLive2DRendererProof(nativeRuntime, expectedPlatform);

const hasNativeRuntimeVrmReleaseProof = (
  nativeRuntime: StreamSessionNativeRuntimeSummary | null | undefined
): boolean => {
  if (!nativeRuntime || nativeRuntime.vrmSourceCount <= 0) {
    return true;
  }

  return (
    nativeRuntime.vrmRendererStatus === "ready" &&
    isProductionVrmRendererBackend(nativeRuntime.platform, nativeRuntime.vrmRendererBackend) &&
    nativeRuntime.vrmRenderedSourceCount >= nativeRuntime.vrmSourceCount &&
    nativeRuntime.vrmRenderMissingCount === 0 &&
    nativeRuntime.vrmRenderFailureCount === 0 &&
    nativeRuntime.vrmActivePoseCount >= nativeRuntime.vrmSourceCount &&
    nativeRuntime.vrmMissingPoseCount === 0 &&
    nativeRuntime.vrmModelLoadedCount > 0 &&
    nativeRuntime.vrmHumanoidBoneCount > 0 &&
    nativeRuntime.vrmExpressionCount > 0 &&
    nativeRuntime.vrmMeshPrimitiveCount > 0 &&
    nativeRuntime.vrmSkinnedMeshPrimitiveCount > 0 &&
    nativeRuntime.vrmSkinJointCount > 0 &&
    nativeRuntime.vrmPositionAccessorCount > 0 &&
    nativeRuntime.vrmVertexCount > 0 &&
    nativeRuntime.vrmSkinningAttributePrimitiveCount >= nativeRuntime.vrmSkinnedMeshPrimitiveCount &&
    nativeRuntime.vrmTrianglePrimitiveCount >= nativeRuntime.vrmMeshPrimitiveCount &&
    nativeRuntime.vrmUnsupportedPrimitiveModeCount === 0 &&
    nativeRuntime.vrmUnsupportedImageMimeCount === 0 &&
    (nativeRuntime.vrmImageCount === 0 || nativeRuntime.vrmTexcoordAccessorCount > 0) &&
    nativeRuntime.vrmPoseBoneUnsupportedCount === 0 &&
    nativeRuntime.vrmPoseExpressionUnsupportedCount === 0
  );
};

interface NativeRuntimePreviewReadiness {
  platformMatches: boolean;
  publisherReady: boolean;
  encoderReady: boolean;
  encoderOutputReady: boolean;
  videoFrameIntervalReady: boolean;
  compositorReady: boolean;
  playbackAudioReady: boolean;
  stillImageOverlayReady: boolean;
  iosAppGroupStillImageReady: boolean;
  live2dPoseReady: boolean;
  live2dRendererReady: boolean;
  vrmRendererReady: boolean;
  pass: boolean;
}

const createNativeRuntimePreviewSummary = (
  nativeRuntime: StreamSessionNativeRuntimeSummary,
  expectedPlatform: StreamValidationDevicePlatform,
  platformMatches: boolean,
  status: StreamValidationFeatureStatus
): string => {
  const platform = platformMatches ? nativeRuntime.platform : `${nativeRuntime.platform} for ${expectedPlatform}`;
  const playback = assessAndroidPlaybackCapture(nativeRuntime);
  return `Native runtime ${status}: ${platform} / publisher ${nativeRuntime.publisherState || nativeRuntime.runtimeStatus || "-"} / encoders ${nativeRuntime.videoEncoderBackend}/${nativeRuntime.audioEncoderBackend} / output ${nativeRuntime.encoderProbeVideoWidth}x${nativeRuntime.encoderProbeVideoHeight}@${nativeRuntime.encoderProbeVideoFps} probe ${nativeRuntime.encoderProbeStatus} measured ${nativeRuntime.encoderProbeVideoMeasuredFps}fps/${nativeRuntime.encoderProbeVideoMeasuredFrameIntervalSampleCount} samples active instances ${nativeRuntime.encoderProbeActiveEncoderInstancesVerified ? "verified" : "unverified"} encoded ${nativeRuntime.encoderProbeVideoEncodedOutputCount} video ${nativeRuntime.encoderProbeAudioEncodedOutputCount} audio / sent ${nativeRuntime.sentVideoFrames} video ${nativeRuntime.sentAudioFrames} audio / bytes ${nativeRuntime.bytesWritten} / compositor ${nativeRuntime.runtimeCompositorBackend} ${nativeRuntime.runtimeCompositedFrameCount} frames ${nativeRuntime.runtimeCompositionFailureCount} failures / playback ${nativeRuntime.playbackCaptureStatus ?? "unavailable"} ${nativeRuntime.playbackCaptureBackend ?? "none"} ${playback.durationSeconds.toFixed(1)}s drop ${(playback.dropRatio * 100).toFixed(1)}% underrun ${(playback.underrunRatio * 100).toFixed(1)}% buffered ${Number.isFinite(playback.bufferedMs) ? `${Math.round(playback.bufferedMs)}ms` : "n/a"} / app audio ${nativeRuntime.appAudioSampleCount ?? 0} samples peak ${Math.round((nativeRuntime.appAudioPeakLevel ?? 0) * 100)}% / mixed audio ${nativeRuntime.mixedAudioSampleCount ?? 0} samples / overlays ${nativeRuntime.compositionAppliedCount} applied ${nativeRuntime.compositionSkippedCount} skipped / still-image ${nativeRuntime.stillImageAssetCompositedCount}/${nativeRuntime.stillImageAssetCount} composited pixels ${nativeRuntime.stillImageAssetCompositedPixelCount} / app-group ${nativeRuntime.stillImageAssetAppGroupCompositedCount}/${nativeRuntime.stillImageAssetAppGroupCount} composited pixels ${nativeRuntime.stillImageAssetAppGroupCompositedPixelCount} / video interval ${nativeRuntime.videoFrameIntervalSampleCount} samples.`;
};

const createNativeRuntimePreviewRecommendation = (
  nativeRuntime: StreamSessionNativeRuntimeSummary,
  expectedPlatform: StreamValidationDevicePlatform,
  readiness: NativeRuntimePreviewReadiness
): string => {
  if (readiness.pass) {
    return "Native publisher and compositor proof is ready for this validation recording. Keep the same device, scene, destination, and private ingest while recording evidence.";
  }
  if (!readiness.platformMatches) {
    return `The latest native runtime proof is from ${nativeRuntime.platform}; select ${nativeRuntime.platform} in the recorder or rerun the private stream on ${expectedPlatform} before recording evidence.`;
  }
  if (nativeRuntime.status === "fail") {
    return nativeRuntime.recommendation;
  }
  if (!readiness.publisherReady) {
    return "Keep the native private stream running until publisher telemetry shows non-zero sent video frames, sent audio frames, and bytes written.";
  }
  if (!readiness.encoderReady) {
    return "Use the production native encoder path before recording evidence: VideoToolbox/AudioToolbox on iOS or MediaCodec H.264/AAC on Android.";
  }
  if (!readiness.encoderOutputReady) {
    return "Keep the requested quality unchanged and rerun the private stream until the native encoder probe reports passing video/audio configuration with the exact requested width, height, and FPS.";
  }
  if (!readiness.videoFrameIntervalReady) {
    return "Wait for native video frame interval samples so average, max, and jitter proof are retained with the validation run.";
  }
  if (!readiness.compositorReady) {
    return expectedPlatform === "android"
      ? "Use Android direct MediaCodec Canvas mode and repeat validation until android-canvas-mediacodec reports composited frames above zero with zero composition failures."
      : "Repeat iOS ReplayKit validation until ios-replaykit-coregraphics reports composited frames above zero with zero composition failures.";
  }
  if (!readiness.playbackAudioReady) {
    return "Play eligible game/media audio during Android direct MediaCodec validation until at least two seconds of capture, no more than 1% drops, 5% underruns, 100 ms buffering, fresh app/final-mix PCM, a non-zero app peak, and zero mixed clipping are retained.";
  }
  if (!readiness.stillImageOverlayReady) {
    return "Repeat validation with the current scene until every required still-image/avatar asset is loaded, decoded, composited, and has non-zero composited pixel proof.";
  }
  if (!readiness.iosAppGroupStillImageReady) {
    return "Prepare iOS still-image/avatar assets into App Group storage and repeat ReplayKit validation until App Group loaded, decoded, composited, and pixel counters are non-zero.";
  }
  if (!readiness.live2dPoseReady) {
    return "Repeat validation after the native runtime reports active Live2D pose payloads for every visible Live2D source.";
  }
  if (!readiness.live2dRendererReady) {
    return "Repeat validation after the licensed native Cubism renderer verifies its SDK, loads every Live2D model, applies pose data, and reports non-zero rendered pixels.";
  }
  if (!readiness.vrmRendererReady) {
    return "Repeat validation after the native VRM renderer reports loaded models, rendered sources, production renderer backend, and compatible bone/expression pose application.";
  }
  return nativeRuntime.recommendation;
};

interface ValidationNativeRuntimeEvidence {
  runtime: StreamSessionNativeRuntimeSummary;
  sessionId: string;
  startedAt: string;
  endedAt: string;
  retainedSummary: StreamDiagnostics["session"]["lastSummary"];
}

const createValidationNativeRuntimeEvidence = (
  diagnostics: StreamDiagnostics,
  now: Date
): ValidationNativeRuntimeEvidence | null => {
  const retainedSummary = isRecentSessionSummary(diagnostics.session.lastSummary, now)
    ? diagnostics.session.lastSummary
    : null;
  const retainedRuntime = normalizeNativeRuntimeSessionSummary(retainedSummary?.nativeRuntime);
  const streamHasCurrentSession =
    diagnostics.telemetry.streamStatus !== "idle" || diagnostics.session.summaryPending;
  if (!streamHasCurrentSession && retainedSummary && retainedRuntime) {
    return {
      runtime: alignNativeRuntimeWithComposition(retainedRuntime, diagnostics.nativeComposition),
      sessionId: retainedSummary.id,
      startedAt: retainedSummary.startedAt,
      endedAt: retainedSummary.endedAt,
      retainedSummary
    };
  }

  const currentTelemetry = diagnostics.nativeRuntime;
  const currentRuntime = isRecentEpochMilliseconds(currentTelemetry?.updatedAt, now)
    ? createNativeRuntimeSessionSummary(currentTelemetry)
    : null;
  if (currentTelemetry && currentRuntime) {
    const endedAtMs = Math.min(now.getTime() + nativeRuntimeEvidenceFutureSkewMs, currentTelemetry.updatedAt);
    const startedAtMs = endedAtMs - Math.max(0, currentTelemetry.elapsedSeconds) * 1_000;
    const startedAt = new Date(startedAtMs).toISOString();
    const endedAt = new Date(endedAtMs).toISOString();
    return {
      runtime: alignNativeRuntimeWithComposition(currentRuntime, diagnostics.nativeComposition),
      sessionId: `active:${currentRuntime.platform}:${startedAt}`,
      startedAt,
      endedAt,
      retainedSummary: null
    };
  }

  if (streamHasCurrentSession) {
    return null;
  }
  if (!retainedSummary || !retainedRuntime) {
    return null;
  }
  return {
    runtime: alignNativeRuntimeWithComposition(retainedRuntime, diagnostics.nativeComposition),
    sessionId: retainedSummary.id,
    startedAt: retainedSummary.startedAt,
    endedAt: retainedSummary.endedAt,
    retainedSummary
  };
};

const alignNativeRuntimeWithComposition = (
  nativeRuntime: StreamSessionNativeRuntimeSummary,
  nativeComposition: StreamDiagnostics["nativeComposition"]
): StreamSessionNativeRuntimeSummary => {
  if (nativeComposition.status === "fail") {
    return addNativeRuntimeCompositionReview(
      nativeRuntime,
      "fail",
      `Native composition preflight failed: ${nativeComposition.summary}`,
      nativeComposition.recommendedNextStep
    );
  }

  if (nativeComposition.status === "warn") {
    return addNativeRuntimeCompositionReview(
      nativeRuntime,
      "warn",
      `Native composition preflight needs review: ${nativeComposition.summary}`,
      nativeComposition.recommendedNextStep
    );
  }

  if (nativeComposition.coverage !== "native-overlays") {
    return nativeRuntime;
  }

  const expectedNativeOverlayCount = nativeComposition.nativeOverlayCount;
  const expectedStillImageCount = nativeComposition.stillImageOverlayCount;
  const expectedTextOverlayCount = nativeComposition.textOverlayCount;
  const expectedCaptionOverlayCount = nativeComposition.captionOverlayCount;
  const expectedChatOverlayCount = nativeComposition.chatOverlayCount;
  const appliedCaptionOverlayCount = countKind(nativeRuntime.compositionAppliedKinds, "caption");
  const appliedTextOverlayCount = countKind(nativeRuntime.compositionAppliedKinds, "text") + appliedCaptionOverlayCount;
  const appliedChatOverlayCount = countKind(nativeRuntime.compositionAppliedKinds, "chat");
  const requiresStillImageProof = expectedStillImageCount > 0;
  const overlayApplied = nativeRuntime.compositionStatus === "applied";
  const runtimeAppliedEnoughOverlays = nativeRuntime.compositionAppliedCount >= expectedNativeOverlayCount;
  const runtimeAppliedTextOverlays = appliedTextOverlayCount >= expectedTextOverlayCount;
  const runtimeAppliedCaptionOverlays = appliedCaptionOverlayCount >= expectedCaptionOverlayCount;
  const runtimeAppliedChatOverlays = appliedChatOverlayCount >= expectedChatOverlayCount;
  const runtimeSkippedClean = nativeRuntime.compositionSkippedCount === 0;
  const runtimeDeclaredEnoughAssets = nativeRuntime.stillImageAssetCount >= expectedStillImageCount;
  const runtimeLoadedEnoughAssets = nativeRuntime.stillImageAssetLoadedCount >= expectedStillImageCount;
  const runtimeDecodedEnoughAssets = nativeRuntime.stillImageAssetDecodedCount >= expectedStillImageCount;
  const runtimeDecodedPixelProof = !requiresStillImageProof || nativeRuntime.stillImageAssetDecodedPixelCount > 0;
  const runtimeCompositedEnoughAssets = nativeRuntime.stillImageAssetCompositedCount >= expectedStillImageCount;
  const runtimeCompositedPixelProof = !requiresStillImageProof || nativeRuntime.stillImageAssetCompositedPixelCount > 0;
  const runtimeFrameProof =
    nativeRuntime.platform === "ios"
      ? nativeRuntime.runtimeCompositorBackend === "ios-replaykit-coregraphics" &&
        nativeRuntime.runtimeCompositedFrameCount > 0 &&
        nativeRuntime.runtimeCompositionFailureCount === 0
      : nativeRuntime.platform !== "android" ||
        !isProductionNativeVideoEncoderBackend(nativeRuntime.platform, nativeRuntime.videoEncoderBackend) ||
        (nativeRuntime.runtimeCompositorBackend === "android-canvas-mediacodec" &&
          nativeRuntime.runtimeCompositedFrameCount > 0 &&
          nativeRuntime.runtimeCompositionFailureCount === 0);

  if (
    overlayApplied &&
    runtimeAppliedEnoughOverlays &&
    runtimeAppliedTextOverlays &&
    runtimeAppliedCaptionOverlays &&
    runtimeAppliedChatOverlays &&
    runtimeSkippedClean &&
    runtimeDeclaredEnoughAssets &&
    runtimeLoadedEnoughAssets &&
    runtimeDecodedEnoughAssets &&
    runtimeDecodedPixelProof &&
    runtimeCompositedEnoughAssets &&
    runtimeCompositedPixelProof &&
    runtimeFrameProof
  ) {
    return nativeRuntime;
  }

  return addNativeRuntimeCompositionReview(
    nativeRuntime,
    "warn",
    `Native runtime did not prove the current scene overlays: composition ${nativeRuntime.compositionStatus}, applied ${nativeRuntime.compositionAppliedCount}/${expectedNativeOverlayCount} overlays, text ${appliedTextOverlayCount}/${expectedTextOverlayCount}, caption ${appliedCaptionOverlayCount}/${expectedCaptionOverlayCount}, chat ${appliedChatOverlayCount}/${expectedChatOverlayCount}, skipped ${nativeRuntime.compositionSkippedCount}, still-image assets ${nativeRuntime.stillImageAssetLoadedCount}/${expectedStillImageCount} loaded, decoded ${nativeRuntime.stillImageAssetDecodedCount}/${expectedStillImageCount}, decoded pixels ${nativeRuntime.stillImageAssetDecodedPixelCount}, composited ${nativeRuntime.stillImageAssetCompositedCount}/${expectedStillImageCount}, composited pixels ${nativeRuntime.stillImageAssetCompositedPixelCount}, frame compositor ${nativeRuntime.runtimeCompositorBackend}, composited frames ${nativeRuntime.runtimeCompositedFrameCount}, composition failures ${nativeRuntime.runtimeCompositionFailureCount}.`,
    "Repeat physical validation with the current scene and retain native compositor telemetry showing every native overlay kind applied, including all text, caption, and chat overlays, zero skipped overlays, all required still-image assets decoded/composited to non-zero pixels, iOS ReplayKit/CoreGraphics composited frames above zero when iOS overlays are active, and Android direct MediaCodec Canvas composited frames above zero with zero composition failures."
  );
};

const countKind = (kinds: string[] | null | undefined, expectedKind: string): number =>
  (kinds ?? []).filter((kind) => kind === expectedKind).length;

const addNativeRuntimeCompositionReview = (
  nativeRuntime: StreamSessionNativeRuntimeSummary,
  status: StreamSessionNativeRuntimeSummary["status"],
  summary: string,
  recommendation: string
): StreamSessionNativeRuntimeSummary => ({
  ...nativeRuntime,
  status: strongestNativeRuntimeStatus(nativeRuntime.status, status),
  issueCount: nativeRuntime.issueCount + 1,
  summary: `${nativeRuntime.summary} ${summary}`,
  recommendation: nativeRuntime.status === "fail" ? nativeRuntime.recommendation : recommendation
});

const strongestNativeRuntimeStatus = (
  current: StreamSessionNativeRuntimeSummary["status"],
  next: StreamSessionNativeRuntimeSummary["status"]
): StreamSessionNativeRuntimeSummary["status"] => {
  if (current === "fail" || next === "fail") {
    return "fail";
  }
  if (current === "warn" || next === "warn") {
    return "warn";
  }
  return "pass";
};

const isMonitorHoldEvidencePass = (monitorHold: StreamValidationMonitorHoldSummary | null | undefined): boolean =>
  monitorHold?.status === "pass" &&
  monitorHold.sampleCount >= minimumValidationMonitorSampleCount &&
  monitorHold.durationSeconds >= minimumValidationMonitorDurationSeconds &&
  monitorHold.stability === "stable" &&
  monitorHold.droppedFrameIncrease === 0 &&
  monitorHold.observedReconnectAttempts === 0;

const isFeatureEvidencePass = (
  feature: { status: StreamValidationFeatureStatus } | null | undefined
): boolean => feature?.status === "pass";

const isChatReadoutEvidencePass = (chatReadout: StreamValidationChatReadoutSummary | null | undefined): boolean =>
  chatReadout?.status === "pass" &&
  chatReadout.platformChatEnabled === true &&
  chatReadout.readerEnabled === true &&
  chatReadout.connectionPhase === "connected" &&
  normalizeText(chatReadout.connectionLabel, "") !== "" &&
  normalizeText(chatReadout.connectionMessage, "") !== "" &&
  chatReadout.spokenMessageCount > 0 &&
  chatReadout.speechFailureCount === 0;

const hasHealthyNativeMonitorRecovery = (
  audio:
    | Pick<
        StreamValidationAudioSummary,
        "nativeMonitorRunning" | "monitorRecoveryFailureCount" | "monitorSuspended"
      >
    | null
    | undefined
): boolean =>
  audio?.nativeMonitorRunning === true &&
  audio.monitorSuspended === false &&
  audio.monitorRecoveryFailureCount === 0;

const isDuckingActivityEvidencePass = (
  audio:
    | Pick<
        StreamValidationAudioSummary,
        "duckingEnabled" | "duckingAttenuationDb" | "duckingSupported" | "duckedFrames" | "maximumDuckingReductionDb"
      >
    | null
    | undefined
): boolean =>
  !audio?.duckingEnabled ||
  audio.duckingAttenuationDb <= 0 ||
  (audio.duckingSupported && audio.duckedFrames > 0 && audio.maximumDuckingReductionDb > 0);

const isRetainedMicActivityEvidencePass = (
  audio:
    | Pick<
        StreamValidationAudioSummary,
        | "micExpected"
        | "micActivityStatus"
        | "micActivitySource"
        | "micActivityObservationCount"
        | "micActivityPeakLevel"
        | "micActivityActivePercent"
        | "micActivitySessionId"
        | "micActivityObservedAt"
        | "micActivitySessionStartedAt"
        | "micActivitySessionEndedAt"
        | "micActivityFreshAtEnd"
      >
    | null
    | undefined,
  expectedSession?: ValidationMicActivitySessionContext
): boolean =>
  Boolean(
    audio &&
      audio.micActivitySessionId &&
      audio.micActivitySessionStartedAt &&
      audio.micActivitySessionEndedAt &&
      isBroadcastMicActivityProofPass({
        micExpected: audio.micExpected,
        activityStatus: audio.micActivityStatus,
        activitySource: audio.micActivitySource,
        observationCount: audio.micActivityObservationCount,
        peakLevel: audio.micActivityPeakLevel,
        activePercent: audio.micActivityActivePercent
      }) &&
      isMicActivityProofProvenancePass({
        proof: {
          micExpected: audio.micExpected,
          activityStatus: audio.micActivityStatus,
          activitySource: audio.micActivitySource,
          observationCount: audio.micActivityObservationCount,
          peakLevel: audio.micActivityPeakLevel,
          activePercent: audio.micActivityActivePercent
        },
        sessionId: audio.micActivitySessionId,
        observedAt: audio.micActivityObservedAt,
        sessionStartedAt: audio.micActivitySessionStartedAt,
        sessionEndedAt: audio.micActivitySessionEndedAt,
        freshAtEnd: audio.micActivityFreshAtEnd,
        expectedSessionId: expectedSession ? expectedSession.sessionId : audio.micActivitySessionId,
        expectedSessionStartedAt: expectedSession
          ? expectedSession.startedAt
          : audio.micActivitySessionStartedAt,
        expectedSessionEndedAt: expectedSession ? expectedSession.endedAt : audio.micActivitySessionEndedAt,
        evidenceCreatedAt: expectedSession?.createdAt
      })
  );

const isAudioEvidencePass = (audio: StreamValidationAudioSummary | null | undefined): boolean =>
  audio?.status === "pass" &&
  isRetainedMicActivityEvidencePass(audio) &&
  audio.micEffectsSettingsSource === "native-applied" &&
  audio.micEffectsSettingsMatchProfile === true &&
  audio.nativeMonitorReported &&
  audio.nativeMonitorWrittenFrames > 0 &&
  audio.nativeMonitorWrittenBuffers > 0 &&
  audio.nativeMonitorDroppedFrames === 0 &&
  audio.nativeMonitorDroppedBuffers === 0 &&
  hasHealthyNativeMonitorRecovery(audio) &&
  audio.nativeMonitorRouteMatchesOutput &&
  audio.monitorLatencyStatus === "pass" &&
  audio.monitorLatencyMs !== null &&
  isDuckingActivityEvidencePass(audio) &&
  (!audio.monitorHeadphonesOnly || audio.nativeMonitorHeadphonesConnected);

const createPlatformPublishingValidationFreshness = (
  diagnostics: StreamDiagnostics,
  now: Date
): PlatformPublishingFreshness =>
  assessPlatformPublishingFreshness(
    {
      platform: resolvePlatformPublishingFreshnessPlatform(diagnostics.target.platform),
      youtube: diagnostics.platformPublishing.youtube,
      twitch: diagnostics.platformPublishing.twitch
    },
    now
  );

const getRunPlatformPublishingFreshness = (run: StreamValidationRun | null | undefined): PlatformPublishingFreshness =>
  run?.platformPublishingFreshness ??
  assessPlatformPublishingFreshness(
    {
      platform: resolvePlatformPublishingFreshnessPlatform(run?.targetPlatform),
      youtube: run?.platformPublishing?.youtube ?? null,
      twitch: run?.platformPublishing?.twitch ?? null
    },
    run?.createdAt ? new Date(run.createdAt) : new Date(0)
  );

const getPlatformPublishingObservedAgeMinutes = (createdAt: string, checkedAt: string): number | null => {
  const createdAtMs = Date.parse(createdAt);
  const checkedAtMs = Date.parse(checkedAt);
  if (!Number.isFinite(createdAtMs) || !Number.isFinite(checkedAtMs)) {
    return null;
  }
  return Math.floor((createdAtMs - checkedAtMs) / 60_000);
};

const isPlatformPublishingFreshnessRequired = (freshness: PlatformPublishingFreshness): boolean =>
  freshness.status !== "not-applicable";

const isPlatformPublishingEvidencePass = (
  platformPublishing: StreamDiagnostics["platformPublishing"] | null | undefined,
  freshness: PlatformPublishingFreshness | null | undefined
): boolean => {
  if (!freshness) {
    return false;
  }
  if (!isPlatformPublishingFreshnessRequired(freshness)) {
    return true;
  }
  return platformPublishing?.status === "pass" && isPlatformPublishingFreshEnoughForRelease(freshness);
};

const isPlatformPublishingRunEvidencePass = (run: StreamValidationRun | null | undefined): boolean =>
  run ? isPlatformPublishingEvidencePass(run.platformPublishing, getRunPlatformPublishingFreshness(run)) : false;

const isPlatformIngestProofRequired = (run: StreamValidationRun | null | undefined): boolean => {
  const platform = resolvePlatformPublishingFreshnessPlatform(run?.targetPlatform);
  return platform === "youtube-live" || platform === "twitch";
};

const isPlatformIngestRunEvidencePass = (run: StreamValidationRun | null | undefined): boolean => {
  if (!run) {
    return false;
  }
  if (!isPlatformIngestProofRequired(run)) {
    return true;
  }
  return (
    isNativeRuntimeEvidencePass(run.nativeRuntime, run.devicePlatform) &&
    isPlatformPublishingRunEvidencePass(run) &&
    isPlatformPublishingRunTimestampConsistent(run)
  );
};

const isPlatformPublishingRunTimestampConsistent = (run: StreamValidationRun): boolean => {
  const freshness = getRunPlatformPublishingFreshness(run);
  const observedAgeMinutes = getPlatformPublishingObservedAgeMinutes(run.createdAt, freshness.checkedAt);
  if (observedAgeMinutes === null) {
    return false;
  }
  return (
    observedAgeMinutes >= 0 &&
    observedAgeMinutes <= platformPublishingDashboardMaxAgeMinutes &&
    typeof freshness.ageMinutes === "number" &&
    Number.isFinite(freshness.ageMinutes) &&
    Math.abs(observedAgeMinutes - freshness.ageMinutes) <= 1
  );
};

const getPlatformIngestEvidenceStatus = (
  run: StreamValidationRun | null | undefined
): "pass" | "warn" | "fail" => {
  if (isPlatformIngestRunEvidencePass(run)) {
    return "pass";
  }
  if (run?.result === "fail" || run?.nativeRuntime?.status === "fail" || run?.platformPublishing?.status === "fail") {
    return "fail";
  }
  return "warn";
};

const getLatestPlatformPublishingFreshness = (runs: StreamValidationRun[]): PlatformPublishingFreshness | null => {
  for (const run of runs) {
    const freshness = getRunPlatformPublishingFreshness(run);
    if (isPlatformPublishingFreshnessRequired(freshness)) {
      return freshness;
    }
  }
  return null;
};

const createEvidenceSummary = (
  status: StreamValidationEvidenceSummary["status"],
  counts: {
    totalRuns: number;
    eligibleRunCount: number;
    staleRunCount: number;
    passCount: number;
    warningCount: number;
    failureCount: number;
    iosPass: boolean;
    androidPass: boolean;
    physicalDeviceIosPass: boolean;
    physicalDeviceAndroidPass: boolean;
    androidPublisherModeAndroidPass: boolean;
    nativeRuntimeIosPass: boolean;
    nativeRuntimeAndroidPass: boolean;
    monitorHoldIosPass: boolean;
    monitorHoldAndroidPass: boolean;
    faceTrackingIosPass: boolean;
    faceTrackingAndroidPass: boolean;
    audioIosPass: boolean;
    audioAndroidPass: boolean;
    chatReadoutIosPass: boolean;
    chatReadoutAndroidPass: boolean;
    platformPublishingIosPass: boolean;
    platformPublishingAndroidPass: boolean;
    platformIngestIosPass: boolean;
    platformIngestAndroidPass: boolean;
    appBuildMismatch: boolean;
    iosAppBuild: string | null;
    androidAppBuild: string | null;
    consistentAppBuild: string | null;
    maxAgeDays: number;
  }
): string => {
  if (status === "none") {
    return "No physical validation runs retained yet.";
  }
  if (status === "stale") {
    return `Retained validation evidence is stale or does not match this target; no eligible run is within ${counts.maxAgeDays} days.`;
  }
  if (status === "failing") {
    return `${counts.failureCount} failed validation run${counts.failureCount === 1 ? "" : "s"} retained.`;
  }
  if (status === "ready") {
    return `Fresh physical validation baseline retained for iOS and Android on build ${counts.consistentAppBuild ?? "-"} across ${counts.eligibleRunCount} eligible run${counts.eligibleRunCount === 1 ? "" : "s"}.`;
  }
  if (counts.appBuildMismatch) {
    return `Physical validation app builds do not match: iOS ${counts.iosAppBuild ?? "-"} / Android ${counts.androidAppBuild ?? "-"}.`;
  }
  if (counts.iosPass && counts.androidPass && (!counts.physicalDeviceIosPass || !counts.physicalDeviceAndroidPass)) {
    return `Physical validation is partial: iOS and Android passed, but retained device identity is incomplete: iOS ${counts.physicalDeviceIosPass ? "pass" : "missing physical-device proof"} / Android ${counts.physicalDeviceAndroidPass ? "pass" : "missing physical-device proof"}.`;
  }
  if (counts.iosPass && counts.androidPass && !counts.androidPublisherModeAndroidPass) {
    return "Physical validation is partial: Android passed, but the retained Android run did not use the direct MediaCodec publisher path.";
  }
  if (counts.iosPass && counts.androidPass && (!counts.nativeRuntimeIosPass || !counts.nativeRuntimeAndroidPass)) {
    return `Physical validation is partial: iOS and Android passed, but retained native publisher/compositor evidence is incomplete: iOS ${counts.nativeRuntimeIosPass ? "pass" : "missing native runtime proof"} / Android ${counts.nativeRuntimeAndroidPass ? "pass" : "missing native runtime proof"}.`;
  }
  if (counts.iosPass && counts.androidPass && (!counts.monitorHoldIosPass || !counts.monitorHoldAndroidPass)) {
    return `Physical validation is partial: iOS and Android passed, but retained stable monitor-hold evidence is incomplete: iOS ${counts.monitorHoldIosPass ? "pass" : "missing stable hold"} / Android ${counts.monitorHoldAndroidPass ? "pass" : "missing stable hold"}.`;
  }
  if (counts.iosPass && counts.androidPass && (!counts.faceTrackingIosPass || !counts.faceTrackingAndroidPass)) {
    return `Physical validation is partial: iOS and Android passed, but retained VTuber avatar-motion evidence is incomplete: iOS ${counts.faceTrackingIosPass ? "pass" : "missing"} / Android ${counts.faceTrackingAndroidPass ? "pass" : "missing"}.`;
  }
  if (counts.iosPass && counts.androidPass && (!counts.audioIosPass || !counts.audioAndroidPass)) {
    return `Physical validation is partial: iOS and Android passed, but retained mic FX/headphone monitor evidence is incomplete: iOS ${counts.audioIosPass ? "pass" : "missing native self-monitor or latency proof"} / Android ${counts.audioAndroidPass ? "pass" : "missing native self-monitor or latency proof"}.`;
  }
  if (counts.iosPass && counts.androidPass && (!counts.chatReadoutIosPass || !counts.chatReadoutAndroidPass)) {
    return `Physical validation is partial: iOS and Android passed, but retained chat readout evidence is incomplete: iOS ${counts.chatReadoutIosPass ? "pass" : "missing"} / Android ${counts.chatReadoutAndroidPass ? "pass" : "missing"}.`;
  }
  if (counts.iosPass && counts.androidPass && (!counts.platformPublishingIosPass || !counts.platformPublishingAndroidPass)) {
    return `Physical validation is partial: iOS and Android passed, but retained YouTube/Twitch dashboard evidence is incomplete: iOS ${counts.platformPublishingIosPass ? "pass" : "missing fresh dashboard proof"} / Android ${counts.platformPublishingAndroidPass ? "pass" : "missing fresh dashboard proof"}.`;
  }
  if (counts.iosPass && counts.androidPass && (!counts.platformIngestIosPass || !counts.platformIngestAndroidPass)) {
    return `Physical validation is partial: iOS and Android passed, but retained YouTube/Twitch ingest handoff proof is incomplete: iOS ${counts.platformIngestIosPass ? "pass" : "missing same-run send/receive proof"} / Android ${counts.platformIngestAndroidPass ? "pass" : "missing same-run send/receive proof"}.`;
  }
  const covered = [counts.iosPass ? "iOS" : null, counts.androidPass ? "Android" : null].filter(Boolean).join(" and ");
  return covered
    ? `Physical validation is partial: ${covered} passed, remaining platform still needs evidence.`
    : `${counts.passCount} pass and ${counts.warningCount} warning validation run${counts.totalRuns === 1 ? "" : "s"} retained.`;
};

const createEvidenceRecommendation = (
  status: StreamValidationEvidenceSummary["status"],
  latestRun: StreamValidationRun | null,
  context: {
    appBuildMismatch: boolean;
    maxAgeDays: number;
    iosPass: boolean;
    androidPass: boolean;
    physicalDeviceIosPass: boolean;
    physicalDeviceAndroidPass: boolean;
    androidPublisherModeAndroidPass: boolean;
    nativeRuntimeIosPass: boolean;
    nativeRuntimeAndroidPass: boolean;
    monitorHoldIosPass: boolean;
    monitorHoldAndroidPass: boolean;
    faceTrackingIosPass: boolean;
    faceTrackingAndroidPass: boolean;
    audioIosPass: boolean;
    audioAndroidPass: boolean;
    chatReadoutIosPass: boolean;
    chatReadoutAndroidPass: boolean;
    platformPublishingIosPass: boolean;
    platformPublishingAndroidPass: boolean;
    platformIngestIosPass: boolean;
    platformIngestAndroidPass: boolean;
  }
): string => {
  if (status === "ready") {
    return "Keep iOS and Android validation runs updated for every release candidate.";
  }
  if (status === "failing") {
    return latestRun?.recommendation ?? "Fix the failed physical validation run before public launch.";
  }
  if (context.appBuildMismatch) {
    return "Record fresh iOS and Android validation passes on the same release-candidate build.";
  }
  if (context.iosPass && context.androidPass && (!context.physicalDeviceIosPass || !context.physicalDeviceAndroidPass)) {
    return "Record fresh iOS and Android validation runs with explicit real device model/name and OS version, not Simulator, Emulator, browser, or generic test-device labels.";
  }
  if (context.iosPass && context.androidPass && !context.androidPublisherModeAndroidPass) {
    return "Switch Android publisher mode to direct MediaCodec and repeat the Android physical validation run before release approval.";
  }
  if (context.iosPass && context.androidPass && (!context.nativeRuntimeIosPass || !context.nativeRuntimeAndroidPass)) {
    return "Record fresh iOS and Android validation runs with native publisher/compositor telemetry showing sent video/audio frames, bytes written, clean compositor state, and all still-image assets loaded.";
  }
  if (context.iosPass && context.androidPass && (!context.monitorHoldIosPass || !context.monitorHoldAndroidPass)) {
    return `Record fresh iOS and Android validation runs with at least ${minimumValidationMonitorDurationSeconds}s / ${minimumValidationMonitorSampleCount} samples of stable bitrate/FPS telemetry and no drops or reconnects.`;
  }
  if (context.iosPass && context.androidPass && (!context.faceTrackingIosPass || !context.faceTrackingAndroidPass)) {
    return "Record fresh iOS and Android validation runs with native camera tracking active and visible avatar motion applied.";
  }
  if (context.iosPass && context.androidPass && (!context.audioIosPass || !context.audioAndroidPass)) {
    return "Record fresh iOS and Android validation runs with current native PCM mic activity (or an intentionally muted mic), mic effects applied, native monitor write/drop proof retained, and measured monitor latency within budget.";
  }
  if (context.iosPass && context.androidPass && (!context.chatReadoutIosPass || !context.chatReadoutAndroidPass)) {
    return "Record fresh iOS and Android validation runs with YouTube/Twitch chat connected and readout speaking a sample message.";
  }
  if (context.iosPass && context.androidPass && (!context.platformPublishingIosPass || !context.platformPublishingAndroidPass)) {
    return "Record fresh iOS and Android validation runs after refreshing YouTube Live or Twitch dashboard status within 10 minutes and retaining the live/active proof.";
  }
  if (context.iosPass && context.androidPass && (!context.platformIngestIosPass || !context.platformIngestAndroidPass)) {
    return "Record fresh iOS and Android validation runs where the same run proves native video/audio frames were sent and YouTube Live or Twitch dashboard status was receiving ingest.";
  }
  if (status === "stale") {
    return `Repeat private RTMPS validation on physical iOS and Android devices; retained evidence expires after ${context.maxAgeDays} days.`;
  }
  if (status === "partial") {
    return "Run the missing iOS or Android private RTMPS validation pass and retain the result.";
  }
  return "Record private RTMPS validation runs from physical iOS and Android devices.";
};

const createEffectiveValidationResult = (
  result: StreamValidationRunResult,
  devicePlatform: StreamValidationDevicePlatform,
  androidPublisherMode: StreamValidationRun["androidPublisherMode"],
  physicalDeviceStatus: StreamValidationFeatureStatus,
  nativeRuntime: StreamSessionNativeRuntimeSummary | null,
  monitorHold: StreamValidationMonitorHoldSummary | null,
  faceTracking: StreamValidationFaceTrackingSummary | null,
  audio: StreamValidationAudioSummary | null,
  chatReadout: StreamValidationChatReadoutSummary | null,
  platformPublishing: StreamDiagnostics["platformPublishing"] | null,
  platformPublishingFreshness: PlatformPublishingFreshness | null
): StreamValidationRunResult => {
  if (
    result === "fail" ||
    physicalDeviceStatus === "fail" ||
    nativeRuntime?.status === "fail" ||
    monitorHold?.status === "fail" ||
    audio?.status === "fail" ||
    chatReadout?.status === "fail" ||
    platformPublishing?.status === "fail"
  ) {
    return "fail";
  }
  if (
    result === "warn" ||
    (devicePlatform === "android" && androidPublisherMode !== "mediacodec") ||
    physicalDeviceStatus !== "pass" ||
    !isNativeRuntimeEvidencePass(nativeRuntime, devicePlatform) ||
    !isMonitorHoldEvidencePass(monitorHold) ||
    nativeRuntime?.status === "warn" ||
    monitorHold?.status === "warn" ||
    monitorHold?.status === "pending" ||
    faceTracking?.status === "warn" ||
    isAvatarMotionEvidenceIncomplete(faceTracking, nativeRuntime, devicePlatform) ||
    !isAudioEvidencePass(audio) ||
    !isFeatureEvidencePass(chatReadout) ||
    platformPublishing?.status === "warn" ||
    !isPlatformPublishingEvidencePass(platformPublishing, platformPublishingFreshness)
  ) {
    return "warn";
  }
  return "pass";
};

const createRunSummary = (
  result: StreamValidationRunResult,
  deviceName: string,
  targetPlatform: string,
  checklistStatus: StreamDiagnostics["validation"]["status"],
  physicalDevice: Pick<StreamValidationRun, "physicalDeviceSummary">,
  nativeRuntime: StreamSessionNativeRuntimeSummary | null,
  monitorHold: StreamValidationMonitorHoldSummary | null,
  faceTracking: StreamValidationFaceTrackingSummary | null,
  audio: StreamValidationAudioSummary | null,
  chatReadout: StreamValidationChatReadoutSummary | null,
  qualityAutomation: StreamValidationQualityAutomationSummary | null,
  platformPublishing: StreamDiagnostics["platformPublishing"] | null,
  platformPublishingFreshness: PlatformPublishingFreshness | null
): string => {
  const prefix = result === "pass" ? "Passed" : result === "warn" ? "Needs review" : "Failed";
  return `${prefix} physical validation on ${deviceName} for ${targetPlatform}; checklist was ${checklistStatus}. ${physicalDevice.physicalDeviceSummary}${nativeRuntime ? ` ${nativeRuntime.summary}` : ""}${monitorHold ? ` ${monitorHold.summary}` : ""}${faceTracking && faceTracking.status !== "info" ? ` ${faceTracking.summary}` : ""}${audio ? ` ${audio.summary}` : ""}${chatReadout ? ` ${chatReadout.summary}` : ""}${qualityAutomation ? ` ${qualityAutomation.summary}` : ""}${platformPublishing && platformPublishing.status !== "info" ? ` ${platformPublishing.summary}` : ""}${platformPublishingFreshness && platformPublishingFreshness.status !== "not-applicable" ? ` ${platformPublishingFreshness.summary}` : ""}`;
};

const createRunRecommendation = (
  result: StreamValidationRunResult,
  fallbackRecommendation: string,
  devicePlatform: StreamValidationDevicePlatform,
  androidPublisherMode: StreamValidationRun["androidPublisherMode"],
  physicalDevice: Pick<StreamValidationRun, "physicalDeviceStatus" | "physicalDeviceRecommendation">,
  nativeRuntime: StreamSessionNativeRuntimeSummary | null,
  monitorHold: StreamValidationMonitorHoldSummary | null,
  faceTracking: StreamValidationFaceTrackingSummary | null,
  audio: StreamValidationAudioSummary | null,
  chatReadout: StreamValidationChatReadoutSummary | null,
  qualityAutomation: StreamValidationQualityAutomationSummary | null,
  platformPublishing: StreamDiagnostics["platformPublishing"] | null,
  platformPublishingFreshness: PlatformPublishingFreshness | null
): string => {
  if (physicalDevice.physicalDeviceStatus === "fail") {
    return physicalDevice.physicalDeviceRecommendation;
  }
  if (nativeRuntime?.status === "fail") {
    return nativeRuntime.recommendation;
  }
  if (monitorHold?.status === "fail") {
    return monitorHold.recommendation;
  }
  if (audio?.status === "fail") {
    return audio.recommendation;
  }
  if (chatReadout?.status === "fail") {
    return chatReadout.recommendation;
  }
  if (qualityAutomation?.status === "fail") {
    return qualityAutomation.recommendation;
  }
  if (platformPublishing?.status === "fail") {
    return platformPublishing.recommendation;
  }
  if (devicePlatform === "android" && androidPublisherMode !== "mediacodec") {
    return "Switch Android publisher mode to direct MediaCodec and repeat this Android validation run before release approval.";
  }
  if (result === "pass") {
    return "Keep this run as release-candidate evidence and repeat on the other mobile platform.";
  }
  if (result === "fail") {
    return "Fix the validation failure, then repeat a private RTMPS run before public launch.";
  }
  if (nativeRuntime?.status === "warn") {
    return nativeRuntime.recommendation;
  }
  if (faceTracking?.status === "warn") {
    return faceTracking.recommendation;
  }
  if (isAvatarMotionEvidenceIncomplete(faceTracking, nativeRuntime, devicePlatform)) {
    return "Record fresh iOS and Android validation runs with native camera tracking, ready native face-landmark confidence, and visible avatar motion backed by a ready PNGTuber rig or native VRM or Live2D renderer proof.";
  }
  if (audio && audio.status !== "pass" && !isAudioLatencyOnlyWarning(audio)) {
    return audio.recommendation;
  }
  if (chatReadout && chatReadout.status !== "pass") {
    return chatReadout.recommendation;
  }
  if (monitorHold && monitorHold.status !== "pass") {
    return monitorHold.recommendation;
  }
  if (qualityAutomation?.status === "warn") {
    return qualityAutomation.recommendation;
  }
  if (platformPublishing?.status === "warn") {
    return platformPublishing.recommendation;
  }
  if (!isPlatformPublishingEvidencePass(platformPublishing, platformPublishingFreshness) && platformPublishingFreshness) {
    return platformPublishingFreshness.recommendation;
  }
  if (physicalDevice.physicalDeviceStatus !== "pass") {
    return physicalDevice.physicalDeviceRecommendation;
  }
  if (audio && audio.status !== "pass") {
    return audio.recommendation;
  }
  if (nativeRuntime) {
    return "Record native publisher/compositor telemetry matching this validation device and showing sent video/audio frames, bytes written, clean compositor state, and all still-image assets loaded.";
  }
  return fallbackRecommendation;
};

const isAudioLatencyOnlyWarning = (audio: StreamValidationAudioSummary): boolean =>
  audio.status === "warn" &&
  audio.monitorLatencyStatus !== "pass" &&
  audio.micEffectsEnabled &&
  audio.monitorEnabled &&
  audio.monitorRouteStatus === "pass" &&
  isNativeMonitorProofPass(audio, audio.monitorHeadphonesOnly, audio.nativeMonitorRouteMatchesOutput);

const createMonitorHoldValidationSummary = (
  diagnostics: StreamDiagnostics,
  secrets: string[]
): StreamValidationMonitorHoldSummary => {
  const health = diagnostics.history.sampleCount > 0 ? diagnostics.history : diagnostics.session.lastSummary?.health ?? diagnostics.history;
  const outcome = diagnostics.session.lastSummary?.outcome ?? null;
  const status = createMonitorHoldStatus(health, outcome);
  const summary = createMonitorHoldSummary(health, status);
  const recommendation = createMonitorHoldRecommendation(health, status, outcome);

  return {
    status,
    sampleCount: health.sampleCount,
    durationSeconds: Math.floor(health.durationSeconds),
    stability: health.stability,
    averageBitrateKbps: health.averageBitrateKbps,
    minimumBitrateKbps: health.minimumBitrateKbps,
    averageFps: health.averageFps,
    minimumFps: health.minimumFps,
    droppedFrameIncrease: health.droppedFrameIncrease,
    observedReconnectAttempts: health.observedReconnectAttempts,
    summary: sanitizeStoredText(summary, secrets),
    recommendation: sanitizeStoredText(recommendation, secrets)
  };
};

const createMonitorHoldStatus = (
  health: StreamHealthHistorySummary,
  sessionOutcome: StreamValidationRun["sessionOutcome"]
): StreamValidationFeatureStatus => {
  if (sessionOutcome === "fail" || health.stability === "unstable" || health.observedReconnectAttempts > 0) {
    return "fail";
  }
  return isMonitorHoldEvidencePass({
    status: "pass",
    sampleCount: health.sampleCount,
    durationSeconds: Math.floor(health.durationSeconds),
    stability: health.stability,
    averageBitrateKbps: health.averageBitrateKbps,
    minimumBitrateKbps: health.minimumBitrateKbps,
    averageFps: health.averageFps,
    minimumFps: health.minimumFps,
    droppedFrameIncrease: health.droppedFrameIncrease,
    observedReconnectAttempts: health.observedReconnectAttempts,
    summary: "",
    recommendation: ""
  })
    ? "pass"
    : "warn";
};

const createMonitorHoldSummary = (
  health: StreamHealthHistorySummary,
  status: StreamValidationFeatureStatus
): string => {
  const base = `${Math.floor(health.durationSeconds)}s / ${health.sampleCount} samples / ${health.stability} / avg ${health.averageBitrateKbps} kbps / ${health.averageFps} fps / min ${health.minimumBitrateKbps} kbps / ${health.minimumFps} fps / +${health.droppedFrameIncrease} drops / ${health.observedReconnectAttempts} reconnects.`;
  if (status === "pass") {
    return `Stable monitor hold retained: ${base}`;
  }
  if (status === "fail") {
    return `Monitor hold failed: ${base}`;
  }
  return `Monitor hold needs more evidence: ${base}`;
};

const createMonitorHoldRecommendation = (
  health: StreamHealthHistorySummary,
  status: StreamValidationFeatureStatus,
  sessionOutcome: StreamValidationRun["sessionOutcome"]
): string => {
  if (status === "pass") {
    return "Keep this stable monitor hold with the release-candidate validation run.";
  }
  if (sessionOutcome === "fail" || health.stability === "unstable" || health.observedReconnectAttempts > 0) {
    return "Fix the stream instability or reconnect behavior, then repeat the private validation hold.";
  }
  return `Keep the private stream running until at least ${minimumValidationMonitorDurationSeconds}s and ${minimumValidationMonitorSampleCount} samples are retained with stable bitrate/FPS, zero drops, and zero reconnects.`;
};

const createFaceTrackingValidationSummary = (
  faceTracking: StreamDiagnostics["faceTracking"],
  secrets: string[]
): StreamValidationFaceTrackingSummary => ({
  status: faceTracking.status,
  enabled: faceTracking.enabled,
  inputMode: faceTracking.inputMode,
  rigMode: faceTracking.rigMode,
  runtimeStatus: faceTracking.runtimeStatus,
  runtimeAgeMs: faceTracking.runtimeAgeMs,
  runtimeFresh: faceTracking.runtimeFresh,
  faceLandmarkConfidence: normalizeUnitInterval(faceTracking.faceLandmarkConfidence ?? 0),
  faceLandmarkReady: faceTracking.faceLandmarkReady === true,
  landmarkMotionScale: normalizeUnitInterval(faceTracking.landmarkMotionScale ?? 1),
  faceControlScale: normalizeUnitInterval(faceTracking.faceControlScale ?? 0),
  visibleAvatarCount: faceTracking.visibleAvatarCount,
  preparedPngTuberCount: faceTracking.preparedPngTuberCount,
  visibleVrmCount: faceTracking.visibleVrmCount,
  nativeVrmRendererReady: faceTracking.nativeVrmRendererReady,
  activeMotionCount: faceTracking.activeMotionCount,
  rigIssueCount: faceTracking.rigIssueCount,
  rigIssueSummary: sanitizeStoredText(faceTracking.rigIssueSummary, secrets),
  rigQualityScore: faceTracking.rigQualityScore,
  rigQualityGrade: faceTracking.rigQualityGrade,
  rigPartSeparationScore: normalizeScore(faceTracking.rigPartSeparationScore ?? 0),
  rigDepthContinuityScore: normalizeScore(faceTracking.rigDepthContinuityScore ?? 0),
  rigSemanticSegmentScore: normalizeScore(faceTracking.rigSemanticSegmentScore ?? 0),
  rigEyeMouthSegmentScore: normalizeScore(faceTracking.rigEyeMouthSegmentScore ?? 0),
  rigHorizontalAnchorScore: normalizeScore(faceTracking.rigHorizontalAnchorScore ?? 0),
  rigHighFidelityScore: normalizeScore(faceTracking.rigHighFidelityScore ?? 0),
  rigHighFidelityGrade: faceTracking.rigHighFidelityGrade ?? "blocked",
  summary: sanitizeStoredText(faceTracking.summary, secrets),
  recommendation: sanitizeStoredText(faceTracking.recommendation, secrets)
});

interface MicActivityProofProvenanceInput {
  proof: BroadcastMicActivityProof;
  sessionId: string | null;
  observedAt: string | null;
  sessionStartedAt: string | null;
  sessionEndedAt: string | null;
  freshAtEnd: boolean;
  expectedSessionId: string | null;
  expectedSessionStartedAt: string | null;
  expectedSessionEndedAt: string | null;
  evidenceCreatedAt?: string | null;
}

const isMicActivityProofProvenancePass = ({
  proof,
  sessionId,
  observedAt,
  sessionStartedAt,
  sessionEndedAt,
  freshAtEnd,
  expectedSessionId,
  expectedSessionStartedAt,
  expectedSessionEndedAt,
  evidenceCreatedAt
}: MicActivityProofProvenanceInput): boolean => {
  if (
    !sessionId ||
    !sessionStartedAt ||
    !sessionEndedAt ||
    !expectedSessionId ||
    !expectedSessionStartedAt ||
    !expectedSessionEndedAt ||
    sessionId !== expectedSessionId ||
    sessionStartedAt !== expectedSessionStartedAt ||
    sessionEndedAt !== expectedSessionEndedAt ||
    !freshAtEnd
  ) {
    return false;
  }

  const startedAtMs = Date.parse(sessionStartedAt);
  const endedAtMs = Date.parse(sessionEndedAt);
  if (!Number.isFinite(startedAtMs) || !Number.isFinite(endedAtMs) || endedAtMs < startedAtMs) {
    return false;
  }
  if (evidenceCreatedAt !== undefined) {
    const evidenceCreatedAtMs = typeof evidenceCreatedAt === "string" ? Date.parse(evidenceCreatedAt) : Number.NaN;
    const evidenceAgeMs = evidenceCreatedAtMs - endedAtMs;
    if (
      !Number.isFinite(evidenceCreatedAtMs) ||
      evidenceAgeMs < -nativeRuntimeEvidenceFutureSkewMs ||
      evidenceAgeMs > nativeRuntimeEvidenceMaxAgeMs
    ) {
      return false;
    }
  }
  if (!proof.micExpected) {
    return observedAt === null;
  }
  if (!observedAt) {
    return false;
  }
  const observedAtMs = Date.parse(observedAt);
  const observationAgeMs = endedAtMs - observedAtMs;
  return (
    Number.isFinite(observedAtMs) &&
    observedAtMs >= startedAtMs &&
    observationAgeMs >= 0 &&
    observationAgeMs <= broadcastMicActivityFreshnessMs
  );
};

const createAudioValidationSummary = (
  diagnostics: StreamDiagnostics,
  audioMonitorTuning: StreamValidationAudioMonitorTuningInput | null | undefined,
  secrets: string[],
  nativeRuntimeEvidence: ValidationNativeRuntimeEvidence | null
): StreamValidationAudioSummary => {
  const item = findRunbookItem(diagnostics, "audio");
  const streamHasCurrentSession =
    diagnostics.telemetry.streamStatus !== "idle" || diagnostics.session.summaryPending;
  const runtimeAudio = diagnostics.nativeRuntime?.audioProcessing;
  const liveMicActivityProof = createBroadcastMicActivityProof(diagnostics.audio.audioSilenceGuard);
  const retainedSummary =
    !streamHasCurrentSession &&
    nativeRuntimeEvidence?.retainedSummary &&
    nativeRuntimeEvidence.retainedSummary.id === nativeRuntimeEvidence.sessionId &&
    nativeRuntimeEvidence.retainedSummary.endedAt === nativeRuntimeEvidence.endedAt
      ? nativeRuntimeEvidence.retainedSummary
      : null;
  const retainedMicActivityProof = retainedSummary?.micActivityProof ?? null;
  const freshRetainedMicActivityProof = retainedMicActivityProof?.freshAtEnd
    ? retainedMicActivityProof
    : null;
  const failClosedMicActivityProof: BroadcastMicActivityProof = {
    micExpected: diagnostics.audio.audioSilenceGuard.micExpected,
    activityStatus: diagnostics.audio.audioSilenceGuard.micExpected ? "warn" : "not-required",
    activitySource: "none",
    observationCount: 0,
    peakLevel: 0,
    activePercent: 0
  };
  const micActivityProof = streamHasCurrentSession
    ? liveMicActivityProof
    : freshRetainedMicActivityProof ?? failClosedMicActivityProof;
  const liveObservedAt =
    micActivityProof.micExpected &&
    micActivityProof.activitySource === "native-pcm" &&
    typeof runtimeAudio?.micLevelUpdatedAt === "number" &&
    Number.isFinite(runtimeAudio.micLevelUpdatedAt) &&
    runtimeAudio.micLevelUpdatedAt > 0
      ? new Date(runtimeAudio.micLevelUpdatedAt).toISOString()
      : null;
  const micActivitySessionId = streamHasCurrentSession
    ? nativeRuntimeEvidence?.sessionId ?? null
    : retainedSummary?.id ?? null;
  const micActivityObservedAt = streamHasCurrentSession
    ? liveObservedAt
    : freshRetainedMicActivityProof?.observedAt ?? null;
  const micActivitySessionStartedAt = nativeRuntimeEvidence?.startedAt ?? null;
  const micActivitySessionEndedAt = streamHasCurrentSession
    ? nativeRuntimeEvidence?.endedAt ?? null
    : retainedSummary?.endedAt ?? null;
  const liveObservationAgeMs =
    liveObservedAt && micActivitySessionEndedAt
      ? Date.parse(micActivitySessionEndedAt) - Date.parse(liveObservedAt)
      : Number.NaN;
  const micActivityFreshAtEnd = streamHasCurrentSession
    ? !micActivityProof.micExpected ||
      (Number.isFinite(liveObservationAgeMs) &&
        liveObservationAgeMs >= 0 &&
        liveObservationAgeMs <= broadcastMicActivityFreshnessMs)
    : freshRetainedMicActivityProof?.freshAtEnd === true;
  const micActivityProvenancePass = isMicActivityProofProvenancePass({
    proof: micActivityProof,
    sessionId: micActivitySessionId,
    observedAt: micActivityObservedAt,
    sessionStartedAt: micActivitySessionStartedAt,
    sessionEndedAt: micActivitySessionEndedAt,
    freshAtEnd: micActivityFreshAtEnd,
    expectedSessionId: nativeRuntimeEvidence?.sessionId ?? null,
    expectedSessionStartedAt: nativeRuntimeEvidence?.startedAt ?? null,
    expectedSessionEndedAt: nativeRuntimeEvidence?.endedAt ?? null
  });
  const micActivityPass =
    isBroadcastMicActivityProofPass(micActivityProof) && micActivityProvenancePass;
  const retainedMicActivitySummaryContext = streamHasCurrentSession
    ? ""
    : freshRetainedMicActivityProof
      ? "Fresh retained final-session mic proof at session end."
      : retainedMicActivityProof
        ? "Retained final-session mic proof was stale at session end; mic activity evidence fails closed."
        : "No retained final-session mic activity proof is available; mic activity evidence fails closed.";
  const micActivityFailureRecommendation = streamHasCurrentSession
    ? diagnostics.audio.audioSilenceGuard.recommendation
    : freshRetainedMicActivityProof
      ? "Repeat the private spoken segment until the fresh final-session native PCM proof meets the mic activity thresholds."
      : "Fresh retained final-session mic proof is required. Repeat a spoken private segment and stop cleanly within three seconds of the latest native PCM observation.";
  const retainedMicActivityRecommendationContext = streamHasCurrentSession
    ? ""
    : freshRetainedMicActivityProof
      ? micActivityPass
        ? "Keep the fresh retained final-session mic proof."
        : "The fresh retained final-session mic proof was below the activity thresholds."
      : "Fresh retained final-session mic proof is required.";
  const audioLevel = diagnostics.session.lastSummary?.audioLevel ?? null;
  const micLevelUpdatedAt = runtimeAudio?.micLevelUpdatedAt ?? 0;
  const runtimeUpdatedAt = diagnostics.nativeRuntime?.updatedAt ?? 0;
  const currentNativePcmAvailable =
    Boolean(diagnostics.nativeRuntime && !diagnostics.nativeRuntime.stale) &&
    (runtimeAudio?.micSampleCount ?? 0) > 0 &&
    micLevelUpdatedAt > 0 &&
    runtimeUpdatedAt - micLevelUpdatedAt <= 3_000 &&
    micLevelUpdatedAt - runtimeUpdatedAt <= 3_000;
  const retainedMonitor = retainedSummary?.nativeRuntime ?? null;
  const nativeMonitor = createNativeMonitorEvidence(diagnostics, retainedMonitor);
  const monitorTuning = createMonitorLatencyEvidence(diagnostics, audioMonitorTuning, secrets, retainedMonitor);
  const micEffectsSettingsReported = runtimeAudio?.micEffectsSettingsReported === true;
  const duckingSupportPass =
    !diagnostics.audio.duckingEnabled || runtimeAudio?.micEffectsDuckingSupported === true;
  const duckedFrames = Math.max(0, Math.round(runtimeAudio?.micEffectsDuckedFrames ?? 0));
  const maximumDuckingReductionDb = Math.min(
    120,
    Math.max(0, runtimeAudio?.micEffectsMaximumDuckingReductionDb ?? 0)
  );
  const duckingActivityRequired =
    diagnostics.audio.duckingEnabled && diagnostics.audio.duckingAttenuationDb > 0;
  const duckingActivityPass =
    !duckingActivityRequired ||
    (duckingSupportPass && duckedFrames > 0 && maximumDuckingReductionDb > 0);
  const micSettingMatches = (nativeValue: number | undefined, profileValue: number): boolean =>
    typeof nativeValue === "number" &&
    Number.isFinite(nativeValue) &&
    Math.abs(nativeValue - profileValue) <= 0.001;
  const micEffectsSettingsMatchProfile =
    micEffectsSettingsReported &&
    runtimeAudio?.micEffectsEnabled === diagnostics.audio.micEffectsEnabled &&
    runtimeAudio.micEffectsPresetId === diagnostics.audio.presetId &&
    runtimeAudio.micEffectsCompressorAdvancedEnabled === diagnostics.audio.compressorAdvancedEnabled &&
    runtimeAudio.micEffectsDuckingEnabled === diagnostics.audio.duckingEnabled &&
    duckingSupportPass &&
    micSettingMatches(runtimeAudio.micEffectsInputGainDb, diagnostics.audio.inputGainDb) &&
    micSettingMatches(runtimeAudio.micEffectsNoiseGateDb, diagnostics.audio.noiseGateDb) &&
    micSettingMatches(runtimeAudio.micEffectsEqLowDb, diagnostics.audio.eqLowDb) &&
    micSettingMatches(runtimeAudio.micEffectsEqMidDb, diagnostics.audio.eqMidDb) &&
    micSettingMatches(runtimeAudio.micEffectsEqHighDb, diagnostics.audio.eqHighDb) &&
    micSettingMatches(runtimeAudio.micEffectsVoicePitchSemitones, diagnostics.audio.voicePitchSemitones) &&
    micSettingMatches(runtimeAudio.micEffectsReverbMix, diagnostics.audio.reverbMix) &&
    micSettingMatches(runtimeAudio.micEffectsDuckingThresholdDb, diagnostics.audio.duckingThresholdDb) &&
    micSettingMatches(runtimeAudio.micEffectsDuckingAttenuationDb, diagnostics.audio.duckingAttenuationDb) &&
    micSettingMatches(runtimeAudio.micEffectsDuckingAttackMs, diagnostics.audio.duckingAttackMs) &&
    micSettingMatches(runtimeAudio.micEffectsDuckingHoldMs, diagnostics.audio.duckingHoldMs) &&
    micSettingMatches(runtimeAudio.micEffectsDuckingReleaseMs, diagnostics.audio.duckingReleaseMs) &&
    (diagnostics.audio.compressorAdvancedEnabled
      ? micSettingMatches(runtimeAudio.micEffectsCompressorThresholdDb, diagnostics.audio.compressorThresholdDb) &&
        micSettingMatches(runtimeAudio.micEffectsCompressorRatio, diagnostics.audio.compressorRatio) &&
        micSettingMatches(runtimeAudio.micEffectsCompressorKneeDb, diagnostics.audio.compressorKneeDb) &&
        micSettingMatches(runtimeAudio.micEffectsCompressorAttackMs, diagnostics.audio.compressorAttackMs) &&
        micSettingMatches(runtimeAudio.micEffectsCompressorReleaseMs, diagnostics.audio.compressorReleaseMs) &&
        micSettingMatches(runtimeAudio.micEffectsCompressorMakeupGainDb, diagnostics.audio.compressorMakeupGainDb)
      : micSettingMatches(runtimeAudio.micEffectsCompression, diagnostics.audio.compression));
  const micEffectsSettingsPass = micEffectsSettingsMatchProfile;
  const baseStatus = item?.status ?? "pending";
  const nativeMonitorRouteMatchesOutput = createNativeMonitorRouteMatch(
    diagnostics.audio.monitorSafety.route,
    nativeMonitor
  );
  const nativeMonitorRouteMismatch = nativeMonitor.nativeMonitorReported && !nativeMonitorRouteMatchesOutput;
  const nativeMonitorPass = isNativeMonitorProofPass(
    nativeMonitor,
    diagnostics.audio.monitorHeadphonesOnly,
    nativeMonitorRouteMatchesOutput
  );
  const retainedAudioLevel = diagnostics.nativeRuntime ? null : audioLevel;
  const levelSource = currentNativePcmAvailable
    ? "native-pcm"
    : retainedAudioLevel && retainedAudioLevel.sampleCount > 0
      ? retainedAudioLevel.evidenceSource
      : "none";
  const levelSampleCount = currentNativePcmAvailable
    ? Math.max(0, Math.round(runtimeAudio?.micSampleCount ?? 0))
    : retainedAudioLevel?.pcmSampleCount || retainedAudioLevel?.sampleCount || 0;
  const status = combineAudioValidationStatus(
    baseStatus,
    nativeMonitorPass,
    monitorTuning.monitorLatencyStatus,
    micActivityPass,
    micEffectsSettingsPass,
    duckingActivityPass
  );
  const nativeMonitorSummary = createNativeMonitorProofSummary(
    nativeMonitor,
    diagnostics.audio.monitorSafety.outputName,
    nativeMonitorRouteMatchesOutput
  );
  const audioRecommendation =
    baseStatus !== "pass"
      ? item?.action ?? "Repeat validation with mic effects and headphone monitoring checked."
      : baseStatus === "pass" && !nativeMonitorPass
        ? nativeMonitorRouteMismatch
          ? "Refresh audio route detection until the app output route matches the native self-monitor route."
          : "Repeat validation until native self-monitoring reports written frames, zero drops, and headphone route proof."
        : monitorTuning.monitorLatencyStatus !== "pass"
          ? monitorTuning.recommendation
          : !micEffectsSettingsPass
            ? micEffectsSettingsReported
              ? !duckingSupportPass
                ? "Use a native publisher backend that supports sidechain ducking, then repeat the private validation stream."
                : "Wait for native mic effects to match the selected profile, or restart the private validation stream."
              : "Repeat the private validation stream with a current native build that reports applied mic effect settings."
          : !duckingActivityPass
            ? "Speak over app or game audio until native auto duck reports positive frames and gain reduction."
          : !micActivityPass
            ? micActivityFailureRecommendation
            : null;
  const nativeMonitorRouteMismatchSummary = nativeMonitorRouteMismatch
    ? `Native monitor route does not match app output ${diagnostics.audio.monitorSafety.outputName}. `
    : "";
  const micEffectsSettingsSummary = !micEffectsSettingsReported
    ? "Native mic FX settings unreported."
    : !duckingSupportPass
      ? "Native auto duck is unavailable on this publisher backend."
    : !micEffectsSettingsMatchProfile
      ? "Native mic FX settings mismatch."
      : diagnostics.audio.micEffectsEnabled
        ? "Native mic FX match."
        : "Mic FX disabled and native settings match.";
  const duckingActivitySummary = !duckingActivityRequired || !duckingSupportPass
    ? ""
    : duckingActivityPass
      ? ` Native auto duck verified across ${duckedFrames} frames with ${maximumDuckingReductionDb.toFixed(1)} dB maximum reduction.`
      : " Native auto duck has no retained attenuation proof.";
  const micActivitySummary = streamHasCurrentSession
    ? micActivityProof.micExpected
      ? micActivityPass
        ? "Mic activity is present."
        : diagnostics.audio.audioSilenceGuard.summary
      : "Mic activity not required because the broadcast mic is intentionally muted."
    : freshRetainedMicActivityProof
      ? `${retainedMicActivitySummaryContext} ${micActivityProof.micExpected
        ? `${micActivityPass ? "Mic activity is present" : "Mic activity is below threshold"}: ${micActivityProof.observationCount} native PCM observations, peak ${Math.round(micActivityProof.peakLevel * 100)}%, active ${micActivityProof.activePercent}%.`
        : "Mic activity was not required because the broadcast mic was intentionally muted."}`
      : retainedMicActivitySummaryContext;
  return {
    status,
    micExpected: micActivityProof.micExpected,
    micActivityStatus: micActivityProof.activityStatus,
    micActivitySource: micActivityProof.activitySource,
    micActivityObservationCount: micActivityProof.observationCount,
    micActivityPeakLevel: micActivityProof.peakLevel,
    micActivityActivePercent: micActivityProof.activePercent,
    micActivitySessionId,
    micActivityObservedAt,
    micActivitySessionStartedAt,
    micActivitySessionEndedAt,
    micActivityFreshAtEnd,
    micEffectsEnabled: micEffectsSettingsReported
      ? runtimeAudio?.micEffectsEnabled === true
      : diagnostics.audio.micEffectsEnabled,
    presetId: micEffectsSettingsReported
      ? runtimeAudio?.micEffectsPresetId ?? "unknown"
      : diagnostics.audio.presetId,
    micEffectsSettingsSource: micEffectsSettingsReported ? "native-applied" : "profile-requested",
    micEffectsSettingsMatchProfile,
    inputGainDb: micEffectsSettingsReported
      ? runtimeAudio?.micEffectsInputGainDb ?? 0
      : diagnostics.audio.inputGainDb,
    noiseGateDb: micEffectsSettingsReported
      ? runtimeAudio?.micEffectsNoiseGateDb ?? -60
      : diagnostics.audio.noiseGateDb,
    compression: micEffectsSettingsReported
      ? runtimeAudio?.micEffectsCompression ?? 0
      : diagnostics.audio.compression,
    compressorAdvancedEnabled: micEffectsSettingsReported
      ? runtimeAudio?.micEffectsCompressorAdvancedEnabled === true
      : diagnostics.audio.compressorAdvancedEnabled,
    compressorThresholdDb: micEffectsSettingsReported
      ? runtimeAudio?.micEffectsCompressorThresholdDb ?? -12
      : diagnostics.audio.compressorThresholdDb,
    compressorRatio: micEffectsSettingsReported
      ? runtimeAudio?.micEffectsCompressorRatio ?? 4
      : diagnostics.audio.compressorRatio,
    compressorKneeDb: micEffectsSettingsReported
      ? runtimeAudio?.micEffectsCompressorKneeDb ?? 6
      : diagnostics.audio.compressorKneeDb,
    compressorAttackMs: micEffectsSettingsReported
      ? runtimeAudio?.micEffectsCompressorAttackMs ?? 8
      : diagnostics.audio.compressorAttackMs,
    compressorReleaseMs: micEffectsSettingsReported
      ? runtimeAudio?.micEffectsCompressorReleaseMs ?? 120
      : diagnostics.audio.compressorReleaseMs,
    compressorMakeupGainDb: micEffectsSettingsReported
      ? runtimeAudio?.micEffectsCompressorMakeupGainDb ?? 0
      : diagnostics.audio.compressorMakeupGainDb,
    eqLowDb: micEffectsSettingsReported ? runtimeAudio?.micEffectsEqLowDb ?? 0 : diagnostics.audio.eqLowDb,
    eqMidDb: micEffectsSettingsReported ? runtimeAudio?.micEffectsEqMidDb ?? 0 : diagnostics.audio.eqMidDb,
    eqHighDb: micEffectsSettingsReported ? runtimeAudio?.micEffectsEqHighDb ?? 0 : diagnostics.audio.eqHighDb,
    voicePitchSemitones: micEffectsSettingsReported
      ? runtimeAudio?.micEffectsVoicePitchSemitones ?? 0
      : diagnostics.audio.voicePitchSemitones,
    reverbMix: micEffectsSettingsReported
      ? runtimeAudio?.micEffectsReverbMix ?? 0
      : diagnostics.audio.reverbMix,
    duckingEnabled: micEffectsSettingsReported
      ? runtimeAudio?.micEffectsDuckingEnabled === true
      : diagnostics.audio.duckingEnabled,
    duckingThresholdDb: micEffectsSettingsReported
      ? runtimeAudio?.micEffectsDuckingThresholdDb ?? -32
      : diagnostics.audio.duckingThresholdDb,
    duckingAttenuationDb: micEffectsSettingsReported
      ? runtimeAudio?.micEffectsDuckingAttenuationDb ?? 12
      : diagnostics.audio.duckingAttenuationDb,
    duckingAttackMs: micEffectsSettingsReported
      ? runtimeAudio?.micEffectsDuckingAttackMs ?? 20
      : diagnostics.audio.duckingAttackMs,
    duckingHoldMs: micEffectsSettingsReported
      ? runtimeAudio?.micEffectsDuckingHoldMs ?? 180
      : diagnostics.audio.duckingHoldMs,
    duckingReleaseMs: micEffectsSettingsReported
      ? runtimeAudio?.micEffectsDuckingReleaseMs ?? 350
      : diagnostics.audio.duckingReleaseMs,
    duckingSupported: runtimeAudio?.micEffectsDuckingSupported === true,
    duckingActive: runtimeAudio?.micEffectsDuckingActive === true,
    duckedFrames,
    duckingCurrentGain: Math.min(1, Math.max(0, runtimeAudio?.micEffectsDuckingCurrentGain ?? 1)),
    maximumDuckingReductionDb,
    duckingBackend: runtimeAudio?.micEffectsDuckingBackend ?? "none",
    monitorEnabled: diagnostics.audio.monitorEnabled,
    monitorVolume: diagnostics.audio.monitorVolume,
    monitorHeadphonesOnly: diagnostics.audio.monitorHeadphonesOnly,
    monitorRouteStatus: diagnostics.audio.monitorSafety.status,
    outputRoute: diagnostics.audio.monitorSafety.route,
    outputName: diagnostics.audio.monitorSafety.outputName,
    headphonesConnected: diagnostics.audio.monitorSafety.headphonesConnected,
    routeCheckedAt: diagnostics.audio.monitorSafety.checkedAt,
    routeStale: diagnostics.audio.monitorSafety.stale,
    nativeMonitorReported: nativeMonitor.nativeMonitorReported,
    nativeMonitorRunning: nativeMonitor.nativeMonitorRunning,
    nativeMonitorRoute: nativeMonitor.nativeMonitorRoute,
    nativeMonitorOutputName: nativeMonitor.nativeMonitorOutputName,
    nativeMonitorRouteMatchesOutput,
    nativeMonitorHeadphonesConnected: nativeMonitor.nativeMonitorHeadphonesConnected,
    nativeMonitorWrittenFrames: nativeMonitor.nativeMonitorWrittenFrames,
    nativeMonitorDroppedFrames: nativeMonitor.nativeMonitorDroppedFrames,
    nativeMonitorWrittenBuffers: nativeMonitor.nativeMonitorWrittenBuffers,
    nativeMonitorDroppedBuffers: nativeMonitor.nativeMonitorDroppedBuffers,
    monitorRecoveryCount: nativeMonitor.monitorRecoveryCount,
    monitorRecoveryFailureCount: nativeMonitor.monitorRecoveryFailureCount,
    monitorLastRecoveryReason: nativeMonitor.monitorLastRecoveryReason,
    monitorSuspended: nativeMonitor.monitorSuspended,
    monitorLatencyMs: monitorTuning.monitorLatencyMs,
    monitorLatencyBudgetMs: monitorTuning.monitorLatencyBudgetMs,
    monitorLatencyStatus: monitorTuning.monitorLatencyStatus,
    monitorLatencySource: monitorTuning.monitorLatencySource,
    bluetoothRoute: monitorTuning.bluetoothRoute,
    bluetoothTuningReviewed: monitorTuning.bluetoothTuningReviewed,
    monitorTuningNote: monitorTuning.monitorTuningNote,
    levelSource,
    levelSampleCount,
    averageLevel: currentNativePcmAvailable
      ? runtimeAudio?.micRmsLevel ?? 0
      : retainedAudioLevel?.averageLevel ?? 0,
    peakLevel: currentNativePcmAvailable
      ? runtimeAudio?.micPeakLevel ?? 0
      : retainedAudioLevel?.peakLevel ?? 0,
    activeLevelPercent:
      currentNativePcmAvailable
        ? (runtimeAudio?.micRmsLevel ?? 0) >= 0.05 ? 100 : 0
        : retainedAudioLevel?.activePercent ?? 0,
    clippedLevelCount: currentNativePcmAvailable
      ? Math.max(0, Math.round(runtimeAudio?.micClippedSampleCount ?? 0))
      : retainedAudioLevel?.clippedPcmSampleCount ?? retainedAudioLevel?.clippedSampleCount ?? 0,
    summary: sanitizeStoredText(
      `${micActivitySummary} ${nativeMonitorRouteMismatchSummary}${micEffectsSettingsSummary}${duckingActivitySummary} ${retainedAudioLevel && retainedAudioLevel.sampleCount > 0 ? `${retainedAudioLevel.summary} ` : ""}${
        item?.detail ?? "No mic FX/headphone monitor validation retained."
      } ${nativeMonitorSummary} ${monitorTuning.summary}`,
      secrets
    ),
    recommendation: sanitizeStoredText(
      audioRecommendation ??
        (retainedMicActivityRecommendationContext ||
          item?.action ||
          "Repeat validation with mic effects and headphone monitoring checked."),
      secrets
    )
  };
};

const combineAudioValidationStatus = (
  baseStatus: StreamValidationFeatureStatus,
  nativeMonitorPass: boolean,
  latencyStatus: StreamValidationFeatureStatus,
  micActivityPass: boolean,
  micEffectsSettingsPass: boolean,
  duckingActivityPass: boolean
): StreamValidationFeatureStatus => {
  if (baseStatus === "fail") {
    return "fail";
  }
  if (baseStatus === "pending") {
    return "pending";
  }
  if (latencyStatus === "fail") {
    return "fail";
  }
  if (
    baseStatus === "warn" ||
    !nativeMonitorPass ||
    !micActivityPass ||
    !micEffectsSettingsPass ||
    !duckingActivityPass
  ) {
    return "warn";
  }
  if (latencyStatus !== "pass") {
    return "warn";
  }
  return "pass";
};

const createMonitorLatencyEvidence = (
  diagnostics: StreamDiagnostics,
  audioMonitorTuning: StreamValidationAudioMonitorTuningInput | null | undefined,
  secrets: string[],
  retainedMonitor: StreamSessionNativeRuntimeSummary | null = null
): Pick<
  StreamValidationAudioSummary,
  | "monitorLatencyMs"
  | "monitorLatencyBudgetMs"
  | "monitorLatencyStatus"
  | "monitorLatencySource"
  | "bluetoothRoute"
  | "bluetoothTuningReviewed"
  | "monitorTuningNote"
> & {
  summary: string;
  recommendation: string;
} => {
  const route = diagnostics.audio.monitorSafety.route;
  const bluetoothRoute = isBluetoothMonitorRoute(route);
  const nativeLatency = resolveNativeMonitorLatencyEvidence(diagnostics, retainedMonitor);
  const requestedLatency = audioMonitorTuning?.measuredLatencyMs;
  const invalidManualLatency = requestedLatency != null && !isPositiveMonitorLatency(requestedLatency);
  const manualLatencyMs = isPositiveMonitorLatency(requestedLatency) ? requestedLatency : null;
  const measuredLatencyMs = invalidManualLatency ? null : manualLatencyMs ?? nativeLatency.monitorLatencyMs;
  const monitorTuningNote = sanitizeStoredText(audioMonitorTuning?.note ?? "", secrets);
  const bluetoothTuningReviewed = !bluetoothRoute || monitorTuningNote.length > 0;
  const monitorLatencyBudgetMs = bluetoothRoute ? bluetoothMonitorLatencyBudgetMs : defaultMonitorLatencyBudgetMs;
  const failureLimitMs = bluetoothRoute ? bluetoothMonitorLatencyFailureLimitMs : defaultMonitorLatencyFailureLimitMs;
  const measuredLatencyStatus = createMonitorLatencyStatus(measuredLatencyMs, monitorLatencyBudgetMs, failureLimitMs);
  const monitorLatencyStatus =
    measuredLatencyStatus === "pass" && !bluetoothTuningReviewed ? "warn" : measuredLatencyStatus;
  const monitorLatencySource = invalidManualLatency ? "" : manualLatencyMs !== null ? "manual" : nativeLatency.monitorLatencySource;
  const routeLabel = bluetoothRoute ? "Bluetooth" : diagnostics.audio.monitorSafety.outputName;

  return {
    monitorLatencyMs: measuredLatencyMs,
    monitorLatencyBudgetMs,
    monitorLatencyStatus,
    monitorLatencySource,
    bluetoothRoute,
    bluetoothTuningReviewed,
    monitorTuningNote,
    summary: sanitizeStoredText(
      invalidManualLatency ? "Manual monitor latency is invalid." : createMonitorLatencySummary(
        measuredLatencyMs,
        monitorLatencyStatus,
        monitorLatencyBudgetMs,
        routeLabel,
        monitorTuningNote,
        monitorLatencySource,
        bluetoothRoute,
        bluetoothTuningReviewed
      ),
      secrets
    ),
    recommendation: sanitizeStoredText(
      invalidManualLatency ? invalidMonitorLatencyMessage : createMonitorLatencyRecommendation(
        measuredLatencyMs,
        monitorLatencyStatus,
        monitorLatencyBudgetMs,
        bluetoothRoute,
        bluetoothTuningReviewed
      ),
      secrets
    )
  };
};

const createMonitorLatencyStatus = (
  measuredLatencyMs: number | null,
  budgetMs: number,
  failureLimitMs: number
): StreamValidationFeatureStatus => {
  if (measuredLatencyMs === null) {
    return "warn";
  }
  if (measuredLatencyMs <= budgetMs) {
    return "pass";
  }
  return measuredLatencyMs <= failureLimitMs ? "warn" : "fail";
};

const createMonitorLatencySummary = (
  measuredLatencyMs: number | null,
  status: StreamValidationFeatureStatus,
  budgetMs: number,
  routeLabel: string,
  note: string,
  source: string,
  bluetoothRoute: boolean,
  bluetoothTuningReviewed: boolean
): string => {
  const suffix = note
    ? ` Note: ${note}`
    : bluetoothRoute && !bluetoothTuningReviewed
      ? " Bluetooth route review note is missing."
      : "";
  const sourceLabel = source ? ` (${source})` : "";
  if (measuredLatencyMs === null) {
    return `Monitor latency was not measured for ${routeLabel}; budget is ${budgetMs}ms.${suffix}`;
  }
  return `Monitor latency ${status}: ${measuredLatencyMs}ms on ${routeLabel}${sourceLabel} against ${budgetMs}ms budget.${suffix}`;
};

const createMonitorLatencyRecommendation = (
  measuredLatencyMs: number | null,
  status: StreamValidationFeatureStatus,
  budgetMs: number,
  bluetoothRoute: boolean,
  bluetoothTuningReviewed: boolean
): string => {
  if (status === "pass") {
    return "Keep this monitor-latency baseline with the release-candidate validation run.";
  }
  if (bluetoothRoute && !bluetoothTuningReviewed && measuredLatencyMs !== null && measuredLatencyMs <= budgetMs) {
    return "Add a Bluetooth route tuning note that confirms the tested device, codec/route, and acceptable self-monitor delay before release.";
  }
  if (measuredLatencyMs === null) {
    return `Measure processed mic self-monitor latency during the physical validation run and keep it at or below ${budgetMs}ms.`;
  }
  if (status === "fail") {
    return bluetoothRoute
      ? "Bluetooth monitor latency is too high for release evidence; retest with wired/USB headphones or tune the route before launch."
      : "Reduce monitor buffer size or disable self-monitoring for public launch, then repeat physical validation.";
  }
  return bluetoothRoute
    ? "Bluetooth monitor latency is above budget; prefer wired/USB headphones or mark the route as a reviewed limitation before release."
    : "Tune native monitor buffering and repeat the audio validation run until latency is within budget.";
};

const isBluetoothMonitorRoute = (route: AudioOutputRouteKind): boolean =>
  route === "bluetooth-a2dp" || route === "bluetooth-sco";

const createNativeMonitorRouteMatch = (
  outputRoute: AudioOutputRouteKind,
  nativeMonitor: Pick<StreamValidationAudioSummary, "nativeMonitorReported" | "nativeMonitorRoute">
): boolean => {
  if (!nativeMonitor.nativeMonitorReported) {
    return false;
  }

  const outputFamily = getMonitorRouteFamily(outputRoute);
  const nativeFamily = getMonitorRouteFamily(normalizeAudioOutputRouteKind(nativeMonitor.nativeMonitorRoute));
  return outputFamily !== "unknown" && nativeFamily !== "unknown" && outputFamily === nativeFamily;
};

const getMonitorRouteFamily = (
  route: AudioOutputRouteKind
): "unknown" | "speaker" | "receiver" | "wired" | "usb" | "bluetooth" | "airplay" | "hdmi" | "other" => {
  if (route === "wired-headphones" || route === "wired-headset") {
    return "wired";
  }
  if (route === "usb-headset") {
    return "usb";
  }
  if (isBluetoothMonitorRoute(route)) {
    return "bluetooth";
  }
  switch (route) {
    case "unknown":
    case "speaker":
    case "receiver":
    case "airplay":
    case "hdmi":
    case "other":
      return route;
    default:
      return "unknown";
  }
};

const normalizeAudioOutputRouteKind = (value: unknown): AudioOutputRouteKind =>
  value === "speaker" ||
  value === "receiver" ||
  value === "wired-headphones" ||
  value === "wired-headset" ||
  value === "usb-headset" ||
  value === "bluetooth-a2dp" ||
  value === "bluetooth-sco" ||
  value === "airplay" ||
  value === "hdmi" ||
  value === "other" ||
  value === "unknown"
    ? value
    : "unknown";

const resolveNativeMonitorLatencyEvidence = (
  diagnostics: StreamDiagnostics,
  retainedMonitor: StreamSessionNativeRuntimeSummary | null
): Pick<StreamValidationAudioSummary, "monitorLatencyMs" | "monitorLatencySource"> => {
  const missing = { monitorLatencyMs: null, monitorLatencySource: "" };
  const output = diagnostics.audio.monitorSafety;
  const matchesOutput = (route: string): boolean => {
    const nativeRoute = normalizeAudioOutputRouteKind(route);
    return isBluetoothMonitorRoute(output.route)
      ? nativeRoute === output.route
      : createNativeMonitorRouteMatch(output.route, { nativeMonitorReported: true, nativeMonitorRoute: nativeRoute });
  };
  if (output.stale || output.route === "unknown") return missing;

  if (retainedMonitor) {
    const latency = normalizeNullableCount(retainedMonitor.monitorEstimatedLatencyMs);
    return retainedMonitor.monitorRunning && retainedMonitor.monitorSuspended !== true &&
      matchesOutput(retainedMonitor.monitorRoute) && latency !== null && latency > 0
      ? { monitorLatencyMs: latency, monitorLatencySource: "native-session-summary" }
      : missing;
  }

  const current = diagnostics.nativeRuntime?.audioProcessing;
  if (current) {
    const latency = normalizeNullableCount(current.monitorEstimatedLatencyMs);
    return !diagnostics.nativeRuntime?.stale && current.monitorRunning && !current.monitorSuspended &&
      matchesOutput(current.monitorRoute) && latency !== null && latency > 0
      ? { monitorLatencyMs: latency, monitorLatencySource: normalizeOptionalText(current.monitorLatencySource) || "native-runtime" }
      : missing;
  }

  return missing;
};

const isNativeMonitorProofPass = (
  nativeMonitor: Pick<
    StreamValidationAudioSummary,
    | "nativeMonitorReported"
    | "nativeMonitorRunning"
    | "nativeMonitorHeadphonesConnected"
    | "nativeMonitorWrittenFrames"
    | "nativeMonitorDroppedFrames"
    | "nativeMonitorWrittenBuffers"
    | "nativeMonitorDroppedBuffers"
    | "monitorRecoveryFailureCount"
    | "monitorSuspended"
  >,
  headphonesOnly: boolean,
  nativeMonitorRouteMatchesOutput: boolean
): boolean =>
  nativeMonitor.nativeMonitorReported &&
  nativeMonitor.nativeMonitorWrittenFrames > 0 &&
  nativeMonitor.nativeMonitorWrittenBuffers > 0 &&
  nativeMonitor.nativeMonitorDroppedFrames === 0 &&
  nativeMonitor.nativeMonitorDroppedBuffers === 0 &&
  hasHealthyNativeMonitorRecovery(nativeMonitor) &&
  nativeMonitorRouteMatchesOutput &&
  (!headphonesOnly || nativeMonitor.nativeMonitorHeadphonesConnected);

const createNativeMonitorProofSummary = (
  nativeMonitor: Pick<
    StreamValidationAudioSummary,
    | "nativeMonitorReported"
    | "nativeMonitorRunning"
    | "nativeMonitorHeadphonesConnected"
    | "nativeMonitorWrittenFrames"
    | "nativeMonitorDroppedFrames"
    | "nativeMonitorWrittenBuffers"
    | "nativeMonitorDroppedBuffers"
    | "nativeMonitorOutputName"
  >,
  outputName: string,
  nativeMonitorRouteMatchesOutput: boolean
): string =>
  nativeMonitor.nativeMonitorReported
    ? `Native monitor ${nativeMonitor.nativeMonitorRunning ? "running" : "reported"}: wrote ${nativeMonitor.nativeMonitorWrittenFrames} frame${nativeMonitor.nativeMonitorWrittenFrames === 1 ? "" : "s"} across ${nativeMonitor.nativeMonitorWrittenBuffers} buffer${nativeMonitor.nativeMonitorWrittenBuffers === 1 ? "" : "s"} with ${nativeMonitor.nativeMonitorDroppedFrames} dropped frame${nativeMonitor.nativeMonitorDroppedFrames === 1 ? "" : "s"} and ${nativeMonitor.nativeMonitorDroppedBuffers} dropped buffer${nativeMonitor.nativeMonitorDroppedBuffers === 1 ? "" : "s"} on ${nativeMonitor.nativeMonitorOutputName}; headphones ${nativeMonitor.nativeMonitorHeadphonesConnected ? "yes" : "no"}; route ${nativeMonitorRouteMatchesOutput ? "matches" : "does not match"} app output ${outputName}.`
    : "Native monitor write/drop proof is missing.";

const createNativeMonitorEvidence = (
  diagnostics: StreamDiagnostics,
  retained: StreamSessionNativeRuntimeSummary | null
): Pick<
  StreamValidationAudioSummary,
  | "nativeMonitorReported"
  | "nativeMonitorRunning"
  | "nativeMonitorRoute"
  | "nativeMonitorOutputName"
  | "nativeMonitorHeadphonesConnected"
  | "nativeMonitorWrittenFrames"
  | "nativeMonitorDroppedFrames"
  | "nativeMonitorWrittenBuffers"
  | "nativeMonitorDroppedBuffers"
  | "monitorRecoveryCount"
  | "monitorRecoveryFailureCount"
  | "monitorLastRecoveryReason"
  | "monitorSuspended"
> => {
  const current = retained ? null : diagnostics.nativeRuntime?.audioProcessing;
  if (current) {
    return {
      nativeMonitorReported: true,
      nativeMonitorRunning: current.monitorRunning,
      nativeMonitorRoute: current.monitorRoute,
      nativeMonitorOutputName: current.monitorOutputName,
      nativeMonitorHeadphonesConnected: current.monitorHeadphonesConnected,
      nativeMonitorWrittenFrames: normalizeCount(current.monitorWrittenFrames),
      nativeMonitorDroppedFrames: normalizeCount(current.monitorDroppedFrames),
      nativeMonitorWrittenBuffers: normalizeCount(current.monitorWrittenBuffers),
      nativeMonitorDroppedBuffers: normalizeCount(current.monitorDroppedBuffers),
      monitorRecoveryCount: current.monitorRecoveryCount,
      monitorRecoveryFailureCount: current.monitorRecoveryFailureCount,
      monitorLastRecoveryReason: current.monitorLastRecoveryReason,
      monitorSuspended: current.monitorSuspended
    };
  }

  if (retained?.monitorEnabled || retained?.monitorWrittenFrames || retained?.monitorDroppedFrames) {
    return {
      nativeMonitorReported: true,
      nativeMonitorRunning: retained.monitorRunning,
      nativeMonitorRoute: retained.monitorRoute,
      nativeMonitorOutputName: retained.monitorOutputName,
      nativeMonitorHeadphonesConnected: retained.monitorHeadphonesConnected,
      nativeMonitorWrittenFrames: retained.monitorWrittenFrames,
      nativeMonitorDroppedFrames: retained.monitorDroppedFrames,
      nativeMonitorWrittenBuffers: retained.monitorWrittenBuffers,
      nativeMonitorDroppedBuffers: retained.monitorDroppedBuffers,
      monitorRecoveryCount: retained.monitorRecoveryCount,
      monitorRecoveryFailureCount: retained.monitorRecoveryFailureCount,
      monitorLastRecoveryReason: retained.monitorLastRecoveryReason,
      monitorSuspended: retained.monitorSuspended
    };
  }

  return {
    nativeMonitorReported: false,
    nativeMonitorRunning: false,
    nativeMonitorRoute: "unknown",
    nativeMonitorOutputName: "Unknown",
    nativeMonitorHeadphonesConnected: false,
    nativeMonitorWrittenFrames: 0,
    nativeMonitorDroppedFrames: 0,
    nativeMonitorWrittenBuffers: 0,
    nativeMonitorDroppedBuffers: 0,
    monitorRecoveryCount: undefined,
    monitorRecoveryFailureCount: undefined,
    monitorLastRecoveryReason: undefined,
    monitorSuspended: undefined
  };
};

const createChatReadoutValidationSummary = (
  diagnostics: StreamDiagnostics,
  secrets: string[]
): StreamValidationChatReadoutSummary => {
  const item = findRunbookItem(diagnostics, "chat");
  const lastSummary = diagnostics.session.lastSummary;
  return {
    status: item?.status ?? "pending",
    platformChatEnabled: diagnostics.chatReadout.platformChatEnabled,
    readerEnabled: diagnostics.chatReadout.readerEnabled,
    connectionPhase: diagnostics.chatReadout.connectionPhase,
    connectionLabel: diagnostics.chatReadout.connectionLabel,
    connectionMessage: sanitizeStoredText(diagnostics.chatReadout.connectionMessage, secrets),
    spokenMessageCount: lastSummary?.chatSpeechSpokenCount ?? 0,
    speechFailureCount: lastSummary?.chatSpeechFailureCount ?? 0,
    summary: sanitizeStoredText(
      `${item?.detail ?? "No chat readout validation retained."}${
        lastSummary ? ` Chat speech retained ${lastSummary.chatSpeechSpokenCount} spoken / ${lastSummary.chatSpeechFailureCount} failed.` : ""
      }`,
      secrets
    ),
    recommendation: sanitizeStoredText(item?.action ?? "Repeat validation with YouTube/Twitch chat connected and spoken.", secrets)
  };
};

const createQualityAutomationValidationSummary = (
  diagnostics: StreamDiagnostics,
  secrets: string[],
  now: Date,
  nativeRuntimeEvidence: ValidationNativeRuntimeEvidence | null
): StreamValidationQualityAutomationSummary | null => {
  const streamIsActive = diagnostics.telemetry.streamStatus === "live" || diagnostics.telemetry.streamStatus === "reconnecting";
  if (streamIsActive && !nativeRuntimeEvidence) {
    return null;
  }
  const retainedSummary = nativeRuntimeEvidence
    ? nativeRuntimeEvidence.retainedSummary
    : !streamIsActive && isRecentSessionSummary(diagnostics.session.lastSummary, now)
      ? diagnostics.session.lastSummary
      : null;
  const currentEvents = summarizeQualityAutomationEvents(
    filterQualityAutomationEvents(diagnostics.session.events, now, nativeRuntimeEvidence, retainedSummary)
  );
  const nativeRuntime = nativeRuntimeEvidence?.runtime ?? null;
  const nativeAutomaticUpdateCount =
    (nativeRuntime?.automaticReductionCount ?? 0) + (nativeRuntime?.automaticRestorationCount ?? 0);
  const nativeFailureCount = nativeRuntime?.liveVideoBitrateUpdateFailureCount ?? 0;
  const nativeOwned = nativeRuntime?.controlOwner === "native";
  const liveUpdateCount = Math.max(
    currentEvents.liveUpdateCount,
    retainedSummary?.qualityLiveUpdateCount ?? 0,
    nativeAutomaticUpdateCount
  );
  const nextTargetCount = Math.max(currentEvents.nextTargetCount, retainedSummary?.qualityNextTargetCount ?? 0);
  const failureCount = Math.max(
    currentEvents.failureCount,
    retainedSummary?.qualityUpdateFailureCount ?? 0,
    nativeFailureCount
  );
  const eventCount = Math.max(
    currentEvents.eventCount,
    retainedSummary?.qualityEventCount ?? 0,
    nativeAutomaticUpdateCount + nativeFailureCount
  );

  if (eventCount === 0 && liveUpdateCount === 0 && nextTargetCount === 0 && failureCount === 0) {
    return null;
  }

  const status: StreamValidationFeatureStatus =
    failureCount > 0 ? "fail" : liveUpdateCount > 0 || nextTargetCount > 0 ? "pass" : "warn";
  const summary = `${nativeOwned ? "Native-owned quality automation" : "Quality automation"} retained ${eventCount} event${eventCount === 1 ? "" : "s"}: ${liveUpdateCount} live update${liveUpdateCount === 1 ? "" : "s"}, ${nextTargetCount} next-start target${nextTargetCount === 1 ? "" : "s"}, ${failureCount} failed.`;
  const recommendation =
    failureCount > 0
      ? nativeOwned
        ? "Repeat validation after fixing failed updates from the native-owned bitrate controller."
        : "Repeat validation after fixing native live quality updates."
      : liveUpdateCount > 0
        ? nativeOwned
          ? "Keep this run as evidence that the native-owned bitrate controller applies automatic live bitrate changes."
          : "Keep this run as evidence that live bitrate/FPS relief can apply during a stream."
        : nextTargetCount > 0
          ? "Keep this run as evidence that the next-start quality fallback was armed and applied."
          : "Repeat validation under a controlled weak-network condition to prove automatic quality relief.";

  return {
    status,
    eventCount,
    liveUpdateCount,
    nextTargetCount,
    failureCount,
    summary: sanitizeStoredText(summary, secrets),
    recommendation: sanitizeStoredText(recommendation, secrets)
  };
};

const summarizeQualityAutomationEvents = (
  events: StreamDiagnostics["session"]["events"]
): Pick<StreamValidationQualityAutomationSummary, "eventCount" | "liveUpdateCount" | "nextTargetCount" | "failureCount"> => {
  const qualityEvents = events.filter((event) => event.kind === "quality");
  return {
    eventCount: qualityEvents.length,
    liveUpdateCount: qualityEvents.filter((event) => event.title === "Live quality target lowered").length,
    nextTargetCount: qualityEvents.filter((event) => event.title === "Auto quality target lowered").length,
    failureCount: qualityEvents.filter((event) => event.severity === "fail" || event.title === "Live quality update failed").length
  };
};

const filterQualityAutomationEvents = (
  events: StreamDiagnostics["session"]["events"],
  now: Date,
  nativeRuntimeEvidence: ValidationNativeRuntimeEvidence | null,
  retainedSummary: StreamDiagnostics["session"]["lastSummary"]
): StreamDiagnostics["session"]["events"] => {
  const startMs = nativeRuntimeEvidence
    ? Date.parse(nativeRuntimeEvidence.startedAt)
    : retainedSummary
      ? Date.parse(retainedSummary.startedAt)
    : now.getTime() - nativeRuntimeEvidenceMaxAgeMs;
  const endMs = nativeRuntimeEvidence
    ? Date.parse(nativeRuntimeEvidence.endedAt)
    : retainedSummary
      ? Date.parse(retainedSummary.endedAt)
    : now.getTime() + nativeRuntimeEvidenceFutureSkewMs;
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return [];
  }
  return events.filter((event) => {
    const eventAtMs = Date.parse(event.at);
    return Number.isFinite(eventAtMs) && eventAtMs >= startMs && eventAtMs <= endMs;
  });
};

const isRecentSessionSummary = (
  summary: StreamDiagnostics["session"]["lastSummary"],
  now: Date
): boolean => Boolean(summary && isRecentIsoDate(summary.endedAt, now));

const isRecentIsoDate = (value: unknown, now: Date): boolean =>
  typeof value === "string" && isRecentEpochMilliseconds(Date.parse(value), now);

const isRecentEpochMilliseconds = (value: unknown, now: Date): boolean => {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return false;
  }
  const ageMs = now.getTime() - value;
  return ageMs >= -nativeRuntimeEvidenceFutureSkewMs && ageMs <= nativeRuntimeEvidenceMaxAgeMs;
};

const findRunbookItem = (
  diagnostics: StreamDiagnostics,
  phase: StreamDiagnostics["validationRunbook"]["items"][number]["phase"]
): StreamDiagnostics["validationRunbook"]["items"][number] | null =>
  diagnostics.validationRunbook.items.find((item) => item.phase === phase) ?? null;

const createValidationRunId = ({
  createdAt,
  devicePlatform,
  deviceName,
  targetPlatform,
  transport,
  result
}: {
  createdAt: string;
  devicePlatform: StreamValidationDevicePlatform;
  deviceName: string;
  targetPlatform: string;
  transport: string;
  result: StreamValidationRunResult;
}): string => [
  "validation",
  createdAt.replace(/[^0-9]/g, ""),
  devicePlatform,
  slug(deviceName),
  slug(targetPlatform),
  slug(transport),
  result
].join("-");

const createStreamValidationRunFingerprint = (run: Omit<StreamValidationRun, "fingerprint">): string =>
  createStableFingerprint("svr1", toRunFingerprintPayload(run));

const createStreamValidationEvidenceFingerprint = (
  retainedRuns: StreamValidationRun[],
  scopedRuns: StreamValidationRun[],
  options: {
    maxAgeDays: number;
    requiredAppBuild: string;
    requiredSceneFingerprint: string;
    requiredTargetPlatform: string;
    requiredTransport: string;
    requiredVideoWidth: number;
    requiredVideoHeight: number;
    requiredVideoFps: number;
  }
): string =>
  createStableFingerprint("sve1", {
    options,
    retainedRuns: retainedRuns.map(toEvidenceFingerprintRunRef),
    scopedRuns: scopedRuns.map(toEvidenceFingerprintRunRef)
  });

const createEvidenceRunManifestItem = (
  run: StreamValidationRun,
  {
    ageDays,
    fresh,
    matchesScope
  }: {
    ageDays: number;
    fresh: boolean;
    matchesScope: boolean;
  }
): StreamValidationEvidenceRunManifestItem => {
  const platformPublishingFreshness = getRunPlatformPublishingFreshness(run);
  const platformPublishingObservedAgeMinutes = getPlatformPublishingObservedAgeMinutes(
    run.createdAt,
    platformPublishingFreshness.checkedAt
  );
  const nativeRuntimeNetwork = run.nativeRuntime?.network;
  return {
    id: run.id,
    fingerprint: run.fingerprint,
    createdAt: run.createdAt,
    ageDays,
    fresh,
    matchesScope,
    eligible: matchesScope && fresh,
    devicePlatform: run.devicePlatform,
    androidPublisherMode: run.androidPublisherMode,
    deviceName: run.deviceName,
    osVersion: run.osVersion,
    physicalDevice: run.physicalDevice,
    physicalDeviceStatus: run.physicalDeviceStatus,
    appBuild: run.appBuild,
    networkProfile: run.networkProfile,
    sceneFingerprint: run.sceneFingerprint,
    targetPlatform: run.targetPlatform,
    transport: run.transport,
    requestedVideoWidth: run.requestedVideoWidth,
    requestedVideoHeight: run.requestedVideoHeight,
    requestedVideoFps: run.requestedVideoFps,
    result: run.result,
    nativeRuntimePlatform: run.nativeRuntime?.platform ?? null,
    nativeRuntimeSessionId: run.nativeRuntimeSessionId,
    nativeRuntimeSessionStartedAt: run.nativeRuntimeSessionStartedAt,
    nativeRuntimeSessionEndedAt: run.nativeRuntimeSessionEndedAt,
    nativeRuntimeStatus: run.nativeRuntime?.status ?? null,
    nativeRuntimePublisherState: run.nativeRuntime?.publisherState ?? null,
    nativeRuntimePublisherPublishGeneration: run.nativeRuntime?.publisherPublishGeneration ?? 0,
    nativeRuntimeCurrentPublishVideoFrames: run.nativeRuntime?.currentPublishVideoFrames ?? 0,
    nativeRuntimeCurrentPublishAudioFrames: run.nativeRuntime?.currentPublishAudioFrames ?? 0,
    nativeRuntimeNetworkReported: nativeRuntimeNetwork !== undefined,
    nativeRuntimeNetworkStatus: nativeRuntimeNetwork?.status ?? null,
    nativeRuntimeNetworkTransport: nativeRuntimeNetwork?.transport ?? null,
    nativeRuntimeNetworkConstrained: nativeRuntimeNetwork?.constrained ?? false,
    nativeRuntimeNetworkMetered: nativeRuntimeNetwork?.metered ?? false,
    nativeRuntimeNetworkExpensive: nativeRuntimeNetwork?.expensive ?? false,
    nativeRuntimeNetworkDownstreamKbps: nativeRuntimeNetwork?.downstreamKbps ?? -1,
    nativeRuntimeNetworkUpstreamKbps: nativeRuntimeNetwork?.upstreamKbps ?? -1,
    nativeRuntimeNetworkChangeCount: nativeRuntimeNetwork?.changeCount ?? 0,
    nativeRuntimeNetworkChangedAt: nativeRuntimeNetwork?.changedAt ?? 0,
    nativeRuntimeNetworkSampledAt: nativeRuntimeNetwork?.sampledAt ?? 0,
    nativeRuntimeContinuityStatus: run.nativeRuntime?.continuityStatus ?? null,
    nativeRuntimeVideoStallCount: run.nativeRuntime?.videoStallCount ?? 0,
    nativeRuntimeAudioStallCount: run.nativeRuntime?.audioStallCount ?? 0,
    nativeRuntimeMaxVideoStallDurationMs: run.nativeRuntime?.maxVideoStallDurationMs ?? 0,
    nativeRuntimeMaxAudioStallDurationMs: run.nativeRuntime?.maxAudioStallDurationMs ?? 0,
    nativeRuntimeAvSyncStatus: run.nativeRuntime?.avSyncStatus ?? null,
    nativeRuntimeAvSyncSkewMs: run.nativeRuntime?.avSyncSkewMs ?? 0,
    nativeRuntimeAvSyncMaxAbsSkewMs: run.nativeRuntime?.avSyncMaxAbsSkewMs ?? 0,
    nativeRuntimeAvSyncSampleCount: run.nativeRuntime?.avSyncSampleCount ?? 0,
    nativeRuntimeAvSyncOutOfSyncSampleCount: run.nativeRuntime?.avSyncOutOfSyncSampleCount ?? 0,
    nativeRuntimeAvSyncIncidentCount: run.nativeRuntime?.avSyncIncidentCount ?? 0,
    nativeRuntimeAvSyncCriticalIncidentCount: run.nativeRuntime?.avSyncCriticalIncidentCount ?? 0,
    nativeRuntimeAvSyncMaxConsecutiveOutOfSyncSamples:
      run.nativeRuntime?.avSyncMaxConsecutiveOutOfSyncSamples ?? 0,
    nativeRuntimeVideoEncoderBackend: run.nativeRuntime?.videoEncoderBackend ?? null,
    nativeRuntimeAudioEncoderBackend: run.nativeRuntime?.audioEncoderBackend ?? null,
    nativeRuntimeEncoderProbeStatus: run.nativeRuntime?.encoderProbeStatus ?? null,
    nativeRuntimeEncoderProbeActiveEncoderInstancesVerified:
      run.nativeRuntime?.encoderProbeActiveEncoderInstancesVerified ?? false,
    nativeRuntimeEncoderProbeVideoEncodedOutputCount:
      run.nativeRuntime?.encoderProbeVideoEncodedOutputCount ?? 0,
    nativeRuntimeEncoderProbeAudioEncodedOutputCount:
      run.nativeRuntime?.encoderProbeAudioEncodedOutputCount ?? 0,
    nativeRuntimeEncoderProbeVideoBackend: run.nativeRuntime?.encoderProbeVideoBackend ?? null,
    nativeRuntimeEncoderProbeAudioBackend: run.nativeRuntime?.encoderProbeAudioBackend ?? null,
    nativeRuntimeEncoderProbeVideoConfigured: run.nativeRuntime?.encoderProbeVideoConfigured ?? false,
    nativeRuntimeEncoderProbeAudioConfigured: run.nativeRuntime?.encoderProbeAudioConfigured ?? false,
    nativeRuntimeEncoderProbeVideoWidth: run.nativeRuntime?.encoderProbeVideoWidth ?? 0,
    nativeRuntimeEncoderProbeVideoHeight: run.nativeRuntime?.encoderProbeVideoHeight ?? 0,
    nativeRuntimeEncoderProbeVideoFps: run.nativeRuntime?.encoderProbeVideoFps ?? 0,
    nativeRuntimeEncoderProbeVideoMeasurementReported:
      run.nativeRuntime?.encoderProbeVideoMeasurementReported ?? false,
    nativeRuntimeEncoderProbeVideoMeasuredFps: run.nativeRuntime?.encoderProbeVideoMeasuredFps ?? 0,
    nativeRuntimeEncoderProbeVideoMeasuredFrameIntervalSampleCount:
      run.nativeRuntime?.encoderProbeVideoMeasuredFrameIntervalSampleCount ?? 0,
    nativeRuntimeEncoderProbeMatchesRequestedOutput: hasExactNativeEncoderProbeOutputMatch(run),
    nativeRuntimeCongested: run.nativeRuntime?.congested ?? false,
    nativeRuntimeQueuedItems: run.nativeRuntime?.queuedItems ?? 0,
    nativeRuntimeCacheSize: run.nativeRuntime?.cacheSize ?? 0,
    nativeRuntimeBitrateAdaptationStatus: run.nativeRuntime?.bitrateAdaptationStatus ?? null,
    nativeRuntimeControlOwner: run.nativeRuntime?.controlOwner ?? null,
    nativeRuntimeControllerState: run.nativeRuntime?.controllerState ?? null,
    nativeRuntimeBaselineTargetKbps: run.nativeRuntime?.baselineTargetKbps ?? 0,
    nativeRuntimeEffectiveTargetKbps: run.nativeRuntime?.effectiveTargetKbps ?? 0,
    nativeRuntimeFloorTargetKbps: run.nativeRuntime?.floorTargetKbps ?? 0,
    nativeRuntimePendingTargetKbps: run.nativeRuntime?.pendingTargetKbps ?? 0,
    nativeRuntimeAutomaticReductionCount: run.nativeRuntime?.automaticReductionCount ?? 0,
    nativeRuntimeAutomaticRestorationCount: run.nativeRuntime?.automaticRestorationCount ?? 0,
    nativeRuntimePressureSampleCount: run.nativeRuntime?.pressureSampleCount ?? 0,
    nativeRuntimeHealthySampleCount: run.nativeRuntime?.healthySampleCount ?? 0,
    nativeRuntimeCooldownRemainingMs: run.nativeRuntime?.cooldownRemainingMs ?? 0,
    nativeRuntimeRecoveryEligibleInMs: run.nativeRuntime?.recoveryEligibleInMs ?? 0,
    nativeRuntimePublishGeneration: run.nativeRuntime?.publishGeneration ?? 0,
    nativeRuntimeCumulativeReconnectCount: run.nativeRuntime?.cumulativeReconnectCount ?? 0,
    nativeRuntimeLastDecisionAt: normalizeEpochMillisecondsDate(run.nativeRuntime?.lastDecisionAt),
    nativeRuntimeLastDecisionReason: run.nativeRuntime?.lastDecisionReason ?? "",
    nativeRuntimeInitialVideoBitrateKbps: run.nativeRuntime?.initialVideoBitrateKbps ?? 0,
    nativeRuntimeRequestedVideoBitrateKbps: run.nativeRuntime?.requestedVideoBitrateKbps ?? 0,
    nativeRuntimeAppliedVideoBitrateKbps: run.nativeRuntime?.appliedVideoBitrateKbps ?? 0,
    nativeRuntimeMinimumAppliedVideoBitrateKbps: run.nativeRuntime?.minimumAppliedVideoBitrateKbps ?? 0,
    nativeRuntimeLiveVideoBitrateUpdateCount: run.nativeRuntime?.liveVideoBitrateUpdateCount ?? 0,
    nativeRuntimeLiveVideoBitrateUpdateFailureCount: run.nativeRuntime?.liveVideoBitrateUpdateFailureCount ?? 0,
    nativeRuntimeLastVideoBitrateUpdateAt: normalizeEpochMillisecondsDate(
      run.nativeRuntime?.lastVideoBitrateUpdateAt
    ),
    nativeRuntimeDroppedVideoFrames: run.nativeRuntime?.droppedVideoFrames ?? 0,
    nativeRuntimeDroppedAudioFrames: run.nativeRuntime?.droppedAudioFrames ?? 0,
    nativeRuntimeCompositionStatus: run.nativeRuntime?.compositionStatus ?? null,
    nativeRuntimeCompositionAppliedCount: run.nativeRuntime?.compositionAppliedCount ?? 0,
    nativeRuntimeCompositionAppliedKinds: run.nativeRuntime?.compositionAppliedKinds ?? [],
    nativeRuntimeCompositionSkippedCount: run.nativeRuntime?.compositionSkippedCount ?? 0,
    nativeRuntimeCompositionSkippedKinds: run.nativeRuntime?.compositionSkippedKinds ?? [],
    nativeRuntimeSentVideoFrames: run.nativeRuntime?.sentVideoFrames ?? 0,
    nativeRuntimeSentAudioFrames: run.nativeRuntime?.sentAudioFrames ?? 0,
    nativeRuntimeBytesWritten: run.nativeRuntime?.bytesWritten ?? 0,
    nativeRuntimeMicCaptureStatus: run.nativeRuntime?.micCaptureStatus ?? null,
    nativeRuntimeMicCaptureBackend: run.nativeRuntime?.micCaptureBackend ?? null,
    nativeRuntimeMicCaptureSampleRate: run.nativeRuntime?.micCaptureSampleRate ?? 0,
    nativeRuntimeMicCaptureFallbackFrames: run.nativeRuntime?.micCaptureFallbackFrames ?? 0,
    nativeRuntimeMicCaptureLifecycleEventCount: run.nativeRuntime?.micCaptureLifecycleEventCount ?? 0,
    nativeRuntimeMicCaptureRouteChangeCount: run.nativeRuntime?.micCaptureRouteChangeCount ?? 0,
    nativeRuntimeMicCaptureInterruptionCount: run.nativeRuntime?.micCaptureInterruptionCount ?? 0,
    nativeRuntimeMicCaptureRecoveryCount: run.nativeRuntime?.micCaptureRecoveryCount ?? 0,
    nativeRuntimeMicCaptureRecoveryFailureCount: run.nativeRuntime?.micCaptureRecoveryFailureCount ?? 0,
    nativeRuntimeMicCaptureUnrecoveredEventCount: run.nativeRuntime?.micCaptureUnrecoveredEventCount ?? 0,
    nativeRuntimeMicCaptureLastRecoveryReason: run.nativeRuntime?.micCaptureLastRecoveryReason ?? "",
    nativeRuntimeMicCaptureLastRecoveryAt: run.nativeRuntime?.micCaptureLastRecoveryAt ?? 0,
    nativeRuntimeMicCaptureSuspended: run.nativeRuntime?.micCaptureSuspended ?? false,
    nativeRuntimePlaybackCaptureStatus: run.nativeRuntime?.playbackCaptureStatus ?? null,
    nativeRuntimePlaybackCaptureBackend: run.nativeRuntime?.playbackCaptureBackend ?? null,
    nativeRuntimePlaybackCaptureSampleRate: run.nativeRuntime?.playbackCaptureSampleRate ?? 0,
    nativeRuntimePlaybackCapturedFrames: run.nativeRuntime?.playbackCapturedFrames ?? 0,
    nativeRuntimePlaybackDroppedFrames: run.nativeRuntime?.playbackDroppedFrames ?? 0,
    nativeRuntimePlaybackUnderrunFrames: run.nativeRuntime?.playbackUnderrunFrames ?? 0,
    nativeRuntimePlaybackBufferedFrames: run.nativeRuntime?.playbackBufferedFrames ?? 0,
    nativeRuntimePlaybackCaptureLifecycleEventCount: run.nativeRuntime?.playbackCaptureLifecycleEventCount ?? 0,
    nativeRuntimePlaybackCaptureRouteChangeCount: run.nativeRuntime?.playbackCaptureRouteChangeCount ?? 0,
    nativeRuntimePlaybackCaptureInterruptionCount: run.nativeRuntime?.playbackCaptureInterruptionCount ?? 0,
    nativeRuntimePlaybackCaptureRecoveryCount: run.nativeRuntime?.playbackCaptureRecoveryCount ?? 0,
    nativeRuntimePlaybackCaptureRecoveryFailureCount: run.nativeRuntime?.playbackCaptureRecoveryFailureCount ?? 0,
    nativeRuntimePlaybackCaptureUnrecoveredEventCount:
      run.nativeRuntime?.playbackCaptureUnrecoveredEventCount ?? 0,
    nativeRuntimePlaybackCaptureLastRecoveryReason: run.nativeRuntime?.playbackCaptureLastRecoveryReason ?? "",
    nativeRuntimePlaybackCaptureLastRecoveryAt: run.nativeRuntime?.playbackCaptureLastRecoveryAt ?? 0,
    nativeRuntimePlaybackCaptureSuspended: run.nativeRuntime?.playbackCaptureSuspended ?? false,
    nativeRuntimeVideoFrameIntervalSampleCount: run.nativeRuntime?.videoFrameIntervalSampleCount ?? 0,
    nativeRuntimeVideoFrameIntervalAverageMs: run.nativeRuntime?.videoFrameIntervalAverageMs ?? 0,
    nativeRuntimeVideoFrameIntervalMaxMs: run.nativeRuntime?.videoFrameIntervalMaxMs ?? 0,
    nativeRuntimeVideoFrameIntervalJitterMs: run.nativeRuntime?.videoFrameIntervalJitterMs ?? 0,
    nativeRuntimeStillImageAssetCount: run.nativeRuntime?.stillImageAssetCount ?? 0,
    nativeRuntimeStillImageAssetLoadedCount: run.nativeRuntime?.stillImageAssetLoadedCount ?? 0,
    nativeRuntimeStillImageAssetMissingCount: run.nativeRuntime?.stillImageAssetMissingCount ?? 0,
    nativeRuntimeStillImageAssetDecodedCount: run.nativeRuntime?.stillImageAssetDecodedCount ?? 0,
    nativeRuntimeStillImageAssetDecodedPixelCount: run.nativeRuntime?.stillImageAssetDecodedPixelCount ?? 0,
    nativeRuntimeStillImageAssetCompositedCount: run.nativeRuntime?.stillImageAssetCompositedCount ?? 0,
    nativeRuntimeStillImageAssetCompositedPixelCount: run.nativeRuntime?.stillImageAssetCompositedPixelCount ?? 0,
    nativeRuntimeCompositorBackend: run.nativeRuntime?.runtimeCompositorBackend ?? null,
    nativeRuntimeCompositedFrameCount: run.nativeRuntime?.runtimeCompositedFrameCount ?? 0,
    nativeRuntimeDroppedFrameCount: run.nativeRuntime?.runtimeDroppedFrameCount ?? 0,
    nativeRuntimeCompositionFailureCount: run.nativeRuntime?.runtimeCompositionFailureCount ?? 0,
    nativeRuntimeLiveRenderGraphReloadCount: run.nativeRuntime?.liveRenderGraphReloadCount ?? 0,
    nativeRuntimeLiveRenderGraphRejectedUpdateCount: run.nativeRuntime?.liveRenderGraphRejectedUpdateCount ?? 0,
    nativeRuntimeStillImageAssetAppGroupCount: run.nativeRuntime?.stillImageAssetAppGroupCount ?? 0,
    nativeRuntimeStillImageAssetAppGroupLoadedCount: run.nativeRuntime?.stillImageAssetAppGroupLoadedCount ?? 0,
    nativeRuntimeStillImageAssetAppGroupDecodedCount: run.nativeRuntime?.stillImageAssetAppGroupDecodedCount ?? 0,
    nativeRuntimeStillImageAssetAppGroupDecodedPixelCount: run.nativeRuntime?.stillImageAssetAppGroupDecodedPixelCount ?? 0,
    nativeRuntimeStillImageAssetAppGroupCompositedCount: run.nativeRuntime?.stillImageAssetAppGroupCompositedCount ?? 0,
    nativeRuntimeStillImageAssetAppGroupCompositedPixelCount: run.nativeRuntime?.stillImageAssetAppGroupCompositedPixelCount ?? 0,
    nativeRuntimeLive2dSourceCount: run.nativeRuntime?.live2dSourceCount ?? 0,
    nativeRuntimeLive2dPosePayloadCount: run.nativeRuntime?.live2dPosePayloadCount ?? 0,
    nativeRuntimeLive2dActivePoseCount: run.nativeRuntime?.live2dActivePoseCount ?? 0,
    nativeRuntimeLive2dMissingPoseCount: run.nativeRuntime ? run.nativeRuntime.live2dMissingPoseCount : 0,
    nativeRuntimeLive2dRuntimeStatuses: run.nativeRuntime?.live2dRuntimeStatuses ?? [],
    nativeRuntimeLive2dRendererStatus: run.nativeRuntime?.live2dRendererStatus ?? null,
    nativeRuntimeLive2dRendererBackend: run.nativeRuntime?.live2dRendererBackend ?? null,
    nativeRuntimeLive2dSdkAvailable: run.nativeRuntime?.live2dSdkAvailable ?? false,
    nativeRuntimeLive2dSdkCoreVersion: run.nativeRuntime?.live2dSdkCoreVersion ?? 0,
    nativeRuntimeLive2dSdkFingerprintVerified: run.nativeRuntime?.live2dSdkFingerprintVerified ?? false,
    nativeRuntimeLive2dSdkMode: run.nativeRuntime?.live2dSdkMode ?? "none",
    nativeRuntimeLive2dSdkReleaseTrustVerified:
      run.nativeRuntime?.live2dSdkReleaseTrustVerified ?? false,
    nativeRuntimeLive2dModelLoadedCount: run.nativeRuntime?.live2dModelLoadedCount ?? 0,
    nativeRuntimeLive2dRenderedSourceCount: run.nativeRuntime?.live2dRenderedSourceCount ?? 0,
    nativeRuntimeLive2dRenderMissingCount: run.nativeRuntime?.live2dRenderMissingCount ?? 0,
    nativeRuntimeLive2dRenderFailureCount: run.nativeRuntime ? run.nativeRuntime.live2dRenderFailureCount : 0,
    nativeRuntimeLive2dRenderAttemptCount: run.nativeRuntime?.live2dRenderAttemptCount ?? 0,
    nativeRuntimeLive2dRenderSuccessCount: run.nativeRuntime?.live2dRenderSuccessCount ?? 0,
    nativeRuntimeLive2dRenderedPixelCount: run.nativeRuntime?.live2dRenderedPixelCount ?? 0,
    nativeRuntimeLive2dPoseAppliedSourceCount: run.nativeRuntime?.live2dPoseAppliedSourceCount ?? 0,
    nativeRuntimeVoicePitchEngineActive: run.nativeRuntime
      ? normalizeNativeVoicePitchEngineTelemetry(run.nativeRuntime.micEffectsVoicePitchEngineActive)
      : "legacy",
    nativeRuntimeVrmSourceCount: run.nativeRuntime?.vrmSourceCount ?? 0,
    nativeRuntimeVrmPosePayloadCount: run.nativeRuntime?.vrmPosePayloadCount ?? 0,
    nativeRuntimeVrmActivePoseCount: run.nativeRuntime?.vrmActivePoseCount ?? 0,
    nativeRuntimeVrmMissingPoseCount: run.nativeRuntime?.vrmMissingPoseCount ?? 0,
    nativeRuntimeVrmRendererStatus: run.nativeRuntime?.vrmRendererStatus ?? null,
    nativeRuntimeVrmRendererBackend: run.nativeRuntime?.vrmRendererBackend ?? null,
    nativeRuntimeVrmModelLoadedCount: run.nativeRuntime?.vrmModelLoadedCount ?? 0,
    nativeRuntimeVrmModelVersions: run.nativeRuntime?.vrmModelVersions ?? [],
    nativeRuntimeVrmHumanoidBoneCount: run.nativeRuntime?.vrmHumanoidBoneCount ?? 0,
    nativeRuntimeVrmExpressionCount: run.nativeRuntime?.vrmExpressionCount ?? 0,
    nativeRuntimeVrmMeshPrimitiveCount: run.nativeRuntime?.vrmMeshPrimitiveCount ?? 0,
    nativeRuntimeVrmSkinnedMeshPrimitiveCount: run.nativeRuntime?.vrmSkinnedMeshPrimitiveCount ?? 0,
    nativeRuntimeVrmSkinJointCount: run.nativeRuntime?.vrmSkinJointCount ?? 0,
    nativeRuntimeVrmPositionAccessorCount: run.nativeRuntime?.vrmPositionAccessorCount ?? 0,
    nativeRuntimeVrmVertexCount: run.nativeRuntime?.vrmVertexCount ?? 0,
    nativeRuntimeVrmIndexCount: run.nativeRuntime?.vrmIndexCount ?? 0,
    nativeRuntimeVrmBoundsAccessorCount: run.nativeRuntime?.vrmBoundsAccessorCount ?? 0,
    nativeRuntimeVrmSkinningAttributePrimitiveCount: run.nativeRuntime?.vrmSkinningAttributePrimitiveCount ?? 0,
    nativeRuntimeVrmTrianglePrimitiveCount: run.nativeRuntime?.vrmTrianglePrimitiveCount ?? 0,
    nativeRuntimeVrmUnsupportedPrimitiveModeCount: run.nativeRuntime?.vrmUnsupportedPrimitiveModeCount ?? 0,
    nativeRuntimeVrmNormalAccessorCount: run.nativeRuntime?.vrmNormalAccessorCount ?? 0,
    nativeRuntimeVrmTexcoordAccessorCount: run.nativeRuntime?.vrmTexcoordAccessorCount ?? 0,
    nativeRuntimeVrmMorphTargetCount: run.nativeRuntime?.vrmMorphTargetCount ?? 0,
    nativeRuntimeVrmMaterialCount: run.nativeRuntime?.vrmMaterialCount ?? 0,
    nativeRuntimeVrmTextureCount: run.nativeRuntime?.vrmTextureCount ?? 0,
    nativeRuntimeVrmImageCount: run.nativeRuntime?.vrmImageCount ?? 0,
    nativeRuntimeVrmUnsupportedImageMimeCount: run.nativeRuntime?.vrmUnsupportedImageMimeCount ?? 0,
    nativeRuntimeVrmTransparentMaterialCount: run.nativeRuntime?.vrmTransparentMaterialCount ?? 0,
    nativeRuntimeVrmPoseBoneCount: run.nativeRuntime?.vrmPoseBoneCount ?? 0,
    nativeRuntimeVrmPoseBoneAppliedCount: run.nativeRuntime?.vrmPoseBoneAppliedCount ?? 0,
    nativeRuntimeVrmPoseBoneUnsupportedCount: run.nativeRuntime?.vrmPoseBoneUnsupportedCount ?? 0,
    nativeRuntimeVrmPoseExpressionCount: run.nativeRuntime?.vrmPoseExpressionCount ?? 0,
    nativeRuntimeVrmPoseExpressionAppliedCount: run.nativeRuntime?.vrmPoseExpressionAppliedCount ?? 0,
    nativeRuntimeVrmPoseExpressionUnsupportedCount: run.nativeRuntime?.vrmPoseExpressionUnsupportedCount ?? 0,
    nativeRuntimeVrmRenderedSourceCount: run.nativeRuntime?.vrmRenderedSourceCount ?? 0,
    nativeRuntimeVrmRenderMissingCount: run.nativeRuntime?.vrmRenderMissingCount ?? 0,
    nativeRuntimeVrmRenderFailureCount: run.nativeRuntime?.vrmRenderFailureCount ?? 0,
    nativeRuntimeVrmRenderAttemptCount: run.nativeRuntime?.vrmRenderAttemptCount ?? 0,
    nativeRuntimeVrmRenderSuccessCount: run.nativeRuntime?.vrmRenderSuccessCount ?? 0,
    nativeRuntimeVrmRenderFailureAttemptCount: run.nativeRuntime?.vrmRenderFailureAttemptCount ?? 0,
    nativeRuntimeVrmRenderCoalescedRequestCount: run.nativeRuntime?.vrmRenderCoalescedRequestCount ?? 0,
    nativeRuntimeVrmLastRenderDurationMs: run.nativeRuntime?.vrmLastRenderDurationMs ?? 0,
    nativeRuntimeVrmMaxRenderDurationMs: run.nativeRuntime?.vrmMaxRenderDurationMs ?? 0,
    nativeRuntimeVrmLastRenderFailureCode: run.nativeRuntime?.vrmLastRenderFailureCode ?? "none",
    monitorHoldStatus: run.monitorHold?.status ?? null,
    monitorHoldSampleCount: run.monitorHold?.sampleCount ?? 0,
    monitorHoldDurationSeconds: run.monitorHold?.durationSeconds ?? 0,
    monitorHoldStability: run.monitorHold?.stability ?? null,
    monitorHoldAverageBitrateKbps: run.monitorHold?.averageBitrateKbps ?? 0,
    monitorHoldMinimumBitrateKbps: run.monitorHold?.minimumBitrateKbps ?? 0,
    monitorHoldAverageFps: run.monitorHold?.averageFps ?? 0,
    monitorHoldMinimumFps: run.monitorHold?.minimumFps ?? 0,
    monitorHoldDroppedFrameIncrease: run.monitorHold?.droppedFrameIncrease ?? 0,
    monitorHoldObservedReconnectAttempts: run.monitorHold?.observedReconnectAttempts ?? 0,
    faceTrackingStatus: run.faceTracking?.status ?? null,
    faceTrackingRuntimeFresh: run.faceTracking?.runtimeFresh ?? null,
    faceTrackingRuntimeAgeMs: run.faceTracking?.runtimeAgeMs ?? null,
    faceTrackingFaceLandmarkConfidence: run.faceTracking?.faceLandmarkConfidence ?? 0,
    faceTrackingFaceLandmarkReady: run.faceTracking?.faceLandmarkReady ?? false,
    faceTrackingLandmarkMotionScale: run.faceTracking?.landmarkMotionScale ?? 1,
    faceTrackingFaceControlScale: run.faceTracking?.faceControlScale ?? 0,
    faceTrackingPreparedPngTuberCount: run.faceTracking?.preparedPngTuberCount ?? 0,
    faceTrackingVisibleVrmCount: run.faceTracking?.visibleVrmCount ?? 0,
    faceTrackingNativeVrmRendererReady: run.faceTracking?.nativeVrmRendererReady ?? false,
    faceTrackingActiveMotionCount: run.faceTracking?.activeMotionCount ?? 0,
    faceTrackingRigIssueCount: run.faceTracking?.rigIssueCount ?? 0,
    faceTrackingRigQualityScore: run.faceTracking?.rigQualityScore ?? 0,
    faceTrackingRigQualityGrade: run.faceTracking?.rigQualityGrade ?? null,
    faceTrackingRigPartSeparationScore: run.faceTracking?.rigPartSeparationScore ?? 0,
    faceTrackingRigDepthContinuityScore: run.faceTracking?.rigDepthContinuityScore ?? 0,
    faceTrackingRigSemanticSegmentScore: run.faceTracking?.rigSemanticSegmentScore ?? 0,
    faceTrackingRigEyeMouthSegmentScore: run.faceTracking?.rigEyeMouthSegmentScore ?? 0,
    faceTrackingRigHorizontalAnchorScore: run.faceTracking?.rigHorizontalAnchorScore ?? 0,
    faceTrackingRigHighFidelityScore: run.faceTracking?.rigHighFidelityScore ?? 0,
    faceTrackingRigHighFidelityGrade: run.faceTracking?.rigHighFidelityGrade ?? null,
    audioStatus: run.audio?.status ?? null,
    audioMicExpected: run.audio?.micExpected ?? true,
    audioMicActivityStatus: run.audio?.micActivityStatus ?? null,
    audioMicActivitySource: run.audio?.micActivitySource ?? null,
    audioMicActivityObservationCount: run.audio?.micActivityObservationCount ?? 0,
    audioMicActivityPeakLevel: run.audio?.micActivityPeakLevel ?? 0,
    audioMicActivityActivePercent: run.audio?.micActivityActivePercent ?? 0,
    audioMicActivitySessionId: run.audio?.micActivitySessionId ?? null,
    audioMicActivityObservedAt: run.audio?.micActivityObservedAt ?? null,
    audioMicActivitySessionStartedAt: run.audio?.micActivitySessionStartedAt ?? null,
    audioMicActivitySessionEndedAt: run.audio?.micActivitySessionEndedAt ?? null,
    audioMicActivityFreshAtEnd: run.audio?.micActivityFreshAtEnd ?? false,
    audioOutputRoute: run.audio?.outputRoute ?? null,
    audioMonitorHeadphonesOnly: run.audio?.monitorHeadphonesOnly ?? false,
    audioNativeMonitorRunning: run.audio?.nativeMonitorRunning,
    audioNativeMonitorRoute: run.audio?.nativeMonitorRoute ?? "",
    audioNativeMonitorRouteMatchesOutput: run.audio?.nativeMonitorRouteMatchesOutput ?? false,
    audioNativeMonitorHeadphonesConnected: run.audio?.nativeMonitorHeadphonesConnected ?? false,
    audioNativeMonitorWrittenFrames: run.audio?.nativeMonitorWrittenFrames ?? 0,
    audioNativeMonitorDroppedFrames: run.audio?.nativeMonitorDroppedFrames ?? 0,
    audioNativeMonitorWrittenBuffers: run.audio?.nativeMonitorWrittenBuffers ?? 0,
    audioNativeMonitorDroppedBuffers: run.audio?.nativeMonitorDroppedBuffers ?? 0,
    audioMonitorRecoveryCount: run.audio?.monitorRecoveryCount,
    audioMonitorRecoveryFailureCount: run.audio?.monitorRecoveryFailureCount,
    audioMonitorLastRecoveryReason: run.audio?.monitorLastRecoveryReason,
    audioMonitorSuspended: run.audio?.monitorSuspended,
    audioMonitorLatencyStatus: run.audio?.monitorLatencyStatus ?? null,
    audioMonitorLatencyMs: run.audio?.monitorLatencyMs ?? null,
    audioMonitorLatencyBudgetMs: run.audio?.monitorLatencyBudgetMs ?? 0,
    audioMonitorLatencySource: run.audio?.monitorLatencySource ?? "",
    audioMonitorTuningNote: run.audio?.monitorTuningNote ?? "",
    audioBluetoothRoute: run.audio?.bluetoothRoute ?? false,
    audioBluetoothTuningReviewed: run.audio?.bluetoothTuningReviewed ?? false,
    chatReadoutStatus: run.chatReadout?.status ?? null,
    chatReadoutPlatformChatEnabled: run.chatReadout?.platformChatEnabled ?? false,
    chatReadoutReaderEnabled: run.chatReadout?.readerEnabled ?? false,
    chatReadoutConnectionPhase: run.chatReadout?.connectionPhase ?? "",
    chatReadoutConnectionLabel: run.chatReadout?.connectionLabel ?? "",
    chatReadoutConnectionMessage: run.chatReadout?.connectionMessage ?? "",
    chatReadoutSpokenMessageCount: run.chatReadout?.spokenMessageCount ?? 0,
    chatReadoutSpeechFailureCount: run.chatReadout?.speechFailureCount ?? 0,
    qualityAutomationStatus: run.qualityAutomation?.status ?? null,
    qualityAutomationLiveUpdateCount: run.qualityAutomation?.liveUpdateCount ?? 0,
    qualityAutomationNextTargetCount: run.qualityAutomation?.nextTargetCount ?? 0,
    qualityAutomationFailureCount: run.qualityAutomation?.failureCount ?? 0,
    platformPublishingPlatform: run.platformPublishing?.platform ?? null,
    platformPublishingStatus: run.platformPublishing?.status ?? null,
    platformPublishingFreshnessStatus: platformPublishingFreshness.status,
    platformPublishingCheckedAt: platformPublishingFreshness.checkedAt,
    platformPublishingFreshnessAgeMinutes: platformPublishingFreshness.ageMinutes,
    platformPublishingObservedAgeMinutes,
    platformPublishingYoutubeHasBroadcastId: run.platformPublishing?.youtube?.hasBroadcastId ?? false,
    platformPublishingYoutubeHasStreamId: run.platformPublishing?.youtube?.hasStreamId ?? false,
    platformPublishingYoutubeBroadcastStatus: run.platformPublishing?.youtube?.broadcastStatus ?? "",
    platformPublishingYoutubeBoundStreamId: run.platformPublishing?.youtube?.boundStreamId ?? "",
    platformPublishingYoutubeBroadcastPrivacyStatus: run.platformPublishing?.youtube?.broadcastPrivacyStatus ?? "",
    platformPublishingYoutubeStreamStatus: run.platformPublishing?.youtube?.streamStatus ?? "",
    platformPublishingYoutubeHealthStatus: run.platformPublishing?.youtube?.healthStatus ?? "",
    platformPublishingYoutubeHealthIssueCount: run.platformPublishing?.youtube?.healthIssueCount ?? 0,
    platformPublishingTwitchLiveStatus: run.platformPublishing?.twitch?.liveStatus ?? "",
    platformPublishingTwitchStartedAt: run.platformPublishing?.twitch?.startedAt ?? "",
    platformPublishingTwitchHasCategoryId: run.platformPublishing?.twitch?.hasCategoryId ?? false,
    platformPublishingTwitchChannelTitle: run.platformPublishing?.twitch?.channelTitle ?? "",
    platformPublishingTwitchChannelCategory: run.platformPublishing?.twitch?.channelCategory ?? "",
    platformPublishingTwitchChannelCategoryId: run.platformPublishing?.twitch?.channelCategoryId ?? "",
    platformPublishingTwitchChannelLanguage: run.platformPublishing?.twitch?.channelLanguage ?? "",
    platformPublishingTwitchViewerCount: run.platformPublishing?.twitch?.viewerCount ?? 0,
    summary: run.summary,
    recommendation: run.recommendation
  };
};

const toEvidenceFingerprintRunRef = (run: StreamValidationRun) => ({
  appBuild: run.appBuild,
  createdAt: run.createdAt,
  devicePlatform: run.devicePlatform,
  androidPublisherMode: run.androidPublisherMode,
  fingerprint: run.fingerprint,
  id: run.id,
  physicalDevice: run.physicalDevice,
  physicalDeviceStatus: run.physicalDeviceStatus,
  result: run.result,
  sceneFingerprint: run.sceneFingerprint,
  targetPlatform: run.targetPlatform,
  transport: run.transport
});

const toRunFingerprintPayload = ({
  recommendation: _recommendation,
  summary: _summary,
  nativeRuntime,
  ...payload
}: Omit<StreamValidationRun, "fingerprint">) => ({
  ...payload,
  nativeRuntime: toRunFingerprintNativeRuntime(nativeRuntime)
});

const toRunFingerprintNativeRuntime = (
  nativeRuntime: StreamSessionNativeRuntimeSummary | null
): Partial<StreamSessionNativeRuntimeSummary> | null => {
  if (!nativeRuntime) {
    return null;
  }

  const {
    vrmRenderAttemptCount,
    vrmRenderSuccessCount,
    vrmRenderFailureAttemptCount,
    vrmRenderCoalescedRequestCount,
    vrmLastRenderDurationMs,
    vrmMaxRenderDurationMs,
    vrmLastRenderFailureCode,
    micEffectsVoicePitchEngineRequested,
    micEffectsVoicePitchEngineActive,
    micEffectsVoicePitchEngineFallbackReason,
    micEffectsVoicePitchEngineFailureCount,
    ...legacyNativeRuntime
  } = nativeRuntime;
  const usesLegacyVrmDefaults =
    vrmRenderAttemptCount === 0 &&
    vrmRenderSuccessCount === 0 &&
    vrmRenderFailureAttemptCount === 0 &&
    vrmRenderCoalescedRequestCount === 0 &&
    vrmLastRenderDurationMs === 0 &&
    vrmMaxRenderDurationMs === 0 &&
    vrmLastRenderFailureCode === "none";
  const usesLegacyVoicePitchDefaults =
    (micEffectsVoicePitchEngineRequested ?? "legacy") === "legacy" &&
    (micEffectsVoicePitchEngineActive ?? "legacy") === "legacy" &&
    (micEffectsVoicePitchEngineFallbackReason ?? "") === "" &&
    (micEffectsVoicePitchEngineFailureCount ?? 0) === 0;

  return {
    ...legacyNativeRuntime,
    ...(usesLegacyVrmDefaults
      ? {}
      : {
          vrmRenderAttemptCount,
          vrmRenderSuccessCount,
          vrmRenderFailureAttemptCount,
          vrmRenderCoalescedRequestCount,
          vrmLastRenderDurationMs,
          vrmMaxRenderDurationMs,
          vrmLastRenderFailureCode
        }),
    ...(usesLegacyVoicePitchDefaults
      ? {}
      : {
          micEffectsVoicePitchEngineRequested,
          micEffectsVoicePitchEngineActive,
          micEffectsVoicePitchEngineFallbackReason,
          micEffectsVoicePitchEngineFailureCount
        })
  };
};

const createStableFingerprint = (prefix: string, value: unknown): string => {
  const canonical = JSON.stringify(canonicalize(value));
  return `${prefix}-${hashString(canonical)}-${canonical.length.toString(36)}`;
};

type CanonicalJson = null | boolean | number | string | CanonicalJson[] | { [key: string]: CanonicalJson };

const canonicalize = (value: unknown): CanonicalJson => {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (isRecord(value)) {
    return Object.keys(value)
      .sort()
      .reduce<{ [key: string]: CanonicalJson }>((canonical, key) => {
        canonical[key] = canonicalize(value[key]);
        return canonical;
      }, {});
  }
  return null;
};

const hashString = (value: string): string => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
};

const defaultDeviceName = (platform: StreamValidationDevicePlatform): string =>
  platform === "ios" ? "iOS device" : "Android device";

const createPhysicalDeviceEvidence = (
  platform: StreamValidationDevicePlatform,
  deviceName: string,
  osVersion: string,
  secrets: string[]
): Pick<
  StreamValidationRun,
  "physicalDevice" | "physicalDeviceStatus" | "physicalDeviceSummary" | "physicalDeviceRecommendation"
> => {
  const evidence = classifyPhysicalDeviceEvidence(platform, deviceName, osVersion);
  return {
    physicalDevice: evidence.physicalDevice,
    physicalDeviceStatus: evidence.status,
    physicalDeviceSummary: sanitizeStoredText(evidence.summary, secrets),
    physicalDeviceRecommendation: sanitizeStoredText(evidence.recommendation, secrets)
  };
};

const normalizePhysicalDeviceEvidence = (
  value: Record<string, unknown>,
  platform: StreamValidationDevicePlatform,
  deviceName: string,
  osVersion: string
): Pick<
  StreamValidationRun,
  "physicalDevice" | "physicalDeviceStatus" | "physicalDeviceSummary" | "physicalDeviceRecommendation"
> => {
  const fallback = classifyPhysicalDeviceEvidence(platform, deviceName, osVersion);
  const explicitStatus = normalizeOptionalFeatureStatus(value.physicalDeviceStatus);
  const physicalDevice =
    typeof value.physicalDevice === "boolean" ? value.physicalDevice : fallback.physicalDevice;
  const physicalDeviceStatus =
    explicitStatus ?? (physicalDevice ? "pass" : fallback.status);
  return {
    physicalDevice,
    physicalDeviceStatus,
    physicalDeviceSummary: normalizeText(value.physicalDeviceSummary, fallback.summary),
    physicalDeviceRecommendation: normalizeText(value.physicalDeviceRecommendation, fallback.recommendation)
  };
};

const classifyPhysicalDeviceEvidence = (
  platform: StreamValidationDevicePlatform,
  deviceName: string,
  osVersion: string
): {
  physicalDevice: boolean;
  status: StreamValidationFeatureStatus;
  summary: string;
  recommendation: string;
} => {
  const label = `${deviceName} ${osVersion}`.toLowerCase();
  if (virtualDevicePattern.test(label)) {
    return {
      physicalDevice: false,
      status: "fail",
      summary: `Validation device is virtual or non-release hardware: ${deviceName} / ${osVersion}.`,
      recommendation: "Repeat validation on a real iPhone/iPad or Android handset before commercial approval."
    };
  }

  if (!hasSpecificDeviceLabel(platform, deviceName, osVersion)) {
    return {
      physicalDevice: false,
      status: "warn",
      summary: `Physical device proof is incomplete: ${deviceName} / ${osVersion}.`,
      recommendation: "Enter the real device model/name and OS version from the physical validation device."
    };
  }

  return {
    physicalDevice: true,
    status: "pass",
    summary: `Physical device proof retained: ${deviceName} / ${osVersion}.`,
    recommendation: "Keep this physical-device identity with the retained release-candidate evidence."
  };
};

const virtualDevicePattern =
  /\b(simulator|emulator|android sdk|sdk_gphone|sdk phone|sdk_phone|aosp|generic|xcode|preview|browser|chrome|mock|test device|unknown)\b/i;

const hasSpecificDeviceLabel = (
  platform: StreamValidationDevicePlatform,
  deviceName: string,
  osVersion: string
): boolean => {
  const normalizedName = deviceName.trim().toLowerCase();
  const normalizedOs = osVersion.trim().toLowerCase();
  if (!normalizedName || !normalizedOs || normalizedName === defaultDeviceName(platform).toLowerCase()) {
    return false;
  }

  if (platform === "ios") {
    return /\b(iphone|ipad|ipod)\b/.test(normalizedName) && /\bios|ipados\b/.test(normalizedOs);
  }

  return (
    /\bandroid\b/.test(normalizedOs) &&
    !/^android\s*(device)?$/.test(normalizedName) &&
    normalizedName.length >= 4
  );
};

const sanitizeStoredText = (value: string, secrets: string[]): string =>
  secrets.reduce((current, secret) => redactSecret(current, secret), clampText(value.trim()));

const redactSecret = (value: string, secret: string): string => {
  const candidates = secretCandidates(secret);
  if (candidates.length === 0) {
    return value;
  }
  return candidates.reduce((current, candidate) => current.split(candidate).join("[redacted]"), value);
};

const secretCandidates = (secret: string): string[] => {
  const trimmed = secret.trim().replace(/^\/+/, "");
  const lastSegment = trimmed.split("/").filter(Boolean).at(-1) ?? "";
  return [...new Set([trimmed, lastSegment, encodeURIComponent(trimmed), encodeURIComponent(lastSegment)].filter(Boolean))].sort(
    (left, right) => right.length - left.length
  );
};

const normalizeText = (value: unknown, fallback: string): string =>
  typeof value === "string" && value.trim() ? clampText(value.trim()) : fallback;

const normalizeOptionalText = (value: unknown): string =>
  typeof value === "string" ? clampText(value.trim()) : "";

const clampText = (value: string): string => value.slice(0, 96);

const normalizeCount = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;

const normalizeNonNegativeEvidenceInteger = (value: unknown): number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;

const normalizeOptionalNonNegativeEvidenceInteger = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;

const hasExactNativeEncoderProbeOutputMatch = (run: StreamValidationRun): boolean => {
  return hasExactNativeEncoderProbeOutput(
    run.nativeRuntime,
    run.requestedVideoWidth,
    run.requestedVideoHeight,
    run.requestedVideoFps
  );
};

const enforceRequestedNativeEncoderOutputProof = (
  runtime: StreamSessionNativeRuntimeSummary | null,
  requestedVideoWidth: number,
  requestedVideoHeight: number,
  requestedVideoFps: number
): StreamSessionNativeRuntimeSummary | null => {
  if (
    !runtime ||
    runtime.status !== "pass" ||
    hasExactNativeEncoderProbeOutput(runtime, requestedVideoWidth, requestedVideoHeight, requestedVideoFps)
  ) {
    return runtime;
  }

  return {
    ...runtime,
    status: "warn",
    issueCount: runtime.issueCount + 1,
    summary: `Native runtime needs review on ${runtime.platform}: active encoder output does not match the requested ${requestedVideoWidth}x${requestedVideoHeight}@${requestedVideoFps} target or lacks sustained measured FPS evidence.`,
    recommendation: "Repeat the private ingest run after the native encoder reports the requested dimensions and at least two seconds of measured output FPS within tolerance."
  };
};

const hasExactNativeEncoderProbeOutput = (
  runtime: StreamSessionNativeRuntimeSummary | null,
  requestedVideoWidth: number,
  requestedVideoHeight: number,
  requestedVideoFps: number
): boolean => {
  const measuredOutputMatches = Boolean(
    runtime &&
      (!runtime.encoderProbeVideoMeasurementReported ||
        hasSufficientEffectiveEncoderFpsEvidence(
          requestedVideoFps,
          runtime.encoderProbeVideoMeasuredFps,
          runtime.encoderProbeVideoMeasuredFrameIntervalSampleCount
        ))
  );

  return Boolean(
    runtime &&
      runtime.encoderProbeStatus === "pass" &&
      isProductionNativeVideoEncoderBackend(runtime.platform, runtime.encoderProbeVideoBackend) &&
      isProductionNativeAudioEncoderBackend(runtime.platform, runtime.encoderProbeAudioBackend) &&
      runtime.encoderProbeActiveEncoderInstancesVerified &&
      runtime.encoderProbeVideoEncodedOutputCount > 0 &&
      runtime.encoderProbeAudioEncodedOutputCount > 0 &&
      runtime.encoderProbeVideoConfigured &&
      runtime.encoderProbeAudioConfigured &&
      requestedVideoWidth > 0 &&
      requestedVideoHeight > 0 &&
      requestedVideoFps > 0 &&
      runtime.encoderProbeVideoWidth === requestedVideoWidth &&
      runtime.encoderProbeVideoHeight === requestedVideoHeight &&
      runtime.encoderProbeVideoFps === requestedVideoFps &&
      measuredOutputMatches
  );
};

const normalizeNullableCount = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : null;

const normalizeUnitInterval = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;

const normalizeFiniteNumber = (value: unknown, fallback: number, min: number, max: number): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

const normalizeDateString = (value: unknown): string | null => {
  if (typeof value !== "string") {
    return null;
  }
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
};

const normalizeEpochMillisecondsDate = (value: unknown): string => {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return "";
  }
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : "";
};

const normalizeNow = (value: Date | undefined): Date => {
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value;
  }
  return new Date();
};

const normalizeMaxAgeDays = (value: number | undefined): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(1, Math.floor(value)) : defaultStreamValidationEvidenceMaxAgeDays;

const normalizeRequirement = (value: string | undefined): string =>
  typeof value === "string" ? value.trim() : "";

const normalizeBuildLabel = (value: string): string => value.trim().toLowerCase();

const ageInDays = (createdAt: string, now: Date): number => {
  const ageMs = Math.max(0, now.getTime() - Date.parse(createdAt));
  return Math.floor(ageMs / 86_400_000);
};

const normalizeDevicePlatform = (value: unknown): StreamValidationDevicePlatform | null =>
  value === "ios" || value === "android" ? value : null;

const normalizeAndroidPublisherMode = (value: unknown): StreamValidationRun["androidPublisherMode"] =>
  value === "mediacodec" || value === "rootencoder" ? value : null;

const normalizeResult = (value: unknown): StreamValidationRunResult | null =>
  value === "pass" || value === "warn" || value === "fail" ? value : null;

const normalizeChecklistStatus = (value: unknown): StreamDiagnostics["validation"]["status"] =>
  value === "ready" || value === "needs-test" || value === "blocked" ? value : "needs-test";

const normalizeDiagnosticStatus = (value: unknown): StreamDiagnostics["status"] =>
  value === "pass" || value === "warn" || value === "fail" || value === "info" ? value : "info";

const normalizeSessionOutcome = (value: unknown): StreamValidationRun["sessionOutcome"] =>
  value === "clean" || value === "warn" || value === "fail" ? value : null;

const normalizeFaceTrackingValidationSummary = (value: unknown): StreamValidationFaceTrackingSummary | null => {
  if (!isRecord(value)) {
    return null;
  }
  return {
    status: normalizeFaceTrackingDiagnosticStatus(value.status),
    enabled: value.enabled === true,
    inputMode: value.inputMode === "native-camera" ? "native-camera" : "simulated",
    rigMode: value.rigMode === "layered-2d" ? "layered-2d" : "still-image-2d",
    runtimeStatus: normalizeFaceTrackingRuntimeStatus(value.runtimeStatus),
    runtimeAgeMs: normalizeNullableCount(value.runtimeAgeMs),
    runtimeFresh: value.runtimeFresh === true,
    faceLandmarkConfidence: normalizeUnitInterval(value.faceLandmarkConfidence),
    faceLandmarkReady: value.faceLandmarkReady === true,
    landmarkMotionScale: normalizeUnitInterval(value.landmarkMotionScale ?? 1),
    faceControlScale: normalizeUnitInterval(value.faceControlScale ?? 0),
    visibleAvatarCount: normalizeCount(value.visibleAvatarCount),
    preparedPngTuberCount: normalizeCount(value.preparedPngTuberCount),
    visibleVrmCount: normalizeCount(value.visibleVrmCount),
    nativeVrmRendererReady: value.nativeVrmRendererReady === true,
    activeMotionCount: normalizeCount(value.activeMotionCount),
    rigIssueCount: normalizeCount(value.rigIssueCount),
    rigIssueSummary: normalizeText(value.rigIssueSummary, "No still-image rig issues."),
    rigQualityScore: normalizeScore(value.rigQualityScore),
    rigQualityGrade: normalizeFaceTrackingRigQualityGrade(value.rigQualityGrade),
    rigPartSeparationScore: normalizeScore(value.rigPartSeparationScore),
    rigDepthContinuityScore: normalizeScore(value.rigDepthContinuityScore),
    rigSemanticSegmentScore: normalizeScore(value.rigSemanticSegmentScore),
    rigEyeMouthSegmentScore: normalizeScore(value.rigEyeMouthSegmentScore),
    rigHorizontalAnchorScore: normalizeScore(value.rigHorizontalAnchorScore),
    rigHighFidelityScore: normalizeScore(value.rigHighFidelityScore),
    rigHighFidelityGrade: normalizeFaceTrackingRigQualityGrade(value.rigHighFidelityGrade),
    summary: normalizeText(value.summary, "No face tracking validation evidence retained."),
    recommendation: normalizeText(value.recommendation, "Repeat face tracking validation on a physical mobile device.")
  };
};

const normalizeFaceTrackingDiagnosticStatus = (value: unknown): StreamValidationFaceTrackingSummary["status"] =>
  value === "pass" || value === "warn" || value === "info" ? value : "info";

const normalizeFaceTrackingRuntimeStatus = (value: unknown): StreamValidationFaceTrackingSummary["runtimeStatus"] =>
  value === "disabled" || value === "tracking" || value === "lost" || value === "unavailable" ? value : "unavailable";

const normalizeFaceTrackingRigQualityGrade = (value: unknown): StreamValidationFaceTrackingSummary["rigQualityGrade"] =>
  value === "ready" || value === "review" || value === "blocked" ? value : "blocked";

const normalizeScore = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : 0;

interface ValidationMicActivitySessionContext {
  sessionId: string | null;
  startedAt: string | null;
  endedAt: string | null;
  createdAt?: string | null;
}

const normalizeAudioValidationSummary = (
  value: unknown,
  sessionContext: ValidationMicActivitySessionContext
): StreamValidationAudioSummary | null => {
  if (!isRecord(value)) {
    return null;
  }
  const outputRoute = normalizeAudioOutputRoute(value.outputRoute);
  const nativeMonitorReported = value.nativeMonitorReported === true;
  const nativeMonitorRoute = normalizeText(value.nativeMonitorRoute, "unknown");
  const nativeMonitorRouteMatchesOutput =
    value.nativeMonitorRouteMatchesOutput === true ||
    (value.nativeMonitorRouteMatchesOutput !== false &&
      createNativeMonitorRouteMatch(outputRoute, {
        nativeMonitorReported,
        nativeMonitorRoute
      }));
  const bluetoothRoute = value.bluetoothRoute === true || isBluetoothMonitorRoute(outputRoute);
  const monitorLatencyMs =
    typeof value.monitorLatencyMs === "number" &&
    Number.isFinite(value.monitorLatencyMs) &&
    value.monitorLatencyMs >= 0
      ? Math.floor(value.monitorLatencyMs)
      : null;
  const monitorLatencyBudgetMs =
    normalizeCount(value.monitorLatencyBudgetMs) || (bluetoothRoute ? bluetoothMonitorLatencyBudgetMs : defaultMonitorLatencyBudgetMs);
  const micExpected = value.micExpected !== false;
  const micActivityStatus = normalizeMicActivityStatus(value.micActivityStatus);
  const micActivitySource =
    value.micActivitySource === "native-pcm"
      ? "native-pcm"
      : value.micActivitySource === "simulated"
        ? "simulated"
        : "none";
  const micActivityFieldsReported =
    typeof value.micExpected === "boolean" &&
    normalizeMicActivityStatus(value.micActivityStatus) === value.micActivityStatus &&
    (value.micActivitySource === "native-pcm" ||
      value.micActivitySource === "simulated" ||
      value.micActivitySource === "none") &&
    typeof value.micActivityObservationCount === "number" &&
    Number.isSafeInteger(value.micActivityObservationCount) &&
    value.micActivityObservationCount >= 0 &&
    typeof value.micActivityPeakLevel === "number" &&
    Number.isFinite(value.micActivityPeakLevel) &&
    value.micActivityPeakLevel >= 0 &&
    value.micActivityPeakLevel <= 1 &&
    typeof value.micActivityActivePercent === "number" &&
    Number.isSafeInteger(value.micActivityActivePercent) &&
    value.micActivityActivePercent >= 0 &&
    value.micActivityActivePercent <= 100;
  const micActivityObservationCount = normalizeNonNegativeEvidenceInteger(value.micActivityObservationCount);
  const micActivityPeakLevel =
    typeof value.micActivityPeakLevel === "number" &&
    Number.isFinite(value.micActivityPeakLevel) &&
    value.micActivityPeakLevel >= 0 &&
    value.micActivityPeakLevel <= 1
      ? value.micActivityPeakLevel
      : 0;
  const micActivityActivePercent =
    typeof value.micActivityActivePercent === "number" &&
    Number.isSafeInteger(value.micActivityActivePercent) &&
    value.micActivityActivePercent >= 0 &&
    value.micActivityActivePercent <= 100
      ? value.micActivityActivePercent
      : 0;
  const micActivitySessionId = normalizeText(value.micActivitySessionId, "") || null;
  const micActivityObservedAt =
    value.micActivityObservedAt === null ? null : normalizeDateString(value.micActivityObservedAt);
  const micActivitySessionStartedAt = normalizeDateString(value.micActivitySessionStartedAt);
  const micActivitySessionEndedAt = normalizeDateString(value.micActivitySessionEndedAt);
  const micActivityFreshAtEnd = value.micActivityFreshAtEnd === true;
  const micActivityProvenanceFieldsReported =
    typeof value.micActivitySessionId === "string" &&
    Boolean(value.micActivitySessionId.trim()) &&
    (value.micActivityObservedAt === null || micActivityObservedAt !== null) &&
    micActivitySessionStartedAt !== null &&
    micActivitySessionEndedAt !== null &&
    typeof value.micActivityFreshAtEnd === "boolean";
  const micActivityProof = {
    micExpected,
    activityStatus: micActivityStatus,
    activitySource: micActivitySource,
    observationCount: micActivityObservationCount,
    peakLevel: micActivityPeakLevel,
    activePercent: micActivityActivePercent
  } satisfies BroadcastMicActivityProof;
  const micActivityPass =
    micActivityFieldsReported &&
    micActivityProvenanceFieldsReported &&
    isBroadcastMicActivityProofPass(micActivityProof) &&
    isMicActivityProofProvenancePass({
      proof: micActivityProof,
      sessionId: micActivitySessionId,
      observedAt: micActivityObservedAt,
      sessionStartedAt: micActivitySessionStartedAt,
      sessionEndedAt: micActivitySessionEndedAt,
      freshAtEnd: micActivityFreshAtEnd,
      expectedSessionId: sessionContext.sessionId,
      expectedSessionStartedAt: sessionContext.startedAt,
      expectedSessionEndedAt: sessionContext.endedAt,
      evidenceCreatedAt: sessionContext.createdAt
    });
  const storedStatus = normalizeFeatureStatus(value.status);
  const status = storedStatus === "pass" && !micActivityPass ? "warn" : storedStatus;
  const legacyMicActivitySummary = micExpected
    ? "Mic activity proof is not verified; current native PCM activity is required."
    : "Mic activity not required because the broadcast mic is intentionally muted.";
  const legacyMicActivityRecommendation = micExpected
    ? "Repeat a private spoken segment until the live audio silence guard passes with current native PCM activity."
    : "Keep the mic intentionally muted unless voice should be included in the broadcast.";
  return {
    status,
    micExpected,
    micActivityStatus,
    micActivitySource,
    micActivityObservationCount,
    micActivityPeakLevel,
    micActivityActivePercent,
    micActivitySessionId,
    micActivityObservedAt,
    micActivitySessionStartedAt,
    micActivitySessionEndedAt,
    micActivityFreshAtEnd,
    micEffectsEnabled: value.micEffectsEnabled === true,
    presetId: normalizeText(value.presetId, "unknown"),
    micEffectsSettingsSource:
      value.micEffectsSettingsSource === "native-applied" ? "native-applied" : "profile-requested",
    micEffectsSettingsMatchProfile: value.micEffectsSettingsMatchProfile === true,
    inputGainDb: normalizeFiniteNumber(value.inputGainDb, 0, -12, 12),
    noiseGateDb: normalizeFiniteNumber(value.noiseGateDb, -60, -70, -25),
    compression: normalizeFiniteNumber(value.compression, 0, 0, 1),
    compressorAdvancedEnabled: value.compressorAdvancedEnabled === true,
    compressorThresholdDb: normalizeFiniteNumber(value.compressorThresholdDb, -12, -40, -3),
    compressorRatio: normalizeFiniteNumber(value.compressorRatio, 4, 1, 20),
    compressorKneeDb: normalizeFiniteNumber(value.compressorKneeDb, 6, 0, 12),
    compressorAttackMs: normalizeFiniteNumber(value.compressorAttackMs, 8, 1, 100),
    compressorReleaseMs: normalizeFiniteNumber(value.compressorReleaseMs, 120, 20, 1_000),
    compressorMakeupGainDb: normalizeFiniteNumber(value.compressorMakeupGainDb, 0, 0, 12),
    eqLowDb: normalizeFiniteNumber(value.eqLowDb, 0, -12, 12),
    eqMidDb: normalizeFiniteNumber(value.eqMidDb, 0, -12, 12),
    eqHighDb: normalizeFiniteNumber(value.eqHighDb, 0, -12, 12),
    voicePitchSemitones: normalizeFiniteNumber(value.voicePitchSemitones, 0, -12, 12),
    reverbMix: normalizeFiniteNumber(value.reverbMix, 0, 0, 0.5),
    duckingEnabled: value.duckingEnabled === true,
    duckingThresholdDb: normalizeFiniteNumber(value.duckingThresholdDb, -32, -60, -10),
    duckingAttenuationDb: normalizeFiniteNumber(value.duckingAttenuationDb, 12, 0, 24),
    duckingAttackMs: normalizeFiniteNumber(value.duckingAttackMs, 20, 5, 250),
    duckingHoldMs: normalizeFiniteNumber(value.duckingHoldMs, 180, 0, 1_000),
    duckingReleaseMs: normalizeFiniteNumber(value.duckingReleaseMs, 350, 50, 2_000),
    duckingSupported: value.duckingSupported === true,
    duckingActive: value.duckingActive === true,
    duckedFrames: normalizeCount(value.duckedFrames),
    duckingCurrentGain: normalizeFiniteNumber(value.duckingCurrentGain, 1, 0, 1),
    maximumDuckingReductionDb: normalizeFiniteNumber(value.maximumDuckingReductionDb, 0, 0, 120),
    duckingBackend: normalizeText(value.duckingBackend, "none"),
    monitorEnabled: value.monitorEnabled === true,
    monitorVolume: normalizeFiniteNumber(value.monitorVolume, 0, 0, 1),
    monitorHeadphonesOnly: value.monitorHeadphonesOnly === true,
    monitorRouteStatus: normalizeAudioRouteStatus(value.monitorRouteStatus),
    outputRoute,
    outputName: normalizeText(value.outputName, "Unknown output"),
    headphonesConnected: value.headphonesConnected === true,
    routeCheckedAt: normalizeDateString(value.routeCheckedAt),
    routeStale: value.routeStale === true,
    nativeMonitorReported,
    nativeMonitorRunning: value.nativeMonitorRunning === true,
    nativeMonitorRoute,
    nativeMonitorOutputName: normalizeText(value.nativeMonitorOutputName, "Unknown"),
    nativeMonitorRouteMatchesOutput,
    nativeMonitorHeadphonesConnected: value.nativeMonitorHeadphonesConnected === true,
    nativeMonitorWrittenFrames: normalizeCount(value.nativeMonitorWrittenFrames),
    nativeMonitorDroppedFrames: normalizeCount(value.nativeMonitorDroppedFrames),
    nativeMonitorWrittenBuffers: normalizeCount(value.nativeMonitorWrittenBuffers),
    nativeMonitorDroppedBuffers: normalizeCount(value.nativeMonitorDroppedBuffers),
    monitorRecoveryCount: normalizeOptionalNonNegativeEvidenceInteger(value.monitorRecoveryCount),
    monitorRecoveryFailureCount: normalizeOptionalNonNegativeEvidenceInteger(value.monitorRecoveryFailureCount),
    monitorLastRecoveryReason:
      typeof value.monitorLastRecoveryReason === "string"
        ? normalizeOptionalText(value.monitorLastRecoveryReason)
        : undefined,
    monitorSuspended:
      typeof value.monitorSuspended === "boolean" ? value.monitorSuspended : undefined,
    monitorLatencyMs,
    monitorLatencyBudgetMs,
    monitorLatencyStatus: normalizeFeatureStatus(value.monitorLatencyStatus),
    monitorLatencySource: normalizeOptionalText(value.monitorLatencySource),
    bluetoothRoute,
    bluetoothTuningReviewed: value.bluetoothTuningReviewed === true || (bluetoothRoute === false && value.bluetoothTuningReviewed !== false),
    monitorTuningNote: normalizeOptionalText(value.monitorTuningNote),
    levelSource:
      value.levelSource === "native-pcm"
        ? "native-pcm"
        : value.levelSource === "simulated"
          ? "simulated"
          : "none",
    levelSampleCount: normalizeCount(value.levelSampleCount),
    averageLevel: normalizeFiniteNumber(value.averageLevel, 0, 0, 1),
    peakLevel: normalizeFiniteNumber(value.peakLevel, 0, 0, 1),
    activeLevelPercent: Math.min(100, normalizeCount(value.activeLevelPercent)),
    clippedLevelCount: normalizeCount(value.clippedLevelCount),
    summary:
      micActivityFieldsReported
        ? normalizeText(value.summary, legacyMicActivitySummary)
        : `${legacyMicActivitySummary} ${normalizeText(value.summary, "No mic FX/headphone monitor validation evidence retained.")}`,
    recommendation:
      micActivityFieldsReported
        ? normalizeText(value.recommendation, legacyMicActivityRecommendation)
        : legacyMicActivityRecommendation
  };
};

const normalizeMonitorHoldValidationSummary = (value: unknown): StreamValidationMonitorHoldSummary | null => {
  if (!isRecord(value)) {
    return null;
  }
  return {
    status: normalizeFeatureStatus(value.status),
    sampleCount: normalizeCount(value.sampleCount),
    durationSeconds: normalizeCount(value.durationSeconds),
    stability: normalizeHealthStability(value.stability),
    averageBitrateKbps: normalizeCount(value.averageBitrateKbps),
    minimumBitrateKbps: normalizeCount(value.minimumBitrateKbps),
    averageFps: normalizeFiniteNumber(value.averageFps, 0, 0, 240),
    minimumFps: normalizeFiniteNumber(value.minimumFps, 0, 0, 240),
    droppedFrameIncrease: normalizeCount(value.droppedFrameIncrease),
    observedReconnectAttempts: normalizeCount(value.observedReconnectAttempts),
    summary: normalizeText(value.summary, "No stable monitor-hold validation evidence retained."),
    recommendation: normalizeText(value.recommendation, "Repeat validation with a stable private monitor hold.")
  };
};

const normalizeHealthStability = (value: unknown): StreamHealthHistoryStability =>
  value === "stable" || value === "watch" || value === "unstable" || value === "unknown" ? value : "unknown";

const normalizeChatReadoutValidationSummary = (value: unknown): StreamValidationChatReadoutSummary | null => {
  if (!isRecord(value)) {
    return null;
  }
  return {
    status: normalizeFeatureStatus(value.status),
    platformChatEnabled: value.platformChatEnabled === true,
    readerEnabled: value.readerEnabled === true,
    connectionPhase: normalizeText(value.connectionPhase, "unknown"),
    connectionLabel: normalizeText(value.connectionLabel, ""),
    connectionMessage: normalizeText(value.connectionMessage, ""),
    spokenMessageCount: normalizeCount(value.spokenMessageCount),
    speechFailureCount: normalizeCount(value.speechFailureCount),
    summary: normalizeText(value.summary, "No chat readout validation evidence retained."),
    recommendation: normalizeText(value.recommendation, "Repeat validation with YouTube/Twitch chat connected and spoken.")
  };
};

const normalizeQualityAutomationValidationSummary = (value: unknown): StreamValidationQualityAutomationSummary | null => {
  if (!isRecord(value)) {
    return null;
  }
  const eventCount = normalizeCount(value.eventCount);
  const liveUpdateCount = normalizeCount(value.liveUpdateCount);
  const nextTargetCount = normalizeCount(value.nextTargetCount);
  const failureCount = normalizeCount(value.failureCount);
  if (eventCount === 0 && liveUpdateCount === 0 && nextTargetCount === 0 && failureCount === 0) {
    return null;
  }
  return {
    status: normalizeFeatureStatus(value.status),
    eventCount,
    liveUpdateCount,
    nextTargetCount,
    failureCount,
    summary: normalizeText(value.summary, "No quality automation validation evidence retained."),
    recommendation: normalizeText(value.recommendation, "Repeat validation under weak-network conditions.")
  };
};

const normalizeFeatureStatus = (value: unknown): StreamValidationFeatureStatus =>
  value === "pass" || value === "warn" || value === "fail" || value === "pending" ? value : "pending";

const normalizeOptionalFeatureStatus = (value: unknown): StreamValidationFeatureStatus | null =>
  value === "pass" || value === "warn" || value === "fail" || value === "pending" ? value : null;

const normalizeAudioRouteStatus = (value: unknown): AudioRouteMonitorStatus =>
  value === "pass" || value === "warn" || value === "fail" || value === "info" ? value : "info";

const normalizeMicActivityStatus = (value: unknown): BroadcastMicActivityProofStatus =>
  value === "pass" || value === "warn" || value === "info" || value === "not-required" ? value : "warn";

const normalizeAudioOutputRoute = (value: unknown): AudioOutputRouteKind =>
  value === "speaker" ||
  value === "receiver" ||
  value === "wired-headphones" ||
  value === "wired-headset" ||
  value === "usb-headset" ||
  value === "bluetooth-a2dp" ||
  value === "bluetooth-sco" ||
  value === "airplay" ||
  value === "hdmi" ||
  value === "other" ||
  value === "unknown"
    ? value
    : "unknown";

const normalizePlatformPublishingDiagnostics = (value: unknown): StreamDiagnostics["platformPublishing"] | null => {
  if (!isRecord(value)) {
    return null;
  }
  const platform =
    value.platform === "youtube-live" || value.platform === "twitch" || value.platform === "custom"
      ? value.platform
      : null;
  const status = normalizeDiagnosticStatus(value.status);
  if (!platform) {
    return null;
  }
  return {
    platform,
    status,
    summary: normalizeText(value.summary, "No platform publishing dashboard status retained."),
    recommendation: normalizeText(value.recommendation, "Refresh platform publishing status during private validation."),
    youtube: normalizeYouTubePublishingDiagnostics(value.youtube),
    twitch: normalizeTwitchPublishingDiagnostics(value.twitch)
  };
};

const normalizePlatformPublishingFreshness = (
  value: unknown,
  platformPublishing: StreamDiagnostics["platformPublishing"] | null,
  targetPlatform: string,
  createdAt: string
): PlatformPublishingFreshness => {
  if (isRecord(value)) {
    const status = normalizePlatformPublishingFreshnessStatus(value.status);
    return {
      status,
      platformLabel: normalizeText(value.platformLabel, platformPublishing?.platform === "twitch" ? "Twitch" : "YouTube"),
      checkedAt: normalizeText(value.checkedAt, ""),
      ageMinutes: normalizeNullableCount(value.ageMinutes),
      summary: normalizeText(value.summary, "No platform dashboard freshness evidence retained."),
      recommendation: normalizeText(
        value.recommendation,
        "Refresh platform dashboard status during private validation."
      )
    };
  }

  return assessPlatformPublishingFreshness(
    {
      platform: resolvePlatformPublishingFreshnessPlatform(targetPlatform),
      youtube: platformPublishing?.youtube ?? null,
      twitch: platformPublishing?.twitch ?? null
    },
    new Date(createdAt)
  );
};

const normalizePlatformPublishingFreshnessStatus = (value: unknown): PlatformPublishingFreshnessStatus =>
  value === "fresh" || value === "missing" || value === "invalid" || value === "stale" || value === "not-applicable"
    ? value
    : "missing";

const normalizeYouTubePublishingDiagnostics = (
  value: unknown
): StreamDiagnostics["platformPublishing"]["youtube"] => {
  if (!isRecord(value)) {
    return null;
  }
  return {
    hasBroadcastId: value.hasBroadcastId === true,
    hasStreamId: value.hasStreamId === true,
    broadcastStatus: normalizeText(value.broadcastStatus, ""),
    boundStreamId: normalizeText(value.boundStreamId, ""),
    broadcastPrivacyStatus: normalizeText(value.broadcastPrivacyStatus, ""),
    streamStatus: normalizeText(value.streamStatus, ""),
    healthStatus: normalizeText(value.healthStatus, ""),
    healthIssueCount: normalizeCount(value.healthIssueCount),
    statusCheckedAt: normalizeDateString(value.statusCheckedAt) ?? ""
  };
};

const normalizeTwitchPublishingDiagnostics = (
  value: unknown
): StreamDiagnostics["platformPublishing"]["twitch"] => {
  if (!isRecord(value)) {
    return null;
  }
  return {
    liveStatus: normalizeText(value.liveStatus, ""),
    viewerCount: normalizeCount(value.viewerCount),
    hasCategory: value.hasCategory === true,
    hasCategoryId: value.hasCategoryId === true,
    language: normalizeText(value.language, ""),
    channelTitle: normalizeText(value.channelTitle, ""),
    channelCategory: normalizeText(value.channelCategory, ""),
    channelCategoryId: normalizeText(value.channelCategoryId, ""),
    channelLanguage: normalizeText(value.channelLanguage, ""),
    startedAt: normalizeText(value.startedAt, ""),
    statusCheckedAt: normalizeDateString(value.statusCheckedAt) ?? ""
  };
};

const normalizeValidationItemStatuses = (value: unknown): StreamValidationRun["validationItemStatuses"] => {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item) => {
    if (!isRecord(item)) {
      return [];
    }
    const id = normalizeText(item.id, "");
    const status = item.status;
    if (!id || (status !== "pass" && status !== "warn" && status !== "fail" && status !== "pending")) {
      return [];
    }
    return [{ id, status }];
  });
};

const slug = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "unknown";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
