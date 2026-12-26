/// <reference types="vite/client" />
import { ChatPronunciationControls, ChatAuthorMuteButton } from "./ChatPronunciationControls";
import { isAuthorMuted } from "../domain/chatPronunciation";
import { StudioBackupPanel } from "./StudioBackupPanel";
import { StudioTemplatesPanel } from "./StudioTemplatesPanel";
import type { StudioBackupPanelBinding } from "../native/useStudioBackupController";
import type { StreamTemplatesBinding } from "../native/useStreamTemplates";
import type { OnboardingScreenBinding, OnboardingWizardModalProps } from "../domain/onboarding";
import { OnboardingBanner, OnboardingSetupPanel } from "./OnboardingBanner";
import { ChatOverlayVisual } from "./ChatOverlayVisual";
import { ChatOverlayEffectsPanel } from "./ChatOverlayEffectsPanel";
import { rgbaFromHex, selectChatOverlayTargetSource, type ChatOverlayEffectsBinding } from "../domain/chatOverlay";
import { LocalTestRecordingPanel } from "./LocalTestRecordingPanel";
import type { LocalTestRecordingPanelBinding } from "../native/useLocalTestRecordingController";
import { LiveQuickControlBar } from "./LiveQuickControlBar";
import { StreamMarkersPanel } from "./StreamMarkersPanel";
import { AvatarExpressionShortcutsPanel } from "./AvatarExpressionShortcutsPanel";
import type { AvatarExpressionControls } from "../native/useAvatarExpressionOverride";
import { SoundboardPanel } from "./SoundboardPanel";
import type { SoundboardPanelBinding } from "../native/useSoundboardController";
import type { DeviceQualityDiagnosisState } from "../domain/deviceQualityDiagnosis";
import type { LiveBitrateProps } from "../domain/qualitySettingsEditor";
import {
  ChevronDown,
  Activity,
  ArrowDown,
  ArrowUp,
  Clapperboard,
  Copy,
  Download,
  Eye,
  EyeOff,
  Headphones,
  KeyRound,
  Layers,
  Lock,
  Megaphone,
  MessageCircle,
  Mic,
  MonitorSmartphone,
  Pin,
  Play,
  Plus,
  Radio,
  RotateCcw,
  SlidersHorizontal,
  ShieldCheck,
  Square,
  Unlock,
  Volume2,
  Wand2,
  Wifi
} from "lucide-react";
import { flushSync } from "react-dom";
import { LayeredRigDiagnosticsList, RigPresets, rigPresetPose, type RigPreset } from "./LayeredRigControls";
import type { LayeredRigPreviewAsset } from "../app/webLayeredRigPreviewAsset";
import type { LayeredRigWebGlPreviewProps } from "./LayeredRigWebGlPreview";
import { useCallback, lazy, Suspense, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { SingleImageLayeredRigDiagnostics } from "../app/webSingleImageLayeredRigImporter";
import { refineStillImageAutoRigAnchors } from "../app/stillImageAutoRigFallback";
import { useCaptionLanguageEditor } from "../app/useCaptionLanguageEditor";
import { createStillImageMeshPreviewPose } from "../app/webStillImageMeshPreview";
import type { AvatarExpression, AvatarRuntimeState } from "../domain/avatar";
import { createAvatarIllustrationRigTuningSummary } from "../domain/avatarIllustrationRigQuality";
import {
  normalizeMutedWordsInput,
  pinLatestChatMessage,
  selectRichChatOverlayMessages,
  type ChatReaderSettings,
  type ChatReaderState
} from "../domain/chatReader";
import type { FaceTrackingRuntimeState } from "../domain/faceTracking";
import { createDiagnosticRedactionSecrets } from "../domain/diagnosticSecrets";
import type { LiveCaptionSettings, LiveCaptionState } from "../domain/liveCaption";
import { getPlatformChatConnectionStatus, type PlatformChatSettings } from "../domain/platformChat";
import type { PlatformChatAuthSession, PlatformChatConnectionState } from "../domain/platformChatConnection";
import type {
  PlatformChatOAuthCredentialStore,
  PlatformChatOAuthFlow,
  PlatformChatOAuthSettings,
  TwitchDeviceCodeOAuthFlow
} from "../domain/platformChatOAuth";
import type { YouTubeBroadcastTransitionStatus } from "../domain/platformPublishing";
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
  applyMicEffectPreset,
  broadcastMixerChannels,
  micEffectPresets,
  type BroadcastMixerChannelId,
  type MicEffectPresetId,
  type StudioProfile
} from "../domain/profiles";
import type { ReadinessReport } from "../domain/readiness";
import {
  addSource,
  analyzeAvatarIllustrationAlphaMask,
  activateTimedTextSource,
  applyQuickTextOverlayDeckCue,
  applyTextOverlayPresetStyle,
  createAvatarIllustrationLandmarkAnalysisFromPixelFeatures,
  createAvatarIllustrationLandmarkAnalysisFromDetector,
  createQuickTextOverlayDeck,
  createSource,
  createTextOverlayPresetSource,
  placeLiveCaptionPreset,
  createTextOverlayRuntimeStatus,
  defaultQuickTextOverlayDeckInput,
  defaultAvatarIllustrationRig,
  defaultAvatarMotion,
  applyQuickTextOverlayPreset,
  quickTextOverlayDurationPresets,
  quickTextOverlayPresetActions,
  quickTextOverlayPresetGroups,
  manualTextOverlayPresets,
  queueTimedTextOverlay,
  privacyShieldSceneId,
  reorderSource,
  setLocked,
  setVisibility,
  selectAvatarIllustrationLandmarkAnalysis,
  hideTextOverlays,
  showPersistentTextOverlay,
  showTimedTextOverlay,
  toRenderGraph,
  updateQuickTextOverlayDeckInput,
  updateSource,
  updateTransform,
  type AvatarIllustrationDetectorFace,
  type CaptionOverlayCue,
  type SceneDocument,
  type AvatarIllustrationRig,
  type RenderNode,
  type SceneSource,
  type SceneTemplateId,
  type SceneTransitionKind,
  type SceneTransitionPreview,
  type SceneTransitionSettings,
  type QuickTextOverlayPresetAction,
  type QuickTextOverlayPresetId,
  type ManualTextOverlayPresetId,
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
  serializeStreamDiagnosticReport,
  type StreamDiagnostics
} from "../domain/streamDiagnostics";
import {
  localizeDiagnosticCheck,
  localizeDiagnosticSummary,
  localizeDisplayStatusMessage,
  localizeQualityAdvisor,
  localizeQualityIncidentSummary,
  localizeStreamStartPreflight,
  qualityAdvisorActionLabel,
  redactDisplayText
} from "../domain/japaneseDisplayMessages";
import { createStreamAnnouncementPreview } from "../domain/streamAnnouncement";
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
  serializeSupportBundle
} from "../domain/supportBundle";
import { LiveSetupScreen } from "./LiveSetupScreen";
import { StillImageAvatarPreview } from "./StillImageAvatarPreview";
import { LayeredRigAnchorEditor, type LayeredRigAnchorEditorProps } from "./LayeredRigAnchorEditor";
import { sameRigTarget, canApplyLayeredRigImport, applyLayeredRigImport, runLayeredRigImport, type LayeredRigImportRequest } from "./layeredRigImportGuard";
import type { LayeredRigPackageFile } from "../domain/layeredRigPackageWriter";
import { PanelTitle } from "./ui";
import type { WebAvatarAutoRigInput, WebAvatarAutoRigRequest } from "./webAvatarAutoRig";

interface StudioScreenProps extends LiveBitrateProps {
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
  qualityAutomationDecision: StreamQualityAutomationDecision;
  operationStatus: StreamOperationStatus | null;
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
  avatarRuntime: AvatarRuntimeState;
  faceTrackingRuntime: FaceTrackingRuntimeState;
  onSceneChange(scene: SceneDocument | ((current: SceneDocument) => SceneDocument)): void;
  onAvatarAutoRig(target: Omit<WebAvatarAutoRigRequest, "ticket">, analyze: () => Promise<WebAvatarAutoRigInput>): void;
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
  onClearStreamKey(): void;
  onPrivacyShieldActivate(): void | Promise<void>;
  onClearStreamSessionSummaries(): void;
  onRecordStreamValidationRun(run: StreamValidationRun): void;
  onClearStreamValidationRuns(): void;
}

const chatSpeechStopTextJa: Record<string, string> = {
  "Stopping readout...": "読み上げを停止しています...",
  "Stop not confirmed. Audio may still be playing. Waiting for the speech engine.": "停止を確認できません。音声が再生中の可能性があります。音声エンジンの応答を待っています。",
  "Readout stop not confirmed": "読み上げ停止を確認できません",
  "Speech engine responded.": "音声エンジンが応答しました。"
};
const localizeChatSpeechStopText = (text: string): string => chatSpeechStopTextJa[text] ?? text;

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

const expressionLabels: Record<AvatarExpression, string> = {
  neutral: "通常",
  happy: "喜び",
  angry: "怒り",
  surprised: "驚き"
};

const micPresetLabels: Record<string, string> = {
  clean: "素の声",
  broadcast: "配信向け",
  bright: "明るめ",
  robot: "ロボット",
  deep: "低音",
  cute: "かわいい",
  room: "ルーム"
};

const broadcastMixerChannelLabels: Record<string, string> = {
  mic: "マイク",
  appAudio: "アプリ音声",
  chatReadout: "コメント読み上げ"
};

const faceTrackingStatusLabels: Record<string, string> = {
  disabled: "停止中",
  tracking: "追跡中",
  lost: "見失い"
};

const liveCaptionStatusLabels: Record<string, string> = {
  idle: "待機中",
  listening: "認識中",
  unsupported: "非対応",
  error: "エラー"
};

const streamStatusLabels: Record<string, string> = {
  idle: "待機中",
  preparing: "準備中",
  live: "配信中",
  reconnecting: "再接続中",
  stopping: "停止処理中",
  failed: "失敗"
};

const sourceKinds: SourceKind[] = ["pngtuber", "live2d", "vrm", "layered-rig", "chat", "text", "image", "solid"];

type RigControl = Pick<LayeredRigWebGlPreviewProps, "poseOverride" | "onStatus">;
type LayeredRigSessionAsset = LayeredRigPreviewAsset & {
  generation: number;
  packageId: string;
  previewUri?: string;
  zip: Uint8Array<ArrayBuffer>;
  files: LayeredRigPackageFile[];
  diagnostics?: SingleImageLayeredRigDiagnostics;
};
type AnchorSession = Pick<LayeredRigAnchorEditorProps, "preview" | "automaticAnchors" | "value" | "issues"> & {
  request: LayeredRigImportRequest;
  file: File;
  open: boolean;
};
type LayeredRigImportKind = "psd" | "image" | "zip";
type LayeredRigImportState = { sourceKey: string; kind: LayeredRigImportKind } & (
  | { pending: true; request: LayeredRigImportRequest }
  | { notice: string }
  | { error: string; previewUri?: string; diagnostics?: SingleImageLayeredRigDiagnostics }
);

export function clearLayeredRigImportStatus(status: LayeredRigImportState | undefined, sourceKey: string) {
  return status?.sourceKey === sourceKey ? undefined : status;
}

const LayeredRigStill = ({ previewUri }: { previewUri: string }) => (
  <img className="layered-rig-stage-image" src={previewUri} alt="レイヤーリグのプレビュー" />
);
const FailedRig = ({ previewUri, onStatus }: LayeredRigWebGlPreviewProps) => {
  useEffect(() => onStatus?.("failed"), [onStatus]);
  return <LayeredRigStill previewUri={previewUri} />;
};
// Static rendering needs the dialog synchronously. Clients fetch it on first use.
function WizardLoadFailure({ onClose, retry }: { onClose: () => void; retry: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <div className="onboarding-wizard-backdrop">
      <dialog ref={dialog} className="onboarding-wizard" role="dialog" aria-modal="true"
        aria-labelledby="wizard-load-error" onCancel={event => { event.preventDefault(); onClose(); }}>
        <h2 id="wizard-load-error">セットアップを読み込めませんでした</h2>
        <p>接続を確認して、もう一度お試しください。</p>
        <footer className="onboarding-footer">
          <button type="button" onClick={onClose}>閉じる</button>
          <button type="button" className="onboarding-primary" onClick={retry}>再試行</button>
        </footer>
      </dialog>
    </div>
  );
}

// Each opening and retry needs its own lazy cache, outside the suspending subtree.
function createWizard() {
  return lazy<React.ComponentType<OnboardingWizardModalProps & { retry: () => void }>>(() => import("./OnboardingWizardModal")
    .then(module => ({ default: module.OnboardingWizardModal }))
    .catch(() => ({ default: WizardLoadFailure })));
}

function BrowserWizard(props: OnboardingWizardModalProps) {
  const [Wizard, setWizard] = useState(createWizard);
  return (
    <Suspense fallback={<div className="onboarding-wizard-backdrop" role="status">読み込み中…</div>}>
      <Wizard {...props} retry={() => setWizard(createWizard)} />
    </Suspense>
  );
}

const OnboardingWizardModal = import.meta.env.SSR
  ? (await import("./OnboardingWizardModal")).OnboardingWizardModal
  : BrowserWizard;

const LayeredRigWebGlPreview = lazy(() =>
  import("./LayeredRigWebGlPreview").catch(() => ({ default: FailedRig })));

const layeredRigSourceKey = (sceneId: string, sourceId: string) => JSON.stringify([sceneId, sourceId]);
export const layeredRigPackageKey = ({ packageId, packageHash }: { packageId: string; packageHash: string }) =>
  JSON.stringify([packageId, packageHash]);

const rigInstanceKey = (sourceKey: string, ref: { packageId: string; packageHash: string }) =>
  JSON.stringify([sourceKey, layeredRigPackageKey(ref)]);

