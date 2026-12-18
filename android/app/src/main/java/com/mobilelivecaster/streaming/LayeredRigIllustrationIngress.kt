package com.mobilelivecaster.streaming

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ColorSpace
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.exifinterface.media.ExifInterface
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.nio.ByteBuffer
import java.util.zip.CRC32
import java.util.zip.Inflater
import kotlin.math.roundToInt

internal object LayeredRigIllustrationIngress {
    const val SOURCE_BYTE_LIMIT = 16 * 1024 * 1024
    const val SOURCE_AXIS_LIMIT = 4_096
    const val SOURCE_PIXEL_LIMIT = 8_388_608
    const val OUTPUT_AXIS_LIMIT = 768
    const val ZIP_BYTE_LIMIT = 2_621_440
    const val ZIP_BASE64_LIMIT = 3_495_256

    private val pngSignature = byteArrayOf(-119, 80, 78, 71, 13, 10, 26, 10)

    class Rejected(val code: String) : Exception()

    data class Pixels(val width: Int, val height: Int, val rgba: ByteArray)

    fun snapshot(input: InputStream, shouldContinue: () -> Boolean): ByteArray {
        val output = ByteArrayOutputStream()
        val chunk = ByteArray(64 * 1024)
        while (true) {
            check(shouldContinue())
            val count = input.read(chunk, 0, minOf(chunk.size, SOURCE_BYTE_LIMIT - output.size() + 1))
            if (count < 0) return output.toByteArray()
            require(count > 0)
            if (count > SOURCE_BYTE_LIMIT - output.size()) throw Rejected("E_IMAGE_TOO_LARGE")
            output.write(chunk, 0, count)
        }
    }

    fun validSourceSize(width: Int, height: Int): Boolean =
        width in 1..SOURCE_AXIS_LIMIT && height in 1..SOURCE_AXIS_LIMIT && width * height <= SOURCE_PIXEL_LIMIT

    fun zipDecodedLength(encoded: String): Int? {
        val size = encoded.length
        if (size > ZIP_BASE64_LIMIT) throw Rejected("E_RIG_GENERATED_ZIP_TOO_LARGE")
        if (size < 4 || size % 4 != 0) return null
        val padding = when {
            encoded[size - 1] != '=' -> 0
            encoded[size - 2] == '=' -> 2
            else -> 1
        }
        val decodedSize = size / 4 * 3 - padding
        if (decodedSize > ZIP_BYTE_LIMIT) throw Rejected("E_RIG_GENERATED_ZIP_TOO_LARGE")
        val lastDigitIndex = size - padding - 1
        for (index in 0..lastDigitIndex) {
            if (base64Digit(encoded[index]) < 0) return null
        }
        // Canonical encodings have zero unused bits in the final digit before padding.
        val unusedBits = (1 shl (padding * 2)) - 1
        if (base64Digit(encoded[lastDigitIndex]) and unusedBits != 0) return null
        return decodedSize
    }

    private fun base64Digit(char: Char): Int = when (char) {
        in 'A'..'Z' -> char - 'A'
        in 'a'..'z' -> char - 'a' + 26
        in '0'..'9' -> char - '0' + 52
        '+' -> 62
        '/' -> 63
        else -> -1
    }

    fun decode(bytes: ByteArray): Pixels {
        if (bytes.size > SOURCE_BYTE_LIMIT) throw Rejected("E_IMAGE_TOO_LARGE")
        val mime = when {
            bytes.size >= pngSignature.size && pngSignature.indices.all { bytes[it] == pngSignature[it] } -> "image/png"
            bytes.size >= 4 && bytes.unsigned(0) == 0xff && bytes.unsigned(1) == 0xd8 -> "image/jpeg"
            else -> throw Rejected(if (bytes.isEmpty()) "E_IMAGE_DECODE_FAILED" else "E_IMAGE_FORMAT")
        }
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        require(bounds.outMimeType == mime && bounds.outWidth > 0 && bounds.outHeight > 0)
        if (!validSourceSize(bounds.outWidth, bounds.outHeight)) throw Rejected("E_IMAGE_TOO_LARGE")
        if (mime == "image/png") {
            validatePng(bytes, bounds.outWidth, bounds.outHeight)
        } else {
            validateJpeg(bytes)
        }

        val orientation = ExifInterface(bytes.inputStream()).getAttributeInt(
            ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL
        )
        val plan = StillImageAssetPolicy.decodePlan(bounds.outWidth, bounds.outHeight, orientation, OUTPUT_AXIS_LIMIT)
        val decoderOrients = mime == "image/jpeg" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
        val bitmap = if (decoderOrients) {
            decodeJpeg(bytes, plan.inSampleSize)
        } else {
            val options = BitmapFactory.Options().apply {
                inPreferredConfig = Bitmap.Config.ARGB_8888
                inSampleSize = plan.inSampleSize
            }
            requireNotNull(BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options))
        }

