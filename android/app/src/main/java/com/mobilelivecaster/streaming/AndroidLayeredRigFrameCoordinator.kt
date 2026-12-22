package com.mobilelivecaster.streaming

import java.io.File
import java.util.concurrent.CancellationException
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

internal data class AndroidLayeredRigFrameLimits(
    val width: Int = 384,
    val height: Int = 384,
    val minRenderIntervalMs: Long = 66L,
    val failureRetryDelayMs: Long = 3_000L,
)

internal fun interface LayeredRigModelLoader {
    /** Worker only. Failures throw [LayeredRigLoadException]; cancellation throws [CancellationException]. */
    fun load(directory: File, isCancelled: () -> Boolean): AndroidLayeredRigModel
}

internal class LayeredRigGpuException(val code: String, cause: Throwable? = null) : RuntimeException(code, cause)

/** Every method runs on the coordinator's worker. */
internal interface LayeredRigFrameBackend<F : Any> {
    fun load(model: AndroidLayeredRigModel)

    /** Returns a new, immutable frame on every call. */
    fun render(pose: AndroidLayeredRigPose, seconds: Double, sway: RigSway = RigSway.zero): F

    fun destroy()
}

internal fun interface LayeredRigFrameBackendFactory<F : Any> {
    fun create(width: Int, height: Int, eglGeneration: Long): LayeredRigFrameBackend<F>
}

/** Published frame plus the source token it was rendered for. Read through one volatile field only. */
internal class LayeredRigPublishedFrame<F : Any>(val token: Long, val frame: F)

internal class LayeredRigFrameSource<F : Any> internal constructor(
    private val coordinator: AndroidLayeredRigFrameCoordinator<F>,
    private val token: Long,
) {
    /** Lock-free and non-blocking: a single volatile read. Null once the source is replaced, failed or released. */
    fun latestFrame(): F? = coordinator.publishedFrame()?.takeIf { it.token == token }?.frame
}

internal data class AndroidLayeredRigWorkerEvidence(
    val status: String = "idle",
    val failureCode: String = "none",
    val modelLoaded: Boolean = false,
    val framePublished: Boolean = false,
    val loadAttemptCount: Long = 0,
    val renderAttemptCount: Long = 0,
    val renderSuccessCount: Long = 0,
    val coalescedPoseCount: Long = 0,
    val staleDiscardCount: Long = 0,
    val generation: Long = 1,
    val eglGeneration: Long = 0,
)

/**
 * Serialises model loads and worker renders on one executor thread. Callers never wait for the worker: every
 * public method only touches state under [lock], and no I/O, GL, listener call or foreign lock happens inside it.
 */
