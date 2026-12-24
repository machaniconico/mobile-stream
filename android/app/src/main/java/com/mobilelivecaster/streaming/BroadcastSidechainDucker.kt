package com.mobilelivecaster.streaming

import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.pow
import kotlin.math.roundToInt

internal data class BroadcastSidechainDuckingSnapshot(
    val supported: Boolean = false,
    val active: Boolean = false,
    val duckedFrames: Long = 0L,
    val currentGain: Float = 1f,
    val maximumReductionDb: Float = 0f,
    val backend: String = BroadcastSidechainDucker.UNAVAILABLE_BACKEND
)

internal class BroadcastSidechainDucker(
    sampleRate: Int,
    channelCount: Int,
    initialProfile: MicEffectsProfile = MicEffectsProfile()
) {
    private val sampleRate = sampleRate.coerceAtLeast(1)
    private val channelCount = channelCount.coerceAtLeast(1)
    private val bytesPerFrame = this.channelCount * Short.SIZE_BYTES

    private var configuration = Configuration.from(initialProfile, this.sampleRate)
    private var holdFramesRemaining = 0
    private var currentGain = 1.0
    private var duckedFrames = 0L
    private var maximumReductionDb = 0.0
    private var directBackendObserved = false

    @Synchronized
    fun updateProfile(profile: MicEffectsProfile, micSilent: Boolean = false) {
        val nextConfiguration = Configuration.from(profile, sampleRate)
        if (configuration != nextConfiguration || !nextConfiguration.enabled || micSilent) {
            resetEnvelopeLocked()
        }
        configuration = nextConfiguration
    }

    @Synchronized
    fun processInPlace(
        postFaderMicPcm: ByteArray,
        appAudioPcm: ByteArray,
        micSilent: Boolean,
        micFrameValidity: BooleanArray? = null,
        bgmPcm: ByteArray? = null,
        duckBgm: Boolean = true,
        frameGains: FloatArray? = null
    ) {
        frameGains?.fill(1f)
        directBackendObserved = true
        val currentConfiguration = configuration
        if (!currentConfiguration.enabled || micSilent) {
            resetEnvelopeLocked()
            return
        }

        if (!currentGain.isFinite()) {
            resetEnvelopeLocked()
        }
        val appFrameCount = appAudioPcm.size / bytesPerFrame
        val micFrameCount = postFaderMicPcm.size / bytesPerFrame
        repeat(appFrameCount) { frame ->
            val micFrameIsValid = micFrameValidity == null ||
                (frame < micFrameValidity.size && micFrameValidity[frame])
            val thresholdExceeded = micFrameIsValid && frame < micFrameCount &&
                framePeak(postFaderMicPcm, frame) > currentConfiguration.thresholdLinear
            val duckRequested = if (thresholdExceeded) {
                holdFramesRemaining = currentConfiguration.holdFrames
                true
            } else if (holdFramesRemaining > 0) {
                holdFramesRemaining -= 1
                true
            } else {
                false
            }

            val targetGain = if (duckRequested) currentConfiguration.duckedGain else 1.0
            val coefficient = if (targetGain < currentGain) {
                currentConfiguration.attackCoefficient
            } else {
                currentConfiguration.releaseCoefficient
            }
            currentGain += (targetGain - currentGain) * coefficient
            if (!currentGain.isFinite()) {
                resetEnvelopeLocked()
            } else if (!duckRequested && 1.0 - currentGain < UNITY_SNAP_EPSILON) {
                currentGain = 1.0
            }
            currentGain = currentGain.coerceIn(currentConfiguration.duckedGain, 1.0)

            if (currentGain < 1.0) {
                applyFrameGain(appAudioPcm, frame, currentGain)
                if (frameGains != null && frame < frameGains.size) frameGains[frame] = currentGain.toFloat()
                if (duckBgm && bgmPcm != null && bgmPcm !== appAudioPcm && frame < bgmPcm.size / bytesPerFrame) {
                    applyFrameGain(bgmPcm, frame, currentGain)
                }
                duckedFrames = saturatingIncrement(duckedFrames)
                maximumReductionDb = max(
                    maximumReductionDb,
                    -20.0 * log10(currentGain.coerceAtLeast(MINIMUM_LINEAR_GAIN))
                )
            }
        }
    }

    @Synchronized
    fun reset() {
        resetEnvelopeLocked()
        duckedFrames = 0L
        maximumReductionDb = 0.0
    }

    @Synchronized
    fun snapshot(): BroadcastSidechainDuckingSnapshot = BroadcastSidechainDuckingSnapshot(
        supported = directBackendObserved,
        active = currentGain < 1.0,
        duckedFrames = duckedFrames,
        currentGain = currentGain.toFiniteFloat(1f).coerceIn(0f, 1f),
        maximumReductionDb = maximumReductionDb.toFiniteFloat(0f).coerceAtLeast(0f),
        backend = if (directBackendObserved) DIRECT_BACKEND else UNAVAILABLE_BACKEND
    )

    private fun resetEnvelopeLocked() {
        holdFramesRemaining = 0
        currentGain = 1.0
    }

    private fun framePeak(pcm: ByteArray, frame: Int): Double {
        val frameOffset = frame * bytesPerFrame
        var peak = 0
        repeat(channelCount) { channel ->
            val sampleOffset = frameOffset + channel * Short.SIZE_BYTES
            peak = max(peak, abs(readPcm16(pcm, sampleOffset)))
        }
        return peak.toDouble() / PCM16_SCALE
    }

    private fun applyFrameGain(pcm: ByteArray, frame: Int, gain: Double) {
        val frameOffset = frame * bytesPerFrame
        repeat(channelCount) { channel ->
            val sampleOffset = frameOffset + channel * Short.SIZE_BYTES
            val output = (readPcm16(pcm, sampleOffset).toDouble() * gain)
                .toInt()
                .coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt())
            writePcm16(pcm, sampleOffset, output)
        }
    }

    private fun readPcm16(pcm: ByteArray, offset: Int): Int = (
        (pcm[offset + 1].toInt() shl 8) or
            (pcm[offset].toInt() and 0xff)
        ).toShort().toInt()

    private fun writePcm16(pcm: ByteArray, offset: Int, sample: Int) {
        pcm[offset] = (sample and 0xff).toByte()
        pcm[offset + 1] = ((sample shr 8) and 0xff).toByte()
    }

    private data class Configuration(
        val enabled: Boolean,
        val thresholdLinear: Double,
        val duckedGain: Double,
        val attackCoefficient: Double,
        val holdFrames: Int,
        val releaseCoefficient: Double
    ) {
        companion object {
            fun from(profile: MicEffectsProfile, sampleRate: Int): Configuration {
                val thresholdDb = profile.duckingThresholdDb.finiteIn(-60f, -10f, -32f).toDouble()
                val attenuationDb = profile.duckingAttenuationDb.finiteIn(0f, 24f, 12f).toDouble()
                val attackMs = profile.duckingAttackMs.finiteIn(5f, 250f, 20f).toDouble()
                val holdMs = profile.duckingHoldMs.finiteIn(0f, 1_000f, 180f).toDouble()
                val releaseMs = profile.duckingReleaseMs.finiteIn(50f, 2_000f, 350f).toDouble()
                return Configuration(
                    enabled = profile.duckingEnabled,
                    thresholdLinear = 10.0.pow(thresholdDb / 20.0),
                    duckedGain = 10.0.pow(-attenuationDb / 20.0),
                    attackCoefficient = smoothingCoefficient(attackMs, sampleRate),
                    holdFrames = (holdMs * sampleRate.toDouble() / 1_000.0)
                        .roundToInt()
                        .coerceAtLeast(0),
                    releaseCoefficient = smoothingCoefficient(releaseMs, sampleRate)
                )
            }

            private fun smoothingCoefficient(durationMs: Double, sampleRate: Int): Double {
                val durationFrames = (durationMs * sampleRate.toDouble() / 1_000.0)
                    .coerceAtLeast(1.0)
                return 1.0 - exp(-1.0 / durationFrames)
            }
        }
    }

    companion object {
        const val DIRECT_BACKEND = "android-direct-mediacodec"
        const val UNAVAILABLE_BACKEND = "unavailable-rootencoder"
        private const val PCM16_SCALE = 32_768.0
        private const val MINIMUM_LINEAR_GAIN = 1.0e-12
        private const val UNITY_SNAP_EPSILON = 1.0e-9
    }
}

private fun Float.finiteIn(minimum: Float, maximum: Float, fallback: Float): Float =
    if (isFinite()) coerceIn(minimum, maximum) else fallback

private fun Double.toFiniteFloat(fallback: Float): Float =
    if (isFinite()) toFloat() else fallback

private fun saturatingIncrement(value: Long): Long =
    if (value == Long.MAX_VALUE) Long.MAX_VALUE else value + 1L
