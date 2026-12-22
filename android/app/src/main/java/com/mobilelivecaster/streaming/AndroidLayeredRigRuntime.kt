package com.mobilelivecaster.streaming

import android.content.Context
import android.graphics.Bitmap
import android.os.SystemClock
import androidx.annotation.VisibleForTesting
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService

/**
 * Process-wide entry point for the layered rig. The worker thread is created lazily on the first rig request, so
 * graphs without a `layered-rig` node never start it. The coordinator shares [lock] so session changes and
 * worker invalidation are atomic. Work is enqueued and EGL backends are destroyed outside the lock.
 */
internal object AndroidLayeredRigRuntime {
    private const val THREAD_NAME = "mobile-live-layered-rig"

    private class GpuFailure(val binding: LayeredRigBinding, val code: String, val atMs: Long)

    private val lock = Any()

    @Volatile
    private var listener: (() -> Unit)? = null

    @Volatile
    private var coordinator: AndroidLayeredRigFrameCoordinator<Bitmap>? = null

    @Volatile
    private var clockOverride: (() -> Long)? = null

    @Volatile
    private var filterGlOverride: LayeredRigGl? = null

    /** Bumped by [release] and [installForTest]; a failure reported by a filter of an older session is ignored. */
    @Volatile
    private var gpuSession = 1L

    // Guarded by lock.
    private var gpuFailure: GpuFailure? = null
    private var executor: ScheduledExecutorService? = null
    private var loaderOverride: LayeredRigModelLoader? = null
    private var backendOverride: LayeredRigFrameBackendFactory<Bitmap>? = null
    private val releasedBackends = ArrayDeque<() -> Unit>()

    fun setFrameReadyListener(listener: (() -> Unit)?) {
        this.listener = listener
    }

    fun modelFor(context: Context, binding: LayeredRigBinding, sourceId: String): AndroidLayeredRigModel? =
        coordinator().modelFor(binding, sourceId)

    fun canvasFrameSource(
        context: Context,
        binding: LayeredRigBinding,
        pose: AndroidLayeredRigPose,
        sourceId: String,
    ): LayeredRigFrameSource<Bitmap> = coordinator().submit(binding, pose, sourceId)

    fun clearCanvasSource() {
        coordinator?.clearCanvasSource()
    }

    fun canvasSnapshot(binding: LayeredRigBinding, sourceId: String): Bitmap? =
        coordinator?.canvasSnapshot(binding, sourceId)

    /** The session a new RootEncoder filter belongs to; pass it back to [reportRootEncoderGpuState]. */
    fun rootEncoderGpuSession(): Long = gpuSession

    /**
     * GL thread. Recheck the session after reading the clock so a retired filter cannot replace a newer failure.
     */
    fun reportRootEncoderGpuState(session: Long, binding: LayeredRigBinding, state: LayeredRigGpuState) {
        if (state.status != "failed" || session != gpuSession) return
        val atMs = nowMs()
        synchronized(lock) {
            if (session != gpuSession) return
            gpuFailure = GpuFailure(binding, state.code, atMs)
        }
        notifyListener()
    }

    /** The failure code while [binding] is inside its RootEncoder GPU backoff; null once a retry is allowed. */
    fun rootEncoderGpuFailure(binding: LayeredRigBinding, nowMs: Long): String? = synchronized(lock) {
        val failure = gpuFailure ?: return null
        if (failure.binding != binding) return null
        if (nowMs - failure.atMs < AndroidLayeredRigFrameLimits().failureRetryDelayMs) return failure.code
        gpuFailure = null
        null
    }

    fun workerEvidence(): AndroidLayeredRigWorkerEvidence =
        coordinator?.evidence() ?: AndroidLayeredRigWorkerEvidence()

    fun filterGl(): LayeredRigGl = filterGlOverride ?: AndroidLayeredRigGl

    fun nowMs(): Long = clockOverride?.invoke() ?: SystemClock.elapsedRealtime()

    fun nowUs(): Long = clockOverride?.invoke()?.times(1_000L) ?: SystemClock.elapsedRealtimeNanos() / 1_000L

    fun release() {
        val worker = synchronized(lock) {
            invalidateCoordinator()
            gpuSession += 1
            gpuFailure = null
            executor
        }
        worker?.execute(::destroyReleasedBackends)
    }

    @VisibleForTesting
    fun installForTest(
        modelLoader: LayeredRigModelLoader?,
        backendFactory: LayeredRigFrameBackendFactory<Bitmap>?,
        filterGl: LayeredRigGl?,
        nowMs: (() -> Long)? = null,
    ) {
        val worker = synchronized(lock) {
            invalidateCoordinator(retire = true)
            coordinator = null
            loaderOverride = modelLoader
            backendOverride = backendFactory
            filterGlOverride = filterGl
            clockOverride = nowMs
            gpuSession += 1
            gpuFailure = null
            executor
        }
        worker?.execute(::destroyReleasedBackends)
    }

    private fun invalidateCoordinator(retire: Boolean = false) {
        coordinator?.let { releasedBackends.addLast(it.invalidate(retire)) }
    }

    /** Worker only. A replacement coordinator can start before the releasing caller enqueues this cleanup. */
    private fun destroyReleasedBackends() {
        while (true) {
            val cleanup = synchronized(lock) { releasedBackends.removeFirstOrNull() } ?: return
            cleanup()
        }
    }

    private fun coordinator(): AndroidLayeredRigFrameCoordinator<Bitmap> {
        coordinator?.let { return it }
        return synchronized(lock) {
            coordinator ?: AndroidLayeredRigFrameCoordinator(
                modelLoader = loaderOverride ?: AndroidLayeredRigPackageLoader(),
                backendFactory = backendOverride
                    ?: LayeredRigFrameBackendFactory { width, height, _ -> AndroidLayeredRigEglFrameBackend(width, height) },
                executor = executor ?: newExecutor().also { executor = it },
                nowMs = ::nowMs,
                discardFrame = { frame -> frame.recycle() },
                lock = lock,
                beforePass = ::destroyReleasedBackends,
                nowUs = ::nowUs,
            ).also { created ->
                created.setFrameReadyListener(::notifyListener)
                coordinator = created
            }
        }
    }

    private fun newExecutor(): ScheduledExecutorService =
        Executors.newSingleThreadScheduledExecutor { runnable ->
            Thread(runnable, THREAD_NAME).apply { isDaemon = true }
        }

    private fun notifyListener() {
        try {
            listener?.invoke()
        } catch (_: Throwable) {
            // A failing listener must not break the worker or the GL thread.
        }
    }
}
