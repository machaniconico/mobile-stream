package com.mobilelivecaster.streaming

import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

internal data class AndroidLive2DRenderLimits(
    val width: Int = 512,
    val height: Int = 768,
    val maxSourceCount: Int = 1,
    val maxSourceStateCount: Int = 2,
    val maxPendingRequestCount: Int = 2,
    val minRenderIntervalMs: Long = 180L,
    val failureRetryDelayMs: Long = 3_000L
)

internal data class AndroidLive2DSourceReference(val id: String, val modelJsonUri: String)

internal data class AndroidLive2DRendererEvidence(
    val backendAvailable: Boolean = false,
    val status: String = "unavailable",
    val backend: String = "none",
    val modelLoadedCount: Int = 0,
    val renderedSourceCount: Int = 0,
    val renderMissingCount: Int = 0,
    val renderFailureCount: Int = 0,
    val renderAttemptCount: Long = 0L,
    val renderSuccessCount: Long = 0L,
    val renderedPixelCount: Long = 0L,
    val poseAppliedSourceCount: Int = 0,
    val coalescedRequestCount: Long = 0L,
    val lastRenderDurationMs: Long = 0L,
    val maxRenderDurationMs: Long = 0L,
    val lastFailureCode: String = "none"
)

// The supplied executor must run its tasks serially on one thread.
internal class AndroidLive2DRenderCoordinator<F : Any>(
    private val backendFactory: Live2DRenderBackendFactory<F>,
    private val executor: ScheduledExecutorService,
    private val limits: AndroidLive2DRenderLimits = AndroidLive2DRenderLimits(),
    private val nowMs: () -> Long
) {
    private class SourceState<F : Any>(val modelJsonUri: String) {
        var requestedPoseJson = ""
        var renderedPoseJson: String? = null
        var outcome: Live2DRenderOutcome<F>? = null
        var status = "loading"
        var failedAtMs = 0L
    }

    private data class PendingRender<F : Any>(
        val request: Live2DRenderRequest,
        val source: SourceState<F>
    )

    private val stateLock = Any()
    private var generation = 1L
    private val sourceStates = mutableMapOf<String, SourceState<F>>()
    private val pendingRequests = AndroidVrmPendingRequestQueue<PendingRender<F>>(limits.maxPendingRequestCount)
    private val sourceRecency = AndroidVrmSourceRecency(limits.maxSourceStateCount)
    private val telemetry = AndroidVrmRenderTelemetry()
    private val frameReadyNotifier = AndroidVrmFrameReadyNotifier()
    private val backendName = backendFactory.backendName
    private var workerScheduled = false
    private var lastRenderCompletedAtMs: Long? = null

    // Accessed only on the executor thread.
    private var backend: Live2DRenderBackend<F>? = null

    fun setFrameReadyListener(listener: (() -> Unit)?) {
        frameReadyNotifier.setListener(listener)
    }

    fun frameFor(sourceId: String, modelJsonUri: String, poseJson: String): F? = synchronized(stateLock) {
        val model = modelJsonUri.trim()
        if (sourceId.isBlank() || model.isEmpty()) {
            evictSourceLocked(sourceId)
            return@synchronized null
        }

        val pose = poseJson.trim()
        val current = sourceStates[sourceId]
        val needsRender = VrmRenderRetryPolicy.shouldSchedule(
            currentModelUri = current?.modelJsonUri,
            currentPoseJson = current?.requestedPoseJson,
            currentStatus = current?.status,
            lastAttemptAtMs = current?.failedAtMs ?: 0L,
            nextModelUri = model,
            nextPoseJson = pose,
            nowMs = nowMs(),
            retryDelayMs = limits.failureRetryDelayMs
        )
        val source = current?.takeIf { it.modelJsonUri == model } ?: SourceState<F>(model).also {
            sourceStates[sourceId] = it
        }
        source.requestedPoseJson = pose
        sourceRecency.touch(sourceId)?.let(::evictSourceLocked)

        if (needsRender) {
            source.status = VrmRenderRetryPolicy.statusForScheduledAttempt(source.status)
            val request = Live2DRenderRequest(sourceId, model, pose, limits.width, limits.height)
            val offer = pendingRequests.offer(sourceId, PendingRender(request, source))
            if (offer.replaced != null) telemetry.recordCoalescedRequest()
            offer.evicted?.let { evictSourceLocked(it.request.sourceId) }
            scheduleWorkerLocked()
        }

        source.outcome?.frame
    }

    fun evidenceFor(sources: List<AndroidLive2DSourceReference>): AndroidLive2DRendererEvidence =
        synchronized(stateLock) {
            val matching = sources.mapNotNull { reference ->
                sourceStates[reference.id]?.takeIf { it.modelJsonUri == reference.modelJsonUri.trim() }
            }
            val rendered = matching.mapNotNull { state ->
                state.outcome?.takeIf {
                    state.status == "ready" && state.renderedPoseJson == state.requestedPoseJson
                }
            }
            val failureCount = matching.count { it.status == "failed" } +
                (sources.size - limits.maxSourceCount).coerceAtLeast(0)
            val status = when {
                sources.isEmpty() -> "not-required"
                failureCount > 0 -> "failed"
                rendered.size == sources.size -> "ready"
                else -> "loading"
            }
            val counters = telemetry.snapshot()
            AndroidLive2DRendererEvidence(
                backendAvailable = true,
                status = status,
                backend = backendName,
                modelLoadedCount = matching.count { it.outcome != null },
                renderedSourceCount = rendered.size,
                renderMissingCount = sources.size - rendered.size,
                renderFailureCount = failureCount,
                renderAttemptCount = counters.renderAttemptCount,
                renderSuccessCount = counters.renderSuccessCount,
                renderedPixelCount = rendered.sumOf { it.visiblePixelCount },
                poseAppliedSourceCount = rendered.count { it.appliedParameterCount > 0 },
                coalescedRequestCount = counters.coalescedRequestCount,
                lastRenderDurationMs = counters.lastRenderDurationMs,
                maxRenderDurationMs = counters.maxRenderDurationMs,
                lastFailureCode = counters.lastFailureCode
            )
        }

    fun release() {
        synchronized(stateLock) {
            generation++
            pendingRequests.clear()
            sourceStates.clear()
            sourceRecency.clear()
            telemetry.reset()
            // Submit destruction before another caller can schedule work for the new generation.
            executor.execute(::destroyBackend)
        }
    }

    private fun evictSourceLocked(sourceId: String) {
        sourceStates.remove(sourceId)
        pendingRequests.remove(sourceId)
        sourceRecency.remove(sourceId)
    }

    private fun scheduleWorkerLocked() {
        if (workerScheduled || !pendingRequests.isNotEmpty()) return
        val workerGeneration = generation
        val delayMs = lastRenderCompletedAtMs?.let { completedAt ->
            (limits.minRenderIntervalMs - (nowMs() - completedAt)).coerceAtLeast(0L)
        } ?: 0L
        workerScheduled = true
        executor.schedule({ runWorker(workerGeneration) }, delayMs, TimeUnit.MILLISECONDS)
    }

    private fun runWorker(workerGeneration: Long) {
        val pending = synchronized(stateLock) {
            // A worker queued before release must leave new requests for a worker queued after destruction.
            if (workerGeneration != generation) null else pendingRequests.poll()?.also {
                telemetry.recordAttempt()
            }
        }
        try {
            pending?.let { render(it, workerGeneration) }
        } finally {
            synchronized(stateLock) {
                if (pending != null) lastRenderCompletedAtMs = nowMs()
                workerScheduled = false
                scheduleWorkerLocked()
            }
        }
    }

    private fun render(pending: PendingRender<F>, workerGeneration: Long) {
        val startedAtNanos = System.nanoTime()
        val result = runCatching {
            val activeBackend = backend ?: backendFactory.create().also { backend = it }
            activeBackend.render(pending.request)
        }
        val duration = AndroidVrmRenderTelemetry.elapsedDurationMs(startedAtNanos, System.nanoTime())
        val error = result.exceptionOrNull()
        if (error != null) destroyBackend()

        synchronized(stateLock) {
            if (workerGeneration != generation) return
            if (error == null) {
                telemetry.recordSuccess(duration)
            } else {
                telemetry.recordFailure(duration, AndroidVrmRenderFailureClassifier.codeFor(error))
            }

            val sourceId = pending.request.sourceId
            val source = pending.source
            if (sourceStates[sourceId] !== source) return
            if (error == null) {
                source.outcome = result.getOrThrow()
                source.renderedPoseJson = pending.request.poseJson
                source.status = "ready"
            } else {
                source.outcome = null
                source.renderedPoseJson = null
                source.status = "failed"
                source.failedAtMs = nowMs()
                pendingRequests.remove(sourceId)
            }
        }
        frameReadyNotifier.notifySafely()
    }

    private fun destroyBackend() {
        val activeBackend = backend ?: return
        backend = null
        runCatching { activeBackend.destroy() }
    }
}

