package com.mobilelivecaster.streaming

import kotlin.math.roundToInt

data class AndroidVideoDestinationRect(
    val left: Float,
    val top: Float,
    val right: Float,
    val bottom: Float
) {
    val width: Float
        get() = right - left

    val height: Float
        get() = bottom - top
}

data class AndroidVideoCaptureSize(
    val width: Int,
    val height: Int
)

object AndroidVideoAspectFit {
    fun captureSize(
        contentWidth: Int,
        contentHeight: Int,
        targetWidth: Int,
        targetHeight: Int
    ): AndroidVideoCaptureSize? {
        val destination = destinationRect(
            sourceWidth = contentWidth,
            sourceHeight = contentHeight,
            targetWidth = targetWidth,
            targetHeight = targetHeight
        ) ?: return null
        return AndroidVideoCaptureSize(
            width = destination.width.toDouble().roundToInt().coerceAtLeast(1),
            height = destination.height.toDouble().roundToInt().coerceAtLeast(1)
        )
    }

    fun destinationRect(
        sourceWidth: Int,
        sourceHeight: Int,
        targetWidth: Int,
        targetHeight: Int
    ): AndroidVideoDestinationRect? {
        if (sourceWidth <= 0 || sourceHeight <= 0 || targetWidth <= 0 || targetHeight <= 0) {
            return null
        }

        val scale = minOf(
            targetWidth.toDouble() / sourceWidth.toDouble(),
            targetHeight.toDouble() / sourceHeight.toDouble()
        )
        val scaledWidth = sourceWidth * scale
        val scaledHeight = sourceHeight * scale
        val left = (targetWidth - scaledWidth) / 2.0
        val top = (targetHeight - scaledHeight) / 2.0
        return AndroidVideoDestinationRect(
            left = left.toFloat(),
            top = top.toFloat(),
            right = (left + scaledWidth).toFloat(),
            bottom = (top + scaledHeight).toFloat()
        )
    }
}
