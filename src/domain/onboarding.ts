import { type StreamStatus } from "./streamState";
import { type StudioProfile, defaultBroadcastMixerProfile, markDestinationCustom, matchesQualityPreset,
  qualityProfiles, selectQualityPresetPreservingOrientation } from "./profiles";
import { type SceneDocument, type SceneSource, createSource, defaultTransform, inferAvatarIllustrationRig, privacyShieldSceneId } from "./scene";
import { chatOverlayStylePresetIds, resolveChatOverlayStyle, selectChatOverlayTargetSource } from "./chatOverlay";
import type { ReadinessReport } from "./readiness";
import type { DeviceQualityDiagnosisState } from "./deviceQualityDiagnosis";
import { localizeReadinessIssueMessage } from "./japaneseDisplayMessages";
import { redactSecretsFromText } from "./persistencePrivacy";

export const onboardingStateVersion = 1;
export const onboardingStepCount = 4;
export const onboardingStateMaxJsonLength = 256;               // UTF-16 code unit 数
export const onboardingStorageKey = "mobile-live-caster.onboarding-state";

export type OnboardingStatus = "pending" | "completed" | "skipped";
export type OnboardingStepIndex = 0 | 1 | 2 | 3;

export interface OnboardingState {
  version: 1;
  status: OnboardingStatus;
  lastStepIndex: OnboardingStepIndex;
  completedAt?: string;            // status === "completed" のときのみ
}

export type OnboardingLoadResult =
  | { status: "absent" }
  | { status: "loaded"; state: OnboardingState }
  | { status: "corrupt" }
  | { status: "unavailable" };

export interface OnboardingVisibilityInput {
  storedProfileState: "absent" | "present" | "corrupt" | "unavailable";
  e2eActive: boolean;
  persisted: OnboardingLoadResult;
  storageAvailable: boolean;
  streamStatus: StreamStatus;      // src/domain/streamState.ts
}
export type OnboardingVisibilityReason =
  | "eligible" | "e2e-active" | "storage-unavailable" | "stream-active"
  | "profile-not-absent" | "state-corrupt" | "already-finished";
export interface OnboardingInitialVisibility {
  bannerVisible: boolean;
  wizardOpen: false;               // 自動では決して開かない
  resumeStepIndex: OnboardingStepIndex;
  reason: OnboardingVisibilityReason;
}

export interface OnboardingUiState {
  startupResolved: boolean;
  autoEligible: boolean;
  persisted: OnboardingState | null;
  wizardOpen: boolean;
  stepIndex: OnboardingStepIndex;
  e2eSuppressed: boolean;
}
export interface OnboardingEnvironment {
  streamStatus: StreamStatus;
  privacyShieldSceneActive: boolean;   // activeSceneId === privacyShieldSceneId
  e2eActive: boolean;
}
export type OnboardingInterruptReason = "stream-active" | "privacy-shield" | "e2e";
export type OnboardingEvent =
  | { type: "startup-resolved"; visibility: OnboardingInitialVisibility; persisted: OnboardingLoadResult }
  | { type: "open" } | { type: "next" } | { type: "back" }
  | { type: "skip" } | { type: "close" } | { type: "dismiss-banner" }
  | { type: "complete"; nowMs: number }
  | { type: "interrupt"; reason: OnboardingInterruptReason };
export interface OnboardingTransition { state: OnboardingUiState; persist: OnboardingState | null }
export interface OnboardingPresentation {
  bannerVisible: boolean; wizardOpen: boolean; canOpen: boolean;
  stepIndex: OnboardingStepIndex; bannerMode: "start" | "resume";
}

