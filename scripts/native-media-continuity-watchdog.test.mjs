import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("native media continuity watchdog", () => {
  it("tracks both Android publisher paths with a strict five-second stall threshold", () => {
    const moduleSource = readFileSync(
      "android/app/src/main/java/com/mobilelivecaster/streaming/LiveCasterModule.kt",
      "utf8",
    );
    const serviceSource = readFileSync(
      "android/app/src/main/java/com/mobilelivecaster/streaming/MediaProjectionService.kt",
      "utf8",
    );
    const trackerTest = readFileSync(
      "android/app/src/test/java/com/mobilelivecaster/streaming/MediaContinuityTrackerTest.kt",
      "utf8",
    );
    const generationTrackerTest = readFileSync(
      "android/app/src/test/java/com/mobilelivecaster/streaming/NativePublishGenerationTrackerTest.kt",
      "utf8",
    );
    const recoveryPolicy = readFileSync(
      "android/app/src/main/java/com/mobilelivecaster/streaming/MediaStallRecoveryPolicy.kt",
      "utf8",
    );
    const recoveryTest = readFileSync(
      "android/app/src/test/java/com/mobilelivecaster/streaming/MediaStallRecoveryPolicyTest.kt",
      "utf8",
    );
    const reconnectGate = readFileSync(
      "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidPublisherReconnectGate.kt",
      "utf8",
    );
    const reconnectGateTest = readFileSync(
      "android/app/src/test/java/com/mobilelivecaster/streaming/AndroidPublisherReconnectGateTest.kt",
      "utf8",
    );

    expect(moduleSource).toContain("data class NativeRuntimeContinuity(");
    expect(moduleSource).toContain('putMap("continuity", it.asWritableMap())');
    expect(serviceSource).toContain("private val mediaContinuityTracker = MediaContinuityTracker()");
    expect(serviceSource).toContain("private val stallThresholdMs: Long = 5_000L");
    expect(serviceSource).toContain("private var wasActive = false");
    expect(serviceSource).toContain("private var audioStarted = false");
    expect(serviceSource).toContain('return snapshot("warming-up", 0L, 0L)');
    expect(serviceSource).toContain('if (genericStream?.isStreaming == true) "connecting" else ""');
    expect(serviceSource).toContain("CONTINUITY_HEARTBEAT_INTERVAL_MS = 1_000L");
    expect(serviceSource).toContain("continuityHandler.postDelayed(this, CONTINUITY_HEARTBEAT_INTERVAL_MS)");
    const stopLifecycle = serviceSource.slice(
      serviceSource.indexOf("private fun stopStream()"),
      serviceSource.indexOf("private fun updateStreamQuality()")
    );
    expect(stopLifecycle).toContain("stopContinuityHeartbeat()");
    expect(stopLifecycle).toContain("captureFinalContinuitySample()");
    expect(stopLifecycle).toContain("finally {");
    expect(stopLifecycle).toContain("releaseStreamResources {");
    expect(stopLifecycle.indexOf("stopContinuityHeartbeat()")).toBeLessThan(
      stopLifecycle.indexOf("captureFinalContinuitySample()")
    );
    expect(stopLifecycle.indexOf("captureFinalContinuitySample()")).toBeLessThan(
      stopLifecycle.indexOf("releaseStreamResources {")
    );
    expect(serviceSource).toContain("mediaContinuityTracker.reset()");
    expect(serviceSource).toContain("mediaStallRecoveryPolicy.reset()");
    expect(serviceSource).toContain("handleMediaStallRecovery(continuity)");
    expect(serviceSource).toContain("MediaStallRecoveryAction.RECONNECT -> scheduleReconnect(decision.message)");
    expect(serviceSource).toContain("MediaStallRecoveryAction.FAIL -> stopStreamAfterFailure(decision.message)");
    expect(serviceSource).toContain("private val reconnectGate = AndroidPublisherReconnectGate()");
    const scheduleReconnect = serviceSource.slice(
      serviceSource.indexOf("private fun scheduleReconnect(reason: String)"),
      serviceSource.indexOf("private fun startForegroundCompat()"),
    );
    expect(scheduleReconnect).toContain("if (userRequestedStop || terminalFailure)");
    expect(scheduleReconnect).toContain('if (lastKnownNetworkStatus == "unavailable")');
    expect(scheduleReconnect).toContain("if (!reconnectGate.trySchedule())");
    expect(scheduleReconnect.indexOf('lastKnownNetworkStatus == "unavailable"')).toBeLessThan(
      scheduleReconnect.indexOf("reconnectGate.trySchedule()"),
    );
    expect(scheduleReconnect.indexOf("reconnectGate.trySchedule()")).toBeLessThan(
      scheduleReconnect.indexOf("reconnectHandler.postDelayed"),
    );
    const reconnectStream = serviceSource.slice(
      serviceSource.indexOf("private fun reconnectStream(reason: String, scheduled: Boolean = false)"),
      serviceSource.indexOf("private fun stopStream()"),
    );
    expect(reconnectStream).toContain("reconnectGate.tryBeginScheduled()");
    expect(reconnectStream).toContain("reconnectGate.tryBeginImmediate()");
    expect(reconnectStream).toContain("reconnectGate.finishInFlight(attemptToken)");
    const directReconnectStart = reconnectStream.indexOf("directStream.reconnectPublisher()");
    const directReconnectCatch = reconnectStream.indexOf("} catch (error: Exception)", directReconnectStart);
    const directReconnectTelemetry = reconnectStream.indexOf("recordReconnectAttemptStarted(direct = true)");
    const genericReconnectStart = reconnectStream.indexOf("stream.getStreamClient().reTry(0L, reason)");
    const genericReconnectCatch = reconnectStream.indexOf("} catch (error: Exception)", genericReconnectStart);
    const genericReconnectTelemetry = reconnectStream.indexOf("recordReconnectAttemptStarted(direct = false)");
    expect(directReconnectStart).toBeGreaterThanOrEqual(0);
    expect(directReconnectCatch).toBeGreaterThan(directReconnectStart);
    expect(directReconnectTelemetry).toBeGreaterThan(directReconnectCatch);
    expect(genericReconnectStart).toBeGreaterThan(directReconnectTelemetry);
    expect(genericReconnectCatch).toBeGreaterThan(genericReconnectStart);
    expect(genericReconnectTelemetry).toBeGreaterThan(genericReconnectCatch);
    const directFailurePaths = reconnectStream.slice(directReconnectStart, directReconnectTelemetry);
    const deferredAdmissionPath = reconnectStream.slice(
      reconnectStream.indexOf("catch (error: AndroidPlaybackPublisherAdmissionDeferredException)"),
      directReconnectCatch,
    );
    const unavailablePublisherPath = reconnectStream.slice(
      reconnectStream.indexOf("if (stream == null)"),
      genericReconnectStart,
    );
    const genericFailurePaths = reconnectStream.slice(genericReconnectStart, genericReconnectTelemetry);
    expect(directFailurePaths.match(/reconnectGate\.finishInFlight\(attemptToken\)/g)).toHaveLength(3);
    expect(deferredAdmissionPath).toContain("reconnectAttempts = (reconnectAttempts - 1).coerceAtLeast(0)");
    expect(deferredAdmissionPath).toContain(
      "cumulativeReconnectCount = (cumulativeReconnectCount - 1).coerceAtLeast(0)",
    );
    expect(deferredAdmissionPath.indexOf("reconnectGate.finishInFlight(attemptToken)")).toBeLessThan(
      deferredAdmissionPath.indexOf("scheduleReconnect("),
    );
    expect(deferredAdmissionPath).toContain("val waitingSinceMs = playbackReconnectWaitStartedAtMs ?: nowMs");
    expect(deferredAdmissionPath).toContain("nowMs - waitingSinceMs >= PLAYBACK_RECONNECT_WAIT_TIMEOUT_MS");
    expect(deferredAdmissionPath.indexOf("stopStreamAfterFailure(")).toBeLessThan(
      deferredAdmissionPath.indexOf("scheduleReconnect("),
    );
    expect(scheduleReconnect).toContain("min(retryDelayMs, remainingMs.coerceAtLeast(0L))");
    expect(reconnectStream.slice(directReconnectCatch, directReconnectTelemetry)).toContain(
      "playbackReconnectWaitStartedAtMs = null",
    );
    expect(unavailablePublisherPath).toContain("reconnectGate.finishInFlight(attemptToken)");
    expect(genericFailurePaths.match(/reconnectGate\.finishInFlight\(attemptToken\)/g)).toHaveLength(3);
    const reconnectTelemetry = serviceSource.slice(
      serviceSource.indexOf("private fun recordReconnectAttemptStarted(direct: Boolean)"),
      serviceSource.indexOf("private fun stopStream()"),
    );
    expect(reconnectTelemetry).toContain('Log.w(LOG_TAG, "Reconnect telemetry update failed", error)');
    expect(reconnectTelemetry).not.toContain("reconnectGate.finishInFlight()");
    expect(reconnectTelemetry).not.toContain("scheduleReconnect(");
    const reconnectTimeout = serviceSource.slice(
      serviceSource.indexOf("private fun armReconnectAttemptTimeout("),
      serviceSource.indexOf("private fun recordReconnectAttemptStarted("),
    );
    expect(serviceSource).toContain("RECONNECT_ATTEMPT_TIMEOUT_MS = 20_000L");
    expect(reconnectTimeout).toContain(
      "if (reconnectGate.finishInFlight(attemptToken)) {\n" +
        "                    stopStreamAfterFailure(",
    );
    expect(reconnectTimeout).toContain('"Publisher reconnect timed out after');
    expect(reconnectTimeout).toContain("stopStreamAfterFailure(");
    expect(reconnectTimeout).toContain("Streaming was stopped to prevent overlapping publisher attempts");
    expect(reconnectTimeout).not.toContain("scheduleReconnect(");
    expect(reconnectTimeout).toContain("if (!posted)");
    const connectionSuccess = serviceSource.slice(
      serviceSource.indexOf("private fun handleConnectionSuccess()"),
      serviceSource.indexOf("private fun handleConnectionFailed(reason: String)"),
    );
    const connectionFailed = serviceSource.slice(
      serviceSource.indexOf("private fun handleConnectionFailed(reason: String)"),
      serviceSource.indexOf("private fun handleNewBitrate(bitrate: Long)"),
    );
    expect(connectionSuccess.indexOf("reconnectHandler.removeCallbacksAndMessages(null)")).toBeLessThan(
      connectionSuccess.indexOf("reconnectGate.cancel()"),
    );
    expect(connectionFailed).toContain("reconnectPhase == AndroidPublisherReconnectPhase.SCHEDULED");
    expect(connectionFailed.indexOf("return")).toBeLessThan(
      connectionFailed.indexOf("reconnectHandler.removeCallbacksAndMessages(null)"),
    );
    expect(connectionFailed).toContain("reconnectPhase == AndroidPublisherReconnectPhase.IN_FLIGHT");
    expect(connectionFailed.indexOf("reconnectGate.finishInFlight()")).toBeLessThan(
      connectionFailed.indexOf("scheduleReconnect(reason)"),
    );
    expect(reconnectGate).toContain("AndroidPublisherReconnectPhase.SCHEDULED");
    expect(reconnectGate).toContain("AndroidPublisherReconnectPhase.IN_FLIGHT");
    expect(reconnectGateTest).toContain("scheduledAttemptCoalescesDuplicatesUntilItFinishes");
    expect(reconnectGateTest).toContain("immediateAttemptBlocksScheduledRecoveryUntilItFinishes");
    expect(reconnectGateTest).toContain("staleTimeoutTokenCannotFinishANewerAttempt");
    expect(serviceSource).toContain("snapshot?.sentVideoFrames");
    expect(serviceSource).toContain("client?.getSentVideoFrames()");
    expect(serviceSource).toContain("publishEvidence.currentPublishVideoFrames");
    expect(serviceSource).toContain("publishEvidence.currentPublishAudioFrames");
    expect(serviceSource).toContain("val videoCounterEpoch: Int = 0");
    expect(serviceSource).toContain("val audioCounterEpoch: Int = 0");
    expect(serviceSource).toContain("private var lastVideoCounterEpoch: Int? = null");
    expect(serviceSource).toContain("private var lastAudioCounterEpoch: Int? = null");
    const directRuntimeUpdate = serviceSource.slice(
      serviceSource.indexOf("private fun updateNativeRuntimeFromDirectStream("),
      serviceSource.indexOf("private fun updateNativeRuntimeFromStream("),
    );
    const genericRuntimeUpdate = serviceSource.slice(
      serviceSource.indexOf("private fun updateNativeRuntimeFromStream("),
      serviceSource.indexOf("private fun handleMediaStallRecovery("),
    );
    for (const runtimeUpdate of [directRuntimeUpdate, genericRuntimeUpdate]) {
      expect(runtimeUpdate).toContain("videoCounterEpoch = publishEvidence.videoCounterEpoch");
      expect(runtimeUpdate).toContain("audioCounterEpoch = publishEvidence.audioCounterEpoch");
    }
    expect(serviceSource.match(/continuity = continuity/g)?.length).toBeGreaterThanOrEqual(2);
    expect(serviceSource).toContain('videoStalled && audioStalled -> "both-stalled"');
    expect(trackerTest).toContain("detectsIndependentStallsAndRetainsRecoveryEvidence");
    expect(trackerTest).toContain("reconnectAndCounterResetCreateANewBaselineWithoutFalseIncidents");
    expect(trackerTest).toContain("detectsVideoOnlyStallWhileAudioContinues");
    expect(trackerTest).toContain("neverStartedAudioStallsAtBoundaryAndRetainsEvidenceAfterRecovery");
    expect(trackerTest).toContain("bothNeverStartedTracksStallAtExactlyFiveSecondsWithoutRepeatedIncidents");
    expect(trackerTest).toContain("activePublisherRebaseClearsOnlyChangedChannelAndRetainsStallEvidence");
    expect(trackerTest).toContain("activeAudioRebaseRetainsFullObservedStallAndLeavesVideoStalled");
    expect(trackerTest).toContain("activeCounterRebaseBeforeThresholdDoesNotCreateStallEvidence");
    expect(trackerTest).toContain("counterRollbackIsNotProgressUntilAnInactiveToActiveBaseline");
    expect(trackerTest).toContain("finalSampleExtendsMaximumAndNewSessionResetClearsHistory");
    expect(generationTrackerTest).toContain(
      "counter epochs advance independently when active totals roll back above their original baselines",
    );
    expect(recoveryPolicy).toContain("private val recoveryThresholdMs: Long = 10_000L");
    expect(recoveryPolicy).toContain("private val healthyResetMs: Long = 30_000L");
    expect(recoveryPolicy).toContain("private val maxReconnectAttempts: Int = 3");
    expect(recoveryPolicy).toContain("continuity.audioStalled");
    expect(recoveryTest).toContain("failsClosedWhenMediaKeepsStallingAfterThreeRecoveries");
    expect(recoveryTest).toContain("recoversAudioOnlyStallsAndIgnoresInactivePublisherState");
    expect(recoveryTest).toContain("reportsCombinedVideoAndAudioStallsInRecoveryEvidence");
  });

  it("bounds initial iOS RTMP publishing on the native heartbeat, including while paused", () => {
    const handler = readFileSync("ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift", "utf8");
    const heartbeat = handler.slice(
      handler.indexOf("private func startMediaContinuityHeartbeat("),
      handler.indexOf("private func stopMediaContinuityHeartbeat()"),
    );
    expect(handler).toContain("initialPublishTimeoutSeconds: TimeInterval = 45");
    expect(heartbeat).toContain("let initialPublishDeadline = ProcessInfo.processInfo.systemUptime");
    expect(heartbeat).toMatch(
      /if ProcessInfo\.processInfo\.systemUptime >= initialPublishDeadline,\s*publisher\.stats\.publishGeneration == 0 \{\s*self\.failForTerminalPublisherFailure\(/,
    );
    expect(heartbeat.indexOf("isCurrent(generation)")).toBeLessThan(
      heartbeat.indexOf("systemUptime >= initialPublishDeadline"),
    );
    expect(handler).toContain("guard state == .running || state == .paused else");
  });

  it("retains iOS publisher and continuity evidence through normal ReplayKit stop", () => {
    const handler = readFileSync("ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift", "utf8");
    const tracker = readFileSync(
      "ios/MobileLiveCasterBroadcastUpload/MediaContinuityTracker.swift",
      "utf8",
    );
    const bridge = readFileSync("ios/MobileLiveCaster/LiveCasterBridge.swift", "utf8");
    const stopMethod = handler.slice(handler.indexOf("    func stop() {"), handler.indexOf("    func consumeVideo("));

    expect(tracker).toContain("struct BroadcastMediaContinuityTracker");
    expect(tracker).toContain("stallThresholdMs: Int = 5_000");
    expect(tracker).toContain("private var wasActive = false");
    expect(tracker).toContain("private var audioStarted = false");
    expect(tracker).toContain('return snapshot(status: "warming-up", videoDurationMs: 0, audioDurationMs: 0)');
    expect(tracker).toContain("struct BroadcastMediaContinuityHeartbeatGate");
    expect(tracker).toContain("struct BroadcastMediaStallRecoveryPolicy");
    expect(tracker).toContain("recoveryThresholdMs: Int = 10_000");
    expect(tracker).toContain("healthyResetMs: Int = 30_000");
    expect(tracker).toContain("maxReconnectAttempts: Int = 3");
    expect(tracker).toContain("continuity.audioStalled");
    expect(handler).toContain("mediaContinuityTracker.reset()");
    expect(handler).toContain("mediaStallRecoveryPolicy.reset()");
    expect(handler).toContain("publisherStats.currentPublishAudioMessagesSent");
    expect(handler).toContain("publisher.requestReconnect(reason: persistenceState.recoveryDecision.message)");
    expect(handler).toContain("self.failForMediaStall(persistenceState.recoveryDecision.message)");
    expect(handler).toContain("if heartbeatState.publisherStats.state == .failed");
    expect(handler).toContain("self.failForTerminalPublisherFailure(publisherFailureMessage)");
    expect(handler).toContain("guard state == .running || state == .paused else");
    expect(handler).toContain("fatalErrorHandler(message)");
    expect(handler).toContain("private func stop(stopRequestID: String?, terminalFailureMessage: String?)");
    expect(handler).toContain("let retainedFailureMessage = terminalFailureMessage ?? state.failureMessage");
    expect(handler).toContain("self?.finishBroadcastWithError(error)");
    expect(handler).toContain('DispatchQueue(label: "MobileLiveCaster.broadcast.media-continuity")');
    expect(handler).toContain("timer.schedule(deadline: .now() + 1, repeating: 1");
    expect(handler).not.toContain("BroadcastSharedStore.saveContinuitySnapshot(");
    expect(handler).toContain("let persistenceState = self.mediaContinuityLock.performLocked {");
    expect(handler).toContain("publisherStats: persistenceState.publisherStats");
    expect(handler).toContain("continuitySnapshot: persistenceState.continuitySnapshot");
    expect(handler).toContain("setMediaContinuityEnabled(false)");
    expect(handler).toContain("setMediaContinuityEnabled(true)");
    expect(handler).toContain("let finalPublisherStats = stoppingPublisher?.statsAfterDrainingPendingMedia()");
    expect(stopMethod).toContain("videoMessages: finalPublisherStats?.currentPublishVideoMessagesSent");
    expect(stopMethod).toContain("audioMessages: finalPublisherStats?.currentPublishAudioMessagesSent");
    expect(stopMethod).not.toContain("videoMessages: finalPublisherStats?.videoMessagesSent");
    expect(stopMethod).not.toContain("audioMessages: finalPublisherStats?.audioMessagesSent");
    expect(handler).toContain("stoppingPublisher?.beginStop()");
    expect(handler).toContain("let publisherStopped = stoppingPublisher?.stopAndWait");
    expect(handler).toContain("self.reconcileDelayedPublisherShutdown(");
    expect(handler).toContain("publisherShutdownConfirmed: true");
    expect(handler).toContain("_ = drain.wait(timeout: .now() + 1)");
    expect(handler).toContain("let finalContinuitySnapshot = mediaContinuityLock.performLocked {");
    expect(handler).toContain("publisherStats: terminalPublisherStats");
    expect(handler).toContain("continuitySnapshot: finalContinuitySnapshot");
    expect(handler).toContain('payload["continuity"] = continuitySnapshot.asDictionary()');
    expect(stopMethod.indexOf("stopMediaContinuityHeartbeat()")).toBeLessThan(
      stopMethod.indexOf("videoEncoder?.finish()"),
    );
    expect(stopMethod.indexOf("videoEncoder?.finish()")).toBeLessThan(
      stopMethod.indexOf("let finalPublisherStats = stoppingPublisher?.statsAfterDrainingPendingMedia()"),
    );
    expect(bridge).toContain('let continuity = runtimeState.dictionaryValue("continuity")');
    expect(bridge).toContain('"maxVideoStallDurationMs": continuity.intValue("maxVideoStallDurationMs")');
  });

  it("normalizes continuity telemetry in both React Native adapters", () => {
    const android = readFileSync("src/mobile/AndroidLiveCaster.ts", "utf8");
    const ios = readFileSync("src/mobile/IOSLiveCaster.ts", "utf8");

    expect(android).toContain("continuity: normalizeNativeRuntimeContinuity(runtime.continuity)");
    expect(ios).toContain("continuity: normalizeNativeRuntimeContinuity(runtime.continuity)");
  });
});
