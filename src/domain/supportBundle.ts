import {
  createEvidencePersistenceSnapshot,
  createUnavailableEvidencePersistenceSnapshot,
  type EvidencePersistenceSnapshot
} from "./evidencePersistence";
import { broadcastMixerChannels, getDestinationPreset, type StudioProfile } from "./profiles";
import {
  assessPlatformPublishingFreshness,
  type PlatformPublishingFreshnessStatus
} from "./platformPublishingFreshness";
import {
  createPublicLaunchChecklist,
  type PublicLaunchChecklist
} from "./publicLaunchChecklist";
import type { ReadinessReport } from "./readiness";
import type { ChatOverlaySource, SceneDocument, SceneSource, SourceKind, Transform } from "./scene";
import {
  createSceneCompositionFingerprint,
  createSceneSourceTopologyFingerprint,
  createSceneCompositionSourcePayloadSummary
} from "./sceneFingerprint";
import { sanitizeLive2DExportTree } from "./live2dRendererEvidence";
import { sanitizeNativeRuntimeLive2DForExport, type StreamDiagnostics } from "./streamDiagnostics";
import { assessAndroidPlaybackCapture } from "./nativeRuntime";
import type { StreamSessionEvent } from "./streamSessionLog";
import type { StreamStartPreflightReport } from "./streamStartPreflight";
import {
  redactSecretsFromPersistedValue,
  redactSecretsFromTextPreservingGeneratedFingerprints,
  restoreGeneratedFingerprint
} from "./persistencePrivacy";
import { redactSensitiveText } from "./sensitiveText";

export interface SupportBundleSourceSummary {
  id: string;
  kind: SourceKind;
  name: string;
  visible: boolean;
  locked: boolean;
  blendMode: SceneSource["blendMode"];
  transform: Transform;
  payload: Record<string, string | number | boolean>;
}

export interface SupportBundle {
  generatedAt: string;
  app: {
    name: "MobileLiveCaster";
    reportVersion: 1;
    bundleVersion: 64;
  };
  evidencePersistence: EvidencePersistenceSnapshot;
  summary: {
    status: StreamDiagnostics["status"];
    preflightStatus: StreamStartPreflightReport["status"];
    publicLaunchStatus: PublicLaunchChecklist["status"];
    publicLaunchCanStart: boolean;
    publicLaunchPassCount: number;
    publicLaunchWarningCount: number;
    publicLaunchFailCount: number;
    publicLaunchStartLockApplies: boolean;
    publicLaunchStartLockBlocked: boolean;
    publicLaunchStartLockSummary: string;
    publicLaunchStartLockAction: string;
    publicLaunchConfirmationEventCount: number;
    publicLaunchLastConfirmationStatus: "confirmed" | "cancelled" | "none";
    publicLaunchLastConfirmationAt: string | null;
    publicLaunchLastConfirmationMessage: string;
    diagnosticStatus: StreamDiagnostics["status"];
    launchBlockCount: number;
    launchWarningCount: number;
    diagnosticCheckCount: number;
    healthSampleCount: number;
    healthStability: StreamDiagnostics["history"]["stability"];
    sessionEventCount: number;
    completedSessionCount: number;
    sessionCleanRate: number;
    sessionHistoryStability: StreamDiagnostics["session"]["historySummary"]["stability"];
    sessionPlatformApiEventCount: number;
    sessionPlatformApiFailureCount: number;
    sessionChatEventCount: number;
    sessionChatReconnectEventCount: number;
    sessionChatReconnectFailureCount: number;
    sessionChatSpeechSpokenCount: number;
    sessionChatSpeechFailureCount: number;
    sessionQualityEventCount: number;
    sessionQualityLiveUpdateCount: number;
    sessionQualityNextTargetCount: number;
    sessionQualityUpdateFailureCount: number;
    lastSessionOutcome: NonNullable<StreamDiagnostics["session"]["lastSummary"]>["outcome"] | null;
    lastSessionPlatformApiEventCount: number;
    lastSessionPlatformApiFailureCount: number;
    lastSessionChatEventCount: number;
    lastSessionChatReconnectEventCount: number;
    lastSessionChatReconnectFailureCount: number;
    lastSessionChatSpeechSpokenCount: number;
    lastSessionChatSpeechFailureCount: number;
    lastSessionQualityEventCount: number;
    lastSessionQualityLiveUpdateCount: number;
    lastSessionQualityNextTargetCount: number;
    lastSessionQualityUpdateFailureCount: number;
    lastSessionAudioLevelSampleCount: number;
    lastSessionAudioPeakLevel: number;
    lastSessionAudioActivePercent: number;
    lastSessionAudioClippedSampleCount: number;
    lastSessionNativeRuntimeStatus: NonNullable<NonNullable<StreamDiagnostics["session"]["lastSummary"]>["nativeRuntime"]>["status"] | null;
    lastSessionNativeRuntimePlatform: NonNullable<NonNullable<StreamDiagnostics["session"]["lastSummary"]>["nativeRuntime"]>["platform"] | null;
    lastSessionNativeRuntimeVideoEncoderBackend: string;
    lastSessionNativeRuntimeAudioEncoderBackend: string;
    lastSessionNativeRuntimeEncoderProbeStatus: string;
    lastSessionNativeRuntimeEncoderProbeActiveEncoderInstancesVerified: boolean;
    lastSessionNativeRuntimeEncoderProbeVideoEncodedOutputCount: number;
    lastSessionNativeRuntimeEncoderProbeAudioEncodedOutputCount: number;
    lastSessionNativeRuntimeEncoderProbeVideoBackend: string;
    lastSessionNativeRuntimeEncoderProbeAudioBackend: string;
    lastSessionNativeRuntimeMicCaptureStatus: string;
    lastSessionNativeRuntimeMicCaptureBackend: string;
    lastSessionNativeRuntimeMicCaptureSampleRate: number;
    lastSessionNativeRuntimeMicCaptureFallbackFrames: number;
    lastSessionNativeRuntimeMicCaptureLifecycleEventCount: number;
    lastSessionNativeRuntimeMicCaptureRouteChangeCount: number;
    lastSessionNativeRuntimeMicCaptureInterruptionCount: number;
    lastSessionNativeRuntimeMicCaptureRecoveryCount: number;
    lastSessionNativeRuntimeMicCaptureRecoveryFailureCount: number;
    lastSessionNativeRuntimeMicCaptureUnrecoveredEventCount: number;
    lastSessionNativeRuntimeMicCaptureLastRecoveryReason: string;
    lastSessionNativeRuntimeMicCaptureLastRecoveryAt: number;
    lastSessionNativeRuntimeMicCaptureSuspended: boolean;
    lastSessionNativeRuntimePlaybackCaptureStatus: string;
    lastSessionNativeRuntimePlaybackCaptureBackend: string;
    lastSessionNativeRuntimePlaybackCaptureSampleRate: number;
    lastSessionNativeRuntimePlaybackCaptureLifecycleEventCount: number;
    lastSessionNativeRuntimePlaybackCaptureRouteChangeCount: number;
    lastSessionNativeRuntimePlaybackCaptureInterruptionCount: number;
    lastSessionNativeRuntimePlaybackCaptureRecoveryCount: number;
    lastSessionNativeRuntimePlaybackCaptureRecoveryFailureCount: number;
    lastSessionNativeRuntimePlaybackCaptureUnrecoveredEventCount: number;
    lastSessionNativeRuntimePlaybackCaptureLastRecoveryReason: string;
    lastSessionNativeRuntimePlaybackCaptureLastRecoveryAt: number;
    lastSessionNativeRuntimePlaybackCaptureSuspended: boolean;
    lastSessionNativeRuntimeCongested: boolean;
    lastSessionNativeRuntimeQueuedItems: number;
    lastSessionNativeRuntimeCacheSize: number;
    lastSessionNativeRuntimeCompositionAppliedCount: number;
    lastSessionNativeRuntimeCompositionAppliedKinds: string[];
    lastSessionNativeRuntimeCompositionSkippedCount: number;
    lastSessionNativeRuntimeCompositionSkippedKinds: string[];
    lastSessionNativeRuntimeStillImageAssetCount: number;
    lastSessionNativeRuntimeStillImageAssetLoadedCount: number;
    lastSessionNativeRuntimeStillImageAssetMissingCount: number;
    lastSessionNativeRuntimeStillImageAssetDecodedCount: number;
    lastSessionNativeRuntimeStillImageAssetDecodedPixelCount: number;
    lastSessionNativeRuntimeStillImageAssetCompositedCount: number;
    lastSessionNativeRuntimeStillImageAssetCompositedPixelCount: number;
    lastSessionNativeRuntimeCompositorBackend: string;
    lastSessionNativeRuntimeCompositedFrameCount: number;
    lastSessionNativeRuntimeDroppedFrameCount: number;
    lastSessionNativeRuntimeCompositionFailureCount: number;
    lastSessionNativeRuntimeLiveRenderGraphReloadCount: number;
    lastSessionNativeRuntimeLiveRenderGraphRejectedUpdateCount: number;
    lastSessionNativeRuntimeStillImageAssetAppGroupCount: number;
    lastSessionNativeRuntimeStillImageAssetAppGroupLoadedCount: number;
    lastSessionNativeRuntimeStillImageAssetAppGroupDecodedCount: number;
    lastSessionNativeRuntimeStillImageAssetAppGroupDecodedPixelCount: number;
    lastSessionNativeRuntimeStillImageAssetAppGroupCompositedCount: number;
    lastSessionNativeRuntimeStillImageAssetAppGroupCompositedPixelCount: number;
    lastSessionNativeRuntimeLive2dSourceCount: number;
    lastSessionNativeRuntimeLive2dPosePayloadCount: number;
    lastSessionNativeRuntimeLive2dActivePoseCount: number;
    lastSessionNativeRuntimeLive2dMissingPoseCount: number | null;
    lastSessionNativeRuntimeLive2dRuntimeStatuses: string[];
    lastSessionNativeRuntimeVrmSourceCount: number;
    lastSessionNativeRuntimeVrmPosePayloadCount: number;
    lastSessionNativeRuntimeVrmActivePoseCount: number;
    lastSessionNativeRuntimeVrmMissingPoseCount: number;
    lastSessionNativeRuntimeVrmRendererStatus: string;
    lastSessionNativeRuntimeVrmRendererBackend: string;
    lastSessionNativeRuntimeVrmModelLoadedCount: number;
    lastSessionNativeRuntimeVrmModelVersions: string[];
    lastSessionNativeRuntimeVrmHumanoidBoneCount: number;
    lastSessionNativeRuntimeVrmExpressionCount: number;
    lastSessionNativeRuntimeVrmMeshPrimitiveCount: number;
    lastSessionNativeRuntimeVrmSkinnedMeshPrimitiveCount: number;
    lastSessionNativeRuntimeVrmSkinJointCount: number;
    lastSessionNativeRuntimeVrmPositionAccessorCount: number;
    lastSessionNativeRuntimeVrmVertexCount: number;
    lastSessionNativeRuntimeVrmIndexCount: number;
    lastSessionNativeRuntimeVrmBoundsAccessorCount: number;
    lastSessionNativeRuntimeVrmSkinningAttributePrimitiveCount: number;
    lastSessionNativeRuntimeVrmTrianglePrimitiveCount: number;
    lastSessionNativeRuntimeVrmUnsupportedPrimitiveModeCount: number;
    lastSessionNativeRuntimeVrmNormalAccessorCount: number;
    lastSessionNativeRuntimeVrmTexcoordAccessorCount: number;
    lastSessionNativeRuntimeVrmMorphTargetCount: number;
    lastSessionNativeRuntimeVrmMaterialCount: number;
    lastSessionNativeRuntimeVrmTextureCount: number;
    lastSessionNativeRuntimeVrmImageCount: number;
    lastSessionNativeRuntimeVrmUnsupportedImageMimeCount: number;
    lastSessionNativeRuntimeVrmTransparentMaterialCount: number;
    lastSessionNativeRuntimeVrmPoseBoneCount: number;
    lastSessionNativeRuntimeVrmPoseBoneAppliedCount: number;
    lastSessionNativeRuntimeVrmPoseBoneUnsupportedCount: number;
    lastSessionNativeRuntimeVrmPoseExpressionCount: number;
    lastSessionNativeRuntimeVrmPoseExpressionAppliedCount: number;
    lastSessionNativeRuntimeVrmPoseExpressionUnsupportedCount: number;
    lastSessionNativeRuntimeVrmRenderedSourceCount: number;
    lastSessionNativeRuntimeVrmRenderMissingCount: number;
    lastSessionNativeRuntimeVrmRenderFailureCount: number;
    lastSessionNativeRuntimeVrmRenderAttemptCount: number;
    lastSessionNativeRuntimeVrmRenderSuccessCount: number;
    lastSessionNativeRuntimeVrmRenderFailureAttemptCount: number;
    lastSessionNativeRuntimeVrmRenderCoalescedRequestCount: number;
    lastSessionNativeRuntimeVrmLastRenderDurationMs: number;
    lastSessionNativeRuntimeVrmMaxRenderDurationMs: number;
    lastSessionNativeRuntimeVrmLastRenderFailureCode: string;
    audioMonitorRouteStatus: StreamDiagnostics["audio"]["monitorSafety"]["status"];
    audioMonitorRouteOutputName: string;
    audioMonitorRouteHeadphonesConnected: boolean;
    audioMonitorRouteStale: boolean;
    validationStatus: StreamDiagnostics["validation"]["status"];
    validationPendingCount: number;
    validationWarningCount: number;
    validationFailCount: number;
    validationRunbookStatus: StreamDiagnostics["validationRunbook"]["status"];
    validationRunbookPendingCount: number;
    validationRunbookWarningCount: number;
    validationRunbookFailCount: number;
    validationRunbookNextAction: string;
    rehearsalStatus: StreamDiagnostics["rehearsal"]["status"];
    rehearsalCanPromoteToPublic: boolean;
    rehearsalScore: number;
    rehearsalGrade: StreamDiagnostics["rehearsal"]["grade"];
    rehearsalWeakAreaCount: number;
    rehearsalSummary: string;
    rehearsalPrimaryAction: string;
    rehearsalPendingCount: number;
    rehearsalWarningCount: number;
    rehearsalFailCount: number;
    validationEvidenceStatus: StreamDiagnostics["validationEvidence"]["status"];
    validationEvidenceFingerprint: string;
    validationEvidenceLatestRunFingerprint: string | null;
    validationEvidenceRunManifest: StreamDiagnostics["validationEvidence"]["runManifest"];
    validationEvidenceRunCount: number;
    validationEvidenceEligibleRunCount: number;
    validationEvidenceStaleRunCount: number;
    validationEvidencePassCount: number;
    validationEvidenceFailureCount: number;
    validationEvidencePhysicalDeviceRunCount: number;
    validationEvidencePhysicalDeviceReadyCount: number;
    validationEvidencePhysicalDeviceWarningCount: number;
    validationEvidencePhysicalDeviceFailureCount: number;
    validationEvidencePhysicalDeviceIosPass: boolean;
    validationEvidencePhysicalDeviceAndroidPass: boolean;
    validationEvidenceAndroidPublisherModeAndroidPass: boolean;
    validationEvidenceNativeRuntimeRunCount: number;
    validationEvidenceNativeRuntimeReadyCount: number;
    validationEvidenceNativeRuntimeWarningCount: number;
    validationEvidenceNativeRuntimeFailureCount: number;
    validationEvidenceNativeRuntimeIosPass: boolean;
    validationEvidenceNativeRuntimeAndroidPass: boolean;
    validationEvidenceMonitorHoldRunCount: number;
    validationEvidenceMonitorHoldReadyCount: number;
    validationEvidenceMonitorHoldWarningCount: number;
    validationEvidenceMonitorHoldFailureCount: number;
    validationEvidenceMonitorHoldIosPass: boolean;
    validationEvidenceMonitorHoldAndroidPass: boolean;
    validationEvidenceLatestMonitorHoldStatus: NonNullable<StreamDiagnostics["validationEvidence"]["latestMonitorHold"]>["status"] | null;
    validationEvidenceLatestMonitorHoldSampleCount: number;
    validationEvidenceLatestMonitorHoldDurationSeconds: number;
    validationEvidenceLatestMonitorHoldStability: NonNullable<StreamDiagnostics["validationEvidence"]["latestMonitorHold"]>["stability"] | null;
    validationEvidenceLatestMonitorHoldAverageBitrateKbps: number;
    validationEvidenceLatestMonitorHoldMinimumBitrateKbps: number;
    validationEvidenceLatestMonitorHoldAverageFps: number;
    validationEvidenceLatestMonitorHoldMinimumFps: number;
    validationEvidenceLatestMonitorHoldDroppedFrameIncrease: number;
    validationEvidenceLatestMonitorHoldObservedReconnectAttempts: number;
    validationEvidenceLatestNativeRuntimeStatus: NonNullable<StreamDiagnostics["validationEvidence"]["latestNativeRuntime"]>["status"] | null;
    validationEvidenceLatestNativeRuntimePlatform: NonNullable<StreamDiagnostics["validationEvidence"]["latestNativeRuntime"]>["platform"] | null;
    validationEvidenceLatestNativeRuntimeContinuityStatus: NonNullable<StreamDiagnostics["validationEvidence"]["latestNativeRuntime"]>["continuityStatus"] | null;
    validationEvidenceLatestNativeRuntimeVideoStallCount: number;
    validationEvidenceLatestNativeRuntimeAudioStallCount: number;
    validationEvidenceLatestNativeRuntimeMaxVideoStallDurationMs: number;
    validationEvidenceLatestNativeRuntimeMaxAudioStallDurationMs: number;
    validationEvidenceLatestNativeRuntimeAvSyncStatus: NonNullable<StreamDiagnostics["validationEvidence"]["latestNativeRuntime"]>["avSyncStatus"] | null;
    validationEvidenceLatestNativeRuntimeAvSyncSkewMs: number;
    validationEvidenceLatestNativeRuntimeAvSyncMaxAbsSkewMs: number;
    validationEvidenceLatestNativeRuntimeAvSyncSampleCount: number;
    validationEvidenceLatestNativeRuntimeAvSyncOutOfSyncSampleCount: number;
    validationEvidenceLatestNativeRuntimeAvSyncIncidentCount: number;
    validationEvidenceLatestNativeRuntimeAvSyncCriticalIncidentCount: number;
    validationEvidenceLatestNativeRuntimeAvSyncMaxConsecutiveOutOfSyncSamples: number;
    validationEvidenceLatestNativeRuntimeVideoEncoderBackend: string;
    validationEvidenceLatestNativeRuntimeAudioEncoderBackend: string;
    validationEvidenceLatestNativeRuntimeEncoderProbeStatus: string;
    validationEvidenceLatestNativeRuntimeEncoderProbeActiveEncoderInstancesVerified: boolean;
    validationEvidenceLatestNativeRuntimeEncoderProbeVideoEncodedOutputCount: number;
    validationEvidenceLatestNativeRuntimeEncoderProbeAudioEncodedOutputCount: number;
    validationEvidenceLatestNativeRuntimeEncoderProbeVideoBackend: string;
    validationEvidenceLatestNativeRuntimeEncoderProbeAudioBackend: string;
    validationEvidenceLatestNativeRuntimeCongested: boolean;
    validationEvidenceLatestNativeRuntimeQueuedItems: number;
    validationEvidenceLatestNativeRuntimeCacheSize: number;
    validationEvidenceLatestNativeRuntimeSentVideoFrames: number;
    validationEvidenceLatestNativeRuntimeSentAudioFrames: number;
    validationEvidenceLatestNativeRuntimeBytesWritten: number;
    validationEvidenceLatestNativeRuntimeVideoFrameIntervalSampleCount: number;
    validationEvidenceLatestNativeRuntimeVideoFrameIntervalAverageMs: number;
    validationEvidenceLatestNativeRuntimeVideoFrameIntervalMaxMs: number;
    validationEvidenceLatestNativeRuntimeVideoFrameIntervalJitterMs: number;
    validationEvidenceLatestNativeRuntimeCompositionAppliedCount: number;
    validationEvidenceLatestNativeRuntimeCompositionAppliedKinds: string[];
    validationEvidenceLatestNativeRuntimeCompositionSkippedCount: number;
    validationEvidenceLatestNativeRuntimeCompositionSkippedKinds: string[];
    validationEvidenceLatestNativeRuntimeLiveRenderGraphReloadCount: number;
    validationEvidenceLatestNativeRuntimeLiveRenderGraphRejectedUpdateCount: number;
    validationEvidenceLatestNativeRuntimeStillImageAssetCount: number;
    validationEvidenceLatestNativeRuntimeStillImageAssetLoadedCount: number;
    validationEvidenceLatestNativeRuntimeStillImageAssetMissingCount: number;
    validationEvidenceLatestNativeRuntimeStillImageAssetDecodedCount: number;
    validationEvidenceLatestNativeRuntimeStillImageAssetDecodedPixelCount: number;
    validationEvidenceLatestNativeRuntimeStillImageAssetCompositedCount: number;
    validationEvidenceLatestNativeRuntimeStillImageAssetCompositedPixelCount: number;
    validationEvidenceLatestNativeRuntimeStillImageAssetAppGroupCount: number;
    validationEvidenceLatestNativeRuntimeStillImageAssetAppGroupLoadedCount: number;
    validationEvidenceLatestNativeRuntimeStillImageAssetAppGroupDecodedCount: number;
    validationEvidenceLatestNativeRuntimeStillImageAssetAppGroupDecodedPixelCount: number;
    validationEvidenceLatestNativeRuntimeStillImageAssetAppGroupCompositedCount: number;
    validationEvidenceLatestNativeRuntimeStillImageAssetAppGroupCompositedPixelCount: number;
    validationEvidenceLatestNativeRuntimeLive2dSourceCount: number;
    validationEvidenceLatestNativeRuntimeLive2dPosePayloadCount: number;
    validationEvidenceLatestNativeRuntimeLive2dActivePoseCount: number;
    validationEvidenceLatestNativeRuntimeLive2dMissingPoseCount: number | null;
    validationEvidenceLatestNativeRuntimeLive2dRuntimeStatuses: string[];
    validationEvidenceLatestNativeRuntimeVrmSourceCount: number;
    validationEvidenceLatestNativeRuntimeVrmPosePayloadCount: number;
    validationEvidenceLatestNativeRuntimeVrmActivePoseCount: number;
    validationEvidenceLatestNativeRuntimeVrmMissingPoseCount: number;
    validationEvidenceLatestNativeRuntimeVrmRendererStatus: string;
    validationEvidenceLatestNativeRuntimeVrmRendererBackend: string;
    validationEvidenceLatestNativeRuntimeVrmModelLoadedCount: number;
    validationEvidenceLatestNativeRuntimeVrmModelVersions: string[];
    validationEvidenceLatestNativeRuntimeVrmHumanoidBoneCount: number;
    validationEvidenceLatestNativeRuntimeVrmExpressionCount: number;
    validationEvidenceLatestNativeRuntimeVrmMeshPrimitiveCount: number;
    validationEvidenceLatestNativeRuntimeVrmSkinnedMeshPrimitiveCount: number;
    validationEvidenceLatestNativeRuntimeVrmSkinJointCount: number;
    validationEvidenceLatestNativeRuntimeVrmPositionAccessorCount: number;
    validationEvidenceLatestNativeRuntimeVrmVertexCount: number;
    validationEvidenceLatestNativeRuntimeVrmIndexCount: number;
    validationEvidenceLatestNativeRuntimeVrmBoundsAccessorCount: number;
    validationEvidenceLatestNativeRuntimeVrmSkinningAttributePrimitiveCount: number;
    validationEvidenceLatestNativeRuntimeVrmTrianglePrimitiveCount: number;
    validationEvidenceLatestNativeRuntimeVrmUnsupportedPrimitiveModeCount: number;
    validationEvidenceLatestNativeRuntimeVrmNormalAccessorCount: number;
    validationEvidenceLatestNativeRuntimeVrmTexcoordAccessorCount: number;
    validationEvidenceLatestNativeRuntimeVrmMorphTargetCount: number;
    validationEvidenceLatestNativeRuntimeVrmMaterialCount: number;
    validationEvidenceLatestNativeRuntimeVrmTextureCount: number;
    validationEvidenceLatestNativeRuntimeVrmImageCount: number;
    validationEvidenceLatestNativeRuntimeVrmUnsupportedImageMimeCount: number;
    validationEvidenceLatestNativeRuntimeVrmTransparentMaterialCount: number;
    validationEvidenceLatestNativeRuntimeVrmPoseBoneCount: number;
    validationEvidenceLatestNativeRuntimeVrmPoseBoneAppliedCount: number;
    validationEvidenceLatestNativeRuntimeVrmPoseBoneUnsupportedCount: number;
    validationEvidenceLatestNativeRuntimeVrmPoseExpressionCount: number;
    validationEvidenceLatestNativeRuntimeVrmPoseExpressionAppliedCount: number;
    validationEvidenceLatestNativeRuntimeVrmPoseExpressionUnsupportedCount: number;
    validationEvidenceLatestNativeRuntimeVrmRenderedSourceCount: number;
    validationEvidenceLatestNativeRuntimeVrmRenderMissingCount: number;
    validationEvidenceLatestNativeRuntimeVrmRenderFailureCount: number;
    validationEvidenceLatestNativeRuntimeVrmRenderAttemptCount: number;
    validationEvidenceLatestNativeRuntimeVrmRenderSuccessCount: number;
    validationEvidenceLatestNativeRuntimeVrmRenderFailureAttemptCount: number;
    validationEvidenceLatestNativeRuntimeVrmRenderCoalescedRequestCount: number;
    validationEvidenceLatestNativeRuntimeVrmLastRenderDurationMs: number;
    validationEvidenceLatestNativeRuntimeVrmMaxRenderDurationMs: number;
    validationEvidenceLatestNativeRuntimeVrmLastRenderFailureCode: string;
    validationEvidenceFaceTrackingRunCount: number;
    validationEvidenceFaceTrackingReadyCount: number;
    validationEvidenceFaceTrackingWarningCount: number;
    validationEvidenceFaceTrackingIosPass: boolean;
    validationEvidenceFaceTrackingAndroidPass: boolean;
    validationEvidenceLatestFaceTrackingStatus: NonNullable<StreamDiagnostics["validationEvidence"]["latestFaceTracking"]>["status"] | null;
    validationEvidenceLatestFaceTrackingRuntimeStatus: NonNullable<StreamDiagnostics["validationEvidence"]["latestFaceTracking"]>["runtimeStatus"] | null;
    validationEvidenceLatestFaceTrackingRuntimeAgeMs: number | null;
    validationEvidenceLatestFaceTrackingRuntimeFresh: boolean;
    validationEvidenceLatestFaceTrackingFaceLandmarkConfidence: number;
    validationEvidenceLatestFaceTrackingFaceLandmarkReady: boolean;
    validationEvidenceLatestFaceTrackingLandmarkMotionScale: number;
    validationEvidenceLatestFaceTrackingFaceControlScale: number;
    validationEvidenceLatestFaceTrackingPreparedPngTuberCount: number;
    validationEvidenceLatestFaceTrackingVisibleVrmCount: number;
    validationEvidenceLatestFaceTrackingNativeVrmRendererReady: boolean;
    validationEvidenceLatestFaceTrackingActiveMotionCount: number;
    validationEvidenceLatestFaceTrackingRigQualityScore: number;
    validationEvidenceLatestFaceTrackingRigQualityGrade: NonNullable<StreamDiagnostics["validationEvidence"]["latestFaceTracking"]>["rigQualityGrade"] | null;
    validationEvidenceLatestFaceTrackingRigSemanticSegmentScore: number;
    validationEvidenceLatestFaceTrackingRigEyeMouthSegmentScore: number;
    validationEvidenceLatestFaceTrackingRigHorizontalAnchorScore: number;
    validationEvidenceAudioRunCount: number;
    validationEvidenceAudioReadyCount: number;
    validationEvidenceAudioWarningCount: number;
    validationEvidenceAudioIosPass: boolean;
    validationEvidenceAudioAndroidPass: boolean;
    validationEvidenceLatestAudioStatus: NonNullable<StreamDiagnostics["validationEvidence"]["latestAudio"]>["status"] | null;
    validationEvidenceLatestAudioPresetId: string | null;
    validationEvidenceLatestAudioMicEffectsSettingsSource: NonNullable<StreamDiagnostics["validationEvidence"]["latestAudio"]>["micEffectsSettingsSource"] | null;
    validationEvidenceLatestAudioMicEffectsSettingsMatchProfile: boolean;
    validationEvidenceLatestAudioDuckingEnabled: boolean;
    validationEvidenceLatestAudioDuckingSupported: boolean;
    validationEvidenceLatestAudioDuckingActive: boolean;
    validationEvidenceLatestAudioDuckedFrames: number;
    validationEvidenceLatestAudioDuckingCurrentGain: number;
    validationEvidenceLatestAudioMaximumDuckingReductionDb: number;
    validationEvidenceLatestAudioDuckingBackend: string | null;
    validationEvidenceLatestAudioMonitorEnabled: boolean;
    validationEvidenceLatestAudioMonitorHeadphonesOnly: boolean;
    validationEvidenceLatestAudioMonitorRouteStatus: NonNullable<StreamDiagnostics["validationEvidence"]["latestAudio"]>["monitorRouteStatus"] | null;
    validationEvidenceLatestAudioOutputRoute: NonNullable<StreamDiagnostics["validationEvidence"]["latestAudio"]>["outputRoute"] | null;
    validationEvidenceLatestAudioOutputName: string | null;
    validationEvidenceLatestAudioHeadphonesConnected: boolean;
    validationEvidenceLatestAudioRouteStale: boolean;
    validationEvidenceLatestAudioNativeMonitorReported: boolean;
    validationEvidenceLatestAudioNativeMonitorRunning: boolean;
    validationEvidenceLatestAudioNativeMonitorWrittenFrames: number;
    validationEvidenceLatestAudioNativeMonitorDroppedFrames: number;
    validationEvidenceLatestAudioNativeMonitorWrittenBuffers: number;
    validationEvidenceLatestAudioNativeMonitorDroppedBuffers: number;
    validationEvidenceLatestAudioNativeMonitorRoute: string | null;
    validationEvidenceLatestAudioNativeMonitorOutputName: string | null;
    validationEvidenceLatestAudioNativeMonitorRouteMatchesOutput: boolean;
    validationEvidenceLatestAudioMonitorLatencyStatus: NonNullable<StreamDiagnostics["validationEvidence"]["latestAudio"]>["monitorLatencyStatus"] | null;
    validationEvidenceLatestAudioMonitorLatencyMs: number | null;
    validationEvidenceLatestAudioMonitorLatencyBudgetMs: number;
    validationEvidenceLatestAudioMonitorLatencySource: string | null;
    validationEvidenceLatestAudioBluetoothRoute: boolean;
    validationEvidenceLatestAudioBluetoothTuningReviewed: boolean;
    validationEvidenceLatestAudioMonitorTuningNote: string | null;
    validationEvidenceLatestAudioMicExpected: boolean | null;
    validationEvidenceLatestAudioMicActivityStatus:
      | NonNullable<StreamDiagnostics["validationEvidence"]["latestAudio"]>["micActivityStatus"]
      | null;
    validationEvidenceLatestAudioMicActivitySource:
      | NonNullable<StreamDiagnostics["validationEvidence"]["latestAudio"]>["micActivitySource"]
      | null;
    validationEvidenceLatestAudioMicActivityObservationCount: number;
    validationEvidenceLatestAudioMicActivityPeakLevel: number;
    validationEvidenceLatestAudioMicActivityActivePercent: number;
    validationEvidenceLatestAudioMicActivitySessionId: string | null;
    validationEvidenceLatestAudioMicActivityObservedAt: string | null;
    validationEvidenceLatestAudioMicActivitySessionStartedAt: string | null;
    validationEvidenceLatestAudioMicActivitySessionEndedAt: string | null;
    validationEvidenceLatestAudioMicActivityFreshAtEnd: boolean;
    validationEvidenceLatestAudioLevelSampleCount: number;
    validationEvidenceLatestAudioPeakLevel: number;
    validationEvidenceLatestAudioClippedLevelCount: number;
    validationEvidenceChatReadoutRunCount: number;
    validationEvidenceChatReadoutReadyCount: number;
    validationEvidenceChatReadoutWarningCount: number;
    validationEvidenceChatReadoutIosPass: boolean;
    validationEvidenceChatReadoutAndroidPass: boolean;
    validationEvidenceLatestChatReadoutStatus: NonNullable<StreamDiagnostics["validationEvidence"]["latestChatReadout"]>["status"] | null;
    validationEvidenceLatestChatReadoutConnectionPhase: string | null;
    validationEvidenceLatestChatReadoutSpokenMessageCount: number;
    validationEvidenceLatestChatReadoutSpeechFailureCount: number;
    validationEvidenceQualityAutomationRunCount: number;
    validationEvidenceQualityAutomationLiveUpdateCount: number;
    validationEvidenceQualityAutomationNextTargetCount: number;
    validationEvidenceQualityAutomationFailureCount: number;
    validationEvidenceLatestQualityAutomationStatus: NonNullable<StreamDiagnostics["validationEvidence"]["latestQualityAutomation"]>["status"] | null;
    validationEvidenceLatestQualityAutomationSummary: string | null;
    validationEvidencePlatformPublishingRunCount: number;
    validationEvidencePlatformPublishingReadyCount: number;
    validationEvidencePlatformPublishingFreshCount: number;
    validationEvidencePlatformPublishingFreshnessWarningCount: number;
    validationEvidencePlatformPublishingWarningCount: number;
    validationEvidencePlatformPublishingFailureCount: number;
    validationEvidencePlatformPublishingIosPass: boolean;
    validationEvidencePlatformPublishingAndroidPass: boolean;
    validationEvidencePlatformIngestRunCount: number;
    validationEvidencePlatformIngestReadyCount: number;
    validationEvidencePlatformIngestWarningCount: number;
    validationEvidencePlatformIngestFailureCount: number;
    validationEvidencePlatformIngestIosPass: boolean;
    validationEvidencePlatformIngestAndroidPass: boolean;
    validationEvidenceLatestPlatformPublishingStatus: StreamDiagnostics["platformPublishing"]["status"] | null;
    validationEvidenceLatestPlatformPublishingSummary: string | null;
    validationEvidencePlatformPublishingFreshnessStatus: PlatformPublishingFreshnessStatus | null;
    validationEvidencePlatformPublishingFreshnessAgeMinutes: number | null;
    validationEvidencePlatformPublishingFreshnessSummary: string | null;
    validationEvidencePlatformPublishingFreshnessRecommendation: string | null;
    validationEvidenceIosPass: boolean;
    validationEvidenceAndroidPass: boolean;
    validationEvidenceAppBuildMismatch: boolean;
    validationEvidenceConsistentAppBuild: string | null;
    qualityAdvisorAction: StreamDiagnostics["qualityAdvisor"]["action"];
    qualityAdvisorSeverity: StreamDiagnostics["qualityAdvisor"]["severity"];
    suggestedQualityTarget: string | null;
    faceTrackingStatus: StreamDiagnostics["faceTracking"]["status"];
    faceTrackingRuntimeStatus: StreamDiagnostics["faceTracking"]["runtimeStatus"];
    faceTrackingRuntimeAgeMs: number | null;
    faceTrackingRuntimeFresh: boolean;
    faceTrackingFaceLandmarkConfidence: number;
    faceTrackingFaceLandmarkReady: boolean;
    faceTrackingLandmarkMotionScale: number;
    faceTrackingFaceControlScale: number;
    faceTrackingPreparedPngTuberCount: number;
    faceTrackingVisibleVrmCount: number;
    faceTrackingNativeVrmRendererReady: boolean;
    faceTrackingActiveMotionCount: number;
    faceTrackingRigIssueCount: number;
    faceTrackingRigIssueSummary: string;
    faceTrackingRigQualityScore: number;
    faceTrackingRigQualityGrade: StreamDiagnostics["faceTracking"]["rigQualityGrade"];
    faceTrackingRigPartSeparationScore: number;
    faceTrackingRigDepthContinuityScore: number;
    faceTrackingRigSemanticSegmentScore: number;
    faceTrackingRigEyeMouthSegmentScore: number;
    faceTrackingRigHorizontalAnchorScore: number;
    faceTrackingRigHighFidelityScore: number;
    faceTrackingRigHighFidelityGrade: StreamDiagnostics["faceTracking"]["rigQualityGrade"];
    faceTrackingSummary: string;
    faceTrackingRecommendation: string;
    textOverlayStatus: StreamDiagnostics["textOverlay"]["status"];
    textOverlaySourceCount: number;
    textOverlayVisibleSourceCount: number;
    textOverlayManualSourceCount: number;
    textOverlayVisibleManualSourceCount: number;
    textOverlayRuntimeCaptionSourceCount: number;
    textOverlayVisibleRuntimeCaptionSourceCount: number;
    textOverlayRenderVisibleSourceCount: number;
    textOverlayActiveTimedManualSourceCount: number;
    textOverlayQueuedTimedManualSourceCount: number;
    textOverlayExpiredTimedManualSourceCount: number;
    textOverlayPersistentManualSourceCount: number;
    textOverlayEmptyVisibleManualSourceCount: number;
    textOverlayTransparentVisibleSourceCount: number;
    textOverlaySensitiveContentIssueCount: number;
    textOverlayDominantBackdropIssueCount: number;
    textOverlayLayoutRiskIssueCount: number;
    textOverlaySafeAreaIssueCount: number;
    textOverlayAvatarOverlapIssueCount: number;
    textOverlayLabelSourceCount: number;
    textOverlaySubtitleSourceCount: number;
    textOverlayTickerSourceCount: number;
    textOverlayCaptionSourceCount: number;
    textOverlaySummary: string;
    textOverlayRecommendation: string;
    chatOverlayStatus: "pass" | "warn" | "fail" | "info";
    chatOverlaySourceCount: number;
    chatOverlayVisibleSourceCount: number;
    chatOverlayTransparentVisibleSourceCount: number;
    chatOverlayUrlRedactionDisabledCount: number;
    chatOverlayOpaqueBackgroundIssueCount: number;
    chatOverlayLayoutRiskIssueCount: number;
    chatOverlaySafeAreaIssueCount: number;
    chatOverlayAvatarOverlapIssueCount: number;
    chatOverlaySummary: string;
    chatOverlayRecommendation: string;
    liveCaptionStatus: StreamDiagnostics["liveCaption"]["status"];
    liveCaptionEnabled: boolean;
    liveCaptionRecognitionStatus: StreamDiagnostics["liveCaption"]["recognitionStatus"];
    liveCaptionLanguage: string;
    liveCaptionRuntimeSourceCount: number;
    liveCaptionVisibleRuntimeSourceCount: number;
    liveCaptionActiveCueCount: number;
    liveCaptionFinalCueCount: number;
    liveCaptionTranscriptCount: number;
    liveCaptionSummary: string;
    liveCaptionRecommendation: string;
    nativeCompositionStatus: StreamDiagnostics["nativeComposition"]["status"];
    nativeCompositionCoverage: StreamDiagnostics["nativeComposition"]["coverage"];
    nativeCompositionNativeOverlayCount: number;
    nativeCompositionStillImageOverlayCount: number;
    nativeCompositionTextOverlayCount: number;
    nativeCompositionCaptionOverlayCount: number;
    nativeCompositionChatOverlayCount: number;
    nativeCompositionPreviewOnlySourceCount: number;
    nativeCompositionAssetIssueCount: number;
    nativeCompositionFileBackedAssetIssueCount: number;
    nativeCompositionRequiresCompositor: boolean;
    nativeRuntimePlatform: string | null;
    nativeRuntimeStatus: string | null;
    nativeRuntimePublisherState: string | null;
    nativeRuntimeEncoderFailureVideoConsecutiveCount: number;
    nativeRuntimeEncoderFailureAudioConsecutiveCount: number;
    nativeRuntimeEncoderTerminalFailureCount: number;
    nativeRuntimeEncoderTerminalFailureIssued: boolean;
    nativeRuntimeEncoderLastFailureMedia: string;
    nativeRuntimeEncoderLastFailureReason: string;
    nativeRuntimeContinuityStatus: string;
    nativeRuntimeVideoStallCount: number;
    nativeRuntimeAudioStallCount: number;
    nativeRuntimeMaxVideoStallDurationMs: number;
    nativeRuntimeMaxAudioStallDurationMs: number;
    nativeRuntimeAvSyncStatus: string;
    nativeRuntimeAvSyncSkewMs: number;
    nativeRuntimeAvSyncMaxAbsSkewMs: number;
    nativeRuntimeAvSyncSampleCount: number;
    nativeRuntimeAvSyncOutOfSyncSampleCount: number;
    nativeRuntimeAvSyncIncidentCount: number;
    nativeRuntimeAvSyncCriticalIncidentCount: number;
    nativeRuntimeAvSyncMaxConsecutiveOutOfSyncSamples: number;
    nativeRuntimeVideoEncoderBackend: string;
    nativeRuntimeAudioEncoderBackend: string;
    nativeRuntimeAudioEncoderRecoveryAttemptCount: number;
    nativeRuntimeAudioEncoderRecoverySuccessCount: number;
    nativeRuntimeAudioEncoderRecoveryFailureCount: number;
    nativeRuntimeAudioEncoderRecoverySuppressedInputBufferCount: number;
    nativeRuntimeAudioEncoderRecoveryDroppedInputFrameCount: number;
    nativeRuntimeAudioEncoderRecoveryDiscardedQueuedFrameCount: number;
    nativeRuntimeAudioEncoderRecoveryConsecutiveFailureCount: number;
    nativeRuntimeAudioEncoderRecoveryPending: boolean;
    nativeRuntimeAudioEncoderRecoveryRetryAfterMs: number;
    nativeRuntimeAudioEncoderRecoveryLastStatus: number;
    nativeRuntimeAudioEncoderRecoveryLastReason: string;
    nativeRuntimeAudioEncoderRecoveryLastRecoveryAt: number;
    nativeRuntimeEncoderProbeStatus: string;
    nativeRuntimeEncoderProbeActiveEncoderInstancesVerified: boolean;
    nativeRuntimeEncoderProbeVideoEncodedOutputCount: number;
    nativeRuntimeEncoderProbeAudioEncodedOutputCount: number;
    nativeRuntimeEncoderProbeVideoBackend: string;
    nativeRuntimeEncoderProbeAudioBackend: string;
    nativeRuntimeMicCaptureStatus: string;
    nativeRuntimeMicCaptureBackend: string;
    nativeRuntimeMicCaptureSampleRate: number;
    nativeRuntimeMicCaptureFallbackFrames: number;
    nativeRuntimeMicCaptureLifecycleEventCount: number;
    nativeRuntimeMicCaptureRouteChangeCount: number;
    nativeRuntimeMicCaptureInterruptionCount: number;
    nativeRuntimeMicCaptureRecoveryCount: number;
    nativeRuntimeMicCaptureRecoveryFailureCount: number;
    nativeRuntimeMicCaptureUnrecoveredEventCount: number;
    nativeRuntimeMicCaptureLastRecoveryReason: string;
    nativeRuntimeMicCaptureLastRecoveryAt: number;
    nativeRuntimeMicCaptureSuspended: boolean;
    nativeRuntimePlaybackCaptureReady: boolean;
    nativeRuntimePlaybackCaptureStatus: string;
    nativeRuntimePlaybackCaptureBackend: string;
    nativeRuntimePlaybackCaptureSampleRate: number;
    nativeRuntimePlaybackCapturedFrames: number;
    nativeRuntimePlaybackDroppedFrames: number;
    nativeRuntimePlaybackUnderrunFrames: number;
    nativeRuntimePlaybackBufferedFrames: number;
    nativeRuntimePlaybackCaptureDurationSeconds: number;
    nativeRuntimePlaybackCaptureDropRatio: number;
    nativeRuntimePlaybackCaptureUnderrunRatio: number;
    nativeRuntimePlaybackCaptureBufferedMs: number | null;
    nativeRuntimePlaybackCaptureLifecycleEventCount: number;
    nativeRuntimePlaybackCaptureRouteChangeCount: number;
    nativeRuntimePlaybackCaptureInterruptionCount: number;
    nativeRuntimePlaybackCaptureRecoveryCount: number;
    nativeRuntimePlaybackCaptureRecoveryFailureCount: number;
    nativeRuntimePlaybackCaptureUnrecoveredEventCount: number;
    nativeRuntimePlaybackCaptureLastRecoveryReason: string;
    nativeRuntimePlaybackCaptureLastRecoveryAt: number;
    nativeRuntimePlaybackCaptureSuspended: boolean;
    nativeRuntimeMonitorLifecycleEventCount: number;
    nativeRuntimeMonitorRouteChangeCount: number;
    nativeRuntimeMonitorInterruptionCount: number;
    nativeRuntimeMonitorRecoveryCount: number;
    nativeRuntimeMonitorRecoveryFailureCount: number;
    nativeRuntimeMonitorLastRecoveryReason: string;
    nativeRuntimeMonitorLastRecoveryAt: number;
    nativeRuntimeMonitorSuspended: boolean;
    nativeRuntimeCompositionStatus: string | null;
    nativeRuntimeCompositionAppliedCount: number;
    nativeRuntimeCompositionAppliedKinds: string[];
    nativeRuntimeCompositionSkippedCount: number;
    nativeRuntimeCompositionSkippedKinds: string[];
    nativeRuntimeStillImageAssetCount: number;
    nativeRuntimeStillImageAssetLoadedCount: number;
    nativeRuntimeStillImageAssetMissingCount: number;
    nativeRuntimeStillImageAssetDecodedCount: number;
    nativeRuntimeStillImageAssetDecodedPixelCount: number;
    nativeRuntimeStillImageAssetCompositedCount: number;
    nativeRuntimeStillImageAssetCompositedPixelCount: number;
    nativeRuntimeCompositorBackend: string;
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
    nativeRuntimeLive2dMissingPoseCount: number | null;
    nativeRuntimeLive2dRuntimeStatuses: string[];
    nativeRuntimeLive2dRendererStatus: string;
    nativeRuntimeLive2dRendererBackend: string;
    nativeRuntimeLive2dSdkAvailable: boolean;
    nativeRuntimeLive2dSdkCoreVersion: number;
    nativeRuntimeLive2dSdkFingerprintVerified: boolean;
    nativeRuntimeLive2dSdkMode: "none" | "development" | "release";
    nativeRuntimeLive2dSdkReleaseTrustVerified: boolean;
    nativeRuntimeLive2dModelLoadedCount: number;
    nativeRuntimeLive2dRenderedSourceCount: number;
    nativeRuntimeLive2dRenderMissingCount: number;
    // null when the live composition did not report a usable count; never defaulted to an explicit zero.
    nativeRuntimeLive2dRenderFailureCount: number | null;
    nativeRuntimeLive2dRenderAttemptCount: number;
    nativeRuntimeLive2dRenderSuccessCount: number;
    nativeRuntimeLive2dRenderedPixelCount: number;
    nativeRuntimeLive2dPoseAppliedSourceCount: number;
    nativeRuntimeVrmSourceCount: number;
    nativeRuntimeVrmPosePayloadCount: number;
    nativeRuntimeVrmActivePoseCount: number;
    nativeRuntimeVrmMissingPoseCount: number;
    nativeRuntimeVrmRendererStatus: string;
    nativeRuntimeVrmRendererBackend: string;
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
    nativeRuntimeStale: boolean;
    nativeRuntimeCongested: boolean;
    nativeRuntimeQueuedItems: number;
    nativeRuntimeCacheSize: number;
    platformPublishingFreshnessStatus: PlatformPublishingFreshnessStatus;
    platformPublishingFreshnessCheckedAt: string;
    platformPublishingFreshnessAgeMinutes: number | null;
    platformPublishingFreshnessSummary: string;
    platformPublishingFreshnessRecommendation: string;
    sourceCount: number;
    visibleSourceCount: number;
    sceneFingerprint: string;
  };
  target: StreamDiagnostics["target"];
  quality: StreamDiagnostics["quality"];
  preflight: StreamStartPreflightReport;
  publicLaunchChecklist: PublicLaunchChecklist;
  diagnostics: StreamDiagnostics;
  scene: {
    id: string;
    name: string;
    fingerprint: string;
    sourceTopologyFingerprint: string;
    canvas: SceneDocument["canvas"];
    sourceCounts: Record<SourceKind, number>;
    visibleSourceCount: number;
    lockedSourceCount: number;
    emptyImageSourceCount: number;
    live2dSourceCount: number;
    sources: SupportBundleSourceSummary[];
  };
  profile: {
    androidPublisherMode: StudioProfile["androidPublisherMode"];
    destination: {
      platform: StudioProfile["destination"]["platform"];
      presetId: StudioProfile["destination"]["presetId"];
      presetName: string;
      protocol: StudioProfile["destination"]["protocol"];
      host: string;
      application: string;
      publishUrlPreview: string;
      streamKeyPreview: string;
    };
    micEffects: StudioProfile["micEffects"];
    broadcastMixer: StudioProfile["broadcastMixer"];
    faceTracking: StudioProfile["faceTracking"];
    platformChat: {
      enabled: boolean;
      platform: StudioProfile["platformChat"]["platform"];
      hasYouTubeLiveChatId: boolean;
      hasTwitchChannel: boolean;
    };
    platformPublishing: {
      titleLength: number;
      descriptionLength: number;
      privacyStatus: StudioProfile["platformPublishing"]["privacyStatus"];
      scheduledStartMinutesFromNow: number;
      madeForKids: boolean;
      enableAutoStart: boolean;
      enableAutoStop: boolean;
      hasYouTubeStreamId: boolean;
      hasYouTubeBroadcastId: boolean;
      youtubeBroadcastBoundStreamId: string;
      youtubeBroadcastStatus: string;
      youtubeBroadcastPrivacyStatus: string;
      youtubeStreamStatus: string;
      youtubeStreamHealthStatus: string;
      youtubeStreamHealthIssueCount: number;
      youtubeStatusCheckedAt: string;
      twitchCategory: string;
      twitchCategoryId: string;
      twitchLanguage: string;
      twitchChannelTitle: string;
      twitchChannelCategory: string;
      twitchChannelCategoryId: string;
      twitchChannelLanguage: string;
      twitchLiveStatus: string;
      twitchViewerCount: number;
      twitchStatusCheckedAt: string;
    };
  };
}