export const onboardingCopy = {
  bannerTitle: "はじめての配信セットアップ",
  bannerBody: "配信先・画質・配信スタイル・音声を4ステップで確認できます。あとからいつでもやり直せます。",
  bannerStart: "セットアップを開始",
  bannerResume: "セットアップを再開",
  bannerDismiss: "あとで",
  bannerRegionLabel: "初回セットアップ案内",
  reentry: "初回セットアップ",
  wizardTitle: "初回セットアップ",
  closeLabel: "初回セットアップを閉じる",
  back: "戻る", next: "次へ", skip: "スキップ（後で設定）",
  complete: "完了してスタジオへ", completeToRecording: "ローカルテスト録画へ",
  stepTitles: ["配信先を選ぶ", "画質とスペック診断", "配信スタイルとコメント演出", "音声・安全チェック"],
  streamKeyLabel: "ストリームキー（任意）",
  streamKeyHint: "あとから「配信設定」で入力できます。キーは画面に表示されません。",
  serverUrlLabel: "サーバーURL",
  diagnosisTitle: "端末スペック診断", diagnosisRun: "スペックを再診断",
  diagnosisIdle: "まだ診断していません。", diagnosisRunning: "診断中…",
  diagnosisFailed: "診断できませんでした。画質プリセットを手動で選んでください。",
  diagnosisRecommended: "おすすめ: ",
  streamStyleLabels: {
    "screen-pngtuber": "画面＋立ち絵（PNGTuber）",
    "screen-model": "画面＋3D / Live2D アバター",
    "screen-only": "画面のみ（アバター非表示）"
  },
  streamStyleModelHint: "モデルファイルはスタジオの「ソース」から設定してください。",
  streamStylePrivacyLocked: "Privacy Shield シーンでは変更できません。",
  chatPresetTitle: "コメント演出",
  micLabel: "マイク", appAudioLabel: "アプリ音声",
  headphonesOnlyLabel: "ヘッドホン接続時のみモニター",
  headphonesGuide: "スピーカーでモニターするとハウリングします。モニターはヘッドホン接続時のみにしておくと安全です。",
  headphonesWarning: "モニターがスピーカーにも出力される設定です。ハウリングに注意してください。"
} as const;

export interface OnboardingScreenBinding {
  presentation: OnboardingPresentation;
  onOpen(): void; onNext(): void; onBack(): void; onSkip(): void;
  onClose(): void; onComplete(): void; onDismissBanner(): void;
}

export interface OnboardingBannerProps { mode: "start" | "resume"; onStart(): void; onDismiss(): void }

export interface OnboardingWizardModalProps {
  open: boolean; stepIndex: OnboardingStepIndex;
  profile: StudioProfile; scene: SceneDocument; selectedSourceId: string;
  readiness: ReadinessReport; deviceQualityDiagnosis: DeviceQualityDiagnosisState;
  setupLocked: boolean; chatProgramOutputSupported: boolean; canOpenLocalTestRecording: boolean;
  onProfileChange(profile: StudioProfile): void; onSceneChange(scene: SceneDocument): void;
  onDeviceQualityDiagnosisRun(): void;
  onBack(): void; onNext(): void; onSkip(): void; onClose(): void;
  onComplete(): void; onCompleteToLocalTestRecording(): void;
}

export const onboardingStateCanonicalPattern = /^\{"version":1,"status":"(?:pending|skipped)","lastStepIndex":[0-3]\}$|^\{"version":1,"status":"completed","lastStepIndex":[0-3](?:,"completedAt":"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z")?\}$/;

export const formatOnboardingStepIndicator = (step: OnboardingStepIndex) => `${step + 1} / ${onboardingStepCount}`;
export const formatOnboardingStepIndicatorLabel = (step: OnboardingStepIndex) => `ステップ ${formatOnboardingStepIndicator(step)}`;

export const createInitialOnboardingState = (): OnboardingState => ({ version: 1, status: "pending", lastStepIndex: 0 });

function timestamp(ms: number) {
  if (!Number.isFinite(ms)) return;
  const iso = new Date(ms).toJSON();
  return iso?.length === 24 ? iso : undefined;
}

export function normalizeOnboardingState(value: unknown): OnboardingState | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const own = (key: string) => Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined;
  const status = own("status");
  if (own("version") !== 1 || (status !== "pending" && status !== "skipped" && status !== "completed")) return null;
  const step = own("lastStepIndex");
  const state: OnboardingState = { version: 1, status, lastStepIndex: step === 1 || step === 2 || step === 3 ? step : 0 };
  const date = own("completedAt");
  if (status === "completed" && typeof date === "string" && date.length <= 40) {
    const iso = timestamp(Date.parse(date));
    if (iso) state.completedAt = iso;
  }
  return state;
}

