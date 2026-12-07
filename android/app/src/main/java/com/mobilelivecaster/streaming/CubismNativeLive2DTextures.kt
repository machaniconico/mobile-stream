package com.mobilelivecaster.streaming

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import java.nio.ByteBuffer

internal data class CubismNativeLive2DTextureBounds(val width: Int, val height: Int)

internal class CubismNativeLive2DDecodedTexture(
    val premultipliedRgba: ByteBuffer,
    val width: Int,
    val height: Int
)

internal interface CubismNativeLive2DTextureDecoder {
    fun bounds(encoded: ByteArray): CubismNativeLive2DTextureBounds
    fun decode(encoded: ByteArray, sampleSize: Int): CubismNativeLive2DDecodedTexture
}

internal data class CubismNativeLive2DLimits(
    val maxOutputEdge: Int = 2048,
    val maxTextureEdge: Int = 2048,
    val maxTextureCount: Int = 16,
    val maxDecodedTextureBytes: Long = 64L shl 20,
    val maxMocBytes: Long = 32L shl 20,
    val maxJsonBytes: Long = 2L shl 20
)

internal object CubismNativeLive2DTexturePlan {
    private const val MAX_SAMPLE = 8

    fun sampleSizeFor(width: Int, height: Int, maxEdge: Int): Int {
        require(width > 0 && height > 0 && maxEdge > 0) { "Invalid Live2D texture dimensions" }
        val required = (maxOf(width, height).toLong() + maxEdge - 1) / maxEdge
        var sample = 1L
        while (sample < required) sample *= 2
        require(sample <= Int.MAX_VALUE) { "Invalid Live2D texture sample size" }
        return sample.toInt()
    }

    fun plan(bounds: List<CubismNativeLive2DTextureBounds>, limits: CubismNativeLive2DLimits): List<Int> {
        require(bounds.size <= limits.maxTextureCount) { "Too many Live2D textures" }
        var samples = bounds.map { sampleSizeFor(it.width, it.height, limits.maxTextureEdge) }
        while (samples.all { it <= MAX_SAMPLE }) {
            var remaining = limits.maxDecodedTextureBytes
            val fits = bounds.indices.all { index ->
                val b = bounds[index]
                val sample = samples[index].toLong()
                val width = (b.width + sample - 1) / sample
                val height = (b.height + sample - 1) / sample
                val pixels = width * height
                if (pixels > remaining / 4) {
                    false
                } else {
                    remaining -= pixels * 4
                    true
                }
            }
            if (fits) return samples
            samples = samples.map { it * 2 }
        }
        throw OutOfMemoryError("Live2D textures exceed the decode budget")
    }
}

internal class CubismNativeLive2DBitmapFactoryTextureDecoder : CubismNativeLive2DTextureDecoder {
    override fun bounds(encoded: ByteArray): CubismNativeLive2DTextureBounds {
        val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(encoded, 0, encoded.size, options)
        require(options.outWidth > 0 && options.outHeight > 0) { "Invalid Live2D texture" }
        return CubismNativeLive2DTextureBounds(options.outWidth, options.outHeight)
    }

    override fun decode(encoded: ByteArray, sampleSize: Int): CubismNativeLive2DDecodedTexture {
        require(sampleSize > 0 && Integer.bitCount(sampleSize) == 1) { "Invalid Live2D texture sample size" }
        val options = BitmapFactory.Options().apply {
            inPreferredConfig = Bitmap.Config.ARGB_8888
            inPremultiplied = true
            inSampleSize = sampleSize
        }
        val bitmap = requireNotNull(BitmapFactory.decodeByteArray(encoded, 0, encoded.size, options)) {
            "Invalid Live2D texture"
        }
        try {
            check(bitmap.config == Bitmap.Config.ARGB_8888 && (!bitmap.hasAlpha() || bitmap.isPremultiplied))
            val pixels = ByteBuffer.allocateDirect(bitmap.byteCount)
            bitmap.copyPixelsToBuffer(pixels)
            pixels.flip()
            val rowBytes = bitmap.width * 4
            if (bitmap.rowBytes == rowBytes) {
                return CubismNativeLive2DDecodedTexture(pixels, bitmap.width, bitmap.height)
            }
            val packed = ByteBuffer.allocateDirect(rowBytes * bitmap.height)
            for (row in 0 until bitmap.height) {
                pixels.limit(row * bitmap.rowBytes + rowBytes)
                pixels.position(row * bitmap.rowBytes)
                packed.put(pixels)
            }
            packed.flip()
            return CubismNativeLive2DDecodedTexture(packed, bitmap.width, bitmap.height)
        } finally {
            bitmap.recycle()
        }
    }
}
