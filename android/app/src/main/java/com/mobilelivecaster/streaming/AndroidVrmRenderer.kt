package com.mobilelivecaster.streaming

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import com.google.android.filament.Camera
import com.google.android.filament.Engine
import com.google.android.filament.EntityManager
import com.google.android.filament.LightManager
import com.google.android.filament.Material
import com.google.android.filament.MaterialInstance
import com.google.android.filament.Renderer
import com.google.android.filament.SwapChain
import com.google.android.filament.SwapChainFlags
import com.google.android.filament.Texture
import com.google.android.filament.TextureSampler
import com.google.android.filament.VertexBuffer
import com.google.android.filament.View
import com.google.android.filament.Viewport
import com.google.android.filament.gltfio.AssetLoader
import com.google.android.filament.gltfio.FilamentAsset
import com.google.android.filament.gltfio.Gltfio
import com.google.android.filament.gltfio.ResourceLoader
import com.google.android.filament.gltfio.UbershaderProvider
import com.mobilelivecaster.BuildConfig
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.InputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.charset.StandardCharsets
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.Executor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.sin
import kotlin.math.tan

internal data class AndroidVrmSourceReference(
    val id: String,
    val modelUri: String,
    val poseJson: String
)

internal data class AndroidVrmFrameId(
    val generation: Long,
    val sourceId: String,
    val modelKey: String,
    val poseRevision: Long,
    val modelRevision: Long
) {
    fun matches(generation: Long, sourceId: String, modelKey: String?, modelRevision: Long?): Boolean =
        this.generation == generation && this.sourceId == sourceId &&
            this.modelKey == modelKey && this.modelRevision == modelRevision

    fun proves(revision: Long, status: String, proof: AndroidVrmAlphaProof, posted: Boolean): Boolean =
        posted && proof.proven && status == "ready" && poseRevision == revision
}

internal data class AndroidVrmAlphaProof(val visibleSamples: Int, val maxCornerAlpha: Int) {
    val proven get() = visibleSamples >= MIN_VISIBLE_PIXEL_SAMPLES && maxCornerAlpha in 0..31
}

internal const val VRM_ALPHA_THRESHOLD = 8

internal fun vrmAlphaProof(pixelProbe: IntArray, width: Int): AndroidVrmAlphaProof {
    var visibleSamples = 0
    var index = 0
    while (index < pixelProbe.size) {
        if ((pixelProbe[index] ushr 24) > VRM_ALPHA_THRESHOLD) {
            visibleSamples += 1
            if (visibleSamples >= MIN_VISIBLE_PIXEL_SAMPLES) {
                break
            }
        }
        index += PIXEL_SAMPLE_STEP
    }

    val cornerIndices = intArrayOf(0, width - 1, pixelProbe.size - width, pixelProbe.size - 1)
    return AndroidVrmAlphaProof(visibleSamples, cornerIndices.maxOf { pixelProbe[it] ushr 24 })
}

internal class AndroidVrmFrame(
    val id: AndroidVrmFrameId,
    val bitmap: Bitmap,
    val proof: AndroidVrmAlphaProof
)

internal data class AndroidVrmRendererEvidence(
    val status: String = "unavailable",
    val backend: String = "none",
    val modelLoadedCount: Int = 0,
    val renderedSourceCount: Int = 0,
    val renderMissingCount: Int = 0,
    val renderFailureCount: Int = 0,
    val appliedBoneCount: Int = 0,
    val appliedExpressionCount: Int = 0,
    val renderAttemptCount: Long = 0L,
    val renderSuccessCount: Long = 0L,
    val renderFailureAttemptCount: Long = 0L,
    val coalescedRequestCount: Long = 0L,
    val lastRenderDurationMs: Long = 0L,
    val maxRenderDurationMs: Long = 0L,
    val lastFailureCode: String = "none"
)

/**
 * Owns the process-local Filament engine used to turn one VRM/GLB avatar into a transparent
 * bitmap. Rendering is asynchronous and coalesced because scene poses arrive more frequently
 * than some mobile GPUs can read an offscreen frame back to the compositor.
 */
internal object AndroidVrmRenderer {
    private val executor = Executors.newSingleThreadScheduledExecutor { task ->
        Thread(task, "mobile-live-vrm-render").apply { isDaemon = true }
    }
    private val pendingRequests = AndroidVrmPendingRequestQueue<RenderRequest>(MAX_PENDING_REQUEST_COUNT)
    private val workerScheduled = AtomicBoolean(false)
    private val lastRenderCompletedAtMs = AtomicLong(0L)
    private val generation = AtomicLong(1L)
    private val sourceStates = LinkedHashMap<String, SourceState>()
    private val sourceRecency = AndroidVrmSourceRecency(MAX_SOURCE_STATE_COUNT)
    private val frameReadyNotifier = AndroidVrmFrameReadyNotifier()
    private val renderTelemetry = AndroidVrmRenderTelemetry()
    private val requestLock = Any()
    // Never reuse a revision, even across eviction and re-insertion of an identical URI.
    private var nextRevision = 0L

    @Volatile
    private var session: FilamentSession? = null

    fun setFrameReadyListener(listener: (() -> Unit)?) {
        frameReadyNotifier.setListener(listener)
    }

    fun retainSources(sources: List<AndroidVrmSourceReference>) = synchronized(requestLock) {
        sourceRecency.snapshot().forEach { id ->
            if (sources.none { it.id == id && it.modelUri == sourceStates[id]?.modelUri }) {
                evictSourceLocked(id)
            }
        }
    }

    @Volatile
    internal var renderForTest: ((String) -> RenderOutcome)? = null

    fun displayFrame(sourceId: String, modelUri: String): AndroidVrmFrame? = synchronized(requestLock) {
        sourceStates[sourceId]?.takeIf { it.modelUri == modelUri.trim() }?.frame
    }

    // Capture outgoing pixels before incoming preparation changes the source table.
    fun pinForFade(sourceId: String, modelUri: String): AndroidVrmFrame? = synchronized(requestLock) {
        sourceStates[sourceId]?.takeIf { it.status == "ready" && it.productionCompatible }?.frame?.takeIf {
            it.id.generation == generation.get() && it.id.modelKey == modelUri.trim() && it.proof.proven
        }
    }

    fun frameFor(
        context: Context,
        sourceId: String,
        modelUri: String,
        poseJson: String,
        hardwareCanvas: Boolean = false
    ): AndroidVrmFrame? {
        val direct = hardwareCanvas && BuildConfig.VRM_GPU_DIRECT_ENABLED && Build.VERSION.SDK_INT >= 29
        val requestGeneration = generation.get()
        val normalizedUri = modelUri.trim()
        if (normalizedUri.isEmpty()) {
            synchronized(requestLock) {
                if (requestGeneration == generation.get()) {
                    evictSourceLocked(sourceId)
                }
            }
            return null
        }

        val normalizedPose = poseJson.trim()
        val now = SystemClock.elapsedRealtime()
        var workerNeeded = false
        val resolved = synchronized(requestLock) {
            if (requestGeneration != generation.get()) {
                null
            } else {
                var needsRender = false
                sourceStates.compute(sourceId) { _, current ->
                    needsRender = current?.direct != direct || VrmRenderRetryPolicy.shouldSchedule(
                        currentModelUri = current?.modelUri,
                        currentPoseJson = current?.requestedPoseJson,
                        currentStatus = current?.status,
                        lastAttemptAtMs = current?.lastAttemptAtMs ?: 0L,
                        nextModelUri = normalizedUri,
                        nextPoseJson = normalizedPose,
                        nowMs = now,
                        retryDelayMs = FAILURE_RETRY_DELAY_MS
                    )
                    if (!needsRender) {
                        current?.takeIf { it.modelUri == normalizedUri && it.status == "failed" }
                            ?.copy(requestedPoseJson = normalizedPose)
                            ?: current
                    } else if (current?.modelUri == normalizedUri && current.direct == direct) {
                        current.copy(
                            poseRevision = ++nextRevision,
                            requestedPoseJson = normalizedPose,
                            status = VrmRenderRetryPolicy.statusForScheduledAttempt(current.status),
                            lastAttemptAtMs = now
                        )
                    } else {
                        SourceState(normalizedUri, normalizedPose, ++nextRevision, direct, status = "loading", lastAttemptAtMs = now)
                    }
                }.also {
                    sourceRecency.touch(sourceId)?.let(::evictSourceLocked)
                    if (needsRender) {
                        workerNeeded = enqueueLocked(
                            RenderRequest(
                                context = context.applicationContext,
                                sourceId = sourceId,
                                modelUri = normalizedUri,
                                poseJson = normalizedPose,
                                generation = requestGeneration,
                                poseRevision = checkNotNull(it).poseRevision,
                                modelRevision = it.modelRevision,
                                direct = direct
                            )
                        )
                    }
                }
            }
        }
        if (workerNeeded) scheduleWorker()
        return resolved?.frame?.takeIf { resolved.modelUri == normalizedUri }
    }