export function serializeOnboardingState(value: unknown) {
  const state = normalizeOnboardingState(value);
  return state && JSON.stringify(state);
}

export function parseOnboardingState(json: unknown): OnboardingLoadResult {
  if (json == null || json === "") return { status: "absent" };
  if (typeof json === "string" && json.length <= onboardingStateMaxJsonLength) {
    try {
      const state = normalizeOnboardingState(JSON.parse(json));
      if (state) return { status: "loaded", state };
    } catch {
      return { status: "corrupt" };
    }
  }
  return { status: "corrupt" };
}

export const isCanonicalOnboardingStateJson = (json: unknown) =>
  typeof json === "string" && json.length <= onboardingStateMaxJsonLength && onboardingStateCanonicalPattern.test(json);

export function resolveInitialOnboardingVisibility(input: OnboardingVisibilityInput): OnboardingInitialVisibility {
  const { persisted } = input;
  const state = persisted.status === "loaded" ? persisted.state : null;
  const reason: OnboardingVisibilityReason =
    input.e2eActive !== false ? "e2e-active" :
    input.storageAvailable !== true || persisted.status === "unavailable" ? "storage-unavailable" :
    input.streamStatus !== "idle" ? "stream-active" :
    input.storedProfileState !== "absent" ? "profile-not-absent" :
    persisted.status === "corrupt" ? "state-corrupt" :
    state && state.status !== "pending" ? "already-finished" : "eligible";
  return { reason, bannerVisible: reason === "eligible", wizardOpen: false,
    resumeStepIndex: state?.status === "pending" ? state.lastStepIndex : 0 };
}

export const shouldShowOnboardingBanner = (input: OnboardingVisibilityInput) =>
  resolveInitialOnboardingVisibility(input).bannerVisible;

export const createOnboardingUiState = (): OnboardingUiState => ({
  startupResolved: false, autoEligible: false, persisted: null, wizardOpen: false, stepIndex: 0, e2eSuppressed: false
});

export const canOpenOnboardingWizard = (state: OnboardingUiState, env: OnboardingEnvironment) =>
  state.startupResolved && !state.e2eSuppressed && env.streamStatus === "idle" &&
  !env.privacyShieldSceneActive && env.e2eActive === false;

export function selectOnboardingPresentation(state: OnboardingUiState, env: OnboardingEnvironment): OnboardingPresentation {
  const canOpen = canOpenOnboardingWizard(state, env);
  const pending = (state.persisted?.status ?? "pending") === "pending";
  return {
    canOpen, wizardOpen: canOpen && state.wizardOpen, stepIndex: state.stepIndex,
    bannerVisible: canOpen && state.autoEligible && !state.wizardOpen && pending,
    bannerMode: pending && state.persisted && state.persisted.lastStepIndex > 0 ? "resume" : "start"
  };
}

