package com.mobilelivecaster.streaming

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Build
import android.os.SystemClock
import com.pedro.encoder.input.audio.CustomAudioEffect
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.sqrt

internal data class BroadcastAudioProcessingResult(
    val pcm: ByteArray,
    val timelineOffsetUs: Long
)

class MicProcessingEffect internal constructor(
    context: Context,
    @Volatile private var settings: MicEffectsProfile,
    @Volatile private var broadcastMixer: BroadcastMixerProfile = BroadcastMixerProfile(),
    private val sampleRate: Int = 44100,
    private val isStereo: Boolean = true,
    private val broadcastTimelineAlignmentEnabled: Boolean = true,
    blockPitchEngineFactory: ((Int, Int, Int) -> BlockVoicePitchEngine?)?,
    blockPitchEngineUnavailableReason: String = "build-flag-disabled"
) : CustomAudioEffect() {
    constructor(
        context: Context,
        settings: MicEffectsProfile,
        broadcastMixer: BroadcastMixerProfile = BroadcastMixerProfile(),
        sampleRate: Int = 44100,
        isStereo: Boolean = true,
        broadcastTimelineAlignmentEnabled: Boolean = true
    ) : this(
        context,
        settings,
        broadcastMixer,
        sampleRate,
        isStereo,
        broadcastTimelineAlignmentEnabled,
        blockPitchEngineFactory = null
    )

    internal var soundboard: SoundboardVoiceMixer? = null
    private var soundboardGains = FloatArray(0)
    private val appContext = context.applicationContext
    private val audioManager = appContext.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val channelMask = if (isStereo) AudioFormat.CHANNEL_OUT_STEREO else AudioFormat.CHANNEL_OUT_MONO
    private val channelCount = if (isStereo) 2 else 1
    // The voice pitch engine is latched once per session; later profile updates never switch it.
    private val voicePitchEngineRequestedAtStart = settings.voicePitchEngine == VOICE_PITCH_ENGINE_SIGNALSMITH
    private val blockPitchEngine: BlockVoicePitchEngine? =
        if (voicePitchEngineRequestedAtStart && broadcastTimelineAlignmentEnabled) {
            blockPitchEngineFactory?.invoke(
                sampleRate,
                channelCount,
                SignalsmithVoicePitchEngine.maximumBlockFrames(sampleRate)
            )
        } else {
            null
        }
    private val voicePitchEngineActive =
        if (blockPitchEngine != null) VOICE_PITCH_ENGINE_SIGNALSMITH else VOICE_PITCH_ENGINE_LEGACY
    private val voicePitchEngineFallbackReason = when {
        !voicePitchEngineRequestedAtStart -> ""
        !broadcastTimelineAlignmentEnabled -> "publisher-unsupported"
        blockPitchEngineFactory == null -> blockPitchEngineUnavailableReason
        blockPitchEngine == null -> "engine-create-failed"
        else -> ""
    }
    private val pcmProcessor = MicPcmProcessor(sampleRate, channelCount, blockPitchEngine)
    private val broadcastSidechainDucker = BroadcastSidechainDucker(
        sampleRate = sampleRate,
        channelCount = channelCount,
        initialProfile = settings
    )
    private val appAudioAlignmentDelay = Pcm16FrameDelay(
        maximumDelayFrames = pcmProcessor.maximumPitchDelayFrames(),
        channelCount = channelCount
    )
    private val appAudioAlignmentValidityDelay = PcmFrameValidityDelay(
        maximumDelayFrames = pcmProcessor.maximumPitchDelayFrames()
    )
    private val broadcastLatencyBudgetFrames = pcmProcessor.nominalPitchAlgorithmicLatencyFrames()
    private val broadcastMicResidualLatencyDelay = Pcm16FrameDelay(
        maximumDelayFrames = broadcastLatencyBudgetFrames,
        channelCount = channelCount
    )
    private val broadcastMicValidityDelay = PcmFrameValidityDelay(
        maximumDelayFrames = broadcastLatencyBudgetFrames
    )
    private val broadcastAppResidualLatencyDelay = Pcm16FrameDelay(
        maximumDelayFrames = broadcastLatencyBudgetFrames,
        channelCount = channelCount
    )
    private val broadcastAppResidualValidityDelay = PcmFrameValidityDelay(
        maximumDelayFrames = broadcastLatencyBudgetFrames
    )
    private val broadcastMicValidityScratch = PcmFrameValidityScratch()
    private val appAudioValidityScratch = PcmFrameValidityScratch()
    private val appAudioAlignmentResetGeneration = AtomicInteger(0)
    private var appliedAppAudioAlignmentResetGeneration = 0
    private var appliedAppAudioCaptureGeneration = Long.MIN_VALUE
    @Volatile private var currentAlgorithmicLatencyFrames = 0
    @Volatile private var currentPitchAlignmentReady = false
    @Volatile private var hasCapturedMicSincePitchReset = false
    private val monitorTrackLock = Any()
    private val monitorCallbackLock = Any()
    private val monitorRecoveryState = AudioMonitorRecoveryState()
    @Volatile private var monitorReleased = false
    private var monitorDeviceCallbackRegistered = false
    private var monitorTrack: AudioTrack? = null
    private var monitorPreferredDeviceId: Int? = null
    private var monitorRoutedDeviceId: Int? = null
    private var monitorCreateRetryAfterElapsedMs = 0L
    private var micEffectsProcessedFrames = 0L
    private var micEffectsProcessedSamples = 0L
    private var micEffectsGatedSamples = 0L
    private var micEffectsCompressedSamples = 0L
    private var micEffectsMaximumCompressorGainReductionDb = 0f
    private var micEffectsLimitedSamples = 0L
    private var monitorWrittenFrames = 0L
    private var monitorDroppedFrames = 0L
    private var monitorWrittenBuffers = 0L
    private var monitorDroppedBuffers = 0L
    private var monitorLastError = ""
    private val monitorBacklog = MonitorPcmBacklog(
        capacityBytes = monitorPcmBytesForDuration(MONITOR_BACKLOG_MAX_DURATION_MS),
        frameSizeBytes = bytesPerFrame()
    )
    private var monitorEnqueueScratch = ByteArray(0)
    private val monitorWriteScratch = ByteArray(monitorBacklog.capacityBytes)
    private val monitorWriteProgressWatchdog = MonitorWriteProgressWatchdog()
    private val monitorPlaybackProgressWatchdog = MonitorPlaybackProgressWatchdog(
        minimumAcceptedFramesWithoutProgress = max(
            1L,
            sampleRate.toLong().coerceAtLeast(1L) *
                MONITOR_TRACK_TARGET_BUFFER_DURATION_MS.toLong() / 1_000L
        )
    )
    private val monitorPlaybackHeadTracker = AudioTrackPlaybackHeadTracker()
    private var monitorTrackAcceptedFrames = 0L
    private val micLevelWindowTargetSampleCount = sampleRate.toLong() * channelCount.toLong()
    private var micLevelWindowSquaredLevelSum = 0.0
    private var micLevelWindowPeakLevel = 0f
    private var micLevelWindowSampleCount = 0L
    private var micLevelWindowClippedSampleCount = 0L
    @Volatile private var micLevelSnapshot = MicLevelSnapshot()
    private var appAudioLevelWindowSquaredLevelSum = 0.0
    private var appAudioLevelWindowPeakLevel = 0f
    private var appAudioLevelWindowSampleCount = 0L
    private var appAudioLevelWindowClippedSampleCount = 0L
    @Volatile private var appAudioLevelSnapshot = MicLevelSnapshot()
    private var mixedAudioLevelWindowSquaredLevelSum = 0.0
    private var mixedAudioLevelWindowPeakLevel = 0f
    private var mixedAudioLevelWindowSampleCount = 0L
    private var mixedAudioLevelWindowClippedSampleCount = 0L
    @Volatile private var mixedAudioLevelSnapshot = MicLevelSnapshot()

    private val audioDeviceCallback = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>) {
            monitorRecoveryState.recordAudioDevicesAdded(
                addedDevices.asSequence().filter { it.isSink }.map { it.id }.toSet()
            )
        }

        override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>) {
            val removedDeviceIds = removedDevices.asSequence()
                .filter { it.isSink }
                .map { it.id }
                .toSet()
            monitorRecoveryState.recordAudioDevicesRemoved(removedDeviceIds)
            synchronized(monitorTrackLock) {
                val currentSettings = settings
                val headphonesConnected = runCatching { headphoneOutputDevice() != null }
                    .getOrDefault(false)
                if (
                    AudioMonitorRouteLossPolicy.shouldStopImmediately(
                        monitorActive = isMonitorActive(currentSettings),
                        headphonesOnly = currentSettings.monitorHeadphonesOnly,
                        removedDeviceIds = removedDeviceIds,
                        preferredDeviceId = monitorPreferredDeviceId,
                        routedDeviceId = monitorRoutedDeviceId,
                        headphonesConnected = headphonesConnected
                    )
                ) {
                    monitorLastError = "Headphone output was removed; monitor audio stopped immediately."
                    releaseMonitorTrackLocked(discardPendingAudio = true)
                }
            }
        }
    }

    init {
        currentAlgorithmicLatencyFrames = configuredPitchLatencyFrames(settings)
        if (isMonitorActive(settings)) {
            activateMonitor()
        }
    }

    override fun process(pcmBuffer: ByteArray): ByteArray =
        processCapturedMic(pcmBuffer, pcmBuffer.size)

    @Synchronized
    fun processCapturedMic(pcmBuffer: ByteArray, capturedByteCount: Int): ByteArray =
        processCapturedMic(pcmBuffer, capturedByteCount, applyBroadcastVolume = true)

    private fun processCapturedMic(
        pcmBuffer: ByteArray,
        capturedByteCount: Int,
        applyBroadcastVolume: Boolean
    ): ByteArray {
        val processed = pcmBuffer.copyOf()
        val currentSettings = settings
        val retainedCapturedBytes = capturedByteCount.coerceIn(0, pcmBuffer.size)
        var processedMic = false
        var monitorStartFrame = 0

        if (currentSettings.enabled) {
            val pitchConfigured = effectiveDspSetting(
                currentSettings.voicePitchSemitones,
                -12f,
                12f
            ) != 0f
            if (pitchConfigured && retainedCapturedBytes == 0 && !hasCapturedMicSincePitchReset) {
                processed.fill(0)
                currentAlgorithmicLatencyFrames = pcmProcessor.nominalPitchAlgorithmicLatencyFrames()
                currentPitchAlignmentReady = false
            } else {
                if (retainedCapturedBytes > 0) {
                    hasCapturedMicSincePitchReset = true
                }
                val stats = pcmProcessor.process(processed, currentSettings)
                currentAlgorithmicLatencyFrames = pcmProcessor.appliedAlgorithmicLatencyFrames()
                currentPitchAlignmentReady =
                    currentAlgorithmicLatencyFrames > 0 && stats.pitchAlignmentReady
                monitorStartFrame = stats.pitchWarmupFrames
                micEffectsProcessedFrames += 1
                micEffectsProcessedSamples += stats.processedSamples.toLong()
                micEffectsGatedSamples += stats.gatedSamples.toLong()
                micEffectsCompressedSamples += stats.compressedSamples.toLong()
                micEffectsMaximumCompressorGainReductionDb = max(
                    micEffectsMaximumCompressorGainReductionDb,
                    stats.maximumCompressorGainReductionDb
                )
                micEffectsLimitedSamples += stats.limitedSamples.toLong()
                processedMic = true
            }
        } else {
            currentAlgorithmicLatencyFrames = 0
            currentPitchAlignmentReady = false
            hasCapturedMicSincePitchReset = false
            processedMic = true
        }

        if (
            processedMic &&
            (currentAlgorithmicLatencyFrames == 0 || currentPitchAlignmentReady) &&
            monitorStartFrame < processed.size / bytesPerFrame()
        ) {
            writeMonitor(processed, monitorStartFrame)
        }
        if (applyBroadcastVolume) {
            val levelStats = applyVolume(
                processed,
                broadcastMixer.mic.effectiveVolume(),
                measureLevel = true
            )
            accumulateMicLevelWindow(levelStats)
        }
        return processed
    }

    @Synchronized
    fun processAppAudio(pcmBuffer: ByteArray, capturedByteCount: Int): ByteArray =
        processAppAudioInternal(
            pcmBuffer,
            capturedByteCount,
            applyBroadcastVolume = true
        )

    private fun processAppAudioInternal(
        pcmBuffer: ByteArray,
        capturedByteCount: Int,
        applyBroadcastVolume: Boolean
    ): ByteArray {
        val processed = pcmBuffer.copyOf()
        val frameSizeBytes = bytesPerFrame()
        val frameCount = processed.size / frameSizeBytes
        val capturedFrameCount = capturedByteCount
            .coerceIn(0, processed.size) / frameSizeBytes
        val validFrames = appAudioValidityScratch.prepare(
            frameCount = frameCount,
            validPrefixFrameCount = capturedFrameCount
        )
        applyAppAudioAlignmentResetIfRequested()
        val latencyFrames = currentAlgorithmicLatencyFrames
        appAudioAlignmentDelay.processInPlace(processed, latencyFrames)
        appAudioAlignmentValidityDelay.processInPlace(
            validFrames,
            latencyFrames,
            frameCount = frameCount
        )
        if (applyBroadcastVolume) {
            val levelStats = applyVolume(
                processed,
                broadcastMixer.appAudio.effectiveVolume(),
                measureLevel = true,
                measuredFrameValidity = validFrames,
                measuredFrameCount = frameCount
            )
            accumulateAppAudioLevelWindow(levelStats)
        }
        return processed
    }

    @Synchronized
    internal fun processForBroadcast(
        micBuffer: ByteArray,
        capturedMicByteCount: Int,
        appAudioBuffer: ByteArray,
        capturedAppAudioByteCount: Int,
        appAudioCaptureGeneration: Long = 0L
    ): BroadcastAudioProcessingResult {
        val currentMixer = broadcastMixer
        val micFrameCount = micBuffer.size / bytesPerFrame()
        val capturedMicFrameCount = capturedMicByteCount
            .coerceIn(0, micBuffer.size) / bytesPerFrame()
        val validMicFrames = broadcastMicValidityScratch.prepare(
            frameCount = micFrameCount,
            validPrefixFrameCount = capturedMicFrameCount
        )
        applyAppAudioCaptureGeneration(appAudioCaptureGeneration)
        val processedMic = processCapturedMic(
            micBuffer,
            capturedMicByteCount,
            applyBroadcastVolume = false
        )
        val processedAppAudio = processAppAudioInternal(
            appAudioBuffer,
            capturedAppAudioByteCount,
            applyBroadcastVolume = false
        )
        val appAudioFrameCount = processedAppAudio.size / bytesPerFrame()
        val residualLatencyFrames = (
            broadcastLatencyBudgetFrames - currentAlgorithmicLatencyFrames
            ).coerceIn(0, broadcastLatencyBudgetFrames)
        broadcastMicResidualLatencyDelay.processInPlace(processedMic, residualLatencyFrames)
        broadcastMicValidityDelay.processInPlace(
            validMicFrames,
            broadcastLatencyBudgetFrames,
            frameCount = micFrameCount
        )
        broadcastAppResidualLatencyDelay.processInPlace(processedAppAudio, residualLatencyFrames)
        broadcastAppResidualValidityDelay.processInPlace(
            appAudioValidityScratch.frames,
            residualLatencyFrames,
            frameCount = appAudioFrameCount
        )
        val micEffectiveVolume = currentMixer.mic.effectiveVolume()
        val micLevelStats = applyVolume(
            processedMic,
            micEffectiveVolume,
            measureLevel = true
        )
        accumulateMicLevelWindow(micLevelStats)
        applyVolume(
            processedAppAudio,
            currentMixer.appAudio.effectiveVolume(),
            measureLevel = false
        )
        if (soundboard != null && soundboardGains.size != appAudioFrameCount) {
            soundboardGains = FloatArray(appAudioFrameCount)
        }
        broadcastSidechainDucker.processInPlace(
            postFaderMicPcm = processedMic,
            appAudioPcm = processedAppAudio,
            micSilent = !micEffectiveVolume.isFinite() || micEffectiveVolume <= 0f,
            micFrameValidity = validMicFrames,
            frameGains = soundboardGains
        )
        val appAudioLevelStats = applyVolume(
            processedAppAudio,
            1f,
            measureLevel = true,
            measuredFrameValidity = appAudioValidityScratch.frames,
            measuredFrameCount = appAudioFrameCount
        )
        accumulateAppAudioLevelWindow(appAudioLevelStats)
        val mixed = mixForBroadcast(processedMic, processedAppAudio)
        return BroadcastAudioProcessingResult(
            pcm = mixed,
            timelineOffsetUs = broadcastTimelineOffsetUs()
        )
    }

    private fun mixForBroadcast(micBuffer: ByteArray, appAudioBuffer: ByteArray): ByteArray {
        val mixer = soundboard
        mixer?.setDucking(settings.duckingEnabled)
        mixer?.duckGain = soundboardGains.lastOrNull() ?: 1f
        val result = if (mixer != null && mixer.hasAudio()) {
            val frameCount = minOf(micBuffer.size, appAudioBuffer.size) / bytesPerFrame()
            val buses = mixer.render(frameCount, soundboardGains)
            Pcm16AudioMixer.mix(micBuffer, appAudioBuffer, buses, isStereo)
        } else {
            Pcm16AudioMixer.mix(micBuffer, appAudioBuffer)
        }
        accumulateMixedAudioLevelWindow(result.levels)
        return result.pcm
    }

    internal fun broadcastTimelineOffsetUs(): Long =
        if (broadcastTimelineAlignmentEnabled) {
            broadcastLatencyBudgetFrames.toLong() * 1_000_000L /
                sampleRate.toLong().coerceAtLeast(1L)
        } else {
            0L
        }

    @Synchronized
    fun snapshot(): NativeRuntimeAudioProcessing {
        val currentSettings = settings
        val currentMixer = broadcastMixer
        val duckingRuntime = broadcastSidechainDucker.snapshot()
        val monitorRuntime = monitorRuntimeSnapshot()
        val monitorRecovery = monitorRecoveryState.snapshot()
        val currentMicLevel = micLevelSnapshot
        val currentAppAudioLevel = appAudioLevelSnapshot
        val currentMixedAudioLevel = mixedAudioLevelSnapshot
        val algorithmicLatencyFrames = currentAlgorithmicLatencyFrames
        val algorithmicLatencyMs = (
            algorithmicLatencyFrames.toDouble() * 1_000.0 / sampleRate.toDouble().coerceAtLeast(1.0)
            ).roundToInt()
        val pitchConfiguredForCurrentProcessor = algorithmicLatencyFrames > 0
        val pitchAlignmentApplied = pitchConfiguredForCurrentProcessor && currentPitchAlignmentReady
        val monitorIncludesAlgorithmicLatency = monitorRuntime.running && pitchAlignmentApplied
        val monitorEstimatedLatencyMs = monitorRuntime.estimatedLatencyMs +
            if (monitorIncludesAlgorithmicLatency) algorithmicLatencyMs else 0
        return NativeRuntimeAudioProcessing(
            micEffectsSettingsReported = true,
            micEffectsEnabled = currentSettings.enabled,
            micEffectsPresetId = currentSettings.presetId,
            micEffectsInputGainDb = effectiveDspSetting(currentSettings.inputGainDb, -12f, 12f),
            micEffectsNoiseGateDb = effectiveDspSetting(currentSettings.noiseGateDb, -70f, -25f, -60f),
            micEffectsCompression = effectiveDspSetting(currentSettings.compression, 0f, 1f, 0.15f),
            micEffectsCompressorAdvancedEnabled = currentSettings.compressorAdvancedEnabled,
            micEffectsCompressorThresholdDb = effectiveDspSetting(
                currentSettings.compressorThresholdDb,
                -40f,
                -3f,
                -12f
            ),
            micEffectsCompressorRatio = effectiveDspSetting(currentSettings.compressorRatio, 1f, 20f, 4f),
            micEffectsCompressorKneeDb = effectiveDspSetting(currentSettings.compressorKneeDb, 0f, 12f, 6f),
            micEffectsCompressorAttackMs = effectiveDspSetting(
                currentSettings.compressorAttackMs,
                1f,
                100f,
                8f
            ),
            micEffectsCompressorReleaseMs = effectiveDspSetting(
                currentSettings.compressorReleaseMs,
                20f,
                1_000f,
                120f
            ),
            micEffectsCompressorMakeupGainDb = effectiveDspSetting(
                currentSettings.compressorMakeupGainDb,
                0f,
                12f
            ),
            micEffectsEqLowDb = effectiveDspSetting(currentSettings.eqLowDb, -12f, 12f),
            micEffectsEqMidDb = effectiveDspSetting(currentSettings.eqMidDb, -12f, 12f),
            micEffectsEqHighDb = effectiveDspSetting(currentSettings.eqHighDb, -12f, 12f),
            micEffectsVoicePitchSemitones = effectiveDspSetting(
                currentSettings.voicePitchSemitones,
                -12f,
                12f
            ),
            micEffectsReverbMix = effectiveDspSetting(currentSettings.reverbMix, 0f, 0.5f),
            micEffectsDuckingEnabled = currentSettings.duckingEnabled,
            micEffectsDuckingThresholdDb = effectiveDspSetting(
                currentSettings.duckingThresholdDb,
                -60f,
                -10f,
                -32f
            ),
            micEffectsDuckingAttenuationDb = effectiveDspSetting(
                currentSettings.duckingAttenuationDb,
                0f,
                24f,
                12f
            ),
            micEffectsDuckingAttackMs = effectiveDspSetting(
                currentSettings.duckingAttackMs,
                5f,
                250f,
                20f
            ),
            micEffectsDuckingHoldMs = effectiveDspSetting(
                currentSettings.duckingHoldMs,
                0f,
                1_000f,
                180f
            ),
            micEffectsDuckingReleaseMs = effectiveDspSetting(
                currentSettings.duckingReleaseMs,
                50f,
                2_000f,
                350f
            ),
            micEffectsDuckingSupported = duckingRuntime.supported,
            micEffectsDuckingActive = duckingRuntime.active,
            micEffectsDuckedFrames = duckingRuntime.duckedFrames,
            micEffectsDuckingCurrentGain = duckingRuntime.currentGain,
            micEffectsMaximumDuckingReductionDb = duckingRuntime.maximumReductionDb,
            micEffectsDuckingBackend = duckingRuntime.backend,
            micEffectsProcessedFrames = micEffectsProcessedFrames,
            micEffectsProcessedSamples = micEffectsProcessedSamples,
            micEffectsGatedSamples = micEffectsGatedSamples,
            micEffectsCompressedSamples = micEffectsCompressedSamples,
            micEffectsMaximumCompressorGainReductionDb = micEffectsMaximumCompressorGainReductionDb,
            micEffectsLimitedSamples = micEffectsLimitedSamples,
            micEffectsAlgorithmicLatencyFrames = algorithmicLatencyFrames,
            micEffectsAlgorithmicLatencyMs = algorithmicLatencyMs,
            micEffectsAlignmentWarmupFrames = if (pitchConfiguredForCurrentProcessor) {
                pcmProcessor.maximumPitchDelayFrames()
            } else {
                0
            },
            micEffectsAppAudioAligned = pitchAlignmentApplied && broadcastTimelineAlignmentEnabled,
            micEffectsTimestampAdjusted = pitchAlignmentApplied && broadcastTimelineAlignmentEnabled,
            micRmsLevel = currentMicLevel.rmsLevel,
            micPeakLevel = currentMicLevel.peakLevel,
            micSampleCount = currentMicLevel.sampleCount,
            micClippedSampleCount = currentMicLevel.clippedSampleCount,
            micLevelUpdatedAt = currentMicLevel.updatedAt,
            appAudioRmsLevel = currentAppAudioLevel.rmsLevel,
            appAudioPeakLevel = currentAppAudioLevel.peakLevel,
            appAudioSampleCount = currentAppAudioLevel.sampleCount,
            appAudioClippedSampleCount = currentAppAudioLevel.clippedSampleCount,
            appAudioLevelUpdatedAt = currentAppAudioLevel.updatedAt,
            mixedAudioRmsLevel = currentMixedAudioLevel.rmsLevel,
            mixedAudioPeakLevel = currentMixedAudioLevel.peakLevel,
            mixedAudioSampleCount = currentMixedAudioLevel.sampleCount,
            mixedAudioClippedSampleCount = currentMixedAudioLevel.clippedSampleCount,
            mixedAudioLevelUpdatedAt = currentMixedAudioLevel.updatedAt,
            monitorEnabled = currentSettings.monitorEnabled,
            monitorRunning = monitorRuntime.running && !monitorRecovery.suspended,
            monitorVolume = currentSettings.monitorVolume,
            monitorHeadphonesOnly = currentSettings.monitorHeadphonesOnly,
            monitorRoute = monitorRuntime.route,
            monitorOutputName = monitorRuntime.outputName,
            monitorHeadphonesConnected = monitorRuntime.headphonesConnected,
            monitorWrittenFrames = monitorRuntime.writtenFrames,
            monitorDroppedFrames = monitorRuntime.droppedFrames,
            monitorWrittenBuffers = monitorRuntime.writtenBuffers,
            monitorDroppedBuffers = monitorRuntime.droppedBuffers,
            monitorEstimatedLatencyMs = monitorEstimatedLatencyMs,
            monitorLatencySource = if (monitorRuntime.running) {
                buildString {
                    append("android-audiotrack-buffer+bounded-backlog")
                    if (monitorIncludesAlgorithmicLatency) {
                        append("+mic-pitch-algorithmic-latency")
                    }
                }
            } else {
                ""
            },
            monitorLastError = monitorRuntime.lastError,
            monitorLifecycleEventCount = monitorRecovery.lifecycleEventCount,
            monitorRouteChangeCount = monitorRecovery.routeChangeCount,
            monitorInterruptionCount = monitorRecovery.interruptionCount,
            monitorRecoveryCount = monitorRecovery.recoveryCount,
            monitorRecoveryFailureCount = monitorRecovery.recoveryFailureCount,
            monitorLastRecoveryReason = monitorRecovery.lastRecoveryReason,
            monitorLastRecoveryAt = monitorRecovery.lastRecoveryAt,
            monitorSuspended = monitorRecovery.suspended,
            broadcastMicVolume = currentMixer.mic.volume,
            broadcastMicMuted = currentMixer.mic.muted,
            broadcastAppAudioVolume = currentMixer.appAudio.volume,
            broadcastAppAudioMuted = currentMixer.appAudio.muted,
            broadcastChatReadoutVolume = currentMixer.chatReadout.volume,
            broadcastChatReadoutMuted = currentMixer.chatReadout.muted,
            micEffectsVoicePitchEngineRequested =
                if (currentSettings.voicePitchEngine == VOICE_PITCH_ENGINE_SIGNALSMITH) {
                    VOICE_PITCH_ENGINE_SIGNALSMITH
                } else {
                    VOICE_PITCH_ENGINE_LEGACY
                },
            micEffectsVoicePitchEngineActive = voicePitchEngineActive,
            micEffectsVoicePitchEngineFallbackReason = voicePitchEngineFallbackReason,
            micEffectsVoicePitchEngineFailureCount = pcmProcessor.blockPitchEngineFailureCount
        )
    }

    @Synchronized
    fun updateProfile(nextSettings: MicEffectsProfile, nextBroadcastMixer: BroadcastMixerProfile) {
        val currentSettings = settings
        val currentBroadcastMixer = broadcastMixer
        broadcastSidechainDucker.updateProfile(
            profile = nextSettings,
            micSilent = nextBroadcastMixer.mic.effectiveVolume().let { !it.isFinite() || it <= 0f }
        )
        val wasMonitorActive = isMonitorActive(currentSettings)
        val willMonitorBeActive = isMonitorActive(nextSettings)
        val pitchAlignmentChanged =
            currentSettings.enabled != nextSettings.enabled ||
                currentSettings.voicePitchSemitones.toBits() !=
                nextSettings.voicePitchSemitones.toBits()
        val pitchDelayModeChanged =
            isPitchConfigured(currentSettings) != isPitchConfigured(nextSettings)
        val micSilenceBoundaryChanged =
            (currentBroadcastMixer.mic.effectiveVolume() <= 0f) !=
                (nextBroadcastMixer.mic.effectiveVolume() <= 0f)
        val appAudioSilenceBoundaryChanged =
            (currentBroadcastMixer.appAudio.effectiveVolume() <= 0f) !=
                (nextBroadcastMixer.appAudio.effectiveVolume() <= 0f)
        if (
            currentSettings.enabled != nextSettings.enabled ||
            currentSettings.noiseGateDb.toBits() != nextSettings.noiseGateDb.toBits()
        ) {
            pcmProcessor.requestGateReset()
        }
        if (
            currentSettings.enabled != nextSettings.enabled ||
            currentSettings.presetId != nextSettings.presetId ||
            currentSettings.eqLowDb.toBits() != nextSettings.eqLowDb.toBits() ||
            currentSettings.eqMidDb.toBits() != nextSettings.eqMidDb.toBits() ||
            currentSettings.eqHighDb.toBits() != nextSettings.eqHighDb.toBits() ||
            currentSettings.voicePitchSemitones.toBits() != nextSettings.voicePitchSemitones.toBits() ||
            currentSettings.reverbMix.toBits() != nextSettings.reverbMix.toBits()
        ) {
            pcmProcessor.requestDspReset()
        }
        if (pitchDelayModeChanged) {
            appAudioAlignmentResetGeneration.incrementAndGet()
        }
        if (micSilenceBoundaryChanged) {
            pcmProcessor.requestDspReset()
            broadcastMicResidualLatencyDelay.reset()
            broadcastMicValidityDelay.reset()
            hasCapturedMicSincePitchReset = false
            currentPitchAlignmentReady = false
        }
        if (appAudioSilenceBoundaryChanged) {
            appAudioAlignmentResetGeneration.incrementAndGet()
            broadcastAppResidualLatencyDelay.reset()
            broadcastAppResidualValidityDelay.reset()
        }
        if (pitchAlignmentChanged) {
            broadcastMicValidityDelay.reset()
            hasCapturedMicSincePitchReset = false
            currentAlgorithmicLatencyFrames = configuredPitchLatencyFrames(nextSettings)
            currentPitchAlignmentReady = false
        }
        broadcastMixer = nextBroadcastMixer
        if (!wasMonitorActive && willMonitorBeActive) {
            activateMonitor()
            settings = nextSettings
            return
        }
        settings = nextSettings
        synchronized(monitorTrackLock) {
            val currentTrack = monitorTrack
            if (
                AudioMonitorRouteLossPolicy.shouldStopAfterHeadphonesOnlyEnabled(
                    monitorActive = willMonitorBeActive,
                    wasHeadphonesOnly = currentSettings.monitorHeadphonesOnly,
                    headphonesOnly = nextSettings.monitorHeadphonesOnly,
                    hasOutputTrack = currentTrack != null,
                    headphonesConnected = runCatching { headphoneOutputDevice() != null }.getOrDefault(false),
                    routedToHeadphones = currentTrack?.let(::routedDevice)?.isHeadphoneOutput() == true
                )
            ) {
                monitorLastError = "Headphones-only monitoring was enabled on an unsafe output; monitor audio stopped immediately."
                monitorRecoveryState.markUnavailable()
                releaseMonitorTrackLocked(discardPendingAudio = true)
            }
        }
        if (!willMonitorBeActive) {
            deactivateMonitor()
        }
    }

    @Synchronized
    fun release() {
        monitorReleased = true
        monitorRecoveryState.release()
        unregisterAudioDeviceCallback()
        synchronized(monitorTrackLock) {
            releaseMonitorTrackLocked(discardPendingAudio = false)
        }
        pcmProcessor.close()
    }

    private fun writeMonitor(processed: ByteArray, startFrame: Int) {
        synchronized(monitorTrackLock) {
            val currentSettings = settings
            if (monitorReleased || !isMonitorActive(currentSettings)) {
                monitorLastError = ""
                releaseMonitorTrackLocked(discardPendingAudio = false)
                return@synchronized
            }

            val startByte = startFrame * bytesPerFrame()
            val admittedBytes = processed.size - startByte
            val frameCount = admittedBytes / bytesPerFrame()
            val preferredDevice = headphoneOutputDevice()
            if (currentSettings.monitorHeadphonesOnly && preferredDevice == null) {
                monitorDroppedFrames += frameCount.toLong()
                monitorDroppedBuffers += 1L
                monitorLastError = "Headphones-only monitor blocked without a headphone output."
                monitorRecoveryState.markUnavailable()
                releaseMonitorTrackLocked()
                return@synchronized
            }

            val track = ensureMonitorTrackLocked(
                preferredDevice = preferredDevice,
                requireHeadphones = currentSettings.monitorHeadphonesOnly
            )
            if (track == null) {
                monitorDroppedFrames += frameCount.toLong()
                monitorDroppedBuffers += 1L
                if (monitorLastError.isBlank()) {
                    monitorLastError = "AudioTrack monitor output is unavailable."
                }
                return@synchronized
            }

            val currentPreferredDevice = headphoneOutputDevice()
            val currentRoutedDevice = routedDevice(track)
            if (
                monitorRecoveryState.pendingRecovery() != null ||
                currentSettings.monitorHeadphonesOnly && (
                    currentPreferredDevice == null ||
                        currentRoutedDevice?.isHeadphoneOutput() != true
                    )
            ) {
                monitorDroppedFrames += frameCount.toLong()
                monitorDroppedBuffers += 1L
                monitorLastError = "Monitor route changed before audio admission."
                monitorRecoveryState.recordObservedOutputDeviceChange("route-changed-before-write")
                releaseMonitorTrackLocked()
                return@synchronized
            }

            ensureMonitorEnqueueScratchCapacity(admittedBytes)
            processed.copyInto(monitorEnqueueScratch, startIndex = startByte)
            applyMonitorVolume(
                monitorEnqueueScratch,
                admittedBytes,
                currentSettings.monitorVolume
            )
            val droppedBytes = monitorBacklog.enqueue(monitorEnqueueScratch, admittedBytes)
            monitorWrittenBuffers += 1L
            if (droppedBytes > 0) {
                recordMonitorDroppedBytesLocked(droppedBytes)
                monitorLastError = "Monitor backlog dropped stale audio to preserve latency."
            }
            val playedFramesBeforeQueueCheck = monitorTrackPlayedFramesLocked(track)
            val pendingTrackFrames = monitorTrackPendingFramesLocked(playedFramesBeforeQueueCheck)
            if (
                recoverIfMonitorPlaybackStalledLocked(
                    playedFrames = playedFramesBeforeQueueCheck,
                    pendingFrames = pendingTrackFrames
                )
            ) {
                return@synchronized
            }
            val pendingBacklogFrames = monitorBacklog.sizeBytes().toLong() / bytesPerFrame().toLong()
            if (
                saturatingAdd(pendingTrackFrames, pendingBacklogFrames) >
                maximumMonitorPendingFrames()
            ) {
                if (!resetMonitorTrackQueueLocked(track)) {
                    return@synchronized
                }
                monitorLastError = "Monitor output queue dropped stale audio to preserve latency."
            }
            val pendingBytes = monitorBacklog.peek(monitorWriteScratch)
            if (pendingBytes <= 0) {
                monitorWriteProgressWatchdog.reset()
                val playedFrames = monitorTrackPlayedFramesLocked(track)
                if (recoverIfMonitorPlaybackStalledLocked(playedFrames)) {
                    return@synchronized
                }
                monitorTrackInvalidReason(track)?.let { reason ->
                    monitorRecoveryState.recordInterruption(reason)
                    releaseMonitorTrackLocked()
                }
                return@synchronized
            }
            val writeResult = runCatching {
                track.write(monitorWriteScratch, 0, pendingBytes, AudioTrack.WRITE_NON_BLOCKING)
            }
            if (writeResult.isFailure) {
                monitorLastError = "Monitor write failed: ${writeResult.exceptionOrNull()?.message ?: "unknown error"}"
                monitorRecoveryState.recordInterruption("audio-track-write-failed")
                releaseMonitorTrackLocked()
                return@synchronized
            }

            val writtenBytes = writeResult.getOrThrow()
            var acceptedFramesThisWrite = 0L
            if (writtenBytes > 0) {
                if (writtenBytes > pendingBytes || writtenBytes % bytesPerFrame() != 0) {
                    monitorLastError = "Monitor write returned an invalid PCM frame count."
                    monitorRecoveryState.recordInterruption("audio-track-misaligned-write")
                    releaseMonitorTrackLocked()
                    return@synchronized
                }
                val consumedBytes = monitorBacklog.discard(writtenBytes)
                val writtenFrames = consumedBytes / bytesPerFrame()
                acceptedFramesThisWrite = writtenFrames.toLong()
                monitorWrittenFrames += writtenFrames.toLong()
                monitorTrackAcceptedFrames = saturatingAdd(
                    monitorTrackAcceptedFrames,
                    writtenFrames.toLong()
                )
                if (monitorBacklog.sizeBytes() > 0) {
                    monitorLastError = "Monitor output is temporarily backpressured."
                } else {
                    monitorLastError = ""
                }
            } else if (writtenBytes == 0) {
                monitorLastError = "Monitor output is temporarily backpressured."
            } else {
                monitorLastError = "Monitor write was rejected by AudioTrack ($writtenBytes)."
                monitorRecoveryState.recordInterruption("audio-track-write-failed")
                releaseMonitorTrackLocked()
                return@synchronized
            }

            val playedFrames = monitorTrackPlayedFramesLocked(track)
            if (writtenBytes == 0) {
                if (monitorWriteProgressWatchdog.observeZeroWrite(playedFrames)) {
                    monitorLastError = "Monitor output made no write progress; recreating AudioTrack."
                    monitorRecoveryState.recordInterruption("audio-track-zero-write-stall")
                    releaseMonitorTrackLocked()
                    return@synchronized
                }
            } else {
                monitorWriteProgressWatchdog.reset()
            }
            if (
                writtenBytes > 0 && recoverIfMonitorPlaybackStalledLocked(
                    playedFrames = playedFrames,
                    newlyAcceptedFrames = acceptedFramesThisWrite
                )
            ) {
                return@synchronized
            }

            monitorTrackInvalidReason(track)?.let { reason ->
                monitorRecoveryState.recordInterruption(reason)
                releaseMonitorTrackLocked()
                return@synchronized
            }
            val routedDeviceId = routedDeviceId(track)
            if (
                monitorRoutedDeviceId != null &&
                routedDeviceId != null &&
                monitorRoutedDeviceId != routedDeviceId
            ) {
                monitorRecoveryState.recordObservedOutputDeviceChange()
                releaseMonitorTrackLocked()
            } else if (monitorRoutedDeviceId == null) {
                monitorRoutedDeviceId = routedDeviceId
            }
        }
    }

    private fun applyAppAudioAlignmentResetIfRequested() {
        val requestedGeneration = appAudioAlignmentResetGeneration.get()
        if (requestedGeneration == appliedAppAudioAlignmentResetGeneration) {
            return
        }
        appAudioAlignmentDelay.reset()
        appAudioAlignmentValidityDelay.reset()
        appliedAppAudioAlignmentResetGeneration = requestedGeneration
    }

    private fun applyAppAudioCaptureGeneration(captureGeneration: Long) {
        if (appliedAppAudioCaptureGeneration == captureGeneration) {
            return
        }
        appAudioAlignmentDelay.reset()
        appAudioAlignmentValidityDelay.reset()
        broadcastAppResidualLatencyDelay.reset()
        broadcastAppResidualValidityDelay.reset()
        appliedAppAudioCaptureGeneration = captureGeneration
    }

    private fun ensureMonitorTrackLocked(
        preferredDevice: AudioDeviceInfo?,
        requireHeadphones: Boolean
    ): AudioTrack? {
        val currentTrack = monitorTrack
        if (currentTrack != null) {
            val invalidReason = monitorTrackInvalidReason(currentTrack)
            val preferredDeviceChanged = monitorPreferredDeviceId != preferredDevice?.id
            val currentRoutedDevice = routedDevice(currentTrack)
            val currentRoutedDeviceId = currentRoutedDevice?.id
            val routedDeviceChanged = monitorRoutedDeviceId != null &&
                currentRoutedDeviceId != null &&
                monitorRoutedDeviceId != currentRoutedDeviceId
            when {
                invalidReason != null -> {
                    monitorRecoveryState.recordInterruption(invalidReason)
                    releaseMonitorTrackLocked()
                }
                preferredDeviceChanged || routedDeviceChanged -> {
                    monitorRecoveryState.recordObservedOutputDeviceChange()
                    releaseMonitorTrackLocked()
                }
                requireHeadphones && currentRoutedDevice?.isHeadphoneOutput() != true -> {
                    monitorLastError = "AudioTrack did not confirm a headphone output route."
                    monitorRecoveryState.recordObservedOutputDeviceChange("unsafe-output-route")
                    releaseMonitorTrackLocked()
                }
                monitorRecoveryState.pendingRecovery() != null -> releaseMonitorTrackLocked()
                else -> {
                    if (monitorRoutedDeviceId == null) {
                        monitorRoutedDeviceId = currentRoutedDeviceId
                    }
                    return currentTrack
                }
            }
        }

        if (SystemClock.elapsedRealtime() < monitorCreateRetryAfterElapsedMs) {
            return null
        }
        val recoveryRequest = monitorRecoveryState.pendingRecovery()
        val createdTrack = createMonitorTrackLocked(preferredDevice, requireHeadphones)
        if (createdTrack == null) {
            recoveryRequest?.let(monitorRecoveryState::recordRecoveryFailure)
            monitorRecoveryState.markUnavailable()
            monitorCreateRetryAfterElapsedMs = SystemClock.elapsedRealtime() + MONITOR_CREATE_RETRY_DELAY_MS
            return null
        }
        if (recoveryRequest != null) {
            if (!monitorRecoveryState.recordRecoverySuccess(recoveryRequest)) {
                safelyReleaseTrack(createdTrack.track)
                return null
            }
        } else if (monitorRecoveryState.pendingRecovery() != null) {
            safelyReleaseTrack(createdTrack.track)
            return null
        }

        monitorTrack = createdTrack.track
        monitorPreferredDeviceId = preferredDevice?.id
        monitorRoutedDeviceId = createdTrack.routedDeviceId
        monitorPlaybackHeadTracker.reset()
        monitorTrackAcceptedFrames = 0L
        monitorWriteProgressWatchdog.reset()
        monitorPlaybackProgressWatchdog.reset()
        monitorCreateRetryAfterElapsedMs = 0L
        monitorRecoveryState.markAvailableWithoutRecovery()
        return createdTrack.track
    }

    private fun createMonitorTrackLocked(
        preferredDevice: AudioDeviceInfo?,
        requireHeadphones: Boolean
    ): CreatedMonitorTrack? {
        val minBufferSize = AudioTrack.getMinBufferSize(sampleRate, channelMask, AudioFormat.ENCODING_PCM_16BIT)
        if (minBufferSize <= 0) {
            monitorLastError = "AudioTrack minimum buffer size is unavailable."
            return null
        }

        val bufferSizeInBytes = max(
            minBufferSize,
            monitorPcmBytesForDuration(MONITOR_TRACK_TARGET_BUFFER_DURATION_MS)
        ).let { size ->
            val remainder = size % bytesPerFrame()
            if (remainder == 0) size else size + bytesPerFrame() - remainder
        }
        val trackResult = runCatching {
            val builder = AudioTrack.Builder()
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build()
                )
                .setAudioFormat(
                    AudioFormat.Builder()
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .setSampleRate(sampleRate)
                        .setChannelMask(channelMask)
                        .build()
                )
                .setBufferSizeInBytes(bufferSizeInBytes)
                .setTransferMode(AudioTrack.MODE_STREAM)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                builder.setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
            }
            builder.build()
        }
        val track = trackResult.getOrElse { error ->
            monitorLastError = "AudioTrack creation failed: ${error.message ?: "unknown error"}"
            return null
        }
        if (track.state != AudioTrack.STATE_INITIALIZED) {
            monitorLastError = "AudioTrack monitor output is uninitialized."
            safelyReleaseTrack(track)
            return null
        }
        if (preferredDevice != null && !runCatching { track.setPreferredDevice(preferredDevice) }.getOrDefault(false)) {
            monitorLastError = "AudioTrack could not select the requested output device."
            safelyReleaseTrack(track)
            return null
        }
        val playResult = runCatching { track.play() }
        if (playResult.isFailure || track.playState != AudioTrack.PLAYSTATE_PLAYING) {
            monitorLastError = "AudioTrack monitor output could not start."
            safelyReleaseTrack(track)
            return null
        }
        val routedDevice = if (requireHeadphones) {
            resolveHeadphoneRoute(track)
        } else {
            routedDevice(track)
        }
        if (requireHeadphones && routedDevice?.isHeadphoneOutput() != true) {
            monitorLastError = "AudioTrack did not confirm a headphone output route."
            safelyReleaseTrack(track)
            return null
        }
        return CreatedMonitorTrack(track, routedDevice?.id)
    }

    private fun monitorTrackInvalidReason(track: AudioTrack): String? = when {
        runCatching { track.state }.getOrDefault(AudioTrack.STATE_UNINITIALIZED) != AudioTrack.STATE_INITIALIZED ->
            "audio-track-uninitialized"
        runCatching { track.playState }.getOrDefault(AudioTrack.PLAYSTATE_STOPPED) != AudioTrack.PLAYSTATE_PLAYING ->
            "audio-track-stopped"
        else -> null
    }

    private fun resolveHeadphoneRoute(track: AudioTrack): AudioDeviceInfo? {
        routedDevice(track)?.let { return it }
        val silence = ByteArray(bytesPerFrame() * MONITOR_ROUTE_PROBE_FRAMES)
        val writtenBytes = runCatching {
            track.write(silence, 0, silence.size, AudioTrack.WRITE_BLOCKING)
        }.getOrDefault(AudioTrack.ERROR)
        if (writtenBytes <= 0) return null
        val resolvedDevice = routedDevice(track) ?: return null
        val clearedProbe = runCatching {
            track.pause()
            track.flush()
            track.play()
            track.playState == AudioTrack.PLAYSTATE_PLAYING
        }.getOrDefault(false)
        if (!clearedProbe) {
            return null
        }
        return resolvedDevice
    }

    private fun routedDevice(track: AudioTrack): AudioDeviceInfo? =
        runCatching { track.routedDevice }.getOrNull()

    private fun routedDeviceId(track: AudioTrack): Int? = routedDevice(track)?.id

    private fun ensureMonitorEnqueueScratchCapacity(requiredBytes: Int) {
        if (monitorEnqueueScratch.size < requiredBytes) {
            monitorEnqueueScratch = ByteArray(requiredBytes)
        }
    }

    private fun applyMonitorVolume(pcmBuffer: ByteArray, byteCount: Int, volume: Float) {
        val alignedByteCount = byteCount.coerceIn(0, pcmBuffer.size).let { it - it % 2 }
        var index = 0
        while (index + 1 < alignedByteCount) {
            val sample = (
                (pcmBuffer[index + 1].toInt() shl 8) or
                    (pcmBuffer[index].toInt() and 0xff)
                ).toShort().toInt()
            val output = (sample * volume)
                .toInt()
                .coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt())
                .toShort()
            pcmBuffer[index] = (output.toInt() and 0xff).toByte()
            pcmBuffer[index + 1] = ((output.toInt() shr 8) and 0xff).toByte()
            index += 2
        }
    }

    private fun applyVolume(
        pcmBuffer: ByteArray,
        volume: Float,
        measureLevel: Boolean = false,
        measuredByteCount: Int = pcmBuffer.size,
        measuredFrameValidity: BooleanArray? = null,
        measuredFrameCount: Int = measuredFrameValidity?.size ?: 0
    ): MicLevelStats {
        val alignedMeasuredByteCount = measuredByteCount
            .coerceIn(0, pcmBuffer.size)
            .let { it - it % 2 }
        val frameSizeBytes = bytesPerFrame()
        val validityFrames = measuredFrameValidity
        var index = 0
        var sampleCount = 0L
        var clippedSampleCount = 0L
        var squaredLevelSum = 0.0
        var peakLevel = 0f
        while (index + 1 < pcmBuffer.size) {
            val sample = ((pcmBuffer[index + 1].toInt() shl 8) or (pcmBuffer[index].toInt() and 0xff)).toShort().toInt()
            val scaledSample = sample * volume
            val outputValue = scaledSample.toInt().coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt())
            val output = outputValue.toShort()
            pcmBuffer[index] = (output.toInt() and 0xff).toByte()
            pcmBuffer[index + 1] = ((output.toInt() shr 8) and 0xff).toByte()
            val frame = index / frameSizeBytes
            val frameIsValid = validityFrames == null || (
                frame < measuredFrameCount &&
                    frame < validityFrames.size &&
                    validityFrames[frame]
                )
            if (measureLevel && index < alignedMeasuredByteCount && frameIsValid) {
                val normalizedLevel = abs(outputValue / 32768f).coerceIn(0f, 1f)
                squaredLevelSum += normalizedLevel.toDouble() * normalizedLevel.toDouble()
                peakLevel = max(peakLevel, normalizedLevel)
                sampleCount += 1
                if (
                    abs(scaledSample) > Short.MAX_VALUE.toFloat() ||
                    outputValue == Short.MIN_VALUE.toInt() ||
                    outputValue == Short.MAX_VALUE.toInt()
                ) {
                    clippedSampleCount += 1
                }
            }
            index += 2
        }
        return MicLevelStats(
            squaredLevelSum = squaredLevelSum,
            peakLevel = peakLevel.coerceIn(0f, 1f),
            sampleCount = sampleCount,
            clippedSampleCount = clippedSampleCount
        )
    }

    private fun accumulateMicLevelWindow(stats: MicLevelStats) {
        if (stats.sampleCount == 0L) {
            return
        }
        micLevelWindowSquaredLevelSum += stats.squaredLevelSum
        micLevelWindowPeakLevel = max(micLevelWindowPeakLevel, stats.peakLevel)
        micLevelWindowSampleCount += stats.sampleCount
        micLevelWindowClippedSampleCount += stats.clippedSampleCount

        if (micLevelWindowSampleCount < micLevelWindowTargetSampleCount) {
            return
        }

        val rmsLevel = sqrt(
            micLevelWindowSquaredLevelSum / micLevelWindowSampleCount.toDouble()
        ).toFloat().coerceIn(0f, 1f)
        micLevelSnapshot = MicLevelSnapshot(
            rmsLevel = rmsLevel,
            peakLevel = micLevelWindowPeakLevel.coerceIn(0f, 1f),
            sampleCount = micLevelWindowSampleCount,
            clippedSampleCount = micLevelWindowClippedSampleCount,
            updatedAt = System.currentTimeMillis()
        )
        micLevelWindowSquaredLevelSum = 0.0
        micLevelWindowPeakLevel = 0f
        micLevelWindowSampleCount = 0L
        micLevelWindowClippedSampleCount = 0L
    }

    private fun accumulateAppAudioLevelWindow(stats: MicLevelStats) {
        if (stats.sampleCount == 0L) {
            return
        }
        appAudioLevelWindowSquaredLevelSum += stats.squaredLevelSum
        appAudioLevelWindowPeakLevel = max(appAudioLevelWindowPeakLevel, stats.peakLevel)
        appAudioLevelWindowSampleCount += stats.sampleCount
        appAudioLevelWindowClippedSampleCount += stats.clippedSampleCount
        if (appAudioLevelWindowSampleCount < micLevelWindowTargetSampleCount) {
            return
        }
        appAudioLevelSnapshot = MicLevelSnapshot(
            rmsLevel = sqrt(
                appAudioLevelWindowSquaredLevelSum / appAudioLevelWindowSampleCount.toDouble()
            ).toFloat().coerceIn(0f, 1f),
            peakLevel = appAudioLevelWindowPeakLevel.coerceIn(0f, 1f),
            sampleCount = appAudioLevelWindowSampleCount,
            clippedSampleCount = appAudioLevelWindowClippedSampleCount,
            updatedAt = System.currentTimeMillis()
        )
        appAudioLevelWindowSquaredLevelSum = 0.0
        appAudioLevelWindowPeakLevel = 0f
        appAudioLevelWindowSampleCount = 0L
        appAudioLevelWindowClippedSampleCount = 0L
    }

    private fun accumulateMixedAudioLevelWindow(stats: PcmLevelStats) {
        if (stats.sampleCount == 0L) {
            return
        }
        mixedAudioLevelWindowSquaredLevelSum += stats.squaredLevelSum
        mixedAudioLevelWindowPeakLevel = max(mixedAudioLevelWindowPeakLevel, stats.peakLevel)
        mixedAudioLevelWindowSampleCount += stats.sampleCount
        mixedAudioLevelWindowClippedSampleCount += stats.clippedSampleCount
        if (mixedAudioLevelWindowSampleCount < micLevelWindowTargetSampleCount) {
            return
        }
        mixedAudioLevelSnapshot = MicLevelSnapshot(
            rmsLevel = sqrt(
                mixedAudioLevelWindowSquaredLevelSum / mixedAudioLevelWindowSampleCount.toDouble()
            ).toFloat().coerceIn(0f, 1f),
            peakLevel = mixedAudioLevelWindowPeakLevel.coerceIn(0f, 1f),
            sampleCount = mixedAudioLevelWindowSampleCount,
            clippedSampleCount = mixedAudioLevelWindowClippedSampleCount,
            updatedAt = System.currentTimeMillis()
        )
        mixedAudioLevelWindowSquaredLevelSum = 0.0
        mixedAudioLevelWindowPeakLevel = 0f
        mixedAudioLevelWindowSampleCount = 0L
        mixedAudioLevelWindowClippedSampleCount = 0L
    }

    private fun activateMonitor() {
        if (monitorReleased) {
            return
        }
        monitorRecoveryState.activate(connectedOutputDeviceIds())
        synchronized(monitorTrackLock) {
            monitorCreateRetryAfterElapsedMs = 0L
        }
        registerAudioDeviceCallback()
    }

    private fun deactivateMonitor() {
        monitorRecoveryState.deactivate()
        unregisterAudioDeviceCallback()
        synchronized(monitorTrackLock) {
            monitorLastError = ""
            monitorCreateRetryAfterElapsedMs = 0L
            releaseMonitorTrackLocked(discardPendingAudio = false)
        }
    }

    private fun registerAudioDeviceCallback() {
        synchronized(monitorCallbackLock) {
            if (monitorReleased || monitorDeviceCallbackRegistered) {
                return
            }
            runCatching {
                audioManager.registerAudioDeviceCallback(audioDeviceCallback, null)
            }.onSuccess {
                monitorDeviceCallbackRegistered = true
            }.onFailure { error ->
                synchronized(monitorTrackLock) {
                    monitorLastError = "Audio device monitoring is unavailable: ${error.message ?: "unknown error"}"
                }
            }
        }
    }

    private fun unregisterAudioDeviceCallback() {
        synchronized(monitorCallbackLock) {
            if (!monitorDeviceCallbackRegistered) {
                return
            }
            runCatching { audioManager.unregisterAudioDeviceCallback(audioDeviceCallback) }
            monitorDeviceCallbackRegistered = false
        }
    }

    private fun connectedOutputDeviceIds(): Set<Int> =
        runCatching {
            audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
                .asSequence()
                .filter { it.isSink }
                .map { it.id }
                .toSet()
        }.getOrDefault(emptySet())

    private fun releaseMonitorTrackLocked(discardPendingAudio: Boolean = true) {
        monitorWriteProgressWatchdog.reset()
        monitorPlaybackProgressWatchdog.reset()
        val pendingBytes = monitorBacklog.clear()
        if (discardPendingAudio && pendingBytes > 0) {
            recordMonitorDroppedBytesLocked(pendingBytes)
        }
        if (discardPendingAudio) {
            recordMonitorDroppedFramesLocked(monitorTrackPendingFramesLocked())
        }
        monitorTrack?.let(::safelyReleaseTrack)
        monitorTrack = null
        monitorPreferredDeviceId = null
        monitorRoutedDeviceId = null
        monitorPlaybackHeadTracker.reset()
        monitorTrackAcceptedFrames = 0L
    }

    private fun safelyReleaseTrack(track: AudioTrack) {
        runCatching { track.pause() }
        runCatching { track.flush() }
        runCatching { track.release() }
    }

    private fun monitorRuntimeSnapshot(): MonitorRuntimeSnapshot = synchronized(monitorTrackLock) {
        val preferredDevice = headphoneOutputDevice()
        val routedDevice = monitorTrack?.let { track -> runCatching { track.routedDevice }.getOrNull() }
        val outputDevice = routedDevice ?: preferredDevice ?: currentOutputDevice()
        MonitorRuntimeSnapshot(
            running = monitorTrack?.let { track ->
                runCatching {
                    track.state == AudioTrack.STATE_INITIALIZED && track.playState == AudioTrack.PLAYSTATE_PLAYING
                }.getOrDefault(false)
            } ?: false,
            route = outputDevice?.routeKind() ?: "unknown",
            outputName = outputDevice?.productName?.toString()?.takeIf { it.isNotBlank() } ?: "Unknown",
            headphonesConnected = preferredDevice != null,
            writtenFrames = monitorWrittenFrames,
            droppedFrames = monitorDroppedFrames,
            writtenBuffers = monitorWrittenBuffers,
            droppedBuffers = monitorDroppedBuffers,
            estimatedLatencyMs = monitorEstimatedLatencyMsLocked(),
            lastError = monitorLastError
        )
    }

    private fun headphoneOutputDevice(): AudioDeviceInfo? =
        audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).firstOrNull { device ->
            when (device.type) {
                AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
                AudioDeviceInfo.TYPE_WIRED_HEADSET,
                AudioDeviceInfo.TYPE_USB_HEADSET,
                AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
                AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
                AudioDeviceInfo.TYPE_HEARING_AID,
                AudioDeviceInfo.TYPE_BLE_HEADSET -> true
                else -> false
            }
        }

    private fun currentOutputDevice(): AudioDeviceInfo? =
        audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).firstOrNull()

    private fun monitorEstimatedLatencyMsLocked(): Int {
        if (monitorTrack == null || sampleRate <= 0) {
            return 0
        }
        val pendingTrackFrames = monitorTrackPendingFramesLocked().toDouble()
        val pendingBacklogFrames = monitorBacklog.sizeBytes().toDouble() / bytesPerFrame().toDouble()
        return ceil((pendingTrackFrames + pendingBacklogFrames) * 1000.0 / sampleRate.toDouble()).toInt()
    }

    private fun recordMonitorDroppedBytesLocked(droppedBytes: Int) {
        val droppedFrames = droppedBytes.coerceAtLeast(0) / bytesPerFrame()
        if (droppedFrames <= 0) {
            return
        }
        monitorDroppedFrames += droppedFrames.toLong()
        monitorDroppedBuffers += 1L
    }

    private fun recordMonitorDroppedFramesLocked(droppedFrames: Long) {
        if (droppedFrames <= 0L) {
            return
        }
        monitorDroppedFrames = saturatingAdd(monitorDroppedFrames, droppedFrames)
        monitorDroppedBuffers += 1L
    }

    private fun monitorTrackPendingFramesLocked(): Long {
        val track = monitorTrack ?: return 0L
        return monitorTrackPendingFramesLocked(monitorTrackPlayedFramesLocked(track))
    }

    private fun monitorTrackPendingFramesLocked(playedFrames: Long): Long {
        val boundedPlayedFrames = playedFrames.coerceIn(0L, monitorTrackAcceptedFrames)
        return (monitorTrackAcceptedFrames - boundedPlayedFrames).coerceAtLeast(0L)
    }

    private fun monitorTrackPlayedFramesLocked(track: AudioTrack): Long {
        val rawPlaybackHead = runCatching { track.playbackHeadPosition }.getOrNull()
            ?: return monitorPlaybackHeadTracker.currentPlayedFrames()
        return monitorPlaybackHeadTracker.observe(rawPlaybackHead)
    }

    private fun recoverIfMonitorPlaybackStalledLocked(
        playedFrames: Long,
        pendingFrames: Long = monitorTrackPendingFramesLocked(playedFrames),
        newlyAcceptedFrames: Long = 0L
    ): Boolean {
        if (
            !monitorPlaybackProgressWatchdog.observe(
                playedFrames,
                pendingFrames,
                newlyAcceptedFrames
            )
        ) {
            return false
        }
        if (monitorRecoveryState.pendingRecovery() != null) {
            releaseMonitorTrackLocked()
            return true
        }
        monitorTrack?.let(::monitorTrackInvalidReason)?.let { reason ->
            monitorRecoveryState.recordInterruption(reason)
            releaseMonitorTrackLocked()
            return true
        }
        monitorLastError = "Monitor playback head stopped advancing; recreating AudioTrack."
        monitorRecoveryState.recordInterruption("audio-track-playback-head-stall")
        releaseMonitorTrackLocked()
        return true
    }

    private fun resetMonitorTrackQueueLocked(track: AudioTrack): Boolean {
        val playedFramesBeforeReset = monitorTrackPlayedFramesLocked(track)
        val pendingFramesBeforeReset = monitorTrackPendingFramesLocked(playedFramesBeforeReset)
        if (
            recoverIfMonitorPlaybackStalledLocked(
                playedFrames = playedFramesBeforeReset,
                pendingFrames = pendingFramesBeforeReset
            )
        ) {
            return false
        }
        recordMonitorDroppedFramesLocked(pendingFramesBeforeReset)
        monitorPlaybackHeadTracker.reset()
        monitorTrackAcceptedFrames = 0L
        val resetResult = runCatching {
            track.pause()
            track.flush()
            track.play()
            if (track.playState != AudioTrack.PLAYSTATE_PLAYING) {
                false
            } else {
                monitorPlaybackHeadTracker.rebase(track.playbackHeadPosition)
                monitorPlaybackProgressWatchdog.rebasePlayback(
                    monitorPlaybackHeadTracker.currentPlayedFrames()
                )
                true
            }
        }
        if (resetResult.getOrDefault(false)) {
            monitorWriteProgressWatchdog.reset()
            return true
        }
        monitorLastError = "AudioTrack monitor output could not recover from queue pressure."
        monitorRecoveryState.recordInterruption("audio-track-backpressure-reset-failed")
        releaseMonitorTrackLocked()
        return false
    }

    private fun maximumMonitorPendingFrames(): Long = max(
        1L,
        sampleRate.toLong().coerceAtLeast(1L) * MONITOR_BACKLOG_MAX_DURATION_MS.toLong() / 1_000L
    )

    private fun saturatingAdd(left: Long, right: Long): Long =
        if (right > 0L && Long.MAX_VALUE - left < right) Long.MAX_VALUE else left + right

    private fun monitorPcmBytesForDuration(durationMs: Int): Int {
        val frameSize = bytesPerFrame()
        val frames = max(
            1L,
            sampleRate.toLong().coerceAtLeast(1L) * durationMs.toLong() / 1_000L
        )
        val maxAlignedBytes = Int.MAX_VALUE - Int.MAX_VALUE % frameSize
        return (frames * frameSize.toLong())
            .coerceAtMost(maxAlignedBytes.toLong())
            .toInt()
    }

    private fun bytesPerFrame(): Int = channelCount * 2

    private fun effectiveDspSetting(
        value: Float,
        minimum: Float,
        maximum: Float,
        fallback: Float = 0f
    ): Float = if (value.isFinite()) value.coerceIn(minimum, maximum) else fallback

    private fun isPitchConfigured(profile: MicEffectsProfile): Boolean =
        profile.enabled && effectiveDspSetting(profile.voicePitchSemitones, -12f, 12f) != 0f

    private fun configuredPitchLatencyFrames(profile: MicEffectsProfile): Int =
        if (isPitchConfigured(profile)) pcmProcessor.nominalPitchAlgorithmicLatencyFrames() else 0

    private fun isMonitorActive(profile: MicEffectsProfile): Boolean =
        profile.monitorEnabled && profile.monitorVolume > 0f

    private fun AudioDeviceInfo.routeKind(): String =
        when (type) {
            AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "speaker"
            AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "receiver"
            AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
            AudioDeviceInfo.TYPE_WIRED_HEADSET -> "wired-headphones"
            AudioDeviceInfo.TYPE_USB_HEADSET -> "usb-headset"
            AudioDeviceInfo.TYPE_BLUETOOTH_A2DP -> "bluetooth-a2dp"
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_BLE_HEADSET,
            AudioDeviceInfo.TYPE_HEARING_AID -> "bluetooth-sco"
            AudioDeviceInfo.TYPE_HDMI -> "hdmi"
            else -> "other"
        }

    private fun AudioDeviceInfo.isHeadphoneOutput(): Boolean =
        when (type) {
            AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
            AudioDeviceInfo.TYPE_WIRED_HEADSET,
            AudioDeviceInfo.TYPE_USB_HEADSET,
            AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_HEARING_AID,
            AudioDeviceInfo.TYPE_BLE_HEADSET -> true
            else -> false
        }

    private data class MicLevelStats(
        val squaredLevelSum: Double,
        val peakLevel: Float,
        val sampleCount: Long,
        val clippedSampleCount: Long
    )

    private data class MicLevelSnapshot(
        val rmsLevel: Float = 0f,
        val peakLevel: Float = 0f,
        val sampleCount: Long = 0L,
        val clippedSampleCount: Long = 0L,
        val updatedAt: Long = 0L
    )

    private data class CreatedMonitorTrack(
        val track: AudioTrack,
        val routedDeviceId: Int?
    )

    private data class MonitorRuntimeSnapshot(
        val running: Boolean,
        val route: String,
        val outputName: String,
        val headphonesConnected: Boolean,
        val writtenFrames: Long,
        val droppedFrames: Long,
        val writtenBuffers: Long,
        val droppedBuffers: Long,
        val estimatedLatencyMs: Int,
        val lastError: String
    )

    private companion object {
        const val MONITOR_CREATE_RETRY_DELAY_MS = 500L
        const val MONITOR_ROUTE_PROBE_FRAMES = 64
        const val MONITOR_TRACK_TARGET_BUFFER_DURATION_MS = 60
        const val MONITOR_BACKLOG_MAX_DURATION_MS = 120
        const val VOICE_PITCH_ENGINE_LEGACY = "legacy"
        const val VOICE_PITCH_ENGINE_SIGNALSMITH = "signalsmith"
    }
}

