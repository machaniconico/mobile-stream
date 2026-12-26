import { MobileCollapsibleSection, type DisclosureOptions } from "./MobileCollapsibleSection";
import { redactSecretsFromText } from "../domain/persistencePrivacy";
import { MobileChatPronunciationControls, MobileChatAuthorMuteButton } from "./MobileChatPronunciationControls";
import { isAuthorMuted } from "../domain/chatPronunciation";
import { MobileStudioBackupPanel } from "./MobileStudioBackupPanel";
import { MobileStudioTemplatesPanel } from "./MobileStudioTemplatesPanel";
import type { StudioBackupPanelBinding } from "../native/useStudioBackupController";
import type { StreamTemplatesBinding } from "../native/useStreamTemplates";
import { onboardingCopy, type OnboardingScreenBinding } from "../domain/onboarding";
import { MobileOnboardingBanner } from "./MobileOnboardingBanner";
import { MobileOnboardingWizardModal } from "./MobileOnboardingWizardModal";
import { MobileChatOverlayVisual } from "./MobileChatOverlayVisual";
import { MobileChatOverlayEffectsPanel } from "./MobileChatOverlayEffectsPanel";
import { rgbaFromHex, selectChatOverlayTargetSource, type ChatOverlayEffectsBinding } from "../domain/chatOverlay";
import { MobileLocalTestRecordingPanel } from "./MobileLocalTestRecordingPanel";
import type { LocalTestRecordingPanelBinding } from "../native/useLocalTestRecordingController";
import { MobileLiveQuickControlBar } from "./MobileLiveQuickControlBar";
import { MobileStreamMarkersPanel } from "./MobileStreamMarkersPanel";
import { MobileAvatarExpressionShortcutsPanel } from "./MobileAvatarExpressionShortcutsPanel";
import type { AvatarExpressionControls } from "../native/useAvatarExpressionOverride";
import { MobileSoundboardPanel } from "./MobileSoundboardPanel";
import type { SoundboardPanelBinding } from "../native/useSoundboardController";
import { createDeviceQualityDiagnosisViewModel } from "../domain/deviceQualityDiagnosisView";
import type { DeviceQualityDiagnosisState } from "../domain/deviceQualityDiagnosis";
import {
  type LiveBitrateProps, createQualityEditorModel, parseVideoBitrateInput, customQualityPresetErrorMessage,
  QUALITY_EDITOR_MIN_TOUCH_SIZE, stepVideoBitrateKbps
} from "../domain/qualitySettingsEditor";
import {
  type SaveCustomQualityPresetFailure, customQualityPresetNameMaxLength,
  saveCustomQualityPreset, applyCustomQualityPreset, deleteCustomQualityPreset
} from "../domain/profiles";
import { AccessibilityInfo, Alert, BackHandler, Image, Platform, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View, useWindowDimensions, type LayoutChangeEvent } from "react-native";
import { useEffect, useLayoutEffect, useRef, useState, type ComponentRef, type ReactNode, type Ref } from "react";
import { SafeAreaView } from "react-native-safe-area-context";
import { useCaptionLanguageEditor } from "../app/useCaptionLanguageEditor";
import { isConfirmedAndroidIdle } from "./nativeSnapshotSequence";
import type { AvatarExpression, AvatarRuntimeState } from "../domain/avatar";
import {
  createAvatarIllustrationRigTuningSummary,
  type AvatarIllustrationRigQualityGrade
} from "../domain/avatarIllustrationRigQuality";
import { describeAudioMonitorRoute, type AudioMonitorRouteReadout, type AudioRouteState } from "../domain/audioRoute";
import { createDiagnosticRedactionSecrets } from "../domain/diagnosticSecrets";
import {
  normalizeMutedWordsInput,
  pinLatestChatMessage,
  selectRichChatOverlayMessages,
  type ChatReaderSettings,
  type ChatReaderState
} from "../domain/chatReader";
import type { FaceTrackingRuntimeState } from "../domain/faceTracking";
import type { EncoderCompatibilityState } from "../domain/encoderCompatibility";
import type { EvidencePersistenceSnapshot } from "../domain/evidencePersistence";
import {
  selectEffectiveEncoderOutput,
  type EffectiveEncoderOutput
} from "../domain/effectiveEncoderOutput";
import type { LiveCaptionSettings, LiveCaptionState } from "../domain/liveCaption";
import type { PlatformChatAuthSession, PlatformChatConnectionState } from "../domain/platformChatConnection";
import type {
  PlatformChatOAuthCredentialStore,
  PlatformChatOAuthFlow,
  PlatformChatOAuthSettings,
  TwitchDeviceCodeOAuthFlow
} from "../domain/platformChatOAuth";
import type { YouTubeBroadcastTransitionStatus } from "../domain/platformPublishing";
import {
  applyPlatformQualityRecommendation,
  createPlatformQualityRecommendation
} from "../domain/platformQualityRecommendation";
import {
  assessPlatformPublishingFreshness,
  type PlatformPublishingFreshness,
  type PlatformPublishingFreshnessStatus
} from "../domain/platformPublishingFreshness";
import {
  createPublicLaunchChecklist,
  type PublicLaunchChecklist,
  type PublicLaunchChecklistItemStatus
} from "../domain/publicLaunchChecklist";
import { getPlatformStreamKeyOperationInfo, resolvePlatformStreamKeyOperationPlatform } from "../domain/platformStreamKeys";
import {
  createYouTubeBroadcastTransitionPreflightReport,
  type PlatformPublishingPreflightReport
} from "../domain/platformPublishingPreflight";
import type {
  BroadcastMixerChannelId,
  DestinationPresetId,
  MicEffectPresetId,
  QualityOrientation,
  QualitySettingsUpdate,
  StudioProfile,
  StreamProtocol
} from "../domain/profiles";
import { getPlatformChatConnectionStatus, type PlatformChatSettings } from "../domain/platformChat";
import {
  applyCustomQualitySettings,
  applyDestinationPreset,
  applyMicEffectPreset,
  applyQualityOrientation,
  broadcastMixerChannels,
  destinationPresets,
  getMicEffectPreset,
  getQualityOrientation,
  getQualityResolutionOptions,
  markDestinationCustom,
  matchesQualityPreset,
  micEffectPresets,
  qualityFrameRateOptions,
  qualityProfiles,
  qualitySettingsLimits,
  redactStreamKey,
  selectQualityPresetPreservingOrientation,
  serverUrlWithProtocol
} from "../domain/profiles";
import type { ReadinessIssue, ReadinessReport } from "../domain/readiness";
import {
  addSource,
  activateTimedTextSource,
  applyQuickTextOverlayDeckCue,
  applyQuickTextOverlayPreset,
  applyTextOverlayPresetStyle,
  createQuickTextOverlayDeck,
  createSource,
  createTextOverlayPresetSource,
  placeLiveCaptionPreset,
  createTextOverlayRuntimeStatus,
  defaultAvatarIllustrationRig,
  defaultAvatarMotion,
  defaultQuickTextOverlayDeckInput,
  hideTextOverlays,
  manualTextOverlayPresets,
  quickTextOverlayDurationPresets,
  quickTextOverlayPresetActions,
  quickTextOverlayPresetGroups,
  queueTimedTextOverlay,
  reorderSource,
  setLocked,
  setVisibility,
  showPersistentTextOverlay,
  showTimedTextOverlay,
  toRenderGraph,
  updateQuickTextOverlayDeckInput,
  updateSource,
  updateTransform,
  type AvatarIllustrationRig,
  type AvatarIllustrationRigInferenceInput,
  type AvatarMotion,
  type CaptionOverlayCue,
  type ManualTextOverlayPresetId,
  type QuickTextOverlayPresetAction,
  type QuickTextOverlayPresetId,
  type SceneDocument,
  type RenderNode,
  type SceneSource,
  type SceneTemplateId,
  type SceneTransitionKind,
  type SceneTransitionPreview,
  type SceneTransitionSettings,
  type TextSourceAlign,
  type TextSourceContentSource,
  type TextSourceMode,
  type TextSourceTimerMode,
  type TextSourceVisibilityMode,
  type TextOverlayRuntimeStatus,
  type TextOverlayPresetId,
  type SourceKind
} from "../domain/scene";
import type { StreamOperationStatus } from "../domain/streamOperation";
import { formatNativeSceneTransitionMetric } from "../domain/nativeSceneTransition";
import { formatLive2DPoseMetricLabel } from "../domain/live2dRendererEvidence";
import type { StreamHealthSample } from "../domain/streamHealthHistory";
import {
  createStreamStartPreflightReport,
  type StreamStartPreflightReport
} from "../domain/streamStartPreflight";
import {
  createStreamDiagnosticReport,
  createStreamDiagnostics,
  formatBroadcastPcmMeter,
  formatStreamDiagnosticReport,
  type StreamDiagnostics
} from "../domain/streamDiagnostics";
import {
  localizeDiagnosticCheck,
  localizeDiagnosticSummary,
  localizeDisplayStatusMessage,
  localizePlatformPublishingPreflight,
  localizePlatformQualityRecommendation,
  localizeQualityAdvisor,
  localizeQualityIncidentSummary,
  localizeReadinessIssueMessage,
  localizeStreamStartPreflight,
  qualityAdvisorActionLabel,
  redactDisplayText
} from "../domain/japaneseDisplayMessages";
import { createStreamAnnouncementPreview } from "../domain/streamAnnouncement";
import { isValidDiscordWebhookUrl } from "../domain/streamAnnouncementAutoPost";
import { applyStreamQualityAdvisorTarget } from "../domain/streamQualityAdvisor";
import type { StreamQualityAutomationDecision } from "../domain/streamQualityAutomation";
import type { StreamSessionEvent } from "../domain/streamSessionLog";
import type { StreamAudioLevelSample, StreamSessionSummary } from "../domain/streamSessionSummary";
import {
  createStreamValidationAudioMonitorPreview,
  createStreamValidationNativeRuntimePreview,
  createStreamValidationRun,
  invalidMonitorLatencyMessage,
  parseMonitorLatencyInput,
  formatStreamValidationRunAudioLabel,
  type StreamValidationDevicePlatform,
  type StreamValidationFeatureStatus,
  type StreamValidationRun,
  type StreamValidationRunResult
} from "../domain/streamValidationEvidence";
import type { NativeEngineSnapshot } from "../native/LiveCasterNative";
import { getChatSpeechStopMessage, useChatSpeechStopAnnouncement, type ChatSpeechStopStatus } from "../native/ChatSpeechEngine";
import {
  createSupportBundle,
  formatSupportBundle
} from "../domain/supportBundle";
import {
  analyzeStillImageAsset,
  discardLive2DModelAsset,
  pickLive2DModelAsset,
  pickStillImageAsset,
  pickVrmModelAsset,
  prepareLive2DModelAsset,
  prepareStillImageAsset,
  prepareVrmModelAsset
} from "./sceneStore";
import {
  applyPreparedStillImageAssetIfCurrent,
  applyStillImageAutoRigIfCurrent,
  type StillImageRigInferenceInput
} from "./stillImageAssetWorkflow";
import { LatestSceneCoordinator } from "./latestSceneCoordinator";
import {
  applyPreparedLive2DAssetIfCurrent,
  isLive2DModelAssetReferenced
} from "./live2dAssetWorkflow";
import { applyPreparedVrmAssetIfCurrent } from "./vrmAssetWorkflow";
import {
  type LayeredRigIllustration,
  describeLayeredRigGenerationError,
  describeLayeredRigImportError,
  runLayeredRigImport,
  runLayeredRigPackageRemoval,
  type LayeredRigImportDeps
} from "./layeredRigAssetWorkflow";
import {
  createLayeredRigImportPanelModel,
  getAddableSourceKinds,
  isLayeredRigImportPending,
  LAYERED_RIG_IMPORT_PHASE_TEXT,
  type LayeredRigImportMethod,
  type LayeredRigImportOperation
} from "./layeredRigImportUi";
import {
  discardLayeredRigPackage,
  isLayeredRigGenerationSupported,
  isLayeredRigImportSupported,
  isLayeredRigZipImportSupported,
  isMobileLayeredRigEnabled,
  pickLayeredRigIllustration,
  pickLayeredRigPackage,
  pickLayeredRigZipPackage,
  stageGeneratedLayeredRigZip
} from "./layeredRigPackageStore";
import { LayeredRigImportPanel } from "./LayeredRigImportPanel";
import {
  createAnchorEditor, finishRegeneration, sameTarget, startRegeneration, type AnchorEditor, type AnchorTarget
} from "./layeredRigAnchorEditorModel";
import { runSingleImageLayeredRigAssetWorkflow, type SingleImageOutcome } from "./singleImageLayeredRigAssetWorkflow";
import { MobileStillImageAvatarPreview, MobileStillImageRecoveryList } from "./MobileStillImageAvatarPreview";
import {
  hasMobileStillImageSourceFailed,
  reportMobileStillImageSourceLoad,
  retryMobileStillImageSourceLoad,
  type MobileStillImageLoadPhase,
  type MobileStillImageSourceLoads
} from "./mobileStillImageMeshPreview";
import { MobileStillImageRigMapCard } from "./MobileStillImageRigMapCard";
import { isMobileVoicePitchSignalsmithEnabled } from "./voicePitchEngineNative";
import { createVoicePitchEnginePanelModel } from "./voicePitchEngineUi";
import { VoicePitchEnginePanel } from "./VoicePitchEnginePanel";

interface MobileStudioScreenProps extends LiveBitrateProps {
  studioBackup?: StudioBackupPanelBinding;
  streamTemplates?: StreamTemplatesBinding;
  onboarding?: OnboardingScreenBinding;
  localTestRecording?: LocalTestRecordingPanelBinding;
  soundboard?: SoundboardPanelBinding;
  scene: SceneDocument;
  programScene?: SceneDocument;
  expressionShortcuts: AvatarExpressionControls;
  scenes: SceneDocument[];
  activeSceneId: string;
  sceneTransitionSettings: SceneTransitionSettings;
  sceneTransitionPreview: SceneTransitionPreview | null;
  profile: StudioProfile;
  selectedSourceId: string;
  snapshot: NativeEngineSnapshot;
  streamSessionEvents: StreamSessionEvent[];
  streamHealthSamples: StreamHealthSample[];
  streamSessionSummaries: StreamSessionSummary[];
  streamSessionSummaryPending: boolean;
  streamSessionMicExpected: boolean;
  audioLevelSamples: StreamAudioLevelSample[];
  streamValidationRuns: StreamValidationRun[];
  evidencePersistence: EvidencePersistenceSnapshot;
  qualityAutomationDecision: StreamQualityAutomationDecision;
  operationStatus: StreamOperationStatus | null;
  encoderCompatibility: EncoderCompatibilityState;
  streamAnnouncementPromptNonce: number;
  streamAnnouncementAutoPostStatus: string;
  streamAnnouncementWebhookStorageNotice: string;
  readiness: ReadinessReport;
  liveCaption: LiveCaptionState;
  liveCaptionCues: CaptionOverlayCue[];
  chatOverlayEffects?: ChatOverlayEffectsBinding;
  chatReader: ChatReaderState;
  chatReadoutStopStatus: ChatSpeechStopStatus;
  platformChat: PlatformChatSettings;
  platformChatAuth: PlatformChatAuthSession;
  platformChatOAuth: PlatformChatOAuthSettings;
  platformChatOAuthCredentials: PlatformChatOAuthCredentialStore;
  platformChatOAuthFlow: PlatformChatOAuthFlow | null;
  twitchDeviceOAuthFlow: TwitchDeviceCodeOAuthFlow | null;
  platformChatOAuthStatus: string;
  platformStreamKeyStatus: string;
  platformPublishingStatus: string;
  platformApiOperationLabel: string | null;
  platformChatConnection: PlatformChatConnectionState;
  audioRoute: AudioRouteState;
  avatarRuntime: AvatarRuntimeState;
  faceTrackingRuntime: FaceTrackingRuntimeState;
  onSceneChange(scene: SceneDocument): void;
  onSceneSwitch(sceneId: string): void;
  onSceneCreate(templateId: SceneTemplateId): void;
  onSceneDuplicate(): void;
  onSceneTransitionChange(settings: Partial<SceneTransitionSettings>): void;
  deviceQualityDiagnosis?: DeviceQualityDiagnosisState;
  onDeviceQualityDiagnosisRun?(): void;
  onDeviceQualityDiagnosisUndo?(): void;
  onProfileChange(profile: StudioProfile): void;
  onSelectSource(sourceId: string): void;
  onMicLevelChange(level: number): void;
  onExpressionChange(expression: AvatarExpression): void;
  onFaceTrackingCalibrate(): void;
  onEncoderCompatibilityCheck(): void | Promise<void>;
  onStart(): Promise<void>;
  onStop(): Promise<void>;
  onReconnect(): Promise<void>;
  onChatCommentSubmit(author: string, body: string): void;
  onChatCommentPin(messageId: string): void;
  onChatCommentUnpin(): void;
  onChatReaderSettingsChange(settings: Partial<ChatReaderSettings>): void;
  onChatCommentsClear(): void;
  onLiveCaptionSettingsChange(settings: Partial<LiveCaptionSettings>): void;
  onLiveCaptionClear(): void;
  onLiveCaptionTestCue(): void;
  onPlatformChatSettingsChange(settings: Partial<PlatformChatSettings>): void;
  onPlatformChatAuthChange(settings: Partial<PlatformChatAuthSession>): void;
  onPlatformChatOAuthChange(settings: Partial<PlatformChatOAuthSettings>): void;
  onPlatformChatOAuthStart(): void | Promise<void>;
  onTwitchDeviceOAuthStart(): void | Promise<void>;
  onTwitchDeviceOAuthPoll(): void | Promise<void>;
  onPlatformChatOAuthCallbackApply(): void | Promise<void>;
  onPlatformStreamKeyApply(): void | Promise<void>;
  onPlatformPublishingApply(): void | Promise<void>;
  onPlatformPublishingStatusRefresh(): void | Promise<void>;
  onYouTubeBroadcastTransition(status: YouTubeBroadcastTransitionStatus): void | Promise<void>;
  onStreamAnnouncementWebhookTest(): void | Promise<void>;
  onPlatformChatConnect(): void;
  onPlatformChatDisconnect(): void;
  onPlatformChatSampleIngest(): void;
  onClearStreamKey(): void | Promise<void>;
  onPrivacyShieldActivate(): void | Promise<void>;
  onClearStreamSessionSummaries(): void | Promise<void>;
  onEvidencePersistenceRetry(): void | Promise<void>;
  onRecordStreamValidationRun(run: StreamValidationRun): void | Promise<void>;
  onClearStreamValidationRuns(): void | Promise<void>;
}

const sourceLabels: Record<SourceKind, string> = {
  screen: "画面",
  pngtuber: "PNGTuber",
  live2d: "Live2D",
  vrm: "VRM",
  image: "画像",
  solid: "単色",
  text: "テキスト",
  chat: "コメント",
  "layered-rig": "レイヤーリグ"
};

const sourceKinds: SourceKind[] = ["pngtuber", "live2d", "vrm", "chat", "text", "image", "solid"];
const textSourceModes: Array<{ mode: TextSourceMode; label: string }> = [
  { mode: "label", label: "ラベル" },
  { mode: "subtitle", label: "字幕" },
  { mode: "ticker", label: "ティッカー" },
  { mode: "caption", label: "字幕" }
];
const textSourceContentSources: Array<{ contentSource: TextSourceContentSource; label: string }> = [
  { contentSource: "manual", label: "手動入力" },
  { contentSource: "runtime-caption", label: "ライブ字幕" }
];
const textSourceVisibilityModes: Array<{ visibilityMode: TextSourceVisibilityMode; label: string }> = [
  { visibilityMode: "always", label: "常時表示" },
  { visibilityMode: "timed", label: "時間指定" }
];
const textSourceTimerModes: Array<{ timerMode: TextSourceTimerMode; label: string }> = [
  { timerMode: "none", label: "固定文" },
  { timerMode: "countdown", label: "カウントダウン" },
  { timerMode: "uptime", label: "経過時間" }
];
const textOverlayPresets: Array<{ presetId: TextOverlayPresetId; label: string }> = [
  { presetId: "title", label: "タイトル" },
  { presetId: "subtitle", label: "字幕" },
  { presetId: "lower-third", label: "ロワーサード" },
  { presetId: "notice", label: "お知らせ" },
  { presetId: "ticker", label: "ティッカー" },
  { presetId: "badge", label: "バッジ" },
  { presetId: "starting-soon-countdown", label: "開始待機カウントダウン" },
  { presetId: "uptime-badge", label: "配信経過バッジ" },
  { presetId: "live-caption", label: "ライブ字幕" }
];
const textSourceAlignments: TextSourceAlign[] = ["left", "center", "right"];
const sceneTransitionKinds: Array<{ kind: SceneTransitionKind; label: string }> = [
  { kind: "cut", label: "カット" },
  { kind: "fade", label: "フェード" }
];
const expressions: AvatarExpression[] = ["neutral", "happy", "angry", "surprised"];
const streamStatusLabels: Record<string, string> = {
  idle: "待機中",
  preparing: "準備中",
  live: "配信中",
  reconnecting: "再接続中",
  stopping: "停止処理中",
  failed: "失敗"
};

const shareStreamDiagnosticReport = async (
  diagnostics: StreamDiagnostics,
  publicLaunchChecklist: PublicLaunchChecklist,
  secrets: string[] = []
) => {
  const report = createStreamDiagnosticReport(diagnostics, new Date(), publicLaunchChecklist);
  await Share.share({
    title: "MobileLiveCaster 配信診断",
    message: formatStreamDiagnosticReport(report, { secrets })
  });
};

const shareSupportBundle = async ({
  scene,
  profile,
  readiness,
  preflight,
  diagnostics,
  evidencePersistence,
  secrets
}: {
  scene: SceneDocument;
  profile: StudioProfile;
  readiness: ReadinessReport;
  preflight: StreamStartPreflightReport;
  diagnostics: StreamDiagnostics;
  evidencePersistence: EvidencePersistenceSnapshot;
  secrets: string[];
}) => {
  const bundle = createSupportBundle({ scene, profile, readiness, preflight, diagnostics, evidencePersistence });
  await Share.share({
    title: "MobileLiveCaster サポートバンドル",
    message: formatSupportBundle(bundle, { secrets })
  });
};

type VrmRenderabilityLabelMetrics = {
  vrmMeshPrimitiveCount?: number;
  vrmTrianglePrimitiveCount?: number;
  vrmUnsupportedPrimitiveModeCount?: number;
  vrmSkinnedMeshPrimitiveCount?: number;
  vrmSkinJointCount?: number;
  vrmPositionAccessorCount?: number;
  vrmNormalAccessorCount?: number;
  vrmTexcoordAccessorCount?: number;
  vrmVertexCount?: number;
  vrmIndexCount?: number;
  vrmBoundsAccessorCount?: number;
  vrmSkinningAttributePrimitiveCount?: number;
  vrmMorphTargetCount?: number;
  vrmMaterialCount?: number;
  vrmTransparentMaterialCount?: number;
  vrmTextureCount?: number;
  vrmImageCount?: number;
  vrmUnsupportedImageMimeCount?: number;
};

const vrmRenderabilityMetricLabel = (metrics: VrmRenderabilityLabelMetrics): string =>
  `primitives ${metrics.vrmMeshPrimitiveCount ?? 0} triangles ${metrics.vrmTrianglePrimitiveCount ?? 0} unsupported modes ${metrics.vrmUnsupportedPrimitiveModeCount ?? 0} skinned ${metrics.vrmSkinnedMeshPrimitiveCount ?? 0} joints ${metrics.vrmSkinJointCount ?? 0} position ${metrics.vrmPositionAccessorCount ?? 0} normals ${metrics.vrmNormalAccessorCount ?? 0} uvs ${metrics.vrmTexcoordAccessorCount ?? 0} vertices ${metrics.vrmVertexCount ?? 0} indices ${metrics.vrmIndexCount ?? 0} bounds ${metrics.vrmBoundsAccessorCount ?? 0} skin attrs ${metrics.vrmSkinningAttributePrimitiveCount ?? 0} morphs ${metrics.vrmMorphTargetCount ?? 0} materials ${metrics.vrmMaterialCount ?? 0} transparent materials ${metrics.vrmTransparentMaterialCount ?? 0} textures ${metrics.vrmTextureCount ?? 0} images ${metrics.vrmImageCount ?? 0} unsupported image mimes ${metrics.vrmUnsupportedImageMimeCount ?? 0}`;

type VrmRenderTelemetryLabelMetrics = {
  vrmRenderAttemptCount?: number;
  vrmRenderSuccessCount?: number;
  vrmRenderFailureAttemptCount?: number;
  vrmRenderCoalescedRequestCount?: number;
  vrmLastRenderDurationMs?: number;
  vrmMaxRenderDurationMs?: number;
  vrmLastRenderFailureCode?: string;
};

const vrmRenderTelemetryMetricLabel = (metrics: VrmRenderTelemetryLabelMetrics): string =>
  `render attempts ${metrics.vrmRenderAttemptCount ?? 0} success ${metrics.vrmRenderSuccessCount ?? 0} failed ${metrics.vrmRenderFailureAttemptCount ?? 0} coalesced ${metrics.vrmRenderCoalescedRequestCount ?? 0} last ${metrics.vrmLastRenderDurationMs ?? 0}ms max ${metrics.vrmMaxRenderDurationMs ?? 0}ms last failure ${metrics.vrmLastRenderFailureCode || "none"}`;

const live2dPoseMetricLabel = formatLive2DPoseMetricLabel;

const recoveryMetricLabel = (diagnostics: StreamDiagnostics): string => {
  const retryDelay =
    diagnostics.recovery.nextRetryDelayMs === null ? "" : ` / next ${Math.round(diagnostics.recovery.nextRetryDelayMs / 1000)}s`;
  return `${diagnostics.recovery.mode} / ${diagnostics.recovery.attemptsRemaining} retries left${retryDelay}`;
};

const historyMetricLabel = (diagnostics: StreamDiagnostics): string =>
  diagnostics.history.sampleCount === 0
    ? "サンプルなし"
    : `${diagnostics.history.stability} / avg ${diagnostics.history.averageBitrateKbps} kbps / ${diagnostics.history.averageFps} fps`;

const encoderOutputMetricLabel = (diagnostics: StreamDiagnostics): string => {
  const probe = diagnostics.nativeRuntime?.encoderProbe;
  if (!probe) {
    return "有効な証跡なし";
  }
  const configured = probe.videoConfigured && probe.audioConfigured;
  const activeInstancesReady = probe.activeEncoderInstancesVerified === true;
  const encodedOutputReady =
    (probe.videoEncodedOutputCount ?? 0) > 0 && (probe.audioEncodedOutputCount ?? 0) > 0;
  const formatReady = probe.videoWidth > 0 && probe.videoHeight > 0 && probe.videoFps > 0;
  const output = formatReady ? `${probe.videoWidth}x${probe.videoHeight}@${probe.videoFps}` : "unproven";
  const measuredOutput =
    (probe.videoMeasuredFps ?? 0) > 0 && (probe.videoMeasuredFrameIntervalSampleCount ?? 0) > 0
      ? `${probe.videoMeasuredFps?.toFixed(2)}fps/${probe.videoMeasuredFrameIntervalSampleCount} samples`
      : "measuring";
  const formatMatchesTarget =
    configured && activeInstancesReady && encodedOutputReady &&
    `${probe.videoWidth}x${probe.videoHeight}` === diagnostics.quality.resolution &&
    probe.videoFps === diagnostics.quality.fps;
  return `${probe.status} / format ${output} ${formatMatchesTarget ? "matched" : "mismatch"} / measured ${measuredOutput} / instances ${activeInstancesReady ? "verified" : "unverified"} / encoded ${probe.videoEncodedOutputCount ?? 0}/${probe.audioEncodedOutputCount ?? 0}`;
};

const sessionMetricLabel = (diagnostics: StreamDiagnostics): string =>
  diagnostics.session.lastSummary
    ? `${diagnostics.session.lastSummary.outcome} / ${Math.round(diagnostics.session.lastSummary.durationSeconds)}s / ${diagnostics.session.lastSummary.eventCount} events${diagnostics.session.lastSummary.nativeRuntime ? ` / native ${diagnostics.session.lastSummary.nativeRuntime.status}` : ""}`
    : "完了セッションはまだありません";

const liveRenderGraphMetricLabel = ({
  liveRenderGraphReloadCount,
  liveRenderGraphRejectedUpdateCount
}: {
  liveRenderGraphReloadCount?: number;
  liveRenderGraphRejectedUpdateCount?: number;
}): string => `live reloads ${liveRenderGraphReloadCount ?? 0} rejected ${liveRenderGraphRejectedUpdateCount ?? 0}`;

const sessionNativeRuntimeLabel = (summary: StreamSessionSummary): string =>
  summary.nativeRuntime
    ? `${summary.nativeRuntime.status} / ${summary.nativeRuntime.platform} / ${summary.nativeRuntime.publisherState || "-"} / queue ${summary.nativeRuntime.queuedItems}/${summary.nativeRuntime.cacheSize} / ${liveRenderGraphMetricLabel(summary.nativeRuntime)} / ${live2dPoseMetricLabel(summary.nativeRuntime)} / vrm ${summary.nativeRuntime.vrmActivePoseCount}/${summary.nativeRuntime.vrmSourceCount} active payloads ${summary.nativeRuntime.vrmPosePayloadCount} renderer ${summary.nativeRuntime.vrmRendererStatus} ${summary.nativeRuntime.vrmRenderedSourceCount}/${summary.nativeRuntime.vrmSourceCount} models ${summary.nativeRuntime.vrmModelLoadedCount} bones ${summary.nativeRuntime.vrmHumanoidBoneCount} expressions ${summary.nativeRuntime.vrmExpressionCount} ${vrmRenderabilityMetricLabel(summary.nativeRuntime)} pose ${summary.nativeRuntime.vrmPoseBoneAppliedCount}/${summary.nativeRuntime.vrmPoseBoneCount} bones ${summary.nativeRuntime.vrmPoseExpressionAppliedCount}/${summary.nativeRuntime.vrmPoseExpressionCount} expressions / ${vrmRenderTelemetryMetricLabel(summary.nativeRuntime)} / drops ${summary.nativeRuntime.droppedVideoFrames} video ${summary.nativeRuntime.droppedAudioFrames} audio / continuity ${summary.nativeRuntime.continuityStatus} incidents ${summary.nativeRuntime.videoStallCount} video ${summary.nativeRuntime.audioStallCount} audio max ${summary.nativeRuntime.maxVideoStallDurationMs}ms/${summary.nativeRuntime.maxAudioStallDurationMs}ms / A/V ${summary.nativeRuntime.avSyncStatus} ${summary.nativeRuntime.avSyncSkewMs}ms max ${summary.nativeRuntime.avSyncMaxAbsSkewMs}ms incidents ${summary.nativeRuntime.avSyncIncidentCount} critical ${summary.nativeRuntime.avSyncCriticalIncidentCount}`
    : "保存されたネイティブランタイム証跡はありません。";

const sessionHistoryMetricLabel = (diagnostics: StreamDiagnostics): string =>
  diagnostics.session.historySummary.totalSessions === 0
    ? "基準値なし"
    : `${diagnostics.session.historySummary.stability} / ${diagnostics.session.historySummary.cleanRate}% clean / avg ${diagnostics.session.historySummary.averageDurationSeconds}s`;

const validationMetricLabel = (diagnostics: StreamDiagnostics): string =>
  `${diagnostics.validation.status} / ${diagnostics.validation.pendingCount} pending / ${diagnostics.validation.failCount} fail`;

const rehearsalMetricLabel = (diagnostics: StreamDiagnostics): string =>
  `${diagnostics.rehearsal.score}/100 ${diagnostics.rehearsal.grade} / ${diagnostics.rehearsal.status} / ${diagnostics.rehearsal.weakAreaCount} weak`;

const platformPublishingFreshnessMetricLabel = (
  diagnostics: StreamDiagnostics,
  freshness: PlatformPublishingFreshness
): string =>
  `${diagnostics.platformPublishing.status} / ${freshness.status}${freshness.ageMinutes === null ? "" : ` / ${freshness.ageMinutes}m old`}`;

const nativeCompositionMetricLabel = (diagnostics: StreamDiagnostics): string =>
  `${diagnostics.nativeComposition.coverage} / overlays ${diagnostics.nativeComposition.nativeOverlayCount} / text ${diagnostics.nativeComposition.textOverlayCount} / caption ${diagnostics.nativeComposition.captionOverlayCount} / chat ${diagnostics.nativeComposition.chatOverlayCount} / ${diagnostics.nativeComposition.previewOnlySourceCount} preview-only`;

const nativeRuntimeMonitorMetricLabel = (diagnostics: StreamDiagnostics): string => {
  const audioProcessing = diagnostics.nativeRuntime?.audioProcessing;
  if (!audioProcessing?.monitorEnabled) {
    return "";
  }
  const monitorStatus = audioProcessing.monitorRunning ? "on" : audioProcessing.monitorHeadphonesConnected ? "ready" : "blocked";
  const route = audioProcessing.monitorOutputName || audioProcessing.monitorRoute || "不明";
  const latency = audioProcessing.monitorEstimatedLatencyMs > 0 ? ` / ${audioProcessing.monitorEstimatedLatencyMs}ms` : "";
  return ` / monitor ${monitorStatus} ${audioProcessing.monitorWrittenFrames}/${audioProcessing.monitorDroppedFrames} ${route}${latency}`;
};

const nativeRuntimeAudioEncoderRecoveryMetricLabel = (diagnostics: StreamDiagnostics): string => {
  const audioProcessing = diagnostics.nativeRuntime?.audioProcessing;
  if (!audioProcessing || (audioProcessing.encoderRecoveryAttemptCount ?? 0) <= 0) {
    return "";
  }
  const state = audioProcessing.encoderRecoveryPending ? "pending" : "recovered";
  return ` / audio recovery ${state} ${audioProcessing.encoderRecoverySuccessCount ?? 0}/${audioProcessing.encoderRecoveryAttemptCount ?? 0} failed ${audioProcessing.encoderRecoveryFailureCount ?? 0} dropped ${audioProcessing.encoderRecoveryDroppedInputFrameCount ?? 0}`;
};

const nativeRuntimeContinuityMetricLabel = (diagnostics: StreamDiagnostics): string => {
  const continuity = diagnostics.nativeRuntime?.continuity;
  if (!continuity) {
    return " / continuity unknown";
  }
  return ` / continuity ${continuity.status} incidents ${continuity.videoStallCount} video ${continuity.audioStallCount} audio max ${continuity.maxVideoStallDurationMs}ms/${continuity.maxAudioStallDurationMs}ms`;
};

const nativeRuntimeAvSyncMetricLabel = (diagnostics: StreamDiagnostics): string => {
  const avSync = diagnostics.nativeRuntime?.avSync;
  if (!avSync) {
    return " / A/V sync unknown";
  }
  return ` / A/V sync ${avSync.status} ${avSync.skewMs}ms max ${avSync.maxAbsSkewMs}ms incidents ${avSync.outOfSyncIncidentCount} critical ${avSync.criticalIncidentCount}`;
};

const nativeRuntimeBitrateMetricLabel = (diagnostics: StreamDiagnostics): string => {
  const bitrate = diagnostics.nativeRuntime?.publisher.bitrateAdaptation;
  if (!bitrate || bitrate.status === "unknown") {
    return "";
  }
  return ` / live bitrate ${bitrate.status} ${bitrate.appliedTargetKbps}/${bitrate.requestedTargetKbps} kbps min ${bitrate.minimumAppliedKbps} updates ${bitrate.updateCount} failed ${bitrate.failureCount}`;
};

const nativeRuntimeMetricLabel = (diagnostics: StreamDiagnostics): string =>
  diagnostics.nativeRuntime
    ? `${diagnostics.nativeRuntime.platform} / ${diagnostics.nativeRuntime.publisher.state || diagnostics.nativeRuntime.runtimeStatus} / ${diagnostics.nativeRuntime.composition.status} / ${liveRenderGraphMetricLabel(diagnostics.nativeRuntime.composition)} / ${formatNativeSceneTransitionMetric(diagnostics.nativeRuntime.composition)} / assets ${diagnostics.nativeRuntime.composition.stillImageAssetLoadedCount ?? 0}/${diagnostics.nativeRuntime.composition.stillImageAssetCount ?? 0} decoded ${diagnostics.nativeRuntime.composition.stillImageAssetDecodedCount ?? 0} decoded pixels ${diagnostics.nativeRuntime.composition.stillImageAssetDecodedPixelCount ?? 0} composited ${diagnostics.nativeRuntime.composition.stillImageAssetCompositedCount ?? 0} composited pixels ${diagnostics.nativeRuntime.composition.stillImageAssetCompositedPixelCount ?? 0} / app-group ${diagnostics.nativeRuntime.composition.stillImageAssetAppGroupLoadedCount ?? 0}/${diagnostics.nativeRuntime.composition.stillImageAssetAppGroupCount ?? 0} loaded ${diagnostics.nativeRuntime.composition.stillImageAssetAppGroupDecodedCount ?? 0} decoded pixels ${diagnostics.nativeRuntime.composition.stillImageAssetAppGroupDecodedPixelCount ?? 0} ${diagnostics.nativeRuntime.composition.stillImageAssetAppGroupCompositedCount ?? 0} composited pixels ${diagnostics.nativeRuntime.composition.stillImageAssetAppGroupCompositedPixelCount ?? 0} / ${live2dPoseMetricLabel(diagnostics.nativeRuntime.composition)} / vrm ${diagnostics.nativeRuntime.composition.vrmActivePoseCount ?? 0}/${diagnostics.nativeRuntime.composition.vrmSourceCount ?? 0} active payloads ${diagnostics.nativeRuntime.composition.vrmPosePayloadCount ?? 0} renderer ${diagnostics.nativeRuntime.composition.vrmRendererStatus ?? ((diagnostics.nativeRuntime.composition.vrmSourceCount ?? 0) > 0 ? "unavailable" : "not-required")} ${diagnostics.nativeRuntime.composition.vrmRenderedSourceCount ?? 0}/${diagnostics.nativeRuntime.composition.vrmSourceCount ?? 0} models ${diagnostics.nativeRuntime.composition.vrmModelLoadedCount ?? 0} bones ${diagnostics.nativeRuntime.composition.vrmHumanoidBoneCount ?? 0} expressions ${diagnostics.nativeRuntime.composition.vrmExpressionCount ?? 0} ${vrmRenderabilityMetricLabel(diagnostics.nativeRuntime.composition)} pose ${(diagnostics.nativeRuntime.composition.vrmPoseBoneAppliedCount ?? 0)}/${diagnostics.nativeRuntime.composition.vrmPoseBoneCount ?? 0} bones ${(diagnostics.nativeRuntime.composition.vrmPoseExpressionAppliedCount ?? 0)}/${diagnostics.nativeRuntime.composition.vrmPoseExpressionCount ?? 0} expressions / ${vrmRenderTelemetryMetricLabel(diagnostics.nativeRuntime.composition)} / frame interval ${diagnostics.nativeRuntime.publisher.videoFrameIntervalSampleCount ?? 0} samples avg ${diagnostics.nativeRuntime.publisher.videoFrameIntervalAverageMs ?? 0}ms max ${diagnostics.nativeRuntime.publisher.videoFrameIntervalMaxMs ?? 0}ms jitter ${diagnostics.nativeRuntime.publisher.videoFrameIntervalJitterMs ?? 0}ms${diagnostics.nativeRuntime.audioProcessing?.micEffectsEnabled ? ` / mic fx ${diagnostics.nativeRuntime.audioProcessing.micEffectsPresetId} ${diagnostics.nativeRuntime.audioProcessing.micEffectsProcessedFrames}` : ""}${nativeRuntimeBitrateMetricLabel(diagnostics)}${nativeRuntimeMonitorMetricLabel(diagnostics)}${nativeRuntimeAudioEncoderRecoveryMetricLabel(diagnostics)}${nativeRuntimeContinuityMetricLabel(diagnostics)}${nativeRuntimeAvSyncMetricLabel(diagnostics)}${diagnostics.nativeRuntime.stale ? " / stale" : ""}${diagnostics.nativeRuntime.publisher.congested ? " / congested" : ""}`
    : "未連携";

const deviceResourceMetricLabel = (diagnostics: StreamDiagnostics): string => {
  const device = diagnostics.nativeRuntime?.device;
  if (!device) {
    return "未報告";
  }
  const battery = device.batteryLevelPercent >= 0 ? `${device.batteryLevelPercent}%` : "unknown";
  const power = device.charging ? `charging ${device.powerSource}` : device.powerSource;
  const network = device.network
    ? ` / network ${device.network.transport} ${device.network.status}${device.network.constrained ? " / constrained" : ""}${device.network.metered ? " / metered" : ""} / switches ${device.network.changeCount}`
    : "";
  return `${device.thermalState} / battery ${battery} / ${power} / ${device.lowPowerMode ? "low power" : "normal power"}${network}`;
};

const audioGuardMetricLabel = (diagnostics: StreamDiagnostics): string =>
  `${diagnostics.audio.audioGuard.status} / ${formatBroadcastPcmMeter(diagnostics.audio.audioGuard)} / compressor ${diagnostics.audio.audioGuard.nativeCompressedSamplePercent}% max GR ${diagnostics.audio.audioGuard.nativeMaximumCompressorGainReductionDb} dB / limiter ${diagnostics.audio.audioGuard.nativeLimitedSamplePercent}% / duck ${diagnostics.nativeRuntime?.audioProcessing?.micEffectsDuckingSupported === true ? `${diagnostics.nativeRuntime.audioProcessing.micEffectsDuckingActive ? "active" : "ready"} ${diagnostics.nativeRuntime.audioProcessing.micEffectsDuckedFrames ?? 0}f` : "unavailable"} / peak ${Math.round(diagnostics.audio.audioGuard.lastSessionPeakLevel * 100)}%`;

const audioSilenceGuardMetricLabel = (diagnostics: StreamDiagnostics): string =>
  `${diagnostics.audio.audioSilenceGuard.status} / ${diagnostics.audio.audioSilenceGuard.evidenceSource} / samples ${diagnostics.audio.audioSilenceGuard.sampleCount} / active ${diagnostics.audio.audioSilenceGuard.activePercent}% / peak ${Math.round(diagnostics.audio.audioSilenceGuard.peakLevel * 100)}%`;

const qualityAdvisorTargetLabel = (diagnostics: StreamDiagnostics): string =>
  diagnostics.qualityAdvisor.suggestedTarget
    ? `${diagnostics.qualityAdvisor.suggestedTarget.profileName} / ${diagnostics.qualityAdvisor.suggestedTarget.videoBitrateKbps} kbps / ${diagnostics.qualityAdvisor.suggestedTarget.fps}fps`
    : "現在の目標";

const studioSummaryText = (value: string, secrets: string[]) =>
  redactDisplayText(redactSecretsFromText(value, secrets)).replace(/(?:https?|rtmps?):\/\/\S+/gi, "[非表示]");

function diagnosticDisclosure(diagnostics: StreamDiagnostics, evidence: EvidencePersistenceSnapshot, secrets: string[]) {
  const unavailable = evidence.status === "unavailable";
  const loading = evidence.status === "loading";
  const storage = unavailable ? "証跡を保存できません" : loading ? "証跡を読み込み中"
    : evidence.pendingCount ? `証跡の保存待ち ${evidence.pendingCount}件` : "証跡の保存可";
  const tone = diagnostics.status === "fail" || unavailable ? "error"
    : diagnostics.status === "warn" || loading || evidence.pendingCount > 0 ? "warning" : "neutral";
  return {
    testID: "studio-diagnostics", tone, retainBody: true,
    summary: `${studioSummaryText(localizeDiagnosticSummary(diagnostics), secrets)} ・ ${storage}`
  } satisfies DisclosureOptions;
}

export const MobileStudioScreen = ({
  studioBackup,
  streamTemplates,
  onboarding,
  localTestRecording,
  soundboard,
  scene,
  programScene = scene,
  expressionShortcuts,
  scenes,
  activeSceneId,
  sceneTransitionSettings,
  sceneTransitionPreview,
  profile,
  selectedSourceId,
  snapshot,
  streamSessionEvents,
  streamHealthSamples,
  streamSessionSummaries,
  streamSessionSummaryPending,
  streamSessionMicExpected,
  audioLevelSamples,
  streamValidationRuns,
  evidencePersistence,
  qualityAutomationDecision,
  operationStatus,
  encoderCompatibility,
  streamAnnouncementPromptNonce,
  streamAnnouncementAutoPostStatus,
  streamAnnouncementWebhookStorageNotice,
  readiness,
  liveCaption,
  liveCaptionCues,
  chatOverlayEffects,
  chatReader,
  chatReadoutStopStatus,
  platformChat,
  platformChatAuth,
  platformChatOAuth,
  platformChatOAuthCredentials,
  platformChatOAuthFlow,
  twitchDeviceOAuthFlow,
  platformChatOAuthStatus,
  platformStreamKeyStatus,
  platformPublishingStatus,
  platformApiOperationLabel,
  platformChatConnection,
  audioRoute,
  avatarRuntime,
  faceTrackingRuntime,
  onSceneChange: publishSceneChangeToParent,
  onSceneSwitch,
  onSceneCreate,
  onSceneDuplicate,
  onSceneTransitionChange,
  liveVideoBitrate = { allowed: false, reason: "not-live" }, liveBitrateError, onLiveVideoBitrateApply,
  deviceQualityDiagnosis,
  onDeviceQualityDiagnosisRun,
  onDeviceQualityDiagnosisUndo,
  onProfileChange,
  onSelectSource: selectSourceInParent,
  onMicLevelChange,
  onExpressionChange,
  onFaceTrackingCalibrate,
  onEncoderCompatibilityCheck,
  onStart,
  onStop,
  onReconnect,
  onChatCommentSubmit,
  onChatCommentPin,
  onChatCommentUnpin,
  onChatReaderSettingsChange,
  onChatCommentsClear,
  onLiveCaptionSettingsChange,
  onLiveCaptionClear,
  onLiveCaptionTestCue,
  onPlatformChatSettingsChange,
  onPlatformChatAuthChange,
  onPlatformChatOAuthChange,
  onPlatformChatOAuthStart,
  onTwitchDeviceOAuthStart,
  onTwitchDeviceOAuthPoll,
  onPlatformChatOAuthCallbackApply,
  onPlatformStreamKeyApply,
  onPlatformPublishingApply,
  onPlatformPublishingStatusRefresh,
  onYouTubeBroadcastTransition,
  onStreamAnnouncementWebhookTest,
  onPlatformChatConnect,
  onPlatformChatDisconnect,
  onPlatformChatSampleIngest,
  onClearStreamKey,
  onPrivacyShieldActivate,
  onClearStreamSessionSummaries,
  onEvidencePersistenceRetry,
  onRecordStreamValidationRun,
  onClearStreamValidationRuns
}: MobileStudioScreenProps) => {
  const selectedSource = scene.sources.find((source) => source.id === selectedSourceId) ?? scene.sources[0];
  const programSource = programScene.sources.find((source) => source.id === selectedSource.id);
  const rigPreviewSource = programSource?.kind === "pngtuber" ? programSource : undefined;
  const [assetPrepareStatus, setAssetPrepareStatus] = useState<{
    kind: "pending" | "success" | "error";
    message: string;
  } | null>(null);
  const latestScenesRef = useRef(scenes);
  latestScenesRef.current = scenes;
  const [layeredRigEnabled] = useState(() => isMobileLayeredRigEnabled());
  const [voicePitchSignalsmithEnabled] = useState(() => isMobileVoicePitchSignalsmithEnabled());
  const [layeredRigImportSupported] = useState(() => isLayeredRigImportSupported());
  const [layeredRigZipImportSupported] = useState(() => isLayeredRigZipImportSupported());
  const [layeredRigGenerationSupported] = useState(() => isLayeredRigGenerationSupported());
  const [layeredRigOperation, setLayeredRigOperation] = useState<LayeredRigImportOperation | null>(null);
  // Mirrors assetOperationActiveRef for rendering. Unlike assetPrepareStatus (cleared whenever the selected source
  // changes), this stays true until the in-flight asset operation actually settles or is invalidated.
  const [assetOperationInFlight, setAssetOperationInFlight] = useState(false);
  const latestStreamStatusRef = useRef(snapshot.state.status);
  latestStreamStatusRef.current = snapshot.state.status;
  const latestSceneCoordinatorRef = useRef<LatestSceneCoordinator<SceneDocument> | null>(null);
  if (!latestSceneCoordinatorRef.current) {
    latestSceneCoordinatorRef.current = new LatestSceneCoordinator(scene);
  }
  const latestSceneCoordinator = latestSceneCoordinatorRef.current;
  latestSceneCoordinator.observeSceneProp(scene);
  const onSceneChange = (nextScene: SceneDocument): void => {
    latestSceneCoordinator.publish(nextScene);
    publishSceneChangeToParent(nextScene);
  };
  const assetOperationGenerationRef = useRef(0);
  const assetOperationActiveRef = useRef(false);
  const assetWorkflowMountedRef = useRef(true);
  const isLive = snapshot.state.status === "live" || snapshot.state.status === "reconnecting";
  const isBusy = snapshot.state.status === "preparing" || snapshot.state.status === "stopping";
  const operationBusy = operationStatus?.kind === "pending";
  const canCancelPendingStart =
    operationStatus?.kind === "pending" &&
    operationStatus.action === "start";
  const canPreemptPendingReconnect =
    operationStatus?.kind === "pending" &&
    operationStatus.action === "reconnect";
  const canRetryUnconfirmedStop =
    operationStatus?.kind === "error" &&
    (operationStatus.action === "stop" || snapshot.state.status === "stopping");
  const canStop =
    isLive ||
    snapshot.state.status === "preparing" ||
    snapshot.state.status === "failed" ||
    canCancelPendingStart ||
    canPreemptPendingReconnect ||
    canRetryUnconfirmedStop;
  const platformApiBusy = Boolean(platformApiOperationLabel);
  const setupLocked = isLive || isBusy || operationBusy || platformApiBusy;
  const [androidSetupRequested, setAndroidSetupRequested] = useState(false);
  const isAndroidStudio = Platform.OS === "android";
  const isIosStudio = Platform.OS === "ios";
  const { width, fontScale } = useWindowDimensions();
  // Three 118-point controls, two 8-point gaps, and 24 points of padding.
  const stackIosSetupShortcut = isIosStudio && (width < 394 || fontScale > 1.4);
  const canShowAndroidSetup = isAndroidStudio && isConfirmedAndroidIdle(snapshot) && !operationBusy && !canRetryUnconfirmedStop;
  const showAndroidSetup = androidSetupRequested && canShowAndroidSetup;
  useEffect(() => {
    if (!canShowAndroidSetup) setAndroidSetupRequested(false);
  }, [canShowAndroidSetup]);
  useEffect(() => {
    if (!showAndroidSetup) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      setAndroidSetupRequested(false);
      return true;
    });
    return () => subscription.remove();
  }, [showAndroidSetup]);
  const setupLockedRef = useRef(setupLocked);
  setupLockedRef.current = setupLocked;
  const studioScrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const liveSetupTitleRef = useRef<ComponentRef<typeof Text>>(null);
  const mixerTitleRef = useRef<ComponentRef<typeof Text>>(null);
  const studioLayout = useRef<{
    pendingRecordingJump: boolean;
    liveSetupY: number | null;
    recordingY: number | null;
    mixerY: number | null;
    contentHeight: number;
    viewportHeight: number;
  }>({
    pendingRecordingJump: false,
    liveSetupY: null,
    recordingY: null,
    mixerY: null,
    contentHeight: 0,
    viewportHeight: 0
  });
  const studioFocusFrame = useRef<number | null>(null);
  useEffect(() => () => {
    if (studioFocusFrame.current !== null) cancelAnimationFrame(studioFocusFrame.current);
  }, []);

  const jumpToIosStudioSection = (y: number | null, titleRef: typeof liveSetupTitleRef) => {
    const scrollView = studioScrollRef.current;
    const { contentHeight, viewportHeight } = studioLayout.current;
    if (!isIosStudio || !scrollView || y === null) return;

    const targetY = contentHeight > 0 && viewportHeight > 0
      ? Math.min(y, Math.max(0, contentHeight - viewportHeight))
      : y;
    scrollView.scrollTo({ y: targetY, animated: false });
    if (studioFocusFrame.current !== null) cancelAnimationFrame(studioFocusFrame.current);
    studioFocusFrame.current = requestAnimationFrame(() => {
      studioFocusFrame.current = null;
      if (titleRef.current) {
        AccessibilityInfo.sendAccessibilityEvent(titleRef.current, "focus");
      }
    });
  };
  const jumpToRecordingWhenReady = () => {
    const layout = studioLayout.current;
    const { mixerY, recordingY } = layout;
    if (!layout.pendingRecordingJump || mixerY === null || recordingY === null) return;
    layout.pendingRecordingJump = false;
    const scroll = studioScrollRef.current;
    requestAnimationFrame(() => {
      if (scroll === studioScrollRef.current) scroll?.scrollTo({ y: mixerY + recordingY, animated: false });
    });
  };
  const jumpToIosLiveSetup = () => jumpToIosStudioSection(studioLayout.current.liveSetupY, liveSetupTitleRef);
  const jumpToIosMixer = () => jumpToIosStudioSection(studioLayout.current.mixerY, mixerTitleRef);

  useEffect(() => {
    assetWorkflowMountedRef.current = true;
    return () => {
      assetWorkflowMountedRef.current = false;
      assetOperationActiveRef.current = false;
      assetOperationGenerationRef.current += 1;
    };
  }, []);
  const [editor, setEditor] = useState<AnchorEditor | null>(null);
  const editorRef = useRef<AnchorEditor | null>(null);
  const pickedRef = useRef<{ sessionId: number; picked: LayeredRigIllustration } | null>(null);
  const rigRun = useRef<{ generation: number; target: AnchorTarget; controller: AbortController } | null>(null);
  const selection = useRef(selectedSource.id);
  selection.current = selectedSource.id;
  const updateEditor = (next: AnchorEditor | null) => {
    editorRef.current = next;
    if (!next) pickedRef.current = null;
    setEditor(next);
  };
  const targetCurrent = (target: AnchorTarget) => {
    const latest = latestSceneCoordinator.current();
    const source = latest.sources.find(item => item.id === target.sourceId);
    return assetWorkflowMountedRef.current && !setupLockedRef.current && selection.current === target.sourceId &&
      latest.id === target.sceneId && source?.kind === "layered-rig" && !source.locked &&
      source.packageId === target.expectedPackageId;
  };
  const invalidateRig = () => {
    const run = rigRun.current;
    rigRun.current = null;
    if (run) {
      run.controller.abort();
      if (assetOperationGenerationRef.current === run.generation) {
        assetOperationGenerationRef.current++;
        assetOperationActiveRef.current = false;
        setAssetOperationInFlight(false);
        setAssetPrepareStatus(null);
      }
    }
    updateEditor(null);
    setLayeredRigOperation(null);
  };
  const onSelectSource = (id: string) => {
    if (id !== selection.current) {
      invalidateRig();
      selection.current = id;
    }
    selectSourceInParent(id);
  };
  useLayoutEffect(() => {
    setAssetPrepareStatus(null);
  }, [scene.id, selectedSource.id, selectedSource.kind]);
  useLayoutEffect(() => {
    if (setupLocked && assetOperationActiveRef.current) {
      // Invalidate the generation first so rig cleanup preserves the cancellation message.
      assetOperationActiveRef.current = false;
      assetOperationGenerationRef.current += 1;
      setAssetOperationInFlight(false);
      setLayeredRigOperation((current) => (isLayeredRigImportPending(current) ? null : current));
      setAssetPrepareStatus({
        kind: "error",
        message: "配信設定がロックされたため、シーン素材の更新を中止しました。"
      });
    }
    const target = rigRun.current?.target ?? editorRef.current?.session;
    if ((target && !targetCurrent(target)) || (layeredRigOperation &&
      (layeredRigOperation.sourceId !== selectedSource.id || layeredRigOperation.sceneId !== scene.id))) invalidateRig();
  });
  useLayoutEffect(() => () => {
    rigRun.current?.controller.abort();
    rigRun.current = null;
    pickedRef.current = null;
    editorRef.current = null;
  }, []);
  const encoderCheckBusy = encoderCompatibility.status === "checking";
  const customQualityActive = !qualityProfiles.some((quality) => matchesQualityPreset(profile.quality, quality));
  const qualityOrientation = getQualityOrientation(profile.quality);
  const orientedQualityResolutionOptions = getQualityResolutionOptions(qualityOrientation);
  const platformQualityRecommendation = localizePlatformQualityRecommendation(createPlatformQualityRecommendation(profile));
  const platformQualityTarget = platformQualityRecommendation.target;
  const effectiveEncoderOutput = selectEffectiveEncoderOutput(
    profile.quality,
    snapshot.state.status,
    snapshot.nativeRuntime
  );
  const sceneSwitchLocked = isBusy || operationBusy || platformApiBusy;
  const quickSubtitleLocked = isBusy || operationBusy || platformApiBusy;
  const beginAssetOperation = (message: string): number => {
    const generation = assetOperationGenerationRef.current + 1;
    assetOperationGenerationRef.current = generation;
    assetOperationActiveRef.current = true;
    setAssetOperationInFlight(true);
    // A new layered-rig import sets its pending marker after this reset.
    setLayeredRigOperation((current) => (isLayeredRigImportPending(current) ? null : current));
    setAssetPrepareStatus({ kind: "pending", message });
    return generation;
  };
  const isAssetOperationCurrent = (generation: number): boolean =>
    assetWorkflowMountedRef.current &&
    assetOperationActiveRef.current &&
    assetOperationGenerationRef.current === generation &&
    !setupLockedRef.current;
  const settleAssetOperation = (
    generation: number,
    status: { kind: "pending" | "success" | "error"; message: string } | null
  ): boolean => {
    if (!isAssetOperationCurrent(generation)) {
      return false;
    }
    assetOperationActiveRef.current = false;
    setAssetOperationInFlight(false);
    setAssetPrepareStatus(status);
    return true;
  };
  const publishAssetWorkflowScene = (generation: number, nextScene: SceneDocument): boolean => {
    if (!isAssetOperationCurrent(generation)) {
      return false;
    }
    onSceneChange(nextScene);
    return true;
  };
  const completePreparedStillImageAsset = async ({
    generation,
    sceneId,
    sourceId,
    sourceKind,
    expectedUri,
    preparedUri,
    expectedRig,
    readyMessage
  }: {
    generation: number;
    sceneId: string;
    sourceId: string;
    sourceKind: "pngtuber" | "image";
    expectedUri: string;
    preparedUri: string;
    expectedRig?: Readonly<AvatarIllustrationRig>;
    readyMessage: string;
  }): Promise<void> => {
    let rigInput: StillImageRigInferenceInput = {};
    if (sourceKind === "pngtuber") {
      if (!isAssetOperationCurrent(generation)) {
        return;
      }
      setAssetPrepareStatus({ kind: "pending", message: "イラストを解析して自動リグを適用しています..." });
      rigInput = await resolveNativeAvatarRigInferenceInput(preparedUri);
    }
    if (!isAssetOperationCurrent(generation)) {
      return;
    }

    const result = applyPreparedStillImageAssetIfCurrent(
      latestSceneCoordinator.current(),
      sourceId,
      sceneId,
      expectedUri,
      preparedUri,
      rigInput,
      expectedRig
    );
    if (result.status === "stale") {
      settleAssetOperation(generation, {
        kind: "error",
        message: "画像の処理中にソースが変更されたため、古い結果は破棄しました。"
      });
      return;
    }
    if (result.status === "invalid-uri") {
      settleAssetOperation(generation, {
        kind: "error",
        message: "ネイティブ画像処理が無効な素材 URI を返しました。"
      });
      return;
    }
    if (!publishAssetWorkflowScene(generation, result.scene)) {
      return;
    }

    const rigMessage =
      result.rigStatus === "applied"
        ? " 自動リグを適用しました。"
        : result.rigStatus === "stale"
          ? " 解析中に調整値が変更されたため、自動リグをスキップしました。"
          : result.rigStatus === "no-evidence"
            ? " 画像解析の証跡が得られなかったため、自動リグを手動で再試行してください。"
            : "";
    settleAssetOperation(generation, { kind: "success", message: `${readyMessage}${rigMessage}` });
  };
  const updateSelectedIllustrationRig = <Key extends keyof AvatarIllustrationRig,>(
    key: Key,
    value: AvatarIllustrationRig[Key]
  ) => {
    onSceneChange(
      updateSource(scene, selectedSource.id, (source) =>
        source.kind === "pngtuber"
          ? {
              ...source,
              illustrationRig: defaultAvatarIllustrationRig({
                ...source.illustrationRig,
                [key]: value
              })
            }
          : source
      )
    );
  };
  const autoRigSelectedAvatar = async () => {
    if (setupLocked || selectedSource.kind !== "pngtuber") {
      return;
    }
    const sourceId = selectedSource.id;
    const sceneId = scene.id;
    const expectedUri = selectedSource.imageUri;
    const expectedRig = selectedSource.illustrationRig;
    if (!expectedUri.trim()) {
      setAssetPrepareStatus({ kind: "error", message: "自動リグを実行する前に PNGTuber のイラストを選択してください。" });
      return;
    }

    const generation = beginAssetOperation("自動リグ用にイラストを解析しています...");
    try {
      const rigInput = await resolveNativeAvatarRigInferenceInput(expectedUri);
      if (!isAssetOperationCurrent(generation)) {
        return;
      }
      const result = applyStillImageAutoRigIfCurrent(
        latestSceneCoordinator.current(),
        sourceId,
        sceneId,
        expectedUri,
        rigInput,
        expectedRig
      );
      if (result.status === "stale") {
        settleAssetOperation(generation, {
          kind: "error",
          message: "解析中にイラストまたはリグが変更されたため、古い自動リグ結果は破棄しました。"
        });
        return;
      }
      if (result.status === "no-evidence") {
        settleAssetOperation(generation, {
          kind: "error",
          message: "自動リグに必要な有効な画像解析の証跡を取得できませんでした。"
        });
        return;
      }
      if (publishAssetWorkflowScene(generation, result.scene)) {
        settleAssetOperation(generation, { kind: "success", message: "ネイティブ画像解析から自動リグを適用しました。" });
      }
    } catch {
      const message = "自動リグの解析に失敗しました。";
      if (settleAssetOperation(generation, { kind: "error", message })) {
        Alert.alert("自動リグ", message);
      }
    }
  };
  const chatTarget = selectChatOverlayTargetSource(scene, selectedSourceId);
  const chatOverlayMessages = selectRichChatOverlayMessages(chatReader);
  const [textOverlayClock, setTextOverlayClock] = useState(() => Date.now());
  const [quickSubtitleText, setQuickSubtitleText] = useState("");
  const [quickTextPresetId, setQuickTextPresetId] = useState<ManualTextOverlayPresetId>("subtitle");
  const [quickTextDurationMs, setQuickTextDurationMs] = useState(() => quickTextOverlayDurationPresets[1]?.durationMs ?? 5000);
  const [quickTextPresetAction, setQuickTextPresetAction] = useState<QuickTextOverlayPresetAction>("show");
  const [streamAnnouncementPromptVisible, setStreamAnnouncementPromptVisible] = useState(false);
  const [streamAnnouncementShareStatus, setStreamAnnouncementShareStatus] = useState("");
  const quickTextDeckInput = scene.quickTextOverlayDeckInput ?? defaultQuickTextOverlayDeckInput;
  const quickTextDeck = createQuickTextOverlayDeck(quickTextDeckInput, {
    defaultPresetId: quickTextPresetId,
    defaultDurationMs: quickTextDurationMs
  });
  const canShowQuickSubtitle = quickSubtitleText.trim().length > 0 && !quickSubtitleLocked;
  const canQueueQuickSubtitle = quickSubtitleText.trim().length > 0 && !quickSubtitleLocked;
  const canPinQuickText = quickSubtitleText.trim().length > 0 && !quickSubtitleLocked;
  const canUseQuickTextDeck = quickTextDeck.length > 0 && !quickSubtitleLocked;
  const canHideManualTextOverlay =
    !quickSubtitleLocked &&
    scene.sources.some((source) => source.kind === "text" && source.contentSource === "manual" && source.visible);
  const hasActiveTextOverlayClockSources = scene.sources.some(
    (source) =>
      source.kind === "text" &&
      source.visible &&
      (((source.timerMode ?? "none") !== "none") ||
        (source.visibilityMode === "timed" &&
          source.activatedAtMs > 0 &&
          source.activatedAtMs + source.displayDurationMs > textOverlayClock))
  );
  const textOverlayRuntimeStatus = createTextOverlayRuntimeStatus(scene, {
    captions: liveCaptionCues,
    captionsEnabled: liveCaption.settings.enabled,
    nowMs: textOverlayClock
  });
  const selectedManualTextSourceId =
    selectedSource.kind === "text" && selectedSource.contentSource === "manual" ? selectedSource.id : undefined;
  const showQuickSubtitle = () => {
    if (!canShowQuickSubtitle) {
      return;
    }
    const nowMs = Date.now();
    onSceneChange(
      showTimedTextOverlay(scene, {
        sourceId: selectedManualTextSourceId,
        text: quickSubtitleText,
        presetId: quickTextPresetId,
        durationMs: quickTextDurationMs,
        nowMs
      })
    );
    setQuickSubtitleText("");
    setTextOverlayClock(nowMs);
  };
  const queueQuickSubtitle = () => {
    if (!canQueueQuickSubtitle) {
      return;
    }
    const nowMs = Date.now();
    onSceneChange(
      queueTimedTextOverlay(scene, {
        sourceId: selectedManualTextSourceId,
        text: quickSubtitleText,
        presetId: quickTextPresetId,
        durationMs: quickTextDurationMs,
        nowMs
      })
    );
    setQuickSubtitleText("");
    setTextOverlayClock(nowMs);
  };
  const pinQuickText = () => {
    if (!canPinQuickText) {
      return;
    }
    const nowMs = Date.now();
    onSceneChange(
      showPersistentTextOverlay(scene, {
        sourceId: selectedManualTextSourceId,
        text: quickSubtitleText,
        presetId: quickTextPresetId,
        nowMs
      })
    );
    setQuickSubtitleText("");
    setTextOverlayClock(nowMs);
  };
  const hideManualTextOverlay = () => {
    if (!canHideManualTextOverlay) {
      return;
    }
    const targetSourceId = selectedManualTextSourceId && selectedSource.visible ? selectedManualTextSourceId : undefined;
    onSceneChange(hideTextOverlays(scene, { sourceId: targetSourceId }));
    setTextOverlayClock(Date.now());
  };
  const showQuickTextPreset = (presetId: QuickTextOverlayPresetId) => {
    if (quickSubtitleLocked) {
      return;
    }
    const nowMs = Date.now();
    onSceneChange(applyQuickTextOverlayPreset(scene, presetId, quickTextPresetAction, { durationMs: quickTextDurationMs, nowMs }));
    setTextOverlayClock(nowMs);
  };
  const updateQuickTextDeckInput = (input: string) => {
    if (quickSubtitleLocked) {
      return;
    }
    onSceneChange(updateQuickTextOverlayDeckInput(scene, input));
  };
  const showQuickTextDeckCue = (cueId: string) => {
    if (!canUseQuickTextDeck) {
      return;
    }
    const cue = quickTextDeck.find((item) => item.id === cueId);
    if (!cue) {
      return;
    }
    const nowMs = Date.now();
    onSceneChange(
      applyQuickTextOverlayDeckCue(scene, cue, quickTextPresetAction, {
        sourceId: selectedManualTextSourceId,
        durationMs: quickTextDurationMs,
        nowMs
      })
    );
    setTextOverlayClock(nowMs);
  };
  const diagnostics = createStreamDiagnostics(
    scene,
    profile,
    readiness,
    snapshot,
    streamSessionEvents,
    streamHealthSamples,
    streamSessionSummaries,
    streamValidationRuns,
    faceTrackingRuntime,
    {
      chatReader: chatReader.settings,
      platformChatConnection,
      audioRoute,
      audioLevelSamples,
      sessionSummaryPending: streamSessionSummaryPending,
      sessionMicExpected: streamSessionMicExpected
    }
  );
  const monitorReadout = describeAudioMonitorRoute(profile.micEffects, diagnostics.audio.monitorSafety);
  const startPreflight = createStreamStartPreflightReport({
    readiness,
    streamStatus: snapshot.state.status,
    enginePlatform: snapshot.platform,
    operationStatus,
    profile,
    validation: diagnostics.validation,
    validationEvidence: diagnostics.validationEvidence,
    chatReader: chatReader.settings,
    platformChatAuth,
    platformChatOAuthCredentials,
    platformChatConnection,
    audioRoute,
    faceTracking: diagnostics.faceTracking,
    evidencePersistence,
    encoderCompatibility
  });
  const platformPublishingFreshness = assessPlatformPublishingFreshness(diagnostics.platformPublishing);
  const publicLaunchChecklist = createPublicLaunchChecklist({
    preflight: startPreflight,
    diagnostics,
    platformPublishingFreshness,
    profile
  });
  const diagnosticSecrets = createDiagnosticRedactionSecrets({
    streamKey: profile.destination.streamKey,
    discordWebhookUrl: profile.streamAnnouncement.discordWebhookUrl,
    platformChatOAuthCredentials,
    twitchDeviceOAuthFlow
  });
  const sourceName = studioSummaryText(selectedSource.name.trim(), diagnosticSecrets) || "名前なし";
  const diagnosticHeader = diagnosticDisclosure(diagnostics, evidencePersistence, diagnosticSecrets);
  const streamAnnouncementPreview = createStreamAnnouncementPreview({
    profile,
    twitchLogin: platformChatOAuthCredentials.twitch?.twitchLogin ?? platformChatAuth.twitchLogin,
    secrets: diagnosticSecrets
  });
  const webhookUrlPresent = Boolean(profile.streamAnnouncement.discordWebhookUrl.trim());
  const webhookUrlValid = isValidDiscordWebhookUrl(profile.streamAnnouncement.discordWebhookUrl);
  const canGoLive = publicLaunchChecklist.canStart && !encoderCheckBusy;
  const youtubeTransitionReport = (transitionStatus: YouTubeBroadcastTransitionStatus) =>
    createYouTubeBroadcastTransitionPreflightReport({
      profile,
      transitionStatus,
      streamStatus: snapshot.state.status,
      validation: diagnostics.validation,
      publicLaunchChecklist,
      platformChatOAuthCredentials
    });

  useEffect(() => {
    if (!hasActiveTextOverlayClockSources) {
      setTextOverlayClock(Date.now());
      return undefined;
    }
    const timer = setInterval(() => setTextOverlayClock(Date.now()), 500);
    return () => clearInterval(timer);
  }, [hasActiveTextOverlayClockSources]);
  useEffect(() => {
    if (streamAnnouncementPromptNonce > 0 && profile.streamAnnouncement.promptAfterGoLive) {
      setStreamAnnouncementPromptVisible(true);
    }
  }, [profile.streamAnnouncement.promptAfterGoLive, streamAnnouncementPromptNonce]);
  useEffect(() => {
    if (!isLive) {
      setStreamAnnouncementPromptVisible(false);
    }
  }, [isLive]);

  const shareStreamAnnouncement = async () => {
    if (!streamAnnouncementPreview.text) {
      setStreamAnnouncementShareStatus("告知プレビューが空です。");
      return;
    }

    try {
      await Share.share({ message: streamAnnouncementPreview.text });
      setStreamAnnouncementShareStatus("告知を共有しました。");
      setStreamAnnouncementPromptVisible(false);
    } catch {
      setStreamAnnouncementShareStatus("告知の共有に失敗しました。");
    }
  };

  const updateDestination = (update: Partial<StudioProfile["destination"]>) => {
    if (setupLocked) {
      return;
    }
    onProfileChange({
      ...profile,
      destination: {
        ...profile.destination,
        ...update
      }
    });
  };
  const updatePreset = (presetId: DestinationPresetId) => {
    if (setupLocked) {
      return;
    }
    onProfileChange(applyDestinationPreset(profile, presetId));
  };
  const updateProtocol = (protocol: StreamProtocol) => {
    updateDestination(
      markDestinationCustom(profile.destination, {
        protocol,
        serverUrl: serverUrlWithProtocol(profile.destination.serverUrl, protocol)
      })
    );
  };
  const updateServerUrl = (serverUrl: string) => {
    updateDestination(markDestinationCustom(profile.destination, { serverUrl }));
  };
  const updatePublishing = (update: Partial<StudioProfile["platformPublishing"]>) => {
    if (setupLocked) {
      return;
    }
    onProfileChange({
      ...profile,
      platformPublishing: {
        ...profile.platformPublishing,
        ...update
      }
    });
  };
  const updateStreamAnnouncement = (update: Partial<StudioProfile["streamAnnouncement"]>) => {
    if (setupLocked) {
      return;
    }
    onProfileChange({
      ...profile,
      streamAnnouncement: {
        ...profile.streamAnnouncement,
        ...update
      }
    });
  };
  const updateQuality = (update: QualitySettingsUpdate) => {
    if (setupLocked) {
      return;
    }
    onProfileChange(applyCustomQualitySettings(profile, update));
  };
  const qualityEditor = createQualityEditorModel({
    profile, isLive, liveVideoBitrate, setupLocked: setupLocked
  });
  const { advanced, customPresets, videoBitrate, lockNote } = qualityEditor;
  const diagnosisView = createDeviceQualityDiagnosisViewModel({
    state: deviceQualityDiagnosis ?? { phase: "idle" },
    setupLocked, isLive, canRun: Boolean(onDeviceQualityDiagnosisRun)
  });
  const [advancedOpen, setAdvancedOpen] = useState<boolean>(advanced.expandedByDefault);
  const [presetName, setPresetName] = useState("");
  const [presetFailure, setPresetFailure] = useState<SaveCustomQualityPresetFailure | null>(null);
  const [deletingPreset, setDeletingPreset] = useState<string | null>(null);
  const [bitrateDraft, setBitrateDraft] = useState<string | null>(null);
  const [bitrateFeedback, setBitrateFeedback] = useState<ReturnType<typeof parseVideoBitrateInput> | null>(null);
  const bitrateText = bitrateDraft ?? String(videoBitrate.value);
  const bitrateLocked = qualityEditor.lock.videoBitrate !== "editable" && qualityEditor.lock.videoBitrate !== "live-adjustable";
  const bitrateMessage = bitrateFeedback?.status === "invalid" ? bitrateFeedback.message
    : isLive && liveBitrateError
    ? `適用に失敗しました。現在の設定を維持します。 ${redactDisplayText(liveBitrateError)}`
    : bitrateFeedback?.message;
  useEffect(() => {
    setBitrateDraft(null);
    setBitrateFeedback(null);
    setDeletingPreset(null);
  }, [isLive]);
  useEffect(() => {
    setBitrateDraft(null);
    setBitrateFeedback(previous => previous?.value === videoBitrate.value ? previous : null);
  }, [videoBitrate.value]);
  const acceptBitrate = (value: number) => {
    if (bitrateLocked) return;
    if (isLive) setBitrateDraft(String(value));
    else {
      setBitrateDraft(null);
      if (value !== videoBitrate.value) updateQuality({ videoBitrateKbps: value });
    }
  };
  const finishBitrate = () => {
    if (bitrateLocked || bitrateDraft === null) return;
    const parsed = parseVideoBitrateInput(bitrateText, videoBitrate.value);
    setBitrateFeedback(parsed);
    if (parsed.status === "invalid") return;
    acceptBitrate(parsed.value);
  };
  const applyLiveBitrate = () => {
    if (qualityEditor.lock.videoBitrate !== "live-adjustable") return;
    const parsed = parseVideoBitrateInput(bitrateText, videoBitrate.value);
    if (parsed.status === "invalid" || parsed.status === "empty") {
      setBitrateFeedback(parsed);
      return;
    }
    onLiveVideoBitrateApply(parsed.value);
  };
  const editPresetName = (text: string) => {
    setPresetName(Array.from(text).slice(0, customQualityPresetNameMaxLength).join(""));
    setPresetFailure(null);
  };
  const savePreset = () => {
    if (qualityEditor.lock.settings !== "editable") return;
    const result = saveCustomQualityPreset(profile, { name: presetName, overwrite: presetFailure === "name-duplicate" });
    if (!result.ok) return setPresetFailure(result.reason);
    onProfileChange(result.profile);
    editPresetName("");
  };
  const encoderGroups = [
    ["keyframeIntervalSec", "キーフレーム間隔", advanced.keyframeInterval],
    ["videoProfile", "映像プロファイル", advanced.videoProfile],
    ["bitrateMode", "レート制御", advanced.bitrateMode],
    ["audioSampleRateHz", "音声サンプルレート", advanced.audioSampleRate],
    ["audioChannels", "音声チャンネル", advanced.audioChannels]
  ] as const;
  const updateQualityOrientation = (orientation: QualityOrientation) => {
    if (setupLocked) {
      return;
    }
    onProfileChange(applyQualityOrientation(profile, orientation));
  };
  const updateMicEffects = (update: Partial<StudioProfile["micEffects"]>) => {
    if (setupLocked) {
      return;
    }
    onProfileChange({
      ...profile,
      micEffects: {
        ...profile.micEffects,
        ...update
      }
    });
  };
  const updateMicPreset = (presetId: MicEffectPresetId) => {
    if (setupLocked) {
      return;
    }
    onProfileChange(applyMicEffectPreset(profile, presetId));
  };
  const updateBroadcastMixerChannel = (
    channelId: BroadcastMixerChannelId,
    update: Partial<StudioProfile["broadcastMixer"][BroadcastMixerChannelId]>
  ) => {
    if (setupLocked) {
      return;
    }
    onProfileChange({
      ...profile,
      broadcastMixer: {
        ...profile.broadcastMixer,
        [channelId]: {
          ...profile.broadcastMixer[channelId],
          ...update
        }
      }
    });
  };
  const updateFaceTracking = (update: Partial<StudioProfile["faceTracking"]>) => {
    if (setupLocked) {
      return;
    }
    onProfileChange({
      ...profile,
      faceTracking: {
        ...profile.faceTracking,
        ...update
      }
    });
  };

  const addNewSource = (kind: SourceKind) => {
    if (setupLocked) {
      return;
    }
    const source = createSource(kind);
    onSceneChange(addSource(scene, source));
    onSelectSource(source.id);
  };

  const addTextOverlayPreset = (presetId: TextOverlayPresetId) => {
    if (setupLocked) {
      return;
    }
    const source = placeLiveCaptionPreset(scene, createTextOverlayPresetSource(presetId), profile.quality);
    onSceneChange(addSource(scene, source));
    onSelectSource(source.id);
  };

  const prepareSelectedStillImageAsset = async () => {
    if (setupLocked || (selectedSource.kind !== "pngtuber" && selectedSource.kind !== "image")) {
      return;
    }
    const sourceId = selectedSource.id;
    const sceneId = scene.id;
    const sourceKind = selectedSource.kind;
    const sourceName = selectedSource.name;
    const sourceUri = sourceKind === "pngtuber" ? selectedSource.imageUri : selectedSource.uri;
    const expectedRig = sourceKind === "pngtuber" ? selectedSource.illustrationRig : undefined;
    if (!sourceUri.trim()) {
      const message = "準備する前に静止画の URI を入力してください。";
      setAssetPrepareStatus({ kind: "error", message });
      Alert.alert("静止画", message);
      return;
    }

    const generation = beginAssetOperation("ネイティブ素材を準備しています...");
    try {
      const preparedUri = await prepareStillImageAsset(sourceUri, `${sourceName}-${sourceKind}.png`);
      await completePreparedStillImageAsset({
        generation,
        sceneId,
        sourceId,
        sourceKind,
        expectedUri: sourceUri,
        preparedUri,
        expectedRig,
        readyMessage: "ネイティブコンポジターで利用できます。"
      });
    } catch {
      const message = "静止画素材を準備できませんでした。";
      if (settleAssetOperation(generation, { kind: "error", message })) {
        Alert.alert("静止画", message);
      }
    }
  };

  const pickSelectedStillImageAsset = async () => {
    if (setupLocked || (selectedSource.kind !== "pngtuber" && selectedSource.kind !== "image")) {
      return;
    }

    const sourceId = selectedSource.id;
    const sceneId = scene.id;
    const sourceKind = selectedSource.kind;
    const sourceName = selectedSource.name;
    const expectedUri = sourceKind === "pngtuber" ? selectedSource.imageUri : selectedSource.uri;
    const expectedRig = sourceKind === "pngtuber" ? selectedSource.illustrationRig : undefined;
    const generation = beginAssetOperation("画像ピッカーを開いています...");
    try {
      const pickedUri = await pickStillImageAsset(`${sourceName}-${sourceKind}.png`);
      if (!pickedUri) {
        settleAssetOperation(generation, null);
        return;
      }
      await completePreparedStillImageAsset({
        generation,
        sceneId,
        sourceId,
        sourceKind,
        expectedUri,
        preparedUri: pickedUri,
        expectedRig,
        readyMessage: "画像を選択しました。ネイティブコンポジターで利用できます。"
      });
    } catch {
      const message = "静止画素材を選択できませんでした。";
      if (settleAssetOperation(generation, { kind: "error", message })) {
        Alert.alert("静止画", message);
      }
    }
  };

  const completePreparedLive2DAsset = ({
    generation,
    sceneId,
    sourceId,
    expectedUri,
    preparedUri,
    readyMessage
  }: {
    generation: number;
    sceneId: string;
    sourceId: string;
    expectedUri: string;
    preparedUri: string;
    readyMessage: string;
  }): void => {
    const discardPreparedPackage = (uri: string): void => {
      void discardLive2DModelAsset(uri).catch(() => undefined);
    };
    if (!isAssetOperationCurrent(generation)) {
      discardPreparedPackage(preparedUri);
      return;
    }
    const result = applyPreparedLive2DAssetIfCurrent(
      latestSceneCoordinator.current(),
      sourceId,
      sceneId,
      expectedUri,
      preparedUri
    );
    if (result.status === "stale") {
      discardPreparedPackage(preparedUri);
      settleAssetOperation(generation, {
        kind: "error",
        message: "パッケージの処理中にシーンまたは Live2D ソースが変更されたため、古い結果は破棄しました。"
      });
      return;
    }
    if (result.status === "invalid-uri") {
      discardPreparedPackage(preparedUri);
      settleAssetOperation(generation, {
        kind: "error",
        message: "ネイティブ Live2D 処理が無効な model3.json URI を返しました。"
      });
      return;
    }
    if (publishAssetWorkflowScene(generation, result.scene)) {
      const previousPackageStillUsed = isLive2DModelAssetReferenced(
        latestScenesRef.current,
        expectedUri,
        result.scene
      );
      if (expectedUri !== preparedUri && !previousPackageStillUsed) {
        discardPreparedPackage(expectedUri);
      }
      settleAssetOperation(generation, { kind: "success", message: readyMessage });
    }
  };

  const prepareSelectedLive2DModelAsset = async () => {
    if (setupLocked || selectedSource.kind !== "live2d") {
      return;
    }
    const sceneId = scene.id;
    const sourceId = selectedSource.id;
    const expectedUri = selectedSource.modelJsonUri;
    if (!expectedUri.trim()) {
      const message = "準備する前に Live2D モデルフォルダの URI を入力してください。";
      setAssetPrepareStatus({ kind: "error", message });
      Alert.alert("Live2D モデル", message);
      return;
    }

    const generation = beginAssetOperation("Live2D モデルパッケージを準備しています...");
    try {
      const preparedUri = await prepareLive2DModelAsset(expectedUri, `${sourceId}-live2d`);
      completePreparedLive2DAsset({
        generation,
        sceneId,
        sourceId,
        expectedUri,
        preparedUri,
        readyMessage: "Live2D パッケージを検証しました。ネイティブ Cubism ローダーで利用できます。"
      });
    } catch {
      const message = "Live2D モデルパッケージを準備できませんでした。";
      if (settleAssetOperation(generation, { kind: "error", message })) {
        Alert.alert("Live2D モデル", message);
      }
    }
  };

  const pickSelectedLive2DModelAsset = async () => {
    if (setupLocked || selectedSource.kind !== "live2d") {
      return;
    }
    const sceneId = scene.id;
    const sourceId = selectedSource.id;
    const expectedUri = selectedSource.modelJsonUri;
    const generation = beginAssetOperation("Live2D パッケージピッカーを開いています...");
    try {
      const pickedUri = await pickLive2DModelAsset(`${sourceId}-live2d`);
      if (!pickedUri) {
        settleAssetOperation(generation, null);
        return;
      }
      completePreparedLive2DAsset({
        generation,
        sceneId,
        sourceId,
        expectedUri,
        preparedUri: pickedUri,
        readyMessage: "Live2D パッケージを選択して検証しました。ネイティブ Cubism ローダーで利用できます。"
      });
    } catch {
      const message = "Live2D モデルパッケージを選択できませんでした。";
      if (settleAssetOperation(generation, { kind: "error", message })) {
        Alert.alert("Live2D モデル", message);
      }
    }
  };

  const completePreparedVrmAsset = ({
    generation,
    sceneId,
    sourceId,
    expectedUri,
    preparedUri,
    readyMessage
  }: {
    generation: number;
    sceneId: string;
    sourceId: string;
    expectedUri: string;
    preparedUri: string;
    readyMessage: string;
  }): void => {
    if (!isAssetOperationCurrent(generation)) {
      return;
    }
    const result = applyPreparedVrmAssetIfCurrent(
      latestSceneCoordinator.current(),
      sourceId,
      sceneId,
      expectedUri,
      preparedUri
    );
    if (result.status === "stale") {
      settleAssetOperation(generation, {
        kind: "error",
        message: "モデルの処理中にシーンまたは VRM ソースが変更されたため、古い結果は破棄しました。"
      });
      return;
    }
    if (result.status === "invalid-uri") {
      settleAssetOperation(generation, {
        kind: "error",
        message: "ネイティブ VRM 処理が無効な素材 URI を返しました。"
      });
      return;
    }
    if (publishAssetWorkflowScene(generation, result.scene)) {
      settleAssetOperation(generation, { kind: "success", message: readyMessage });
    }
  };

  const prepareSelectedVrmModelAsset = async () => {
    if (setupLocked || selectedSource.kind !== "vrm") {
      return;
    }
    const sceneId = scene.id;
    const sourceId = selectedSource.id;
    const expectedUri = selectedSource.modelUri;
    const sourceName = selectedSource.name;
    if (!expectedUri.trim()) {
      const message = "準備する前に VRM/GLB の URI を入力してください。";
      setAssetPrepareStatus({ kind: "error", message });
      Alert.alert("VRM モデル", message);
      return;
    }

    const generation = beginAssetOperation("VRM モデルを準備しています...");
    try {
      const preparedUri = await prepareVrmModelAsset(expectedUri, `${sourceName}-vrm.vrm`);
      completePreparedVrmAsset({
        generation,
        sceneId,
        sourceId,
        expectedUri,
        preparedUri,
        readyMessage: "VRM モデルをネイティブローダーの検証に利用できます。"
      });
    } catch {
      const message = "VRM モデル素材を準備できませんでした。";
      if (settleAssetOperation(generation, { kind: "error", message })) {
        Alert.alert("VRM モデル", message);
      }
    }
  };

  const pickSelectedVrmModelAsset = async () => {
    if (setupLocked || selectedSource.kind !== "vrm") {
      return;
    }

    const sceneId = scene.id;
    const sourceId = selectedSource.id;
    const expectedUri = selectedSource.modelUri;
    const sourceName = selectedSource.name;
    const generation = beginAssetOperation("VRM モデルピッカーを開いています...");
    try {
      const pickedUri = await pickVrmModelAsset(`${sourceName}-vrm.vrm`);
      if (!pickedUri) {
        settleAssetOperation(generation, null);
        return;
      }
      completePreparedVrmAsset({
        generation,
        sceneId,
        sourceId,
        expectedUri,
        preparedUri: pickedUri,
        readyMessage: "VRM モデルを選択しました。ネイティブローダーの検証に利用できます。"
      });
    } catch {
      const message = "VRM モデル素材を選択できませんでした。";
      if (settleAssetOperation(generation, { kind: "error", message })) {
        Alert.alert("VRM モデル", message);
      }
    }
  };

  const voicePitchEnginePanelModel = createVoicePitchEnginePanelModel({
    featureEnabled: voicePitchSignalsmithEnabled,
    selectedEngine: profile.micEffects.voicePitchEngine,
    setupLocked,
    isLive,
    androidPublisherMode: isAndroidStudio ? profile.androidPublisherMode : "mediacodec",
    runtime: snapshot.nativeRuntime?.audioProcessing ?? null
  });

  const layeredRigPanelModel =
    selectedSource.kind === "layered-rig"
      ? createLayeredRigImportPanelModel({
          source: selectedSource,
          sceneId: scene.id,
          editor,
          featureEnabled: layeredRigEnabled,
          importSupported: layeredRigImportSupported,
          zipImportSupported: layeredRigZipImportSupported,
          generationSupported: layeredRigGenerationSupported,
          setupLocked,
          assetOperationPending: assetOperationInFlight,
          interruptionMessage: assetPrepareStatus?.kind === "error" ? assetPrepareStatus.message : undefined,
          operation: layeredRigOperation,
          streamStatus: snapshot.state.status,
          runtime: snapshot.nativeRuntime?.composition?.layeredRig
        })
      : null;

  const layeredRigImportDeps: LayeredRigImportDeps = {
    pick: pickLayeredRigPackage,
    discard: discardLayeredRigPackage,
    currentScene: () => latestSceneCoordinator.current(),
    currentScenes: () => latestScenesRef.current,
    isCurrent: isAssetOperationCurrent,
    publish: publishAssetWorkflowScene,
    canDiscard: () => latestStreamStatusRef.current === "idle"
  };

  const importSelectedLayeredRigPackage = async (method: LayeredRigImportMethod, reuse = false) => {
    if (setupLocked || assetOperationInFlight || !layeredRigEnabled) return;
    if (setupLockedRef.current || assetOperationActiveRef.current || selectedSource.kind !== "layered-rig") return;
    if (method === "illustration" && !layeredRigGenerationSupported) return;
    const target = { sceneId: scene.id, sourceId: selectedSource.id, expectedPackageId: selectedSource.packageId };
    if (!targetCurrent(target)) return;
    const retained = pickedRef.current;
    const pending = reuse && editor && editor === editorRef.current && retained?.sessionId === editor.session.sessionId &&
      sameTarget(editor.session, target) ? startRegeneration(editor, assetOperationGenerationRef.current + 1) : null;
    if (reuse && !pending) return;
    updateEditor(pending);
    const initialPhase = reuse ? "generating" : method === "illustration" ? "picking" : "importing";
    const generation = beginAssetOperation(LAYERED_RIG_IMPORT_PHASE_TEXT[initialPhase]);
    const request = { generation, ...target };
    const identity = { generation, sceneId: target.sceneId, sourceId: target.sourceId, method };
    const run = { generation, target, controller: new AbortController() };
    rigRun.current = run;
    const current = () => rigRun.current === run && isAssetOperationCurrent(generation) && targetCurrent(run.target) &&
      (!pending || (editorRef.current?.session.sessionId === pending.session.sessionId &&
        editorRef.current.pendingGeneration === generation));
    const deps = {
      ...layeredRigImportDeps,
      isCurrent: current,
      publish: (id: number, next: SceneDocument) => {
        if (id !== generation || !current()) return false;
        const applied = next.sources.find(source => source.id === target.sourceId);
        if (applied?.kind !== "layered-rig") return false;
        // Observe our own replacement before the parent can render the next scene.
        run.target = { ...target, expectedPackageId: applied.packageId };
        return publishAssetWorkflowScene(id, next);
      }
    };
    setLayeredRigOperation({ phase: initialPhase, ...identity });
    let outcome: SingleImageOutcome;
    try {
      outcome = method === "illustration"
        ? await runSingleImageLayeredRigAssetWorkflow({
            ...deps, signal: run.controller.signal,
            pick: pickLayeredRigIllustration,
            stage: stageGeneratedLayeredRigZip,
            setPhase: phase => {
              if (current()) setLayeredRigOperation({ phase, ...identity });
            }
          }, pending && retained ? { ...request, mode: "reuse", picked: retained.picked,
            preview: pending.session.preview, manualAnchors: pending.manualDraft } : { ...request, mode: "pick" })
        : await runLayeredRigImport({
            ...deps,
            pick: method === "zip" ? pickLayeredRigZipPackage : pickLayeredRigPackage
          }, request);
    } catch (failure) {
      const describe = method === "illustration" ? describeLayeredRigGenerationError : describeLayeredRigImportError;
      outcome = { status: "failed", error: describe(failure) };
    }
    if (rigRun.current !== run) return;
    if (!current() || (outcome.status !== "applied" && outcome.status !== "failed")) {
      invalidateRig();
      return;
    }
    rigRun.current = null;
    settleAssetOperation(generation, null);
    const next = pending ? finishRegeneration(editorRef.current, pending.session.sessionId, request, outcome)
      : createAnchorEditor(request, outcome);
    if (next && outcome.editor) pickedRef.current = { sessionId: next.session.sessionId, picked: outcome.editor.picked };
    updateEditor(next);
    setLayeredRigOperation(outcome.status === "applied" ? { phase: "succeeded", ...identity }
      : { phase: "failed", error: outcome.error, ...identity });
  };

  const removeSelectedLayeredRigPackage = () => {
    if (setupLocked || assetOperationInFlight || !layeredRigEnabled) {
      return;
    }
    if (setupLockedRef.current || assetOperationActiveRef.current || selectedSource.kind !== "layered-rig") {
      return;
    }
    const expectedPackageId = selectedSource.packageId;
    if (expectedPackageId === "") {
      return;
    }

    const sceneId = scene.id;
    const sourceId = selectedSource.id;
    if (!targetCurrent({ sceneId, sourceId, expectedPackageId })) return;
    invalidateRig();
    const generation = beginAssetOperation("パッケージを削除しています…");
    const result = runLayeredRigPackageRemoval(layeredRigImportDeps, { generation, sceneId, sourceId, expectedPackageId });
    if (result.status === "superseded") {
      return;
    }
    if (settleAssetOperation(generation, null)) {
      setLayeredRigOperation(null);
    }
  };

  const confirmSelectedLayeredRigPackageRemoval = (confirmation: { title: string; message: string; confirmLabel: string; cancelLabel: string }) => {
    if (setupLocked || assetOperationInFlight || !layeredRigEnabled) {
      return;
    }
    const presentedGeneration = assetOperationGenerationRef.current;
    Alert.alert(confirmation.title, redactDisplayText(confirmation.message), [
      { text: confirmation.cancelLabel, style: "cancel" },
      { text: confirmation.confirmLabel, style: "destructive", onPress: () => {
        if (assetOperationGenerationRef.current === presentedGeneration) removeSelectedLayeredRigPackage();
      } }
    ]);
  };

  const changeSelectedLayeredRigBreathing = (breathingAmplitude: number) => {
    if (setupLocked || selectedSource.kind !== "layered-rig") {
      return;
    }
    const sourceId = selectedSource.id;
    onSceneChange(
      updateSource(scene, sourceId, (source) => (source.kind === "layered-rig" ? { ...source, breathingAmplitude } : source))
    );
  };

  const startStopControls = (
    <>
      <ActionButton label="配信開始" variant="primary" cta disabled={!canGoLive} onPress={onStart} />
      <ActionButton
        label="配信停止"
        variant="danger"
        cta
        disabled={
          (operationBusy && !canCancelPendingStart && !canPreemptPendingReconnect) ||
          (snapshot.state.status === "stopping" && !canRetryUnconfirmedStop) ||
          !canStop
        }
        onPress={onStop}
      />
    </>
  );

  const iosSetupShortcut = isIosStudio
    ? <ActionButton label="配信設定" onPress={jumpToIosLiveSetup} />
    : null;

  const chatReaderPanel = (
    <>
      {chatOverlayEffects && (
        <MobileChatOverlayEffectsPanel
          source={chatTarget}
          pinned={chatReader.pinnedMessage !== null}
          canPinLatest={pinLatestChatMessage(chatReader) !== chatReader}
          setupLocked={setupLocked}
          effects={chatOverlayEffects}
          onStyleChange={(fields) => {
            if (!chatTarget || setupLocked) return;
            onSceneChange(updateSource(latestSceneCoordinator.current(), chatTarget.id, (s) =>
              s.kind === "chat" ? { ...s, ...fields } : s
            ));
          }}
        />
      )}
      <ChatReaderPanel
        chatReader={chatReader}
        chatReadoutStopStatus={chatReadoutStopStatus}
        platformChat={platformChat}
        view={isAndroidStudio ? (showAndroidSetup ? "setup" : "reader") : "combined"}
        streamKeyOperationPlatform={resolvePlatformStreamKeyOperationPlatform(profile)}
        platformChatAuth={platformChatAuth}
        platformChatOAuth={platformChatOAuth}
        platformChatOAuthFlow={platformChatOAuthFlow}
        twitchDeviceOAuthFlow={twitchDeviceOAuthFlow}
        platformChatOAuthStatus={platformChatOAuthStatus}
        platformStreamKeyStatus={platformStreamKeyStatus}
        platformApiOperationLabel={platformApiOperationLabel}
        platformChatConnection={platformChatConnection}
        onSubmit={onChatCommentSubmit}
        onPin={onChatCommentPin}
        onUnpin={onChatCommentUnpin}
        onSettingsChange={onChatReaderSettingsChange}
        onClearComments={onChatCommentsClear}
        onPlatformChatSettingsChange={onPlatformChatSettingsChange}
        onPlatformChatAuthChange={onPlatformChatAuthChange}
        onPlatformChatOAuthChange={onPlatformChatOAuthChange}
        onPlatformChatOAuthStart={onPlatformChatOAuthStart}
        onTwitchDeviceOAuthStart={onTwitchDeviceOAuthStart}
        onTwitchDeviceOAuthPoll={onTwitchDeviceOAuthPoll}
        onPlatformChatOAuthCallbackApply={onPlatformChatOAuthCallbackApply}
        onPlatformStreamKeyApply={onPlatformStreamKeyApply}
        onPlatformChatConnect={onPlatformChatConnect}
        onPlatformChatDisconnect={onPlatformChatDisconnect}
        onPlatformChatSampleIngest={onPlatformChatSampleIngest}
      />
    </>
  );

  const onboardingReentry = onboarding && (
    <Pressable testID="onboarding-reentry-open" accessibilityRole="button"
      accessibilityState={{ disabled: !onboarding.presentation.canOpen }}
      disabled={!onboarding.presentation.canOpen} onPress={onboarding.onOpen}
      style={[styles.onboardingReentry, !onboarding.presentation.canOpen && { opacity: 0.5 }]}>
      <Text style={{ color: "#5eead4", fontWeight: "700" }}>{onboardingCopy.reentry}</Text>
    </Pressable>
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.studioTopControls} importantForAccessibility={onboarding?.presentation.wizardOpen ? "no-hide-descendants" : undefined}
        accessibilityElementsHidden={onboarding?.presentation.wizardOpen}>
        {showAndroidSetup ? (
          <View style={styles.grid2}>
            <ActionButton label="スタジオに戻る" onPress={() => setAndroidSetupRequested(false)} />
          </View>
        ) : (
          <>
            <View style={isAndroidStudio || (isIosStudio && !stackIosSetupShortcut) ? styles.grid3 : styles.grid2}>
              {startStopControls}
              {isAndroidStudio ? (
                <ActionButton
                  label="配信設定"
                  disabled={!canShowAndroidSetup || setupLocked}
                  onPress={() => {
                    if (canShowAndroidSetup && !setupLocked) setAndroidSetupRequested(true);
                  }}
                />
              ) : !stackIosSetupShortcut ? iosSetupShortcut : null}
            </View>
            {stackIosSetupShortcut ? <View style={[styles.grid2, styles.iosSetupShortcutRow]}>{iosSetupShortcut}</View> : null}
          </>
        )}
      </View>
      <ScrollView
        ref={isIosStudio || onboarding ? studioScrollRef : undefined}
        importantForAccessibility={onboarding?.presentation.wizardOpen ? "no-hide-descendants" : undefined}
        accessibilityElementsHidden={onboarding?.presentation.wizardOpen}
        key={showAndroidSetup ? "setup" : "studio"}
        contentContainerStyle={styles.shell}
        keyboardShouldPersistTaps="handled"
        onLayout={isIosStudio ? ({ nativeEvent }) => { studioLayout.current.viewportHeight = nativeEvent.layout.height; } : undefined}
        onContentSizeChange={isIosStudio ? (_width, height) => { studioLayout.current.contentHeight = height; } : undefined}
      >
        {onboarding?.presentation.bannerVisible && (
          <MobileOnboardingBanner mode={onboarding.presentation.bannerMode}
            onStart={onboarding.onOpen} onDismiss={onboarding.onDismissBanner} />
        )}
        {isAndroidStudio && !showAndroidSetup && onboardingReentry}
        <View style={styles.header}>
          <View style={styles.brandMark}>
            <Text style={styles.brandMarkText}>ML</Text>
          </View>
          <View style={styles.brandTextBlock}>
            <Text style={styles.title}>MobileLiveCaster</Text>
            <Text style={styles.subtitle}>OBSモード</Text>
          </View>
        </View>

        <View style={styles.statusRow}>
          <StatusPill label={streamStatusLabels[snapshot.state.status] ?? snapshot.state.status} tone={isLive ? "live" : snapshot.state.status === "failed" ? "bad" : "idle"} />
          <Metric label={`${snapshot.health.bitrateKbps} kbps`} />
          <Metric label={`${snapshot.health.fps} fps`} />
          <Metric label={`ドロップ ${snapshot.health.droppedFrames}`} />
          {snapshot.health.reconnectAttempts > 0 ? <Metric label={`再試行 ${snapshot.health.reconnectAttempts}`} /> : null}
        </View>

        {diagnosticHeader.tone !== "neutral" && (
          <View style={[styles.diagnosticSummary, diagnosticHeader.tone === "error" ? styles.diagnosticFail : styles.diagnosticWarn]}>
            <Text accessibilityLiveRegion="polite" style={[styles.diagnosticSummaryText,
              diagnosticHeader.tone === "error" ? styles.diagnosticFailText : styles.diagnosticWarnText]}>
              配信診断 ・ {diagnosticHeader.summary}
            </Text>
          </View>
        )}

        {isIosStudio ? (
          <ActionButton label="音声ミキサー" accessibilityHint="音声ミキサーの操作へ移動します。" onPress={jumpToIosMixer} />
        ) : null}

        {!showAndroidSetup ? <>
        <Panel title="プログラム">
          <ProgramPreview
            scene={programScene}
            quality={profile.quality}
            selectedSourceId={selectedSource.id}
            chatMessages={chatOverlayMessages}
            captions={liveCaptionCues}
            captionsEnabled={liveCaption.settings.enabled}
            nowMs={textOverlayClock}
            transitionPreview={sceneTransitionPreview}
            onSelectSource={onSelectSource}
          />
        </Panel>

        <View style={styles.transport}>
          <ActionButton label="プライバシー保護" variant="danger" onPress={onPrivacyShieldActivate} />
          <ActionButton label="再接続" disabled={operationBusy || !isLive} onPress={onReconnect} />
          <ActionButton
            label="配信告知を共有"
            variant={streamAnnouncementPromptVisible ? "warn" : "default"}
            disabled={!isLive || !streamAnnouncementPreview.text}
            onPress={shareStreamAnnouncement}
          />
          <View style={styles.transportReadout}>
            <Text style={styles.mutedText}>{formatElapsed(snapshot.health.elapsedSeconds)}</Text>
            <Text style={styles.mutedText}>{redactDisplayText(snapshot.health.message)}</Text>
          </View>
          {streamAnnouncementPromptVisible ? (
            <View style={styles.streamAnnouncementPrompt}>
              <View style={styles.streamAnnouncementPromptText}>
                <Text style={styles.streamAnnouncementTitle}>配信告知の準備ができました</Text>
                <Text style={styles.streamAnnouncementPreviewText}>{streamAnnouncementPreview.text}</Text>
                {streamAnnouncementPreview.sensitiveValueRemoved ? (
                  <Text style={styles.streamAnnouncementWarning}>機密情報を自動伏字済み</Text>
                ) : null}
                {streamAnnouncementPreview.truncated ? (
                  <Text style={styles.streamAnnouncementWarning}>Discord文字数上限に合わせて短縮済み</Text>
                ) : null}
              </View>
              <View style={styles.streamAnnouncementActions}>
                <ActionButton label="配信告知を共有" variant="primary" onPress={shareStreamAnnouncement} />
                <ActionButton label="閉じる" onPress={() => setStreamAnnouncementPromptVisible(false)} />
              </View>
            </View>
          ) : null}
          {streamAnnouncementShareStatus ? (
            <Text style={styles.streamAnnouncementStatus}>{streamAnnouncementShareStatus}</Text>
          ) : null}
          {streamAnnouncementAutoPostStatus ? (
            <Text style={styles.streamAnnouncementStatus}>{streamAnnouncementAutoPostStatus}</Text>
          ) : null}
          <View style={styles.quickSubtitleBar}>
            <View style={styles.quickSubtitleInputWrap}>
              <Label text="クイック字幕" />
              <TextInput
                value={quickSubtitleText}
                onChangeText={setQuickSubtitleText}
                style={styles.input}
                editable={!quickSubtitleLocked}
                maxLength={220}
                placeholder="配信に表示する字幕・テキスト"
                placeholderTextColor="#9aa4b8"
                returnKeyType="send"
                onSubmitEditing={showQuickSubtitle}
              />
            </View>
            <View style={styles.quickTextStylePicker}>
              <Label text="スタイル" />
              <View style={styles.quickTextStyleButtons}>
                {manualTextOverlayPresets.map((preset) => (
                  <ActionButton
                    key={preset.presetId}
                    label={preset.label}
                    variant={quickTextPresetId === preset.presetId ? "active" : "default"}
                    disabled={quickSubtitleLocked}
                    onPress={() => setQuickTextPresetId(preset.presetId)}
                  />
                ))}
              </View>
            </View>
            <View style={styles.quickTextDurationPicker}>
              <Label text="表示秒数" />
              <View style={styles.quickTextDurationButtons}>
                {quickTextOverlayDurationPresets.map((preset) => (
                  <ActionButton
                    key={preset.id}
                    label={preset.label}
                    variant={quickTextDurationMs === preset.durationMs ? "active" : "default"}
                    disabled={quickSubtitleLocked}
                    onPress={() => setQuickTextDurationMs(preset.durationMs)}
                  />
                ))}
              </View>
            </View>
            <View style={styles.quickTextDurationPicker}>
              <Label text="プリセット動作" />
              <View style={styles.quickTextDurationButtons}>
                {quickTextOverlayPresetActions.map((option) => (
                  <ActionButton
                    key={option.action}
                    label={option.label}
                    variant={quickTextPresetAction === option.action ? "active" : "default"}
                    disabled={quickSubtitleLocked}
                    onPress={() => setQuickTextPresetAction(option.action)}
                  />
                ))}
              </View>
            </View>
            <View style={styles.quickSubtitleActions}>
              <ActionButton label="字幕を表示" disabled={!canShowQuickSubtitle} onPress={showQuickSubtitle} />
              <ActionButton label="次に予約" disabled={!canQueueQuickSubtitle} onPress={queueQuickSubtitle} />
              <ActionButton label="固定表示" disabled={!canPinQuickText} onPress={pinQuickText} />
              <ActionButton label="字幕を隠す" disabled={!canHideManualTextOverlay} onPress={hideManualTextOverlay} />
            </View>
            <TextOverlayStatusStrip status={textOverlayRuntimeStatus} />
            <View style={styles.quickTextDeckEditor}>
              <Label text="字幕デッキ" />
              <TextInput
                value={quickTextDeckInput}
                onChangeText={updateQuickTextDeckInput}
                style={[styles.input, styles.quickTextDeckInput]}
                editable={!quickSubtitleLocked}
                multiline
                numberOfLines={4}
                placeholder={"[subtitle] こんにちは\n[notice] 少しお待ちください"}
                placeholderTextColor="#9aa4b8"
              />
            </View>
            {quickTextDeck.length > 0 ? (
              <View style={styles.quickTextDeckRow}>
                <Text style={styles.quickTextPresetGroupLabel}>カスタムデッキ</Text>
                <View style={styles.quickTextPresetButtons}>
                  {quickTextDeck.map((cue) => (
                    <ActionButton
                      key={cue.id}
                      label={cue.label}
                      disabled={!canUseQuickTextDeck}
                      onPress={() => showQuickTextDeckCue(cue.id)}
                    />
                  ))}
                </View>
              </View>
            ) : null}
            <View style={styles.quickTextPresetRow}>
              {quickTextOverlayPresetGroups.map((group) => (
                <View key={group.category} style={styles.quickTextPresetGroup}>
                  <Text style={styles.quickTextPresetGroupLabel}>{group.label}</Text>
                  <View style={styles.quickTextPresetButtons}>
                    {group.presets.map((preset) => (
                      <ActionButton
                        key={preset.id}
                        label={preset.label}
                        disabled={quickSubtitleLocked}
                        onPress={() => showQuickTextPreset(preset.id)}
                      />
                    ))}
                  </View>
                </View>
              ))}
            </View>
          </View>
          {operationStatus ? (
            <View style={[styles.operationBanner, operationStatus.kind === "error" ? styles.operationBannerError : styles.operationBannerPending]}>
              <Text
                style={[
                  styles.operationBannerText,
                  operationStatus.kind === "error" ? styles.operationBannerErrorText : styles.operationBannerPendingText
                ]}
              >
                {localizeDisplayStatusMessage(operationStatus.message)}
              </Text>
            </View>
          ) : null}
          <StartPreflightBanner report={localizeStreamStartPreflight(startPreflight)} />
          <PublicLaunchChecklistPanel checklist={publicLaunchChecklist} />
        </View>

        <MobileLiveQuickControlBar
          scenes={scenes} activeSceneId={activeSceneId} sceneSwitchLocked={sceneSwitchLocked}
          profile={profile} onProfileChange={onProfileChange} setupLocked={setupLocked}
          soundboard={soundboard} streamStatus={snapshot.state.status}
          onPrivacyShieldActivate={onPrivacyShieldActivate}
          onSceneSwitch={(id) => { if (id !== scene.id) invalidateRig(); onSceneSwitch(id); }}
        />
        <MobileStreamMarkersPanel status={snapshot.state.status} startedAt={snapshot.state.startedAt}
          elapsedSeconds={snapshot.health.elapsedSeconds} />
        {expressionShortcuts && <MobileAvatarExpressionShortcutsPanel controls={expressionShortcuts} />}
        <Panel title="シーン">
          {scenes.map((candidate) => (
            <Pressable
              key={candidate.id}
              disabled={sceneSwitchLocked && candidate.id !== activeSceneId}
              hitSlop={8}
              style={({ pressed }) => [
                styles.sceneRow,
                candidate.id === activeSceneId && styles.selectedRow,
                sceneSwitchLocked && candidate.id !== activeSceneId && styles.disabledRow,
                pressed && styles.pressed
              ]}
              onPress={() => { if (candidate.id !== scene.id) invalidateRig(); onSceneSwitch(candidate.id); }}
            >
              <Text style={styles.sceneName} numberOfLines={1}>
                {candidate.name}
              </Text>
              <Text style={styles.sourceMeta}>ソース {candidate.sources.length}</Text>
            </Pressable>
          ))}

          <View style={styles.grid3}>
            <ActionButton label="複製" disabled={setupLocked} onPress={() => { invalidateRig(); onSceneDuplicate(); }} />
            <ActionButton label="+ 開始待機" disabled={setupLocked} onPress={() => { invalidateRig(); onSceneCreate("starting-soon"); }} />
            <ActionButton label="+ 休憩" disabled={setupLocked} onPress={() => { invalidateRig(); onSceneCreate("break"); }} />
          </View>
          <View style={styles.sceneTransitionControl}>
            <View style={styles.sceneTransitionHeader}>
              <Text style={styles.sourceMeta}>切り替え</Text>
              <Text style={styles.sourceMeta}>
                {sceneTransitionSettings.kind === "cut" ? "即時" : `${sceneTransitionSettings.durationMs}ms`}
              </Text>
            </View>
            <View style={styles.grid2}>
              {sceneTransitionKinds.map((item) => (
                <ActionButton
                  key={item.kind}
                  label={item.label}
                  variant={sceneTransitionSettings.kind === item.kind ? "active" : "default"}
                  disabled={setupLocked}
                  onPress={() => onSceneTransitionChange({ kind: item.kind })}
                />
              ))}
            </View>
            <NumberStepper
              label="継続時間 ms"
              value={sceneTransitionSettings.durationMs}
              min={0}
              max={2000}
              step={50}
              disabled={setupLocked || sceneTransitionSettings.kind === "cut"}
              onChange={(durationMs) => onSceneTransitionChange({ durationMs })}
            />
          </View>
        </Panel>

        <Panel title="ソース" disclosure={{
          testID: "studio-sources", summary: `${scene.sources.length}件 ・ 選択中 ${sourceName}`
        }}>
          {[...scene.sources].reverse().map((source) => (
            <Pressable
              key={source.id}
              hitSlop={8}
              style={({ pressed }) => [styles.sourceRow, source.id === selectedSource.id && styles.selectedRow, pressed && styles.pressed]}
              onPress={() => onSelectSource(source.id)}
            >
              <Text style={styles.sourceKind}>{sourceLabels[source.kind]}</Text>
              <Text style={styles.sourceName} numberOfLines={1}>
                {source.name}
              </Text>
              <Text style={styles.sourceMeta}>{source.visible ? "表示中" : "非表示"} / {source.locked ? "ロック中" : "ロックなし"}</Text>
            </Pressable>
          ))}

          <View style={styles.grid2}>
            {textOverlayPresets.map((preset) => (
              <ActionButton
                key={preset.presetId}
                label={`+ ${preset.label}`}
                disabled={setupLocked}
                onPress={() => addTextOverlayPreset(preset.presetId)}
              />
            ))}
            {getAddableSourceKinds(sourceKinds, layeredRigEnabled).map((kind) => (
              <ActionButton key={kind} label={`+ ${sourceLabels[kind]}`} disabled={setupLocked} onPress={() => addNewSource(kind)} />
            ))}
          </View>

          <View style={styles.grid4}>
            <IconButton disabled={setupLocked} label="前面へ" onPress={() => onSceneChange(reorderSource(scene, selectedSource.id, 1))} />
            <IconButton disabled={setupLocked} label="背面へ" onPress={() => onSceneChange(reorderSource(scene, selectedSource.id, -1))} />
            <IconButton
              disabled={setupLocked}
              label={selectedSource.visible ? "非表示" : "表示"}
              onPress={() => onSceneChange(setVisibility(scene, selectedSource.id, !selectedSource.visible))}
            />
            <IconButton
              disabled={setupLocked}
              label={selectedSource.locked ? "ロック解除" : "ロック"}
              onPress={() => {
                if (!selectedSource.locked) invalidateRig();
                onSceneChange(setLocked(scene, selectedSource.id, !selectedSource.locked));
              }}
            />
          </View>
        </Panel>
        <Panel title="配置・調整" disclosure={{
          testID: "studio-placement", retainBody: true, summary: `${sourceName} ・ ${sourceLabels[selectedSource.kind]}`
        }}>
          <Label text="名前" />
          <TextInput
            value={selectedSource.name}
            onChangeText={(name) => onSceneChange(updateSource(scene, selectedSource.id, (source) => ({ ...source, name })))}
            style={styles.input}
            editable={!setupLocked}
            placeholderTextColor="#9aa4b8"
          />
          {selectedSource.kind === "pngtuber" || selectedSource.kind === "image" ? (
            <>
              <Label text={selectedSource.kind === "pngtuber" ? "静止画 URI" : "画像 URI"} />
              <TextInput
                value={selectedSource.kind === "pngtuber" ? selectedSource.imageUri : selectedSource.uri}
                onChangeText={(uri) =>
                  onSceneChange(
                    updateSource(scene, selectedSource.id, (source) =>
                      source.kind === "pngtuber" ? { ...source, imageUri: uri } : source.kind === "image" ? { ...source, uri } : source
                    )
                  )
                }
                style={styles.input}
                editable={!setupLocked}
                placeholder="content://、file://、または絶対パス"
                placeholderTextColor="#9aa4b8"
              />
              <View style={styles.grid2}>
                <ActionButton
                  label="画像を選択"
                  disabled={setupLocked || assetPrepareStatus?.kind === "pending"}
                  onPress={pickSelectedStillImageAsset}
                />
                <ActionButton
                  label="素材を準備"
                  disabled={setupLocked || assetPrepareStatus?.kind === "pending"}
                  onPress={prepareSelectedStillImageAsset}
                />
              </View>
              {assetPrepareStatus ? (
                <Text
                  style={[
                    styles.assetPrepareStatus,
                    assetPrepareStatus.kind === "success" && styles.assetPrepareSuccess,
                    assetPrepareStatus.kind === "error" && styles.assetPrepareError
                  ]}
                >
                  {redactDisplayText(assetPrepareStatus.message)}
                </Text>
              ) : null}
            </>
          ) : null}
          {selectedSource.kind === "live2d" ? (
            <>
              <Label text="モデル ID" />
              <TextInput
                value={selectedSource.modelId}
                onChangeText={(modelId) =>
                  onSceneChange(
                    updateSource(scene, selectedSource.id, (source) => (source.kind === "live2d" ? { ...source, modelId } : source))
                  )
                }
                style={styles.input}
                editable={!setupLocked}
                placeholderTextColor="#9aa4b8"
              />
              <Label text="Model3 JSON URI" />
              <TextInput
                value={selectedSource.modelJsonUri}
                onChangeText={(modelJsonUri) =>
                  onSceneChange(
                    updateSource(scene, selectedSource.id, (source) =>
                      source.kind === "live2d" ? { ...source, modelJsonUri } : source
                    )
                  )
                }
                style={styles.input}
                editable={!setupLocked}
                placeholder="Live2D モデルフォルダ URI"
                placeholderTextColor="#9aa4b8"
              />
              <View style={styles.grid2}>
                <ActionButton
                  label="モデルフォルダを選択"
                  disabled={setupLocked || assetPrepareStatus?.kind === "pending"}
                  onPress={pickSelectedLive2DModelAsset}
                />
                <ActionButton
                  label="パッケージを準備"
                  disabled={setupLocked || assetPrepareStatus?.kind === "pending"}
                  onPress={prepareSelectedLive2DModelAsset}
                />
              </View>
              {assetPrepareStatus ? (
                <Text
                  style={[
                    styles.assetPrepareStatus,
                    assetPrepareStatus.kind === "success" && styles.assetPrepareSuccess,
                    assetPrepareStatus.kind === "error" && styles.assetPrepareError
                  ]}
                >
                  {redactDisplayText(assetPrepareStatus.message)}
                </Text>
              ) : null}
            </>
          ) : null}
          {selectedSource.kind === "vrm" ? (
            <>
              <Label text="モデル ID" />
              <TextInput
                value={selectedSource.modelId}
                onChangeText={(modelId) =>
                  onSceneChange(
                    updateSource(scene, selectedSource.id, (source) => (source.kind === "vrm" ? { ...source, modelId } : source))
                  )
                }
                style={styles.input}
                editable={!setupLocked}
                placeholderTextColor="#9aa4b8"
              />
              <Label text="VRM URI" />
              <TextInput
                value={selectedSource.modelUri}
                onChangeText={(modelUri) =>
                  onSceneChange(
                    updateSource(scene, selectedSource.id, (source) => (source.kind === "vrm" ? { ...source, modelUri } : source))
                  )
                }
                style={styles.input}
                editable={!setupLocked}
                placeholder="file:// または .vrm/.glb への絶対パス"
                placeholderTextColor="#9aa4b8"
              />
              <View style={styles.grid2}>
                <ActionButton
                  label="VRM を選択"
                  disabled={setupLocked || assetPrepareStatus?.kind === "pending"}
                  onPress={pickSelectedVrmModelAsset}
                />
                <ActionButton
                  label="モデルを準備"
                  disabled={setupLocked || assetPrepareStatus?.kind === "pending"}
                  onPress={prepareSelectedVrmModelAsset}
                />
              </View>
              {assetPrepareStatus ? (
                <Text
                  style={[
                    styles.assetPrepareStatus,
                    assetPrepareStatus.kind === "success" && styles.assetPrepareSuccess,
                    assetPrepareStatus.kind === "error" && styles.assetPrepareError
                  ]}
                >
                  {redactDisplayText(assetPrepareStatus.message)}
                </Text>
              ) : null}
            </>
          ) : null}
          {selectedSource.kind === "layered-rig" && layeredRigPanelModel ? (
            <LayeredRigImportPanel
              model={layeredRigPanelModel}
              editorHandlers={{
                onEdit: update => {
                  if (editor && editor === editorRef.current && !assetOperationActiveRef.current &&
                      targetCurrent(editor.session)) updateEditor(update(editor));
                },
                onRegenerate: () => void importSelectedLayeredRigPackage("illustration", true),
                onCancel: () => {
                  if (editor && editor === editorRef.current && editor.pendingGeneration === rigRun.current?.generation) invalidateRig();
                }
              }}
              onImport={() => void importSelectedLayeredRigPackage("folder")}
              onImportZip={() => void importSelectedLayeredRigPackage("zip")}
              onImportIllustration={() => void importSelectedLayeredRigPackage("illustration")}
              onRemove={() => confirmSelectedLayeredRigPackageRemoval(layeredRigPanelModel.removeConfirmation)}
              onBreathingChange={changeSelectedLayeredRigBreathing}
            />
          ) : null}
          {selectedSource.kind === "text" ? (
            <>
              <Label text="プリセットスタイル" />
              <View style={styles.grid3}>
                {textOverlayPresets.map((preset) => (
                  <ActionButton
                    key={preset.presetId}
                    label={preset.label}
                    disabled={setupLocked}
                    onPress={() =>
                      onSceneChange(
                        updateSource(scene, selectedSource.id, (source) =>
                          source.kind === "text"
                            ? placeLiveCaptionPreset(scene, applyTextOverlayPresetStyle(source, preset.presetId), profile.quality)
                            : source
                        )
                      )
                    }
                  />
                ))}
              </View>
              <Label
                text={
                  selectedSource.timerMode !== "none"
                    ? "タイマー接頭辞"
                    : selectedSource.contentSource === "runtime-caption"
                      ? "代替テキスト"
                      : "テキスト"
                }
              />
              <TextInput
                value={selectedSource.text}
                onChangeText={(text) =>
                  onSceneChange(
                    updateSource(scene, selectedSource.id, (source) => (source.kind === "text" ? { ...source, text } : source))
                  )
                }
                style={[styles.input, styles.multilineInput]}
                editable={!setupLocked}
                multiline
                numberOfLines={selectedSource.mode === "subtitle" || selectedSource.mode === "caption" ? 3 : 2}
                placeholder="オーバーレイの文言"
                placeholderTextColor="#9aa4b8"
              />
              <Label text="タイマー" />
              <View style={styles.grid3}>
                {textSourceTimerModes.map((mode) => (
                  <ActionButton
                    key={mode.timerMode}
                    label={mode.label}
                    variant={selectedSource.timerMode === mode.timerMode ? "active" : "default"}
                    disabled={setupLocked || selectedSource.contentSource !== "manual"}
                    onPress={() =>
                      onSceneChange(
                        updateSource(scene, selectedSource.id, (source) =>
                          source.kind === "text"
                            ? {
                                ...source,
                                timerMode: mode.timerMode,
                                countdownTargetMs:
                                  mode.timerMode === "countdown"
                                    ? source.countdownTargetMs && source.countdownTargetMs > Date.now()
                                      ? source.countdownTargetMs
                                      : Date.now() + 5 * 60 * 1000
                                    : source.countdownTargetMs,
                                activatedAtMs: mode.timerMode === "uptime" ? Date.now() : source.activatedAtMs
                              }
                            : source
                        )
                      )
                    }
                  />
                ))}
              </View>
              {selectedSource.timerMode === "countdown" ? (
                <>
                  <NumberStepper
                    label="カウントダウン(分)"
                    value={formatCountdownTargetMinutes(selectedSource.countdownTargetMs)}
                    min={0}
                    max={720}
                    step={1}
                    disabled={setupLocked}
                    onChange={(minutes) =>
                      onSceneChange(
                        updateSource(scene, selectedSource.id, (source) =>
                          source.kind === "text"
                            ? { ...source, countdownTargetMs: Date.now() + Math.round(minutes) * 60 * 1000 }
                            : source
                        )
                      )
                    }
                  />
                  <Label text="完了時の文言" />
                  <TextInput
                    value={selectedSource.timerCompleteText}
                    onChangeText={(timerCompleteText) =>
                      onSceneChange(
                        updateSource(scene, selectedSource.id, (source) =>
                          source.kind === "text" ? { ...source, timerCompleteText } : source
                        )
                      )
                    }
                    style={styles.input}
                    editable={!setupLocked}
                    maxLength={80}
                    placeholder="まもなく開始…"
                    placeholderTextColor="#9aa4b8"
                  />
                </>
              ) : null}
              <View style={styles.grid3}>
                {textSourceModes.map((mode) => (
                  <ActionButton
                    key={mode.mode}
                    label={mode.label}
                    variant={selectedSource.mode === mode.mode ? "active" : "default"}
                    disabled={setupLocked}
                    onPress={() =>
                      onSceneChange(
                        updateSource(scene, selectedSource.id, (source) =>
                          source.kind === "text" ? { ...source, mode: mode.mode } : source
                        )
                      )
                    }
                  />
                ))}
              </View>
              <View style={styles.grid2}>
                {textSourceContentSources.map((source) => (
                  <ActionButton
                    key={source.contentSource}
                    label={source.label}
                    variant={selectedSource.contentSource === source.contentSource ? "active" : "default"}
                    disabled={setupLocked}
                    onPress={() =>
                      onSceneChange(
                        updateSource(scene, selectedSource.id, (current) =>
                          current.kind === "text" ? { ...current, contentSource: source.contentSource } : current
                        )
                      )
                    }
                  />
                ))}
              </View>
              <View style={styles.grid3}>
                {textSourceVisibilityModes.map((mode) => (
                  <ActionButton
                    key={mode.visibilityMode}
                    label={mode.label}
                    variant={selectedSource.visibilityMode === mode.visibilityMode ? "active" : "default"}
                    disabled={setupLocked}
                    onPress={() =>
                      onSceneChange(
                        updateSource(scene, selectedSource.id, (source) =>
                          source.kind === "text"
                            ? {
                                ...source,
                                visibilityMode: mode.visibilityMode,
                                activatedAtMs: 0
                              }
                            : source
                        )
                      )
                    }
                  />
                ))}
                <ActionButton
                  label="今すぐ表示"
                  variant={selectedSource.visibilityMode === "timed" ? "active" : "default"}
                  disabled={setupLocked || selectedSource.visibilityMode !== "timed"}
                  onPress={() => onSceneChange(activateTimedTextSource(scene, selectedSource.id))}
                />
              </View>
              <NumberStepper
                label="秒数で表示"
                value={Math.round(selectedSource.displayDurationMs / 1000)}
                min={1}
                max={60}
                step={1}
                disabled={setupLocked || selectedSource.visibilityMode !== "timed"}
                onChange={(displaySeconds) =>
                  onSceneChange(
                    updateSource(scene, selectedSource.id, (source) =>
                      source.kind === "text"
                        ? { ...source, displayDurationMs: Math.round(displaySeconds) * 1000 }
                        : source
                    )
                  )
                }
              />
              {selectedSource.contentSource === "runtime-caption" ? (
                <ActionButton
                  label={selectedSource.showCaptionSpeaker ? "話者名 オン" : "話者名 オフ"}
                  variant={selectedSource.showCaptionSpeaker ? "active" : "default"}
                  disabled={setupLocked}
                  onPress={() =>
                    onSceneChange(
                      updateSource(scene, selectedSource.id, (source) =>
                        source.kind === "text" ? { ...source, showCaptionSpeaker: !source.showCaptionSpeaker } : source
                      )
                    )
                  }
                />
              ) : null}
              <View style={styles.grid3}>
                {textSourceAlignments.map((align) => (
                  <ActionButton
                    key={align}
                    label={align}
                    variant={selectedSource.align === align ? "active" : "default"}
                    disabled={setupLocked}
                    onPress={() =>
                      onSceneChange(
                        updateSource(scene, selectedSource.id, (source) =>
                          source.kind === "text" ? { ...source, align } : source
                        )
                      )
                    }
                  />
                ))}
              </View>
              <NumberStepper
                label="文字サイズ"
                value={selectedSource.fontSize}
                min={10}
                max={180}
                step={2}
                disabled={setupLocked}
                onChange={(fontSize) =>
                  onSceneChange(updateSource(scene, selectedSource.id, (source) => (source.kind === "text" ? { ...source, fontSize } : source)))
                }
              />
              <NumberStepper
                label="最大行数"
                value={selectedSource.maxLines}
                min={1}
                max={4}
                step={1}
                disabled={setupLocked}
                onChange={(maxLines) =>
                  onSceneChange(
                    updateSource(scene, selectedSource.id, (source) =>
                      source.kind === "text" ? { ...source, maxLines: Math.round(maxLines) } : source
                    )
                  )
                }
              />
              <Label text="文字色" />
              <TextInput
                value={selectedSource.color}
                onChangeText={(color) =>
                  onSceneChange(updateSource(scene, selectedSource.id, (source) => (source.kind === "text" ? { ...source, color } : source)))
                }
                style={styles.input}
                editable={!setupLocked}
                placeholder="#f8fafc"
                placeholderTextColor="#9aa4b8"
              />
              <Label text="背景色" />
              <TextInput
                value={selectedSource.backgroundColor}
                onChangeText={(backgroundColor) =>
                  onSceneChange(
                    updateSource(scene, selectedSource.id, (source) =>
                      source.kind === "text" ? { ...source, backgroundColor } : source
                    )
                  )
                }
                style={styles.input}
                editable={!setupLocked}
                placeholder="#000000"
                placeholderTextColor="#9aa4b8"
              />
              <NumberStepper
                label="背景の不透明度"
                value={selectedSource.backgroundOpacity}
                min={0}
                max={1}
                step={0.05}
                disabled={setupLocked}
                onChange={(backgroundOpacity) =>
                  onSceneChange(
                    updateSource(scene, selectedSource.id, (source) =>
                      source.kind === "text" ? { ...source, backgroundOpacity } : source
                    )
                  )
                }
              />
              <Label text="輪郭色" />
              <TextInput
                value={selectedSource.outlineColor}
                onChangeText={(outlineColor) =>
                  onSceneChange(
                    updateSource(scene, selectedSource.id, (source) =>
                      source.kind === "text" ? { ...source, outlineColor } : source
                    )
                  )
                }
                style={styles.input}
                editable={!setupLocked}
                placeholder="#000000"
                placeholderTextColor="#9aa4b8"
              />
              <NumberStepper
                label="輪郭の太さ"
                value={selectedSource.outlineWidth}
                min={0}
                max={12}
                step={1}
                disabled={setupLocked}
                onChange={(outlineWidth) =>
                  onSceneChange(
                    updateSource(scene, selectedSource.id, (source) =>
                      source.kind === "text" ? { ...source, outlineWidth } : source
                    )
                  )
                }
              />
            </>
          ) : null}
          {selectedSource.kind === "pngtuber" ? (
            <>
              <ActionButton
                label="自動リグ"
                disabled={setupLocked || assetPrepareStatus?.kind === "pending"}
                onPress={autoRigSelectedAvatar}
              />
              <MobileAvatarRigQualityPanel
                rig={selectedSource.illustrationRig}
                motion={rigPreviewSource ? rigPreviewSource.motion : selectedSource.motion}
                blink={rigPreviewSource?.blink ?? selectedSource.blink}
                mouthOpen={rigPreviewSource?.mouthOpen ?? selectedSource.mouthOpen}
              />
              <View style={styles.grid2}>
                <ActionButton
                  label="メッシュ"
                  variant={selectedSource.illustrationRig.deformationMode === "mesh-v1" ? "active" : "default"}
                  disabled={setupLocked}
                  onPress={() => updateSelectedIllustrationRig("deformationMode", "mesh-v1")}
                />
                <ActionButton
                  label="従来方式"
                  variant={selectedSource.illustrationRig.deformationMode === "slices-v1" ? "active" : "default"}
                  disabled={setupLocked}
                  onPress={() => updateSelectedIllustrationRig("deformationMode", "slices-v1")}
                />
              </View>
              <NumberStepper
                label="顔の中心X"
                value={selectedSource.illustrationRig.faceCenterX}
                min={0.05}
                max={0.95}
                step={0.05}
                disabled={setupLocked}
                onChange={(faceCenterX) => updateSelectedIllustrationRig("faceCenterX", faceCenterX)}
              />
              <NumberStepper
                label="顔の中心Y"
                value={selectedSource.illustrationRig.faceCenterY}
                min={0.15}
                max={0.85}
                step={0.05}
                disabled={setupLocked}
                onChange={(faceCenterY) => updateSelectedIllustrationRig("faceCenterY", faceCenterY)}
              />
              <NumberStepper
                label="顔の範囲"
                value={selectedSource.illustrationRig.faceRange}
                min={0.08}
                max={0.6}
                step={0.05}
                disabled={setupLocked}
                onChange={(faceRange) => updateSelectedIllustrationRig("faceRange", faceRange)}
              />
              <NumberStepper
                label="生え際"
                value={selectedSource.illustrationRig.hairLineY}
                min={0.05}
                max={0.55}
                step={0.05}
                disabled={setupLocked}
                onChange={(hairLineY) => updateSelectedIllustrationRig("hairLineY", hairLineY)}
              />
              <NumberStepper
                label="肩のライン"
                value={selectedSource.illustrationRig.shoulderLineY}
                min={0.45}
                max={0.95}
                step={0.05}
                disabled={setupLocked}
                onChange={(shoulderLineY) => updateSelectedIllustrationRig("shoulderLineY", shoulderLineY)}
              />
              <NumberStepper
                label="左目X"
                value={selectedSource.illustrationRig.leftEyeX}
                min={0.05}
                max={0.95}
                step={0.05}
                disabled={setupLocked}
                onChange={(leftEyeX) => updateSelectedIllustrationRig("leftEyeX", leftEyeX)}
              />
              <NumberStepper
                label="右目X"
                value={selectedSource.illustrationRig.rightEyeX}
                min={0.05}
                max={0.95}
                step={0.05}
                disabled={setupLocked}
                onChange={(rightEyeX) => updateSelectedIllustrationRig("rightEyeX", rightEyeX)}
              />
              <NumberStepper
                label="目のライン"
                value={selectedSource.illustrationRig.eyeLineY}
                min={0.12}
                max={0.65}
                step={0.05}
                disabled={setupLocked}
                onChange={(eyeLineY) => updateSelectedIllustrationRig("eyeLineY", eyeLineY)}
              />
              <NumberStepper
                label="口の中心X"
                value={selectedSource.illustrationRig.mouthCenterX}
                min={0.05}
                max={0.95}
                step={0.05}
                disabled={setupLocked}
                onChange={(mouthCenterX) => updateSelectedIllustrationRig("mouthCenterX", mouthCenterX)}
              />
              <NumberStepper
                label="口のライン"
                value={selectedSource.illustrationRig.mouthLineY}
                min={0.25}
                max={0.85}
                step={0.05}
                disabled={setupLocked}
                onChange={(mouthLineY) => updateSelectedIllustrationRig("mouthLineY", mouthLineY)}
              />
              {selectedSource.illustrationRig.deformationMode === "mesh-v1" ? (
                <>
                  <NumberStepper
                    label="メッシュ列数"
                    value={selectedSource.illustrationRig.meshColumns}
                    min={4}
                    max={16}
                    step={1}
                    disabled={setupLocked}
                    onChange={(meshColumns) => updateSelectedIllustrationRig("meshColumns", Math.round(meshColumns))}
                  />
                  <NumberStepper
                    label="メッシュ行数"
                    value={selectedSource.illustrationRig.meshRows}
                    min={8}
                    max={32}
                    step={1}
                    disabled={setupLocked}
                    onChange={(meshRows) => updateSelectedIllustrationRig("meshRows", Math.round(meshRows))}
                  />
                </>
              ) : (
                <NumberStepper
                  label="リグ分割数"
                  value={selectedSource.illustrationRig.sliceCount}
                  min={12}
                  max={40}
                  step={1}
                  disabled={setupLocked}
                  onChange={(sliceCount) => updateSelectedIllustrationRig("sliceCount", Math.round(sliceCount))}
                />
              )}
            </>
          ) : null}
          {selectedSource.kind === "chat" ? (
            <>
              <NumberStepper
                label="表示件数"
                value={selectedSource.maxMessages}
                min={1}
                max={8}
                step={1}
                disabled={setupLocked}
                onChange={(maxMessages) =>
                  onSceneChange(
                    updateSource(scene, selectedSource.id, (source) =>
                      source.kind === "chat" ? { ...source, maxMessages: Math.round(maxMessages) } : source
                    )
                  )
                }
              />
              <NumberStepper
                label="最大文字数"
                value={selectedSource.maxMessageLength}
                min={40}
                max={240}
                step={10}
                disabled={setupLocked}
                onChange={(maxMessageLength) =>
                  onSceneChange(
                    updateSource(scene, selectedSource.id, (source) =>
                      source.kind === "chat" ? { ...source, maxMessageLength: Math.round(maxMessageLength) } : source
                    )
                  )
                }
              />
              <Label text="文字色" />
              <TextInput
                value={selectedSource.color}
                onChangeText={(color) =>
                  onSceneChange(
                    updateSource(scene, selectedSource.id, (source) => (source.kind === "chat" ? { ...source, color } : source))
                  )
                }
                style={styles.input}
                editable={!setupLocked}
                placeholder="#f8fafc"
                placeholderTextColor="#9aa4b8"
              />
              <View style={styles.grid2}>
                <ActionButton
                  label={selectedSource.showAuthor ? "投稿者名 オン" : "投稿者名 オフ"}
                  variant={selectedSource.showAuthor ? "active" : "default"}
                  disabled={setupLocked}
                  onPress={() =>
                    onSceneChange(
                      updateSource(scene, selectedSource.id, (source) =>
                        source.kind === "chat" ? { ...source, showAuthor: !source.showAuthor } : source
                      )
                    )
                  }
                />
                <ActionButton
                  label={selectedSource.redactUrls ? "URL伏字 オン" : "URL伏字 オフ"}
                  variant={selectedSource.redactUrls ? "active" : "default"}
                  disabled={setupLocked}
                  onPress={() =>
                    onSceneChange(
                      updateSource(scene, selectedSource.id, (source) =>
                        source.kind === "chat" ? { ...source, redactUrls: !source.redactUrls } : source
                      )
                    )
                  }
                />
                <ActionButton
                  label={selectedSource.backgroundOpacity > 0 ? "背景 オン" : "背景 オフ"}
                  variant={selectedSource.backgroundOpacity > 0 ? "active" : "default"}
                  disabled={setupLocked}
                  onPress={() =>
                    onSceneChange(
                      updateSource(scene, selectedSource.id, (source) =>
                        source.kind === "chat"
                          ? { ...source, backgroundOpacity: source.backgroundOpacity > 0 ? 0 : 0.42 }
                          : source
                      )
                    )
                  }
                />
              </View>
            </>
          ) : null}
          <Stepper
            label="X"
            value={selectedSource.transform.x}
            disabled={setupLocked}
            onChange={(x) => onSceneChange(updateTransform(scene, selectedSource.id, { x }))}
          />
          <Stepper
            label="Y"
            value={selectedSource.transform.y}
            disabled={setupLocked}
            onChange={(y) => onSceneChange(updateTransform(scene, selectedSource.id, { y }))}
          />
          <Stepper
            label="幅"
            value={selectedSource.transform.width}
            disabled={setupLocked}
            onChange={(width) => onSceneChange(updateTransform(scene, selectedSource.id, { width }))}
          />
          <Stepper
            label="高さ"
            value={selectedSource.transform.height}
            disabled={setupLocked}
            onChange={(height) => onSceneChange(updateTransform(scene, selectedSource.id, { height }))}
          />
          <Stepper
            label="不透明度"
            value={selectedSource.transform.opacity}
            disabled={setupLocked}
            onChange={(opacity) => onSceneChange(updateTransform(scene, selectedSource.id, { opacity }))}
          />
        </Panel>

        <Panel
          title="音声ミキサー"
          onLayout={isIosStudio || onboarding ? ({ nativeEvent }) => { studioLayout.current.mixerY = nativeEvent.layout.y; jumpToRecordingWhenReady(); } : undefined}
          titleRef={isIosStudio ? mixerTitleRef : undefined}
        >
          <Stepper label="リップシンク" value={avatarRuntime.mouthOpen} onChange={onMicLevelChange} />
          <View style={styles.levelTrack}>
            <View style={[styles.levelFill, { width: `${Math.round(avatarRuntime.mouthOpen * 100)}%` }]} />
          </View>
          <View style={[styles.audioGuardChip, audioGuardChipStyle(diagnostics.audio.audioGuard.status)]}>
            <Text style={styles.audioGuardTitle}>ピークガード</Text>
            <Text style={styles.audioGuardText}>{diagnostics.audio.audioGuard.summary}</Text>
          </View>
          <View style={[styles.audioGuardChip, audioGuardChipStyle(diagnostics.audio.audioSilenceGuard.status)]}>
            <Text style={styles.audioGuardTitle}>無音ガード</Text>
            <Text style={styles.audioGuardText}>{diagnostics.audio.audioSilenceGuard.summary}</Text>
          </View>
          <View style={styles.grid2}>
            {expressions.map((expression) => (
              <ActionButton
                key={expression}
                label={expression}
                variant={avatarRuntime.expression === expression ? "active" : "default"}
                onPress={() => onExpressionChange(expression)}
              />
            ))}
          </View>

          <View style={styles.grid2}>
            <ActionButton
              label="モニター"
              variant={profile.micEffects.monitorEnabled ? "active" : "default"}
              disabled={setupLocked}
              onPress={() => updateMicEffects({ monitorEnabled: !profile.micEffects.monitorEnabled })}
            />
            <ActionButton
              label="ヘッドホン"
              variant={profile.micEffects.monitorHeadphonesOnly ? "active" : "default"}
              disabled={setupLocked}
              onPress={() => updateMicEffects({ monitorHeadphonesOnly: !profile.micEffects.monitorHeadphonesOnly })}
            />
          </View>
          <NumberStepper
            label="モニター"
            value={profile.micEffects.monitorVolume}
            min={0}
            max={1}
            step={0.05}
            disabled={setupLocked || !profile.micEffects.monitorEnabled}
            onChange={(monitorVolume) => updateMicEffects({ monitorVolume })}
          />
          <View style={[styles.audioGuardChip, audioGuardChipStyle(monitorReadout.tone)]}>
            <Text style={styles.audioGuardTitle}>マイクモニター</Text>
            <Text style={styles.audioGuardText} accessibilityLiveRegion="polite">
              {monitorReadout.label}{"\n"}{monitorReadout.detail}
            </Text>
          </View>
          {localTestRecording?.runtime.capability.supported && (
            <View onLayout={({ nativeEvent }) => { studioLayout.current.recordingY = nativeEvent.layout.y; jumpToRecordingWhenReady(); }}>
              <MobileLocalTestRecordingPanel localTestRecording={localTestRecording} setupLocked={setupLocked} streamStatus={snapshot.state.status} />
            </View>
          )}
          {soundboard?.runtime.capability.supported && (
            <MobileSoundboardPanel soundboard={soundboard} setupLocked={setupLocked} streamStatus={snapshot.state.status} />
          )}
          <Label text="配信音声ミックス" />
          {broadcastMixerChannels.map((channel) => {
            const settings = profile.broadcastMixer[channel.id];
            return (
              <View key={channel.id} style={styles.broadcastMixerRow}>
                <ActionButton
                  label={settings.muted ? "ミュート" : "出力中"}
                  variant={settings.muted ? "active" : "default"}
                  disabled={setupLocked}
                  onPress={() => updateBroadcastMixerChannel(channel.id, { muted: !settings.muted })}
                />
                <View style={styles.broadcastMixerVolume}>
                  <NumberStepper
                    label={channel.label}
                    value={settings.volume}
                    min={0}
                    max={1}
                    step={0.05}
                    disabled={setupLocked || settings.muted}
                    onChange={(volume) => updateBroadcastMixerChannel(channel.id, { volume })}
                  />
                </View>
              </View>
            );
          })}

          <MobileCollapsibleSection title="マイク DSP" testID="studio-dsp"
            summary={`エフェクト ${profile.micEffects.enabled ? "オン" : "オフ"} ・ ${getMicEffectPreset(profile.micEffects.presetId)?.name ?? "カスタム"} ・ ダッキング ${profile.micEffects.duckingEnabled ? "オン" : "オフ"}`}>
          <View style={styles.grid2}>
            <ActionButton
              label="オフ"
              variant={!profile.micEffects.enabled ? "active" : "default"}
              disabled={setupLocked}
              onPress={() => updateMicEffects({ enabled: false })}
            />
            <ActionButton
              label="エフェクト"
              variant={profile.micEffects.enabled ? "active" : "default"}
              disabled={setupLocked}
              onPress={() => updateMicEffects({ enabled: true })}
            />
          </View>

          <Label text="マイクプリセット" />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.destinationRow}>
            {micEffectPresets.map((preset) => (
              <Pressable
                key={preset.id}
                hitSlop={8}
                style={({ pressed }) => [styles.destinationChip, preset.id === profile.micEffects.presetId && styles.destinationChipActive, pressed && styles.pressed]}
                disabled={setupLocked}
                onPress={() => updateMicPreset(preset.id)}
              >
                <Text style={styles.destinationName}>{preset.name}</Text>
                <Text style={styles.destinationMeta}>{preset.inputGainDb > 0 ? `+${preset.inputGainDb}` : preset.inputGainDb} dB</Text>
              </Pressable>
            ))}
          </ScrollView>

          <NumberStepper
            label="入力ゲイン dB"
            value={profile.micEffects.inputGainDb}
            min={-12}
            max={12}
            step={1}
            disabled={setupLocked}
            onChange={(inputGainDb) => updateMicEffects({ inputGainDb })}
          />
          <NumberStepper
            label="ノイズゲート dB"
            value={profile.micEffects.noiseGateDb}
            min={-70}
            max={-25}
            step={1}
            disabled={setupLocked}
            onChange={(noiseGateDb) => updateMicEffects({ noiseGateDb })}
          />
          <Label text="コンプレッサー方式" />
          <View style={styles.grid2}>
            <ActionButton
              label="シンプル"
              variant={!profile.micEffects.compressorAdvancedEnabled ? "active" : "default"}
              disabled={setupLocked}
              onPress={() => updateMicEffects({ compressorAdvancedEnabled: false })}
            />
            <ActionButton
              label="詳細"
              variant={profile.micEffects.compressorAdvancedEnabled ? "active" : "default"}
              disabled={setupLocked}
              onPress={() => updateMicEffects({ compressorAdvancedEnabled: true })}
            />
          </View>
          {!profile.micEffects.compressorAdvancedEnabled ? (
            <NumberStepper
              label="圧縮量"
              value={profile.micEffects.compression}
              min={0}
              max={1}
              step={0.05}
              disabled={setupLocked}
              onChange={(compression) => updateMicEffects({ compression })}
            />
          ) : (
            <>
              <NumberStepper
                label="スレッショルド dB"
                value={profile.micEffects.compressorThresholdDb}
                min={-40}
                max={-3}
                step={1}
                disabled={setupLocked}
                onChange={(compressorThresholdDb) => updateMicEffects({ compressorThresholdDb })}
              />
              <NumberStepper
                label="レシオ :1"
                value={profile.micEffects.compressorRatio}
                min={1}
                max={20}
                step={0.5}
                disabled={setupLocked}
                onChange={(compressorRatio) => updateMicEffects({ compressorRatio })}
              />
              <NumberStepper
                label="ニー dB"
                value={profile.micEffects.compressorKneeDb}
                min={0}
                max={12}
                step={0.5}
                disabled={setupLocked}
                onChange={(compressorKneeDb) => updateMicEffects({ compressorKneeDb })}
              />
              <NumberStepper
                label="アタック ms"
                value={profile.micEffects.compressorAttackMs}
                min={1}
                max={100}
                step={1}
                disabled={setupLocked}
                onChange={(compressorAttackMs) => updateMicEffects({ compressorAttackMs })}
              />
              <NumberStepper
                label="リリース ms"
                value={profile.micEffects.compressorReleaseMs}
                min={20}
                max={1_000}
                step={10}
                disabled={setupLocked}
                onChange={(compressorReleaseMs) => updateMicEffects({ compressorReleaseMs })}
              />
              <NumberStepper
                label="メイクアップ dB"
                value={profile.micEffects.compressorMakeupGainDb}
                min={0}
                max={12}
                step={0.5}
                disabled={setupLocked}
                onChange={(compressorMakeupGainDb) => updateMicEffects({ compressorMakeupGainDb })}
              />
            </>
          )}
          <Label text="3バンド EQ" />
          <NumberStepper
            label="低域 dB"
            value={profile.micEffects.eqLowDb}
            min={-12}
            max={12}
            step={0.5}
            disabled={setupLocked}
            onChange={(eqLowDb) => updateMicEffects({ eqLowDb })}
          />
          <NumberStepper
            label="中域 dB"
            value={profile.micEffects.eqMidDb}
            min={-12}
            max={12}
            step={0.5}
            disabled={setupLocked}
            onChange={(eqMidDb) => updateMicEffects({ eqMidDb })}
          />
          <NumberStepper
            label="高域 dB"
            value={profile.micEffects.eqHighDb}
            min={-12}
            max={12}
            step={0.5}
            disabled={setupLocked}
            onChange={(eqHighDb) => updateMicEffects({ eqHighDb })}
          />
          <NumberStepper
            label="ボイスピッチ"
            value={profile.micEffects.voicePitchSemitones}
            min={-12}
            max={12}
            step={1}
            disabled={setupLocked}
            onChange={(voicePitchSemitones) => updateMicEffects({ voicePitchSemitones })}
          />
          {voicePitchEnginePanelModel ? (
            <VoicePitchEnginePanel
              model={voicePitchEnginePanelModel}
              onSelect={(voicePitchEngine) => updateMicEffects({ voicePitchEngine })}
            />
          ) : null}
          <NumberStepper
            label="リバーブ"
            value={profile.micEffects.reverbMix}
            min={0}
            max={0.5}
            step={0.05}
            disabled={setupLocked}
            onChange={(reverbMix) => updateMicEffects({ reverbMix })}
          />
          <Label text="自動ダッキング" />
          <View style={styles.grid2}>
            <ActionButton
              label="オフ"
              variant={!profile.micEffects.duckingEnabled ? "active" : "default"}
              disabled={setupLocked}
              onPress={() => updateMicEffects({ duckingEnabled: false })}
            />
            <ActionButton
              label="ダッキング"
              variant={profile.micEffects.duckingEnabled ? "active" : "default"}
              disabled={setupLocked}
              onPress={() => updateMicEffects({ duckingEnabled: true })}
            />
          </View>
          {profile.micEffects.duckingEnabled ? (
            <>
              <NumberStepper
                label="ダッキング開始レベル dB"
                value={profile.micEffects.duckingThresholdDb}
                min={-60}
                max={-10}
                step={1}
                disabled={setupLocked}
                onChange={(duckingThresholdDb) => updateMicEffects({ duckingThresholdDb })}
              />
              <NumberStepper
                label="ダッキング量 dB"
                value={profile.micEffects.duckingAttenuationDb}
                min={0}
                max={24}
                step={1}
                disabled={setupLocked}
                onChange={(duckingAttenuationDb) => updateMicEffects({ duckingAttenuationDb })}
              />
              <NumberStepper
                label="ダッキングのアタック ms"
                value={profile.micEffects.duckingAttackMs}
                min={5}
                max={250}
                step={5}
                disabled={setupLocked}
                onChange={(duckingAttackMs) => updateMicEffects({ duckingAttackMs })}
              />
              <NumberStepper
                label="ダッキングのホールド ms"
                value={profile.micEffects.duckingHoldMs}
                min={0}
                max={1_000}
                step={10}
                disabled={setupLocked}
                onChange={(duckingHoldMs) => updateMicEffects({ duckingHoldMs })}
              />
              <NumberStepper
                label="ダッキングのリリース ms"
                value={profile.micEffects.duckingReleaseMs}
                min={50}
                max={2_000}
                step={10}
                disabled={setupLocked}
                onChange={(duckingReleaseMs) => updateMicEffects({ duckingReleaseMs })}
              />
            </>
          ) : null}
          </MobileCollapsibleSection>
          <MobileCollapsibleSection title="顔追跡・リグ" testID="studio-tracking"
            summary={`追跡 ${profile.faceTracking.enabled ? "オン" : "オフ"} ・ ${{ disabled: "停止中", tracking: "追跡中", lost: "顔を検出できません" }[faceTrackingRuntime.status]}`}
            tone={faceTrackingRuntime.status === "lost" ? "warning" : "neutral"}>
          <View style={styles.grid2}>
            <ActionButton
              label="オフ"
              variant={!profile.faceTracking.enabled ? "active" : "default"}
              disabled={setupLocked}
              onPress={() => updateFaceTracking({ enabled: false })}
            />
            <ActionButton
              label="追跡"
              variant={profile.faceTracking.enabled ? "active" : "default"}
              disabled={setupLocked}
              onPress={() => updateFaceTracking({ enabled: true })}
            />
          </View>

          <Label text="顔入力" />
          <View style={styles.grid2}>
            <ActionButton
              label="シミュレーション"
              variant={profile.faceTracking.inputMode === "simulated" ? "active" : "default"}
              disabled={setupLocked}
              onPress={() => updateFaceTracking({ inputMode: "simulated" })}
            />
            <ActionButton
              label="ネイティブ"
              variant={profile.faceTracking.inputMode === "native-camera" ? "active" : "default"}
              disabled={setupLocked}
              onPress={() => updateFaceTracking({ inputMode: "native-camera" })}
            />
          </View>

          <Label text="リグ" />
          <View style={styles.grid2}>
            <ActionButton
              label="静止画 2D"
              variant={profile.faceTracking.rigMode === "still-image-2d" ? "active" : "default"}
              disabled={setupLocked}
              onPress={() => updateFaceTracking({ rigMode: "still-image-2d" })}
            />
            <ActionButton
              label="レイヤー"
              variant={profile.faceTracking.rigMode === "layered-2d" ? "active" : "default"}
              disabled={setupLocked}
              onPress={() => updateFaceTracking({ rigMode: "layered-2d" })}
            />
          </View>

          <NumberStepper
            label="追従の強さ"
            value={profile.faceTracking.trackingStrength}
            min={0}
            max={1}
            step={0.05}
            disabled={setupLocked}
            onChange={(trackingStrength) => updateFaceTracking({ trackingStrength })}
          />
          <NumberStepper
            label="スムージング"
            value={profile.faceTracking.smoothing}
            min={0}
            max={1}
            step={0.05}
            disabled={setupLocked}
            onChange={(smoothing) => updateFaceTracking({ smoothing })}
          />
          <NumberStepper
            label="不感帯"
            value={profile.faceTracking.deadZone}
            min={0}
            max={0.2}
            step={0.01}
            disabled={setupLocked}
            onChange={(deadZone) => updateFaceTracking({ deadZone })}
          />
          <NumberStepper
            label="急な動きの上限"
            value={profile.faceTracking.maxMotionStep}
            min={0.04}
            max={1}
            step={0.05}
            disabled={setupLocked}
            onChange={(maxMotionStep) => updateFaceTracking({ maxMotionStep })}
          />
          <NumberStepper
            label="見失い時の復帰速度"
            value={profile.faceTracking.lostReturnSpeed}
            min={0}
            max={1}
            step={0.05}
            disabled={setupLocked}
            onChange={(lostReturnSpeed) => updateFaceTracking({ lostReturnSpeed })}
          />
          <NumberStepper
            label="頭部可動域"
            value={profile.faceTracking.headRange}
            min={0}
            max={1}
            step={0.05}
            disabled={setupLocked}
            onChange={(headRange) => updateFaceTracking({ headRange })}
          />
          <NumberStepper
            label="体の可動域"
            value={profile.faceTracking.bodyRange}
            min={0}
            max={1}
            step={0.05}
            disabled={setupLocked}
            onChange={(bodyRange) => updateFaceTracking({ bodyRange })}
          />
          <NumberStepper
            label="イラスト変形"
            value={profile.faceTracking.illustrationDeform}
            min={0}
            max={1}
            step={0.05}
            disabled={setupLocked}
            onChange={(illustrationDeform) => updateFaceTracking({ illustrationDeform })}
          />
          <NumberStepper
            label="髪の揺れ"
            value={profile.faceTracking.hairSway}
            min={0}
            max={1}
            step={0.05}
            disabled={setupLocked}
            onChange={(hairSway) => updateFaceTracking({ hairSway })}
          />
          <NumberStepper
            label="目の変形"
            value={profile.faceTracking.eyeDeform}
            min={0}
            max={1}
            step={0.05}
            disabled={setupLocked}
            onChange={(eyeDeform) => updateFaceTracking({ eyeDeform })}
          />
          <NumberStepper
            label="口の変形"
            value={profile.faceTracking.mouthDeform}
            min={0}
            max={1}
            step={0.05}
            disabled={setupLocked}
            onChange={(mouthDeform) => updateFaceTracking({ mouthDeform })}
          />
          <NumberStepper
            label="口の感度"
            value={profile.faceTracking.mouthSensitivity}
            min={0.2}
            max={2}
            step={0.05}
            disabled={setupLocked}
            onChange={(mouthSensitivity) => updateFaceTracking({ mouthSensitivity })}
          />
          <NumberStepper
            label="まばたきの感度"
            value={profile.faceTracking.blinkSensitivity}
            min={0.2}
            max={2}
            step={0.05}
            disabled={setupLocked}
            onChange={(blinkSensitivity) => updateFaceTracking({ blinkSensitivity })}
          />
          <View style={styles.grid2}>
            <ActionButton
              label="自動表情"
              variant={profile.faceTracking.autoExpression ? "active" : "default"}
              disabled={setupLocked}
              onPress={() => updateFaceTracking({ autoExpression: !profile.faceTracking.autoExpression })}
            />
            <ActionButton label="キャリブレーション" disabled={setupLocked} onPress={onFaceTrackingCalibrate} />
          </View>
          <View style={styles.trackingReadout}>
            <Text style={[styles.trackingCell, faceTrackingRuntime.status === "tracking" && styles.trackingCellActive]}>
              {faceTrackingRuntime.status}
            </Text>
            <Text style={styles.trackingCell}>ヨー {faceTrackingRuntime.yaw.toFixed(2)}</Text>
            <Text style={styles.trackingCell}>ピッチ {faceTrackingRuntime.pitch.toFixed(2)}</Text>
            <Text style={styles.trackingCell}>信頼度 {Math.round(faceTrackingRuntime.confidence * 100)}%</Text>
            <Text style={styles.trackingCell}>
              lm {Math.round((diagnostics.faceTracking.faceLandmarkConfidence ?? 0) * 100)}%{" "}
              {diagnostics.faceTracking.faceLandmarkReady ? "良好" : "低"}
            </Text>
            <Text style={styles.trackingCell}>
              attn {Math.round(diagnostics.faceTracking.landmarkMotionScale * 100)}/
              {Math.round(diagnostics.faceTracking.faceControlScale * 100)}%
            </Text>
          </View>
          </MobileCollapsibleSection>
        </Panel>

        <LiveCaptionPanel
          secrets={diagnosticSecrets}
          liveCaption={liveCaption}
          cues={liveCaptionCues}
          onSettingsChange={onLiveCaptionSettingsChange}
          onClear={onLiveCaptionClear}
          onTestCue={onLiveCaptionTestCue}
        />

        </> : null}

        {!showAndroidSetup ? chatReaderPanel : null}

        {!isAndroidStudio || showAndroidSetup ? <Panel
          title="配信設定"
          onLayout={isIosStudio ? ({ nativeEvent }) => { studioLayout.current.liveSetupY = nativeEvent.layout.y; } : undefined}
          titleRef={isIosStudio ? liveSetupTitleRef : undefined}
        >
          {onboardingReentry}
          <Label text="配信先" />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.destinationRow}>
            {destinationPresets.map((preset) => (
              <Pressable
                key={preset.id}
                hitSlop={8}
                style={({ pressed }) => [styles.destinationChip, preset.id === profile.destination.presetId && styles.destinationChipActive, pressed && styles.pressed]}
                disabled={setupLocked}
                onPress={() => updatePreset(preset.id)}
              >
                <Text style={styles.destinationName}>{preset.name}</Text>
                <Text style={styles.destinationMeta}>{preset.protocol.toUpperCase()}</Text>
              </Pressable>
            ))}
          </ScrollView>

          <View style={styles.grid2}>
            {(["rtmp", "rtmps"] as StreamProtocol[]).map((protocol) => (
              <ActionButton
                key={protocol}
                label={protocol.toUpperCase()}
                variant={profile.destination.protocol === protocol ? "active" : "default"}
                disabled={setupLocked}
                onPress={() => updateProtocol(protocol)}
              />
            ))}
          </View>

          <Label text="サーバー URL" />
          <TextInput
            value={profile.destination.serverUrl}
            onChangeText={updateServerUrl}
            style={styles.input}
            autoCapitalize="none"
            editable={!setupLocked}
            placeholderTextColor="#9aa4b8"
          />

          <Label text="ストリームキー" />
          <TextInput
            value={profile.destination.streamKey}
            onChangeText={(streamKey) => updateDestination({ streamKey })}
            style={styles.input}
            autoCapitalize="none"
            secureTextEntry
            editable={!setupLocked}
            placeholderTextColor="#9aa4b8"
          />
          <View style={styles.secretRow}>
            <Text style={styles.secretStatus} numberOfLines={1}>
              {profile.destination.streamKey ? `保存済み: ${redactStreamKey(profile.destination.streamKey)}` : "ストリームキー未保存"}
            </Text>
            <ActionButton
              label="キーを消去"
              variant="danger"
              disabled={setupLocked || !profile.destination.streamKey}
              onPress={onClearStreamKey}
            />
          </View>

          {Platform.OS === "android" ? (
            <>
              <Label text="Android パブリッシャー" />
              <View style={styles.grid2} accessibilityRole="radiogroup" accessibilityLabel="Android パブリッシャー">
                {([
                  { mode: "mediacodec", label: "MediaCodec" },
                  { mode: "rootencoder", label: "RootEncoder" }
                ] as const).map(({ mode, label }) => {
                  const checked = profile.androidPublisherMode === mode;
                  return (
                    <Pressable
                      key={mode}
                      hitSlop={8}
                      accessibilityRole="radio"
                      accessibilityState={{ checked, disabled: setupLocked }}
                      disabled={setupLocked}
                      style={({ pressed }) => [
                        styles.actionButton,
                        checked && styles.activeButton,
                        pressed && styles.activeButton,
                        setupLocked && styles.disabledButton
                      ]}
                      onPress={() => {
                        if (!setupLockedRef.current && !checked) {
                          onProfileChange({ ...profile, androidPublisherMode: mode });
                        }
                      }}
                    >
                      <Text style={styles.actionText}>{label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </>
          ) : null}

          <MobileCollapsibleSection title="配信情報・告知" testID="studio-publishing"
            summary={`${profile.destination.platform} ・ 自動投稿 ${profile.streamAnnouncement.autoPostEnabled ? "オン" : "オフ"}`}>
          <Label text="配信タイトル" />
          <TextInput
            value={profile.platformPublishing.title}
            onChangeText={(title) => updatePublishing({ title })}
            style={styles.input}
            maxLength={100}
            editable={!setupLocked}
            placeholderTextColor="#9aa4b8"
          />

          <Label text="概要" />
          <TextInput
            value={profile.platformPublishing.description}
            onChangeText={(description) => updatePublishing({ description })}
            style={[styles.input, styles.multilineInput]}
            maxLength={5000}
            editable={!setupLocked}
            multiline
            placeholderTextColor="#9aa4b8"
          />
          <Label text="告知テンプレート" />
          <TextInput
            value={profile.streamAnnouncement.template}
            onChangeText={(template) => updateStreamAnnouncement({ template })}
            style={[styles.input, styles.multilineInput]}
            maxLength={500}
            editable={!setupLocked}
            multiline
            placeholderTextColor="#9aa4b8"
          />
          <ActionButton
            label="配信開始後に確認"
            variant={profile.streamAnnouncement.promptAfterGoLive ? "active" : "default"}
            disabled={setupLocked}
            onPress={() => updateStreamAnnouncement({ promptAfterGoLive: !profile.streamAnnouncement.promptAfterGoLive })}
          />
          <ActionButton
            label="Discord へ自動投稿"
            variant={profile.streamAnnouncement.autoPostEnabled ? "active" : "default"}
            disabled={setupLocked}
            onPress={() => updateStreamAnnouncement({ autoPostEnabled: !profile.streamAnnouncement.autoPostEnabled })}
          />
          <Label text="Discord Webhook URL" />
          <TextInput
            value={profile.streamAnnouncement.discordWebhookUrl}
            onChangeText={(discordWebhookUrl) => updateStreamAnnouncement({ discordWebhookUrl })}
            style={styles.input}
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            editable={!setupLocked}
            placeholder="https://discord.com/api/webhooks/{id}/{token}"
            placeholderTextColor="#9aa4b8"
          />
          <View style={styles.secretRow}>
            <Text style={styles.secretStatus} numberOfLines={1}>
              {webhookUrlPresent ? (webhookUrlValid ? "Discord Webhook 設定済み" : "Discord Webhook URL の形式が不正です") : "Discord Webhook 未設定"}
            </Text>
            <ActionButton
              label="消去"
              variant="danger"
              disabled={setupLocked || !webhookUrlPresent}
              onPress={() => updateStreamAnnouncement({ discordWebhookUrl: "" })}
            />
          </View>
          <View style={styles.grid2}>
            <ActionButton
              label="テスト投稿"
              disabled={setupLocked || !webhookUrlPresent || !streamAnnouncementPreview.text}
              onPress={onStreamAnnouncementWebhookTest}
            />
            <Text style={styles.streamAnnouncementStatus}>{streamAnnouncementWebhookStorageNotice}</Text>
          </View>

          <View style={styles.streamAnnouncementPreviewBox}>
            <Text style={styles.streamAnnouncementPreviewLabel}>告知プレビュー</Text>
            <Text style={styles.streamAnnouncementPreviewText}>{streamAnnouncementPreview.text}</Text>
            {streamAnnouncementPreview.sensitiveValueRemoved ? (
              <Text style={styles.streamAnnouncementWarning}>機密情報を自動伏字済み</Text>
            ) : null}
            {streamAnnouncementPreview.truncated ? (
              <Text style={styles.streamAnnouncementWarning}>Discord文字数上限に合わせて短縮済み</Text>
            ) : null}
          </View>

          {profile.destination.platform === "youtube-live" ? (
            <>
              <Label text="YouTube の公開設定" />
              <View style={styles.grid3}>
                {(["private", "unlisted", "public"] as StudioProfile["platformPublishing"]["privacyStatus"][]).map((privacyStatus) => (
                  <ActionButton
                    key={privacyStatus}
                    label={privacyStatus}
                    variant={profile.platformPublishing.privacyStatus === privacyStatus ? "active" : "default"}
                    disabled={setupLocked}
                    onPress={() => updatePublishing({ privacyStatus })}
                  />
                ))}
              </View>
              <Label text="開始オフセット(分)" />
              <TextInput
                value={String(profile.platformPublishing.scheduledStartMinutesFromNow)}
                onChangeText={(value) => updatePublishing({ scheduledStartMinutesFromNow: Number(value) })}
                style={styles.input}
                keyboardType="number-pad"
                editable={!setupLocked}
                placeholderTextColor="#9aa4b8"
              />
              <View style={styles.grid2}>
                <ActionButton
                  label="自動開始"
                  variant={profile.platformPublishing.enableAutoStart ? "active" : "default"}
                  disabled={setupLocked}
                  onPress={() => updatePublishing({ enableAutoStart: !profile.platformPublishing.enableAutoStart })}
                />
                <ActionButton
                  label="自動終了"
                  variant={profile.platformPublishing.enableAutoStop ? "active" : "default"}
                  disabled={setupLocked}
                  onPress={() => updatePublishing({ enableAutoStop: !profile.platformPublishing.enableAutoStop })}
                />
              </View>
              <View style={styles.grid2}>
                <ActionButton
                  label="子ども向け"
                  variant={profile.platformPublishing.madeForKids ? "active" : "default"}
                  disabled={setupLocked}
                  onPress={() => updatePublishing({ madeForKids: !profile.platformPublishing.madeForKids })}
                />
                <Text style={styles.secretStatus} numberOfLines={1}>
                  {profile.platformPublishing.youtubeBroadcastStatus ||
                    profile.platformPublishing.youtubeBroadcastId ||
                    profile.platformPublishing.youtubeStreamId ||
                    "YouTube リソース ID なし"}
                </Text>
              </View>
              <View style={styles.grid3}>
                <Text style={styles.statusCell} numberOfLines={1}>
                  Broadcast {profile.platformPublishing.youtubeBroadcastStatus || "unknown"}
                </Text>
                <Text style={styles.statusCell} numberOfLines={1}>
                  Bound {profile.platformPublishing.youtubeBroadcastBoundStreamId || "unknown"} / app{" "}
                  {profile.platformPublishing.youtubeStreamId || "unknown"}
                </Text>
                <Text style={styles.statusCell} numberOfLines={1}>
                  Privacy {profile.platformPublishing.youtubeBroadcastPrivacyStatus || "unknown"} / app{" "}
                  {profile.platformPublishing.privacyStatus}
                </Text>
                <Text style={styles.statusCell} numberOfLines={1}>
                  Stream {profile.platformPublishing.youtubeStreamStatus || "unknown"}
                </Text>
                <Text style={styles.statusCell} numberOfLines={1}>
                  Health {profile.platformPublishing.youtubeStreamHealthStatus || "unknown"}
                </Text>
                <Text style={styles.statusCell} numberOfLines={1}>
                  Checked {formatStatusCheckedAt(profile.platformPublishing.youtubeStatusCheckedAt)}
                </Text>
              </View>
              {profile.platformPublishing.youtubeStreamHealthIssues.map((issue) => (
                <Text key={issue} style={styles.healthIssue} numberOfLines={2}>
                  {issue}
                </Text>
              ))}
              <ActionButton
                label="状態を更新"
                disabled={setupLocked || !profile.platformPublishing.youtubeBroadcastId}
                onPress={onPlatformPublishingStatusRefresh}
              />
              <View style={styles.grid3}>
                {(["testing", "live", "complete"] as YouTubeBroadcastTransitionStatus[]).map((broadcastStatus) => {
                  const report = youtubeTransitionReport(broadcastStatus);
                  return (
                    <ActionButton
                      key={broadcastStatus}
                      label={broadcastStatus === "testing" ? "テスト" : broadcastStatus === "live" ? "配信中" : "完了"}
                      variant={report.status === "warning" ? "warn" : report.status === "blocked" ? "danger" : "default"}
                      disabled={setupLocked || !report.canProceed}
                      onPress={() => onYouTubeBroadcastTransition(broadcastStatus)}
                    />
                  );
                })}
              </View>
              <YouTubeTransitionPreflightList
                reports={(["testing", "live", "complete"] as YouTubeBroadcastTransitionStatus[]).map((transitionStatus) => ({
                  transitionStatus,
                  report: youtubeTransitionReport(transitionStatus)
                }))}
              />
            </>
          ) : null}

          {profile.destination.platform === "twitch" ? (
            <>
              <Label text="Twitch カテゴリ" />
              <TextInput
                value={profile.platformPublishing.twitchCategory}
                onChangeText={(twitchCategory) => updatePublishing({ twitchCategory, twitchCategoryId: "" })}
                style={styles.input}
                editable={!setupLocked}
                placeholderTextColor="#9aa4b8"
              />
              <Label text="Twitch カテゴリ ID" />
              <TextInput
                value={profile.platformPublishing.twitchCategoryId}
                onChangeText={(twitchCategoryId) => updatePublishing({ twitchCategoryId })}
                style={styles.input}
                editable={!setupLocked}
                placeholderTextColor="#9aa4b8"
              />
              <Label text="Twitch 言語" />
              <TextInput
                value={profile.platformPublishing.twitchLanguage}
                onChangeText={(twitchLanguage) => updatePublishing({ twitchLanguage })}
                style={styles.input}
                maxLength={12}
                editable={!setupLocked}
                placeholderTextColor="#9aa4b8"
              />
              <View style={styles.grid3}>
                <Text style={styles.statusCell} numberOfLines={1}>
                  Status {profile.platformPublishing.twitchLiveStatus || "unknown"}
                </Text>
                <Text style={styles.statusCell} numberOfLines={1}>
                  Title {profile.platformPublishing.twitchChannelTitle || "unknown"} / app{" "}
                  {profile.platformPublishing.title || "unknown"}
                </Text>
                <Text style={styles.statusCell} numberOfLines={1}>
                  Category {profile.platformPublishing.twitchChannelCategory || "unknown"}{" "}
                  {profile.platformPublishing.twitchChannelCategoryId
                    ? `(${profile.platformPublishing.twitchChannelCategoryId})`
                    : "(no id)"}{" "}
                  / app {profile.platformPublishing.twitchCategory || "unknown"}{" "}
                  {profile.platformPublishing.twitchCategoryId ? `(${profile.platformPublishing.twitchCategoryId})` : "(no id)"}
                </Text>
                <Text style={styles.statusCell} numberOfLines={1}>
                  Language {profile.platformPublishing.twitchChannelLanguage || "unknown"} / app{" "}
                  {profile.platformPublishing.twitchLanguage || "unknown"}
                </Text>
                <Text style={styles.statusCell} numberOfLines={1}>
                  Viewers {profile.platformPublishing.twitchViewerCount.toLocaleString()}
                </Text>
                <Text style={styles.statusCell} numberOfLines={1}>
                  Started {profile.platformPublishing.twitchStartedAt || "offline"}
                </Text>
                <Text style={styles.statusCell} numberOfLines={1}>
                  Checked {formatStatusCheckedAt(profile.platformPublishing.twitchStatusCheckedAt)}
                </Text>
              </View>
              <ActionButton label="状態を更新" disabled={setupLocked} onPress={onPlatformPublishingStatusRefresh} />
            </>
          ) : null}

          <ActionButton
            label={profile.destination.platform === "youtube-live" ? "配信枠を作成" : "メタデータを更新"}
            disabled={setupLocked || (profile.destination.platform !== "youtube-live" && profile.destination.platform !== "twitch")}
            onPress={onPlatformPublishingApply}
          />
          </MobileCollapsibleSection>
          {streamAnnouncementAutoPostStatus ? (
            <Text style={styles.streamAnnouncementStatus}>{streamAnnouncementAutoPostStatus}</Text>
          ) : null}
          <Text style={styles.platformConnectionMessage}>
            {platformApiOperationLabel
              ? `${platformApiOperationLabel} を実行中。${localizeDisplayStatusMessage(platformPublishingStatus)}`
              : localizeDisplayStatusMessage(platformPublishingStatus)}
          </Text>

          <Label text="画質プリセット" />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.qualityRow}>
            {qualityProfiles.map((quality) => {
              const appliedQuality = selectQualityPresetPreservingOrientation(profile.quality, quality);
              const selected = matchesQualityPreset(profile.quality, quality);
              return (
                <Pressable
                  key={quality.id}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`${quality.name}、${appliedQuality.width}×${appliedQuality.height}、${appliedQuality.fps} フレーム毎秒、映像 ${appliedQuality.videoBitrateKbps} kbps、音声 ${appliedQuality.audioBitrateKbps} kbps`}
                  accessibilityState={{ selected, disabled: setupLocked }}
                  style={({ pressed }) => [
                    styles.qualityChip,
                    selected && styles.qualityChipActive,
                    setupLocked && styles.disabledButton,
                    pressed && !setupLocked && styles.pressed
                  ]}
                  disabled={setupLocked}
                  onPress={() =>
                    onProfileChange({
                      ...profile,
                      quality: appliedQuality
                    })
                  }
                >
                  <Text style={styles.qualityText}>{quality.name}</Text>
                  <Text style={styles.qualityMeta}>
                    {appliedQuality.width}x{appliedQuality.height} / {appliedQuality.fps}fps
                  </Text>
                  <Text style={styles.qualityMeta}>
                    Video {appliedQuality.videoBitrateKbps} / Audio {appliedQuality.audioBitrateKbps} kbps
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <View style={styles.qualityEditor}>
            <Text style={styles.qualityEditorTitle}>{diagnosisView.title}</Text>
            <DeviceQualityDiagnosisAnnouncement
              statusText={deviceQualityDiagnosis?.phase === "completed" || deviceQualityDiagnosis?.phase === "failed"
                ? diagnosisView.statusText
                : null}
            />
            <Text accessibilityRole="summary" accessibilityLiveRegion="polite"
              style={[styles.mutedText,
                diagnosisView.statusTone === "error" && styles.operationBannerErrorText,
                diagnosisView.statusTone === "pending" && styles.operationBannerPendingText]}>
              {diagnosisView.statusText}
            </Text>
            {diagnosisView.lockNote && <Text style={styles.mutedText}>{diagnosisView.lockNote}</Text>}
            <View style={styles.qualityOptionRow}>
              <ActionButton label={diagnosisView.buttonLabel} disabled={diagnosisView.buttonDisabled}
                onPress={() => {
                  if (!setupLockedRef.current && !diagnosisView.buttonDisabled) onDeviceQualityDiagnosisRun?.();
                }} />
            </View>
            {diagnosisView.tierText && <Text style={styles.qualityEditorTitle}>{diagnosisView.tierText}</Text>}
            {diagnosisView.recommendationText && <Text style={styles.qualityText}>{diagnosisView.recommendationText}</Text>}
            {diagnosisView.canUndo && deviceQualityDiagnosis?.phase === "completed" &&
              profile.quality === deviceQualityDiagnosis.result.quality && onDeviceQualityDiagnosisUndo && (
              <View style={styles.qualityOptionRow}>
                <ActionButton label={diagnosisView.undoLabel} onPress={() => {
                  if (!setupLockedRef.current) onDeviceQualityDiagnosisUndo?.();
                }} />
              </View>
            )}
            {[diagnosisView.capabilityText, diagnosisView.encoderText, diagnosisView.policyNote, diagnosisView.hintText]
              .map(note => note && <Text key={note} style={styles.mutedText}>{note}</Text>)}
            {diagnosisView.reasons.map(reason => <Text key={reason} style={styles.mutedText}>・{reason}</Text>)}
          </View>

          {lockNote && <Text style={styles.mutedText}>{lockNote}</Text>}
          <View style={styles.qualityEditor}>
            <Text style={styles.qualityEditorTitle}>カスタムプリセット {customPresets.count} / {customPresets.limit}</Text>
            {customPresets.items.map(item => (
              <View key={item.id}>
                <Pressable accessibilityRole="button" accessibilityLabel={item.accessibilityLabel}
                  accessibilityState={{ selected: item.selected, disabled: setupLocked }} disabled={setupLocked}
                  style={({ pressed }) => [styles.qualityOption, item.selected && styles.qualityOptionActive,
                    setupLocked && styles.disabledButton, pressed && styles.pressed]}
                  onPress={() => onProfileChange(applyCustomQualityPreset(profile, item.id))}>
                  <Text style={styles.qualityOptionText}>{item.name}</Text>
                  <Text style={styles.qualityOptionMeta}>{item.summary}</Text>
                </Pressable>
                <View style={styles.qualityOptionRow}>
                  {deletingPreset === item.id ? <>
                    <ActionButton label="削除する" variant="danger" disabled={setupLocked} onPress={() => {
                      onProfileChange(deleteCustomQualityPreset(profile, item.id));
                      setDeletingPreset(null);
                      setPresetFailure(null);
                    }} />
                    <ActionButton label="キャンセル" disabled={setupLocked} onPress={() => setDeletingPreset(null)} />
                  </> : <ActionButton label="削除" accessibilityHint={item.name} disabled={setupLocked}
                    onPress={() => setDeletingPreset(item.id)} />}
                </View>
              </View>
            ))}
            <Label text="プリセット名" />
            <TextInput style={styles.input} accessibilityLabel="プリセット名" editable={!setupLocked}
              autoCorrect={false} value={presetName} onChangeText={editPresetName} />
            <View style={styles.qualityOptionRow}>
              <ActionButton label={presetFailure === "name-duplicate" ? "上書き保存" : "現在の設定を保存"}
                disabled={setupLocked} onPress={savePreset} />
            </View>
            {presetFailure && <Text accessibilityRole="alert" style={styles.mutedText}>
              {customQualityPresetErrorMessage(presetFailure)}
            </Text>}
          </View>

          <MobileCollapsibleSection title="画質の調整" testID="studio-quality" retainBody
            summary={`${profile.quality.width}×${profile.quality.height} ・ ${profile.quality.fps} fps ・ エンコーダー ${encoderCompatibilityStatusLabel(encoderCompatibility.status)}`}>
          <View style={styles.qualityEditor} accessibilityLabel="カスタム画質設定">
            <View style={styles.qualityEditorHeader}>
              <Text style={styles.qualityEditorTitle}>カスタム画質</Text>
              <Text style={[styles.qualityModeBadge, customQualityActive && styles.qualityModeBadgeActive]}>
                {customQualityActive ? "カスタム" : "プリセット"}
              </Text>
            </View>

            <Label text="向き" />
            <View style={styles.qualityOptionRow} accessibilityRole="radiogroup">
              {(["landscape", "portrait"] as const).map((orientation) => {
                const selected = qualityOrientation === orientation;
                return (
                  <Pressable
                    key={orientation}
                    hitSlop={8}
                    accessibilityRole="radio"
                    accessibilityLabel={`${orientation === "landscape" ? "横向き" : "縦向き"}の配信`}
                    accessibilityState={{ selected, disabled: setupLocked }}
                    disabled={setupLocked}
                    style={({ pressed }) => [
                      styles.qualityOption,
                      selected && styles.qualityOptionActive,
                      setupLocked && styles.disabledButton,
                      pressed && !setupLocked && styles.pressed
                    ]}
                    onPress={() => updateQualityOrientation(orientation)}
                  >
                    <Text style={[styles.qualityOptionText, selected && styles.qualityOptionTextActive]}>
                      {orientation === "landscape" ? "横向き" : "縦向き"}
                    </Text>
                    <Text style={styles.qualityOptionMeta}>{orientation === "landscape" ? "16:9" : "9:16"}</Text>
                  </Pressable>
                );
              })}
            </View>

            <Label text="解像度" />
            <View style={styles.qualityOptionRow} accessibilityRole="radiogroup">
              {orientedQualityResolutionOptions.map((resolution) => {
                const selected = resolution.width === profile.quality.width && resolution.height === profile.quality.height;
                return (
                  <Pressable
                    key={resolution.id}
                    accessibilityRole="radio"
                    accessibilityLabel={`解像度 ${resolution.label}`}
                    accessibilityState={{ selected, disabled: setupLocked }}
                    disabled={setupLocked}
                    style={({ pressed }) => [
                      styles.qualityOption,
                      selected && styles.qualityOptionActive,
                      setupLocked && styles.disabledButton,
                      pressed && !setupLocked && styles.pressed
                    ]}
                    onPress={() => updateQuality({ width: resolution.width, height: resolution.height })}
                  >
                    <Text style={[styles.qualityOptionText, selected && styles.qualityOptionTextActive]}>{resolution.label}</Text>
                    <Text style={styles.qualityOptionMeta}>
                      {resolution.width}x{resolution.height}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Label text="フレームレート" />
            <View style={styles.qualityOptionRow} accessibilityRole="radiogroup">
              {qualityFrameRateOptions.map((fps) => {
                const selected = profile.quality.fps === fps;
                return (
                  <Pressable
                    key={fps}
                    accessibilityRole="radio"
                    accessibilityLabel={`${fps} フレーム毎秒`}
                    accessibilityState={{ selected, disabled: setupLocked }}
                    disabled={setupLocked}
                    style={({ pressed }) => [
                      styles.qualityOption,
                      selected && styles.qualityOptionActive,
                      setupLocked && styles.disabledButton,
                      pressed && !setupLocked && styles.pressed
                    ]}
                    onPress={() => updateQuality({ fps })}
                  >
                    <Text style={[styles.qualityOptionText, selected && styles.qualityOptionTextActive]}>{fps} fps</Text>
                  </Pressable>
                );
              })}
            </View>

            <NumberStepper
              label="映像ビットレート (kbps)"
              value={parseVideoBitrateInput(bitrateText, videoBitrate.value).value}
              min={videoBitrate.min}
              max={videoBitrate.max}
              step={videoBitrate.step}
              stepValue={stepVideoBitrateKbps}
              disabled={bitrateLocked}
              onChange={value => { setBitrateFeedback(null); acceptBitrate(value); }}
            />
            <TextInput style={[styles.input, styles.qualityNumericInput, bitrateLocked && styles.disabledButton]}
              keyboardType="number-pad" accessibilityLabel="映像ビットレート (kbps)"
              accessibilityHint={bitrateMessage ?? videoBitrate.liveNote ?? undefined}
              editable={!bitrateLocked} value={bitrateText} returnKeyType="done"
              onChangeText={text => { setBitrateDraft(text); setBitrateFeedback(null); }}
              onEndEditing={finishBitrate} />
            {bitrateMessage && <Text accessibilityRole="alert" style={styles.mutedText}>{bitrateMessage}</Text>}
            {videoBitrate.liveNote && <Text style={styles.mutedText}>{videoBitrate.liveNote}</Text>}
            {isLive && <View style={styles.qualityOptionRow}>
              <ActionButton label="適用" disabled={bitrateLocked} onPress={applyLiveBitrate} />
            </View>}
            <NumberStepper
              label="音声ビットレート (kbps)"
              value={profile.quality.audioBitrateKbps}
              min={qualitySettingsLimits.audioBitrateKbps.min}
              max={qualitySettingsLimits.audioBitrateKbps.max}
              step={qualitySettingsLimits.audioBitrateKbps.step}
              disabled={setupLocked}
              onChange={(audioBitrateKbps) => updateQuality({ audioBitrateKbps })}
            />

            <Pressable accessibilityRole="button" accessibilityState={{ expanded: advancedOpen }}
              style={({ pressed }) => [styles.qualityOption, pressed && styles.pressed]}
              onPress={() => setAdvancedOpen(!advancedOpen)}>
              <View style={styles.qualityOptionRow}>
                <Text style={styles.qualityOptionText}>詳細設定 {advancedOpen ? "閉じる" : "開く"}</Text>
                {advanced.customized && <Text style={styles.qualityModeBadge}>変更 {advanced.customizedCount} 件</Text>}
              </View>
              <Text style={styles.qualityOptionMeta}>{advanced.summary}</Text>
            </Pressable>
            {advancedOpen && <>
              {advanced.pendingNativeNotice && <Text style={styles.mutedText}>{advanced.pendingNativeNotice}</Text>}
              {encoderGroups.map(([key, label, options]) => (
                <View key={key}>
                  <Label text={label} />
                  <View style={styles.qualityOptionRow} accessibilityRole="radiogroup" accessibilityLabel={label}>
                    {options.map(({ value, selected, disabled, label: optionLabel }) => (
                      <Pressable key={value} accessibilityRole="radio" accessibilityState={{ selected, disabled }}
                        disabled={disabled} onPress={() => updateQuality({ [key]: value })}
                        style={({ pressed }) => [styles.qualityOption, selected && styles.qualityOptionActive,
                          disabled && styles.disabledButton, pressed && styles.pressed]}>
                        <Text style={[styles.qualityOptionText, selected && styles.qualityOptionTextActive]}>{optionLabel}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              ))}
            </>}
            <View style={styles.qualitySummaryRow}>
              <View style={styles.qualitySummaryMetric}>
                <Text style={styles.qualitySummaryLabel}>目標</Text>
                <Text style={styles.qualitySummaryValue}>
                  {profile.quality.width}x{profile.quality.height}@{profile.quality.fps}
                </Text>
              </View>
              <View
                accessible
                accessibilityRole="summary"
                accessibilityLabel={`実効エンコーダー出力 ${effectiveEncoderOutput.status}。${redactDisplayText(effectiveEncoderOutput.message)}`}
                style={styles.qualitySummaryMetric}
              >
                <Text style={styles.qualitySummaryLabel}>実効出力</Text>
                <Text style={styles.qualitySummaryValue}>
                  {formatEffectiveEncoderOutput(effectiveEncoderOutput)}
                </Text>
                <Text
                  style={[
                    styles.qualitySummaryStatus,
                    effectiveEncoderOutput.status === "matched" && styles.qualitySummaryStatusMatched,
                    effectiveEncoderOutput.status === "mismatch" && styles.qualitySummaryStatusMismatch,
                    effectiveEncoderOutput.status === "unverified" && styles.qualitySummaryStatusUnverified
                  ]}
                >
                  {effectiveEncoderOutput.status.toUpperCase()}
                </Text>
              </View>
              <View style={styles.qualitySummaryMetric}>
                <Text style={styles.qualitySummaryLabel}>アップロード目標</Text>
                <Text style={styles.qualitySummaryValue}>
                  {Math.round((profile.quality.videoBitrateKbps + profile.quality.audioBitrateKbps) * 1.25)} kbps
                </Text>
              </View>
            </View>

            <View
              accessible
              accessibilityRole="summary"
              accessibilityLabel={`端末のエンコーダー確認 ${encoderCompatibility.status}`}
              style={[
                styles.encoderCompatibility,
                encoderCompatibility.status === "supported" && styles.encoderCompatibilitySupported,
                (encoderCompatibility.status === "unsupported" || encoderCompatibility.status === "error") &&
                  styles.encoderCompatibilityFailed
              ]}
            >
              <View style={styles.encoderCompatibilityHeader}>
                <Text style={styles.encoderCompatibilityTitle}>端末エンコーダー</Text>
                <Text
                  style={[
                    styles.encoderCompatibilityStatus,
                    encoderCompatibility.status === "supported" && styles.encoderCompatibilityStatusSupported,
                    (encoderCompatibility.status === "unsupported" || encoderCompatibility.status === "error") &&
                      styles.encoderCompatibilityStatusFailed
                  ]}
                >
                  {encoderCompatibilityStatusLabel(encoderCompatibility.status)}
                </Text>
              </View>
              <Text style={styles.encoderCompatibilityMessage}>{redactDisplayText(encoderCompatibility.message)}</Text>
              {encoderCompatibility.report ? (
                <Text style={styles.encoderCompatibilityBackend}>
                  Video {encoderCompatibility.report.video.backend} / Audio {encoderCompatibility.report.audio.backend} /{" "}
                  {encoderCompatibility.report.video.hardwareAccelerated === true
                    ? "ハードウェアアクセラレーション"
                    : encoderCompatibility.report.video.softwareOnly === true
                      ? "ソフトウェアエンコーダー"
                      : "アクセラレーション未確認"}
                </Text>
              ) : null}
              {encoderCompatibility.checkedAt > 0 ? (
                <Text style={styles.encoderCompatibilityBackend}>
                  Checked {new Date(encoderCompatibility.checkedAt).toLocaleString()}
                </Text>
              ) : null}
            </View>
            <ActionButton
              label={encoderCheckBusy ? "エンコーダー確認中..." : "この端末で確認"}
              variant={encoderCompatibility.status === "supported" ? "active" : "default"}
              disabled={setupLocked || encoderCheckBusy}
              onPress={onEncoderCompatibilityCheck}
            />
          </View>

          {platformQualityTarget ? (
            <View
              style={[
                styles.platformQualityRecommendation,
                platformQualityRecommendation.status === "matched"
                  ? styles.platformQualityRecommendationMatched
                  : styles.platformQualityRecommendationAdjust
              ]}
            >
              <View
                accessible
                accessibilityRole="summary"
                accessibilityLabel={`${platformQualityRecommendation.platformLabel} の推奨画質、${platformQualityRecommendation.status}`}
                style={styles.platformQualityContent}
              >
                <View style={styles.platformQualityHeader}>
                  <Text style={styles.platformQualityTitle}>{platformQualityRecommendation.platformLabel} の目標</Text>
                  <Text
                    style={[
                      styles.platformQualityStatus,
                      platformQualityRecommendation.status === "matched"
                        ? styles.platformQualityStatusMatched
                        : styles.platformQualityStatusAdjust
                    ]}
                  >
                    {platformQualityRecommendation.status === "matched" ? "一致" : "要調整"}
                  </Text>
                </View>
                <Text style={styles.platformQualityTarget}>
                  {platformQualityTarget.width}x{platformQualityTarget.height} / {platformQualityTarget.fps}fps / Video{" "}
                  {platformQualityTarget.videoBitrateKbps} / Audio {platformQualityTarget.audioBitrateKbps} kbps
                </Text>
                <Text style={styles.platformQualityUpload}>
                  Upload target {platformQualityRecommendation.estimatedUploadKbps} kbps
                </Text>
                <Text style={styles.platformQualitySource}>{platformQualityRecommendation.sourceLabel}</Text>
                <Text style={styles.platformQualitySummary}>{platformQualityRecommendation.summary}</Text>
                {platformQualityRecommendation.changes.map((change) => (
                  <Text key={change} style={styles.platformQualityChange}>
                    {change}
                  </Text>
                ))}
              </View>
              <ActionButton
                label={
                  platformQualityRecommendation.status === "matched"
                    ? `${platformQualityRecommendation.platformLabel} の目標と一致`
                    : `${platformQualityRecommendation.platformLabel} の目標を適用`
                }
                variant={platformQualityRecommendation.status === "matched" ? "default" : "active"}
                disabled={setupLocked || platformQualityRecommendation.status === "matched"}
                onPress={() => onProfileChange(applyPlatformQualityRecommendation(profile))}
              />
            </View>
          ) : null}

          </MobileCollapsibleSection>
          <ReadinessPanel readiness={readiness} />
        </Panel> : null}

        {showAndroidSetup ? chatReaderPanel : null}

        {!showAndroidSetup ? <StreamDiagnosticsPanel
          disclosure={diagnosticHeader}
          scene={scene}
          profile={profile}
          readiness={readiness}
          preflight={startPreflight}
          diagnostics={diagnostics}
          monitorReadout={monitorReadout}
          evidencePersistence={evidencePersistence}
          secrets={diagnosticSecrets}
          showEndpointDetails={!isAndroidStudio}
          canShareDiagnostics={!isAndroidStudio || canShowAndroidSetup}
          qualityAutomationDecision={qualityAutomationDecision}
          setupLocked={setupLocked}
          onProfileChange={onProfileChange}
          onClearStreamSessionSummaries={onClearStreamSessionSummaries}
          onEvidencePersistenceRetry={onEvidencePersistenceRetry}
          onRecordStreamValidationRun={onRecordStreamValidationRun}
          onClearStreamValidationRuns={onClearStreamValidationRuns}
        /> : null}
        {studioBackup && <MobileStudioBackupPanel studioBackup={studioBackup} />}
        {streamTemplates && <MobileStudioTemplatesPanel streamTemplates={streamTemplates} />}
      </ScrollView>
      {onboarding && (
        <MobileOnboardingWizardModal
          {...onboarding}
          open={onboarding.presentation.wizardOpen}
          stepIndex={onboarding.presentation.stepIndex}
          profile={profile} scene={scene} selectedSourceId={selectedSourceId}
          readiness={readiness} setupLocked={setupLocked}
          deviceQualityDiagnosis={deviceQualityDiagnosis ?? { phase: "idle" }}
          onDeviceQualityDiagnosisRun={() => onDeviceQualityDiagnosisRun?.()}
          onProfileChange={onProfileChange} onSceneChange={onSceneChange}
          chatProgramOutputSupported={chatOverlayEffects?.programOutputSupported !== false}
          canOpenLocalTestRecording={Boolean(localTestRecording?.runtime.capability.supported)}
          onCompleteToLocalTestRecording={() => {
            onboarding.onComplete();
            if (!localTestRecording?.runtime.capability.supported) return;
            studioLayout.current.pendingRecordingJump = true;
            if (showAndroidSetup) {
              studioLayout.current.mixerY = null;
              studioLayout.current.recordingY = null;
              setAndroidSetupRequested(false);
            } else {
              jumpToRecordingWhenReady();
            }
          }}
        />
      )}
    </SafeAreaView>
  );
};

const MobileAvatarRigQualityPanel = ({
  rig,
  motion = defaultAvatarMotion(),
  blink,
  mouthOpen
}: {
  rig: AvatarIllustrationRig;
  motion?: AvatarMotion;
  blink: number;
  mouthOpen: number;
}) => {
  const summary = createAvatarIllustrationRigTuningSummary(rig);
  const primaryIssue = summary.issues[0] ?? "保存済み証跡として利用できます。";
  return (
    <View style={[styles.rigQualityPanel, rigQualityPanelStyle(summary.grade)]}>
      <View style={styles.rigQualityHeader}>
        <View style={styles.rigQualityTitleBlock}>
          <Text style={styles.rigQualityTitle}>リグ品質</Text>
          <Text style={styles.rigQualityMeta}>評価 {summary.grade}</Text>
        </View>
        <Text style={[styles.rigQualityScore, rigQualityScoreTextStyle(summary.grade)]}>
          {summary.highFidelityScore}/100
        </Text>
      </View>
      <MobileStillImageRigMapCard rig={rig} motion={motion} blink={blink} mouthOpen={mouthOpen} />
      <View style={styles.rigQualityRows}>
        <MobileRigScoreRow label="パーツ分離" score={summary.partSeparationScore} />
        <MobileRigScoreRow label="奥行き" score={summary.depthContinuityScore} />
        <MobileRigScoreRow label="意味分類" score={summary.semanticSegmentScore} />
        <MobileRigScoreRow label="目・口" score={summary.eyeMouthSegmentScore} />
        <MobileRigScoreRow label="アンカー" score={summary.horizontalAnchorScore} />
        <MobileRigScoreRow
          label={rig.deformationMode === "mesh-v1" ? "メッシュ" : "分割"}
          score={summary.meshContractScore}
        />
      </View>
      <View style={styles.rigLineGrid}>
        <MobileRigLineValue label="顔の中心X" value={rig.faceCenterX} />
        <MobileRigLineValue label="口の中心X" value={rig.mouthCenterX} />
        <MobileRigLineValue label="髪" value={rig.hairLineY} />
        <MobileRigLineValue label="目" value={rig.eyeLineY} />
        <MobileRigLineValue label="口" value={rig.mouthLineY} />
        <MobileRigLineValue label="肩" value={rig.shoulderLineY} />
        <MobileRigLineValue label="顔" value={rig.faceRange} />
      </View>
      <Text style={[styles.rigQualityMessage, rigQualityMessageTextStyle(summary.grade)]} numberOfLines={2}>
        {primaryIssue}
      </Text>
    </View>
  );
};

const MobileRigScoreRow = ({ label, score }: { label: string; score: number }) => {
  const normalizedScore = clampRigScore(score);
  return (
    <View style={styles.rigScoreRow}>
      <Text style={styles.rigScoreLabel}>{label}</Text>
      <View style={styles.rigScoreTrack}>
        <View style={[styles.rigScoreFill, rigScoreFillStyle(normalizedScore), { flex: Math.max(0.001, normalizedScore) }]} />
        <View style={{ flex: Math.max(0.001, 100 - normalizedScore) }} />
      </View>
      <Text style={styles.rigScoreValue}>{Math.round(normalizedScore)}</Text>
    </View>
  );
};

const MobileRigLineValue = ({ label, value }: { label: string; value: number }) => (
  <View style={styles.rigLineChip}>
    <Text style={styles.rigLineLabel}>{label}</Text>
    <Text style={styles.rigLineValue}>{formatRigPercent(value)}</Text>
  </View>
);

const StreamDiagnosticsPanel = ({
  disclosure,
  scene,
  profile,
  readiness,
  preflight,
  diagnostics,
  monitorReadout,
  evidencePersistence,
  secrets,
  showEndpointDetails,
  canShareDiagnostics,
  qualityAutomationDecision,
  setupLocked,
  onProfileChange,
  onClearStreamSessionSummaries,
  onEvidencePersistenceRetry,
  onRecordStreamValidationRun,
  onClearStreamValidationRuns
}: {
  disclosure: DisclosureOptions;
  scene: SceneDocument;
  profile: StudioProfile;
  readiness: ReadinessReport;
  preflight: StreamStartPreflightReport;
  diagnostics: StreamDiagnostics;
  monitorReadout: AudioMonitorRouteReadout;
  evidencePersistence: EvidencePersistenceSnapshot;
  secrets: string[];
  showEndpointDetails: boolean;
  canShareDiagnostics: boolean;
  qualityAutomationDecision: StreamQualityAutomationDecision;
  setupLocked: boolean;
  onProfileChange(profile: StudioProfile): void;
  onClearStreamSessionSummaries(): void | Promise<void>;
  onEvidencePersistenceRetry(): void | Promise<void>;
  onRecordStreamValidationRun(run: StreamValidationRun): void | Promise<void>;
  onClearStreamValidationRuns(): void | Promise<void>;
}) => {
  const platformPublishingFreshness = assessPlatformPublishingFreshness(diagnostics.platformPublishing);
  const publicLaunchChecklist = createPublicLaunchChecklist({
    preflight,
    diagnostics,
    platformPublishingFreshness,
    profile
  });

  return (
  <Panel title="配信診断" disclosure={{
    ...disclosure,
    alwaysVisible: evidencePersistence.status === "unavailable"
      ? <ActionButton label="保存を再試行" onPress={() => void onEvidencePersistenceRetry()} />
      : null
  }}>
    <View style={[styles.diagnosticSummary, diagnosticSummaryStyle(diagnostics.status)]}>
      <Text style={[styles.diagnosticSummaryText, diagnosticSummaryTextStyle(diagnostics.status)]}>{localizeDiagnosticSummary(diagnostics)}</Text>
    </View>
    <View
      accessible
      accessibilityRole="summary"
      accessibilityLabel={`暗号化証跡ストレージ ${evidencePersistence.status}。${evidencePersistence.summary}`}
      style={[styles.diagnosticIncident, evidencePersistenceStyle(evidencePersistence)]}
    >
      <Text style={styles.diagnosticIncidentTitle}>暗号化証跡ストレージ</Text>
      <Text style={styles.diagnosticIncidentText}>{evidencePersistence.summary}</Text>
      <Text style={styles.diagnosticIncidentRecommendation}>
        Validation {evidencePersistence.validationRuns.status} / {evidencePersistence.validationRuns.pendingCount} pending. Sessions{" "}
        {evidencePersistence.sessionSummaries.status} / {evidencePersistence.sessionSummaries.pendingCount} pending.
      </Text>
      <Text style={styles.diagnosticIncidentRecommendation}>{evidencePersistence.action}</Text>
    </View>
    <View style={styles.diagnosticActions}>
      <ActionButton
        label="レポートを共有"
        disabled={!canShareDiagnostics}
        onPress={() => shareStreamDiagnosticReport(diagnostics, publicLaunchChecklist, secrets)}
      />
      <ActionButton
        label="サポートバンドルを共有"
        disabled={!canShareDiagnostics}
        onPress={() => shareSupportBundle({ scene, profile, readiness, preflight, diagnostics, evidencePersistence, secrets })}
      />
      <ActionButton
        label="履歴を消去"
        disabled={diagnostics.session.summaries.length === 0 && evidencePersistence.sessionSummaries.pendingCount === 0}
        onPress={() => {
          Alert.alert(
            "配信履歴を消去しますか？",
            "この端末に保存された完了セッションの要約が削除されます。",
            [
              { text: "キャンセル", style: "cancel" },
              {
                text: "消去",
                style: "destructive",
                onPress: () => {
                  void onClearStreamSessionSummaries();
                }
              }
            ]
          );
        }}
      />
    </View>
    <View style={styles.diagnosticGrid}>
      <DiagnosticMetric label="配信先" value={diagnostics.target.platform} />
      {showEndpointDetails ? (
        <>
          <DiagnosticMetric label="エンドポイント" value={diagnostics.target.host} />
          <DiagnosticMetric label="アプリ" value={diagnostics.target.application} />
          <DiagnosticMetric label="配信 URL" value={diagnostics.target.publishUrlPreview} />
        </>
      ) : null}
      <DiagnosticMetric label="画質" value={`${diagnostics.quality.resolution} / ${diagnostics.quality.fps}fps`} />
      <DiagnosticMetric label="アップロード目標" value={`${diagnostics.quality.estimatedUploadKbps} kbps`} />
      <DiagnosticMetric label="テレメトリ" value={`${diagnostics.telemetry.bitrateKbps} kbps / ${diagnostics.telemetry.fps} fps`} />
      <DiagnosticMetric label="エンコーダー出力" value={encoderOutputMetricLabel(diagnostics)} />
      <DiagnosticMetric label="音声ガード" value={audioGuardMetricLabel(diagnostics)} />
      <DiagnosticMetric label="音声無音ガード"value={audioSilenceGuardMetricLabel(diagnostics)} />
      <DiagnosticMetric label="音声経路" value={diagnostics.audio.monitorSafety.stale ? "未確認" : diagnostics.audio.monitorSafety.outputName} />
      <DiagnosticMetric label="マイクモニター" value={monitorReadout.label} />
      <DiagnosticMetric label="ネイティブランタイム" value={nativeRuntimeMetricLabel(diagnostics)} />
      <DiagnosticMetric label="端末リソース" value={deviceResourceMetricLabel(diagnostics)} />
      <DiagnosticMetric label="復旧" value={recoveryMetricLabel(diagnostics)} />
      <DiagnosticMetric label="履歴" value={historyMetricLabel(diagnostics)} />
      <DiagnosticMetric label="完了セッション" value={`${diagnostics.session.summaries.length}`} />
      <DiagnosticMetric label="セッション傾向" value={sessionHistoryMetricLabel(diagnostics)} />
      <DiagnosticMetric label="直近セッション" value={sessionMetricLabel(diagnostics)} />
      <DiagnosticMetric label="アドバイザー" value={qualityAdvisorActionLabel(diagnostics.qualityAdvisor.action)} />
      <DiagnosticMetric label="ネイティブ合成" value={nativeCompositionMetricLabel(diagnostics)} />
      <DiagnosticMetric label="検証" value={validationMetricLabel(diagnostics)} />
      <DiagnosticMetric label="リハーサル" value={rehearsalMetricLabel(diagnostics)} />
      <DiagnosticMetric label="ダッシュボード" value={platformPublishingFreshnessMetricLabel(diagnostics, platformPublishingFreshness)} />
    </View>
    <View style={styles.diagnosticIncidents}>
      <View style={[styles.diagnosticIncidentSummary, diagnosticAdvisorSummaryStyle(diagnostics)]}>
        <Text style={[styles.diagnosticIncidentSummaryText, diagnosticAdvisorSummaryTextStyle(diagnostics)]}>
          {localizeQualityAdvisor(diagnostics.qualityAdvisor).summary}
        </Text>
      </View>
      <View style={[styles.diagnosticIncident, diagnosticAdvisorStyle(diagnostics)]}>
        <Text style={styles.diagnosticIncidentTitle}>{qualityAdvisorTargetLabel(diagnostics)}</Text>
        <Text style={styles.diagnosticIncidentText}>{localizeQualityAdvisor(diagnostics.qualityAdvisor).recommendation}</Text>
        <Text style={styles.diagnosticIncidentRecommendation}>
          {localizeQualityAdvisor(diagnostics.qualityAdvisor).reason || "画質への負荷は検出されていません。"}
        </Text>
        {diagnostics.qualityAdvisor.suggestedTarget ? (
          <ActionButton
            label="画質を適用"
            disabled={setupLocked}
            onPress={() => onProfileChange(applyStreamQualityAdvisorTarget(profile, diagnostics.qualityAdvisor.suggestedTarget))}
          />
        ) : null}
      </View>
      {qualityAutomationDecision && qualityAutomationDecision.command !== "none" ? (
        <View style={[styles.diagnosticIncident, diagnosticQualityAutomationStyle(qualityAutomationDecision)]}>
          <Text style={styles.diagnosticIncidentTitle}>{qualityAutomationDecision.title}</Text>
          <Text style={styles.diagnosticIncidentText}>{qualityAutomationDecision.summary}</Text>
          <Text style={styles.diagnosticIncidentRecommendation}>{qualityAutomationDecision.action}</Text>
        </View>
      ) : null}
    </View>
    <View style={styles.diagnosticIncidents}>
      <View style={[styles.diagnosticIncidentSummary, diagnosticValidationSummaryStyle(diagnostics)]}>
        <Text style={[styles.diagnosticIncidentSummaryText, diagnosticValidationSummaryTextStyle(diagnostics)]}>
          {diagnostics.validation.summary}
        </Text>
      </View>
      <View style={[styles.diagnosticIncident, diagnosticValidationStyle(diagnostics)]}>
        <Text style={styles.diagnosticIncidentTitle}>商用検証</Text>
        <Text style={styles.diagnosticIncidentText}>{diagnostics.validation.recommendedNextStep}</Text>
        <Text style={styles.diagnosticIncidentRecommendation}>
          {diagnostics.validation.passCount} pass / {diagnostics.validation.warningCount} warn / {diagnostics.validation.failCount} fail /{" "}
          {diagnostics.validation.pendingCount} pending
        </Text>
      </View>
      <View style={[styles.diagnosticIncident, diagnosticRehearsalStyle(diagnostics)]}>
        <Text style={styles.diagnosticIncidentTitle}>配信リハーサル</Text>
        <Text style={styles.diagnosticIncidentText}>{diagnostics.rehearsal.summary}</Text>
        <Text style={styles.diagnosticIncidentRecommendation}>
          Score {diagnostics.rehearsal.score}/100 grade {diagnostics.rehearsal.grade}. {diagnostics.rehearsal.primaryAction}
        </Text>
      </View>
      {diagnostics.validation.items.map((item) => (
        <View key={item.id} style={[styles.diagnosticIncident, diagnosticValidationItemStyle(item.status)]}>
          <Text style={styles.diagnosticIncidentTitle}>{item.title}</Text>
          <Text style={styles.diagnosticIncidentText}>{item.detail}</Text>
          <Text style={styles.diagnosticIncidentRecommendation}>{item.action}</Text>
        </View>
      ))}
      <View style={[styles.diagnosticIncident, diagnosticPlatformPublishingFreshnessStyle(platformPublishingFreshness.status)]}>
        <Text style={styles.diagnosticIncidentTitle}>プラットフォームダッシュボードの鮮度</Text>
        <Text style={styles.diagnosticIncidentText}>{platformPublishingFreshness.summary}</Text>
        <Text style={styles.diagnosticIncidentRecommendation}>{platformPublishingFreshness.recommendation}</Text>
      </View>
    </View>
    <StreamValidationRecorder
      diagnostics={diagnostics}
      evidencePersistence={evidencePersistence}
      secrets={secrets}
      onRecordStreamValidationRun={onRecordStreamValidationRun}
      onClearStreamValidationRuns={onClearStreamValidationRuns}
    />
    {diagnostics.session.lastSummary ? (
      <View style={styles.diagnosticIncidents}>
        <View style={[styles.diagnosticIncident, diagnosticSessionHistoryStyle(diagnostics)]}>
          <Text style={styles.diagnosticIncidentTitle}>履歴の傾向</Text>
          <Text style={styles.diagnosticIncidentText}>{diagnostics.session.historySummary.summary}</Text>
          <Text style={styles.diagnosticIncidentRecommendation}>{diagnostics.session.historySummary.recommendation}</Text>
        </View>
        <View style={[styles.diagnosticIncidentSummary, diagnosticSessionSummaryStyle(diagnostics.session.lastSummary)]}>
          <Text style={[styles.diagnosticIncidentSummaryText, diagnosticSessionSummaryTextStyle(diagnostics.session.lastSummary)]}>
            {diagnostics.session.lastSummary.summary}
          </Text>
        </View>
        <View style={[styles.diagnosticIncident, diagnosticSessionStyle(diagnostics.session.lastSummary)]}>
          <Text style={styles.diagnosticIncidentTitle}>次回配信</Text>
          <Text style={styles.diagnosticIncidentText}>{diagnostics.session.lastSummary.recommendation}</Text>
          <Text style={styles.diagnosticIncidentRecommendation}>
            Warnings {diagnostics.session.lastSummary.warningCount} / failures {diagnostics.session.lastSummary.failureCount} /
            recoveries {diagnostics.session.lastSummary.recoveryEventCount}
          </Text>
          <Text style={styles.diagnosticIncidentRecommendation}>
            Platform API {diagnostics.session.lastSummary.platformApiEventCount} events /{" "}
            {diagnostics.session.lastSummary.platformApiFailureCount} failed
          </Text>
          <Text style={styles.diagnosticIncidentRecommendation}>{sessionNativeRuntimeLabel(diagnostics.session.lastSummary)}</Text>
        </View>
      </View>
    ) : null}
    <View style={styles.diagnosticIncidents}>
      <View style={[styles.diagnosticIncidentSummary, diagnosticIncidentSummaryStyle(diagnostics)]}>
        <Text style={[styles.diagnosticIncidentSummaryText, diagnosticIncidentSummaryTextStyle(diagnostics)]}>
          {localizeQualityIncidentSummary(diagnostics.qualityIncidents.summary)}
        </Text>
      </View>
      {diagnostics.qualityIncidents.incidents.map((incident) => (
        <View key={incident.code} style={[styles.diagnosticIncident, diagnosticIncidentStyle(incident.severity)]}>
          <Text style={styles.diagnosticIncidentTitle}>{incident.label}</Text>
          <Text style={[styles.diagnosticIncidentText, diagnosticIncidentTextStyle(incident.severity)]}>{redactDisplayText(incident.message)}</Text>
          <Text style={styles.diagnosticIncidentRecommendation}>{redactDisplayText(incident.recommendation)}</Text>
        </View>
      ))}
    </View>
    <View style={styles.diagnosticEvents}>
      {diagnostics.session.events.length === 0 ? (
        <Text style={styles.diagnosticEventEmpty}>セッションイベントはまだありません。</Text>
      ) : (
        diagnostics.session.events.slice(-5).map((event) => (
          <View key={event.id} style={[styles.diagnosticEvent, diagnosticEventStyle(event.severity)]}>
            <Text style={styles.diagnosticEventTitle}>{event.title}</Text>
            <Text style={styles.diagnosticEventText}>{redactDisplayText(event.message)}</Text>
          </View>
        ))
      )}
    </View>
    <View style={styles.diagnosticChecks}>
      {diagnostics.checks.map(localizeDiagnosticCheck).map((check) => (
        <View key={check.code} style={[styles.diagnosticCheck, diagnosticCheckStyle(check.status)]}>
          <Text style={styles.diagnosticCheckLabel}>{check.label}</Text>
          <Text style={[styles.diagnosticCheckText, diagnosticCheckTextStyle(check.status)]}>{check.message}</Text>
        </View>
      ))}
    </View>
  </Panel>
  );
};

const StreamValidationRecorder = ({
  diagnostics,
  evidencePersistence,
  secrets,
  onRecordStreamValidationRun,
  onClearStreamValidationRuns
}: {
  diagnostics: StreamDiagnostics;
  evidencePersistence: EvidencePersistenceSnapshot;
  secrets: string[];
  onRecordStreamValidationRun(run: StreamValidationRun): void | Promise<void>;
  onClearStreamValidationRuns(): void | Promise<void>;
}) => {
  const [devicePlatform, setDevicePlatform] = useState<StreamValidationDevicePlatform>(() => getDefaultValidationDevicePlatform());
  const [deviceName, setDeviceName] = useState(() => getDefaultValidationDeviceName(getDefaultValidationDevicePlatform()));
  const [osVersion, setOsVersion] = useState(() => getDefaultValidationOsVersion(getDefaultValidationDevicePlatform()));
  const [appBuild, setAppBuild] = useState("debug");
  const [networkProfile, setNetworkProfile] = useState("private RTMPS");
  const [monitorLatencyMs, setMonitorLatencyMs] = useState("");
  const [monitorTuningNote, setMonitorTuningNote] = useState("");
  const [result, setResult] = useState<StreamValidationRunResult>(() => validationRunResultFromDiagnostics(diagnostics));
  const latestRun = diagnostics.validationEvidence.latestRun;
  const latestRunAudioLabel = latestRun ? formatStreamValidationRunAudioLabel(latestRun) : null;
  const nativeRuntimePreview = createStreamValidationNativeRuntimePreview(diagnostics, devicePlatform);
  const manualLatency = parseMonitorLatencyInput(monitorLatencyMs);
  const audioMonitorPreview = manualLatency.invalid ? null : createStreamValidationAudioMonitorPreview(
    diagnostics,
    {
      measuredLatencyMs: manualLatency.value,
      note: monitorTuningNote
    },
    secrets
  );
  const latestDashboardFreshness =
    diagnostics.validationEvidence.latestPlatformPublishingFreshness ??
    (diagnostics.validationEvidence.latestPlatformPublishing
      ? assessPlatformPublishingFreshness(diagnostics.validationEvidence.latestPlatformPublishing)
      : null);

  useEffect(() => {
    setResult(validationRunResultFromDiagnostics(diagnostics));
  }, [diagnostics.validation.status]);

  const record = () => {
    if (manualLatency.invalid) return;
    void onRecordStreamValidationRun(
      createStreamValidationRun({
        diagnostics,
        devicePlatform,
        deviceName,
        osVersion,
        appBuild,
        networkProfile,
        audioMonitorTuning: {
          measuredLatencyMs: manualLatency.value,
          note: monitorTuningNote
        },
        result,
        secrets
      })
    );
  };
  const selectDevicePlatform = (nextPlatform: StreamValidationDevicePlatform) => {
    setDeviceName((currentDeviceName) =>
      currentDeviceName.trim() === "" || currentDeviceName === getDefaultValidationDeviceName(devicePlatform)
        ? getDefaultValidationDeviceName(nextPlatform)
        : currentDeviceName
    );
    setOsVersion((currentOsVersion) =>
      currentOsVersion.trim() === "" || currentOsVersion === getDefaultValidationOsVersion(devicePlatform)
        ? getDefaultValidationOsVersion(nextPlatform)
        : currentOsVersion
    );
    setDevicePlatform(nextPlatform);
  };

  return (
    <View style={styles.diagnosticIncidents}>
      <View style={[styles.diagnosticIncidentSummary, diagnosticValidationEvidenceSummaryStyle(diagnostics)]}>
        <Text style={[styles.diagnosticIncidentSummaryText, diagnosticValidationEvidenceSummaryTextStyle(diagnostics)]}>
          {diagnostics.validationEvidence.summary}
        </Text>
      </View>
      <View style={[styles.diagnosticIncidentSummary, diagnosticValidationRunbookSummaryStyle(diagnostics)]}>
        <Text style={[styles.diagnosticIncidentSummaryText, diagnosticValidationRunbookSummaryTextStyle(diagnostics)]}>
          {diagnostics.validationRunbook.summary}
        </Text>
      </View>
      <View style={[styles.diagnosticIncident, diagnosticValidationRunbookStyle(diagnostics)]}>
        <Text style={styles.diagnosticIncidentTitle}>非公開検証手順</Text>
        <Text style={styles.diagnosticIncidentText}>{diagnostics.validationRunbook.nextAction}</Text>
        <Text style={styles.diagnosticIncidentRecommendation}>
          {diagnostics.validationRunbook.passCount} pass / {diagnostics.validationRunbook.warningCount} warn /{" "}
          {diagnostics.validationRunbook.failCount} fail / {diagnostics.validationRunbook.pendingCount} pending
        </Text>
      </View>
      {diagnostics.validationRunbook.items.map((item) => (
        <View key={item.id} style={[styles.diagnosticIncident, diagnosticValidationItemStyle(item.status)]}>
          <Text style={styles.diagnosticIncidentTitle}>{item.title}</Text>
          <Text style={styles.diagnosticIncidentText}>{item.detail}</Text>
          <Text style={styles.diagnosticIncidentRecommendation}>{item.action}</Text>
        </View>
      ))}
      <View style={[styles.diagnosticIncident, diagnosticValidationEvidenceStyle(diagnostics)]}>
        <Text style={styles.diagnosticIncidentTitle}>実機検証の証跡</Text>
        <Text style={styles.diagnosticIncidentText}>{diagnostics.validationEvidence.recommendation}</Text>
        <Text style={styles.diagnosticIncidentRecommendation}>
          {diagnostics.validationEvidence.eligibleRunCount}/{diagnostics.validationEvidence.totalRuns} eligible /{" "}
          {diagnostics.validationEvidence.staleRunCount} stale / iOS {diagnostics.validationEvidence.iosPass ? "pass" : "missing"} / Android{" "}
          {diagnostics.validationEvidence.androidPass ? "pass" : "missing"} / build{" "}
          {diagnostics.validationEvidence.consistentAppBuild ?? (diagnostics.validationEvidence.appBuildMismatch ? "mismatch" : "-")} / physical iOS{" "}
          {diagnostics.validationEvidence.physicalDeviceIosPass ? "pass" : "missing"} / Android{" "}
          {diagnostics.validationEvidence.physicalDeviceAndroidPass ? "pass" : "missing"} / publisher Android{" "}
          {diagnostics.validationEvidence.androidPublisherModeAndroidPass ? "pass" : "missing"} / native iOS{" "}
          {diagnostics.validationEvidence.nativeRuntimeIosPass ? "pass" : "missing"} / Android{" "}
          {diagnostics.validationEvidence.nativeRuntimeAndroidPass ? "pass" : "missing"} / hold iOS{" "}
          {diagnostics.validationEvidence.monitorHoldIosPass ? "pass" : "missing"} / Android{" "}
          {diagnostics.validationEvidence.monitorHoldAndroidPass ? "pass" : "missing"} / face{" "}
          iOS {diagnostics.validationEvidence.faceTrackingIosPass ? "pass" : "missing"} / Android{" "}
          {diagnostics.validationEvidence.faceTrackingAndroidPass ? "pass" : "missing"} / audio iOS{" "}
          {diagnostics.validationEvidence.audioIosPass ? "pass" : "missing"} / Android{" "}
          {diagnostics.validationEvidence.audioAndroidPass ? "pass" : "missing"} / dashboard iOS{" "}
          {diagnostics.validationEvidence.platformPublishingIosPass ? "pass" : "missing"} / Android{" "}
          {diagnostics.validationEvidence.platformPublishingAndroidPass ? "pass" : "missing"} / ingest iOS{" "}
          {diagnostics.validationEvidence.platformIngestIosPass ? "pass" : "missing"} / Android{" "}
          {diagnostics.validationEvidence.platformIngestAndroidPass ? "pass" : "missing"}
        </Text>
        <Text style={styles.diagnosticIncidentRecommendation}>証跡フィンガープリント {diagnostics.validationEvidence.fingerprint}</Text>
      </View>
      {latestDashboardFreshness ? (
        <View style={[styles.diagnosticIncident, diagnosticPlatformPublishingFreshnessStyle(latestDashboardFreshness.status)]}>
          <Text style={styles.diagnosticIncidentTitle}>検証ダッシュボードの鮮度</Text>
          <Text style={styles.diagnosticIncidentText}>{latestDashboardFreshness.summary}</Text>
          <Text style={styles.diagnosticIncidentRecommendation}>{latestDashboardFreshness.recommendation}</Text>
        </View>
      ) : null}
      <View style={[styles.diagnosticIncident, diagnosticValidationItemStyle(audioMonitorPreview?.monitorLatencyStatus ?? "warn")]}>
        <Text style={styles.diagnosticIncidentTitle}>モニター遅延プレビュー</Text>
        <Text style={styles.diagnosticIncidentText}>{audioMonitorPreview?.summary ?? "手動入力のモニター遅延が不正です。"}</Text>
        {audioMonitorPreview ? <Text style={styles.diagnosticIncidentRecommendation}>{audioMonitorPreview.recommendation}</Text> : null}
      </View>
      <View style={[styles.diagnosticIncident, diagnosticValidationItemStyle(nativeRuntimePreview.status)]}>
        <Text style={styles.diagnosticIncidentTitle}>ネイティブランタイムのプレビュー</Text>
        <Text style={styles.diagnosticIncidentText}>{nativeRuntimePreview.summary}</Text>
        <Text style={styles.diagnosticIncidentRecommendation}>{nativeRuntimePreview.recommendation}</Text>
      </View>
      {latestRun ? (
        <View style={[styles.diagnosticIncident, diagnosticValidationRunStyle(latestRun.result)]}>
          <Text style={styles.diagnosticIncidentTitle}>直近の検証実行</Text>
          <Text style={styles.diagnosticIncidentText}>{latestRun.summary}</Text>
          <Text style={styles.diagnosticIncidentRecommendation}>
            {latestRun.devicePlatform} / {latestRun.osVersion} / build {latestRun.appBuild} / {latestRun.networkProfile}
            {diagnostics.validationEvidence.latestRunAgeDays === null
              ? ""
              : ` / ${diagnostics.validationEvidence.latestRunAgeDays}d old`}
            {" / "}
            {latestRun.physicalDevice ? "実機" : `device ${latestRun.physicalDeviceStatus}`}
          </Text>
          <Text style={styles.diagnosticIncidentRecommendation}>実行フィンガープリント {latestRun.fingerprint}</Text>
          {validationRunNativeRuntimeLabel(latestRun) ? (
            <Text style={styles.diagnosticIncidentRecommendation}>{validationRunNativeRuntimeLabel(latestRun)}</Text>
          ) : null}
          {validationRunMonitorHoldLabel(latestRun) ? (
            <Text style={styles.diagnosticIncidentRecommendation}>{validationRunMonitorHoldLabel(latestRun)}</Text>
          ) : null}
          {validationRunFaceTrackingLabel(latestRun) ? (
            <Text style={styles.diagnosticIncidentRecommendation}>{validationRunFaceTrackingLabel(latestRun)}</Text>
          ) : null}
          {latestRunAudioLabel ? <Text style={styles.diagnosticIncidentRecommendation}>{latestRunAudioLabel}</Text> : null}
          {validationRunChatReadoutLabel(latestRun) ? (
            <Text style={styles.diagnosticIncidentRecommendation}>{validationRunChatReadoutLabel(latestRun)}</Text>
          ) : null}
          {validationRunQualityAutomationLabel(latestRun) ? (
            <Text style={styles.diagnosticIncidentRecommendation}>{validationRunQualityAutomationLabel(latestRun)}</Text>
          ) : null}
          {validationRunPlatformPublishingLabel(latestRun) ? (
            <Text style={styles.diagnosticIncidentRecommendation}>{validationRunPlatformPublishingLabel(latestRun)}</Text>
          ) : null}
        </View>
      ) : null}
      <View style={styles.validationRecorder}>
        <View style={styles.grid2}>
          <ActionButton
            label="iOS"
            variant={devicePlatform === "ios" ? "active" : "default"}
            onPress={() => selectDevicePlatform("ios")}
          />
          <ActionButton
            label="Android"
            variant={devicePlatform === "android" ? "active" : "default"}
            onPress={() => selectDevicePlatform("android")}
          />
        </View>
        <Label text="端末" />
        <TextInput value={deviceName} onChangeText={setDeviceName} style={styles.input} placeholderTextColor="#9aa4b8" />
        <Label text="OS" />
        <TextInput value={osVersion} onChangeText={setOsVersion} style={styles.input} placeholderTextColor="#9aa4b8" />
        <Label text="ビルド" />
        <TextInput value={appBuild} onChangeText={setAppBuild} style={styles.input} placeholderTextColor="#9aa4b8" />
        <Label text="ネットワーク" />
        <TextInput value={networkProfile} onChangeText={setNetworkProfile} style={styles.input} placeholderTextColor="#9aa4b8" />
        <Label text="モニター遅延 ms" />
        <TextInput
          value={monitorLatencyMs}
          onChangeText={setMonitorLatencyMs}
          style={styles.input}
          keyboardType="number-pad"
          placeholder="120"
          placeholderTextColor="#9aa4b8"
          accessibilityLabel="モニター遅延 ms"
          accessibilityHint={manualLatency.invalid ? invalidMonitorLatencyMessage : undefined}
        />
        {manualLatency.invalid ? (
          <Text style={styles.diagnosticIncidentRecommendation} accessibilityRole="alert" accessibilityLiveRegion="polite">{invalidMonitorLatencyMessage}</Text>
        ) : null}
        <Label text="モニター経路メモ" />
        <TextInput
          value={monitorTuningNote}
          onChangeText={setMonitorTuningNote}
          style={styles.input}
          placeholder="有線を基準 / Bluetoothは確認済み"
          placeholderTextColor="#9aa4b8"
        />
        <View style={styles.grid3}>
          {(["pass", "warn", "fail"] as StreamValidationRunResult[]).map((item) => (
            <ActionButton key={item} label={item} variant={result === item ? "active" : "default"} onPress={() => setResult(item)} />
          ))}
        </View>
        <ActionButton label="証跡を記録" disabled={manualLatency.invalid} onPress={record} />
        <ActionButton
          label="証跡を消去"
          disabled={
            diagnostics.validationEvidence.totalRuns === 0 && evidencePersistence.validationRuns.pendingCount === 0
          }
          onPress={() => {
            Alert.alert(
              "検証証跡を消去しますか？",
              "この端末に保存された実機検証の記録が削除されます。",
              [
                { text: "キャンセル", style: "cancel" },
                {
                  text: "消去",
                  style: "destructive",
                  onPress: () => {
                    void onClearStreamValidationRuns();
                  }
                }
              ]
            );
          }}
        />
      </View>
    </View>
  );
};

const getDefaultValidationDevicePlatform = (): StreamValidationDevicePlatform => (Platform.OS === "android" ? "android" : "ios");

const getDefaultValidationDeviceName = (platform: StreamValidationDevicePlatform): string =>
  platform === "android" ? "Android テスト端末" : "iPhone テスト端末";

const getDefaultValidationOsVersion = (platform: StreamValidationDevicePlatform): string => {
  const label = platform === "android" ? "Android" : "iOS";
  const currentPlatform = getDefaultValidationDevicePlatform();
  if (platform !== currentPlatform) {
    return label;
  }

  const version = String(Platform.Version ?? "").trim();
  return version ? `${label} ${version}` : label;
};

const validationRunResultFromDiagnostics = (diagnostics: StreamDiagnostics): StreamValidationRunResult =>
  diagnostics.validation.status === "ready" ? "pass" : diagnostics.validation.status === "blocked" ? "fail" : "warn";

const validationRunNativeRuntimeLabel = (run: StreamValidationRun): string | null =>
  run.nativeRuntime
    ? `native ${run.nativeRuntime.status} / ${run.nativeRuntime.platform} / publisher ${run.nativeRuntime.publisherState || "-"} / queue ${run.nativeRuntime.queuedItems}/${run.nativeRuntime.cacheSize} / ${liveRenderGraphMetricLabel(run.nativeRuntime)} / ${live2dPoseMetricLabel(run.nativeRuntime)} / frame interval ${run.nativeRuntime.videoFrameIntervalSampleCount} samples avg ${run.nativeRuntime.videoFrameIntervalAverageMs}ms max ${run.nativeRuntime.videoFrameIntervalMaxMs}ms jitter ${run.nativeRuntime.videoFrameIntervalJitterMs}ms / vrm ${run.nativeRuntime.vrmActivePoseCount}/${run.nativeRuntime.vrmSourceCount} active payloads ${run.nativeRuntime.vrmPosePayloadCount} renderer ${run.nativeRuntime.vrmRendererStatus} ${run.nativeRuntime.vrmRenderedSourceCount}/${run.nativeRuntime.vrmSourceCount} models ${run.nativeRuntime.vrmModelLoadedCount} bones ${run.nativeRuntime.vrmHumanoidBoneCount} expressions ${run.nativeRuntime.vrmExpressionCount} ${vrmRenderabilityMetricLabel(run.nativeRuntime)} pose ${run.nativeRuntime.vrmPoseBoneAppliedCount}/${run.nativeRuntime.vrmPoseBoneCount} bones ${run.nativeRuntime.vrmPoseExpressionAppliedCount}/${run.nativeRuntime.vrmPoseExpressionCount} expressions / ${vrmRenderTelemetryMetricLabel(run.nativeRuntime)} / continuity ${run.nativeRuntime.continuityStatus} incidents ${run.nativeRuntime.videoStallCount} video ${run.nativeRuntime.audioStallCount} audio max ${run.nativeRuntime.maxVideoStallDurationMs}ms/${run.nativeRuntime.maxAudioStallDurationMs}ms / A/V ${run.nativeRuntime.avSyncStatus} ${run.nativeRuntime.avSyncSkewMs}ms max ${run.nativeRuntime.avSyncMaxAbsSkewMs}ms incidents ${run.nativeRuntime.avSyncIncidentCount} critical ${run.nativeRuntime.avSyncCriticalIncidentCount}`
    : null;

const validationRunMonitorHoldLabel = (run: StreamValidationRun): string | null =>
  run.monitorHold
    ? `hold ${run.monitorHold.status} / ${run.monitorHold.durationSeconds}s / ${run.monitorHold.sampleCount} samples / ${run.monitorHold.stability} / drops ${run.monitorHold.droppedFrameIncrease} / reconnects ${run.monitorHold.observedReconnectAttempts}`
    : null;

const validationRunFaceTrackingLabel = (run: StreamValidationRun): string | null =>
  run.faceTracking && run.faceTracking.status !== "info"
    ? `face ${run.faceTracking.status} / ${run.faceTracking.inputMode} / ${run.faceTracking.runtimeStatus} / landmarks ${Math.round(run.faceTracking.faceLandmarkConfidence * 100)}% ${run.faceTracking.faceLandmarkReady ? "ready" : "not-ready"} / attenuation motion ${Math.round(run.faceTracking.landmarkMotionScale * 100)}% controls ${Math.round(run.faceTracking.faceControlScale * 100)}% / prepared ${run.faceTracking.preparedPngTuberCount} / moving ${run.faceTracking.activeMotionCount}`
    : null;

const validationRunChatReadoutLabel = (run: StreamValidationRun): string | null =>
  run.chatReadout
    ? `chat ${run.chatReadout.status} / ${run.chatReadout.connectionPhase} / spoken ${run.chatReadout.spokenMessageCount} / failed ${run.chatReadout.speechFailureCount}`
    : null;

const validationRunQualityAutomationLabel = (run: StreamValidationRun): string | null =>
  run.qualityAutomation
    ? `quality automation ${run.qualityAutomation.status} / live ${run.qualityAutomation.liveUpdateCount} / next-start ${run.qualityAutomation.nextTargetCount} / failed ${run.qualityAutomation.failureCount}`
    : null;

const validationRunPlatformPublishingLabel = (run: StreamValidationRun): string | null =>
  run.platformPublishing && run.platformPublishing.status !== "info"
    ? `dashboard ${run.platformPublishing.status} / ${run.platformPublishing.summary}${
        run.platformPublishingFreshness && run.platformPublishingFreshness.status !== "not-applicable"
          ? ` / freshness ${run.platformPublishingFreshness.status} ${run.platformPublishingFreshness.summary}`
          : ""
      }`
    : run.platformPublishingFreshness && run.platformPublishingFreshness.status !== "not-applicable"
      ? `dashboard freshness ${run.platformPublishingFreshness.status} / ${run.platformPublishingFreshness.summary}`
      : null;

const formatStatusCheckedAt = (value: string): string => {
  if (!value) {
    return "never";
  }
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    return "invalid";
  }
  return new Date(timestamp).toLocaleString();
};

const DiagnosticMetric = ({ label, value }: { label: string; value: string }) => (
  <View style={styles.diagnosticMetric}>
    <Text style={styles.diagnosticMetricLabel}>{label}</Text>
    <Text style={styles.diagnosticMetricValue}>{value}</Text>
  </View>
);

const LiveCaptionPanel = ({
  secrets,
  liveCaption,
  cues,
  onSettingsChange,
  onClear,
  onTestCue
}: {
  secrets: string[];
  liveCaption: LiveCaptionState;
  cues: CaptionOverlayCue[];
  onSettingsChange(settings: Partial<LiveCaptionSettings>): void;
  onClear(): void;
  onTestCue(): void;
}) => {
  const latestCue = cues.at(-1);
  const language = useCaptionLanguageEditor(liveCaption.settings.language, (value) => onSettingsChange({ language: value }));
  return (
    <Panel title="ライブ字幕" disclosure={{
      testID: "studio-captions",
      summary: `${liveCaption.settings.enabled ? "オン" : "オフ"} ・ ${{
        idle: "待機中", listening: "認識中", unsupported: "非対応", error: "エラー"
      }[liveCaption.status]}`,
      tone: liveCaption.errorMessage || liveCaption.status === "error" ? "error" : liveCaption.status === "unsupported" ? "warning" : "neutral",
      alwaysVisible: liveCaption.errorMessage
        ? <Text accessibilityRole="alert" style={styles.platformConnectionMessage}>{studioSummaryText(liveCaption.errorMessage, secrets)}</Text>
        : null
    }}>
      <View style={styles.grid2}>
        <ActionButton
          label={liveCaption.settings.enabled ? "字幕 オン" : "字幕 オフ"}
          variant={liveCaption.settings.enabled ? "active" : "default"}
          onPress={() => onSettingsChange({ enabled: !liveCaption.settings.enabled })}
        />
        <View style={[styles.platformStatusBadge, liveCaption.status === "listening" && styles.platformStatusReady]}>
          <Text style={[styles.platformStatusText, liveCaption.status === "listening" && styles.platformStatusReadyText]}>
            {liveCaption.status}
          </Text>
        </View>
      </View>
      <Label text="言語" />
      <TextInput
        accessibilityLabel="言語"
        value={language.value}
        onChangeText={language.edit}
        onSubmitEditing={(event) => language.apply(event.nativeEvent.text)}
        returnKeyType="done"
        autoCapitalize="none"
        autoCorrect={false}
        style={styles.input}
        placeholder="ja-JP"
        placeholderTextColor="#9aa4b8"
      />
      <ActionButton label="言語を適用" disabled={!language.changed} onPress={() => language.apply()} />
      {language.invalid ? (
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.platformConnectionMessage}>言語タグが不正です。</Text>
      ) : null}
      <NumberStepper
        label="字幕の最大文字数"
        value={liveCaption.settings.maxCueLength}
        min={40}
        max={320}
        step={10}
        onChange={(maxCueLength) => onSettingsChange({ maxCueLength })}
      />
      <NumberStepper
        label="表示秒数"
        value={Math.round(liveCaption.settings.staleCueMillis / 1000)}
        min={2}
        max={30}
        step={1}
        onChange={(seconds) => onSettingsChange({ staleCueMillis: seconds * 1000 })}
      />
      <View style={styles.grid3}>
        <ActionButton
          label={liveCaption.settings.interimResults ? "途中経過 オン" : "途中経過 オフ"}
          variant={liveCaption.settings.interimResults ? "active" : "default"}
          onPress={() => onSettingsChange({ interimResults: !liveCaption.settings.interimResults })}
        />
        <ActionButton label="字幕をテスト" disabled={!liveCaption.settings.enabled} onPress={onTestCue} />
        <ActionButton label="消去" disabled={liveCaption.cues.length === 0 && !liveCaption.testCue} onPress={onClear} />
      </View>

      {latestCue ? (
        <View style={styles.chatHistoryRow}>
          <Text style={styles.chatAuthor}>{latestCue.speaker || "字幕"}</Text>
          <Text style={styles.chatBody}>{latestCue.text}</Text>
        </View>
      ) : (
        <Text style={styles.mutedText}>字幕キューなし</Text>
      )}
    </Panel>
  );
};

const ChatReaderPanel = ({
  chatReader,
  chatReadoutStopStatus,
  platformChat,
  view,
  streamKeyOperationPlatform,
  platformChatAuth,
  platformChatOAuth,
  platformChatOAuthFlow,
  twitchDeviceOAuthFlow,
  platformChatOAuthStatus,
  platformStreamKeyStatus,
  platformApiOperationLabel,
  platformChatConnection,
  onSubmit,
  onPin,
  onUnpin,
  onSettingsChange,
  onClearComments,
  onPlatformChatSettingsChange,
  onPlatformChatAuthChange,
  onPlatformChatOAuthChange,
  onPlatformChatOAuthStart,
  onTwitchDeviceOAuthStart,
  onTwitchDeviceOAuthPoll,
  onPlatformChatOAuthCallbackApply,
  onPlatformStreamKeyApply,
  onPlatformChatConnect,
  onPlatformChatDisconnect,
  onPlatformChatSampleIngest
}: {
  chatReader: ChatReaderState;
  chatReadoutStopStatus: ChatSpeechStopStatus;
  platformChat: PlatformChatSettings;
  view: "combined" | "reader" | "setup";
  streamKeyOperationPlatform: ReturnType<typeof resolvePlatformStreamKeyOperationPlatform>;
  platformChatAuth: PlatformChatAuthSession;
  platformChatOAuth: PlatformChatOAuthSettings;
  platformChatOAuthFlow: PlatformChatOAuthFlow | null;
  twitchDeviceOAuthFlow: TwitchDeviceCodeOAuthFlow | null;
  platformChatOAuthStatus: string;
  platformStreamKeyStatus: string;
  platformApiOperationLabel: string | null;
  platformChatConnection: PlatformChatConnectionState;
  onSubmit(author: string, body: string): void;
  onPin(messageId: string): void;
  onUnpin(): void;
  onSettingsChange(settings: Partial<ChatReaderSettings>): void;
  onClearComments(): void;
  onPlatformChatSettingsChange(settings: Partial<PlatformChatSettings>): void;
  onPlatformChatAuthChange(settings: Partial<PlatformChatAuthSession>): void;
  onPlatformChatOAuthChange(settings: Partial<PlatformChatOAuthSettings>): void;
  onPlatformChatOAuthStart(): void | Promise<void>;
  onTwitchDeviceOAuthStart(): void | Promise<void>;
  onTwitchDeviceOAuthPoll(): void | Promise<void>;
  onPlatformChatOAuthCallbackApply(): void | Promise<void>;
  onPlatformStreamKeyApply(): void | Promise<void>;
  onPlatformChatConnect(): void;
  onPlatformChatDisconnect(): void;
  onPlatformChatSampleIngest(): void;
}) => {
  const [author, setAuthor] = useState("viewer");
  const [body, setBody] = useState("いい配信ですね！");
  const [mutedWords, setMutedWords] = useState(chatReader.settings.mutedWords.join(", "));
  const readoutStopMessage = getChatSpeechStopMessage(chatReadoutStopStatus);
  const readoutStopAnnouncement = useChatSpeechStopAnnouncement(chatReadoutStopStatus);
  const canRetryReadoutStop = chatReadoutStopStatus === "unconfirmed";

  useEffect(() => {
    if (Platform.OS === "ios" && view !== "setup" && readoutStopAnnouncement &&
      readoutStopAnnouncement !== getChatSpeechStopMessage("retrying")) {
      AccessibilityInfo.announceForAccessibilityWithOptions(readoutStopAnnouncement, { queue: true });
    }
  }, [readoutStopAnnouncement, view]);
  const platformStatus = getPlatformChatConnectionStatus(platformChat);
  const isNetworkConnected = platformChatConnection.phase === "connected" || platformChatConnection.phase === "connecting";
  const oauthClientId = platformChat.platform === "youtube" ? platformChatOAuth.youtubeClientId : platformChatOAuth.twitchClientId;
  const oauthRedirectUri = platformChat.platform === "youtube" ? platformChatOAuth.youtubeRedirectUri : platformChatOAuth.twitchRedirectUri;
  const updateOAuthClientId = (value: string) =>
    onPlatformChatOAuthChange(platformChat.platform === "youtube" ? { youtubeClientId: value } : { twitchClientId: value });
  const updateOAuthRedirectUri = (value: string) =>
    onPlatformChatOAuthChange(platformChat.platform === "youtube" ? { youtubeRedirectUri: value } : { twitchRedirectUri: value });
  const platformApiBusy = Boolean(platformApiOperationLabel);
  const streamKeyOperationInfo = getPlatformStreamKeyOperationInfo(streamKeyOperationPlatform);

  const submit = () => {
    if (!body.trim()) {
      return;
    }
    onSubmit(author, body);
    setBody("");
  };

  const updateMutedWords = (value: string) => {
    setMutedWords(value);
    onSettingsChange({ mutedWords: normalizeMutedWordsInput(value) });
  };

  return (
    <Panel title={view === "setup" ? "プラットフォームチャット" : "コメント読み上げ"} disclosure={{
      testID: view === "setup" ? "studio-platform" : "studio-reader",
      retainBody: true,
      summary: view === "setup" ? `${platformChat.platform} ・ ${redactDisplayText(platformChatConnection.label)}`
        : `${chatReader.settings.enabled ? "オン" : "オフ"} ・ 待機 ${chatReader.queue.length}件`,
      tone: view !== "setup" && chatReadoutStopStatus !== "idle" ? "warning" : "neutral",
      alwaysVisible: view !== "setup" ? <>
        {Platform.OS === "android" ? (
          <Text accessibilityLiveRegion="polite" style={styles.chatReadoutAnnouncement}>{readoutStopAnnouncement}</Text>
        ) : null}
        {chatReadoutStopStatus !== "idle" ? (
          <View style={styles.chatReadoutRecovery}>
            <Text style={styles.chatReadoutRecoveryMessage}>
              {readoutStopMessage}
            </Text>
            <ActionButton
              label="停止を再試行"
              variant="warn"
              disabled={!canRetryReadoutStop}
              accessibilityHint={chatReadoutStopStatus === "stalled" ? "元の停止処理を待機中" : undefined}
              onPress={() => onSettingsChange({ enabled: false })}
            />
          </View>
        ) : null}
      </> : null
    }}>
      {view !== "setup" ? <>
      <View style={styles.chatStatusRow}>
        <ActionButton
          label={chatReader.settings.enabled ? "読み上げ オン" : "読み上げ オフ"}
          variant={chatReader.settings.enabled ? "active" : "default"}
          onPress={() => onSettingsChange({ enabled: !chatReader.settings.enabled })}
        />
        <View style={styles.queueBadge}>
          <Text style={styles.queueBadgeText}>待機 {chatReader.queue.length}</Text>
        </View>
        <ActionButton
          label="消去"
          disabled={chatReader.queue.length === 0 && chatReader.history.length === 0}
          onPress={() => {
            Alert.alert(
              "コメントを消去しますか？",
              "この端末に表示中の待機・直近のコメントが削除されます。",
              [
                { text: "キャンセル", style: "cancel" },
                {
                  text: "消去",
                  style: "destructive",
                  onPress: onClearComments
                }
              ]
            );
          }}
        />
      </View>



      <Label text="投稿者" />
      <TextInput
        value={author}
        onChangeText={setAuthor}
        style={styles.input}
        autoCapitalize="none"
        placeholderTextColor="#9aa4b8"
      />

      <Label text="コメント" />
      <TextInput
        value={body}
        onChangeText={setBody}
        style={styles.input}
        autoCapitalize="none"
        placeholderTextColor="#9aa4b8"
        onSubmitEditing={submit}
      />

      <ActionButton label="読み上げテスト" onPress={submit} />
      </> : null}

      {view !== "reader" ? <View style={styles.platformChatPanel}>
        <View style={styles.chatStatusRow}>
          <ActionButton
            label={platformChat.enabled ? "プラットフォーム オン" : "プラットフォーム オフ"}
            variant={platformChat.enabled ? "active" : "default"}
            onPress={() => onPlatformChatSettingsChange({ enabled: !platformChat.enabled })}
          />
          <View style={[styles.platformStatusBadge, platformStatus.status === "ready" && styles.platformStatusReady]}>
            <Text style={[styles.platformStatusText, platformStatus.status === "ready" && styles.platformStatusReadyText]}>{platformStatus.label}</Text>
          </View>
        </View>
        <View style={styles.platformChoiceRow}>
          <ActionButton
            label="YouTube"
            variant={platformChat.platform === "youtube" ? "active" : "default"}
            onPress={() => onPlatformChatSettingsChange({ platform: "youtube" })}
          />
          <ActionButton
            label="Twitch"
            variant={platformChat.platform === "twitch" ? "active" : "default"}
            onPress={() => onPlatformChatSettingsChange({ platform: "twitch" })}
          />
        </View>
        <View style={styles.oauthPanel}>
          <Label text="OAuth クライアント ID" />
          <TextInput
            value={oauthClientId}
            onChangeText={updateOAuthClientId}
            style={styles.input}
            autoCapitalize="none"
            placeholderTextColor="#9aa4b8"
          />
          <Label text="リダイレクト URI" />
          <TextInput
            value={oauthRedirectUri}
            onChangeText={updateOAuthRedirectUri}
            style={styles.input}
            autoCapitalize="none"
            placeholderTextColor="#9aa4b8"
          />
          <View style={styles.chatStatusRow}>
            <View style={[styles.platformStatusBadge, platformChatOAuthFlow?.platform === platformChat.platform && styles.platformStatusPending]}>
              <Text style={[styles.platformStatusText, platformChatOAuthFlow?.platform === platformChat.platform && styles.platformStatusPendingText]}>
                {platformChatOAuthFlow?.platform === platformChat.platform ? "OAuth 認証待ち" : "OAuth 待機中"}
              </Text>
            </View>
            <ActionButton label="OAuth を開始" disabled={platformApiBusy} onPress={onPlatformChatOAuthStart} />
          </View>
          {platformChat.platform === "twitch" ? (
            <View style={styles.chatStatusRow}>
              <View style={[styles.platformStatusBadge, styles.deviceCodeBadge, twitchDeviceOAuthFlow && styles.platformStatusPending]}>
                <Text style={[styles.platformStatusText, twitchDeviceOAuthFlow && styles.platformStatusPendingText]} selectable>
                  {twitchDeviceOAuthFlow ? `デバイスコード ${twitchDeviceOAuthFlow.userCode}` : "デバイス OAuth 待機中"}
                </Text>
              </View>
              <ActionButton label="デバイス OAuth" disabled={platformApiBusy} onPress={onTwitchDeviceOAuthStart} />
              <ActionButton label="確認" disabled={platformApiBusy || !twitchDeviceOAuthFlow} onPress={onTwitchDeviceOAuthPoll} />
            </View>
          ) : null}
          <Label text="コールバック URL" />
          <TextInput
            value={platformChatOAuth.callbackUrl}
            onChangeText={(callbackUrl) => onPlatformChatOAuthChange({ callbackUrl })}
            style={styles.input}
            autoCapitalize="none"
            secureTextEntry
            placeholderTextColor="#9aa4b8"
          />
          <ActionButton label="OAuth コールバックを適用" disabled={platformApiBusy} onPress={onPlatformChatOAuthCallbackApply} />
          <Text style={styles.platformConnectionMessage}>
            {platformApiOperationLabel ? `${platformApiOperationLabel} を実行中。${platformChatOAuthStatus}` : platformChatOAuthStatus}
          </Text>
          <ActionButton
            label={streamKeyOperationInfo.actionLabel}
            disabled={platformApiBusy}
            onPress={onPlatformStreamKeyApply}
          />
          <Text style={styles.platformConnectionMessage}>{streamKeyOperationInfo.description}</Text>
          <Text style={styles.platformConnectionMessage}>
            {platformApiOperationLabel ? `${platformApiOperationLabel} を実行中。${platformStreamKeyStatus}` : platformStreamKeyStatus}
          </Text>
        </View>
        {platformChat.platform === "youtube" ? (
          <>
            <Label text="ライブチャット ID" />
            <TextInput
              value={platformChat.youtubeLiveChatId}
              onChangeText={(youtubeLiveChatId) => onPlatformChatSettingsChange({ youtubeLiveChatId })}
              style={styles.input}
              autoCapitalize="none"
              placeholderTextColor="#9aa4b8"
            />
            <Label text="アクセストークン" />
            <TextInput
              value={platformChatAuth.youtubeAccessToken}
              onChangeText={(youtubeAccessToken) => onPlatformChatAuthChange({ youtubeAccessToken })}
              style={styles.input}
              autoCapitalize="none"
              secureTextEntry
              placeholderTextColor="#9aa4b8"
            />
          </>
        ) : (
          <>
            <Label text="Twitch チャンネル" />
            <TextInput
              value={platformChat.twitchChannel}
              onChangeText={(twitchChannel) => onPlatformChatSettingsChange({ twitchChannel })}
              style={styles.input}
              autoCapitalize="none"
              placeholderTextColor="#9aa4b8"
            />
            <Label text="Twitch ログイン名" />
            <TextInput
              value={platformChatAuth.twitchLogin}
              onChangeText={(twitchLogin) => onPlatformChatAuthChange({ twitchLogin })}
              style={styles.input}
              autoCapitalize="none"
              placeholderTextColor="#9aa4b8"
            />
            <Label text="アクセストークン" />
            <TextInput
              value={platformChatAuth.twitchOauthToken}
              onChangeText={(twitchOauthToken) => onPlatformChatAuthChange({ twitchOauthToken })}
              style={styles.input}
              autoCapitalize="none"
              secureTextEntry
              placeholderTextColor="#9aa4b8"
            />
          </>
        )}
        <View style={styles.chatStatusRow}>
          <View
            style={[
              styles.platformStatusBadge,
              platformChatConnection.phase === "connected" && styles.platformStatusReady,
              platformChatConnection.phase === "failed" && styles.platformStatusFailed
            ]}
          >
            <Text
              style={[
                styles.platformStatusText,
                platformChatConnection.phase === "connected" && styles.platformStatusReadyText,
                platformChatConnection.phase === "failed" && styles.platformStatusFailedText
              ]}
            >
              {platformChatConnection.label}
            </Text>
          </View>
          <ActionButton
            label={isNetworkConnected ? "切断" : "接続"}
            disabled={!platformChat.enabled}
            onPress={isNetworkConnected ? onPlatformChatDisconnect : onPlatformChatConnect}
          />
        </View>
        <Text style={styles.platformConnectionMessage}>{redactDisplayText(platformChatConnection.message)}</Text>
        <ActionButton label="プラットフォームチャットをテスト" disabled={!platformChat.enabled} onPress={onPlatformChatSampleIngest} />
      </View> : null}

      {view !== "setup" ? <>
      <NumberStepper label="読み上げ速度" value={chatReader.settings.rate} min={0.5} max={1.5} step={0.05} onChange={(rate) => onSettingsChange({ rate })} />
      <NumberStepper label="声の高さ" value={chatReader.settings.pitch} min={0.5} max={1.5} step={0.05} onChange={(pitch) => onSettingsChange({ pitch })} />
      <NumberStepper label="音量" value={chatReader.settings.volume} min={0} max={1} step={0.05} onChange={(volume) => onSettingsChange({ volume })} />
      <NumberStepper
        label="最大文字数"
        value={chatReader.settings.maxMessageLength}
        min={40}
        max={240}
        step={10}
        onChange={(maxMessageLength) => onSettingsChange({ maxMessageLength })}
      />
      <NumberStepper
        label="待機件数の上限"
        value={chatReader.settings.maxQueueLength}
        min={4}
        max={24}
        step={1}
        onChange={(maxQueueLength) => onSettingsChange({ maxQueueLength })}
      />
      <NumberStepper
        label="重複判定の秒数"
        value={chatReader.settings.duplicateWindowSeconds}
        min={0}
        max={120}
        step={5}
        onChange={(duplicateWindowSeconds) => onSettingsChange({ duplicateWindowSeconds })}
      />
      <NumberStepper
        label="投稿者ごとの毎分上限"
        value={chatReader.settings.maxMessagesPerAuthorPerMinute}
        min={1}
        max={30}
        step={1}
        onChange={(maxMessagesPerAuthorPerMinute) => onSettingsChange({ maxMessagesPerAuthorPerMinute })}
      />
      <View style={styles.grid2}>
        <ActionButton
          label={chatReader.settings.redactUrls ? "URL伏字 オン" : "URL伏字 オフ"}
          variant={chatReader.settings.redactUrls ? "active" : "default"}
          onPress={() => onSettingsChange({ redactUrls: !chatReader.settings.redactUrls })}
        />
        <ActionButton
          label={chatReader.settings.skipCommandMessages ? "コマンド除外 オン" : "コマンド除外 オフ"}
          variant={chatReader.settings.skipCommandMessages ? "active" : "default"}
          onPress={() => onSettingsChange({ skipCommandMessages: !chatReader.settings.skipCommandMessages })}
        />
      </View>
      <View style={styles.grid3}>
        <ActionButton
          label={chatReader.settings.moderationEnabled ? "スパム対策 オン" : "スパム対策 オフ"}
          variant={chatReader.settings.moderationEnabled ? "active" : "default"}
          onPress={() => onSettingsChange({ moderationEnabled: !chatReader.settings.moderationEnabled })}
        />
        <ActionButton
          label={chatReader.settings.blockLinkMessages ? "リンクをブロック" : "リンクを許可"}
          variant={chatReader.settings.blockLinkMessages ? "active" : "default"}
          onPress={() => onSettingsChange({ blockLinkMessages: !chatReader.settings.blockLinkMessages })}
        />
        <ActionButton
          label={chatReader.settings.blockExcessiveCaps ? "大文字連投をブロック" : "大文字連投を許可"}
          variant={chatReader.settings.blockExcessiveCaps ? "active" : "default"}
          onPress={() => onSettingsChange({ blockExcessiveCaps: !chatReader.settings.blockExcessiveCaps })}
        />
      </View>

      <Label text="ミュートする語" />
      <TextInput
        value={mutedWords}
        onChangeText={updateMutedWords}
        style={styles.input}
        autoCapitalize="none"
        placeholderTextColor="#9aa4b8"
      />

      <MobileChatPronunciationControls settings={chatReader.settings} onSettingsChange={onSettingsChange} />

      <View style={styles.chatHistory}>
        {chatReader.history.length === 0 ? (
          <Text style={styles.chatEmpty}>コメントはまだありません</Text>
        ) : (
          chatReader.history.slice(0, 4).map((message) => {
            const isPinned = chatReader.pinnedMessage?.id === message.id;
            const muted = isAuthorMuted(message.author, chatReader.settings.mutedAuthors);
            return (
              <View key={message.id} style={[styles.chatHistoryRow, isPinned && styles.chatHistoryRowPinned]}>
                <View style={styles.chatHistoryHeader}>
                  <Text style={styles.chatAuthor}>{message.author}</Text>
                  <MobileChatAuthorMuteButton author={message.author} settings={chatReader.settings} onSettingsChange={onSettingsChange} />
                  <ActionButton
                    disabled={muted}
                    label={isPinned ? "解除" : "📌 ピン留め"}
                    variant={isPinned ? "active" : "default"}
                    onPress={() => (isPinned ? onUnpin() : onPin(message.id))}
                  />
                </View>
                <Text style={styles.chatBody}>
                  {message.body}
                </Text>
              </View>
            );
          })
        )}
      </View>
      </> : null}
    </Panel>
  );
};

const resolveNativeAvatarRigInferenceInput = async (
  uri: string
): Promise<Pick<AvatarIllustrationRigInferenceInput, "imageAspectRatio" | "imageAnalysis" | "landmarkAnalysis">> => {
  const trimmedUri = uri.trim();
  if (!trimmedUri) {
    return {};
  }
  const nativeAnalysis = await analyzeStillImageAsset(trimmedUri);
  if (nativeAnalysis.imageAnalysis || nativeAnalysis.landmarkAnalysis || nativeAnalysis.imageAspectRatio) {
    return nativeAnalysis;
  }
  const imageAspectRatio = await resolveNativeImageAspectRatio(trimmedUri);
  return imageAspectRatio === null ? {} : { imageAspectRatio };
};

const resolveNativeImageAspectRatio = (uri: string): Promise<number | null> => {
  const trimmedUri = uri.trim();
  if (!trimmedUri) {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    Image.getSize(
      trimmedUri,
      (width, height) => resolve(width > 0 && height > 0 ? width / height : null),
      () => resolve(null)
    );
  });
};

const ProgramPreview = ({
  scene,
  quality,
  selectedSourceId,
  chatMessages,
  captions,
  captionsEnabled,
  nowMs,
  transitionPreview,
  onSelectSource
}: {
  scene: SceneDocument;
  quality: StudioProfile["quality"];
  selectedSourceId: string;
  chatMessages: ReturnType<typeof selectRichChatOverlayMessages>;
  captions: CaptionOverlayCue[];
  captionsEnabled: boolean;
  nowMs: number;
  transitionPreview: SceneTransitionPreview | null;
  onSelectSource(sourceId: string): void;
}) => {
  const transitionOpacity = useSceneTransitionOpacity(transitionPreview);
  const portrait = quality.height > quality.width;
  const [imageLoads, setImageLoads] = useState<MobileStillImageSourceLoads>({});
  const failedImages = scene.sources.filter(
    (source) =>
      source.kind === "pngtuber" && source.visible && hasMobileStillImageSourceFailed(imageLoads, source.id, source.imageUri)
  );
  return (
    <>
      <View
        accessibilityLabel={`プログラム出力プレビュー ${quality.width}×${quality.height} ${portrait ? "縦向き" : "横向き"}`}
        style={[
          styles.previewStage,
          { aspectRatio: quality.width / quality.height },
          portrait && styles.previewStagePortrait
        ]}
      >
        <ScenePreviewLayer
          scene={scene}
          selectedSourceId={selectedSourceId}
          chatMessages={chatMessages}
          captions={captions}
          captionsEnabled={captionsEnabled}
          nowMs={nowMs}
          onSelectSource={onSelectSource}
          imageLoads={imageLoads}
          onImageLoadStatusChange={(sourceId, imageUri, status) =>
            setImageLoads((loads) => reportMobileStillImageSourceLoad(loads, sourceId, imageUri, status))
          }
        />
        {transitionPreview && transitionOpacity > 0 ? (
          <View style={[styles.previewTransitionLayer, { opacity: transitionOpacity }]} pointerEvents="none">
            <ScenePreviewLayer
              scene={transitionPreview.scene}
              chatMessages={chatMessages}
              captions={captions}
              captionsEnabled={captionsEnabled}
              nowMs={nowMs}
            />
          </View>
        ) : null}
      </View>
      <MobileStillImageRecoveryList
        failures={failedImages}
        onRetry={(sourceId) => setImageLoads((loads) => retryMobileStillImageSourceLoad(loads, sourceId))}
      />
    </>
  );
};

const ScenePreviewLayer = ({
  scene,
  selectedSourceId = "",
  chatMessages,
  captions,
  captionsEnabled,
  nowMs,
  onSelectSource,
  imageLoads = {},
  onImageLoadStatusChange
}: {
  scene: SceneDocument;
  selectedSourceId?: string;
  chatMessages: ReturnType<typeof selectRichChatOverlayMessages>;
  captions: CaptionOverlayCue[];
  captionsEnabled: boolean;
  nowMs: number;
  onSelectSource?(sourceId: string): void;
  imageLoads?: MobileStillImageSourceLoads;
  onImageLoadStatusChange?(sourceId: string, imageUri: string, status: MobileStillImageLoadPhase): void;
}) => (
  <>
    {toRenderGraph(scene, { chatMessages, captions, captionsEnabled, nowMs }).map((node) => {
      const source = scene.sources.find((item) => item.id === node.id);
      if (!source) {
        return null;
      }
      const interactive = Boolean(onSelectSource);

      const content = (
        <SourceVisual
          source={source}
          node={node}
          imageRetryCount={imageLoads[source.id]?.retryCount}
          onImageLoadStatusChange={
            source.kind === "pngtuber" && onImageLoadStatusChange
              ? (status) => onImageLoadStatusChange(source.id, source.imageUri, status)
              : undefined
          }
        />
      );
      return interactive ? (
        <Pressable
          key={source.id}
          style={[
            styles.previewSource,
            {
              left: `${source.transform.x * 100}%`,
              top: `${source.transform.y * 100}%`,
              width: `${source.transform.width * 100}%`,
              height: `${source.transform.height * 100}%`,
              opacity: source.transform.opacity,
              transform: [{ rotate: `${source.transform.rotation}deg` }]
            },
            source.id === selectedSourceId && styles.previewSourceSelected
          ]}
          onPress={() => onSelectSource?.(source.id)}
        >
          {content}
        </Pressable>
      ) : (
        <View
          key={source.id}
          style={[
            styles.previewSource,
            {
              left: `${source.transform.x * 100}%`,
              top: `${source.transform.y * 100}%`,
              width: `${source.transform.width * 100}%`,
              height: `${source.transform.height * 100}%`,
              opacity: source.transform.opacity,
              transform: [{ rotate: `${source.transform.rotation}deg` }]
            }
          ]}
        >
          {content}
        </View>
      );
    })}
  </>
);

const useSceneTransitionOpacity = (transitionPreview: SceneTransitionPreview | null): number => {
  const [opacity, setOpacity] = useState(0);

  useEffect(() => {
    if (!transitionPreview || transitionPreview.settings.kind !== "fade" || transitionPreview.settings.durationMs <= 0) {
      setOpacity(0);
      return undefined;
    }

    const updateOpacity = () => {
      const elapsed = Date.now() - transitionPreview.startedAt;
      setOpacity(Math.max(0, 1 - elapsed / transitionPreview.settings.durationMs));
    };
    updateOpacity();
    const timer = setInterval(updateOpacity, 16);
    return () => clearInterval(timer);
  }, [transitionPreview]);

  return opacity;
};

const SourceVisual = ({
  source,
  node,
  imageRetryCount = 0,
  onImageLoadStatusChange
}: {
  source: SceneSource;
  node?: RenderNode;
  imageRetryCount?: number;
  onImageLoadStatusChange?(status: MobileStillImageLoadPhase): void;
}) => {
  if (source.kind === "screen") {
    return (
      <View style={styles.screenVisual}>
        <Text style={styles.previewText}>画面キャプチャ</Text>
      </View>
    );
  }

  if (source.kind === "pngtuber" || source.kind === "live2d" || source.kind === "vrm") {
    const motion = source.motion ?? defaultAvatarMotion();
    const rig = source.kind === "pngtuber" ? source.illustrationRig : defaultAvatarIllustrationRig();
    const eyeClose = Math.min(0.95, Math.max(source.blink, motion.eyeSquint));
    const mouthLevel = Math.max(source.mouthOpen, motion.mouthDeform);
    const shoulderTravel = 12 + rig.shoulderLineY * 12;

    if (source.kind === "pngtuber" && source.imageUri.trim()) {
      return (
        <MobileStillImageAvatarPreview
          imageUri={source.imageUri}
          rig={rig}
          motion={motion}
          blink={source.blink}
          mouthOpen={source.mouthOpen}
          retryCount={imageRetryCount}
          onLoadStatusChange={onImageLoadStatusChange}
        />
      );
    }

    return (
      <View
        style={[
          styles.avatarVisual,
          {
            transform: [
              { translateX: motion.shoulderSway * shoulderTravel },
              { translateY: (-motion.bodyBounce + motion.breathing) * 72 },
              { rotate: `${motion.bodyLean * 10}deg` }
            ]
          }
        ]}
      >
        <View style={styles.avatarBody} />
        <View
          style={[
            styles.avatarHead,
            expressionStyle(source.expression),
            {
              transform: [
                { translateX: motion.headX * 72 },
                { translateY: motion.headY * 72 },
                { rotate: `${motion.headRoll * 18}deg` },
                { skewX: `${motion.meshWarp * 4.5}deg` },
                { scaleX: Math.max(0.84, 1 - Math.abs(motion.headYaw) * 0.08 - motion.depthTilt * 0.04) },
                { scaleY: Math.max(0.9, 1 - Math.abs(motion.headPitch) * 0.04) }
              ]
            }
          ]}
        >
          <View style={[styles.avatarEye, styles.avatarEyeLeft, { transform: [{ scaleY: Math.max(0.1, 1 - eyeClose) }] }]} />
          <View style={[styles.avatarEye, styles.avatarEyeRight, { transform: [{ scaleY: Math.max(0.1, 1 - eyeClose) }] }]} />
          <View style={[styles.avatarMouth, { height: 6 + mouthLevel * 22 }]} />
        </View>
        <Text style={styles.avatarLabel}>{source.kind === "live2d" ? "Live2D" : source.kind === "vrm" ? "VRM" : "PNGTuber"}</Text>
      </View>
    );
  }

  if (source.kind === "text") {
    const text = typeof node?.payload.text === "string" ? node.payload.text : source.text;
    return (
      <View style={[styles.textSourceFrame, { backgroundColor: rgbaFromHex(source.backgroundColor, source.backgroundOpacity) }]}>
        <Text
          style={[
            styles.textSource,
            {
              color: source.color,
              fontSize: fontSizeForTextSource(source),
              textAlign: source.align,
              textShadowColor: source.outlineWidth > 0 ? source.outlineColor : "transparent",
              textShadowRadius: source.outlineWidth > 0 ? Math.max(1, source.outlineWidth) : 0
            }
          ]}
          numberOfLines={source.mode === "subtitle" || source.mode === "caption" ? source.maxLines : 1}
        >
          {text}
        </Text>
      </View>
    );
  }

  if (source.kind === "chat") {
    return <MobileChatOverlayVisual source={source} node={node} />;
  }

  if (source.kind === "solid") {
    return <View style={[styles.solidSource, { backgroundColor: source.color }]} />;
  }

  return (
    <View style={styles.imageSource}>
      <Text style={styles.previewText}>画像</Text>
    </View>
  );
};

const Panel = ({ title, children, onLayout, titleRef, disclosure }: {
  disclosure?: DisclosureOptions;
  title: string;
  children: ReactNode;
  onLayout?: (event: LayoutChangeEvent) => void;
  titleRef?: Ref<ComponentRef<typeof Text>>;
}) => (
  <View style={styles.panel} onLayout={onLayout}>
    {disclosure ? (
      <MobileCollapsibleSection title={title} {...disclosure}>{children}</MobileCollapsibleSection>
    ) : (
      <>
        <Text ref={titleRef} style={styles.panelTitle} accessibilityRole={titleRef ? "header" : undefined}>{title}</Text>
        {children}
      </>
    )}
  </View>
);

const DeviceQualityDiagnosisAnnouncement = ({ statusText }: { statusText: string | null }) => {
  const previousStatusText = useRef(statusText);

  useEffect(() => {
    if (previousStatusText.current === statusText) return;
    previousStatusText.current = statusText;
    if (Platform.OS !== "ios" || statusText === null) return;

    if (typeof AccessibilityInfo.announceForAccessibilityWithOptions === "function") {
      AccessibilityInfo.announceForAccessibilityWithOptions(statusText, { queue: true });
    } else {
      AccessibilityInfo.announceForAccessibility(statusText);
    }
  }, [statusText]);

  return null;
};

const TextOverlayStatusStrip = ({ status }: { status: TextOverlayRuntimeStatus }) => {
  const previewText = formatTextOverlayPreview(status.previewText);
  const queuedPreviewText = formatTextOverlayPreview(status.queuedPreviewText);
  return (
    <View accessibilityLabel="字幕とテキストの表示状況" style={styles.quickTextStatus}>
      <Text style={styles.quickTextStatusChip}>
        <Text style={styles.quickTextStatusStrong}>{status.activeSourceCount}</Text> 表示中
      </Text>
      <Text style={styles.quickTextStatusChip}>
        <Text style={styles.quickTextStatusStrong}>{status.queuedSourceCount}</Text> 待機
      </Text>
      <Text style={styles.quickTextStatusChip}>
        <Text style={styles.quickTextStatusStrong}>{status.pinnedSourceCount}</Text> 固定
      </Text>
      <Text style={styles.quickTextStatusChip}>
        <Text style={styles.quickTextStatusStrong}>{formatTextOverlayRemaining(status.remainingMs)}</Text> 残り
      </Text>
      <Text style={styles.quickTextStatusChip}>
        <Text style={styles.quickTextStatusStrong}>{formatTextOverlayRemaining(status.nextQueuedRemainingMs)}</Text> 次
      </Text>
      <Text style={styles.quickTextStatusPreview} numberOfLines={1}>
        表示: {previewText || "なし"}
      </Text>
      <Text style={styles.quickTextStatusPreview} numberOfLines={1}>
        次: {queuedPreviewText || "待機なし"}
      </Text>
    </View>
  );
};

const StatusPill = ({ label, tone }: { label: string; tone: "live" | "idle" | "bad" }) => (
  <View style={[styles.statusPill, tone === "live" && styles.statusLive, tone === "bad" && styles.statusBad]}>
    <Text style={[styles.statusText, tone === "live" && styles.statusTextLive, tone === "bad" && styles.statusTextBad]}>{label}</Text>
  </View>
);

const Metric = ({ label }: { label: string }) => (
  <View style={styles.metric}>
    <Text style={styles.metricText}>{label}</Text>
  </View>
);

const StartPreflightBanner = ({ report }: { report: StreamStartPreflightReport }) => (
  <View style={[styles.startPreflightBanner, startPreflightBannerStyle(report.status)]}>
    <Text style={[styles.startPreflightSummary, startPreflightSummaryTextStyle(report.status)]}>{report.summary}</Text>
    <Text style={styles.startPreflightAction}>{report.primaryAction}</Text>
    {report.issues.slice(0, 3).map((issue) => (
      <Text key={issue.code} style={[styles.startPreflightIssue, startPreflightIssueTextStyle(issue.severity)]} numberOfLines={2}>
        {issue.label}: {issue.message}
      </Text>
    ))}
  </View>
);

const PublicLaunchChecklistPanel = ({ checklist }: { checklist: PublicLaunchChecklist }) => (
  <View style={[styles.publicLaunchChecklist, publicLaunchChecklistStyle(checklist.status)]}>
    <View style={styles.publicLaunchHeader}>
      <Text style={[styles.publicLaunchTitle, publicLaunchChecklistTextStyle(checklist.status)]}>公開前チェックリスト</Text>
      <View style={styles.publicLaunchCounts}>
        <Text style={[styles.publicLaunchCount, styles.publicLaunchCountPass]}>合格 {checklist.passCount}</Text>
        <Text style={[styles.publicLaunchCount, styles.publicLaunchCountWarn]}>警告 {checklist.warningCount}</Text>
        <Text style={[styles.publicLaunchCount, styles.publicLaunchCountFail]}>不合格 {checklist.failCount}</Text>
      </View>
    </View>
    <Text style={[styles.publicLaunchSummary, publicLaunchChecklistTextStyle(checklist.status)]}>{checklist.summary}</Text>
    <Text style={[styles.publicLaunchLock, publicLaunchLockTextStyle(checklist)]}>{checklist.startLock.summary}</Text>
    <Text style={styles.publicLaunchAction}>{redactDisplayText(checklist.primaryAction)}</Text>
    <View style={styles.publicLaunchItems}>
      {checklist.items.map((item) => (
        <View key={item.id} style={[styles.publicLaunchItem, publicLaunchItemStyle(item.status)]}>
          <Text style={[styles.publicLaunchItemLabel, publicLaunchItemTextStyle(item.status)]}>{item.label}</Text>
          <Text style={styles.publicLaunchItemDetail} numberOfLines={3}>
            {redactDisplayText(item.detail)}
          </Text>
          <Text style={styles.publicLaunchItemAction} numberOfLines={3}>
            {redactDisplayText(item.action)}
          </Text>
        </View>
      ))}
    </View>
  </View>
);

const ReadinessPanel = ({ readiness }: { readiness: ReadinessReport }) => (
  <View style={[styles.readinessPanel, readiness.canStart ? styles.readinessPanelReady : styles.readinessPanelBlocked]}>
    <Text style={styles.readinessTitle}>{readiness.canStart ? "開始前チェックに合格" : "開始前チェックに要確認事項あり"}</Text>
    {readiness.issues.length === 0 ? (
      <Text style={styles.readinessEmpty}>ブロッキングな問題は見つかりませんでした。</Text>
    ) : (
      readiness.issues.map((issue) => <ReadinessIssueRow key={issue.code} issue={issue} />)
    )}
  </View>
);

const ReadinessIssueRow = ({ issue }: { issue: ReadinessIssue }) => (
  <View style={[styles.readinessIssue, issue.severity === "error" ? styles.readinessIssueError : styles.readinessIssueWarning]}>
    <Text style={[styles.readinessIssueText, issue.severity === "error" ? styles.readinessIssueErrorText : styles.readinessIssueWarningText]}>
      {localizeReadinessIssueMessage(issue)}
    </Text>
  </View>
);

const YouTubeTransitionPreflightList = ({
  reports
}: {
  reports: Array<{
    transitionStatus: YouTubeBroadcastTransitionStatus;
    report: PlatformPublishingPreflightReport;
  }>;
}) => (
  <View style={styles.youtubeTransitionPreflights}>
    {reports
      .map((entry) => ({ ...entry, report: localizePlatformPublishingPreflight(entry.report) }))
      .map(({ transitionStatus, report }) => (
      <Text
        key={transitionStatus}
        style={[styles.youtubeTransitionPreflight, platformPublishingPreflightTextStyle(report.status)]}
        numberOfLines={2}
      >
        {transitionStatus === "testing" ? "テスト" : transitionStatus === "live" ? "配信中" : "完了"}:{" "}
        {report.issues[0]?.message ?? report.summary}
      </Text>
    ))}
  </View>
);

const ActionButton = ({
  label,
  variant = "default",
  disabled,
  accessibilityHint,
  cta,
  onPress
}: {
  label: string;
  variant?: "default" | "primary" | "danger" | "warn" | "active";
  disabled?: boolean;
  accessibilityHint?: string;
  cta?: boolean;
  onPress(): void | Promise<void>;
}) => (
  <Pressable
    hitSlop={8}
    accessibilityRole="button"
    accessibilityLabel={label}
    accessibilityHint={accessibilityHint}
    accessibilityState={{ disabled: Boolean(disabled) }}
    disabled={disabled}
    style={({ pressed }) => [
      styles.actionButton,
      cta && styles.ctaButton,
      variant === "primary" && styles.primaryButton,
      variant === "danger" && styles.dangerButton,
      variant === "warn" && styles.warningButton,
      variant === "active" && styles.activeButton,
      disabled && styles.disabledButton,
      pressed && !disabled && styles.pressed
    ]}
    onPress={onPress}
  >
    <Text style={[styles.actionText, variant === "primary" && styles.primaryText]}>{label}</Text>
  </Pressable>
);

const IconButton = ({
  label,
  accessibilityLabel = label,
  disabled,
  onPress
}: {
  label: string;
  accessibilityLabel?: string;
  disabled?: boolean;
  onPress(): void;
}) => (
  <Pressable
    hitSlop={8}
    accessibilityRole="button"
    accessibilityLabel={accessibilityLabel}
    accessibilityState={{ disabled: Boolean(disabled) }}
    disabled={disabled}
    style={({ pressed }) => [styles.iconButton, disabled && styles.disabledButton, pressed && !disabled && styles.pressed]}
    onPress={onPress}
  >
    <Text style={styles.iconButtonText}>{label}</Text>
  </Pressable>
);

const Label = ({ text }: { text: string }) => <Text style={styles.label}>{text}</Text>;

const Stepper = ({
  label,
  value,
  disabled,
  onChange
}: {
  label: string;
  value: number;
  disabled?: boolean;
  onChange(value: number): void;
}) => {
  const set = (delta: number) => {
    if (disabled) {
      return;
    }
    onChange(Math.max(0, Math.min(1, Number((value + delta).toFixed(2)))));
  };
  return (
    <View style={styles.stepper}>
      <View style={styles.stepperHeader}>
        <Text style={styles.label}>{label}</Text>
        <Text style={styles.stepperValue}>{Math.round(value * 100)}</Text>
      </View>
      <View style={styles.stepperControls}>
        <IconButton label="-5" disabled={disabled} onPress={() => set(-0.05)} />
        <View style={styles.stepperTrack}>
          <View style={[styles.stepperFill, { width: `${Math.round(value * 100)}%` }]} />
        </View>
        <IconButton label="+5" disabled={disabled} onPress={() => set(0.05)} />
      </View>
    </View>
  );
};

const NumberStepper = ({
  stepValue,
  label,
  value,
  min,
  max,
  step,
  disabled,
  onChange
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  stepValue?(value: number, direction: 1 | -1): number;
  disabled?: boolean;
  onChange(value: number): void;
}) => {
  const set = (delta: number) => {
    if (disabled) {
      return;
    }
    const next = stepValue ? stepValue(value, delta > 0 ? 1 : -1) : Math.max(min, Math.min(max, Number((value + delta).toFixed(2))));
    onChange(next);
  };
  return (
    <View style={styles.stepper}>
      <View style={styles.stepperHeader}>
        <Text style={styles.label}>{label}</Text>
        <Text style={styles.stepperValue}>{Number.isInteger(value) ? value : value.toFixed(2)}</Text>
      </View>
      <View style={styles.stepperControls}>
        <IconButton label="-" accessibilityLabel={`${label}を減らす`} disabled={disabled} onPress={() => set(-step)} />
        <View style={styles.stepperTrack}>
          <View style={[styles.stepperFill, { width: `${Math.round(((value - min) / (max - min)) * 100)}%` }]} />
        </View>
        <IconButton label="+" accessibilityLabel={`${label}を増やす`} disabled={disabled} onPress={() => set(step)} />
      </View>
    </View>
  );
};

const clampRigScore = (score: number): number => Math.max(0, Math.min(100, Number.isFinite(score) ? score : 0));

const encoderCompatibilityStatusLabel = (status: EncoderCompatibilityState["status"]): string => {
  switch (status) {
    case "checking":
      return "確認中";
    case "supported":
      return "対応";
    case "warning":
      return "警告";
    case "unsupported":
      return "非対応";
    case "error":
      return "確認失敗";
    default:
      return "未確認";
  }
};

const formatEffectiveEncoderOutput = (output: EffectiveEncoderOutput): string => {
  if (output.activeWidth <= 0 || output.activeHeight <= 0) {
    return "--";
  }
  const measuredFps = output.measuredFps;
  const fpsLabel = measuredFps === null
    ? "--"
    : Number.isInteger(measuredFps)
      ? measuredFps.toFixed(0)
      : measuredFps.toFixed(1);
  return `${output.activeWidth}x${output.activeHeight}@${fpsLabel}`;
};

const formatRigPercent = (value: number): string => `${Math.round(Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0)) * 100)}%`;

const rigQualityPanelStyle = (grade: AvatarIllustrationRigQualityGrade) => {
  switch (grade) {
    case "ready":
      return styles.rigQualityReady;
    case "review":
      return styles.rigQualityReview;
    case "blocked":
      return styles.rigQualityBlocked;
  }
};

const rigQualityScoreTextStyle = (grade: AvatarIllustrationRigQualityGrade) => {
  switch (grade) {
    case "ready":
      return styles.rigQualityReadyText;
    case "review":
      return styles.rigQualityReviewText;
    case "blocked":
      return styles.rigQualityBlockedText;
  }
};

const rigQualityMessageTextStyle = (grade: AvatarIllustrationRigQualityGrade) =>
  grade === "ready" ? styles.rigQualityReadyText : grade === "blocked" ? styles.rigQualityBlockedText : styles.rigQualityReviewText;

const rigScoreFillStyle = (score: number) =>
  score >= 90 ? styles.rigScoreFillReady : score >= 70 ? styles.rigScoreFillReview : styles.rigScoreFillBlocked;

const diagnosticSummaryStyle = (status: StreamDiagnostics["status"]) => {
  switch (status) {
    case "pass":
      return styles.diagnosticPass;
    case "warn":
      return styles.diagnosticWarn;
    case "fail":
      return styles.diagnosticFail;
    default:
      return null;
  }
};

const diagnosticSummaryTextStyle = (status: StreamDiagnostics["status"]) => {
  switch (status) {
    case "pass":
      return styles.diagnosticPassText;
    case "warn":
      return styles.diagnosticWarnText;
    case "fail":
      return styles.diagnosticFailText;
    default:
      return null;
  }
};

const diagnosticCheckStyle = (status: StreamDiagnostics["checks"][number]["status"]) => {
  switch (status) {
    case "pass":
      return styles.diagnosticCheckPass;
    case "warn":
      return styles.diagnosticCheckWarn;
    case "fail":
      return styles.diagnosticCheckFail;
    default:
      return null;
  }
};

const diagnosticCheckTextStyle = (status: StreamDiagnostics["checks"][number]["status"]) => {
  switch (status) {
    case "warn":
      return styles.diagnosticWarnText;
    case "fail":
      return styles.diagnosticFailText;
    default:
      return null;
  }
};

const audioGuardChipStyle = (status: StreamDiagnostics["audio"]["audioGuard"]["status"]) => {
  switch (status) {
    case "pass":
      return styles.audioGuardPass;
    case "warn":
      return styles.audioGuardWarn;
    case "fail":
      return styles.audioGuardFail;
    default:
      return styles.audioGuardInfo;
  }
};

const diagnosticEventStyle = (severity: StreamDiagnostics["session"]["events"][number]["severity"]) => {
  switch (severity) {
    case "warn":
      return styles.diagnosticCheckWarn;
    case "fail":
      return styles.diagnosticCheckFail;
    default:
      return null;
  }
};

const diagnosticSessionSummaryStyle = (summary: StreamSessionSummary) => {
  if (summary.outcome === "fail") {
    return styles.diagnosticFail;
  }
  if (summary.outcome === "warn") {
    return styles.diagnosticWarn;
  }
  return styles.diagnosticPass;
};

const diagnosticSessionSummaryTextStyle = (summary: StreamSessionSummary) => {
  if (summary.outcome === "fail") {
    return styles.diagnosticFailText;
  }
  if (summary.outcome === "warn") {
    return styles.diagnosticWarnText;
  }
  return styles.diagnosticPassText;
};

const diagnosticSessionStyle = (summary: StreamSessionSummary) =>
  summary.outcome === "fail" ? styles.diagnosticCheckFail : summary.outcome === "warn" ? styles.diagnosticCheckWarn : null;

const diagnosticSessionHistoryStyle = (diagnostics: StreamDiagnostics) =>
  diagnostics.session.historySummary.stability === "baseline"
    ? null
    : diagnostics.session.historySummary.stability === "unstable"
      ? styles.diagnosticCheckFail
      : styles.diagnosticCheckWarn;

const diagnosticAdvisorSummaryStyle = (diagnostics: StreamDiagnostics) => {
  if (diagnostics.qualityAdvisor.severity === "fail") {
    return styles.diagnosticFail;
  }
  if (diagnostics.qualityAdvisor.severity === "warn") {
    return styles.diagnosticWarn;
  }
  return styles.diagnosticPass;
};

const diagnosticAdvisorSummaryTextStyle = (diagnostics: StreamDiagnostics) => {
  if (diagnostics.qualityAdvisor.severity === "fail") {
    return styles.diagnosticFailText;
  }
  if (diagnostics.qualityAdvisor.severity === "warn") {
    return styles.diagnosticWarnText;
  }
  return styles.diagnosticPassText;
};

const diagnosticAdvisorStyle = (diagnostics: StreamDiagnostics) =>
  diagnostics.qualityAdvisor.severity === "fail"
    ? styles.diagnosticCheckFail
    : diagnostics.qualityAdvisor.severity === "warn"
      ? styles.diagnosticCheckWarn
      : null;

const diagnosticQualityAutomationStyle = (decision: StreamQualityAutomationDecision) =>
  decision.command === "none"
    ? null
    : decision.severity === "fail"
      ? styles.diagnosticCheckFail
      : styles.diagnosticCheckWarn;

const diagnosticValidationSummaryStyle = (diagnostics: StreamDiagnostics) => {
  if (diagnostics.validation.status === "blocked") {
    return styles.diagnosticFail;
  }
  if (diagnostics.validation.status === "needs-test") {
    return styles.diagnosticWarn;
  }
  return styles.diagnosticPass;
};

const diagnosticValidationSummaryTextStyle = (diagnostics: StreamDiagnostics) => {
  if (diagnostics.validation.status === "blocked") {
    return styles.diagnosticFailText;
  }
  if (diagnostics.validation.status === "needs-test") {
    return styles.diagnosticWarnText;
  }
  return styles.diagnosticPassText;
};

const diagnosticValidationStyle = (diagnostics: StreamDiagnostics) =>
  diagnostics.validation.status === "blocked"
    ? styles.diagnosticCheckFail
    : diagnostics.validation.status === "needs-test"
      ? styles.diagnosticCheckWarn
      : null;

const diagnosticValidationItemStyle = (
  status: StreamDiagnostics["validation"]["items"][number]["status"] | StreamValidationFeatureStatus
) =>
  status === "fail" ? styles.diagnosticCheckFail : status === "pass" ? null : styles.diagnosticCheckWarn;

const evidencePersistenceStyle = (persistence: EvidencePersistenceSnapshot) =>
  persistence.status === "unavailable"
    ? styles.diagnosticCheckFail
    : persistence.status === "loading" || persistence.pendingCount > 0
      ? styles.diagnosticCheckWarn
      : null;

const diagnosticValidationEvidenceSummaryStyle = (diagnostics: StreamDiagnostics) => {
  if (diagnostics.validationEvidence.status === "failing") {
    return styles.diagnosticFail;
  }
  if (diagnostics.validationEvidence.status === "ready") {
    return styles.diagnosticPass;
  }
  return styles.diagnosticWarn;
};

const diagnosticValidationEvidenceSummaryTextStyle = (diagnostics: StreamDiagnostics) => {
  if (diagnostics.validationEvidence.status === "failing") {
    return styles.diagnosticFailText;
  }
  if (diagnostics.validationEvidence.status === "ready") {
    return styles.diagnosticPassText;
  }
  return styles.diagnosticWarnText;
};

const diagnosticValidationEvidenceStyle = (diagnostics: StreamDiagnostics) =>
  diagnostics.validationEvidence.status === "failing"
    ? styles.diagnosticCheckFail
    : diagnostics.validationEvidence.status === "ready"
      ? null
      : styles.diagnosticCheckWarn;

const diagnosticValidationRunbookSummaryStyle = (diagnostics: StreamDiagnostics) => {
  if (diagnostics.validationRunbook.status === "blocked") {
    return styles.diagnosticFail;
  }
  if (diagnostics.validationRunbook.status === "complete") {
    return styles.diagnosticPass;
  }
  return styles.diagnosticWarn;
};

const diagnosticValidationRunbookSummaryTextStyle = (diagnostics: StreamDiagnostics) => {
  if (diagnostics.validationRunbook.status === "blocked") {
    return styles.diagnosticFailText;
  }
  if (diagnostics.validationRunbook.status === "complete") {
    return styles.diagnosticPassText;
  }
  return styles.diagnosticWarnText;
};

const diagnosticValidationRunbookStyle = (diagnostics: StreamDiagnostics) =>
  diagnostics.validationRunbook.status === "blocked"
    ? styles.diagnosticCheckFail
    : diagnostics.validationRunbook.status === "complete"
      ? null
      : styles.diagnosticCheckWarn;

const diagnosticRehearsalStyle = (diagnostics: StreamDiagnostics) =>
  diagnostics.rehearsal.status === "blocked"
    ? styles.diagnosticCheckFail
    : diagnostics.rehearsal.status === "ready"
      ? null
      : styles.diagnosticCheckWarn;

const diagnosticValidationRunStyle = (result: StreamValidationRunResult) =>
  result === "fail" ? styles.diagnosticCheckFail : result === "pass" ? null : styles.diagnosticCheckWarn;

const diagnosticPlatformPublishingFreshnessStyle = (status: PlatformPublishingFreshnessStatus) =>
  status === "fresh" || status === "not-applicable"
    ? null
    : status === "invalid"
      ? styles.diagnosticCheckFail
      : styles.diagnosticCheckWarn;

const hasCriticalQualityIncident = (diagnostics: StreamDiagnostics): boolean =>
  diagnostics.qualityIncidents.incidents.some((incident) => incident.severity === "fail");

const diagnosticIncidentSummaryStyle = (diagnostics: StreamDiagnostics) => {
  if (hasCriticalQualityIncident(diagnostics)) {
    return styles.diagnosticFail;
  }
  if (diagnostics.qualityIncidents.incidents.length > 0) {
    return styles.diagnosticWarn;
  }
  return styles.diagnosticPass;
};

const diagnosticIncidentSummaryTextStyle = (diagnostics: StreamDiagnostics) => {
  if (hasCriticalQualityIncident(diagnostics)) {
    return styles.diagnosticFailText;
  }
  if (diagnostics.qualityIncidents.incidents.length > 0) {
    return styles.diagnosticWarnText;
  }
  return styles.diagnosticPassText;
};

const diagnosticIncidentStyle = (severity: StreamDiagnostics["qualityIncidents"]["incidents"][number]["severity"]) =>
  severity === "fail" ? styles.diagnosticCheckFail : styles.diagnosticCheckWarn;

const diagnosticIncidentTextStyle = (severity: StreamDiagnostics["qualityIncidents"]["incidents"][number]["severity"]) =>
  severity === "fail" ? styles.diagnosticFailText : styles.diagnosticWarnText;

const startPreflightBannerStyle = (status: StreamStartPreflightReport["status"]) => {
  switch (status) {
    case "ready":
      return styles.startPreflightReady;
    case "warning":
      return styles.startPreflightWarning;
    case "blocked":
      return styles.startPreflightBlocked;
  }
};

const startPreflightSummaryTextStyle = (status: StreamStartPreflightReport["status"]) => {
  switch (status) {
    case "ready":
      return styles.startPreflightReadyText;
    case "warning":
      return styles.startPreflightWarningText;
    case "blocked":
      return styles.startPreflightBlockedText;
  }
};

const startPreflightIssueTextStyle = (severity: StreamStartPreflightReport["issues"][number]["severity"]) =>
  severity === "block" ? styles.startPreflightBlockedText : styles.startPreflightWarningText;

const publicLaunchChecklistStyle = (status: PublicLaunchChecklist["status"]) => {
  switch (status) {
    case "ready":
      return styles.publicLaunchReady;
    case "warning":
      return styles.publicLaunchWarning;
    case "blocked":
      return styles.publicLaunchBlocked;
  }
};

const publicLaunchChecklistTextStyle = (status: PublicLaunchChecklist["status"]) => {
  switch (status) {
    case "ready":
      return styles.startPreflightReadyText;
    case "warning":
      return styles.startPreflightWarningText;
    case "blocked":
      return styles.startPreflightBlockedText;
  }
};

const publicLaunchItemStyle = (status: PublicLaunchChecklistItemStatus) => {
  switch (status) {
    case "pass":
      return styles.publicLaunchItemPass;
    case "warn":
      return styles.publicLaunchItemWarn;
    case "fail":
      return styles.publicLaunchItemFail;
  }
};

const publicLaunchItemTextStyle = (status: PublicLaunchChecklistItemStatus) =>
  status === "pass"
    ? styles.startPreflightReadyText
    : status === "warn"
      ? styles.startPreflightWarningText
      : styles.startPreflightBlockedText;

const publicLaunchLockTextStyle = (checklist: PublicLaunchChecklist) =>
  checklist.startLock.blocked
    ? styles.startPreflightBlockedText
    : checklist.startLock.applies
      ? styles.startPreflightReadyText
      : styles.publicLaunchLockOffText;

const platformPublishingPreflightTextStyle = (status: PlatformPublishingPreflightReport["status"]) => {
  switch (status) {
    case "ready":
      return styles.startPreflightReadyText;
    case "warning":
      return styles.startPreflightWarningText;
    case "blocked":
      return styles.startPreflightBlockedText;
  }
};

const expressionStyle = (expression: string) => {
  switch (expression) {
    case "happy":
      return styles.avatarHappy;
    case "angry":
      return styles.avatarAngry;
    case "surprised":
      return styles.avatarSurprised;
    default:
      return null;
  }
};

const fontSizeForTextSource = (source: Extract<SceneSource, { kind: "text" }>) => {
  const lineFactor = source.mode === "subtitle" ? Math.max(1, source.maxLines) : 1;
  const widthBudget = source.transform.width * (source.mode === "ticker" ? 34 : 48);
  const heightBudget = (source.transform.height * 160) / lineFactor;
  return Math.max(9, Math.min(source.fontSize / 2, widthBudget, heightBudget));
};

const formatElapsed = (seconds: number): string => {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes.toString().padStart(2, "0")}:${rest.toString().padStart(2, "0")}`;
};

const formatTextOverlayRemaining = (remainingMs: number): string => {
  if (remainingMs <= 0) {
    return "-";
  }
  return `${Math.ceil(remainingMs / 1000)}s`;
};

const formatTextOverlayPreview = (value: string): string => {
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized.length > 48 ? `${normalized.slice(0, 47)}...` : normalized;
};

const formatCountdownTargetMinutes = (valueMs: number | undefined): number => {
  if (!valueMs || !Number.isFinite(valueMs)) {
    return 0;
  }
  return Math.max(0, Math.round((valueMs - Date.now()) / 60000));
};

const styles = StyleSheet.create({
  onboardingReentry: { minHeight: 46, alignItems: "center", justifyContent: "center", backgroundColor: "#103a39",
    borderColor: "#317f79", borderWidth: 1, borderRadius: 8 },
  safeArea: {
    flex: 1,
    backgroundColor: "#0c0d12"
  },
  studioTopControls: {
    paddingHorizontal: 12,
    paddingTop: 8
  },
  iosSetupShortcutRow: {
    marginTop: 8
  },
  shell: {
    padding: 12,
    gap: 12
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12
  },
  brandMark: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#424a63",
    backgroundColor: "#242838"
  },
  brandMarkText: {
    color: "#2dd4bf",
    fontWeight: "900"
  },
  brandTextBlock: {
    flex: 1
  },
  title: {
    color: "#f8fafc",
    fontSize: 22,
    fontWeight: "900"
  },
  subtitle: {
    color: "#9aa4b8",
    fontSize: 13,
    marginTop: 2
  },
  statusRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8
  },
  statusPill: {
    minHeight: 34,
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 999,
    paddingHorizontal: 10,
    backgroundColor: "#242838"
  },
  statusLive: {
    borderColor: "#22c55e",
    backgroundColor: "#22c55e"
  },
  statusBad: {
    borderColor: "#ef4444",
    backgroundColor: "#ef4444"
  },
  statusText: {
    color: "#9aa4b8",
    fontSize: 12,
    fontWeight: "900"
  },
  statusTextLive: {
    color: "#062d18"
  },
  statusTextBad: {
    color: "#1f0707"
  },
  metric: {
    minHeight: 34,
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    paddingHorizontal: 10,
    backgroundColor: "#242838"
  },
  metricText: {
    color: "#f8fafc",
    fontSize: 13,
    fontVariant: ["tabular-nums"]
  },
  panel: {
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 12,
    padding: 12,
    backgroundColor: "#14161f",
    gap: 10
  },
  panelTitle: {
    color: "#f8fafc",
    fontSize: 16,
    fontWeight: "900"
  },
  sourceRow: {
    minHeight: 52,
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    padding: 10,
    backgroundColor: "#1c1f2b",
    gap: 3
  },
  sceneRow: {
    minHeight: 50,
    borderWidth: 1,
    borderColor: "#6b7590",
    borderRadius: 8,
    padding: 10,
    backgroundColor: "#1c1f2b",
    gap: 3
  },
  selectedRow: {
    borderColor: "#2dd4bf"
  },
  disabledRow: {
    opacity: 0.48
  },
  sceneName: {
    color: "#f8fafc",
    fontSize: 15,
    fontWeight: "900"
  },
  sceneTransitionControl: {
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    padding: 10,
    backgroundColor: "#1c1f2b",
    gap: 8
  },
  sceneTransitionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 10
  },
  sourceKind: {
    color: "#2dd4bf",
    fontSize: 12,
    fontWeight: "900"
  },
  sourceName: {
    color: "#f8fafc",
    fontSize: 15,
    fontWeight: "700"
  },
  sourceMeta: {
    color: "#9aa4b8",
    fontSize: 12,
    fontVariant: ["tabular-nums"]
  },
  rigQualityPanel: {
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    padding: 10,
    backgroundColor: "#1c1f2b",
    gap: 8
  },
  rigQualityReady: {
    borderColor: "rgba(34, 197, 94, 0.46)"
  },
  rigQualityReview: {
    borderColor: "rgba(245, 158, 11, 0.58)"
  },
  rigQualityBlocked: {
    borderColor: "rgba(239, 68, 68, 0.64)"
  },
  rigQualityHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10
  },
  rigQualityTitleBlock: {
    flex: 1,
    gap: 2
  },
  rigQualityTitle: {
    color: "#f8fafc",
    fontSize: 12,
    fontWeight: "900",
    textTransform: "uppercase"
  },
  rigQualityMeta: {
    color: "#9aa4b8",
    fontSize: 11,
    fontWeight: "800"
  },
  rigQualityScore: {
    minWidth: 72,
    color: "#f8fafc",
    fontSize: 18,
    fontWeight: "900",
    textAlign: "right",
    fontVariant: ["tabular-nums"]
  },
  rigQualityReadyText: {
    color: "#bbf7d0"
  },
  rigQualityReviewText: {
    color: "#fcd34d"
  },
  rigQualityBlockedText: {
    color: "#fecdd3"
  },
  rigQualityRows: {
    gap: 6
  },
  rigScoreRow: {
    minHeight: 22,
    flexDirection: "row",
    alignItems: "center",
    gap: 8
  },
  rigScoreLabel: {
    width: 46,
    color: "#9aa4b8",
    fontSize: 11,
    fontWeight: "900"
  },
  rigScoreTrack: {
    flex: 1,
    flexDirection: "row",
    height: 8,
    overflow: "hidden",
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#2b3042",
    backgroundColor: "#0c0d12"
  },
  rigScoreFill: {
    height: "100%"
  },
  rigScoreFillReady: {
    backgroundColor: "#22c55e"
  },
  rigScoreFillReview: {
    backgroundColor: "#f59e0b"
  },
  rigScoreFillBlocked: {
    backgroundColor: "#ef4444"
  },
  rigScoreValue: {
    width: 34,
    color: "#f8fafc",
    fontSize: 11,
    fontWeight: "900",
    textAlign: "right",
    fontVariant: ["tabular-nums"]
  },
  rigLineGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6
  },
  rigLineChip: {
    minWidth: 74,
    flexGrow: 1,
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
    backgroundColor: "#1c1f2b"
  },
  rigLineLabel: {
    color: "#9aa4b8",
    fontSize: 10,
    fontWeight: "900",
    textTransform: "uppercase"
  },
  rigLineValue: {
    marginTop: 2,
    color: "#f8fafc",
    fontSize: 12,
    fontWeight: "900",
    fontVariant: ["tabular-nums"]
  },
  rigQualityMessage: {
    color: "#9aa4b8",
    fontSize: 12,
    lineHeight: 17
  },
  grid2: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8
  },
  grid3: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8
  },
  grid4: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8
  },
  broadcastMixerRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    alignItems: "stretch"
  },
  broadcastMixerVolume: {
    flex: 2,
    minWidth: 180
  },
  actionButton: {
    minHeight: 46,
    minWidth: 118,
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#6b7590",
    borderRadius: 8,
    backgroundColor: "#242838",
    paddingHorizontal: 12
  },
  ctaButton: {
    minHeight: 48
  },
  pressed: {
    opacity: 0.78
  },
  primaryButton: {
    borderColor: "#22c55e",
    backgroundColor: "#22c55e"
  },
  dangerButton: {
    borderColor: "rgba(239, 68, 68, 0.54)",
    backgroundColor: "rgba(239, 68, 68, 0.16)"
  },
  warningButton: {
    borderColor: "rgba(245, 158, 11, 0.54)",
    backgroundColor: "rgba(245, 158, 11, 0.14)"
  },
  activeButton: {
    borderColor: "#2dd4bf",
    backgroundColor: "rgba(45, 212, 191, 0.16)"
  },
  disabledButton: {
    opacity: 0.48
  },
  actionText: {
    color: "#f8fafc",
    fontWeight: "800",
    textTransform: "capitalize"
  },
  primaryText: {
    color: "#062d18"
  },
  iconButton: {
    minHeight: 44,
    minWidth: 66,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#6b7590",
    borderRadius: 8,
    backgroundColor: "#242838",
    paddingHorizontal: 8
  },
  iconButtonText: {
    color: "#f8fafc",
    fontWeight: "800",
    fontSize: 12
  },
  previewStage: {
    position: "relative",
    width: "100%",
    overflow: "hidden",
    borderRadius: 8,
    backgroundColor: "#0c0d12"
  },
  previewStagePortrait: {
    width: "68%",
    maxWidth: 420,
    alignSelf: "center"
  },
  previewTransitionLayer: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 20
  },
  previewSource: {
    position: "absolute",
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "transparent"
  },
  previewSourceSelected: {
    borderColor: "#2dd4bf"
  },
  screenVisual: {
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(56, 189, 248, 0.12)"
  },
  previewText: {
    color: "#9aa4b8",
    fontWeight: "700"
  },
  avatarVisual: {
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center"
  },
  avatarBody: {
    position: "absolute",
    bottom: "16%",
    width: "58%",
    aspectRatio: 1.6,
    borderRadius: 28,
    borderWidth: 2,
    borderColor: "rgba(248, 250, 252, 0.72)",
    backgroundColor: "rgba(45, 212, 191, 0.42)"
  },
  avatarHead: {
    position: "relative",
    width: "72%",
    aspectRatio: 1,
    borderRadius: 52,
    borderWidth: 2,
    borderColor: "#f8fafc",
    backgroundColor: "#8b5cf6"
  },
  avatarHappy: {
    backgroundColor: "#22c55e"
  },
  avatarAngry: {
    backgroundColor: "#ef4444"
  },
  avatarSurprised: {
    backgroundColor: "#38bdf8"
  },
  avatarEye: {
    position: "absolute",
    top: "34%",
    width: "13%",
    height: "18%",
    borderRadius: 999,
    backgroundColor: "#0c0d12"
  },
  avatarEyeLeft: {
    left: "27%"
  },
  avatarEyeRight: {
    right: "27%"
  },
  avatarMouth: {
    position: "absolute",
    left: "38%",
    bottom: "25%",
    width: "24%",
    minHeight: 5,
    borderRadius: 999,
    backgroundColor: "#0c0d12"
  },
  avatarLabel: {
    position: "absolute",
    bottom: 8,
    overflow: "hidden",
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    color: "#f8fafc",
    backgroundColor: "rgba(16, 16, 21, 0.78)",
    fontSize: 11,
    fontWeight: "900"
  },
  textSourceFrame: {
    width: "100%",
    height: "100%",
    justifyContent: "center",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6
  },
  textSource: {
    width: "100%",
    color: "#f8fafc",
    fontWeight: "900"
  },
  solidSource: {
    width: "100%",
    height: "100%"
  },
  imageSource: {
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: "#f59e0b",
    backgroundColor: "rgba(245, 158, 11, 0.2)"
  },
  transport: {
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    padding: 10,
    backgroundColor: "#1c1f2b",
    gap: 10
  },
  transportReadout: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    columnGap: 8
  },
  streamAnnouncementPrompt: {
    width: "100%",
    borderWidth: 1,
    borderColor: "rgba(245, 158, 11, 0.58)",
    borderRadius: 8,
    padding: 10,
    backgroundColor: "rgba(245, 158, 11, 0.1)",
    gap: 10
  },
  streamAnnouncementPromptText: {
    gap: 5
  },
  streamAnnouncementTitle: {
    color: "#f8fafc",
    fontSize: 13,
    fontWeight: "900"
  },
  streamAnnouncementActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8
  },
  streamAnnouncementStatus: {
    color: "#bae6fd",
    fontSize: 12,
    fontWeight: "800"
  },
  streamAnnouncementPreviewBox: {
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    padding: 10,
    backgroundColor: "#1c1f2b",
    gap: 6
  },
  streamAnnouncementPreviewLabel: {
    color: "#9aa4b8",
    fontSize: 12,
    fontWeight: "900"
  },
  streamAnnouncementPreviewText: {
    color: "#f8fafc",
    fontSize: 13,
    lineHeight: 18
  },
  streamAnnouncementWarning: {
    color: "#fcd34d",
    fontSize: 12,
    fontWeight: "900"
  },
  quickSubtitleBar: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "flex-end",
    gap: 8,
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    padding: 10,
    backgroundColor: "#1c1f2b"
  },
  quickSubtitleInputWrap: {
    flex: 2,
    minWidth: 220
  },
  quickTextStylePicker: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 220,
    gap: 6
  },
  quickTextStyleButtons: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6
  },
  quickTextDurationPicker: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 180,
    gap: 6
  },
  quickTextDurationButtons: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6
  },
  quickSubtitleActions: {
    flexDirection: "row",
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 260,
    flexWrap: "wrap",
    gap: 8
  },
  quickTextStatus: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
    width: "100%"
  },
  quickTextStatusChip: {
    minHeight: 28,
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
    backgroundColor: "rgba(255, 255, 255, 0.03)",
    color: "#9aa4b8",
    fontSize: 12,
    fontWeight: "800"
  },
  quickTextStatusStrong: {
    color: "#f8fafc",
    fontSize: 13,
    fontWeight: "900"
  },
  quickTextStatusPreview: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 220,
    minHeight: 28,
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
    backgroundColor: "rgba(255, 255, 255, 0.03)",
    color: "#f8fafc",
    fontSize: 12,
    fontWeight: "800"
  },
  quickTextDeckEditor: {
    width: "100%",
    gap: 6
  },
  quickTextDeckInput: {
    minHeight: 92,
    textAlignVertical: "top"
  },
  quickTextDeckRow: {
    width: "100%",
    gap: 6
  },
  quickTextPresetRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    width: "100%"
  },
  quickTextPresetGroup: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 180,
    gap: 6,
    minWidth: 0
  },
  quickTextPresetGroupLabel: {
    color: "#9aa4b8",
    fontSize: 11,
    fontWeight: "900"
  },
  quickTextPresetButtons: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6
  },
  operationBanner: {
    minHeight: 38,
    justifyContent: "center",
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10
  },
  operationBannerPending: {
    borderColor: "rgba(14, 165, 233, 0.46)",
    backgroundColor: "rgba(14, 165, 233, 0.1)"
  },
  operationBannerError: {
    borderColor: "rgba(239, 68, 68, 0.54)",
    backgroundColor: "rgba(239, 68, 68, 0.1)"
  },
  operationBannerText: {
    fontSize: 13,
    fontWeight: "800"
  },
  operationBannerPendingText: {
    color: "#bae6fd"
  },
  operationBannerErrorText: {
    color: "#fecdd3"
  },
  startPreflightBanner: {
    gap: 6,
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    padding: 10,
    backgroundColor: "#1c1f2b"
  },
  startPreflightReady: {
    borderColor: "rgba(34, 197, 94, 0.42)"
  },
  startPreflightWarning: {
    borderColor: "rgba(245, 158, 11, 0.42)"
  },
  startPreflightBlocked: {
    borderColor: "rgba(239, 68, 68, 0.54)"
  },
  startPreflightSummary: {
    fontSize: 13,
    fontWeight: "900"
  },
  startPreflightReadyText: {
    color: "#bbf7d0"
  },
  startPreflightWarningText: {
    color: "#fde68a"
  },
  startPreflightBlockedText: {
    color: "#fecdd3"
  },
  startPreflightAction: {
    color: "#9aa4b8",
    fontSize: 12,
    fontWeight: "700",
    lineHeight: 17
  },
  startPreflightIssue: {
    color: "#9aa4b8",
    fontSize: 12,
    fontWeight: "700",
    lineHeight: 17
  },
  publicLaunchChecklist: {
    gap: 8,
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    padding: 10,
    backgroundColor: "#1c1f2b"
  },
  publicLaunchReady: {
    borderColor: "rgba(34, 197, 94, 0.42)"
  },
  publicLaunchWarning: {
    borderColor: "rgba(245, 158, 11, 0.42)"
  },
  publicLaunchBlocked: {
    borderColor: "rgba(239, 68, 68, 0.54)"
  },
  publicLaunchHeader: {
    gap: 8
  },
  publicLaunchTitle: {
    fontSize: 13,
    fontWeight: "900"
  },
  publicLaunchCounts: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6
  },
  publicLaunchCount: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 4,
    backgroundColor: "#1c1f2b",
    fontSize: 11,
    fontWeight: "900"
  },
  publicLaunchCountPass: {
    borderColor: "rgba(34, 197, 94, 0.3)",
    color: "#bbf7d0"
  },
  publicLaunchCountWarn: {
    borderColor: "rgba(245, 158, 11, 0.34)",
    color: "#fde68a"
  },
  publicLaunchCountFail: {
    borderColor: "rgba(239, 68, 68, 0.36)",
    color: "#fecdd3"
  },
  publicLaunchSummary: {
    fontSize: 13,
    fontWeight: "900",
    lineHeight: 18
  },
  publicLaunchLock: {
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
    backgroundColor: "#1c1f2b",
    fontSize: 12,
    fontWeight: "800",
    lineHeight: 17
  },
  publicLaunchLockOffText: {
    color: "#9aa4b8"
  },
  publicLaunchAction: {
    color: "#9aa4b8",
    fontSize: 12,
    fontWeight: "700",
    lineHeight: 17
  },
  publicLaunchItems: {
    gap: 7
  },
  publicLaunchItem: {
    gap: 4,
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    padding: 8,
    backgroundColor: "#1c1f2b"
  },
  publicLaunchItemPass: {
    borderColor: "rgba(34, 197, 94, 0.3)"
  },
  publicLaunchItemWarn: {
    borderColor: "rgba(245, 158, 11, 0.34)"
  },
  publicLaunchItemFail: {
    borderColor: "rgba(239, 68, 68, 0.36)"
  },
  publicLaunchItemLabel: {
    fontSize: 11,
    fontWeight: "900",
    textTransform: "uppercase"
  },
  publicLaunchItemDetail: {
    color: "#f8fafc",
    fontSize: 12,
    lineHeight: 17
  },
  publicLaunchItemAction: {
    color: "#9aa4b8",
    fontSize: 12,
    lineHeight: 17
  },
  youtubeTransitionPreflights: {
    gap: 6
  },
  youtubeTransitionPreflight: {
    minHeight: 34,
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    backgroundColor: "#1c1f2b",
    color: "#9aa4b8",
    fontSize: 12,
    fontWeight: "700",
    lineHeight: 17
  },
  mutedText: {
    color: "#9aa4b8"
  },
  assetPrepareStatus: {
    color: "#9aa4b8",
    fontSize: 12,
    fontWeight: "700",
    lineHeight: 17
  },
  assetPrepareSuccess: {
    color: "#bbf7d0"
  },
  assetPrepareError: {
    color: "#fecdd3"
  },
  label: {
    color: "#9aa4b8",
    fontSize: 13,
    fontWeight: "700"
  },
  input: {
    minHeight: 46,
    borderWidth: 1,
    borderColor: "#6b7590",
    borderRadius: 8,
    paddingHorizontal: 12,
    backgroundColor: "#1c1f2b",
    color: "#f8fafc"
  },
  multilineInput: {
    minHeight: 92,
    paddingTop: 12,
    textAlignVertical: "top"
  },
  secretRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8
  },
  secretStatus: {
    flex: 1,
    minWidth: 140,
    minHeight: 46,
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 13,
    backgroundColor: "#1c1f2b",
    color: "#9aa4b8",
    fontSize: 12,
    fontWeight: "800"
  },
  statusCell: {
    flex: 1,
    minHeight: 42,
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 12,
    backgroundColor: "#1c1f2b",
    color: "#9aa4b8",
    fontSize: 11,
    fontWeight: "800",
    textAlign: "center",
    fontVariant: ["tabular-nums"]
  },
  healthIssue: {
    minHeight: 38,
    borderWidth: 1,
    borderColor: "rgba(245, 158, 11, 0.45)",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
    backgroundColor: "rgba(245, 158, 11, 0.08)",
    color: "#fde68a",
    fontSize: 11,
    fontWeight: "700"
  },
  stepper: {
    gap: 8
  },
  stepperHeader: {
    flexDirection: "row",
    justifyContent: "space-between"
  },
  stepperValue: {
    color: "#f8fafc",
    fontSize: 13,
    fontWeight: "900",
    fontVariant: ["tabular-nums"]
  },
  stepperControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8
  },
  stepperTrack: {
    flex: 1,
    height: 10,
    overflow: "hidden",
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#424a63",
    backgroundColor: "#0c0d12"
  },
  stepperFill: {
    height: "100%",
    backgroundColor: "#14b8a6"
  },
  levelTrack: {
    height: 12,
    overflow: "hidden",
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#424a63",
    backgroundColor: "#0c0d12"
  },
  levelFill: {
    height: "100%",
    backgroundColor: "#22c55e"
  },
  audioGuardChip: {
    minHeight: 48,
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    backgroundColor: "#1c1f2b",
    gap: 3
  },
  audioGuardPass: {
    borderColor: "rgba(34, 197, 94, 0.44)"
  },
  audioGuardWarn: {
    borderColor: "rgba(245, 158, 11, 0.58)"
  },
  audioGuardFail: {
    borderColor: "rgba(239, 68, 68, 0.64)"
  },
  audioGuardInfo: {
    borderColor: "rgba(148, 163, 184, 0.38)"
  },
  audioGuardTitle: {
    color: "#9aa4b8",
    fontSize: 11,
    fontWeight: "800",
    textTransform: "uppercase"
  },
  audioGuardText: {
    color: "#f8fafc",
    fontSize: 12,
    lineHeight: 17,
    fontVariant: ["tabular-nums"]
  },
  trackingReadout: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6
  },
  trackingCell: {
    minHeight: 32,
    minWidth: 72,
    flex: 1,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 8,
    backgroundColor: "#1c1f2b",
    color: "#9aa4b8",
    fontSize: 11,
    fontWeight: "800",
    textAlign: "center",
    fontVariant: ["tabular-nums"]
  },
  trackingCellActive: {
    borderColor: "rgba(34, 197, 94, 0.46)",
    color: "#bbf7d0"
  },
  chatStatusRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8
  },
  chatReadoutRecovery: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8
  },
  chatReadoutAnnouncement: {
    position: "absolute",
    width: 1,
    height: 1,
    overflow: "hidden"
  },
  chatReadoutRecoveryMessage: {
    flexGrow: 1,
    flexShrink: 1,
    color: "#fde68a",
    fontSize: 13
  },
  queueBadge: {
    minHeight: 46,
    minWidth: 72,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    paddingHorizontal: 10,
    backgroundColor: "#1c1f2b"
  },
  queueBadgeText: {
    color: "#9aa4b8",
    fontSize: 12,
    fontWeight: "800",
    fontVariant: ["tabular-nums"]
  },
  platformChatPanel: {
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    padding: 10,
    backgroundColor: "#1c1f2b",
    gap: 10
  },
  platformChoiceRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8
  },
  oauthPanel: {
    borderTopWidth: 1,
    borderTopColor: "#2b3042",
    paddingTop: 10,
    gap: 9
  },
  platformStatusBadge: {
    minHeight: 46,
    flex: 1,
    minWidth: 120,
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    paddingHorizontal: 10,
    backgroundColor: "#242838"
  },
  platformStatusReady: {
    borderColor: "rgba(34, 197, 94, 0.42)"
  },
  platformStatusPending: {
    borderColor: "rgba(251, 191, 36, 0.42)"
  },
  platformStatusFailed: {
    borderColor: "rgba(239, 68, 68, 0.42)"
  },
  deviceCodeBadge: {
    flexBasis: "100%"
  },
  platformStatusText: {
    color: "#9aa4b8",
    fontSize: 12,
    fontWeight: "900"
  },
  platformStatusReadyText: {
    color: "#bbf7d0"
  },
  platformStatusPendingText: {
    color: "#fde68a"
  },
  platformStatusFailedText: {
    color: "#fecdd3"
  },
  platformConnectionMessage: {
    color: "#9aa4b8",
    fontSize: 12,
    fontWeight: "700",
    lineHeight: 17
  },
  chatHistory: {
    gap: 6
  },
  chatEmpty: {
    minHeight: 34,
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 7,
    backgroundColor: "#1c1f2b",
    color: "#9aa4b8",
    fontSize: 12
  },
  chatHistoryRow: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
    backgroundColor: "#1c1f2b"
  },
  chatHistoryRowPinned: {
    borderColor: "#2dd4bf",
    backgroundColor: "#0f1f1e"
  },
  chatHistoryHeader: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8
  },
  chatAuthor: {
    flexShrink: 1,
    color: "#2dd4bf",
    fontSize: 11,
    fontWeight: "900"
  },
  chatBody: {
    marginTop: 2,
    color: "#9aa4b8",
    fontSize: 12,
    fontVariant: ["tabular-nums"]
  },
  qualityRow: {
    gap: 8,
    paddingRight: 4
  },
  readinessPanel: {
    gap: 8,
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    padding: 10,
    backgroundColor: "#1c1f2b"
  },
  readinessPanelReady: {
    borderColor: "rgba(34, 197, 94, 0.42)"
  },
  readinessPanelBlocked: {
    borderColor: "rgba(239, 68, 68, 0.42)"
  },
  readinessTitle: {
    color: "#f8fafc",
    fontSize: 13,
    fontWeight: "900"
  },
  readinessEmpty: {
    color: "#9aa4b8",
    fontSize: 12,
    lineHeight: 17
  },
  readinessIssue: {
    minHeight: 30,
    justifyContent: "center",
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
    backgroundColor: "#1c1f2b"
  },
  readinessIssueError: {
    borderColor: "rgba(239, 68, 68, 0.36)"
  },
  readinessIssueWarning: {
    borderColor: "rgba(245, 158, 11, 0.34)"
  },
  readinessIssueText: {
    fontSize: 12,
    lineHeight: 17
  },
  readinessIssueErrorText: {
    color: "#fecdd3"
  },
  readinessIssueWarningText: {
    color: "#fde68a"
  },
  diagnosticSummary: {
    minHeight: 40,
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: "#1c1f2b"
  },
  diagnosticSummaryText: {
    color: "#9aa4b8",
    fontSize: 13,
    fontWeight: "900",
    lineHeight: 18
  },
  diagnosticActions: {
    alignItems: "stretch"
  },
  diagnosticPass: {
    borderColor: "rgba(34, 197, 94, 0.42)"
  },
  diagnosticWarn: {
    borderColor: "rgba(245, 158, 11, 0.46)"
  },
  diagnosticFail: {
    borderColor: "rgba(239, 68, 68, 0.54)"
  },
  diagnosticPassText: {
    color: "#bbf7d0"
  },
  diagnosticWarnText: {
    color: "#fde68a"
  },
  diagnosticFailText: {
    color: "#fecdd3"
  },
  diagnosticGrid: {
    gap: 7
  },
  diagnosticMetric: {
    minHeight: 42,
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 7,
    backgroundColor: "#1c1f2b"
  },
  diagnosticMetricLabel: {
    color: "#9aa4b8",
    fontSize: 11,
    fontWeight: "900",
    textTransform: "uppercase"
  },
  diagnosticMetricValue: {
    marginTop: 3,
    color: "#f8fafc",
    fontSize: 12,
    fontWeight: "800",
    lineHeight: 17,
    fontVariant: ["tabular-nums"]
  },
  diagnosticIncidents: {
    gap: 7
  },
  diagnosticIncidentSummary: {
    minHeight: 38,
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 7,
    backgroundColor: "#1c1f2b"
  },
  diagnosticIncidentSummaryText: {
    color: "#9aa4b8",
    fontSize: 12,
    fontWeight: "900",
    lineHeight: 17
  },
  diagnosticIncident: {
    minHeight: 42,
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 7,
    backgroundColor: "#1c1f2b"
  },
  diagnosticIncidentTitle: {
    color: "#f8fafc",
    fontSize: 11,
    fontWeight: "900",
    textTransform: "uppercase"
  },
  diagnosticIncidentText: {
    marginTop: 3,
    color: "#9aa4b8",
    fontSize: 12,
    lineHeight: 17
  },
  diagnosticIncidentRecommendation: {
    marginTop: 3,
    color: "#9aa4b8",
    fontSize: 12,
    lineHeight: 17
  },
  validationRecorder: {
    gap: 8,
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    padding: 9,
    backgroundColor: "#1c1f2b"
  },
  diagnosticEvents: {
    gap: 7
  },
  diagnosticEvent: {
    minHeight: 42,
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 7,
    backgroundColor: "#1c1f2b"
  },
  diagnosticEventTitle: {
    color: "#f8fafc",
    fontSize: 11,
    fontWeight: "900",
    textTransform: "uppercase"
  },
  diagnosticEventText: {
    marginTop: 3,
    color: "#9aa4b8",
    fontSize: 12,
    lineHeight: 17
  },
  diagnosticEventEmpty: {
    color: "#9aa4b8",
    fontSize: 12,
    lineHeight: 17
  },
  diagnosticChecks: {
    gap: 7
  },
  diagnosticCheck: {
    minHeight: 42,
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 7,
    backgroundColor: "#1c1f2b"
  },
  diagnosticCheckPass: {
    borderColor: "rgba(34, 197, 94, 0.32)"
  },
  diagnosticCheckWarn: {
    borderColor: "rgba(245, 158, 11, 0.38)"
  },
  diagnosticCheckFail: {
    borderColor: "rgba(239, 68, 68, 0.42)"
  },
  diagnosticCheckLabel: {
    color: "#f8fafc",
    fontSize: 11,
    fontWeight: "900",
    textTransform: "uppercase"
  },
  diagnosticCheckText: {
    marginTop: 3,
    color: "#9aa4b8",
    fontSize: 12,
    lineHeight: 17
  },
  destinationRow: {
    gap: 8,
    paddingRight: 4
  },
  destinationChip: {
    minWidth: 142,
    minHeight: 58,
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#6b7590",
    borderRadius: 8,
    paddingHorizontal: 12,
    backgroundColor: "#242838"
  },
  destinationChipActive: {
    borderColor: "#2dd4bf",
    backgroundColor: "rgba(45, 212, 191, 0.14)"
  },
  destinationName: {
    color: "#f8fafc",
    fontSize: 13,
    fontWeight: "900"
  },
  destinationMeta: {
    marginTop: 4,
    color: "#9aa4b8",
    fontSize: 11,
    fontWeight: "800",
    fontVariant: ["tabular-nums"]
  },
  qualityChip: {
    minWidth: 156,
    minHeight: 64,
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#6b7590",
    borderRadius: 8,
    paddingHorizontal: 12,
    backgroundColor: "#242838"
  },
  qualityChipActive: {
    borderColor: "#2dd4bf",
    backgroundColor: "#0f2927"
  },
  qualityText: {
    color: "#f8fafc",
    fontWeight: "900"
  },
  qualityMeta: {
    marginTop: 4,
    color: "#9aa4b8",
    fontSize: 12,
    fontVariant: ["tabular-nums"]
  },
  qualityNumericInput: {
    minHeight: QUALITY_EDITOR_MIN_TOUCH_SIZE,
    minWidth: QUALITY_EDITOR_MIN_TOUCH_SIZE,
    fontVariant: ["tabular-nums"]
  },
  qualityEditor: {
    gap: 8,
    marginTop: 4,
    borderTopWidth: 1,
    borderTopColor: "#2b3042",
    paddingTop: 12
  },
  qualityEditorHeader: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8
  },
  qualityEditorTitle: {
    fontVariant: ["tabular-nums"],
    color: "#f8fafc",
    fontSize: 13,
    fontWeight: "900"
  },
  qualityModeBadge: {
    fontVariant: ["tabular-nums"],
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 4,
    color: "#9aa4b8",
    backgroundColor: "#242838",
    fontSize: 10,
    fontWeight: "900"
  },
  qualityModeBadgeActive: {
    borderColor: "#2dd4bf",
    color: "#99f6e4",
    backgroundColor: "#0f2927"
  },
  qualityOptionRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8
  },
  qualityOption: {
    minWidth: 92,
    minHeight: 46,
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#6b7590",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    backgroundColor: "#242838"
  },
  qualityOptionActive: {
    borderColor: "#2dd4bf",
    backgroundColor: "#0f2927"
  },
  qualityOptionText: {
    color: "#f8fafc",
    fontSize: 12,
    fontWeight: "900",
    textAlign: "center",
    fontVariant: ["tabular-nums"]
  },
  qualityOptionTextActive: {
    color: "#ccfbf1"
  },
  qualityOptionMeta: {
    marginTop: 2,
    color: "#9aa4b8",
    fontSize: 10,
    fontWeight: "700",
    fontVariant: ["tabular-nums"]
  },
  qualitySummaryRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8
  },
  qualitySummaryMetric: {
    minWidth: 140,
    minHeight: 48,
    flex: 1,
    justifyContent: "center",
    borderTopWidth: 1,
    borderTopColor: "#2b3042",
    paddingTop: 7
  },
  qualitySummaryLabel: {
    color: "#9aa4b8",
    fontSize: 9,
    fontWeight: "900"
  },
  qualitySummaryValue: {
    marginTop: 2,
    color: "#f8fafc",
    fontSize: 12,
    fontWeight: "900",
    fontVariant: ["tabular-nums"]
  },
  qualitySummaryStatus: {
    marginTop: 2,
    color: "#9aa4b8",
    fontSize: 9,
    fontWeight: "900"
  },
  qualitySummaryStatusMatched: {
    color: "#5eead4"
  },
  qualitySummaryStatusMismatch: {
    color: "#fda4af"
  },
  qualitySummaryStatusUnverified: {
    color: "#fbbf24"
  },
  encoderCompatibility: {
    gap: 4,
    marginTop: 4,
    borderTopWidth: 1,
    borderTopColor: "#2b3042",
    paddingTop: 10
  },
  encoderCompatibilitySupported: {
    borderTopColor: "#2dd4bf"
  },
  encoderCompatibilityFailed: {
    borderTopColor: "#ef4444"
  },
  encoderCompatibilityHeader: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8
  },
  encoderCompatibilityTitle: {
    color: "#f8fafc",
    fontSize: 12,
    fontWeight: "900"
  },
  encoderCompatibilityStatus: {
    color: "#fbbf24",
    fontSize: 10,
    fontWeight: "900"
  },
  encoderCompatibilityStatusSupported: {
    color: "#5eead4"
  },
  encoderCompatibilityStatusFailed: {
    color: "#fda4af"
  },
  encoderCompatibilityMessage: {
    color: "#f8fafc",
    fontSize: 11,
    lineHeight: 16
  },
  encoderCompatibilityBackend: {
    color: "#9aa4b8",
    fontSize: 10,
    lineHeight: 14
  },
  platformQualityRecommendation: {
    gap: 7,
    marginTop: 4,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    paddingVertical: 10
  },
  platformQualityRecommendationMatched: {
    borderColor: "rgba(34, 197, 94, 0.42)"
  },
  platformQualityRecommendationAdjust: {
    borderColor: "rgba(245, 158, 11, 0.48)"
  },
  platformQualityContent: {
    gap: 7
  },
  platformQualityHeader: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8
  },
  platformQualityTitle: {
    color: "#f8fafc",
    fontSize: 13,
    fontWeight: "900"
  },
  platformQualityStatus: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 4,
    fontSize: 10,
    fontWeight: "900"
  },
  platformQualityStatusMatched: {
    borderColor: "#22c55e",
    color: "#bbf7d0"
  },
  platformQualityStatusAdjust: {
    borderColor: "#f59e0b",
    color: "#fde68a"
  },
  platformQualityTarget: {
    color: "#f8fafc",
    fontSize: 12,
    fontWeight: "900",
    lineHeight: 17,
    fontVariant: ["tabular-nums"]
  },
  platformQualityUpload: {
    color: "#f8fafc",
    fontSize: 11,
    fontWeight: "800",
    fontVariant: ["tabular-nums"]
  },
  platformQualitySource: {
    color: "#9aa4b8",
    fontSize: 11,
    fontWeight: "700"
  },
  platformQualitySummary: {
    color: "#9aa4b8",
    fontSize: 12,
    lineHeight: 17
  },
  platformQualityChange: {
    color: "#fde68a",
    fontSize: 11,
    lineHeight: 16
  }
});