export function reduceOnboarding(state: OnboardingUiState, event: OnboardingEvent, env: OnboardingEnvironment): OnboardingTransition {
  const unchanged = { state, persist: null };
  const previous = state.persisted;
  let { wizardOpen, stepIndex } = state;
  let status = previous?.status ?? "pending";
  switch (event.type) {
    case "startup-resolved":
      if (state.startupResolved) return unchanged;
      return { persist: null, state: {
        ...state, startupResolved: true, autoEligible: event.visibility.bannerVisible,
        persisted: event.persisted.status === "loaded" ? event.persisted.state : null,
        stepIndex: event.visibility.resumeStepIndex,
        e2eSuppressed: state.e2eSuppressed || event.visibility.reason === "e2e-active"
      }};
    case "interrupt": {
      const e2eSuppressed = state.e2eSuppressed || event.reason === "e2e";
      if (!wizardOpen && e2eSuppressed === state.e2eSuppressed) return unchanged;
      return { state: { ...state, wizardOpen: false, e2eSuppressed }, persist: null };
    }
    case "open":
      if (wizardOpen || !canOpenOnboardingWizard(state, env)) return unchanged;
      return { state: { ...state, wizardOpen: true, stepIndex: previous?.status === "pending" ? previous.lastStepIndex : 0 }, persist: null };
    case "dismiss-banner":
      if (wizardOpen || !state.autoEligible || status !== "pending") return unchanged;
      status = "skipped";
      break;
    case "next":
    case "back":
      if (!wizardOpen || (event.type === "next" ? stepIndex === 3 : stepIndex === 0)) return unchanged;
      stepIndex = (stepIndex + (event.type === "next" ? 1 : -1)) as OnboardingStepIndex;
      break;
    case "close":
    case "skip":
    case "complete":
      if (!wizardOpen || (event.type === "complete" && stepIndex !== 3)) return unchanged;
      wizardOpen = false;
      if (event.type === "skip" && status !== "completed") status = "skipped";
      if (event.type === "complete") status = "completed";
      break;
  }
  const persisted: OnboardingState = {
    version: 1, status, lastStepIndex: event.type === "dismiss-banner" ? previous?.lastStepIndex ?? 0 : stepIndex
  };
  if (status === "completed") {
    const date = normalizeOnboardingState(previous)?.completedAt ?? (event.type === "complete" ? timestamp(event.nowMs) : undefined);
    if (date) persisted.completedAt = date;
  }
  const same = previous?.status === status && previous.lastStepIndex === persisted.lastStepIndex &&
    previous.completedAt === persisted.completedAt;
  return { state: { ...state, wizardOpen, stepIndex, persisted }, persist: same ? null : persisted };
}

export const setOnboardingStreamKey = (profile: StudioProfile, value: unknown) =>
  typeof value !== "string" || value === profile.destination.streamKey ? profile :
    { ...profile, destination: { ...profile.destination, streamKey: value } };

export const setOnboardingCustomServerUrl = (profile: StudioProfile, value: unknown) =>
  profile.destination.platform !== "custom" || typeof value !== "string" || value === profile.destination.serverUrl ? profile :
    { ...profile, destination: markDestinationCustom(profile.destination, { serverUrl: value }) };

export const onboardingQualityPresetIds = ["quality-lightweight", "quality-balanced", "quality-motion", "quality-sharp", "quality-ultra"] as const;
export const onboardingQualities = onboardingQualityPresetIds.map(id => qualityProfiles.find(p => p.id === id)!);
export const resolveOnboardingQualityPresetId = (profile: StudioProfile) =>
  onboardingQualities.find(p => matchesQualityPreset(profile.quality, p))?.id ?? null;

export function applyOnboardingQualityPreset(profile: StudioProfile, id: unknown) {
  const preset = onboardingQualities.find(p => p.id === id);
  if (!preset) return profile;
  const quality = selectQualityPresetPreservingOrientation(profile.quality, preset);
  const same = Object.keys(quality).length === Object.keys(profile.quality).length &&
    Object.entries(quality).every(([key, value]) => profile.quality[key as keyof typeof quality] === value);
  return same ? profile : { ...profile, quality };
}

export type OnboardingStreamStyleId = keyof typeof onboardingCopy.streamStyleLabels;
export const onboardingStreamStyleIds = Object.keys(onboardingCopy.streamStyleLabels) as readonly OnboardingStreamStyleId[];
export const onboardingAvatarTransform = () => defaultTransform({ x: 0.67, y: 0.44, width: 0.26, height: 0.45 });

function avatarStyle({ kind }: SceneSource) {
  if (kind === "pngtuber" || kind === "layered-rig") return "screen-pngtuber";
  if (kind === "live2d" || kind === "vrm") return "screen-model";
}

export function resolveOnboardingStreamStyle(scene: SceneDocument): OnboardingStreamStyleId | "custom" {
  const styles = new Set(scene.sources.filter(s => s.visible).map(avatarStyle));
  if (styles.has("screen-pngtuber")) return styles.has("screen-model") ? "custom" : "screen-pngtuber";
  return styles.has("screen-model") ? "screen-model" : "screen-only";
}

