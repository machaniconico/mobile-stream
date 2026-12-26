import { useAvatarExpressionOverride, useProgramSceneRef } from "../native/useAvatarExpressionOverride";
import { projectAvatarExpressions } from "../domain/avatarExpressionShortcuts";
import { useStudioBackupController } from "../native/useStudioBackupController";
import { syncStreamTemplateBgm, useStreamTemplates } from "../native/useStreamTemplates";
import { isRecordingBusy } from "../domain/localTestRecording";
import { privacyShieldSceneId } from "../domain/scene";
import { resolveInitialOnboardingVisibility } from "../domain/onboarding";
import { useOnboardingController } from "../native/useOnboardingController";
import { loadOnboardingState, saveOnboardingState, isOnboardingStorageAvailable } from "../storage/localStore";
import type { ProgramCaptureFrame } from "../domain/programCaptureDrawList";
import { useLocalTestRecordingController } from "../native/useLocalTestRecordingController";
import { useSoundboardController } from "../native/useSoundboardController";
import { collectWebDeviceCapabilities } from "./webDeviceCapabilities";
import { useDeviceQualityDiagnosis } from "../native/useDeviceQualityDiagnosis";
import { shouldRunInitialDeviceQualityDiagnosis } from "../native/initialDeviceQualityDiagnosis";
import { canChangeVideoBitrateLive, createLiveVideoBitrateProfile } from "../domain/qualitySettingsEditor";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
  createSimulatedFaceTrackingFrame,
  updateFaceTrackingRuntime
} from "../domain/faceTracking";
import {
  clearLiveCaptionCues,
  clearLiveCaptionDisplay,
  createDefaultLiveCaptionState,
  formatLiveCaptionFailureLogMessage,
  ingestLiveCaptionCue,
  insertLiveCaptionTestCue,
  selectLiveCaptionCues,
  setLiveCaptionStatus,
  updateLiveCaptionSettings as updateLiveCaptionSettingsDomain,
  type LiveCaptionSettings
} from "../domain/liveCaption";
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
  startTwitchDeviceCodeOAuthFlow,
  upsertPlatformChatOAuthCredential,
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
import { createPlatformApiOperationGate, PlatformApiOperationInFlightError } from "../domain/platformApiOperationGate";
import { createPlatformApiRetrySchedule } from "../domain/platformApiRetry";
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
  formatPublicLaunchConfirmationEventMessage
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
  type PNGTuberSource,
  type Live2DSource,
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
import { canAutomateStreamRecovery } from "../domain/streamRecovery";
import {
  createStreamStartPreflightReport,
  formatStreamStartPreflightBlockMessage
} from "../domain/streamStartPreflight";
import { createStreamDiagnostics } from "../domain/streamDiagnostics";
import { createDiagnosticRedactionSecrets } from "../domain/diagnosticSecrets";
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
  type StreamAudioLevelSource,
  type StreamAudioLevelSample,
  type StreamSessionSummary
} from "../domain/streamSessionSummary";
import {
  appendStreamValidationRun,
  normalizeStreamValidationRuns,
  type StreamValidationRun
} from "../domain/streamValidationEvidence";
import { createNativePreparationId, type NativeEngineSnapshot } from "../native/LiveCasterNative";
import { NativeSceneUpdateQueue } from "../native/NativeSceneUpdateQueue";
import { withNativeControlDeadline } from "../native/NativeControlOperation";
import { NativeStreamStopConfirmationError, stopNativeStreamWithConfirmation } from "../native/NativeStreamStopConfirmation";
import { reconnectNativeStreamFailClosed } from "../native/NativeReconnectConfirmation";
import { MockLiveCaster } from "../native/MockLiveCaster";
import { useChatSpeechQueue, type ChatSpeechQueueEvent } from "../native/ChatSpeechEngine";
import { usePlatformChatConnection } from "../native/usePlatformChatConnection";
import { useStreamAutoRecovery } from "../native/useStreamAutoRecovery";
import { useStreamHealthHistory } from "../native/useStreamHealthHistory";
import { useStreamQualityAutomation } from "../native/useStreamQualityAutomation";
import { useQualityProfileOwner } from "../native/useQualityProfileOwner";
import { useStreamSessionLog } from "../native/useStreamSessionLog";
import { useStreamSessionSummaries } from "../native/useStreamSessionSummaries";
import {
  clearStreamSessionSummaries,
  clearStreamValidationRuns,
  claimInitialQualityDiagnosis,
  loadProfile,
  readStoredProfileState,
  loadSceneCollection,
  loadStreamSessionSummaries,
  loadStreamValidationRuns,
  saveProfile,
  saveSceneCollection,
  saveStreamSessionSummaries,
  saveStreamValidationRuns
} from "../storage/localStore";
import { WebChatSpeechEngine } from "./WebChatSpeechEngine";
import { WebLiveCaptionEngine } from "./WebLiveCaptionEngine";
import {
  applyCurrentWebAvatarRig,
  commitWebAvatarRigSynchronously,
  type WebAvatarAutoRigInput,
  type WebAvatarAutoRigRequest
} from "../screens/webAvatarAutoRig";