internal class AndroidLayeredRigFrameCoordinator<F : Any>(
    private val modelLoader: LayeredRigModelLoader,
    private val backendFactory: LayeredRigFrameBackendFactory<F>,
    private val executor: ScheduledExecutorService,
    private val limits: AndroidLayeredRigFrameLimits = AndroidLayeredRigFrameLimits(),
    private val nowMs: () -> Long,
    private val discardFrame: (F) -> Unit = {},
    private val lock: Any = Any(),
    private val beforePass: () -> Unit = {},
    private val nowUs: () -> Long = { nowMs() * 1_000L },
) {
    private class Slot(
        val token: Long,
        val binding: LayeredRigBinding,
        var sourceId: String?,
        var renderToken: Long,
    ) {
        var model: AndroidLayeredRigModel? = null
        var pendingPose: AndroidLayeredRigPose? = null
        var continuationPose: AndroidLayeredRigPose? = null
        var motion = AndroidLayeredRigSecondaryMotion()
        var motionEglGeneration = 0L
        var hasCanvasRequest = false
        var failedAtMs: Long? = null
        var firstFramePublished = false

        /** Bumped by every failure, so a pass started before a failure can never commit after its retry. */
        var attempt = 0L
    }

    private class Schedule(val generation: Long, val delayMs: Long, val delayedAfterRenderMs: Long? = null)

    /** The render token tracks source changes independently of the load and failure attempt. */
    private class Pass(val generation: Long, val token: Long, val attempt: Long, val renderToken: Long)

    @Volatile
    private var listener: (() -> Unit)? = null

    @Volatile
    private var published: LayeredRigPublishedFrame<F>? = null

    @Volatile
    // This also serves as the release epoch. Only release() advances it.
    private var generation = 1L

    @Volatile
    private var slotToken = 0L

    @Volatile
    private var eglGeneration = 0L

    // Guarded by lock.
    private var slot: Slot? = null
    private var retired = false
    private var nextToken = 0L
    private var nextRenderToken = 0L
    private var scheduled = false

    /** The pass running on the worker. Requests for its slot made meanwhile are scheduled by [finishPass]. */
    private var running: Pass? = null
    private var lastRenderStartMs: Long? = null
    private var status = "idle"
    private var failureCode = "none"
    private var loadAttemptCount = 0L
    private var renderAttemptCount = 0L
    private var renderSuccessCount = 0L
    private var coalescedPoseCount = 0L
    private var staleDiscardCount = 0L

    // Worker confined.
    private var backend: LayeredRigFrameBackend<F>? = null
    private var backendEglGeneration = 0L
    private var backendGeneration = 0L
    private var backendModel: AndroidLayeredRigModel? = null

    internal fun publishedFrame(): LayeredRigPublishedFrame<F>? = published

    fun setFrameReadyListener(listener: (() -> Unit)?) {
        this.listener = listener
    }

    fun modelFor(binding: LayeredRigBinding, sourceId: String? = null): AndroidLayeredRigModel? {
        val schedule: Schedule
        synchronized(lock) {
            if (retired) return null
            val current = slotFor(binding, sourceId)
            current.model?.let { return it }
            if (!admit(current) || scheduled || isRunning(current)) return null
            scheduled = true
            schedule = Schedule(generation, 0L)
        }
        enqueue(schedule)
        return null
    }

    fun submit(
        binding: LayeredRigBinding, pose: AndroidLayeredRigPose, sourceId: String? = null,
    ): LayeredRigFrameSource<F> {
        val token: Long
        var schedule: Schedule? = null
        synchronized(lock) {
            if (retired) return LayeredRigFrameSource(this, 0L)
            val current = slotFor(binding, sourceId)
            current.hasCanvasRequest = true
            token = current.renderToken
            if (admit(current)) {
                if (current.pendingPose != null) coalescedPoseCount += 1
                current.pendingPose = pose
                // A running pass (for example the first load) schedules the follow-up itself once its render has
                // started, so the minimum interval is measured from that render rather than from a stale value.
                if (!scheduled && !isRunning(current)) {
                    scheduled = true
                    schedule = scheduleRender()
                }
            }
        }
        schedule?.let(::enqueue)
        return LayeredRigFrameSource(this, token)
    }

    fun clearCanvasSource() {
        synchronized(lock) {
            if (slot?.hasCanvasRequest != true) return
            slot = null
            slotToken = 0L
            published = null
            status = "idle"
            failureCode = "none"
        }
    }

    fun canvasSnapshot(binding: LayeredRigBinding, sourceId: String): F? = synchronized(lock) {
        val current = slot ?: return null
        if (current.binding != binding || current.sourceId != sourceId) return null
        published?.takeIf { it.token == current.renderToken }?.frame
    }

    fun notifyEglContextLost() {
        val lostGeneration: Long
        var notify = false
        synchronized(lock) {
            eglGeneration += 1
            lostGeneration = eglGeneration
            published = null
            slot?.let { notify = failSlot(it, "E_RIG_EGL_CONTEXT_LOST") }
        }
        execute { destroyBackendIf { backendEglGeneration < lostGeneration } }
        if (notify) notifyListener()
    }

    fun evidence(): AndroidLayeredRigWorkerEvidence = synchronized(lock) {
        val current = slot
        AndroidLayeredRigWorkerEvidence(
            status = status,
            failureCode = failureCode,
            modelLoaded = current?.model != null,
            framePublished = current != null && published?.token == current.renderToken,
            loadAttemptCount = loadAttemptCount,
            renderAttemptCount = renderAttemptCount,
            renderSuccessCount = renderSuccessCount,
            coalescedPoseCount = coalescedPoseCount,
            staleDiscardCount = staleDiscardCount,
            generation = generation,
            eglGeneration = eglGeneration,
        )
    }

    fun release() {
        execute(invalidate())
    }

    /** Advances the epoch synchronously and returns the corresponding worker-only cleanup. */
    fun invalidate(retire: Boolean = false): () -> Unit {
        val releasedGeneration: Long
        synchronized(lock) {
            if (retire) retired = true
            generation += 1
            releasedGeneration = generation
            slot = null
            slotToken = 0L
            published = null
            scheduled = false
            status = "idle"
            failureCode = "none"
            loadAttemptCount = 0L
            renderAttemptCount = 0L
            renderSuccessCount = 0L
            coalescedPoseCount = 0L
            staleDiscardCount = 0L
        }
        return { destroyBackendIf { backendGeneration < releasedGeneration } }
    }

    // ---- lock helpers -------------------------------------------------------------------------

    private fun slotFor(binding: LayeredRigBinding, sourceId: String?): Slot {
        val previous = slot?.takeIf { it.binding == binding }
        if (previous != null) {
            if (previous.sourceId != sourceId) {
                previous.sourceId = sourceId
                previous.renderToken = ++nextRenderToken
                previous.pendingPose = null
                previous.continuationPose = null
                previous.motion = AndroidLayeredRigSecondaryMotion()
                previous.motionEglGeneration = 0L
                previous.hasCanvasRequest = false
                previous.firstFramePublished = false
                published = null
            }
            return previous
        }
        nextToken += 1
        val created = Slot(nextToken, binding, sourceId, ++nextRenderToken)
        slot = created
        slotToken = created.token
        published = null
        status = "loading"
        failureCode = "none"
        return created
    }

    /** False while the slot is inside its failure backoff. The first request after it starts one retry. */
    private fun admit(current: Slot): Boolean {
        val failedAt = current.failedAtMs ?: return true
        if (nowMs() - failedAt < limits.failureRetryDelayMs) return false
        current.failedAtMs = null
        status = "loading"
        failureCode = "none"
        return true
    }

    /** Returns true when this is a transition into `failed` and the listener must be told. */
    private fun failSlot(current: Slot, code: String): Boolean {
        val transition = status != "failed"
        current.model = null
        current.pendingPose = null
        current.continuationPose = null
        current.motion = AndroidLayeredRigSecondaryMotion()
        current.failedAtMs = nowMs()
        current.attempt += 1
        if (published?.token == current.renderToken) published = null
        status = "failed"
        failureCode = code
        return transition
    }

    /** True while a pass for this exact slot attempt runs; a pass made stale by a failure no longer counts. */
    private fun isRunning(current: Slot): Boolean =
        running?.let { it.generation == generation && it.token == current.token && it.attempt == current.attempt } == true

    private fun renderDelayMs(): Long = lastRenderStartMs
        ?.let { (limits.minRenderIntervalMs - (nowMs() - it)).coerceAtLeast(0L) }
        ?: 0L

    private fun scheduleRender(): Schedule {
        val delayMs = renderDelayMs()
        return Schedule(generation, delayMs, lastRenderStartMs.takeIf { delayMs > 0L })
    }

    private fun isCurrent(pass: Pass): Slot? =
        slot?.takeIf {
            generation == pass.generation && it.token == pass.token && it.attempt == pass.attempt && it.failedAtMs == null
        }

    private fun isCurrentRender(pass: Pass): Slot? = isCurrent(pass)?.takeIf { it.renderToken == pass.renderToken }

    // ---- worker -------------------------------------------------------------------------------

    private fun enqueue(schedule: Schedule) {
        val task = Runnable { runPass(schedule) }
        try {
            executor.schedule(task, schedule.delayMs, TimeUnit.MILLISECONDS)
        } catch (_: RejectedExecutionException) {
            synchronized(lock) { if (generation == schedule.generation) scheduled = false }
        }
    }

    private fun execute(task: () -> Unit) {
        try {
            executor.execute(task)
        } catch (_: RejectedExecutionException) {
            // The executor is gone; there is no worker left that could own a backend.
        }
    }

    private fun runPass(schedule: Schedule) {
        beforePass()
        val pass: Pass
        val binding: LayeredRigBinding
        val model: AndroidLayeredRigModel?
        val pose: AndroidLayeredRigPose?
        val passEglGeneration: Long
        synchronized(lock) {
            if (schedule.generation != generation) return
            scheduled = false
            val current = slot ?: return
            if (current.failedAtMs != null) return
            pass = Pass(schedule.generation, current.token, current.attempt, current.renderToken)
            binding = current.binding
            model = current.model
            pose = current.pendingPose ?: current.continuationPose
            current.pendingPose = null
            if (model == null) loadAttemptCount += 1
            passEglGeneration = eglGeneration
            running = pass
        }

        try {
            // A restart can enqueue its first pass before release() enqueues worker cleanup.
            destroyBackendIf { backendGeneration < pass.generation }
            val loadedModel = model ?: loadModel(pass, binding, passEglGeneration) ?: return
            if (pose == null) return
            renderFrame(pass, loadedModel, pose, schedule.delayedAfterRenderMs)
        } finally {
            finishPass(pass)
        }
    }

    /** Schedules a new pose or remaining sway at the existing minimum render interval. */
    private fun finishPass(pass: Pass) {
        val schedule = synchronized(lock) {
            if (running === pass) running = null
            val current = isCurrent(pass) ?: return
            if ((current.pendingPose == null && current.continuationPose == null) || scheduled) return
            scheduled = true
            scheduleRender()
        }
        enqueue(schedule)
    }

    private fun loadModel(
        pass: Pass,
        binding: LayeredRigBinding,
        passEglGeneration: Long,
    ): AndroidLayeredRigModel? {
        val isCancelled = {
            generation != pass.generation || slotToken != pass.token || eglGeneration != passEglGeneration
        }
        val loaded = try {
            modelLoader.load(File(binding.packageDirectory), isCancelled)
        } catch (_: CancellationException) {
            return null
        } catch (error: LayeredRigLoadException) {
            failFromWorker(pass, error.code, null)
            return null
        } catch (_: OutOfMemoryError) {
            failFromWorker(pass, "E_RIG_LOAD_MEMORY", null)
            return null
        } catch (_: Throwable) {
            failFromWorker(pass, "E_RIG_LOAD_IO", null)
            return null
        }
        synchronized(lock) {
            // A load that straddled an EGL loss (or any failure and its retry) is stale even if the slot looks
            // current again: never store or announce it.
            val current = isCurrent(pass) ?: return null
            if (eglGeneration != passEglGeneration) return null
            current.model = loaded
            status = "ready"
            failureCode = "none"
        }
        notifyListener()
        return loaded
    }

    private fun renderFrame(
        pass: Pass,
        model: AndroidLayeredRigModel,
        pose: AndroidLayeredRigPose,
        delayedAfterRenderMs: Long?,
    ) {
        synchronized(lock) { if (isCurrentRender(pass) == null) return }
        var frameEglGeneration = 0L
        try {
            var current = backend
            if (current != null && backendEglGeneration != eglGeneration) {
                destroyBackend()
                current = null
            }
            if (current == null) {
                val created = synchronized(lock) {
                    if (isCurrentRender(pass) == null) return
                    eglGeneration += 1
                    eglGeneration
                }
                frameEglGeneration = created
                current = backendFactory.create(limits.width, limits.height, created)
                backend = current
                backendEglGeneration = created
                backendGeneration = pass.generation
                backendModel = null
            }
            frameEglGeneration = backendEglGeneration
            if (backendModel !== model) {
                backendModel = null
                current.load(model)
                backendModel = model
            }
            val timestampUs = nowUs()
            val start = timestampUs / 1_000L
            val motion = synchronized(lock) {
                val slot = isCurrentRender(pass) ?: return
                val previousStart = lastRenderStartMs
                // A positive executor delay already enforces the interval for the draw it was calculated from.
                // Zero-delay model loads carry no such guarantee, even if a pose joins before they run.
                if (previousStart != null && start - previousStart < limits.minRenderIntervalMs &&
                    delayedAfterRenderMs != previousStart
                ) {
                    if (slot.pendingPose == null) slot.pendingPose = pose
                    return
                }
                lastRenderStartMs = start
                renderAttemptCount += 1
                if (slot.motionEglGeneration == frameEglGeneration) slot.motion else AndroidLayeredRigSecondaryMotion()
            }
            val nextMotion = motion.advance(pose, timestampUs.toDouble())
            val frame = current.render(pose, start / 1000.0, nextMotion.sway)
            publishOrDiscard(pass, frame, frameEglGeneration, pose, nextMotion)
        } catch (error: Throwable) {
            destroyBackend()
            val code = (error as? LayeredRigGpuException)?.code ?: "E_RIG_GPU_FAILED"
            failFromWorker(pass, code, frameEglGeneration)
        }
    }

    private fun publishOrDiscard(
        pass: Pass, frame: F, frameEglGeneration: Long, pose: AndroidLayeredRigPose,
        motion: AndroidLayeredRigSecondaryMotion,
    ) {
        var notify = false
        val stale = synchronized(lock) {
            val current = isCurrentRender(pass)
            if (current != null && eglGeneration == frameEglGeneration) {
                current.motion = motion
                current.motionEglGeneration = frameEglGeneration
                current.continuationPose = pose.takeUnless { motion.settled }
                published = LayeredRigPublishedFrame(pass.renderToken, frame)
                renderSuccessCount += 1
                status = "ready"
                if (!current.firstFramePublished) {
                    current.firstFramePublished = true
                    notify = true
                }
                false
            } else {
                if (generation == pass.generation) staleDiscardCount += 1
                true
            }
        }
        if (stale) {
            try {
                discardFrame(frame)
            } catch (_: Throwable) {
                // A failing discard must not take the worker down.
            }
            if (backendEglGeneration != eglGeneration) destroyBackend()
        }
        if (notify) notifyListener()
    }

    /** Applies a worker failure only if the pass is still current; stale failures are dropped silently. */
    private fun failFromWorker(pass: Pass, code: String, frameEglGeneration: Long?) {
        val notify = synchronized(lock) {
            val current = isCurrent(pass) ?: return
            if (frameEglGeneration != null && frameEglGeneration != 0L && eglGeneration != frameEglGeneration) return
            failSlot(current, code)
        }
        if (notify) notifyListener()
    }

    private inline fun destroyBackendIf(condition: () -> Boolean) {
        if (backend != null && condition()) destroyBackend()
    }

    private fun destroyBackend() {
        val current = backend ?: return
        backend = null
        backendModel = null
        try {
            current.destroy()
        } catch (_: Throwable) {
            // The backend is gone either way; never reuse it.
        }
    }

    private fun notifyListener() {
        try {
            listener?.invoke()
        } catch (_: Throwable) {
            // Listener failures must not break the worker or the caller.
        }
    }
}
