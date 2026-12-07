package com.mobilelivecaster.streaming

import android.content.Context
import android.graphics.Bitmap
import android.os.SystemClock
import androidx.annotation.VisibleForTesting
import java.util.concurrent.Executors

internal object AndroidLive2DRenderer {
    private val lock = Any()
    private val executor by lazy {
        Executors.newSingleThreadScheduledExecutor { runnable ->
            Thread(runnable, "mobile-live-live2d-render").apply { isDaemon = true }
        }
    }
    private var coordinator: AndroidLive2DRenderCoordinator<Bitmap>? = null
    private var testFactory: Live2DRenderBackendFactory<Bitmap>? = null
    private var frameReadyListener: (() -> Unit)? = null

    fun setFrameReadyListener(listener: (() -> Unit)?) {
        synchronized(lock) {
            frameReadyListener = listener
            coordinator?.setFrameReadyListener(listener)
        }
    }

    fun frameFor(context: Context, sourceId: String, modelJsonUri: String, poseJson: String): Bitmap? =
        synchronized(lock) {
            val activeCoordinator = coordinator ?: run {
                val factory = testFactory ?: Live2DProductionBackendProvider.create(context.applicationContext)
                    ?: return@synchronized null
                AndroidLive2DRenderCoordinator(factory, executor, nowMs = SystemClock::elapsedRealtime).also {
                    it.setFrameReadyListener(frameReadyListener)
                    coordinator = it
                }
            }
            activeCoordinator.frameFor(sourceId, modelJsonUri, poseJson)
        }

    fun evidenceFor(sources: List<AndroidLive2DSourceReference>): AndroidLive2DRendererEvidence =
        synchronized(lock) {
            coordinator?.evidenceFor(sources) ?: AndroidLive2DRendererEvidence(
                backendAvailable = testFactory != null,
                status = when {
                    sources.isEmpty() -> "not-required"
                    testFactory != null -> "loading"
                    else -> "unavailable"
                },
                backend = testFactory?.backendName ?: "none",
                renderMissingCount = sources.size
            )
        }

    fun release() {
        synchronized(lock) {
            coordinator?.release()
        }
    }

    @VisibleForTesting
    internal fun installBackendFactoryForTest(factory: Live2DRenderBackendFactory<Bitmap>?) {
        synchronized(lock) {
            coordinator?.setFrameReadyListener(null)
            coordinator?.release()
            coordinator = null
            testFactory = factory
        }
    }
}
