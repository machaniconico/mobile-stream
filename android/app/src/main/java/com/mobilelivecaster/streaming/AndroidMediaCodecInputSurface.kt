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
    return drawAndPostMediaCodecFrame(post = { unlockCanvasAndPost(canvas) }) {
        check(canvas.isHardwareAccelerated) {
            "MediaCodec input surface did not provide a hardware-accelerated Canvas"
        }
        drawFrame(canvas)
    }
}

internal inline fun <T> drawAndPostMediaCodecFrame(post: () -> Unit, draw: () -> T): T {
    var drawFailure: Throwable? = null
    try {
        return draw()
    } catch (error: Throwable) {
        drawFailure = error
        throw error
    } finally {
        try {
            post()
        } catch (unlockError: Throwable) {
            drawFailure?.addSuppressed(unlockError) ?: throw unlockError
        }
    }
}
