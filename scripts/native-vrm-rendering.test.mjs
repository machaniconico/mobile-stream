import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const methodBody = (source, signature) => {
  const start = source.indexOf(signature);
  expect(start, signature).toBeGreaterThan(-1);
  const open = source.indexOf("{", start + signature.length);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}" && --depth === 0) return source.slice(start, index + 1);
  }
  throw new Error(`unterminated ${signature}`);
};
const inOrder = (source, ...needles) => {
  let cursor = -1;
  for (const needle of needles) {
    const index = source.indexOf(needle, cursor + 1);
    expect(index, `${needle} after offset ${cursor}`).toBeGreaterThan(cursor);
    cursor = index;
  }
};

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

  it("gates the app-owned VRM import on explicit opt-in and hardware Canvas", () => {
    const cmake = readFileSync("android/app/src/main/cpp/CMakeLists.txt", "utf8");
    const jni = readFileSync("android/app/src/main/cpp/VrmGpuDirectJni.cpp", "utf8");
    expect(gradle).toContain('findProperty("liveCasterVrmGpuDirectEnabled")?.toString() == "true"');
    expect(gradle).toContain('"VRM_GPU_DIRECT_ENABLED", vrmGpuDirectEnabled.toString()');
    expect(gradle).toContain("-DMLC_VRM_GPU_DIRECT=");
    inOrder(cmake, "option(MLC_VRM_GPU_DIRECT", "OFF)", "if(ANDROID AND MLC_VRM_GPU_DIRECT)",
      "add_library(livecaster_vrm_gpu SHARED VrmGpuDirectJni.cpp)");
    for (const symbol of ["AHardwareBuffer_fromHardwareBuffer", "eglGetNativeClientBufferANDROID",
      "eglCreateImageKHR", "glEGLImageTargetTexture2DOES", "eglDestroyImageKHR"]) {
      expect(jni).toContain('"' + symbol + '"');
    }
    expect(renderer).toContain("hardwareCanvas && BuildConfig.VRM_GPU_DIRECT_ENABLED && Build.VERSION.SDK_INT >= 29");
    expect(compositor).toContain("adoptVrmSources(context, overlaySources, hardwareCanvas = true)");
    inOrder(methodBody(compositor, "private fun createVrmFilter("), "Bitmap.Config.HARDWARE) return null",
      "copy(Bitmap.Config.ARGB_8888", "setImage(copy)");
    inOrder(compositor, "if (!canvas.isHardwareAccelerated) return@forEach", "canvas.scale(1f, -1f",
      "drawCanvasOverlay(canvas, overlay, bitmap, contentDestination)");
  });

  it("proves each fresh imported pose before immutable publication and keeps CPU retry", () => {
    const gpu = readFileSync(
      "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidVrmGpuDirect.kt", "utf8"
    );
    expect(gpu).toContain(".sharedContext(context)");
    expect(gpu).toContain("HardwareBuffer.USAGE_GPU_COLOR_OUTPUT or HardwareBuffer.USAGE_GPU_SAMPLED_IMAGE");
    inOrder(gpu, "HardwareBuffer.create(", "VrmGpuNative.bind(", "GL.glClearColor(0f, 0f, 0f, 0f)",
      "draw(name)", "resources.close()", "Bitmap.wrapHardwareBuffer(", "ColorSpace.Named.SRGB");
    inOrder(gpu, "Texture.Usage.COLOR_ATTACHMENT or Texture.Usage.SAMPLEABLE", ".importTexture(",
      "Texture.Usage.DEPTH_ATTACHMENT", "RenderTarget.Builder()", "renderer.render(view)",
      "renderer.endFrame()", "fence.wait(Fence.Mode.FLUSH", "return prove(name).also { check(it.proven) }");
    // The worker releases each stack in reverse acquisition order.
    inOrder(gpu, "actions.addFirst(action)", "actions.removeFirst()", "VrmGpuNative.destroy(image[0])",
      "val name = texture(resources)", "engine.flushAndWait(TIMEOUT_NS)", "engine.destroyTexture(color)",
      "engine.destroyTexture(depth)", "engine.destroyRenderTarget(target)", "view.setRenderTarget(null)");
    expect(gpu.match(/GL\.glReadPixels\(/g)).toHaveLength(1);
    expect(gpu).toContain("GL.glReadPixels(0, 0, 1, 1, GL.GL_RGBA_INTEGER");
    expect(gpu).toContain("i += $PIXEL_SAMPLE_STEP");
    expect(gpu).toContain("last.y - i / size.x");
    expect(gpu).toContain("check(result[3] == 1)");
    inOrder(renderer, "policy.render(direct", "gpu?.render(", "::renderBitmap");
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
    expect(compositor).toContain('"vrm" -> createVrmFilter(node)');
    expect(compositor).toContain('CanvasOverlayItem(frame.bitmap, transform, vrmFrame = frame)');
    expect(compositor).toContain("rendererStatus = rendererEvidence.status");
    expect(compositor).toContain("rendererBackend = rendererEvidence.backend");
    expect(compositor).toContain("renderedSourceCount = rendererEvidence.renderedSourceCount");
    expect(compositor).toContain("private val vrmMetadataCache = ConcurrentHashMap");
    expect(compositor).toContain("vrmMetadataCache.clear()");
  });

  it("prepares UV-only materials and keeps render evidence tied to morphs and compatibility", () => {
    expect(renderer).toContain("AndroidVrmMtoon.assignLabels(json, descriptor.materials)");
    expect(renderer).toContain("AndroidVrmMtoon.sourceForCustomSwap(json, materialLookupNames)");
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
    expect(failedRetry).toContain("enqueueLocked(failedRequest.copy(poseJson = current.requestedPoseJson, poseRevision = revision))");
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

  it("publishes incoming VRM proof and counts the output only after a successful canvas post", () => {
    const render = methodBody(directStream, "private fun renderCompositeFrame(");
    const draw = methodBody(render, "val drawn = surface.withMediaCodecHardwareCanvas");
    expect(draw).toContain("compositionFrame.incoming.drawAndCollect(");
    expect(draw).not.toMatch(/postedVrmFrames|compositedVideoFrames/);
    expect(directStream.match(/compositedVideoFrames\s*\+=/g)).toHaveLength(1);
    inOrder(render, draw, "if (!running.get()) return false",
      "if (canvasComposition === compositionFrame.incoming) postedVrmFrames = drawn",
      "compositedVideoFrames += 1", "catch (error: Throwable)", "compositionFailures += 1");
    expect(directStream).toContain("canvasComposition?.postedResult(postedVrmFrames)");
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
    expect(bridge).toContain("index += 4 * 16");
    expect(bridge).toContain("_readback[index] > 8 && ++visibleSamples >= 16");
    for (const corner of ["rowBytes - 1", "lastRow + 3", "lastRow + rowBytes - 1"]) {
      expect(bridge).toContain(`_readback[${corner}] < 32`);
    }
    expect(bridge).toContain("visibleAlphaSamples = static_cast<NSInteger>(visibleSamples)");
    expect(bridge).toContain("transparentCorners = transparentCorner");
    for (const field of ["visibleAlphaSamples", "transparentCorners"]) {
      expect(bridgeHeader).toContain(`${field};`);
      expect(bridge).toContain(`_${field} = ${field};`);
      expect(renderer).toContain(`${field} = result.${field}`);
    }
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
    expect(clearModelBlock).toContain("sourceState?.frame = nil");
    expect(clearModelBlock).toContain("sourceState?.renderedPoseJSON = nil");
    expect(clearModelBlock).toContain("sourceState?.modelLoaded = false");
    expect(clearModelBlock).toContain("sourceState?.appliedBoneCount = 0");
    expect(clearModelBlock).toContain("sourceState?.appliedExpressionCount = 0");
    const beforeClearModel = recordFailure.slice(0, recordFailure.indexOf("if clearModelState {"));
    expect(beforeClearModel).not.toContain("sourceState?.frame = nil");
    expect(beforeClearModel).not.toContain("sourceState?.modelLoaded = false");
    expect(beforeClearModel).not.toContain("sourceState?.appliedBoneCount = 0");
    expect(beforeClearModel).not.toContain("sourceState?.appliedExpressionCount = 0");
    expect(beforeClearModel).toContain("sourceState?.renderedPoseJSON = nil");
    for (const clearing of [
      "sourceState?.frame = nil",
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
      renderer.indexOf("func evidence(for sources: [BroadcastVrmSourceReference], drawn: BroadcastVrmFrame?)"),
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
    expect(bridge).toContain("prepared.gltf = mtoon::sourceForCustomSwap(root, prepared.materialLookupNames)");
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
    expect(renderer).toContain("(!failed && (poseChanged || sourceState?.frame == nil || staleFrame))");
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

  it("keeps direct Metal opt-in and preserves bounded leases on per-pose CPU retry", () => {
    expect(project).not.toContain("VRM_GPU_DIRECT");
    expect(renderer).toMatch(/#if VRM_GPU_DIRECT\s+static let gpuDirectEnabled = true\s+#else\s+static let gpuDirectEnabled = false/);
    expect(renderer).toContain("Self.gpuDirectEnabled && lock.performLocked { !gpuDisabled }");
    expect(renderer).toMatch(/gpuDisabled = true\s+memoryPressureSuspended = true[\s\S]*?bridge\?\.releaseResources/);
    expect(bridge).toContain("std::array<Slot, 3>");
    expect(bridge).toContain("kCVPixelBufferPoolAllocationThresholdKey: @(slots.size())");
    for (const key of ["kCVPixelBufferMetalCompatibilityKey", "kCVPixelBufferIOSurfacePropertiesKey", "kCVPixelFormatType_32BGRA"]) {
      expect(bridge).toContain(key);
    }
    expect(bridge).toContain("SwapChain::CONFIG_APPLE_CVPIXELBUFFER | SwapChain::CONFIG_TRANSPARENT");
    expect(bridge).toContain("if (slot.storage.use_count() != 1) continue;");
    expect(bridge).toMatch(/slot.storage->valid = false;[\s\S]*?engine.destroy\(slot.chain\)/);
    expect(bridge).toContain("CVPixelBufferRelease(buffer)");
    expect(bridge).toContain("beginFrameWithRetry(engine, renderer, slot.chain)");
    expect(bridge).toContain("beginFrameWithRetry(*_engine, *_renderer, _swapChain)");
    expect(bridge).toContain("timedOut = !engine.flushAndWait(250'000'000);");
    expect(bridge).toMatch(/CFRelease\(view\);\s+CVMetalTextureCacheFlush\(cache, 0\);/);
  });

  it("reports the registered ReplayKit backend even with Metal avatar draws", () => {
    expect(compositor).toContain('private static let runtimeCompositorBackend = "ios-replaykit-coregraphics"');
    expect(compositor).toMatch(/runtimeCompositorBackend: runtimeCompositedFrameCount > 0 \|\| !overlayNodes.isEmpty\s+\? Self.runtimeCompositorBackend\s+: "none"/);
    expect(compositor).not.toContain("ios-replaykit-metal-coregraphics");
  });

  it("matches the CPU alpha stride, exact boundaries, and all four corners", () => {
    const kernel = bridge.slice(bridge.indexOf("kernel void alphaProof"), bridge.indexOf(')metal"'));
    expect(kernel).toContain("i = lane * 16; i < w * h; i += 256 * 16");
    expect(kernel).toContain("round(image.read(uint2(i % w, i / w)).a * 255.0f)");
    expect(kernel).toContain("visible += (alpha > 8)");
    expect(kernel).toContain("lane < 4");
    expect(kernel).toContain("(lane & 1) ? w - 1 : 0, (lane & 2) ? h - 1 : 0");
    expect(kernel).toContain("round(image.read(corner).a * 255.0f) < 32");
    expect(bridge).toMatch(/\*proof = \{\};[\s\S]*?waitUntilCompleted[\s\S]*?MTLCommandBufferStatusCompleted &&\s+proof->visible >= 16 && proof->clearCorners == 4/);
    const alpha = new Uint8Array(512 * 768);
    const corners = [0, 511, alpha.length - 512, alpha.length - 1];
    function check(expected) {
      let count = 0;
      for (let lane = 0; lane < 256; lane++) {
        for (let i = lane * 16; i < alpha.length; i += 256 * 16) count += Number(alpha[i] > 8);
      }
      expect(count >= 16 && corners.every(i => alpha[i] < 32)).toBe(expected);
    }
    for (let i = 1; i <= 15; i++) alpha[i * 16] = 9;
    alpha[17] = 255;
    alpha[alpha.length - 16] = 8;
    check(false);
    alpha[alpha.length - 16] = 9;
    check(true);
    for (const corner of corners) {
      alpha[corner] = 32;
      check(false);
      alpha[corner] = 31;
      check(true);
    }
  });

  it("finishes the ordered Metal pass before resuming CPU draws and rejects failed output", () => {
    const gpu = readFileSync("ios/MobileLiveCasterBroadcastUpload/BroadcastVrmGpuCompositor.swift", "utf8");
    expect(project).toContain("BroadcastVrmGpuCompositor.swift in Sources");
    for (const contract of ["loadAction = .load", "storeAction = .store", "sourceRGBBlendFactor = .one",
      "destinationRGBBlendFactor = .oneMinusSourceAlpha", "avatar.sample(linearClamp, v.uv) * opacity",
      "withExtendedLifetime((avatar, source, output, destination))"]) expect(gpu).toContain(contract);
    expect(gpu).toMatch(/command.commit\(\)\s+command.waitUntilCompleted\(\)\s+return command.status == .completed/);
    expect(compositor).toMatch(/while index < overlayNodes.count[\s\S]*?withOverlayContext[\s\S]*?pending = [\s\S]*?withExtendedLifetime\(frame[\s\S]*?gpuCompositor.draw[\s\S]*?vrmRenderer.disableGpuDirect\(\)[\s\S]*?return false[\s\S]*?drawnVrm = frame/);
    expect(compositor).toMatch(/!drawOverlays[\s\S]*?runtimeCompositionFailureCount \+= 1\s+return sampleBuffer[\s\S]*?runtimeCompositedFrameCount \+= 1/);
  });

  it("composites the current VRM frame and reports renderer evidence", () => {
    expect(compositor).toContain('let supportedKinds: Set<String> = ["pngtuber", "vrm"');
    expect(compositor).toContain('case "vrm":');
    expect(compositor).toContain("vrmRenderer.frame(");
    expect(compositor).toContain("vrmPoseSummary.applying(vrmRenderer.evidence(for: vrmSources, drawn: composedVrm))");
    expect(compositor).toContain("vrmRenderer?.releaseResources()");
    expect(compositor).toContain("skippedCount: skippedCount + skippedVrmOverlays");
    expect(compositor).toContain("appliedCount: overlayNodes.count - skippedVrmOverlays");
    expect(compositor).toMatch(/composedVrm = nil[\s\S]*?guard let composedSampleBuffer[\s\S]*?composedVrm = drawnVrm/);
    expect(compositor).toMatch(/let image = frame\.image[\s\S]*?UIImage\(cgImage: image\).draw[\s\S]*?drawnVrm = frame/);
    expect(compositor).toContain("pinnedOutgoingVrm ?? vrmRenderer.frame(");
    expect(compositor).toMatch(/guard outgoing.pinOutgoingVrm\(\) else [\s\S]*?downgradeActiveFadeToCut/);
    expect(compositor).toMatch(/transitionFrame.progress <= 0[\s\S]*?discardVrmEvidence/);
  });
});

describe("native Android VRM custom MToon shader swap", () => {
  const renderer = readFileSync(
    "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidVrmRenderer.kt",
    "utf8"
  );
  const mtoon = readFileSync(
    "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidVrmMtoon.kt",
    "utf8"
  );
  const mtoonTest = readFileSync(
    "android/app/src/test/java/com/mobilelivecaster/streaming/AndroidVrmMtoonTest.kt",
    "utf8"
  );
  const fixture = JSON.parse(readFileSync("android/app/src/test/resources/vrm/mtoon-custom-swap.json", "utf8"));
  const outlineFixture = JSON.parse(readFileSync("android/app/src/test/resources/vrm/mtoon-outline.json", "utf8"));
  const outline = readFileSync(
    "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidVrmMtoonOutline.kt",
    "utf8"
  );
  const functionBody = (source, signature) => {
    const start = source.indexOf(signature);
    expect(start, signature).toBeGreaterThan(-1);
    const next = source.indexOf("\n    private fun ", start + signature.length);
    return source.slice(start, next === -1 ? undefined : next);
  };
  const inOrder = (source, ...needles) => {
    let cursor = -1;
    for (const needle of needles) {
      const index = source.indexOf(needle, cursor + 1);
      expect(index, `${needle} after offset ${cursor}`).toBeGreaterThan(cursor);
      cursor = index;
    }
  };

  it("loads the verified custom MToon payloads from APK assets", () => {
    for (const variant of ["opaque", "masked", "fade", "outline_opaque", "outline_masked", "outline_fade"]) {
      expect(mtoon).toContain(`"materials/vrm_mtoon_${variant}.filamat"`);
      expect(existsSync(`android/app/src/main/assets/materials/vrm_mtoon_${variant}.filamat`)).toBe(true);
    }
    const loader = functionBody(renderer, "private fun customMaterial(");
    expect(loader).toContain("customMaterials.getOrPut(variant)");
    expect(loader).toContain("context.assets.open(variant.asset)");
    expect(loader).toContain("Material.Builder().payload(payload, bytes.size).build(engine)");
    expect(renderer).toContain(".format(Texture.InternalFormat.RGBA8)");
  });

  it("stages instances, textures and uniforms before committing with setMaterialInstanceAt", () => {
    const load = functionBody(renderer, "private fun loadPreparedModel(");
    inOrder(
      load,
      "resourceLoader.loadResources(model)",
      "stageCustomMtoon(context, plan, model, outline, swap, attempt)",
      "VrmMaterialRuntime(",
      "commitCustomMtoon(swap, attempt)",
      "rollbackCustomMtoon(swap)",
      "model.releaseSourceData()",
      "scene.addEntities(model.renderableEntities)",
      "materialRuntime = runtime"
    );
    const stage = functionBody(renderer, "private fun stageCustomMtoon(");
    expect(stage).not.toContain("setMaterialInstanceAt");
    inOrder(
      stage,
      "manager.getMaterialInstanceAt(renderable, primitive).name",
      "AndroidVrmMtoonSwap.matchLivePrimitives(live, plan)",
      "validateOutlinePairs(model, it, plan, live, swap)",
      "stageCustomTextures(plan, materials.values, swap, attempt)",
      ".createInstance(material.label)",
      "bindCustomMaterial(surface, material.uniforms, MtoonTextureSlot.surface",
      "surface.setDoubleSided(material.doubleSided)",
      "Material.CullingMode.NONE else Material.CullingMode.BACK",
      "bindCustomMaterial(instance, material.uniforms + shell.uniforms(), MtoonTextureSlot.outline",
      "instance.setCullingMode(Material.CullingMode.FRONT)",
      "addBindings(outlineMatches, swap.outlineInstances)"
    );
    const bind = functionBody(renderer, "private fun bindCustomMaterial(");
    inOrder(bind, "MaterialInstance.FloatElement.MAT3, values, 0, 1",
      "instance.setParameter(slot.parameter, white, TextureSampler())", "instance::setMaskThreshold");
    const textures = functionBody(renderer, "private fun stageCustomTextures(");
    inOrder(
      textures,
      "inJustDecodeBounds = true",
      "AndroidVrmMtoonSwap.textureBudgetSupported(budget)",
      "inPreferredConfig = Bitmap.Config.ARGB_8888",
      "inScaled = false",
      "inPremultiplied = false",
      "bitmap.copyPixelsToBuffer(pixels)",
      "Texture.InternalFormat.SRGB8_A8 else Texture.InternalFormat.RGBA8",
      "Texture.Usage.GEN_MIPMAPPABLE",
      "texture.setImage(engine, 0, Texture.PixelBufferDescriptor(pixels, Texture.Format.RGBA, Texture.Type.UBYTE))",
      "texture.generateMipmaps(engine)"
    );
    inOrder(
      textures,
      "val maxTextureSize = Texture.getMaxTextureSize(engine, Texture.Sampler.SAMPLER_2D)",
      "inJustDecodeBounds = true",
      "AndroidVrmMtoonSwap.textureDimensionsSupported(bounds.outWidth, bounds.outHeight, maxTextureSize)",
      "AndroidVrmMtoonSwap.textureBudgetSupported(budget)",
      "inPreferredConfig = Bitmap.Config.ARGB_8888"
    );
    expect(mtoon).toContain("const val MAX_TEXTURE_DIMENSION = 65_535");
    expect(mtoonTest).toContain("rejects custom texture dimensions beyond the device and 16-bit limits");
    const commit = functionBody(renderer, "private fun commitCustomMtoon(");
    inOrder(commit,
      "manager.setMaterialInstanceAt(binding.renderable, binding.primitive, binding.replacement)",
      "manager.setGlobalBlendOrderEnabledAt(primitive.renderable, primitive.primitive, false)",
      "manager.setBlendOrderAt(primitive.renderable, primitive.primitive, order)",
      "manager.setCulling(it, false)",
      "actual.nativeObject == binding.replacement.nativeObject");
    inOrder(functionBody(renderer, "private fun validateOutlinePairs("), "swap.blendOrder += source to 1",
      "swap.blendOrder += shell to 0");
  });

  it("restores original bindings before freeing custom resources on rollback", () => {
    const rollback = functionBody(renderer, "private fun rollbackCustomMtoon(");
    inOrder(
      rollback,
      "renderableManager.setMaterialInstanceAt(binding.renderable, binding.primitive, binding.original)",
      "val restored = renderableManager.getMaterialInstanceAt(binding.renderable, binding.primitive)",
      "restored === binding.original || restored.nativeObject == binding.original.nativeObject",
      "destroyCustomResources(swap)"
    );
    expect(rollback).toContain("AndroidVrmMtoonSwap.rollback(");
    expect(rollback).not.toContain("runCatching");
    const destroy = functionBody(renderer, "private fun destroyCustomResources(");
    inOrder(destroy, "engine::destroyMaterialInstance", "engine::destroyTexture");
    const load = functionBody(renderer, "private fun loadPreparedModel(");
    expect(load).toContain("if (rollbackCustomMtoon(swap)) nextSwap = null");
    expect(load.match(/nextSwap = null/g)).toHaveLength(1);
    expect(load).toContain("customSwap = nextSwap");
    expect(mtoonTest).toContain("rollback keeps custom resources alive until asset teardown when a restore fails");
    expect(load).toContain("originals.map { FilamentVrmMaterialWriter(it) }");
  });

  it("tears down models before custom materials and the engine", () => {
    inOrder(
      functionBody(renderer, "private fun destroyModel()"),
      "materialRuntime = null",
      "scene.removeEntities(currentAsset.renderableEntities)",
      "assetLoader.destroyAsset(currentAsset)",
      "customSwap?.let(::destroyCustomResources)"
    );
    const failedLoad = functionBody(renderer, "private fun loadPreparedModel(");
    inOrder(
      failedLoad,
      "materialRuntime = null",
      "scene.removeEntities(failed.renderableEntities)",
      "assetLoader.destroyAsset(failed)",
      "nextSwap?.let(::destroyCustomResources)"
    );
    inOrder(outline, "return load(attempt)", "attempt.discard()", "return load(null)");
    expect(functionBody(renderer, "private fun loadModel(")).toContain("plan.surfaceOnly()");
    for (const fault of outlineFixture.faults) {
      expect(renderer).toContain(`attempt?.at("${fault.split(":")[0]}"`);
    }
    inOrder(functionBody(renderer, "fun destroy() {"), "destroyModel()", "destroyCustomMaterials()", "engine.destroy()");
    inOrder(
      functionBody(renderer, "private fun destroyCustomMaterials("),
      "engine::destroyMaterial",
      "customWhiteTexture?.let(engine::destroyTexture)"
    );
  });

  it("keeps appliedExpressionCount morph-only and custom writers explicit", () => {
    const applyPose = functionBody(renderer, "private fun applyPose(");
    expect(applyPose).toMatch(/if \(applied\) \{\s+appliedExpressionCount \+= 1/);
    expect(applyPose.match(/appliedExpressionCount \+= 1/g)).toHaveLength(1);
    expect(renderer).not.toContain("activeExpressionCount");
    expect(renderer).toContain("RenderOutcome(bitmap, proof, applied.first, applied.second, !descriptor.requiresMtoonFallback)");
    expect(renderer).toContain("FilamentVrmMaterialWriter(it, VrmWriterMode.CUSTOM_MTOON)");
    expect(mtoon).toContain("internal enum class VrmWriterMode { UBERSHADER, CUSTOM_MTOON }");
    expect(mtoon).toContain("fun customMatrix(): FloatArray");
    expect(mtoonTest).toContain("drives mixed uber and custom writers from the shared runtime vectors");
  });

  it("routes legacy materials through the existing staging path with pre-filter UV binds", () => {
    const planner = functionBody(mtoon, "fun plan(");
    expect(planner).toContain("planLegacyMaterial(root, index, material, row");
    const legacy = functionBody(mtoon, "private fun planLegacyMaterial(");
    inOrder(legacy, "checkNormalUv(main, UvScope.MAIN, uvBinds)", "resolveTexture(", "checkGeometry(", "MtoonCustomMaterial(");
    expect(mtoon).toContain("descriptor.legacyUvExpressions ?: descriptor.vrm1UvExpressions");
    expect(renderer).toContain("AndroidVrmMtoonSwap.plan(");

    const legacyCases = fixture.cases.filter((row) => row.gltf.extensions.VRM && !row.gltf.extensions.VRMC_vrm);
    const outcomes = legacyCases.flatMap((row) => Object.values(row.expected.materials));
    for (const reason of [
      "cull-mode", "shading-grade-texture", "light-color-attenuation", "occlusion-texture", "outline-mode",
      "uv-animation", "blend-zwrite", "render-queue", "texture-transform", "extra-uv-set",
    ]) {
      expect(outcomes.some((row) => row.reason === reason), reason).toBe(true);
    }
    expect([...new Set(outcomes.filter((row) => row.eligible).map((row) => row.variant))].sort()).toEqual(
      ["fade", "masked", "opaque"]
    );
    const legacyRuntime = fixture.runtimeCases.filter((row) => row.gltf.extensions.VRM);
    const mixedWriters = legacyRuntime.filter((row) => row.instances.some((instance) => !instance.mode));
    expect(mixedWriters).toHaveLength(2);
    for (const row of mixedWriters) {
      expect(row.instances.map((instance) => instance.mode ?? "uber")).toEqual(["custom", "uber"]);
      expect(row.frames.some((frame) => frame.active > 0 && !Object.keys(frame.writes).length)).toBe(true);
    }

    const sharedEmission = legacyRuntime.find((row) => row.name.includes("bare identity emission"));
    expect(sharedEmission.gltf.extensions.VRM.materialProperties[0]).toMatchObject({
      vectorProperties: { _MainTex: [0, 0, 2, 2], _EmissionMap: [0, 0, 1, 1] },
      textureProperties: { _MainTex: 0, _EmissionMap: 2 }
    });
    for (const frame of sharedEmission.frames.filter((frame) => frame.writes.raw)) {
      const [[base, ...baseMatrix], [emission, ...emissionMatrix]] = frame.writes.raw;
      expect([base, emission]).toEqual(["baseColorUvMatrix", "emissiveUvMatrix"]);
      expect(emissionMatrix).toEqual(baseMatrix);
      expect(frame.writes.gltf.map(([parameter]) => parameter)).toEqual(["baseColorUvMatrix"]);
    }
  });

  it("stages normalScale and a linear normalMap for core and legacy normal maps", () => {
    expect(mtoon).toContain('NORMAL("normalMap", false)');
    expect(mtoon).not.toContain('reject("normal-texture")');
    expect(mtoon).toContain('"normalScale" to floats(listOf(normalScale))');
    const modern = functionBody(mtoon, "private fun planMaterial(");
    inOrder(
      modern,
      'MtoonTextureSlot.NORMAL to textureInfo(material, "normalTexture")',
      '!transform.matches(main)) reject("texture-transform")',
      "checkNormalUv(main, UvScope.ALL, uvBinds)",
      "infos[MtoonTextureSlot.NORMAL] != null)",
      'infos[MtoonTextureSlot.NORMAL]?.let { scalar(it, "scale", 1.0) } ?: 0.0'
    );
    const legacy = functionBody(mtoon, "private fun planLegacyMaterial(");
    inOrder(
      legacy,
      'val gltfNormal = textureInfo(material, "normalTexture")',
      'MtoonTextureSlot.NORMAL to selected("_BumpMap", gltfNormal)',
      "checkTextureInfo(it, transformable = false)",
      "checkNormalUv(main, UvScope.MAIN, uvBinds)",
      "listOfNotNull(gltfBase, gltfEmission, gltfNormal)",
      'scalar(floats, "_BumpScale", 1.0) else coreNormalScale ?: 0.0'
    );
    const stage = functionBody(renderer, "private fun bindCustomMaterial(");
    inOrder(
      stage,
      "for ((name, values) in uniforms)",
      "1 -> if (instance.material.hasParameter(name)) instance.setParameter(name, values[0])",
      "for (slot in slots)",
      "instance.setParameter(slot.parameter, white, TextureSampler())",
      "textures.getValue(binding.key)"
    );
    expect(functionBody(renderer, "private fun stageCustomTextures(")).toContain(
      "if (key.srgb) Texture.InternalFormat.SRGB8_A8 else Texture.InternalFormat.RGBA8"
    );

    const rows = fixture.cases.flatMap((vector) => Object.values(vector.expected.materials)).filter((row) => row.eligible);
    expect(rows.every((row) => row.uniforms.normalScale?.length === 1)).toBe(true);
    const normal = rows.filter((row) => row.textures.normalMap);
    expect(normal.length).toBeGreaterThan(0);
    expect(normal.every((row) => row.textures.normalMap.srgb === false)).toBe(true);
    expect(rows.filter((row) => !row.textures.normalMap).every((row) => row.uniforms.normalScale[0] === 0)).toBe(true);
    const scales = new Set(normal.map((row) => row.uniforms.normalScale[0]));
    for (const scale of [1, 0.5, 0, -2.5, 3.4028234663852886e38, 0.25, -1, 2]) expect(scales, String(scale)).toContain(scale);
    const dual = fixture.cases.filter((vector) =>
      vector.expected.textureRequests?.some(([image, srgb]) => srgb && vector.expected.textureRequests.some(
        ([other, linear]) => other === image && !linear
      ))
    );
    expect(dual.length).toBeGreaterThanOrEqual(2);
    for (const version of ["VRMC_vrm", "VRM"]) {
      const cases = fixture.cases.filter((vector) => vector.name.includes("normal maps") && vector.gltf.extensions[version]);
      expect(cases, version).toHaveLength(1);
      const reasons = Object.values(cases[0].expected.materials).map((row) => row.reason).filter(Boolean);
      for (const reason of ["malformed-material", "invalid-texture", "tex-coord", "texture-transform"]) {
        expect(reasons, `${version} ${reason}`).toContain(reason);
      }
    }
  });

  it("samples Main UV across the shared slots and guards composed normal UV scales", () => {
    const shader = readFileSync("materials/vrm_mtoon.glsl", "utf8");
    expect(shader).toContain("materialParams.baseColorUvMatrix * vec3(uv, 1.0)");
    for (const sampler of ["baseColorMap", "shadeMultiplyMap", "shadingShiftMap", "rimMultiplyMap", "normalMap"]) {
      expect(shader).toContain(`texture(materialParams_${sampler}, baseUv)`);
    }
    expect(shader).toContain("texture(materialParams_emissiveMap, emissiveUv)");
    expect(shader).toContain("texture(materialParams_matcapMap, matcapUv)");
    const normal = shader.slice(shader.indexOf("mtoonTangentNormal()"), shader.indexOf("evaluateMToon()"));
    inOrder(
      normal,
      "materialParams.baseColorUvMatrix[0][0] <= 0.0",
      "materialParams.baseColorUvMatrix[1][1] <= 0.0",
      "return vec3(0.0, 0.0, 1.0)",
      "texture(materialParams_normalMap, baseUv)"
    );
    const composed = fixture.runtimeCases.find((row) => row.name.includes("composed normal guard"));
    expect(composed.frames.some((frame) => frame.writes["custom-0"]?.[0]?.[1] < 0)).toBe(true);
  });

  it("ships a platform-neutral shared fixture covering every fallback rule", () => {
    expect(Array.isArray(fixture.schema)).toBe(true);
    expect(fixture.uvParity.expected).toEqual([-0.95, 0.275]);
    const reasons = new Set(
      fixture.cases.flatMap((vector) => Object.values(vector.expected.materials).map((row) => row.reason)).filter(Boolean)
    );
    for (const reason of [
      "vrm-spec-version", "material-variants", "lights-punctual", "not-mtoon", "mtoon-spec-version", "alpha-mode",
      "occlusion-texture", "metallic-roughness-texture", "material-extension", "outline-mode",
      "uv-animation", "blend-zwrite", "render-queue", "malformed-material", "tex-coord", "texture-extension",
      "texture-transform", "invalid-texture", "invalid-sampler", "invalid-image", "image-uri",
      "image-data-uri", "image-mime", "image-signature", "buffer-bounds", "primitive-mode", "missing-attribute",
      "invalid-attribute", "extra-uv-set", "unreferenced"
    ]) {
      expect(reasons, reason).toContain(reason);
    }
    expect(reasons.has("normal-texture")).toBe(false);
    expect(fixture.runtimeCases.flatMap((row) => Object.values(row.eligibility))).not.toContain("normal-texture");
    const variants = new Set(
      fixture.cases.flatMap((vector) => Object.values(vector.expected.materials).map((row) => row.variant)).filter(Boolean)
    );
    expect([...variants].sort()).toEqual(["fade", "masked", "opaque"]);
    expect(fixture.cases.some((vector) => vector.live && vector.expected.commit)).toBe(true);
    expect(fixture.glbCases.some((row) => row.binChunkLength === 4294967292 && row.bin === null)).toBe(true);
    expect(fixture.runtimeCases[0].instances.map((row) => row.mode ?? "uber")).toEqual(["custom", "uber"]);
  });
});

describe("native iOS VRM custom MToon shader swap", () => {
  const bridge = readFileSync("ios/MobileLiveCasterBroadcastUpload/BroadcastVrmRendererBridge.mm", "utf8");
  const mtoonHeader = readFileSync("ios/MobileLiveCasterBroadcastUpload/BroadcastVrmMtoon.h", "utf8");
  const project = readFileSync("ios/MobileLiveCaster.xcodeproj/project.pbxproj", "utf8");
  it("bundles and lazily loads the verified custom MToon payloads from the extension", () => {
    for (const variant of ["opaque", "masked", "fade", "outline_opaque", "outline_masked", "outline_fade"]) {
      expect(existsSync(`ios/MobileLiveCasterBroadcastUpload/Materials/vrm_mtoon_${variant}.filamat`)).toBe(true);
      expect(project).toContain(`/* vrm_mtoon_${variant}.filamat in Resources */ = {isa = PBXBuildFile;`);
      expect(project).toContain(`path = Materials/vrm_mtoon_${variant}.filamat;`);
    }
    const loader = methodBody(bridge, "filament::Material *customMaterial(mtoon::Variant variant, bool outline)");
    inOrder(
      loader,
      "if (cached) return cached;",
      '@"vrm_mtoon_%s%s",',
      'outline ? "outline_" : "", mtoon::variantNames[index]',
      "[NSBundle bundleForClass:BroadcastVrmRendererBridge.class] URLForResource:name",
      'withExtension:@"filamat"',
      "filament::Material::Builder().package(payload.bytes, payload.length).build(*_engine)"
    );
    const white = methodBody(bridge, "filament::Texture *whiteTexture()");
    inOrder(white, ".width(1)", ".height(1)", ".format(filament::Texture::InternalFormat::RGBA8)", "{255, 255, 255, 255}");
  });

  it("stages instances, textures and uniforms before setMaterialInstanceAt and scene insertion", () => {
    const load = methodBody(bridge, "bool loadPreparedAsset(");
    inOrder(
      load,
      "_resourceLoader->loadResources(nextAsset)",
      "nextSwap = stageCustomMtoon(plan, nextAsset, augmentation, fault);",
      "std::make_unique<FilamentVrmMaterialWriter>(originals[i])",
      "entry.second, mtoon::WriterMode::CustomMtoon",
      "std::make_unique<mtoon::Runtime>(",
      "commitCustomMtoon(*nextSwap, fault);",
      "if (rollbackCustomMtoon(*nextSwap)) nextSwap.reset();",
      "_scene->addEntities(nextAsset->getRenderableEntities(), nextAsset->getRenderableEntityCount());",
      "nextAsset->releaseSourceData();",
      "_materialRuntime = std::move(nextRuntime);",
      "_customSwap = std::move(nextSwap);",
      "cleanup.publish();"
    );
    expect(load).not.toContain("setMaterialInstanceAt");
    const stage = methodBody(bridge, "std::unique_ptr<CustomMtoonSwap> stageCustomMtoon(");
    expect(stage).not.toContain("setMaterialInstanceAt");
    inOrder(
      stage,
      "manager.getInstance(entity)",
      "manager.getPrimitiveCount(instance)",
      "manager.getMorphTargetCount(instance)",
      "material.outlineLabel != shell->getName()",
      "manager.getMaterialInstanceAt(instance, primitive)",
      "original->getName()",
      "matchedNodes.size() != augmentation->nodeMeshes.size()",
      "mtoon::matchLivePrimitives(live, plan)",
      "validateCustomAttributes(",
      "stageCustomTextures(plan, materials, *swap, fault)",
      "whiteTexture()",
      "shader->createInstance(label.c_str())",
      "stageCustomUniforms(*instance, material, outline)",
      "instance->setParameter(name, white, filament::TextureSampler{})",
      "filamentSampler(binding->sampler)",
      "instance->setDoubleSided(!outline && material.doubleSided)",
      "Culling::FRONT",
      "manager.getMaterialInstanceAt(primitive.renderable, primitive.primitive)",
      "return discardCustomSwap(*swap);"
    );
    const textures = methodBody(bridge, "std::map<mtoon::TextureKey, filament::Texture *> stageCustomTextures(");
    inOrder(
      textures,
      "mtoon::SwapPlan::textureRequests(materials)",
      "imageBounds(plan.images.at(entry.first.image)",
      "mtoon::mipLevels(request.width, request.height)",
      "mtoon::textureBytes(request.width, request.height, request.levels)",
      "mtoon::fitsByteBudget(budget, bytes, mtoon::textureBudgetBytes)",
      "decodeStraightRgba(",
      "filament::Texture::InternalFormat::SRGB8_A8",
      "filament::Texture::InternalFormat::RGBA8",
      "filament::Texture::Usage::GEN_MIPMAPPABLE",
      "texture->setImage(*_engine, 0, PixelBufferDescriptor(",
      "texture->generateMipmaps(*_engine)"
    );
    const bounds = methodBody(bridge, "static bool imageBounds(");
    expect(bounds).toContain("CGImageSourceCopyPropertiesAtIndex(");
    expect(bounds).toContain("kCGImageSourceShouldCache: @NO");
    expect(bounds).not.toContain("CGImageSourceCreateImageAtIndex");
    const decode = methodBody(bridge, "static bool decodeStraightRgba(");
    inOrder(decode, "alpha == kCGImageAlphaLast", "CGDataProviderCopyData(", "kCGImageAlphaPremultipliedLast", "/ a)");
    const commit = methodBody(bridge, "void commitCustomMtoon(");
    inOrder(
      commit,
      "manager.setMaterialInstanceAt(binding.renderable, binding.primitive, binding.replacement)",
      "manager.setCulling(binding.renderable, false)",
      "manager.setGlobalBlendOrderEnabledAt(binding.renderable, binding.primitive, false)",
      "manager.setBlendOrderAt(binding.renderable, binding.primitive, binding.outline ? 0 : 1)",
      "manager.getMaterialInstanceAt(binding.renderable, binding.primitive) != binding.replacement"
    );
  });

  it("restores original bindings before freeing custom resources on rollback", () => {
    const rollback = methodBody(bridge, "bool rollbackCustomMtoon(");
    inOrder(
      rollback,
      "mtoon::rollbackCustomBindings(swap.bindings,",
      "if (!binding.renderable.isValid() || !binding.original) return false;",
      "renderableManager.setMaterialInstanceAt(binding.renderable, binding.primitive, binding.original)",
      "renderableManager.getMaterialInstanceAt(binding.renderable, binding.primitive) == binding.original",
      "destroyCustomResources(swap)"
    );
    expect(rollback).not.toContain("catch (...)");
    const helper = methodBody(mtoonHeader, "inline bool rollbackCustomBindings(");
    inOrder(helper, "if (!restore(*binding)) restored = false;", "restored = false;", "if (restored) release();");
    const load = methodBody(bridge, "bool loadPreparedAsset(");
    expect(load.match(/nextSwap\.reset\(\);/g)).toHaveLength(1);
    inOrder(load, "mtoon::CandidateCleanup cleanup(", "nextRuntime.reset()", "removeAssetFromScene(nextAsset)",
      "_assetLoader->destroyAsset(nextAsset)", "destroyCustomResources(*nextSwap)");
    const fallback = methodBody(bridge, "bool loadModel(NSURL *modelURL, NSString **errorMessage)");
    inOrder(fallback, "mtoon::planCustomSwap", "mtoon::loadWithOutlineFallback", "mtoon::augmentOutline",
      "mtoon::replaceGlbJson", "&augmentation", "plan.eligible.erase(it)", "prepared.data, plan, nullptr");
    inOrder(
      methodBody(bridge, "void destroyCustomResources("),
      "_engine->destroy(entry.second)",
      "_engine->destroy(texture)"
    );
    expect(methodBody(bridge, "std::unique_ptr<CustomMtoonSwap> discardCustomSwap(")).toContain(
      "destroyCustomResources(swap)"
    );
  });

  it("tears down models before custom materials and the engine", () => {
    inOrder(
      methodBody(bridge, "void destroyModel()"),
      "_materialRuntime.reset();",
      "removeAssetFromScene(_asset);",
      "_assetLoader->destroyAsset(_asset);",
      "destroyCustomResources(*_customSwap)"
    );
    inOrder(
      methodBody(bridge, "~FilamentSession()"),
      "destroyModel();",
      "destroyCustomMaterials();",
      "Engine::destroy(&_engine);"
    );
    inOrder(
      methodBody(bridge, "void destroyCustomMaterials()"),
      "_engine->destroy(material)",
      "_engine->destroy(_customWhiteTexture)"
    );
  });

  it("stages normalScale and a linear normalMap for core and legacy normal maps", () => {
    inOrder(
      mtoonHeader,
      "enum class TextureSlot { BaseColor, ShadeMultiply, ShadingShift, Emissive, RimMultiply, Matcap, Normal, OutlineWidth };",
      '"matcapMap", "normalMap"',
      "return slot != TextureSlot::ShadingShift && slot != TextureSlot::Normal && slot != TextureSlot::OutlineWidth;"
    );
    expect(mtoonHeader).not.toContain('reject("normal-texture")');
    expect(mtoonHeader).toContain('{"normalScale", floats({normalScale})}');
    const modern = methodBody(mtoonHeader, "inline CustomMaterial planMaterial(");
    inOrder(
      modern,
      'textureInfo(material, @"normalTexture")',
      '!transforms[i].matches(main)) reject("texture-transform")',
      "checkNormalUv(main, UvScope::All, uvBinds)",
      "info(TextureSlot::Normal));",
      'const double normalScale = normal ? scalar(normal, @"scale", 1.0) : 0.0;'
    );
    const legacy = methodBody(mtoonHeader, "inline CustomMaterial planLegacyMaterial(");
    inOrder(
      legacy,
      'NSDictionary *gltfNormal = textureInfo(material, @"normalTexture");',
      'selected(@"_BumpMap", gltfNormal)',
      "if (gltfNormal) checkTextureInfo(gltfNormal, false);",
      "checkNormalUv(main, UvScope::Main, uvBinds)",
      "pinsUv0(gltfBase) || pinsUv0(gltfEmission) || pinsUv0(gltfNormal)",
      'textures[@"_BumpMap"] ? scalar(floats, @"_BumpScale", 1.0) : coreNormalScale.value_or(0.0)'
    );
    const uniforms = methodBody(bridge, "void stageCustomUniforms(");
    inOrder(uniforms, "material.uniforms", "shader->hasParameter(parameter)",
      "case 1: instance.setParameter(parameter, values[0])", "instance.setMaskThreshold(*material.maskThreshold)");
    const stage = methodBody(bridge, "std::unique_ptr<CustomMtoonSwap> stageCustomMtoon(");
    inOrder(stage, "shader->hasParameter(name)", "instance->setParameter(name, white, filament::TextureSampler{})",
      "textures.at(binding->key())", "mtoon::surfaceTextureSlotParameters.size()",
      "mtoon::outlineTextureSlotParameters[0]");
    const textures = methodBody(bridge, "std::map<mtoon::TextureKey, filament::Texture *> stageCustomTextures(");
    expect(textures).toContain(
      "entry.first.srgb ? filament::Texture::InternalFormat::SRGB8_A8"
    );
  });

  it("plans legacy eligibility before the existing iOS staging transaction", () => {
    const plan = methodBody(mtoonHeader, "inline SwapPlan planCustomSwap(");
    expect(plan).toContain("swap_detail::planLegacyMaterial(");
    const legacy = methodBody(mtoonHeader, "inline CustomMaterial planLegacyMaterial(");
    inOrder(legacy, "checkNormalUv(main, UvScope::Main, uvBinds)", "resolveTexture(", "checkGeometry(", "return {materialIndex");
    expect(mtoonHeader).toContain("*descriptor.legacyUvExpressions : descriptor.vrm1UvExpressions");
    expect(bridge).toContain("mtoon::planCustomSwap(");
  });

  it("keeps appliedExpressionCount morph-only and custom writers explicit", () => {
    const applyPose = methodBody(bridge, "void applyPose(");
    expect(applyPose.match(/\+\+expressionCount/g)).toHaveLength(1);
    expect(applyPose).toContain("if (applied) ++expressionCount;");
    expect(bridge).not.toContain("activeExpressionCount");
    expect(bridge).toContain(
      "productionCompatible = !_descriptor.requiresMtoonFallback && !_descriptor.requiresExpressionFallback;"
    );
    expect(bridge).toContain("mtoon::WriterMode mode() const override { return _mode; }");
    expect(mtoonHeader).toContain("enum class WriterMode { Ubershader, CustomMtoon };");
  });
});