    fun evidenceFor(
        sources: List<AndroidVrmSourceReference>,
        posted: List<AndroidVrmFrame> = emptyList()
    ): AndroidVrmRendererEvidence {
        if (sources.isEmpty()) {
            val telemetry = synchronized(requestLock) { renderTelemetry.snapshot() }
            return AndroidVrmRendererEvidence(
                status = "not-required",
                renderAttemptCount = telemetry.renderAttemptCount,
                renderSuccessCount = telemetry.renderSuccessCount,
                renderFailureAttemptCount = telemetry.renderFailureAttemptCount,
                coalescedRequestCount = telemetry.coalescedRequestCount,
                lastRenderDurationMs = telemetry.lastRenderDurationMs,
                maxRenderDurationMs = telemetry.maxRenderDurationMs,
                lastFailureCode = telemetry.lastFailureCode
            )
        }

        val modelSources = sources.filter { it.modelUri.isNotBlank() }
        if (modelSources.isEmpty()) {
            val telemetry = synchronized(requestLock) { renderTelemetry.snapshot() }
            return AndroidVrmRendererEvidence(
                renderMissingCount = sources.size,
                renderAttemptCount = telemetry.renderAttemptCount,
                renderSuccessCount = telemetry.renderSuccessCount,
                renderFailureAttemptCount = telemetry.renderFailureAttemptCount,
                coalescedRequestCount = telemetry.coalescedRequestCount,
                lastRenderDurationMs = telemetry.lastRenderDurationMs,
                maxRenderDurationMs = telemetry.maxRenderDurationMs,
                lastFailureCode = telemetry.lastFailureCode
            )
        }

        // Failures belong to the model, not the pose: a load failure must keep surfacing while the
        // pose advances. Rendered/proof evidence still requires the exact requested pose.
        val (modelStates, telemetry) = synchronized(requestLock) {
            val states = modelSources.distinctBy { it.id }.mapNotNull { source ->
                sourceStates[source.id]?.takeIf { state -> state.modelUri == source.modelUri }?.let { state -> source to state }
            }
            states to renderTelemetry.snapshot()
        }
        val matchingStates = modelStates.filter { (source, state) -> state.requestedPoseJson == source.poseJson }.map { it.second }
        val renderedStates = matchingStates.filter {
            val frame = it.frame ?: return@filter false
            frame.id.proves(it.poseRevision, it.status, frame.proof, frame in posted)
        }
        val failureCount = modelStates.count { (_, state) -> state.status == "failed" || state.status == "degraded" } +
            (sources.size - MAX_VRM_SOURCE_COUNT).coerceAtLeast(0)
        val renderedCount = renderedStates.size
        val status = when {
            sources.size > MAX_VRM_SOURCE_COUNT -> "failed"
            failureCount > 0 -> "failed"
            renderedCount == sources.size -> "ready"
            else -> "loading"
        }

        return AndroidVrmRendererEvidence(
            status = status,
            backend = RENDERER_BACKEND,
            modelLoadedCount = matchingStates.count { it.modelLoaded },
            renderedSourceCount = renderedCount,
            renderMissingCount = (sources.size - renderedCount).coerceAtLeast(0),
            renderFailureCount = failureCount,
            appliedBoneCount = renderedStates.sumOf { it.appliedBoneCount },
            appliedExpressionCount = renderedStates.sumOf { it.appliedExpressionCount },
            renderAttemptCount = telemetry.renderAttemptCount,
            renderSuccessCount = telemetry.renderSuccessCount,
            renderFailureAttemptCount = telemetry.renderFailureAttemptCount,
            coalescedRequestCount = telemetry.coalescedRequestCount,
            lastRenderDurationMs = telemetry.lastRenderDurationMs,
            maxRenderDurationMs = telemetry.maxRenderDurationMs,
            lastFailureCode = telemetry.lastFailureCode
        )
    }

    fun release() {
        synchronized(requestLock) {
            generation.incrementAndGet()
            pendingRequests.clear()
            sourceStates.clear()
            sourceRecency.clear()
            renderTelemetry.reset()
            executor.execute {
                session?.destroy()
                session = null
            }
        }
    }

    private fun enqueueLocked(request: RenderRequest): Boolean {
        val current = sourceStates[request.sourceId] ?: return false
        if (
            request.generation != generation.get() ||
            current.modelUri != request.modelUri ||
            current.status == "failed"
        ) {
            return false
        }
        val offer = pendingRequests.offer(request.sourceId, request)
        if (offer.replaced != null) {
            renderTelemetry.recordCoalescedRequest()
        }
        offer.evicted?.let { evicted ->
            evictSourceLocked(evicted.sourceId)
        }
        return true
    }

    private fun evictSourceLocked(sourceId: String) {
        sourceStates.remove(sourceId)
        pendingRequests.remove(sourceId)
        sourceRecency.remove(sourceId)
    }

    private fun scheduleWorker() {
        if (!workerScheduled.compareAndSet(false, true)) {
            return
        }
        val elapsedMs = SystemClock.elapsedRealtime() - lastRenderCompletedAtMs.get()
        val delayMs = (MIN_RENDER_INTERVAL_MS - elapsedMs).coerceAtLeast(0L)
        executor.schedule({
            try {
                takePendingRequest()?.let(::render)
            } finally {
                lastRenderCompletedAtMs.set(SystemClock.elapsedRealtime())
                workerScheduled.set(false)
                if (hasPendingRequests()) {
                    scheduleWorker()
                }
            }
        }, delayMs, TimeUnit.MILLISECONDS)
    }

    private fun takePendingRequest(): RenderRequest? = synchronized(requestLock) {
        pendingRequests.poll()
    }

    private fun hasPendingRequests(): Boolean = synchronized(requestLock) {
        pendingRequests.isNotEmpty()
    }

    private fun isCurrentLocked(request: RenderRequest): Boolean {
        val state = sourceStates[request.sourceId]
        return request.id.matches(generation.get(), request.sourceId, state?.modelUri, state?.modelRevision)
    }

    private fun render(request: RenderRequest) {
        val startedAtNanos = SystemClock.elapsedRealtimeNanos()
        val accepted = synchronized(requestLock) {
            if (!isCurrentLocked(request)) {
                false
            } else {
                renderTelemetry.recordAttempt()
                true
            }
        }
        if (!accepted) {
            return
        }
        try {
            val outcome = renderForTest?.invoke(request.poseJson) ?: run {
                session?.takeIf { it.direct != request.direct }?.let { previous ->
                    session = null
                    previous.destroy()
                }
                val activeSession = session ?: FilamentSession(request.direct).also { session = it }
                activeSession.render(request.context, request.modelUri, request.poseJson)
            }
            var published = false
            synchronized(requestLock) {
                if (!isCurrentLocked(request)) {
                    return
                }
                renderTelemetry.recordSuccess(
                    AndroidVrmRenderTelemetry.elapsedDurationMs(startedAtNanos, SystemClock.elapsedRealtimeNanos())
                )
                sourceStates.compute(request.sourceId) { _, current ->
                    if (current == null || current.modelUri != request.modelUri) {
                        current
                    } else {
                        published = true
                        // Keep the latest requested revision. Only the frame owns the completed pose.
                        current.copy(
                            productionCompatible = outcome.productionCompatible,
                            retryAttemptCount = 0,
                            frame = AndroidVrmFrame(request.id, outcome.bitmap, outcome.proof),
                            status = if (outcome.productionCompatible) "ready" else "degraded",
                            modelLoaded = true,
                            appliedBoneCount = outcome.appliedBoneCount,
                            appliedExpressionCount = outcome.appliedExpressionCount,
                            lastAttemptAtMs = SystemClock.elapsedRealtime()
                        )
                    }
                }
            }
            if (published) frameReadyNotifier.notifySafely()
        } catch (error: Throwable) {
            val renderDurationMs = AndroidVrmRenderTelemetry.elapsedDurationMs(
                startedAtNanos,
                SystemClock.elapsedRealtimeNanos()
            )
            runCatching { session?.destroy() }
            session = null
            var published = false
            var retryAttemptCount = 0
            synchronized(requestLock) {
                if (!isCurrentLocked(request)) {
                    return
                }
                renderTelemetry.recordFailure(
                    renderDurationMs,
                    AndroidVrmRenderFailureClassifier.codeFor(error)
                )
                sourceStates.compute(request.sourceId) { _, current ->
                    if (current == null || current.modelUri != request.modelUri) {
                        current
                    } else {
                        published = true
                        retryAttemptCount = current.retryAttemptCount + 1
                        current.copy(
                            status = "failed",
                            lastAttemptAtMs = SystemClock.elapsedRealtime(),
                            retryAttemptCount = retryAttemptCount
                        )
                    }
                }
                if (published) discardPendingPoseRetries(request)
            }
            if (published) {
                frameReadyNotifier.notifySafely()
                if (VrmRenderRetryPolicy.shouldAutomaticallyRetry(retryAttemptCount)) {
                    scheduleFailedRequestRetry(request, retryAttemptCount)
                }
            }
        }
    }

    private fun scheduleFailedRequestRetry(failedRequest: RenderRequest, failedAttemptCount: Int) {
        executor.schedule({
            val accepted = synchronized(requestLock) {
                if (!isCurrentLocked(failedRequest)) {
                    return@synchronized false
                }
                val current = sourceStates[failedRequest.sourceId] ?: return@synchronized false
                if (
                    current.modelUri != failedRequest.modelUri ||
                    current.status != "failed" ||
                    current.retryAttemptCount != failedAttemptCount
                ) {
                    return@synchronized false
                }
                val now = SystemClock.elapsedRealtime()
                val revision = ++nextRevision
                sourceStates[failedRequest.sourceId] = current.copy(
                    poseRevision = revision,
                    status = "loading",
                    lastAttemptAtMs = now
                )
                enqueueLocked(failedRequest.copy(poseJson = current.requestedPoseJson, poseRevision = revision))
            }
            if (accepted) scheduleWorker()
        }, FAILURE_RETRY_DELAY_MS, TimeUnit.MILLISECONDS)
    }

    private fun discardPendingPoseRetries(failedRequest: RenderRequest) {
        val pending = pendingRequests.get(failedRequest.sourceId) ?: return
        if (
            pending.generation == failedRequest.generation &&
            pending.modelUri == failedRequest.modelUri
        ) {
            pendingRequests.remove(failedRequest.sourceId)
        }
    }
}