internal class Pcm16FrameDelay(
    maximumDelayFrames: Int,
    channelCount: Int
) {
    private val bytesPerFrame = channelCount.coerceAtLeast(1) * 2
    private val capacityFrames = maximumDelayFrames.coerceAtLeast(1)
    private val storage = ByteArray(capacityFrames * bytesPerFrame)
    private var configuredDelayFrames = -1
    private var writeFrame = 0

    fun reset() {
        storage.fill(0)
        configuredDelayFrames = -1
        writeFrame = 0
    }

    fun processInPlace(pcm: ByteArray, requestedDelayFrames: Int) {
        val delayFrames = requestedDelayFrames.coerceIn(0, capacityFrames)
        if (delayFrames == 0) {
            if (configuredDelayFrames != 0) {
                reset()
                configuredDelayFrames = 0
            }
            return
        }
        if (configuredDelayFrames != delayFrames) {
            reset()
            configuredDelayFrames = delayFrames
        }

        val frameCount = pcm.size / bytesPerFrame
        repeat(frameCount) { frame ->
            val inputOffset = frame * bytesPerFrame
            val delayOffset = writeFrame * bytesPerFrame
            repeat(bytesPerFrame) { byteOffset ->
                val delayed = storage[delayOffset + byteOffset]
                storage[delayOffset + byteOffset] = pcm[inputOffset + byteOffset]
                pcm[inputOffset + byteOffset] = delayed
            }
            writeFrame += 1
            if (writeFrame == delayFrames) {
                writeFrame = 0
            }
        }
    }
}

