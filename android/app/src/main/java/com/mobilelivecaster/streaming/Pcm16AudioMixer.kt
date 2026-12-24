package com.mobilelivecaster.streaming

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.sign
import kotlin.math.sqrt
import kotlin.math.tanh

internal data class PcmLevelStats(
    val squaredLevelSum: Double,
    val peakLevel: Float,
    val sampleCount: Long,
    val clippedSampleCount: Long
) {
    val rmsLevel: Float
        get() = if (sampleCount <= 0L) {
            0f
        } else {
            sqrt(squaredLevelSum / sampleCount.toDouble()).toFloat().coerceIn(0f, 1f)
        }
}

internal data class Pcm16MixResult(
    val pcm: ByteArray,
    val levels: PcmLevelStats
)

internal data class Pcm16UpmixResult(
    val pcm: ByteArray,
    val validByteCount: Int
)

internal object NativeAudioSoftLimiter {
    const val KNEE_START = 0.82f
    const val TRUE_PEAK_CEILING = 0.89125094f // -1 dBFS
    const val PCM16_CEILING_SAMPLE = 29_204

    fun limit(value: Float): Float {
        if (!value.isFinite()) return 0f
        val magnitude = abs(value)
        if (magnitude <= KNEE_START) return value
        val headroom = TRUE_PEAK_CEILING - KNEE_START
        val limitedMagnitude = KNEE_START + headroom * tanh(
            ((magnitude - KNEE_START) / headroom).toDouble()
        ).toFloat()
        return value.sign * limitedMagnitude.coerceAtMost(TRUE_PEAK_CEILING)
    }
}

internal object Pcm16AudioMixer {
    private const val PCM_SCALE = 32_768f

    fun upmixCapturedMonoToStereo(mono: ByteArray, capturedByteCount: Int): Pcm16UpmixResult {
        val pcm = upmixMonoToStereo(mono, mono.size)
        var alignedCapturedBytes = capturedByteCount.coerceIn(0, mono.size)
        alignedCapturedBytes -= alignedCapturedBytes % 2
        return Pcm16UpmixResult(
            pcm = pcm,
            validByteCount = (alignedCapturedBytes * 2).coerceAtMost(pcm.size)
        )
    }

    fun upmixMonoToStereo(mono: ByteArray, validBytes: Int): ByteArray {
        var alignedBytes = validBytes.coerceIn(0, mono.size)
        alignedBytes -= alignedBytes % 2
        val stereo = ByteArray(alignedBytes * 2)
        var inputIndex = 0
        var outputIndex = 0
        while (inputIndex + 1 < alignedBytes) {
            val low = mono[inputIndex]
            val high = mono[inputIndex + 1]
            stereo[outputIndex] = low
            stereo[outputIndex + 1] = high
            stereo[outputIndex + 2] = low
            stereo[outputIndex + 3] = high
            inputIndex += 2
            outputIndex += 4
        }
        return stereo
    }

    fun downmixStereoToMono(pcm: ByteArray, validByteCount: Int): ByteArray {
        val frames = validByteCount.coerceIn(0, pcm.size) / 4
        val mono = ByteArray(frames * 2)
        repeat(frames) { frame ->
            val sum = readSample(pcm, frame * 4) + readSample(pcm, frame * 4 + 2)
            writeSample(mono, frame * 2, (sum / 2).toShort())
        }
        return mono
    }

    fun mix(mic: ByteArray, appAudio: ByteArray): Pcm16MixResult = mix(mic, appAudio, null, null)

    fun mix(mic: ByteArray, appAudio: ByteArray, soundboardBgm: ByteArray?, soundboardSe: ByteArray?) =
        mixBuses(mic, appAudio) { index ->
            val bgm = if (soundboardBgm != null && index + 1 < soundboardBgm.size) readSample(soundboardBgm, index) else 0
            val se = if (soundboardSe != null && index + 1 < soundboardSe.size) readSample(soundboardSe, index) else 0
            (bgm + se) / PCM_SCALE
        }

    // Preserve headroom when several pads overlap until the final limiter.
    fun mix(mic: ByteArray, appAudio: ByteArray, buses: SoundboardRenderResult, isStereo: Boolean = true) =
        mixBuses(mic, appAudio) { index ->
            if (isStereo) {
                val sample = index / 2
                buses.bgm.getOrElse(sample) { 0f } + buses.se.getOrElse(sample) { 0f }
            } else {
                stereoFrameToMono(buses.bgm, index) + stereoFrameToMono(buses.se, index)
            }
        }

    private fun stereoFrameToMono(bus: FloatArray, left: Int): Float =
        (bus.getOrElse(left) { 0f } + bus.getOrElse(left + 1) { 0f }) * 0.5f

    private inline fun mixBuses(mic: ByteArray, appAudio: ByteArray, extra: (Int) -> Float): Pcm16MixResult {
        var byteCount = minOf(mic.size, appAudio.size)
        byteCount -= byteCount % 2
        val output = ByteArray(byteCount)
        var squaredLevelSum = 0.0
        var peakLevel = 0f
        var sampleCount = 0L
        var clippedSampleCount = 0L
        var index = 0
        while (index + 1 < byteCount) {
            val micSample = readSample(mic, index)
            val appSample = readSample(appAudio, index)
            val rawMix = (micSample + appSample) / PCM_SCALE + extra(index)
            if (abs(rawMix) >= 1f) {
                clippedSampleCount += 1
            }
            val limited = NativeAudioSoftLimiter.limit(rawMix)
            val outputValue = (limited * PCM_SCALE).toInt().coerceIn(
                -NativeAudioSoftLimiter.PCM16_CEILING_SAMPLE,
                NativeAudioSoftLimiter.PCM16_CEILING_SAMPLE
            )
            writeSample(output, index, outputValue.toShort())
            val level = abs(outputValue / PCM_SCALE).coerceIn(0f, 1f)
            squaredLevelSum += level.toDouble() * level.toDouble()
            peakLevel = max(peakLevel, level)
            sampleCount += 1
            index += 2
        }
        return Pcm16MixResult(
            pcm = output,
            levels = PcmLevelStats(
                squaredLevelSum = squaredLevelSum,
                peakLevel = peakLevel,
                sampleCount = sampleCount,
                clippedSampleCount = clippedSampleCount
            )
        )
    }

    private fun readSample(buffer: ByteArray, index: Int): Int =
        ((buffer[index + 1].toInt() shl 8) or (buffer[index].toInt() and 0xff)).toShort().toInt()

    private fun writeSample(buffer: ByteArray, index: Int, sample: Short) {
        buffer[index] = (sample.toInt() and 0xff).toByte()
        buffer[index + 1] = ((sample.toInt() shr 8) and 0xff).toByte()
    }

}