export interface SupportBundleExportOptions {
  secrets?: string[];
}

interface SupportNetworkEvidence {
  reported: boolean;
  status?: string | null;
  transport?: string | null;
  constrained?: boolean;
  metered?: boolean;
  expensive?: boolean;
  downstreamKbps?: number;
  upstreamKbps?: number;
  changeCount?: number;
  changedAt?: number;
  sampledAt?: number;
}

interface FlattenedSupportNetworkEvidence {
  nativeRuntimeNetworkReported?: boolean;
  nativeRuntimeNetworkStatus?: string | null;
  nativeRuntimeNetworkTransport?: string | null;
  nativeRuntimeNetworkConstrained?: boolean;
  nativeRuntimeNetworkMetered?: boolean;
  nativeRuntimeNetworkExpensive?: boolean;
  nativeRuntimeNetworkDownstreamKbps?: number;
  nativeRuntimeNetworkUpstreamKbps?: number;
  nativeRuntimeNetworkChangeCount?: number;
  nativeRuntimeNetworkChangedAt?: number;
  nativeRuntimeNetworkSampledAt?: number;
}

export const createSupportBundle = ({
  scene,
  profile,
  readiness,
  preflight,
  diagnostics,
  evidencePersistence = createUnavailableEvidencePersistenceSnapshot(),
  now = new Date()
}: {
  scene: SceneDocument;
  profile: StudioProfile;
  readiness: ReadinessReport;
  preflight: StreamStartPreflightReport;
  diagnostics: StreamDiagnostics;
  evidencePersistence?: EvidencePersistenceSnapshot;
  now?: Date;
}): SupportBundle => {
  const sourceCounts = countSources(scene.sources);
  const visibleSourceCount = scene.sources.filter((source) => source.visible).length;
  const lockedSourceCount = scene.sources.filter((source) => source.locked).length;
  const sourceSummaries = scene.sources.map(toSourceSummary);
  const sceneFingerprint = createSceneCompositionFingerprint(scene);
  const platformPublishingFreshness = assessPlatformPublishingFreshness(diagnostics.platformPublishing, now);
  const publicLaunchChecklist = createPublicLaunchChecklist({
    preflight,
    diagnostics,
    platformPublishingFreshness,
    profile
  });
  const validationEvidencePlatformPublishingFreshness =
    diagnostics.validationEvidence.latestPlatformPublishingFreshness ??
    (diagnostics.validationEvidence.latestPlatformPublishing
      ? assessPlatformPublishingFreshness(diagnostics.validationEvidence.latestPlatformPublishing, now)
      : null);
  // Live2D fields cross the native bridge untyped; only bounded values reach the bundle summary.
  const nativeRuntimeComposition = sanitizeNativeRuntimeLive2DForExport(diagnostics.nativeRuntime)?.composition;
  const lastSessionNativeRuntimeLive2D = sanitizeLive2DExportTree(diagnostics.session.lastSummary?.nativeRuntime);
  const validationEvidenceLatestNativeRuntimeLive2D = sanitizeLive2DExportTree(
    diagnostics.validationEvidence.latestNativeRuntime
  );
  const nativeRuntimeLive2dSourceCount = nativeRuntimeComposition?.live2dSourceCount ?? 0;
  const nativeRuntimeVrmSourceCount = nativeRuntimeComposition?.vrmSourceCount ?? 0;
  const nativeRuntimeVrmRenderedSourceCount = nativeRuntimeComposition?.vrmRenderedSourceCount ?? 0;
  const nativeRuntimeVrmRendererStatus =
    nativeRuntimeComposition?.vrmRendererStatus ?? (nativeRuntimeVrmSourceCount > 0 ? "unavailable" : "not-required");
  const nativeRuntimeVrmRenderMissingCount =
    nativeRuntimeComposition?.vrmRenderMissingCount ?? Math.max(0, nativeRuntimeVrmSourceCount - nativeRuntimeVrmRenderedSourceCount);
  const nativeRuntimePlaybackCapture = assessAndroidPlaybackCapture(diagnostics.nativeRuntime?.audioProcessing);
  const publicLaunchConfirmationEvidence = summarizePublicLaunchConfirmationEvents(diagnostics.session.events);
  const chatOverlayEvidence = createChatOverlayEvidenceSummary(scene, readiness);
  const normalizedEvidencePersistence = createEvidencePersistenceSnapshot({
    validationRuns: evidencePersistence.validationRuns,
    sessionSummaries: evidencePersistence.sessionSummaries
  });

  return {
    generatedAt: now.toISOString(),
    app: {
      name: "MobileLiveCaster",
      reportVersion: 1,
      bundleVersion: 64
    },
    evidencePersistence: normalizedEvidencePersistence,
    summary: {
      status: diagnostics.status,
      preflightStatus: preflight.status,
      publicLaunchStatus: publicLaunchChecklist.status,
      publicLaunchCanStart: publicLaunchChecklist.canStart,
      publicLaunchPassCount: publicLaunchChecklist.passCount,
      publicLaunchWarningCount: publicLaunchChecklist.warningCount,
      publicLaunchFailCount: publicLaunchChecklist.failCount,
      publicLaunchStartLockApplies: publicLaunchChecklist.startLock.applies,
      publicLaunchStartLockBlocked: publicLaunchChecklist.startLock.blocked,
      publicLaunchStartLockSummary: publicLaunchChecklist.startLock.summary,
      publicLaunchStartLockAction: publicLaunchChecklist.startLock.action,
      publicLaunchConfirmationEventCount: publicLaunchConfirmationEvidence.count,
      publicLaunchLastConfirmationStatus: publicLaunchConfirmationEvidence.lastStatus,
      publicLaunchLastConfirmationAt: publicLaunchConfirmationEvidence.lastAt,
      publicLaunchLastConfirmationMessage: publicLaunchConfirmationEvidence.lastMessage,
      diagnosticStatus: diagnostics.status,
      launchBlockCount: preflight.blocks.length,
      launchWarningCount: preflight.warnings.length,
      diagnosticCheckCount: diagnostics.checks.length,
      healthSampleCount: diagnostics.history.sampleCount,
      healthStability: diagnostics.history.stability,
      sessionEventCount: diagnostics.session.events.length,
      completedSessionCount: diagnostics.session.summaries.length,
      sessionCleanRate: diagnostics.session.historySummary.cleanRate,
      sessionHistoryStability: diagnostics.session.historySummary.stability,
      sessionPlatformApiEventCount: diagnostics.session.historySummary.totalPlatformApiEvents,
      sessionPlatformApiFailureCount: diagnostics.session.historySummary.totalPlatformApiFailures,
      sessionChatEventCount: diagnostics.session.historySummary.totalChatEvents,
      sessionChatReconnectEventCount: diagnostics.session.historySummary.totalChatReconnectEvents,
      sessionChatReconnectFailureCount: diagnostics.session.historySummary.totalChatReconnectFailures,
      sessionChatSpeechSpokenCount: diagnostics.session.historySummary.totalChatSpeechSpoken,
      sessionChatSpeechFailureCount: diagnostics.session.historySummary.totalChatSpeechFailures,
      sessionQualityEventCount: diagnostics.session.historySummary.totalQualityEvents,
      sessionQualityLiveUpdateCount: diagnostics.session.historySummary.totalQualityLiveUpdates,
      sessionQualityNextTargetCount: diagnostics.session.historySummary.totalQualityNextTargets,
      sessionQualityUpdateFailureCount: diagnostics.session.historySummary.totalQualityUpdateFailures,
      lastSessionOutcome: diagnostics.session.lastSummary?.outcome ?? null,
      lastSessionPlatformApiEventCount: diagnostics.session.lastSummary?.platformApiEventCount ?? 0,
      lastSessionPlatformApiFailureCount: diagnostics.session.lastSummary?.platformApiFailureCount ?? 0,
      lastSessionChatEventCount: diagnostics.session.lastSummary?.chatEventCount ?? 0,
      lastSessionChatReconnectEventCount: diagnostics.session.lastSummary?.chatReconnectEventCount ?? 0,
      lastSessionChatReconnectFailureCount: diagnostics.session.lastSummary?.chatReconnectFailureCount ?? 0,
      lastSessionChatSpeechSpokenCount: diagnostics.session.lastSummary?.chatSpeechSpokenCount ?? 0,
      lastSessionChatSpeechFailureCount: diagnostics.session.lastSummary?.chatSpeechFailureCount ?? 0,
      lastSessionQualityEventCount: diagnostics.session.lastSummary?.qualityEventCount ?? 0,
      lastSessionQualityLiveUpdateCount: diagnostics.session.lastSummary?.qualityLiveUpdateCount ?? 0,
      lastSessionQualityNextTargetCount: diagnostics.session.lastSummary?.qualityNextTargetCount ?? 0,
      lastSessionQualityUpdateFailureCount: diagnostics.session.lastSummary?.qualityUpdateFailureCount ?? 0,
      lastSessionAudioLevelSampleCount: diagnostics.session.lastSummary?.audioLevel.sampleCount ?? 0,
      lastSessionAudioPeakLevel: diagnostics.session.lastSummary?.audioLevel.peakLevel ?? 0,
      lastSessionAudioActivePercent: diagnostics.session.lastSummary?.audioLevel.activePercent ?? 0,
      lastSessionAudioClippedSampleCount: diagnostics.session.lastSummary?.audioLevel.clippedSampleCount ?? 0,
      lastSessionNativeRuntimeStatus: diagnostics.session.lastSummary?.nativeRuntime?.status ?? null,
      lastSessionNativeRuntimePlatform: diagnostics.session.lastSummary?.nativeRuntime?.platform ?? null,
      lastSessionNativeRuntimeVideoEncoderBackend:
        diagnostics.session.lastSummary?.nativeRuntime?.videoEncoderBackend ?? "none",
      lastSessionNativeRuntimeAudioEncoderBackend:
        diagnostics.session.lastSummary?.nativeRuntime?.audioEncoderBackend ?? "none",
      lastSessionNativeRuntimeEncoderProbeStatus:
        diagnostics.session.lastSummary?.nativeRuntime?.encoderProbeStatus ?? "missing",
      lastSessionNativeRuntimeEncoderProbeActiveEncoderInstancesVerified:
        diagnostics.session.lastSummary?.nativeRuntime?.encoderProbeActiveEncoderInstancesVerified ?? false,
      lastSessionNativeRuntimeEncoderProbeVideoEncodedOutputCount:
        diagnostics.session.lastSummary?.nativeRuntime?.encoderProbeVideoEncodedOutputCount ?? 0,
      lastSessionNativeRuntimeEncoderProbeAudioEncodedOutputCount:
        diagnostics.session.lastSummary?.nativeRuntime?.encoderProbeAudioEncodedOutputCount ?? 0,
      lastSessionNativeRuntimeEncoderProbeVideoBackend:
        diagnostics.session.lastSummary?.nativeRuntime?.encoderProbeVideoBackend ?? "none",
      lastSessionNativeRuntimeEncoderProbeAudioBackend:
        diagnostics.session.lastSummary?.nativeRuntime?.encoderProbeAudioBackend ?? "none",
      lastSessionNativeRuntimeMicCaptureStatus:
        diagnostics.session.lastSummary?.nativeRuntime?.micCaptureStatus ?? "unavailable",
      lastSessionNativeRuntimeMicCaptureBackend:
        diagnostics.session.lastSummary?.nativeRuntime?.micCaptureBackend ?? "none",
      lastSessionNativeRuntimeMicCaptureSampleRate:
        diagnostics.session.lastSummary?.nativeRuntime?.micCaptureSampleRate ?? 0,
      lastSessionNativeRuntimeMicCaptureFallbackFrames:
        diagnostics.session.lastSummary?.nativeRuntime?.micCaptureFallbackFrames ?? 0,
      lastSessionNativeRuntimeMicCaptureLifecycleEventCount:
        diagnostics.session.lastSummary?.nativeRuntime?.micCaptureLifecycleEventCount ?? 0,
      lastSessionNativeRuntimeMicCaptureRouteChangeCount:
        diagnostics.session.lastSummary?.nativeRuntime?.micCaptureRouteChangeCount ?? 0,
      lastSessionNativeRuntimeMicCaptureInterruptionCount:
        diagnostics.session.lastSummary?.nativeRuntime?.micCaptureInterruptionCount ?? 0,
      lastSessionNativeRuntimeMicCaptureRecoveryCount:
        diagnostics.session.lastSummary?.nativeRuntime?.micCaptureRecoveryCount ?? 0,
      lastSessionNativeRuntimeMicCaptureRecoveryFailureCount:
        diagnostics.session.lastSummary?.nativeRuntime?.micCaptureRecoveryFailureCount ?? 0,
      lastSessionNativeRuntimeMicCaptureUnrecoveredEventCount:
        diagnostics.session.lastSummary?.nativeRuntime?.micCaptureUnrecoveredEventCount ?? 0,
      lastSessionNativeRuntimeMicCaptureLastRecoveryReason:
        diagnostics.session.lastSummary?.nativeRuntime?.micCaptureLastRecoveryReason ?? "",
      lastSessionNativeRuntimeMicCaptureLastRecoveryAt:
        diagnostics.session.lastSummary?.nativeRuntime?.micCaptureLastRecoveryAt ?? 0,
      lastSessionNativeRuntimeMicCaptureSuspended:
        diagnostics.session.lastSummary?.nativeRuntime?.micCaptureSuspended ?? false,
      lastSessionNativeRuntimePlaybackCaptureStatus:
        diagnostics.session.lastSummary?.nativeRuntime?.playbackCaptureStatus ?? "unavailable",
      lastSessionNativeRuntimePlaybackCaptureBackend:
        diagnostics.session.lastSummary?.nativeRuntime?.playbackCaptureBackend ?? "none",
      lastSessionNativeRuntimePlaybackCaptureSampleRate:
        diagnostics.session.lastSummary?.nativeRuntime?.playbackCaptureSampleRate ?? 0,
      lastSessionNativeRuntimePlaybackCaptureLifecycleEventCount:
        diagnostics.session.lastSummary?.nativeRuntime?.playbackCaptureLifecycleEventCount ?? 0,
      lastSessionNativeRuntimePlaybackCaptureRouteChangeCount:
        diagnostics.session.lastSummary?.nativeRuntime?.playbackCaptureRouteChangeCount ?? 0,
      lastSessionNativeRuntimePlaybackCaptureInterruptionCount:
        diagnostics.session.lastSummary?.nativeRuntime?.playbackCaptureInterruptionCount ?? 0,
      lastSessionNativeRuntimePlaybackCaptureRecoveryCount:
        diagnostics.session.lastSummary?.nativeRuntime?.playbackCaptureRecoveryCount ?? 0,
      lastSessionNativeRuntimePlaybackCaptureRecoveryFailureCount:
        diagnostics.session.lastSummary?.nativeRuntime?.playbackCaptureRecoveryFailureCount ?? 0,
      lastSessionNativeRuntimePlaybackCaptureUnrecoveredEventCount:
        diagnostics.session.lastSummary?.nativeRuntime?.playbackCaptureUnrecoveredEventCount ?? 0,
      lastSessionNativeRuntimePlaybackCaptureLastRecoveryReason:
        diagnostics.session.lastSummary?.nativeRuntime?.playbackCaptureLastRecoveryReason ?? "",
      lastSessionNativeRuntimePlaybackCaptureLastRecoveryAt:
        diagnostics.session.lastSummary?.nativeRuntime?.playbackCaptureLastRecoveryAt ?? 0,
      lastSessionNativeRuntimePlaybackCaptureSuspended:
        diagnostics.session.lastSummary?.nativeRuntime?.playbackCaptureSuspended ?? false,
      lastSessionNativeRuntimeCongested: diagnostics.session.lastSummary?.nativeRuntime?.congested ?? false,
      lastSessionNativeRuntimeQueuedItems: diagnostics.session.lastSummary?.nativeRuntime?.queuedItems ?? 0,
      lastSessionNativeRuntimeCacheSize: diagnostics.session.lastSummary?.nativeRuntime?.cacheSize ?? 0,
      lastSessionNativeRuntimeCompositionAppliedCount:
        diagnostics.session.lastSummary?.nativeRuntime?.compositionAppliedCount ?? 0,
      lastSessionNativeRuntimeCompositionAppliedKinds:
        diagnostics.session.lastSummary?.nativeRuntime?.compositionAppliedKinds ?? [],
      lastSessionNativeRuntimeCompositionSkippedCount:
        diagnostics.session.lastSummary?.nativeRuntime?.compositionSkippedCount ?? 0,
      lastSessionNativeRuntimeCompositionSkippedKinds:
        diagnostics.session.lastSummary?.nativeRuntime?.compositionSkippedKinds ?? [],
      lastSessionNativeRuntimeStillImageAssetCount: diagnostics.session.lastSummary?.nativeRuntime?.stillImageAssetCount ?? 0,
      lastSessionNativeRuntimeStillImageAssetLoadedCount: diagnostics.session.lastSummary?.nativeRuntime?.stillImageAssetLoadedCount ?? 0,
      lastSessionNativeRuntimeStillImageAssetMissingCount: diagnostics.session.lastSummary?.nativeRuntime?.stillImageAssetMissingCount ?? 0,
      lastSessionNativeRuntimeStillImageAssetDecodedCount: diagnostics.session.lastSummary?.nativeRuntime?.stillImageAssetDecodedCount ?? 0,
      lastSessionNativeRuntimeStillImageAssetDecodedPixelCount:
        diagnostics.session.lastSummary?.nativeRuntime?.stillImageAssetDecodedPixelCount ?? 0,
      lastSessionNativeRuntimeStillImageAssetCompositedCount:
        diagnostics.session.lastSummary?.nativeRuntime?.stillImageAssetCompositedCount ?? 0,
      lastSessionNativeRuntimeStillImageAssetCompositedPixelCount:
        diagnostics.session.lastSummary?.nativeRuntime?.stillImageAssetCompositedPixelCount ?? 0,
      lastSessionNativeRuntimeCompositorBackend:
        diagnostics.session.lastSummary?.nativeRuntime?.runtimeCompositorBackend ?? "none",
      lastSessionNativeRuntimeCompositedFrameCount:
        diagnostics.session.lastSummary?.nativeRuntime?.runtimeCompositedFrameCount ?? 0,
      lastSessionNativeRuntimeDroppedFrameCount:
        diagnostics.session.lastSummary?.nativeRuntime?.runtimeDroppedFrameCount ?? 0,
      lastSessionNativeRuntimeCompositionFailureCount:
        diagnostics.session.lastSummary?.nativeRuntime?.runtimeCompositionFailureCount ?? 0,
      lastSessionNativeRuntimeLiveRenderGraphReloadCount:
        diagnostics.session.lastSummary?.nativeRuntime?.liveRenderGraphReloadCount ?? 0,
      lastSessionNativeRuntimeLiveRenderGraphRejectedUpdateCount:
        diagnostics.session.lastSummary?.nativeRuntime?.liveRenderGraphRejectedUpdateCount ?? 0,
      lastSessionNativeRuntimeStillImageAssetAppGroupCount:
        diagnostics.session.lastSummary?.nativeRuntime?.stillImageAssetAppGroupCount ?? 0,
      lastSessionNativeRuntimeStillImageAssetAppGroupLoadedCount:
        diagnostics.session.lastSummary?.nativeRuntime?.stillImageAssetAppGroupLoadedCount ?? 0,
      lastSessionNativeRuntimeStillImageAssetAppGroupDecodedCount:
        diagnostics.session.lastSummary?.nativeRuntime?.stillImageAssetAppGroupDecodedCount ?? 0,
      lastSessionNativeRuntimeStillImageAssetAppGroupDecodedPixelCount:
        diagnostics.session.lastSummary?.nativeRuntime?.stillImageAssetAppGroupDecodedPixelCount ?? 0,
      lastSessionNativeRuntimeStillImageAssetAppGroupCompositedCount:
        diagnostics.session.lastSummary?.nativeRuntime?.stillImageAssetAppGroupCompositedCount ?? 0,
      lastSessionNativeRuntimeStillImageAssetAppGroupCompositedPixelCount:
        diagnostics.session.lastSummary?.nativeRuntime?.stillImageAssetAppGroupCompositedPixelCount ?? 0,
      lastSessionNativeRuntimeLive2dSourceCount: lastSessionNativeRuntimeLive2D?.live2dSourceCount ?? 0,
      lastSessionNativeRuntimeLive2dPosePayloadCount:
        lastSessionNativeRuntimeLive2D?.live2dPosePayloadCount ?? 0,
      lastSessionNativeRuntimeLive2dActivePoseCount:
        lastSessionNativeRuntimeLive2D?.live2dActivePoseCount ?? 0,
      lastSessionNativeRuntimeLive2dMissingPoseCount:
        lastSessionNativeRuntimeLive2D?.live2dMissingPoseCount ??
        ((lastSessionNativeRuntimeLive2D?.live2dSourceCount ?? 0) > 0 ? null : 0),
      lastSessionNativeRuntimeLive2dRuntimeStatuses:
        lastSessionNativeRuntimeLive2D?.live2dRuntimeStatuses ?? [],
      lastSessionNativeRuntimeVrmSourceCount: diagnostics.session.lastSummary?.nativeRuntime?.vrmSourceCount ?? 0,
      lastSessionNativeRuntimeVrmPosePayloadCount: diagnostics.session.lastSummary?.nativeRuntime?.vrmPosePayloadCount ?? 0,
      lastSessionNativeRuntimeVrmActivePoseCount: diagnostics.session.lastSummary?.nativeRuntime?.vrmActivePoseCount ?? 0,
      lastSessionNativeRuntimeVrmMissingPoseCount: diagnostics.session.lastSummary?.nativeRuntime?.vrmMissingPoseCount ?? 0,
      lastSessionNativeRuntimeVrmRendererStatus: diagnostics.session.lastSummary?.nativeRuntime?.vrmRendererStatus ?? "not-required",
      lastSessionNativeRuntimeVrmRendererBackend: diagnostics.session.lastSummary?.nativeRuntime?.vrmRendererBackend ?? "none",
      lastSessionNativeRuntimeVrmModelLoadedCount: diagnostics.session.lastSummary?.nativeRuntime?.vrmModelLoadedCount ?? 0,
      lastSessionNativeRuntimeVrmModelVersions: diagnostics.session.lastSummary?.nativeRuntime?.vrmModelVersions ?? [],
      lastSessionNativeRuntimeVrmHumanoidBoneCount: diagnostics.session.lastSummary?.nativeRuntime?.vrmHumanoidBoneCount ?? 0,
      lastSessionNativeRuntimeVrmExpressionCount: diagnostics.session.lastSummary?.nativeRuntime?.vrmExpressionCount ?? 0,
      lastSessionNativeRuntimeVrmMeshPrimitiveCount: diagnostics.session.lastSummary?.nativeRuntime?.vrmMeshPrimitiveCount ?? 0,
      lastSessionNativeRuntimeVrmSkinnedMeshPrimitiveCount:
        diagnostics.session.lastSummary?.nativeRuntime?.vrmSkinnedMeshPrimitiveCount ?? 0,
      lastSessionNativeRuntimeVrmSkinJointCount: diagnostics.session.lastSummary?.nativeRuntime?.vrmSkinJointCount ?? 0,
      lastSessionNativeRuntimeVrmPositionAccessorCount:
        diagnostics.session.lastSummary?.nativeRuntime?.vrmPositionAccessorCount ?? 0,
      lastSessionNativeRuntimeVrmVertexCount: diagnostics.session.lastSummary?.nativeRuntime?.vrmVertexCount ?? 0,
      lastSessionNativeRuntimeVrmIndexCount: diagnostics.session.lastSummary?.nativeRuntime?.vrmIndexCount ?? 0,
      lastSessionNativeRuntimeVrmBoundsAccessorCount:
        diagnostics.session.lastSummary?.nativeRuntime?.vrmBoundsAccessorCount ?? 0,
      lastSessionNativeRuntimeVrmSkinningAttributePrimitiveCount:
        diagnostics.session.lastSummary?.nativeRuntime?.vrmSkinningAttributePrimitiveCount ?? 0,
      lastSessionNativeRuntimeVrmTrianglePrimitiveCount:
        diagnostics.session.lastSummary?.nativeRuntime?.vrmTrianglePrimitiveCount ?? 0,
      lastSessionNativeRuntimeVrmUnsupportedPrimitiveModeCount:
        diagnostics.session.lastSummary?.nativeRuntime?.vrmUnsupportedPrimitiveModeCount ?? 0,
      lastSessionNativeRuntimeVrmNormalAccessorCount:
        diagnostics.session.lastSummary?.nativeRuntime?.vrmNormalAccessorCount ?? 0,
      lastSessionNativeRuntimeVrmTexcoordAccessorCount:
        diagnostics.session.lastSummary?.nativeRuntime?.vrmTexcoordAccessorCount ?? 0,
      lastSessionNativeRuntimeVrmMorphTargetCount: diagnostics.session.lastSummary?.nativeRuntime?.vrmMorphTargetCount ?? 0,
      lastSessionNativeRuntimeVrmMaterialCount: diagnostics.session.lastSummary?.nativeRuntime?.vrmMaterialCount ?? 0,
      lastSessionNativeRuntimeVrmTextureCount: diagnostics.session.lastSummary?.nativeRuntime?.vrmTextureCount ?? 0,
      lastSessionNativeRuntimeVrmImageCount: diagnostics.session.lastSummary?.nativeRuntime?.vrmImageCount ?? 0,
      lastSessionNativeRuntimeVrmUnsupportedImageMimeCount:
        diagnostics.session.lastSummary?.nativeRuntime?.vrmUnsupportedImageMimeCount ?? 0,
      lastSessionNativeRuntimeVrmTransparentMaterialCount:
        diagnostics.session.lastSummary?.nativeRuntime?.vrmTransparentMaterialCount ?? 0,
      lastSessionNativeRuntimeVrmPoseBoneCount: diagnostics.session.lastSummary?.nativeRuntime?.vrmPoseBoneCount ?? 0,
      lastSessionNativeRuntimeVrmPoseBoneAppliedCount: diagnostics.session.lastSummary?.nativeRuntime?.vrmPoseBoneAppliedCount ?? 0,
      lastSessionNativeRuntimeVrmPoseBoneUnsupportedCount: diagnostics.session.lastSummary?.nativeRuntime?.vrmPoseBoneUnsupportedCount ?? 0,
      lastSessionNativeRuntimeVrmPoseExpressionCount: diagnostics.session.lastSummary?.nativeRuntime?.vrmPoseExpressionCount ?? 0,
      lastSessionNativeRuntimeVrmPoseExpressionAppliedCount: diagnostics.session.lastSummary?.nativeRuntime?.vrmPoseExpressionAppliedCount ?? 0,
      lastSessionNativeRuntimeVrmPoseExpressionUnsupportedCount: diagnostics.session.lastSummary?.nativeRuntime?.vrmPoseExpressionUnsupportedCount ?? 0,
      lastSessionNativeRuntimeVrmRenderedSourceCount: diagnostics.session.lastSummary?.nativeRuntime?.vrmRenderedSourceCount ?? 0,
      lastSessionNativeRuntimeVrmRenderMissingCount: diagnostics.session.lastSummary?.nativeRuntime?.vrmRenderMissingCount ?? 0,
      lastSessionNativeRuntimeVrmRenderFailureCount: diagnostics.session.lastSummary?.nativeRuntime?.vrmRenderFailureCount ?? 0,
      lastSessionNativeRuntimeVrmRenderAttemptCount:
        diagnostics.session.lastSummary?.nativeRuntime?.vrmRenderAttemptCount ?? 0,
      lastSessionNativeRuntimeVrmRenderSuccessCount:
        diagnostics.session.lastSummary?.nativeRuntime?.vrmRenderSuccessCount ?? 0,
      lastSessionNativeRuntimeVrmRenderFailureAttemptCount:
        diagnostics.session.lastSummary?.nativeRuntime?.vrmRenderFailureAttemptCount ?? 0,
      lastSessionNativeRuntimeVrmRenderCoalescedRequestCount:
        diagnostics.session.lastSummary?.nativeRuntime?.vrmRenderCoalescedRequestCount ?? 0,
      lastSessionNativeRuntimeVrmLastRenderDurationMs:
        diagnostics.session.lastSummary?.nativeRuntime?.vrmLastRenderDurationMs ?? 0,
      lastSessionNativeRuntimeVrmMaxRenderDurationMs:
        diagnostics.session.lastSummary?.nativeRuntime?.vrmMaxRenderDurationMs ?? 0,
      lastSessionNativeRuntimeVrmLastRenderFailureCode:
        diagnostics.session.lastSummary?.nativeRuntime?.vrmLastRenderFailureCode ?? "none",
      audioMonitorRouteStatus: diagnostics.audio.monitorSafety.status,
      audioMonitorRouteOutputName: diagnostics.audio.monitorSafety.outputName,
      audioMonitorRouteHeadphonesConnected: diagnostics.audio.monitorSafety.headphonesConnected,
      audioMonitorRouteStale: diagnostics.audio.monitorSafety.stale,
      validationStatus: diagnostics.validation.status,
      validationPendingCount: diagnostics.validation.pendingCount,
      validationWarningCount: diagnostics.validation.warningCount,
      validationFailCount: diagnostics.validation.failCount,
      validationRunbookStatus: diagnostics.validationRunbook.status,
      validationRunbookPendingCount: diagnostics.validationRunbook.pendingCount,
      validationRunbookWarningCount: diagnostics.validationRunbook.warningCount,
      validationRunbookFailCount: diagnostics.validationRunbook.failCount,
      validationRunbookNextAction: diagnostics.validationRunbook.nextAction,
      rehearsalStatus: diagnostics.rehearsal.status,
      rehearsalCanPromoteToPublic: diagnostics.rehearsal.canPromoteToPublic,
      rehearsalScore: diagnostics.rehearsal.score,
      rehearsalGrade: diagnostics.rehearsal.grade,
      rehearsalWeakAreaCount: diagnostics.rehearsal.weakAreaCount,
      rehearsalSummary: diagnostics.rehearsal.summary,
      rehearsalPrimaryAction: diagnostics.rehearsal.primaryAction,
      rehearsalPendingCount: diagnostics.rehearsal.pendingCount,
      rehearsalWarningCount: diagnostics.rehearsal.warningCount,
      rehearsalFailCount: diagnostics.rehearsal.failCount,
      validationEvidenceStatus: diagnostics.validationEvidence.status,
      validationEvidenceFingerprint: diagnostics.validationEvidence.fingerprint,
      validationEvidenceLatestRunFingerprint: diagnostics.validationEvidence.latestRun?.fingerprint ?? null,
      validationEvidenceRunManifest: diagnostics.validationEvidence.runManifest,
      validationEvidenceRunCount: diagnostics.validationEvidence.totalRuns,
      validationEvidenceEligibleRunCount: diagnostics.validationEvidence.eligibleRunCount,
      validationEvidenceStaleRunCount: diagnostics.validationEvidence.staleRunCount,
      validationEvidencePassCount: diagnostics.validationEvidence.passCount,
      validationEvidenceFailureCount: diagnostics.validationEvidence.failureCount,
      validationEvidencePhysicalDeviceRunCount: diagnostics.validationEvidence.physicalDeviceRunCount,
      validationEvidencePhysicalDeviceReadyCount: diagnostics.validationEvidence.physicalDeviceReadyCount,
      validationEvidencePhysicalDeviceWarningCount: diagnostics.validationEvidence.physicalDeviceWarningCount,
      validationEvidencePhysicalDeviceFailureCount: diagnostics.validationEvidence.physicalDeviceFailureCount,
      validationEvidencePhysicalDeviceIosPass: diagnostics.validationEvidence.physicalDeviceIosPass,
      validationEvidencePhysicalDeviceAndroidPass: diagnostics.validationEvidence.physicalDeviceAndroidPass,
      validationEvidenceAndroidPublisherModeAndroidPass: diagnostics.validationEvidence.androidPublisherModeAndroidPass,
      validationEvidenceNativeRuntimeRunCount: diagnostics.validationEvidence.nativeRuntimeRunCount,
      validationEvidenceNativeRuntimeReadyCount: diagnostics.validationEvidence.nativeRuntimeReadyCount,
      validationEvidenceNativeRuntimeWarningCount: diagnostics.validationEvidence.nativeRuntimeWarningCount,
      validationEvidenceNativeRuntimeFailureCount: diagnostics.validationEvidence.nativeRuntimeFailureCount,
      validationEvidenceNativeRuntimeIosPass: diagnostics.validationEvidence.nativeRuntimeIosPass,
      validationEvidenceNativeRuntimeAndroidPass: diagnostics.validationEvidence.nativeRuntimeAndroidPass,
      validationEvidenceMonitorHoldRunCount: diagnostics.validationEvidence.monitorHoldRunCount,
      validationEvidenceMonitorHoldReadyCount: diagnostics.validationEvidence.monitorHoldReadyCount,
      validationEvidenceMonitorHoldWarningCount: diagnostics.validationEvidence.monitorHoldWarningCount,
      validationEvidenceMonitorHoldFailureCount: diagnostics.validationEvidence.monitorHoldFailureCount,
      validationEvidenceMonitorHoldIosPass: diagnostics.validationEvidence.monitorHoldIosPass,
      validationEvidenceMonitorHoldAndroidPass: diagnostics.validationEvidence.monitorHoldAndroidPass,
      validationEvidenceLatestMonitorHoldStatus: diagnostics.validationEvidence.latestMonitorHold?.status ?? null,
      validationEvidenceLatestMonitorHoldSampleCount: diagnostics.validationEvidence.latestMonitorHold?.sampleCount ?? 0,
      validationEvidenceLatestMonitorHoldDurationSeconds: diagnostics.validationEvidence.latestMonitorHold?.durationSeconds ?? 0,
      validationEvidenceLatestMonitorHoldStability: diagnostics.validationEvidence.latestMonitorHold?.stability ?? null,
      validationEvidenceLatestMonitorHoldAverageBitrateKbps: diagnostics.validationEvidence.latestMonitorHold?.averageBitrateKbps ?? 0,
      validationEvidenceLatestMonitorHoldMinimumBitrateKbps: diagnostics.validationEvidence.latestMonitorHold?.minimumBitrateKbps ?? 0,
      validationEvidenceLatestMonitorHoldAverageFps: diagnostics.validationEvidence.latestMonitorHold?.averageFps ?? 0,
      validationEvidenceLatestMonitorHoldMinimumFps: diagnostics.validationEvidence.latestMonitorHold?.minimumFps ?? 0,
      validationEvidenceLatestMonitorHoldDroppedFrameIncrease: diagnostics.validationEvidence.latestMonitorHold?.droppedFrameIncrease ?? 0,
      validationEvidenceLatestMonitorHoldObservedReconnectAttempts: diagnostics.validationEvidence.latestMonitorHold?.observedReconnectAttempts ?? 0,
      validationEvidenceLatestNativeRuntimeStatus: diagnostics.validationEvidence.latestNativeRuntime?.status ?? null,
      validationEvidenceLatestNativeRuntimePlatform: diagnostics.validationEvidence.latestNativeRuntime?.platform ?? null,
      validationEvidenceLatestNativeRuntimeContinuityStatus:
        diagnostics.validationEvidence.latestNativeRuntime?.continuityStatus ?? null,
      validationEvidenceLatestNativeRuntimeVideoStallCount:
        diagnostics.validationEvidence.latestNativeRuntime?.videoStallCount ?? 0,
      validationEvidenceLatestNativeRuntimeAudioStallCount:
        diagnostics.validationEvidence.latestNativeRuntime?.audioStallCount ?? 0,
      validationEvidenceLatestNativeRuntimeMaxVideoStallDurationMs:
        diagnostics.validationEvidence.latestNativeRuntime?.maxVideoStallDurationMs ?? 0,
      validationEvidenceLatestNativeRuntimeMaxAudioStallDurationMs:
        diagnostics.validationEvidence.latestNativeRuntime?.maxAudioStallDurationMs ?? 0,
      validationEvidenceLatestNativeRuntimeAvSyncStatus:
        diagnostics.validationEvidence.latestNativeRuntime?.avSyncStatus ?? null,
      validationEvidenceLatestNativeRuntimeAvSyncSkewMs:
        diagnostics.validationEvidence.latestNativeRuntime?.avSyncSkewMs ?? 0,
      validationEvidenceLatestNativeRuntimeAvSyncMaxAbsSkewMs:
        diagnostics.validationEvidence.latestNativeRuntime?.avSyncMaxAbsSkewMs ?? 0,
      validationEvidenceLatestNativeRuntimeAvSyncSampleCount:
        diagnostics.validationEvidence.latestNativeRuntime?.avSyncSampleCount ?? 0,
      validationEvidenceLatestNativeRuntimeAvSyncOutOfSyncSampleCount:
        diagnostics.validationEvidence.latestNativeRuntime?.avSyncOutOfSyncSampleCount ?? 0,
      validationEvidenceLatestNativeRuntimeAvSyncIncidentCount:
        diagnostics.validationEvidence.latestNativeRuntime?.avSyncIncidentCount ?? 0,
      validationEvidenceLatestNativeRuntimeAvSyncCriticalIncidentCount:
        diagnostics.validationEvidence.latestNativeRuntime?.avSyncCriticalIncidentCount ?? 0,
      validationEvidenceLatestNativeRuntimeAvSyncMaxConsecutiveOutOfSyncSamples:
        diagnostics.validationEvidence.latestNativeRuntime?.avSyncMaxConsecutiveOutOfSyncSamples ?? 0,
      validationEvidenceLatestNativeRuntimeVideoEncoderBackend:
        diagnostics.validationEvidence.latestNativeRuntime?.videoEncoderBackend ?? "none",
      validationEvidenceLatestNativeRuntimeAudioEncoderBackend:
        diagnostics.validationEvidence.latestNativeRuntime?.audioEncoderBackend ?? "none",
      validationEvidenceLatestNativeRuntimeEncoderProbeStatus:
        diagnostics.validationEvidence.latestNativeRuntime?.encoderProbeStatus ?? "missing",
      validationEvidenceLatestNativeRuntimeEncoderProbeActiveEncoderInstancesVerified:
        diagnostics.validationEvidence.latestNativeRuntime?.encoderProbeActiveEncoderInstancesVerified ?? false,
      validationEvidenceLatestNativeRuntimeEncoderProbeVideoEncodedOutputCount:
        diagnostics.validationEvidence.latestNativeRuntime?.encoderProbeVideoEncodedOutputCount ?? 0,
      validationEvidenceLatestNativeRuntimeEncoderProbeAudioEncodedOutputCount:
        diagnostics.validationEvidence.latestNativeRuntime?.encoderProbeAudioEncodedOutputCount ?? 0,
      validationEvidenceLatestNativeRuntimeEncoderProbeVideoBackend:
        diagnostics.validationEvidence.latestNativeRuntime?.encoderProbeVideoBackend ?? "none",
      validationEvidenceLatestNativeRuntimeEncoderProbeAudioBackend:
        diagnostics.validationEvidence.latestNativeRuntime?.encoderProbeAudioBackend ?? "none",
      validationEvidenceLatestNativeRuntimeCongested: diagnostics.validationEvidence.latestNativeRuntime?.congested ?? false,
      validationEvidenceLatestNativeRuntimeQueuedItems: diagnostics.validationEvidence.latestNativeRuntime?.queuedItems ?? 0,
      validationEvidenceLatestNativeRuntimeCacheSize: diagnostics.validationEvidence.latestNativeRuntime?.cacheSize ?? 0,
      validationEvidenceLatestNativeRuntimeSentVideoFrames: diagnostics.validationEvidence.latestNativeRuntime?.sentVideoFrames ?? 0,
      validationEvidenceLatestNativeRuntimeSentAudioFrames: diagnostics.validationEvidence.latestNativeRuntime?.sentAudioFrames ?? 0,
      validationEvidenceLatestNativeRuntimeBytesWritten: diagnostics.validationEvidence.latestNativeRuntime?.bytesWritten ?? 0,
      validationEvidenceLatestNativeRuntimeVideoFrameIntervalSampleCount:
        diagnostics.validationEvidence.latestNativeRuntime?.videoFrameIntervalSampleCount ?? 0,
      validationEvidenceLatestNativeRuntimeVideoFrameIntervalAverageMs:
        diagnostics.validationEvidence.latestNativeRuntime?.videoFrameIntervalAverageMs ?? 0,
      validationEvidenceLatestNativeRuntimeVideoFrameIntervalMaxMs:
        diagnostics.validationEvidence.latestNativeRuntime?.videoFrameIntervalMaxMs ?? 0,
      validationEvidenceLatestNativeRuntimeVideoFrameIntervalJitterMs:
        diagnostics.validationEvidence.latestNativeRuntime?.videoFrameIntervalJitterMs ?? 0,
      validationEvidenceLatestNativeRuntimeCompositionAppliedCount:
        diagnostics.validationEvidence.latestNativeRuntime?.compositionAppliedCount ?? 0,
      validationEvidenceLatestNativeRuntimeCompositionAppliedKinds:
        diagnostics.validationEvidence.latestNativeRuntime?.compositionAppliedKinds ?? [],
      validationEvidenceLatestNativeRuntimeCompositionSkippedCount:
        diagnostics.validationEvidence.latestNativeRuntime?.compositionSkippedCount ?? 0,
      validationEvidenceLatestNativeRuntimeCompositionSkippedKinds:
        diagnostics.validationEvidence.latestNativeRuntime?.compositionSkippedKinds ?? [],
      validationEvidenceLatestNativeRuntimeLiveRenderGraphReloadCount:
        diagnostics.validationEvidence.latestNativeRuntime?.liveRenderGraphReloadCount ?? 0,
      validationEvidenceLatestNativeRuntimeLiveRenderGraphRejectedUpdateCount:
        diagnostics.validationEvidence.latestNativeRuntime?.liveRenderGraphRejectedUpdateCount ?? 0,
      validationEvidenceLatestNativeRuntimeStillImageAssetCount: diagnostics.validationEvidence.latestNativeRuntime?.stillImageAssetCount ?? 0,
      validationEvidenceLatestNativeRuntimeStillImageAssetLoadedCount: diagnostics.validationEvidence.latestNativeRuntime?.stillImageAssetLoadedCount ?? 0,
      validationEvidenceLatestNativeRuntimeStillImageAssetMissingCount: diagnostics.validationEvidence.latestNativeRuntime?.stillImageAssetMissingCount ?? 0,
      validationEvidenceLatestNativeRuntimeStillImageAssetDecodedCount:
        diagnostics.validationEvidence.latestNativeRuntime?.stillImageAssetDecodedCount ?? 0,
      validationEvidenceLatestNativeRuntimeStillImageAssetDecodedPixelCount:
        diagnostics.validationEvidence.latestNativeRuntime?.stillImageAssetDecodedPixelCount ?? 0,
      validationEvidenceLatestNativeRuntimeStillImageAssetCompositedCount:
        diagnostics.validationEvidence.latestNativeRuntime?.stillImageAssetCompositedCount ?? 0,
      validationEvidenceLatestNativeRuntimeStillImageAssetCompositedPixelCount:
        diagnostics.validationEvidence.latestNativeRuntime?.stillImageAssetCompositedPixelCount ?? 0,
      validationEvidenceLatestNativeRuntimeStillImageAssetAppGroupCount:
        diagnostics.validationEvidence.latestNativeRuntime?.stillImageAssetAppGroupCount ?? 0,
      validationEvidenceLatestNativeRuntimeStillImageAssetAppGroupLoadedCount:
        diagnostics.validationEvidence.latestNativeRuntime?.stillImageAssetAppGroupLoadedCount ?? 0,
      validationEvidenceLatestNativeRuntimeStillImageAssetAppGroupDecodedCount:
        diagnostics.validationEvidence.latestNativeRuntime?.stillImageAssetAppGroupDecodedCount ?? 0,
      validationEvidenceLatestNativeRuntimeStillImageAssetAppGroupDecodedPixelCount:
        diagnostics.validationEvidence.latestNativeRuntime?.stillImageAssetAppGroupDecodedPixelCount ?? 0,
      validationEvidenceLatestNativeRuntimeStillImageAssetAppGroupCompositedCount:
        diagnostics.validationEvidence.latestNativeRuntime?.stillImageAssetAppGroupCompositedCount ?? 0,
      validationEvidenceLatestNativeRuntimeStillImageAssetAppGroupCompositedPixelCount:
        diagnostics.validationEvidence.latestNativeRuntime?.stillImageAssetAppGroupCompositedPixelCount ?? 0,
      validationEvidenceLatestNativeRuntimeLive2dSourceCount:
        validationEvidenceLatestNativeRuntimeLive2D?.live2dSourceCount ?? 0,
      validationEvidenceLatestNativeRuntimeLive2dPosePayloadCount:
        validationEvidenceLatestNativeRuntimeLive2D?.live2dPosePayloadCount ?? 0,
      validationEvidenceLatestNativeRuntimeLive2dActivePoseCount:
        validationEvidenceLatestNativeRuntimeLive2D?.live2dActivePoseCount ?? 0,
      validationEvidenceLatestNativeRuntimeLive2dMissingPoseCount:
        validationEvidenceLatestNativeRuntimeLive2D?.live2dMissingPoseCount ??
        ((validationEvidenceLatestNativeRuntimeLive2D?.live2dSourceCount ?? 0) > 0 ? null : 0),
      validationEvidenceLatestNativeRuntimeLive2dRuntimeStatuses:
        validationEvidenceLatestNativeRuntimeLive2D?.live2dRuntimeStatuses ?? [],
      validationEvidenceLatestNativeRuntimeVrmSourceCount: diagnostics.validationEvidence.latestNativeRuntime?.vrmSourceCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmPosePayloadCount: diagnostics.validationEvidence.latestNativeRuntime?.vrmPosePayloadCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmActivePoseCount: diagnostics.validationEvidence.latestNativeRuntime?.vrmActivePoseCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmMissingPoseCount: diagnostics.validationEvidence.latestNativeRuntime?.vrmMissingPoseCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmRendererStatus: diagnostics.validationEvidence.latestNativeRuntime?.vrmRendererStatus ?? "not-required",
      validationEvidenceLatestNativeRuntimeVrmRendererBackend: diagnostics.validationEvidence.latestNativeRuntime?.vrmRendererBackend ?? "none",
      validationEvidenceLatestNativeRuntimeVrmModelLoadedCount: diagnostics.validationEvidence.latestNativeRuntime?.vrmModelLoadedCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmModelVersions: diagnostics.validationEvidence.latestNativeRuntime?.vrmModelVersions ?? [],
      validationEvidenceLatestNativeRuntimeVrmHumanoidBoneCount: diagnostics.validationEvidence.latestNativeRuntime?.vrmHumanoidBoneCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmExpressionCount: diagnostics.validationEvidence.latestNativeRuntime?.vrmExpressionCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmMeshPrimitiveCount:
        diagnostics.validationEvidence.latestNativeRuntime?.vrmMeshPrimitiveCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmSkinnedMeshPrimitiveCount:
        diagnostics.validationEvidence.latestNativeRuntime?.vrmSkinnedMeshPrimitiveCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmSkinJointCount:
        diagnostics.validationEvidence.latestNativeRuntime?.vrmSkinJointCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmPositionAccessorCount:
        diagnostics.validationEvidence.latestNativeRuntime?.vrmPositionAccessorCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmVertexCount:
        diagnostics.validationEvidence.latestNativeRuntime?.vrmVertexCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmIndexCount:
        diagnostics.validationEvidence.latestNativeRuntime?.vrmIndexCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmBoundsAccessorCount:
        diagnostics.validationEvidence.latestNativeRuntime?.vrmBoundsAccessorCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmSkinningAttributePrimitiveCount:
        diagnostics.validationEvidence.latestNativeRuntime?.vrmSkinningAttributePrimitiveCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmTrianglePrimitiveCount:
        diagnostics.validationEvidence.latestNativeRuntime?.vrmTrianglePrimitiveCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmUnsupportedPrimitiveModeCount:
        diagnostics.validationEvidence.latestNativeRuntime?.vrmUnsupportedPrimitiveModeCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmNormalAccessorCount:
        diagnostics.validationEvidence.latestNativeRuntime?.vrmNormalAccessorCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmTexcoordAccessorCount:
        diagnostics.validationEvidence.latestNativeRuntime?.vrmTexcoordAccessorCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmMorphTargetCount:
        diagnostics.validationEvidence.latestNativeRuntime?.vrmMorphTargetCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmMaterialCount:
        diagnostics.validationEvidence.latestNativeRuntime?.vrmMaterialCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmTextureCount:
        diagnostics.validationEvidence.latestNativeRuntime?.vrmTextureCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmImageCount:
        diagnostics.validationEvidence.latestNativeRuntime?.vrmImageCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmUnsupportedImageMimeCount:
        diagnostics.validationEvidence.latestNativeRuntime?.vrmUnsupportedImageMimeCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmTransparentMaterialCount:
        diagnostics.validationEvidence.latestNativeRuntime?.vrmTransparentMaterialCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmPoseBoneCount: diagnostics.validationEvidence.latestNativeRuntime?.vrmPoseBoneCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmPoseBoneAppliedCount: diagnostics.validationEvidence.latestNativeRuntime?.vrmPoseBoneAppliedCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmPoseBoneUnsupportedCount: diagnostics.validationEvidence.latestNativeRuntime?.vrmPoseBoneUnsupportedCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmPoseExpressionCount: diagnostics.validationEvidence.latestNativeRuntime?.vrmPoseExpressionCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmPoseExpressionAppliedCount: diagnostics.validationEvidence.latestNativeRuntime?.vrmPoseExpressionAppliedCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmPoseExpressionUnsupportedCount: diagnostics.validationEvidence.latestNativeRuntime?.vrmPoseExpressionUnsupportedCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmRenderedSourceCount: diagnostics.validationEvidence.latestNativeRuntime?.vrmRenderedSourceCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmRenderMissingCount: diagnostics.validationEvidence.latestNativeRuntime?.vrmRenderMissingCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmRenderFailureCount: diagnostics.validationEvidence.latestNativeRuntime?.vrmRenderFailureCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmRenderAttemptCount:
        diagnostics.validationEvidence.latestNativeRuntime?.vrmRenderAttemptCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmRenderSuccessCount:
        diagnostics.validationEvidence.latestNativeRuntime?.vrmRenderSuccessCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmRenderFailureAttemptCount:
        diagnostics.validationEvidence.latestNativeRuntime?.vrmRenderFailureAttemptCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmRenderCoalescedRequestCount:
        diagnostics.validationEvidence.latestNativeRuntime?.vrmRenderCoalescedRequestCount ?? 0,
      validationEvidenceLatestNativeRuntimeVrmLastRenderDurationMs:
        diagnostics.validationEvidence.latestNativeRuntime?.vrmLastRenderDurationMs ?? 0,
      validationEvidenceLatestNativeRuntimeVrmMaxRenderDurationMs:
        diagnostics.validationEvidence.latestNativeRuntime?.vrmMaxRenderDurationMs ?? 0,
      validationEvidenceLatestNativeRuntimeVrmLastRenderFailureCode:
        diagnostics.validationEvidence.latestNativeRuntime?.vrmLastRenderFailureCode ?? "none",
      validationEvidenceFaceTrackingRunCount: diagnostics.validationEvidence.faceTrackingRunCount,
      validationEvidenceFaceTrackingReadyCount: diagnostics.validationEvidence.faceTrackingReadyCount,
      validationEvidenceFaceTrackingWarningCount: diagnostics.validationEvidence.faceTrackingWarningCount,
      validationEvidenceFaceTrackingIosPass: diagnostics.validationEvidence.faceTrackingIosPass,
      validationEvidenceFaceTrackingAndroidPass: diagnostics.validationEvidence.faceTrackingAndroidPass,
      validationEvidenceLatestFaceTrackingStatus: diagnostics.validationEvidence.latestFaceTracking?.status ?? null,
      validationEvidenceLatestFaceTrackingRuntimeStatus: diagnostics.validationEvidence.latestFaceTracking?.runtimeStatus ?? null,
      validationEvidenceLatestFaceTrackingRuntimeAgeMs: diagnostics.validationEvidence.latestFaceTracking?.runtimeAgeMs ?? null,
      validationEvidenceLatestFaceTrackingRuntimeFresh: diagnostics.validationEvidence.latestFaceTracking?.runtimeFresh ?? false,
      validationEvidenceLatestFaceTrackingFaceLandmarkConfidence:
        diagnostics.validationEvidence.latestFaceTracking?.faceLandmarkConfidence ?? 0,
      validationEvidenceLatestFaceTrackingFaceLandmarkReady:
        diagnostics.validationEvidence.latestFaceTracking?.faceLandmarkReady ?? false,
      validationEvidenceLatestFaceTrackingLandmarkMotionScale:
        diagnostics.validationEvidence.latestFaceTracking?.landmarkMotionScale ?? 1,
      validationEvidenceLatestFaceTrackingFaceControlScale:
        diagnostics.validationEvidence.latestFaceTracking?.faceControlScale ?? 0,
      validationEvidenceLatestFaceTrackingPreparedPngTuberCount: diagnostics.validationEvidence.latestFaceTracking?.preparedPngTuberCount ?? 0,
      validationEvidenceLatestFaceTrackingVisibleVrmCount: diagnostics.validationEvidence.latestFaceTracking?.visibleVrmCount ?? 0,
      validationEvidenceLatestFaceTrackingNativeVrmRendererReady:
        diagnostics.validationEvidence.latestFaceTracking?.nativeVrmRendererReady ?? false,
      validationEvidenceLatestFaceTrackingActiveMotionCount: diagnostics.validationEvidence.latestFaceTracking?.activeMotionCount ?? 0,
      validationEvidenceLatestFaceTrackingRigQualityScore: diagnostics.validationEvidence.latestFaceTracking?.rigQualityScore ?? 0,
      validationEvidenceLatestFaceTrackingRigQualityGrade: diagnostics.validationEvidence.latestFaceTracking?.rigQualityGrade ?? null,
      validationEvidenceLatestFaceTrackingRigSemanticSegmentScore:
        diagnostics.validationEvidence.latestFaceTracking?.rigSemanticSegmentScore ?? 0,
      validationEvidenceLatestFaceTrackingRigEyeMouthSegmentScore:
        diagnostics.validationEvidence.latestFaceTracking?.rigEyeMouthSegmentScore ?? 0,
      validationEvidenceLatestFaceTrackingRigHorizontalAnchorScore:
        diagnostics.validationEvidence.latestFaceTracking?.rigHorizontalAnchorScore ?? 0,
      validationEvidenceAudioRunCount: diagnostics.validationEvidence.audioRunCount,
      validationEvidenceAudioReadyCount: diagnostics.validationEvidence.audioReadyCount,
      validationEvidenceAudioWarningCount: diagnostics.validationEvidence.audioWarningCount,
      validationEvidenceAudioIosPass: diagnostics.validationEvidence.audioIosPass,
      validationEvidenceAudioAndroidPass: diagnostics.validationEvidence.audioAndroidPass,
      validationEvidenceLatestAudioStatus: diagnostics.validationEvidence.latestAudio?.status ?? null,
      validationEvidenceLatestAudioPresetId: diagnostics.validationEvidence.latestAudio?.presetId ?? null,
      validationEvidenceLatestAudioMicEffectsSettingsSource:
        diagnostics.validationEvidence.latestAudio?.micEffectsSettingsSource ?? null,
      validationEvidenceLatestAudioMicEffectsSettingsMatchProfile:
        diagnostics.validationEvidence.latestAudio?.micEffectsSettingsMatchProfile ?? false,
      validationEvidenceLatestAudioDuckingEnabled:
        diagnostics.validationEvidence.latestAudio?.duckingEnabled ?? false,
      validationEvidenceLatestAudioDuckingSupported:
        diagnostics.validationEvidence.latestAudio?.duckingSupported ?? false,
      validationEvidenceLatestAudioDuckingActive:
        diagnostics.validationEvidence.latestAudio?.duckingActive ?? false,
      validationEvidenceLatestAudioDuckedFrames:
        diagnostics.validationEvidence.latestAudio?.duckedFrames ?? 0,
      validationEvidenceLatestAudioDuckingCurrentGain:
        diagnostics.validationEvidence.latestAudio?.duckingCurrentGain ?? 1,
      validationEvidenceLatestAudioMaximumDuckingReductionDb:
        diagnostics.validationEvidence.latestAudio?.maximumDuckingReductionDb ?? 0,
      validationEvidenceLatestAudioDuckingBackend:
        diagnostics.validationEvidence.latestAudio?.duckingBackend ?? null,
      validationEvidenceLatestAudioMonitorEnabled: diagnostics.validationEvidence.latestAudio?.monitorEnabled ?? false,
      validationEvidenceLatestAudioMonitorHeadphonesOnly: diagnostics.validationEvidence.latestAudio?.monitorHeadphonesOnly ?? false,
      validationEvidenceLatestAudioMonitorRouteStatus: diagnostics.validationEvidence.latestAudio?.monitorRouteStatus ?? null,
      validationEvidenceLatestAudioOutputRoute: diagnostics.validationEvidence.latestAudio?.outputRoute ?? null,
      validationEvidenceLatestAudioOutputName: diagnostics.validationEvidence.latestAudio?.outputName ?? null,
      validationEvidenceLatestAudioHeadphonesConnected: diagnostics.validationEvidence.latestAudio?.headphonesConnected ?? false,
      validationEvidenceLatestAudioRouteStale: diagnostics.validationEvidence.latestAudio?.routeStale ?? false,
      validationEvidenceLatestAudioNativeMonitorReported: diagnostics.validationEvidence.latestAudio?.nativeMonitorReported ?? false,
      validationEvidenceLatestAudioNativeMonitorRunning: diagnostics.validationEvidence.latestAudio?.nativeMonitorRunning ?? false,
      validationEvidenceLatestAudioNativeMonitorWrittenFrames: diagnostics.validationEvidence.latestAudio?.nativeMonitorWrittenFrames ?? 0,
      validationEvidenceLatestAudioNativeMonitorDroppedFrames: diagnostics.validationEvidence.latestAudio?.nativeMonitorDroppedFrames ?? 0,
      validationEvidenceLatestAudioNativeMonitorWrittenBuffers: diagnostics.validationEvidence.latestAudio?.nativeMonitorWrittenBuffers ?? 0,
      validationEvidenceLatestAudioNativeMonitorDroppedBuffers: diagnostics.validationEvidence.latestAudio?.nativeMonitorDroppedBuffers ?? 0,
      validationEvidenceLatestAudioNativeMonitorRoute: diagnostics.validationEvidence.latestAudio?.nativeMonitorRoute ?? null,
      validationEvidenceLatestAudioNativeMonitorOutputName: diagnostics.validationEvidence.latestAudio?.nativeMonitorOutputName ?? null,
      validationEvidenceLatestAudioNativeMonitorRouteMatchesOutput:
        diagnostics.validationEvidence.latestAudio?.nativeMonitorRouteMatchesOutput ?? false,
      validationEvidenceLatestAudioMonitorLatencyStatus: diagnostics.validationEvidence.latestAudio?.monitorLatencyStatus ?? null,
      validationEvidenceLatestAudioMonitorLatencyMs: diagnostics.validationEvidence.latestAudio?.monitorLatencyMs ?? null,
      validationEvidenceLatestAudioMonitorLatencyBudgetMs: diagnostics.validationEvidence.latestAudio?.monitorLatencyBudgetMs ?? 0,
      validationEvidenceLatestAudioMonitorLatencySource: diagnostics.validationEvidence.latestAudio?.monitorLatencySource || null,
      validationEvidenceLatestAudioBluetoothRoute: diagnostics.validationEvidence.latestAudio?.bluetoothRoute ?? false,
      validationEvidenceLatestAudioBluetoothTuningReviewed: diagnostics.validationEvidence.latestAudio?.bluetoothTuningReviewed ?? false,
      validationEvidenceLatestAudioMonitorTuningNote: diagnostics.validationEvidence.latestAudio?.monitorTuningNote || null,
      validationEvidenceLatestAudioMicExpected: diagnostics.validationEvidence.latestAudio?.micExpected ?? null,
      validationEvidenceLatestAudioMicActivityStatus:
        diagnostics.validationEvidence.latestAudio?.micActivityStatus ?? null,
      validationEvidenceLatestAudioMicActivitySource:
        diagnostics.validationEvidence.latestAudio?.micActivitySource ?? null,
      validationEvidenceLatestAudioMicActivityObservationCount:
        diagnostics.validationEvidence.latestAudio?.micActivityObservationCount ?? 0,
      validationEvidenceLatestAudioMicActivityPeakLevel:
        diagnostics.validationEvidence.latestAudio?.micActivityPeakLevel ?? 0,
      validationEvidenceLatestAudioMicActivityActivePercent:
        diagnostics.validationEvidence.latestAudio?.micActivityActivePercent ?? 0,
      validationEvidenceLatestAudioMicActivitySessionId:
        diagnostics.validationEvidence.latestAudio?.micActivitySessionId ?? null,
      validationEvidenceLatestAudioMicActivityObservedAt:
        diagnostics.validationEvidence.latestAudio?.micActivityObservedAt ?? null,
      validationEvidenceLatestAudioMicActivitySessionStartedAt:
        diagnostics.validationEvidence.latestAudio?.micActivitySessionStartedAt ?? null,
      validationEvidenceLatestAudioMicActivitySessionEndedAt:
        diagnostics.validationEvidence.latestAudio?.micActivitySessionEndedAt ?? null,
      validationEvidenceLatestAudioMicActivityFreshAtEnd:
        diagnostics.validationEvidence.latestAudio?.micActivityFreshAtEnd ?? false,
      validationEvidenceLatestAudioLevelSampleCount: diagnostics.validationEvidence.latestAudio?.levelSampleCount ?? 0,
      validationEvidenceLatestAudioPeakLevel: diagnostics.validationEvidence.latestAudio?.peakLevel ?? 0,
      validationEvidenceLatestAudioClippedLevelCount: diagnostics.validationEvidence.latestAudio?.clippedLevelCount ?? 0,
      validationEvidenceChatReadoutRunCount: diagnostics.validationEvidence.chatReadoutRunCount,
      validationEvidenceChatReadoutReadyCount: diagnostics.validationEvidence.chatReadoutReadyCount,
      validationEvidenceChatReadoutWarningCount: diagnostics.validationEvidence.chatReadoutWarningCount,
      validationEvidenceChatReadoutIosPass: diagnostics.validationEvidence.chatReadoutIosPass,
      validationEvidenceChatReadoutAndroidPass: diagnostics.validationEvidence.chatReadoutAndroidPass,
      validationEvidenceLatestChatReadoutStatus: diagnostics.validationEvidence.latestChatReadout?.status ?? null,
      validationEvidenceLatestChatReadoutConnectionPhase: diagnostics.validationEvidence.latestChatReadout?.connectionPhase ?? null,
      validationEvidenceLatestChatReadoutSpokenMessageCount: diagnostics.validationEvidence.latestChatReadout?.spokenMessageCount ?? 0,
      validationEvidenceLatestChatReadoutSpeechFailureCount: diagnostics.validationEvidence.latestChatReadout?.speechFailureCount ?? 0,
      validationEvidenceQualityAutomationRunCount: diagnostics.validationEvidence.qualityAutomationRunCount,
      validationEvidenceQualityAutomationLiveUpdateCount: diagnostics.validationEvidence.qualityAutomationLiveUpdateCount,
      validationEvidenceQualityAutomationNextTargetCount: diagnostics.validationEvidence.qualityAutomationNextTargetCount,
      validationEvidenceQualityAutomationFailureCount: diagnostics.validationEvidence.qualityAutomationFailureCount,
      validationEvidenceLatestQualityAutomationStatus: diagnostics.validationEvidence.latestQualityAutomation?.status ?? null,
      validationEvidenceLatestQualityAutomationSummary: diagnostics.validationEvidence.latestQualityAutomation?.summary ?? null,
      validationEvidencePlatformPublishingRunCount: diagnostics.validationEvidence.platformPublishingRunCount,
      validationEvidencePlatformPublishingReadyCount: diagnostics.validationEvidence.platformPublishingReadyCount,
      validationEvidencePlatformPublishingFreshCount: diagnostics.validationEvidence.platformPublishingFreshCount,
      validationEvidencePlatformPublishingFreshnessWarningCount: diagnostics.validationEvidence.platformPublishingFreshnessWarningCount,
      validationEvidencePlatformPublishingWarningCount: diagnostics.validationEvidence.platformPublishingWarningCount,
      validationEvidencePlatformPublishingFailureCount: diagnostics.validationEvidence.platformPublishingFailureCount,
      validationEvidencePlatformPublishingIosPass: diagnostics.validationEvidence.platformPublishingIosPass,
      validationEvidencePlatformPublishingAndroidPass: diagnostics.validationEvidence.platformPublishingAndroidPass,
      validationEvidencePlatformIngestRunCount: diagnostics.validationEvidence.platformIngestRunCount,
      validationEvidencePlatformIngestReadyCount: diagnostics.validationEvidence.platformIngestReadyCount,
      validationEvidencePlatformIngestWarningCount: diagnostics.validationEvidence.platformIngestWarningCount,
      validationEvidencePlatformIngestFailureCount: diagnostics.validationEvidence.platformIngestFailureCount,
      validationEvidencePlatformIngestIosPass: diagnostics.validationEvidence.platformIngestIosPass,
      validationEvidencePlatformIngestAndroidPass: diagnostics.validationEvidence.platformIngestAndroidPass,
      validationEvidenceLatestPlatformPublishingStatus: diagnostics.validationEvidence.latestPlatformPublishing?.status ?? null,
      validationEvidenceLatestPlatformPublishingSummary: diagnostics.validationEvidence.latestPlatformPublishing?.summary ?? null,
      validationEvidencePlatformPublishingFreshnessStatus: validationEvidencePlatformPublishingFreshness?.status ?? null,
      validationEvidencePlatformPublishingFreshnessAgeMinutes: validationEvidencePlatformPublishingFreshness?.ageMinutes ?? null,
      validationEvidencePlatformPublishingFreshnessSummary: validationEvidencePlatformPublishingFreshness?.summary ?? null,
      validationEvidencePlatformPublishingFreshnessRecommendation: validationEvidencePlatformPublishingFreshness?.recommendation ?? null,
      validationEvidenceIosPass: diagnostics.validationEvidence.iosPass,
      validationEvidenceAndroidPass: diagnostics.validationEvidence.androidPass,
      validationEvidenceAppBuildMismatch: diagnostics.validationEvidence.appBuildMismatch,
      validationEvidenceConsistentAppBuild: diagnostics.validationEvidence.consistentAppBuild,
      qualityAdvisorAction: diagnostics.qualityAdvisor.action,
      qualityAdvisorSeverity: diagnostics.qualityAdvisor.severity,
      suggestedQualityTarget: diagnostics.qualityAdvisor.suggestedTarget
        ? formatQualityAdvisorTarget(diagnostics.qualityAdvisor.suggestedTarget)
        : null,
      faceTrackingStatus: diagnostics.faceTracking.status,
      faceTrackingRuntimeStatus: diagnostics.faceTracking.runtimeStatus,
      faceTrackingRuntimeAgeMs: diagnostics.faceTracking.runtimeAgeMs,
      faceTrackingRuntimeFresh: diagnostics.faceTracking.runtimeFresh,
      faceTrackingFaceLandmarkConfidence: diagnostics.faceTracking.faceLandmarkConfidence ?? 0,
      faceTrackingFaceLandmarkReady: diagnostics.faceTracking.faceLandmarkReady ?? false,
      faceTrackingLandmarkMotionScale: diagnostics.faceTracking.landmarkMotionScale,
      faceTrackingFaceControlScale: diagnostics.faceTracking.faceControlScale,
      faceTrackingPreparedPngTuberCount: diagnostics.faceTracking.preparedPngTuberCount,
      faceTrackingVisibleVrmCount: diagnostics.faceTracking.visibleVrmCount,
      faceTrackingNativeVrmRendererReady: diagnostics.faceTracking.nativeVrmRendererReady,
      faceTrackingActiveMotionCount: diagnostics.faceTracking.activeMotionCount,
      faceTrackingRigIssueCount: diagnostics.faceTracking.rigIssueCount,
      faceTrackingRigIssueSummary: diagnostics.faceTracking.rigIssueSummary,
      faceTrackingRigQualityScore: diagnostics.faceTracking.rigQualityScore,
      faceTrackingRigQualityGrade: diagnostics.faceTracking.rigQualityGrade,
      faceTrackingRigPartSeparationScore: diagnostics.faceTracking.rigPartSeparationScore ?? 0,
      faceTrackingRigDepthContinuityScore: diagnostics.faceTracking.rigDepthContinuityScore ?? 0,
      faceTrackingRigSemanticSegmentScore: diagnostics.faceTracking.rigSemanticSegmentScore ?? 0,
      faceTrackingRigEyeMouthSegmentScore: diagnostics.faceTracking.rigEyeMouthSegmentScore ?? 0,
      faceTrackingRigHorizontalAnchorScore: diagnostics.faceTracking.rigHorizontalAnchorScore ?? 0,
      faceTrackingRigHighFidelityScore: diagnostics.faceTracking.rigHighFidelityScore ?? 0,
      faceTrackingRigHighFidelityGrade: diagnostics.faceTracking.rigHighFidelityGrade ?? "blocked",
      faceTrackingSummary: diagnostics.faceTracking.summary,
      faceTrackingRecommendation: diagnostics.faceTracking.recommendation,
      textOverlayStatus: diagnostics.textOverlay.status,
      textOverlaySourceCount: diagnostics.textOverlay.sourceCount,
      textOverlayVisibleSourceCount: diagnostics.textOverlay.visibleSourceCount,
      textOverlayManualSourceCount: diagnostics.textOverlay.manualSourceCount,
      textOverlayVisibleManualSourceCount: diagnostics.textOverlay.visibleManualSourceCount,
      textOverlayRuntimeCaptionSourceCount: diagnostics.textOverlay.runtimeCaptionSourceCount,
      textOverlayVisibleRuntimeCaptionSourceCount: diagnostics.textOverlay.visibleRuntimeCaptionSourceCount,
      textOverlayRenderVisibleSourceCount: diagnostics.textOverlay.renderVisibleSourceCount,
      textOverlayActiveTimedManualSourceCount: diagnostics.textOverlay.activeTimedManualSourceCount,
      textOverlayQueuedTimedManualSourceCount: diagnostics.textOverlay.queuedTimedManualSourceCount,
      textOverlayExpiredTimedManualSourceCount: diagnostics.textOverlay.expiredTimedManualSourceCount,
      textOverlayPersistentManualSourceCount: diagnostics.textOverlay.persistentManualSourceCount,
      textOverlayEmptyVisibleManualSourceCount: diagnostics.textOverlay.emptyVisibleManualSourceCount,
      textOverlayTransparentVisibleSourceCount: diagnostics.textOverlay.transparentVisibleSourceCount,
      textOverlaySensitiveContentIssueCount: diagnostics.textOverlay.sensitiveContentIssueCount,
      textOverlayDominantBackdropIssueCount: diagnostics.textOverlay.dominantBackdropIssueCount,
      textOverlayLayoutRiskIssueCount: diagnostics.textOverlay.layoutRiskIssueCount,
      textOverlaySafeAreaIssueCount: diagnostics.textOverlay.safeAreaIssueCount,
      textOverlayAvatarOverlapIssueCount: diagnostics.textOverlay.avatarOverlapIssueCount,
      textOverlayLabelSourceCount: diagnostics.textOverlay.modeCounts.label,
      textOverlaySubtitleSourceCount: diagnostics.textOverlay.modeCounts.subtitle,
      textOverlayTickerSourceCount: diagnostics.textOverlay.modeCounts.ticker,
      textOverlayCaptionSourceCount: diagnostics.textOverlay.modeCounts.caption,
      textOverlaySummary: diagnostics.textOverlay.summary,
      textOverlayRecommendation: diagnostics.textOverlay.recommendation,
      chatOverlayStatus: chatOverlayEvidence.status,
      chatOverlaySourceCount: chatOverlayEvidence.sourceCount,
      chatOverlayVisibleSourceCount: chatOverlayEvidence.visibleSourceCount,
      chatOverlayTransparentVisibleSourceCount: chatOverlayEvidence.transparentVisibleSourceCount,
      chatOverlayUrlRedactionDisabledCount: chatOverlayEvidence.urlRedactionDisabledCount,
      chatOverlayOpaqueBackgroundIssueCount: chatOverlayEvidence.opaqueBackgroundIssueCount,
      chatOverlayLayoutRiskIssueCount: chatOverlayEvidence.layoutRiskIssueCount,
      chatOverlaySafeAreaIssueCount: chatOverlayEvidence.safeAreaIssueCount,
      chatOverlayAvatarOverlapIssueCount: chatOverlayEvidence.avatarOverlapIssueCount,
      chatOverlaySummary: chatOverlayEvidence.summary,
      chatOverlayRecommendation: chatOverlayEvidence.recommendation,
      liveCaptionStatus: diagnostics.liveCaption.status,
      liveCaptionEnabled: diagnostics.liveCaption.enabled,
      liveCaptionRecognitionStatus: diagnostics.liveCaption.recognitionStatus,
      liveCaptionLanguage: diagnostics.liveCaption.language,
      liveCaptionRuntimeSourceCount: diagnostics.liveCaption.runtimeSourceCount,
      liveCaptionVisibleRuntimeSourceCount: diagnostics.liveCaption.visibleRuntimeSourceCount,
      liveCaptionActiveCueCount: diagnostics.liveCaption.activeCueCount,
      liveCaptionFinalCueCount: diagnostics.liveCaption.finalCueCount,
      liveCaptionTranscriptCount: diagnostics.liveCaption.transcriptCount,
      liveCaptionSummary: diagnostics.liveCaption.summary,
      liveCaptionRecommendation: diagnostics.liveCaption.recommendation,
      nativeCompositionStatus: diagnostics.nativeComposition.status,
      nativeCompositionCoverage: diagnostics.nativeComposition.coverage,
      nativeCompositionNativeOverlayCount: diagnostics.nativeComposition.nativeOverlayCount,
      nativeCompositionStillImageOverlayCount: diagnostics.nativeComposition.stillImageOverlayCount,
      nativeCompositionTextOverlayCount: diagnostics.nativeComposition.textOverlayCount,
      nativeCompositionCaptionOverlayCount: diagnostics.nativeComposition.captionOverlayCount,
      nativeCompositionChatOverlayCount: diagnostics.nativeComposition.chatOverlayCount,
      nativeCompositionPreviewOnlySourceCount: diagnostics.nativeComposition.previewOnlySourceCount,
      nativeCompositionAssetIssueCount: diagnostics.nativeComposition.assetIssueCount,
      nativeCompositionFileBackedAssetIssueCount: diagnostics.nativeComposition.fileBackedAssetIssueCount,
      nativeCompositionRequiresCompositor: diagnostics.nativeComposition.requiresNativeCompositor,
      nativeRuntimePlatform: diagnostics.nativeRuntime?.platform ?? null,
      nativeRuntimeStatus: diagnostics.nativeRuntime?.runtimeStatus ?? null,
      nativeRuntimePublisherState: diagnostics.nativeRuntime?.publisher.state ?? null,
      nativeRuntimeEncoderFailureVideoConsecutiveCount:
        diagnostics.nativeRuntime?.publisher.encoderFailurePolicy?.videoConsecutiveFailureCount ?? 0,
      nativeRuntimeEncoderFailureAudioConsecutiveCount:
        diagnostics.nativeRuntime?.publisher.encoderFailurePolicy?.audioConsecutiveFailureCount ?? 0,
      nativeRuntimeEncoderTerminalFailureCount:
        diagnostics.nativeRuntime?.publisher.encoderFailurePolicy?.terminalFailureCount ?? 0,
      nativeRuntimeEncoderTerminalFailureIssued:
        diagnostics.nativeRuntime?.publisher.encoderFailurePolicy?.terminalFailureIssued ?? false,
      nativeRuntimeEncoderLastFailureMedia:
        diagnostics.nativeRuntime?.publisher.encoderFailurePolicy?.lastFailureMedia ?? "",
      nativeRuntimeEncoderLastFailureReason:
        diagnostics.nativeRuntime?.publisher.encoderFailurePolicy?.lastFailureReason ?? "",
      nativeRuntimeContinuityStatus: diagnostics.nativeRuntime?.continuity?.status ?? "unknown",
      nativeRuntimeVideoStallCount: diagnostics.nativeRuntime?.continuity?.videoStallCount ?? 0,
      nativeRuntimeAudioStallCount: diagnostics.nativeRuntime?.continuity?.audioStallCount ?? 0,
      nativeRuntimeMaxVideoStallDurationMs: diagnostics.nativeRuntime?.continuity?.maxVideoStallDurationMs ?? 0,
      nativeRuntimeMaxAudioStallDurationMs: diagnostics.nativeRuntime?.continuity?.maxAudioStallDurationMs ?? 0,
      nativeRuntimeAvSyncStatus: diagnostics.nativeRuntime?.avSync?.status ?? "unknown",
      nativeRuntimeAvSyncSkewMs: diagnostics.nativeRuntime?.avSync?.skewMs ?? 0,
      nativeRuntimeAvSyncMaxAbsSkewMs: diagnostics.nativeRuntime?.avSync?.maxAbsSkewMs ?? 0,
      nativeRuntimeAvSyncSampleCount: diagnostics.nativeRuntime?.avSync?.sampleCount ?? 0,
      nativeRuntimeAvSyncOutOfSyncSampleCount: diagnostics.nativeRuntime?.avSync?.outOfSyncSampleCount ?? 0,
      nativeRuntimeAvSyncIncidentCount: diagnostics.nativeRuntime?.avSync?.outOfSyncIncidentCount ?? 0,
      nativeRuntimeAvSyncCriticalIncidentCount: diagnostics.nativeRuntime?.avSync?.criticalIncidentCount ?? 0,
      nativeRuntimeAvSyncMaxConsecutiveOutOfSyncSamples:
        diagnostics.nativeRuntime?.avSync?.maxConsecutiveOutOfSyncSamples ?? 0,
      nativeRuntimeVideoEncoderBackend: diagnostics.nativeRuntime?.publisher.videoEncoderBackend ?? "none",
      nativeRuntimeAudioEncoderBackend: diagnostics.nativeRuntime?.publisher.audioEncoderBackend ?? "none",
      nativeRuntimeAudioEncoderRecoveryAttemptCount:
        diagnostics.nativeRuntime?.audioProcessing?.encoderRecoveryAttemptCount ?? 0,
      nativeRuntimeAudioEncoderRecoverySuccessCount:
        diagnostics.nativeRuntime?.audioProcessing?.encoderRecoverySuccessCount ?? 0,
      nativeRuntimeAudioEncoderRecoveryFailureCount:
        diagnostics.nativeRuntime?.audioProcessing?.encoderRecoveryFailureCount ?? 0,
      nativeRuntimeAudioEncoderRecoverySuppressedInputBufferCount:
        diagnostics.nativeRuntime?.audioProcessing?.encoderRecoverySuppressedInputBufferCount ?? 0,
      nativeRuntimeAudioEncoderRecoveryDroppedInputFrameCount:
        diagnostics.nativeRuntime?.audioProcessing?.encoderRecoveryDroppedInputFrameCount ?? 0,
      nativeRuntimeAudioEncoderRecoveryDiscardedQueuedFrameCount:
        diagnostics.nativeRuntime?.audioProcessing?.encoderRecoveryDiscardedQueuedFrameCount ?? 0,
      nativeRuntimeAudioEncoderRecoveryConsecutiveFailureCount:
        diagnostics.nativeRuntime?.audioProcessing?.encoderRecoveryConsecutiveFailureCount ?? 0,
      nativeRuntimeAudioEncoderRecoveryPending:
        diagnostics.nativeRuntime?.audioProcessing?.encoderRecoveryPending ?? false,
      nativeRuntimeAudioEncoderRecoveryRetryAfterMs:
        diagnostics.nativeRuntime?.audioProcessing?.encoderRecoveryRetryAfterMs ?? 0,
      nativeRuntimeAudioEncoderRecoveryLastStatus:
        diagnostics.nativeRuntime?.audioProcessing?.encoderRecoveryLastStatus ?? 0,
      nativeRuntimeAudioEncoderRecoveryLastReason:
        diagnostics.nativeRuntime?.audioProcessing?.encoderRecoveryLastReason ?? "",
      nativeRuntimeAudioEncoderRecoveryLastRecoveryAt:
        diagnostics.nativeRuntime?.audioProcessing?.encoderRecoveryLastRecoveryAt ?? 0,
      nativeRuntimeEncoderProbeStatus: diagnostics.nativeRuntime?.encoderProbe?.status ?? "missing",
      nativeRuntimeEncoderProbeActiveEncoderInstancesVerified:
        diagnostics.nativeRuntime?.encoderProbe?.activeEncoderInstancesVerified ?? false,
      nativeRuntimeEncoderProbeVideoEncodedOutputCount:
        diagnostics.nativeRuntime?.encoderProbe?.videoEncodedOutputCount ?? 0,
      nativeRuntimeEncoderProbeAudioEncodedOutputCount:
        diagnostics.nativeRuntime?.encoderProbe?.audioEncodedOutputCount ?? 0,
      nativeRuntimeEncoderProbeVideoBackend: diagnostics.nativeRuntime?.encoderProbe?.videoBackend ?? "none",
      nativeRuntimeEncoderProbeAudioBackend: diagnostics.nativeRuntime?.encoderProbe?.audioBackend ?? "none",
      nativeRuntimeMicCaptureStatus: diagnostics.nativeRuntime?.audioProcessing?.micCaptureStatus ?? "unavailable",
      nativeRuntimeMicCaptureBackend: diagnostics.nativeRuntime?.audioProcessing?.micCaptureBackend ?? "none",
      nativeRuntimeMicCaptureSampleRate: diagnostics.nativeRuntime?.audioProcessing?.micCaptureSampleRate ?? 0,
      nativeRuntimeMicCaptureFallbackFrames:
        diagnostics.nativeRuntime?.audioProcessing?.micCaptureFallbackFrames ?? 0,
      nativeRuntimeMicCaptureLifecycleEventCount:
        diagnostics.nativeRuntime?.audioProcessing?.micCaptureLifecycleEventCount ?? 0,
      nativeRuntimeMicCaptureRouteChangeCount:
        diagnostics.nativeRuntime?.audioProcessing?.micCaptureRouteChangeCount ?? 0,
      nativeRuntimeMicCaptureInterruptionCount:
        diagnostics.nativeRuntime?.audioProcessing?.micCaptureInterruptionCount ?? 0,
      nativeRuntimeMicCaptureRecoveryCount:
        diagnostics.nativeRuntime?.audioProcessing?.micCaptureRecoveryCount ?? 0,
      nativeRuntimeMicCaptureRecoveryFailureCount:
        diagnostics.nativeRuntime?.audioProcessing?.micCaptureRecoveryFailureCount ?? 0,
      nativeRuntimeMicCaptureUnrecoveredEventCount:
        diagnostics.nativeRuntime?.audioProcessing?.micCaptureUnrecoveredEventCount ?? 0,
      nativeRuntimeMicCaptureLastRecoveryReason:
        diagnostics.nativeRuntime?.audioProcessing?.micCaptureLastRecoveryReason ?? "",
      nativeRuntimeMicCaptureLastRecoveryAt:
        diagnostics.nativeRuntime?.audioProcessing?.micCaptureLastRecoveryAt ?? 0,
      nativeRuntimeMicCaptureSuspended: diagnostics.nativeRuntime?.audioProcessing?.micCaptureSuspended ?? false,
      nativeRuntimePlaybackCaptureReady: nativeRuntimePlaybackCapture.ready,
      nativeRuntimePlaybackCaptureStatus: diagnostics.nativeRuntime?.audioProcessing?.playbackCaptureStatus ?? "unavailable",
      nativeRuntimePlaybackCaptureBackend: diagnostics.nativeRuntime?.audioProcessing?.playbackCaptureBackend ?? "none",
      nativeRuntimePlaybackCaptureSampleRate:
        diagnostics.nativeRuntime?.audioProcessing?.playbackCaptureSampleRate ?? 0,
      nativeRuntimePlaybackCapturedFrames: diagnostics.nativeRuntime?.audioProcessing?.playbackCapturedFrames ?? 0,
      nativeRuntimePlaybackDroppedFrames: diagnostics.nativeRuntime?.audioProcessing?.playbackDroppedFrames ?? 0,
      nativeRuntimePlaybackUnderrunFrames: diagnostics.nativeRuntime?.audioProcessing?.playbackUnderrunFrames ?? 0,
      nativeRuntimePlaybackBufferedFrames: diagnostics.nativeRuntime?.audioProcessing?.playbackBufferedFrames ?? 0,
      nativeRuntimePlaybackCaptureDurationSeconds: nativeRuntimePlaybackCapture.durationSeconds,
      nativeRuntimePlaybackCaptureDropRatio: nativeRuntimePlaybackCapture.dropRatio,
      nativeRuntimePlaybackCaptureUnderrunRatio: nativeRuntimePlaybackCapture.underrunRatio,
      nativeRuntimePlaybackCaptureBufferedMs: Number.isFinite(nativeRuntimePlaybackCapture.bufferedMs)
        ? nativeRuntimePlaybackCapture.bufferedMs
        : null,
      nativeRuntimePlaybackCaptureLifecycleEventCount:
        diagnostics.nativeRuntime?.audioProcessing?.playbackCaptureLifecycleEventCount ?? 0,
      nativeRuntimePlaybackCaptureRouteChangeCount:
        diagnostics.nativeRuntime?.audioProcessing?.playbackCaptureRouteChangeCount ?? 0,
      nativeRuntimePlaybackCaptureInterruptionCount:
        diagnostics.nativeRuntime?.audioProcessing?.playbackCaptureInterruptionCount ?? 0,
      nativeRuntimePlaybackCaptureRecoveryCount:
        diagnostics.nativeRuntime?.audioProcessing?.playbackCaptureRecoveryCount ?? 0,
      nativeRuntimePlaybackCaptureRecoveryFailureCount:
        diagnostics.nativeRuntime?.audioProcessing?.playbackCaptureRecoveryFailureCount ?? 0,
      nativeRuntimePlaybackCaptureUnrecoveredEventCount:
        diagnostics.nativeRuntime?.audioProcessing?.playbackCaptureUnrecoveredEventCount ?? 0,
      nativeRuntimePlaybackCaptureLastRecoveryReason:
        diagnostics.nativeRuntime?.audioProcessing?.playbackCaptureLastRecoveryReason ?? "",
      nativeRuntimePlaybackCaptureLastRecoveryAt:
        diagnostics.nativeRuntime?.audioProcessing?.playbackCaptureLastRecoveryAt ?? 0,
      nativeRuntimePlaybackCaptureSuspended:
        diagnostics.nativeRuntime?.audioProcessing?.playbackCaptureSuspended ?? false,
      nativeRuntimeMonitorLifecycleEventCount:
        diagnostics.nativeRuntime?.audioProcessing?.monitorLifecycleEventCount ?? 0,
      nativeRuntimeMonitorRouteChangeCount:
        diagnostics.nativeRuntime?.audioProcessing?.monitorRouteChangeCount ?? 0,
      nativeRuntimeMonitorInterruptionCount:
        diagnostics.nativeRuntime?.audioProcessing?.monitorInterruptionCount ?? 0,
      nativeRuntimeMonitorRecoveryCount:
        diagnostics.nativeRuntime?.audioProcessing?.monitorRecoveryCount ?? 0,
      nativeRuntimeMonitorRecoveryFailureCount:
        diagnostics.nativeRuntime?.audioProcessing?.monitorRecoveryFailureCount ?? 0,
      nativeRuntimeMonitorLastRecoveryReason:
        diagnostics.nativeRuntime?.audioProcessing?.monitorLastRecoveryReason ?? "",
      nativeRuntimeMonitorLastRecoveryAt:
        diagnostics.nativeRuntime?.audioProcessing?.monitorLastRecoveryAt ?? 0,
      nativeRuntimeMonitorSuspended:
        diagnostics.nativeRuntime?.audioProcessing?.monitorSuspended ?? false,
      nativeRuntimeCompositionStatus: diagnostics.nativeRuntime?.composition.status ?? null,
      nativeRuntimeCompositionAppliedCount: diagnostics.nativeRuntime?.composition.appliedCount ?? 0,
      nativeRuntimeCompositionAppliedKinds: diagnostics.nativeRuntime?.composition.appliedKinds ?? [],
      nativeRuntimeCompositionSkippedCount: diagnostics.nativeRuntime?.composition.skippedCount ?? 0,
      nativeRuntimeCompositionSkippedKinds: diagnostics.nativeRuntime?.composition.skippedKinds ?? [],
      nativeRuntimeStillImageAssetCount: diagnostics.nativeRuntime?.composition.stillImageAssetCount ?? 0,
      nativeRuntimeStillImageAssetLoadedCount: diagnostics.nativeRuntime?.composition.stillImageAssetLoadedCount ?? 0,
      nativeRuntimeStillImageAssetMissingCount: diagnostics.nativeRuntime?.composition.stillImageAssetMissingCount ?? 0,
      nativeRuntimeStillImageAssetDecodedCount: diagnostics.nativeRuntime?.composition.stillImageAssetDecodedCount ?? 0,
      nativeRuntimeStillImageAssetDecodedPixelCount: diagnostics.nativeRuntime?.composition.stillImageAssetDecodedPixelCount ?? 0,
      nativeRuntimeStillImageAssetCompositedCount: diagnostics.nativeRuntime?.composition.stillImageAssetCompositedCount ?? 0,
      nativeRuntimeStillImageAssetCompositedPixelCount: diagnostics.nativeRuntime?.composition.stillImageAssetCompositedPixelCount ?? 0,
      nativeRuntimeCompositorBackend: diagnostics.nativeRuntime?.composition.runtimeCompositorBackend ?? "none",
      nativeRuntimeCompositedFrameCount: diagnostics.nativeRuntime?.composition.runtimeCompositedFrameCount ?? 0,
      nativeRuntimeDroppedFrameCount: diagnostics.nativeRuntime?.composition.runtimeDroppedFrameCount ?? 0,
      nativeRuntimeCompositionFailureCount: diagnostics.nativeRuntime?.composition.runtimeCompositionFailureCount ?? 0,
      nativeRuntimeLiveRenderGraphReloadCount: diagnostics.nativeRuntime?.composition.liveRenderGraphReloadCount ?? 0,
      nativeRuntimeLiveRenderGraphRejectedUpdateCount: diagnostics.nativeRuntime?.composition.liveRenderGraphRejectedUpdateCount ?? 0,
      nativeRuntimeStillImageAssetAppGroupCount: diagnostics.nativeRuntime?.composition.stillImageAssetAppGroupCount ?? 0,
      nativeRuntimeStillImageAssetAppGroupLoadedCount: diagnostics.nativeRuntime?.composition.stillImageAssetAppGroupLoadedCount ?? 0,
      nativeRuntimeStillImageAssetAppGroupDecodedCount: diagnostics.nativeRuntime?.composition.stillImageAssetAppGroupDecodedCount ?? 0,
      nativeRuntimeStillImageAssetAppGroupDecodedPixelCount:
        diagnostics.nativeRuntime?.composition.stillImageAssetAppGroupDecodedPixelCount ?? 0,
      nativeRuntimeStillImageAssetAppGroupCompositedCount:
        diagnostics.nativeRuntime?.composition.stillImageAssetAppGroupCompositedCount ?? 0,
      nativeRuntimeStillImageAssetAppGroupCompositedPixelCount:
        diagnostics.nativeRuntime?.composition.stillImageAssetAppGroupCompositedPixelCount ?? 0,
      nativeRuntimeLive2dSourceCount,
      nativeRuntimeLive2dPosePayloadCount: nativeRuntimeComposition?.live2dPosePayloadCount ?? 0,
      nativeRuntimeLive2dActivePoseCount: nativeRuntimeComposition?.live2dActivePoseCount ?? 0,
      // With Live2D sources, an omitted or invalid missing-pose count is unreported rather than an explicit zero.
      nativeRuntimeLive2dMissingPoseCount:
        nativeRuntimeComposition?.live2dMissingPoseCount ??
        ((nativeRuntimeComposition?.live2dSourceCount ?? 0) > 0 ? null : 0),
      nativeRuntimeLive2dRuntimeStatuses: nativeRuntimeComposition?.live2dRuntimeStatuses ?? [],
      nativeRuntimeLive2dRendererStatus:
        nativeRuntimeComposition?.live2dRendererStatus ?? (nativeRuntimeLive2dSourceCount > 0 ? "unavailable" : "not-required"),
      nativeRuntimeLive2dRendererBackend: nativeRuntimeComposition?.live2dRendererBackend ?? "none",
      nativeRuntimeLive2dSdkAvailable: nativeRuntimeComposition?.live2dSdkAvailable === true,
      nativeRuntimeLive2dSdkCoreVersion: nativeRuntimeComposition?.live2dSdkCoreVersion ?? 0,
      nativeRuntimeLive2dSdkFingerprintVerified:
        nativeRuntimeComposition?.live2dSdkFingerprintVerified === true,
      nativeRuntimeLive2dSdkMode: nativeRuntimeComposition?.live2dSdkMode ?? "none",
      nativeRuntimeLive2dSdkReleaseTrustVerified:
        nativeRuntimeComposition?.live2dSdkReleaseTrustVerified === true,
      nativeRuntimeLive2dModelLoadedCount: nativeRuntimeComposition?.live2dModelLoadedCount ?? 0,
      nativeRuntimeLive2dRenderedSourceCount: nativeRuntimeComposition?.live2dRenderedSourceCount ?? 0,
      nativeRuntimeLive2dRenderMissingCount:
        nativeRuntimeComposition?.live2dRenderMissingCount ?? nativeRuntimeLive2dSourceCount,
      nativeRuntimeLive2dRenderFailureCount: nativeRuntimeComposition?.live2dRenderFailureCount ?? null,
      nativeRuntimeLive2dRenderAttemptCount: nativeRuntimeComposition?.live2dRenderAttemptCount ?? 0,
      nativeRuntimeLive2dRenderSuccessCount: nativeRuntimeComposition?.live2dRenderSuccessCount ?? 0,
      nativeRuntimeLive2dRenderedPixelCount: nativeRuntimeComposition?.live2dRenderedPixelCount ?? 0,
      nativeRuntimeLive2dPoseAppliedSourceCount:
        nativeRuntimeComposition?.live2dPoseAppliedSourceCount ?? 0,
      nativeRuntimeVrmSourceCount,
      nativeRuntimeVrmPosePayloadCount: diagnostics.nativeRuntime?.composition.vrmPosePayloadCount ?? 0,
      nativeRuntimeVrmActivePoseCount: diagnostics.nativeRuntime?.composition.vrmActivePoseCount ?? 0,
      nativeRuntimeVrmMissingPoseCount: diagnostics.nativeRuntime?.composition.vrmMissingPoseCount ?? 0,
      nativeRuntimeVrmRendererStatus,
      nativeRuntimeVrmRendererBackend: diagnostics.nativeRuntime?.composition.vrmRendererBackend ?? "none",
      nativeRuntimeVrmModelLoadedCount: diagnostics.nativeRuntime?.composition.vrmModelLoadedCount ?? 0,
      nativeRuntimeVrmModelVersions: diagnostics.nativeRuntime?.composition.vrmModelVersions ?? [],
      nativeRuntimeVrmHumanoidBoneCount: diagnostics.nativeRuntime?.composition.vrmHumanoidBoneCount ?? 0,
      nativeRuntimeVrmExpressionCount: diagnostics.nativeRuntime?.composition.vrmExpressionCount ?? 0,
      nativeRuntimeVrmMeshPrimitiveCount: diagnostics.nativeRuntime?.composition.vrmMeshPrimitiveCount ?? 0,
      nativeRuntimeVrmSkinnedMeshPrimitiveCount: diagnostics.nativeRuntime?.composition.vrmSkinnedMeshPrimitiveCount ?? 0,
      nativeRuntimeVrmSkinJointCount: diagnostics.nativeRuntime?.composition.vrmSkinJointCount ?? 0,
      nativeRuntimeVrmPositionAccessorCount: diagnostics.nativeRuntime?.composition.vrmPositionAccessorCount ?? 0,
      nativeRuntimeVrmVertexCount: diagnostics.nativeRuntime?.composition.vrmVertexCount ?? 0,
      nativeRuntimeVrmIndexCount: diagnostics.nativeRuntime?.composition.vrmIndexCount ?? 0,
      nativeRuntimeVrmBoundsAccessorCount: diagnostics.nativeRuntime?.composition.vrmBoundsAccessorCount ?? 0,
      nativeRuntimeVrmSkinningAttributePrimitiveCount:
        diagnostics.nativeRuntime?.composition.vrmSkinningAttributePrimitiveCount ?? 0,
      nativeRuntimeVrmTrianglePrimitiveCount: diagnostics.nativeRuntime?.composition.vrmTrianglePrimitiveCount ?? 0,
      nativeRuntimeVrmUnsupportedPrimitiveModeCount:
        diagnostics.nativeRuntime?.composition.vrmUnsupportedPrimitiveModeCount ?? 0,
      nativeRuntimeVrmNormalAccessorCount: diagnostics.nativeRuntime?.composition.vrmNormalAccessorCount ?? 0,
      nativeRuntimeVrmTexcoordAccessorCount: diagnostics.nativeRuntime?.composition.vrmTexcoordAccessorCount ?? 0,
      nativeRuntimeVrmMorphTargetCount: diagnostics.nativeRuntime?.composition.vrmMorphTargetCount ?? 0,
      nativeRuntimeVrmMaterialCount: diagnostics.nativeRuntime?.composition.vrmMaterialCount ?? 0,
      nativeRuntimeVrmTextureCount: diagnostics.nativeRuntime?.composition.vrmTextureCount ?? 0,
      nativeRuntimeVrmImageCount: diagnostics.nativeRuntime?.composition.vrmImageCount ?? 0,
      nativeRuntimeVrmUnsupportedImageMimeCount: diagnostics.nativeRuntime?.composition.vrmUnsupportedImageMimeCount ?? 0,
      nativeRuntimeVrmTransparentMaterialCount: diagnostics.nativeRuntime?.composition.vrmTransparentMaterialCount ?? 0,
      nativeRuntimeVrmPoseBoneCount: diagnostics.nativeRuntime?.composition.vrmPoseBoneCount ?? 0,
      nativeRuntimeVrmPoseBoneAppliedCount: diagnostics.nativeRuntime?.composition.vrmPoseBoneAppliedCount ?? 0,
      nativeRuntimeVrmPoseBoneUnsupportedCount: diagnostics.nativeRuntime?.composition.vrmPoseBoneUnsupportedCount ?? 0,
      nativeRuntimeVrmPoseExpressionCount: diagnostics.nativeRuntime?.composition.vrmPoseExpressionCount ?? 0,
      nativeRuntimeVrmPoseExpressionAppliedCount: diagnostics.nativeRuntime?.composition.vrmPoseExpressionAppliedCount ?? 0,
      nativeRuntimeVrmPoseExpressionUnsupportedCount: diagnostics.nativeRuntime?.composition.vrmPoseExpressionUnsupportedCount ?? 0,
      nativeRuntimeVrmRenderedSourceCount,
      nativeRuntimeVrmRenderMissingCount: nativeRuntimeVrmRenderMissingCount,
      nativeRuntimeVrmRenderFailureCount: diagnostics.nativeRuntime?.composition.vrmRenderFailureCount ?? 0,
      nativeRuntimeVrmRenderAttemptCount: diagnostics.nativeRuntime?.composition.vrmRenderAttemptCount ?? 0,
      nativeRuntimeVrmRenderSuccessCount: diagnostics.nativeRuntime?.composition.vrmRenderSuccessCount ?? 0,
      nativeRuntimeVrmRenderFailureAttemptCount:
        diagnostics.nativeRuntime?.composition.vrmRenderFailureAttemptCount ?? 0,
      nativeRuntimeVrmRenderCoalescedRequestCount:
        diagnostics.nativeRuntime?.composition.vrmRenderCoalescedRequestCount ?? 0,
      nativeRuntimeVrmLastRenderDurationMs: diagnostics.nativeRuntime?.composition.vrmLastRenderDurationMs ?? 0,
      nativeRuntimeVrmMaxRenderDurationMs: diagnostics.nativeRuntime?.composition.vrmMaxRenderDurationMs ?? 0,
      nativeRuntimeVrmLastRenderFailureCode:
        diagnostics.nativeRuntime?.composition.vrmLastRenderFailureCode ?? "none",
      nativeRuntimeStale: diagnostics.nativeRuntime?.stale ?? false,
      nativeRuntimeCongested: diagnostics.nativeRuntime?.publisher.congested ?? false,
      nativeRuntimeQueuedItems: diagnostics.nativeRuntime?.publisher.itemsInCache ?? 0,
      nativeRuntimeCacheSize: diagnostics.nativeRuntime?.publisher.cacheSize ?? 0,
      platformPublishingFreshnessStatus: platformPublishingFreshness.status,
      platformPublishingFreshnessCheckedAt: platformPublishingFreshness.checkedAt,
      platformPublishingFreshnessAgeMinutes: platformPublishingFreshness.ageMinutes,
      platformPublishingFreshnessSummary: platformPublishingFreshness.summary,
      platformPublishingFreshnessRecommendation: platformPublishingFreshness.recommendation,
      sourceCount: scene.sources.length,
      visibleSourceCount,
      sceneFingerprint
    },
    target: diagnostics.target,
    quality: diagnostics.quality,
    preflight,
    publicLaunchChecklist,
    diagnostics,
    scene: {
      id: scene.id,
      name: scene.name,
      fingerprint: sceneFingerprint,
      sourceTopologyFingerprint: createSceneSourceTopologyFingerprint(sourceSummaries),
      canvas: scene.canvas,
      sourceCounts,
      visibleSourceCount,
      lockedSourceCount,
      emptyImageSourceCount: scene.sources.filter((source) => source.kind === "image" && !source.uri.trim()).length,
      live2dSourceCount: sourceCounts.live2d,
      sources: sourceSummaries
    },
    profile: {
      androidPublisherMode: profile.androidPublisherMode,
      destination: {
        platform: profile.destination.platform,
        presetId: profile.destination.presetId,
        presetName: getDestinationPreset(profile.destination.presetId)?.name ?? profile.destination.name,
        protocol: profile.destination.protocol,
        host: diagnostics.target.host,
        application: diagnostics.target.application,
        publishUrlPreview: diagnostics.target.publishUrlPreview,
        streamKeyPreview: diagnostics.target.streamKeyPreview
      },
      micEffects: { ...profile.micEffects },
      broadcastMixer: {
        mic: { ...profile.broadcastMixer.mic },
        appAudio: { ...profile.broadcastMixer.appAudio },
        chatReadout: { ...profile.broadcastMixer.chatReadout }
      },
      faceTracking: { ...profile.faceTracking },
      platformChat: {
        enabled: profile.platformChat.enabled,
        platform: profile.platformChat.platform,
        hasYouTubeLiveChatId: Boolean(profile.platformChat.youtubeLiveChatId.trim()),
        hasTwitchChannel: Boolean(profile.platformChat.twitchChannel.trim())
      },
      platformPublishing: {
        titleLength: profile.platformPublishing.title.length,
        descriptionLength: profile.platformPublishing.description.length,
        privacyStatus: profile.platformPublishing.privacyStatus,
        scheduledStartMinutesFromNow: profile.platformPublishing.scheduledStartMinutesFromNow,
        madeForKids: profile.platformPublishing.madeForKids,
        enableAutoStart: profile.platformPublishing.enableAutoStart,
        enableAutoStop: profile.platformPublishing.enableAutoStop,
        hasYouTubeStreamId: Boolean(profile.platformPublishing.youtubeStreamId.trim()),
        hasYouTubeBroadcastId: Boolean(profile.platformPublishing.youtubeBroadcastId.trim()),
        youtubeBroadcastBoundStreamId: profile.platformPublishing.youtubeBroadcastBoundStreamId,
        youtubeBroadcastStatus: profile.platformPublishing.youtubeBroadcastStatus,
        youtubeBroadcastPrivacyStatus: profile.platformPublishing.youtubeBroadcastPrivacyStatus,
        youtubeStreamStatus: profile.platformPublishing.youtubeStreamStatus,
        youtubeStreamHealthStatus: profile.platformPublishing.youtubeStreamHealthStatus,
        youtubeStreamHealthIssueCount: profile.platformPublishing.youtubeStreamHealthIssues.length,
        youtubeStatusCheckedAt: profile.platformPublishing.youtubeStatusCheckedAt,
        twitchCategory: profile.platformPublishing.twitchCategory,
        twitchCategoryId: profile.platformPublishing.twitchCategoryId,
        twitchLanguage: profile.platformPublishing.twitchLanguage,
        twitchChannelTitle: profile.platformPublishing.twitchChannelTitle,
        twitchChannelCategory: profile.platformPublishing.twitchChannelCategory,
        twitchChannelCategoryId: profile.platformPublishing.twitchChannelCategoryId,
        twitchChannelLanguage: profile.platformPublishing.twitchChannelLanguage,
        twitchLiveStatus: profile.platformPublishing.twitchLiveStatus,
        twitchViewerCount: profile.platformPublishing.twitchViewerCount,
        twitchStatusCheckedAt: profile.platformPublishing.twitchStatusCheckedAt
      }
    }
  };
};

