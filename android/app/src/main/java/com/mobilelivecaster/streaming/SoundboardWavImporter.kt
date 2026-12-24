package com.mobilelivecaster.streaming

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.roundToInt

internal sealed class SoundboardWavResult {
    class Ok(val pcm: ShortArray, val sampleRate: Int, val channels: Int, val durationMs: Int,
             val byteLength: Int, val checksum: String) : SoundboardWavResult()
    class Error(val code: String) : SoundboardWavResult()
}

internal object SoundboardWavImporter {
    val rates = setOf(8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000)
    fun limit(kind: String) = (if (kind == "bgm") 64 else 8) * 1024 * 1024

    fun parse(bytes: ByteArray, kind: String): SoundboardWavResult {
        fun error(code: String) = SoundboardWavResult.Error(code)
        val corrupt = error("corrupt-file")
        if (bytes.size > limit(kind)) return error("file-too-large")
        if (bytes.size < 12) return corrupt
        val view = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        fun word(i: Int) = view.getShort(i).toInt() and 65535
        if (view.getInt(0) != 0x46464952 || view.getInt(8) != 0x45564157) return error("unsupported-format")
        var offset = 12
        var fmt = 0
        var size = 0
        var data = 0
        var length = 0
        for (chunk in 0 until 64) {
            if (offset + 8 > bytes.size) return corrupt
            val name = view.getInt(offset)
            val n = view.getInt(offset + 4).toLong() and 0xffffffffL
            offset += 8
            if (name == 0x61746164) {
                data = offset
                length = minOf(n, (bytes.size - offset).toLong()).toInt()
                break
            }
            if (n > bytes.size - offset) return corrupt
            if (name == 0x20746d66) {
                if (fmt != 0 || n < 16) return corrupt
                fmt = offset
                size = n.toInt()
            }
            offset += n.toInt() + (n.toInt() and 1)
        }
        if (fmt == 0 || data == 0) return corrupt
        var format = word(fmt)
        if (format == 65534) {
            if (size < 40 || word(fmt + 16) < 22 || view.getInt(fmt + 28) != 0x00100000 ||
                view.getInt(fmt + 32) != 0xaa000080.toInt() || view.getInt(fmt + 36) != 0x719b3800
            ) return error("unsupported-encoding")
            format = view.getInt(fmt + 24)
        }
        val channels = word(fmt + 2)
        val rate = view.getInt(fmt + 4)
        val align = word(fmt + 12)
        val bits = word(fmt + 14)
        if (!(format == 1 && bits in listOf(8, 16, 24, 32) || format == 3 && bits == 32))
            return error("unsupported-encoding")
        val width = bits / 8
        if (align != channels * width) return corrupt
        if (channels !in 1..2) return error("unsupported-channel-layout")
        if (rate !in rates) return error("unsupported-sample-rate")
        val frames = length / align
        if (frames == 0) return error("empty-audio")
        val ms = frames * 1000.0 / rate
        if (ms < (if (kind == "bgm") 1000 else 50)) return error("duration-too-short")
        if (ms > (if (kind == "bgm") 180000 else 10000)) return error("duration-too-long")
        val hash = SoundboardChecksum()
        val pcm = ShortArray(frames * channels) { i ->
            val p = data + i * width
            val sample = when {
                format == 3 -> {
                    val x = view.getFloat(p).toDouble()
                    if (x.isFinite()) (x.coerceIn(-1.0, 1.0) * 32767).roundToInt().toShort() else 0.toShort()
                }
                width == 1 -> (((bytes[p].toInt() and 255) - 128) * 256).toShort()
                else -> view.getShort(p + width - 2)
            }
            hash.add(sample.toInt())
            hash.add(sample.toInt() shr 8)
            sample
        }
        return SoundboardWavResult.Ok(pcm, rate, channels, ms.roundToInt(), pcm.size * 2, hash.hex())
    }
}
