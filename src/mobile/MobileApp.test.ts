import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("MobileApp OAuth credential state", () => {
  it("clears stored OAuth credentials from the current state and persists the same store", () => {
    const source = readFileSync(new URL("./MobileApp.tsx", import.meta.url), "utf8");

    expect(source).toContain("const platformChatOAuthCredentialsRef = useRef(platformChatOAuthCredentials);");
    expect(source).toContain("setPlatformChatOAuthCredentials((current) => {");
    expect(source).toContain("nextCredentials = platform ? removePlatformChatOAuthCredential(current, platform) : createEmptyPlatformChatOAuthCredentialStore()");
    expect(source).toContain("await saveSecureOAuthCredentials(nextCredentials)");
    expect(source).not.toContain("...platformChatOAuthCredentials,\n          [platform]: null");
  });

  it("does not silently ignore secure-storage failures when clearing OAuth credentials", () => {
    const source = readFileSync(new URL("./MobileApp.tsx", import.meta.url), "utf8");

    expect(source).toContain("let secureStoreUpdateFailed = false;");
    expect(source).toContain("secureStoreUpdateFailed = true;");
    expect(source).toContain("saved OAuth credentials may still exist on this device");
    expect(source).not.toContain("Secure storage update failed: ${");
    expect(source).not.toContain("await saveSecureOAuthCredentials(nextCredentials).catch(() => undefined)");
    expect(source).not.toContain("await clearSecureOAuthCredential().catch(() => undefined)");
  });

  it("hooks Discord announcement autopost to native platform-visible live success signals", () => {
    const source = readFileSync(new URL("./MobileApp.tsx", import.meta.url), "utf8");

    expect(source).toContain("runStreamAnnouncementAutoPost(result.profile, \"youtube-live-transition\")");
    expect(source).toContain("runStreamAnnouncementAutoPost(result.profile, \"twitch-status-refresh\")");
    expect(source).toContain("createStreamAnnouncementAutoPostDecision({");
    expect(source).toContain("enginePlatform: engineSnapshot.platform");
    expect(source).toContain("const activeSessionKeys = new Set([");
    expect(source).toContain("...streamAnnouncementAutoPostedSessionKeys.current");
    expect(source).toContain("...streamAnnouncementAutoPostPendingSessionKeys.current");
    expect(source).toContain("postedSessionKeys: activeSessionKeys");
    expect(source.indexOf("streamAnnouncementAutoPostPendingSessionKeys.current.add(decision.sessionKey)")).toBeLessThan(
      source.indexOf("const result = await postDiscordStreamAnnouncement({")
    );
    expect(source.indexOf("streamAnnouncementAutoPostedSessionKeys.current.add(decision.sessionKey)")).toBeGreaterThan(
      source.indexOf("const result = await postDiscordStreamAnnouncement({")
    );
    expect(source).toContain("streamAnnouncementAutoPostPendingSessionKeys.current.delete(decision.sessionKey)");
    expect(source).toContain("formatStreamAnnouncementAuditMessage(preview, result.message)");
    expect(source).not.toContain("Content: ${preview.text}");
  });

  it("gates live quality changes by the active native encoder capability", () => {
    const source = readFileSync(new URL("./MobileApp.tsx", import.meta.url), "utf8");

    expect(source).toContain('snapshot.platform === "android"');
    expect(source).toContain("videoBitrate: true");
    expect(source).toContain("audioBitrate: false");
    expect(source.match(/fps: false/g)).toHaveLength(2);
    expect(source).not.toContain('fps: profile.androidPublisherMode === "rootencoder"');
    expect(source).toContain("{ videoBitrate: true, audioBitrate: false, fps: false }");
  });

  it("checks the selected native encoders before public launch and exposes manual recheck", () => {
    const source = readFileSync(new URL("./MobileApp.tsx", import.meta.url), "utf8");
    const ios = readFileSync(new URL("./IOSLiveCaster.ts", import.meta.url), "utf8");
    const android = readFileSync(new URL("./AndroidLiveCaster.ts", import.meta.url), "utf8");

    expect(source).toContain("withEncoderCompatibilityTimeout(engine.inspectEncoder(nextProfile))");
    expect(source).toContain("const preparationId = createNativePreparationId()");
    expect(source).toContain("engine.cancelPrepare(preparationId)");
    expect(source).toContain("engine.prepare(");
    expect(source).toContain("createCompletedEncoderCompatibility(nextProfile, report)");
    expect(source).toContain("selectCurrentEncoderCompatibility(");
    expect(source).toContain("const encoderCheck = await checkEncoderCompatibility(");
    expect(source).toContain("streamStartSignal");
    expect(source).toContain("const streamStartContextRef = useRef({");
    expect(source).toContain("const verifiedAssessment = assessCurrentStart(encoderCheck)");
    expect(source).toContain("const finalAssessment = assessCurrentStart(encoderCheck)");
    expect(source).toContain("finalAssessment.context.profile !== confirmedContext.profile");
    expect(source).toContain("audioRoute: context.audioRoute");
    expect(source).toContain("formatEncoderCompatibilityBlockMessage(assessment.encoderCompatibility)");
    expect(source.indexOf("const encoderCheck = await checkEncoderCompatibility")).toBeGreaterThan(
      source.indexOf("const initialAssessment = assessCurrentStart(")
    );
    expect(source.indexOf("const encoderCheck = await checkEncoderCompatibility")).toBeLessThan(
      source.indexOf("const publicLaunchConfirmation = createPublicLaunchConfirmation")
    );
    expect(source).toContain("encoderCompatibility={encoderCompatibility}");
    expect(source).toContain("onEncoderCompatibilityCheck={() => checkEncoderCompatibility(profile)");
    expect(ios).toContain('JSON.stringify({ quality: profile.quality })');
    expect(android).toContain('JSON.stringify({ quality: profile.quality, androidPublisherMode: profile.androidPublisherMode })');
    expect(ios).toContain("inspectEncoder(profileJson: string): Promise<unknown>");
    expect(android).toContain("inspectEncoder(profileJson: string): Promise<unknown>");
    expect(ios).toContain("cancelPrepare(preparationId: string): Promise<NativeEngineSnapshot>");
    expect(android).toContain("cancelPrepare(preparationId: string): Promise<NativeEngineSnapshot>");
  });

  it("routes rechecked native preparation, start, and confirmation through the tested transaction", () => {
    const source = readFileSync(new URL("./MobileApp.tsx", import.meta.url), "utf8");

    expect(source).toContain("await completePublicLaunchStart({");
    expect(source).toContain("return withEncoderPreparationCancellation(");
    expect(source).toContain("startNativeStreamWithPublishConfirmation(engine");
    expect(source).toContain("signal: streamStartSignal");
    expect(source).toContain("onCleanupConfirmed: () => sceneUpdateQueue.resetAfterNativeIdleConfirmation()");
    expect(source).toContain("onLateCleanupFailure: (error) => {");
    expect(source).toContain('createFailedStreamOperation("stop", error)');
    expect(source).toContain("pendingStart.abort()");
    expect(source).toContain("activeStreamStartAbortController.current?.abort()");
    expect(source).toContain("activeStreamStartAbortController.current = streamStartAbortController");
    expect(source).toContain("withStreamStartCancellation(");
    expect(source).toContain("encoderPreparationCancellationTimeoutMs");
    expect(source).toContain("await stopNativeStreamWithConfirmation(engine, { forceCommand: true })");
    expect(source).toContain('error instanceof NativeStreamStopConfirmationError ? "stop" : action');
    expect(source).toContain('operationStatus.action === "stop"');
    expect(source).toContain("forceCommand: forceStopCommand");
    expect(source).toContain("onConfirmedStart: (confirmation) => {");
    expect(source).not.toContain("start: () => engine.start()");
  });

  it("uses current validation failures and durable persistence state for start safety", () => {
    const source = readFileSync(new URL("./MobileApp.tsx", import.meta.url), "utf8");
    const screen = readFileSync(new URL("./MobileStudioScreen.tsx", import.meta.url), "utf8");

    expect(source).toContain("streamSessionSummaries: streamSessionSummaries.summaries");
    expect(source).toContain("streamSessionSummaryPending: streamSessionSummaries.summaryPending");
    expect(source).toContain("streamSessionMicExpected: streamSessionSummaries.sessionMicExpected");
    expect(source).toContain("streamValidationRuns,");
    expect(source).not.toContain("streamValidationRuns: persistedStreamValidationRuns");
    expect(source).toContain("evidencePersistence: context.evidencePersistence");
    expect(source).toContain("evidencePersistence\n        });");
    expect(screen).toContain("evidencePersistence,\n    encoderCompatibility");
  });

  it("records native PCM meter evidence instead of face-motion samples", () => {
    const source = readFileSync(new URL("./MobileApp.tsx", import.meta.url), "utf8");

    expect(source).toContain('"native-pcm"');
    expect(source).toContain("audio?.micRmsLevel");
    expect(source).toContain("audio?.micPeakLevel");
    expect(source).toContain("audio?.micLevelUpdatedAt");
    expect(source).not.toContain('recordAudioLevelSample(nextAvatar.mouthOpen');
    expect(source).not.toContain('recordAudioLevelSample(level, "manual")');
  });

  it("sends native scene transitions and forces Privacy Shield to cut", () => {
    const source = readFileSync(new URL("./MobileApp.tsx", import.meta.url), "utf8");
    const ios = readFileSync(new URL("./IOSLiveCaster.ts", import.meta.url), "utf8");
    const android = readFileSync(new URL("./AndroidLiveCaster.ts", import.meta.url), "utf8");

    expect(source).toContain("pendingSceneTransitionRef.current = createNativeSceneTransitionRequest(");
    expect(source).toContain("sceneUpdateQueue.enqueue({ scene, runtime: renderGraphRuntime, transition })");
    expect(source).toContain("shouldAnimateSceneTransition(snapshot.state.status)");
    expect(source).toContain("pendingSceneTransitionRef.current?.transitionId === transitionId");
    expect(source).toContain("createStreamSceneUpdateFailureEvent(errorToSafeMessage(error");
    expect(source).toContain("onTimeout: () => sceneUpdateTimeoutStopRef.current()");
    expect(source).toContain("sceneUpdateQueue.resetAfterNativeIdleConfirmation()");
    expect(source).toContain("createNativeSceneTransitionRequest(fromScene, sceneCollection.transition, { forceCut: true })");
    expect(source).toContain("setSceneTransitionPreview(null)");
    expect(source).toContain("await Promise.all([");
    expect(source).toContain('{ kind: "privacy-shield-scene" }');
    expect(source).toContain('{ kind: "privacy-shield-quality" }');
    expect(source).toContain("await stopNativeStreamWithConfirmation(engine, { forceCommand: true })");
    expect(ios).toContain("serializeNativeSceneTransition(transition, runtime)");
    expect(android).toContain("serializeNativeSceneTransition(transition, runtime, toAndroidRenderGraph)");
    expect(ios).toContain("updateScene(renderGraphJson: string, transitionJson: string)");
    expect(android).toContain("updateScene(renderGraphJson: string, transitionJson: string)");
  });

  it("preempts launch and reconnect and holds new operations until Privacy Shield settles", () => {
    const source = readFileSync(new URL("./MobileApp.tsx", import.meta.url), "utf8");
    const shield = source.slice(
      source.indexOf("const activatePrivacyShield ="),
      source.indexOf("const updatePlatformChatSettings =")
    );
    expect(shield).toMatch(/const pendingStart = activeStreamStartAbortController\.current;\s*pendingStart\?\.abort\(\)/);
    expect(shield).toMatch(/const pendingReconnect = activeReconnectAbortController\.current;\s*pendingReconnect\?\.abort\(\)/);
    expect(shield).toMatch(/if \(pendingStart\) \{\s*return;\s*\}\s*const nativeStatus = engine\.getSnapshot\(\)/);
    expect(shield).toMatch(
      /if \(stopPendingBroadcast\) \{\s*await stopNativeStreamWithConfirmation\(engine, \{ forceCommand: true \}\)/
    );
    expect(shield).toContain('nativeStatus === "preparing" || nativeStatus === "reconnecting"');
    expect(shield).toContain("privacyShieldInFlight.current = true");
    expect(shield).toMatch(/finally \{\s*privacyShieldInFlight\.current = false/);
    expect(source.match(/if \(operationInFlight\.current \|\| privacyShieldInFlight\.current\)/g)).toHaveLength(2);
  });

  it("cancels chat readout on every Shield press even while the native update is in flight", () => {
    const source = readFileSync(new URL("./MobileApp.tsx", import.meta.url), "utf8");
    const start = source.indexOf("const activatePrivacyShield = useCallback(async () => {");
    const shield = source.slice(start, source.indexOf("const updatePlatformChatSettings =", start));

    expect(shield).toMatch(/useCallback\(async \(\) => \{\s*clearChatReadout\(\);\s*if \(privacyShieldInFlight\.current\) \{\s*return;/);
    expect(shield.match(/clearChatReadout\(\)/g)).toHaveLength(1);
  });

  it("does not retry an unconfirmed chat stop during stream-stop cleanup", () => {
    const source = readFileSync(new URL("./MobileApp.tsx", import.meta.url), "utf8");
    const stop = source.slice(source.indexOf("const stopStream ="), source.indexOf("const recordRecoveryDecision ="));
    expect(stop).toContain("clearChatReadout({ retryUnconfirmed: false });");
    expect(stop).toContain("void stopStream();");
  });

  it("confirms reconnect publishing, allows Stop preemption, and bounds live native updates", () => {
    const source = readFileSync(new URL("./MobileApp.tsx", import.meta.url), "utf8");
    const recoverySource = readFileSync(new URL("../native/useStreamAutoRecovery.ts", import.meta.url), "utf8");

    expect(source).toContain("reconnectNativeStreamFailClosed(engine, {");
    expect(source).toContain("activeReconnectAbortController.current = controller");
    expect(source).toContain("activeReconnectOperationPromise.current = operationPromise");
    expect(source).toContain("pendingReconnect.abort()");
    expect(source).toContain("await reconnectOperation");
    expect(source).toContain("Boolean(pendingReconnect)");
    expect(source).toContain('reconnectStream,\n    onRecoveryDecision');
    expect(source).toContain('{ kind: "quality-update" }');
    expect(source).not.toContain('runStreamOperation("reconnect", () => engine.reconnect())');
    expect(recoverySource).toContain("void reconnectStreamRef.current()");
    expect(recoverySource).toContain("scheduleStreamOperationWhenGateAvailable({");
    expect(recoverySource).toContain("operationInFlight: false");
    expect(recoverySource).not.toContain('runStreamOperation("reconnect", () => engine.reconnect())');
  });

  it("fails closed when encrypted diagnostic evidence cannot be loaded or verified", () => {
    const source = readFileSync(new URL("./MobileApp.tsx", import.meta.url), "utf8");

    expect(source).not.toContain("loadMobileStreamSessionSummaries()\n      .catch(() => [])");
    expect(source).not.toContain("loadMobileStreamValidationRuns()\n      .catch(() => [])");
    expect(source).toContain('setStreamSessionSummaryPersistenceStatus("unavailable")');
    expect(source).toContain('setStreamValidationRunPersistenceStatus("unavailable")');
    expect(source).toContain("setPersistedStreamSessionSummaries(verifiedSummaries)");
    expect(source).toContain("setPersistedStreamValidationRuns(verifiedRuns)");
    expect(source).toContain('transitionEvidencePersistenceClear(clearing, "verified")');
    expect(source).toContain('transitionEvidencePersistenceClear(clearing, "failed")');
    expect(source).toContain("setStreamSessionSummariesLoaded(settled.loaded)");
    expect(source).toContain("setStreamValidationRunsLoaded(settled.loaded)");
    expect(source).toContain("persistenceRevision: persistedDiagnosticSecretsRevision");
    expect(source).toContain("setPersistedDiagnosticSecretsRevision((current) => current + 1)");
    expect(source).toContain("streamSessionSummaries={streamSessionSummaries.summaries}");
    expect(source).toContain("streamSessionSummaryPending={streamSessionSummaries.summaryPending}");
    expect(source).toContain("streamSessionMicExpected={streamSessionSummaries.sessionMicExpected}");
    expect(source).toContain("streamValidationRuns={persistedStreamValidationRuns}");
    expect(source).toContain("onEvidencePersistenceRetry={retryEvidencePersistence}");
  });
});
