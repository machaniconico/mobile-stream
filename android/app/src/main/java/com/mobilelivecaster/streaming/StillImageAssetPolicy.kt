package com.mobilelivecaster.streaming

import kotlin.math.max
import kotlin.math.roundToInt

internal data class StillImageCacheKey(
    val uri: String,
    val byteSize: Long?,
    val lastModifiedMillis: Long?
)

internal data class StillImageDecodePlan(
    val inSampleSize: Int,
    val targetWidth: Int,
    val targetHeight: Int
)

internal enum class StillImageOrientationOperation {
    NONE,
    FLIP_HORIZONTAL,
    ROTATE_180,
    FLIP_VERTICAL,
    TRANSPOSE,
    ROTATE_90,
    TRANSVERSE,
    ROTATE_270
}

internal object StillImageExifOrientation {
    const val NORMAL = 1
    const val FLIP_HORIZONTAL = 2
    const val ROTATE_180 = 3
    const val FLIP_VERTICAL = 4
    const val TRANSPOSE = 5
    const val ROTATE_90 = 6
    const val TRANSVERSE = 7
    const val ROTATE_270 = 8
}

internal object StillImageAssetPolicy {
    const val DEFAULT_MAX_LONG_EDGE = 1920
    const val DEFAULT_MAX_DECODED_PIXEL_COUNT = 8_000_000L

    fun decodePlan(
        sourceWidth: Int,
        sourceHeight: Int,
        orientation: Int,
        maxLongEdge: Int = DEFAULT_MAX_LONG_EDGE,
        maxDecodedPixelCount: Long = DEFAULT_MAX_DECODED_PIXEL_COUNT
    ): StillImageDecodePlan {
        if (sourceWidth <= 0 || sourceHeight <= 0) {
            return StillImageDecodePlan(inSampleSize = 1, targetWidth = 0, targetHeight = 0)
        }
        val normalizedMaxLongEdge = maxLongEdge.coerceAtLeast(1)
        val normalizedMaxDecodedPixelCount = maxDecodedPixelCount.coerceAtLeast(1L)
        val sampledLongEdge = max(sourceWidth, sourceHeight)
        var inSampleSize = 1
        while (inSampleSize <= Int.MAX_VALUE / 2) {
            val decodedPixelCount = ceilDiv(sourceWidth, inSampleSize).toLong() *
                ceilDiv(sourceHeight, inSampleSize).toLong()
            val nextSampleSize = inSampleSize * 2
            val nextLongEdge = ceilDiv(sampledLongEdge, nextSampleSize)
            if (nextLongEdge < normalizedMaxLongEdge && decodedPixelCount <= normalizedMaxDecodedPixelCount) {
                break
            }
            inSampleSize = nextSampleSize
        }

        val decodedWidth = ceilDiv(sourceWidth, inSampleSize)
        val decodedHeight = ceilDiv(sourceHeight, inSampleSize)
        val orientedWidth = if (swapsDimensions(orientation)) decodedHeight else decodedWidth
        val orientedHeight = if (swapsDimensions(orientation)) decodedWidth else decodedHeight
        val outputSize = scaledSize(orientedWidth, orientedHeight, normalizedMaxLongEdge)

        return StillImageDecodePlan(
            inSampleSize = inSampleSize,
            targetWidth = outputSize.first,
            targetHeight = outputSize.second
        )
    }

    fun orientationOperation(orientation: Int): StillImageOrientationOperation = when (orientation) {
        StillImageExifOrientation.FLIP_HORIZONTAL -> StillImageOrientationOperation.FLIP_HORIZONTAL
        StillImageExifOrientation.ROTATE_180 -> StillImageOrientationOperation.ROTATE_180
        StillImageExifOrientation.FLIP_VERTICAL -> StillImageOrientationOperation.FLIP_VERTICAL
        StillImageExifOrientation.TRANSPOSE -> StillImageOrientationOperation.TRANSPOSE
        StillImageExifOrientation.ROTATE_90 -> StillImageOrientationOperation.ROTATE_90
        StillImageExifOrientation.TRANSVERSE -> StillImageOrientationOperation.TRANSVERSE
        StillImageExifOrientation.ROTATE_270 -> StillImageOrientationOperation.ROTATE_270
        else -> StillImageOrientationOperation.NONE
    }

    fun swapsDimensions(orientation: Int): Boolean = when (orientationOperation(orientation)) {
        StillImageOrientationOperation.TRANSPOSE,
        StillImageOrientationOperation.ROTATE_90,
        StillImageOrientationOperation.TRANSVERSE,
        StillImageOrientationOperation.ROTATE_270 -> true
        else -> false
    }

    private fun scaledSize(width: Int, height: Int, maxLongEdge: Int): Pair<Int, Int> {
        val longEdge = max(width, height)
        if (longEdge <= maxLongEdge) {
            return width to height
        }
        val scale = maxLongEdge.toFloat() / longEdge.toFloat()
        return max(1, (width * scale).roundToInt()) to max(1, (height * scale).roundToInt())
    }

    private fun ceilDiv(value: Int, divisor: Int): Int =
        ((value.toLong() + divisor.toLong() - 1L) / divisor.toLong()).toInt().coerceAtLeast(1)
}