export function applyOnboardingStreamStyle(scene: SceneDocument, id: unknown): SceneDocument {
  if (scene.id === privacyShieldSceneId || !onboardingStreamStyleIds.some(style => style === id)) return scene;
  const screens = scene.sources.filter(s => s.kind === "screen");
  const avatars = scene.sources.filter(s => avatarStyle(s) === id);
  const showScreen = !screens.some(s => s.visible) && screens[0];
  const showAvatar = !avatars.some(s => s.visible) && (avatars.find(s => s.kind === "pngtuber") ?? avatars[0]);
  const sources = scene.sources.map(source => {
    if (source === showScreen || source === showAvatar) return { ...source, visible: true };
    const style = avatarStyle(source);
    return style && style !== id && source.visible ? { ...source, visible: false } : source;
  });
  if (!avatars.length && id !== "screen-only") {
    const transform = onboardingAvatarTransform();
    const avatar = id === "screen-model" ? { ...createSource("live2d"), transform } :
      { ...createSource("pngtuber"), transform, illustrationRig: inferAvatarIllustrationRig({ canvas: scene.canvas, transform }) };
    const overlay = sources.findIndex(s => s.kind === "chat" || s.kind === "text");
    sources.splice(overlay < 0 ? sources.length : overlay, 0, avatar);
  }
  return sources.some((s, i) => s !== scene.sources[i]) ? { ...scene, sources } : scene;
}

export function resolveOnboardingChatPreset(scene: SceneDocument, selected: string) {
  const target = selectChatOverlayTargetSource(scene, selected);
  return target ? resolveChatOverlayStyle(target).stylePreset : null;
}

export function applyOnboardingChatPreset(scene: SceneDocument, selected: string, id: unknown): SceneDocument {
  const stylePreset = chatOverlayStylePresetIds.find(p => p === id);
  const target = selectChatOverlayTargetSource(scene, selected);
  if (!stylePreset || !target || scene.id === privacyShieldSceneId || resolveChatOverlayStyle(target).stylePreset === stylePreset) return scene;
  return { ...scene, sources: scene.sources.map(s => s === target ? { ...target, stylePreset } : s) };
}

export type OnboardingMixerChannel = "mic" | "appAudio";
export const isOnboardingMixerChannelEnabled = (profile: StudioProfile, channel: OnboardingMixerChannel) =>
  !profile.broadcastMixer[channel].muted && profile.broadcastMixer[channel].volume > 0;

export function setOnboardingMixerChannelEnabled(profile: StudioProfile, channel: unknown, enabled: boolean) {
  if (channel !== "mic" && channel !== "appAudio") return profile;
  const current = profile.broadcastMixer[channel];
  const volume = enabled && !current.volume ? defaultBroadcastMixerProfile[channel].volume : current.volume;
  if (volume === current.volume && current.muted === !enabled) return profile;
  return { ...profile, broadcastMixer: { ...profile.broadcastMixer, [channel]: { volume, muted: !enabled } } };
}

export const setOnboardingHeadphonesOnly = (profile: StudioProfile, enabled: boolean) =>
  profile.micEffects.monitorHeadphonesOnly === enabled ? profile :
    { ...profile, micEffects: { ...profile.micEffects, monitorHeadphonesOnly: enabled } };

export interface OnboardingReadinessSummary {
  canStart: boolean; errorCount: number; warningCount: number; headline: string;
  issues: Array<{ code: string; severity: "error" | "warning"; message: string }>;
}

export function createOnboardingReadinessSummary(report: ReadinessReport): OnboardingReadinessSummary {
  const { canStart, errorCount, warningCount } = report;
  const headline = canStart ? "配信を開始できます" + (warningCount ? `（注意 ${warningCount} 件）` : "") :
    `配信開始前に確認が必要です（エラー ${errorCount} 件 / 注意 ${warningCount} 件）`;
  const issues = ["error", "warning"].flatMap(level => report.issues.filter(i => i.severity === level))
    .slice(0, 3).map(issue => ({
      code: issue.code, severity: issue.severity,
      message: redactSecretsFromText(localizeReadinessIssueMessage(issue), [report.sanitizedProfile.destination.streamKey])
    }));
  return { canStart, errorCount, warningCount, headline, issues };
}
