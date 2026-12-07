import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sdkLookup = spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], { encoding: "utf8" });
const swiftSdk = sdkLookup.status === 0 ? sdkLookup.stdout.trim() : "";

describe("native broadcast lifecycle", () => {
  it("rejects an iOS caption recognizer that silently selected a different locale", () => {
    const source = readFileSync("ios/MobileLiveCaster/LiveCasterSpeechRecognition.swift", "utf8");
    const start = functionBlock(source, "private func startRecognitionLocked() throws");

    expect(start).not.toContain("SFSpeechRecognizer()");
    expect(start).toContain("Self.matchesRequestedLanguage(locale, selected: recognizer.locale) else {");
    expect(start).toMatch(/else \{\s*throw SpeechRecognitionError\.unsupported/);
    expect(start).toMatch(/guard recognizer\.isAvailable else \{\s*throw SpeechRecognitionError\.unavailable/);
    expect(source).toContain('return "Requested caption language is not supported on this device."');
  });

  it.skipIf(!swiftSdk)("matches iOS caption locale aliases without accepting a different locale", () => {
    const source = readFileSync("ios/MobileLiveCaster/LiveCasterSpeechRecognition.swift", "utf8");
    const matcher = functionBlock(source, "private static func matchesRequestedLanguage(").replace("private static", "static");
    const run = spawnSync("xcrun", ["swift", "-sdk", swiftSdk, "-"], {
      encoding: "utf8",
      input: `
        import Foundation
        struct CaptionLocale { ${matcher} }
        let cases = [("JA-jp", "ja_JP", true), ("eng-US", "en_US", true),
                     ("en", "en_US", true), ("en-GB", "en_US", false),
                     ("ja-JP", "en_US", false), ("en", "enm_US", false)]
        for (request, selected, expected) in cases {
            let matches = CaptionLocale.matchesRequestedLanguage(Locale(identifier: request), selected: Locale(identifier: selected))
            precondition(matches == expected, "Unexpected match for \\(request) / \\(selected)")
        }
      `
    });
    expect(run.status, run.stderr).toBe(0);
  });

  it("fails Android MediaProjection service restarts closed without reviving capture", () => {
    const service = readFileSync(
      "android/app/src/main/java/com/mobilelivecaster/streaming/MediaProjectionService.kt",
      "utf8"
    );
    const policy = readFileSync(
      "android/app/src/main/java/com/mobilelivecaster/streaming/MediaProjectionServiceCommandPolicy.kt",
      "utf8"
    );
    const commandBus = readFileSync(
      "android/app/src/main/java/com/mobilelivecaster/streaming/MediaProjectionServiceCommandBus.kt",
      "utf8"
    );
    const nativeModule = readFileSync(
      "android/app/src/main/java/com/mobilelivecaster/streaming/LiveCasterNativeModule.kt",
      "utf8"
    );
    const session = readFileSync(
      "android/app/src/main/java/com/mobilelivecaster/streaming/LiveCasterModule.kt",
      "utf8"
    );
    const onStartCommand = functionBlock(
      service,
      "override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int"
    );
    const rejectStartCommand = functionBlock(
      service,
      "private fun rejectStartCommand(command: AndroidMediaProjectionServiceCommand, startId: Int)"
    );
    const handleControlRequest = functionBlock(
      service,
      "private fun handleControlRequest(request: AndroidMediaProjectionControlRequest)"
    );
    const handleCurrentGenerationControlRequest = functionBlock(
      service,
      "private fun handleCurrentGenerationControlRequest(request: AndroidMediaProjectionControlRequest)"
    );
    const stopControl = functionBlock(nativeModule, "fun stop(promise: Promise)");

    expect(onStartCommand).toContain("resolveAndroidMediaProjectionServiceCommand(");
    expect(onStartCommand).toContain("isRetry = flags and START_FLAG_RETRY != 0");
    expect(onStartCommand).toContain("hasActivePublisher = hasActivePublisher()");
    expect(onStartCommand).toContain("return START_NOT_STICKY");
    expect(onStartCommand).not.toContain("return START_STICKY");
    expect(onStartCommand.indexOf("startForegroundCompat()")).toBeLessThan(
      onStartCommand.indexOf("resolveAndroidMediaProjectionServiceCommand(")
    );
    expect(policy).toContain("isRetry -> AndroidMediaProjectionServiceCommand.REJECT_PROCESS_RESTART");
    expect(policy).toContain("action == null -> AndroidMediaProjectionServiceCommand.REJECT_PROCESS_RESTART");
    expect(policy.match(/REJECT_MISSING_PUBLISHER/g)?.length).toBeGreaterThanOrEqual(4);
    expect(rejectStartCommand).toContain("stopStreamAfterFailure(message)");
    expect(rejectStartCommand).toContain("LiveCasterSession.fail(message)");
    expect(rejectStartCommand).toContain("stopSelfResult(startId)");
    expect(rejectStartCommand.indexOf("stopSelfResult(startId)")).toBeLessThan(
      rejectStartCommand.indexOf("LiveCasterSession.fail(message)")
    );
    expect(commandBus).toContain("internal object AndroidMediaProjectionServiceCommandBus");
    expect(commandBus).toContain("fun unregister(token: AndroidMediaProjectionCommandBusToken)");
    expect(commandBus).toContain("pendingRequests");
    expect(service).toContain("AndroidMediaProjectionServiceCommandBus.register");
    expect(service).toContain("handleControlRequest(request)");
    expect(service).toContain("request.claimServiceDelivery()");
    expect(handleControlRequest).toContain(
      "LiveCasterSession.runIfPreparationGeneration(request.preparationGeneration)"
    );
    expect(handleCurrentGenerationControlRequest.indexOf("!hasActivePublisher()")).toBeLessThan(
      handleCurrentGenerationControlRequest.indexOf("when (request.command)")
    );
    expect(handleCurrentGenerationControlRequest).toContain('request.reject(\n                "publisher_unavailable"');
    expect(nativeModule.match(/ContextCompat\.startForegroundService/g)).toHaveLength(1);
    expect(nativeModule).not.toContain("reactContext.startService(serviceIntent)");
    expect(nativeModule).toContain("AndroidMediaProjectionServiceCommandBus.dispatch(request)");
    expect(nativeModule).toContain("preparationGeneration = expectedGeneration");
    expect(stopControl).toContain("promise.reject(code, message)");
    expect(stopControl).toContain('"service_unavailable"');
    expect(stopControl).toContain("Android streaming service could not confirm that the broadcast stopped");
    expect(stopControl).toContain("LiveCasterSession.status == LiveCasterStatus.Idle");
    expect(stopControl).toContain("cancelledCaptureRequest && !LiveCasterSession.isStreamStartCommitted()");
    expect(stopControl).toContain("LiveCasterSession.markStoppedIfPreparationGeneration(expectedGeneration)");
    expect(session).toContain("throwIfPreparationInvalidated(expectedPreparationGeneration, isCancelled)");
    expect(session).toContain("fun runIfPreparationGeneration(expectedGeneration: Long, operation: () -> Unit): Boolean");
    expect(session).toContain("fun markStopping()");
    expect(session).toContain("advancePreparationGenerationLocked()");
    expect(nativeModule).toContain("LiveCasterSession.failIfPreparationGeneration(expectedGeneration, message)");
    expect(handleCurrentGenerationControlRequest).toContain("finally {\n                    stopStream()\n                }");
  });

  it("keeps Android MediaProjection single-use while reconnecting only the publisher", () => {
    const service = readFileSync(
      "android/app/src/main/java/com/mobilelivecaster/streaming/MediaProjectionService.kt",
      "utf8"
    );
    const session = readFileSync(
      "android/app/src/main/java/com/mobilelivecaster/streaming/LiveCasterModule.kt",
      "utf8"
    );
    const nativeModule = readFileSync(
      "android/app/src/main/java/com/mobilelivecaster/streaming/LiveCasterNativeModule.kt",
      "utf8"
    );
    const direct = readFileSync(
      "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidMediaCodecDirectStream.kt",
      "utf8"
    );
    const publisher = readFileSync(
      "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidMediaCodecRtmpPublisher.kt",
      "utf8"
    );
    const callbackGuard = readFileSync(
      "android/app/src/main/java/com/mobilelivecaster/streaming/PublisherCallbackSessionGuard.kt",
      "utf8"
    );
    const consentGuard = readFileSync(
      "android/app/src/main/java/com/mobilelivecaster/streaming/CaptureConsentRequestGuard.kt",
      "utf8"
    );
    const reconnect = functionBlock(
      service,
      "private fun reconnectStream(reason: String, scheduled: Boolean = false)",
    );
    const release = functionBlock(
      service,
      "private fun releaseStreamResources(onReleased: (() -> Unit)? = null)"
    );
    const directReconnect = reconnect.slice(
      reconnect.indexOf("if (directStream != null)"),
      reconnect.indexOf("if (stream == null)")
    );
    const genericReconnect = reconnect.slice(reconnect.indexOf("if (stream == null)"));

    expect(session).toContain("fun consumeCaptureConsent(): LiveCasterCaptureConsent?");
    expect(service).toContain("val captureConsent = LiveCasterSession.consumeCaptureConsent()");
    expect(service).toContain("projection.registerCallback(callback, continuityHandler)");
    expect(service).toContain("handleUnexpectedMediaProjectionStop()");
    expect(service).not.toContain("Service(), ConnectChecker");
    expect(service).toContain("beginPublisherCallbackSession()");
    expect(service).toContain("GenerationScopedConnectChecker(");
    expect(service).toContain("streamClient.setReTries(MAX_RECONNECT_ATTEMPTS)");
    expect(release.indexOf("invalidatePublisherCallbackSession()")).toBeLessThan(
      release.indexOf("val directStream = directMediaCodecStream")
    );
    expect(release).toContain("directMediaCodecStream = null");
    expect(release).toContain("val activeEncoderProbe = try {");
    expect(release).toContain("directStream.snapshot().encoderProbe");
    expect(release).toContain("directStream.stop {");
    expect(release).toContain("directCleanupPending = true");
    expect(release).toContain("finishSharedStreamResourceRelease()");
    expect(release).toContain("encoderProbe = finalSnapshot.encoderProbe");
    expect(release).toContain("encoderProbe = activeEncoderProbe");
    expect(release).toContain(
      'lastActiveEncoderProbe = activeEncoderProbe?.takeIf { it.status == "pass" }'
    );
    expect(release.indexOf("val activeEncoderProbe = try {")).toBeLessThan(
      release.indexOf("directStream.stop {")
    );
    expect(release.indexOf("directStream.stop {")).toBeLessThan(
      release.indexOf("encoderProbe = finalSnapshot.encoderProbe")
    );
    expect(reconnect).not.toContain("startStreamFromSession(resetReconnectAttempts = false)");
    expect(reconnect).toContain("reconnectGate.tryBeginScheduled()");
    expect(reconnect).toContain("reconnectGate.tryBeginImmediate()");
    expect(reconnect).toContain("if (attemptToken == null)");
    expect(reconnect).toContain("armReconnectAttemptTimeout(attemptToken)");
    expect(genericReconnect).toContain("stream.getStreamClient().reTry(0L, reason)");
    expect(genericReconnect).not.toContain("stream.stopStream()");
    expect(genericReconnect).not.toContain("stream.startStream(");
    expect(reconnect).toContain(
      'stopStreamAfterFailure("Publisher session is unavailable. Start again and approve screen sharing")'
    );
    expect(callbackGuard).toContain("internal class PublisherCallbackSessionGuard");
    expect(callbackGuard).toContain("internal class GenerationScopedConnectChecker");
    expect(callbackGuard).toContain("guard.dispatch(token, callback)");
    expect(consentGuard).toContain("internal class CaptureConsentRequestGuard");
    expect(consentGuard).toContain("processCaptureConsentRequestSequence");
    expect(nativeModule).toContain("captureConsentRequestGuard.complete(requestCode)");
    expect(nativeModule).toContain("captureConsentRequestGuard.beginIfIdle(");
    expect(nativeModule).toContain("AndroidNativeCleanupPendingGate.isPending()");
    expect(nativeModule).toContain('promise.reject("native_cleanup_pending"');
    expect(nativeModule).toContain("LiveCasterSession.currentPreparationGeneration()");
    expect(nativeModule).toContain("cancelPendingCaptureRequest(");
    expect(nativeModule).toContain("requestToken.requestCode");
    expect(directReconnect).toContain("directStream.reconnectPublisher()");
    expect(directReconnect).not.toContain("directStream.stop()");
    expect(directReconnect).not.toContain("startStreamFromSession(resetReconnectAttempts = false)");
    expect(directReconnect).not.toContain("avSyncAccumulator.retain");
    expect(direct).toContain("publisher.reconnect(currentProfile.endpoint)");
    const publisherReconnect = functionBlock(publisher, "fun reconnect(endpoint: String)");
    expect(publisherReconnect).toContain("client.reConnect(0L, endpoint)");
    expect(publisherReconnect).not.toContain("disconnect()");
    expect(publisherReconnect).not.toContain("connect(endpoint)");
  });

  it("keeps iOS stop pending until the matching extension handoff confirms shutdown", () => {
    const bridge = readFileSync("ios/MobileLiveCaster/LiveCasterBridge.swift", "utf8");
    const extension = readFileSync("ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift", "utf8");
    const controlStore = readFileSync("ios/MobileLiveCaster/LiveCasterBroadcastControlStore.swift", "utf8");
    const project = readFileSync("ios/MobileLiveCaster.xcodeproj/project.pbxproj", "utf8");
    const snapshot = functionBlock(bridge, "func getSnapshot(");
    const prepare = functionBlock(bridge, "func prepare(");
    const start = functionBlock(bridge, "func start(");
    const stop = bridge.slice(bridge.indexOf("@objc(stop:rejecter:)"), bridge.indexOf("@objc(reconnect:rejecter:)"));
    const reconnect = functionBlock(bridge, "func reconnect(");
    const stopTimeout = functionBlock(bridge, "private func scheduleStopAcknowledgementTimeoutLocked(");
    const runtimeAcknowledgement = functionBlock(bridge, "private func runtimeAcknowledgesPendingStopLocked(");
    const restorePersistedState = functionBlock(bridge, "private func restorePersistedBroadcastStateLocked()");
    const beginHandoff = functionBlock(bridge, "private func beginBroadcastHandoffLocked(");
    const broadcastStarted = functionBlock(extension, "override func broadcastStarted(");
    const broadcastPaused = functionBlock(extension, "override func broadcastPaused()");
    const broadcastResumed = functionBlock(extension, "override func broadcastResumed()");
    const broadcastFinished = functionBlock(extension, "override func broadcastFinished()");
    const processSampleBuffer = functionBlock(extension, "override func processSampleBuffer(");
    const handleControlCommand = functionBlock(extension, "private func handleControlCommand(");
    const handlePipelineFatalError = functionBlock(extension, "private func handlePipelineFatalError(");
    const stopLatest = functionBlock(extension, "private func stopPipelineForLatestCommand(");
    const releaseExtensionLease = functionBlock(extension, "private func releaseExtensionLeaseIfSafe(");
    const handleLatePublisherShutdown = functionBlock(extension, "private static func handleLatePublisherShutdown(");
    const stopPipeline = functionBlock(
      extension,
      "private func stop(stopRequestID: String?, terminalFailureMessage: String?)",
    );
    const stopAndWait = extension.slice(
      extension.indexOf("func stopAndWait("),
      extension.indexOf("private func stopLocked()")
    );
    const reconcileDelayedPublisherShutdown = functionBlock(
      extension,
      "private func reconcileDelayedPublisherShutdown("
    );
    const saveExtensionFinished = functionBlock(extension, "static func saveExtensionFinished(");

    const pendingStopGuard = prepare.indexOf("guard self.pendingStopHandoffID == nil else");
    const prepareOperation = prepare.indexOf("do {");
    expect(pendingStopGuard).toBeGreaterThanOrEqual(0);
    expect(pendingStopGuard).toBeLessThan(prepareOperation);
    expect(prepare.slice(pendingStopGuard, prepareOperation)).toContain("reject(error.code, error.localizedDescription, error)");
    expect(snapshot).toContain("restorePersistedBroadcastStateLocked()");
    expect(prepare).toContain("!self.hasActiveBroadcastHandoffLocked()");
    expect(start.indexOf("guard self.pendingStopHandoffID == nil else")).toBeLessThan(
      start.indexOf("beginBroadcastHandoffLocked")
    );
    expect(reconnect.indexOf("guard self.pendingStopHandoffID == nil else")).toBeLessThan(
      reconnect.indexOf("beginBroadcastHandoffLocked")
    );
    expect(stop.indexOf("restorePersistedBroadcastStateLocked()")).toBeLessThan(
      stop.indexOf("guard let handoffID = self.broadcastHandoffID")
    );
    expect(stop).toContain("saveControlAction(.stop, handoffID: handoffID)");
    expect(stop).toContain("self.pendingStopHandoffID = handoffID");
    expect(stop).toContain("self.pendingStopRequestID = command.requestID");
    expect(stop).toContain("self.status = .stopping");
    expect(stop).toContain("scheduleStopAcknowledgementTimeoutLocked(");
    expect(bridge).toContain("if status == .idle, pendingStopHandoffID != nil");
    expect(bridge).toContain("completeStopAcknowledgementLocked()");
    expect(bridge).toContain("func loadPersistedBroadcastHandoff()");
    expect(stopTimeout).toContain("hasFreshActiveRuntimeLocked(handoffID: handoffID)");
    expect(stopTimeout).toContain("LiveCasterBroadcastControlStore.isExtensionLeaseActive()");
    expect(stopTimeout).toContain("recoverUnresponsiveStopLocked(handoffID: handoffID)");
    expect(runtimeAcknowledgement).toContain("LiveCasterBroadcastStopEvidencePolicy.acknowledgesPendingStop(");
    expect(runtimeAcknowledgement).toContain('runtimeState.optionalBoolValue("publisherShutdownConfirmed")');
    expect(runtimeAcknowledgement).toContain("LiveCasterBroadcastControlStore.isExtensionLeaseActive()");
    expect(restorePersistedState).toContain("LiveCasterPersistedHandoffRecoveryPolicy.decision(");
    expect(restorePersistedState).toContain("if recoveryDecision == .discardOrphan");
    expect(restorePersistedState).toContain("LiveCasterBroadcastControlStore.isExtensionLeaseActive()");
    expect(beginHandoff).toContain("broadcastHandoffID != nil");
    expect(beginHandoff).toContain("LiveCasterBroadcastControlStore.isExtensionLeaseActive()");
    expect(extension).toContain("LiveCasterBroadcastControlStore.peek(expectedHandoffID: handoffID)");
    expect(extension).not.toContain("LiveCasterBroadcastControlStore.consume(");
    expect(controlStore).toContain("static func peek(");
    expect(controlStore).toContain("static func withExclusiveLifecycleCommand");
    expect(controlStore).toContain("static func acquireExtensionLease()");
    expect(controlStore).toContain("static func retainExtensionLeaseUntilProcessExit(");
    expect(controlStore).toContain("static func releaseRetainedExtensionLease(ownerID: String)");
    expect(controlStore).toContain("private struct RetainedExtensionLease");
    expect(controlStore).toContain("LiveCasterBroadcastStopEvidencePolicy.canReleaseRetainedExtensionLease(");
    expect(controlStore).toContain("static func isExtensionLeaseActive()");
    expect(controlStore).toContain('payload["requestId"] as? String == requestID');
    expect(controlStore).not.toContain("static func acknowledge(");
    expect(broadcastStarted.indexOf("BroadcastSharedStore.saveExtensionObservation")).toBeLessThan(
      broadcastStarted.indexOf("pipelineQueue.sync")
    );
    expect(broadcastStarted).toContain("LiveCasterBroadcastControlStore.acquireExtensionLease()");
    expect(extension).toContain("private let extensionLeaseOwnerID = UUID().uuidString.lowercased()");
    expect(broadcastStarted).toContain("LiveCasterBroadcastControlStore.withExclusiveLifecycleCommand(");
    expect(broadcastStarted).toContain("stopBeforeStart(command)");
    expect(stopLatest).toContain("pipeline.stop(stopRequestID: terminatingStopRequestID)");
    expect(stopLatest).toContain("BroadcastSharedStore.saveExtensionFinished(");
    expect(stopLatest).toContain("stopRequestID: terminatingStopRequestID");
    expect(stopLatest).toContain("publisherShutdownConfirmed: publisherStopped");
    expect(saveExtensionFinished).toContain('payload["publisherShutdownConfirmed"] = publisherShutdownConfirmed');
    expect(saveExtensionFinished).toContain("LiveCasterBroadcastStopEvidencePolicy.terminalRuntimeStatus(");
    expect(extension).toContain("self?.finishBroadcastWithError(error)");
    expect(stopAndWait).toContain("timeout: DispatchTimeInterval = .seconds(3)");
    expect(stopAndWait).toContain("onStopped: @escaping () -> Void = {}");
    expect(stopAndWait.indexOf("stoppedSignal.signal()")).toBeLessThan(stopAndWait.indexOf("onStopped()"));
    expect(extension).toContain("let stoppingPublisher = publisher");
    expect(extension).toContain("stoppingPublisher?.stopAndWait {");
    expect(extension).not.toContain("stoppingPublisher?.stopAndWait { [weak self");
    expect(extension).toContain(
      "private var publisherStopContextRegistry = BroadcastPublisherStopContextRegistry()",
    );
    expect(stopPipeline).toContain("publisherStopContextRegistry.register(");
    expect(stopPipeline).toContain("!stopRegistration.shouldStartPhysicalShutdown");
    expect(stopPipeline).toContain("return false");
    expect(stopPipeline.match(/stopAndWait/g)).toHaveLength(1);
    expect(reconcileDelayedPublisherShutdown.indexOf("publisherStopContextRegistry.complete(")).toBeLessThan(
      reconcileDelayedPublisherShutdown.indexOf("guard publisher === stoppedPublisher"),
    );
    expect(reconcileDelayedPublisherShutdown).toContain(
      "guard publisher === stoppedPublisher, configuration?.handoffID == handoffID"
    );
    expect(reconcileDelayedPublisherShutdown).toContain("publisher = nil");
    expect(reconcileDelayedPublisherShutdown).toContain("publisherShutdownConfirmed: true");
    expect(reconcileDelayedPublisherShutdown).toContain(
      "publisherShutdownHandler(handoffID, stopContext.stopRequestID)",
    );
    expect(handleLatePublisherShutdown).toContain("BroadcastSharedStore.saveExtensionFinished(");
    expect(handleLatePublisherShutdown).toContain("publisherShutdownConfirmed: true");
    expect(extension).toContain(
      "publisherShutdownHandler: { [ownerID = self.extensionLeaseOwnerID] handoffID, stopRequestID in"
    );
    expect(handleLatePublisherShutdown).toContain("ownerID: String");
    expect(handleLatePublisherShutdown).toContain(
      "LiveCasterBroadcastControlStore.releaseRetainedExtensionLease(ownerID: ownerID)"
    );
    expect(extension).toContain("publisherShutdownConfirmed: publisherStopped");
    expect(extension).toContain('private let pipelineQueue = DispatchQueue(label: "MobileLiveCaster.broadcast.pipeline")');
    expect(extension).toContain("BroadcastUploadPipeline(mediaContinuityQueue: pipelineQueue)");
    expect(broadcastStarted).toContain("pipelineQueue.sync");
    expect(broadcastPaused).toContain("sampleIngress.pauseAndDiscard()");
    expect(broadcastPaused).toContain("pipelineQueue.sync");
    expect(broadcastPaused).toContain("pipeline.pause()");
    expect(extension).toContain("videoEncoder?.resetForDiscontinuity()");
    expect(broadcastResumed).toContain("pipelineQueue.sync");
    expect(broadcastResumed).toContain("pipeline.resume()");
    expect(broadcastResumed).toContain("sampleIngress.resume()");
    expect(broadcastFinished).toContain("pipelineQueue.sync");
    expect(broadcastFinished).toContain("sampleIngress.stopAndDiscard()");
    expect(processSampleBuffer).toContain("sampleIngress.enqueue(sampleBuffer, kind: .video)");
    expect(processSampleBuffer).not.toContain("pipelineQueue.sync");
    expect(handleControlCommand).toContain("pipelineQueue.async");
    expect(handleControlCommand).toContain("sampleIngress.stopAndDiscard()");
    expect(handleControlCommand.indexOf("self.pipeline.stop(stopRequestID: command.requestID)")).toBeLessThan(
      handleControlCommand.indexOf("DispatchQueue.main.async")
    );
    expect(
      handleControlCommand.slice(handleControlCommand.indexOf("DispatchQueue.main.async"))
    ).not.toContain("pipeline.stop()");
    expect(broadcastFinished).toContain("let publisherShutdownConfirmed = stopPipelineForLatestCommand(");
    expect(broadcastFinished).toContain("markExtensionFinished: true");
    expect(broadcastFinished).toContain("releaseExtensionLeaseIfSafe(publisherShutdownConfirmed: publisherShutdownConfirmed)");
    expect(broadcastFinished).not.toContain("extensionLease?.release()");
    expect(handlePipelineFatalError).toContain("pipeline.isPublisherShutdownConfirmed");
    expect(releaseExtensionLease).toContain("LiveCasterBroadcastStopEvidencePolicy.shouldReleaseExtensionLease(");
    expect(releaseExtensionLease).toContain("ownerID: extensionLeaseOwnerID");
    expect(releaseExtensionLease).toContain("LiveCasterBroadcastControlStore.releaseRetainedExtensionLease(ownerID: extensionLeaseOwnerID)");
    expect(releaseExtensionLease).toContain("extensionLease?.release()");
    expect(broadcastFinished).not.toContain("LiveCasterBroadcastControlStore.clear(");
    expect(extension).not.toContain("for _ in 0..<4");
    expect(project.match(/LiveCasterBroadcastControlStore\.swift in Sources/g)).toHaveLength(4);
  });

  it.skipIf(!swiftSdk)("coalesces delayed iOS publisher shutdown around the latest stop request", () => {
    const extension = readFileSync("ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift", "utf8");
    const declarations = [
      functionBlock(extension, "private struct BroadcastPublisherStopContext"),
      functionBlock(extension, "private struct BroadcastPublisherStopContextKey"),
      functionBlock(extension, "private struct BroadcastPublisherStopRegistration"),
      functionBlock(extension, "private struct BroadcastPublisherStopContextRegistry"),
    ].join("\n\n");
    const directory = mkdtempSync(join(tmpdir(), "mlc-delayed-publisher-stop-"));
    const main = join(directory, "main.swift");
    const executable = join(directory, "test");
    writeFileSync(
      main,
      `import Foundation

${declarations}

let publisher = NSObject()
let replacementPublisher = NSObject()
let handoffID = "11111111-1111-4111-8111-111111111111"
let replacementHandoffID = "22222222-2222-4222-8222-222222222222"
let requestID = "33333333-3333-4333-8333-333333333333"

private func runDelayedPublisherStopRegression() {
var registry = BroadcastPublisherStopContextRegistry()

let first = registry.register(publisher: publisher, handoffID: handoffID, stopRequestID: nil)
precondition(first.shouldStartPhysicalShutdown)
precondition(first.context.stopRequestID == nil)

let retry = registry.register(publisher: publisher, handoffID: handoffID, stopRequestID: requestID)
precondition(!retry.shouldStartPhysicalShutdown)
precondition(retry.context.stopRequestID == requestID)

let lifecycleFinish = registry.register(publisher: publisher, handoffID: handoffID, stopRequestID: nil)
precondition(!lifecycleFinish.shouldStartPhysicalShutdown)
precondition(lifecycleFinish.context.stopRequestID == requestID)

let replacement = registry.register(
    publisher: replacementPublisher,
    handoffID: replacementHandoffID,
    stopRequestID: "44444444-4444-4444-8444-444444444444"
)
precondition(replacement.shouldStartPhysicalShutdown)

let completed = registry.complete(publisher: publisher, handoffID: handoffID)
precondition(completed?.stopRequestID == requestID)
precondition(registry.complete(publisher: publisher, handoffID: handoffID) == nil)
precondition(
    registry.complete(publisher: replacementPublisher, handoffID: replacementHandoffID)?.stopRequestID ==
        "44444444-4444-4444-8444-444444444444"
)
}
runDelayedPublisherStopRegression()
print("ok")
`,
      "utf8",
    );

    try {
      const compile = spawnSync(
        "xcrun",
        ["swiftc", "-sdk", swiftSdk, main, "-o", executable],
        { encoding: "utf8" },
      );
      expect(compile.status, compile.stderr || compile.stdout).toBe(0);
      const run = spawnSync(executable, [], { encoding: "utf8" });
      expect(run.status, run.stderr || run.stdout).toBe(0);
      expect(run.stdout.trim()).toBe("ok");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("keeps Stop available during native start confirmation and after a failed lifecycle operation", () => {
    const webStudio = readFileSync("src/screens/StudioScreen.tsx", "utf8");
    const mobileStudio = readFileSync("src/mobile/MobileStudioScreen.tsx", "utf8");

    expect(webStudio).toContain('const canStop = isLive || snapshot.state.status === "failed";');
    expect(webStudio).toContain('operationStatus?.kind === "pending" && operationStatus.action === "reconnect"');
    expect(webStudio).toContain("(operationBusy && !canInterruptReconnect) || isBusy || !canStop");
    expect(mobileStudio).toContain("const canCancelPendingStart =");
    expect(mobileStudio).toContain('operationStatus.action === "start"');
    expect(mobileStudio).toContain("const canRetryUnconfirmedStop =");
    expect(mobileStudio).toContain('operationStatus.action === "stop"');
    expect(mobileStudio).toContain('snapshot.state.status === "stopping"');
    expect(mobileStudio).toContain("canCancelPendingStart ||");
    expect(mobileStudio).toContain("canRetryUnconfirmedStop;");
    expect(mobileStudio).toContain("operationBusy && !canCancelPendingStart");
    expect(mobileStudio).toContain('snapshot.state.status === "stopping" && !canRetryUnconfirmedStop');
  });

  it.skipIf(!swiftSdk)("executes iOS stop-command decoding and shutdown-evidence policy", () => {
    const directory = mkdtempSync(join(tmpdir(), "mlc-broadcast-control-"));
    const main = join(directory, "main.swift");
    const executable = join(directory, "test");
    writeFileSync(main, swiftProgram);
    try {
      const compile = spawnSync(
        "xcrun",
        [
          "swiftc",
          "-sdk",
          swiftSdk,
          "ios/MobileLiveCaster/LiveCasterBroadcastControlStore.swift",
          main,
          "-o",
          executable
        ],
        { encoding: "utf8" }
      );
      expect(compile.status, compile.stderr || compile.stdout).toBe(0);
      const run = spawnSync(executable, [], { encoding: "utf8" });
      expect(run.status, run.stderr || run.stdout).toBe(0);
      expect(run.stdout.trim()).toBe("ok");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

const functionBlock = (source, signature) => {
  const start = source.indexOf(signature);
  expect(start).toBeGreaterThanOrEqual(0);
  const bodyStart = source.indexOf("{", start);
  let depth = 0;
  for (let index = bodyStart; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}") depth -= 1;
    if (depth === 0) return source.slice(start, index + 1);
  }
  throw new Error(`Unterminated function: ${signature}`);
};

const swiftProgram = `import Foundation

let handoffID = "11111111-1111-4111-8111-111111111111"
let requestID = "22222222-2222-4222-8222-222222222222"
let now = 1_700_000_000_000.0

func payload(
    handoff: String = handoffID,
    requestedAt: Double = now - 1_000,
    expiresAt: Double = now + 10_000,
    action: String = "stop",
    schemaVersion: Int = 1
) -> [String: Any] {
    [
        "schemaVersion": schemaVersion,
        "action": action,
        "handoffId": handoff,
        "requestId": requestID,
        "requestedAt": requestedAt,
        "expiresAt": expiresAt
    ]
}

let valid = LiveCasterBroadcastControlStore.decode(payload(), expectedHandoffID: handoffID, nowMillis: now)
precondition(valid?.action == .stop)
precondition(valid?.handoffID == handoffID)
precondition(LiveCasterBroadcastControlStore.decode(payload(), expectedHandoffID: "33333333-3333-4333-8333-333333333333", nowMillis: now) == nil)
precondition(LiveCasterBroadcastControlStore.decode(payload(expiresAt: now - 1), expectedHandoffID: handoffID, nowMillis: now) == nil)
precondition(LiveCasterBroadcastControlStore.decode(payload(requestedAt: now + 6_000), expectedHandoffID: handoffID, nowMillis: now) == nil)
precondition(LiveCasterBroadcastControlStore.decode(payload(action: "reconnect"), expectedHandoffID: handoffID, nowMillis: now) == nil)
precondition(LiveCasterBroadcastControlStore.decode(payload(schemaVersion: 2), expectedHandoffID: handoffID, nowMillis: now) == nil)

precondition(LiveCasterBroadcastStopEvidencePolicy.terminalRuntimeStatus(
    previousStatus: "running",
    stopRequestID: requestID,
    publisherShutdownConfirmed: true
) == "idle")
precondition(LiveCasterBroadcastStopEvidencePolicy.terminalRuntimeStatus(
    previousStatus: "failed",
    stopRequestID: nil,
    publisherShutdownConfirmed: true
) == "failed")
precondition(LiveCasterBroadcastStopEvidencePolicy.terminalRuntimeStatus(
    previousStatus: "running",
    stopRequestID: requestID,
    publisherShutdownConfirmed: false
) == "failed")

func acknowledgesStop(
    runtimeRequestID: String? = requestID,
    extensionFinishedAt: Double = now,
    publisherShutdownConfirmed: Bool? = true,
    extensionLeaseActive: Bool = false
) -> Bool {
    LiveCasterBroadcastStopEvidencePolicy.acknowledgesPendingStop(
        pendingRequestID: requestID,
        runtimeRequestID: runtimeRequestID,
        extensionFinishedAt: extensionFinishedAt,
        publisherShutdownConfirmed: publisherShutdownConfirmed,
        extensionLeaseActive: extensionLeaseActive
    )
}

precondition(acknowledgesStop())
precondition(acknowledgesStop(publisherShutdownConfirmed: false))
precondition(!acknowledgesStop(runtimeRequestID: "33333333-3333-4333-8333-333333333333"))
precondition(!acknowledgesStop(extensionFinishedAt: 0))
precondition(!acknowledgesStop(publisherShutdownConfirmed: nil))
precondition(!acknowledgesStop(publisherShutdownConfirmed: false, extensionLeaseActive: true))
precondition(LiveCasterBroadcastStopEvidencePolicy.shouldReleaseExtensionLease(publisherShutdownConfirmed: true))
precondition(!LiveCasterBroadcastStopEvidencePolicy.shouldReleaseExtensionLease(publisherShutdownConfirmed: false))
precondition(LiveCasterBroadcastStopEvidencePolicy.requiresPublisherShutdownGuard(
    publisherShutdownConfirmed: false,
    extensionLeaseActive: true
))
precondition(!LiveCasterBroadcastStopEvidencePolicy.requiresPublisherShutdownGuard(
    publisherShutdownConfirmed: false,
    extensionLeaseActive: false
))
precondition(LiveCasterBroadcastStopEvidencePolicy.canReleaseRetainedExtensionLease(
    retainedOwnerID: handoffID,
    requestingOwnerID: handoffID
))
precondition(!LiveCasterBroadcastStopEvidencePolicy.canReleaseRetainedExtensionLease(
    retainedOwnerID: handoffID,
    requestingOwnerID: requestID
))
precondition(!LiveCasterBroadcastStopEvidencePolicy.canReleaseRetainedExtensionLease(
    retainedOwnerID: nil,
    requestingOwnerID: handoffID
))
print("ok")
`;