internal fun mergeLive2DRendererEvidence(
    poseSummary: AndroidLive2DPoseSummary,
    evidence: AndroidLive2DRendererEvidence,
    sdk: Live2DNativeSdkStatus
): AndroidLive2DPoseSummary {
    val sourceCount = poseSummary.sourceCount
    val unavailableStatus = if (sdk.available) "sdk-bound-renderer-missing" else "unavailable"
    val activeEvidence = evidence.takeIf { sourceCount > 0 && it.backendAvailable }
        ?: AndroidLive2DRendererEvidence(renderMissingCount = sourceCount)
    val status = when {
        sourceCount == 0 -> "not-required"
        !activeEvidence.backendAvailable -> unavailableStatus
        activeEvidence.status == "ready" &&
            (!sdk.available || activeEvidence.backend != Live2DRenderBackendNames.CUBISM_OPENGLES) -> unavailableStatus
        else -> activeEvidence.status
    }
    val backend = when {
        activeEvidence.backendAvailable -> activeEvidence.backend
        sourceCount > 0 && sdk.available -> "cubism-native-opengles-binding"
        else -> "none"
    }
    return poseSummary.copy(
        rendererStatus = status,
        rendererBackend = backend,
        sdkAvailable = sdk.available,
        sdkCoreVersion = sdk.coreVersion,
        sdkFingerprintVerified = sdk.fingerprint.matches(Regex("^[0-9a-f]{64}$")),
        sdkMode = sdk.mode,
        sdkReleaseTrustVerified = sdk.releaseTrustVerified,
        modelLoadedCount = activeEvidence.modelLoadedCount,
        renderedSourceCount = activeEvidence.renderedSourceCount,
        renderMissingCount = activeEvidence.renderMissingCount,
        renderFailureCount = activeEvidence.renderFailureCount,
        renderAttemptCount = activeEvidence.renderAttemptCount,
        renderSuccessCount = activeEvidence.renderSuccessCount,
        renderedPixelCount = activeEvidence.renderedPixelCount,
        poseAppliedSourceCount = activeEvidence.poseAppliedSourceCount,
        renderCoalescedRequestCount = activeEvidence.coalescedRequestCount,
        lastRenderDurationMs = activeEvidence.lastRenderDurationMs,
        maxRenderDurationMs = activeEvidence.maxRenderDurationMs,
        lastRenderFailureCode = activeEvidence.lastFailureCode
    )
}