export const serializeSupportBundle = (bundle: SupportBundle, options: SupportBundleExportOptions = {}): string => {
  const restored = restoreSupportBundleExportFields(
    redactSecretsFromPersistedValue(bundle, options.secrets ?? []),
    bundle,
    options.secrets ?? []
  );
  // Live2D telemetry reaches the bundle through the live composition, session summaries, validation runs and manifests.
  return JSON.stringify(
    sanitizeLive2DExportTree({
      ...restored,
      diagnostics: {
        ...restored.diagnostics,
        nativeRuntime: sanitizeNativeRuntimeLive2DForExport(restored.diagnostics.nativeRuntime)
      }
    }),
    null,
    2
  );
};

export const formatSupportBundle = (unsafeBundle: SupportBundle, options: SupportBundleExportOptions = {}): string => {
  // Validation runs and the manifest carry Live2D telemetry into the text; the live composition is bounded per field.
  const bundle = sanitizeLive2DExportTree(unsafeBundle);
  const formatted = [
    "MobileLiveCaster Support Bundle",
    `Generated: ${bundle.generatedAt}`,
    `Status: ${bundle.summary.status}`,
    `Preflight: ${bundle.summary.preflightStatus} (${bundle.summary.launchBlockCount} blocks, ${bundle.summary.launchWarningCount} warnings)`,
    `Public launch: ${bundle.summary.publicLaunchStatus} / can start ${bundle.summary.publicLaunchCanStart ? "yes" : "no"} / lock ${bundle.summary.publicLaunchStartLockApplies ? "on" : "off"} blocked ${bundle.summary.publicLaunchStartLockBlocked ? "yes" : "no"}`,
    `Diagnostics: ${bundle.summary.diagnosticStatus} (${bundle.summary.diagnosticCheckCount} checks)`,
    "",
    "Target",
    `- Platform: ${bundle.target.platform}`,
    `- Preset: ${bundle.target.presetName}`,
    `- Protocol: ${bundle.target.protocol}`,
    `- Endpoint: ${bundle.target.host}/${bundle.target.application}`,
    `- Publish URL: ${bundle.target.publishUrlPreview}`,
    "",
    "Scene",
    `- Scene fingerprint: ${bundle.scene.fingerprint}`,
    `- Canvas: ${bundle.scene.canvas.width}x${bundle.scene.canvas.height} / ${bundle.scene.canvas.fps}fps`,
    `- Sources: ${bundle.summary.sourceCount} total / ${bundle.summary.visibleSourceCount} visible / ${bundle.scene.lockedSourceCount} locked`,
    `- Source counts: ${formatSourceCounts(bundle.scene.sourceCounts)}`,
    "",
    "Launch Preflight",
    `- Summary: ${bundle.preflight.summary}`,
    `- Action: ${bundle.preflight.primaryAction}`,
    ...(bundle.preflight.issues.length === 0
      ? ["- No launch preflight issues."]
      : bundle.preflight.issues.map(
          (issue) => `- [${issue.severity.toUpperCase()}] ${issue.label}: ${issue.message} Recommendation: ${issue.recommendation}`
        )),
    "",
    "Public Launch Checklist",
    `- Status: ${bundle.publicLaunchChecklist.status}`,
    `- Can start: ${bundle.publicLaunchChecklist.canStart ? "yes" : "no"}`,
    `- Start lock: ${bundle.publicLaunchChecklist.startLock.applies ? "on" : "off"} / blocked ${bundle.publicLaunchChecklist.startLock.blocked ? "yes" : "no"}`,
    `- Confirmation events: ${bundle.summary.publicLaunchConfirmationEventCount} / last ${bundle.summary.publicLaunchLastConfirmationStatus}${bundle.summary.publicLaunchLastConfirmationAt ? ` at ${bundle.summary.publicLaunchLastConfirmationAt}` : ""}`,
    `- Last confirmation evidence: ${bundle.summary.publicLaunchLastConfirmationMessage || "-"}`,
    `- Lock summary: ${bundle.publicLaunchChecklist.startLock.summary}`,
    `- Lock action: ${bundle.publicLaunchChecklist.startLock.action}`,
    `- Counts: ${bundle.publicLaunchChecklist.passCount} pass / ${bundle.publicLaunchChecklist.warningCount} warn / ${bundle.publicLaunchChecklist.failCount} fail`,
    `- Summary: ${bundle.publicLaunchChecklist.summary}`,
    `- Action: ${bundle.publicLaunchChecklist.primaryAction}`,
    ...bundle.publicLaunchChecklist.items.map(
      (item) => `- [${item.status.toUpperCase()}] ${item.label}: ${item.detail} Action: ${item.action}`
    ),
    "",
    "Session",
    `- Events: ${bundle.summary.sessionEventCount}`,
    `- Completed summaries: ${bundle.summary.completedSessionCount}`,
    `- History stability: ${bundle.summary.sessionHistoryStability}`,
    `- Clean rate: ${bundle.summary.sessionCleanRate}%`,
    `- Session incidents: ${bundle.diagnostics.session.historySummary.totalWarningEvents} warn / ${bundle.diagnostics.session.historySummary.totalFailureEvents} fail / ${bundle.diagnostics.session.historySummary.totalRecoveryEvents} recovery`,
    `- Platform API history: ${bundle.summary.sessionPlatformApiEventCount} events / ${bundle.summary.sessionPlatformApiFailureCount} failed`,
    `- Chat readout history: ${bundle.summary.sessionChatEventCount} events / ${bundle.summary.sessionChatReconnectEventCount} reconnects / ${bundle.summary.sessionChatReconnectFailureCount} exhausted`,
    `- Chat speech history: ${bundle.summary.sessionChatSpeechSpokenCount} spoken / ${bundle.summary.sessionChatSpeechFailureCount} failed`,
    `- Quality automation history: ${bundle.summary.sessionQualityEventCount} events / ${bundle.summary.sessionQualityLiveUpdateCount} live updates / ${bundle.summary.sessionQualityNextTargetCount} next-start targets / ${bundle.summary.sessionQualityUpdateFailureCount} failed`,
    `- History summary: ${bundle.diagnostics.session.historySummary.summary}`,
    `- History recommendation: ${bundle.diagnostics.session.historySummary.recommendation}`,
    `- Last outcome: ${bundle.summary.lastSessionOutcome ?? "-"}`,
    `- Last incidents: ${bundle.diagnostics.session.lastSummary?.warningCount ?? 0} warn / ${bundle.diagnostics.session.lastSummary?.failureCount ?? 0} fail / ${bundle.diagnostics.session.lastSummary?.recoveryEventCount ?? 0} recovery / ${bundle.diagnostics.session.lastSummary?.operationFailureCount ?? 0} operation failed`,
    `- Last platform API: ${bundle.summary.lastSessionPlatformApiEventCount} events / ${bundle.summary.lastSessionPlatformApiFailureCount} failed`,
    `- Last chat readout: ${bundle.summary.lastSessionChatEventCount} events / ${bundle.summary.lastSessionChatReconnectEventCount} reconnects / ${bundle.summary.lastSessionChatReconnectFailureCount} exhausted`,
    `- Last chat speech: ${bundle.summary.lastSessionChatSpeechSpokenCount} spoken / ${bundle.summary.lastSessionChatSpeechFailureCount} failed`,
    `- Last quality automation: ${bundle.summary.lastSessionQualityEventCount} events / ${bundle.summary.lastSessionQualityLiveUpdateCount} live updates / ${bundle.summary.lastSessionQualityNextTargetCount} next-start targets / ${bundle.summary.lastSessionQualityUpdateFailureCount} failed`,
    `- Last audio meter: ${bundle.summary.lastSessionAudioLevelSampleCount} samples / peak ${Math.round(bundle.summary.lastSessionAudioPeakLevel * 100)}% / active ${bundle.summary.lastSessionAudioActivePercent}% / clipped ${bundle.summary.lastSessionAudioClippedSampleCount}`,
    `- Last summary: ${bundle.diagnostics.session.lastSummary?.summary ?? "-"}`,
    `- Last native runtime: ${bundle.summary.lastSessionNativeRuntimeStatus ?? "-"} / ${bundle.summary.lastSessionNativeRuntimePlatform ?? "-"} / encoders ${bundle.summary.lastSessionNativeRuntimeVideoEncoderBackend}/${bundle.summary.lastSessionNativeRuntimeAudioEncoderBackend} / MediaCodec probe ${bundle.summary.lastSessionNativeRuntimeEncoderProbeStatus} ${bundle.summary.lastSessionNativeRuntimeEncoderProbeVideoBackend}/${bundle.summary.lastSessionNativeRuntimeEncoderProbeAudioBackend} / overlays applied ${bundle.summary.lastSessionNativeRuntimeCompositionAppliedCount}${formatKinds(bundle.summary.lastSessionNativeRuntimeCompositionAppliedKinds)} skipped ${bundle.summary.lastSessionNativeRuntimeCompositionSkippedCount}${formatKinds(bundle.summary.lastSessionNativeRuntimeCompositionSkippedKinds)} / assets ${bundle.summary.lastSessionNativeRuntimeStillImageAssetLoadedCount}/${bundle.summary.lastSessionNativeRuntimeStillImageAssetCount} loaded / ${bundle.summary.lastSessionNativeRuntimeStillImageAssetDecodedCount} decoded / decoded pixels ${bundle.summary.lastSessionNativeRuntimeStillImageAssetDecodedPixelCount} / ${bundle.summary.lastSessionNativeRuntimeStillImageAssetCompositedCount} composited / composited pixels ${bundle.summary.lastSessionNativeRuntimeStillImageAssetCompositedPixelCount} / runtime ${bundle.summary.lastSessionNativeRuntimeCompositorBackend} ${bundle.summary.lastSessionNativeRuntimeCompositedFrameCount} frames ${bundle.summary.lastSessionNativeRuntimeDroppedFrameCount} dropped ${bundle.summary.lastSessionNativeRuntimeCompositionFailureCount} failures live reloads ${bundle.summary.lastSessionNativeRuntimeLiveRenderGraphReloadCount} rejected ${bundle.summary.lastSessionNativeRuntimeLiveRenderGraphRejectedUpdateCount} / app-group ${bundle.summary.lastSessionNativeRuntimeStillImageAssetAppGroupLoadedCount}/${bundle.summary.lastSessionNativeRuntimeStillImageAssetAppGroupCount} loaded / ${bundle.summary.lastSessionNativeRuntimeStillImageAssetAppGroupDecodedCount} decoded / decoded pixels ${bundle.summary.lastSessionNativeRuntimeStillImageAssetAppGroupDecodedPixelCount} / ${bundle.summary.lastSessionNativeRuntimeStillImageAssetAppGroupCompositedCount} composited / composited pixels ${bundle.summary.lastSessionNativeRuntimeStillImageAssetAppGroupCompositedPixelCount} / ${bundle.summary.lastSessionNativeRuntimeStillImageAssetMissingCount} missing / live2d ${bundle.summary.lastSessionNativeRuntimeLive2dActivePoseCount}/${bundle.summary.lastSessionNativeRuntimeLive2dSourceCount} active payloads ${bundle.summary.lastSessionNativeRuntimeLive2dPosePayloadCount} missing ${bundle.summary.lastSessionNativeRuntimeLive2dMissingPoseCount ?? "unreported"} / vrm ${bundle.summary.lastSessionNativeRuntimeVrmActivePoseCount}/${bundle.summary.lastSessionNativeRuntimeVrmSourceCount} active payloads ${bundle.summary.lastSessionNativeRuntimeVrmPosePayloadCount} missing ${bundle.summary.lastSessionNativeRuntimeVrmMissingPoseCount} / renderer ${bundle.summary.lastSessionNativeRuntimeVrmRendererStatus} ${bundle.summary.lastSessionNativeRuntimeVrmRendererBackend} rendered ${bundle.summary.lastSessionNativeRuntimeVrmRenderedSourceCount}/${bundle.summary.lastSessionNativeRuntimeVrmSourceCount} models ${bundle.summary.lastSessionNativeRuntimeVrmModelLoadedCount} versions ${bundle.summary.lastSessionNativeRuntimeVrmModelVersions.join("/") || "-"} bones ${bundle.summary.lastSessionNativeRuntimeVrmHumanoidBoneCount} expressions ${bundle.summary.lastSessionNativeRuntimeVrmExpressionCount} mesh primitives ${bundle.summary.lastSessionNativeRuntimeVrmMeshPrimitiveCount} triangles ${bundle.summary.lastSessionNativeRuntimeVrmTrianglePrimitiveCount} unsupported modes ${bundle.summary.lastSessionNativeRuntimeVrmUnsupportedPrimitiveModeCount} skinned ${bundle.summary.lastSessionNativeRuntimeVrmSkinnedMeshPrimitiveCount} skin joints ${bundle.summary.lastSessionNativeRuntimeVrmSkinJointCount} position accessors ${bundle.summary.lastSessionNativeRuntimeVrmPositionAccessorCount} normals ${bundle.summary.lastSessionNativeRuntimeVrmNormalAccessorCount} uvs ${bundle.summary.lastSessionNativeRuntimeVrmTexcoordAccessorCount} vertices ${bundle.summary.lastSessionNativeRuntimeVrmVertexCount} indices ${bundle.summary.lastSessionNativeRuntimeVrmIndexCount} bounds ${bundle.summary.lastSessionNativeRuntimeVrmBoundsAccessorCount} skin attrs ${bundle.summary.lastSessionNativeRuntimeVrmSkinningAttributePrimitiveCount} morphs ${bundle.summary.lastSessionNativeRuntimeVrmMorphTargetCount} materials ${bundle.summary.lastSessionNativeRuntimeVrmMaterialCount} transparent materials ${bundle.summary.lastSessionNativeRuntimeVrmTransparentMaterialCount} textures ${bundle.summary.lastSessionNativeRuntimeVrmTextureCount} images ${bundle.summary.lastSessionNativeRuntimeVrmImageCount} unsupported image mimes ${bundle.summary.lastSessionNativeRuntimeVrmUnsupportedImageMimeCount} pose bones ${bundle.summary.lastSessionNativeRuntimeVrmPoseBoneAppliedCount}/${bundle.summary.lastSessionNativeRuntimeVrmPoseBoneCount} unsupported ${bundle.summary.lastSessionNativeRuntimeVrmPoseBoneUnsupportedCount} pose expressions ${bundle.summary.lastSessionNativeRuntimeVrmPoseExpressionAppliedCount}/${bundle.summary.lastSessionNativeRuntimeVrmPoseExpressionCount} unsupported ${bundle.summary.lastSessionNativeRuntimeVrmPoseExpressionUnsupportedCount} missing ${bundle.summary.lastSessionNativeRuntimeVrmRenderMissingCount} failed ${bundle.summary.lastSessionNativeRuntimeVrmRenderFailureCount} / ${formatVrmRenderTelemetry(bundle.summary.lastSessionNativeRuntimeVrmRenderAttemptCount, bundle.summary.lastSessionNativeRuntimeVrmRenderSuccessCount, bundle.summary.lastSessionNativeRuntimeVrmRenderFailureAttemptCount, bundle.summary.lastSessionNativeRuntimeVrmRenderCoalescedRequestCount, bundle.summary.lastSessionNativeRuntimeVrmLastRenderDurationMs, bundle.summary.lastSessionNativeRuntimeVrmMaxRenderDurationMs, bundle.summary.lastSessionNativeRuntimeVrmLastRenderFailureCode)} / congested ${bundle.summary.lastSessionNativeRuntimeCongested ? "yes" : "no"} / queue ${bundle.summary.lastSessionNativeRuntimeQueuedItems}/${bundle.summary.lastSessionNativeRuntimeCacheSize}`,
    `- Last completed session network: ${formatSupportNetworkEvidence(toSupportNetworkEvidence(bundle.diagnostics.session.lastSummary?.nativeRuntime?.network))}`,
    `- Last mic capture recovery: ${bundle.summary.lastSessionNativeRuntimeMicCaptureStatus} ${bundle.summary.lastSessionNativeRuntimeMicCaptureBackend} / ${bundle.summary.lastSessionNativeRuntimeMicCaptureSampleRate} Hz / fallback ${bundle.summary.lastSessionNativeRuntimeMicCaptureFallbackFrames} frames / events ${bundle.summary.lastSessionNativeRuntimeMicCaptureLifecycleEventCount} / routes ${bundle.summary.lastSessionNativeRuntimeMicCaptureRouteChangeCount} / interruptions ${bundle.summary.lastSessionNativeRuntimeMicCaptureInterruptionCount} / recovered ${bundle.summary.lastSessionNativeRuntimeMicCaptureRecoveryCount} / failed ${bundle.summary.lastSessionNativeRuntimeMicCaptureRecoveryFailureCount} / unrecovered ${bundle.summary.lastSessionNativeRuntimeMicCaptureUnrecoveredEventCount} / suspended ${bundle.summary.lastSessionNativeRuntimeMicCaptureSuspended ? "yes" : "no"} / last ${bundle.summary.lastSessionNativeRuntimeMicCaptureLastRecoveryReason || "-"} at ${bundle.summary.lastSessionNativeRuntimeMicCaptureLastRecoveryAt || "-"}`,
    `- Last playback capture recovery: ${bundle.summary.lastSessionNativeRuntimePlaybackCaptureStatus} ${bundle.summary.lastSessionNativeRuntimePlaybackCaptureBackend} / ${bundle.summary.lastSessionNativeRuntimePlaybackCaptureSampleRate} Hz / events ${bundle.summary.lastSessionNativeRuntimePlaybackCaptureLifecycleEventCount} / routes ${bundle.summary.lastSessionNativeRuntimePlaybackCaptureRouteChangeCount} / interruptions ${bundle.summary.lastSessionNativeRuntimePlaybackCaptureInterruptionCount} / recovered ${bundle.summary.lastSessionNativeRuntimePlaybackCaptureRecoveryCount} / failed ${bundle.summary.lastSessionNativeRuntimePlaybackCaptureRecoveryFailureCount} / unrecovered ${bundle.summary.lastSessionNativeRuntimePlaybackCaptureUnrecoveredEventCount} / suspended ${bundle.summary.lastSessionNativeRuntimePlaybackCaptureSuspended ? "yes" : "no"} / last ${bundle.summary.lastSessionNativeRuntimePlaybackCaptureLastRecoveryReason || "-"} at ${bundle.summary.lastSessionNativeRuntimePlaybackCaptureLastRecoveryAt || "-"}`,
    `- Last recommendation: ${bundle.diagnostics.session.lastSummary?.recommendation ?? "-"}`,
    `- Health history: ${bundle.diagnostics.history.summary}`,
    `- Quality incidents: ${bundle.diagnostics.qualityIncidents.summary}`,
    ...bundle.diagnostics.qualityIncidents.incidents.map(
      (incident) =>
        `- [${incident.severity.toUpperCase()}] ${incident.label}: ${incident.message} Recommendation: ${incident.recommendation}`
    ),
    `- Quality advisor: ${bundle.summary.qualityAdvisorAction} / ${bundle.summary.qualityAdvisorSeverity}`,
    `- Suggested quality: ${bundle.summary.suggestedQualityTarget ?? "-"}`,
    `- Face tracking: ${bundle.summary.faceTrackingStatus} / runtime ${bundle.summary.faceTrackingRuntimeStatus} / age ${bundle.summary.faceTrackingRuntimeAgeMs === null ? "-" : `${bundle.summary.faceTrackingRuntimeAgeMs} ms`} / fresh ${bundle.summary.faceTrackingRuntimeFresh ? "yes" : "no"} / landmarks ${Math.round(bundle.summary.faceTrackingFaceLandmarkConfidence * 100)}% ${bundle.summary.faceTrackingFaceLandmarkReady ? "ready" : "not-ready"} / attenuation motion ${Math.round(bundle.summary.faceTrackingLandmarkMotionScale * 100)}% controls ${Math.round(bundle.summary.faceTrackingFaceControlScale * 100)}% / prepared PNGTuber ${bundle.summary.faceTrackingPreparedPngTuberCount} / VRM ${bundle.summary.faceTrackingVisibleVrmCount} renderer ${bundle.summary.faceTrackingNativeVrmRendererReady ? "ready" : "not-ready"} / moving ${bundle.summary.faceTrackingActiveMotionCount} / rig quality ${bundle.summary.faceTrackingRigQualityScore}/100 ${bundle.summary.faceTrackingRigQualityGrade} / rig high fidelity ${bundle.summary.faceTrackingRigHighFidelityScore}/100 ${bundle.summary.faceTrackingRigHighFidelityGrade} / parts ${bundle.summary.faceTrackingRigPartSeparationScore}/100 / depth ${bundle.summary.faceTrackingRigDepthContinuityScore}/100 / semantic ${bundle.summary.faceTrackingRigSemanticSegmentScore}/100 / eye-mouth ${bundle.summary.faceTrackingRigEyeMouthSegmentScore}/100 / anchors ${bundle.summary.faceTrackingRigHorizontalAnchorScore}/100 / rig issues ${bundle.summary.faceTrackingRigIssueCount}`,
    `- Face tracking rig: ${bundle.summary.faceTrackingRigIssueSummary}`,
    `- Face tracking recommendation: ${bundle.summary.faceTrackingRecommendation}`,
    `- Text overlays: ${bundle.summary.textOverlayStatus} / visible ${bundle.summary.textOverlayVisibleSourceCount}/${bundle.summary.textOverlaySourceCount} / manual ${bundle.summary.textOverlayVisibleManualSourceCount}/${bundle.summary.textOverlayManualSourceCount} / live-caption ${bundle.summary.textOverlayVisibleRuntimeCaptionSourceCount}/${bundle.summary.textOverlayRuntimeCaptionSourceCount} / transparent ${bundle.summary.textOverlayTransparentVisibleSourceCount} / empty manual ${bundle.summary.textOverlayEmptyVisibleManualSourceCount} / sensitive ${bundle.summary.textOverlaySensitiveContentIssueCount} / dominant backdrop ${bundle.summary.textOverlayDominantBackdropIssueCount} / layout risk ${bundle.summary.textOverlayLayoutRiskIssueCount} / safe area ${bundle.summary.textOverlaySafeAreaIssueCount} / avatar overlap ${bundle.summary.textOverlayAvatarOverlapIssueCount}`,
    `- Text overlay modes: label ${bundle.summary.textOverlayLabelSourceCount} / subtitle ${bundle.summary.textOverlaySubtitleSourceCount} / ticker ${bundle.summary.textOverlayTickerSourceCount} / caption ${bundle.summary.textOverlayCaptionSourceCount}`,
    `- Text overlay summary: ${bundle.summary.textOverlaySummary}`,
    `- Text overlay recommendation: ${bundle.summary.textOverlayRecommendation}`,
    `- Chat overlays: ${bundle.summary.chatOverlayStatus} / visible ${bundle.summary.chatOverlayVisibleSourceCount}/${bundle.summary.chatOverlaySourceCount} / transparent ${bundle.summary.chatOverlayTransparentVisibleSourceCount} / raw URLs ${bundle.summary.chatOverlayUrlRedactionDisabledCount} / opaque ${bundle.summary.chatOverlayOpaqueBackgroundIssueCount} / layout risk ${bundle.summary.chatOverlayLayoutRiskIssueCount} / safe area ${bundle.summary.chatOverlaySafeAreaIssueCount} / avatar overlap ${bundle.summary.chatOverlayAvatarOverlapIssueCount}`,
    `- Chat overlay summary: ${bundle.summary.chatOverlaySummary}`,
    `- Chat overlay recommendation: ${bundle.summary.chatOverlayRecommendation}`,
    `- Live captions: ${bundle.summary.liveCaptionStatus} / enabled ${bundle.summary.liveCaptionEnabled ? "yes" : "no"} / recognition ${bundle.summary.liveCaptionRecognitionStatus} / language ${bundle.summary.liveCaptionLanguage || "-"} / sources ${bundle.summary.liveCaptionVisibleRuntimeSourceCount}/${bundle.summary.liveCaptionRuntimeSourceCount} visible / cues ${bundle.summary.liveCaptionFinalCueCount} final ${bundle.summary.liveCaptionActiveCueCount} active / transcripts ${bundle.summary.liveCaptionTranscriptCount}`,
    `- Live captions summary: ${bundle.summary.liveCaptionSummary}`,
    `- Live captions recommendation: ${bundle.summary.liveCaptionRecommendation}`,
    `- Recovery: ${bundle.diagnostics.recovery.mode} / ${bundle.diagnostics.recovery.recommendedAction}`,
    `- Native composition: ${bundle.summary.nativeCompositionStatus} / ${bundle.summary.nativeCompositionCoverage} / overlays ${bundle.summary.nativeCompositionNativeOverlayCount} / still-image ${bundle.summary.nativeCompositionStillImageOverlayCount} / text ${bundle.summary.nativeCompositionTextOverlayCount} / caption ${bundle.summary.nativeCompositionCaptionOverlayCount} / chat ${bundle.summary.nativeCompositionChatOverlayCount} / preview-only ${bundle.summary.nativeCompositionPreviewOnlySourceCount} / asset issues ${bundle.summary.nativeCompositionAssetIssueCount} / file-backed ${bundle.summary.nativeCompositionFileBackedAssetIssueCount}`,
    `- Native compositor required: ${bundle.summary.nativeCompositionRequiresCompositor ? "yes" : "no"}`,
    `- Native runtime: ${bundle.summary.nativeRuntimePlatform ?? "-"} / ${bundle.summary.nativeRuntimeStatus ?? "-"} / publisher ${bundle.summary.nativeRuntimePublisherState ?? "-"} / continuity ${bundle.summary.nativeRuntimeContinuityStatus} incidents ${bundle.summary.nativeRuntimeVideoStallCount} video ${bundle.summary.nativeRuntimeAudioStallCount} audio max ${bundle.summary.nativeRuntimeMaxVideoStallDurationMs}ms/${bundle.summary.nativeRuntimeMaxAudioStallDurationMs}ms / A/V ${bundle.summary.nativeRuntimeAvSyncStatus} ${bundle.summary.nativeRuntimeAvSyncSkewMs}ms max ${bundle.summary.nativeRuntimeAvSyncMaxAbsSkewMs}ms samples ${bundle.summary.nativeRuntimeAvSyncSampleCount} incidents ${bundle.summary.nativeRuntimeAvSyncIncidentCount} critical ${bundle.summary.nativeRuntimeAvSyncCriticalIncidentCount} / encoders ${bundle.summary.nativeRuntimeVideoEncoderBackend}/${bundle.summary.nativeRuntimeAudioEncoderBackend} / MediaCodec probe ${bundle.summary.nativeRuntimeEncoderProbeStatus} ${bundle.summary.nativeRuntimeEncoderProbeVideoBackend}/${bundle.summary.nativeRuntimeEncoderProbeAudioBackend} / composition ${bundle.summary.nativeRuntimeCompositionStatus ?? "-"} / overlays applied ${bundle.summary.nativeRuntimeCompositionAppliedCount}${formatKinds(bundle.summary.nativeRuntimeCompositionAppliedKinds)} skipped ${bundle.summary.nativeRuntimeCompositionSkippedCount}${formatKinds(bundle.summary.nativeRuntimeCompositionSkippedKinds)} / assets ${bundle.summary.nativeRuntimeStillImageAssetLoadedCount}/${bundle.summary.nativeRuntimeStillImageAssetCount} loaded / ${bundle.summary.nativeRuntimeStillImageAssetDecodedCount} decoded / decoded pixels ${bundle.summary.nativeRuntimeStillImageAssetDecodedPixelCount} / ${bundle.summary.nativeRuntimeStillImageAssetCompositedCount} composited / composited pixels ${bundle.summary.nativeRuntimeStillImageAssetCompositedPixelCount} / runtime ${bundle.summary.nativeRuntimeCompositorBackend} ${bundle.summary.nativeRuntimeCompositedFrameCount} frames ${bundle.summary.nativeRuntimeDroppedFrameCount} dropped ${bundle.summary.nativeRuntimeCompositionFailureCount} failures live reloads ${bundle.summary.nativeRuntimeLiveRenderGraphReloadCount} rejected ${bundle.summary.nativeRuntimeLiveRenderGraphRejectedUpdateCount} / app-group ${bundle.summary.nativeRuntimeStillImageAssetAppGroupLoadedCount}/${bundle.summary.nativeRuntimeStillImageAssetAppGroupCount} loaded / ${bundle.summary.nativeRuntimeStillImageAssetAppGroupDecodedCount} decoded / decoded pixels ${bundle.summary.nativeRuntimeStillImageAssetAppGroupDecodedPixelCount} / ${bundle.summary.nativeRuntimeStillImageAssetAppGroupCompositedCount} composited / composited pixels ${bundle.summary.nativeRuntimeStillImageAssetAppGroupCompositedPixelCount} / ${bundle.summary.nativeRuntimeStillImageAssetMissingCount} missing / live2d ${bundle.summary.nativeRuntimeLive2dActivePoseCount}/${bundle.summary.nativeRuntimeLive2dSourceCount} active payloads ${bundle.summary.nativeRuntimeLive2dPosePayloadCount} missing ${bundle.summary.nativeRuntimeLive2dMissingPoseCount ?? "unreported"} / vrm ${bundle.summary.nativeRuntimeVrmActivePoseCount}/${bundle.summary.nativeRuntimeVrmSourceCount} active payloads ${bundle.summary.nativeRuntimeVrmPosePayloadCount} missing ${bundle.summary.nativeRuntimeVrmMissingPoseCount} / renderer ${bundle.summary.nativeRuntimeVrmRendererStatus} ${bundle.summary.nativeRuntimeVrmRendererBackend} rendered ${bundle.summary.nativeRuntimeVrmRenderedSourceCount}/${bundle.summary.nativeRuntimeVrmSourceCount} models ${bundle.summary.nativeRuntimeVrmModelLoadedCount} versions ${bundle.summary.nativeRuntimeVrmModelVersions.join("/") || "-"} bones ${bundle.summary.nativeRuntimeVrmHumanoidBoneCount} expressions ${bundle.summary.nativeRuntimeVrmExpressionCount} mesh primitives ${bundle.summary.nativeRuntimeVrmMeshPrimitiveCount} triangles ${bundle.summary.nativeRuntimeVrmTrianglePrimitiveCount} unsupported modes ${bundle.summary.nativeRuntimeVrmUnsupportedPrimitiveModeCount} skinned ${bundle.summary.nativeRuntimeVrmSkinnedMeshPrimitiveCount} skin joints ${bundle.summary.nativeRuntimeVrmSkinJointCount} position accessors ${bundle.summary.nativeRuntimeVrmPositionAccessorCount} normals ${bundle.summary.nativeRuntimeVrmNormalAccessorCount} uvs ${bundle.summary.nativeRuntimeVrmTexcoordAccessorCount} vertices ${bundle.summary.nativeRuntimeVrmVertexCount} indices ${bundle.summary.nativeRuntimeVrmIndexCount} bounds ${bundle.summary.nativeRuntimeVrmBoundsAccessorCount} skin attrs ${bundle.summary.nativeRuntimeVrmSkinningAttributePrimitiveCount} morphs ${bundle.summary.nativeRuntimeVrmMorphTargetCount} materials ${bundle.summary.nativeRuntimeVrmMaterialCount} transparent materials ${bundle.summary.nativeRuntimeVrmTransparentMaterialCount} textures ${bundle.summary.nativeRuntimeVrmTextureCount} images ${bundle.summary.nativeRuntimeVrmImageCount} unsupported image mimes ${bundle.summary.nativeRuntimeVrmUnsupportedImageMimeCount} pose bones ${bundle.summary.nativeRuntimeVrmPoseBoneAppliedCount}/${bundle.summary.nativeRuntimeVrmPoseBoneCount} unsupported ${bundle.summary.nativeRuntimeVrmPoseBoneUnsupportedCount} pose expressions ${bundle.summary.nativeRuntimeVrmPoseExpressionAppliedCount}/${bundle.summary.nativeRuntimeVrmPoseExpressionCount} unsupported ${bundle.summary.nativeRuntimeVrmPoseExpressionUnsupportedCount} missing ${bundle.summary.nativeRuntimeVrmRenderMissingCount} failed ${bundle.summary.nativeRuntimeVrmRenderFailureCount} / stale ${bundle.summary.nativeRuntimeStale ? "yes" : "no"} / congested ${bundle.summary.nativeRuntimeCongested ? "yes" : "no"} / queue ${bundle.summary.nativeRuntimeQueuedItems}/${bundle.summary.nativeRuntimeCacheSize}`,
    `- Encoder fail-closed: terminal ${bundle.summary.nativeRuntimeEncoderTerminalFailureCount} / issued ${bundle.summary.nativeRuntimeEncoderTerminalFailureIssued ? "yes" : "no"} / consecutive ${bundle.summary.nativeRuntimeEncoderFailureVideoConsecutiveCount} video ${bundle.summary.nativeRuntimeEncoderFailureAudioConsecutiveCount} audio / last ${bundle.summary.nativeRuntimeEncoderLastFailureMedia || "-"} ${bundle.summary.nativeRuntimeEncoderLastFailureReason || "-"}`,
    `- Current VRM render telemetry: ${formatVrmRenderTelemetry(bundle.summary.nativeRuntimeVrmRenderAttemptCount, bundle.summary.nativeRuntimeVrmRenderSuccessCount, bundle.summary.nativeRuntimeVrmRenderFailureAttemptCount, bundle.summary.nativeRuntimeVrmRenderCoalescedRequestCount, bundle.summary.nativeRuntimeVrmLastRenderDurationMs, bundle.summary.nativeRuntimeVrmMaxRenderDurationMs, bundle.summary.nativeRuntimeVrmLastRenderFailureCode)}`,
    `- Current native network: ${formatSupportNetworkEvidence(toSupportNetworkEvidence(bundle.diagnostics.nativeRuntime?.device?.network))}`,
    `- Native audio encoder recovery: attempts ${bundle.summary.nativeRuntimeAudioEncoderRecoveryAttemptCount} / recovered ${bundle.summary.nativeRuntimeAudioEncoderRecoverySuccessCount} / failed ${bundle.summary.nativeRuntimeAudioEncoderRecoveryFailureCount} / consecutive ${bundle.summary.nativeRuntimeAudioEncoderRecoveryConsecutiveFailureCount} / pending ${bundle.summary.nativeRuntimeAudioEncoderRecoveryPending ? "yes" : "no"} / retry ${bundle.summary.nativeRuntimeAudioEncoderRecoveryRetryAfterMs}ms / suppressed buffers ${bundle.summary.nativeRuntimeAudioEncoderRecoverySuppressedInputBufferCount} / dropped input frames ${bundle.summary.nativeRuntimeAudioEncoderRecoveryDroppedInputFrameCount} / discarded queued frames ${bundle.summary.nativeRuntimeAudioEncoderRecoveryDiscardedQueuedFrameCount} / last ${bundle.summary.nativeRuntimeAudioEncoderRecoveryLastStatus} ${bundle.summary.nativeRuntimeAudioEncoderRecoveryLastReason || "-"} at ${bundle.summary.nativeRuntimeAudioEncoderRecoveryLastRecoveryAt || "-"}`,
    `- Android playback capture: ${bundle.summary.nativeRuntimePlaybackCaptureReady ? "ready" : "not-ready"} / ${bundle.summary.nativeRuntimePlaybackCaptureStatus} ${bundle.summary.nativeRuntimePlaybackCaptureBackend} / ${bundle.summary.nativeRuntimePlaybackCaptureSampleRate} Hz / ${bundle.summary.nativeRuntimePlaybackCaptureDurationSeconds.toFixed(1)}s / captured ${bundle.summary.nativeRuntimePlaybackCapturedFrames} / dropped ${bundle.summary.nativeRuntimePlaybackDroppedFrames} (${(bundle.summary.nativeRuntimePlaybackCaptureDropRatio * 100).toFixed(2)}%) / underrun ${bundle.summary.nativeRuntimePlaybackUnderrunFrames} (${(bundle.summary.nativeRuntimePlaybackCaptureUnderrunRatio * 100).toFixed(2)}%) / buffered ${bundle.summary.nativeRuntimePlaybackBufferedFrames} frames (${bundle.summary.nativeRuntimePlaybackCaptureBufferedMs === null ? "n/a" : `${Math.round(bundle.summary.nativeRuntimePlaybackCaptureBufferedMs)}ms`})`,
    `- Mic capture recovery: ${bundle.summary.nativeRuntimeMicCaptureStatus} ${bundle.summary.nativeRuntimeMicCaptureBackend} / ${bundle.summary.nativeRuntimeMicCaptureSampleRate} Hz / fallback ${bundle.summary.nativeRuntimeMicCaptureFallbackFrames} frames / events ${bundle.summary.nativeRuntimeMicCaptureLifecycleEventCount} / routes ${bundle.summary.nativeRuntimeMicCaptureRouteChangeCount} / interruptions ${bundle.summary.nativeRuntimeMicCaptureInterruptionCount} / recovered ${bundle.summary.nativeRuntimeMicCaptureRecoveryCount} / failed ${bundle.summary.nativeRuntimeMicCaptureRecoveryFailureCount} / unrecovered ${bundle.summary.nativeRuntimeMicCaptureUnrecoveredEventCount} / suspended ${bundle.summary.nativeRuntimeMicCaptureSuspended ? "yes" : "no"} / last ${bundle.summary.nativeRuntimeMicCaptureLastRecoveryReason || "-"} at ${bundle.summary.nativeRuntimeMicCaptureLastRecoveryAt || "-"}`,
    `- Playback capture recovery: ${bundle.summary.nativeRuntimePlaybackCaptureStatus} ${bundle.summary.nativeRuntimePlaybackCaptureBackend} / ${bundle.summary.nativeRuntimePlaybackCaptureSampleRate} Hz / events ${bundle.summary.nativeRuntimePlaybackCaptureLifecycleEventCount} / routes ${bundle.summary.nativeRuntimePlaybackCaptureRouteChangeCount} / interruptions ${bundle.summary.nativeRuntimePlaybackCaptureInterruptionCount} / recovered ${bundle.summary.nativeRuntimePlaybackCaptureRecoveryCount} / failed ${bundle.summary.nativeRuntimePlaybackCaptureRecoveryFailureCount} / unrecovered ${bundle.summary.nativeRuntimePlaybackCaptureUnrecoveredEventCount} / suspended ${bundle.summary.nativeRuntimePlaybackCaptureSuspended ? "yes" : "no"} / last ${bundle.summary.nativeRuntimePlaybackCaptureLastRecoveryReason || "-"} at ${bundle.summary.nativeRuntimePlaybackCaptureLastRecoveryAt || "-"}`,
    `- Audio monitor recovery: events ${bundle.summary.nativeRuntimeMonitorLifecycleEventCount} / routes ${bundle.summary.nativeRuntimeMonitorRouteChangeCount} / interruptions ${bundle.summary.nativeRuntimeMonitorInterruptionCount} / recovered ${bundle.summary.nativeRuntimeMonitorRecoveryCount} / failed ${bundle.summary.nativeRuntimeMonitorRecoveryFailureCount} / suspended ${bundle.summary.nativeRuntimeMonitorSuspended ? "yes" : "no"} / last ${bundle.summary.nativeRuntimeMonitorLastRecoveryReason || "-"} at ${bundle.summary.nativeRuntimeMonitorLastRecoveryAt || "-"}`,
    `- Audio monitor route: ${bundle.summary.audioMonitorRouteStatus} / ${bundle.summary.audioMonitorRouteOutputName} / headphones ${bundle.summary.audioMonitorRouteHeadphonesConnected ? "yes" : "no"} / stale ${bundle.summary.audioMonitorRouteStale ? "yes" : "no"}`,
    "",
    "Encrypted Evidence Persistence",
    `- Status: ${bundle.evidencePersistence.status} / ${bundle.evidencePersistence.pendingCount} pending`,
    `- Validation runs: ${bundle.evidencePersistence.validationRuns.status} / ${bundle.evidencePersistence.validationRuns.pendingCount} pending / ${bundle.evidencePersistence.validationRuns.message || "-"}`,
    `- Session summaries: ${bundle.evidencePersistence.sessionSummaries.status} / ${bundle.evidencePersistence.sessionSummaries.pendingCount} pending / ${bundle.evidencePersistence.sessionSummaries.message || "-"}`,
    `- Summary: ${bundle.evidencePersistence.summary}`,
    `- Action: ${bundle.evidencePersistence.action}`,
    "",
    "Commercial Validation",
    `- Status: ${bundle.summary.validationStatus}`,
    `- Runbook: ${bundle.summary.validationRunbookStatus} / ${bundle.summary.validationRunbookWarningCount} warn / ${bundle.summary.validationRunbookFailCount} fail / ${bundle.summary.validationRunbookPendingCount} pending`,
    `- Runbook next: ${bundle.summary.validationRunbookNextAction}`,
    `- Rehearsal: ${bundle.summary.rehearsalStatus} / score ${bundle.summary.rehearsalScore}/100 grade ${bundle.summary.rehearsalGrade} / promote ${bundle.summary.rehearsalCanPromoteToPublic ? "yes" : "no"} / weak ${bundle.summary.rehearsalWeakAreaCount} / ${bundle.summary.rehearsalWarningCount} warn / ${bundle.summary.rehearsalFailCount} fail / ${bundle.summary.rehearsalPendingCount} pending`,
    `- Rehearsal summary: ${bundle.summary.rehearsalSummary}`,
    `- Rehearsal action: ${bundle.summary.rehearsalPrimaryAction}`,
    `- Pending: ${bundle.summary.validationPendingCount}`,
    `- Warnings: ${bundle.summary.validationWarningCount}`,
    `- Failures: ${bundle.summary.validationFailCount}`,
    `- Summary: ${bundle.diagnostics.validation.summary}`,
    `- Next step: ${bundle.diagnostics.validation.recommendedNextStep}`,
    `- Evidence: ${bundle.summary.validationEvidenceStatus} / ${bundle.summary.validationEvidenceRunCount} retained / ${bundle.summary.validationEvidenceEligibleRunCount} eligible / ${bundle.summary.validationEvidenceStaleRunCount} stale`,
    `- Evidence fingerprint: ${bundle.summary.validationEvidenceFingerprint} / latest ${bundle.summary.validationEvidenceLatestRunFingerprint ?? "-"}`,
    `- Evidence run manifest: ${formatValidationEvidenceRunManifest(bundle.summary.validationEvidenceRunManifest)}`,
    `- Evidence outcomes: ${bundle.summary.validationEvidencePassCount} pass / ${bundle.summary.validationEvidenceFailureCount} fail`,
    `- Evidence physical devices: ${bundle.summary.validationEvidencePhysicalDeviceRunCount} retained / ${bundle.summary.validationEvidencePhysicalDeviceReadyCount} ready / ${bundle.summary.validationEvidencePhysicalDeviceWarningCount} warn / ${bundle.summary.validationEvidencePhysicalDeviceFailureCount} fail / iOS ${bundle.summary.validationEvidencePhysicalDeviceIosPass ? "pass" : "missing"} / Android ${bundle.summary.validationEvidencePhysicalDeviceAndroidPass ? "pass" : "missing"} / Android publisher ${bundle.summary.validationEvidenceAndroidPublisherModeAndroidPass ? "pass" : "missing"}`,
    `- Evidence monitor hold: ${bundle.summary.validationEvidenceMonitorHoldRunCount} retained / ${bundle.summary.validationEvidenceMonitorHoldReadyCount} ready / ${bundle.summary.validationEvidenceMonitorHoldWarningCount} warn / ${bundle.summary.validationEvidenceMonitorHoldFailureCount} fail / iOS ${bundle.summary.validationEvidenceMonitorHoldIosPass ? "pass" : "missing"} / Android ${bundle.summary.validationEvidenceMonitorHoldAndroidPass ? "pass" : "missing"} / latest ${bundle.summary.validationEvidenceLatestMonitorHoldStatus ?? "-"} ${bundle.summary.validationEvidenceLatestMonitorHoldDurationSeconds}s ${bundle.summary.validationEvidenceLatestMonitorHoldSampleCount} samples / ${bundle.summary.validationEvidenceLatestMonitorHoldStability ?? "-"} / avg ${bundle.summary.validationEvidenceLatestMonitorHoldAverageBitrateKbps} kbps ${bundle.summary.validationEvidenceLatestMonitorHoldAverageFps} fps / min ${bundle.summary.validationEvidenceLatestMonitorHoldMinimumBitrateKbps} kbps ${bundle.summary.validationEvidenceLatestMonitorHoldMinimumFps} fps / drops ${bundle.summary.validationEvidenceLatestMonitorHoldDroppedFrameIncrease} / reconnects ${bundle.summary.validationEvidenceLatestMonitorHoldObservedReconnectAttempts}`,
    `- Evidence native runtime: ${bundle.summary.validationEvidenceNativeRuntimeRunCount} retained / ${bundle.summary.validationEvidenceNativeRuntimeReadyCount} ready / ${bundle.summary.validationEvidenceNativeRuntimeWarningCount} warn / ${bundle.summary.validationEvidenceNativeRuntimeFailureCount} fail / iOS ${bundle.summary.validationEvidenceNativeRuntimeIosPass ? "pass" : "missing"} / Android ${bundle.summary.validationEvidenceNativeRuntimeAndroidPass ? "pass" : "missing"} / latest ${bundle.summary.validationEvidenceLatestNativeRuntimeStatus ?? "-"} ${bundle.summary.validationEvidenceLatestNativeRuntimePlatform ?? "-"} / encoders ${bundle.summary.validationEvidenceLatestNativeRuntimeVideoEncoderBackend}/${bundle.summary.validationEvidenceLatestNativeRuntimeAudioEncoderBackend} / MediaCodec probe ${bundle.summary.validationEvidenceLatestNativeRuntimeEncoderProbeStatus} ${bundle.summary.validationEvidenceLatestNativeRuntimeEncoderProbeVideoBackend}/${bundle.summary.validationEvidenceLatestNativeRuntimeEncoderProbeAudioBackend} / sent ${bundle.summary.validationEvidenceLatestNativeRuntimeSentVideoFrames} video ${bundle.summary.validationEvidenceLatestNativeRuntimeSentAudioFrames} audio / bytes ${bundle.summary.validationEvidenceLatestNativeRuntimeBytesWritten} / frame interval ${bundle.summary.validationEvidenceLatestNativeRuntimeVideoFrameIntervalSampleCount} samples avg ${bundle.summary.validationEvidenceLatestNativeRuntimeVideoFrameIntervalAverageMs}ms max ${bundle.summary.validationEvidenceLatestNativeRuntimeVideoFrameIntervalMaxMs}ms jitter ${bundle.summary.validationEvidenceLatestNativeRuntimeVideoFrameIntervalJitterMs}ms / overlays applied ${bundle.summary.validationEvidenceLatestNativeRuntimeCompositionAppliedCount}${formatKinds(bundle.summary.validationEvidenceLatestNativeRuntimeCompositionAppliedKinds)} skipped ${bundle.summary.validationEvidenceLatestNativeRuntimeCompositionSkippedCount}${formatKinds(bundle.summary.validationEvidenceLatestNativeRuntimeCompositionSkippedKinds)} / live reloads ${bundle.summary.validationEvidenceLatestNativeRuntimeLiveRenderGraphReloadCount} rejected ${bundle.summary.validationEvidenceLatestNativeRuntimeLiveRenderGraphRejectedUpdateCount} / assets ${bundle.summary.validationEvidenceLatestNativeRuntimeStillImageAssetLoadedCount}/${bundle.summary.validationEvidenceLatestNativeRuntimeStillImageAssetCount} loaded / ${bundle.summary.validationEvidenceLatestNativeRuntimeStillImageAssetDecodedCount} decoded / decoded pixels ${bundle.summary.validationEvidenceLatestNativeRuntimeStillImageAssetDecodedPixelCount} / ${bundle.summary.validationEvidenceLatestNativeRuntimeStillImageAssetCompositedCount} composited / composited pixels ${bundle.summary.validationEvidenceLatestNativeRuntimeStillImageAssetCompositedPixelCount} / ${bundle.summary.validationEvidenceLatestNativeRuntimeStillImageAssetMissingCount} missing / app-group ${bundle.summary.validationEvidenceLatestNativeRuntimeStillImageAssetAppGroupLoadedCount}/${bundle.summary.validationEvidenceLatestNativeRuntimeStillImageAssetAppGroupCount} loaded / ${bundle.summary.validationEvidenceLatestNativeRuntimeStillImageAssetAppGroupDecodedCount} decoded / decoded pixels ${bundle.summary.validationEvidenceLatestNativeRuntimeStillImageAssetAppGroupDecodedPixelCount} / ${bundle.summary.validationEvidenceLatestNativeRuntimeStillImageAssetAppGroupCompositedCount} composited / composited pixels ${bundle.summary.validationEvidenceLatestNativeRuntimeStillImageAssetAppGroupCompositedPixelCount} / live2d ${bundle.summary.validationEvidenceLatestNativeRuntimeLive2dActivePoseCount}/${bundle.summary.validationEvidenceLatestNativeRuntimeLive2dSourceCount} active payloads ${bundle.summary.validationEvidenceLatestNativeRuntimeLive2dPosePayloadCount} missing ${bundle.summary.validationEvidenceLatestNativeRuntimeLive2dMissingPoseCount ?? "unreported"} / vrm ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmActivePoseCount}/${bundle.summary.validationEvidenceLatestNativeRuntimeVrmSourceCount} active payloads ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmPosePayloadCount} missing ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmMissingPoseCount} / renderer ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmRendererStatus} ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmRendererBackend} rendered ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmRenderedSourceCount}/${bundle.summary.validationEvidenceLatestNativeRuntimeVrmSourceCount} models ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmModelLoadedCount} versions ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmModelVersions.join("/") || "-"} bones ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmHumanoidBoneCount} expressions ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmExpressionCount} mesh primitives ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmMeshPrimitiveCount} triangles ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmTrianglePrimitiveCount} unsupported modes ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmUnsupportedPrimitiveModeCount} skinned ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmSkinnedMeshPrimitiveCount} skin joints ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmSkinJointCount} position accessors ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmPositionAccessorCount} normals ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmNormalAccessorCount} uvs ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmTexcoordAccessorCount} vertices ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmVertexCount} indices ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmIndexCount} bounds ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmBoundsAccessorCount} skin attrs ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmSkinningAttributePrimitiveCount} morphs ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmMorphTargetCount} materials ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmMaterialCount} transparent materials ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmTransparentMaterialCount} textures ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmTextureCount} images ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmImageCount} unsupported image mimes ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmUnsupportedImageMimeCount} pose bones ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmPoseBoneAppliedCount}/${bundle.summary.validationEvidenceLatestNativeRuntimeVrmPoseBoneCount} unsupported ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmPoseBoneUnsupportedCount} pose expressions ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmPoseExpressionAppliedCount}/${bundle.summary.validationEvidenceLatestNativeRuntimeVrmPoseExpressionCount} unsupported ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmPoseExpressionUnsupportedCount} missing ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmRenderMissingCount} failed ${bundle.summary.validationEvidenceLatestNativeRuntimeVrmRenderFailureCount} / congested ${bundle.summary.validationEvidenceLatestNativeRuntimeCongested ? "yes" : "no"} / queue ${bundle.summary.validationEvidenceLatestNativeRuntimeQueuedItems}/${bundle.summary.validationEvidenceLatestNativeRuntimeCacheSize}`,
    `- Evidence VRM render telemetry: ${formatVrmRenderTelemetry(bundle.summary.validationEvidenceLatestNativeRuntimeVrmRenderAttemptCount, bundle.summary.validationEvidenceLatestNativeRuntimeVrmRenderSuccessCount, bundle.summary.validationEvidenceLatestNativeRuntimeVrmRenderFailureAttemptCount, bundle.summary.validationEvidenceLatestNativeRuntimeVrmRenderCoalescedRequestCount, bundle.summary.validationEvidenceLatestNativeRuntimeVrmLastRenderDurationMs, bundle.summary.validationEvidenceLatestNativeRuntimeVrmMaxRenderDurationMs, bundle.summary.validationEvidenceLatestNativeRuntimeVrmLastRenderFailureCode)}`,
    `- Evidence face tracking: ${bundle.summary.validationEvidenceFaceTrackingRunCount} retained / ${bundle.summary.validationEvidenceFaceTrackingReadyCount} ready / ${bundle.summary.validationEvidenceFaceTrackingWarningCount} warn / iOS ${bundle.summary.validationEvidenceFaceTrackingIosPass ? "pass" : "missing"} / Android ${bundle.summary.validationEvidenceFaceTrackingAndroidPass ? "pass" : "missing"} / latest ${bundle.summary.validationEvidenceLatestFaceTrackingStatus ?? "-"} ${bundle.summary.validationEvidenceLatestFaceTrackingRuntimeStatus ?? "-"} / age ${bundle.summary.validationEvidenceLatestFaceTrackingRuntimeAgeMs === null ? "-" : `${bundle.summary.validationEvidenceLatestFaceTrackingRuntimeAgeMs} ms`} / fresh ${bundle.summary.validationEvidenceLatestFaceTrackingRuntimeFresh ? "yes" : "no"} / landmarks ${Math.round(bundle.summary.validationEvidenceLatestFaceTrackingFaceLandmarkConfidence * 100)}% ${bundle.summary.validationEvidenceLatestFaceTrackingFaceLandmarkReady ? "ready" : "not-ready"} / attenuation motion ${Math.round(bundle.summary.validationEvidenceLatestFaceTrackingLandmarkMotionScale * 100)}% controls ${Math.round(bundle.summary.validationEvidenceLatestFaceTrackingFaceControlScale * 100)}% / prepared ${bundle.summary.validationEvidenceLatestFaceTrackingPreparedPngTuberCount} / VRM ${bundle.summary.validationEvidenceLatestFaceTrackingVisibleVrmCount} renderer ${bundle.summary.validationEvidenceLatestFaceTrackingNativeVrmRendererReady ? "ready" : "not-ready"} / moving ${bundle.summary.validationEvidenceLatestFaceTrackingActiveMotionCount} / rig quality ${bundle.summary.validationEvidenceLatestFaceTrackingRigQualityScore}/100 ${bundle.summary.validationEvidenceLatestFaceTrackingRigQualityGrade ?? "blocked"} / semantic ${bundle.summary.validationEvidenceLatestFaceTrackingRigSemanticSegmentScore}/100 / eye-mouth ${bundle.summary.validationEvidenceLatestFaceTrackingRigEyeMouthSegmentScore}/100 / anchors ${bundle.summary.validationEvidenceLatestFaceTrackingRigHorizontalAnchorScore}/100`,
    `- Evidence audio: ${bundle.summary.validationEvidenceAudioRunCount} retained / ${bundle.summary.validationEvidenceAudioReadyCount} ready / ${bundle.summary.validationEvidenceAudioWarningCount} warn / iOS ${bundle.summary.validationEvidenceAudioIosPass ? "pass" : "missing"} / Android ${bundle.summary.validationEvidenceAudioAndroidPass ? "pass" : "missing"} / latest ${bundle.summary.validationEvidenceLatestAudioStatus ?? "-"} ${bundle.summary.validationEvidenceLatestAudioPresetId ?? "-"} / mic-fx ${bundle.summary.validationEvidenceLatestAudioMicEffectsSettingsSource ?? "missing"} match ${bundle.summary.validationEvidenceLatestAudioMicEffectsSettingsMatchProfile ? "yes" : "no"} / duck ${bundle.summary.validationEvidenceLatestAudioDuckingEnabled ? "on" : "off"} ${bundle.summary.validationEvidenceLatestAudioDuckingSupported ? "supported" : "unavailable"} ${bundle.summary.validationEvidenceLatestAudioDuckingActive ? "active" : "idle"} ${bundle.summary.validationEvidenceLatestAudioDuckedFrames} frames gain ${Math.round(bundle.summary.validationEvidenceLatestAudioDuckingCurrentGain * 100)}% max ${bundle.summary.validationEvidenceLatestAudioMaximumDuckingReductionDb}dB ${bundle.summary.validationEvidenceLatestAudioDuckingBackend ?? "-"} / monitor ${bundle.summary.validationEvidenceLatestAudioMonitorEnabled ? "on" : "off"} / headphones-only ${bundle.summary.validationEvidenceLatestAudioMonitorHeadphonesOnly ? "yes" : "no"} / route ${bundle.summary.validationEvidenceLatestAudioMonitorRouteStatus ?? "-"} ${bundle.summary.validationEvidenceLatestAudioOutputRoute ?? "-"} ${bundle.summary.validationEvidenceLatestAudioOutputName ?? "-"} / headphones ${bundle.summary.validationEvidenceLatestAudioHeadphonesConnected ? "yes" : "no"} / stale ${bundle.summary.validationEvidenceLatestAudioRouteStale ? "yes" : "no"} / native monitor ${bundle.summary.validationEvidenceLatestAudioNativeMonitorReported ? (bundle.summary.validationEvidenceLatestAudioNativeMonitorRunning ? "running" : "reported") : "missing"} ${bundle.summary.validationEvidenceLatestAudioNativeMonitorWrittenFrames}/${bundle.summary.validationEvidenceLatestAudioNativeMonitorDroppedFrames} frames ${bundle.summary.validationEvidenceLatestAudioNativeMonitorRoute ?? "-"} ${bundle.summary.validationEvidenceLatestAudioNativeMonitorOutputName ?? "-"} / route-match ${bundle.summary.validationEvidenceLatestAudioNativeMonitorRouteMatchesOutput ? "yes" : "no"} / buffers ${bundle.summary.validationEvidenceLatestAudioNativeMonitorWrittenBuffers}/${bundle.summary.validationEvidenceLatestAudioNativeMonitorDroppedBuffers} / latency ${bundle.summary.validationEvidenceLatestAudioMonitorLatencyMs === null ? "missing" : `${bundle.summary.validationEvidenceLatestAudioMonitorLatencyMs}ms`} ${bundle.summary.validationEvidenceLatestAudioMonitorLatencyStatus ?? "-"} / source ${bundle.summary.validationEvidenceLatestAudioMonitorLatencySource ?? "-"} / budget ${bundle.summary.validationEvidenceLatestAudioMonitorLatencyBudgetMs}ms / bluetooth ${bundle.summary.validationEvidenceLatestAudioBluetoothRoute ? "yes" : "no"} / bluetooth reviewed ${bundle.summary.validationEvidenceLatestAudioBluetoothTuningReviewed ? "yes" : "no"} / tuning ${bundle.summary.validationEvidenceLatestAudioMonitorTuningNote ?? "-"} / samples ${bundle.summary.validationEvidenceLatestAudioLevelSampleCount} / peak ${Math.round(bundle.summary.validationEvidenceLatestAudioPeakLevel * 100)}% / clipped ${bundle.summary.validationEvidenceLatestAudioClippedLevelCount}`,
    `- Evidence mic activity: expected ${bundle.summary.validationEvidenceLatestAudioMicExpected === null ? "missing" : bundle.summary.validationEvidenceLatestAudioMicExpected ? "yes" : "no"} / ${bundle.summary.validationEvidenceLatestAudioMicActivityStatus ?? "missing"} ${bundle.summary.validationEvidenceLatestAudioMicActivitySource ?? "none"} / observations ${bundle.summary.validationEvidenceLatestAudioMicActivityObservationCount} / peak ${Math.round(bundle.summary.validationEvidenceLatestAudioMicActivityPeakLevel * 100)}% / active ${bundle.summary.validationEvidenceLatestAudioMicActivityActivePercent}% / session ${bundle.summary.validationEvidenceLatestAudioMicActivitySessionId ?? "missing"} / observed ${bundle.summary.validationEvidenceLatestAudioMicActivityObservedAt ?? "none"} / started ${bundle.summary.validationEvidenceLatestAudioMicActivitySessionStartedAt ?? "missing"} / ended ${bundle.summary.validationEvidenceLatestAudioMicActivitySessionEndedAt ?? "missing"} / fresh-at-end ${bundle.summary.validationEvidenceLatestAudioMicActivityFreshAtEnd ? "yes" : "no"}`,
    `- Evidence chat readout: ${bundle.summary.validationEvidenceChatReadoutRunCount} retained / ${bundle.summary.validationEvidenceChatReadoutReadyCount} ready / ${bundle.summary.validationEvidenceChatReadoutWarningCount} warn / iOS ${bundle.summary.validationEvidenceChatReadoutIosPass ? "pass" : "missing"} / Android ${bundle.summary.validationEvidenceChatReadoutAndroidPass ? "pass" : "missing"} / latest ${bundle.summary.validationEvidenceLatestChatReadoutStatus ?? "-"} ${bundle.summary.validationEvidenceLatestChatReadoutConnectionPhase ?? "-"} / spoken ${bundle.summary.validationEvidenceLatestChatReadoutSpokenMessageCount} / failed ${bundle.summary.validationEvidenceLatestChatReadoutSpeechFailureCount}`,
    `- Evidence quality automation: ${bundle.summary.validationEvidenceQualityAutomationRunCount} retained / live ${bundle.summary.validationEvidenceQualityAutomationLiveUpdateCount} / next-start ${bundle.summary.validationEvidenceQualityAutomationNextTargetCount} / failed ${bundle.summary.validationEvidenceQualityAutomationFailureCount} / latest ${bundle.summary.validationEvidenceLatestQualityAutomationStatus ?? "-"} ${bundle.summary.validationEvidenceLatestQualityAutomationSummary ?? "-"}`,
    `- Evidence platform dashboard: ${bundle.summary.validationEvidencePlatformPublishingRunCount} retained / ${bundle.summary.validationEvidencePlatformPublishingReadyCount} ready / ${bundle.summary.validationEvidencePlatformPublishingFreshCount} fresh / ${bundle.summary.validationEvidencePlatformPublishingFreshnessWarningCount} freshness warn / ${bundle.summary.validationEvidencePlatformPublishingWarningCount} warn / ${bundle.summary.validationEvidencePlatformPublishingFailureCount} fail / iOS ${bundle.summary.validationEvidencePlatformPublishingIosPass ? "pass" : "missing"} / Android ${bundle.summary.validationEvidencePlatformPublishingAndroidPass ? "pass" : "missing"} / latest ${bundle.summary.validationEvidenceLatestPlatformPublishingStatus ?? "-"} ${bundle.summary.validationEvidenceLatestPlatformPublishingSummary ?? "-"}`,
    `- Evidence platform ingest: ${bundle.summary.validationEvidencePlatformIngestRunCount} retained / ${bundle.summary.validationEvidencePlatformIngestReadyCount} ready / ${bundle.summary.validationEvidencePlatformIngestWarningCount} warn / ${bundle.summary.validationEvidencePlatformIngestFailureCount} fail / iOS ${bundle.summary.validationEvidencePlatformIngestIosPass ? "pass" : "missing"} / Android ${bundle.summary.validationEvidencePlatformIngestAndroidPass ? "pass" : "missing"}`,
    `- Evidence platform dashboard freshness: ${bundle.summary.validationEvidencePlatformPublishingFreshnessStatus ?? "-"} / ${bundle.summary.validationEvidencePlatformPublishingFreshnessSummary ?? "-"}`,
    `- Physical coverage: iOS ${bundle.summary.validationEvidenceIosPass ? "pass" : "missing"} / Android ${bundle.summary.validationEvidenceAndroidPass ? "pass" : "missing"}`,
    `- Validation build: ${bundle.summary.validationEvidenceConsistentAppBuild ?? (bundle.summary.validationEvidenceAppBuildMismatch ? "mismatch" : "-")}`,
    `- Evidence summary: ${bundle.diagnostics.validationEvidence.summary}`,
    `- Evidence recommendation: ${bundle.diagnostics.validationEvidence.recommendation}`,
    ...bundle.diagnostics.validation.items.map(
      (item) => `- [${item.status.toUpperCase()}] ${item.title}: ${item.detail} Action: ${item.action}`
    ),
    "",
    "Profile",
    `- Android publisher: ${bundle.profile.androidPublisherMode ?? "unknown"}`,
    `- Mic effects: ${bundle.profile.micEffects.enabled ? bundle.profile.micEffects.presetId : "off"} / gain ${bundle.profile.micEffects.inputGainDb} dB / gate ${bundle.profile.micEffects.noiseGateDb} dB / compression ${bundle.profile.micEffects.compression} / advanced ${bundle.profile.micEffects.compressorAdvancedEnabled ? "on" : "off"} threshold ${bundle.profile.micEffects.compressorThresholdDb} dB ratio ${bundle.profile.micEffects.compressorRatio}:1 knee ${bundle.profile.micEffects.compressorKneeDb} dB attack ${bundle.profile.micEffects.compressorAttackMs} ms release ${bundle.profile.micEffects.compressorReleaseMs} ms makeup ${bundle.profile.micEffects.compressorMakeupGainDb} dB / EQ ${bundle.profile.micEffects.eqLowDb}/${bundle.profile.micEffects.eqMidDb}/${bundle.profile.micEffects.eqHighDb} dB / pitch ${bundle.profile.micEffects.voicePitchSemitones} st / reverb ${bundle.profile.micEffects.reverbMix} / duck ${bundle.profile.micEffects.duckingEnabled ? "on" : "off"} threshold ${bundle.profile.micEffects.duckingThresholdDb} dB amount ${bundle.profile.micEffects.duckingAttenuationDb} dB attack ${bundle.profile.micEffects.duckingAttackMs} ms hold ${bundle.profile.micEffects.duckingHoldMs} ms release ${bundle.profile.micEffects.duckingReleaseMs} ms`,
    `- Native mic DSP latency: ${bundle.diagnostics.nativeRuntime?.audioProcessing?.micEffectsAlgorithmicLatencyMs ?? 0} ms / app audio aligned ${bundle.diagnostics.nativeRuntime?.audioProcessing?.micEffectsAppAudioAligned === true ? "yes" : "no"} / timestamp adjusted ${bundle.diagnostics.nativeRuntime?.audioProcessing?.micEffectsTimestampAdjusted === true ? "yes" : "no"}`,
    `- Broadcast mix: ${formatBroadcastMixerSummary(bundle.profile.broadcastMixer)}`,
    `- Audio peak guard: ${bundle.diagnostics.audio.audioGuard.status} / ${bundle.diagnostics.audio.audioGuard.summary}`,
    `- Mic monitor: ${bundle.profile.micEffects.monitorEnabled ? "on" : "off"} / headphones-only ${bundle.profile.micEffects.monitorHeadphonesOnly ? "on" : "off"}`,
    `- Face tracking: ${bundle.profile.faceTracking.enabled ? bundle.profile.faceTracking.inputMode : "off"} / ${bundle.profile.faceTracking.rigMode}`,
    `- Platform chat: ${bundle.profile.platformChat.enabled ? bundle.profile.platformChat.platform : "off"}`,
    `- Publishing: title ${bundle.profile.platformPublishing.titleLength} chars / description ${bundle.profile.platformPublishing.descriptionLength} chars`,
    `- Publishing status checked: YouTube ${bundle.profile.platformPublishing.youtubeStatusCheckedAt || "-"} / Twitch ${bundle.profile.platformPublishing.twitchStatusCheckedAt || "-"}`,
    `- Publishing status freshness: ${bundle.summary.platformPublishingFreshnessStatus} / checked ${bundle.summary.platformPublishingFreshnessCheckedAt || "-"} / ${bundle.summary.platformPublishingFreshnessSummary}`,
    `- Publishing freshness action: ${bundle.summary.platformPublishingFreshnessRecommendation}`
  ].join("\n");

  return restoreSupportBundleEndpointLine(
    redactSupportBundleTextPreservingFingerprints(formatted, bundle, options.secrets ?? []),
    bundle.target.host,
    bundle.target.application,
    options.secrets ?? []
  );
};

