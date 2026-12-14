package com.mobilelivecaster.streaming

import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.log10
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

internal data class MicPcmProcessingStats(
    val processedSamples: Int,
    val gatedSamples: Int,
    val limitedSamples: Int,
    val compressedSamples: Int = 0,
    val maximumCompressorGainReductionDb: Float = 0f,
    val pitchWarmupFrames: Int = 0,
    val pitchAlignmentReady: Boolean = true
)

internal class MicPcmProcessor(
    private val sampleRate: Int,
    private val channelCount: Int,
    private val blockPitchEngine: BlockVoicePitchEngine? = null
) {
    private val robotStep: Float
    private val detectorReleaseCoefficient: Float
    private val gateAttackStep: Float
    private val gateReleaseStep: Float
    private val gateHoldFrameCount: Int
    private val eqState1: FloatArray
    private val eqState2: FloatArray
    private val pitchMinimumDelayFrames: Int
    private val pitchMaximumDelayFrames: Int
    private val pitchDelayRangeFrames: Float
    private val pitchRingFrameCount: Int
    private val pitchRing: FloatArray
    private val reverbTapOneFrames: Int
    private val reverbTapTwoFrames: Int
    private val reverbTapThreeFrames: Int
    private val reverbRingFrameCount: Int
    private val reverbRing: FloatArray
    private val gateResetGeneration = AtomicInteger(0)
    private val dspResetGeneration = AtomicInteger(0)
    private val eqB0 = FloatArray(EQ_BAND_COUNT) { 1f }
    private val eqB1 = FloatArray(EQ_BAND_COUNT)
    private val eqB2 = FloatArray(EQ_BAND_COUNT)
    private val eqA1 = FloatArray(EQ_BAND_COUNT)
    private val eqA2 = FloatArray(EQ_BAND_COUNT)
    private val eqBandEnabled = BooleanArray(EQ_BAND_COUNT)
    private val pitchWindow = FloatArray(PITCH_WINDOW_TABLE_SIZE) { index ->
        val phase = index.toDouble() / PITCH_WINDOW_TABLE_SIZE.toDouble()
        val value = sin(PI * phase)
        (value * value).toFloat()
    }
    private var robotPhase = 0f
    private var appliedGateResetGeneration = 0
    private var appliedDspResetGeneration = 0
    private var configuredGateOpenThreshold = Float.NaN
    private var configuredCompression = Float.NaN
    private var configuredCompressorAdvancedEnabled = false
    private var configuredCompressorThresholdDb = Float.NaN
    private var configuredCompressorRatio = Float.NaN
    private var configuredCompressorKneeDb = Float.NaN
    private var configuredCompressorAttackMs = Float.NaN
    private var configuredCompressorReleaseMs = Float.NaN
    private var configuredCompressorMakeupGainDb = Float.NaN
    private var configuredEqLowDb = Float.NaN
    private var configuredEqMidDb = Float.NaN
    private var configuredEqHighDb = Float.NaN
    private var configuredPitchSemitones = Float.NaN
    private var configuredReverbMix = Float.NaN
    private var configuredPresetId: String? = null
    private var detectorEnvelope = 0f
    private var gateOpen = false
    private var gateHoldFramesRemaining = 0
    private var gateGain = 0f
    private var currentFrameSampleCount = 0
    private var currentFramePeak = 0f
    private var currentFrameGateGain = 0f
    private var currentFrameCompressorPeak = 0f
    private var currentFrameCompressorGain = 1f
    private var compressorGain = 1f
    private var currentFramePitchWarmupRequired = false
    private var eqProcessingEnabled = false
    private var pitchProcessingEnabled = false
    private var pitchShiftsUp = false
    private var pitchPhase = 0f
    private var pitchPhaseIncrement = 0f
    private var pitchWriteFrame = 0
    private var pitchProcessedFrames = 0
    private var pitchFrameControlReady = false
    private var pitchFrameDelayA = 0f
    private var pitchFrameDelayB = 0f
    private var pitchFrameWeightA = 0f
    private var reverbProcessingEnabled = false
    private var reverbWriteFrame = 0

    init {
        require(sampleRate > 0) { "Microphone sample rate must be positive" }
        require(channelCount > 0) { "Microphone channel count must be positive" }
        robotStep = (2.0 * PI * ROBOT_FREQUENCY_HZ / sampleRate).toFloat()
        detectorReleaseCoefficient = exp(
            -1.0 / (sampleRate.toDouble() * DETECTOR_RELEASE_SECONDS)
        ).toFloat()
        gateAttackStep = (
            1.0 / maxOf(1.0, sampleRate.toDouble() * GATE_ATTACK_SECONDS)
        ).toFloat()
        gateReleaseStep = (
            1.0 / maxOf(1.0, sampleRate.toDouble() * GATE_RELEASE_SECONDS)
        ).toFloat()
        gateHoldFrameCount = maxOf(
            0,
            (sampleRate.toDouble() * GATE_HOLD_SECONDS).roundToInt()
        )

        eqState1 = FloatArray(EQ_BAND_COUNT * channelCount)
        eqState2 = FloatArray(EQ_BAND_COUNT * channelCount)

        pitchMinimumDelayFrames = maxOf(
            1,
            (sampleRate.toDouble() * PITCH_MINIMUM_DELAY_SECONDS).roundToInt()
        )
        pitchMaximumDelayFrames = maxOf(
            pitchMinimumDelayFrames + 2,
            (sampleRate.toDouble() * PITCH_MAXIMUM_DELAY_SECONDS).roundToInt()
        )
        pitchDelayRangeFrames = (pitchMaximumDelayFrames - pitchMinimumDelayFrames).toFloat()
        pitchRingFrameCount = pitchMaximumDelayFrames + 2
        pitchRing = FloatArray(pitchRingFrameCount * channelCount)

        reverbTapOneFrames = maxOf(
            1,
            (sampleRate.toDouble() * REVERB_TAP_ONE_SECONDS).roundToInt()
        )
        reverbTapTwoFrames = maxOf(
            reverbTapOneFrames + 1,
            (sampleRate.toDouble() * REVERB_TAP_TWO_SECONDS).roundToInt()
        )
        reverbTapThreeFrames = maxOf(
            reverbTapTwoFrames + 1,
            (sampleRate.toDouble() * REVERB_TAP_THREE_SECONDS).roundToInt()
        )
        reverbRingFrameCount = reverbTapThreeFrames + 1
        reverbRing = FloatArray(reverbRingFrameCount * channelCount)
    }

    fun requestGateReset() {
        gateResetGeneration.incrementAndGet()
    }

    fun requestDspReset() {
        dspResetGeneration.incrementAndGet()
    }

    fun appliedAlgorithmicLatencyFrames(): Int =
        if (pitchProcessingEnabled) nominalPitchAlgorithmicLatencyFrames() else 0

    fun nominalPitchAlgorithmicLatencyFrames(): Int =
        if (blockPitchEngine != null) {
            blockPitchLatencyFrames
        } else {
            (pitchMinimumDelayFrames + pitchMaximumDelayFrames) / 2
        }

    fun maximumPitchDelayFrames(): Int =
        if (blockPitchEngine != null) blockPitchLatencyFrames else pitchMaximumDelayFrames

    fun process(
        pcmBuffer: ByteArray,
        profile: MicEffectsProfile,
        outputVolume: Float = 1f
    ): MicPcmProcessingStats {
        val gain = 10.0.pow(
            finiteOrDefault(profile.inputGainDb, 0f).coerceIn(-12f, 12f).toDouble() / 20.0
        ).toFloat()
        val gateOpenThreshold = 10.0.pow(
            finiteOrDefault(profile.noiseGateDb, -60f).coerceIn(-70f, -25f).toDouble() / 20.0
        ).toFloat()
        val eqLowDb = sanitizedEffectValue(profile.eqLowDb, -12f, 12f)
        val eqMidDb = sanitizedEffectValue(profile.eqMidDb, -12f, 12f)
        val eqHighDb = sanitizedEffectValue(profile.eqHighDb, -12f, 12f)
        val pitchSemitones = sanitizedEffectValue(profile.voicePitchSemitones, -12f, 12f)
        val reverbMix = sanitizedEffectValue(profile.reverbMix, 0f, MAX_REVERB_MIX)
        val compression = finiteOrDefault(profile.compression, 0.15f).coerceIn(0f, 1f)
        val compressorAdvancedEnabled = profile.compressorAdvancedEnabled
        val compressorThresholdDb = if (compressorAdvancedEnabled) {
            finiteOrDefault(profile.compressorThresholdDb, COMPRESSOR_THRESHOLD_DB.toFloat())
                .coerceIn(MIN_COMPRESSOR_THRESHOLD_DB, MAX_COMPRESSOR_THRESHOLD_DB)
        } else {
            COMPRESSOR_THRESHOLD_DB.toFloat()
        }
        val compressorRatio = if (compressorAdvancedEnabled) {
            finiteOrDefault(profile.compressorRatio, DEFAULT_ADVANCED_COMPRESSOR_RATIO)
                .coerceIn(MIN_COMPRESSOR_RATIO, MAX_COMPRESSOR_RATIO)
        } else {
            1f + compression * 7f
        }
        val compressorKneeDb = if (compressorAdvancedEnabled) {
            finiteOrDefault(profile.compressorKneeDb, COMPRESSOR_KNEE_DB.toFloat())
                .coerceIn(MIN_COMPRESSOR_KNEE_DB, MAX_COMPRESSOR_KNEE_DB)
        } else {
            COMPRESSOR_KNEE_DB.toFloat()
        }
        val compressorAttackMs = if (compressorAdvancedEnabled) {
            finiteOrDefault(profile.compressorAttackMs, DEFAULT_COMPRESSOR_ATTACK_MS)
                .coerceIn(MIN_COMPRESSOR_ATTACK_MS, MAX_COMPRESSOR_ATTACK_MS)
        } else {
            DEFAULT_COMPRESSOR_ATTACK_MS
        }
        val compressorReleaseMs = if (compressorAdvancedEnabled) {
            finiteOrDefault(profile.compressorReleaseMs, DEFAULT_COMPRESSOR_RELEASE_MS)
                .coerceIn(MIN_COMPRESSOR_RELEASE_MS, MAX_COMPRESSOR_RELEASE_MS)
        } else {
            DEFAULT_COMPRESSOR_RELEASE_MS
        }
        val compressorMakeupGainDb = if (compressorAdvancedEnabled) {
            finiteOrDefault(profile.compressorMakeupGainDb, 0f)
                .coerceIn(MIN_COMPRESSOR_MAKEUP_GAIN_DB, MAX_COMPRESSOR_MAKEUP_GAIN_DB)
        } else {
            0f
        }
        val compressorEnabled = if (compressorAdvancedEnabled) {
            compressorRatio > 1f || compressorMakeupGainDb > 0f
        } else {
            compression > 0f
        }
        val compressorAttackCoefficient = compressorTimeCoefficient(compressorAttackMs)
        val compressorReleaseCoefficient = compressorTimeCoefficient(compressorReleaseMs)
        val compressorMakeupGain = 10.0.pow(compressorMakeupGainDb.toDouble() / 20.0).toFloat()
        prepareGate(gateOpenThreshold)
        prepareDsp(
            compression = compression,
            compressorAdvancedEnabled = compressorAdvancedEnabled,
            compressorThresholdDb = compressorThresholdDb,
            compressorRatio = compressorRatio,
            compressorKneeDb = compressorKneeDb,
            compressorAttackMs = compressorAttackMs,
            compressorReleaseMs = compressorReleaseMs,
            compressorMakeupGainDb = compressorMakeupGainDb,
            eqLowDb = eqLowDb,
            eqMidDb = eqMidDb,
            eqHighDb = eqHighDb,
            pitchSemitones = pitchSemitones,
            reverbMix = reverbMix,
            presetId = profile.presetId
        )
        val resolvedOutputVolume = finiteOrDefault(outputVolume, 1f).coerceIn(0f, 1f)
        val isBrightPreset = profile.presetId == "bright"
        val isRobotPreset = profile.presetId == "robot"
        val completeSampleCount = pcmBuffer.size / PCM_BYTES_PER_SAMPLE
        var sampleIndex = 0
        var processedSamples = 0
        var gatedSamples = 0
        var limitedSamples = 0
        var compressedSamples = 0
        var maximumCompressorGainReductionDb = 0f
        var pitchWarmupFrames = 0

        if (blockPitchEngine != null && pitchProcessingEnabled) {
            return processWithBlockPitchEngine(
                pcmBuffer = pcmBuffer,
                gain = gain,
                gateOpenThreshold = gateOpenThreshold,
                compressorEnabled = compressorEnabled,
                compressorRatio = compressorRatio,
                compressorThresholdDb = compressorThresholdDb,
                compressorKneeDb = compressorKneeDb,
                compressorAttackCoefficient = compressorAttackCoefficient,
                compressorReleaseCoefficient = compressorReleaseCoefficient,
                compressorMakeupGain = compressorMakeupGain,
                pitchSemitones = pitchSemitones,
                reverbMix = reverbMix,
                resolvedOutputVolume = resolvedOutputVolume,
                isBrightPreset = isBrightPreset,
                isRobotPreset = isRobotPreset
            )
        }

        while (sampleIndex < completeSampleCount) {
            if (currentFrameSampleCount == 0) {
                currentFramePeak = 0f
                currentFrameGateGain = gateGain
                currentFrameCompressorPeak = 0f
                currentFrameCompressorGain = compressorGain
                currentFramePitchWarmupRequired =
                    pitchProcessingEnabled && pitchProcessedFrames < pitchMaximumDelayFrames
            }
            val channelIndex = currentFrameSampleCount
            val byteIndex = sampleIndex * PCM_BYTES_PER_SAMPLE
            val sample = readPcm16(pcmBuffer, byteIndex)
            val inputNormalized = sample / PCM_NORMALIZATION_SCALE
            if (inputNormalized.isFinite()) {
                currentFramePeak = maxOf(currentFramePeak, abs(inputNormalized))
            }
            var normalized = inputNormalized * currentFrameGateGain

            if (currentFrameGateGain < 1f - GATE_UNITY_EPSILON) {
                gatedSamples += 1
            }
            normalized *= gain
            if (eqProcessingEnabled) {
                normalized = processEq(normalized, channelIndex)
            }
            if (compressorEnabled) {
                if (normalized.isFinite()) {
                    currentFrameCompressorPeak = maxOf(currentFrameCompressorPeak, abs(normalized))
                }
                val appliedGain = currentFrameCompressorGain.coerceIn(0f, 1f)
                normalized *= appliedGain
                if (appliedGain < 1f - COMPRESSOR_UNITY_EPSILON) {
                    compressedSamples += 1
                    maximumCompressorGainReductionDb = maxOf(
                        maximumCompressorGainReductionDb,
                        compressorGainReductionDb(appliedGain)
                    )
                }
                normalized *= compressorMakeupGain
            }

            normalized = when {
                isBrightPreset -> normalized + normalized * abs(normalized) * 0.16f
                isRobotPreset -> {
                    if (channelIndex == 0) {
                        robotPhase = (robotPhase + robotStep) % (2f * PI.toFloat())
                    }
                    normalized * (0.55f + 0.45f * sin(robotPhase.toDouble()).toFloat())
                }
                else -> normalized
            }

            if (pitchProcessingEnabled) {
                normalized = processPitch(normalized, channelIndex)
            }
            if (reverbProcessingEnabled) {
                normalized = processReverb(normalized, channelIndex, reverbMix)
            }
            if (currentFramePitchWarmupRequired) {
                normalized = 0f
            }

            if (abs(normalized) > NativeAudioSoftLimiter.KNEE_START) {
                limitedSamples += 1
            }
            normalized = softLimit(normalized) * resolvedOutputVolume
            val output = (
                normalized.coerceIn(
                    -NativeAudioSoftLimiter.TRUE_PEAK_CEILING,
                    NativeAudioSoftLimiter.TRUE_PEAK_CEILING
                ) * Short.MAX_VALUE
                ).toInt().coerceIn(
                -NativeAudioSoftLimiter.PCM16_CEILING_SAMPLE,
                NativeAudioSoftLimiter.PCM16_CEILING_SAMPLE
            ).toShort()
            pcmBuffer[byteIndex] = (output.toInt() and 0xff).toByte()
            pcmBuffer[byteIndex + 1] = ((output.toInt() shr 8) and 0xff).toByte()

            sampleIndex += 1
            processedSamples += 1
            currentFrameSampleCount += 1
            if (currentFrameSampleCount == channelCount) {
                if (currentFramePitchWarmupRequired) {
                    pitchWarmupFrames += 1
                }
                updateGate(currentFramePeak, gateOpenThreshold)
                updateCompressor(
                    framePeak = currentFrameCompressorPeak,
                    enabled = compressorEnabled,
                    ratio = compressorRatio,
                    thresholdDb = compressorThresholdDb,
                    kneeDb = compressorKneeDb,
                    attackCoefficient = compressorAttackCoefficient,
                    releaseCoefficient = compressorReleaseCoefficient
                )
                currentFrameSampleCount = 0
                advanceDspFrame()
                currentFramePitchWarmupRequired = false
            }
        }

        return MicPcmProcessingStats(
            processedSamples = processedSamples,
            gatedSamples = gatedSamples,
            limitedSamples = limitedSamples,
            compressedSamples = compressedSamples,
            maximumCompressorGainReductionDb = maximumCompressorGainReductionDb,
            pitchWarmupFrames = pitchWarmupFrames,
            pitchAlignmentReady = !pitchProcessingEnabled ||
                pitchProcessedFrames >= pitchMaximumDelayFrames
        )
    }

    // Block pitch engine path. Kept after the legacy sample loop so the legacy
    // stage order and output stay untouched when no engine is attached.
    private val blockPitchLatencyFrames = blockPitchEngine?.latencyFrames ?: 0
    private var blockPitchScratch = FloatArray(
        if (blockPitchEngine != null) {
            SignalsmithVoicePitchEngine.maximumBlockFrames(sampleRate) * channelCount
        } else {
            0
        }
    )
    private var blockPitchResetPending = true
    private var blockPitchWarmupProcessedFrames = 0
    private var blockPitchEngineClosed = false

    var blockPitchEngineFailureCount = 0
        private set

    /** Releases the block pitch engine once; later pitch-configured audio is silenced. */
    fun close() {
        if (blockPitchEngineClosed) {
            return
        }
        blockPitchEngineClosed = true
        blockPitchEngine?.close()
    }

    private fun processWithBlockPitchEngine(
        pcmBuffer: ByteArray,
        gain: Float,
        gateOpenThreshold: Float,
        compressorEnabled: Boolean,
        compressorRatio: Float,
        compressorThresholdDb: Float,
        compressorKneeDb: Float,
        compressorAttackCoefficient: Float,
        compressorReleaseCoefficient: Float,
        compressorMakeupGain: Float,
        pitchSemitones: Float,
        reverbMix: Float,
        resolvedOutputVolume: Float,
        isBrightPreset: Boolean,
        isRobotPreset: Boolean
    ): MicPcmProcessingStats {
        val engine = blockPitchEngine
        val frameCount = pcmBuffer.size / PCM_BYTES_PER_SAMPLE / channelCount
        val sampleCount = frameCount * channelCount
        // A trailing incomplete frame (and any odd byte) is silenced and never carried.
        pcmBuffer.fill(0, sampleCount * PCM_BYTES_PER_SAMPLE, pcmBuffer.size)
        currentFrameSampleCount = 0
        if (engine == null || blockPitchEngineClosed) {
            pcmBuffer.fill(0)
            return MicPcmProcessingStats(
                processedSamples = 0,
                gatedSamples = 0,
                limitedSamples = 0,
                pitchWarmupFrames = frameCount,
                pitchAlignmentReady = false
            )
        }
        if (blockPitchResetPending) {
            engine.reset()
            engine.setSemitones(pitchSemitones)
            blockPitchWarmupProcessedFrames = 0
            blockPitchResetPending = false
        }
        if (blockPitchScratch.size < sampleCount) {
            blockPitchScratch = FloatArray(sampleCount)
        }
        val scratch = blockPitchScratch
        var gatedSamples = 0
        var limitedSamples = 0
        var compressedSamples = 0
        var maximumCompressorGainReductionDb = 0f
        var pitchWarmupFrames = 0

        var sampleIndex = 0
        repeat(frameCount) {
            currentFramePeak = 0f
            currentFrameGateGain = gateGain
            currentFrameCompressorPeak = 0f
            currentFrameCompressorGain = compressorGain
            for (channelIndex in 0 until channelCount) {
                val inputNormalized =
                    readPcm16(pcmBuffer, sampleIndex * PCM_BYTES_PER_SAMPLE) / PCM_NORMALIZATION_SCALE
                if (inputNormalized.isFinite()) {
                    currentFramePeak = maxOf(currentFramePeak, abs(inputNormalized))
                }
                var normalized = inputNormalized * currentFrameGateGain
                if (currentFrameGateGain < 1f - GATE_UNITY_EPSILON) {
                    gatedSamples += 1
                }
                normalized *= gain
                if (eqProcessingEnabled) {
                    normalized = processEq(normalized, channelIndex)
                }
                if (compressorEnabled) {
                    if (normalized.isFinite()) {
                        currentFrameCompressorPeak = maxOf(currentFrameCompressorPeak, abs(normalized))
                    }
                    val appliedGain = currentFrameCompressorGain.coerceIn(0f, 1f)
                    normalized *= appliedGain
                    if (appliedGain < 1f - COMPRESSOR_UNITY_EPSILON) {
                        compressedSamples += 1
                        maximumCompressorGainReductionDb = maxOf(
                            maximumCompressorGainReductionDb,
                            compressorGainReductionDb(appliedGain)
                        )
                    }
                    normalized *= compressorMakeupGain
                }
                normalized = when {
                    isBrightPreset -> normalized + normalized * abs(normalized) * 0.16f
                    isRobotPreset -> {
                        if (channelIndex == 0) {
                            robotPhase = (robotPhase + robotStep) % (2f * PI.toFloat())
                        }
                        normalized * (0.55f + 0.45f * sin(robotPhase.toDouble()).toFloat())
                    }
                    else -> normalized
                }
                scratch[sampleIndex] = normalized
                sampleIndex += 1
            }
            updateGate(currentFramePeak, gateOpenThreshold)
            updateCompressor(
                framePeak = currentFrameCompressorPeak,
                enabled = compressorEnabled,
                ratio = compressorRatio,
                thresholdDb = compressorThresholdDb,
                kneeDb = compressorKneeDb,
                attackCoefficient = compressorAttackCoefficient,
                releaseCoefficient = compressorReleaseCoefficient
            )
        }

        if (frameCount > 0 && !engine.processInterleaved(scratch, frameCount)) {
            // Never fall back to the dry microphone: silence the whole callback and restart.
            pcmBuffer.fill(0)
            engine.reset()
            blockPitchWarmupProcessedFrames = 0
            blockPitchEngineFailureCount += 1
            return MicPcmProcessingStats(
                processedSamples = sampleCount,
                gatedSamples = gatedSamples,
                limitedSamples = 0,
                compressedSamples = compressedSamples,
                maximumCompressorGainReductionDb = maximumCompressorGainReductionDb,
                pitchWarmupFrames = frameCount,
                pitchAlignmentReady = false
            )
        }

        sampleIndex = 0
        repeat(frameCount) {
            val frameWarmupRequired = blockPitchWarmupProcessedFrames < blockPitchLatencyFrames
            for (channelIndex in 0 until channelCount) {
                var normalized = boundedFinite(scratch[sampleIndex], DSP_STATE_LIMIT)
                if (reverbProcessingEnabled) {
                    normalized = processReverb(normalized, channelIndex, reverbMix)
                }
                if (frameWarmupRequired) {
                    normalized = 0f
                }
                if (abs(normalized) > NativeAudioSoftLimiter.KNEE_START) {
                    limitedSamples += 1
                }
                normalized = softLimit(normalized) * resolvedOutputVolume
                val output = (
                    normalized.coerceIn(
                        -NativeAudioSoftLimiter.TRUE_PEAK_CEILING,
                        NativeAudioSoftLimiter.TRUE_PEAK_CEILING
                    ) * Short.MAX_VALUE
                    ).toInt().coerceIn(
                    -NativeAudioSoftLimiter.PCM16_CEILING_SAMPLE,
                    NativeAudioSoftLimiter.PCM16_CEILING_SAMPLE
                ).toShort()
                val byteIndex = sampleIndex * PCM_BYTES_PER_SAMPLE
                pcmBuffer[byteIndex] = (output.toInt() and 0xff).toByte()
                pcmBuffer[byteIndex + 1] = ((output.toInt() shr 8) and 0xff).toByte()
                sampleIndex += 1
            }
            if (frameWarmupRequired) {
                pitchWarmupFrames += 1
                blockPitchWarmupProcessedFrames += 1
            }
            if (reverbProcessingEnabled) {
                reverbWriteFrame += 1
                if (reverbWriteFrame == reverbRingFrameCount) {
                    reverbWriteFrame = 0
                }
            }
        }

        return MicPcmProcessingStats(
            processedSamples = sampleCount,
            gatedSamples = gatedSamples,
            limitedSamples = limitedSamples,
            compressedSamples = compressedSamples,
            maximumCompressorGainReductionDb = maximumCompressorGainReductionDb,
            pitchWarmupFrames = pitchWarmupFrames,
            pitchAlignmentReady = blockPitchWarmupProcessedFrames >= blockPitchLatencyFrames
        )
    }

    private fun prepareGate(gateOpenThreshold: Float) {
        val requestedGeneration = gateResetGeneration.get()
        if (
            requestedGeneration != appliedGateResetGeneration ||
            gateOpenThreshold.toBits() != configuredGateOpenThreshold.toBits()
        ) {
            detectorEnvelope = 0f
            gateOpen = false
            gateHoldFramesRemaining = 0
            gateGain = 0f
            currentFramePeak = 0f
            currentFrameGateGain = 0f
            configuredGateOpenThreshold = gateOpenThreshold
            appliedGateResetGeneration = requestedGeneration
        }
    }

    private fun prepareDsp(
        compression: Float,
        compressorAdvancedEnabled: Boolean,
        compressorThresholdDb: Float,
        compressorRatio: Float,
        compressorKneeDb: Float,
        compressorAttackMs: Float,
        compressorReleaseMs: Float,
        compressorMakeupGainDb: Float,
        eqLowDb: Float,
        eqMidDb: Float,
        eqHighDb: Float,
        pitchSemitones: Float,
        reverbMix: Float,
        presetId: String
    ) {
        val requestedGeneration = dspResetGeneration.get()
        if (
            requestedGeneration == appliedDspResetGeneration &&
            compression.toBits() == configuredCompression.toBits() &&
            compressorAdvancedEnabled == configuredCompressorAdvancedEnabled &&
            compressorThresholdDb.toBits() == configuredCompressorThresholdDb.toBits() &&
            compressorRatio.toBits() == configuredCompressorRatio.toBits() &&
            compressorKneeDb.toBits() == configuredCompressorKneeDb.toBits() &&
            compressorAttackMs.toBits() == configuredCompressorAttackMs.toBits() &&
            compressorReleaseMs.toBits() == configuredCompressorReleaseMs.toBits() &&
            compressorMakeupGainDb.toBits() == configuredCompressorMakeupGainDb.toBits() &&
            eqLowDb.toBits() == configuredEqLowDb.toBits() &&
            eqMidDb.toBits() == configuredEqMidDb.toBits() &&
            eqHighDb.toBits() == configuredEqHighDb.toBits() &&
            pitchSemitones.toBits() == configuredPitchSemitones.toBits() &&
            reverbMix.toBits() == configuredReverbMix.toBits() &&
            presetId == configuredPresetId
        ) {
            return
        }

        resetDspState()
        blockPitchResetPending = true
        configureEq(eqLowDb, eqMidDb, eqHighDb)
        configurePitch(pitchSemitones)
        reverbProcessingEnabled = reverbMix > 0f
        configuredCompression = compression
        configuredCompressorAdvancedEnabled = compressorAdvancedEnabled
        configuredCompressorThresholdDb = compressorThresholdDb
        configuredCompressorRatio = compressorRatio
        configuredCompressorKneeDb = compressorKneeDb
        configuredCompressorAttackMs = compressorAttackMs
        configuredCompressorReleaseMs = compressorReleaseMs
        configuredCompressorMakeupGainDb = compressorMakeupGainDb
        configuredEqLowDb = eqLowDb
        configuredEqMidDb = eqMidDb
        configuredEqHighDb = eqHighDb
        configuredPitchSemitones = pitchSemitones
        configuredReverbMix = reverbMix
        configuredPresetId = presetId
        appliedDspResetGeneration = requestedGeneration
    }

    private fun resetDspState() {
        eqState1.fill(0f)
        eqState2.fill(0f)
        pitchRing.fill(0f)
        reverbRing.fill(0f)
        currentFrameSampleCount = 0
        currentFramePeak = 0f
        currentFrameGateGain = gateGain
        robotPhase = 0f
        compressorGain = 1f
        currentFrameCompressorPeak = 0f
        currentFrameCompressorGain = 1f
        pitchPhase = 0f
        pitchWriteFrame = 0
        pitchProcessedFrames = 0
        pitchFrameControlReady = false
        currentFramePitchWarmupRequired = false
        reverbWriteFrame = 0
    }

    private fun configureEq(lowDb: Float, midDb: Float, highDb: Float) {
        configureShelf(EQ_LOW_BAND, lowDb, EQ_LOW_FREQUENCY_HZ, highShelf = false)
        configurePeaking(EQ_MID_BAND, midDb, EQ_MID_FREQUENCY_HZ, EQ_MID_Q)
        configureShelf(EQ_HIGH_BAND, highDb, EQ_HIGH_FREQUENCY_HZ, highShelf = true)
        eqProcessingEnabled =
            eqBandEnabled[EQ_LOW_BAND] ||
            eqBandEnabled[EQ_MID_BAND] ||
            eqBandEnabled[EQ_HIGH_BAND]
    }

    private fun configureShelf(
        band: Int,
        gainDb: Float,
        targetFrequencyHz: Double,
        highShelf: Boolean
    ) {
        if (gainDb == 0f) {
            setEqIdentity(band)
            return
        }
        val frequencyHz = minOf(targetFrequencyHz, sampleRate.toDouble() * EQ_NYQUIST_FRACTION)
        val omega = 2.0 * PI * frequencyHz / sampleRate.toDouble()
        val cosine = cos(omega)
        val sine = sin(omega)
        val amplitude = 10.0.pow(gainDb.toDouble() / 40.0)
        val alpha = sine * sqrt(2.0) / 2.0
        val twoSqrtAmplitudeAlpha = 2.0 * sqrt(amplitude) * alpha
        val amplitudePlusOne = amplitude + 1.0
        val amplitudeMinusOne = amplitude - 1.0

        val b0: Double
        val b1: Double
        val b2: Double
        val a0: Double
        val a1: Double
        val a2: Double
        if (highShelf) {
            b0 = amplitude * (
                amplitudePlusOne + amplitudeMinusOne * cosine + twoSqrtAmplitudeAlpha
            )
            b1 = -2.0 * amplitude * (amplitudeMinusOne + amplitudePlusOne * cosine)
            b2 = amplitude * (
                amplitudePlusOne + amplitudeMinusOne * cosine - twoSqrtAmplitudeAlpha
            )
            a0 = amplitudePlusOne - amplitudeMinusOne * cosine + twoSqrtAmplitudeAlpha
            a1 = 2.0 * (amplitudeMinusOne - amplitudePlusOne * cosine)
            a2 = amplitudePlusOne - amplitudeMinusOne * cosine - twoSqrtAmplitudeAlpha
        } else {
            b0 = amplitude * (
                amplitudePlusOne - amplitudeMinusOne * cosine + twoSqrtAmplitudeAlpha
            )
            b1 = 2.0 * amplitude * (amplitudeMinusOne - amplitudePlusOne * cosine)
            b2 = amplitude * (
                amplitudePlusOne - amplitudeMinusOne * cosine - twoSqrtAmplitudeAlpha
            )
            a0 = amplitudePlusOne + amplitudeMinusOne * cosine + twoSqrtAmplitudeAlpha
            a1 = -2.0 * (amplitudeMinusOne + amplitudePlusOne * cosine)
            a2 = amplitudePlusOne + amplitudeMinusOne * cosine - twoSqrtAmplitudeAlpha
        }
        setEqCoefficients(band, b0, b1, b2, a0, a1, a2)
    }

    private fun configurePeaking(
        band: Int,
        gainDb: Float,
        targetFrequencyHz: Double,
        qualityFactor: Double
    ) {
        if (gainDb == 0f) {
            setEqIdentity(band)
            return
        }
        val frequencyHz = minOf(targetFrequencyHz, sampleRate.toDouble() * EQ_NYQUIST_FRACTION)
        val omega = 2.0 * PI * frequencyHz / sampleRate.toDouble()
        val cosine = cos(omega)
        val alpha = sin(omega) / (2.0 * qualityFactor)
        val amplitude = 10.0.pow(gainDb.toDouble() / 40.0)
        setEqCoefficients(
            band = band,
            b0 = 1.0 + alpha * amplitude,
            b1 = -2.0 * cosine,
            b2 = 1.0 - alpha * amplitude,
            a0 = 1.0 + alpha / amplitude,
            a1 = -2.0 * cosine,
            a2 = 1.0 - alpha / amplitude
        )
    }

    private fun setEqCoefficients(
        band: Int,
        b0: Double,
        b1: Double,
        b2: Double,
        a0: Double,
        a1: Double,
        a2: Double
    ) {
        if (
            !b0.isFinite() ||
            !b1.isFinite() ||
            !b2.isFinite() ||
            !a0.isFinite() ||
            !a1.isFinite() ||
            !a2.isFinite() ||
            abs(a0) < MINIMUM_BIQUAD_A0
        ) {
            setEqIdentity(band)
            return
        }
        val normalizedB0 = b0 / a0
        val normalizedB1 = b1 / a0
        val normalizedB2 = b2 / a0
        val normalizedA1 = a1 / a0
        val normalizedA2 = a2 / a0
        if (
            !normalizedB0.isFinite() ||
            !normalizedB1.isFinite() ||
            !normalizedB2.isFinite() ||
            !normalizedA1.isFinite() ||
            !normalizedA2.isFinite()
        ) {
            setEqIdentity(band)
            return
        }
        eqB0[band] = normalizedB0.toFloat()
        eqB1[band] = normalizedB1.toFloat()
        eqB2[band] = normalizedB2.toFloat()
        eqA1[band] = normalizedA1.toFloat()
        eqA2[band] = normalizedA2.toFloat()
        eqBandEnabled[band] = true
    }

    private fun setEqIdentity(band: Int) {
        eqB0[band] = 1f
        eqB1[band] = 0f
        eqB2[band] = 0f
        eqA1[band] = 0f
        eqA2[band] = 0f
        eqBandEnabled[band] = false
    }

    private fun processEq(input: Float, channelIndex: Int): Float {
        var output = input
        if (eqBandEnabled[EQ_LOW_BAND]) {
            output = processEqBand(output, channelIndex, EQ_LOW_BAND)
        }
        if (eqBandEnabled[EQ_MID_BAND]) {
            output = processEqBand(output, channelIndex, EQ_MID_BAND)
        }
        if (eqBandEnabled[EQ_HIGH_BAND]) {
            output = processEqBand(output, channelIndex, EQ_HIGH_BAND)
        }
        return boundedFinite(output, DSP_STATE_LIMIT)
    }

    private fun processEqBand(input: Float, channelIndex: Int, band: Int): Float {
        val stateIndex = channelIndex * EQ_BAND_COUNT + band
        val output = eqB0[band] * input + eqState1[stateIndex]
        val nextState1 = eqB1[band] * input - eqA1[band] * output + eqState2[stateIndex]
        val nextState2 = eqB2[band] * input - eqA2[band] * output
        if (!output.isFinite() || !nextState1.isFinite() || !nextState2.isFinite()) {
            eqState1[stateIndex] = 0f
            eqState2[stateIndex] = 0f
            return 0f
        }
        eqState1[stateIndex] = nextState1.coerceIn(-DSP_STATE_LIMIT, DSP_STATE_LIMIT)
        eqState2[stateIndex] = nextState2.coerceIn(-DSP_STATE_LIMIT, DSP_STATE_LIMIT)
        return output.coerceIn(-DSP_STATE_LIMIT, DSP_STATE_LIMIT)
    }

    private fun configurePitch(semitones: Float) {
        pitchProcessingEnabled = semitones != 0f
        if (!pitchProcessingEnabled) {
            pitchShiftsUp = false
            pitchPhaseIncrement = 0f
            return
        }
        val ratio = 2.0.pow(semitones.toDouble() / 12.0)
        pitchShiftsUp = ratio > 1.0
        pitchPhaseIncrement = (
            abs(1.0 - ratio) / pitchDelayRangeFrames.toDouble()
        ).toFloat()
    }

    private fun processPitch(input: Float, channelIndex: Int): Float {
        if (!pitchFrameControlReady) {
            preparePitchFrameControl()
        }
        val tapA = readPitchTap(channelIndex, pitchFrameDelayA)
        val tapB = readPitchTap(channelIndex, pitchFrameDelayB)
        pitchRing[pitchWriteFrame * channelCount + channelIndex] =
            boundedFinite(input, DSP_STATE_LIMIT)
        return boundedFinite(
            tapA * pitchFrameWeightA + tapB * (1f - pitchFrameWeightA),
            DSP_STATE_LIMIT
        )
    }

    private fun preparePitchFrameControl() {
        val phaseA = pitchPhase
        val phaseB = if (phaseA < 0.5f) phaseA + 0.5f else phaseA - 0.5f
        pitchFrameDelayA = pitchDelayForPhase(phaseA)
        pitchFrameDelayB = pitchDelayForPhase(phaseB)
        pitchFrameWeightA = pitchWindowAt(phaseA)
        pitchFrameControlReady = true
    }

    private fun pitchDelayForPhase(phase: Float): Float =
        if (pitchShiftsUp) {
            pitchMaximumDelayFrames.toFloat() - phase * pitchDelayRangeFrames
        } else {
            pitchMinimumDelayFrames.toFloat() + phase * pitchDelayRangeFrames
        }

    private fun pitchWindowAt(phase: Float): Float {
        val position = phase * PITCH_WINDOW_TABLE_SIZE.toFloat()
        val index = position.toInt().coerceIn(0, PITCH_WINDOW_TABLE_SIZE - 1)
        val nextIndex = if (index + 1 == PITCH_WINDOW_TABLE_SIZE) 0 else index + 1
        val fraction = position - index.toFloat()
        return (
            pitchWindow[index] +
                (pitchWindow[nextIndex] - pitchWindow[index]) * fraction
            ).coerceIn(0f, 1f)
    }

    private fun readPitchTap(channelIndex: Int, delayFrames: Float): Float {
        var readPosition = pitchWriteFrame.toFloat() - delayFrames
        if (readPosition < 0f) {
            readPosition += pitchRingFrameCount.toFloat()
        }
        val firstFrame = floor(readPosition.toDouble()).toInt()
        val secondFrame = if (firstFrame + 1 == pitchRingFrameCount) 0 else firstFrame + 1
        val fraction = readPosition - firstFrame.toFloat()
        val first = pitchRing[firstFrame * channelCount + channelIndex]
        val second = pitchRing[secondFrame * channelCount + channelIndex]
        return first + (second - first) * fraction
    }

    private fun processReverb(input: Float, channelIndex: Int, mix: Float): Float {
        val tapOne = readReverbTap(channelIndex, reverbTapOneFrames)
        val tapTwo = readReverbTap(channelIndex, reverbTapTwoFrames)
        val tapThree = readReverbTap(channelIndex, reverbTapThreeFrames)
        val wet = boundedFinite(
            tapOne * REVERB_TAP_ONE_WEIGHT +
                tapTwo * REVERB_TAP_TWO_WEIGHT +
                tapThree * REVERB_TAP_THREE_WEIGHT,
            REVERB_STATE_LIMIT
        )
        val feedback = (wet * REVERB_FEEDBACK).coerceIn(
            -REVERB_FEEDBACK_LIMIT,
            REVERB_FEEDBACK_LIMIT
        )
        reverbRing[reverbWriteFrame * channelCount + channelIndex] =
            boundedFinite(input + feedback, REVERB_STATE_LIMIT)
        return boundedFinite(input * (1f - mix) + wet * mix, DSP_STATE_LIMIT)
    }

    private fun readReverbTap(channelIndex: Int, delayFrames: Int): Float {
        var readFrame = reverbWriteFrame - delayFrames
        if (readFrame < 0) {
            readFrame += reverbRingFrameCount
        }
        return reverbRing[readFrame * channelCount + channelIndex]
    }

    private fun advanceDspFrame() {
        if (pitchProcessingEnabled) {
            pitchWriteFrame += 1
            if (pitchWriteFrame == pitchRingFrameCount) {
                pitchWriteFrame = 0
            }
            pitchPhase += pitchPhaseIncrement
            while (pitchPhase >= 1f) {
                pitchPhase -= 1f
            }
            if (pitchProcessedFrames < pitchMaximumDelayFrames) {
                pitchProcessedFrames += 1
            }
            pitchFrameControlReady = false
        }
        if (reverbProcessingEnabled) {
            reverbWriteFrame += 1
            if (reverbWriteFrame == reverbRingFrameCount) {
                reverbWriteFrame = 0
            }
        }
    }

    private fun updateCompressor(
        framePeak: Float,
        enabled: Boolean,
        ratio: Float,
        thresholdDb: Float,
        kneeDb: Float,
        attackCoefficient: Float,
        releaseCoefficient: Float
    ) {
        if (!enabled) {
            compressorGain = 1f
            return
        }
        val targetGain = compressorTargetGain(framePeak, ratio, thresholdDb, kneeDb)
        val coefficient = if (targetGain < compressorGain) {
            attackCoefficient
        } else {
            releaseCoefficient
        }
        val nextGain = targetGain + (compressorGain - targetGain) * coefficient
        compressorGain = if (nextGain.isFinite()) nextGain.coerceIn(0f, 1f) else 1f
    }

    private fun compressorTargetGain(
        framePeak: Float,
        ratio: Float,
        thresholdDb: Float,
        kneeDb: Float
    ): Float {
        if (!framePeak.isFinite() || framePeak <= COMPRESSOR_MINIMUM_AMPLITUDE || ratio <= 1f) {
            return 1f
        }
        val levelDb = 20.0 * log10(maxOf(framePeak, COMPRESSOR_MINIMUM_AMPLITUDE).toDouble())
        val overThresholdDb = levelDb - thresholdDb.toDouble()
        val resolvedKneeDb = maxOf(0.0, kneeDb.toDouble())
        val halfKneeDb = resolvedKneeDb / 2.0
        val reductionSlope = 1.0 - 1.0 / ratio.toDouble()
        val gainReductionDb = when {
            resolvedKneeDb <= 0.0 -> if (overThresholdDb <= 0.0) 0.0 else overThresholdDb * reductionSlope
            overThresholdDb <= -halfKneeDb -> 0.0
            overThresholdDb >= halfKneeDb -> overThresholdDb * reductionSlope
            else -> {
                val kneePosition = overThresholdDb + halfKneeDb
                reductionSlope * kneePosition * kneePosition / (2.0 * resolvedKneeDb)
            }
        }
        return 10.0.pow(-gainReductionDb / 20.0).toFloat().coerceIn(0f, 1f)
    }

    private fun compressorGainReductionDb(gain: Float): Float = (
        -20.0 * log10(maxOf(gain, COMPRESSOR_MINIMUM_AMPLITUDE).toDouble())
        ).toFloat().coerceIn(0f, COMPRESSOR_MAXIMUM_REPORTED_REDUCTION_DB)

    private fun compressorTimeCoefficient(timeMs: Float): Float = exp(
        -1.0 / (sampleRate.toDouble() * timeMs.toDouble() / 1_000.0)
    ).toFloat()

    private fun updateGate(framePeak: Float, gateOpenThreshold: Float) {
        detectorEnvelope = if (framePeak >= detectorEnvelope) {
            framePeak
        } else {
            framePeak + (detectorEnvelope - framePeak) * detectorReleaseCoefficient
        }

        val gateCloseThreshold = gateOpenThreshold * GATE_CLOSE_THRESHOLD_RATIO
        if (gateOpen) {
            if (detectorEnvelope >= gateCloseThreshold) {
                gateHoldFramesRemaining = gateHoldFrameCount
            } else if (gateHoldFramesRemaining > 0) {
                gateHoldFramesRemaining -= 1
            } else {
                gateOpen = false
            }
        } else if (detectorEnvelope >= gateOpenThreshold) {
            gateOpen = true
            gateHoldFramesRemaining = gateHoldFrameCount
        }

        gateGain = if (gateOpen) {
            minOf(1f, gateGain + gateAttackStep)
        } else {
            maxOf(0f, gateGain - gateReleaseStep)
        }
    }

    private fun readPcm16(buffer: ByteArray, byteIndex: Int): Int = (
        (buffer[byteIndex + 1].toInt() shl 8) or
            (buffer[byteIndex].toInt() and 0xff)
        ).toShort().toInt()

    private fun softLimit(value: Float): Float = NativeAudioSoftLimiter.limit(value)

    private fun sanitizedEffectValue(value: Float, minimum: Float, maximum: Float): Float {
        val sanitized = finiteOrDefault(value, 0f).coerceIn(minimum, maximum)
        return if (sanitized == 0f) 0f else sanitized
    }

    private fun boundedFinite(value: Float, limit: Float): Float =
        if (value.isFinite()) value.coerceIn(-limit, limit) else 0f

    private fun finiteOrDefault(value: Float, fallback: Float): Float =
        if (value.isFinite()) value else fallback

    private companion object {
        const val EQ_BAND_COUNT = 3
        const val EQ_LOW_BAND = 0
        const val EQ_MID_BAND = 1
        const val EQ_HIGH_BAND = 2
        const val EQ_LOW_FREQUENCY_HZ = 120.0
        const val EQ_MID_FREQUENCY_HZ = 1_500.0
        const val EQ_HIGH_FREQUENCY_HZ = 6_000.0
        const val EQ_MID_Q = 0.8
        const val EQ_NYQUIST_FRACTION = 0.45
        const val MINIMUM_BIQUAD_A0 = 1e-12
        const val PITCH_MINIMUM_DELAY_SECONDS = 0.012
        const val PITCH_MAXIMUM_DELAY_SECONDS = 0.052
        const val PITCH_WINDOW_TABLE_SIZE = 2_048
        const val REVERB_TAP_ONE_SECONDS = 0.0297
        const val REVERB_TAP_TWO_SECONDS = 0.0411
        const val REVERB_TAP_THREE_SECONDS = 0.0537
        const val REVERB_TAP_ONE_WEIGHT = 0.52f
        const val REVERB_TAP_TWO_WEIGHT = 0.31f
        const val REVERB_TAP_THREE_WEIGHT = 0.17f
        const val REVERB_FEEDBACK = 0.42f
        const val REVERB_FEEDBACK_LIMIT = 2f
        const val REVERB_STATE_LIMIT = 4f
        const val DSP_STATE_LIMIT = 256f
        const val MAX_REVERB_MIX = 0.5f
        const val COMPRESSOR_THRESHOLD_DB = -12.0
        const val COMPRESSOR_KNEE_DB = 6.0
        const val COMPRESSOR_ATTACK_SECONDS = 0.008
        const val COMPRESSOR_RELEASE_SECONDS = 0.120
        const val COMPRESSOR_MINIMUM_AMPLITUDE = 1e-6f
        const val COMPRESSOR_UNITY_EPSILON = 1e-4f
        const val COMPRESSOR_MAXIMUM_REPORTED_REDUCTION_DB = 120f
        const val DEFAULT_ADVANCED_COMPRESSOR_RATIO = 4f
        const val DEFAULT_COMPRESSOR_ATTACK_MS = 8f
        const val DEFAULT_COMPRESSOR_RELEASE_MS = 120f
        const val MIN_COMPRESSOR_THRESHOLD_DB = -40f
        const val MAX_COMPRESSOR_THRESHOLD_DB = -3f
        const val MIN_COMPRESSOR_RATIO = 1f
        const val MAX_COMPRESSOR_RATIO = 20f
        const val MIN_COMPRESSOR_KNEE_DB = 0f
        const val MAX_COMPRESSOR_KNEE_DB = 12f
        const val MIN_COMPRESSOR_ATTACK_MS = 1f
        const val MAX_COMPRESSOR_ATTACK_MS = 100f
        const val MIN_COMPRESSOR_RELEASE_MS = 20f
        const val MAX_COMPRESSOR_RELEASE_MS = 1_000f
        const val MIN_COMPRESSOR_MAKEUP_GAIN_DB = 0f
        const val MAX_COMPRESSOR_MAKEUP_GAIN_DB = 12f
        const val ROBOT_FREQUENCY_HZ = 32.0
        const val DETECTOR_RELEASE_SECONDS = 0.030
        const val GATE_HOLD_SECONDS = 0.080
        const val GATE_ATTACK_SECONDS = 0.005
        const val GATE_RELEASE_SECONDS = 0.120
        const val GATE_CLOSE_THRESHOLD_RATIO = 0.7f
        const val GATE_UNITY_EPSILON = 1e-4f
        const val PCM_BYTES_PER_SAMPLE = 2
        const val PCM_NORMALIZATION_SCALE = 32768f
    }
}