private data class RenderRequest(
    val context: Context,
    val sourceId: String,
    val modelUri: String,
    val poseJson: String,
    val generation: Long,
    val poseRevision: Long,
    val modelRevision: Long,
    val direct: Boolean
) {
    val id = AndroidVrmFrameId(generation, sourceId, modelUri, poseRevision, modelRevision)
}

private data class SourceState(
    val modelUri: String,
    val requestedPoseJson: String,
    val poseRevision: Long,
    val direct: Boolean,
    val modelRevision: Long = poseRevision,
    val productionCompatible: Boolean = false,
    val frame: AndroidVrmFrame? = null,
    val status: String,
    val modelLoaded: Boolean = false,
    val appliedBoneCount: Int = 0,
    val appliedExpressionCount: Int = 0,
    val lastAttemptAtMs: Long,
    val retryAttemptCount: Int = 0
)

internal data class RenderOutcome(
    val bitmap: Bitmap,
    val proof: AndroidVrmAlphaProof,
    val appliedBoneCount: Int,
    val appliedExpressionCount: Int,
    val productionCompatible: Boolean
)

internal object VrmRenderRetryPolicy {
    fun shouldAutomaticallyRetry(attemptCount: Int): Boolean =
        attemptCount in 1..MAX_AUTOMATIC_RETRY_ATTEMPTS

    fun statusForScheduledAttempt(currentStatus: String): String =
        if (currentStatus == "failed") "loading" else currentStatus

    fun shouldSchedule(
        currentModelUri: String?,
        currentPoseJson: String?,
        currentStatus: String?,
        lastAttemptAtMs: Long,
        nextModelUri: String,
        nextPoseJson: String,
        nowMs: Long,
        retryDelayMs: Long
    ): Boolean {
        require(retryDelayMs >= 0L) { "VRM retry delay cannot be negative" }
        if (currentModelUri == null || currentModelUri != nextModelUri) {
            return true
        }
        if (currentStatus == "failed") {
            return nowMs - lastAttemptAtMs >= retryDelayMs
        }
        return currentPoseJson != nextPoseJson
    }
}

internal data class MtoonModelResources(
    val entities: Int,
    val primitives: Int,
    val instances: Int,
    val textures: Int,
    val hasWriter: Boolean,
    val cachedMaterials: Int
)