const restoreSupportBundleExportFields = (
  redactedBundle: SupportBundle,
  bundle: SupportBundle,
  secrets: string[]
): SupportBundle => {
  const restoredBundle: SupportBundle = {
    ...redactedBundle,
    summary: {
      ...redactedBundle.summary,
      sceneFingerprint: restoreGeneratedFingerprint(
        redactedBundle.summary.sceneFingerprint,
        bundle.summary.sceneFingerprint,
        secrets
      ),
      validationEvidenceFingerprint: restoreGeneratedFingerprint(
        redactedBundle.summary.validationEvidenceFingerprint,
        bundle.summary.validationEvidenceFingerprint,
        secrets
      ),
      validationEvidenceLatestRunFingerprint: restoreGeneratedFingerprint(
        redactedBundle.summary.validationEvidenceLatestRunFingerprint,
        bundle.summary.validationEvidenceLatestRunFingerprint,
        secrets
      ),
      validationEvidenceRunManifest: redactedBundle.summary.validationEvidenceRunManifest.map((run, index) => {
        const originalRun = bundle.summary.validationEvidenceRunManifest[index];
        if (!originalRun) {
          return run;
        }
        return {
          ...run,
          fingerprint: restoreGeneratedFingerprint(run.fingerprint, originalRun.fingerprint, secrets),
          sceneFingerprint: restoreGeneratedFingerprint(run.sceneFingerprint, originalRun.sceneFingerprint, secrets)
        };
      })
    },
    scene: {
      ...redactedBundle.scene,
      fingerprint: restoreGeneratedFingerprint(redactedBundle.scene.fingerprint, bundle.scene.fingerprint, secrets)
    },
    diagnostics: {
      ...redactedBundle.diagnostics,
      scene: {
        ...redactedBundle.diagnostics.scene,
        fingerprint: restoreGeneratedFingerprint(
          redactedBundle.diagnostics.scene.fingerprint,
          bundle.diagnostics.scene.fingerprint,
          secrets
        )
      },
      validationEvidence: {
        ...redactedBundle.diagnostics.validationEvidence,
        fingerprint: restoreGeneratedFingerprint(
          redactedBundle.diagnostics.validationEvidence.fingerprint,
          bundle.diagnostics.validationEvidence.fingerprint,
          secrets
        ),
        requiredSceneFingerprint: restoreGeneratedFingerprint(
          redactedBundle.diagnostics.validationEvidence.requiredSceneFingerprint,
          bundle.diagnostics.validationEvidence.requiredSceneFingerprint,
          secrets
        ),
        runManifest: restoreValidationManifestFingerprints(
          redactedBundle.diagnostics.validationEvidence.runManifest,
          bundle.diagnostics.validationEvidence.runManifest,
          secrets
        ),
        latestRun: restoreValidationRunFingerprints(
          redactedBundle.diagnostics.validationEvidence.latestRun,
          bundle.diagnostics.validationEvidence.latestRun,
          secrets
        ),
        latestEligibleRun: restoreValidationRunFingerprints(
          redactedBundle.diagnostics.validationEvidence.latestEligibleRun,
          bundle.diagnostics.validationEvidence.latestEligibleRun,
          secrets
        ),
        latestPassingRun: restoreValidationRunFingerprints(
          redactedBundle.diagnostics.validationEvidence.latestPassingRun,
          bundle.diagnostics.validationEvidence.latestPassingRun,
          secrets
        )
      }
    }
  };
  if (!isSafeSupportBundleExportHost(bundle.target.host, secrets)) {
    return restoredBundle;
  }
  return {
    ...restoredBundle,
    target: {
      ...restoredBundle.target,
      host: bundle.target.host
    },
    profile: {
      ...restoredBundle.profile,
      destination: {
        ...restoredBundle.profile.destination,
        host: bundle.profile.destination.host
      }
    }
  };
};

