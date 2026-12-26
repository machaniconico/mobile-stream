import { useAvatarExpressionOverride, useProgramSceneRef } from "../native/useAvatarExpressionOverride";
import { projectAvatarExpressions } from "../domain/avatarExpressionShortcuts";
import { useStudioBackupController } from "../native/useStudioBackupController";
import { syncStreamTemplateBgm, useStreamTemplates } from "../native/useStreamTemplates";
import { isRecordingBusy } from "../domain/localTestRecording";
import { privacyShieldSceneId } from "../domain/scene";
import { resolveInitialOnboardingVisibility } from "../domain/onboarding";
import { useOnboardingController } from "../native/useOnboardingController";
import { loadOnboardingState, saveOnboardingState } from "./onboardingStore";
import { useLocalTestRecordingController } from "../native/useLocalTestRecordingController";
import { useSoundboardController } from "../native/useSoundboardController";
import { useDeviceQualityDiagnosis } from "../native/useDeviceQualityDiagnosis";
import { shouldRunInitialDeviceQualityDiagnosis } from "../native/initialDeviceQualityDiagnosis";
import { claimInitialQualityDiagnosis } from "./initialQualityDiagnosisLatch";
import { canChangeVideoBitrateLive, createLiveVideoBitrateProfile } from "../domain/qualitySettingsEditor";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Alert, DeviceEventEmitter, Linking, NativeModules, Platform } from "react-native";
import { createAndroidE2ePublishProfile, persistProfileUnlessAndroidE2e } from "./androidE2ePublish";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { createAvatarRuntimeStateFromScene, setExpression, tickAutoBlink, type AvatarExpression } from "../domain/avatar";
import {
  clearChatReaderSession,
  createChatMessage,
  createDefaultChatReaderState,
  enqueueChatMessage,
  pinChatMessage,
  pinLatestChatMessage,
  stampChatMessageArrival,
  triggerChatTestEffect,
  selectRichChatOverlayMessages,
  unpinChatMessage,
  updateChatReaderSettings,
  type ChatReaderSettings
} from "../domain/chatReader";
import {
  applyFaceTrackingRuntime,
  calibrateFaceTrackingProfile,
  clearFaceTrackingMotion,
  createFaceTrackingRuntimeState,
  createLostFaceTrackingFrame,
  createSimulatedFaceTrackingFrame,
  updateFaceTrackingRuntime
} from "../domain/faceTracking";
import {
  clearLiveCaptionCues,
  clearLiveCaptionDisplay,
  createDefaultLiveCaptionState,
  ingestLiveCaptionCue,
  insertLiveCaptionTestCue,
  selectLiveCaptionCues,
  setLiveCaptionStatus,
  updateLiveCaptionSettings as updateLiveCaptionSettingsDomain,
  type LiveCaptionSettings
} from "../domain/liveCaption";
import {
  createCheckingEncoderCompatibility,
  createCompletedEncoderCompatibility,
  createFailedEncoderCompatibility,
  createUncheckedEncoderCompatibility,
  encoderPreparationCancellationTimeoutMs,
  encoderPreparationTimeoutMs,
  formatEncoderCompatibilityBlockMessage,
  maxEncoderCompatibilityAgeMs,
  selectCurrentEncoderCompatibility,
  withEncoderCompatibilityTimeout,
  withEncoderPreparationCancellation,
  type EncoderCompatibilityState
} from "../domain/encoderCompatibility";
import {
  createPlatformChatSample,
  normalizePlatformChatSettings,
  type PlatformChatSettings
} from "../domain/platformChat";
import {
  createDefaultPlatformChatAuthSession,
  normalizePlatformChatAuthSession,
  type PlatformChatAuthSession
} from "../domain/platformChatConnection";
import {
  completePlatformChatOAuthCallback,
  createEmptyPlatformChatOAuthCredentialStore,
  createPlatformChatAuthFromCredentialStore,
  createDefaultPlatformChatOAuthSettings,
  createPlatformChatOAuthFlow,
  ensureFreshPlatformChatOAuthCredential,
  getPlatformChatOAuthCredential,
  normalizePlatformChatOAuthSettings,
  pollTwitchDeviceCodeOAuthFlow,
  refreshTwitchOAuthCredential,
  refreshYouTubeOAuthCredential,
  removePlatformChatOAuthCredential,
  shouldRefreshPlatformChatOAuthCredential,
  shouldValidateTwitchOAuthCredential,
  startTwitchDeviceCodeOAuthFlow,
  upsertPlatformChatOAuthCredential,
  validateTwitchOAuthToken,
  type PlatformChatOAuthCredential,
  type PlatformChatOAuthCredentialStore,
  type PlatformChatOAuthFlow,
  type PlatformChatOAuthSettings,
  type TwitchDeviceCodeOAuthFlow
} from "../domain/platformChatOAuth";
import {
  applyTwitchChannelMetadata,
  createYouTubeBroadcastAndBindStream,
  refreshTwitchChannelStatus,
  refreshYouTubeBroadcastStatus,
  transitionYouTubeBroadcast,
  type YouTubeBroadcastTransitionStatus
} from "../domain/platformPublishing";
import {
  createYouTubeBroadcastTransitionPreflightReport,
  formatPlatformPublishingPreflightBlockMessage
} from "../domain/platformPublishingPreflight";
import { assessPlatformPublishingFreshness } from "../domain/platformPublishingFreshness";
import {
  createPublicLaunchChecklist,
  formatPublicLaunchChecklistBlockMessage
} from "../domain/publicLaunchChecklist";
import {
  completePublicLaunchStart,
  createPublicLaunchConfirmation,
  formatPublicLaunchConfirmationCancelMessage,
  formatPublicLaunchConfirmationEventMessage,
  type PublicLaunchConfirmation
} from "../domain/publicLaunchConfirmation";
import {
  createPlatformStreamKeyIdleStatus,
  getPlatformStreamKeyOperationInfo,
  resolvePlatformStreamKeyOperationPlatform,
  resolvePlatformStreamKeyStatusMessage,
  rotateYouTubeStreamKey,
  syncTwitchStreamKey
} from "../domain/platformStreamKeys";
import { applyEmergencyBroadcastMute, clearStreamKey, createDefaultStudioProfile, type StudioProfile } from "../domain/profiles";
import { createReadinessReport } from "../domain/readiness";
import {
  createNativeSceneTransitionRequest,
  type NativeSceneTransitionRequest
} from "../domain/nativeSceneTransition";
import {
  addSceneToCollection,
  activatePrivacyShieldScene,
  createDefaultSceneCollection,
  createSceneFromTemplate,
  duplicateActiveScene,
  selectActiveScene,
  setActiveScene,
  stripTransientSceneCollectionRuntime,
  syncLiveCaptionTextSourceForSettings,
  updateActiveScene,
  updateSceneTransition,
  type Live2DSource,
  type PNGTuberSource,
  type VRMSource,
  type SceneCollection,
  type SceneTemplateId,
  type SceneTransitionPreview,
  type SceneTransitionSettings,
  type SceneDocument
} from "../domain/scene";
import {
  createFailedStreamOperation,
  createPendingStreamOperation,
  isStreamOperationCancelledError,
  StreamOperationCancelledError,
  type StreamControlAction,
  type StreamOperationStatus
} from "../domain/streamOperation";
import {
  throwIfStreamStartCancelled,
  withStreamStartCancellation
} from "../domain/streamStartCancellation";
import { canAutomateStreamRecovery } from "../domain/streamRecovery";
import {
  createStreamStartPreflightReport,
  formatStreamStartPreflightBlockMessage
} from "../domain/streamStartPreflight";
import { createStreamDiagnostics } from "../domain/streamDiagnostics";
import { createDiagnosticRedactionSecrets } from "../domain/diagnosticSecrets";
import {
  canPersistEvidenceHistory,
  countUnretainedEvidenceRecords,
  createEvidenceHistoryPersistence,
  createEvidencePersistenceSnapshot,
  transitionEvidencePersistenceClear,
  type EvidencePersistenceStatus
} from "../domain/evidencePersistence";
import { createPlatformApiRetrySchedule } from "../domain/platformApiRetry";
import { createPlatformApiOperationGate, PlatformApiOperationInFlightError } from "../domain/platformApiOperationGate";
import { errorToSafeMessage } from "../domain/sensitiveText";
import { createStreamAnnouncementPreview, formatStreamAnnouncementAuditMessage } from "../domain/streamAnnouncement";
import {
  createStreamAnnouncementAutoPostDecision,
  formatStreamAnnouncementAutoPostError,
  postDiscordStreamAnnouncement,
  type StreamAnnouncementAutoPostSignal
} from "../domain/streamAnnouncementAutoPost";
import {
  createStreamAnnouncementAutoPostEvent,
  createStreamChatEvent,
  createStreamChatSpeechEvent,
  createStreamChatReconnectEvent,
  createStreamOperationEvent,
  createStreamPlatformApiOperationEvent,
  createStreamQualityAutomationEvent,
  createStreamRecoveryEvent,
  createStreamSafetyEvent,
  createStreamSceneUpdateFailureEvent
} from "../domain/streamSessionLog";
import {
  applyStreamQualityAdvisorTarget,
  canApplyStreamQualityAdvisorTargetLive,
  commitAppliedLiveQuality
} from "../domain/streamQualityAdvisor";
import {
  createStreamQualityAutomationDecision,
  deferNativeOwnedBitrateDecision
} from "../domain/streamQualityAutomation";
import {
  appendStreamAudioLevelSample,
  createStreamAudioLevelSample,
  type StreamAudioLevelSample,
  type StreamAudioLevelSource,
  type StreamSessionSummary
} from "../domain/streamSessionSummary";
import {
  appendStreamValidationRun,
  mergeStreamValidationRuns,
  normalizeStreamValidationRuns,
  type StreamValidationRun
} from "../domain/streamValidationEvidence";
import { MockLiveCaster } from "../native/MockLiveCaster";
import {
  createNativePreparationId,
  type LiveCasterNative,
  type NativeEngineSnapshot
} from "../native/LiveCasterNative";
import {
  NativePublishStartCancelledError,
  startNativeStreamWithPublishConfirmation
} from "../native/NativePublishStartConfirmation";
import { withNativeControlDeadline } from "../native/NativeControlOperation";
import { reconnectNativeStreamFailClosed } from "../native/NativeReconnectConfirmation";
import { NativeSceneUpdateQueue } from "../native/NativeSceneUpdateQueue";
import {
  NativeStreamStopConfirmationError,
  stopNativeStreamWithConfirmation
} from "../native/NativeStreamStopConfirmation";
import { useChatSpeechQueue, type ChatSpeechQueueEvent } from "../native/ChatSpeechEngine";
import { usePlatformChatConnection } from "../native/usePlatformChatConnection";
import { useStreamAutoRecovery } from "../native/useStreamAutoRecovery";
import { useStreamHealthHistory } from "../native/useStreamHealthHistory";
import { useStreamQualityAutomation } from "../native/useStreamQualityAutomation";
import { useQualityProfileOwner } from "../native/useQualityProfileOwner";
import { useStreamSessionLog } from "../native/useStreamSessionLog";
import { useStreamSessionSummaries } from "../native/useStreamSessionSummaries";
import { AndroidLiveCaster, canUseAndroidLiveCaster } from "./AndroidLiveCaster";
import { IOSLiveCaster, canUseIOSLiveCaster } from "./IOSLiveCaster";
import { MobileStudioScreen } from "./MobileStudioScreen";
import { NativeChatSpeechEngine } from "./NativeChatSpeechEngine";
import { NativeFaceTrackingInput } from "./NativeFaceTrackingInput";
import { NativeLiveCaptionEngine } from "./NativeLiveCaptionEngine";
import { applyAvatarRuntimeToLayeredRigs } from "./layeredRigAvatarRuntime";
import { loadMobileSceneCollection, saveMobileSceneCollection } from "./sceneStore";
import {
  clearMobileStreamSessionSummaries,
  loadMobileStreamSessionSummaries,
  saveMobileStreamSessionSummaries
} from "./sessionSummaryStore";
import {
  clearMobileStreamValidationRuns,
  loadMobileStreamValidationRuns,
  saveMobileStreamValidationRuns
} from "./validationRunStore";
import {
  clearSecureOAuthCredential,
  loadSecureOAuthCredentials,
  loadSecureProfileState,
  saveSecureOAuthCredentials,
  saveSecureProfile
} from "./secureProfileStore";
import { useAudioRouteMonitor } from "./useAudioRouteMonitor";

const isAvatarSource = (source: SceneDocument["sources"][number]): source is PNGTuberSource | Live2DSource | VRMSource =>
  source.kind === "pngtuber" || source.kind === "live2d" || source.kind === "vrm";

export const createMobileLiveCaster = (): LiveCasterNative =>
  canUseIOSLiveCaster() ? new IOSLiveCaster() : canUseAndroidLiveCaster() ? new AndroidLiveCaster() : new MockLiveCaster();

