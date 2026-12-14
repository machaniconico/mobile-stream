package com.mobilelivecaster.streaming

import java.io.Closeable

/**
 * Block-based voice pitch engine used by [MicPcmProcessor] in place of the
 * legacy per-sample pitch shifter. Implementations are not thread-safe; the
 * owning [MicProcessingEffect] monitor serializes every call.
 */
internal interface BlockVoicePitchEngine : Closeable {
    /** Algorithmic latency in frames; constant for the engine lifetime and > 0. */
    val latencyFrames: Int

    fun setSemitones(semitones: Float)

    fun reset()

    /** Processes [frameCount] interleaved frames in place; returns false on failure. */
    fun processInterleaved(samples: FloatArray, frameCount: Int): Boolean
}

internal class SignalsmithVoicePitchEngine private constructor(
    private var handle: Long,
    override val latencyFrames: Int
) : BlockVoicePitchEngine {
    override fun setSemitones(semitones: Float) {
        val currentHandle = handle
        if (currentHandle != 0L) {
            SignalsmithVoicePitchNative.nativeSetSemitones(currentHandle, semitones)
        }
    }

    override fun reset() {
        val currentHandle = handle
        if (currentHandle != 0L) {
            SignalsmithVoicePitchNative.nativeReset(currentHandle)
        }
    }

    override fun processInterleaved(samples: FloatArray, frameCount: Int): Boolean {
        val currentHandle = handle
        if (currentHandle == 0L) {
            return false
        }
        return SignalsmithVoicePitchNative.nativeProcess(currentHandle, samples, frameCount) == 0
    }

    override fun close() {
        val releasedHandle = handle
        if (releasedHandle == 0L) {
            return
        }
        handle = 0L
        SignalsmithVoicePitchNative.nativeRelease(releasedHandle)
    }

    companion object {
        private const val MAXIMUM_LATENCY_SECONDS = 0.060

        fun maximumBlockFrames(sampleRate: Int): Int = maxOf(1, sampleRate / 10)

        fun createOrNull(
            sampleRate: Int,
            channelCount: Int,
            maximumBlockFrames: Int
        ): SignalsmithVoicePitchEngine? {
            if (!SignalsmithVoicePitchNative.isAvailable()) {
                return null
            }
            val handle = SignalsmithVoicePitchNative.nativeCreate(sampleRate, channelCount, maximumBlockFrames)
            if (handle == 0L) {
                return null
            }
            val latencyFrames = SignalsmithVoicePitchNative.nativeLatencyFrames(handle)
            val maximumLatencyFrames = (sampleRate.toDouble() * MAXIMUM_LATENCY_SECONDS).toInt()
            if (latencyFrames < 1 || latencyFrames > maximumLatencyFrames) {
                SignalsmithVoicePitchNative.nativeRelease(handle)
                return null
            }
            return SignalsmithVoicePitchEngine(handle, latencyFrames)
        }
    }
}