const restoreValidationManifestFingerprints = (
  redactedManifest: StreamDiagnostics["validationEvidence"]["runManifest"],
  originalManifest: StreamDiagnostics["validationEvidence"]["runManifest"],
  secrets: string[]
): StreamDiagnostics["validationEvidence"]["runManifest"] =>
  redactedManifest.map((run, index) => {
    const originalRun = originalManifest[index];
    if (!originalRun) {
      return run;
    }
    return {
      ...run,
      fingerprint: restoreGeneratedFingerprint(run.fingerprint, originalRun.fingerprint, secrets),
      sceneFingerprint: restoreGeneratedFingerprint(run.sceneFingerprint, originalRun.sceneFingerprint, secrets)
    };
  });

const restoreValidationRunFingerprints = (
  redactedRun: StreamDiagnostics["validationEvidence"]["latestRun"],
  originalRun: StreamDiagnostics["validationEvidence"]["latestRun"],
  secrets: string[]
): StreamDiagnostics["validationEvidence"]["latestRun"] => {
  if (!redactedRun || !originalRun) {
    return redactedRun;
  }
  return {
    ...redactedRun,
    fingerprint: restoreGeneratedFingerprint(redactedRun.fingerprint, originalRun.fingerprint, secrets),
    sceneFingerprint: restoreGeneratedFingerprint(redactedRun.sceneFingerprint, originalRun.sceneFingerprint, secrets)
  };
};