const Studio = lazy(async () => {
  const [
    { StudioScreen }, { WebSoundboardEngine }, { WebLocalTestRecordingEngine }, { createProgramCaptureSurface }
  ] = await Promise.all([
    import("../screens/StudioScreen"),
    import("./WebSoundboardEngine"),
    import("./WebLocalTestRecordingEngine"),
    import("./programCaptureSurface")
  ]);
  const createRecorder = (getFrame: () => ProgramCaptureFrame) =>
    new WebLocalTestRecordingEngine({ captureSource: createProgramCaptureSurface({ getFrame }) });
  return { default: () => <StudioApp StudioScreen={StudioScreen} WebSoundboardEngine={WebSoundboardEngine} createRecorder={createRecorder} /> };
});

export const App = () => (
  <Suspense fallback={<div className="studio-loading" role="status">Loading studio...</div>}>
    <Studio />
  </Suspense>
);

const isAvatarSource = (source: SceneDocument["sources"][number]): source is PNGTuberSource | Live2DSource | VRMSource =>
  source.kind === "pngtuber" || source.kind === "live2d" || source.kind === "vrm";

const StudioApp = ({ StudioScreen, WebSoundboardEngine, createRecorder }: {
  WebSoundboardEngine: typeof import("./WebSoundboardEngine").WebSoundboardEngine;
  StudioScreen: typeof import("../screens/StudioScreen").StudioScreen;
  createRecorder: (getFrame: () => ProgramCaptureFrame) => import("../native/LocalTestRecordingEngine").LocalTestRecordingEngine;
}) => {
  const [storedProfileState] = useState(() => readStoredProfileState());
  const platformApiOperationGate = useMemo(() => createPlatformApiOperationGate(), []);
  const chatSpeechEngine = useMemo(() => new WebChatSpeechEngine(), []);
  const liveCaptionEngine = useMemo(() => new WebLiveCaptionEngine(), []);
  const [sceneCollection, setSceneCollection] = useState<SceneCollection>(() => loadSceneCollection() ?? createDefaultSceneCollection());
  const pendingPrivacyShield = useRef(false);
  useLayoutEffect(() => { pendingPrivacyShield.current = false; }, [sceneCollection]);
  const authoredScene = useMemo(() => selectActiveScene(sceneCollection), [sceneCollection]);
  const {
    profile, setProfile, operatorRevision, owner: qualitySessionOwner, receipt: qualityWriteReceipt,
    beginQualitySession, commitLiveQuality, commitDeferredQuality
  } = useQualityProfileOwner(() => loadProfile() ?? createDefaultStudioProfile());
  const [avatarRuntime, setAvatarRuntime] = useState(() => createAvatarRuntimeStateFromScene(authoredScene, Date.now()));
  const [faceTrackingRuntime, setFaceTrackingRuntime] = useState(() => createFaceTrackingRuntimeState(Date.now()));
  const {
    controls: expressionShortcuts,
    expire: expireExpressionOverride,
    suspend: suspendExpressionShortcuts
  } = useAvatarExpressionOverride(authoredScene);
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
  const captureFrame = useRef<ProgramCaptureFrame>({ scene, runtime: {} });
  const engine = useMemo(() => new MockLiveCaster({
    soundboard: new WebSoundboardEngine(),
    localTestRecorder: createRecorder(() => captureFrame.current)
  }), [createRecorder]);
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
  const platformChatOAuthCredentialsRef = useRef(platformChatOAuthCredentials);
  const [platformStreamKeyStatus, setPlatformStreamKeyStatus] = useState(() => createPlatformStreamKeyIdleStatus(profile));
  const [platformPublishingStatus, setPlatformPublishingStatus] = useState("Platform publishing setup idle.");
  const [selectedSourceId, setSelectedSourceId] = useState("source-avatar");
  const [sceneTransitionPreview, setSceneTransitionPreview] = useState<SceneTransitionPreview | null>(null);
  const [snapshot, setSnapshot] = useState<NativeEngineSnapshot>(() => engine.getSnapshot());
  const [onboardingStartup] = useState(() => {
    const persisted = loadOnboardingState();
    const visibility = resolveInitialOnboardingVisibility({
      persisted, storedProfileState, storageAvailable: isOnboardingStorageAvailable(),
      streamStatus: snapshot.state.status, e2eActive: false
    });
    return { persisted, visibility };
  });
  const onboarding = useOnboardingController({
    save: saveOnboardingState,
    startup: onboardingStartup,
    environment: {
      streamStatus: snapshot.state.status,
      privacyShieldSceneActive: sceneCollection.activeSceneId === privacyShieldSceneId,
      e2eActive: false
    }
  });
  const [operationStatus, setOperationStatus] = useState<StreamOperationStatus | null>(null);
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
  const operationInFlight = useRef(false);
  const diagnosis = useDeviceQualityDiagnosis({
    profile, setProfile,
    enginePlatform: snapshot.platform,
    getCapabilities: collectWebDeviceCapabilities,
    inspect: candidate => engine.inspectEncoder(candidate),
    canContinue: () => engine.getSnapshot().state.status === "idle" && !operationInFlight.current
  });
  const initialGate = useRef<Promise<boolean> | null>(null);
  useEffect(() => {
    let cancelled = false;
    // StrictMode replays the effect. Reuse the claim and let only the live effect start the probe.
    initialGate.current ??= shouldRunInitialDeviceQualityDiagnosis({
      storedProfileState,
      e2eActive: false,
      claim: claimInitialQualityDiagnosis
    });
    void initialGate.current.then((allowed) => {
      if (!cancelled && allowed) void diagnosis.run("initial");
    });
    return () => { cancelled = true; };
  }, [storedProfileState, diagnosis.run]);
  const qualityWriteInFlight = useRef(false);
  const [qualityWriter, setQualityWriter] = useState<"manual" | "automatic" | null>(null);
  const updatePending = qualityWriter !== null;
  const manualQualityPending = qualityWriter === "manual";
  const [liveBitrateError, setLiveBitrateError] = useState<string | null>(null);
  useEffect(() => { setLiveBitrateError(null); }, [snapshot.state.status, profile.quality]);
  const latestAvatarRigTickets = useRef(new Map<string, object>());
  const activeReconnect = useRef<{ controller: AbortController; operation: Promise<void> } | null>(null);
  const pendingSceneTransitionRef = useRef<NativeSceneTransitionRequest | null>(null);
  const suppressNextScenePushRef = useRef<string | null>(null);
  const streamAnnouncementAutoPostedSessionKeys = useRef(new Set<string>());
  const streamAnnouncementAutoPostPendingSessionKeys = useRef(new Set<string>());
  const audioLevelSamplesRef = useRef<StreamAudioLevelSample[]>([]);
  const readiness = useMemo(() => createReadinessReport(scene, profile), [scene, profile]);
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
      liveCaptionClock,
      liveCaptionCues,
      snapshot.health.elapsedSeconds,
      snapshot.state.status,
      textOverlayClock
    ]
  );
  useLayoutEffect(() => {
    captureFrame.current = { scene, runtime: renderGraphRuntime };
  }, [scene, renderGraphRuntime]);
  const platformStreamKeyStatusMessage = useMemo(
    () => resolvePlatformStreamKeyStatusMessage(platformStreamKeyStatus, profile),
    [platformStreamKeyStatus, profile]
  );
  const initialStreamSessionSummaries = useMemo(() => loadStreamSessionSummaries(), []);
  const initialStreamValidationRuns = useMemo(() => loadStreamValidationRuns(), []);
  const [streamValidationRuns, setStreamValidationRuns] = useState<StreamValidationRun[]>(() =>
    normalizeStreamValidationRuns(initialStreamValidationRuns)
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
      )
    }),
    [engine, recordStreamSessionEvent]
  );
  useEffect(() => () => sceneUpdateQueue.clear(), [sceneUpdateQueue]);
  useEffect(() => () => activeReconnect.current?.controller.abort(), [engine]);
  const recordAudioLevelSample = useCallback((level: number, source: StreamAudioLevelSource) => {
    audioLevelSamplesRef.current = appendStreamAudioLevelSample(
      audioLevelSamplesRef.current,
      createStreamAudioLevelSample(level, source)
    );
  }, []);
  const getAudioLevelSamples = useCallback(() => audioLevelSamplesRef.current, []);
  useEffect(() => {
    if (snapshot.state.status === "preparing") {
      audioLevelSamplesRef.current = [];
    }
  }, [snapshot.state.status]);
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

      const secrets = createDiagnosticRedactionSecrets({
        streamKey: nextProfile.destination.streamKey,
        discordWebhookUrl: nextProfile.streamAnnouncement.discordWebhookUrl,
        platformChatOAuthCredentials
      });
      const preview = createStreamAnnouncementPreview({
        profile: nextProfile,
        twitchLogin: platformChatOAuthCredentials.twitch?.twitchLogin ?? platformChatAuth.twitchLogin,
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
    [engine, platformChatAuth.twitchLogin, platformChatOAuthCredentials, recordStreamSessionEvent]
  );
  const testStreamAnnouncementAutoPost = useCallback(
    () => runStreamAnnouncementAutoPost(profile, "youtube-status-refresh", true),
    [profile, runStreamAnnouncementAutoPost]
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
  const persistStreamSessionSummaries = useCallback(
    (summaries: StreamSessionSummary[]) =>
      saveStreamSessionSummaries(summaries, [profile.destination.streamKey, profile.streamAnnouncement.discordWebhookUrl]),
    [profile.destination.streamKey, profile.streamAnnouncement.discordWebhookUrl]
  );
  const clearPersistedStreamSessionSummaries = useCallback(() => {
    clearStreamSessionSummaries();
  }, []);
  const streamSessionSummaries = useStreamSessionSummaries({
    snapshot,
    events: streamSessionEvents,
    healthSamples: streamHealthSamples,
    quality: readiness.sanitizedProfile.quality,
    micExpected:
      !readiness.sanitizedProfile.broadcastMixer.mic.muted &&
      readiness.sanitizedProfile.broadcastMixer.mic.volume > 0,
    initialSummaries: initialStreamSessionSummaries,
    onSummariesChange: persistStreamSessionSummaries,
    onSummariesClear: clearPersistedStreamSessionSummaries,
    getAudioLevelSamples
  });

  useEffect(() => engine.subscribe(setSnapshot), [engine]);
  const { cancelSpeech, stopStatus: chatReadoutStopStatus } = useChatSpeechQueue(chatReader, setChatReader, chatSpeechEngine, { onSpeechEvent: recordChatSpeechEvent });

  useEffect(() => {
    if (!liveCaption.settings.enabled) {
      setLiveCaptionClock(Date.now());
      return undefined;
    }
    const timer = window.setInterval(() => setLiveCaptionClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [liveCaption.settings.enabled]);

  useEffect(() => {
    if (!hasActiveTextOverlayClockSources) {
      setTextOverlayClock(Date.now());
      return undefined;
    }
    const timer = window.setInterval(() => setTextOverlayClock(Date.now()), 500);
    return () => window.clearInterval(timer);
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
        setLiveCaptionStatus(current, "unsupported", "Speech recognition is not available in this browser.")
      );
      return () => {
        active = false;
      };
    }

    setLiveCaption((current) => setLiveCaptionStatus(current, "listening"));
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
    saveSceneCollection(JSON.parse(persistableSceneCollectionJson) as SceneCollection);
  }, [persistableSceneCollectionJson]);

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

  const requestAvatarAutoRig = useCallback(async (
    target: Omit<WebAvatarAutoRigRequest, "ticket">,
    analyze: () => Promise<WebAvatarAutoRigInput>
  ) => {
    const setupLocked = () => {
      const status = engine.getSnapshot().state.status;
      return status === "live" || status === "reconnecting" || status === "preparing" || status === "stopping" ||
        operationInFlight.current || Boolean(platformApiOperationGate.getCurrentLabel());
    };
    if (setupLocked()) return;

    const key = JSON.stringify([target.sceneId, target.sourceId]);
    const request = { ...target, ticket: {} };
    latestAvatarRigTickets.current.set(key, request.ticket);
    let input: WebAvatarAutoRigInput;
    try {
      input = await analyze();
    } catch {
      return;
    }
    const latestTicket = latestAvatarRigTickets.current.get(key);
    if (latestTicket !== request.ticket || setupLocked()) return;

    commitWebAvatarRigSynchronously(() => {
      setSceneCollection((currentCollection) => {
        const current = selectActiveScene(currentCollection);
        const next = applyCurrentWebAvatarRig(current, request, input, { setupLocked: false, latestTicket });
        return next === current ? currentCollection : updateActiveScene(currentCollection, next);
      });
    });
  }, [engine, platformApiOperationGate]);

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

  const clearExpressionOverride = expressionShortcuts.clear;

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
    const timeout = window.setTimeout(
      () => setSceneTransitionPreview(null),
      Math.max(80, sceneTransitionPreview.settings.durationMs + 80)
    );
    return () => window.clearTimeout(timeout);
  }, [sceneTransitionPreview]);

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
    saveProfile(profile);
  }, [profile]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      const trackingProfile = profile.faceTracking;

      expireExpressionOverride(now);
      setFaceTrackingRuntime((currentTracking) => trackingProfile.enabled
        ? updateFaceTrackingRuntime(
            currentTracking,
            createSimulatedFaceTrackingFrame(now, trackingProfile),
            trackingProfile,
            now
          )
        : createFaceTrackingRuntimeState(now)
      );
      setAvatarRuntime((current) => tickAutoBlink(current, now));
    }, 120);
    return () => window.clearInterval(timer);
  }, [expireExpressionOverride, profile.faceTracking]);

  useEffect(() => {
    recordAudioLevelSample(
      trackingProfile.enabled ? faceTrackingRuntime.mouthOpen : avatarRuntime.mouthOpen,
      trackingProfile.enabled ? "face-tracking" : "manual"
    );
  }, [avatarRuntime.mouthOpen, faceTrackingRuntime, recordAudioLevelSample, trackingProfile.enabled]);

  const updateMicLevel = (level: number) => {
    if (trackingProfile.enabled) recordAudioLevelSample(level, "manual");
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
    void liveCaptionEngine.stop().catch((error) => console.warn("Live caption stop failed", formatLiveCaptionFailureLogMessage(error)));
    setLiveCaption((current) => setLiveCaptionStatus(clearLiveCaptionCues(current), "idle"));
  }, [liveCaptionEngine]);

  const startStream = async () => {
    await runStreamOperation("start", async () => {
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
          audioLevelSamples: getAudioLevelSamples(),
          sessionSummaryPending: streamSessionSummaries.summaryPending,
          sessionMicExpected: streamSessionSummaries.sessionMicExpected,
          liveCaption
        }
      );
      const preflight = createStreamStartPreflightReport({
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
        faceTracking: diagnostics.faceTracking,
        liveCaption: diagnostics.liveCaption
      });
      if (!preflight.canStart) {
        throw new Error(formatStreamStartPreflightBlockMessage(preflight));
      }
      const publicLaunchChecklist = createPublicLaunchChecklist({
        preflight,
        diagnostics,
        platformPublishingFreshness: assessPlatformPublishingFreshness(diagnostics.platformPublishing),
        profile
      });
      if (!publicLaunchChecklist.canStart) {
        throw new Error(formatPublicLaunchChecklistBlockMessage(publicLaunchChecklist));
      }
      const publicLaunchConfirmation = createPublicLaunchConfirmation(profile, publicLaunchChecklist);
      if (publicLaunchConfirmation) {
        const confirmed = window.confirm(publicLaunchConfirmation.message);
        if (!confirmed) {
          const message = formatPublicLaunchConfirmationCancelMessage(publicLaunchConfirmation);
          recordStreamSessionEvent(createStreamSafetyEvent("public-launch-cancelled", message));
          throw new StreamOperationCancelledError(message);
        }
      }
      await completePublicLaunchStart({
        confirmation: publicLaunchConfirmation,
        prepare: () => {
          void localTestRecording.abort("stream-start");
          beginQualitySession(operatorRevision);
          return engine.prepare(scene, readiness.sanitizedProfile, createNativePreparationId(), renderGraphRuntime);
        },
        start: () => engine.start(),
        onConfirmedStart: (confirmation) => {
          recordStreamSessionEvent(
            createStreamSafetyEvent("public-launch-confirmed", formatPublicLaunchConfirmationEventMessage(confirmation))
          );
        }
      });
      if (profile.streamAnnouncement.promptAfterGoLive) {
        setStreamAnnouncementPromptNonce((current) => current + 1);
      }
      const chatPlan = platformChatConnection.ensureConnected(chatReader.settings.enabled);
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
  };

  const stopStream = async () => {
    const reconnect = activeReconnect.current;
    if (reconnect) {
      reconnect.controller.abort();
      await reconnect.operation;
    }
    await runStreamOperation("stop", async () => {
      const shouldDisconnectChat = shouldDisconnectPlatformChatOnStreamStop(platformChatConnection.connection.phase);
      try {
        await stopNativeStreamWithConfirmation(engine);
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

  const reconnectStream = async () => {
    if (operationInFlight.current) return;
    const controller = new AbortController();
    const operation = runStreamOperation("reconnect", async () => {
      await reconnectNativeStreamFailClosed(engine, {
        signal: controller.signal,
        onCleanupConfirmed: () => sceneUpdateQueue.resetAfterNativeIdleConfirmation()
      });
    });
    activeReconnect.current = { controller, operation };
    try {
      await operation;
    } finally {
      if (activeReconnect.current?.operation === operation) {
        activeReconnect.current = null;
      }
    }
  };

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
      faceTracking: diagnostics.faceTracking,
      liveCaption: diagnostics.liveCaption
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
    streamValidationRuns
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
        streamValidationRuns,
        faceTrackingRuntime,
        {
          chatReader: chatReader.settings,
          platformChatConnection: platformChatConnection.connection,
          audioLevelSamples: getAudioLevelSamples(),
          sessionSummaryPending: streamSessionSummaries.summaryPending,
          sessionMicExpected: streamSessionSummaries.sessionMicExpected,
          liveCaption
        }
      ),
    [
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
      streamValidationRuns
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
          { videoBitrate: true, audioBitrate: true, fps: true }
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
      void withNativeControlDeadline(() => engine.updateQuality(nextProfile), { kind: "quality-update" })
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
    const fromScene = programSceneRef.current;
    const soundboardStop = soundboard.panicStop("privacy-shield");
    suspendExpressionShortcuts();
    void localTestRecording.abort("privacy-shield");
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
    clearChatReadout();
    clearLiveCaptions();
    recordStreamSessionEvent(
      createStreamSafetyEvent(
        "privacy-shield-armed",
        "Privacy Shield switched to a blackout scene, muted all broadcast audio channels, and stopped chat readout."
      )
    );

    if (!shouldPushSceneToEngine(snapshot.state.status)) {
      return;
    }

    try {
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
      const updateMessage = errorToSafeMessage(error, "Privacy Shield native update failed.");
      let failClosedMessage = `${updateMessage} Emergency stream stop requested.`;
      try {
        await stopNativeStreamWithConfirmation(engine, { forceCommand: true });
        sceneUpdateQueue.resetAfterNativeIdleConfirmation();
      } catch (stopError) {
        failClosedMessage = `${updateMessage} ${errorToSafeMessage(stopError, "Emergency stream stop also failed.")}`;
      }
      recordStreamSessionEvent(createStreamSafetyEvent("privacy-shield-failed", failClosedMessage));
    }
  }, [
    localTestRecording.abort,
    soundboard.panicStop,
    soundboard.runtime.capability.supported,
    clearChatReadout,
    suspendExpressionShortcuts,
    clearLiveCaptions,
    engine,
    profile,
    recordStreamSessionEvent,
    programSceneRef,
    sceneCollection,
    sceneUpdateQueue,
    snapshot.state.status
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

  const rememberPlatformChatOAuthCredential = (credential: PlatformChatOAuthCredential) => {
    const optimisticCredentials = upsertPlatformChatOAuthCredential(platformChatOAuthCredentialsRef.current, credential);
    platformChatOAuthCredentialsRef.current = optimisticCredentials;
    setPlatformChatOAuthCredentials((current) => {
      const nextCredentials = upsertPlatformChatOAuthCredential(current, credential);
      platformChatOAuthCredentialsRef.current = nextCredentials;
      return nextCredentials;
    });
    setPlatformChatAuth((currentAuth) => mergeOAuthAuth(currentAuth, createPlatformChatAuthFromCredentialStore(optimisticCredentials)));
  };

  const startPlatformChatOAuth = () => {
    try {
      const flow = createPlatformChatOAuthFlow(profile.platformChat.platform, platformChatOAuth);
      setPlatformChatOAuthFlow(flow);
      setPlatformChatOAuthStatus(`OAuth started for ${profile.platformChat.platform}. Complete consent and paste the callback URL.`);
      window.open(flow.authorizationUrl, "_blank", "noopener,noreferrer");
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
      window.open(result.flow.verificationUri, "_blank", "noopener,noreferrer");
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

      setPlatformChatAuth((current) => mergeOAuthAuth(current, result.auth));
      rememberPlatformChatOAuthCredential(result.credential);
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
      setPlatformChatAuth((current) => mergeOAuthAuth(current, result.auth));
      rememberPlatformChatOAuthCredential(result.credential);
      setPlatformChatOAuthFlow(null);
      setPlatformChatOAuth((current) => ({
        ...current,
        callbackUrl: ""
      }));
      setPlatformChatOAuthStatus(result.message);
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
      rememberPlatformChatOAuthCredential(result.credential);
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
        setProfile(soundboard.preserveSoundboard(result.profile));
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
        setProfile(soundboard.preserveSoundboard(result.profile));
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
          faceTracking: diagnostics.faceTracking,
          liveCaption: diagnostics.liveCaption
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
        setProfile(soundboard.preserveSoundboard(result.profile));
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

        setProfile(soundboard.preserveSoundboard(result.profile));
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

  const clearSavedStreamKey = () => {
    setProfile((current) => clearStreamKey(current));
  };

  const clearCompletedStreamSessionSummaries = () => {
    streamSessionSummaries.clearSummaries();
  };

  const recordStreamValidationRun = (run: StreamValidationRun) => {
    setStreamValidationRuns((current) => {
      const next = appendStreamValidationRun(current, run);
      saveStreamValidationRuns(next, [profile.destination.streamKey, profile.streamAnnouncement.discordWebhookUrl]);
      return next;
    });
  };

  const clearRecordedStreamValidationRuns = () => {
    clearStreamValidationRuns();
    setStreamValidationRuns([]);
  };

  const studioBackup = useStudioBackupController({
    sceneCollection, profile,
    environment: {
      streamStatus: snapshot.state.status,
      privacyShieldSceneActive: sceneCollection.activeSceneId === privacyShieldSceneId,
      ready: true,
      operationPending: operationStatus?.kind === "pending" || Boolean(platformApiOperationLabel) ||
        updatePending || diagnosis.state.phase === "running" || onboarding.presentation.wizardOpen ||
        isRecordingBusy(localTestRecording.runtime.status)
    },
    isMutationAllowed: () => engine.getSnapshot().state.status === "idle" && !operationInFlight.current &&
      !platformApiOperationGate.getCurrentLabel(),
    commit(next) {
      expressionShortcuts.clear();
      setSceneTransitionPreview(null);
      pendingSceneTransitionRef.current = null;
      sceneUpdateQueue.clear();
      latestAvatarRigTickets.current.clear();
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
    hasPendingOperation: () => operationInFlight.current || pendingPrivacyShield.current ||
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
      <StudioScreen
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
        streamValidationRuns={streamValidationRuns}
        qualityAutomationDecision={qualityAutomationPresentation}
        operationStatus={operationStatus}
        streamAnnouncementPromptNonce={streamAnnouncementPromptNonce}
        streamAnnouncementAutoPostStatus={streamAnnouncementAutoPostStatus}
        streamAnnouncementWebhookStorageNotice="Browser mode keeps the Discord webhook URL in memory only; reload clears it."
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
        avatarRuntime={trackingProfile.enabled ? {
          ...avatarRuntime,
          expression: faceTrackingRuntime.expression,
          mouthOpen: faceTrackingRuntime.mouthOpen,
          blink: faceTrackingRuntime.blink
        } : avatarRuntime}
        faceTrackingRuntime={faceTrackingRuntime}
        onSceneChange={updateActiveSceneDocument}
        onAvatarAutoRig={requestAvatarAutoRig}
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
        onStart={startStream}
        onStop={stopStream}
        onReconnect={reconnectStream}
        onChatCommentSubmit={submitChatComment}
        chatOverlayEffects={{
          programOutputSupported: true,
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
        onRecordStreamValidationRun={recordStreamValidationRun}
        onClearStreamValidationRuns={clearRecordedStreamValidationRuns}
      />
  );
};

const applyAvatarRuntime = (scene: SceneDocument, mouthOpen: number, blink: number): SceneDocument => {
  const next = scene.sources.some(isAvatarSource)
    ? { ...scene, sources: scene.sources.map((source) => isAvatarSource(source) ? { ...source, mouthOpen, blink } : source) }
    : scene;
  return next;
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

const toErrorMessage = (error: unknown): string => errorToSafeMessage(error, "OAuth operation failed.");