        try {
            val oriented = if (decoderOrients) bitmap else orient(bitmap, orientation)
            try {
                val swaps = StillImageAssetPolicy.swapsDimensions(orientation)
                val sourceWidth = if (swaps) bounds.outHeight else bounds.outWidth
                val sourceHeight = if (swaps) bounds.outWidth else bounds.outHeight
                val scale = minOf(
                    1.0, OUTPUT_AXIS_LIMIT.toDouble() / maxOf(sourceWidth, sourceHeight),
                    oriented.width.toDouble() / sourceWidth, oriented.height.toDouble() / sourceHeight,
                )
                val width = (sourceWidth * scale).roundToInt().coerceAtLeast(1)
                val height = (sourceHeight * scale).roundToInt().coerceAtLeast(1)
                val fitted = Bitmap.createScaledBitmap(oriented, width, height, true)
                try {
                    return readPixels(fitted)
                } finally {
                    if (fitted !== oriented) fitted.recycle()
                }
            } finally {
                if (oriented !== bitmap) oriented.recycle()
            }
        } finally {
            bitmap.recycle()
        }
    }

    @RequiresApi(Build.VERSION_CODES.P)
    private fun decodeJpeg(bytes: ByteArray, sample: Int): Bitmap =
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(ByteBuffer.wrap(bytes))) { decoder, _, _ ->
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            decoder.setTargetColorSpace(ColorSpace.get(ColorSpace.Named.SRGB))
            decoder.setTargetSampleSize(sample)
            decoder.setOnPartialImageListener { false }
        }

    private fun orient(bitmap: Bitmap, orientation: Int): Bitmap {
        val matrix = Matrix()
        when (StillImageAssetPolicy.orientationOperation(orientation)) {
            StillImageOrientationOperation.NONE -> return bitmap
            StillImageOrientationOperation.FLIP_HORIZONTAL -> matrix.setScale(-1f, 1f)
            StillImageOrientationOperation.ROTATE_180 -> matrix.setRotate(180f)
            StillImageOrientationOperation.FLIP_VERTICAL -> matrix.setScale(1f, -1f)
            StillImageOrientationOperation.TRANSPOSE -> {
                matrix.setRotate(90f)
                matrix.postScale(-1f, 1f)
            }
            StillImageOrientationOperation.ROTATE_90 -> matrix.setRotate(90f)
            StillImageOrientationOperation.TRANSVERSE -> {
                matrix.setRotate(270f)
                matrix.postScale(-1f, 1f)
            }
            StillImageOrientationOperation.ROTATE_270 -> matrix.setRotate(270f)
        }
        return Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
    }

    private fun readPixels(bitmap: Bitmap): Pixels {
        val width = bitmap.width
        val height = bitmap.height
        val rgba = ByteArray(width * height * 4)
        val row = IntArray(width)
        var offset = 0
        // getPixels returns straight, sRGB ARGB even when the bitmap uses premultiplication.
        repeat(height) { y ->
            bitmap.getPixels(row, 0, width, 0, y, width, 1)
            for (pixel in row) {
                rgba[offset++] = (pixel ushr 16).toByte()
                rgba[offset++] = (pixel ushr 8).toByte()
                rgba[offset++] = pixel.toByte()
                rgba[offset++] = (pixel ushr 24).toByte()
            }
        }
        return Pixels(width, height, rgba)
    }

    internal fun validateJpeg(bytes: ByteArray) {
        // BitmapFactory on API 24–27 can return a partial image. Require a well-framed scan and end marker.
        var offset = 2
        var inScan = false
        var sawScan = false
        var scanBytes = 0
        while (offset < bytes.size) {
            val value = bytes.unsigned(offset++)
            if (inScan && value != 0xff) {
                scanBytes++
                continue
            }
            require(value == 0xff)
            while (offset < bytes.size && bytes.unsigned(offset) == 0xff) offset++
            require(offset < bytes.size)
            val marker = bytes.unsigned(offset++)
            if (inScan && (marker == 0 || marker in 0xd0..0xd7)) {
                if (marker == 0) scanBytes++
                continue
            }
            require(!inScan || scanBytes > 0)
            inScan = false
            if (marker == 0xd9) {
                require(sawScan)
                return
            }
            require(marker in 0xc0..0xfe && marker !in 0xd0..0xd8 && bytes.size - offset >= 2)
            val length = (bytes.unsigned(offset) shl 8) or bytes.unsigned(offset + 1)
            require(length in 2..(bytes.size - offset))
            offset += length
            if (marker == 0xda) {
                inScan = true
                sawScan = true
                scanBytes = 0
            }
        }
        throw IllegalArgumentException()
    }

    private fun validatePng(bytes: ByteArray, width: Int, height: Int) {
        require(bytes.size >= 33 && bytes.int32(8) == 13 && bytes.int32(12) == 0x49484452)
        val channels = when (bytes.unsigned(25)) {
            0, 3 -> 1
            2 -> 3
            4 -> 2
            6 -> 4
            else -> throw IllegalArgumentException()
        }
        val bitDepth = bytes.unsigned(24)
        require(bitDepth in setOf(1, 2, 4, 8, 16))
        val bitsPerPixel = channels * bitDepth
        fun passSize(x: Int, y: Int, dx: Int, dy: Int): Int {
            if (x >= width || y >= height) return 0
            val columns = (width - x + dx - 1) / dx
            val rows = (height - y + dy - 1) / dy
            return ((columns * bitsPerPixel + 7) / 8 + 1) * rows
        }
        var remaining = when (bytes.unsigned(28)) {
            0 -> passSize(0, 0, 1, 1)
            1 -> passSize(0, 0, 8, 8) + passSize(4, 0, 8, 8) + passSize(0, 4, 4, 8) +
                passSize(2, 0, 4, 4) + passSize(0, 2, 2, 4) + passSize(1, 0, 2, 2) + passSize(0, 1, 1, 2)
            else -> throw IllegalArgumentException()
        }
        val inflater = Inflater()
        try {
            val buffer = ByteArray(64 * 1024)
            val crc = CRC32()
            var offset = pngSignature.size
            while (bytes.size - offset >= 12) {
                val length = bytes.int32(offset)
                require(length in 0..(bytes.size - offset - 12))
                val type = bytes.int32(offset + 4)
                val data = offset + 8
                val end = data + length
                crc.reset()
                crc.update(bytes, offset + 4, length + 4)
                require(crc.value.toInt() == bytes.int32(end))
                when (type) {
                    0x49444154 -> if (length > 0) { // IDAT
                        require(!inflater.finished())
                        inflater.setInput(bytes, data, length)
                        while (!inflater.needsInput() && !inflater.finished()) {
                            val count = inflater.inflate(buffer, 0, minOf(buffer.size, remaining + 1))
                            require(count <= remaining && (count > 0 || inflater.needsInput() || inflater.finished()))
                            remaining -= count
                        }
                        require(inflater.remaining == 0)
                    }
                    0x49454e44 -> { // IEND
                        require(length == 0 && end + 4 == bytes.size && remaining == 0 && inflater.finished())
                        return
                    }
                }
                offset = end + 4
            }
            throw IllegalArgumentException()
        } finally {
            inflater.end()
        }
    }

    private fun ByteArray.unsigned(offset: Int): Int = this[offset].toInt() and 0xff

    private fun ByteArray.int32(offset: Int): Int =
        (unsigned(offset) shl 24) or (unsigned(offset + 1) shl 16) or
            (unsigned(offset + 2) shl 8) or unsigned(offset + 3)
}