const redactSupportBundleTextPreservingFingerprints = (
  value: string,
  bundle: SupportBundle,
  secrets: string[]
): string =>
  redactSecretsFromTextPreservingGeneratedFingerprints(
    value,
    [
      bundle.summary.sceneFingerprint,
      bundle.scene.fingerprint,
      bundle.summary.validationEvidenceFingerprint,
      bundle.summary.validationEvidenceLatestRunFingerprint,
      ...bundle.summary.validationEvidenceRunManifest.flatMap((run) => [run.fingerprint, run.sceneFingerprint])
    ],
    secrets
  );

const restoreSupportBundleEndpointLine = (text: string, host: string, application: string, secrets: string[]): string => {
  if (!isSafeSupportBundleExportHost(host, secrets) || !isSafeSupportBundleExportApplication(application, secrets)) {
    return text;
  }
  const endpointLine = `- Endpoint: ${host}/${application}`;
  return text
    .split("\n")
    .map((line) => (line.startsWith("- Endpoint: ") ? endpointLine : line))
    .join("\n");
};

const isSafeSupportBundleExportHost = (value: string | null | undefined, secrets: string[]): boolean => {
  const trimmed = value?.trim() ?? "";
  const lower = trimmed.toLowerCase();
  if (!trimmed || !trimmed.includes(".") || !/^[a-z0-9.-]+$/i.test(trimmed)) {
    return false;
  }
  return !secrets.some((secret) => {
    const normalized = secret.trim().toLowerCase();
    return Boolean(normalized) && (lower.includes(normalized) || normalized.includes(lower));
  });
};