internal class PcmFrameValidityScratch {
    var frames: BooleanArray = BooleanArray(0)
        private set

    fun prepare(frameCount: Int, validPrefixFrameCount: Int): BooleanArray {
        require(frameCount >= 0) { "PCM validity frame count must not be negative" }
        if (frames.size < frameCount) {
            frames = BooleanArray(frameCount)
        }
        val boundedValidFrameCount = validPrefixFrameCount.coerceIn(0, frameCount)
        frames.fill(true, fromIndex = 0, toIndex = boundedValidFrameCount)
        frames.fill(false, fromIndex = boundedValidFrameCount, toIndex = frameCount)
        return frames
    }
}

internal class PcmFrameValidityDelay(maximumDelayFrames: Int) {
    private val capacityFrames = maximumDelayFrames.coerceAtLeast(1)
    private val storage = BooleanArray(capacityFrames)
    private var configuredDelayFrames = -1
    private var writeFrame = 0

    fun reset() {
        storage.fill(false)
        configuredDelayFrames = -1
        writeFrame = 0
    }

    fun processInPlace(
        validFrames: BooleanArray,
        requestedDelayFrames: Int,
        frameCount: Int = validFrames.size
    ) {
        val activeFrameCount = frameCount.coerceIn(0, validFrames.size)
        val delayFrames = requestedDelayFrames.coerceIn(0, capacityFrames)
        if (delayFrames == 0) {
            if (configuredDelayFrames != 0) {
                reset()
                configuredDelayFrames = 0
            }
            return
        }
        if (configuredDelayFrames != delayFrames) {
            reset()
            configuredDelayFrames = delayFrames
        }

        repeat(activeFrameCount) { frame ->
            val delayed = storage[writeFrame]
            storage[writeFrame] = validFrames[frame]
            validFrames[frame] = delayed
            writeFrame += 1
            if (writeFrame == delayFrames) {
                writeFrame = 0
            }
        }
    }
}
