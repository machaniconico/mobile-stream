package com.mobilelivecaster.streaming

import android.graphics.Canvas
import android.view.Surface

internal object AndroidMediaCodecHardwareCanvasPolicy {
    internal const val DRAW_VERTICES_MIN_API = 29

    fun supportsDrawVertices(sdkInt: Int): Boolean = sdkInt >= DRAW_VERTICES_MIN_API
}

internal fun <T> Surface.withMediaCodecHardwareCanvas(drawFrame: (Canvas) -> T): T {
    check(isValid) { "MediaCodec input surface is no longer valid" }
    val canvas = lockHardwareCanvas()
    var drawFailure: Throwable? = null
    try {
        check(canvas.isHardwareAccelerated) {
            "MediaCodec input surface did not provide a hardware-accelerated Canvas"
        }
        return drawFrame(canvas)
    } catch (error: Throwable) {
        drawFailure = error
        throw error
    } finally {
        try {
            unlockCanvasAndPost(canvas)
        } catch (unlockError: Throwable) {
            drawFailure?.addSuppressed(unlockError) ?: throw unlockError
        }
    }
}