const isSafeSupportBundleExportApplication = (value: string, secrets: string[]): boolean => {
  if (redactSensitiveText(value) !== value) {
    return false;
  }
  const lower = value.toLowerCase();
  return !secrets.some((secret) => {
    const normalized = secret.trim().toLowerCase();
    return Boolean(normalized) && lower.includes(normalized);
  });
};

const formatBroadcastMixerSummary = (mixer: StudioProfile["broadcastMixer"]): string =>
  broadcastMixerChannels
    .map((channel) => {
      const settings = mixer[channel.id];
      const level = settings.muted || settings.volume <= 0 ? "muted" : `${Math.round(settings.volume * 100)}%`;
      return `${channel.shortLabel} ${level}`;
    })
    .join(" / ");

const formatKinds = (kinds: string[] | undefined): string => (kinds && kinds.length > 0 ? ` kinds ${kinds.join("/")}` : "");

const formatVrmRenderTelemetry = (
  attemptCount: number | undefined,
  successCount: number | undefined,
  failureAttemptCount: number | undefined,
  coalescedRequestCount: number | undefined,
  lastRenderDurationMs: number | undefined,
  maxRenderDurationMs: number | undefined,
  lastRenderFailureCode: string | null | undefined
): string =>
  `render attempts ${attemptCount ?? 0} success ${successCount ?? 0} failed ${failureAttemptCount ?? 0} coalesced ${coalescedRequestCount ?? 0} last ${lastRenderDurationMs ?? 0}ms max ${maxRenderDurationMs ?? 0}ms last failure ${lastRenderFailureCode || "none"}`;

