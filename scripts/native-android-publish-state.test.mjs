import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const service = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/MediaProjectionService.kt",
  "utf8"
);
const session = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/LiveCasterModule.kt",
  "utf8"
);
const callbackGuard = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/PublisherCallbackSessionGuard.kt",
  "utf8"
);
const directPublisher = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidMediaCodecRtmpPublisher.kt",
  "utf8"
);
const directStream = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidMediaCodecDirectStream.kt",
  "utf8"
);
const reconnectGate = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidPublisherReconnectGate.kt",
  "utf8"
);
const deviceMonitor = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/DeviceResourceMonitor.kt",
  "utf8"
);

describe("Android native publish state contract", () => {
  it("bounds initial publish independently of the app and the reconnect scheduler", () => {
    const start = kotlinBlock(service, "private fun startStreamFromSession(");
    const arm = kotlinBlock(service, "private fun armInitialPublishTimeout()");
    const stopHeartbeat = kotlinBlock(service, "private fun stopContinuityHeartbeat()");
    const success = kotlinBlock(service, "private fun handleConnectionSuccess()");
    const cancel = kotlinBlock(service, "private fun cancelInitialPublishTimeout()");

    expect(start).toMatch(/attachMediaProjection\(projection\)\s+armInitialPublishTimeout\(\)/);
    expect(arm).toContain("mediaProjectionSessionToken == token && !userRequestedStop && !terminalFailure");
    expect(arm).toContain("stopStreamAfterFailure(");
    expect(arm).toContain("continuityHandler.postDelayed(timeout, INITIAL_PUBLISH_TIMEOUT_MS)");
    expect(stopHeartbeat).toContain("cancelInitialPublishTimeout()");
    expect(cancel).toContain("continuityHandler.removeCallbacks(it)");
    expect(success).toMatch(/confirmPublisherConnectionAdmission\(\)[\s\S]*cancelInitialPublishTimeout\(\)[\s\S]*LiveCasterSession\.markLive\(/);
  });

  it("rejects a late publish acknowledgement while the device is offline", () => {
    const success = kotlinBlock(service, "private fun handleConnectionSuccess()");
    const offline = kotlinBlock(success, 'if (lastKnownNetworkStatus == "unavailable")');
    expect(offline).toContain("publishGenerationTracker.invalidate()");
    expect(offline).toMatch(/reconnectGate\.finishInFlight\(\)\s+waitForNetwork\(/);
    expect(offline).toMatch(/return\s+\}$/);
    expect(success.indexOf(offline)).toBeLessThan(success.indexOf("confirmPublisherConnectionAdmission()"));
    expect(success.indexOf(offline)).toBeLessThan(success.indexOf("cancelInitialPublishTimeout()"));
  });

  it("promotes the session to live only from connection success", () => {
    const genericStart = kotlinBlock(service, "private fun startStreamFromSession(");
    const directStart = kotlinBlock(service, "private fun startDirectMediaCodecStream(");
    const connectionSuccess = kotlinBlock(service, "private fun handleConnectionSuccess(");
    const markLiveCalls = service.match(/LiveCasterSession\.markLive\(/g) ?? [];

    expect(genericStart).not.toContain("LiveCasterSession.markLive(");
    expect(directStart).not.toContain("LiveCasterSession.markLive(");
    expect(genericStart).toContain("LiveCasterStatus.Live -> Unit");
    expect(directStart).toContain("LiveCasterStatus.Live -> Unit");
    expect(markLiveCalls).toHaveLength(1);
    expect(connectionSuccess).toContain("publishGenerationTracker");
    expect(connectionSuccess).toMatch(
      /if \(publishGenerationTracker\.hasActiveGeneration\(\)\) return[\s\S]*?confirmPublisherConnectionAdmission\(\)/
    );
    expect(connectionSuccess).toContain(".startGeneration(sentVideoFrames, sentAudioFrames)");
    expect(connectionSuccess).toContain('LiveCasterSession.markLive(liveMessage("Live"))');
    expect(connectionSuccess.indexOf(".startGeneration(")).toBeLessThan(
      connectionSuccess.indexOf("LiveCasterSession.markLive(")
    );
  });

  it("confirms Stop only when cleanup returns, not on the RTMP disconnect callback", () => {
    const disconnect = kotlinBlock(service, "private fun handleDisconnect()");
    const stop = kotlinBlock(service, "private fun stopStream()");

    expect(disconnect).toContain("if (terminalFailure || userRequestedStop)");
    expect(disconnect).not.toContain("LiveCasterSession.markStopped()");
    expect(stop).toMatch(
      /releaseStreamResources \{[\s\S]*?if \(restartRequired == null\) \{\s*LiveCasterSession\.markStopped\(\)/
    );
  });

  it("invalidates old publish evidence while reconnecting", () => {
    const reconnect = kotlinBlock(service, "private fun reconnectStream(");
    const reconnectTelemetry = kotlinBlock(service, "private fun recordReconnectAttemptStarted(");
    const scheduleReconnect = kotlinBlock(service, "private fun scheduleReconnect(");
    const connectionStarted = kotlinBlock(service, "private fun handleConnectionStarted(");
    const disconnect = kotlinBlock(service, "private fun handleDisconnect(");
    const stateResolver = kotlinBlock(service, "internal fun resolveNativePublisherState(");

    expect(reconnect).toContain("publishGenerationTracker.invalidate()");
    expect(reconnect.match(/recordReconnectAttemptStarted\(direct = (?:true|false)\)/g)).toHaveLength(2);
    expect(reconnectTelemetry).toContain("LiveCasterSession.status == LiveCasterStatus.Live");
    expect(reconnectTelemetry).toContain("return");
    expect(scheduleReconnect).toContain("publishGenerationTracker.invalidate()");
    expect(connectionStarted).toContain("publishGenerationTracker.invalidate()");
    expect(disconnect).toContain("publishGenerationTracker.invalidate()");
    expect(stateResolver).toContain("sessionStatus == LiveCasterStatus.Reconnecting -> \"reconnecting\"");
    expect(stateResolver).toContain(
      "sessionStatus == LiveCasterStatus.Preparing && observedState == \"published\" -> \"connecting\""
    );
  });

  it("waits for Android network recovery without spending scheduled retry budget", () => {
    const reconnect = kotlinBlock(service, "private fun reconnectStream(");
    const schedule = kotlinBlock(service, "private fun scheduleReconnect(");
    const pathChange = kotlinBlock(service, "private fun handleNetworkStatusChanged(");
    const waitForNetwork = kotlinBlock(service, "private fun waitForNetwork(");
    const resume = kotlinBlock(service, "private fun resumeAfterNetworkRecovery(");
    const connectionFailure = kotlinBlock(service, "private fun handleConnectionFailed(");
    const capabilitiesChanged = kotlinBlock(deviceMonitor, "override fun onCapabilitiesChanged(");
    const networkLost = kotlinBlock(deviceMonitor, "override fun onLost(");

    expect(reconnectGate).toContain("WAITING_FOR_NETWORK");
    expect(reconnectGate).toContain("fun waitForNetwork()");
    expect(reconnectGate).toContain("fun tryScheduleAfterNetworkRecovery()");
    expect(schedule).not.toContain("reconnectAttempts += 1");
    expect(schedule).toContain("val nextAttempt = reconnectAttempts + 1");
    expect(reconnect).toContain('lastKnownNetworkStatus == "unavailable"');
    expect(reconnect).toContain("reconnectAttempts += 1");
    expect(reconnect.indexOf('lastKnownNetworkStatus == "unavailable"')).toBeLessThan(
      reconnect.indexOf("reconnectAttempts += 1")
    );
    expect(pathChange).toContain("NETWORK_RECOVERY_STABLE_MS");
    expect(pathChange).toContain("resumeAfterNetworkRecovery()");
    expect(waitForNetwork).toContain("reconnectGate.waitForNetwork()");
    expect(resume).toContain("reconnectGate.tryScheduleAfterNetworkRecovery()");
    expect(resume).toContain("armReconnectAttemptTimeout(");
    const waitingGuardIndex = connectionFailure.indexOf(
      "reconnectPhase == AndroidPublisherReconnectPhase.WAITING_FOR_NETWORK"
    );
    const callbackCancellationIndex = connectionFailure.indexOf(
      "reconnectHandler.removeCallbacksAndMessages(null)"
    );
    expect(waitingGuardIndex).toBeGreaterThan(-1);
    expect(waitingGuardIndex).toBeLessThan(callbackCancellationIndex);
    expect(capabilitiesChanged).toContain("networkCapabilities.toClassificationInput()");
    expect(capabilitiesChanged).not.toContain("refreshNetworkTelemetry()");
    expect(networkLost).toContain("currentDefaultNetwork != network");
    expect(networkLost).toContain("currentDefaultNetwork = null");
  });

  it("exports and preserves current publish generation counters", () => {
    const publisher = kotlinBlock(session, "data class NativeRuntimePublisher(");
    const updateRuntime = kotlinBlock(session, "fun updateNativeRuntime(");
    const directRuntime = kotlinBlock(service, "private fun updateNativeRuntimeFromDirectStream(");
    const genericRuntime = kotlinBlock(service, "private fun updateNativeRuntimeFromStream(");

    for (const field of [
      "publishGeneration",
      "currentPublishVideoFrames",
      "currentPublishAudioFrames"
    ]) {
      expect(publisher).toContain(`val ${field}:`);
      expect(publisher).toContain(`\"${field}\"`);
      expect(updateRuntime).toContain(`${field}:`);
      expect(updateRuntime).toContain(`${field} = ${field} ?: publisher.${field}`);
      expect(directRuntime).toContain(`${field} = publishEvidence.${field}`);
      expect(genericRuntime).toContain(`${field} = publishEvidence.${field}`);
    }
  });

  it("resets publish generation with each new native session", () => {
    const resetCounters = kotlinBlock(service, "private fun resetNativeRuntimeCounters(");

    expect(resetCounters).toContain("publishGenerationTracker.reset()");
  });

  it("normalizes video and audio timestamps onto one RTMP generation epoch", () => {
    const connect = kotlinBlock(directPublisher, "fun connect(endpoint: String)");
    const reconnect = kotlinBlock(directPublisher, "fun reconnect(endpoint: String)");
    const sendVideo = kotlinBlock(directPublisher, "internal fun sendVideo(");
    const sendAudio = kotlinBlock(directPublisher, "internal fun sendAudio(");

    expect(directPublisher).toContain("AndroidMediaPublishTimestampNormalizer()");
    expect(connect).toContain("mediaPublishTimestampNormalizer.startGeneration()");
    expect(reconnect).toContain("mediaPublishTimestampNormalizer.startGeneration()");
    expect(sendVideo).toContain("mediaPublishTimestampNormalizer.normalizeVideo(");
    expect(sendVideo).toContain("timelineOffsetUs");
    expect(sendAudio).toContain("mediaPublishTimestampNormalizer.normalizeAudio(");
    expect(sendVideo.indexOf("normalizeVideo(")).toBeLessThan(sendVideo.indexOf("client.sendVideo("));
    expect(sendAudio.indexOf("normalizeAudio(")).toBeLessThan(sendAudio.indexOf("client.sendAudio("));
  });

  it("serializes publisher and FPS callbacks with the continuity heartbeat", () => {
    const genericStart = kotlinBlock(service, "private fun startStreamFromSession(");
    const beginCallbacks = kotlinBlock(service, "private fun beginPublisherCallbackSession(");
    const dispatchCallback = kotlinBlock(service, "private fun dispatchPublisherCallback(callback:");

    expect(service).toContain("private val continuityHandler = Handler(Looper.getMainLooper())");
    expect(genericStart).toContain("dispatchPublisherCallback(callbackToken)");
    expect(beginCallbacks).toContain("callbackDispatcher = { callback -> dispatchPublisherCallback(callback) }");
    expect(dispatchCallback).toContain("Looper.myLooper() == Looper.getMainLooper()");
    expect(dispatchCallback).toContain("continuityHandler.post { callback() }");
    expect(callbackGuard).toContain("callbackDispatcher {");
    expect(callbackGuard).toContain("guard.dispatch(token, callback)");
  });

  it("admits RTMP only after required playback capture is actively delivering", () => {
    const configurePublisher = kotlinBlock(
      directStream,
      "private fun configurePublisherFromVideoFormat("
    );
    const awaitAdmission = kotlinBlock(
      directStream,
      "private fun awaitPlaybackAudioPublisherAdmission("
    );
    const mediaSendAdmission = kotlinBlock(
      directStream,
      "private fun allowsPublisherMediaSend("
    );
    const audioSendAdmission = kotlinBlock(
      directStream,
      "private fun allowsPublisherAudioSend("
    );
    const queueAudioInput = kotlinBlock(directStream, "private fun queueAudioInput(");
    const drainAudioOutput = kotlinBlock(directStream, "private fun drainAudioOutput(");
    const reconnectPublisher = kotlinBlock(directStream, "fun reconnectPublisher()");
    const reconnectStream = kotlinBlock(service, "private fun reconnectStream(");
    const fatalError = kotlinBlock(directStream, "private fun reportFatalError(message: String)");
    const serviceFatalError = kotlinBlock(service, "private fun handleDirectStreamFatalError(");

    expect(configurePublisher.match(/awaitPlaybackAudioPublisherAdmission\(/g)).toHaveLength(2);
    expect(configurePublisher.indexOf("awaitPlaybackAudioPublisherAdmission(")).toBeLessThan(
      configurePublisher.indexOf("publisher.connect(")
    );
    expect(awaitAdmission).toContain("publisherAdmission(");
    expect(awaitAdmission).toContain("PLAYBACK_CAPTURE_ADMISSION_TIMEOUT_MILLIS");
    expect(mediaSendAdmission).toContain("currentDeliveryGeneration()");
    expect(mediaSendAdmission).toContain("pendingPublisherConnectionAdmission != null");
    expect(queueAudioInput).toContain("audioPublishAdmissionTracker.recordQueuedInput(");
    expect(queueAudioInput).toContain("durationUs = pcmDurationUs(processed.size)");
    expect(drainAudioOutput).toContain("audioPublishAdmissionTracker.admissionForOutput(");
    expect(drainAudioOutput).toContain("durationUs = AAC_FRAME_DURATION_US");
    expect(drainAudioOutput).toContain("allowsPublisherAudioSend(publisherGeneration, audioAdmission)");
    expect(audioSendAdmission).toContain("AndroidAudioPublishAdmissionPolicy.allowsSend(");
    expect(audioSendAdmission).toContain("pendingPublisherConnectionAdmission != null");
    expect(reconnectPublisher).toContain("currentPlaybackAudioPublisherAdmission(currentProfile)");
    expect(reconnectPublisher).toContain("isPlaybackAudioPublisherAdmissionCurrent(admission)");
    expect(reconnectStream).toContain("AndroidPlaybackPublisherAdmissionDeferredException");
    expect(configurePublisher).toContain("isPlaybackAudioPublisherAdmissionCurrent(connectionAdmission)");
    const connectionSuccess = kotlinBlock(service, "private fun handleConnectionSuccess()");
    expect(connectionSuccess.indexOf("confirmPublisherConnectionAdmission()")).toBeLessThan(
      connectionSuccess.indexOf("LiveCasterSession.markLive(")
    );
    expect(fatalError.indexOf("publisherLifecycleGenerationGate.invalidate()")).toBeLessThan(
      fatalError.indexOf("onFatalError(this, resolvedMessage)")
    );
    expect(serviceFatalError).toContain("continuityHandler.postAtFrontOfQueue");
  });
});

function kotlinBlock(kotlinText, signature) {
  const signatureIndex = kotlinText.indexOf(signature);
  expect(signatureIndex).toBeGreaterThanOrEqual(0);
  const openingBraceIndex = kotlinText.indexOf("{", signatureIndex + signature.length);
  expect(openingBraceIndex).toBeGreaterThanOrEqual(0);

  let depth = 0;
  for (let index = openingBraceIndex; index < kotlinText.length; index += 1) {
    if (kotlinText[index] === "{") {
      depth += 1;
    } else if (kotlinText[index] === "}") {
      depth -= 1;
      if (depth === 0) {
        return kotlinText.slice(signatureIndex, index + 1);
      }
    }
  }
  throw new Error(`unterminated Kotlin block ${signature}`);
}
