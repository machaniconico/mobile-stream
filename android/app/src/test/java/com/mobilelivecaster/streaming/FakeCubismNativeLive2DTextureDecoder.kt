package com.mobilelivecaster.streaming

import java.nio.ByteBuffer

/** Test double for texture decoding. Reports fixed bounds and records every requested sampleSize. */
internal class FakeCubismNativeLive2DTextureDecoder : CubismNativeLive2DTextureDecoder {
    var bounds: CubismNativeLive2DTextureBounds = CubismNativeLive2DTextureBounds(1024, 1024)
    val decodeSampleSizes = mutableListOf<Int>()
    var decodeFailure: Throwable? = null

    override fun bounds(encoded: ByteArray): CubismNativeLive2DTextureBounds = bounds

    override fun decode(encoded: ByteArray, sampleSize: Int): CubismNativeLive2DDecodedTexture {
        decodeSampleSizes += sampleSize
        decodeFailure?.let { throw it }
        val width = (bounds.width / sampleSize).coerceAtLeast(1)
        val height = (bounds.height / sampleSize).coerceAtLeast(1)
        return CubismNativeLive2DDecodedTexture(ByteBuffer.allocateDirect(width * height * 4), width, height)
    }
}