const toSupportNetworkEvidence = (
  network: Omit<SupportNetworkEvidence, "reported"> | null | undefined
): SupportNetworkEvidence => (network ? { reported: true, ...network } : { reported: false });

const readFlattenedSupportNetworkEvidence = (value: unknown): SupportNetworkEvidence => {
  if (!value || typeof value !== "object") {
    return { reported: false };
  }

  const network = value as FlattenedSupportNetworkEvidence;
  return {
    reported: network.nativeRuntimeNetworkReported === true,
    status: network.nativeRuntimeNetworkStatus,
    transport: network.nativeRuntimeNetworkTransport,
    constrained: network.nativeRuntimeNetworkConstrained,
    metered: network.nativeRuntimeNetworkMetered,
    expensive: network.nativeRuntimeNetworkExpensive,
    downstreamKbps: network.nativeRuntimeNetworkDownstreamKbps,
    upstreamKbps: network.nativeRuntimeNetworkUpstreamKbps,
    changeCount: network.nativeRuntimeNetworkChangeCount,
    changedAt: network.nativeRuntimeNetworkChangedAt,
    sampledAt: network.nativeRuntimeNetworkSampledAt
  };
};

const formatSupportNetworkEvidence = (network: SupportNetworkEvidence): string => {
  if (!network.reported) {
    return "not reported";
  }

  return [
    `${network.status || "unknown"} / ${network.transport || "unknown"}`,
    `bandwidth down ${formatSupportNetworkBandwidth(network.downstreamKbps)} / up ${formatSupportNetworkBandwidth(network.upstreamKbps)}`,
    `constrained ${formatSupportNetworkBoolean(network.constrained)} / metered ${formatSupportNetworkBoolean(network.metered)} / expensive ${formatSupportNetworkBoolean(network.expensive)}`,
    `switches ${formatSupportNetworkCount(network.changeCount)}`,
    `changed ${formatSupportNetworkTimestamp(network.changedAt)}`,
    `sampled ${formatSupportNetworkTimestamp(network.sampledAt)}`
  ].join(" / ");
};

const formatSupportNetworkBandwidth = (value: number | undefined): string =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? `${value} kbps` : "unknown";

const formatSupportNetworkBoolean = (value: boolean | undefined): string =>
  value === undefined ? "unknown" : value ? "yes" : "no";

const formatSupportNetworkCount = (value: number | undefined): string =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? String(value) : "unknown";

const formatSupportNetworkTimestamp = (value: number | undefined): string => {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return "not recorded";
  }
  const timestamp = new Date(value);
  return Number.isFinite(timestamp.getTime()) ? timestamp.toISOString() : "not recorded";
};

const formatValidationEvidenceRunManifest = (
  manifest: StreamDiagnostics["validationEvidence"]["runManifest"]
): string => {
  if (manifest.length === 0) {
    return "-";
  }

  return manifest
    .map((run) => {
      const scopeStatus = run.eligible ? "eligible" : run.matchesScope ? "stale" : "out-of-scope";
      return [
        `${run.devicePlatform} ${run.result} ${scopeStatus}`,
        `device ${run.physicalDevice ? "physical" : run.physicalDeviceStatus}`,
        `build ${run.appBuild}`,
        `${run.targetPlatform}/${run.transport}`,
        `${run.ageDays}d`,
        run.fingerprint,
        `scene ${run.sceneFingerprint || "-"}`,
        `native ${run.nativeRuntimeStatus ?? "-"} ${run.nativeRuntimePlatform ?? "-"} ${run.nativeRuntimeCompositionStatus ?? "-"} network ${formatSupportNetworkEvidence(readFlattenedSupportNetworkEvidence(run))} continuity ${run.nativeRuntimeContinuityStatus ?? "unknown"} incidents ${run.nativeRuntimeVideoStallCount} video ${run.nativeRuntimeAudioStallCount} audio max ${run.nativeRuntimeMaxVideoStallDurationMs}ms/${run.nativeRuntimeMaxAudioStallDurationMs}ms encoders ${run.nativeRuntimeVideoEncoderBackend ?? "-"}/${run.nativeRuntimeAudioEncoderBackend ?? "-"} probe ${run.nativeRuntimeEncoderProbeStatus ?? "-"} ${run.nativeRuntimeEncoderProbeVideoBackend ?? "-"}/${run.nativeRuntimeEncoderProbeAudioBackend ?? "-"} active instances ${run.nativeRuntimeEncoderProbeActiveEncoderInstancesVerified ? "verified" : "unverified"} encoded ${run.nativeRuntimeEncoderProbeVideoEncodedOutputCount}/${run.nativeRuntimeEncoderProbeAudioEncodedOutputCount} configured ${run.nativeRuntimeEncoderProbeVideoConfigured ? "video" : "no-video"}/${run.nativeRuntimeEncoderProbeAudioConfigured ? "audio" : "no-audio"} output ${run.nativeRuntimeEncoderProbeVideoWidth}x${run.nativeRuntimeEncoderProbeVideoHeight}@${run.nativeRuntimeEncoderProbeVideoFps} requested ${run.requestedVideoWidth}x${run.requestedVideoHeight}@${run.requestedVideoFps} exact ${run.nativeRuntimeEncoderProbeMatchesRequestedOutput ? "yes" : "no"} frames ${run.nativeRuntimeSentVideoFrames}/${run.nativeRuntimeSentAudioFrames} bytes ${run.nativeRuntimeBytesWritten} playback ${run.nativeRuntimePlaybackCaptureStatus ?? "-"} ${run.nativeRuntimePlaybackCaptureBackend ?? "-"} ${run.nativeRuntimePlaybackCaptureSampleRate}Hz captured ${run.nativeRuntimePlaybackCapturedFrames} dropped ${run.nativeRuntimePlaybackDroppedFrames} underrun ${run.nativeRuntimePlaybackUnderrunFrames} buffered ${run.nativeRuntimePlaybackBufferedFrames} publisher congested ${run.nativeRuntimeCongested ? "yes" : "no"} queue ${run.nativeRuntimeQueuedItems}/${run.nativeRuntimeCacheSize} drops ${run.nativeRuntimeDroppedVideoFrames} video ${run.nativeRuntimeDroppedAudioFrames} audio frame interval ${run.nativeRuntimeVideoFrameIntervalSampleCount} avg ${run.nativeRuntimeVideoFrameIntervalAverageMs}ms max ${run.nativeRuntimeVideoFrameIntervalMaxMs}ms jitter ${run.nativeRuntimeVideoFrameIntervalJitterMs}ms overlays applied ${run.nativeRuntimeCompositionAppliedCount}${formatKinds(run.nativeRuntimeCompositionAppliedKinds)} skipped ${run.nativeRuntimeCompositionSkippedCount}${formatKinds(run.nativeRuntimeCompositionSkippedKinds)} assets ${run.nativeRuntimeStillImageAssetLoadedCount}/${run.nativeRuntimeStillImageAssetCount} decoded ${run.nativeRuntimeStillImageAssetDecodedCount} decoded pixels ${run.nativeRuntimeStillImageAssetDecodedPixelCount} composited ${run.nativeRuntimeStillImageAssetCompositedCount} composited pixels ${run.nativeRuntimeStillImageAssetCompositedPixelCount} runtime ${run.nativeRuntimeCompositorBackend ?? "-"} ${run.nativeRuntimeCompositedFrameCount} frames ${run.nativeRuntimeDroppedFrameCount} dropped ${run.nativeRuntimeCompositionFailureCount} failures live reloads ${run.nativeRuntimeLiveRenderGraphReloadCount} rejected ${run.nativeRuntimeLiveRenderGraphRejectedUpdateCount} app-group ${run.nativeRuntimeStillImageAssetAppGroupLoadedCount}/${run.nativeRuntimeStillImageAssetAppGroupCount} loaded ${run.nativeRuntimeStillImageAssetAppGroupDecodedCount} decoded pixels ${run.nativeRuntimeStillImageAssetAppGroupDecodedPixelCount} ${run.nativeRuntimeStillImageAssetAppGroupCompositedCount} composited pixels ${run.nativeRuntimeStillImageAssetAppGroupCompositedPixelCount} missing ${run.nativeRuntimeStillImageAssetMissingCount} live2d ${run.nativeRuntimeLive2dActivePoseCount}/${run.nativeRuntimeLive2dSourceCount} payloads ${run.nativeRuntimeLive2dPosePayloadCount} missing ${run.nativeRuntimeLive2dMissingPoseCount} vrm ${run.nativeRuntimeVrmActivePoseCount}/${run.nativeRuntimeVrmSourceCount} payloads ${run.nativeRuntimeVrmPosePayloadCount} missing ${run.nativeRuntimeVrmMissingPoseCount} renderer ${run.nativeRuntimeVrmRendererStatus ?? "-"} ${run.nativeRuntimeVrmRendererBackend ?? "-"} rendered ${run.nativeRuntimeVrmRenderedSourceCount}/${run.nativeRuntimeVrmSourceCount} models ${run.nativeRuntimeVrmModelLoadedCount} versions ${run.nativeRuntimeVrmModelVersions.join("/") || "-"} bones ${run.nativeRuntimeVrmHumanoidBoneCount} expressions ${run.nativeRuntimeVrmExpressionCount} mesh primitives ${run.nativeRuntimeVrmMeshPrimitiveCount} triangles ${run.nativeRuntimeVrmTrianglePrimitiveCount} unsupported modes ${run.nativeRuntimeVrmUnsupportedPrimitiveModeCount} skinned ${run.nativeRuntimeVrmSkinnedMeshPrimitiveCount} skin joints ${run.nativeRuntimeVrmSkinJointCount} position accessors ${run.nativeRuntimeVrmPositionAccessorCount} normals ${run.nativeRuntimeVrmNormalAccessorCount} uvs ${run.nativeRuntimeVrmTexcoordAccessorCount} vertices ${run.nativeRuntimeVrmVertexCount} indices ${run.nativeRuntimeVrmIndexCount} bounds ${run.nativeRuntimeVrmBoundsAccessorCount} skin attrs ${run.nativeRuntimeVrmSkinningAttributePrimitiveCount} morphs ${run.nativeRuntimeVrmMorphTargetCount} materials ${run.nativeRuntimeVrmMaterialCount} transparent materials ${run.nativeRuntimeVrmTransparentMaterialCount} textures ${run.nativeRuntimeVrmTextureCount} images ${run.nativeRuntimeVrmImageCount} unsupported image mimes ${run.nativeRuntimeVrmUnsupportedImageMimeCount} pose bones ${run.nativeRuntimeVrmPoseBoneAppliedCount}/${run.nativeRuntimeVrmPoseBoneCount} unsupported ${run.nativeRuntimeVrmPoseBoneUnsupportedCount} pose expressions ${run.nativeRuntimeVrmPoseExpressionAppliedCount}/${run.nativeRuntimeVrmPoseExpressionCount} unsupported ${run.nativeRuntimeVrmPoseExpressionUnsupportedCount} missing ${run.nativeRuntimeVrmRenderMissingCount} failed ${run.nativeRuntimeVrmRenderFailureCount}`,
        `vrm ${formatVrmRenderTelemetry(run.nativeRuntimeVrmRenderAttemptCount, run.nativeRuntimeVrmRenderSuccessCount, run.nativeRuntimeVrmRenderFailureAttemptCount, run.nativeRuntimeVrmRenderCoalescedRequestCount, run.nativeRuntimeVrmLastRenderDurationMs, run.nativeRuntimeVrmMaxRenderDurationMs, run.nativeRuntimeVrmLastRenderFailureCode)}`,
        `avatar landmarks ${Math.round(run.faceTrackingFaceLandmarkConfidence * 100)}% ${run.faceTrackingFaceLandmarkReady ? "ready" : "not-ready"} attenuation motion ${Math.round(run.faceTrackingLandmarkMotionScale * 100)}% controls ${Math.round(run.faceTrackingFaceControlScale * 100)}% prepared ${run.faceTrackingPreparedPngTuberCount} vrm ${run.faceTrackingVisibleVrmCount} renderer ${run.faceTrackingNativeVrmRendererReady ? "ready" : "not-ready"} moving ${run.faceTrackingActiveMotionCount} rig ${run.faceTrackingRigQualityScore}/100 ${run.faceTrackingRigQualityGrade ?? "blocked"} high fidelity ${run.faceTrackingRigHighFidelityScore}/100 ${run.faceTrackingRigHighFidelityGrade ?? "blocked"} parts ${run.faceTrackingRigPartSeparationScore}/100 depth ${run.faceTrackingRigDepthContinuityScore}/100 semantic ${run.faceTrackingRigSemanticSegmentScore}/100 eye-mouth ${run.faceTrackingRigEyeMouthSegmentScore}/100 anchors ${run.faceTrackingRigHorizontalAnchorScore}/100`,
        `hold ${run.monitorHoldStatus ?? "-"} samples ${run.monitorHoldSampleCount} duration ${run.monitorHoldDurationSeconds}s stability ${run.monitorHoldStability ?? "-"} bitrate ${run.monitorHoldAverageBitrateKbps}/${run.monitorHoldMinimumBitrateKbps} fps ${run.monitorHoldAverageFps}/${run.monitorHoldMinimumFps} drops ${run.monitorHoldDroppedFrameIncrease} reconnects ${run.monitorHoldObservedReconnectAttempts}`,
        `audio ${run.audioStatus ?? "-"} route ${run.audioOutputRoute ?? "-"} native ${run.audioNativeMonitorRoute || "-"} match ${run.audioNativeMonitorRouteMatchesOutput ? "yes" : "no"} monitor frames ${run.audioNativeMonitorWrittenFrames}/${run.audioNativeMonitorDroppedFrames} buffers ${run.audioNativeMonitorWrittenBuffers}/${run.audioNativeMonitorDroppedBuffers} headphones ${run.audioNativeMonitorHeadphonesConnected ? "yes" : "no"} latency ${run.audioMonitorLatencyMs === null ? "-" : `${run.audioMonitorLatencyMs}ms`}/${run.audioMonitorLatencyBudgetMs}ms ${run.audioMonitorLatencyStatus ?? "-"} source ${run.audioMonitorLatencySource || "-"} tuning ${run.audioMonitorTuningNote || "-"} bluetooth ${run.audioBluetoothRoute ? "yes" : "no"} reviewed ${run.audioBluetoothTuningReviewed ? "yes" : "no"}`,
        `chat ${run.chatReadoutStatus ?? "-"} platform ${run.chatReadoutPlatformChatEnabled ? "on" : "off"} reader ${run.chatReadoutReaderEnabled ? "on" : "off"} ${run.chatReadoutConnectionPhase || "-"} ${run.chatReadoutConnectionLabel || "-"} spoken ${run.chatReadoutSpokenMessageCount} failed ${run.chatReadoutSpeechFailureCount}`,
        `quality ${run.qualityAutomationStatus ?? "-"} live ${run.qualityAutomationLiveUpdateCount} next ${run.qualityAutomationNextTargetCount} failed ${run.qualityAutomationFailureCount} native owner ${run.nativeRuntimeControlOwner ?? "none"} state ${run.nativeRuntimeControllerState ?? "-"} baseline/effective/floor ${run.nativeRuntimeBaselineTargetKbps ?? 0}/${run.nativeRuntimeEffectiveTargetKbps ?? 0}/${run.nativeRuntimeFloorTargetKbps ?? 0} kbps pending ${run.nativeRuntimePendingTargetKbps ?? 0} reductions ${run.nativeRuntimeAutomaticReductionCount ?? 0} restorations ${run.nativeRuntimeAutomaticRestorationCount ?? 0} decision ${run.nativeRuntimeLastDecisionAt || "-"}`,
        `dashboard ${run.platformPublishingPlatform ?? "-"} ${run.platformPublishingStatus ?? "-"}/${run.platformPublishingFreshnessStatus ?? "-"} checked ${run.platformPublishingCheckedAt || "-"} age ${run.platformPublishingFreshnessAgeMinutes ?? "-"}m observed ${run.platformPublishingObservedAgeMinutes ?? "-"}m youtube broadcast ${run.platformPublishingYoutubeHasBroadcastId ? "yes" : "no"} ${run.platformPublishingYoutubeBroadcastStatus || "-"} bound ${run.platformPublishingYoutubeBoundStreamId || "-"} privacy ${run.platformPublishingYoutubeBroadcastPrivacyStatus || "-"} stream ${run.platformPublishingYoutubeHasStreamId ? "yes" : "no"} ${run.platformPublishingYoutubeStreamStatus || "-"} health ${run.platformPublishingYoutubeHealthStatus || "-"} issues ${run.platformPublishingYoutubeHealthIssueCount} twitch ${run.platformPublishingTwitchLiveStatus || "-"} started ${run.platformPublishingTwitchStartedAt || "-"} category ${run.platformPublishingTwitchHasCategoryId ? "yes" : "no"} ${run.platformPublishingTwitchChannelCategory || "-"} (${run.platformPublishingTwitchChannelCategoryId || "-"}) title ${run.platformPublishingTwitchChannelTitle || "-"} language ${run.platformPublishingTwitchChannelLanguage || "-"} viewers ${run.platformPublishingTwitchViewerCount}`
      ].join(" ");
    })
    .join(" | ");
};

const summarizePublicLaunchConfirmationEvents = (
  events: StreamSessionEvent[]
): {
  count: number;
  lastStatus: "confirmed" | "cancelled" | "none";
  lastAt: string | null;
  lastMessage: string;
} => {
  const confirmationEvents = events.filter(
    (event) => event.kind === "safety" && (event.title === "Public launch confirmed" || event.title === "Public launch cancelled")
  );
  const lastEvent = confirmationEvents[confirmationEvents.length - 1];
  if (!lastEvent) {
    return {
      count: 0,
      lastStatus: "none",
      lastAt: null,
      lastMessage: ""
    };
  }

  return {
    count: confirmationEvents.length,
    lastStatus: lastEvent.title === "Public launch confirmed" ? "confirmed" : "cancelled",
    lastAt: lastEvent.at,
    lastMessage: lastEvent.message
  };
};

const countSources = (sources: SceneSource[]): Record<SourceKind, number> => {
  const counts: Record<SourceKind, number> = {
    screen: 0,
    pngtuber: 0,
    live2d: 0,
    vrm: 0,
    image: 0,
    solid: 0,
    text: 0,
    chat: 0,
    "layered-rig": 0
  };

  for (const source of sources) {
    counts[source.kind] += 1;
  }

  return counts;
};

const createChatOverlayEvidenceSummary = (
  scene: SceneDocument,
  readiness: Pick<ReadinessReport, "issues">
): {
  status: "pass" | "warn" | "fail" | "info";
  sourceCount: number;
  visibleSourceCount: number;
  transparentVisibleSourceCount: number;
  urlRedactionDisabledCount: number;
  opaqueBackgroundIssueCount: number;
  layoutRiskIssueCount: number;
  safeAreaIssueCount: number;
  avatarOverlapIssueCount: number;
  summary: string;
  recommendation: string;
} => {
  const chatSources = scene.sources.filter((source): source is ChatOverlaySource => source.kind === "chat");
  const visibleChatSources = chatSources.filter((source) => source.visible);
  const urlRedactionDisabledCount = visibleChatSources.filter((source) => !source.redactUrls).length;
  const transparentVisibleSourceCount = visibleChatSources.filter((source) => source.backgroundOpacity === 0).length;
  const opaqueBackgroundIssueCount = readiness.issues.filter(
    (issue) => issue.code === "scene-chat-overlay-background-opaque"
  ).length;
  const layoutRiskIssueCount = readiness.issues.filter(
    (issue) => issue.code === "scene-chat-overlay-layout-risk"
  ).length;
  const safeAreaIssueCount = readiness.issues.filter(
    (issue) => issue.code === "scene-chat-overlay-safe-area-risk"
  ).length;
  const avatarOverlapIssueCount = readiness.issues.filter(
    (issue) => issue.code === "scene-chat-overlay-avatar-overlap-risk"
  ).length;
  const blockingIssueCount = readiness.issues.filter(
    (issue) => issue.severity === "error" && issue.code.startsWith("scene-chat-overlay-")
  ).length;
  const hasChatOverlayWarning =
    opaqueBackgroundIssueCount > 0 ||
    urlRedactionDisabledCount > 0 ||
    layoutRiskIssueCount > 0 ||
    safeAreaIssueCount > 0 ||
    avatarOverlapIssueCount > 0;
  const status =
    blockingIssueCount > 0
      ? "fail"
      : hasChatOverlayWarning
        ? "warn"
        : visibleChatSources.length > 0
          ? "pass"
        : "info";

  return {
    status,
    sourceCount: chatSources.length,
    visibleSourceCount: visibleChatSources.length,
    transparentVisibleSourceCount,
    urlRedactionDisabledCount,
    opaqueBackgroundIssueCount,
    layoutRiskIssueCount,
    safeAreaIssueCount,
    avatarOverlapIssueCount,
    summary: createChatOverlaySummary({
      sourceCount: chatSources.length,
      visibleSourceCount: visibleChatSources.length,
      blockingIssueCount,
      urlRedactionDisabledCount,
      opaqueBackgroundIssueCount,
      layoutRiskIssueCount,
      safeAreaIssueCount,
      avatarOverlapIssueCount
    }),
    recommendation: createChatOverlayRecommendation({
      sourceCount: chatSources.length,
      visibleSourceCount: visibleChatSources.length,
      blockingIssueCount,
      urlRedactionDisabledCount,
      opaqueBackgroundIssueCount,
      layoutRiskIssueCount,
      safeAreaIssueCount,
      avatarOverlapIssueCount
    })
  };
};

const createChatOverlaySummary = ({
  sourceCount,
  visibleSourceCount,
  blockingIssueCount,
  urlRedactionDisabledCount,
  opaqueBackgroundIssueCount,
  layoutRiskIssueCount,
  safeAreaIssueCount,
  avatarOverlapIssueCount
}: {
  sourceCount: number;
  visibleSourceCount: number;
  blockingIssueCount: number;
  urlRedactionDisabledCount: number;
  opaqueBackgroundIssueCount: number;
  layoutRiskIssueCount: number;
  safeAreaIssueCount: number;
  avatarOverlapIssueCount: number;
}): string => {
  if (blockingIssueCount > 0) {
    return `${blockingIssueCount} chat overlay blocker${blockingIssueCount === 1 ? " remains" : "s remain"}.`;
  }
  if (urlRedactionDisabledCount > 0) {
    return `${urlRedactionDisabledCount} visible chat overlay${urlRedactionDisabledCount === 1 ? "" : "s"} can display raw URLs.`;
  }
  if (opaqueBackgroundIssueCount > 0) {
    return `${opaqueBackgroundIssueCount} visible chat overlay${opaqueBackgroundIssueCount === 1 ? "" : "s"} use non-transparent backgrounds.`;
  }
  if (layoutRiskIssueCount > 0) {
    return `${layoutRiskIssueCount} visible chat overlay${layoutRiskIssueCount === 1 ? "" : "s"} may clip comments or be unreadable.`;
  }
  if (safeAreaIssueCount > 0) {
    return `${safeAreaIssueCount} visible chat overlay${safeAreaIssueCount === 1 ? "" : "s"} are too close to the program edge.`;
  }
  if (avatarOverlapIssueCount > 0) {
    return `${avatarOverlapIssueCount} visible chat overlay${avatarOverlapIssueCount === 1 ? "" : "s"} overlap the avatar layer.`;
  }
  if (visibleSourceCount > 0) {
    return `${visibleSourceCount}/${sourceCount} chat overlay${sourceCount === 1 ? "" : "s"} visible.`;
  }
  if (sourceCount > 0) {
    return `${sourceCount} chat overlay${sourceCount === 1 ? "" : "s"} configured, but none are visible.`;
  }
  return "No chat overlays are configured in the active scene.";
};

const createChatOverlayRecommendation = ({
  sourceCount,
  visibleSourceCount,
  blockingIssueCount,
  urlRedactionDisabledCount,
  opaqueBackgroundIssueCount,
  layoutRiskIssueCount,
  safeAreaIssueCount,
  avatarOverlapIssueCount
}: {
  sourceCount: number;
  visibleSourceCount: number;
  blockingIssueCount: number;
  urlRedactionDisabledCount: number;
  opaqueBackgroundIssueCount: number;
  layoutRiskIssueCount: number;
  safeAreaIssueCount: number;
  avatarOverlapIssueCount: number;
}): string => {
  if (blockingIssueCount > 0) {
    return "Resolve blocking chat overlay readiness errors and export fresh launch evidence.";
  }
  if (urlRedactionDisabledCount > 0) {
    return "Turn chat overlay URL redaction on before public streams.";
  }
  if (opaqueBackgroundIssueCount > 0) {
    return "Keep chat overlay backgrounds transparent unless the exact lower-third design is validated on device.";
  }
  if (layoutRiskIssueCount > 0) {
    return "Increase the chat box, reduce font size or visible message count, then verify comment readability on a target phone screen.";
  }
  if (safeAreaIssueCount > 0) {
    return "Move chat overlays away from program edges, then verify phone safe areas and platform overlays do not cover comments.";
  }
  if (avatarOverlapIssueCount > 0) {
    return "Move chat overlays away from the avatar or reduce the chat box size, then verify the model remains visible during gameplay.";
  }
  if (visibleSourceCount > 0) {
    return "Keep chat overlay transparency, URL redaction, position, and message limits unchanged for retained launch evidence.";
  }
  if (sourceCount > 0) {
    return "Show the intended chat overlay before public launch, or remove unused hidden chat sources from the scene.";
  }
  return "Add a chat overlay only when comments should appear on the program output.";
};

const formatQualityAdvisorTarget = (target: NonNullable<StreamDiagnostics["qualityAdvisor"]["suggestedTarget"]>): string =>
  `${target.profileName} ${target.width}x${target.height}/${target.fps}fps/${target.videoBitrateKbps}kbps`;

const toSourceSummary = (source: SceneSource): SupportBundleSourceSummary => ({
  id: source.id,
  kind: source.kind,
  name: source.name,
  visible: source.visible,
  locked: source.locked,
  blendMode: source.blendMode,
  transform: source.transform,
  payload: createSceneCompositionSourcePayloadSummary(source)
});

const formatSourceCounts = (sourceCounts: Record<SourceKind, number>): string =>
  Object.entries(sourceCounts)
    .map(([kind, count]) => `${kind} ${count}`)
    .join(", ");