internal class FilamentSession(
    val direct: Boolean = false,
    private val candidateFault: (String) -> Unit = {}
) {
    private val policy = VrmGpuPolicy(BuildConfig.VRM_GPU_DIRECT_ENABLED, Build.VERSION.SDK_INT, direct)
    private var gpu: AndroidVrmGpuDirect? = null
    private val ownerThread = Thread.currentThread()
    private val entityManager: EntityManager
    private val engine: Engine
    private val renderer: Renderer
    private val scene: com.google.android.filament.Scene
    private val view: View
    private val cameraEntity: Int
    private val camera: Camera
    private val swapChain: SwapChain
    private val materialProvider: UbershaderProvider
    private val assetLoader: AssetLoader
    private val resourceLoader: ResourceLoader
    private val lightEntities: IntArray
    private val readbackBuffer = ByteBuffer.allocateDirect(RENDER_WIDTH * RENDER_HEIGHT * 4).order(ByteOrder.nativeOrder())
    private val pixelProbe = IntArray(RENDER_WIDTH * RENDER_HEIGHT)

    private var asset: FilamentAsset? = null
    private var loadedModelUri = ""
    private var descriptor = VrmModelDescriptor()
    private var materialRuntime: VrmMaterialRuntime? = null
    private var customSwap: CustomMtoonSwap? = null
    private val customMaterials = mutableMapOf<MtoonVariant, Material>()
    private var customWhiteTexture: Texture? = null
    private var entitiesByNodeIndex = emptyMap<Int, Int>()
    private var restTransforms = emptyMap<Int, FloatArray>()
    private var rootEntity = 0
    private var rootRestTransform = AndroidVrmMath.identityMatrix()
    private var modelHeight = 1f

    init {
        Gltfio.init()
        entityManager = EntityManager.get()
        val sharedEngine = if (Build.VERSION.SDK_INT >= 29) policy.initialize {
            val candidate = AndroidVrmGpuDirect(RENDER_WIDTH, RENDER_HEIGHT)
            try {
                candidate.createEngine().also { gpu = candidate }
            } catch (failure: Throwable) {
                candidate.close()
                throw failure
            }
        } else null
        engine = sharedEngine ?: Engine.create(Engine.Backend.OPENGL)
        renderer = engine.createRenderer()
        scene = engine.createScene()
        cameraEntity = entityManager.create()
        camera = engine.createCamera(cameraEntity).apply {
            setExposure(16f, 1f / 125f, 100f)
        }
        view = engine.createView().apply {
            this.scene = this@FilamentSession.scene
            this.camera = this@FilamentSession.camera
            viewport = Viewport(0, 0, RENDER_WIDTH, RENDER_HEIGHT)
            blendMode = View.BlendMode.TRANSLUCENT
            isPostProcessingEnabled = false
        }
        renderer.clearOptions = Renderer.ClearOptions().apply {
            clearColor = doubleArrayOf(0.0, 0.0, 0.0, 0.0)
            clear = true
            discard = true
        }
        swapChain = engine.createSwapChain(
            RENDER_WIDTH,
            RENDER_HEIGHT,
            SwapChainFlags.CONFIG_TRANSPARENT or SwapChainFlags.CONFIG_READABLE
        )
        materialProvider = UbershaderProvider(engine)
        assetLoader = AssetLoader(engine, materialProvider, entityManager)
        resourceLoader = ResourceLoader(engine, true)
        lightEntities = intArrayOf(
            createDirectionalLight(75_000f, -0.35f, -0.85f, -0.45f),
            createDirectionalLight(28_000f, 0.55f, -0.35f, 0.35f)
        )
        scene.addEntities(lightEntities)
    }

    fun render(context: Context, modelUri: String, poseJson: String): RenderOutcome {
        requireOwnerThread()
        if (loadedModelUri != modelUri || asset == null) {
            loadModel(context, modelUri)
        }

        val pose = VrmPoseData.parse(poseJson)
        val applied = applyPose(pose)
        val (bitmap, proof) = policy.render(direct, {
            if (Build.VERSION.SDK_INT >= 29) gpu?.render(engine, renderer, view, swapChain) else null
        }, ::renderBitmap)
        return RenderOutcome(bitmap, proof, applied.first, applied.second, !descriptor.requiresMtoonFallback)
    }

    internal fun unloadModel() {
        requireOwnerThread()
        destroyModel()
        engine.flushAndWait()
    }

    internal fun modelResources(): MtoonModelResources {
        requireOwnerThread()
        val model = asset
        val swap = customSwap
        val manager = engine.renderableManager
        val primitiveCount = model?.renderableEntities?.sumOf { manager.getPrimitiveCount(manager.getInstance(it)) } ?: 0
        return MtoonModelResources(model?.entities?.size ?: 0, primitiveCount,
            (swap?.instances?.size ?: 0) + (swap?.outlineInstances?.size ?: 0),
            swap?.textures?.size ?: 0, materialRuntime != null, customMaterials.size)
    }

    fun destroy() {
        requireOwnerThread()
        destroyModel()
        destroyCustomMaterials()
        engine.flushAndWait()
        engine.destroySwapChain(swapChain)
        resourceLoader.destroy()
        assetLoader.destroy()
        materialProvider.destroyMaterials()
        materialProvider.destroy()
        lightEntities.forEach { entity ->
            engine.destroyEntity(entity)
            entityManager.destroy(entity)
        }
        engine.destroyRenderer(renderer)
        engine.destroyView(view)
        engine.destroyScene(scene)
        engine.destroyCameraComponent(cameraEntity)
        entityManager.destroy(cameraEntity)
        try {
            engine.destroy()
        } finally {
            if (Build.VERSION.SDK_INT >= 29) gpu?.close()
        }
    }

    private fun requireOwnerThread() {
        check(Thread.currentThread() === ownerThread) {
            "Filament VRM session must stay on its engine owner thread"
        }
    }

    private fun loadModel(context: Context, modelUri: String) {
        destroyModel()
        val preparedModel = openModelInputStream(context, modelUri)
            .use(::readModelData)
            .let(::prepareVrmModelForFilament)
        val bin = AndroidVrmMtoonSwap.locateGlbBin(preparedModel.modelData.bytes, preparedModel.modelData.size)
        val plan = AndroidVrmMtoonSwap.plan(
            preparedModel.gltf, preparedModel.descriptor.materials, preparedModel.materialLookupNames, bin
        )
        loadMtoonCandidate(plan.eligible.values.any { it.outline != null }, candidateFault) { attempt ->
            attempt?.at("serialize")
            val outline = attempt?.let { AndroidVrmMtoonOutline.prepare(preparedModel, plan) }
            loadPreparedModel(context, modelUri, preparedModel, if (outline == null) plan.surfaceOnly() else plan,
                outline, attempt)
        }
    }

    private fun loadPreparedModel(
        context: Context,
        modelUri: String,
        prepared: PreparedVrmModel,
        plan: MtoonSwapPlan,
        outline: MtoonOutlineCandidate?,
        attempt: MtoonCandidateAttempt?
    ) {
        var nextAsset: FilamentAsset? = null
        var nextSwap: CustomMtoonSwap? = null
        var inScene = false
        fun discard() {
            materialRuntime = null
            nextAsset?.let { failed ->
                if (inScene) {
                    scene.removeEntities(failed.renderableEntities)
                    scene.removeEntities(failed.lightEntities)
                }
                assetLoader.destroyAsset(failed)
            }
            nextSwap?.let(::destroyCustomResources)
            resetModelState()
        }
        attempt?.discard = ::discard
        try {
            attempt?.at("createAsset")
            val model = assetLoader.createAsset((outline?.modelData ?: prepared.modelData).asBuffer())
                ?: throw IllegalArgumentException("Filament could not create the VRM asset")
            nextAsset = model
            require(model.resourceUris.all { it.startsWith("data:") }) { "VRM assets must embed external resources" }
            try {
                attempt?.at("loadResources")
                resourceLoader.loadResources(model)
            } finally {
                resourceLoader.evictResourceData()
            }
            val nextDescriptor = prepared.descriptor
            val nextEntitiesByNodeIndex = VrmNodeEntityResolver.resolve(
                nodeLookupNames = prepared.nodeLookupNames,
                allowedEntities = model.instance.entities.toSet(),
                entitiesForName = model::getEntitiesByName
            )
            var runtime: VrmMaterialRuntime? = null
            if (prepared.materialLookupNames.isNotEmpty()) {
                val originals = model.instance.materialInstances
                if (plan.eligible.isNotEmpty()) {
                    val swap = CustomMtoonSwap()
                    nextSwap = swap
                    try {
                        stageCustomMtoon(context, plan, model, outline, swap, attempt)
                        attempt?.at("createExpressions")
                        val stagedRuntime = VrmMaterialRuntime(
                            nextDescriptor.materials,
                            prepared.materialLookupNames,
                            originals.filter { it.name !in swap.labels }.map { FilamentVrmMaterialWriter(it) } +
                                swap.instances.values.map { FilamentVrmMaterialWriter(it, VrmWriterMode.CUSTOM_MTOON) } +
                                swap.outlineInstances.map { (index, instance) ->
                                    FilamentVrmMaterialWriter(instance, VrmWriterMode.CUSTOM_MTOON,
                                        label = plan.eligible.getValue(index).label, outline = true)
                                },
                            swap.materials
                        )
                        commitCustomMtoon(swap, attempt)
                        runtime = stagedRuntime
                    } catch (failure: Exception) {
                        if (attempt != null) throw failure
                        // Ordinary renderables can safely return to their gltfio materials.
                        if (rollbackCustomMtoon(swap)) nextSwap = null
                    }
                }
                if (runtime == null) runtime = VrmMaterialRuntime(
                    nextDescriptor.materials, prepared.materialLookupNames,
                    originals.map { FilamentVrmMaterialWriter(it) }
                )
            }
            model.releaseSourceData()
            descriptor = nextDescriptor
            entitiesByNodeIndex = nextEntitiesByNodeIndex
            cacheRestTransforms(model)
            configureCamera(model)
            model.instance.animator.updateBoneMatrices()
            inScene = true
            scene.addEntities(model.renderableEntities)
            attempt?.at("insertScene")
            scene.addEntities(model.lightEntities)
            materialRuntime = runtime
            asset = model
            customSwap = nextSwap
            loadedModelUri = modelUri
        } catch (failure: Throwable) {
            if (attempt == null || failure !is Exception) discard()
            throw failure
        }
    }

    private fun destroyModel() {
        materialRuntime = null
        asset?.let { currentAsset ->
            scene.removeEntities(currentAsset.renderableEntities)
            scene.removeEntities(currentAsset.lightEntities)
            assetLoader.destroyAsset(currentAsset)
        }
        customSwap?.let(::destroyCustomResources)
        resetModelState()
    }

    private fun stageCustomMtoon(
        context: Context,
        plan: MtoonSwapPlan,
        model: FilamentAsset,
        outline: MtoonOutlineCandidate?,
        swap: CustomMtoonSwap,
        attempt: MtoonCandidateAttempt?
    ) {
        val manager = engine.renderableManager
        val live = buildList {
            for (entity in model.renderableEntities) {
                val renderable = manager.getInstance(entity)
                if (renderable == 0) continue
                for (primitive in 0 until manager.getPrimitiveCount(renderable)) {
                    add(MtoonLivePrimitive(renderable, primitive, manager.getMaterialInstanceAt(renderable, primitive).name))
                }
            }
        }
        val matches = AndroidVrmMtoonSwap.matchLivePrimitives(live, plan)
        attempt?.at("matchPrimitives")
        val outlineMatches = outline?.let { validateOutlinePairs(model, it, plan, live, swap) }.orEmpty()
        val materials = plan.eligible.filterKeys(matches::containsKey)
        if (materials.isEmpty()) return
        val packages = materials.values.flatMap { material ->
            if (material.outline != null) listOf(material.variant, material.variant.outlineVariant())
            else listOf(material.variant)
        }.distinct().associateWith { variant ->
            attempt?.at("loadMaterial")
            customMaterial(context, variant)
        }
        val textures = stageCustomTextures(plan, materials.values, swap, attempt)
        val white = whiteTexture()
        for ((index, material) in materials) {
            attempt?.at("createSurface")
            val surface = packages.getValue(material.variant).createInstance(material.label)
            swap.instances[index] = surface
            bindCustomMaterial(surface, material.uniforms, MtoonTextureSlot.surface, material, textures, white)
            surface.setDoubleSided(material.doubleSided)
            surface.setCullingMode(if (material.doubleSided) Material.CullingMode.NONE else Material.CullingMode.BACK)
            swap.labels += material.label
            swap.materials[index] = material
            material.outline?.takeIf { index in outlineMatches }?.let { shell ->
                val label = checkNotNull(outline).materialLabels.getValue(index)
                attempt?.at("createOutline")
                val instance = packages.getValue(material.variant.outlineVariant()).createInstance(label)
                swap.outlineInstances[index] = instance
                bindCustomMaterial(instance, material.uniforms + shell.uniforms(), MtoonTextureSlot.outline,
                    material, textures, white)
                instance.setDoubleSided(false)
                instance.setCullingMode(Material.CullingMode.FRONT)
                swap.labels += label
            }
        }
        fun addBindings(primitives: Map<Int, List<MtoonLivePrimitive<Int>>>, instances: Map<Int, MaterialInstance>) {
            for ((index, matchesForMaterial) in primitives) {
                val replacement = instances.getValue(index)
                for (primitive in matchesForMaterial) {
                    check(manager.getEnabledAttributesAt(primitive.renderable, primitive.primitive)
                        .containsAll(replacement.material.requiredAttributes)) { "Missing custom MToon vertex attributes" }
                    swap.bindings += CustomMtoonBinding(
                        primitive.renderable, primitive.primitive,
                        manager.getMaterialInstanceAt(primitive.renderable, primitive.primitive), replacement
                    )
                }
            }
        }
        addBindings(matches, swap.instances)
        addBindings(outlineMatches, swap.outlineInstances)
    }

    private fun validateOutlinePairs(
        model: FilamentAsset,
        outline: MtoonOutlineCandidate,
        plan: MtoonSwapPlan,
        live: List<MtoonLivePrimitive<Int>>,
        swap: CustomMtoonSwap
    ): Map<Int, List<MtoonLivePrimitive<Int>>> {
        val manager = engine.renderableManager
        val renderables = model.renderableEntities.toSet()
        val byRenderable = live.groupBy { it.renderable }
        val expected = hashSetOf<MtoonLivePrimitive<Int>>()
        val matches = linkedMapOf<Int, MutableList<MtoonLivePrimitive<Int>>>()
        val required = setOf(VertexBuffer.VertexAttribute.POSITION, VertexBuffer.VertexAttribute.TANGENTS,
            VertexBuffer.VertexAttribute.UV0)
        for (node in outline.nodes) {
            val entity = model.getEntitiesByName(node.label).singleOrNull()
            check(entity != null && entity in renderables) { "Missing outline renderable ${node.label}" }
            val renderable = manager.getInstance(entity)
            val primitives = byRenderable[renderable].orEmpty()
            check(primitives.size == node.primitiveCount && manager.getMorphTargetCount(renderable) == node.morphCount) {
                "Unexpected outline primitive or morph count"
            }
            swap.outlinedRenderables += renderable
            for (pair in node.pairs) {
                val material = plan.eligible.getValue(pair.materialIndex)
                val source = primitives[pair.sourcePrimitive]
                val shell = primitives[pair.outlinePrimitive]
                check(source.name == material.label && shell.name == outline.materialLabels.getValue(pair.materialIndex) &&
                    expected.add(shell)) { "Outline primitive does not match its source" }
                for (primitive in listOf(source, shell)) {
                    check(manager.getEnabledAttributesAt(renderable, primitive.primitive).containsAll(required)) {
                        "Missing outline vertex attributes"
                    }
                }
                matches.getOrPut(pair.materialIndex) { mutableListOf() }.add(shell)
                if (material.variant == MtoonVariant.FADE) {
                    swap.blendOrder += source to 1
                    swap.blendOrder += shell to 0
                }
            }
        }
        val synthetic = outline.materialLabels.values.toHashSet()
        check(live.filter { it.name in synthetic }.toSet() == expected && expected.isNotEmpty()) {
            "Unpaired outline primitive"
        }
        return matches
    }

    private fun bindCustomMaterial(
        instance: MaterialInstance,
        uniforms: Map<String, FloatArray>,
        slots: List<MtoonTextureSlot>,
        material: MtoonCustomMaterial,
        textures: Map<MtoonTextureKey, Texture>,
        white: Texture
    ) {
        for ((name, values) in uniforms) {
            check(instance.material.hasParameter(name) || name == "normalScale") { "Missing custom MToon parameter $name" }
            when (values.size) {
                1 -> if (instance.material.hasParameter(name)) instance.setParameter(name, values[0])
                3 -> instance.setParameter(name, values[0], values[1], values[2])
                4 -> instance.setParameter(name, values[0], values[1], values[2], values[3])
                9 -> instance.setParameter(name, MaterialInstance.FloatElement.MAT3, values, 0, 1)
                else -> error("Unsupported custom MToon uniform $name")
            }
        }
        for (slot in slots) {
            check(instance.material.hasParameter(slot.parameter)) { "Missing custom MToon sampler ${slot.parameter}" }
            val binding = material.textures.firstOrNull { it.slot == slot }
            if (binding == null) instance.setParameter(slot.parameter, white, TextureSampler())
            else instance.setParameter(slot.parameter, textures.getValue(binding.key), binding.sampler.toFilament())
        }
        material.maskThreshold?.let(instance::setMaskThreshold)
    }

    private fun stageCustomTextures(
        plan: MtoonSwapPlan,
        materials: Collection<MtoonCustomMaterial>,
        swap: CustomMtoonSwap,
        attempt: MtoonCandidateAttempt?
    ): Map<MtoonTextureKey, Texture> {
        val requests = plan.textureRequests(materials)
        var budget = 0L
        val maxTextureSize = Texture.getMaxTextureSize(engine, Texture.Sampler.SAMPLER_2D)
        val levels = requests.mapValues { (key, mipmapped) ->
            val image = plan.images.getValue(key.image)
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(image.bytes, image.offset, image.length, bounds)
            check(AndroidVrmMtoonSwap.textureDimensionsSupported(bounds.outWidth, bounds.outHeight, maxTextureSize)) {
                "Custom MToon texture bounds are invalid"
            }
            val count = if (mipmapped) AndroidVrmMtoonSwap.mipLevels(bounds.outWidth, bounds.outHeight) else 1
            budget += AndroidVrmMtoonSwap.textureBytes(bounds.outWidth, bounds.outHeight, count)
            check(AndroidVrmMtoonSwap.textureBudgetSupported(budget)) { "Custom MToon textures exceed the budget" }
            count
        }
        var textureIndex = 0
        return levels.mapValues { (key, count) ->
            val image = plan.images.getValue(key.image)
            val options = BitmapFactory.Options().apply {
                inPreferredConfig = Bitmap.Config.ARGB_8888
                inScaled = false
                inPremultiplied = false
            }
            val bitmap = BitmapFactory.decodeByteArray(image.bytes, image.offset, image.length, options)
                ?: throw IllegalStateException("Custom MToon texture could not be decoded")
            try {
                check(bitmap.config == Bitmap.Config.ARGB_8888) { "Custom MToon texture decoded to an unexpected format" }
                val pixels = ByteBuffer.allocateDirect(bitmap.width * bitmap.height * 4)
                bitmap.copyPixelsToBuffer(pixels)
                pixels.rewind()
                val texture = Texture.Builder()
                    .width(bitmap.width)
                    .height(bitmap.height)
                    .levels(count)
                    .sampler(Texture.Sampler.SAMPLER_2D)
                    .format(if (key.srgb) Texture.InternalFormat.SRGB8_A8 else Texture.InternalFormat.RGBA8)
                    .usage(if (count > 1) Texture.Usage.DEFAULT or Texture.Usage.GEN_MIPMAPPABLE else Texture.Usage.DEFAULT)
                    .build(engine)
                swap.textures += texture
                attempt?.at("uploadTexture", textureIndex++)
                texture.setImage(engine, 0, Texture.PixelBufferDescriptor(pixels, Texture.Format.RGBA, Texture.Type.UBYTE))
                if (count > 1) texture.generateMipmaps(engine)
                texture
            } finally {
                bitmap.recycle()
            }
        }
    }

    private fun commitCustomMtoon(swap: CustomMtoonSwap, attempt: MtoonCandidateAttempt?) {
        val manager = engine.renderableManager
        for ((index, binding) in swap.bindings.withIndex()) {
            manager.setMaterialInstanceAt(binding.renderable, binding.primitive, binding.replacement)
            attempt?.at("assignMaterial", index)
        }
        for ((primitive, order) in swap.blendOrder) {
            manager.setGlobalBlendOrderEnabledAt(primitive.renderable, primitive.primitive, false)
            manager.setBlendOrderAt(primitive.renderable, primitive.primitive, order)
            attempt?.at("assignBlendOrder")
            check(manager.getBlendOrderAt(primitive.renderable, primitive.primitive) == order &&
                !manager.isGlobalBlendOrderEnabledAt(primitive.renderable, primitive.primitive))
        }
        swap.outlinedRenderables.forEach { manager.setCulling(it, false) }
        for (binding in swap.bindings) {
            attempt?.at("validateBinding")
            val actual = manager.getMaterialInstanceAt(binding.renderable, binding.primitive)
            check(actual.nativeObject == binding.replacement.nativeObject) { "Custom MToon binding did not commit" }
        }
    }

    // Restores the original bindings before any replacement instance or texture is freed. Returns false (freeing
    // nothing) when a restore failed, since a replacement may still be bound to a live renderable.
    private fun rollbackCustomMtoon(swap: CustomMtoonSwap): Boolean {
        val renderableManager = engine.renderableManager
        return AndroidVrmMtoonSwap.rollback(
            swap.bindings,
            { binding ->
                renderableManager.setMaterialInstanceAt(binding.renderable, binding.primitive, binding.original)
                val restored = renderableManager.getMaterialInstanceAt(binding.renderable, binding.primitive)
                // Filament can return a new Java wrapper for the same native material instance.
                restored === binding.original || restored.nativeObject == binding.original.nativeObject
            },
            { destroyCustomResources(swap) }
        )
    }

    private fun destroyCustomResources(swap: CustomMtoonSwap) {
        swap.outlineInstances.values.forEach(engine::destroyMaterialInstance)
        swap.outlineInstances.clear()
        swap.instances.values.forEach(engine::destroyMaterialInstance)
        swap.textures.forEach(engine::destroyTexture)
        swap.instances.clear()
        swap.textures.clear()
        swap.bindings.clear()
        swap.labels.clear()
        swap.materials.clear()
        swap.outlinedRenderables.clear()
        swap.blendOrder.clear()
        if (customSwap === swap) customSwap = null
    }

    private fun destroyCustomMaterials() {
        customMaterials.values.forEach(engine::destroyMaterial)
        customMaterials.clear()
        customWhiteTexture?.let(engine::destroyTexture)
        customWhiteTexture = null
    }

    private fun customMaterial(context: Context, variant: MtoonVariant): Material = customMaterials.getOrPut(variant) {
        val bytes = context.assets.open(variant.asset).use { it.readBytes() }
        val payload = ByteBuffer.allocateDirect(bytes.size).order(ByteOrder.nativeOrder())
        payload.put(bytes)
        payload.rewind()
        Material.Builder().payload(payload, bytes.size).build(engine)
    }

    private fun whiteTexture(): Texture = customWhiteTexture ?: Texture.Builder()
        .width(1)
        .height(1)
        .levels(1)
        .sampler(Texture.Sampler.SAMPLER_2D)
        .format(Texture.InternalFormat.RGBA8)
        .build(engine)
        .also { texture ->
            customWhiteTexture = texture
            val pixels = ByteBuffer.allocateDirect(4)
            pixels.put(byteArrayOf(-1, -1, -1, -1))
            pixels.rewind()
            texture.setImage(engine, 0, Texture.PixelBufferDescriptor(pixels, Texture.Format.RGBA, Texture.Type.UBYTE))
        }

    private fun resetModelState() {
        materialRuntime = null
        customSwap = null
        asset = null
        loadedModelUri = ""
        descriptor = VrmModelDescriptor()
        entitiesByNodeIndex = emptyMap()
        restTransforms = emptyMap()
        rootEntity = 0
        rootRestTransform = AndroidVrmMath.identityMatrix()
        modelHeight = 1f
    }

    private fun cacheRestTransforms(model: FilamentAsset) {
        val transformManager = engine.transformManager
        restTransforms = buildMap {
            entitiesByNodeIndex.forEach { (nodeIndex, entity) ->
                val instance = transformManager.getInstance(entity)
                if (instance != 0) {
                    put(nodeIndex, transformManager.getTransform(instance, FloatArray(16)))
                }
            }
        }
        rootEntity = model.instance.root
        val rootInstance = transformManager.getInstance(rootEntity)
        rootRestTransform = if (rootInstance == 0) {
            AndroidVrmMath.identityMatrix()
        } else {
            transformManager.getTransform(rootInstance, FloatArray(16))
        }
    }

    private fun configureCamera(model: FilamentAsset) {
        val center = model.boundingBox.center
        val halfExtent = model.boundingBox.halfExtent
        modelHeight = max(halfExtent[1] * 2f, 0.01f)
        val aspect = RENDER_WIDTH.toDouble() / RENDER_HEIGHT.toDouble()
        val halfHeight = max(halfExtent[1].toDouble(), halfExtent[0].toDouble() / aspect) * 1.12
        val distance = halfHeight / tan(CAMERA_VERTICAL_FOV_DEGREES * PI / 360.0) + halfExtent[2]
        val maxExtent = max(max(halfExtent[0], halfExtent[1]), halfExtent[2]).toDouble().coerceAtLeast(0.01)
        val near = max(0.01, distance - maxExtent * 2.5)
        val far = max(near + 1.0, distance + maxExtent * 4.0)
        camera.setProjection(CAMERA_VERTICAL_FOV_DEGREES, aspect, near, far, Camera.Fov.VERTICAL)
        camera.lookAt(
            center[0].toDouble(), center[1].toDouble(), center[2] + distance * descriptor.cameraZSign,
            center[0].toDouble(), center[1].toDouble(), center[2].toDouble(),
            0.0, 1.0, 0.0
        )
    }

    private fun applyPose(pose: VrmPoseData): Pair<Int, Int> {
        val model = asset ?: throw IllegalStateException("VRM asset is not loaded")
        val transformManager = engine.transformManager
        var appliedBoneCount = 0

        val rootInstance = transformManager.getInstance(rootEntity)
        if (rootInstance != 0) {
            val rootTransform = rootRestTransform.copyOf()
            rootTransform[12] += pose.rootOffsetX * modelHeight
            rootTransform[13] += pose.rootOffsetY * modelHeight
            rootTransform[14] += pose.rootOffsetZ * modelHeight
            transformManager.setTransform(rootInstance, rootTransform)
        }

        restTransforms.forEach { (nodeIndex, restTransform) ->
            val entity = entitiesByNodeIndex[nodeIndex] ?: return@forEach
            val instance = transformManager.getInstance(entity)
            if (instance != 0) {
                transformManager.setTransform(instance, restTransform)
            }
        }
        descriptor.boneNodeIndices.forEach { (bone, nodeIndex) ->
            val rotation = pose.rotations[bone] ?: return@forEach
            val entity = entitiesByNodeIndex[nodeIndex] ?: return@forEach
            val baseTransform = restTransforms[nodeIndex] ?: return@forEach
            val instance = transformManager.getInstance(entity)
            if (instance == 0) {
                return@forEach
            }
            val rotationTransform = AndroidVrmMath.rotationMatrixXyz(rotation.x, rotation.y, rotation.z)
            transformManager.setTransform(instance, AndroidVrmMath.multiply(baseTransform, rotationTransform))
            appliedBoneCount += 1
        }

        val renderableManager = engine.renderableManager
        val morphWeightsByNode = linkedMapOf<Int, FloatArray>()
        descriptor.morphNodeIndices.forEach { nodeIndex ->
            val entity = entitiesByNodeIndex[nodeIndex] ?: return@forEach
            val instance = renderableManager.getInstance(entity)
            if (instance == 0) {
                return@forEach
            }
            val count = renderableManager.getMorphTargetCount(instance)
            if (count > 0) {
                morphWeightsByNode[nodeIndex] = FloatArray(count)
            }
        }

        var appliedExpressionCount = 0
        pose.expressions.forEach { (expression, expressionWeight) ->
            if (expressionWeight <= 0.001f || expression == "neutral") {
                return@forEach
            }
            var applied = false
            descriptor.expressionBinds[expression].orEmpty().forEach { bind ->
                val weights = morphWeightsByNode[bind.nodeIndex] ?: return@forEach
                if (bind.targetIndex !in weights.indices) {
                    return@forEach
                }
                weights[bind.targetIndex] = (weights[bind.targetIndex] + expressionWeight * bind.weight).coerceIn(0f, 1f)
                applied = true
            }
            if (applied) {
                appliedExpressionCount += 1
            }
        }

        morphWeightsByNode.forEach { (nodeIndex, weights) ->
            val entity = entitiesByNodeIndex[nodeIndex] ?: return@forEach
            val instance = renderableManager.getInstance(entity)
            if (instance != 0) {
                renderableManager.setMorphWeights(instance, weights, 0)
            }
        }
        materialRuntime?.apply(pose.expressions)
        model.instance.animator.updateBoneMatrices()
        return appliedBoneCount to appliedExpressionCount
    }

    private fun renderBitmap(): Pair<Bitmap, AndroidVrmAlphaProof> {
        readbackBuffer.clear()
        var beganFrame = false
        for (attempt in 0 until 3) {
            if (renderer.beginFrame(swapChain, System.nanoTime())) {
                beganFrame = true
                break
            }
            engine.flushAndWait()
        }
        check(beganFrame) { "Filament rejected the offscreen frame" }

        val readbackComplete = CountDownLatch(1)
        try {
            renderer.render(view)
            renderer.readPixels(
                0,
                0,
                RENDER_WIDTH,
                RENDER_HEIGHT,
                Texture.PixelBufferDescriptor(
                    readbackBuffer,
                    Texture.Format.RGBA,
                    Texture.Type.UBYTE,
                    1,
                    0,
                    0,
                    0,
                    READBACK_CALLBACK_EXECUTOR,
                    Runnable { readbackComplete.countDown() }
                )
            )
        } finally {
            renderer.endFrame()
        }
        engine.flushAndWait()
        check(readbackComplete.await(READBACK_TIMEOUT_MS, TimeUnit.MILLISECONDS)) {
            "Filament VRM readback timed out"
        }

        readbackBuffer.rewind()
        val bitmap = Bitmap.createBitmap(RENDER_WIDTH, RENDER_HEIGHT, Bitmap.Config.ARGB_8888)
        bitmap.copyPixelsFromBuffer(readbackBuffer)
        bitmap.setHasAlpha(true)
        val proof = verifyTransparentModelPixels(bitmap)
        return bitmap.copy(Bitmap.Config.ARGB_8888, false) to proof
    }

    private fun verifyTransparentModelPixels(bitmap: Bitmap): AndroidVrmAlphaProof {
        bitmap.getPixels(pixelProbe, 0, RENDER_WIDTH, 0, 0, RENDER_WIDTH, RENDER_HEIGHT)
        val proof = vrmAlphaProof(pixelProbe, RENDER_WIDTH)
        check(proof.visibleSamples >= MIN_VISIBLE_PIXEL_SAMPLES) { "Filament produced an empty VRM frame" }
        check(proof.proven) { "Filament VRM frame did not preserve a transparent background" }
        return proof
    }

    private fun createDirectionalLight(intensity: Float, x: Float, y: Float, z: Float): Int {
        val entity = entityManager.create()
        LightManager.Builder(LightManager.Type.DIRECTIONAL)
            .color(1f, 1f, 1f)
            .intensity(intensity)
            .direction(x, y, z)
            .castShadows(false)
            .build(engine, entity)
        return entity
    }
}

