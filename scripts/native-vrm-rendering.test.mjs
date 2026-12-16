import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("native Android VRM rendering", () => {
  const renderer = readFileSync(
    "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidVrmRenderer.kt",
    "utf8"
  );
  const compositor = readFileSync(
    "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidSceneCompositor.kt",
    "utf8"
  );
  const service = readFileSync(
    "android/app/src/main/java/com/mobilelivecaster/streaming/MediaProjectionService.kt",
    "utf8"
  );
  const directStream = readFileSync(
    "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidMediaCodecDirectStream.kt",
    "utf8"
  );
  const frameReadyGate = readFileSync(
    "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidVrmFrameReadyGate.kt",
    "utf8"
  );
  const frameReadyGateTest = readFileSync(
    "android/app/src/test/java/com/mobilelivecaster/streaming/AndroidVrmFrameReadyGateTest.kt",
    "utf8"
  );
  const pendingRequestQueue = readFileSync(
    "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidVrmPendingRequestQueue.kt",
    "utf8"
  );
  const pendingRequestQueueTest = readFileSync(
    "android/app/src/test/java/com/mobilelivecaster/streaming/AndroidVrmPendingRequestQueueTest.kt",
    "utf8"
  );
  const sourceRecency = readFileSync(
    "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidVrmSourceRecency.kt",
    "utf8"
  );
  const sourceRecencyTest = readFileSync(
    "android/app/src/test/java/com/mobilelivecaster/streaming/AndroidVrmSourceRecencyTest.kt",
    "utf8"
  );
  const frameReadyNotifier = readFileSync(
    "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidVrmFrameReadyNotifier.kt",
    "utf8"
  );
  const frameReadyNotifierTest = readFileSync(
    "android/app/src/test/java/com/mobilelivecaster/streaming/AndroidVrmFrameReadyNotifierTest.kt",
    "utf8"
  );
  const renderTelemetry = readFileSync(
    "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidVrmRenderTelemetry.kt",
    "utf8"
  );
  const renderTelemetryTest = readFileSync(
    "android/app/src/test/java/com/mobilelivecaster/streaming/AndroidVrmRenderTelemetryTest.kt",
    "utf8"
  );
  const nativeModule = readFileSync(
    "android/app/src/main/java/com/mobilelivecaster/streaming/LiveCasterModule.kt",
    "utf8"
  );
  const gradle = readFileSync("android/app/build.gradle", "utf8");

  it("pins the production Filament GLB renderer", () => {
    expect(gradle).toContain('def filamentVersion = "1.71.6"');
    expect(gradle).toContain('implementation("com.google.android.filament:filament-android:${filamentVersion}")');
    expect(gradle).toContain('implementation("com.google.android.filament:gltfio-android:${filamentVersion}")');
    expect(renderer).toContain("Engine.create(Engine.Backend.OPENGL)");
    expect(renderer).toContain('private const val RENDERER_BACKEND = "filament-opengl-es"');
  });

  it("renders a transparent readable headless frame and rejects blank output", () => {
    expect(renderer).toContain("SwapChainFlags.CONFIG_TRANSPARENT or SwapChainFlags.CONFIG_READABLE");
    expect(renderer).toContain("blendMode = View.BlendMode.TRANSLUCENT");
    expect(renderer).toContain("renderer.readPixels(");
    expect(renderer).toContain("verifyTransparentModelPixels(bitmap)");
    expect(renderer).toContain('"Filament produced an empty VRM frame"');
    expect(renderer).toContain('"Filament VRM frame did not preserve a transparent background"');
  });

  it("applies humanoid transforms and expression morphs before publishing evidence", () => {
    expect(renderer).toContain("descriptor.boneNodeIndices.forEach");
    expect(renderer).toContain("prepareVrmModelForFilament");
    expect(renderer).toContain("VrmNodeEntityResolver.resolve(");
    expect(renderer).toContain("entitiesByNodeIndex[nodeIndex]");
    expect(renderer).not.toContain("nodeEntities.getOrNull(nodeIndex)");
    expect(renderer).toContain("renderableManager.setMorphWeights(instance, weights, 0)");
    expect(renderer).toContain("model.instance.animator.updateBoneMatrices()");
    expect(renderer).toContain("restTransforms.forEach");
    expect(compositor).toContain('"vrm" -> createVrmFilter(context, node)');
    expect(compositor).toContain('"vrm" -> createVrmBitmap(context, node)');
    expect(compositor).toContain("rendererStatus = rendererEvidence.status");
    expect(compositor).toContain("rendererBackend = rendererEvidence.backend");
    expect(compositor).toContain("renderedSourceCount = rendererEvidence.renderedSourceCount");
    expect(compositor).toContain("private val vrmMetadataCache = ConcurrentHashMap");
    expect(compositor).toContain("vrmMetadataCache.clear()");
  });

  it("prepares UV-only materials and keeps render evidence tied to morphs and compatibility", () => {
    expect(renderer).toContain("AndroidVrmMtoon.assignLabels(json, descriptor.materials)");
    expect(renderer).toContain("nodeLookupNames.isEmpty() && materialLookupNames.isEmpty()");
    expect(renderer).toContain("MaterialInstance.FloatElement.MAT3, values, 0, 1");
    expect(renderer).toContain("descriptor.expressionBinds[expression].orEmpty().forEach");
    expect(renderer).toMatch(/if \(applied\) \{\s+appliedExpressionCount \+= 1/);
    expect(renderer).toContain("materialRuntime?.apply(pose.expressions)");
    expect(renderer).toContain("return appliedBoneCount to appliedExpressionCount");
    expect(renderer).not.toContain("activeExpressionCount");
    expect(renderer).toContain("!descriptor.requiresMtoonFallback");
    expect(renderer).toContain("requiresMtoonFallback = usesMtoonMaterials(json, vrm)");
    expect(renderer).toContain('requiresMtoonFallback = vrm.optJSONArray("materialProperties")');
  });

  it("coalesces pose work and refreshes both active Android compositor paths", () => {
    const frameFor = renderer.slice(
      renderer.indexOf("fun frameFor("),
      renderer.indexOf("fun evidenceFor("),
    );
    const release = renderer.slice(
      renderer.indexOf("fun release()"),
      renderer.indexOf("private fun enqueueLocked("),
    );
    const failedRetry = renderer.slice(
      renderer.indexOf("private fun scheduleFailedRequestRetry("),
      renderer.indexOf("private fun discardPendingPoseRetries("),
    );
    const releaseCleanup = release.indexOf("executor.execute {");
    expect(renderer).toContain(
      "private val pendingRequests = AndroidVrmPendingRequestQueue<RenderRequest>(MAX_PENDING_REQUEST_COUNT)"
    );
    expect(renderer).toContain("private val workerScheduled = AtomicBoolean(false)");
    expect(renderer).toContain("private const val MIN_RENDER_INTERVAL_MS = 180L");
    expect(renderer).toContain("private const val MAX_PENDING_REQUEST_COUNT = 2");
    expect(renderer).toContain("private const val MAX_SOURCE_STATE_COUNT = 2");
    expect(renderer).toContain("private val sourceRecency = AndroidVrmSourceRecency(MAX_SOURCE_STATE_COUNT)");
    expect(renderer).toContain("sourceRecency.touch(sourceId)?.let(::evictSourceLocked)");
    expect(renderer).not.toContain("trimSourceStates");
    expect(sourceRecency).toContain("sourceIds.remove(sourceId)");
    expect(sourceRecency).toContain("sourceIds.add(sourceId)");
    expect(sourceRecencyTest).toContain("keeps a revisited outgoing source across chained fades");
    expect(sourceRecencyTest).toContain('assertEquals("B", recency.touch("C"))');
    expect(frameFor).toContain("val requestGeneration = generation.get()");
    expect(frameFor).toContain("synchronized(requestLock)");
    expect(frameFor).toContain("requestGeneration != generation.get()");
    expect(frameFor).toContain("requestGeneration == generation.get()");
    expect(frameFor).toContain("evictSourceLocked(sourceId)");
    expect(frameFor).toContain("current?.modelUri == normalizedUri");
    expect(frameFor).not.toContain("current?.modelUri == normalizedUri && current.bitmap != null");
    expect(frameFor).toContain("workerNeeded = enqueueLocked(");
    expect(frameFor).toContain("if (workerNeeded) scheduleWorker()");
    expect(frameFor).not.toContain("renderRequest?.let(::enqueue)");
    expect(frameFor.indexOf("workerNeeded = enqueueLocked(")).toBeLessThan(
      frameFor.lastIndexOf("if (workerNeeded) scheduleWorker()"),
    );
    expect(release.indexOf("generation.incrementAndGet()")).toBeLessThan(releaseCleanup);
    expect(release.indexOf("pendingRequests.clear()")).toBeLessThan(releaseCleanup);
    expect(release.indexOf("sourceStates.clear()")).toBeLessThan(releaseCleanup);
    expect(release.slice(releaseCleanup)).not.toContain("sourceStates.clear()");
    expect(failedRetry).toContain("val accepted = synchronized(requestLock)");
    expect(failedRetry).toContain("enqueueLocked(failedRequest.copy(poseJson = current.requestedPoseJson))");
    expect(failedRetry).not.toContain("retryRequest?.let(::enqueue)");
    expect(renderer).toContain("VrmRenderRetryPolicy.shouldSchedule(");
    expect(renderer).toContain("VrmRenderRetryPolicy.shouldAutomaticallyRetry(retryAttemptCount)");
    expect(renderer).toContain("scheduleFailedRequestRetry(request, retryAttemptCount)");
    expect(renderer).toContain("frameReadyNotifier.notifySafely()");
    expect(renderer).not.toContain("frameReadyListener?.invoke()");
    expect(frameReadyNotifier).toContain("catch (_: Throwable)");
    expect(frameReadyNotifierTest).toContain("isolates renderer state from callback failures");
    expect(renderer).toContain("statusForScheduledAttempt(current.status)");
    expect(renderer).toContain('if (currentStatus == "failed") "loading" else currentStatus');
    expect(renderer).toContain("discardPendingPoseRetries(request)");
    expect(renderer).toContain("sourceStates.compute(request.sourceId)");
    expect(pendingRequestQueue).toContain("requests.remove(sourceId)");
    expect(pendingRequestQueue).toContain("requests.size > maximumSourceCount");
    expect(pendingRequestQueueTest).toContain("drains incoming and outgoing fade sources fairly");
    expect(pendingRequestQueueTest).toContain("evicts the oldest source when interrupted fades exceed the bound");
    expect(renderer).toContain("private val ownerThread = Thread.currentThread()");
    expect(renderer).toContain("requireOwnerThread()");
    expect(service).toContain("AndroidSceneCompositor.setVrmFrameReadyListener");
    expect(service).toContain("private val vrmFrameReadyGate = AndroidVrmFrameReadyGate()");
    expect(service).toContain("private val vrmSceneUpdateRunnable = object : Runnable");
    expect(service).toContain("vrmFrameReadyGate.signal()");
    expect(service).toContain("vrmFrameReadyGate.finishRun()");
    expect(frameReadyGate).toContain("if (dirty)");
    expect(frameReadyGateTest).toContain("requests one follow-up when a frame arrives during an update");
    expect(service).toContain("updateStreamScene()");
    expect(service).toContain("AndroidSceneCompositor.release()");
  });

  it("retains bounded, privacy-safe renderer timing and coalescing evidence", () => {
    expect(renderer).toContain("private val renderTelemetry = AndroidVrmRenderTelemetry()");
    expect(renderer).toContain("renderTelemetry.recordCoalescedRequest()");
    expect(renderer).toContain("renderTelemetry.recordAttempt()");
    expect(renderer).toContain("renderTelemetry.recordSuccess(");
    expect(renderer).toContain("renderTelemetry.recordFailure(");
    expect(renderer).toContain("states to renderTelemetry.snapshot()");
    expect(renderer).toContain("renderTelemetry.reset()");
    expect(renderTelemetry).toContain("MAX_JAVASCRIPT_SAFE_INTEGER = 9_007_199_254_740_991L");
    expect(renderTelemetry).toContain("if (value >= MAX_JAVASCRIPT_SAFE_INTEGER)");
    expect(renderTelemetry).toContain('is OutOfMemoryError -> "memory-pressure"');
    expect(renderTelemetry).toContain('is SecurityException -> "asset-access"');
    expect(renderTelemetry).not.toContain("localizedMessage");
    expect(renderTelemetryTest).toContain("retains bounded operational counters durations and failure code");
    expect(renderTelemetryTest).toContain("classifies failures without retaining exception messages");
    expect(compositor).toContain("renderAttemptCount = rendererEvidence.renderAttemptCount");
    expect(compositor).toContain("renderCoalescedRequestCount = rendererEvidence.coalescedRequestCount");
    expect(compositor).toContain("if (vrmNodes.isEmpty())");
    expect(compositor).toContain("lastRenderFailureCode = rendererEvidence.lastFailureCode");
    expect(nativeModule).toContain('putDouble("vrmRenderAttemptCount"');
    expect(nativeModule).toContain('putDouble("vrmMaxRenderDurationMs"');
    expect(nativeModule).toContain('putString("vrmLastRenderFailureCode"');
  });

  it("composites the latest screen and avatar at encoder cadence even when capture is static", () => {
    const compositorLoop = directStream.slice(
      directStream.indexOf("private fun runVideoCompositorAndEncoder(publisherGeneration: Long)"),
      directStream.indexOf("private fun applyPendingCaptureResize()"),
    );
    const cadenceDecision = compositorLoop.indexOf("if (cadence.shouldRender(nowNanos))");
    const screenCapture = compositorLoop.indexOf("updateLatestScreenFrame()");
    const compositeRender = compositorLoop.indexOf("renderCompositeFrame(screenBitmap, nowNanos)");
    const frameCompletion = compositorLoop.indexOf("val frameCompletedAtNanos = System.nanoTime()");
    const cadenceAdvance = compositorLoop.indexOf("cadence.advanceAfterRender(frameCompletedAtNanos)");
    const screenUpdate = directStream.slice(
      directStream.indexOf("private fun updateLatestScreenFrame()"),
      directStream.indexOf("private fun copyScreenImageToBitmap(image: Image)"),
    );

    expect(directStream).toContain("val cadence = AndroidVideoFrameCadence(currentProfile.fps, System.nanoTime())");
    expect(cadenceDecision).toBeGreaterThanOrEqual(0);
    expect(screenCapture).toBeGreaterThan(cadenceDecision);
    expect(screenCapture).toBeLessThan(compositeRender);
    expect(frameCompletion).toBeGreaterThan(compositeRender);
    expect(cadenceAdvance).toBeGreaterThan(frameCompletion);
    expect(compositorLoop.slice(0, cadenceDecision)).not.toContain("updateLatestScreenFrame()");
    expect(compositorLoop).not.toContain("cadence.advanceAfterRender(nowNanos)");
    expect(screenUpdate).toContain("reader.acquireLatestImage() ?: return");
    expect(screenUpdate).toContain("copyScreenImageToBitmap(image)");
    expect(screenUpdate).toContain("finally {");
    expect(screenUpdate).toContain("image.close()");
    expect(screenUpdate).not.toContain("screenBitmap = null");
    expect(directStream).toContain("private fun renderCompositeFrame(screenBitmap: Bitmap?, nowNanos: Long)");
  });
});

describe("native iOS VRM rendering", () => {
  const renderer = readFileSync(
    "ios/MobileLiveCasterBroadcastUpload/BroadcastVrmRenderer.swift",
    "utf8"
  );
  const bridge = readFileSync(
    "ios/MobileLiveCasterBroadcastUpload/BroadcastVrmRendererBridge.mm",
    "utf8"
  );
  const bridgeHeader = readFileSync(
    "ios/MobileLiveCasterBroadcastUpload/BroadcastVrmRendererBridge.h",
    "utf8"
  );
  const compositor = readFileSync(
    "ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift",
    "utf8"
  );
  const podfile = readFileSync("ios/Podfile", "utf8");
  const project = readFileSync("ios/MobileLiveCaster.xcodeproj/project.pbxproj", "utf8");

  it("pins the Filament gltfio renderer for the ReplayKit extension", () => {
    expect(podfile).toContain("pod 'Filament/gltfio_core', '1.71.6'");
    expect(bridge).toContain("Engine::create(Engine::Backend::METAL)");
    expect(renderer).toContain('private static let rendererBackend = "filament-metal"');
    expect(project).toContain("BroadcastVrmRendererBridge.mm in Sources");
    expect(project).toContain(
      "SWIFT_OBJC_BRIDGING_HEADER = MobileLiveCasterBroadcastUpload/MobileLiveCasterBroadcastUpload-Bridging-Header.h"
    );
  });

  it("renders transparent readable frames and rejects blank or opaque output", () => {
    expect(bridge).toContain("SwapChain::CONFIG_TRANSPARENT | SwapChain::CONFIG_READABLE");
    expect(bridge).toContain("View::BlendMode::TRANSLUCENT");
    expect(bridge).toContain("_renderer->readPixels(");
    expect(bridge).toContain('Format::RGBA');
    expect(bridge).toContain('Type::UBYTE');
    expect(bridge).toContain('@"Filament produced an empty VRM frame"');
    expect(bridge).toContain('@"Filament VRM frame did not preserve a transparent background"');
    expect(bridge).toContain("_readback[3] < 32 &&");
  });

  it("distinguishes transient VRM frame failures from session failures", () => {
    expect(bridgeHeader).toContain("BroadcastVrmRendererErrorDomain");
    expect(bridgeHeader).toContain("BroadcastVrmRendererErrorInvalidURL = 1");
    expect(bridgeHeader).toContain("BroadcastVrmRendererErrorSessionFailure = 2");
    expect(bridgeHeader).toContain("BroadcastVrmRendererErrorTransientFrame = 3");
    expect(bridgeHeader).toContain('#define BroadcastVrmRendererErrorDomain @"com.mobilelivecaster.vrm-renderer"');
    expect(bridgeHeader).not.toContain("extern NSString *const BroadcastVrmRendererErrorDomain");
    expect(bridge).not.toContain("NSString *const BroadcastVrmRendererErrorDomain");
    expect(bridge).toContain("errorCode = BroadcastVrmRendererErrorTransientFrame");
    expect(bridge).toContain("errorCode = BroadcastVrmRendererErrorSessionFailure");
    expect(bridge).toContain(
      "if (!image && errorCode != BroadcastVrmRendererErrorTransientFrame) destroyModel();"
    );
    const parsePoseFailure = bridge.slice(
      bridge.indexOf("if (!parsePose(poseJSON, pose, errorMessage))"),
      bridge.indexOf("applyPose(pose, appliedBoneCount, appliedExpressionCount);"),
    );
    expect(parsePoseFailure).toContain("errorCode = BroadcastVrmRendererErrorTransientFrame");
    expect(parsePoseFailure).not.toContain("destroyModel()");
    expect(renderer).toContain("private static func shouldReleaseBridge(for error: Error) -> Bool");
    expect(renderer).toContain(
      "nativeError.code == BroadcastVrmRendererErrorCode.transientFrame.rawValue"
    );
    expect(renderer).toContain("if Self.shouldReleaseBridge(for: error)");
    expect(renderer).toContain("activeBridge.releaseResources()");

    const renderImage = bridge.slice(
      bridge.indexOf("CGImageRef renderImage("),
      bridge.indexOf("EntityManager *_entityManager = nullptr;")
    );
    const beganFrameFailure = renderImage.slice(
      renderImage.indexOf("if (!beganFrame) {"),
      renderImage.indexOf("_readback.assign(")
    );
    expect(beganFrameFailure).toContain("errorCode = BroadcastVrmRendererErrorSessionFailure");
    expect(beganFrameFailure).not.toContain("TransientFrame");

    const blankFrameFailure = renderImage.slice(
      renderImage.indexOf("if (visibleSamples < 16 || !transparentCorner) {"),
      renderImage.indexOf("CGImageRef image = createImage(_readback);")
    );
    expect(blankFrameFailure).toContain("errorCode = BroadcastVrmRendererErrorTransientFrame");
    expect(blankFrameFailure).not.toContain("SessionFailure");

    const createImageFailure = renderImage.slice(
      renderImage.indexOf("CGImageRef image = createImage(_readback);"),
      renderImage.indexOf("return image;")
    );
    expect(createImageFailure).toContain("if (!image) {");
    expect(createImageFailure).toContain("errorCode = BroadcastVrmRendererErrorSessionFailure");
    expect(createImageFailure).not.toContain("TransientFrame");

    const renderMethod = renderer.slice(
      renderer.indexOf("private func render(_ request: RenderRequest)"),
      renderer.indexOf("private static func shouldReleaseBridge(for error: Error) -> Bool")
    );
    const invalidModelBranch = renderMethod.slice(
      renderMethod.indexOf("guard let modelURL = Self.localFileURL(request.modelURI)"),
      renderMethod.indexOf("let activeBridge = bridge ?? BroadcastVrmRendererBridge()")
    );
    expect(invalidModelBranch).toContain("bridge?.releaseResources()");
    expect(invalidModelBranch).toContain("bridge = nil");
    expect(invalidModelBranch).toContain("clearModelState: true");
    expect(invalidModelBranch).not.toContain("clearModelState: false");
    expect(invalidModelBranch.indexOf("bridge = nil")).toBeLessThan(
      invalidModelBranch.indexOf("recordFailure(")
    );

    const catchBlock = renderMethod.slice(
      renderMethod.indexOf("} catch {"),
      renderMethod.indexOf("private static func shouldReleaseBridge(for error: Error) -> Bool")
    );
    const fatalBranch = catchBlock.slice(
      catchBlock.indexOf("if Self.shouldReleaseBridge(for: error)"),
      catchBlock.indexOf("} else {")
    );
    expect(fatalBranch).toContain("activeBridge.releaseResources()");
    expect(fatalBranch).toContain("bridge = nil");
    expect(fatalBranch).toContain("clearModelState: true");
    expect(fatalBranch).not.toContain("clearModelState: false");

    const transientBranch = catchBlock.slice(catchBlock.indexOf("} else {"));
    expect(transientBranch).toContain("clearModelState: false");
    expect(transientBranch).not.toContain("releaseResources()");
    expect(transientBranch).not.toContain("bridge = nil");
    expect(transientBranch).not.toContain("clearModelState: true");

    const recordFailure = renderer.slice(
      renderer.indexOf("private func recordFailure("),
      renderer.indexOf("private func handleMemoryPressure()")
    );
    expect(recordFailure).toContain("clearModelState: Bool");
    expect(recordFailure).toContain('sourceState?.status = "failed"');
    expect(recordFailure).toContain("lastFailureCode = code");
    const clearModelStart = recordFailure.indexOf("if clearModelState {");
    expect(clearModelStart).toBeGreaterThan(-1);
    const clearModelOpen = clearModelStart + "if clearModelState ".length;
    let clearModelDepth = 0;
    let clearModelEnd = -1;
    for (let index = clearModelOpen; index < recordFailure.length; index += 1) {
      if (recordFailure[index] === "{") clearModelDepth += 1;
      if (recordFailure[index] === "}") {
        clearModelDepth -= 1;
        if (clearModelDepth === 0) {
          clearModelEnd = index;
          break;
        }
      }
    }
    expect(clearModelEnd).toBeGreaterThan(clearModelOpen);
    const clearModelBlock = recordFailure.slice(clearModelOpen, clearModelEnd + 1);
    const afterClearModel = recordFailure.slice(clearModelEnd + 1);
    expect(clearModelBlock).toContain("sourceState?.image = nil");
    expect(clearModelBlock).toContain("sourceState?.renderedPoseJSON = nil");
    expect(clearModelBlock).toContain("sourceState?.modelLoaded = false");
    expect(clearModelBlock).toContain("sourceState?.appliedBoneCount = 0");
    expect(clearModelBlock).toContain("sourceState?.appliedExpressionCount = 0");
    const beforeClearModel = recordFailure.slice(0, recordFailure.indexOf("if clearModelState {"));
    expect(beforeClearModel).not.toContain("sourceState?.image = nil");
    expect(beforeClearModel).not.toContain("sourceState?.modelLoaded = false");
    expect(beforeClearModel).not.toContain("sourceState?.appliedBoneCount = 0");
    expect(beforeClearModel).not.toContain("sourceState?.appliedExpressionCount = 0");
    expect(beforeClearModel).toContain("sourceState?.renderedPoseJSON = nil");
    for (const clearing of [
      "sourceState?.image = nil",
      "sourceState?.modelLoaded = false",
      "sourceState?.appliedBoneCount = 0",
      "sourceState?.appliedExpressionCount = 0"
    ]) {
      expect(afterClearModel).not.toContain(clearing);
    }

    const sourceStateStruct = renderer.slice(
      renderer.indexOf("private struct SourceState {"),
      renderer.indexOf("private static let rendererBackend")
    );
    expect(sourceStateStruct).toContain("var productionCompatible: Bool");
    // nil (not "") marks an unrendered/invalidated pose so a retried empty neutral pose is never "current".
    expect(sourceStateStruct).toContain("var renderedPoseJSON: String?");
    expect(renderer).not.toContain('renderedPoseJSON = ""');
    expect(renderer).not.toContain('renderedPoseJSON: "",');
    expect(renderer).toContain("renderedPoseJSON: nil,");
    expect(renderMethod).toContain("sourceState?.productionCompatible = result.productionCompatible");
    expect(clearModelBlock).toContain("sourceState?.productionCompatible = false");

    const evidenceMethod = renderer.slice(
      renderer.indexOf("func evidence(for sources: [BroadcastVrmSourceReference])"),
      renderer.indexOf("func releaseResources()")
    );
    const frameCurrentDecl = evidenceMethod.slice(
      evidenceMethod.indexOf("let frameCurrent ="),
      evidenceMethod.indexOf("let renderedCount =")
    );
    expect(frameCurrentDecl).toContain("state?.productionCompatible == true");
    expect(frameCurrentDecl).toContain("state?.renderedPoseJSON == state?.requestedPoseJSON");
    const degradedDecl = evidenceMethod.slice(
      evidenceMethod.indexOf("let degraded ="),
      evidenceMethod.indexOf("let failed =")
    );
    expect(degradedDecl).toContain('state?.status == "degraded"');
    expect(degradedDecl).toContain("state?.productionCompatible == false");
    expect(evidenceMethod).toMatch(/if sourceOverflow > 0 \|\| failed \|\| degraded \|\| pressureSuspended \{\s*status = "failed"/);
  });

  it("maps VRM rig nodes deterministically and resets then applies pose state", () => {
    expect(bridge).toContain('prefix = "__mobile_live_vrm_"');
    expect(bridge).toContain("getEntitiesByName(entry.second.c_str(), &entity, 1)");
    expect(bridge).toContain("for (const auto &entry : _restTransforms)");
    expect(bridge).toContain("rest->second * rotationMatrix(rotation->second)");
    expect(bridge).toContain("renderableManager.setMorphWeights(");
    expect(bridge).toContain("getAnimator()->updateBoneMatrices()");
    expect(bridge).toContain("kMaximumModelBytes");
    expect(bridge).toContain("kMaximumPoseBytes");
  });

  it("prepares UV-only materials and retains morph-only counting and fallback predicates", () => {
    expect(bridge).toContain("mtoon::assignLabels(root, prepared.descriptor.materials)");
    expect(bridge).toContain("prepared.lookupNames.empty() && prepared.materialLookupNames.empty()");
    expect(bridge).toContain("_instance->setParameter(name, filament::math::mat3f{");
    expect(bridge).toContain("_descriptor.expressions.find(poseExpression.first)");
    expect(bridge).toContain("if (applied) ++expressionCount;");
    expect(bridge).toContain("_materialRuntime->apply(pose.expressions)");
    expect(bridge).not.toContain("activeExpressionCount");
    expect(bridge).toContain("!_descriptor.requiresMtoonFallback && !_descriptor.requiresExpressionFallback");
    expect(bridge).toContain('arrayValue(expression[@"textureTransformBinds"]).count > 0');
    expect(bridge).toContain('arrayValue(group[@"materialValues"]).count > 0');
    expect(bridge).toContain('[extensionsUsed containsObject:@"VRMC_materials_mtoon"]');
  });

  it("coalesces pose work, survives pressure, and avoids render-queue self waits", () => {
    const frame = renderer.slice(
      renderer.indexOf("func frame("),
      renderer.indexOf("func evidence("),
    );
    expect(renderer).toContain("private var pendingRequest: RenderRequest?");
    expect(renderer).toContain("private var workerScheduled = false");
    expect(renderer).toContain("private static let minimumRenderInterval: TimeInterval = 0.18");
    expect(renderer).toContain("let failed = sourceState?.status == \"failed\"");
    expect(renderer).toContain("(!failed && (poseChanged || sourceState?.image == nil))");
    expect(renderer).toContain("DispatchSource.makeMemoryPressureSource");
    expect(renderer).toContain("eventMask: [.normal, .warning, .critical]");
    expect(renderer).toContain("guard !released, !memoryPressureSuspended");
    expect(renderer).toContain("resumeAfterMemoryPressure()");
    expect(renderer).toContain("DispatchQueue.getSpecific(key: renderQueueKey)");
    expect(renderer).toContain("renderQueue.sync(execute: cleanup)");
    expect(renderer).toContain("currentSourceID != normalizedSourceID");
    expect(renderer).toContain("generation &+= 1");
    expect(frame).toContain("if pendingRequest != nil");
    expect(frame).toContain("pendingRequest = RenderRequest(");
    expect(frame).toContain("if !workerScheduled");
    expect(renderer).not.toContain("private func enqueue(");
    expect(bridgeHeader).toContain("productionCompatible");
  });

  it("reports renderer attempts, outcomes, coalescing, timing, and safe failure codes", () => {
    expect(renderer).toContain("private var renderAttemptCount = 0");
    expect(renderer).toContain("private var renderSuccessCount = 0");
    expect(renderer).toContain("private var renderFailureAttemptCount = 0");
    expect(renderer).toContain("private var coalescedRequestCount = 0");
    expect(renderer).toContain("private var lastRenderDurationMs = 0");
    expect(renderer).toContain("private var maxRenderDurationMs = 0");
    expect(renderer).toContain('private var lastFailureCode = "none"');
    expect(renderer).toContain("renderAttemptCount = Self.incrementCapped(renderAttemptCount)");
    expect(renderer).toContain("maximumJavaScriptSafeInteger = 9_007_199_254_740_991");
    expect(renderer).toContain("renderSuccessCount = Self.incrementCapped(renderSuccessCount)");
    expect(renderer).toContain("renderFailureAttemptCount = Self.incrementCapped(renderFailureAttemptCount)");
    expect(renderer).toContain("Self.elapsedMilliseconds(since: startedAt)");
    expect(renderer).toContain("Self.failureCode(for: error)");
    expect(renderer).not.toContain("error.localizedDescription");
    expect(renderer).toContain("lock.performLocked { memoryPressureSource = source }");
    expect(renderer.indexOf("lock.performLocked { memoryPressureSource = source }")).toBeLessThan(
      renderer.indexOf("source.resume()"),
    );
    expect(renderer).toContain("let pressureSource = memoryPressureSource");
    expect(renderer).toContain("memoryPressureSource = nil");
    expect(renderer).toContain("let event = lock.performLocked { memoryPressureSource?.data ?? [] }");
    const emptyEvidence = renderer.slice(
      renderer.indexOf("guard !sources.isEmpty else"),
      renderer.indexOf("let modelSources = sources.filter"),
    );
    expect(emptyEvidence).toContain("renderAttemptCount: renderAttemptCount");
    expect(emptyEvidence).toContain("lastFailureCode: lastFailureCode");
    expect(emptyEvidence).not.toContain("return .notRequired");
    expect(compositor).toContain('"vrmRenderAttemptCount": vrmPoseSummary.renderAttemptCount');
    expect(compositor).toContain('"vrmRenderCoalescedRequestCount": vrmPoseSummary.renderCoalescedRequestCount');
    expect(compositor).toContain('"vrmMaxRenderDurationMs": vrmPoseSummary.maxRenderDurationMs');
    expect(compositor).toContain('"vrmLastRenderFailureCode": vrmPoseSummary.lastRenderFailureCode');
  });

  it("rejects boolean and non-finite VRM pose expression weights without changing numberValue", () => {
    const weightHelper = bridge.slice(
      bridge.indexOf("static std::optional<float> expressionWeightValue("),
      bridge.indexOf("static NSDictionary *dictionaryValue(")
    );
    expect(weightHelper).toContain("if (![value isKindOfClass:NSNumber.class]) return std::nullopt;");
    expect(weightHelper).toContain(
      "if (CFGetTypeID((__bridge CFTypeRef)value) == CFBooleanGetTypeID()) return std::nullopt;"
    );
    expect(weightHelper).toContain("if (!std::isfinite(weight)) return std::nullopt;");
    expect(weightHelper).toContain("std::clamp(weight, 0.0, 1.0)");
    const parsePose = bridge.slice(
      bridge.indexOf("static bool parsePose("),
      bridge.indexOf("static mat4f rotationMatrix(")
    );
    expect(parsePose).toContain("if (const auto weight = expressionWeightValue(rawWeight))");
    expect(parsePose).toContain("pose.expressions[normalizeExpressionName((NSString *)rawName)] = *weight;");
    expect(parsePose).not.toContain("numberValue(rawWeight)");
    expect(parsePose).not.toContain("((NSNumber *)rawWeight).doubleValue");
    // Shared numberValue keeps its original semantics for schemaVersion / morphTargetBinds / isBinary callers.
    expect(bridge).toContain(
      "static NSNumber *numberValue(id value) {\n    return [value isKindOfClass:NSNumber.class] ? (NSNumber *)value : nil;\n}"
    );
    expect(bridge).not.toContain("static bool boolValue(");
    expect(bridge).toContain('numberValue(expression[@"isBinary"]).boolValue');
    expect(bridge).toContain('numberValue(group[@"isBinary"]).boolValue');
    expect(bridge).toContain('numberValue(root[@"schemaVersion"])');
  });

  it("composites the current VRM frame and reports renderer evidence", () => {
    expect(compositor).toContain('let supportedKinds: Set<String> = ["pngtuber", "vrm"');
    expect(compositor).toContain('case "vrm":');
    expect(compositor).toContain("vrmRenderer.frame(");
    expect(compositor).toContain("vrmPoseSummary.applying(vrmRenderer.evidence(for: vrmSources))");
    expect(compositor).toContain("vrmRenderer?.releaseResources()");
  });
});