export const MobileApp = ({ engine: suppliedEngine }: { engine?: LiveCasterNative } = {}) => {
  const ownedEngine = useMemo(() => suppliedEngine ?? createMobileLiveCaster(), [suppliedEngine]);
  const engine = suppliedEngine ?? ownedEngine;
  const platformApiOperationGate = useMemo(() => createPlatformApiOperationGate(), []);
  const chatSpeechEngine = useMemo(() => new NativeChatSpeechEngine(), []);
  const liveCaptionEngine = useMemo(() => new NativeLiveCaptionEngine(), []);
  const faceTrackingInput = useMemo(() => new NativeFaceTrackingInput(), []);
  const [sceneCollection, setSceneCollection] = useState<SceneCollection>(() => createDefaultSceneCollection());
  const pendingPrivacyShield = useRef(false);
  useLayoutEffect(() => { pendingPrivacyShield.current = false; }, [sceneCollection]);
  const authoredScene = useMemo(() => selectActiveScene(sceneCollection), [sceneCollection]);
  const {
    profile, setProfile, operatorRevision, owner: qualitySessionOwner, receipt: qualityWriteReceipt,
    beginQualitySession, commitLiveQuality, commitDeferredQuality
  } = useQualityProfileOwner(createDefaultStudioProfile);
  const [avatarRuntime, setAvatarRuntime] = useState(() => createAvatarRuntimeStateFromScene(authoredScene, Date.now()));
  const [faceTrackingRuntime, setFaceTrackingRuntime] = useState(() => createFaceTrackingRuntimeState(Date.now()));
  const {
    controls: expressionShortcuts,
    expire: expireExpressionOverride,
    suspend: suspendExpressionShortcuts
  } = useAvatarExpressionOverride(authoredScene);
  const clearExpressionOverride = expressionShortcuts.clear;
  const trackingProfile = profile.faceTracking;
  const activeExpressionShortcut = expressionShortcuts.active;
  const scene = useMemo(() => {
    const withAvatar = applyAvatarRuntime(authoredScene, avatarRuntime.mouthOpen, avatarRuntime.blink);
    const withTracking = trackingProfile.enabled
      ? applyFaceTrackingRuntime(withAvatar, faceTrackingRuntime, trackingProfile)
      : clearFaceTrackingMotion(withAvatar);
    return projectAvatarExpressions(withTracking, {
      active: activeExpressionShortcut,
      trackingEnabled: trackingProfile.enabled,
      trackingExpression: faceTrackingRuntime.expression
    });
  }, [activeExpressionShortcut, authoredScene, avatarRuntime.blink, avatarRuntime.mouthOpen, faceTrackingRuntime, trackingProfile]);
  const programSceneRef = useProgramSceneRef(scene);
  const [sceneLoaded, setSceneLoaded] = useState(false);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [e2ePublishRequest, setE2ePublishRequest] = useState<object | null>(null);
  const pendingE2ePublishProfile = useRef<StudioProfile | null>(null);
  const e2eProfileActive = useRef(false);
  const persistProfile = useCallback((nextProfile: StudioProfile) =>
    persistProfileUnlessAndroidE2e(nextProfile, e2eProfileActive.current, saveSecureProfile), []);
  const [persistedStreamSessionSummaries, setPersistedStreamSessionSummaries] = useState<StreamSessionSummary[]>([]);
  const [streamSessionSummariesLoaded, setStreamSessionSummariesLoaded] = useState(false);
  const [streamSessionSummaryPersistenceStatus, setStreamSessionSummaryPersistenceStatus] =
    useState<EvidencePersistenceStatus>("loading");
  const [streamValidationRuns, setStreamValidationRuns] = useState<StreamValidationRun[]>([]);
  const [persistedStreamValidationRuns, setPersistedStreamValidationRuns] = useState<StreamValidationRun[]>([]);
  const [streamValidationRunsLoaded, setStreamValidationRunsLoaded] = useState(false);
  const [streamValidationRunPersistenceStatus, setStreamValidationRunPersistenceStatus] =
    useState<EvidencePersistenceStatus>("loading");
  const chatTestSequence = useRef(0);
  const [chatReader, setChatReader] = useState(() => createDefaultChatReaderState());
  const [liveCaption, setLiveCaption] = useState(() => createDefaultLiveCaptionState());
  const [liveCaptionClock, setLiveCaptionClock] = useState(() => Date.now());
  const [textOverlayClock, setTextOverlayClock] = useState(() => Date.now());
  const [platformChatAuth, setPlatformChatAuth] = useState<PlatformChatAuthSession>(() => createDefaultPlatformChatAuthSession());
  const [platformChatOAuth, setPlatformChatOAuth] = useState<PlatformChatOAuthSettings>(() => createDefaultPlatformChatOAuthSettings());
  const [platformChatOAuthFlow, setPlatformChatOAuthFlow] = useState<PlatformChatOAuthFlow | null>(null);
  const [twitchDeviceOAuthFlow, setTwitchDeviceOAuthFlow] = useState<TwitchDeviceCodeOAuthFlow | null>(null);
  const [platformChatOAuthStatus, setPlatformChatOAuthStatus] = useState("OAuth not started.");
  const [platformChatOAuthCredentials, setPlatformChatOAuthCredentials] = useState<PlatformChatOAuthCredentialStore>(() =>
    createEmptyPlatformChatOAuthCredentialStore()
  );
  const [platformStreamKeyStatus, setPlatformStreamKeyStatus] = useState(() => createPlatformStreamKeyIdleStatus(profile));
  const [platformPublishingStatus, setPlatformPublishingStatus] = useState("Platform publishing setup idle.");
  const [selectedSourceId, setSelectedSourceId] = useState("source-avatar");
  const [sceneTransitionPreview, setSceneTransitionPreview] = useState<SceneTransitionPreview | null>(null);
  const [snapshot, setSnapshot] = useState<NativeEngineSnapshot>(() => engine.getSnapshot());
  const onboarding = useOnboardingController({
    save: saveOnboardingState,
    environment: {
      streamStatus: snapshot.state.status,
      privacyShieldSceneActive: sceneCollection.activeSceneId === privacyShieldSceneId,
      e2eActive: e2ePublishRequest !== null
    }
  });
  const [operationStatus, setOperationStatus] = useState<StreamOperationStatus | null>(null);
  const [encoderCompatibilityState, setEncoderCompatibilityState] = useState<EncoderCompatibilityState>(() =>
    createUncheckedEncoderCompatibility()
  );
  const [platformApiOperationLabel, setPlatformApiOperationLabel] = useState<string | null>(null);
  const localTestRecording = useLocalTestRecordingController(
    engine.localTestRecorder, profile, snapshot.state.status,
    operationStatus?.kind === "pending" || Boolean(platformApiOperationLabel)
  );
  const soundboard = useSoundboardController(
    engine.soundboard, profile, setProfile, snapshot.state.status,
    operationStatus?.kind === "pending" || Boolean(platformApiOperationLabel)
  );
  const [streamAnnouncementPromptNonce, setStreamAnnouncementPromptNonce] = useState(0);
  const [streamAnnouncementAutoPostStatus, setStreamAnnouncementAutoPostStatus] = useState("");
  const audioRoute = useAudioRouteMonitor();
  const operationInFlight = useRef(false);
  const qualityWriteInFlight = useRef(false);
  const [qualityWriter, setQualityWriter] = useState<"manual" | "automatic" | null>(null);
  const updatePending = qualityWriter !== null;
  const manualQualityPending = qualityWriter === "manual";
  const [liveBitrateError, setLiveBitrateError] = useState<string | null>(null);
  useEffect(() => { setLiveBitrateError(null); }, [snapshot.state.status, profile.quality]);
  const activeStreamStartAbortController = useRef<AbortController | null>(null);
  const activeReconnectAbortController = useRef<AbortController | null>(null);
  const privacyShieldInFlight = useRef(false);
  const diagnosis = useDeviceQualityDiagnosis({
    profile, setProfile,
    enginePlatform: snapshot.platform,
    getCapabilities: () => engine.getDeviceCapabilities(),
    inspect: candidate => engine.inspectEncoder(candidate),
    canContinue: () => engine.getSnapshot().state.status === "idle" && !operationInFlight.current &&
      !privacyShieldInFlight.current && !e2eProfileActive.current && pendingE2ePublishProfile.current === null
  });
  const activeReconnectOperationPromise = useRef<Promise<void> | null>(null);
  const sceneUpdateTimeoutStopRef = useRef<() => void>(() => undefined);
  const pendingSceneTransitionRef = useRef<NativeSceneTransitionRequest | null>(null);
  const suppressNextScenePushRef = useRef<string | null>(null);
  const encoderCompatibilityRequest = useRef(0);
  const streamAnnouncementAutoPostedSessionKeys = useRef(new Set<string>());
  const streamAnnouncementAutoPostPendingSessionKeys = useRef(new Set<string>());
  const platformChatOAuthCredentialsRef = useRef(platformChatOAuthCredentials);
  const platformChatOAuthSyncInFlight = useRef(false);
  const platformChatOAuthSyncRetryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const platformChatOAuthSyncRetryUntil = useRef(0);
  const platformChatOAuthSyncRequest = useRef<(() => void) | null>(null);
  const audioLevelSamplesRef = useRef<StreamAudioLevelSample[]>([]);
  const nativeAudioLevelTimestampRef = useRef(0);
  const sessionSummaryPersistenceRequest = useRef(0);
  const validationRunPersistenceRequest = useRef(0);
  const readiness = useMemo(() => createReadinessReport(scene, profile), [scene, profile]);
  const encoderCompatibility = useMemo(
    () => selectCurrentEncoderCompatibility(encoderCompatibilityState, profile),
    [encoderCompatibilityState, profile.quality, profile.androidPublisherMode]
  );
  useEffect(() => {
    if (
      encoderCompatibilityState.status === "unchecked" ||
      encoderCompatibilityState.status === "checking" ||
      encoderCompatibilityState.checkedAt <= 0
    ) {
      return;
    }
    const now = Date.now();
    const current = selectCurrentEncoderCompatibility(encoderCompatibilityState, profile, now);
    if (current.status === "unchecked") {
      setEncoderCompatibilityState(current);
      return;
    }
    const delay = Math.max(1, encoderCompatibilityState.checkedAt + maxEncoderCompatibilityAgeMs - now + 1);
    const timer = setTimeout(() => {
      setEncoderCompatibilityState((state) => selectCurrentEncoderCompatibility(state, profile, Date.now()));
    }, delay);
    return () => clearTimeout(timer);
  }, [
    encoderCompatibilityState.checkedAt,
    encoderCompatibilityState.status,
    profile.quality.audioBitrateKbps,
    profile.quality.fps,
    profile.quality.height,
    profile.quality.videoBitrateKbps,
    profile.quality.width
  ]);
  const persistedDiagnosticSecrets = useMemo(
    () =>
      createDiagnosticRedactionSecrets({
        streamKey: profile.destination.streamKey,
        discordWebhookUrl: profile.streamAnnouncement.discordWebhookUrl,
        platformChatOAuthCredentials,
        platformChatOAuthFlow,
        twitchDeviceOAuthFlow
      }),
    [
      platformChatOAuthCredentials,
      platformChatOAuthFlow,
      profile.destination.streamKey,
      profile.streamAnnouncement.discordWebhookUrl,
      twitchDeviceOAuthFlow
    ]
  );
  const [persistedDiagnosticSecretsRevision, setPersistedDiagnosticSecretsRevision] = useState(0);
  const previousPersistedDiagnosticSecrets = useRef(persistedDiagnosticSecrets);
  useEffect(() => {
    if (previousPersistedDiagnosticSecrets.current === persistedDiagnosticSecrets) {
      return;
    }
    previousPersistedDiagnosticSecrets.current = persistedDiagnosticSecrets;
    setPersistedDiagnosticSecretsRevision((current) => current + 1);
  }, [persistedDiagnosticSecrets]);
  const persistableSceneCollectionJson = useMemo(
    () => JSON.stringify(stripTransientSceneCollectionRuntime(sceneCollection)),
    [sceneCollection]
  );
  const chatOverlayMessages = useMemo(
    () => selectRichChatOverlayMessages(chatReader),
    [chatReader.history, chatReader.pinnedMessage, chatReader.settings]
  );
  const liveCaptionCues = useMemo(
    () => selectLiveCaptionCues(liveCaption, liveCaptionClock),
    [liveCaption, liveCaptionClock]
  );
  const hasActiveTextOverlayClockSources = useMemo(
    () =>
      scene.sources.some(
        (source) =>
          source.kind === "text" &&
          source.visible &&
          (((source.timerMode ?? "none") !== "none") ||
            (source.visibilityMode === "timed" &&
              source.activatedAtMs > 0 &&
              source.activatedAtMs + source.displayDurationMs > textOverlayClock))
      ),
    [scene.sources, textOverlayClock]
  );
  const renderGraphRuntime = useMemo(
    () => {
      const nowMs = Math.max(liveCaptionClock, textOverlayClock);
      return {
        chatMessages: chatOverlayMessages,
        captions: liveCaptionCues,
        captionsEnabled: liveCaption.settings.enabled,
        captionHoldMillis: liveCaption.settings.staleCueMillis,
        nowMs,
        streamStartedAtMs:
          snapshot.state.status === "live" || snapshot.state.status === "reconnecting"
            ? Math.max(0, Math.round(nowMs - snapshot.health.elapsedSeconds * 1000))
            : undefined
      };
    },
    [
      chatOverlayMessages,
      liveCaption.settings.enabled,
      liveCaption.settings.staleCueMillis,
      liveCaptionClock,
      liveCaptionCues,
      snapshot.health.elapsedSeconds,
      snapshot.state.status,
      textOverlayClock
    ]
  );
  const platformStreamKeyStatusMessage = useMemo(
    () => resolvePlatformStreamKeyStatusMessage(platformStreamKeyStatus, profile),
    [platformStreamKeyStatus, profile]
  );
  const streamSessionRedactionSecrets = useMemo(() => [profile.destination.streamKey], [profile.destination.streamKey]);
  const { events: streamSessionEvents, recordEvent: recordStreamSessionEvent } = useStreamSessionLog(
    snapshot,
    streamSessionRedactionSecrets
  );
  const sceneUpdateQueue = useMemo(
    () => new NativeSceneUpdateQueue(engine, {
      onSuccess: (request) => {
        const transitionId = request.transition?.transitionId;
        if (transitionId && pendingSceneTransitionRef.current?.transitionId === transitionId) {
          pendingSceneTransitionRef.current = null;
        }
      },
      onError: (error) => recordStreamSessionEvent(
        createStreamSceneUpdateFailureEvent(errorToSafeMessage(error, "Native scene update failed."))
      ),
      onTimeout: () => sceneUpdateTimeoutStopRef.current()
    }),
    [engine, recordStreamSessionEvent]
  );
  useEffect(() => () => sceneUpdateQueue.dispose(), [sceneUpdateQueue]);
  const recordAudioLevelSample = useCallback((
    level: number,
    source: StreamAudioLevelSource,
    at: Date = new Date(),
    peakLevel?: number,
    pcmSampleCount?: number,
    clippedPcmSampleCount?: number
  ) => {
    audioLevelSamplesRef.current = appendStreamAudioLevelSample(
      audioLevelSamplesRef.current,
      createStreamAudioLevelSample(level, source, at, {
        peakLevel,
        pcmSampleCount,
        clippedPcmSampleCount
      })
    );
  }, []);
  const getAudioLevelSamples = useCallback(() => audioLevelSamplesRef.current, []);
  useEffect(() => {
    if (snapshot.state.status === "preparing") {
      audioLevelSamplesRef.current = [];
      nativeAudioLevelTimestampRef.current = 0;
    }
  }, [snapshot.state.status]);
  useEffect(() => {
    const audio = snapshot.nativeRuntime?.audioProcessing;
    const updatedAt = audio?.micLevelUpdatedAt ?? 0;
    if (
      (audio?.micSampleCount ?? 0) <= 0 ||
      updatedAt <= 0 ||
      !Number.isFinite(updatedAt) ||
      updatedAt <= nativeAudioLevelTimestampRef.current
    ) {
      return;
    }

    nativeAudioLevelTimestampRef.current = updatedAt;
    recordAudioLevelSample(
      audio?.micRmsLevel ?? 0,
      "native-pcm",
      new Date(updatedAt),
      audio?.micPeakLevel ?? audio?.micRmsLevel ?? 0,
      audio?.micSampleCount ?? 0,
      audio?.micClippedSampleCount ?? 0
    );
  }, [
    recordAudioLevelSample,
    snapshot.nativeRuntime?.audioProcessing?.micLevelUpdatedAt,
    snapshot.nativeRuntime?.audioProcessing?.micPeakLevel,
    snapshot.nativeRuntime?.audioProcessing?.micRmsLevel,
    snapshot.nativeRuntime?.audioProcessing?.micSampleCount
  ]);
  const recordChatSpeechEvent = useCallback(
    (event: ChatSpeechQueueEvent) => {
      recordStreamSessionEvent(
        createStreamChatSpeechEvent(
          event.phase === "started" ? "speech-started" : event.phase === "spoken" ? "speech-spoken" : "speech-failed",
          {
            messageSource: event.message.source,
            textLength: event.textLength
          }
        )
      );
    },
    [recordStreamSessionEvent]
  );
  const recordPlatformChatReconnectDecision = useCallback(
    (decision: Parameters<typeof createStreamChatReconnectEvent>[0]) => {
      recordStreamSessionEvent(createStreamChatReconnectEvent(decision));
    },
    [recordStreamSessionEvent]
  );
  const platformChatConnection = usePlatformChatConnection({
    settings: profile.platformChat,
    auth: platformChatAuth,
    onMessages: (messages) => {
      const arrivals = messages.map(message => stampChatMessageArrival(message, Date.now()));
      setChatReader((current) => arrivals.reduce(enqueueChatMessage, current));
    },
    autoReconnect: {
      enabled: true,
      streamActive: snapshot.state.status === "live" || snapshot.state.status === "reconnecting",
      chatReaderEnabled: chatReader.settings.enabled,
      onDecision: recordPlatformChatReconnectDecision
    }
  });
  const streamHealthSamples = useStreamHealthHistory(snapshot);
  const persistStreamSessionSummaries = useCallback((summaries: StreamSessionSummary[]) => {
    if (!canPersistEvidenceHistory(streamSessionSummariesLoaded, streamSessionSummaryPersistenceStatus)) {
      return;
    }
    const request = sessionSummaryPersistenceRequest.current + 1;
    sessionSummaryPersistenceRequest.current = request;
    void saveMobileStreamSessionSummaries(summaries, persistedDiagnosticSecrets)
      .then((verifiedSummaries) => {
        if (sessionSummaryPersistenceRequest.current !== request) {
          return;
        }
        setPersistedStreamSessionSummaries(verifiedSummaries);
        setStreamSessionSummaryPersistenceStatus("ready");
      })
      .catch(() => {
        if (sessionSummaryPersistenceRequest.current === request) {
          setStreamSessionSummaryPersistenceStatus("unavailable");
        }
      });
  }, [persistedDiagnosticSecrets, streamSessionSummariesLoaded, streamSessionSummaryPersistenceStatus]);
  const clearPersistedStreamSessionSummaries = useCallback(() => {
    const request = sessionSummaryPersistenceRequest.current + 1;
    sessionSummaryPersistenceRequest.current = request;
    const clearing = transitionEvidencePersistenceClear(
      {
        loaded: streamSessionSummariesLoaded,
        status: streamSessionSummaryPersistenceStatus
      },
      "started"
    );
    setStreamSessionSummariesLoaded(clearing.loaded);
    setStreamSessionSummaryPersistenceStatus(clearing.status);
    void clearMobileStreamSessionSummaries()
      .then(() => {
        if (sessionSummaryPersistenceRequest.current !== request) {
          return;
        }
        const settled = transitionEvidencePersistenceClear(clearing, "verified");
        setPersistedStreamSessionSummaries([]);
        setStreamSessionSummariesLoaded(settled.loaded);
        setStreamSessionSummaryPersistenceStatus(settled.status);
      })
      .catch(() => {
        if (sessionSummaryPersistenceRequest.current === request) {
          const settled = transitionEvidencePersistenceClear(clearing, "failed");
          setStreamSessionSummariesLoaded(settled.loaded);
          setStreamSessionSummaryPersistenceStatus(settled.status);
        }
      });
  }, [streamSessionSummariesLoaded, streamSessionSummaryPersistenceStatus]);
  const streamSessionSummaries = useStreamSessionSummaries({
    snapshot,
    events: streamSessionEvents,
    healthSamples: streamHealthSamples,
    quality: readiness.sanitizedProfile.quality,
    micExpected:
      !readiness.sanitizedProfile.broadcastMixer.mic.muted &&
      readiness.sanitizedProfile.broadcastMixer.mic.volume > 0,
    initialSummaries: persistedStreamSessionSummaries,
    initialSummariesReady:
      streamSessionSummariesLoaded && streamSessionSummaryPersistenceStatus === "ready",
    persistenceRevision: persistedDiagnosticSecretsRevision,
    onSummariesChange: streamSessionSummariesLoaded ? persistStreamSessionSummaries : undefined,
    onSummariesClear: clearPersistedStreamSessionSummaries,
    getAudioLevelSamples
  });
  const evidencePersistence = useMemo(
    () =>
      createEvidencePersistenceSnapshot({
        validationRuns: createEvidenceHistoryPersistence({
          status: streamValidationRunPersistenceStatus,
          pendingCount: countUnretainedEvidenceRecords(streamValidationRuns, persistedStreamValidationRuns),
          message:
            streamValidationRunPersistenceStatus === "unavailable"
              ? "Validation-run encrypted storage could not be loaded or verified."
              : ""
        }),
        sessionSummaries: createEvidenceHistoryPersistence({
          status: streamSessionSummaryPersistenceStatus,
          pendingCount: countUnretainedEvidenceRecords(
            streamSessionSummaries.summaries,
            persistedStreamSessionSummaries
          ),
          message:
            streamSessionSummaryPersistenceStatus === "unavailable"
              ? "Session-summary encrypted storage could not be loaded or verified."
              : ""
        })
      }),
    [
      persistedStreamSessionSummaries,
      persistedStreamValidationRuns,
      streamSessionSummaries.summaries,
      streamSessionSummaryPersistenceStatus,
      streamValidationRunPersistenceStatus,
      streamValidationRuns
    ]
  );
  const streamStartContextRef = useRef({
    scene,
    profile,
    operatorRevision,
    readiness,
    renderGraphRuntime,
    streamSessionEvents,
    streamHealthSamples,
    streamSessionSummaries: streamSessionSummaries.summaries,
    streamSessionSummaryPending: streamSessionSummaries.summaryPending,
    streamSessionMicExpected: streamSessionSummaries.sessionMicExpected,
    streamValidationRuns,
    evidencePersistence,
    faceTrackingRuntime,
    chatReader,
    platformChatConnection,
    platformChatAuth,
    platformChatOAuthCredentials,
    audioRoute,
    liveCaption,
    encoderCompatibility
  });
  streamStartContextRef.current = {
    scene,
    profile,
    operatorRevision,
    readiness,
    renderGraphRuntime,
    streamSessionEvents,
    streamHealthSamples,
    streamSessionSummaries: streamSessionSummaries.summaries,
    streamSessionSummaryPending: streamSessionSummaries.summaryPending,
    streamSessionMicExpected: streamSessionSummaries.sessionMicExpected,
    streamValidationRuns,
    evidencePersistence,
    faceTrackingRuntime,
    chatReader,
    platformChatConnection,
    platformChatAuth,
    platformChatOAuthCredentials,
    audioRoute,
    liveCaption,
    encoderCompatibility
  };
  const captureOAuthCallbackUrl = useCallback((url: string | null) => {
    if (!url || !isPlatformChatOAuthCallbackUrl(url)) {
      return;
    }
    setPlatformChatOAuth((current) => ({
      ...current,
      callbackUrl: url
    }));
    setPlatformChatOAuthStatus("OAuth callback received. Apply it to finish this session.");
  }, []);

  const clearPlatformChatOAuthSyncRetry = useCallback(() => {
    if (platformChatOAuthSyncRetryTimer.current) {
      clearTimeout(platformChatOAuthSyncRetryTimer.current);
      platformChatOAuthSyncRetryTimer.current = null;
    }
    platformChatOAuthSyncRetryUntil.current = 0;
  }, []);

  useEffect(() => {
    platformChatOAuthCredentialsRef.current = platformChatOAuthCredentials;
  }, [platformChatOAuthCredentials]);

  const runStreamAnnouncementAutoPost = useCallback(
    async (nextProfile: StudioProfile, signal: StreamAnnouncementAutoPostSignal, force = false) => {
      const engineSnapshot = engine.getSnapshot();
      const activeSessionKeys = new Set([
        ...streamAnnouncementAutoPostedSessionKeys.current,
        ...streamAnnouncementAutoPostPendingSessionKeys.current
      ]);
      const decision = force
        ? { shouldPost: true as const, sessionKey: null, reason: "platform-visible-live" as const }
        : createStreamAnnouncementAutoPostDecision({
            settings: nextProfile.streamAnnouncement,
            destinationPlatform: nextProfile.destination.platform,
            youtubeBroadcastPrivacyStatus: nextProfile.platformPublishing.youtubeBroadcastPrivacyStatus,
            youtubeConfiguredPrivacyStatus: nextProfile.platformPublishing.privacyStatus,
            youtubeBroadcastStatus: nextProfile.platformPublishing.youtubeBroadcastStatus,
            twitchLiveStatus: nextProfile.platformPublishing.twitchLiveStatus,
            enginePlatform: engineSnapshot.platform,
            streamStatus: engineSnapshot.state.status,
            sessionStartedAt: engineSnapshot.state.startedAt,
            signal,
            postedSessionKeys: activeSessionKeys
          });

      if (!decision.shouldPost) {
        if (decision.reason === "invalid-webhook") {
          setStreamAnnouncementAutoPostStatus("Discord webhook URL is invalid. Use the full https://discord.com/api/webhooks/{id}/{token} URL.");
        }
        return;
      }

      const currentCredentials = platformChatOAuthCredentialsRef.current;
      const secrets = createDiagnosticRedactionSecrets({
        streamKey: nextProfile.destination.streamKey,
        discordWebhookUrl: nextProfile.streamAnnouncement.discordWebhookUrl,
        platformChatOAuthCredentials: currentCredentials
      });
      const preview = createStreamAnnouncementPreview({
        profile: nextProfile,
        twitchLogin: currentCredentials.twitch?.twitchLogin ?? platformChatAuth.twitchLogin,
        secrets
      });

      if (decision.sessionKey) {
        streamAnnouncementAutoPostPendingSessionKeys.current.add(decision.sessionKey);
      }

      try {
        const result = await postDiscordStreamAnnouncement({
          webhookUrl: nextProfile.streamAnnouncement.discordWebhookUrl,
          content: preview.text,
          fetcher: fetch
        });
        if (decision.sessionKey) {
          streamAnnouncementAutoPostedSessionKeys.current.add(decision.sessionKey);
        }
        const status = force ? "📣 Discord test announcement posted." : "📣 Discord に告知を投稿したよ";
        setStreamAnnouncementAutoPostStatus(status);
        recordStreamSessionEvent(
          createStreamAnnouncementAutoPostEvent({
            phase: "posted",
            message: formatStreamAnnouncementAuditMessage(preview, result.message)
          })
        );
      } catch (error) {
        const safeMessage = formatStreamAnnouncementAutoPostError(error, nextProfile.streamAnnouncement.discordWebhookUrl);
        setStreamAnnouncementAutoPostStatus(`Discord announcement failed: ${safeMessage} Use Share announcement for manual sharing.`);
        recordStreamSessionEvent(
          createStreamAnnouncementAutoPostEvent({
            phase: "failed",
            message: safeMessage
          })
        );
      } finally {
        if (decision.sessionKey) {
          streamAnnouncementAutoPostPendingSessionKeys.current.delete(decision.sessionKey);
        }
      }
    },
    [engine, platformChatAuth.twitchLogin, recordStreamSessionEvent]
  );
  const testStreamAnnouncementAutoPost = useCallback(
    () => runStreamAnnouncementAutoPost(profile, "youtube-status-refresh", true),
    [profile, runStreamAnnouncementAutoPost]
  );

  const persistPlatformChatOAuthCredential = useCallback(async (
    credential: PlatformChatOAuthCredential,
    baseCredentials: PlatformChatOAuthCredentialStore = platformChatOAuthCredentialsRef.current
  ): Promise<PlatformChatOAuthCredentialStore> => {
    clearPlatformChatOAuthSyncRetry();
    const nextCredentials = upsertPlatformChatOAuthCredential(baseCredentials, credential);
    platformChatOAuthCredentialsRef.current = nextCredentials;
    setPlatformChatAuth((current) => mergeOAuthAuth(current, createPlatformChatAuthFromCredentialStore(nextCredentials)));
    setPlatformChatOAuthCredentials(nextCredentials);
    await saveSecureOAuthCredentials(nextCredentials);
    return nextCredentials;
  }, [clearPlatformChatOAuthSyncRetry]);

  const clearStoredPlatformChatOAuthCredential = useCallback(async (
    status: string,
    platform?: PlatformChatOAuthCredential["platform"]
  ) => {
    clearPlatformChatOAuthSyncRetry();
    let nextCredentials = platform
      ? removePlatformChatOAuthCredential(platformChatOAuthCredentialsRef.current, platform)
      : createEmptyPlatformChatOAuthCredentialStore();
    setPlatformChatOAuthCredentials((current) => {
      nextCredentials = platform ? removePlatformChatOAuthCredential(current, platform) : createEmptyPlatformChatOAuthCredentialStore();
      platformChatOAuthCredentialsRef.current = nextCredentials;
      return nextCredentials;
    });
    let secureStoreUpdateFailed = false;
    if (platform) {
      setPlatformChatAuth((current) =>
        normalizePlatformChatAuthSession({
          youtubeAccessToken: platform === "youtube" ? "" : current.youtubeAccessToken,
          twitchOauthToken: platform === "twitch" ? "" : current.twitchOauthToken,
          twitchLogin: platform === "twitch" ? "" : current.twitchLogin
        })
      );
      try {
        await saveSecureOAuthCredentials(nextCredentials);
      } catch {
        secureStoreUpdateFailed = true;
      }
    } else {
      setPlatformChatAuth(createDefaultPlatformChatAuthSession());
      try {
        await clearSecureOAuthCredential();
      } catch {
        secureStoreUpdateFailed = true;
      }
    }
    setPlatformChatOAuthStatus(
      secureStoreUpdateFailed
        ? `${status} Secure storage update failed; saved OAuth credentials may still exist on this device. Reconnect this platform or clear all OAuth credentials again before relying on this device.`
        : status
    );
  }, [clearPlatformChatOAuthSyncRetry]);

  const runPlatformApiOperation = useCallback(async <T,>(label: string, operation: () => Promise<T>): Promise<T> => {
    const currentLabel = platformApiOperationGate.getCurrentLabel();
    if (currentLabel) {
      const skipped = new PlatformApiOperationInFlightError(label, currentLabel);
      recordStreamSessionEvent(
        createStreamPlatformApiOperationEvent({
          label,
          phase: "skipped",
          message: errorToSafeMessage(skipped, skipped.message)
        })
      );
      throw skipped;
    }

    setPlatformApiOperationLabel(label);
    recordStreamSessionEvent(
      createStreamPlatformApiOperationEvent({
        label,
        phase: "started"
      })
    );
    try {
      const result = await platformApiOperationGate.run(label, operation);
      recordStreamSessionEvent(
        createStreamPlatformApiOperationEvent({
          label,
          phase: "succeeded"
        })
      );
      return result;
    } catch (error) {
      const retrySchedule = createPlatformApiRetrySchedule(error, { fallbackDelayMs: null });
      recordStreamSessionEvent(
        createStreamPlatformApiOperationEvent({
          label,
          phase: "failed",
          message: errorToSafeMessage(error, `${label} failed.`),
          retryDelayLabel: retrySchedule.retryable ? retrySchedule.label : null
        })
      );
      throw error;
    } finally {
      setPlatformApiOperationLabel(null);
    }
  }, [platformApiOperationGate, recordStreamSessionEvent]);

  const syncStoredPlatformChatOAuthCredential = useCallback(
    async (credentialOverride?: PlatformChatOAuthCredential | null) => {
      if (!credentialOverride && platformChatOAuthSyncRetryUntil.current > Date.now()) {
        return;
      }

      const credentials = credentialOverride
        ? [credentialOverride]
        : [platformChatOAuthCredentials.youtube, platformChatOAuthCredentials.twitch].filter(
            (credential): credential is PlatformChatOAuthCredential => Boolean(credential)
          );
      if (credentials.length === 0 || platformChatOAuthSyncInFlight.current) {
        return;
      }
      if (!credentialOverride && platformApiOperationGate.getCurrentLabel()) {
        return;
      }

      platformChatOAuthSyncInFlight.current = true;
      clearPlatformChatOAuthSyncRetry();
      let activeCredentialPlatform: PlatformChatOAuthCredential["platform"] | null = null;
      let nextCredentials = platformChatOAuthCredentials;
      try {
        await runPlatformApiOperation("Stored OAuth credential maintenance", async () => {
          for (const credential of credentials) {
            activeCredentialPlatform = credential.platform;
            if (shouldRefreshPlatformChatOAuthCredential(credential)) {
              const refreshed =
                credential.platform === "youtube"
                  ? await refreshYouTubeOAuthCredential(credential, platformChatOAuth, fetch)
                  : await refreshTwitchOAuthCredential(credential, platformChatOAuth, fetch);
              nextCredentials = await persistPlatformChatOAuthCredential(refreshed, nextCredentials);
              setPlatformChatOAuthStatus(`${credential.platform === "youtube" ? "YouTube" : "Twitch"} OAuth token refreshed from secure storage.`);
              continue;
            }

            if (credential.platform === "twitch" && shouldValidateTwitchOAuthCredential(credential)) {
              const validatedToken = await validateTwitchOAuthToken(credential.accessToken, fetch);
              const validated = {
                ...credential,
                ...validatedToken,
                refreshToken: credential.refreshToken,
                scopes: validatedToken.scopes.length > 0 ? validatedToken.scopes : credential.scopes,
                clientId: credential.clientId,
                redirectUri: credential.redirectUri
              };
              nextCredentials = await persistPlatformChatOAuthCredential(validated, nextCredentials);
              setPlatformChatOAuthStatus("Twitch OAuth token validated from secure storage.");
            }
          }
        });
      } catch (error) {
        const message = toErrorMessage(error);
        if (activeCredentialPlatform && shouldClearStoredOAuthCredential(message)) {
          await clearStoredPlatformChatOAuthCredential(`Stored OAuth credential needs reconnect: ${message}`, activeCredentialPlatform);
        } else {
          const retrySchedule = createPlatformApiRetrySchedule(error, {
            fallbackDelayMs: 60000,
            minDelayMs: 5000,
            maxDelayMs: 300000
          });
          if (retrySchedule.retryable && retrySchedule.delayMs !== null) {
            const retryLabel = retrySchedule.label ?? "soon";
            platformChatOAuthSyncRetryUntil.current = Date.now() + retrySchedule.delayMs;
            platformChatOAuthSyncRetryTimer.current = setTimeout(() => {
              platformChatOAuthSyncRetryTimer.current = null;
              platformChatOAuthSyncRetryUntil.current = 0;
              platformChatOAuthSyncRequest.current?.();
            }, retrySchedule.delayMs);
            setPlatformChatOAuthStatus(
              `Stored OAuth credential sync failed; scheduled background retry in ${retryLabel}: ${message}`
            );
          } else {
            setPlatformChatOAuthStatus(`Stored OAuth credential sync failed; will retry: ${message}`);
          }
        }
      } finally {
        platformChatOAuthSyncInFlight.current = false;
      }
    },
    [
      clearStoredPlatformChatOAuthCredential,
      clearPlatformChatOAuthSyncRetry,
      persistPlatformChatOAuthCredential,
      platformApiOperationGate,
      platformChatOAuth,
      platformChatOAuthCredentials,
      runPlatformApiOperation
    ]
  );

  useEffect(() => {
    platformChatOAuthSyncRequest.current = () => {
      void syncStoredPlatformChatOAuthCredential();
    };
    return () => {
      platformChatOAuthSyncRequest.current = null;
    };
  }, [syncStoredPlatformChatOAuthCredential]);

  useLayoutEffect(() => {
    if (engine instanceof AndroidLiveCaster || engine instanceof IOSLiveCaster) {
      engine.setRecordingContext({ scene, profile, sceneRuntime: renderGraphRuntime });
    }
  }, [engine, scene, profile, renderGraphRuntime]);
  useEffect(() => engine.subscribe(setSnapshot), [engine]);
  useEffect(() => () => activeStreamStartAbortController.current?.abort(), [engine]);
  useEffect(() => () => activeReconnectAbortController.current?.abort(), [engine]);
  const { cancelSpeech, stopStatus: chatReadoutStopStatus } = useChatSpeechQueue(chatReader, setChatReader, chatSpeechEngine, { onSpeechEvent: recordChatSpeechEvent });

  useEffect(() => () => faceTrackingInput.stop(), [faceTrackingInput]);

  useEffect(() => {
    if (!liveCaption.settings.enabled) {
      setLiveCaptionClock(Date.now());
      return undefined;
    }
    const timer = setInterval(() => setLiveCaptionClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [liveCaption.settings.enabled]);

  useEffect(() => {
    if (!hasActiveTextOverlayClockSources) {
      setTextOverlayClock(Date.now());
      return undefined;
    }
    const timer = setInterval(() => setTextOverlayClock(Date.now()), 500);
    return () => clearInterval(timer);
  }, [hasActiveTextOverlayClockSources]);

  useEffect(() => {
    let active = true;
    if (!liveCaption.settings.enabled) {
      void liveCaptionEngine.stop();
      setLiveCaption((current) => setLiveCaptionStatus(current, "idle"));
      return () => {
        active = false;
      };
    }

    if (!liveCaptionEngine.isSupported()) {
      setLiveCaption((current) =>
        setLiveCaptionStatus(current, "unsupported", "Native speech recognition is not linked in this build.")
      );
      return () => {
        active = false;
      };
    }

    setLiveCaption((current) => setLiveCaptionStatus(current, "idle"));
    void liveCaptionEngine
      .start({
        language: liveCaption.settings.language,
        interimResults: liveCaption.settings.interimResults,
        onCue: (cue) => {
          if (active) {
            setLiveCaption((current) => ingestLiveCaptionCue(current, cue));
          }
        },
        onStatus: (status, message) => {
          if (active) {
            setLiveCaption((current) => setLiveCaptionStatus(current, status, message));
          }
        }
      })
      .catch((error) => {
        if (active) {
          setLiveCaption((current) => setLiveCaptionStatus(current, "error", errorToSafeMessage(error, "Speech recognition failed.")));
        }
      });

    return () => {
      active = false;
      void liveCaptionEngine.stop();
    };
  }, [liveCaption.settings.enabled, liveCaption.settings.interimResults, liveCaption.settings.language, liveCaptionEngine]);

  useEffect(() => {
    void Linking.getInitialURL().then(captureOAuthCallbackUrl).catch(() => undefined);
    const subscription = Linking.addEventListener("url", (event) => {
      captureOAuthCallbackUrl(event.url);
    });
    return () => {
      subscription.remove();
    };
  }, [captureOAuthCallbackUrl]);

  useEffect(() => {
    let cancelled = false;
    void loadMobileSceneCollection()
      .catch(() => null)
      .then((storedCollection) => {
        if (cancelled || !storedCollection) {
          return;
        }
        const storedScene = selectActiveScene(storedCollection);
        clearExpressionOverride();
        setSceneCollection(storedCollection);
        setAvatarRuntime(createAvatarRuntimeStateFromScene(storedScene, Date.now()));
        setSelectedSourceId((currentSourceId) =>
          storedScene.sources.some((source) => source.id === currentSourceId)
            ? currentSourceId
            : storedScene.sources[0]?.id ?? currentSourceId
        );
      })
      .finally(() => {
        if (!cancelled) {
          setSceneLoaded(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [clearExpressionOverride]);

  useEffect(() => {
    setSelectedSourceId((currentSourceId) =>
      authoredScene.sources.some((source) => source.id === currentSourceId)
        ? currentSourceId
        : authoredScene.sources[0]?.id ?? currentSourceId
    );
    setAvatarRuntime(createAvatarRuntimeStateFromScene(authoredScene, Date.now()));
  }, [authoredScene.id]);

  const updateActiveSceneDocument = useCallback(
    (nextSceneOrUpdater: SceneDocument | ((currentScene: SceneDocument) => SceneDocument)) => {
      setSceneCollection((currentCollection) => {
        const currentScene = selectActiveScene(currentCollection);
        const nextScene =
          typeof nextSceneOrUpdater === "function" ? nextSceneOrUpdater(currentScene) : nextSceneOrUpdater;
        return updateActiveScene(currentCollection, nextScene);
      });
    },
    []
  );

  const startSceneTransitionPreview = useCallback((fromScene: SceneDocument, settings: SceneTransitionSettings) => {
    if (settings.kind !== "fade" || settings.durationMs <= 0) {
      setSceneTransitionPreview(null);
      return;
    }
    setSceneTransitionPreview({
      scene: fromScene,
      startedAt: Date.now(),
      settings
    });
  }, []);

  const switchScene = useCallback((sceneId: string) => {
    if (sceneId === sceneCollection.activeSceneId) {
      return;
    }
    const fromScene = programSceneRef.current;
    const nextCollection = setActiveScene(sceneCollection, sceneId);
    if (nextCollection.activeSceneId !== sceneCollection.activeSceneId) {
      clearExpressionOverride();
      pendingSceneTransitionRef.current = createNativeSceneTransitionRequest(
        fromScene,
        sceneCollection.transition
      );
      startSceneTransitionPreview(fromScene, sceneCollection.transition);
      setSceneCollection(nextCollection);
    }
  }, [clearExpressionOverride, programSceneRef, sceneCollection, startSceneTransitionPreview]);

  const createScene = useCallback((templateId: SceneTemplateId) => {
    const fromScene = programSceneRef.current;
    clearExpressionOverride();
    const nextCollection = addSceneToCollection(sceneCollection, createSceneFromTemplate(templateId));
    pendingSceneTransitionRef.current = createNativeSceneTransitionRequest(
      fromScene,
      sceneCollection.transition
    );
    startSceneTransitionPreview(fromScene, sceneCollection.transition);
    setSceneCollection(nextCollection);
  }, [clearExpressionOverride, programSceneRef, sceneCollection, startSceneTransitionPreview]);

  const duplicateScene = useCallback(() => {
    const fromScene = programSceneRef.current;
    clearExpressionOverride();
    const nextCollection = duplicateActiveScene(sceneCollection);
    pendingSceneTransitionRef.current = createNativeSceneTransitionRequest(
      fromScene,
      sceneCollection.transition
    );
    startSceneTransitionPreview(fromScene, sceneCollection.transition);
    setSceneCollection(nextCollection);
  }, [clearExpressionOverride, programSceneRef, sceneCollection, startSceneTransitionPreview]);

  const updateSceneTransitionSettings = useCallback((settings: Partial<SceneTransitionSettings>) => {
    setSceneCollection((currentCollection) => updateSceneTransition(currentCollection, settings));
  }, []);

  useEffect(() => {
    if (!sceneTransitionPreview) {
      return undefined;
    }
    const timeout = setTimeout(
      () => setSceneTransitionPreview(null),
      Math.max(80, sceneTransitionPreview.settings.durationMs + 80)
    );
    return () => clearTimeout(timeout);
  }, [sceneTransitionPreview]);

  const initialProfileLoad = useRef<ReturnType<typeof loadSecureProfileState> | null>(null);
  const e2eRequested = useRef(false);
  useEffect(() => {
    if (!__DEV__ || Platform.OS !== "android") return;
    const subscription = DeviceEventEmitter.addListener("LiveCasterE2ePublish", (request: object) => {
      e2eRequested.current = true;
      setE2ePublishRequest(request);
    });
    NativeModules.LiveCasterNative?.registerE2ePublishListener?.();
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    let cancelled = false;
    initialProfileLoad.current ??= loadSecureProfileState();
    void initialProfileLoad.current.then(async (stored) => {
      if (cancelled) return;
      initialProfileLoad.current = null;
      if (stored.status === "loaded") setProfile(stored.profile);
      setProfileLoaded(true);

      if (__DEV__ && Platform.OS === "android" && stored.status === "absent" && !e2eRequested.current) {
        await new Promise<void>((resolve) => setTimeout(resolve, 50));
        if (cancelled) return;
      }
      const allowed = await shouldRunInitialDeviceQualityDiagnosis({
        storedProfileState: stored.status === "loaded" ? "present" : stored.status,
        e2eActive: e2eRequested.current || e2eProfileActive.current || pendingE2ePublishProfile.current !== null,
        claim: claimInitialQualityDiagnosis
      });
      if (!cancelled && allowed && !e2eRequested.current) void diagnosis.run("initial");
      const persisted = await loadOnboardingState();
      if (cancelled) return;
      const visibility = resolveInitialOnboardingVisibility({
        persisted, storedProfileState: stored.status === "loaded" ? "present" : stored.status,
        e2eActive: e2eRequested.current || e2eProfileActive.current || pendingE2ePublishProfile.current !== null,
        storageAvailable: persisted.status !== "unavailable",
        streamStatus: engine.getSnapshot().state.status
      });
      onboarding.dispatch({ type: "startup-resolved", visibility, persisted });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const request = sessionSummaryPersistenceRequest.current + 1;
    sessionSummaryPersistenceRequest.current = request;
    void loadMobileStreamSessionSummaries()
      .then((storedSummaries) => {
        if (!cancelled && sessionSummaryPersistenceRequest.current === request) {
          setPersistedStreamSessionSummaries(storedSummaries);
          setStreamSessionSummaryPersistenceStatus("ready");
        }
      })
      .catch(() => {
        if (!cancelled && sessionSummaryPersistenceRequest.current === request) {
          setStreamSessionSummaryPersistenceStatus("unavailable");
        }
      })
      .finally(() => {
        if (!cancelled && sessionSummaryPersistenceRequest.current === request) {
          setStreamSessionSummariesLoaded(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const request = validationRunPersistenceRequest.current + 1;
    validationRunPersistenceRequest.current = request;
    void loadMobileStreamValidationRuns()
      .then((storedRuns) => {
        if (!cancelled && validationRunPersistenceRequest.current === request) {
          setStreamValidationRuns((current) => mergeStreamValidationRuns(current, storedRuns));
          setPersistedStreamValidationRuns(storedRuns);
          setStreamValidationRunPersistenceStatus("ready");
        }
      })
      .catch(() => {
        if (!cancelled && validationRunPersistenceRequest.current === request) {
          setStreamValidationRunPersistenceStatus("unavailable");
        }
      })
      .finally(() => {
        if (!cancelled && validationRunPersistenceRequest.current === request) {
          setStreamValidationRunsLoaded(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!canPersistEvidenceHistory(streamValidationRunsLoaded, streamValidationRunPersistenceStatus)) {
      return;
    }
    const request = validationRunPersistenceRequest.current + 1;
    validationRunPersistenceRequest.current = request;
    void saveMobileStreamValidationRuns(streamValidationRuns, persistedDiagnosticSecrets)
      .then((verifiedRuns) => {
        if (validationRunPersistenceRequest.current !== request) {
          return;
        }
        setPersistedStreamValidationRuns(verifiedRuns);
        setStreamValidationRunPersistenceStatus("ready");
      })
      .catch(() => {
        if (validationRunPersistenceRequest.current === request) {
          setStreamValidationRunPersistenceStatus("unavailable");
        }
      });
  }, [
    persistedDiagnosticSecrets,
    streamValidationRunPersistenceStatus,
    streamValidationRuns,
    streamValidationRunsLoaded
  ]);

  useEffect(() => {
    let cancelled = false;
    void loadSecureOAuthCredentials()
      .catch(() => createEmptyPlatformChatOAuthCredentialStore())
      .then((storedCredentials) => {
        if (cancelled || (!storedCredentials.youtube && !storedCredentials.twitch)) {
          return;
        }
        setPlatformChatOAuthCredentials(storedCredentials);
        setPlatformChatAuth((current) => mergeOAuthAuth(current, createPlatformChatAuthFromCredentialStore(storedCredentials)));
        setPlatformChatOAuthStatus(
          `${formatStoredOAuthPlatforms(storedCredentials)} OAuth credential${storedCredentials.youtube && storedCredentials.twitch ? "s" : ""} loaded from secure storage.`
        );
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!platformChatOAuthCredentials.youtube && !platformChatOAuthCredentials.twitch) {
      clearPlatformChatOAuthSyncRetry();
      return undefined;
    }

    const timer = setInterval(() => {
      void syncStoredPlatformChatOAuthCredential();
    }, 60000);
    void syncStoredPlatformChatOAuthCredential();
    return () => clearInterval(timer);
  }, [clearPlatformChatOAuthSyncRetry, platformChatOAuthCredentials, syncStoredPlatformChatOAuthCredential]);

  useEffect(() => () => clearPlatformChatOAuthSyncRetry(), [clearPlatformChatOAuthSyncRetry]);

  useEffect(() => {
    if (!shouldPushSceneToEngine(snapshot.state.status)) {
      pendingSceneTransitionRef.current = null;
      sceneUpdateQueue.clear();
      return;
    }
    if (suppressNextScenePushRef.current === scene.id) {
      suppressNextScenePushRef.current = null;
      sceneUpdateQueue.clear();
      return;
    }
    const transition = shouldAnimateSceneTransition(snapshot.state.status)
      ? pendingSceneTransitionRef.current
      : null;
    if (!shouldAnimateSceneTransition(snapshot.state.status)) {
      pendingSceneTransitionRef.current = null;
    }
    sceneUpdateQueue.enqueue({ scene, runtime: renderGraphRuntime, transition });
  }, [renderGraphRuntime, scene, sceneUpdateQueue, snapshot.state.status]);

  useEffect(() => {
    if (!profileLoaded) {
      return;
    }
    void persistProfile(profile).catch(() => undefined);
  }, [persistProfile, profile, profileLoaded]);

  useEffect(() => {
    if (!sceneLoaded) {
      return;
    }
    void saveMobileSceneCollection(JSON.parse(persistableSceneCollectionJson) as SceneCollection).catch(() => undefined);
  }, [persistableSceneCollectionJson, sceneLoaded]);

  useLayoutEffect(() => {
    const trackingProfile = profile.faceTracking;
    const needsCamera = trackingProfile.enabled && trackingProfile.inputMode === "native-camera";
    if (!needsCamera) faceTrackingInput.stop();

    const timer = setInterval(() => {
      const now = Date.now();
      if (needsCamera) {
        faceTrackingInput.refresh(trackingProfile, now);
      }
      const frame =
        trackingProfile.inputMode === "native-camera"
          ? faceTrackingInput.readFrame(now) ?? createLostFaceTrackingFrame(now)
          : createSimulatedFaceTrackingFrame(now, trackingProfile);

      expireExpressionOverride(now);
      setFaceTrackingRuntime((currentTracking) => trackingProfile.enabled
        ? updateFaceTrackingRuntime(
            currentTracking,
            frame,
            trackingProfile,
            now
          )
        : createFaceTrackingRuntimeState(now)
      );
      setAvatarRuntime((current) => tickAutoBlink(current, now));
    }, 140);
    return () => clearInterval(timer);
  }, [expireExpressionOverride, faceTrackingInput, profile.faceTracking]);

  const updateMicLevel = (level: number) => {
    setAvatarRuntime((current) => ({ ...current, mouthOpen: level }));
  };

  const updateExpression = (expression: AvatarExpression) => {
    setAvatarRuntime((current) => setExpression(current, expression));
    updateActiveSceneDocument((current) => ({
      ...current,
      sources: current.sources.map((source) => isAvatarSource(source) ? { ...source, expression } : source)
    }));
  };

  const calibrateFaceTracking = () => {
    setProfile((current) => ({
      ...current,
      faceTracking: calibrateFaceTrackingProfile(current.faceTracking, faceTrackingRuntime)
    }));
  };

  const clearChatReadout = useCallback(({ retryUnconfirmed = true } = {}) => {
    void cancelSpeech({ retryUnconfirmed });
    setChatReader(clearChatReaderSession);
  }, [cancelSpeech]);

  const clearLiveCaptions = useCallback(() => {
    void liveCaptionEngine.stop().catch(() => undefined);
    setLiveCaption((current) => setLiveCaptionStatus(clearLiveCaptionCues(current), "idle"));
  }, [liveCaptionEngine]);

  const checkEncoderCompatibility = useCallback(
    async (nextProfile: StudioProfile, signal?: AbortSignal | null): Promise<EncoderCompatibilityState> => {
      const request = encoderCompatibilityRequest.current + 1;
      encoderCompatibilityRequest.current = request;
      setEncoderCompatibilityState(createCheckingEncoderCompatibility(nextProfile));

      try {
        throwIfStreamStartCancelled(signal);
        const report = await withStreamStartCancellation(
          withEncoderCompatibilityTimeout(engine.inspectEncoder(nextProfile)),
          signal
        );
        const completed = selectCurrentEncoderCompatibility(
          createCompletedEncoderCompatibility(nextProfile, report),
          nextProfile,
          Date.now()
        );
        if (encoderCompatibilityRequest.current === request) {
          setEncoderCompatibilityState(completed);
        }
        return completed;
      } catch (error) {
        if (isStreamOperationCancelledError(error)) {
          if (encoderCompatibilityRequest.current === request) {
            setEncoderCompatibilityState(
              createUncheckedEncoderCompatibility(nextProfile, "Device encoder check cancelled before stream start.")
            );
          }
          throw error;
        }
        const failed = createFailedEncoderCompatibility(
          nextProfile,
          errorToSafeMessage(error, "The native encoder compatibility check failed.")
        );
        if (encoderCompatibilityRequest.current === request) {
          setEncoderCompatibilityState(failed);
        }
        return failed;
      }
    },
    [engine]
  );

  const startStream = async () => {
    if (operationInFlight.current || privacyShieldInFlight.current) {
      return;
    }
    const streamStartAbortController = new AbortController();
    const streamStartSignal = streamStartAbortController.signal;
    activeStreamStartAbortController.current = streamStartAbortController;
    try {
      await runStreamOperation("start", async () => {
        throwIfStreamStartCancelled(streamStartSignal);
        const assessCurrentStart = (compatibility: EncoderCompatibilityState) => {
          const context = streamStartContextRef.current;
          const engineSnapshot = engine.getSnapshot();
          const currentEncoderCompatibility = selectCurrentEncoderCompatibility(
            compatibility,
            context.readiness.sanitizedProfile,
            Date.now()
          );
          const diagnostics = createStreamDiagnostics(
            context.scene,
            context.profile,
            context.readiness,
            engineSnapshot,
            context.streamSessionEvents,
            context.streamHealthSamples,
            context.streamSessionSummaries,
            context.streamValidationRuns,
            context.faceTrackingRuntime,
            {
              chatReader: context.chatReader.settings,
              platformChatConnection: context.platformChatConnection.connection,
              audioRoute: context.audioRoute,
              audioLevelSamples: getAudioLevelSamples(),
              sessionSummaryPending: context.streamSessionSummaryPending,
              sessionMicExpected: context.streamSessionMicExpected,
              liveCaption: context.liveCaption
            }
          );
          const preflight = createStreamStartPreflightReport({
            readiness: context.readiness,
            streamStatus: engineSnapshot.state.status,
            enginePlatform: engineSnapshot.platform,
            profile: context.profile,
            validation: diagnostics.validation,
            validationEvidence: diagnostics.validationEvidence,
            chatReader: context.chatReader.settings,
            platformChatAuth: context.platformChatAuth,
            platformChatOAuthCredentials: context.platformChatOAuthCredentials,
            platformChatConnection: context.platformChatConnection.connection,
            audioRoute: context.audioRoute,
            faceTracking: diagnostics.faceTracking,
            liveCaption: diagnostics.liveCaption,
            evidencePersistence: context.evidencePersistence,
            encoderCompatibility: currentEncoderCompatibility
          });
          const publicLaunchChecklist = createPublicLaunchChecklist({
            preflight,
            diagnostics,
            platformPublishingFreshness: assessPlatformPublishingFreshness(diagnostics.platformPublishing),
            profile: context.profile
          });
          return {
            context,
            diagnostics,
            preflight,
            publicLaunchChecklist,
            encoderCompatibility: currentEncoderCompatibility
          };
        };
        const requireStartAssessment = (
          assessment: ReturnType<typeof assessCurrentStart>,
          requireEncoderEvidence: boolean
        ) => {
          if (!assessment.preflight.canStart) {
            throw new Error(formatStreamStartPreflightBlockMessage(assessment.preflight));
          }
          if (!assessment.publicLaunchChecklist.canStart) {
            throw new Error(formatPublicLaunchChecklistBlockMessage(assessment.publicLaunchChecklist));
          }
          if (
            requireEncoderEvidence &&
            assessment.encoderCompatibility.status !== "supported" &&
            assessment.encoderCompatibility.status !== "warning"
          ) {
            throw new Error(formatEncoderCompatibilityBlockMessage(assessment.encoderCompatibility));
          }
        };

        const initialContext = streamStartContextRef.current;
        const initialAssessment = assessCurrentStart(
          createUncheckedEncoderCompatibility(initialContext.readiness.sanitizedProfile)
        );
        requireStartAssessment(initialAssessment, false);

        const encoderCheck = await checkEncoderCompatibility(
          initialAssessment.context.readiness.sanitizedProfile,
          streamStartSignal
        );
        throwIfStreamStartCancelled(streamStartSignal);
        const verifiedAssessment = assessCurrentStart(encoderCheck);
        requireStartAssessment(verifiedAssessment, true);

        const confirmedContext = verifiedAssessment.context;
        const publicLaunchConfirmation = createPublicLaunchConfirmation(
          confirmedContext.profile,
          verifiedAssessment.publicLaunchChecklist
        );
        if (publicLaunchConfirmation) {
          const confirmed = await withStreamStartCancellation(
            confirmPublicLaunchStart(publicLaunchConfirmation),
            streamStartSignal
          );
          if (!confirmed) {
            const message = formatPublicLaunchConfirmationCancelMessage(publicLaunchConfirmation);
            recordStreamSessionEvent(createStreamSafetyEvent("public-launch-cancelled", message));
            throw new StreamOperationCancelledError(message);
          }
        }

        throwIfStreamStartCancelled(streamStartSignal);
        const finalAssessment = assessCurrentStart(encoderCheck);
        if (finalAssessment.context.profile !== confirmedContext.profile) {
          throw new Error("Stream settings changed during the final launch check. Review them and start again.");
        }
        requireStartAssessment(finalAssessment, true);
        const preparationId = createNativePreparationId();
        await completePublicLaunchStart({
          confirmation: publicLaunchConfirmation,
          prepare: () => {
            throwIfStreamStartCancelled(streamStartSignal);
            void localTestRecording.abort("stream-start");
            beginQualitySession(finalAssessment.context.operatorRevision);
            return withEncoderPreparationCancellation(
              engine.prepare(
                finalAssessment.context.scene,
                finalAssessment.context.readiness.sanitizedProfile,
                preparationId,
                finalAssessment.context.renderGraphRuntime
              ),
              async () => {
                await engine.cancelPrepare(preparationId);
                sceneUpdateQueue.resetAfterNativeIdleConfirmation();
              },
              encoderPreparationTimeoutMs,
              streamStartSignal,
              encoderPreparationCancellationTimeoutMs,
              async () => {
                await stopNativeStreamWithConfirmation(engine, { forceCommand: true });
                sceneUpdateQueue.resetAfterNativeIdleConfirmation();
              }
            );
          },
          start: async () => {
            throwIfStreamStartCancelled(streamStartSignal);
            try {
              await startNativeStreamWithPublishConfirmation(engine, {
                signal: streamStartSignal,
                onCleanupConfirmed: () => sceneUpdateQueue.resetAfterNativeIdleConfirmation(),
                onLateCleanupFailure: (error) => {
                  const failed = createFailedStreamOperation("stop", error);
                  setOperationStatus(failed);
                  recordStreamSessionEvent(createStreamOperationEvent("stop", "failed", failed.message));
                }
              });
            } catch (error) {
              if (error instanceof NativePublishStartCancelledError) {
                throw new StreamOperationCancelledError(error.message);
              }
              throw error;
            }
          },
          onConfirmedStart: (confirmation) => {
            recordStreamSessionEvent(
              createStreamSafetyEvent("public-launch-confirmed", formatPublicLaunchConfirmationEventMessage(confirmation))
            );
          }
        });
        throwIfStreamStartCancelled(streamStartSignal);
        if (finalAssessment.context.profile.streamAnnouncement.promptAfterGoLive) {
          setStreamAnnouncementPromptNonce((current) => current + 1);
        }
        const chatPlan = finalAssessment.context.platformChatConnection.ensureConnected(
          finalAssessment.context.chatReader.settings.enabled
        );
        if (chatPlan.reason !== "platform-chat-disabled") {
          recordStreamSessionEvent(
            createStreamChatEvent(
              chatPlan.action === "connect" ? "auto-connect-started" : "auto-connect-skipped",
              chatPlan.message,
              chatPlan.severity
            )
          );
        }
      });
    } finally {
      if (activeStreamStartAbortController.current === streamStartAbortController) {
        activeStreamStartAbortController.current = null;
      }
    }
  };

  useEffect(() => {
    if (!__DEV__ || !profileLoaded || engine.getSnapshot().platform !== "android") return;
    if (e2ePublishRequest) {
      setE2ePublishRequest(null);
      if (operationInFlight.current || privacyShieldInFlight.current || engine.getSnapshot().state.status !== "idle") return;
      const next = createAndroidE2ePublishProfile(profile, e2ePublishRequest);
      if (next) {
        // Later profile edits can still carry the E2E destination until the app restarts.
        e2eProfileActive.current = true;
        pendingE2ePublishProfile.current = next;
        setProfile(next);
      }
      return;
    }
    const pending = pendingE2ePublishProfile.current;
    pendingE2ePublishProfile.current = null;
    // Start after readiness has been recomputed for the committed profile.
    if (pending && profile === pending) void startStream();
  }, [e2ePublishRequest, engine, profile, profileLoaded, setProfile, startStream]);

  const runStreamOperation = useCallback(async (action: StreamControlAction, operation: () => Promise<void>) => {
    if (operationInFlight.current) {
      return;
    }
    operationInFlight.current = true;
    const pending = createPendingStreamOperation(action);
    setOperationStatus(pending);
    recordStreamSessionEvent(createStreamOperationEvent(action, "started", pending.message));
    try {
      await operation();
      setOperationStatus(null);
      recordStreamSessionEvent(createStreamOperationEvent(action, "succeeded", `${pending.message} completed.`));
    } catch (error) {
      if (isStreamOperationCancelledError(error)) {
        setOperationStatus(null);
        recordStreamSessionEvent(createStreamOperationEvent(action, "cancelled", error.message));
        return;
      }
      const failedAction = error instanceof NativeStreamStopConfirmationError ? "stop" : action;
      const failed = createFailedStreamOperation(failedAction, error);
      setOperationStatus(failed);
      recordStreamSessionEvent(createStreamOperationEvent(failedAction, "failed", failed.message));
    } finally {
      operationInFlight.current = false;
    }
  }, [recordStreamSessionEvent]);

  const reconnectStream = useCallback(async () => {
    if (operationInFlight.current || privacyShieldInFlight.current) {
      return;
    }
    const controller = new AbortController();
    activeReconnectAbortController.current = controller;
    const operationPromise = runStreamOperation("reconnect", async () => {
      await reconnectNativeStreamFailClosed(engine, {
        signal: controller.signal,
        onCleanupConfirmed: () => sceneUpdateQueue.resetAfterNativeIdleConfirmation()
      });
    });
    activeReconnectOperationPromise.current = operationPromise;
    try {
      await operationPromise;
    } finally {
      if (activeReconnectAbortController.current === controller) {
        activeReconnectAbortController.current = null;
      }
      if (activeReconnectOperationPromise.current === operationPromise) {
        activeReconnectOperationPromise.current = null;
      }
    }
  }, [engine, runStreamOperation, sceneUpdateQueue]);

  const stopStream = async () => {
    const pendingStart = activeStreamStartAbortController.current;
    if (pendingStart) {
      pendingStart.abort();
      return;
    }
    const pendingReconnect = activeReconnectAbortController.current;
    const reconnectOperation = activeReconnectOperationPromise.current;
    if (pendingReconnect) {
      pendingReconnect.abort();
      try {
        await reconnectOperation;
      } catch {
        // Emergency Stop must proceed even if reconnect operation bookkeeping fails.
      }
    }
    await runStreamOperation("stop", async () => {
      const shouldDisconnectChat = shouldDisconnectPlatformChatOnStreamStop(platformChatConnection.connection.phase);
      const forceStopCommand = Boolean(pendingReconnect) ||
        (operationStatus?.kind === "error" && operationStatus.action === "stop");
      try {
        await stopNativeStreamWithConfirmation(engine, { forceCommand: forceStopCommand });
        sceneUpdateQueue.resetAfterNativeIdleConfirmation();
      } finally {
        if (shouldDisconnectChat) {
          platformChatConnection.disconnect();
          recordStreamSessionEvent(
            createStreamChatEvent(
              "auto-disconnect-stopped",
              "Stopping stream disconnected platform chat readout.",
              "info"
            )
          );
        }
        clearChatReadout({ retryUnconfirmed: false });
      }
    });
  };
  sceneUpdateTimeoutStopRef.current = () => {
    void stopStream();
  };
  const recordRecoveryDecision = useCallback(
    (decision: Parameters<typeof createStreamRecoveryEvent>[0]) => {
      recordStreamSessionEvent(createStreamRecoveryEvent(decision));
    },
    [recordStreamSessionEvent]
  );
  const autoRecoveryCanStart = useMemo(() => {
    const activeSessionEligible = canAutomateStreamRecovery({
      streamStatus: snapshot.state.status,
      elapsedSeconds: snapshot.health.elapsedSeconds,
      reconnectAttempts: snapshot.health.reconnectAttempts,
      publicLaunchCanStart: false
    });
    if (activeSessionEligible) {
      return true;
    }

    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      snapshot,
      streamSessionEvents,
      streamHealthSamples,
      streamSessionSummaries.summaries,
      streamValidationRuns,
      faceTrackingRuntime,
      {
        chatReader: chatReader.settings,
        platformChatConnection: platformChatConnection.connection,
        audioRoute,
        audioLevelSamples: getAudioLevelSamples(),
        sessionSummaryPending: streamSessionSummaries.summaryPending,
        sessionMicExpected: streamSessionSummaries.sessionMicExpected,
        liveCaption
      }
    );
    const preflight = createStreamStartPreflightReport({
      readiness,
      streamStatus: snapshot.state.status,
      enginePlatform: snapshot.platform,
      profile,
      validation: diagnostics.validation,
      validationEvidence: diagnostics.validationEvidence,
      chatReader: chatReader.settings,
      platformChatAuth,
      platformChatOAuthCredentials,
      platformChatConnection: platformChatConnection.connection,
      audioRoute,
      faceTracking: diagnostics.faceTracking,
      liveCaption: diagnostics.liveCaption,
      evidencePersistence
    });
    const publicLaunchChecklist = createPublicLaunchChecklist({
      preflight,
      diagnostics,
      platformPublishingFreshness: assessPlatformPublishingFreshness(diagnostics.platformPublishing),
      profile
    });

    return canAutomateStreamRecovery({
      streamStatus: snapshot.state.status,
      elapsedSeconds: snapshot.health.elapsedSeconds,
      reconnectAttempts: snapshot.health.reconnectAttempts,
      publicLaunchCanStart: publicLaunchChecklist.canStart
    });
  }, [
    audioRoute,
    chatReader.settings,
    faceTrackingRuntime,
    getAudioLevelSamples,
    liveCaption,
    platformChatAuth,
    platformChatConnection.connection,
    profile,
    readiness,
    scene,
    snapshot,
    streamHealthSamples,
    streamSessionEvents,
    streamSessionSummaries.summaries,
    streamSessionSummaries.summaryPending,
    streamSessionSummaries.sessionMicExpected,
    streamValidationRuns,
    evidencePersistence
  ]);
  const qualityAutomationDiagnostics = useMemo(
    () =>
      createStreamDiagnostics(
        scene,
        profile,
        readiness,
        snapshot,
        streamSessionEvents,
        streamHealthSamples,
        streamSessionSummaries.summaries,
        persistedStreamValidationRuns,
        faceTrackingRuntime,
        {
          chatReader: chatReader.settings,
          platformChatConnection: platformChatConnection.connection,
          audioRoute,
          audioLevelSamples: getAudioLevelSamples(),
          sessionSummaryPending: streamSessionSummaries.summaryPending,
          sessionMicExpected: streamSessionSummaries.sessionMicExpected,
          liveCaption
        }
      ),
    [
      audioRoute,
      chatReader.settings,
      faceTrackingRuntime,
      getAudioLevelSamples,
      liveCaption,
      platformChatConnection.connection,
      profile,
      readiness,
      scene,
      snapshot,
      streamHealthSamples,
      streamSessionEvents,
      streamSessionSummaries.summaries,
      streamSessionSummaries.summaryPending,
      streamSessionSummaries.sessionMicExpected,
      persistedStreamValidationRuns
    ]
  );
  const { decision: qualityAutomationDecision, owner: qualityDecisionOwner } = useMemo(
    () => {
      const decision = createStreamQualityAutomationDecision({
        advisor: qualityAutomationDiagnostics.qualityAdvisor,
        streamStatus: snapshot.state.status,
        elapsedSeconds: snapshot.health.elapsedSeconds,
        allowDeferredTarget: qualitySessionOwner?.operatorRevision === operatorRevision &&
          (snapshot.state.status === "live" || snapshot.state.status === "reconnecting"),
        canApplyLiveTarget: !manualQualityPending && canApplyStreamQualityAdvisorTargetLive(
          profile,
          qualityAutomationDiagnostics.qualityAdvisor.suggestedTarget,
          snapshot.platform === "android"
            ? {
                videoBitrate: true,
                audioBitrate: false,
                fps: false
              }
            : { videoBitrate: true, audioBitrate: false, fps: false }
        )
      });
      return {
        decision: deferNativeOwnedBitrateDecision(
          decision,
          snapshot.nativeRuntime?.publisher.bitrateAdaptation?.controlOwner === "native"
        ),
        owner: qualitySessionOwner && { session: qualitySessionOwner.session, operatorRevision }
      };
    },
    [
      profile,
      operatorRevision,
      qualitySessionOwner,
      manualQualityPending,
      qualityAutomationDiagnostics.qualityAdvisor,
      snapshot.health.elapsedSeconds,
      snapshot.nativeRuntime?.publisher.bitrateAdaptation?.controlOwner,
      snapshot.state.status
    ]
  );

  useStreamAutoRecovery({
    engine,
    snapshot,
    quality: readiness.sanitizedProfile.quality,
    canStart: autoRecoveryCanStart,
    operationInFlight,
    runStreamOperation,
    reconnectStream,
    onRecoveryDecision: recordRecoveryDecision
  });
  const liveVideoBitrate = canChangeVideoBitrateLive({
    streamStatus: snapshot.state.status,
    operationInFlight: operationStatus?.kind === "pending",
    bitrateControlOwner: snapshot.nativeRuntime?.publisher.bitrateAdaptation?.controlOwner,
    updatePending
  });
  const markQualityWriter = (writer: typeof qualityWriter) => {
    qualityWriteInFlight.current = writer !== null;
    setQualityWriter(writer);
  };
  const onLiveVideoBitrateApply = async (kbps: number) => {
    const latest = engine.getSnapshot();
    if (!liveVideoBitrate.allowed || !canChangeVideoBitrateLive({
      streamStatus: latest.state.status,
      operationInFlight: operationInFlight.current,
      bitrateControlOwner: latest.nativeRuntime?.publisher.bitrateAdaptation?.controlOwner,
      updatePending: qualityWriteInFlight.current
    }).allowed) return;
    const requestedFrom = profile;
    const next = createLiveVideoBitrateProfile(requestedFrom, kbps);
    setLiveBitrateError(null);
    if (next === requestedFrom) return;
    markQualityWriter("manual");
    try {
      await withNativeControlDeadline(() => engine.updateQuality(next), { kind: "quality-update" });
      setProfile(current => commitAppliedLiveQuality(current, requestedFrom, next.quality));
    } catch (error) {
      const reason = errorToSafeMessage(error, "Live video bitrate update failed.");
      setLiveBitrateError(reason);
      recordStreamSessionEvent(createStreamQualityAutomationEvent({
        ...qualityAutomationDecision,
        command: "alert",
        key: `live-video-bitrate-failed:${Date.now()}`,
        severity: "fail",
        title: "Live video bitrate update failed",
        summary: "The live video bitrate was not updated.",
        reason,
        action: "Check the stream status before retrying."
      }));
    } finally {
      markQualityWriter(null);
    }
  };
  const qualityAutomationPresentation = useStreamQualityAutomation({
    decision: qualityAutomationDecision,
    decisionOwner: qualityDecisionOwner,
    owner: qualitySessionOwner,
    operatorRevision,
    receipt: qualityWriteReceipt,
    streamStatus: snapshot.state.status,
    onDecision: (decision) => recordStreamSessionEvent(createStreamQualityAutomationEvent(decision)),
    onApplyLiveTarget: (target) => {
      if (qualityWriteInFlight.current) return;
      markQualityWriter("automatic");
      const nextProfile = applyStreamQualityAdvisorTarget(profile, target);
      void withNativeControlDeadline(
        () => engine.updateQuality(nextProfile),
        { kind: "quality-update" }
      )
        .then(() => commitLiveQuality((current) => commitAppliedLiveQuality(current, profile, nextProfile.quality)))
        .catch((error) => {
          const safeMessage = errorToSafeMessage(error, "Live quality update failed.");
          recordStreamSessionEvent(
            createStreamQualityAutomationEvent({
              ...qualityAutomationDecision,
              command: "alert",
              key: `live-quality-update-failed:${Date.now()}`,
              severity: "fail",
              title: "Live quality update failed",
              summary: "The native encoder rejected the live quality update.",
              reason: safeMessage,
              action: "Keep the current stream stable; stop and restart with the safer quality target if instability continues."
            })
          );
        }).finally(() => markQualityWriter(null));
    },
    onApplyNextTarget: commitDeferredQuality
  });

  const submitChatComment = (author: string, body: string) => {
    setChatReader((current) => enqueueChatMessage(current, createChatMessage({ author, body })));
  };

  const pinChatComment = (messageId: string) => {
    setChatReader((current) => pinChatMessage(current, messageId, Date.now()));
  };

  const unpinChatComment = () => {
    setChatReader(unpinChatMessage);
  };

  const updateChatSettings = (settings: Partial<ChatReaderSettings>) => {
    if (settings.enabled === false) void cancelSpeech();
    setChatReader((current) => updateChatReaderSettings(current, settings));
  };

  const clearChatComments = () => {
    clearChatReadout();
  };

  const updateLiveCaptionSettings = (settings: Partial<LiveCaptionSettings>) => {
    setSceneCollection((currentCollection) =>
      updateActiveScene(currentCollection, syncLiveCaptionTextSourceForSettings(selectActiveScene(currentCollection), settings, profile.quality))
    );
    setLiveCaption((current) => updateLiveCaptionSettingsDomain(current, settings));
  };

  const submitTestLiveCaptionCue = () => {
    setLiveCaption((current) => insertLiveCaptionTestCue(current));
  };

  const activatePrivacyShield = useCallback(async () => {
    clearChatReadout();
    if (privacyShieldInFlight.current) {
      return;
    }
    const soundboardStop = soundboard.panicStop("privacy-shield");
    const fromScene = programSceneRef.current;
    suspendExpressionShortcuts();
    void localTestRecording.abort("privacy-shield");
    const pendingStart = activeStreamStartAbortController.current;
    pendingStart?.abort();
    const pendingReconnect = activeReconnectAbortController.current;
    pendingReconnect?.abort();
    const nextCollection = activatePrivacyShieldScene(sceneCollection);
    const nextScene = selectActiveScene(nextCollection);
    const nextProfile = applyEmergencyBroadcastMute(profile);

    const sceneChanged = nextCollection.activeSceneId !== sceneCollection.activeSceneId;
    pendingPrivacyShield.current = true;
    setSceneTransitionPreview(null);
    pendingSceneTransitionRef.current = null;
    sceneUpdateQueue.clear();
    suppressNextScenePushRef.current = sceneChanged ? nextScene.id : null;
    setSceneCollection(nextCollection);
    setProfile(nextProfile);
    void persistProfile(nextProfile).catch(() => undefined);
    clearLiveCaptions();
    recordStreamSessionEvent(
      createStreamSafetyEvent(
        "privacy-shield-armed",
        "Privacy Shield requested a blackout scene, muted audio, and stopped chat readout."
      )
    );

    if (pendingStart) {
      return;
    }

    const nativeStatus = engine.getSnapshot().state.status;
    if (!pendingReconnect && !shouldPushSceneToEngine(nativeStatus)) {
      return;
    }
    privacyShieldInFlight.current = true;
    const stopPendingBroadcast = Boolean(pendingReconnect) ||
      nativeStatus === "preparing" || nativeStatus === "reconnecting";
    try {
      if (stopPendingBroadcast) {
        await stopNativeStreamWithConfirmation(engine, { forceCommand: true });
        sceneUpdateQueue.resetAfterNativeIdleConfirmation();
        return;
      }

      await Promise.all([
        withNativeControlDeadline(
          () => engine.updateScene(
            nextScene,
            { chatMessages: [], captions: [], captionsEnabled: false },
            sceneChanged
              ? createNativeSceneTransitionRequest(fromScene, sceneCollection.transition, { forceCut: true })
              : null
          ),
          { kind: "privacy-shield-scene" }
        ),
        withNativeControlDeadline(
          () => engine.updateQuality(nextProfile),
          { kind: "privacy-shield-quality" }
        ),
        withNativeControlDeadline(
          async () => {
            const result = await soundboardStop;
            if (!result.ok && soundboard.runtime.capability.supported) {
              throw new Error("Privacy Shield soundboard stop failed.");
            }
          },
          { kind: "privacy-shield-soundboard" }
        )
      ]);
    } catch (error) {
      if (stopPendingBroadcast) {
        recordStreamSessionEvent(createStreamSafetyEvent(
          "privacy-shield-failed",
          errorToSafeMessage(error, "Privacy Shield could not confirm that the pending broadcast stopped.")
        ));
        return;
      }
      const updateMessage = errorToSafeMessage(error, "Privacy Shield native update failed.");
      let failClosedMessage = `${updateMessage} Emergency stream stop requested.`;
      try {
        await stopNativeStreamWithConfirmation(engine, { forceCommand: true });
        sceneUpdateQueue.resetAfterNativeIdleConfirmation();
      } catch (stopError) {
        failClosedMessage = `${updateMessage} ${errorToSafeMessage(stopError, "Emergency stream stop also failed.")}`;
      }
      recordStreamSessionEvent(createStreamSafetyEvent("privacy-shield-failed", failClosedMessage));
    } finally {
      privacyShieldInFlight.current = false;
    }
  }, [
    localTestRecording.abort,
    soundboard.panicStop,
    soundboard.runtime.capability.supported,
    clearChatReadout,
    suspendExpressionShortcuts,
    clearLiveCaptions,
    engine,
    persistProfile,
    profile,
    recordStreamSessionEvent,
    programSceneRef,
    sceneCollection,
    sceneUpdateQueue
  ]);

  const updatePlatformChatSettings = (settings: Partial<PlatformChatSettings>) => {
    setProfile((current) => ({
      ...current,
      platformChat: normalizePlatformChatSettings({
        ...current.platformChat,
        ...settings
      })
    }));
  };

  const updatePlatformChatAuth = (settings: Partial<PlatformChatAuthSession>) => {
    setPlatformChatAuth((current) =>
      normalizePlatformChatAuthSession({
        ...current,
        ...settings
      })
    );
  };

  const updatePlatformChatOAuth = (settings: Partial<PlatformChatOAuthSettings>) => {
    setPlatformChatOAuth((current) =>
      normalizePlatformChatOAuthSettings({
        ...current,
        ...settings
      })
    );
  };

  const startPlatformChatOAuth = async () => {
    try {
      const flow = createPlatformChatOAuthFlow(profile.platformChat.platform, platformChatOAuth);
      setPlatformChatOAuthFlow(flow);
      setPlatformChatOAuthStatus(`OAuth started for ${profile.platformChat.platform}. Complete consent and paste the callback URL.`);
      await Linking.openURL(flow.authorizationUrl);
    } catch (error) {
      setPlatformChatOAuthStatus(toErrorMessage(error));
    }
  };

  const startTwitchDeviceOAuth = async () => {
    try {
      const result = await runPlatformApiOperation("Twitch device OAuth start", () =>
        startTwitchDeviceCodeOAuthFlow(platformChatOAuth, fetch)
      );
      setTwitchDeviceOAuthFlow(result.flow);
      setPlatformChatOAuthStatus(result.message);
      await Linking.openURL(result.flow.verificationUri);
    } catch (error) {
      setPlatformChatOAuthStatus(toErrorMessage(error));
    }
  };

  const pollTwitchDeviceOAuth = async () => {
    try {
      const result = await runPlatformApiOperation("Twitch device OAuth polling", () =>
        pollTwitchDeviceCodeOAuthFlow(twitchDeviceOAuthFlow, platformChatOAuth, fetch)
      );
      if (result.status === "pending") {
        setTwitchDeviceOAuthFlow(result.flow);
        setPlatformChatOAuthStatus(result.message);
        return;
      }

      await persistPlatformChatOAuthCredential(result.credential);
      setTwitchDeviceOAuthFlow(null);
      setPlatformChatOAuthStatus(result.message);
    } catch (error) {
      setPlatformChatOAuthStatus(toErrorMessage(error));
    }
  };

  const applyPlatformChatOAuthCallback = async () => {
    try {
      const result = await runPlatformApiOperation("OAuth callback exchange", () =>
        completePlatformChatOAuthCallback(platformChatOAuth.callbackUrl, platformChatOAuthFlow, platformChatOAuth, fetch)
      );
      await persistPlatformChatOAuthCredential(result.credential);
      setPlatformChatOAuthFlow(null);
      setPlatformChatOAuth((current) => ({
        ...current,
        callbackUrl: ""
      }));
      setPlatformChatOAuthStatus(`${result.credential.platform === "youtube" ? "YouTube" : "Twitch"} OAuth connected and saved securely on this device.`);
    } catch (error) {
      setPlatformChatOAuthStatus(toErrorMessage(error));
    }
  };

  const preparePlatformApiCredential = async (
    platform: PlatformChatOAuthCredential["platform"]
  ): Promise<PlatformChatOAuthCredential | null> => {
    const result = await ensureFreshPlatformChatOAuthCredential(
      getPlatformChatOAuthCredential(platformChatOAuthCredentials, platform),
      platformChatOAuth,
      fetch
    );
    if (result.credential && (result.refreshed || result.validated)) {
      await persistPlatformChatOAuthCredential(result.credential);
      if (result.message) {
        setPlatformChatOAuthStatus(result.message);
      }
    }
    return result.credential;
  };

  const applyPlatformStreamKey = async () => {
    const platform = resolvePlatformStreamKeyOperationPlatform(profile);
    try {
      const operationInfo = getPlatformStreamKeyOperationInfo(platform);
      await runPlatformApiOperation(operationInfo.operationLabel, async () => {
        const credential = await preparePlatformApiCredential(platform);
        const result =
          platform === "youtube"
            ? await rotateYouTubeStreamKey(profile, credential, fetch)
            : await syncTwitchStreamKey(profile, credential, fetch);
        const updatedProfile = soundboard.preserveSoundboard(result.profile);
        setProfile(updatedProfile);
        await persistProfile(updatedProfile).catch(() => undefined);
        setPlatformStreamKeyStatus({ platform, message: result.message });
      });
    } catch (error) {
      setPlatformStreamKeyStatus({ platform, message: toErrorMessage(error) });
    }
  };

  const applyPlatformPublishingSetup = async () => {
    try {
      await runPlatformApiOperation("Platform publishing setup", async () => {
        if (profile.destination.platform === "custom") {
          throw new Error("Platform publishing setup requires a YouTube Live or Twitch destination.");
        }
        const credential = await preparePlatformApiCredential(profile.destination.platform === "youtube-live" ? "youtube" : "twitch");
        const result =
          profile.destination.platform === "youtube-live"
            ? await createYouTubeBroadcastAndBindStream(profile, credential, fetch)
            : await applyTwitchChannelMetadata(profile, credential, fetch);
        const updatedProfile = soundboard.preserveSoundboard(result.profile);
        setProfile(updatedProfile);
        await persistProfile(updatedProfile).catch(() => undefined);
        setPlatformPublishingStatus(result.message);
      });
    } catch (error) {
      setPlatformPublishingStatus(toErrorMessage(error));
    }
  };

  const transitionYouTubeBroadcastState = async (broadcastStatus: YouTubeBroadcastTransitionStatus) => {
    try {
      await runPlatformApiOperation(`YouTube broadcast ${broadcastStatus}`, async () => {
        const engineSnapshot = engine.getSnapshot();
        const diagnostics = createStreamDiagnostics(
          scene,
          profile,
          readiness,
          engineSnapshot,
          streamSessionEvents,
          streamHealthSamples,
          streamSessionSummaries.summaries,
          streamValidationRuns,
          faceTrackingRuntime,
          {
            chatReader: chatReader.settings,
            platformChatConnection: platformChatConnection.connection,
            audioRoute,
            audioLevelSamples: getAudioLevelSamples(),
            sessionSummaryPending: streamSessionSummaries.summaryPending,
            sessionMicExpected: streamSessionSummaries.sessionMicExpected,
            liveCaption
          }
        );
        const startPreflight = createStreamStartPreflightReport({
          readiness,
          streamStatus: engineSnapshot.state.status,
          enginePlatform: engineSnapshot.platform,
          profile,
          validation: diagnostics.validation,
          validationEvidence: diagnostics.validationEvidence,
          chatReader: chatReader.settings,
          platformChatAuth,
          platformChatOAuthCredentials,
          platformChatConnection: platformChatConnection.connection,
          audioRoute,
          faceTracking: diagnostics.faceTracking,
          liveCaption: diagnostics.liveCaption,
          evidencePersistence
        });
        const publicLaunchChecklist = createPublicLaunchChecklist({
          preflight: startPreflight,
          diagnostics,
          platformPublishingFreshness: assessPlatformPublishingFreshness(diagnostics.platformPublishing),
          profile
        });
        const preflight = createYouTubeBroadcastTransitionPreflightReport({
          profile,
          transitionStatus: broadcastStatus,
          streamStatus: engineSnapshot.state.status,
          validation: diagnostics.validation,
          publicLaunchChecklist,
          platformChatOAuthCredentials
        });
        if (!preflight.canProceed) {
          throw new Error(formatPlatformPublishingPreflightBlockMessage(preflight));
        }
        const credential = await preparePlatformApiCredential("youtube");
        const result = await transitionYouTubeBroadcast(profile, credential, broadcastStatus, fetch);
        const updatedProfile = soundboard.preserveSoundboard(result.profile);
        setProfile(updatedProfile);
        await persistProfile(updatedProfile).catch(() => undefined);
        setPlatformPublishingStatus(result.message);
        if (broadcastStatus === "live") {
          void runStreamAnnouncementAutoPost(result.profile, "youtube-live-transition");
        }
      });
    } catch (error) {
      setPlatformPublishingStatus(toErrorMessage(error));
    }
  };

  const refreshPlatformPublishingStatus = async () => {
    try {
      await runPlatformApiOperation("Platform publishing status refresh", async () => {
        const credential = await preparePlatformApiCredential(profile.destination.platform === "youtube-live" ? "youtube" : "twitch");
        const result =
          profile.destination.platform === "youtube-live"
            ? await refreshYouTubeBroadcastStatus(profile, credential, fetch)
            : profile.destination.platform === "twitch"
              ? await refreshTwitchChannelStatus(profile, credential, fetch)
              : null;

        if (!result) {
          throw new Error("Platform publishing status refresh requires a YouTube Live or Twitch destination.");
        }

        const updatedProfile = soundboard.preserveSoundboard(result.profile);
        setProfile(updatedProfile);
        await persistProfile(updatedProfile).catch(() => undefined);
        setPlatformPublishingStatus(result.message);
        if (result.profile.destination.platform === "youtube-live") {
          void runStreamAnnouncementAutoPost(result.profile, "youtube-status-refresh");
        }
        if (result.profile.destination.platform === "twitch") {
          void runStreamAnnouncementAutoPost(result.profile, "twitch-status-refresh");
        }
      });
    } catch (error) {
      setPlatformPublishingStatus(toErrorMessage(error));
    }
  };

  const ingestPlatformChatSample = () => {
    if (!profile.platformChat.enabled) {
      return;
    }
    const result = createPlatformChatSample(profile.platformChat);
    const arrivals = result.messages.map(message => stampChatMessageArrival(message, Date.now()));
    setChatReader((current) => arrivals.reduce(enqueueChatMessage, current));
  };

  const clearSavedStreamKey = async () => {
    if (operationInFlight.current) {
      return;
    }
    const nextProfile = clearStreamKey(profile);
    setProfile(nextProfile);
    await persistProfile(nextProfile).catch(() => undefined);
  };

  const clearCompletedStreamSessionSummaries = () => {
    streamSessionSummaries.clearSummaries();
  };

  const retryEvidencePersistence = async () => {
    const sessionRequest = sessionSummaryPersistenceRequest.current + 1;
    const validationRequest = validationRunPersistenceRequest.current + 1;
    sessionSummaryPersistenceRequest.current = sessionRequest;
    validationRunPersistenceRequest.current = validationRequest;
    setStreamSessionSummaryPersistenceStatus("loading");
    setStreamValidationRunPersistenceStatus("loading");

    const [sessionResult, validationResult] = await Promise.allSettled([
      loadMobileStreamSessionSummaries(),
      loadMobileStreamValidationRuns()
    ]);

    if (sessionSummaryPersistenceRequest.current === sessionRequest) {
      if (sessionResult.status === "fulfilled") {
        setPersistedStreamSessionSummaries(sessionResult.value);
        setStreamSessionSummaryPersistenceStatus("ready");
      } else {
        setStreamSessionSummaryPersistenceStatus("unavailable");
      }
      setStreamSessionSummariesLoaded(true);
    }

    if (validationRunPersistenceRequest.current === validationRequest) {
      if (validationResult.status === "fulfilled") {
        setStreamValidationRuns((current) => mergeStreamValidationRuns(current, validationResult.value));
        setPersistedStreamValidationRuns(validationResult.value);
        setStreamValidationRunPersistenceStatus("ready");
      } else {
        setStreamValidationRunPersistenceStatus("unavailable");
      }
      setStreamValidationRunsLoaded(true);
    }
  };

  const recordStreamValidationRun = (run: StreamValidationRun) => {
    setStreamValidationRuns((current) => {
      const next = appendStreamValidationRun(current, run);
      return next;
    });
  };

  const clearRecordedStreamValidationRuns = () => {
    setStreamValidationRuns([]);
    const request = validationRunPersistenceRequest.current + 1;
    validationRunPersistenceRequest.current = request;
    const clearing = transitionEvidencePersistenceClear(
      {
        loaded: streamValidationRunsLoaded,
        status: streamValidationRunPersistenceStatus
      },
      "started"
    );
    setStreamValidationRunsLoaded(clearing.loaded);
    setStreamValidationRunPersistenceStatus(clearing.status);
    void clearMobileStreamValidationRuns()
      .then(() => {
        if (validationRunPersistenceRequest.current !== request) {
          return;
        }
        const settled = transitionEvidencePersistenceClear(clearing, "verified");
        setPersistedStreamValidationRuns([]);
        setStreamValidationRunsLoaded(settled.loaded);
        setStreamValidationRunPersistenceStatus(settled.status);
      })
      .catch(() => {
        if (validationRunPersistenceRequest.current === request) {
          const settled = transitionEvidencePersistenceClear(clearing, "failed");
          setStreamValidationRunsLoaded(settled.loaded);
          setStreamValidationRunPersistenceStatus(settled.status);
        }
      });
  };

  const studioBackup = useStudioBackupController({
    sceneCollection, profile,
    environment: {
      streamStatus: snapshot.state.status,
      privacyShieldSceneActive: sceneCollection.activeSceneId === privacyShieldSceneId,
      ready: sceneLoaded && profileLoaded,
      operationPending: operationStatus?.kind === "pending" || Boolean(platformApiOperationLabel) ||
        updatePending || diagnosis.state.phase === "running" || onboarding.presentation.wizardOpen ||
        isRecordingBusy(localTestRecording.runtime.status) || e2ePublishRequest !== null
    },
    isMutationAllowed: () => engine.getSnapshot().state.status === "idle" && !operationInFlight.current &&
      !privacyShieldInFlight.current && !e2eProfileActive.current && pendingE2ePublishProfile.current === null &&
      !platformApiOperationGate.getCurrentLabel(),
    commit(next) {
      expressionShortcuts.clear();
      setSceneTransitionPreview(null);
      pendingSceneTransitionRef.current = null;
      sceneUpdateQueue.clear();
      setSceneCollection(next.sceneCollection);
      setProfile(next.profile);
      const active = selectActiveScene(next.sceneCollection);
      if (!active.sources.some(source => source.id === selectedSourceId)) {
        setSelectedSourceId(active.sources[0]?.id ?? "");
      }
      setAvatarRuntime(createAvatarRuntimeStateFromScene(active, Date.now()));
    }
  });

  const streamTemplates = useStreamTemplates({
    profile, sceneCollection,
    streamStatus: snapshot.state.status,
    operationBusy: operationStatus?.kind === "pending",
    platformApiBusy: Boolean(platformApiOperationLabel),
    getStreamStatus: () => engine.getSnapshot().state.status,
    hasPendingOperation: () => operationInFlight.current || pendingPrivacyShield.current || privacyShieldInFlight.current ||
      Boolean(platformApiOperationGate.getCurrentLabel()),
    getSecrets: (current) => createDiagnosticRedactionSecrets({
      streamKey: current.destination.streamKey,
      discordWebhookUrl: current.streamAnnouncement.discordWebhookUrl,
      platformChatOAuthCredentials: platformChatOAuthCredentialsRef.current,
      platformChatOAuthFlow,
      twitchDeviceOAuthFlow
    }),
    commit(next, previous) {
      if (next.profile !== previous.profile) setProfile(next.profile);
      syncStreamTemplateBgm(soundboard, next.profile, previous.profile);
      if (next.sceneCollection === previous.sceneCollection) return;
      if (next.sceneCollection.activeSceneId !== previous.sceneCollection.activeSceneId) {
        expressionShortcuts.clear();
        setSceneTransitionPreview(null);
        pendingSceneTransitionRef.current = null;
        const active = selectActiveScene(next.sceneCollection);
        setSelectedSourceId((id) => active.sources.some((source) => source.id === id) ? id : active.sources[0]?.id ?? "");
        setAvatarRuntime(createAvatarRuntimeStateFromScene(active, Date.now()));
      }
      setSceneCollection(next.sceneCollection);
    }
  });

  return (
    <SafeAreaProvider>
      <MobileStudioScreen
        studioBackup={studioBackup}
        streamTemplates={streamTemplates}
        onboarding={onboarding.binding}
        localTestRecording={localTestRecording}
        soundboard={soundboard}
        scene={authoredScene}
        programScene={scene}
        expressionShortcuts={expressionShortcuts}
        scenes={sceneCollection.scenes}
        activeSceneId={sceneCollection.activeSceneId}
        sceneTransitionSettings={sceneCollection.transition}
        sceneTransitionPreview={sceneTransitionPreview}
        profile={profile}
        selectedSourceId={selectedSourceId}
        snapshot={snapshot}
        streamSessionEvents={streamSessionEvents}
        streamHealthSamples={streamHealthSamples}
        streamSessionSummaries={streamSessionSummaries.summaries}
        streamSessionSummaryPending={streamSessionSummaries.summaryPending}
        streamSessionMicExpected={streamSessionSummaries.sessionMicExpected}
        audioLevelSamples={getAudioLevelSamples()}
        streamValidationRuns={persistedStreamValidationRuns}
        evidencePersistence={evidencePersistence}
        qualityAutomationDecision={qualityAutomationPresentation}
        operationStatus={operationStatus}
        encoderCompatibility={encoderCompatibility}
        streamAnnouncementPromptNonce={streamAnnouncementPromptNonce}
        streamAnnouncementAutoPostStatus={streamAnnouncementAutoPostStatus}
        streamAnnouncementWebhookStorageNotice="Discord webhook URL is stored in the mobile secure store."
        readiness={readiness}
        liveCaption={liveCaption}
        liveCaptionCues={liveCaptionCues}
        chatReader={chatReader}
        chatReadoutStopStatus={chatReadoutStopStatus}
        platformChat={profile.platformChat}
        platformChatAuth={platformChatAuth}
        platformChatOAuth={platformChatOAuth}
        platformChatOAuthCredentials={platformChatOAuthCredentials}
        platformChatOAuthFlow={platformChatOAuthFlow}
        twitchDeviceOAuthFlow={twitchDeviceOAuthFlow}
        platformChatOAuthStatus={platformChatOAuthStatus}
        platformStreamKeyStatus={platformStreamKeyStatusMessage}
        platformPublishingStatus={platformPublishingStatus}
        platformApiOperationLabel={platformApiOperationLabel}
        platformChatConnection={platformChatConnection.connection}
        audioRoute={audioRoute}
        avatarRuntime={trackingProfile.enabled ? {
          ...avatarRuntime,
          expression: faceTrackingRuntime.expression,
          mouthOpen: faceTrackingRuntime.mouthOpen,
          blink: faceTrackingRuntime.blink
        } : avatarRuntime}
        faceTrackingRuntime={faceTrackingRuntime}
        onSceneChange={updateActiveSceneDocument}
        onSceneSwitch={switchScene}
        onSceneCreate={createScene}
        onSceneDuplicate={duplicateScene}
        onSceneTransitionChange={updateSceneTransitionSettings}
        liveVideoBitrate={liveVideoBitrate}
        liveBitrateError={liveBitrateError}
        onLiveVideoBitrateApply={onLiveVideoBitrateApply}
        deviceQualityDiagnosis={diagnosis.state}
        onDeviceQualityDiagnosisRun={() => void diagnosis.run()}
        onDeviceQualityDiagnosisUndo={diagnosis.undo}
        onProfileChange={setProfile}
        onSelectSource={setSelectedSourceId}
        onMicLevelChange={updateMicLevel}
        onExpressionChange={updateExpression}
        onFaceTrackingCalibrate={calibrateFaceTracking}
        onEncoderCompatibilityCheck={() => checkEncoderCompatibility(profile).then(() => undefined)}
        onStart={startStream}
        onStop={stopStream}
        onReconnect={reconnectStream}
        onChatCommentSubmit={submitChatComment}
        chatOverlayEffects={{
          programOutputSupported: NativeModules.LiveCasterNative?.chatOverlayRichEnabled === true,
          onTestEffect: (id) => {
            const sequence = chatTestSequence.current++;
            const now = Date.now();
            setChatReader(current => triggerChatTestEffect(current, id, now, sequence));
          },
          onPinLatest: () => setChatReader(current => pinLatestChatMessage(current, Date.now())),
          onUnpin: unpinChatComment
        }}
        onChatCommentPin={pinChatComment}
        onChatCommentUnpin={unpinChatComment}
        onChatReaderSettingsChange={updateChatSettings}
        onChatCommentsClear={clearChatComments}
        onLiveCaptionSettingsChange={updateLiveCaptionSettings}
        onLiveCaptionClear={() => setLiveCaption(clearLiveCaptionDisplay)}
        onLiveCaptionTestCue={submitTestLiveCaptionCue}
        onPlatformChatSettingsChange={updatePlatformChatSettings}
        onPlatformChatAuthChange={updatePlatformChatAuth}
        onPlatformChatOAuthChange={updatePlatformChatOAuth}
        onPlatformChatOAuthStart={startPlatformChatOAuth}
        onTwitchDeviceOAuthStart={startTwitchDeviceOAuth}
        onTwitchDeviceOAuthPoll={pollTwitchDeviceOAuth}
        onPlatformChatOAuthCallbackApply={applyPlatformChatOAuthCallback}
        onPlatformStreamKeyApply={applyPlatformStreamKey}
        onPlatformPublishingApply={applyPlatformPublishingSetup}
        onPlatformPublishingStatusRefresh={refreshPlatformPublishingStatus}
        onYouTubeBroadcastTransition={transitionYouTubeBroadcastState}
        onStreamAnnouncementWebhookTest={testStreamAnnouncementAutoPost}
        onPlatformChatConnect={platformChatConnection.connect}
        onPlatformChatDisconnect={platformChatConnection.disconnect}
        onPlatformChatSampleIngest={ingestPlatformChatSample}
        onClearStreamKey={clearSavedStreamKey}
        onPrivacyShieldActivate={activatePrivacyShield}
        onClearStreamSessionSummaries={clearCompletedStreamSessionSummaries}
        onEvidencePersistenceRetry={retryEvidencePersistence}
        onRecordStreamValidationRun={recordStreamValidationRun}
        onClearStreamValidationRuns={clearRecordedStreamValidationRuns}
      />
    </SafeAreaProvider>
  );
};

const applyAvatarRuntime = (scene: SceneDocument, mouthOpen: number, blink: number): SceneDocument => {
  const next = scene.sources.some(isAvatarSource)
    ? { ...scene, sources: scene.sources.map((source) => isAvatarSource(source) ? { ...source, mouthOpen, blink } : source) }
    : scene;
  return applyAvatarRuntimeToLayeredRigs(next, mouthOpen, blink);
};

const shouldPushSceneToEngine = (status: NativeEngineSnapshot["state"]["status"]) =>
  status === "preparing" || status === "live" || status === "reconnecting";

const shouldAnimateSceneTransition = (status: NativeEngineSnapshot["state"]["status"]) =>
  status === "live" || status === "reconnecting";

const mergeOAuthAuth = (
  current: PlatformChatAuthSession,
  update: PlatformChatAuthSession
): PlatformChatAuthSession =>
  normalizePlatformChatAuthSession({
    youtubeAccessToken: update.youtubeAccessToken || current.youtubeAccessToken,
    twitchOauthToken: update.twitchOauthToken || current.twitchOauthToken,
    twitchLogin: update.twitchLogin || current.twitchLogin
  });

const shouldDisconnectPlatformChatOnStreamStop = (phase: string): boolean =>
  phase === "connecting" || phase === "connected" || phase === "failed";

const confirmPublicLaunchStart = (confirmation: PublicLaunchConfirmation): Promise<boolean> =>
  new Promise((resolve) => {
    let settled = false;
    const settle = (value: boolean) => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(value);
    };

    Alert.alert(
      "Confirm public start",
      confirmation.message,
      [
        {
          text: "Cancel",
          style: "cancel",
          onPress: () => settle(false)
        },
        {
          text: confirmation.confirmationLabel,
          style: "destructive",
          onPress: () => settle(true)
        }
      ],
      {
        cancelable: true,
        onDismiss: () => settle(false)
      }
    );
  });

const formatStoredOAuthPlatforms = (credentials: PlatformChatOAuthCredentialStore): string =>
  [credentials.youtube ? "YouTube" : "", credentials.twitch ? "Twitch" : ""].filter(Boolean).join(" and ");

const toErrorMessage = (error: unknown): string => errorToSafeMessage(error, "OAuth operation failed.");

const isPlatformChatOAuthCallbackUrl = (url: string): boolean =>
  url.startsWith("mobilelivecaster://oauth/") || url.startsWith("com.mobilelivecaster.app:/oauth/");

const shouldClearStoredOAuthCredential = (message: string): boolean => /HTTP (400|401|403)\b/.test(message);