private class CustomMtoonBinding(
    val renderable: Int,
    val primitive: Int,
    val original: MaterialInstance,
    val replacement: MaterialInstance
)

private class CustomMtoonSwap {
    val instances = linkedMapOf<Int, MaterialInstance>()
    val outlineInstances = linkedMapOf<Int, MaterialInstance>()
    val outlinedRenderables = hashSetOf<Int>()
    val blendOrder = mutableListOf<Pair<MtoonLivePrimitive<Int>, Int>>()
    val materials = linkedMapOf<Int, MtoonCustomMaterial>()
    val labels = hashSetOf<String>()
    val textures = mutableListOf<Texture>()
    val bindings = mutableListOf<CustomMtoonBinding>()
}

private fun MtoonSampler.toFilament(): TextureSampler = TextureSampler(
    TextureSampler.MinFilter.valueOf(minFilter.name),
    TextureSampler.MagFilter.valueOf(magFilter.name),
    TextureSampler.WrapMode.valueOf(wrapS.name),
    TextureSampler.WrapMode.valueOf(wrapT.name),
    TextureSampler.WrapMode.REPEAT
)

private class FilamentVrmMaterialWriter(
    private val instance: MaterialInstance,
    override val mode: VrmWriterMode = VrmWriterMode.UBERSHADER,
    override val label: String = instance.name,
    override val outline: Boolean = false
) : VrmMaterialWriter {
    private val material = instance.material
    override val unlit: Boolean = material.shading == Material.Shading.UNLIT
    override val masked: Boolean = material.blendingMode == Material.BlendingMode.MASKED

    override fun hasParameter(name: String): Boolean = material.hasParameter(name)
    override fun setMatrix(name: String, values: FloatArray) =
        instance.setParameter(name, MaterialInstance.FloatElement.MAT3, values, 0, 1)
    override fun setScalar(name: String, value: Float) = instance.setParameter(name, value)
    override fun setColor(value: List<Float>) =
        instance.setParameter("baseColorFactor", value[0], value[1], value[2], value[3])
    override fun setEmission(value: List<Float>) =
        instance.setParameter("emissiveFactor", value[0], value[1], value[2])
    override fun setVector(name: String, value: List<Float>) = when (value.size) {
        3 -> instance.setParameter(name, value[0], value[1], value[2])
        4 -> instance.setParameter(name, value[0], value[1], value[2], value[3])
        else -> throw IllegalArgumentException("Unsupported VRM material vector $name")
    }
    override fun setMaskThreshold(value: Float) = instance.setMaskThreshold(value)
}