const downloadLayeredRigZip = ({ packageId, zip }: LayeredRigSessionAsset) => {
  const anchor = document.createElement("a");
  const url = URL.createObjectURL(new Blob([zip], { type: "application/zip" }));
  try {
    anchor.href = url;
    anchor.download = `${packageId}.zip`;
    document.body.appendChild(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    // Let the browser start the download even if Studio unmounts in the meantime.
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
};
const textSourceModes: Array<{ mode: TextSourceMode; label: string }> = [
  { mode: "label", label: "ラベル" },
  { mode: "subtitle", label: "字幕" },
  { mode: "ticker", label: "ティッカー" },
  { mode: "caption", label: "キャプション" }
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

const downloadStreamDiagnosticReport = (
  diagnostics: StreamDiagnostics,
  publicLaunchChecklist: PublicLaunchChecklist,
  secrets: string[] = []
) => {
  const generatedAt = new Date();
  const report = serializeStreamDiagnosticReport(createStreamDiagnosticReport(diagnostics, generatedAt, publicLaunchChecklist), { secrets });
  const blob = new Blob([report], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");

  anchor.href = url;
  anchor.download = `mobile-live-caster-diagnostics-${generatedAt.toISOString().replace(/[:.]/g, "-")}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
};

const downloadSupportBundle = ({
  scene,
  profile,
  readiness,
  preflight,
  diagnostics,
  secrets
}: {
  scene: SceneDocument;
  profile: StudioProfile;
  readiness: ReadinessReport;
  preflight: StreamStartPreflightReport;
  diagnostics: StreamDiagnostics;
  secrets: string[];
}) => {
  const generatedAt = new Date();
  const bundle = serializeSupportBundle(
    createSupportBundle({
      scene,
      profile,
      readiness,
      preflight,
      diagnostics,
      now: generatedAt
    }),
    { secrets }
  );
  const blob = new Blob([bundle], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");

  anchor.href = url;
  anchor.download = `mobile-live-caster-support-${generatedAt.toISOString().replace(/[:.]/g, "-")}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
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

const sessionMetricLabel = (diagnostics: StreamDiagnostics): string =>
  diagnostics.session.lastSummary
    ? `${diagnostics.session.lastSummary.outcome} / ${Math.round(diagnostics.session.lastSummary.durationSeconds)}s / ${diagnostics.session.lastSummary.eventCount} events${diagnostics.session.lastSummary.nativeRuntime ? ` / native ${diagnostics.session.lastSummary.nativeRuntime.status}` : ""}`
    : "完了した配信セッションなし";

const nativeOverlayProofMetricLabel = ({
  appliedCount,
  skippedCount,
  skippedKinds
}: {
  appliedCount: number;
  skippedCount: number;
  skippedKinds?: string[];
}): string =>
  `overlays applied ${appliedCount} skipped ${skippedCount}${skippedKinds && skippedKinds.length > 0 ? ` kinds ${skippedKinds.join("/")}` : ""}`;

const liveRenderGraphMetricLabel = ({
  liveRenderGraphReloadCount,
  liveRenderGraphRejectedUpdateCount
}: {
  liveRenderGraphReloadCount?: number;
  liveRenderGraphRejectedUpdateCount?: number;
}): string => `live reloads ${liveRenderGraphReloadCount ?? 0} rejected ${liveRenderGraphRejectedUpdateCount ?? 0}`;

const encoderOutputMetricLabel = (diagnostics: StreamDiagnostics): string => {
  const probe = diagnostics.nativeRuntime?.encoderProbe;
  if (!probe) {
    return "稼働中の証跡なし";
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

const sessionNativeRuntimeLabel = (summary: StreamSessionSummary): string =>
  summary.nativeRuntime
    ? `${summary.nativeRuntime.status} / ${summary.nativeRuntime.platform} / ${summary.nativeRuntime.publisherState || "-"} / queue ${summary.nativeRuntime.queuedItems}/${summary.nativeRuntime.cacheSize} / ${nativeOverlayProofMetricLabel({
        appliedCount: summary.nativeRuntime.compositionAppliedCount,
        skippedCount: summary.nativeRuntime.compositionSkippedCount,
        skippedKinds: summary.nativeRuntime.compositionSkippedKinds
      })} / ${liveRenderGraphMetricLabel(summary.nativeRuntime)} / ${live2dPoseMetricLabel(summary.nativeRuntime)} / vrm ${summary.nativeRuntime.vrmActivePoseCount}/${summary.nativeRuntime.vrmSourceCount} active payloads ${summary.nativeRuntime.vrmPosePayloadCount} renderer ${summary.nativeRuntime.vrmRendererStatus} ${summary.nativeRuntime.vrmRenderedSourceCount}/${summary.nativeRuntime.vrmSourceCount} models ${summary.nativeRuntime.vrmModelLoadedCount} bones ${summary.nativeRuntime.vrmHumanoidBoneCount} expressions ${vrmRenderabilityMetricLabel(summary.nativeRuntime)} pose ${summary.nativeRuntime.vrmPoseBoneAppliedCount}/${summary.nativeRuntime.vrmPoseBoneCount} bones ${summary.nativeRuntime.vrmPoseExpressionAppliedCount}/${summary.nativeRuntime.vrmPoseExpressionCount} expressions / ${vrmRenderTelemetryMetricLabel(summary.nativeRuntime)} / drops ${summary.nativeRuntime.droppedVideoFrames} video ${summary.nativeRuntime.droppedAudioFrames} audio / continuity ${summary.nativeRuntime.continuityStatus} incidents ${summary.nativeRuntime.videoStallCount} video ${summary.nativeRuntime.audioStallCount} audio max ${summary.nativeRuntime.maxVideoStallDurationMs}ms/${summary.nativeRuntime.maxAudioStallDurationMs}ms / A/V ${summary.nativeRuntime.avSyncStatus} ${summary.nativeRuntime.avSyncSkewMs}ms max ${summary.nativeRuntime.avSyncMaxAbsSkewMs}ms incidents ${summary.nativeRuntime.avSyncIncidentCount} critical ${summary.nativeRuntime.avSyncCriticalIncidentCount}`
    : "ネイティブ実行時の証跡は保存されていません。";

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
  const route = audioProcessing.monitorOutputName || audioProcessing.monitorRoute || "Unknown";
  const latency = audioProcessing.monitorEstimatedLatencyMs > 0 ? ` / ${audioProcessing.monitorEstimatedLatencyMs}ms` : "";
  return ` / monitor ${monitorStatus} ${audioProcessing.monitorWrittenFrames}/${audioProcessing.monitorDroppedFrames} ${route}${latency}`;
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
    ? `${diagnostics.nativeRuntime.platform} / ${diagnostics.nativeRuntime.publisher.state || diagnostics.nativeRuntime.runtimeStatus} / ${diagnostics.nativeRuntime.composition.status} / ${nativeOverlayProofMetricLabel({
        appliedCount: diagnostics.nativeRuntime.composition.appliedCount,
        skippedCount: diagnostics.nativeRuntime.composition.skippedCount,
        skippedKinds: diagnostics.nativeRuntime.composition.skippedKinds
      })} / ${liveRenderGraphMetricLabel(diagnostics.nativeRuntime.composition)} / ${formatNativeSceneTransitionMetric(diagnostics.nativeRuntime.composition)} / assets ${diagnostics.nativeRuntime.composition.stillImageAssetLoadedCount ?? 0}/${diagnostics.nativeRuntime.composition.stillImageAssetCount ?? 0} decoded ${diagnostics.nativeRuntime.composition.stillImageAssetDecodedCount ?? 0} decoded pixels ${diagnostics.nativeRuntime.composition.stillImageAssetDecodedPixelCount ?? 0} composited ${diagnostics.nativeRuntime.composition.stillImageAssetCompositedCount ?? 0} composited pixels ${diagnostics.nativeRuntime.composition.stillImageAssetCompositedPixelCount ?? 0} / app-group ${diagnostics.nativeRuntime.composition.stillImageAssetAppGroupLoadedCount ?? 0}/${diagnostics.nativeRuntime.composition.stillImageAssetAppGroupCount ?? 0} loaded ${diagnostics.nativeRuntime.composition.stillImageAssetAppGroupDecodedCount ?? 0} decoded pixels ${diagnostics.nativeRuntime.composition.stillImageAssetAppGroupDecodedPixelCount ?? 0} ${diagnostics.nativeRuntime.composition.stillImageAssetAppGroupCompositedCount ?? 0} composited pixels ${diagnostics.nativeRuntime.composition.stillImageAssetAppGroupCompositedPixelCount ?? 0} / ${live2dPoseMetricLabel(diagnostics.nativeRuntime.composition)} / vrm ${diagnostics.nativeRuntime.composition.vrmActivePoseCount ?? 0}/${diagnostics.nativeRuntime.composition.vrmSourceCount ?? 0} active payloads ${diagnostics.nativeRuntime.composition.vrmPosePayloadCount ?? 0} renderer ${diagnostics.nativeRuntime.composition.vrmRendererStatus ?? ((diagnostics.nativeRuntime.composition.vrmSourceCount ?? 0) > 0 ? "unavailable" : "not-required")} ${diagnostics.nativeRuntime.composition.vrmRenderedSourceCount ?? 0}/${diagnostics.nativeRuntime.composition.vrmSourceCount ?? 0} models ${diagnostics.nativeRuntime.composition.vrmModelLoadedCount ?? 0} bones ${diagnostics.nativeRuntime.composition.vrmHumanoidBoneCount ?? 0} expressions ${diagnostics.nativeRuntime.composition.vrmExpressionCount ?? 0} ${vrmRenderabilityMetricLabel(diagnostics.nativeRuntime.composition)} pose ${(diagnostics.nativeRuntime.composition.vrmPoseBoneAppliedCount ?? 0)}/${diagnostics.nativeRuntime.composition.vrmPoseBoneCount ?? 0} bones ${(diagnostics.nativeRuntime.composition.vrmPoseExpressionAppliedCount ?? 0)}/${diagnostics.nativeRuntime.composition.vrmPoseExpressionCount ?? 0} expressions / ${vrmRenderTelemetryMetricLabel(diagnostics.nativeRuntime.composition)}${diagnostics.nativeRuntime.audioProcessing?.micEffectsEnabled ? ` / mic fx ${diagnostics.nativeRuntime.audioProcessing.micEffectsPresetId} ${diagnostics.nativeRuntime.audioProcessing.micEffectsProcessedFrames}` : ""}${nativeRuntimeBitrateMetricLabel(diagnostics)}${nativeRuntimeMonitorMetricLabel(diagnostics)}${nativeRuntimeContinuityMetricLabel(diagnostics)}${nativeRuntimeAvSyncMetricLabel(diagnostics)}${diagnostics.nativeRuntime.stale ? " / stale" : ""}${diagnostics.nativeRuntime.publisher.congested ? " / congested" : ""}`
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

const qualityIncidentSummaryTone = (diagnostics: StreamDiagnostics): "pass" | "warn" | "fail" => {
  if (diagnostics.qualityIncidents.incidents.some((incident) => incident.severity === "fail")) {
    return "fail";
  }
  return diagnostics.qualityIncidents.incidents.length > 0 ? "warn" : "pass";
};

const qualityAdvisorTone = (diagnostics: StreamDiagnostics): "pass" | "warn" | "fail" =>
  diagnostics.qualityAdvisor.severity === "fail" ? "fail" : diagnostics.qualityAdvisor.severity === "warn" ? "warn" : "pass";

const qualityAdvisorTargetLabel = (diagnostics: StreamDiagnostics): string =>
  diagnostics.qualityAdvisor.suggestedTarget
    ? `${diagnostics.qualityAdvisor.suggestedTarget.profileName} / ${diagnostics.qualityAdvisor.suggestedTarget.videoBitrateKbps} kbps / ${diagnostics.qualityAdvisor.suggestedTarget.fps}fps`
    : "現在の目標";

const qualityAutomationTone = (decision: StreamQualityAutomationDecision): "pass" | "warn" | "fail" =>
  decision.command === "none" ? "pass" : decision.severity === "fail" ? "fail" : "warn";

const sessionSummaryTone = (summary: StreamSessionSummary): "pass" | "warn" | "fail" =>
  summary.outcome === "clean" ? "pass" : summary.outcome;

const sessionHistoryTone = (diagnostics: StreamDiagnostics): "pass" | "warn" | "fail" =>
  diagnostics.session.historySummary.stability === "baseline"
    ? "pass"
    : diagnostics.session.historySummary.stability === "unstable"
      ? "fail"
      : "warn";

const validationTone = (diagnostics: StreamDiagnostics): "pass" | "warn" | "fail" =>
  diagnostics.validation.status === "ready" ? "pass" : diagnostics.validation.status === "blocked" ? "fail" : "warn";

const validationItemTone = (
  status: StreamDiagnostics["validation"]["items"][number]["status"] | StreamValidationFeatureStatus
): "pass" | "warn" | "fail" =>
  status === "fail" ? "fail" : status === "pass" ? "pass" : "warn";

export const StudioScreen = ({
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
  qualityAutomationDecision,
  operationStatus,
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
  avatarRuntime,
  faceTrackingRuntime,
  onSceneChange,
  onAvatarAutoRig,
  onSceneSwitch,
  onSceneCreate,
  onSceneDuplicate,
  onSceneTransitionChange,
  liveVideoBitrate, liveBitrateError, onLiveVideoBitrateApply,
  deviceQualityDiagnosis,
  onDeviceQualityDiagnosisRun,
  onDeviceQualityDiagnosisUndo,
  onProfileChange,
  onSelectSource,
  onMicLevelChange,
  onExpressionChange,
  onFaceTrackingCalibrate,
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
  onRecordStreamValidationRun,
  onClearStreamValidationRuns
}: StudioScreenProps) => {
  const selectedSource = scene.sources.find((source) => source.id === selectedSourceId) ?? scene.sources[0];
  const isLive = snapshot.state.status === "live" || snapshot.state.status === "reconnecting";
  const privacyShieldActive =
    (scene.id === privacyShieldSceneId || scene.name.trim().toLowerCase() === "privacy shield") &&
    scene.sources.every((source) => !source.visible || source.kind === "solid" || source.kind === "text") &&
    broadcastMixerChannels.every(({ id }) => profile.broadcastMixer[id].muted) &&
    profile.soundboard.bgm.muted && profile.soundboard.se.muted &&
    !profile.micEffects.monitorEnabled;
  const isBusy = snapshot.state.status === "preparing" || snapshot.state.status === "stopping";
  const canStop = isLive || snapshot.state.status === "failed";
  const operationBusy = operationStatus?.kind === "pending";
  const canInterruptReconnect = operationStatus?.kind === "pending" && operationStatus.action === "reconnect";
  const platformApiBusy = Boolean(platformApiOperationLabel);
  const setupLocked = isLive || isBusy || operationBusy || platformApiBusy;
  const sceneSwitchLocked = isBusy || operationBusy || platformApiBusy;
  const [layeredRigAssets, setLayeredRigAssets] = useState(() => new Map<string, LayeredRigSessionAsset>());
  const [layeredRigImport, setLayeredRigImport] = useState<LayeredRigImportState>();
  const layeredRigImportRef = useRef<AbortController | null>(null);
  const layeredRigImageInputRef = useRef<HTMLInputElement>(null);
  const [editor, setEditor] = useState<AnchorSession>();
  const cancelButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const url = editor?.preview.url;
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [editor?.preview.url]);
  const zipInput = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const [preset, setPreset] = useState<{ key: string; value: RigPreset }>();
  const [renderState, setRenderState] = useState<{ key: string; status: "loading" | "ready" | "failed" }>();
  const latestRigContext = useRef({ scene, setupLocked, selectedSourceId: selectedSource.id });
  const committing = useRef(false);
  useLayoutEffect(() => {
    latestRigContext.current = { scene, setupLocked, selectedSourceId: selectedSource.id };
    if (committing.current) return;
    if (editor && (scene.id !== editor.request.sceneId || !sameRigTarget(selectedSource, editor.request))) {
      setEditor(undefined);
      if (layeredRigImport?.kind === "image") setLayeredRigImport(undefined);
    }
    if (layeredRigImport && layeredRigImport.kind !== "psd" && "pending" in layeredRigImport &&
        !canApplyLayeredRigImport(latestRigContext.current, layeredRigImport.request)) {
      layeredRigImportRef.current?.abort();
      layeredRigImportRef.current = null;
      const { sourceKey, request } = layeredRigImport;
      setLayeredRigImport(layeredRigImport.kind === "zip" && scene.id === request.sceneId && selectedSource.id === request.sourceId
        ? { kind: "zip", sourceKey, notice: "ZIP の読み込みを中止しました" }
        : undefined);
    }
  }, [scene, setupLocked, selectedSource, layeredRigImport, editor]);
  useLayoutEffect(() => () => {
    layeredRigImportRef.current?.abort();
    layeredRigImportRef.current = null;
  }, []);
  useEffect(() => {
    setLayeredRigAssets((assets) => {
      if (assets.size === 0) return assets;
      const referencedKeys = new Set<string>();
      for (const { id, sources } of scenes) {
        for (const source of sources) {
          if (source.kind === "layered-rig") {
            referencedKeys.add(layeredRigPackageKey(source));
            referencedKeys.add(rigInstanceKey(layeredRigSourceKey(id, source.id), source));
          }
        }
      }
      const retained = new Map([...assets].filter(([key]) => referencedKeys.has(key)));
      return retained.size === assets.size ? assets : retained;
    });
  }, [scenes]);
  const rigImportStatusId = useId();
  const selectedRigKey = layeredRigSourceKey(scene.id, selectedSource.id);
  const instanceKey = selectedSource.kind === "layered-rig" ? rigInstanceKey(selectedRigKey, selectedSource) : "";
  const ownRigAsset = layeredRigAssets.get(instanceKey);
  const selectedRigAsset = ownRigAsset ?? (selectedSource.kind === "layered-rig"
    ? layeredRigAssets.get(layeredRigPackageKey(selectedSource))
    : undefined);
  const renderKey = selectedSource.visible && selectedRigAsset ? JSON.stringify([instanceKey, selectedRigAsset.generation]) : "";
  const onRigStatus = useCallback<NonNullable<RigControl["onStatus"]>>(status => {
    setRenderState({ key: renderKey, status });
  }, [renderKey]);
  const rigStatus = renderKey && renderState?.key === renderKey ? renderState.status : "loading";
  const presetReason = setupLocked ? "配信中または操作中は確認できません。"
    : selectedSource.locked ? "ソースのロックを解除してください。"
    : !selectedRigAsset ? "プレビューを表示するには ZIP を読み込んでください。"
    : !selectedSource.visible ? "ソースを表示すると確認できます。"
    : !selectedRigAsset.previewUri || rigStatus === "failed" ? "WebGL2 を利用できないため、表情・姿勢を確認できません。"
    : rigStatus === "loading" ? "WebGL2 を準備中…" : undefined;
  const currentPreset = !presetReason && preset?.key === renderKey ? preset.value : "normal";
  useLayoutEffect(() => {
    if (presetReason || preset?.key !== renderKey) setPreset(undefined);
    if (!renderKey) setRenderState(undefined);
  }, [renderKey, presetReason, preset]);
  const selectedRigFailure = layeredRigImport?.sourceKey === selectedRigKey && "error" in layeredRigImport
    ? layeredRigImport
    : undefined;
  const rigPendingKind = layeredRigImport && "pending" in layeredRigImport ? layeredRigImport.kind : undefined;
  const rigImportPending = rigPendingKind !== undefined;
  const selectedRigPending = rigImportPending && layeredRigImport?.sourceKey === selectedRigKey;
  const chatTarget = selectChatOverlayTargetSource(scene, selectedSourceId);
  const chatOverlayMessages = selectRichChatOverlayMessages(chatReader);
  const [textOverlayClock, setTextOverlayClock] = useState(() => Date.now());
  const [quickSubtitleText, setQuickSubtitleText] = useState("");
  const [quickTextPresetId, setQuickTextPresetId] = useState<ManualTextOverlayPresetId>("subtitle");
  const [quickTextDurationMs, setQuickTextDurationMs] = useState(() => quickTextOverlayDurationPresets[1]?.durationMs ?? 5000);
  const [quickTextPresetAction, setQuickTextPresetAction] = useState<QuickTextOverlayPresetAction>("show");
  const [streamAnnouncementPromptVisible, setStreamAnnouncementPromptVisible] = useState(false);
  const [streamAnnouncementShareStatus, setStreamAnnouncementShareStatus] = useState("");
  const quickSubtitleLocked = isBusy || operationBusy || platformApiBusy;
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
  useEffect(() => {
    if (!hasActiveTextOverlayClockSources) {
      setTextOverlayClock(Date.now());
      return undefined;
    }
    const timer = window.setInterval(() => setTextOverlayClock(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [hasActiveTextOverlayClockSources]);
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
      audioLevelSamples,
      sessionSummaryPending: streamSessionSummaryPending,
      sessionMicExpected: streamSessionMicExpected
    }
  );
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
    faceTracking: diagnostics.faceTracking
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
  const streamAnnouncementPreview = createStreamAnnouncementPreview({
    profile,
    twitchLogin: platformChatOAuthCredentials.twitch?.twitchLogin ?? platformChatAuth.twitchLogin,
    secrets: diagnosticSecrets
  });
  const canGoLive = publicLaunchChecklist.canStart;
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
      setStreamAnnouncementShareStatus("配信告知のプレビューが空です。");
      return;
    }

    const message = streamAnnouncementPreview.text;
    try {
      if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
        await navigator.share({ text: message });
        setStreamAnnouncementShareStatus("配信告知を共有しました。");
      } else if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(message);
        setStreamAnnouncementShareStatus("配信告知をクリップボードにコピーしました。");
      } else {
        setStreamAnnouncementShareStatus("共有を利用できません。プレビューを手動でコピーしてください。");
      }
      setStreamAnnouncementPromptVisible(false);
    } catch (error) {
      const errorName = error instanceof DOMException ? error.name : "";
      setStreamAnnouncementShareStatus(errorName === "AbortError" ? "共有をキャンセルしました。" : "配信告知の共有に失敗しました。");
    }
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

  useLayoutEffect(() => {
    if (rigPendingKind === "image" && editor) cancelButton.current?.focus();
  }, [rigPendingKind, editor]);

  const startLayeredRigImport = (kind: LayeredRigImportKind, retry = false) => {
    if (setupLocked || selectedSource.kind !== "layered-rig" || selectedSource.locked || layeredRigImportRef.current) return null;
    const ticket = new AbortController();
    if (!retry) setEditor(undefined);
    layeredRigImportRef.current = ticket;
    const sourceKey = selectedRigKey;
    const request: LayeredRigImportRequest = {
      requireSelection: kind !== "psd",
      zipNotice: kind === "zip",
      sceneId: scene.id,
      sourceId: selectedSource.id,
      packageId: selectedSource.packageId,
      packageHash: selectedSource.packageHash
    };
    setLayeredRigImport({ sourceKey, kind, pending: true, request });
    return {
      sourceKey,
      signal: ticket.signal,
      request,
      isCurrent: () => layeredRigImportRef.current === ticket,
      context: () => latestRigContext.current,
      finish: () => {
        if (layeredRigImportRef.current !== ticket) return;
        layeredRigImportRef.current = null;
        setLayeredRigImport((status) => status && "pending" in status && status.request === request ? undefined : status);
      }
    };
  };

  const applyLayeredRigAsset = (
    request: LayeredRigImportRequest, packageHash: string, candidate: Omit<LayeredRigSessionAsset, "generation">
  ) => {
    const { packageId } = candidate;
    const ref = { packageId, packageHash };
    const ticket = layeredRigImportRef.current;
    if (!ticket || !canApplyLayeredRigImport(latestRigContext.current, request)) return;
    // Resolve queued scene edits before publishing any bytes, including same-hash replacements.
    committing.current = true;
    try {
      flushSync(() => onSceneChange(current => applyLayeredRigImport(current, request, ref)));
    } finally {
      committing.current = false;
    }
    if (layeredRigImportRef.current !== ticket ||
        !canApplyLayeredRigImport(latestRigContext.current, { ...request, ...ref })) return;
    const sourceKey = layeredRigSourceKey(request.sceneId, request.sourceId);
    // Duplicated scenes can reuse the package. Only its original source owns the measurements and input ZIP.
    const asset = { ...candidate, generation: ++generation.current };
    setLayeredRigAssets(assets => {
      const next = new Map(assets);
      const key = layeredRigPackageKey(ref);
      if (!next.has(key)) next.set(key, { ...asset, diagnostics: undefined });
      return next.set(rigInstanceKey(sourceKey, ref), asset);
    });
    if (request.zipNotice) {
      setLayeredRigImport({ kind: "zip", sourceKey, notice: "v1 パッケージを検証して適用しました" });
    }
    return { ...request, ...ref };
  };

  const importSelectedLayeredRig = async (file: File, kind: "psd" | "zip" = "psd") => {
    const job = startLayeredRigImport(kind);
    if (!job) return;
    let importer: typeof import("../app/webLayeredRigPsdImporter") | undefined;
    let zipImporter: typeof import("../app/webLayeredRigZipImporter") | undefined;
    await runLayeredRigImport({
      ...job,
      produce: async () => {
        if (kind === "zip") {
          job.signal.throwIfAborted();
          zipImporter = await import("../app/webLayeredRigZipImporter");
          job.signal.throwIfAborted();
          const { packageHash, ...asset } = await zipImporter.importLayeredRigZipFile(file, job.signal);
          return { packageHash, asset };
        }
        importer = await import("../app/webLayeredRigPsdImporter");
        const { packageId, packageHash, files, preview, model, summary } = await importer.importLayeredRigPsdFile(file);
        const zip = await importer.createLayeredRigPackageZip(files);
        return { packageHash, asset: { packageId, zip, files, model, summary, previewUri: importer.layeredRigPreviewDataUrl(preview) } };
      },
      settle: ({ packageHash, asset }, fresh) => {
        if (fresh) applyLayeredRigAsset(job.request, packageHash, asset);
      },
      fail: (error) => {
        const message = kind === "zip"
          ? zipImporter?.getLayeredRigZipImportErrorMessage(error) ?? "ZIP の読み込み機能を開けません。再読み込みしてお試しください。"
          : importer?.getLayeredRigPsdImportErrorMessage(error) ?? "PSDの取り込みに失敗しました。もう一度お試しください。";
        setLayeredRigImport({ sourceKey: job.sourceKey, kind, error: message });
      }
    });
    job.finish();
  };

  const generateSelectedLayeredRig = async (file: File, retry?: AnchorSession) => {
    const job = startLayeredRigImport("image", !!retry);
    if (!job) return;
    const reportFailure = (error: string, detail?: { previewUri?: string; diagnostics?: SingleImageLayeredRigDiagnostics }) =>
      setLayeredRigImport({ ...detail, sourceKey: job.sourceKey, kind: "image", error });
    await runLayeredRigImport({
      ...job,
      produce: async () => {
        const importer = await import("../app/webSingleImageLayeredRigImporter");
        job.signal.throwIfAborted();
        return importer.importSingleImageLayeredRigFile(file, {
          includeAnchorEditorData: true,
          manualAnchors: retry && { ...retry.value },
          signal: job.signal,
          detectLandmarks: detectBrowserAvatarLandmarkAnalysis
        });
      },
      settle: (result, fresh) => {
        if (!fresh) return;
        const { diagnostics, sourcePreview, previewUri } = result;
        const { anchorEditor, ...measurements } = diagnostics;
        let request = job.request;
        if (!result.ok) {
          reportFailure(result.message, { previewUri, diagnostics: measurements });
        } else {
          const { packageId, packageHash, zip, files, model, summary } = result;
          const applied = applyLayeredRigAsset(request, packageHash,
            { packageId, zip, files, previewUri, diagnostics: measurements, model, summary });
          if (!applied) return;
          request = applied;
        }
        const issues = anchorEditor?.issues;
        if (retry) {
          setEditor({ ...retry, request, issues });
        } else if (sourcePreview) {
          const { blob, width, height } = sourcePreview;
          const automaticAnchors = Object.fromEntries(Object.entries(anchorEditor?.detectedAnchors ?? {})
            .map(([key, diagnostic]) => [key, diagnostic.point]));
          setEditor({ file, request, automaticAnchors, value: {}, issues,
            open: !result.ok && result.reasonCodes.some(code => code === "E_LANDMARKS_UNSUPPORTED" || code === "E_PART_EVIDENCE"),
            preview: { width, height, url: URL.createObjectURL(blob) } });
        }
      },
      fail: () => reportFailure("一枚絵からの生成に失敗しました。もう一度お試しください。")
    });
    job.finish();
  };

  const cancelLayeredRigImport = () => {
    layeredRigImportRef.current?.abort();
    layeredRigImportRef.current = null;
    setEditor(undefined);
    const isZip = rigPendingKind === "zip";
    const input = isZip ? zipInput.current : layeredRigImageInputRef.current;
    flushSync(() => setLayeredRigImport(isZip
      ? { kind: "zip", sourceKey: selectedRigKey, notice: "ZIP の読み込みを中止しました" }
      : undefined));
    if (input?.isConnected && document.activeElement === document.body) input.focus();
  };

  const clearSelectedLayeredRig = () => {
    setEditor(undefined);
    onSceneChange(updateSource(scene, selectedSource.id, (source) => source.kind === "layered-rig"
      ? { ...source, packageId: "", packageHash: "" }
      : source));
    setLayeredRigImport((status) => clearLayeredRigImportStatus(status, selectedRigKey));
  };

  const addTextOverlayPreset = (presetId: TextOverlayPresetId) => {
    if (setupLocked) {
      return;
    }
    const source = placeLiveCaptionPreset(scene, createTextOverlayPresetSource(presetId), profile.quality);
    onSceneChange(addSource(scene, source));
    onSelectSource(source.id);
  };

  const updateSelectedTransform = (key: keyof SceneSource["transform"], value: number) => {
    onSceneChange(updateTransform(scene, selectedSource.id, { [key]: value }));
  };

  const updateSelectedName = (name: string) => {
    onSceneChange(updateSource(scene, selectedSource.id, (source) => ({ ...source, name })));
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

  const autoRigSelectedAvatar = () => {
    if (setupLocked || selectedSource.kind !== "pngtuber" || selectedSource.locked) {
      return;
    }
    const uri = selectedSource.imageUri;
    onAvatarAutoRig({
      sceneId: scene.id,
      sourceId: selectedSource.id,
      uri,
      expectedRig: selectedSource.illustrationRig
    }, () => resolveBrowserAvatarRigInferenceInput(uri));
  };

  return (
    <main className="studio-shell">
      <header className="top-bar">
        <div className="brand-block">
          <div className="app-mark" aria-hidden="true">
            ML
          </div>
          <div>
            <h1>MobileLiveCaster</h1>
            <p>OBSモード</p>
          </div>
        </div>
        <div className="status-strip" aria-label="配信状況">
          <StatusPill label={streamStatusLabels[snapshot.state.status] ?? snapshot.state.status} tone={isLive ? "live" : snapshot.state.status === "failed" ? "bad" : "idle"} />
          <Metric icon={<Wifi size={16} />} label={`${snapshot.health.bitrateKbps} kbps`} />
          <Metric icon={<Activity size={16} />} label={`${snapshot.health.fps} fps`} />
          <Metric icon={<Radio size={16} />} label={`ドロップ ${snapshot.health.droppedFrames}`} />
          {snapshot.health.reconnectAttempts > 0 ? (
            <Metric icon={<RotateCcw size={16} />} label={`再試行 ${snapshot.health.reconnectAttempts}`} />
          ) : null}
        </div>
      </header>

      {onboarding?.presentation.bannerVisible && (
        <OnboardingBanner mode={onboarding.presentation.bannerMode}
          onStart={onboarding.onOpen} onDismiss={onboarding.onDismissBanner} />
      )}
      <section className="studio-grid">
        <aside className="left-rail" aria-label="シーンとソース">
          <PanelTitle icon={<Clapperboard size={18} />} title="シーン" />
          <div className="scene-list">
            {scenes.map((candidate) => (
              <button
                key={candidate.id}
                className={`scene-row ${candidate.id === activeSceneId ? "selected" : ""}`}
                type="button"
                disabled={sceneSwitchLocked && candidate.id !== activeSceneId}
                onClick={() => onSceneSwitch(candidate.id)}
              >
                <span className="scene-name">{candidate.name}</span>
                <span className="scene-meta">ソース {candidate.sources.length}</span>
              </button>
            ))}
          </div>
          <div className="button-grid scene-tool-grid">
            <button className="tool-button" type="button" disabled={setupLocked} onClick={onSceneDuplicate}>
              <Copy size={16} />
              <span>複製</span>
            </button>
            <button className="tool-button" type="button" disabled={setupLocked} onClick={() => onSceneCreate("starting-soon")}>
              <Plus size={16} />
              <span>開始待機</span>
            </button>
            <button className="tool-button" type="button" disabled={setupLocked} onClick={() => onSceneCreate("break")}>
              <Plus size={16} />
              <span>休憩</span>
            </button>
          </div>
          <div className="scene-transition-control">
            <div className="scene-transition-header">
              <span>切り替え</span>
              <span>{sceneTransitionSettings.kind === "cut" ? "即時" : `${sceneTransitionSettings.durationMs}ms`}</span>
            </div>
            <div className="scene-transition-buttons" role="group" aria-label="シーン切り替えの種類">
              {sceneTransitionKinds.map((item) => (
                <button
                  key={item.kind}
                  className={`segmented-button ${sceneTransitionSettings.kind === item.kind ? "active" : ""}`}
                  type="button"
                  disabled={setupLocked}
                  onClick={() => onSceneTransitionChange({ kind: item.kind })}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <label className="scene-duration-control">
              <span>所要時間</span>
              <input
                type="range"
                min={0}
                max={2000}
                step={50}
                disabled={setupLocked || sceneTransitionSettings.kind === "cut"}
                value={sceneTransitionSettings.durationMs}
                onChange={(event) => onSceneTransitionChange({ durationMs: Number(event.target.value) })}
              />
            </label>
          </div>

          <PanelTitle icon={<Layers size={18} />} title="ソース" />
          <div className="source-list">
            {[...scene.sources].reverse().map((source) => (
              <div key={source.id} className="source-list-item">
                <button
                  className={`source-row ${source.id === selectedSource.id ? "selected" : ""}`}
                  type="button"
                  onClick={() => onSelectSource(source.id)}
                >
                  <span className="source-kind">{sourceLabels[source.kind]}</span>
                  <span className="source-name">{source.name}</span>
                </button>
                <div className="source-actions">
                  <button
                    className="icon-button"
                    type="button"
                    aria-label={`${source.name}を${source.visible ? "非表示" : "表示"}`}
                    disabled={setupLocked}
                    onClick={() => onSceneChange(setVisibility(scene, source.id, !source.visible))}
                  >
                    {source.visible ? <Eye size={16} /> : <EyeOff size={16} />}
                  </button>
                  <button
                    className="icon-button"
                    type="button"
                    aria-label={`${source.name}のロックを${source.locked ? "解除" : "有効化"}`}
                    disabled={setupLocked}
                    onClick={() => onSceneChange(setLocked(scene, source.id, !source.locked))}
                  >
                    {source.locked ? <Lock size={16} /> : <Unlock size={16} />}
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="button-grid">
            {textOverlayPresets.map((preset) => (
              <button
                key={preset.presetId}
                className="tool-button"
                type="button"
                disabled={setupLocked}
                onClick={() => addTextOverlayPreset(preset.presetId)}
              >
                <Plus size={16} />
                <span>{preset.label}</span>
              </button>
            ))}
            {sourceKinds.map((kind) => (
              <button key={kind} className="tool-button" type="button" disabled={setupLocked} onClick={() => addNewSource(kind)}>
                <Plus size={16} />
                <span>{sourceLabels[kind]}</span>
              </button>
            ))}
          </div>

          <div className="source-tools">
            <button
              className="icon-button"
              type="button"
              aria-label="ソースを前面へ"
              disabled={setupLocked}
              onClick={() => onSceneChange(reorderSource(scene, selectedSource.id, 1))}
            >
              <ArrowUp size={18} />
            </button>
            <button
              className="icon-button"
              type="button"
              aria-label="ソースを背面へ"
              disabled={setupLocked}
              onClick={() => onSceneChange(reorderSource(scene, selectedSource.id, -1))}
            >
              <ArrowDown size={18} />
            </button>
            <button
              className="icon-button"
              type="button"
              aria-label={selectedSource.visible ? "ソースを非表示" : "ソースを表示"}
              disabled={setupLocked}
              onClick={() => onSceneChange(setVisibility(scene, selectedSource.id, !selectedSource.visible))}
            >
              {selectedSource.visible ? <Eye size={18} /> : <EyeOff size={18} />}
            </button>
            <button
              className="icon-button"
              type="button"
              aria-label={selectedSource.locked ? "ソースのロックを解除" : "ソースをロック"}
              disabled={setupLocked}
              onClick={() => onSceneChange(setLocked(scene, selectedSource.id, !selectedSource.locked))}
            >
              {selectedSource.locked ? <Lock size={18} /> : <Unlock size={18} />}
            </button>
          </div>
        </aside>

        <section className="program-column" aria-label="プログラムプレビュー">
          <ProgramPreview
            scene={programScene}
            rigControl={{ poseOverride: rigPresetPose(currentPreset), onStatus: onRigStatus }}
            layeredRigAssets={layeredRigAssets}
            quality={profile.quality}
            selectedSourceId={selectedSource.id}
            chatMessages={chatOverlayMessages}
            captions={liveCaptionCues}
            captionsEnabled={liveCaption.settings.enabled}
            nowMs={textOverlayClock}
            transitionPreview={sceneTransitionPreview}
            onSelectSource={onSelectSource}
          />
          <div className="transport-bar">
            <button
              className="primary-action"
              type="button"
              disabled={!canGoLive}
              aria-describedby="go-live-readiness public-launch-readiness"
              onClick={onStart}
            >
              <Play size={18} />
              <span>配信開始</span>
            </button>
            <button className="danger-action" type="button" disabled={(operationBusy && !canInterruptReconnect) || isBusy || !canStop} onClick={onStop}>
              <Square size={18} />
              <span>配信停止</span>
            </button>
            <button
              className={`danger-action emergency-action${privacyShieldActive ? " active" : ""}`}
              type="button"
              aria-pressed={privacyShieldActive}
              onClick={onPrivacyShieldActivate}
            >
              <ShieldCheck size={18} />
              <span>プライバシー保護</span>
            </button>
            <button className="secondary-action" type="button" disabled={operationBusy || !isLive} onClick={onReconnect}>
              <RotateCcw size={18} />
              <span>再接続</span>
            </button>
            <button
              className={`secondary-action${streamAnnouncementPromptVisible ? " announcement-action-highlight" : ""}`}
              type="button"
              disabled={!isLive || !streamAnnouncementPreview.text}
              onClick={shareStreamAnnouncement}
            >
              <Megaphone size={18} />
              <span>配信告知を共有</span>
            </button>
            <div className="transport-readout">
              <span>{formatElapsed(snapshot.health.elapsedSeconds)}</span>
              <span>{redactDisplayText(snapshot.health.message)}</span>
            </div>
          </div>
          <LiveQuickControlBar
            scenes={scenes} activeSceneId={activeSceneId} sceneSwitchLocked={sceneSwitchLocked}
            profile={profile} onProfileChange={onProfileChange} setupLocked={setupLocked}
            soundboard={soundboard} streamStatus={snapshot.state.status}
            onPrivacyShieldActivate={onPrivacyShieldActivate}
            onSceneSwitch={onSceneSwitch} modalOpen={onboarding?.presentation.wizardOpen}
          />
          <StreamMarkersPanel status={snapshot.state.status} startedAt={snapshot.state.startedAt}
            elapsedSeconds={snapshot.health.elapsedSeconds} modalOpen={onboarding?.presentation.wizardOpen} />
          {expressionShortcuts && (
            <AvatarExpressionShortcutsPanel controls={expressionShortcuts} modalOpen={onboarding?.presentation.wizardOpen} />
          )}
          {streamAnnouncementPromptVisible ? (
            <div className="stream-announcement-prompt" role="status">
              <div>
                <strong>配信告知の準備ができました</strong>
                <p>{streamAnnouncementPreview.text}</p>
                {streamAnnouncementPreview.sensitiveValueRemoved ? (
                  <span className="stream-announcement-warning">機密情報を自動伏字済み</span>
                ) : null}
                {streamAnnouncementPreview.truncated ? (
                  <span className="stream-announcement-warning">Discord文字数上限に合わせて短縮済み</span>
                ) : null}
              </div>
              <div className="stream-announcement-actions">
                <button className="primary-action compact-action" type="button" onClick={shareStreamAnnouncement}>
                  <Megaphone size={16} />
                  <span>配信告知を共有</span>
                </button>
                <button className="secondary-action compact-action" type="button" onClick={() => setStreamAnnouncementPromptVisible(false)}>
                  閉じる
                </button>
              </div>
            </div>
          ) : null}
          {streamAnnouncementShareStatus ? (
            <div className="stream-announcement-status" role="status">
              {streamAnnouncementShareStatus}
            </div>
          ) : null}
          {streamAnnouncementAutoPostStatus ? (
            <div className="stream-announcement-status" role="status">
              {streamAnnouncementAutoPostStatus}
            </div>
          ) : null}
          <div className="quick-subtitle-bar">
            <label className="quick-subtitle-field">
              <span>クイック字幕</span>
              <input
                value={quickSubtitleText}
                disabled={quickSubtitleLocked}
                maxLength={220}
                placeholder="配信に表示する字幕・テキスト"
                onChange={(event) => setQuickSubtitleText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    showQuickSubtitle();
                  }
                }}
              />
            </label>
            <label className="quick-subtitle-field quick-text-style-field">
              <span>スタイル</span>
              <select
                value={quickTextPresetId}
                disabled={quickSubtitleLocked}
                onChange={(event) => setQuickTextPresetId(event.target.value as ManualTextOverlayPresetId)}
              >
                {manualTextOverlayPresets.map((preset) => (
                  <option key={preset.presetId} value={preset.presetId}>
                    {textOverlayPresets.find((item) => item.presetId === preset.presetId)?.label ?? preset.label}
                  </option>
                ))}
              </select>
            </label>
            <fieldset className="quick-text-duration-field">
              <legend>表示時間</legend>
              <div className="quick-text-duration-buttons">
                {quickTextOverlayDurationPresets.map((preset) => (
                  <button
                    key={preset.id}
                    className={`quick-text-duration-button${quickTextDurationMs === preset.durationMs ? " active" : ""}`}
                    type="button"
                    disabled={quickSubtitleLocked}
                    aria-pressed={quickTextDurationMs === preset.durationMs}
                    onClick={() => setQuickTextDurationMs(preset.durationMs)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </fieldset>
            <fieldset className="quick-text-duration-field">
              <legend>プリセット動作</legend>
              <div className="quick-text-duration-buttons quick-text-action-buttons">
                {quickTextOverlayPresetActions.map((option) => (
                  <button
                    key={option.action}
                    className={`quick-text-duration-button${quickTextPresetAction === option.action ? " active" : ""}`}
                    type="button"
                    disabled={quickSubtitleLocked}
                    aria-pressed={quickTextPresetAction === option.action}
                    onClick={() => setQuickTextPresetAction(option.action)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </fieldset>
            <div className="quick-subtitle-actions">
              <button className="secondary-action" type="button" disabled={!canShowQuickSubtitle} onClick={showQuickSubtitle}>
                <MessageCircle size={18} />
                <span>字幕を表示</span>
              </button>
              <button className="secondary-action" type="button" disabled={!canQueueQuickSubtitle} onClick={queueQuickSubtitle}>
                <Plus size={18} />
                <span>次に予約</span>
              </button>
              <button className="secondary-action" type="button" disabled={!canPinQuickText} onClick={pinQuickText}>
                <Pin size={18} />
                <span>固定表示</span>
              </button>
              <button className="secondary-action" type="button" disabled={!canHideManualTextOverlay} onClick={hideManualTextOverlay}>
                <EyeOff size={18} />
                <span>字幕を隠す</span>
              </button>
            </div>
            <TextOverlayStatusStrip status={textOverlayRuntimeStatus} />
            <label className="quick-text-deck-field">
              <span>字幕デッキ</span>
              <textarea
                value={quickTextDeckInput}
                disabled={quickSubtitleLocked}
                rows={4}
                placeholder={"[subtitle] こんにちは\n[notice] 少しお待ちください"}
                onChange={(event) => updateQuickTextDeckInput(event.target.value)}
              />
            </label>
            {quickTextDeck.length > 0 ? (
              <div className="quick-text-deck-row" aria-label="カスタム字幕デッキ">
                <span className="quick-text-preset-group-label">カスタムデッキ</span>
                <div className="quick-text-preset-buttons">
                  {quickTextDeck.map((cue) => (
                    <button
                      key={cue.id}
                      className="quick-text-preset-button"
                      type="button"
                      disabled={!canUseQuickTextDeck}
                      onClick={() => showQuickTextDeckCue(cue.id)}
                    >
                      {cue.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            <div className="quick-text-preset-row" aria-label="クイック字幕プリセット">
              {quickTextOverlayPresetGroups.map((group) => (
                <div key={group.category} className="quick-text-preset-group">
                  <span className="quick-text-preset-group-label">{group.label}</span>
                  <div className="quick-text-preset-buttons">
                    {group.presets.map((preset) => (
                      <button
                        key={preset.id}
                        className="quick-text-preset-button"
                        type="button"
                        disabled={quickSubtitleLocked}
                        onClick={() => showQuickTextPreset(preset.id)}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
          {operationStatus ? (
            <div className={`operation-banner ${operationStatus.kind}`} role={operationStatus.kind === "error" ? "alert" : "status"}>
              {localizeDisplayStatusMessage(operationStatus.message)}
            </div>
          ) : null}
          <StartPreflightBanner report={localizeStreamStartPreflight(startPreflight)} />
          <PublicLaunchChecklistPanel checklist={publicLaunchChecklist} />
        </section>

        <aside className="right-rail" aria-label="インスペクターと設定">
          <section className="control-panel">
            <PanelTitle icon={<SlidersHorizontal size={18} />} title="配置・調整" />
            <label className="field">
              <span>名前</span>
              <input value={selectedSource.name} disabled={setupLocked} onChange={(event) => updateSelectedName(event.target.value)} />
            </label>
            {selectedSource.kind === "pngtuber" || selectedSource.kind === "image" ? (
              <label className="field">
                <span>{selectedSource.kind === "pngtuber" ? "静止画URI" : "画像URI"}</span>
                <input
                  value={selectedSource.kind === "pngtuber" ? selectedSource.imageUri : selectedSource.uri}
                  disabled={setupLocked}
                  placeholder="content://、file://、または絶対パス"
                  onChange={(event) =>
                    onSceneChange(
                      updateSource(scene, selectedSource.id, (source) =>
                        source.kind === "pngtuber"
                          ? { ...source, imageUri: event.target.value }
                          : source.kind === "image"
                            ? { ...source, uri: event.target.value }
                            : source
                      )
                    )
                  }
                />
              </label>
            ) : null}
            {selectedSource.kind === "live2d" ? (
              <>
                <label className="field">
                  <span>モデルID</span>
                  <input
                    value={selectedSource.modelId}
                    disabled={setupLocked}
                    onChange={(event) =>
                      onSceneChange(
                        updateSource(scene, selectedSource.id, (source) =>
                          source.kind === "live2d" ? { ...source, modelId: event.target.value } : source
                        )
                      )
                    }
                  />
                </label>
                <label className="field">
                  <span>Model3 JSON URI</span>
                  <input
                    value={selectedSource.modelJsonUri}
                    disabled={setupLocked}
                    placeholder="file:// または .model3.json への絶対パス"
                    onChange={(event) =>
                      onSceneChange(
                        updateSource(scene, selectedSource.id, (source) =>
                          source.kind === "live2d" ? { ...source, modelJsonUri: event.target.value } : source
                        )
                      )
                    }
                  />
                </label>
              </>
            ) : null}
            {selectedSource.kind === "vrm" ? (
              <>
                <label className="field">
                  <span>モデルID</span>
                  <input
                    value={selectedSource.modelId}
                    disabled={setupLocked}
                    onChange={(event) =>
                      onSceneChange(
                        updateSource(scene, selectedSource.id, (source) =>
                          source.kind === "vrm" ? { ...source, modelId: event.target.value } : source
                        )
                      )
                    }
                  />
                </label>
                <label className="field">
                  <span>VRM URI</span>
                  <input
                    value={selectedSource.modelUri}
                    disabled={setupLocked}
                    placeholder="file:// または .vrm/.glb への絶対パス"
                    onChange={(event) =>
                      onSceneChange(
                        updateSource(scene, selectedSource.id, (source) =>
                          source.kind === "vrm" ? { ...source, modelUri: event.target.value } : source
                        )
                      )
                    }
                  />
                </label>
              </>
            ) : null}
            {selectedSource.kind === "layered-rig" ? (
              <div className="layered-rig-inspector" key={selectedRigKey}>
                {selectedSource.packageId ? <>
                  <p className="layered-rig-package">
                    <bdi title={selectedSource.packageId} aria-label={selectedSource.packageId}>
                      {selectedSource.packageId.length > 16
                        ? `${selectedSource.packageId.slice(0, 12)}…${selectedSource.packageId.slice(-4)}`
                        : selectedSource.packageId}
                    </bdi>
                    <span>適用中</span>
                  </p>
                  <RigPresets value={currentPreset} reason={presetReason}
                    onChange={value => setPreset({ key: renderKey, value })} />
                  {selectedRigAsset && <LayeredRigDiagnosticsList key={renderKey}
                    summary={selectedRigAsset.summary} diagnostics={ownRigAsset?.diagnostics} />}
                </> : null}
                <label className="field">
                  <span>PSDから取り込む</span>
                  <input
                    type="file"
                    accept=".psd,image/vnd.adobe.photoshop"
                    disabled={setupLocked || selectedSource.locked || rigImportPending}
                    aria-invalid={selectedRigFailure?.kind === "psd" ? true : undefined}
                    aria-describedby={selectedRigFailure?.kind === "psd" ? rigImportStatusId : undefined}
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0];
                      event.currentTarget.value = "";
                      if (file) void importSelectedLayeredRig(file);
                    }}
                  />
                </label>
                <label className="field">
                  <span>一枚絵から自動生成 (PNG/WebP/JPEG)</span>
                  <input
                    ref={layeredRigImageInputRef}
                    type="file"
                    accept=".png,.webp,.jpg,.jpeg,image/png,image/webp,image/jpeg"
                    disabled={setupLocked || selectedSource.locked || rigImportPending}
                    aria-invalid={selectedRigFailure?.kind === "image" ? true : undefined}
                    aria-describedby={`${rigImportStatusId}-hint${selectedRigFailure?.kind === "image" ? " " + rigImportStatusId : ""}`}
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0];
                      event.currentTarget.value = "";
                      if (file) void generateSelectedLayeredRig(file);
                    }}
                  />
                </label>
                <p id={`${rigImportStatusId}-hint`} className="layered-rig-hint">
                  正面向き・1人の立ち絵向けです。背景は透過か単色にしてください。画像はこの端末内で処理します。
                </p>
                {editor && scene.id === editor.request.sceneId && selectedSource.id === editor.request.sourceId && <>
                  <button type="button" className="tool-button rig-anchor-toggle" aria-expanded={editor.open}
                    aria-controls={rigImportStatusId + "-anchors"} disabled={setupLocked || selectedSource.locked || rigImportPending}
                    onClick={() => setEditor({ ...editor, open: !editor.open })}>アンカー位置を調整<ChevronDown size={16} aria-hidden="true" /></button>
                  <div id={rigImportStatusId + "-anchors"} hidden={!editor.open}>
                    {editor.open && <LayeredRigAnchorEditor key={editor.preview.url}
                      preview={editor.preview} automaticAnchors={editor.automaticAnchors}
                      value={editor.value} issues={editor.issues}
                      pending={rigImportPending} locked={setupLocked || selectedSource.locked}
                      onChange={value => setEditor({ ...editor, value, issues: undefined })}
                      onRegenerate={() => void generateSelectedLayeredRig(editor.file, editor)} />}
                  </div>
                </>}
                <label className="field" aria-busy={selectedRigPending && rigPendingKind === "zip"}>
                  <span>v1 パッケージ ZIP を読み込んで検証</span>
                  <input ref={zipInput} type="file" accept=".zip,application/zip"
                    disabled={setupLocked || selectedSource.locked || rigImportPending}
                    aria-invalid={selectedRigFailure?.kind === "zip" ? true : undefined}
                    aria-describedby={selectedRigFailure?.kind === "zip" ? rigImportStatusId : undefined}
                    onChange={event => {
                      const file = event.currentTarget.files?.[0];
                      event.currentTarget.value = "";
                      if (file) void importSelectedLayeredRig(file, "zip");
                    }} />
                </label>
                <div id={rigImportStatusId} className="layered-rig-status" role="status">
                  {selectedRigPending && rigPendingKind === "zip" ? "ZIP を検証中…" : null}
                  {layeredRigImport?.sourceKey === selectedRigKey && "notice" in layeredRigImport && layeredRigImport.notice}
                  {selectedRigPending && rigPendingKind === "psd" ? "PSDを取り込み中…" : null}
                  {rigPendingKind === "image"
                    ? selectedRigPending ? "一枚絵から生成中…" : "別のソースで一枚絵から生成中…"
                    : null}
                  {selectedRigFailure ? <span className="layered-rig-error">{selectedRigFailure.error}</span> : null}
                  {selectedRigFailure && selectedSource.packageId ? <div>{selectedRigAsset ? "適用中のパッケージを引き続き表示しています。" : "現在のパッケージは変更していません。"}</div> : null}
                  {layeredRigImport?.sourceKey !== selectedRigKey && !rigImportPending && ownRigAsset?.diagnostics
                    ? "一枚絵から生成したパッケージを適用中です。"
                    : null}
                </div>
                {rigPendingKind === "image" || (selectedRigPending && rigPendingKind === "zip") ? (
                  <button className="tool-button" type="button" ref={cancelButton} onClick={cancelLayeredRigImport}>
                    キャンセル
                  </button>
                ) : null}
                {selectedRigFailure?.previewUri ? (
                  <figure className="layered-rig-rejected">
                    <img src={selectedRigFailure.previewUri} alt="解析に使った画像" />
                    <figcaption>解析に使った画像（適用していません）</figcaption>
                  </figure>
                ) : null}
                {selectedRigFailure?.diagnostics ? (
                  <section>
                    <strong>今回の解析結果（未適用）</strong>
                    <LayeredRigDiagnosticsList diagnostics={selectedRigFailure.diagnostics} />
                  </section>
                ) : null}
                {selectedSource.packageId ? (
                  <>
                    {selectedRigAsset ? (
                      <button className="tool-button" type="button" onClick={() => downloadLayeredRigZip(selectedRigAsset)}>
                        <Download size={16} aria-hidden="true" />
                        <span>v1 パッケージ ZIP を保存</span>
                      </button>
                    ) : null}
                    <Slider
                      label="呼吸の振幅"
                      value={selectedSource.breathingAmplitude}
                      disabled={setupLocked || selectedSource.locked}
                      onChange={(breathingAmplitude) => {
                        setPreset(undefined);
                        onSceneChange(updateSource(scene, selectedSource.id, (source) =>
                          source.kind === "layered-rig" ? { ...source, breathingAmplitude } : source));
                      }}
                    />
                    <button
                      className="tool-button"
                      type="button"
                      disabled={setupLocked || selectedSource.locked || selectedRigPending}
                      onClick={clearSelectedLayeredRig}
                    >
                      パッケージ解除
                    </button>
                  </>
                ) : null}
              </div>
            ) : null}
            {selectedSource.kind === "text" ? (
              <>
                <label className="field">
                  <span>プリセットスタイル</span>
                  <select
                    value=""
                    disabled={setupLocked}
                    onChange={(event) => {
                      const presetId = event.target.value as TextOverlayPresetId;
                      if (!presetId) {
                        return;
                      }
                      onSceneChange(
                        updateSource(scene, selectedSource.id, (source) =>
                          source.kind === "text"
                            ? placeLiveCaptionPreset(scene, applyTextOverlayPresetStyle(source, presetId), profile.quality)
                            : source
                        )
                      );
                      event.currentTarget.value = "";
                    }}
                  >
                    <option value="">プリセットを適用...</option>
                    {textOverlayPresets.map((preset) => (
                      <option key={preset.presetId} value={preset.presetId}>
                        {preset.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>
                    {selectedSource.timerMode !== "none"
                      ? "タイマー接頭辞"
                      : selectedSource.contentSource === "runtime-caption"
                        ? "代替テキスト"
                        : "テキスト"}
                  </span>
                  <textarea
                    value={selectedSource.text}
                    disabled={setupLocked}
                    rows={selectedSource.mode === "subtitle" || selectedSource.mode === "caption" ? 3 : 2}
                    onChange={(event) =>
                      onSceneChange(
                        updateSource(scene, selectedSource.id, (source) =>
                          source.kind === "text" ? { ...source, text: event.target.value } : source
                        )
                      )
                    }
                  />
                </label>
                <fieldset className="quick-text-duration-field">
                  <legend>タイマー</legend>
                  <div className="quick-text-duration-buttons quick-text-action-buttons">
                    {textSourceTimerModes.map((mode) => (
                      <button
                        key={mode.timerMode}
                        className={`quick-text-duration-button${selectedSource.timerMode === mode.timerMode ? " active" : ""}`}
                        type="button"
                        disabled={setupLocked || selectedSource.contentSource !== "manual"}
                        aria-pressed={selectedSource.timerMode === mode.timerMode}
                        onClick={() =>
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
                      >
                        {mode.label}
                      </button>
                    ))}
                  </div>
                </fieldset>
                {selectedSource.timerMode === "countdown" ? (
                  <>
                    <label className="field">
                      <span>目標時刻</span>
                      <input
                        type="datetime-local"
                        value={formatDateTimeLocalInputValue(selectedSource.countdownTargetMs)}
                        disabled={setupLocked}
                        onChange={(event) =>
                          onSceneChange(
                            updateSource(scene, selectedSource.id, (source) =>
                              source.kind === "text"
                                ? {
                                    ...source,
                                    countdownTargetMs: parseDateTimeLocalInputValue(
                                      event.target.value,
                                      source.countdownTargetMs ?? Date.now()
                                    )
                                  }
                                : source
                            )
                          )
                        }
                      />
                    </label>
                    <label className="field">
                      <span>完了時のテキスト</span>
                      <input
                        value={selectedSource.timerCompleteText}
                        disabled={setupLocked}
                        maxLength={80}
                        onChange={(event) =>
                          onSceneChange(
                            updateSource(scene, selectedSource.id, (source) =>
                              source.kind === "text" ? { ...source, timerCompleteText: event.target.value } : source
                            )
                          )
                        }
                      />
                    </label>
                  </>
                ) : null}
                <label className="field">
                  <span>モード</span>
                  <select
                    value={selectedSource.mode}
                    disabled={setupLocked}
                    onChange={(event) =>
                      onSceneChange(
                        updateSource(scene, selectedSource.id, (source) =>
                          source.kind === "text" ? { ...source, mode: event.target.value as TextSourceMode } : source
                        )
                      )
                    }
                  >
                    {textSourceModes.map((mode) => (
                      <option key={mode.mode} value={mode.mode}>
                        {mode.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>テキストの入力元</span>
                  <select
                    value={selectedSource.contentSource}
                    disabled={setupLocked}
                    onChange={(event) =>
                      onSceneChange(
                        updateSource(scene, selectedSource.id, (source) =>
                          source.kind === "text"
                            ? { ...source, contentSource: event.target.value as TextSourceContentSource }
                            : source
                        )
                      )
                    }
                  >
                    {textSourceContentSources.map((source) => (
                      <option key={source.contentSource} value={source.contentSource}>
                        {source.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="monitor-row">
                  {textSourceVisibilityModes.map((mode) => (
                    <button
                      key={mode.visibilityMode}
                      className={`segmented-button ${selectedSource.visibilityMode === mode.visibilityMode ? "active" : ""}`}
                      type="button"
                      disabled={setupLocked}
                      onClick={() =>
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
                    >
                      {mode.label}
                    </button>
                  ))}
                  <button
                    className={`segmented-button ${selectedSource.visibilityMode === "timed" ? "active" : ""}`}
                    type="button"
                    disabled={setupLocked || selectedSource.visibilityMode !== "timed"}
                    onClick={() => onSceneChange(activateTimedTextSource(scene, selectedSource.id))}
                  >
                    今すぐ表示
                  </button>
                </div>
                <SpeechSlider
                  label="表示秒数"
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
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={selectedSource.showCaptionSpeaker}
                      disabled={setupLocked}
                      onChange={(event) =>
                        onSceneChange(
                          updateSource(scene, selectedSource.id, (source) =>
                            source.kind === "text" ? { ...source, showCaptionSpeaker: event.target.checked } : source
                          )
                        )
                      }
                    />
                    <span>話者名を表示</span>
                  </label>
                ) : null}
                <label className="field">
                  <span>配置</span>
                  <select
                    value={selectedSource.align}
                    disabled={setupLocked}
                    onChange={(event) =>
                      onSceneChange(
                        updateSource(scene, selectedSource.id, (source) =>
                          source.kind === "text" ? { ...source, align: event.target.value as TextSourceAlign } : source
                        )
                      )
                    }
                  >
                    {textSourceAlignments.map((align) => (
                      <option key={align} value={align}>
                        {align === "left" ? "左揃え" : align === "center" ? "中央揃え" : "右揃え"}
                      </option>
                    ))}
                  </select>
                </label>
                <SpeechSlider
                  label="文字サイズ"
                  value={selectedSource.fontSize}
                  min={10}
                  max={180}
                  step={2}
                  disabled={setupLocked}
                  onChange={(fontSize) =>
                    onSceneChange(
                      updateSource(scene, selectedSource.id, (source) =>
                        source.kind === "text" ? { ...source, fontSize } : source
                      )
                    )
                  }
                />
                <SpeechSlider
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
                <label className="field">
                  <span>文字色</span>
                  <input
                    value={selectedSource.color}
                    disabled={setupLocked}
                    onChange={(event) =>
                      onSceneChange(
                        updateSource(scene, selectedSource.id, (source) =>
                          source.kind === "text" ? { ...source, color: event.target.value } : source
                        )
                      )
                    }
                  />
                </label>
                <label className="field">
                  <span>背景色</span>
                  <input
                    value={selectedSource.backgroundColor}
                    disabled={setupLocked}
                    onChange={(event) =>
                      onSceneChange(
                        updateSource(scene, selectedSource.id, (source) =>
                          source.kind === "text" ? { ...source, backgroundColor: event.target.value } : source
                        )
                      )
                    }
                  />
                </label>
                <SpeechSlider
                  label="背景の不透明度"
                  value={selectedSource.backgroundOpacity}
                  min={0}
                  max={1}
                  step={0.02}
                  disabled={setupLocked}
                  onChange={(backgroundOpacity) =>
                    onSceneChange(
                      updateSource(scene, selectedSource.id, (source) =>
                        source.kind === "text" ? { ...source, backgroundOpacity } : source
                      )
                    )
                  }
                />
                <label className="field">
                  <span>輪郭色</span>
                  <input
                    value={selectedSource.outlineColor}
                    disabled={setupLocked}
                    onChange={(event) =>
                      onSceneChange(
                        updateSource(scene, selectedSource.id, (source) =>
                          source.kind === "text" ? { ...source, outlineColor: event.target.value } : source
                        )
                      )
                    }
                  />
                </label>
                <SpeechSlider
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
                <button className="secondary-action compact-action" type="button" disabled={setupLocked} onClick={autoRigSelectedAvatar}>
                  <Wand2 size={16} />
                  <span>自動リグ</span>
                </button>
                <AvatarRigQualityPanel rig={selectedSource.illustrationRig} />
                <div className="segmented avatar-deformation-mode" role="group" aria-label="アバター変形方式">
                  <button
                    className={`segmented-button ${selectedSource.illustrationRig.deformationMode === "mesh-v1" ? "active" : ""}`}
                    type="button"
                    disabled={setupLocked}
                    aria-pressed={selectedSource.illustrationRig.deformationMode === "mesh-v1"}
                    onClick={() => updateSelectedIllustrationRig("deformationMode", "mesh-v1")}
                  >
                    メッシュ
                  </button>
                  <button
                    className={`segmented-button ${selectedSource.illustrationRig.deformationMode === "slices-v1" ? "active" : ""}`}
                    type="button"
                    disabled={setupLocked}
                    aria-pressed={selectedSource.illustrationRig.deformationMode === "slices-v1"}
                    onClick={() => updateSelectedIllustrationRig("deformationMode", "slices-v1")}
                  >
                    従来方式
                  </button>
                </div>
                <SpeechSlider
                  label="顔の中心X"
                  value={selectedSource.illustrationRig.faceCenterX}
                  min={0.05}
                  max={0.95}
                  step={0.01}
                  disabled={setupLocked}
                  onChange={(faceCenterX) => updateSelectedIllustrationRig("faceCenterX", faceCenterX)}
                />
                <SpeechSlider
                  label="顔の中心Y"
                  value={selectedSource.illustrationRig.faceCenterY}
                  min={0.15}
                  max={0.85}
                  step={0.01}
                  disabled={setupLocked}
                  onChange={(faceCenterY) => updateSelectedIllustrationRig("faceCenterY", faceCenterY)}
                />
                <SpeechSlider
                  label="顔の範囲"
                  value={selectedSource.illustrationRig.faceRange}
                  min={0.08}
                  max={0.6}
                  step={0.01}
                  disabled={setupLocked}
                  onChange={(faceRange) => updateSelectedIllustrationRig("faceRange", faceRange)}
                />
                <SpeechSlider
                  label="生え際"
                  value={selectedSource.illustrationRig.hairLineY}
                  min={0.05}
                  max={0.55}
                  step={0.01}
                  disabled={setupLocked}
                  onChange={(hairLineY) => updateSelectedIllustrationRig("hairLineY", hairLineY)}
                />
                <SpeechSlider
                  label="肩のライン"
                  value={selectedSource.illustrationRig.shoulderLineY}
                  min={0.45}
                  max={0.95}
                  step={0.01}
                  disabled={setupLocked}
                  onChange={(shoulderLineY) => updateSelectedIllustrationRig("shoulderLineY", shoulderLineY)}
                />
                <SpeechSlider
                  label="左目X"
                  value={selectedSource.illustrationRig.leftEyeX}
                  min={0.05}
                  max={0.95}
                  step={0.01}
                  disabled={setupLocked}
                  onChange={(leftEyeX) => updateSelectedIllustrationRig("leftEyeX", leftEyeX)}
                />
                <SpeechSlider
                  label="右目X"
                  value={selectedSource.illustrationRig.rightEyeX}
                  min={0.05}
                  max={0.95}
                  step={0.01}
                  disabled={setupLocked}
                  onChange={(rightEyeX) => updateSelectedIllustrationRig("rightEyeX", rightEyeX)}
                />
                <SpeechSlider
                  label="目のライン"
                  value={selectedSource.illustrationRig.eyeLineY}
                  min={0.12}
                  max={0.65}
                  step={0.01}
                  disabled={setupLocked}
                  onChange={(eyeLineY) => updateSelectedIllustrationRig("eyeLineY", eyeLineY)}
                />
                <SpeechSlider
                  label="口の中心X"
                  value={selectedSource.illustrationRig.mouthCenterX}
                  min={0.05}
                  max={0.95}
                  step={0.01}
                  disabled={setupLocked}
                  onChange={(mouthCenterX) => updateSelectedIllustrationRig("mouthCenterX", mouthCenterX)}
                />
                <SpeechSlider
                  label="口のライン"
                  value={selectedSource.illustrationRig.mouthLineY}
                  min={0.25}
                  max={0.85}
                  step={0.01}
                  disabled={setupLocked}
                  onChange={(mouthLineY) => updateSelectedIllustrationRig("mouthLineY", mouthLineY)}
                />
                {selectedSource.illustrationRig.deformationMode === "mesh-v1" ? (
                  <>
                    <SpeechSlider
                      label="メッシュ列数"
                      value={selectedSource.illustrationRig.meshColumns}
                      min={4}
                      max={16}
                      step={1}
                      disabled={setupLocked}
                      onChange={(meshColumns) => updateSelectedIllustrationRig("meshColumns", Math.round(meshColumns))}
                    />
                    <SpeechSlider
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
                  <SpeechSlider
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
                <SpeechSlider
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
                <SpeechSlider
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
                <label className="field">
                  <span>文字色</span>
                  <input
                    value={selectedSource.color}
                    disabled={setupLocked}
                    onChange={(event) =>
                      onSceneChange(
                        updateSource(scene, selectedSource.id, (source) =>
                          source.kind === "chat" ? { ...source, color: event.target.value } : source
                        )
                      )
                    }
                  />
                </label>
                <div className="monitor-row">
                  <button
                    className={`segmented-button ${selectedSource.showAuthor ? "active" : ""}`}
                    type="button"
                    disabled={setupLocked}
                    onClick={() =>
                      onSceneChange(
                        updateSource(scene, selectedSource.id, (source) =>
                          source.kind === "chat" ? { ...source, showAuthor: !source.showAuthor } : source
                        )
                      )
                    }
                  >
                    投稿者名
                  </button>
                  <button
                    className={`segmented-button ${selectedSource.redactUrls ? "active" : ""}`}
                    type="button"
                    disabled={setupLocked}
                    onClick={() =>
                      onSceneChange(
                        updateSource(scene, selectedSource.id, (source) =>
                          source.kind === "chat" ? { ...source, redactUrls: !source.redactUrls } : source
                        )
                      )
                    }
                  >
                    URLを伏字
                  </button>
                  <button
                    className={`segmented-button ${selectedSource.backgroundOpacity > 0 ? "active" : ""}`}
                    type="button"
                    disabled={setupLocked}
                    onClick={() =>
                      onSceneChange(
                        updateSource(scene, selectedSource.id, (source) =>
                          source.kind === "chat"
                            ? { ...source, backgroundOpacity: source.backgroundOpacity > 0 ? 0 : 0.42 }
                            : source
                        )
                      )
                    }
                  >
                    背景
                  </button>
                </div>
              </>
            ) : null}
            <Slider label="X" value={selectedSource.transform.x} disabled={setupLocked} onChange={(value) => updateSelectedTransform("x", value)} />
            <Slider label="Y" value={selectedSource.transform.y} disabled={setupLocked} onChange={(value) => updateSelectedTransform("y", value)} />
            <Slider
              label="幅"
              value={selectedSource.transform.width}
              disabled={setupLocked}
              onChange={(value) => updateSelectedTransform("width", value)}
            />
            <Slider
              label="高さ"
              value={selectedSource.transform.height}
              disabled={setupLocked}
              onChange={(value) => updateSelectedTransform("height", value)}
            />
            <Slider
              label="不透明度"
              value={selectedSource.transform.opacity}
              disabled={setupLocked}
              onChange={(value) => updateSelectedTransform("opacity", value)}
            />
          </section>

          <section className="control-panel">
            <PanelTitle icon={<Mic size={18} />} title="音声ミキサー" />
            <Slider label="リップシンク" value={avatarRuntime.mouthOpen} onChange={onMicLevelChange} />
            <div className="level-meter" aria-label="リップシンクメーター">
              <span style={{ width: `${Math.round(avatarRuntime.mouthOpen * 100)}%` }} />
            </div>
            <div className={`audio-guard-chip ${diagnostics.audio.audioGuard.status}`}>
              <span>ピーク保護</span>
              <strong>{diagnostics.audio.audioGuard.summary}</strong>
            </div>
            <div className={`audio-guard-chip ${diagnostics.audio.audioSilenceGuard.status}`}>
              <span>無音検知</span>
              <strong>{diagnostics.audio.audioSilenceGuard.summary}</strong>
            </div>
            <h3 className="mixer-sublabel">アバター表情</h3>
            <div className="expression-grid">
              {expressions.map((expression) => (
                <button
                  key={expression}
                  className={`expression-button ${avatarRuntime.expression === expression ? "active" : ""}`}
                  type="button"
                  onClick={() => onExpressionChange(expression)}
                >
                  {expressionLabels[expression]}
                </button>
              ))}
            </div>
            <h3 className="mixer-sublabel">マイクエフェクト</h3>
            <div className="mic-effects">
              <div className="protocol-row" role="group" aria-label="マイクエフェクトの切り替え">
                <button
                  className={`segmented-button ${!profile.micEffects.enabled ? "active" : ""}`}
                  type="button"
                  disabled={setupLocked}
                  onClick={() => updateMicEffects({ enabled: false })}
                >
                  OFF
                </button>
                <button
                  className={`segmented-button ${profile.micEffects.enabled ? "active" : ""}`}
                  type="button"
                  disabled={setupLocked}
                  onClick={() => updateMicEffects({ enabled: true })}
                >
                  エフェクト
                </button>
              </div>
              <label className="field">
                <span>マイクプリセット</span>
                <select
                  value={profile.micEffects.presetId}
                  disabled={setupLocked}
                  onChange={(event) => updateMicPreset(event.target.value as MicEffectPresetId)}
                >
                  {micEffectPresets.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {micPresetLabels[preset.id] ?? preset.name}
                    </option>
                  ))}
                </select>
              </label>
              <SpeechSlider
                label="入力ゲイン dB"
                value={profile.micEffects.inputGainDb}
                min={-12}
                max={12}
                step={1}
                disabled={setupLocked}
                onChange={(inputGainDb) => updateMicEffects({ inputGainDb })}
              />
              <SpeechSlider
                label="ノイズゲート dB"
                value={profile.micEffects.noiseGateDb}
                min={-70}
                max={-25}
                step={1}
                disabled={setupLocked}
                onChange={(noiseGateDb) => updateMicEffects({ noiseGateDb })}
              />
              <div className="section-kicker">コンプレッサー方式</div>
              <div className="protocol-row" role="group" aria-label="コンプレッサー方式">
                <button
                  className={`segmented-button ${!profile.micEffects.compressorAdvancedEnabled ? "active" : ""}`}
                  type="button"
                  disabled={setupLocked}
                  onClick={() => updateMicEffects({ compressorAdvancedEnabled: false })}
                >
                  シンプル
                </button>
                <button
                  className={`segmented-button ${profile.micEffects.compressorAdvancedEnabled ? "active" : ""}`}
                  type="button"
                  disabled={setupLocked}
                  onClick={() => updateMicEffects({ compressorAdvancedEnabled: true })}
                >
                  詳細
                </button>
              </div>
              {!profile.micEffects.compressorAdvancedEnabled ? (
                <SpeechSlider
                  label="圧縮量"
                  value={profile.micEffects.compression}
                  min={0}
                  max={1}
                  step={0.01}
                  disabled={setupLocked}
                  onChange={(compression) => updateMicEffects({ compression })}
                />
              ) : (
                <>
                  <SpeechSlider
                    label="スレッショルド dB"
                    value={profile.micEffects.compressorThresholdDb}
                    min={-40}
                    max={-3}
                    step={0.5}
                    disabled={setupLocked}
                    onChange={(compressorThresholdDb) => updateMicEffects({ compressorThresholdDb })}
                  />
                  <SpeechSlider
                    label="レシオ :1"
                    value={profile.micEffects.compressorRatio}
                    min={1}
                    max={20}
                    step={0.25}
                    disabled={setupLocked}
                    onChange={(compressorRatio) => updateMicEffects({ compressorRatio })}
                  />
                  <SpeechSlider
                    label="ニー dB"
                    value={profile.micEffects.compressorKneeDb}
                    min={0}
                    max={12}
                    step={0.5}
                    disabled={setupLocked}
                    onChange={(compressorKneeDb) => updateMicEffects({ compressorKneeDb })}
                  />
                  <SpeechSlider
                    label="アタック ms"
                    value={profile.micEffects.compressorAttackMs}
                    min={1}
                    max={100}
                    step={1}
                    disabled={setupLocked}
                    onChange={(compressorAttackMs) => updateMicEffects({ compressorAttackMs })}
                  />
                  <SpeechSlider
                    label="リリース ms"
                    value={profile.micEffects.compressorReleaseMs}
                    min={20}
                    max={1_000}
                    step={10}
                    disabled={setupLocked}
                    onChange={(compressorReleaseMs) => updateMicEffects({ compressorReleaseMs })}
                  />
                  <SpeechSlider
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
              <div className="section-kicker">3バンドEQ</div>
              <SpeechSlider
                label="低域 dB"
                value={profile.micEffects.eqLowDb}
                min={-12}
                max={12}
                step={0.5}
                disabled={setupLocked}
                onChange={(eqLowDb) => updateMicEffects({ eqLowDb })}
              />
              <SpeechSlider
                label="中域 dB"
                value={profile.micEffects.eqMidDb}
                min={-12}
                max={12}
                step={0.5}
                disabled={setupLocked}
                onChange={(eqMidDb) => updateMicEffects({ eqMidDb })}
              />
              <SpeechSlider
                label="高域 dB"
                value={profile.micEffects.eqHighDb}
                min={-12}
                max={12}
                step={0.5}
                disabled={setupLocked}
                onChange={(eqHighDb) => updateMicEffects({ eqHighDb })}
              />
              <SpeechSlider
                label="ボイスピッチ"
                value={profile.micEffects.voicePitchSemitones}
                min={-12}
                max={12}
                step={1}
                disabled={setupLocked}
                onChange={(voicePitchSemitones) => updateMicEffects({ voicePitchSemitones })}
              />
              <SpeechSlider
                label="リバーブ"
                value={profile.micEffects.reverbMix}
                min={0}
                max={0.5}
                step={0.01}
                disabled={setupLocked}
                onChange={(reverbMix) => updateMicEffects({ reverbMix })}
              />
              <div className="section-kicker">オートダッキング</div>
              <div className="protocol-row" role="group" aria-label="サイドチェーンダッキング">
                <button
                  className={`segmented-button ${!profile.micEffects.duckingEnabled ? "active" : ""}`}
                  type="button"
                  disabled={setupLocked}
                  onClick={() => updateMicEffects({ duckingEnabled: false })}
                >
                  OFF
                </button>
                <button
                  className={`segmented-button ${profile.micEffects.duckingEnabled ? "active" : ""}`}
                  type="button"
                  disabled={setupLocked}
                  onClick={() => updateMicEffects({ duckingEnabled: true })}
                >
                  <Volume2 size={16} />
                  ダッキング
                </button>
              </div>
              {profile.micEffects.duckingEnabled ? (
                <>
                  <SpeechSlider
                    label="ダッキング開始レベル dB"
                    value={profile.micEffects.duckingThresholdDb}
                    min={-60}
                    max={-10}
                    step={1}
                    disabled={setupLocked}
                    onChange={(duckingThresholdDb) => updateMicEffects({ duckingThresholdDb })}
                  />
                  <SpeechSlider
                    label="ダッキング量 dB"
                    value={profile.micEffects.duckingAttenuationDb}
                    min={0}
                    max={24}
                    step={1}
                    disabled={setupLocked}
                    onChange={(duckingAttenuationDb) => updateMicEffects({ duckingAttenuationDb })}
                  />
                  <SpeechSlider
                    label="ダッキングのアタック ms"
                    value={profile.micEffects.duckingAttackMs}
                    min={5}
                    max={250}
                    step={5}
                    disabled={setupLocked}
                    onChange={(duckingAttackMs) => updateMicEffects({ duckingAttackMs })}
                  />
                  <SpeechSlider
                    label="ダッキングのホールド ms"
                    value={profile.micEffects.duckingHoldMs}
                    min={0}
                    max={1_000}
                    step={10}
                    disabled={setupLocked}
                    onChange={(duckingHoldMs) => updateMicEffects({ duckingHoldMs })}
                  />
                  <SpeechSlider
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
              <div className="monitor-row">
                <button
                  className={`segmented-button ${profile.micEffects.monitorEnabled ? "active" : ""}`}
                  type="button"
                  disabled={setupLocked}
                  onClick={() => updateMicEffects({ monitorEnabled: !profile.micEffects.monitorEnabled })}
                >
                  <Headphones size={16} />
                  モニター
                </button>
                <button
                  className={`segmented-button ${profile.micEffects.monitorHeadphonesOnly ? "active" : ""}`}
                  type="button"
                  disabled={setupLocked}
                  onClick={() => updateMicEffects({ monitorHeadphonesOnly: !profile.micEffects.monitorHeadphonesOnly })}
                >
                  ヘッドホン限定
                </button>
              </div>
              <SpeechSlider
                label="モニター音量"
                value={profile.micEffects.monitorVolume}
                min={0}
                max={1}
                step={0.01}
                disabled={setupLocked || !profile.micEffects.monitorEnabled}
                onChange={(monitorVolume) => updateMicEffects({ monitorVolume })}
              />
            </div>
            {localTestRecording && (
              <div id="local-test-recording-panel">
                <LocalTestRecordingPanel localTestRecording={localTestRecording} setupLocked={setupLocked} streamStatus={snapshot.state.status} />
              </div>
            )}
            {soundboard && (
              <SoundboardPanel soundboard={soundboard} setupLocked={setupLocked} streamStatus={snapshot.state.status} />
            )}
            <div className="broadcast-mixer" aria-label="配信音声ミキサー">
              <div className="section-kicker">配信ミックス</div>
              {broadcastMixerChannels.map((channel) => {
                const settings = profile.broadcastMixer[channel.id];
                return (
                  <div className="broadcast-mixer-row" key={channel.id}>
                    <button
                      className={`segmented-button ${settings.muted ? "active" : ""}`}
                      type="button"
                      disabled={setupLocked}
                      onClick={() => updateBroadcastMixerChannel(channel.id, { muted: !settings.muted })}
                    >
                      {settings.muted ? "ミュート中" : "出力中"}
                    </button>
                    <SpeechSlider
                      label={broadcastMixerChannelLabels[channel.id] ?? channel.label}
                      value={settings.volume}
                      min={0}
                      max={1}
                      step={0.01}
                      disabled={setupLocked || settings.muted}
                      onChange={(volume) => updateBroadcastMixerChannel(channel.id, { volume })}
                    />
                  </div>
                );
              })}
            </div>
            <div className="face-tracking">
              <div className="protocol-row" role="group" aria-label="顔トラッキングの切り替え">
                <button
                  className={`segmented-button ${!profile.faceTracking.enabled ? "active" : ""}`}
                  type="button"
                  disabled={setupLocked}
                  onClick={() => updateFaceTracking({ enabled: false })}
                >
                  OFF
                </button>
                <button
                  className={`segmented-button ${profile.faceTracking.enabled ? "active" : ""}`}
                  type="button"
                  disabled={setupLocked}
                  onClick={() => updateFaceTracking({ enabled: true })}
                >
                  トラッキング
                </button>
              </div>
              <label className="field">
                <span>顔トラッキング入力</span>
                <select
                  value={profile.faceTracking.inputMode}
                  disabled={setupLocked}
                  onChange={(event) => updateFaceTracking({ inputMode: event.target.value as StudioProfile["faceTracking"]["inputMode"] })}
                >
                  <option value="simulated">シミュレーション</option>
                  <option value="native-camera">端末カメラ</option>
                </select>
              </label>
              <label className="field">
                <span>リグ方式</span>
                <select
                  value={profile.faceTracking.rigMode}
                  disabled={setupLocked}
                  onChange={(event) => updateFaceTracking({ rigMode: event.target.value as StudioProfile["faceTracking"]["rigMode"] })}
                >
                  <option value="still-image-2d">静止画2D</option>
                  <option value="layered-2d">レイヤー2D</option>
                </select>
              </label>
              <SpeechSlider
                label="追従の強さ"
                value={profile.faceTracking.trackingStrength}
                min={0}
                max={1}
                step={0.01}
                disabled={setupLocked}
                onChange={(trackingStrength) => updateFaceTracking({ trackingStrength })}
              />
              <SpeechSlider
                label="スムージング"
                value={profile.faceTracking.smoothing}
                min={0}
                max={1}
                step={0.01}
                disabled={setupLocked}
                onChange={(smoothing) => updateFaceTracking({ smoothing })}
              />
              <SpeechSlider
                label="不感帯"
                value={profile.faceTracking.deadZone}
                min={0}
                max={0.2}
                step={0.005}
                disabled={setupLocked}
                onChange={(deadZone) => updateFaceTracking({ deadZone })}
              />
              <SpeechSlider
                label="急な動きの上限"
                value={profile.faceTracking.maxMotionStep}
                min={0.04}
                max={1}
                step={0.01}
                disabled={setupLocked}
                onChange={(maxMotionStep) => updateFaceTracking({ maxMotionStep })}
              />
              <SpeechSlider
                label="見失い時の復帰速度"
                value={profile.faceTracking.lostReturnSpeed}
                min={0}
                max={1}
                step={0.01}
                disabled={setupLocked}
                onChange={(lostReturnSpeed) => updateFaceTracking({ lostReturnSpeed })}
              />
              <SpeechSlider
                label="頭部可動域"
                value={profile.faceTracking.headRange}
                min={0}
                max={1}
                step={0.01}
                disabled={setupLocked}
                onChange={(headRange) => updateFaceTracking({ headRange })}
              />
              <SpeechSlider
                label="体の可動域"
                value={profile.faceTracking.bodyRange}
                min={0}
                max={1}
                step={0.01}
                disabled={setupLocked}
                onChange={(bodyRange) => updateFaceTracking({ bodyRange })}
              />
              <SpeechSlider
                label="イラスト変形"
                value={profile.faceTracking.illustrationDeform}
                min={0}
                max={1}
                step={0.01}
                disabled={setupLocked}
                onChange={(illustrationDeform) => updateFaceTracking({ illustrationDeform })}
              />
              <SpeechSlider
                label="髪の揺れ"
                value={profile.faceTracking.hairSway}
                min={0}
                max={1}
                step={0.01}
                disabled={setupLocked}
                onChange={(hairSway) => updateFaceTracking({ hairSway })}
              />
              <SpeechSlider
                label="目の変形"
                value={profile.faceTracking.eyeDeform}
                min={0}
                max={1}
                step={0.01}
                disabled={setupLocked}
                onChange={(eyeDeform) => updateFaceTracking({ eyeDeform })}
              />
              <SpeechSlider
                label="口の変形"
                value={profile.faceTracking.mouthDeform}
                min={0}
                max={1}
                step={0.01}
                disabled={setupLocked}
                onChange={(mouthDeform) => updateFaceTracking({ mouthDeform })}
              />
              <SpeechSlider
                label="口の感度"
                value={profile.faceTracking.mouthSensitivity}
                min={0.2}
                max={2}
                step={0.05}
                disabled={setupLocked}
                onChange={(mouthSensitivity) => updateFaceTracking({ mouthSensitivity })}
              />
              <SpeechSlider
                label="まばたきの感度"
                value={profile.faceTracking.blinkSensitivity}
                min={0.2}
                max={2}
                step={0.05}
                disabled={setupLocked}
                onChange={(blinkSensitivity) => updateFaceTracking({ blinkSensitivity })}
              />
              <div className="monitor-row">
                <button
                  className={`segmented-button ${profile.faceTracking.autoExpression ? "active" : ""}`}
                  type="button"
                  disabled={setupLocked}
                  onClick={() => updateFaceTracking({ autoExpression: !profile.faceTracking.autoExpression })}
                >
                  表情の自動切り替え
                </button>
                <button className="segmented-button" type="button" disabled={setupLocked} onClick={onFaceTrackingCalibrate}>
                  キャリブレーション
                </button>
              </div>
              <div className={`tracking-readout ${faceTrackingRuntime.status}`}>
                <span>{faceTrackingStatusLabels[faceTrackingRuntime.status] ?? faceTrackingRuntime.status}</span>
                <span>ヨー {faceTrackingRuntime.yaw.toFixed(2)}</span>
                <span>ピッチ {faceTrackingRuntime.pitch.toFixed(2)}</span>
                <span>信頼度 {Math.round(faceTrackingRuntime.confidence * 100)}%</span>
                <span>
                  ランドマーク {Math.round((diagnostics.faceTracking.faceLandmarkConfidence ?? 0) * 100)}%{" "}
                  {diagnostics.faceTracking.faceLandmarkReady ? "良好" : "低"}
                </span>
                <span>
                  補正 {Math.round(diagnostics.faceTracking.landmarkMotionScale * 100)}/
                  {Math.round(diagnostics.faceTracking.faceControlScale * 100)}%
                </span>
              </div>
            </div>
          </section>

          <LiveCaptionPanel
            liveCaption={liveCaption}
            cues={liveCaptionCues}
            onSettingsChange={onLiveCaptionSettingsChange}
            onClear={onLiveCaptionClear}
            onTestCue={onLiveCaptionTestCue}
          />

          {chatOverlayEffects && (
            <ChatOverlayEffectsPanel
              source={chatTarget}
              pinned={chatReader.pinnedMessage !== null}
              canPinLatest={pinLatestChatMessage(chatReader) !== chatReader}
              setupLocked={setupLocked}
              effects={chatOverlayEffects}
              onStyleChange={(fields) => {
                if (!chatTarget || setupLocked) return;
                onSceneChange(updateSource(scene, chatTarget.id, (s) =>
                  s.kind === "chat" ? { ...s, ...fields } : s
                ));
              }}
            />
          )}
          <ChatReaderPanel
            chatReader={chatReader}
            chatReadoutStopStatus={chatReadoutStopStatus}
            platformChat={platformChat}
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

          <OnboardingSetupPanel binding={onboarding}>
            <LiveSetupScreen
              profile={profile}
              readiness={readiness}
              streamStatus={snapshot.state.status}
              validation={diagnostics.validation}
              publicLaunchChecklist={publicLaunchChecklist}
              platformChatOAuthCredentials={platformChatOAuthCredentials}
              locked={setupLocked}
              isLive={isLive}
              liveVideoBitrate={liveVideoBitrate}
              liveBitrateError={liveBitrateError}
              onLiveVideoBitrateApply={onLiveVideoBitrateApply}
              platformPublishingStatus={platformPublishingStatus}
              platformApiOperationLabel={platformApiOperationLabel}
              streamAnnouncementAutoPostStatus={streamAnnouncementAutoPostStatus}
              streamAnnouncementWebhookStorageNotice={streamAnnouncementWebhookStorageNotice}
              deviceQualityDiagnosis={deviceQualityDiagnosis}
              onDeviceQualityDiagnosisRun={onDeviceQualityDiagnosisRun}
              onDeviceQualityDiagnosisUndo={onDeviceQualityDiagnosisUndo}
              onProfileChange={onProfileChange}
              onPlatformPublishingApply={onPlatformPublishingApply}
              onPlatformPublishingStatusRefresh={onPlatformPublishingStatusRefresh}
              onYouTubeBroadcastTransition={onYouTubeBroadcastTransition}
              onStreamAnnouncementWebhookTest={onStreamAnnouncementWebhookTest}
              onClearStreamKey={onClearStreamKey}
            />
          </OnboardingSetupPanel>

          {studioBackup && <StudioBackupPanel studioBackup={studioBackup} />}
          {streamTemplates && <StudioTemplatesPanel streamTemplates={streamTemplates} />}
          <StreamDiagnosticsPanel
            scene={scene}
            profile={profile}
            readiness={readiness}
            preflight={startPreflight}
            diagnostics={diagnostics}
            secrets={diagnosticSecrets}
            qualityAutomationDecision={qualityAutomationDecision}
            setupLocked={setupLocked}
            onProfileChange={onProfileChange}
            onClearStreamSessionSummaries={onClearStreamSessionSummaries}
            onRecordStreamValidationRun={onRecordStreamValidationRun}
            onClearStreamValidationRuns={onClearStreamValidationRuns}
          />
        </aside>
      </section>
      {onboarding?.presentation.wizardOpen && (
        <OnboardingWizardModal
          {...onboarding}
          open={onboarding.presentation.wizardOpen}
          stepIndex={onboarding.presentation.stepIndex}
          profile={profile} scene={scene} selectedSourceId={selectedSourceId}
          readiness={readiness} setupLocked={setupLocked}
          deviceQualityDiagnosis={deviceQualityDiagnosis ?? { phase: "idle" }}
          onDeviceQualityDiagnosisRun={() => onDeviceQualityDiagnosisRun?.()}
          onProfileChange={onProfileChange} onSceneChange={onSceneChange}
          chatProgramOutputSupported={chatOverlayEffects?.programOutputSupported !== false}
          canOpenLocalTestRecording={Boolean(localTestRecording)}
          onCompleteToLocalTestRecording={() => {
            onboarding.onComplete();
            document.getElementById("local-test-recording-panel")?.scrollIntoView({ block: "start" });
          }}
        />
      )}
    </main>
  );
};

const StartPreflightBanner = ({ report }: { report: StreamStartPreflightReport }) => (
  <div id="go-live-readiness" className={`start-preflight-banner ${report.status}`}>
    <div className="start-preflight-summary">
      <ShieldCheck size={16} />
      <span>{report.summary}</span>
    </div>
    <span className="start-preflight-action">{report.primaryAction}</span>
    {report.issues.length > 0 ? (
      <div className="start-preflight-list">
        {report.issues.slice(0, 3).map((issue) => (
          <span key={issue.code} className={`start-preflight-issue ${issue.severity}`}>
            {issue.label}: {issue.message}
          </span>
        ))}
      </div>
    ) : null}
  </div>
);

const PublicLaunchChecklistPanel = ({ checklist }: { checklist: PublicLaunchChecklist }) => (
  <div id="public-launch-readiness" className={`public-launch-checklist ${checklist.status}`} aria-label="公開前チェックリスト">
    <div className="public-launch-header">
      <div className="public-launch-title">
        <ShieldCheck size={16} />
        <span>公開前チェック</span>
      </div>
      <div className="public-launch-counts" aria-label="公開前チェックの集計">
        <span className="public-launch-count pass">{checklist.passCount} 合格</span>
        <span className="public-launch-count warn">{checklist.warningCount} 警告</span>
        <span className="public-launch-count fail">{checklist.failCount} 不合格</span>
      </div>
    </div>
    <strong className="public-launch-summary">{checklist.summary}</strong>
    <span className={`public-launch-lock ${checklist.startLock.blocked ? "blocked" : checklist.startLock.applies ? "active" : "off"}`}>
      {checklist.startLock.summary}
    </span>
    <span className="public-launch-action">{redactDisplayText(checklist.primaryAction)}</span>
    <div className="public-launch-items">
      {checklist.items.map((item) => (
        <div key={item.id} className={`public-launch-item ${publicLaunchChecklistTone(item.status)}`}>
          <strong>{item.label}</strong>
          <span>{redactDisplayText(item.detail)}</span>
          <em>{redactDisplayText(item.action)}</em>
        </div>
      ))}
    </div>
  </div>
);

const StreamDiagnosticsPanel = ({
  scene,
  profile,
  readiness,
  preflight,
  diagnostics,
  secrets,
  qualityAutomationDecision,
  setupLocked,
  onProfileChange,
  onClearStreamSessionSummaries,
  onRecordStreamValidationRun,
  onClearStreamValidationRuns
}: {
  scene: SceneDocument;
  profile: StudioProfile;
  readiness: ReadinessReport;
  preflight: StreamStartPreflightReport;
  diagnostics: StreamDiagnostics;
  secrets: string[];
  qualityAutomationDecision: StreamQualityAutomationDecision;
  setupLocked: boolean;
  onProfileChange(profile: StudioProfile): void;
  onClearStreamSessionSummaries(): void;
  onRecordStreamValidationRun(run: StreamValidationRun): void;
  onClearStreamValidationRuns(): void;
}) => {
  const platformPublishingFreshness = assessPlatformPublishingFreshness(diagnostics.platformPublishing);
  const publicLaunchChecklist = createPublicLaunchChecklist({
    preflight,
    diagnostics,
    platformPublishingFreshness,
    profile
  });

  return (
    <section className="control-panel">
      <PanelTitle icon={<Activity size={18} />} title="配信診断" />
      <div className="diagnostic-summary-row">
        <div className={`diagnostic-summary ${diagnostics.status}`}>{localizeDiagnosticSummary(diagnostics)}</div>
        <div className="diagnostic-actions">
          <button
            className="secondary-action compact-action diagnostic-export"
            type="button"
            onClick={() => downloadStreamDiagnosticReport(diagnostics, publicLaunchChecklist, secrets)}
          >
            <Download size={15} />
            診断レポート
          </button>
          <button
            className="secondary-action compact-action diagnostic-export"
            type="button"
            onClick={() => downloadSupportBundle({ scene, profile, readiness, preflight, diagnostics, secrets })}
          >
            <Download size={15} />
            サポート用データ
          </button>
          <button
            className="secondary-action compact-action diagnostic-export"
            type="button"
            disabled={diagnostics.session.summaries.length === 0}
            onClick={() => {
              if (window.confirm("この端末に保存されている完了済みの配信セッション履歴を消去しますか?")) {
                onClearStreamSessionSummaries();
              }
            }}
          >
            <RotateCcw size={15} />
            履歴を消去
          </button>
        </div>
      </div>
      <div className="diagnostic-grid">
        <span>配信先</span>
        <strong>{diagnostics.target.platform}</strong>
        <span>エンドポイント</span>
        <strong>{diagnostics.target.host}</strong>
        <span>アプリケーション</span>
        <strong>{diagnostics.target.application}</strong>
        <span>配信URL</span>
        <strong>{diagnostics.target.publishUrlPreview}</strong>
        <span>画質</span>
        <strong>
          {diagnostics.quality.resolution} / {diagnostics.quality.fps}fps
        </strong>
        <span>目標アップロード帯域</span>
        <strong>{diagnostics.quality.estimatedUploadKbps} kbps</strong>
        <span>テレメトリ</span>
        <strong>
          {diagnostics.telemetry.bitrateKbps} kbps / {diagnostics.telemetry.fps} fps
        </strong>
        <span>エンコーダー出力</span>
        <strong>{encoderOutputMetricLabel(diagnostics)}</strong>
        <span>音声ガード</span>
        <strong>{audioGuardMetricLabel(diagnostics)}</strong>
        <span>Audio silence</span>
        <strong>{audioSilenceGuardMetricLabel(diagnostics)}</strong>
        <span>配信ダッシュボード</span>
        <strong>{platformPublishingFreshnessMetricLabel(diagnostics, platformPublishingFreshness)}</strong>
        <span>ネイティブ実行環境</span>
        <strong>{nativeRuntimeMetricLabel(diagnostics)}</strong>
        <span>端末リソース</span>
        <strong>{deviceResourceMetricLabel(diagnostics)}</strong>
        <span>自動復旧</span>
        <strong>{recoveryMetricLabel(diagnostics)}</strong>
        <span>履歴</span>
        <strong>{historyMetricLabel(diagnostics)}</strong>
        <span>完了セッション数</span>
        <strong>{diagnostics.session.summaries.length}</strong>
        <span>セッション傾向</span>
        <strong>{sessionHistoryMetricLabel(diagnostics)}</strong>
        <span>直近のセッション</span>
        <strong>{sessionMetricLabel(diagnostics)}</strong>
        <span>画質アドバイス</span>
        <strong>{qualityAdvisorActionLabel(diagnostics.qualityAdvisor.action)}</strong>
        <span>ネイティブ合成</span>
        <strong>{nativeCompositionMetricLabel(diagnostics)}</strong>
        <span>検証状況</span>
        <strong>{validationMetricLabel(diagnostics)}</strong>
        <span>リハーサル</span>
        <strong>{rehearsalMetricLabel(diagnostics)}</strong>
      </div>
      <div className="diagnostic-incidents">
        <div className={`diagnostic-incident-summary ${qualityAdvisorTone(diagnostics)}`}>
          {localizeQualityAdvisor(diagnostics.qualityAdvisor).summary}
        </div>
        <div className={`diagnostic-incident ${qualityAdvisorTone(diagnostics)}`}>
          <strong>{qualityAdvisorTargetLabel(diagnostics)}</strong>
          <span>{localizeQualityAdvisor(diagnostics.qualityAdvisor).recommendation}</span>
          <em>{localizeQualityAdvisor(diagnostics.qualityAdvisor).reason || "画質への負荷は検出されていません。"}</em>
          {diagnostics.qualityAdvisor.suggestedTarget ? (
            <button
              className="secondary-action compact-action"
              type="button"
              disabled={setupLocked}
              onClick={() => onProfileChange(applyStreamQualityAdvisorTarget(profile, diagnostics.qualityAdvisor.suggestedTarget))}
            >
              画質を適用
            </button>
          ) : null}
        </div>
        {qualityAutomationDecision.command !== "none" ? (
          <div className={`diagnostic-incident ${qualityAutomationTone(qualityAutomationDecision)}`}>
            <strong>{qualityAutomationDecision.title}</strong>
            <span>{qualityAutomationDecision.summary}</span>
            <em>{qualityAutomationDecision.action}</em>
          </div>
        ) : null}
      </div>
      <details className="diagnostic-details">
        <summary>商用検証 <span>{diagnostics.validation.items.length} 項目</span></summary>
        <div className="diagnostic-incidents">
          <div className={`diagnostic-incident-summary ${validationTone(diagnostics)}`}>
            {diagnostics.validation.summary}
          </div>
          <div className={`diagnostic-incident ${validationTone(diagnostics)}`}>
            <strong>商用検証</strong>
            <span>{diagnostics.validation.recommendedNextStep}</span>
            <em>
              合格 {diagnostics.validation.passCount} / 警告 {diagnostics.validation.warningCount} / 不合格 {diagnostics.validation.failCount} /{" "}
              保留 {diagnostics.validation.pendingCount}
            </em>
          </div>
          <div className={`diagnostic-incident ${rehearsalTone(diagnostics)}`}>
            <strong>配信リハーサル</strong>
            <span>{diagnostics.rehearsal.summary}</span>
            <em>
              スコア {diagnostics.rehearsal.score}/100 評価 {diagnostics.rehearsal.grade}。{diagnostics.rehearsal.primaryAction}
            </em>
          </div>
          <div className={`diagnostic-incident ${platformPublishingFreshnessTone(platformPublishingFreshness.status)}`}>
            <strong>配信先ダッシュボードの鮮度</strong>
            <span>{platformPublishingFreshness.summary}</span>
            <em>{platformPublishingFreshness.recommendation}</em>
          </div>
          {diagnostics.validation.items.map((item) => (
            <div key={item.id} className={`diagnostic-incident ${validationItemTone(item.status)}`}>
              <strong>{item.title}</strong>
              <span>{item.detail}</span>
              <em>{item.action}</em>
            </div>
          ))}
        </div>
      </details>
      <StreamValidationRecorder
        diagnostics={diagnostics}
        secrets={secrets}
        onRecordStreamValidationRun={onRecordStreamValidationRun}
        onClearStreamValidationRuns={onClearStreamValidationRuns}
      />
      <details className="diagnostic-details">
        <summary>配信ログと診断チェック <span>{diagnostics.session.events.length} イベント</span></summary>
        {diagnostics.session.lastSummary ? (
          <div className="diagnostic-incidents">
            <div className={`diagnostic-incident ${sessionHistoryTone(diagnostics)}`}>
              <strong>履歴の傾向</strong>
              <span>{diagnostics.session.historySummary.summary}</span>
              <em>{diagnostics.session.historySummary.recommendation}</em>
            </div>
            <div className={`diagnostic-incident-summary ${sessionSummaryTone(diagnostics.session.lastSummary)}`}>
              {diagnostics.session.lastSummary.summary}
            </div>
            <div className={`diagnostic-incident ${sessionSummaryTone(diagnostics.session.lastSummary)}`}>
              <strong>次回配信に向けて</strong>
              <span>{diagnostics.session.lastSummary.recommendation}</span>
              <em>
                警告 {diagnostics.session.lastSummary.warningCount} / 失敗 {diagnostics.session.lastSummary.failureCount} /
                復旧 {diagnostics.session.lastSummary.recoveryEventCount}
              </em>
              <em>
                配信先API イベント {diagnostics.session.lastSummary.platformApiEventCount} 件 /{" "}
                失敗 {diagnostics.session.lastSummary.platformApiFailureCount} 件
              </em>
              <em>{sessionNativeRuntimeLabel(diagnostics.session.lastSummary)}</em>
            </div>
          </div>
        ) : null}
        <div className="diagnostic-incidents">
          <div className={`diagnostic-incident-summary ${qualityIncidentSummaryTone(diagnostics)}`}>
            {localizeQualityIncidentSummary(diagnostics.qualityIncidents.summary)}
          </div>
          {diagnostics.qualityIncidents.incidents.map((incident) => (
            <div key={incident.code} className={`diagnostic-incident ${incident.severity}`}>
              <strong>{incident.label}</strong>
              <span>{redactDisplayText(incident.message)}</span>
              <em>{redactDisplayText(incident.recommendation)}</em>
            </div>
          ))}
        </div>
        <div className="diagnostic-events">
          {diagnostics.session.events.slice(-5).map((event) => (
            <div key={event.id} className={`diagnostic-event ${event.severity}`}>
              <strong>{event.title}</strong>
              <span>{redactDisplayText(event.message)}</span>
            </div>
          ))}
          {diagnostics.session.events.length === 0 ? <span className="diagnostic-empty">配信セッションのイベントはまだありません。</span> : null}
        </div>
        <div className="diagnostic-checks">
          {diagnostics.checks.map(localizeDiagnosticCheck).map((check) => (
            <div key={check.code} className={`diagnostic-check ${check.status}`}>
              <strong>{check.label}</strong>
              <span>{check.message}</span>
            </div>
          ))}
        </div>
      </details>
    </section>
  );
};

const StreamValidationRecorder = ({
  diagnostics,
  secrets,
  onRecordStreamValidationRun,
  onClearStreamValidationRuns
}: {
  diagnostics: StreamDiagnostics;
  secrets: string[];
  onRecordStreamValidationRun(run: StreamValidationRun): void;
  onClearStreamValidationRuns(): void;
}) => {
  const [devicePlatform, setDevicePlatform] = useState<StreamValidationDevicePlatform>("ios");
  const [deviceName, setDeviceName] = useState("iPhone test device");
  const [osVersion, setOsVersion] = useState("");
  const [appBuild, setAppBuild] = useState("debug");
  const [networkProfile, setNetworkProfile] = useState("private RTMPS");
  const [monitorLatencyMs, setMonitorLatencyMs] = useState("");
  const monitorLatencyErrorId = useId();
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
    onRecordStreamValidationRun(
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

  return (
    <>
      <details className="diagnostic-details">
        <summary>非公開検証の手順 <span>{diagnostics.validationRunbook.items.length} 項目</span></summary>
        <div className={`diagnostic-incident-summary ${validationRunbookTone(diagnostics)}`}>
          {diagnostics.validationRunbook.summary}
        </div>
        <div className={`diagnostic-incident ${validationRunbookTone(diagnostics)}`}>
          <strong>非公開検証の手順</strong>
          <span>{diagnostics.validationRunbook.nextAction}</span>
          <em>
            合格 {diagnostics.validationRunbook.passCount} / 警告 {diagnostics.validationRunbook.warningCount} /{" "}
            不合格 {diagnostics.validationRunbook.failCount} / 保留 {diagnostics.validationRunbook.pendingCount}
          </em>
        </div>
        {diagnostics.validationRunbook.items.map((item) => (
          <div key={item.id} className={`diagnostic-incident ${validationItemTone(item.status)}`}>
            <strong>{item.title}</strong>
            <span>{item.detail}</span>
            <em>{item.action}</em>
          </div>
        ))}
      </details>
      <details className="diagnostic-details">
        <summary>実機検証の証跡 <span>{diagnostics.validationEvidence.totalRuns} 件</span></summary>
        <div className={`diagnostic-incident-summary ${validationEvidenceTone(diagnostics)}`}>
          {diagnostics.validationEvidence.summary}
        </div>
        <div className={`diagnostic-incident ${validationEvidenceTone(diagnostics)}`}>
          <strong>実機検証の証跡</strong>
          <span>{diagnostics.validationEvidence.recommendation}</span>
          <em>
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
          </em>
          <em>証跡フィンガープリント {diagnostics.validationEvidence.fingerprint}</em>
        </div>
        {latestDashboardFreshness ? (
          <div className={`diagnostic-incident ${platformPublishingFreshnessTone(latestDashboardFreshness.status)}`}>
            <strong>検証時ダッシュボードの鮮度</strong>
            <span>{latestDashboardFreshness.summary}</span>
            <em>{latestDashboardFreshness.recommendation}</em>
          </div>
        ) : null}
        {latestRun ? (
          <div className={`diagnostic-incident ${validationRunTone(latestRun.result)}`}>
            <strong>直近の検証実行</strong>
            <span>{latestRun.summary}</span>
            <em>
              {latestRun.devicePlatform} / {latestRun.osVersion} / build {latestRun.appBuild} / {latestRun.networkProfile}
              {diagnostics.validationEvidence.latestRunAgeDays === null
                ? ""
                : ` / ${diagnostics.validationEvidence.latestRunAgeDays}d old`}
              {" / "}
              {latestRun.physicalDevice ? "physical device" : `device ${latestRun.physicalDeviceStatus}`}
            </em>
            <em>実行フィンガープリント {latestRun.fingerprint}</em>
            {validationRunNativeRuntimeLabel(latestRun) ? <em>{validationRunNativeRuntimeLabel(latestRun)}</em> : null}
            {validationRunMonitorHoldLabel(latestRun) ? <em>{validationRunMonitorHoldLabel(latestRun)}</em> : null}
            {validationRunFaceTrackingLabel(latestRun) ? <em>{validationRunFaceTrackingLabel(latestRun)}</em> : null}
            {latestRunAudioLabel ? <em>{latestRunAudioLabel}</em> : null}
            {validationRunChatReadoutLabel(latestRun) ? <em>{validationRunChatReadoutLabel(latestRun)}</em> : null}
            {validationRunQualityAutomationLabel(latestRun) ? <em>{validationRunQualityAutomationLabel(latestRun)}</em> : null}
            {validationRunPlatformPublishingLabel(latestRun) ? <em>{validationRunPlatformPublishingLabel(latestRun)}</em> : null}
          </div>
        ) : null}
      </details>
      <details className="diagnostic-details">
        <summary>実機検証を記録</summary>
        <div className={`diagnostic-incident ${validationItemTone(audioMonitorPreview?.monitorLatencyStatus ?? "warn")}`}>
          <strong>モニター遅延のプレビュー</strong>
          <span>{audioMonitorPreview?.summary ?? "手入力のモニター遅延が無効です。"}</span>
          {audioMonitorPreview ? <em>{audioMonitorPreview.recommendation}</em> : null}
        </div>
        <div className={`diagnostic-incident ${validationItemTone(nativeRuntimePreview.status)}`}>
          <strong>ネイティブ実行環境のプレビュー</strong>
          <span>{nativeRuntimePreview.summary}</span>
          <em>{nativeRuntimePreview.recommendation}</em>
        </div>
        <div className="validation-recorder">
          <div className="protocol-row" role="group" aria-label="検証端末のOS">
            {(["ios", "android"] as StreamValidationDevicePlatform[]).map((platform) => (
              <button
                key={platform}
                className={`segmented-button ${devicePlatform === platform ? "active" : ""}`}
                type="button"
                onClick={() => setDevicePlatform(platform)}
              >
                {platform === "ios" ? "iOS" : "Android"}
              </button>
            ))}
          </div>
          <label className="field">
            <span>端末名</span>
            <input value={deviceName} onChange={(event) => setDeviceName(event.target.value)} />
          </label>
          <label className="field">
            <span>OSバージョン</span>
            <input value={osVersion} onChange={(event) => setOsVersion(event.target.value)} placeholder="iOS 18 / Android 15" />
          </label>
          <label className="field">
            <span>ビルド</span>
            <input value={appBuild} onChange={(event) => setAppBuild(event.target.value)} />
          </label>
          <label className="field">
            <span>回線</span>
            <input value={networkProfile} onChange={(event) => setNetworkProfile(event.target.value)} />
          </label>
          <div>
            <label className="field">
              <span>モニター遅延 ms</span>
              <input
                inputMode="numeric"
                value={monitorLatencyMs}
                onChange={(event) => setMonitorLatencyMs(event.target.value)}
                placeholder="120"
                aria-invalid={manualLatency.invalid}
                aria-describedby={manualLatency.invalid ? monitorLatencyErrorId : undefined}
              />
            </label>
            {manualLatency.invalid ? <p className="field-note" id={monitorLatencyErrorId} role="alert">{invalidMonitorLatencyMessage}</p> : null}
          </div>
          <div>
            <label className="field">
              <span>モニター経路のメモ</span>
              <input
                value={monitorTuningNote}
                onChange={(event) => setMonitorTuningNote(event.target.value)}
                placeholder="有線を基準 / Bluetoothは確認済み"
              />
            </label>
          </div>
          <div className="protocol-row" role="group" aria-label="検証結果">
            {(["pass", "warn", "fail"] as StreamValidationRunResult[]).map((item) => (
              <button
                key={item}
                className={`segmented-button ${result === item ? "active" : ""}`}
                type="button"
                onClick={() => setResult(item)}
              >
                {item === "pass" ? "合格" : item === "warn" ? "警告" : "不合格"}
              </button>
            ))}
          </div>
          <button className="secondary-action compact-action diagnostic-export" type="button" disabled={manualLatency.invalid} onClick={record}>
            <ShieldCheck size={15} />
            証跡を記録
          </button>
          <button
            className="secondary-action compact-action diagnostic-export"
            type="button"
            disabled={diagnostics.validationEvidence.totalRuns === 0}
            onClick={() => {
              if (window.confirm("この端末に保存されている実機検証の証跡を消去しますか?")) {
                onClearStreamValidationRuns();
              }
            }}
          >
            <RotateCcw size={15} />
            証跡を消去
          </button>
        </div>
      </details>
    </>
  );
};

const validationRunResultFromDiagnostics = (diagnostics: StreamDiagnostics): StreamValidationRunResult =>
  diagnostics.validation.status === "ready" ? "pass" : diagnostics.validation.status === "blocked" ? "fail" : "warn";

const validationEvidenceTone = (diagnostics: StreamDiagnostics): "pass" | "warn" | "fail" =>
  diagnostics.validationEvidence.status === "ready"
    ? "pass"
    : diagnostics.validationEvidence.status === "failing"
      ? "fail"
      : "warn";

const validationRunbookTone = (diagnostics: StreamDiagnostics): "pass" | "warn" | "fail" =>
  diagnostics.validationRunbook.status === "complete"
    ? "pass"
    : diagnostics.validationRunbook.status === "blocked"
      ? "fail"
      : "warn";

const rehearsalTone = (diagnostics: StreamDiagnostics): "pass" | "warn" | "fail" =>
  diagnostics.rehearsal.status === "ready" ? "pass" : diagnostics.rehearsal.status === "blocked" ? "fail" : "warn";

const validationRunTone = (result: StreamValidationRunResult): "pass" | "warn" | "fail" =>
  result === "pass" ? "pass" : result === "fail" ? "fail" : "warn";

const platformPublishingFreshnessTone = (status: PlatformPublishingFreshnessStatus): "pass" | "warn" | "fail" =>
  status === "fresh" || status === "not-applicable" ? "pass" : status === "invalid" ? "fail" : "warn";

const publicLaunchChecklistTone = (status: PublicLaunchChecklistItemStatus): "pass" | "warn" | "fail" => status;

const validationRunNativeRuntimeLabel = (run: StreamValidationRun): string | null =>
  run.nativeRuntime
    ? `native ${run.nativeRuntime.status} / ${run.nativeRuntime.platform} / publisher ${run.nativeRuntime.publisherState || "-"} / queue ${run.nativeRuntime.queuedItems}/${run.nativeRuntime.cacheSize} / ${nativeOverlayProofMetricLabel({
        appliedCount: run.nativeRuntime.compositionAppliedCount,
        skippedCount: run.nativeRuntime.compositionSkippedCount,
        skippedKinds: run.nativeRuntime.compositionSkippedKinds
      })} / ${liveRenderGraphMetricLabel(run.nativeRuntime)} / ${live2dPoseMetricLabel(run.nativeRuntime)} / vrm ${run.nativeRuntime.vrmActivePoseCount}/${run.nativeRuntime.vrmSourceCount} active payloads ${run.nativeRuntime.vrmPosePayloadCount} renderer ${run.nativeRuntime.vrmRendererStatus} ${run.nativeRuntime.vrmRenderedSourceCount}/${run.nativeRuntime.vrmSourceCount} models ${run.nativeRuntime.vrmModelLoadedCount} bones ${run.nativeRuntime.vrmHumanoidBoneCount} expressions ${run.nativeRuntime.vrmExpressionCount} ${vrmRenderabilityMetricLabel(run.nativeRuntime)} pose ${run.nativeRuntime.vrmPoseBoneAppliedCount}/${run.nativeRuntime.vrmPoseBoneCount} bones ${run.nativeRuntime.vrmPoseExpressionAppliedCount}/${run.nativeRuntime.vrmPoseExpressionCount} expressions / ${vrmRenderTelemetryMetricLabel(run.nativeRuntime)} / continuity ${run.nativeRuntime.continuityStatus} incidents ${run.nativeRuntime.videoStallCount} video ${run.nativeRuntime.audioStallCount} audio max ${run.nativeRuntime.maxVideoStallDurationMs}ms/${run.nativeRuntime.maxAudioStallDurationMs}ms / A/V ${run.nativeRuntime.avSyncStatus} ${run.nativeRuntime.avSyncSkewMs}ms max ${run.nativeRuntime.avSyncMaxAbsSkewMs}ms incidents ${run.nativeRuntime.avSyncIncidentCount} critical ${run.nativeRuntime.avSyncCriticalIncidentCount}`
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

const LiveCaptionPanel = ({
  liveCaption,
  cues,
  onSettingsChange,
  onClear,
  onTestCue
}: {
  liveCaption: LiveCaptionState;
  cues: CaptionOverlayCue[];
  onSettingsChange(settings: Partial<LiveCaptionSettings>): void;
  onClear(): void;
  onTestCue(): void;
}) => {
  const latestCue = cues.at(-1);
  const languageId = useId();
  const language = useCaptionLanguageEditor(liveCaption.settings.language, (value) => onSettingsChange({ language: value }));
  return (
    <section className="panel">
      <PanelTitle icon={<Mic size={18} />} title="ライブ字幕" />
      <div className="segmented">
        <button
          className={`segmented-button ${liveCaption.settings.enabled ? "active" : ""}`}
          type="button"
          onClick={() => onSettingsChange({ enabled: !liveCaption.settings.enabled })}
        >
          <span>{liveCaption.settings.enabled ? "字幕ON" : "字幕OFF"}</span>
        </button>
        <span className={`chat-source-status ${liveCaption.status}`}>{liveCaptionStatusLabels[liveCaption.status] ?? liveCaption.status}</span>
      </div>
      <form className="field" onSubmit={(event) => {
        event.preventDefault();
        language.apply();
      }}>
        <label htmlFor={languageId}>認識言語</label>
        <input
          id={languageId}
          value={language.value}
          onChange={(event) => language.edit(event.target.value)}
          aria-invalid={language.invalid}
          aria-describedby={language.invalid ? `${languageId}-error` : undefined}
          autoCapitalize="none"
          spellCheck={false}
        />
        <button className="secondary-action" type="submit" disabled={!language.changed}>言語を適用</button>
        {language.invalid ? <span id={`${languageId}-error`} role="alert">言語タグが無効です。</span> : null}
      </form>
      <SpeechSlider
        label="字幕の最大文字数"
        value={liveCaption.settings.maxCueLength}
        min={40}
        max={320}
        step={10}
        onChange={(maxCueLength) => onSettingsChange({ maxCueLength })}
      />
      <SpeechSlider
        label="表示秒数"
        value={Math.round(liveCaption.settings.staleCueMillis / 1000)}
        min={2}
        max={30}
        step={1}
        onChange={(seconds) => onSettingsChange({ staleCueMillis: seconds * 1000 })}
      />
      <div className="segmented">
        <button
          className={`segmented-button ${liveCaption.settings.interimResults ? "active" : ""}`}
          type="button"
          onClick={() => onSettingsChange({ interimResults: !liveCaption.settings.interimResults })}
        >
          <span>{liveCaption.settings.interimResults ? "途中結果ON" : "途中結果OFF"}</span>
        </button>
        <button className="segmented-button" type="button" disabled={!liveCaption.settings.enabled} onClick={onTestCue}>
          <span>テスト字幕</span>
        </button>
        <button className="segmented-button" type="button" disabled={liveCaption.cues.length === 0 && !liveCaption.testCue} onClick={onClear}>
          <span>クリア</span>
        </button>
      </div>
      {liveCaption.errorMessage ? <span className="chat-network-message">{liveCaption.errorMessage}</span> : null}
      <div className="chat-history">
        {latestCue ? (
          <div className="chat-history-row">
            <strong>{latestCue.speaker || "字幕"}</strong>
            <span>{latestCue.text}</span>
          </div>
        ) : (
          <span className="muted">字幕履歴はありません。</span>
        )}
      </div>
    </section>
  );
};

const ChatReaderPanel = ({
  chatReader,
  chatReadoutStopStatus,
  platformChat,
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
  const [body, setBody] = useState("いい配信ですね!");
  const [mutedWords, setMutedWords] = useState(chatReader.settings.mutedWords.join(", "));
  const readToggleRef = useRef<HTMLButtonElement>(null);
  const retryHadFocus = useRef(false);
  const readoutStopMessage = localizeChatSpeechStopText(getChatSpeechStopMessage(chatReadoutStopStatus));
  const readoutStopAnnouncement = localizeChatSpeechStopText(useChatSpeechStopAnnouncement(chatReadoutStopStatus));
  const readoutStopAnnouncementId = useId();
  const canRetryReadoutStop = chatReadoutStopStatus === "unconfirmed";

  useLayoutEffect(() => {
    if (chatReadoutStopStatus !== "idle") return;
    if (retryHadFocus.current && document.activeElement === document.body && document.hasFocus()) {
      readToggleRef.current?.focus({ preventScroll: true });
    }
    retryHadFocus.current = false;
  }, [chatReadoutStopStatus]);
  const platformStatus = getPlatformChatConnectionStatus(platformChat);
  const isNetworkConnected = platformChatConnection.phase === "connected" || platformChatConnection.phase === "connecting";
  const oauthClientId = platformChat.platform === "youtube" ? platformChatOAuth.youtubeClientId : platformChatOAuth.twitchClientId;
  const oauthRedirectUri = platformChat.platform === "youtube" ? platformChatOAuth.youtubeRedirectUri : platformChatOAuth.twitchRedirectUri;
  const oauthClientKey = platformChat.platform === "youtube" ? "youtubeClientId" : "twitchClientId";
  const oauthRedirectKey = platformChat.platform === "youtube" ? "youtubeRedirectUri" : "twitchRedirectUri";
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
    <section className="control-panel">
      <PanelTitle icon={<MessageCircle size={18} />} title="コメント読み上げ" />
      <span className="chat-readout-live-status" id={readoutStopAnnouncementId} role="status">{readoutStopAnnouncement}</span>
      <div className="chat-reader-status">
        <button
          className={`segmented-button ${chatReader.settings.enabled ? "active" : ""}`}
          type="button"
          ref={readToggleRef}
          onClick={() => onSettingsChange({ enabled: !chatReader.settings.enabled })}
        >
          <Volume2 size={16} />
          <span>{chatReader.settings.enabled ? "読み上げON" : "読み上げOFF"}</span>
        </button>
        <span>待機 {chatReader.queue.length} 件</span>
        <button
          className="secondary-action compact-action"
          type="button"
          disabled={chatReader.queue.length === 0 && chatReader.history.length === 0}
          onClick={() => {
            if (window.confirm("この端末の読み上げ待ちと直近のコメントを消去しますか?")) {
              onClearComments();
            }
          }}
        >
          <RotateCcw size={15} />
          クリア
        </button>
      </div>
      {chatReadoutStopStatus !== "idle" ? (
        <div className="chat-readout-recovery">
          <span aria-hidden="true">{readoutStopMessage}</span>
          <button
            className="secondary-action compact-action"
            type="button"
            aria-disabled={!canRetryReadoutStop}
            aria-describedby={chatReadoutStopStatus === "stalled" ? readoutStopAnnouncementId : undefined}
            onClick={() => {
              if (canRetryReadoutStop) onSettingsChange({ enabled: false });
            }}
            onFocus={() => { retryHadFocus.current = true; }}
            onBlur={(event) => {
              if (event.relatedTarget) retryHadFocus.current = false;
            }}
          >
            <RotateCcw size={15} aria-hidden="true" />
            停止を再試行
          </button>
        </div>
      ) : null}

      <label className="field">
        <span>投稿者</span>
        <input value={author} onChange={(event) => setAuthor(event.target.value)} />
      </label>
      <label className="field">
        <span>コメント</span>
        <input value={body} onChange={(event) => setBody(event.target.value)} onKeyDown={(event) => event.key === "Enter" && submit()} />
      </label>
      <button className="secondary-action chat-submit" type="button" onClick={submit}>
        テスト読み上げ
      </button>

      <div className="chat-platform-panel">
        <div className="chat-platform-row">
          <button
            className={`segmented-button ${platformChat.enabled ? "active" : ""}`}
            type="button"
            onClick={() => onPlatformChatSettingsChange({ enabled: !platformChat.enabled })}
          >
            <Radio size={15} />
            <span>{platformChat.enabled ? "配信先チャットON" : "配信先チャットOFF"}</span>
          </button>
          <span className={`chat-source-status ${platformStatus.status}`}>{platformStatus.label}</span>
        </div>
        <div className="protocol-row">
          <button
            className={`segmented-button ${platformChat.platform === "youtube" ? "active" : ""}`}
            type="button"
            onClick={() => onPlatformChatSettingsChange({ platform: "youtube" })}
          >
            YouTube
          </button>
          <button
            className={`segmented-button ${platformChat.platform === "twitch" ? "active" : ""}`}
            type="button"
            onClick={() => onPlatformChatSettingsChange({ platform: "twitch" })}
          >
            Twitch
          </button>
        </div>
        <div className="chat-oauth-panel">
          <label className="field">
            <span>OAuthクライアントID</span>
            <input
              autoComplete="off"
              value={oauthClientId}
              onChange={(event) => onPlatformChatOAuthChange({ [oauthClientKey]: event.target.value })}
            />
          </label>
          <label className="field">
            <span>リダイレクトURI</span>
            <input value={oauthRedirectUri} onChange={(event) => onPlatformChatOAuthChange({ [oauthRedirectKey]: event.target.value })} />
          </label>
          <div className="chat-platform-row">
            <span className={`chat-source-status ${platformChatOAuthFlow?.platform === platformChat.platform ? "connecting" : "idle"}`}>
              {platformChatOAuthFlow?.platform === platformChat.platform ? "OAuth認可待ち" : "OAuth未開始"}
            </span>
            <button className="secondary-action compact-action" type="button" disabled={platformApiBusy} onClick={onPlatformChatOAuthStart}>
              <ShieldCheck size={15} />
              OAuth認可を開始
            </button>
          </div>
          {platformChat.platform === "twitch" ? (
            <div className="chat-platform-row chat-device-row">
              <span className={`chat-source-status ${twitchDeviceOAuthFlow ? "connecting" : "idle"}`}>
                {twitchDeviceOAuthFlow ? `デバイスコード ${twitchDeviceOAuthFlow.userCode}` : "デバイスOAuth未開始"}
              </span>
              <button className="secondary-action compact-action" type="button" disabled={platformApiBusy} onClick={onTwitchDeviceOAuthStart}>
                デバイスOAuth
              </button>
              <button
                className="secondary-action compact-action"
                type="button"
                disabled={platformApiBusy || !twitchDeviceOAuthFlow}
                onClick={onTwitchDeviceOAuthPoll}
              >
                確認
              </button>
            </div>
          ) : null}
          <label className="field">
            <span>コールバックURL</span>
            <input
              autoComplete="off"
              type="password"
              value={platformChatOAuth.callbackUrl}
              onChange={(event) => onPlatformChatOAuthChange({ callbackUrl: event.target.value })}
            />
          </label>
          <button className="secondary-action compact-action chat-ingest-action" type="button" disabled={platformApiBusy} onClick={onPlatformChatOAuthCallbackApply}>
            OAuthコールバックを適用
          </button>
          <span className="chat-network-message">{platformApiOperationLabel ? `${platformApiOperationLabel}を実行中。${platformChatOAuthStatus}` : platformChatOAuthStatus}</span>
          <button className="secondary-action compact-action chat-ingest-action" type="button" disabled={platformApiBusy} onClick={onPlatformStreamKeyApply}>
            <KeyRound size={15} />
            {streamKeyOperationInfo.actionLabel}
          </button>
          <span className="chat-network-message">{streamKeyOperationInfo.description}</span>
          <span className="chat-network-message">{platformApiOperationLabel ? `${platformApiOperationLabel}を実行中。${platformStreamKeyStatus}` : platformStreamKeyStatus}</span>
        </div>
        {platformChat.platform === "youtube" ? (
          <>
            <label className="field">
              <span>ライブチャットID</span>
              <input
                value={platformChat.youtubeLiveChatId}
                onChange={(event) => onPlatformChatSettingsChange({ youtubeLiveChatId: event.target.value })}
              />
            </label>
            <label className="field">
              <span>アクセストークン</span>
              <input
                autoComplete="off"
                type="password"
                value={platformChatAuth.youtubeAccessToken}
                onChange={(event) => onPlatformChatAuthChange({ youtubeAccessToken: event.target.value })}
              />
            </label>
          </>
        ) : (
          <>
            <label className="field">
              <span>Twitchチャンネル</span>
              <input value={platformChat.twitchChannel} onChange={(event) => onPlatformChatSettingsChange({ twitchChannel: event.target.value })} />
            </label>
            <label className="field">
              <span>Twitchログイン名</span>
              <input
                autoComplete="off"
                value={platformChatAuth.twitchLogin}
                onChange={(event) => onPlatformChatAuthChange({ twitchLogin: event.target.value })}
              />
            </label>
            <label className="field">
              <span>アクセストークン</span>
              <input
                autoComplete="off"
                type="password"
                value={platformChatAuth.twitchOauthToken}
                onChange={(event) => onPlatformChatAuthChange({ twitchOauthToken: event.target.value })}
              />
            </label>
          </>
        )}
        <div className="chat-platform-row">
          <span className={`chat-source-status ${platformChatConnection.phase}`}>{platformChatConnection.label}</span>
          <button
            className="secondary-action compact-action"
            type="button"
            disabled={!platformChat.enabled}
            onClick={isNetworkConnected ? onPlatformChatDisconnect : onPlatformChatConnect}
          >
            <Wifi size={15} />
            {isNetworkConnected ? "切断" : "接続"}
          </button>
        </div>
        <span className="chat-network-message">{redactDisplayText(platformChatConnection.message)}</span>
        <button className="secondary-action compact-action chat-ingest-action" type="button" disabled={!platformChat.enabled} onClick={onPlatformChatSampleIngest}>
          <MessageCircle size={15} />
          配信先チャットをテスト
        </button>
      </div>

      <SpeechSlider label="読み上げ速度" value={chatReader.settings.rate} min={0.5} max={1.5} step={0.05} onChange={(rate) => onSettingsChange({ rate })} />
      <SpeechSlider label="声の高さ" value={chatReader.settings.pitch} min={0.5} max={1.5} step={0.05} onChange={(pitch) => onSettingsChange({ pitch })} />
      <SpeechSlider label="音量" value={chatReader.settings.volume} min={0} max={1} step={0.05} onChange={(volume) => onSettingsChange({ volume })} />
      <SpeechSlider
        label="最大文字数"
        value={chatReader.settings.maxMessageLength}
        min={40}
        max={240}
        step={10}
        onChange={(maxMessageLength) => onSettingsChange({ maxMessageLength })}
      />
      <SpeechSlider
        label="待機件数の上限"
        value={chatReader.settings.maxQueueLength}
        min={4}
        max={24}
        step={1}
        onChange={(maxQueueLength) => onSettingsChange({ maxQueueLength })}
      />
      <SpeechSlider
        label="重複判定の秒数"
        value={chatReader.settings.duplicateWindowSeconds}
        min={0}
        max={120}
        step={5}
        onChange={(duplicateWindowSeconds) => onSettingsChange({ duplicateWindowSeconds })}
      />
      <SpeechSlider
        label="投稿者ごとの毎分上限"
        value={chatReader.settings.maxMessagesPerAuthorPerMinute}
        min={1}
        max={30}
        step={1}
        onChange={(maxMessagesPerAuthorPerMinute) => onSettingsChange({ maxMessagesPerAuthorPerMinute })}
      />
      <div className="monitor-row">
        <button
          className={`segmented-button ${chatReader.settings.redactUrls ? "active" : ""}`}
          type="button"
          onClick={() => onSettingsChange({ redactUrls: !chatReader.settings.redactUrls })}
        >
          URLを伏字
        </button>
        <button
          className={`segmented-button ${chatReader.settings.skipCommandMessages ? "active" : ""}`}
          type="button"
          onClick={() => onSettingsChange({ skipCommandMessages: !chatReader.settings.skipCommandMessages })}
        >
          コマンドをスキップ
        </button>
      </div>
      <div className="monitor-row">
        <button
          className={`segmented-button ${chatReader.settings.moderationEnabled ? "active" : ""}`}
          type="button"
          onClick={() => onSettingsChange({ moderationEnabled: !chatReader.settings.moderationEnabled })}
        >
          スパム対策
        </button>
        <button
          className={`segmented-button ${chatReader.settings.blockLinkMessages ? "active" : ""}`}
          type="button"
          onClick={() => onSettingsChange({ blockLinkMessages: !chatReader.settings.blockLinkMessages })}
        >
          リンクをブロック
        </button>
        <button
          className={`segmented-button ${chatReader.settings.blockExcessiveCaps ? "active" : ""}`}
          type="button"
          onClick={() => onSettingsChange({ blockExcessiveCaps: !chatReader.settings.blockExcessiveCaps })}
        >
          大文字連投をブロック
        </button>
      </div>

      <label className="field">
        <span>ミュートワード</span>
        <input value={mutedWords} onChange={(event) => updateMutedWords(event.target.value)} />
      </label>

      <ChatPronunciationControls settings={chatReader.settings} onSettingsChange={onSettingsChange} />

      <div className="chat-history" aria-label="直近のコメント">
        {chatReader.history.length === 0 ? (
          <span className="chat-empty">コメントはまだありません</span>
        ) : (
          chatReader.history.slice(0, 4).map((message) => {
            const isPinned = chatReader.pinnedMessage?.id === message.id;
            const muted = isAuthorMuted(message.author, chatReader.settings.mutedAuthors);
            return (
              <span key={message.id} className={`chat-history-row${isPinned ? " pinned" : ""}`}>
                <strong>{message.author}</strong>
                <span>{message.body}</span>
                <span className="chat-history-actions">
                  <ChatAuthorMuteButton author={message.author} settings={chatReader.settings} onSettingsChange={onSettingsChange} />
                  <button
                    className="chat-pin-button"
                    type="button"
                    disabled={muted}
                    aria-pressed={isPinned}
                    onClick={() => (isPinned ? onUnpin() : onPin(message.id))}
                  >
                    {isPinned ? "固定を解除" : "固定"}
                  </button>
                </span>
              </span>
            );
          })
        )}
      </div>
    </section>
  );
};

type BrowserAvatarRigInferenceInput = WebAvatarAutoRigInput;

const resolveBrowserAvatarRigInferenceInput = (uri: string): Promise<BrowserAvatarRigInferenceInput> => {
  const trimmedUri = uri.trim();
  if (!trimmedUri || typeof window === "undefined" || typeof window.Image !== "function") {
    return Promise.resolve({});
  }

  return loadBrowserAvatarRigInferenceInput(trimmedUri, false).then((result) => {
    if (result.analysisReadable || !isCrossOriginHttpUri(trimmedUri)) {
      return result.input;
    }
    return loadBrowserAvatarRigInferenceInput(trimmedUri, true).then((retry) =>
      retry.analysisReadable ? retry.input : result.input
    );
  });
};

const loadBrowserAvatarRigInferenceInput = (
  uri: string,
  anonymousCors: boolean
): Promise<{
  input: BrowserAvatarRigInferenceInput;
  analysisReadable: boolean;
}> =>
  new Promise((resolve) => {
    const image = new window.Image();
    if (anonymousCors) {
      image.crossOrigin = "anonymous";
    }
    image.onload = () => {
      const imageAspectRatio = image.naturalWidth > 0 && image.naturalHeight > 0 ? image.naturalWidth / image.naturalHeight : null;
      if (!imageAspectRatio || typeof document === "undefined") {
        resolve({
          input: imageAspectRatio === null ? {} : { imageAspectRatio },
          analysisReadable: false
        });
        return;
      }
      try {
        const maxAnalysisSize = 512;
        const scale = Math.min(1, maxAnalysisSize / Math.max(image.naturalWidth, image.naturalHeight));
        const width = Math.max(1, Math.round(image.naturalWidth * scale));
        const height = Math.max(1, Math.round(image.naturalHeight * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) {
          resolve({ input: { imageAspectRatio }, analysisReadable: false });
          return;
        }
        context.drawImage(image, 0, 0, width, height);
        detectBrowserAvatarLandmarkAnalysis(canvas, width, height)
          .then((landmarkAnalysis) => {
            try {
              const imageData = context.getImageData(0, 0, width, height);
              const imageAnalysis = analyzeAvatarIllustrationAlphaMask({
                width,
                height,
                data: imageData.data
              });
              const pixelLandmarkAnalysis = createAvatarIllustrationLandmarkAnalysisFromPixelFeatures({
                width,
                height,
                data: imageData.data,
                foregroundBounds: imageAnalysis?.foregroundBounds ?? null
              });
              resolve({
                input: createBrowserAvatarRigInferenceInput(
                  imageAspectRatio,
                  imageAnalysis,
                  refineStillImageAutoRigAnchors(
                    imageData,
                    selectAvatarIllustrationLandmarkAnalysis(landmarkAnalysis, pixelLandmarkAnalysis),
                    imageAnalysis?.foregroundBounds
                  )
                ),
                analysisReadable: true
              });
            } catch {
              resolve({
                input: createBrowserAvatarRigInferenceInput(imageAspectRatio, null, landmarkAnalysis),
                analysisReadable: Boolean(landmarkAnalysis)
              });
            }
          })
          .catch(() => {
            try {
              const imageData = context.getImageData(0, 0, width, height);
              const imageAnalysis = analyzeAvatarIllustrationAlphaMask({
                width,
                height,
                data: imageData.data
              });
              const pixelLandmarkAnalysis = createAvatarIllustrationLandmarkAnalysisFromPixelFeatures({
                width,
                height,
                data: imageData.data,
                foregroundBounds: imageAnalysis?.foregroundBounds ?? null
              });
              resolve({
                input: createBrowserAvatarRigInferenceInput(
                  imageAspectRatio,
                  imageAnalysis,
                  refineStillImageAutoRigAnchors(imageData, pixelLandmarkAnalysis, imageAnalysis?.foregroundBounds)
                ),
                analysisReadable: true
              });
            } catch {
              resolve({ input: { imageAspectRatio }, analysisReadable: false });
            }
          });
      } catch {
        resolve({ input: { imageAspectRatio }, analysisReadable: false });
      }
    };
    image.onerror = () => resolve({ input: {}, analysisReadable: false });
    image.src = uri;
  });

const createBrowserAvatarRigInferenceInput = (
  imageAspectRatio: number,
  imageAnalysis: BrowserAvatarRigInferenceInput["imageAnalysis"],
  landmarkAnalysis: BrowserAvatarRigInferenceInput["landmarkAnalysis"]
): BrowserAvatarRigInferenceInput => ({
  imageAspectRatio,
  ...(imageAnalysis ? { imageAnalysis } : {}),
  ...(landmarkAnalysis ? { landmarkAnalysis } : {})
});

interface BrowserFaceDetector {
  detect(image: HTMLCanvasElement): Promise<BrowserDetectedFace[]>;
}

interface BrowserFaceDetectorConstructor {
  new (options?: { fastMode?: boolean; maxDetectedFaces?: number }): BrowserFaceDetector;
}

interface BrowserDetectedFace {
  boundingBox: {
    x?: number;
    y?: number;
    left?: number;
    top?: number;
    width?: number;
    height?: number;
  };
  landmarks?: BrowserDetectedFaceLandmark[] | null;
}

interface BrowserDetectedFaceLandmark {
  type?: string;
  locations?: BrowserDetectedFacePoint[] | null;
}

interface BrowserDetectedFacePoint {
  x?: number;
  y?: number;
}

let browserFaceDetector: BrowserFaceDetector | null = null;
let browserFaceDetectorInitialized = false;

const detectBrowserAvatarLandmarkAnalysis = async (
  canvas: HTMLCanvasElement,
  width: number,
  height: number
): Promise<BrowserAvatarRigInferenceInput["landmarkAnalysis"]> => {
  const detector = getBrowserFaceDetector();
  if (!detector) {
    return null;
  }
  try {
    const faces = await detector.detect(canvas);
    const detectorFaces = faces.map((face): AvatarIllustrationDetectorFace => ({
      boundingBox: {
        x: finiteBrowserNumber(face.boundingBox.x, finiteBrowserNumber(face.boundingBox.left, 0)),
        y: finiteBrowserNumber(face.boundingBox.y, finiteBrowserNumber(face.boundingBox.top, 0)),
        width: finiteBrowserNumber(face.boundingBox.width, 0),
        height: finiteBrowserNumber(face.boundingBox.height, 0)
      },
      landmarks: (face.landmarks ?? []).map((landmark) => ({
        type: landmark.type ?? "unknown",
        locations: (landmark.locations ?? []).map((point) => ({
          x: finiteBrowserNumber(point.x, Number.NaN),
          y: finiteBrowserNumber(point.y, Number.NaN),
          confidence: 0.82
        }))
      }))
    }));
    return createAvatarIllustrationLandmarkAnalysisFromDetector({ width, height, faces: detectorFaces });
  } catch {
    return null;
  }
};

const getBrowserFaceDetector = (): BrowserFaceDetector | null => {
  if (browserFaceDetectorInitialized) {
    return browserFaceDetector;
  }
  browserFaceDetectorInitialized = true;
  if (typeof window === "undefined") {
    return null;
  }
  const FaceDetector = (window as Window & typeof globalThis & { FaceDetector?: BrowserFaceDetectorConstructor }).FaceDetector;
  if (typeof FaceDetector !== "function") {
    return null;
  }
  try {
    browserFaceDetector = new FaceDetector({ fastMode: false, maxDetectedFaces: 1 });
  } catch {
    browserFaceDetector = null;
  }
  return browserFaceDetector;
};

const finiteBrowserNumber = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const isCrossOriginHttpUri = (uri: string): boolean => {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    const parsed = new URL(uri, window.location.href);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.origin !== window.location.origin;
  } catch {
    return false;
  }
};

interface ProgramPreviewProps {
  scene: SceneDocument;
  rigControl?: RigControl;
  layeredRigAssets: ReadonlyMap<string, LayeredRigSessionAsset>;
  quality: StudioProfile["quality"];
  selectedSourceId: string;
  chatMessages: ReturnType<typeof selectRichChatOverlayMessages>;
  captions: CaptionOverlayCue[];
  captionsEnabled: boolean;
  nowMs: number;
  transitionPreview: SceneTransitionPreview | null;
  onSelectSource(sourceId: string): void;
}

const ProgramPreview = ({
  scene,
  layeredRigAssets,
  rigControl,
  quality,
  selectedSourceId,
  chatMessages,
  captions,
  captionsEnabled,
  nowMs,
  transitionPreview,
  onSelectSource
}: ProgramPreviewProps) => {
  const transitionOpacity = useSceneTransitionOpacity(transitionPreview);
  const portrait = quality.height > quality.width;
  return (
    <div className="program-preview">
      <div className="preview-toolbar">
        <span>{scene.name}</span>
        <span>
          {quality.width}x{quality.height} / {quality.fps}fps
        </span>
      </div>
      <div
        className={`program-stage ${portrait ? "portrait" : "landscape"}`}
        style={{ aspectRatio: `${quality.width} / ${quality.height}` }}
        aria-label={`プログラム出力プレビュー ${quality.width}x${quality.height} ${portrait ? "縦向き" : "横向き"}`}
      >
        <ScenePreviewLayer
          scene={scene}
          layeredRigAssets={layeredRigAssets}
          rigControl={rigControl}
          selectedSourceId={selectedSourceId}
          chatMessages={chatMessages}
          captions={captions}
          captionsEnabled={captionsEnabled}
          nowMs={nowMs}
          interactive
          onSelectSource={onSelectSource}
        />
        {transitionPreview && transitionOpacity > 0 ? (
          <div className="program-transition-layer" style={{ opacity: transitionOpacity }} aria-hidden="true">
            <ScenePreviewLayer
              scene={transitionPreview.scene}
              layeredRigAssets={layeredRigAssets}
              chatMessages={chatMessages}
              captions={captions}
              captionsEnabled={captionsEnabled}
              nowMs={nowMs}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
};

const ScenePreviewLayer = ({
  scene,
  layeredRigAssets,
  rigControl,
  selectedSourceId = "",
  chatMessages,
  captions,
  captionsEnabled,
  nowMs,
  interactive = false,
  onSelectSource
}: {
  scene: SceneDocument;
  rigControl?: RigControl;
  layeredRigAssets: ReadonlyMap<string, LayeredRigSessionAsset>;
  selectedSourceId?: string;
  chatMessages: ReturnType<typeof selectRichChatOverlayMessages>;
  captions: CaptionOverlayCue[];
  captionsEnabled: boolean;
  nowMs: number;
  interactive?: boolean;
  onSelectSource?(sourceId: string): void;
}) => {
  const nodes = new Map(toRenderGraph(scene, { chatMessages, captions, captionsEnabled, nowMs }).map((node) => [node.id, node]));
  return (
    <>
      {scene.sources.map((source) => {
        const node = nodes.get(source.id);
        // Web preview can show an unassigned rig without enabling any native output.
        if (!node && !(source.kind === "layered-rig" && source.visible)) return null;
        const ownAsset = source.kind === "layered-rig"
          ? layeredRigAssets.get(rigInstanceKey(layeredRigSourceKey(scene.id, source.id), source)) : undefined;
        const rigPreviewUri = source.kind === "layered-rig"
          ? ownAsset?.previewUri ?? layeredRigAssets.get(layeredRigPackageKey(source))?.previewUri : undefined;
        const rigAsset = source.kind === "layered-rig"
          ? ownAsset ?? layeredRigAssets.get(layeredRigPackageKey(source)) : undefined;
        const style = {
          left: `${source.transform.x * 100}%`,
          top: `${source.transform.y * 100}%`,
          width: `${source.transform.width * 100}%`,
          height: `${source.transform.height * 100}%`,
          opacity: source.transform.opacity,
          transform: `rotate(${source.transform.rotation}deg)`
        };
        const className = `program-source ${source.kind} ${source.id === selectedSourceId ? "selected" : ""}`;
        return interactive && onSelectSource ? (
          <button key={source.id} className={className} style={style} type="button" onClick={() => onSelectSource(source.id)}>
            <SourceVisual source={source} node={node} rigPreviewUri={rigPreviewUri} rigAsset={rigAsset}
              rigControl={source.id === selectedSourceId ? rigControl : undefined} />
          </button>
        ) : (
          <div key={source.id} className={className} style={style}>
            <SourceVisual source={source} node={node} rigPreviewUri={rigPreviewUri} rigAsset={rigAsset} />
          </div>
        );
      })}
    </>
  );
};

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
    const timer = window.setInterval(updateOpacity, 16);
    return () => window.clearInterval(timer);
  }, [transitionPreview]);

  return opacity;
};

const SourceVisual = ({
  source,
  node,
  rigPreviewUri,
  rigAsset,
  rigControl
}: {
  source: SceneSource;
  node?: RenderNode;
  rigPreviewUri?: string;
  rigAsset?: LayeredRigSessionAsset;
  rigControl?: RigControl;
}) => {
  if (source.kind === "screen") {
    return (
      <div className="screen-visual">
        <MonitorSmartphone size={32} />
        <span>画面キャプチャ</span>
      </div>
    );
  }

  if (source.kind === "layered-rig") {
    if (!rigPreviewUri) return <span className="layered-rig-stage-badge">レイヤーリグ</span>;
    const still = <LayeredRigStill previewUri={rigPreviewUri} />;
    return rigAsset ? (
      <Suspense fallback={still}>
        <LayeredRigWebGlPreview key={rigAsset.generation} source={source} files={rigAsset.files}
          model={rigAsset.model} previewUri={rigPreviewUri} {...rigControl} />
      </Suspense>
    ) : still;
  }

  if (source.kind === "pngtuber" || source.kind === "live2d" || source.kind === "vrm") {
    const motion = source.motion ?? defaultAvatarMotion();
    const rig = source.kind === "pngtuber" ? source.illustrationRig : defaultAvatarIllustrationRig();
    const eyeClose = Math.min(0.95, Math.max(source.blink, motion.eyeSquint));
    const mouthLevel = Math.max(source.mouthOpen, motion.mouthDeform);
    const bodyTransform = [
      `translate(${motion.shoulderSway * 2.6}%, ${(-motion.bodyBounce + motion.breathing) * 100}px)`,
      `rotate(${motion.bodyLean * 10}deg)`
    ].join(" ");
    const headTransform = [
      `translate(${motion.headX * 100}%, ${motion.headY * 100}%)`,
      `rotate(${motion.headRoll * 18}deg)`,
      `skew(${motion.headYaw * 7 + motion.meshWarp * 4.5}deg, ${-motion.headPitch * 5 + motion.hairSway * 1.8}deg)`,
      `scale(${Math.max(0.84, 1 - Math.abs(motion.headYaw) * 0.08 - motion.depthTilt * 0.045)}, ${Math.max(
        0.9,
        1 - Math.abs(motion.headPitch) * 0.04 + mouthLevel * 0.018
      )})`
    ].join(" ");

    if (source.kind === "pngtuber" && source.imageUri.trim()) {
      return (
        <StillImageAvatarPreview
          imageUri={source.imageUri}
          rig={rig}
          pose={createStillImageMeshPreviewPose(motion, source.blink, source.mouthOpen)}
          imageTransform={`${bodyTransform} ${headTransform}`}
          meshTransform={`${bodyTransform} translate(${motion.headX * 100}%, ${motion.headY * 100}%) rotate(${motion.headRoll * 18}deg)`}
          transformOrigin={`${Math.round(rig.faceCenterX * 100)}% ${Math.round(rig.faceCenterY * 100)}%`}
        />
      );
    }

    return (
      <div className={`avatar-visual ${source.expression}`} style={{ transform: bodyTransform }}>
        <span className="avatar-body" aria-hidden="true" />
        <div className="avatar-head" style={{ transform: headTransform }}>
          <span className="avatar-eye left" style={{ transform: `scaleY(${Math.max(0.1, 1 - eyeClose)})` }} />
          <span className="avatar-eye right" style={{ transform: `scaleY(${Math.max(0.1, 1 - eyeClose)})` }} />
          <span className="avatar-mouth" style={{ height: `${8 + mouthLevel * 34}px` }} />
        </div>
        <span className="avatar-label">{source.kind === "live2d" ? "Live2D" : source.kind === "vrm" ? "VRM" : "PNGTuber"}</span>
      </div>
    );
  }

  if (source.kind === "text") {
    const text = typeof node?.payload.text === "string" ? node.payload.text : source.text;
    const textStyle: CSSProperties = {
      color: source.color,
      fontSize: `${fontSizeForTextSource(source)}px`,
      justifyContent: textSourceJustifyContent(source.align),
      textAlign: source.align,
      backgroundColor: rgbaFromHex(source.backgroundColor, source.backgroundOpacity),
      WebkitTextStroke: source.outlineWidth > 0 ? `${Math.max(1, source.outlineWidth / 2)}px ${source.outlineColor}` : undefined
    };
    const textCopyStyle: CSSProperties = {
      WebkitLineClamp: source.maxLines
    };
    return (
      <span className={`text-visual ${source.mode}`} style={textStyle}>
        <span className="text-visual-copy" style={textCopyStyle}>
          {text}
        </span>
      </span>
    );
  }

  if (source.kind === "chat") {
    return <ChatOverlayVisual source={source} node={node} />;
  }

  if (source.kind === "solid") {
    return <span className="solid-visual" style={{ background: source.color }} />;
  }

  if (source.kind === "image" && source.uri.trim()) {
    return (
      <span className="image-visual still-image">
        <img src={source.uri} alt="" />
      </span>
    );
  }

  return <span className="image-visual">画像</span>;
};

const TextOverlayStatusStrip = ({ status }: { status: TextOverlayRuntimeStatus }) => {
  const previewText = formatTextOverlayPreview(status.previewText);
  const queuedPreviewText = formatTextOverlayPreview(status.queuedPreviewText);
  return (
    <div className="quick-text-status" aria-label="字幕とテキストの表示状況">
      <span>
        <strong>{status.activeSourceCount}</strong>表示中
      </span>
      <span>
        <strong>{status.queuedSourceCount}</strong>待機
      </span>
      <span>
        <strong>{status.pinnedSourceCount}</strong>固定
      </span>
      <span>
        <strong>{formatTextOverlayRemaining(status.remainingMs)}</strong>残り
      </span>
      <span>
        <strong>{formatTextOverlayRemaining(status.nextQueuedRemainingMs)}</strong>次
      </span>
      <span className="quick-text-status-preview" title={status.previewText || undefined}>
        表示: {previewText || "なし"}
      </span>
      <span className="quick-text-status-preview queued" title={status.queuedPreviewText || undefined}>
        次: {queuedPreviewText || "待機なし"}
      </span>
    </div>
  );
};

const StatusPill = ({ label, tone }: { label: string; tone: "live" | "idle" | "bad" }) => (
  <span className={`status-pill ${tone}`}>{label}</span>
);

const AvatarRigQualityPanel = ({ rig }: { rig: AvatarIllustrationRig }) => {
  const summary = createAvatarIllustrationRigTuningSummary(rig);
  const faceTop = clampRigPercent(summary.faceTop);
  const faceBottom = clampRigPercent(summary.faceBottom);
  const faceBandStyle: CSSProperties = {
    top: `${faceTop}%`,
    height: `${Math.max(6, faceBottom - faceTop)}%`
  };
  const issue = summary.issues[0] ?? "リグの検証準備が整いました。";

  return (
    <div className={`avatar-rig-quality ${summary.grade}`} aria-label="PNGTuber リグ品質">
      <div className="rig-quality-head">
        <span>リグ品質</span>
        <strong>{summary.highFidelityScore}/100</strong>
      </div>
      <div className="rig-quality-body">
        <div className="rig-map" aria-hidden="true">
          <span className="rig-face-band" style={faceBandStyle} />
          <RigMapAnchor label="F" title="顔の中心" x={rig.faceCenterX} y={rig.faceCenterY} />
          <RigMapAnchor label="L" x={rig.leftEyeX} y={rig.eyeLineY} />
          <RigMapAnchor label="R" x={rig.rightEyeX} y={rig.eyeLineY} />
          <RigMapAnchor label="M" x={rig.mouthCenterX} y={rig.mouthLineY} />
          <RigMapLine label="H" title="生え際" value={rig.hairLineY} side="left" />
          <RigMapLine label="E" title="目のライン" value={rig.eyeLineY} />
          <RigMapLine label="M" title="口のライン" value={rig.mouthLineY} side="left" />
          <RigMapLine label="S" title="肩のライン" value={rig.shoulderLineY} />
        </div>
        <div className="rig-score-list">
          <RigScoreBar label="パーツ分離" score={summary.partSeparationScore} />
          <RigScoreBar label="奥行き" score={summary.depthContinuityScore} />
          <RigScoreBar label="意味分類" score={summary.semanticSegmentScore} />
          <RigScoreBar label="目・口" score={summary.eyeMouthSegmentScore} />
          <RigScoreBar label="アンカー" score={summary.horizontalAnchorScore} />
          <RigScoreBar label={rig.deformationMode === "mesh-v1" ? "メッシュ" : "分割"} score={summary.meshContractScore} />
        </div>
      </div>
      <p className="rig-quality-message">{issue}</p>
    </div>
  );
};

const RigMapLine = ({
  label,
  title,
  value,
  side = "right"
}: {
  label: string;
  title: string;
  value: number;
  side?: "left" | "right";
}) => (
  <span className={`rig-map-line ${side}`} title={title} style={{ top: `${clampRigPercent(value)}%` }}>
    {side === "left" ? <b>{label}</b> : null}
    <i />
    {side === "right" ? <b>{label}</b> : null}
  </span>
);

const RigMapAnchor = ({ label, title, x, y }: { label: string; title?: string; x: number; y: number }) => (
  <span
    className="rig-map-anchor"
    data-anchor={label}
    title={title}
    style={{ left: `${clampRigPercent(x)}%`, top: `${clampRigPercent(y)}%` }}
  >
    {label}
  </span>
);

const RigScoreBar = ({ label, score }: { label: string; score: number }) => {
  const normalized = clampRigPercent(score / 100);
  return (
    <span className="rig-score-row">
      <span>{label}</span>
      <span
        className="rig-score-track"
        role="progressbar"
        aria-label={`${label}のリグスコア`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(normalized)}
      >
        <i style={{ width: `${normalized}%` }} />
      </span>
      <strong>{Math.round(normalized)}</strong>
    </span>
  );
};

const clampRigPercent = (value: number): number => Math.max(0, Math.min(100, Number.isFinite(value) ? value * 100 : 0));

const Metric = ({ icon, label }: { icon: ReactNode; label: string }) => (
  <span className="metric">
    {icon}
    {label}
  </span>
);

const Slider = ({
  label,
  value,
  disabled,
  onChange
}: {
  label: string;
  value: number;
  disabled?: boolean;
  onChange(value: number): void;
}) => (
  <label className="slider-field">
    <span>
      {label}
      <strong>{Math.round(value * 100)}</strong>
    </span>
    <input
      min="0"
      max="1"
      step="0.01"
      type="range"
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(Number(event.target.value))}
    />
  </label>
);

const SpeechSlider = ({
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
  disabled?: boolean;
  onChange(value: number): void;
}) => (
  <label className="slider-field">
    <span>
      {label}
      <strong>{Number.isInteger(value) ? value : value.toFixed(2)}</strong>
    </span>
    <input
      min={min}
      max={max}
      step={step}
      type="range"
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(Number(event.target.value))}
    />
  </label>
);

const formatElapsed = (seconds: number): string => {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes.toString().padStart(2, "0")}:${rest.toString().padStart(2, "0")}`;
};

const formatTextOverlayRemaining = (remainingMs: number): string => {
  if (remainingMs <= 0) {
    return "-";
  }
  return `${Math.ceil(remainingMs / 1000)}秒`;
};

const formatTextOverlayPreview = (value: string): string => {
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized.length > 48 ? `${normalized.slice(0, 47)}...` : normalized;
};

const formatDateTimeLocalInputValue = (valueMs: number | undefined): string => {
  if (!valueMs || !Number.isFinite(valueMs) || valueMs <= 0) {
    return "";
  }
  const date = new Date(valueMs);
  const localMs = valueMs - date.getTimezoneOffset() * 60 * 1000;
  return new Date(localMs).toISOString().slice(0, 16);
};

const parseDateTimeLocalInputValue = (value: string, fallbackMs: number): number => {
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : fallbackMs;
};

const fontSizeForTextSource = (source: Extract<SceneSource, { kind: "text" }>): number => {
  const lineFactor = source.mode === "subtitle" ? Math.max(1, source.maxLines) : 1;
  const sourceWidthBudget = source.transform.width * (source.mode === "ticker" ? 34 : 48);
  const sourceHeightBudget = (source.transform.height * 160) / lineFactor;
  return Math.max(10, Math.min(source.fontSize / 2, sourceWidthBudget, sourceHeightBudget));
};

const textSourceJustifyContent = (align: TextSourceAlign): CSSProperties["justifyContent"] =>
  align === "left" ? "flex-start" : align === "right" ? "flex-end" : "center";