internal data class VrmModelDescriptor(
    val boneNodeIndices: Map<String, Int> = emptyMap(),
    val expressionBinds: Map<String, List<MorphBind>> = emptyMap(),
    val cameraZSign: Double = 1.0,
    val requiresMtoonFallback: Boolean = false,
    val materials: VrmMaterialDescriptor = VrmMaterialDescriptor()
) {
    val morphNodeIndices: Set<Int> = expressionBinds.values.flatten().mapTo(linkedSetOf()) { it.nodeIndex }
    val referencedNodeIndices: Set<Int> = (boneNodeIndices.values + morphNodeIndices).toSet()

    fun requireValidNodeIndices(nodeCount: Int) {
        require(nodeCount > 0) { "VRM model has no scene nodes" }
        require(referencedNodeIndices.all { it in 0 until nodeCount }) { "VRM extension references an invalid scene node" }
    }

    companion object {
        fun parseGlb(modelData: VrmModelData): VrmModelDescriptor = parseJson(extractGlbJson(modelData))

        internal fun parseJson(json: JSONObject): VrmModelDescriptor {
            val extensions = json.optJSONObject("extensions") ?: throw IllegalArgumentException("VRM extension is missing")
            val vrm1 = extensions.optJSONObject("VRMC_vrm")
            if (vrm1 != null) {
                return parseVrm1(json, vrm1).copy(materials = AndroidVrmMtoon.parse(json))
            }
            val vrm0 = extensions.optJSONObject("VRM") ?: throw IllegalArgumentException("VRM extension is missing")
            return parseVrm0(json, vrm0).copy(materials = AndroidVrmMtoon.parse(json))
        }

        private fun parseVrm1(json: JSONObject, vrm: JSONObject): VrmModelDescriptor {
            val bones = linkedMapOf<String, Int>()
            val humanBones = vrm.optJSONObject("humanoid")?.optJSONObject("humanBones")
            humanBones?.keys()?.forEach { bone ->
                val nodeIndex = humanBones.optJSONObject(bone)?.optInt("node", -1) ?: -1
                if (nodeIndex >= 0) {
                    bones[bone.trim()] = nodeIndex
                }
            }

            val expressions = linkedMapOf<String, MutableList<MorphBind>>()
            val expressionRoot = vrm.optJSONObject("expressions")
            listOf("preset", "custom").forEach { groupName ->
                val group = expressionRoot?.optJSONObject(groupName) ?: return@forEach
                group.keys().forEach { rawName ->
                    val name = normalizeExpressionName(rawName)
                    val binds = group.optJSONObject(rawName)?.optJSONArray("morphTargetBinds") ?: return@forEach
                    appendVrm1Binds(expressions.getOrPut(name) { mutableListOf() }, binds)
                }
            }
            return VrmModelDescriptor(
                boneNodeIndices = bones,
                expressionBinds = expressions,
                cameraZSign = 1.0,
                requiresMtoonFallback = usesMtoonMaterials(json, vrm)
            )
        }

        private fun parseVrm0(json: JSONObject, vrm: JSONObject): VrmModelDescriptor {
            val bones = linkedMapOf<String, Int>()
            val humanBones = vrm.optJSONObject("humanoid")?.optJSONArray("humanBones") ?: JSONArray()
            for (index in 0 until humanBones.length()) {
                val bone = humanBones.optJSONObject(index) ?: continue
                val name = bone.optString("bone").trim()
                val nodeIndex = bone.optInt("node", -1)
                if (name.isNotEmpty() && nodeIndex >= 0) {
                    bones[name] = nodeIndex
                }
            }

            val nodes = json.optJSONArray("nodes") ?: JSONArray()
            val nodesByMesh = linkedMapOf<Int, MutableList<Int>>()
            for (nodeIndex in 0 until nodes.length()) {
                val meshIndex = nodes.optJSONObject(nodeIndex)?.optInt("mesh", -1) ?: -1
                if (meshIndex >= 0) {
                    nodesByMesh.getOrPut(meshIndex) { mutableListOf() }.add(nodeIndex)
                }
            }

            val expressions = linkedMapOf<String, MutableList<MorphBind>>()
            val groups = vrm.optJSONObject("blendShapeMaster")?.optJSONArray("blendShapeGroups") ?: JSONArray()
            for (index in 0 until groups.length()) {
                val group = groups.optJSONObject(index) ?: continue
                val preset = normalizeExpressionName(group.optString("presetName"))
                val name = if (preset.isNotBlank() && preset != "unknown") preset else normalizeExpressionName(group.optString("name"))
                if (name.isBlank() || name == "unknown") {
                    continue
                }
                val target = expressions.getOrPut(name) { mutableListOf() }
                val binds = group.optJSONArray("binds") ?: continue
                for (bindIndex in 0 until binds.length()) {
                    val bind = binds.optJSONObject(bindIndex) ?: continue
                    val meshIndex = bind.optInt("mesh", -1)
                    val targetIndex = bind.optInt("index", -1)
                    val weight = (bind.optDouble("weight", 100.0) / 100.0).toFloat().coerceIn(0f, 1f)
                    if (meshIndex < 0 || targetIndex < 0) {
                        continue
                    }
                    nodesByMesh[meshIndex].orEmpty().forEach { nodeIndex ->
                        target.add(MorphBind(nodeIndex, targetIndex, weight))
                    }
                }
            }
            return VrmModelDescriptor(
                boneNodeIndices = bones,
                expressionBinds = expressions,
                cameraZSign = -1.0,
                requiresMtoonFallback = vrm.optJSONArray("materialProperties")?.length()?.let { it > 0 } == true
            )
        }

        private fun usesMtoonMaterials(json: JSONObject, vrm: JSONObject): Boolean {
            val extensionsUsed = json.optJSONArray("extensionsUsed") ?: JSONArray()
            for (index in 0 until extensionsUsed.length()) {
                if (extensionsUsed.optString(index) == "VRMC_materials_mtoon") {
                    return true
                }
            }
            val materials = json.optJSONArray("materials") ?: JSONArray()
            for (index in 0 until materials.length()) {
                if (materials.optJSONObject(index)?.optJSONObject("extensions")?.has("VRMC_materials_mtoon") == true) {
                    return true
                }
            }
            return vrm.has("materials")
        }

        private fun appendVrm1Binds(target: MutableList<MorphBind>, binds: JSONArray) {
            for (index in 0 until binds.length()) {
                val bind = binds.optJSONObject(index) ?: continue
                val nodeIndex = bind.optInt("node", -1)
                val targetIndex = bind.optInt("index", -1)
                val weight = bind.optDouble("weight", 1.0).toFloat().coerceIn(0f, 1f)
                if (nodeIndex >= 0 && targetIndex >= 0) {
                    target.add(MorphBind(nodeIndex, targetIndex, weight))
                }
            }
        }
    }
}

internal object VrmNodeEntityResolver {
    fun resolve(
        nodeLookupNames: Map<Int, String>,
        allowedEntities: Set<Int>,
        entitiesForName: (String) -> IntArray
    ): Map<Int, Int> = buildMap {
        nodeLookupNames.toSortedMap().forEach { (nodeIndex, nodeName) ->
            val candidates = entitiesForName(nodeName).filter(allowedEntities::contains)
            require(candidates.size == 1) {
                "Prepared VRM node $nodeIndex must resolve to exactly one scene entity"
            }
            put(nodeIndex, candidates.single())
        }
        require(values.toSet().size == size) { "VRM rig nodes do not map to unique scene entities" }
    }
}

internal data class MorphBind(
    val nodeIndex: Int,
    val targetIndex: Int,
    val weight: Float
)

internal data class BoneRotation(
    val x: Float,
    val y: Float,
    val z: Float
)

internal data class VrmPoseData(
    val rotations: Map<String, BoneRotation> = emptyMap(),
    val expressions: Map<String, Float> = emptyMap(),
    val rootOffsetX: Float = 0f,
    val rootOffsetY: Float = 0f,
    val rootOffsetZ: Float = 0f
) {
    companion object {
        fun parse(rawJson: String): VrmPoseData {
            if (rawJson.isBlank()) {
                return VrmPoseData()
            }
            val json = JSONObject(rawJson)
            val schemaVersion = json.optInt("schemaVersion", 1)
            require(schemaVersion == 1) { "Unsupported VRM pose schema" }
            require(json.optString("rotationUnit", "degrees") == "degrees") { "Unsupported VRM rotation unit" }
            require(json.optString("rotationOrder", "XYZ") == "XYZ") { "Unsupported VRM rotation order" }
            require(json.optString("rootOffsetUnit", "model-height") == "model-height") { "Unsupported VRM root offset unit" }

            val rotations = linkedMapOf<String, BoneRotation>()
            val rotationArray = json.optJSONArray("humanoidRotations") ?: JSONArray()
            for (index in 0 until rotationArray.length()) {
                val rotation = rotationArray.optJSONObject(index) ?: continue
                val bone = rotation.optString("bone").trim()
                if (bone.isNotEmpty()) {
                    rotations[bone] = BoneRotation(
                        rotation.optDouble("x", 0.0).toFloat().coerceIn(-180f, 180f),
                        rotation.optDouble("y", 0.0).toFloat().coerceIn(-180f, 180f),
                        rotation.optDouble("z", 0.0).toFloat().coerceIn(-180f, 180f)
                    )
                }
            }

            val expressions = linkedMapOf<String, Float>()
            json.optJSONObject("expressions")?.let { expressionObject ->
                expressionObject.keys().forEach { rawName ->
                    val raw = expressionObject.opt(rawName)
                    if (raw is Number) {
                        val weight = raw.toDouble()
                        if (weight.isFinite()) expressions[normalizeExpressionName(rawName)] = weight.coerceIn(0.0, 1.0).toFloat()
                    }
                }
            }
            val root = json.optJSONObject("rootOffset")
            return VrmPoseData(
                rotations = rotations,
                expressions = expressions,
                rootOffsetX = root?.optDouble("x", 0.0)?.toFloat()?.coerceIn(-0.25f, 0.25f) ?: 0f,
                rootOffsetY = root?.optDouble("y", 0.0)?.toFloat()?.coerceIn(-0.25f, 0.25f) ?: 0f,
                rootOffsetZ = root?.optDouble("z", 0.0)?.toFloat()?.coerceIn(-0.25f, 0.25f) ?: 0f
            )
        }
    }
}

internal object AndroidVrmMath {
    fun identityMatrix(): FloatArray = floatArrayOf(
        1f, 0f, 0f, 0f,
        0f, 1f, 0f, 0f,
        0f, 0f, 1f, 0f,
        0f, 0f, 0f, 1f
    )

    fun rotationMatrixXyz(xDegrees: Float, yDegrees: Float, zDegrees: Float): FloatArray {
        val x = xDegrees * PI.toFloat() / 180f
        val y = yDegrees * PI.toFloat() / 180f
        val z = zDegrees * PI.toFloat() / 180f
        val rx = floatArrayOf(
            1f, 0f, 0f, 0f,
            0f, cos(x), sin(x), 0f,
            0f, -sin(x), cos(x), 0f,
            0f, 0f, 0f, 1f
        )
        val ry = floatArrayOf(
            cos(y), 0f, -sin(y), 0f,
            0f, 1f, 0f, 0f,
            sin(y), 0f, cos(y), 0f,
            0f, 0f, 0f, 1f
        )
        val rz = floatArrayOf(
            cos(z), sin(z), 0f, 0f,
            -sin(z), cos(z), 0f, 0f,
            0f, 0f, 1f, 0f,
            0f, 0f, 0f, 1f
        )
        return multiply(multiply(rz, ry), rx)
    }

    fun multiply(left: FloatArray, right: FloatArray): FloatArray {
        require(left.size == 16 && right.size == 16) { "Matrices must be 4x4" }
        val result = FloatArray(16)
        for (column in 0 until 4) {
            for (row in 0 until 4) {
                var value = 0f
                for (index in 0 until 4) {
                    value += left[index * 4 + row] * right[column * 4 + index]
                }
                result[column * 4 + row] = value
            }
        }
        return result
    }
}

internal data class VrmModelData(
    val bytes: ByteArray,
    val size: Int
) {
    fun asBuffer(): ByteBuffer = ByteBuffer.wrap(bytes, 0, size).slice().order(ByteOrder.nativeOrder())
}

internal data class PreparedVrmModel(
    val modelData: VrmModelData,
    val descriptor: VrmModelDescriptor,
    val nodeLookupNames: Map<Int, String>,
    val materialLookupNames: Map<Int, String>,
    val gltf: JSONObject = JSONObject()
)

internal fun prepareVrmModelForFilament(modelData: VrmModelData): PreparedVrmModel {
    val json = extractGlbJson(modelData)
    val descriptor = VrmModelDescriptor.parseJson(json)
    val nodes = json.optJSONArray("nodes") ?: JSONArray()
    descriptor.requireValidNodeIndices(nodes.length())

    val existingNames = buildSet {
        for (index in 0 until nodes.length()) {
            nodes.optJSONObject(index)?.optString("name")?.takeIf(String::isNotBlank)?.let(::add)
        }
    }
    var namespaceIndex = 0
    var namespace: String
    do {
        namespace = "__mobile_live_vrm_${namespaceIndex++}_"
    } while (descriptor.referencedNodeIndices.any { nodeIndex -> "$namespace$nodeIndex" in existingNames })

    val nodeLookupNames = descriptor.referencedNodeIndices
        .sorted()
        .associateWith { nodeIndex ->
            val node = nodes.optJSONObject(nodeIndex)
                ?: throw IllegalArgumentException("VRM node $nodeIndex is invalid")
            "$namespace$nodeIndex".also { internalName -> node.put("name", internalName) }
        }
    val materialLookupNames = AndroidVrmMtoon.assignLabels(json, descriptor.materials)
    val customSwapSource = AndroidVrmMtoon.sourceForCustomSwap(json, materialLookupNames)
    val preparedData = if (nodeLookupNames.isEmpty() && materialLookupNames.isEmpty()) {
        modelData
    } else {
        replaceGlbJsonChunk(modelData, json)
    }
    return PreparedVrmModel(preparedData, descriptor, nodeLookupNames, materialLookupNames, customSwapSource)
}

internal fun replaceGlbJsonChunk(modelData: VrmModelData, json: JSONObject): VrmModelData {
    val (declaredLength, previousJsonLength) = glbJsonBounds(modelData)
    val previousRemainderOffset = GLB_HEADER_BYTES + previousJsonLength
    val jsonBytes = json.toString().toByteArray(StandardCharsets.UTF_8)
    val remainderLength = declaredLength - previousRemainderOffset
    val (preparedJsonLength, preparedLength) = preparedGlbLengths(jsonBytes.size.toLong(), remainderLength.toLong())
    val preparedRemainderOffset = GLB_HEADER_BYTES + preparedJsonLength
    val target = ByteArray(preparedLength)
    System.arraycopy(modelData.bytes, previousRemainderOffset, target, preparedRemainderOffset, remainderLength)
    target.fill(' '.code.toByte(), GLB_HEADER_BYTES, preparedRemainderOffset)
    System.arraycopy(jsonBytes, 0, target, GLB_HEADER_BYTES, jsonBytes.size)
    ByteBuffer.wrap(target).order(ByteOrder.LITTLE_ENDIAN).apply {
        putInt(GLB_MAGIC)
        putInt(GLB_VERSION)
        putInt(preparedLength)
        putInt(preparedJsonLength)
        putInt(GLB_JSON_CHUNK_TYPE)
    }
    return VrmModelData(target, preparedLength)
}

internal fun preparedGlbLengths(jsonLength: Long, remainderLength: Long): Pair<Int, Int> {
    require(jsonLength in 1..MAX_VRM_JSON_BYTES.toLong()) { "Prepared VRM JSON exceeds the mobile render limit" }
    val padded = (jsonLength + 3L) and -4L
    require(padded <= MAX_VRM_JSON_BYTES) { "Prepared VRM JSON exceeds the mobile render limit" }
    val headerAndJson = GLB_HEADER_BYTES + padded
    require(remainderLength in 0..(MAX_VRM_MODEL_BYTES - headerAndJson)) {
        "Prepared VRM model exceeds the mobile render limit"
    }
    return padded.toInt() to (headerAndJson + remainderLength).toInt()
}

private fun glbJsonBounds(modelData: VrmModelData): Pair<Int, Int> {
    require(modelData.size in GLB_HEADER_BYTES..minOf(modelData.bytes.size, MAX_VRM_MODEL_BYTES)) { "Invalid GLB size" }
    val header = ByteBuffer.wrap(modelData.bytes, 0, modelData.size).order(ByteOrder.LITTLE_ENDIAN)
    require(header.int == GLB_MAGIC) { "VRM model is not a GLB file" }
    require(header.int == GLB_VERSION) { "Unsupported GLB version" }
    val declaredLength = header.int.toLong() and 0xFFFF_FFFFL
    val jsonLength = header.int.toLong() and 0xFFFF_FFFFL
    val jsonType = header.int
    require(declaredLength in GLB_HEADER_BYTES.toLong()..modelData.size.toLong()) { "Invalid GLB length" }
    require(jsonLength in 1..MAX_VRM_JSON_BYTES.toLong() && jsonLength % 4 == 0L &&
        GLB_HEADER_BYTES + jsonLength <= declaredLength) { "Invalid GLB JSON chunk" }
    require(jsonType == GLB_JSON_CHUNK_TYPE) { "GLB JSON chunk is missing" }
    var chunk = GLB_HEADER_BYTES + jsonLength
    while (chunk < declaredLength) {
        require(chunk + 8 <= declaredLength) { "Truncated GLB chunk header" }
        val size = header.getInt(chunk.toInt()).toLong() and 0xFFFF_FFFFL
        require(size % 4 == 0L && chunk + 8 + size <= declaredLength) { "Invalid GLB chunk length" }
        chunk += 8 + size
    }
    return declaredLength.toInt() to jsonLength.toInt()
}

internal fun extractGlbJson(modelData: VrmModelData): JSONObject {
    val (_, jsonLength) = glbJsonBounds(modelData)
    val jsonText = String(modelData.bytes, GLB_HEADER_BYTES, jsonLength, StandardCharsets.UTF_8)
        .trimEnd('\u0000', ' ', '\n', '\r', '\t')
    return JSONObject(jsonText)
}

private fun openModelInputStream(context: Context, rawUri: String): InputStream {
    val uri = Uri.parse(rawUri)
    return when (uri.scheme?.lowercase(Locale.US)) {
        "content" -> context.contentResolver.openInputStream(uri)
            ?: throw IllegalArgumentException("VRM model URI could not be opened")
        "file" -> FileInputStream(File(requireNotNull(uri.path)))
        null, "" -> FileInputStream(File(rawUri))
        else -> throw IllegalArgumentException("Unsupported VRM model URI scheme")
    }
}

private fun readModelData(input: InputStream): VrmModelData {
    var bytes = ByteArray(256 * 1024)
    var total = 0
    while (true) {
        if (total == bytes.size) {
            if (bytes.size == MAX_VRM_MODEL_BYTES) {
                require(input.read() < 0) { "VRM model exceeds the mobile render limit" }
                break
            }
            bytes = bytes.copyOf((bytes.size * 2).coerceAtMost(MAX_VRM_MODEL_BYTES))
        }
        val read = input.read(bytes, total, bytes.size - total)
        if (read < 0) {
            break
        }
        if (read == 0) {
            continue
        }
        total += read
        require(total <= MAX_VRM_MODEL_BYTES) { "VRM model exceeds the mobile render limit" }
    }
    return VrmModelData(bytes, total)
}

private const val RENDERER_BACKEND = "filament-opengl-es"
private val READBACK_CALLBACK_EXECUTOR = Executor { callback -> callback.run() }
private const val RENDER_WIDTH = 512
private const val RENDER_HEIGHT = 768
private const val CAMERA_VERTICAL_FOV_DEGREES = 32.0
private const val FAILURE_RETRY_DELAY_MS = 3_000L
private const val MIN_RENDER_INTERVAL_MS = 180L
private const val MAX_AUTOMATIC_RETRY_ATTEMPTS = 3
private const val MAX_PENDING_REQUEST_COUNT = 2
private const val MAX_SOURCE_STATE_COUNT = 2
private const val READBACK_TIMEOUT_MS = 3_000L
private const val MAX_VRM_SOURCE_COUNT = 1
private const val MAX_VRM_MODEL_BYTES = 80 * 1024 * 1024
internal const val MAX_VRM_JSON_BYTES = 16 * 1024 * 1024
private const val GLB_HEADER_BYTES = 20
private const val GLB_MAGIC = 0x46546C67
private const val GLB_VERSION = 2
private const val GLB_JSON_CHUNK_TYPE = 0x4E4F534A
internal const val PIXEL_SAMPLE_STEP = 16
internal const val MIN_VISIBLE_PIXEL_SAMPLES = 16
