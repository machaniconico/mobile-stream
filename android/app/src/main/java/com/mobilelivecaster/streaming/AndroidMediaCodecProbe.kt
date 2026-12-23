package com.mobilelivecaster.streaming

import android.graphics.Color
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.os.Build
import android.view.Surface
import com.pedro.encoder.BaseEncoder
import com.pedro.encoder.audio.AudioEncoder
import com.pedro.encoder.utils.CodecUtil
import com.pedro.encoder.video.VideoEncoder
import com.pedro.library.base.StreamBase
import com.pedro.library.generic.GenericStream
import java.lang.reflect.Field
import java.lang.reflect.InvocationTargetException
import java.lang.reflect.Method
import java.util.Locale
import java.util.concurrent.TimeUnit

internal class AndroidEncoderPreflightFailedException : IllegalStateException(
    "Device encoder preflight is missing, expired, or does not match the requested stream profile. " +
        "Run the device encoder check again."
)

internal class AndroidEncoderLaunchValidationFailedException : IllegalStateException(
    "Device encoder validation failed during stream startup. " +
        "Choose a lower output resolution or frame rate and try again."
)

internal data class AndroidEncoderCompatibilityResult(
    val probe: NativeRuntimeEncoderProbe,
    val videoBitrateKbps: Int = 0,
    val audioBitrateKbps: Int = 0,
    val failureKind: String = "none",
    val failureStage: String = "",
    val videoOutputObservationVerified: Boolean = false,
    val videoHardwareAccelerated: Boolean? = null,
    val videoSoftwareOnly: Boolean? = null,
    val videoProfileLevels: List<String> = emptyList(),
    val encoderSettings: AndroidEncoderSettings = AndroidEncoderSettings.DEFAULT
) {
    val status: String get() = probe.status
    val videoConfigured: Boolean get() = probe.videoConfigured
    val audioConfigured: Boolean get() = probe.audioConfigured
    val message: String get() = probe.message
}

internal enum class AndroidMediaCodecProbeSelectionMode {
    PLATFORM_DEFAULT,
    ROOT_ENCODER_DEFAULT
}

internal fun resolveAndroidMediaCodecProbeSelectionMode(
    androidPublisherMode: String
): AndroidMediaCodecProbeSelectionMode =
    if (androidPublisherMode == "mediacodec") {
        AndroidMediaCodecProbeSelectionMode.PLATFORM_DEFAULT
    } else {
        AndroidMediaCodecProbeSelectionMode.ROOT_ENCODER_DEFAULT
    }

internal object AndroidRootEncoderDefaultCodecPolicy {
    fun <T> selectVideo(
        candidates: List<T>,
        supportsSurfaceInput: (T) -> Boolean
    ): T? = candidates.firstOrNull(supportsSurfaceInput)

    fun <T> selectAudio(candidates: List<T>): T? = candidates.firstOrNull()
}

internal object AndroidMediaCodecProbeVideoContract {
    fun requiresCbr(selectionMode: AndroidMediaCodecProbeSelectionMode): Boolean =
        selectionMode == AndroidMediaCodecProbeSelectionMode.PLATFORM_DEFAULT

    fun requiresBitrateModeSupport(
        selectionMode: AndroidMediaCodecProbeSelectionMode,
        bitrateMode: AndroidBitrateMode
    ): Boolean = when (bitrateMode) {
        AndroidBitrateMode.CBR -> requiresCbr(selectionMode)
        AndroidBitrateMode.VBR -> selectionMode == AndroidMediaCodecProbeSelectionMode.PLATFORM_DEFAULT
    }

    fun includesCbrBitrateMode(
        selectionMode: AndroidMediaCodecProbeSelectionMode,
        cbrSupported: Boolean
    ): Boolean = requiresCbr(selectionMode) || cbrSupported
}

internal data class AndroidEncoderCodecIdentity(
    val videoCodecName: String,
    val audioCodecName: String
)

internal class AndroidRootEncoderCodecMismatchException(message: String) :
    IllegalStateException(message)

internal object AndroidRootEncoderCodecBinding {
    fun requireMatch(
        preflight: NativeRuntimeEncoderProbe,
        prepared: AndroidEncoderCodecIdentity
    ) {
        val expected = AndroidEncoderCodecIdentity(
            videoCodecName = preflight.videoCodecName.requireCodecName("video preflight"),
            audioCodecName = preflight.audioCodecName.requireCodecName("audio preflight")
        )
        if (expected.normalized() == prepared.normalized()) return

        throw AndroidRootEncoderCodecMismatchException(
            "RootEncoder prepared a different codec than the verified preflight " +
                "(video expected=${expected.videoCodecName}, actual=${prepared.videoCodecName}; " +
                "audio expected=${expected.audioCodecName}, actual=${prepared.audioCodecName})"
        )
    }

    private fun AndroidEncoderCodecIdentity.normalized(): AndroidEncoderCodecIdentity =
        AndroidEncoderCodecIdentity(
            videoCodecName = videoCodecName.normalizeCodecName(),
            audioCodecName = audioCodecName.normalizeCodecName()
        )

    private fun String.requireCodecName(owner: String): String =
        trim().takeIf(String::isNotEmpty)
            ?: throw AndroidRootEncoderCodecMismatchException("$owner codec identity is unavailable")

    private fun String.normalizeCodecName(): String = trim().lowercase(Locale.ROOT)
}

internal object AndroidRootEncoderPreparationBindingGate {
    fun prepareAndRequireMatch(
        preflight: NativeRuntimeEncoderProbe,
        prepareVideo: () -> Boolean,
        prepareAudio: () -> Boolean,
        inspectPrepared: () -> AndroidEncoderCodecIdentity
    ): AndroidEncoderCodecIdentity {
        val preparedVideo = prepareVideo()
        val preparedAudio = prepareAudio()
        if (!preparedVideo || !preparedAudio) {
            throw IllegalStateException("Encoder prepare failed")
        }
        val preparedIdentity = inspectPrepared()
        AndroidRootEncoderCodecBinding.requireMatch(preflight, preparedIdentity)
        return preparedIdentity
    }
}

internal object AndroidRootEncoderPreparedCodecInspector {
    private val videoEncoderGetter: Method by lazy(LazyThreadSafetyMode.PUBLICATION) {
        resolveRootEncoderVideoEncoderGetter()
    }
    private val audioEncoderGetter: Method by lazy(LazyThreadSafetyMode.PUBLICATION) {
        resolveRootEncoderAudioEncoderGetter()
    }
    private val codecField: Field by lazy(LazyThreadSafetyMode.PUBLICATION) {
        resolveRootEncoderMediaCodecField()
    }

    fun verifyContract() {
        videoEncoderGetter
        audioEncoderGetter
        codecField
    }

    fun inspectPrepared(stream: GenericStream): AndroidEncoderCodecIdentity =
        AndroidEncoderCodecIdentity(
            videoCodecName = inspectCodecName(stream, videoEncoderGetter, "video"),
            audioCodecName = inspectCodecName(stream, audioEncoderGetter, "audio")
        )

    private fun inspectCodecName(
        stream: GenericStream,
        encoderGetter: Method,
        mediaKind: String
    ): String {
        val encoder = invokeEncoderGetter(stream, encoderGetter, mediaKind)
        val codec = codecField.get(encoder) as? MediaCodec
            ?: throw IllegalStateException("RootEncoder $mediaKind MediaCodec is unavailable after prepare")
        return codec.codecInfo.name.trim().takeIf(String::isNotEmpty)
            ?: throw IllegalStateException("RootEncoder $mediaKind MediaCodec identity is blank after prepare")
    }

    private fun invokeEncoderGetter(
        stream: GenericStream,
        encoderGetter: Method,
        mediaKind: String
    ): Any = try {
        encoderGetter.invoke(stream)
            ?: throw IllegalStateException("RootEncoder $mediaKind encoder is unavailable after prepare")
    } catch (error: InvocationTargetException) {
        throw error.targetException ?: error
    }
}

internal fun resolveRootEncoderVideoEncoderGetter(): Method =
    // Class-literal reflection lets R8 rewrite these member names in minified builds.
    StreamBase::class.java.getDeclaredMethod("getVideoEncoder").apply {
        check(returnType == VideoEncoder::class.java) {
            "RootEncoder video encoder getter contract changed"
        }
        isAccessible = true
    }

internal fun resolveRootEncoderAudioEncoderGetter(): Method =
    StreamBase::class.java.getDeclaredMethod("getAudioEncoder").apply {
        check(returnType == AudioEncoder::class.java) {
            "RootEncoder audio encoder getter contract changed"
        }
        isAccessible = true
    }

internal fun resolveRootEncoderMediaCodecField(): Field =
    BaseEncoder::class.java.getDeclaredField("codec").apply {
        check(type == MediaCodec::class.java) {
            "RootEncoder MediaCodec ownership contract changed"
        }
        isAccessible = true
    }

object AndroidMediaCodecProbe {
    private const val VIDEO_MIME = AndroidMediaCodecFormats.VIDEO_MIME
    private const val AUDIO_MIME = AndroidMediaCodecFormats.AUDIO_MIME
    private const val VIDEO_BACKEND = "mediacodec-h264"
    private const val AUDIO_BACKEND = "mediacodec-aac"
    private const val AUDIO_PCM_BYTES_PER_SAMPLE = 2
    private const val AUDIO_PROBE_FRAME_TARGET = 2_048
    private const val ROOT_ENCODER_AUDIO_INPUT_SIZE_BYTES = 8_192
    private const val DEQUEUE_TIMEOUT_US = 20_000L
    private const val PREFLIGHT_EVIDENCE_LIFETIME_MILLIS = 10 * 60 * 1_000L
    private const val PREFLIGHT_FUTURE_SKEW_MILLIS = 60_000L
    private val OUTPUT_DEADLINE_NANOS = TimeUnit.MILLISECONDS.toNanos(1_500)
    private var cachedPassingResult: AndroidEncoderCompatibilityResult? = null

    internal fun isPassing(result: AndroidEncoderCompatibilityResult): Boolean =
        result.status == "pass" &&
            result.videoConfigured &&
            result.audioConfigured &&
            result.probe.activeEncoderInstancesVerified &&
            result.videoOutputObservationVerified &&
            result.probe.videoWidth > 0 &&
            result.probe.videoHeight > 0 &&
            result.probe.videoFps > 0 &&
            result.probe.videoEncodedOutputCount > 0 &&
            result.probe.audioEncodedOutputCount > 0

    internal fun requirePassing(result: AndroidEncoderCompatibilityResult) {
        if (!isPassing(result)) {
            throw AndroidEncoderLaunchValidationFailedException()
        }
    }

    internal fun isRecentPassing(
        profile: LiveCasterProfile,
        result: AndroidEncoderCompatibilityResult,
        nowMillis: Long = System.currentTimeMillis()
    ): Boolean {
        val checkedAt = result.probe.checkedAt
        return isPassing(result) &&
            result.probe.videoWidth == profile.width &&
            result.probe.videoHeight == profile.height &&
            result.probe.videoFps == profile.fps &&
            result.videoBitrateKbps == profile.videoBitrate / 1_000 &&
            result.audioBitrateKbps == profile.audioBitrate / 1_000 &&
            result.encoderSettings == profile.encoderSettings &&
            checkedAt > 0L &&
            checkedAt <= nowMillis + PREFLIGHT_FUTURE_SKEW_MILLIS &&
            nowMillis - checkedAt <= PREFLIGHT_EVIDENCE_LIFETIME_MILLIS
    }

    @Synchronized
    internal fun requireRecentPassing(profile: LiveCasterProfile) {
        val result = cachedPassingResult
        if (result == null || !isRecentPassing(profile, result)) {
            throw AndroidEncoderPreflightFailedException()
        }
    }

    @Synchronized
    internal fun clearCachedPassingResult() {
        cachedPassingResult = null
    }

    @Synchronized
    internal fun inspect(profile: LiveCasterProfile): AndroidEncoderCompatibilityResult {
        val rootEncoder = resolveAndroidMediaCodecProbeSelectionMode(profile.androidPublisherMode) ==
            AndroidMediaCodecProbeSelectionMode.ROOT_ENCODER_DEFAULT
        val unsupported = AndroidRootEncoderEncoderSettingsPolicy.unsupportedSettings(profile.encoderSettings)
        if (rootEncoder && unsupported.isNotEmpty()) {
            cachedPassingResult = null
            val rejection = AndroidEncoderCompatibilityResult(
                probe = NativeRuntimeEncoderProbe(
                    status = "fail",
                    checkedAt = System.currentTimeMillis(),
                    audioSampleRate = profile.encoderSettings.audioSampleRateHz,
                    audioChannelCount = profile.encoderSettings.audioChannels,
                    message = AndroidRootEncoderEncoderSettingsPolicy.message(unsupported)
                ),
                videoBitrateKbps = profile.videoBitrate / 1_000,
                audioBitrateKbps = profile.audioBitrate / 1_000,
                encoderSettings = profile.encoderSettings,
                failureKind = "unsupported",
                failureStage = "encoder-settings-unsupported"
            )
            return AndroidEncoderFailureEvidence.withCheckedVideoFormat(profile, rejection)
        }
        val result = runCatching {
            inspectCodecs(profile)
        }.getOrElse { error ->
            AndroidEncoderCompatibilityResult(
                probe = NativeRuntimeEncoderProbe(
                    status = "fail",
                    checkedAt = System.currentTimeMillis(),
                    videoBackend = "none",
                    audioBackend = "none",
                    videoMime = VIDEO_MIME,
                    audioMime = AUDIO_MIME,
                    videoWidth = 0,
                    videoHeight = 0,
                    videoFps = 0,
                    audioSampleRate = profile.encoderSettings.audioSampleRateHz,
                    audioChannelCount = profile.encoderSettings.audioChannels,
                    message = "MediaCodec encoder probe failed before configuration: ${safeMessage(error)}"
                ),
                videoBitrateKbps = profile.videoBitrate / 1_000,
                audioBitrateKbps = profile.audioBitrate / 1_000,
                encoderSettings = profile.encoderSettings,
                failureKind = classifyFailure(error),
                failureStage = "encoder-setup"
            )
        }
        cachedPassingResult = result.takeIf(::isPassing)
        return AndroidEncoderFailureEvidence.withCheckedVideoFormat(profile, result)
    }

    private fun inspectCodecs(profile: LiveCasterProfile): AndroidEncoderCompatibilityResult {
        var audio = CodecProbeResult(message = "AAC probe was not run because the video encoder did not start")
        val video = inspectVideo(profile) {
            audio = inspectAudio(profile)
        }
        val passed =
            video.configured &&
                audio.configured &&
                video.videoOutputObservationVerified &&
                video.outputCount > 0 &&
                audio.outputCount > 0
        val failureStage = video.failureStage.ifBlank {
            audio.failureStage.ifBlank { if (passed) "" else "encoder-probe" }
        }
        val failures = listOf(video.message, audio.message)
            .filter { it.isNotBlank() && !it.startsWith("Encoded") }

        return AndroidEncoderCompatibilityResult(
            probe = NativeRuntimeEncoderProbe(
                status = if (passed) "pass" else "fail",
                checkedAt = System.currentTimeMillis(),
                activeEncoderInstancesVerified = passed,
                videoEncodedOutputCount = video.outputCount,
                audioEncodedOutputCount = audio.outputCount,
                videoBackend = if (video.configured) VIDEO_BACKEND else "none",
                audioBackend = if (audio.configured) AUDIO_BACKEND else "none",
                videoCodecName = video.codecName,
                audioCodecName = audio.codecName,
                videoMime = VIDEO_MIME,
                audioMime = AUDIO_MIME,
                videoConfigured = video.configured,
                audioConfigured = audio.configured,
                videoColorFormat = video.colorFormat,
                videoBitrateMode = video.bitrateMode,
                videoWidth = video.videoOutputObservation.width,
                videoHeight = video.videoOutputObservation.height,
                videoFps = video.videoOutputObservation.nominalFrameRateForProbe(profile.fps),
                audioSampleRate = profile.encoderSettings.audioSampleRateHz,
                audioChannelCount = profile.encoderSettings.audioChannels,
                message = if (passed) {
                    "Encoded H.264 and AAC probe output with publisher codec-selection policy and " +
                        "requested profile compatibility."
                } else {
                    "MediaCodec encoder probe failed at $failureStage: " +
                        failures.joinToString("; ").ifBlank { "unknown failure" }
                }
            ),
            videoBitrateKbps = profile.videoBitrate / 1_000,
            audioBitrateKbps = profile.audioBitrate / 1_000,
            failureKind = if (passed) "none" else combineFailureKinds(video.failureKind, audio.failureKind),
            failureStage = failureStage,
            videoOutputObservationVerified = video.videoOutputObservationVerified,
            videoHardwareAccelerated = video.hardwareAccelerated,
            videoSoftwareOnly = video.softwareOnly,
            videoProfileLevels = video.profileLevels,
            encoderSettings = profile.encoderSettings
        )
    }

    private fun inspectVideo(
        profile: LiveCasterProfile,
        inspectAudioWhileVideoEncoderIsActive: () -> Unit
    ): CodecProbeResult {
        var codec: MediaCodec? = null
        var surface: Surface? = null
        var started = false
        var result = CodecProbeResult(colorFormat = "surface")
        var failure: Throwable? = null

        try {
            val selectionMode = resolveAndroidMediaCodecProbeSelectionMode(profile.androidPublisherMode)
            codec = createVideoProbeEncoder(selectionMode)
            val codecInfo = codec.codecInfo
            val capabilities = codecInfo.getCapabilitiesForType(VIDEO_MIME)
            val cbrSupported = capabilities.encoderCapabilities?.isBitrateModeSupported(
                MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR
            ) == true
            val hardwareAccelerated = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                codecInfo.isHardwareAccelerated
            } else {
                null
            }
            val softwareOnly = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                codecInfo.isSoftwareOnly
            } else {
                null
            }
            val profileLevels = capabilities.profileLevels
                .map { profileLevel -> "profile=${profileLevel.profile},level=${profileLevel.level}" }
                .distinct()
                .take(24)
            val mode = profile.encoderSettings.bitrateMode
            result = result.copy(
                codecName = codecInfo.name,
                bitrateMode = if (mode == AndroidBitrateMode.VBR) {
                    mode.wire
                } else if (
                    AndroidMediaCodecProbeVideoContract.includesCbrBitrateMode(
                        selectionMode,
                        cbrSupported
                    )
                ) {
                    "cbr"
                } else {
                    "default"
                },
                hardwareAccelerated = hardwareAccelerated,
                softwareOnly = softwareOnly,
                profileLevels = profileLevels
            )

            requireUnsupported(
                capabilities.colorFormats.any {
                    it == MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface
                }
            ) { "MediaCodec H.264 encoder ${codecInfo.name} does not expose surface input" }
            val videoCapabilities = capabilities.videoCapabilities
                ?: throw UnsupportedEncoderProfileException(
                    "MediaCodec H.264 encoder ${codecInfo.name} does not expose video capabilities"
                )
            requireUnsupported(videoCapabilities.isSizeSupported(profile.width, profile.height)) {
                "MediaCodec H.264 encoder ${codecInfo.name} does not support ${profile.width}x${profile.height}"
            }
            requireUnsupported(
                videoCapabilities.areSizeAndRateSupported(profile.width, profile.height, profile.fps.toDouble())
            ) {
                "MediaCodec H.264 encoder ${codecInfo.name} does not support ${profile.width}x${profile.height}@${profile.fps}fps"
            }
            requireUnsupported(videoCapabilities.bitrateRange.contains(profile.videoBitrate)) {
                "MediaCodec H.264 encoder ${codecInfo.name} does not support ${profile.videoBitrate}bps"
            }
            if (mode == AndroidBitrateMode.CBR && AndroidMediaCodecProbeVideoContract.requiresCbr(selectionMode)) {
                requireUnsupported(cbrSupported) {
                    "MediaCodec H.264 encoder ${codecInfo.name} does not support CBR"
                }
            }

            if (mode == AndroidBitrateMode.VBR &&
                AndroidMediaCodecProbeVideoContract.requiresBitrateModeSupport(selectionMode, mode)
            ) {
                requireUnsupported(capabilities.encoderCapabilities?.isBitrateModeSupported(
                    MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_VBR
                ) == true) { "MediaCodec H.264 encoder ${codecInfo.name} does not support VBR" }
            }
            val plan = AndroidEncoderFormatPlan.video(profile)
            if (plan.avcProfile != null) {
                requireUnsupported(AndroidAvcLevelPolicy.supports(
                    capabilities.profileLevels.map { it.profile to it.level },
                    plan.avcProfile,
                    requireNotNull(plan.avcLevel)
                )) { "Unsupported AVC profile or level" }
            }

            val format = createVideoProbeFormat(profile, selectionMode, cbrSupported)
            codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            surface = codec.createInputSurface()
            codec.start()
            started = true
            inspectAudioWhileVideoEncoderIsActive()
            var observedProfile = "unknown"
            val outputObservation = drainVideoOutput(codec, surface) { observedProfile = it }
            result = result.copy(
                profileLevels = (listOf("sps=$observedProfile") + profileLevels).take(24),
                videoOutputObservation = outputObservation
            )
            if (plan.avcProfile != null && observedProfile != profile.encoderSettings.videoProfile.wire) {
                result = result.copy(failureStage = "video-profile-mismatch")
                throw UnsupportedEncoderProfileException("Unexpected AVC SPS profile: $observedProfile")
            }
            val outputEvaluation = AndroidEncoderVideoOutputEvaluator.evaluate(
                target = AndroidEncoderVideoOutputTarget(
                    width = profile.width,
                    height = profile.height,
                    nominalFrameRate = profile.fps
                ),
                observation = outputObservation
            )
            result = result.copy(
                configured = true,
                outputCount = outputObservation.encodedOutputCount,
                videoOutputObservation = outputObservation,
                videoOutputObservationVerified = outputEvaluation.passed,
                failureKind = if (outputEvaluation.passed) {
                    "none"
                } else {
                    outputEvaluation.failureKind
                },
                failureStage = outputEvaluation.failureStage,
                message = if (outputEvaluation.passed) {
                    "Encoded H.264 probe output with MediaCodec encoder ${codecInfo.name}"
                } else {
                    outputEvaluation.message
                }
            )
        } catch (error: Throwable) {
            failure = error
        } finally {
            val cleanupFailure = cleanupCodecProbe(surface, codec, started)
            if (cleanupFailure != null) {
                failure?.addSuppressed(cleanupFailure) ?: run { failure = cleanupFailure }
            }
        }

        return failure?.let { error ->
            val failureStage = result.failureStage.ifBlank { videoFailureStage(error) }
            result.copy(
                configured = false,
                videoOutputObservationVerified = false,
                failureKind = classifyFailure(error),
                failureStage = failureStage,
                message = "MediaCodec H.264 encoder ${result.codecName.ifBlank { "selection" }} " +
                    "failed at $failureStage: ${safeMessage(error)}"
            )
        } ?: result
    }

    private fun inspectAudio(profile: LiveCasterProfile): CodecProbeResult {
        var codec: MediaCodec? = null
        var started = false
        var result = CodecProbeResult()
        var failure: Throwable? = null

        try {
            val selectionMode = resolveAndroidMediaCodecProbeSelectionMode(profile.androidPublisherMode)
            val plan = AndroidEncoderFormatPlan.audio(profile)
            if (selectionMode == AndroidMediaCodecProbeSelectionMode.PLATFORM_DEFAULT &&
                plan.sampleRate == 48_000
            ) {
                result = result.copy(failureStage = "audio-capture-format")
                requireUnsupported(AudioRecord.getMinBufferSize(
                    plan.sampleRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT
                ) > 0) { "48 kHz microphone capture is unavailable" }
                result = result.copy(failureStage = "")
            }
            codec = createAudioProbeEncoder(selectionMode)
            val codecInfo = codec.codecInfo
            result = result.copy(codecName = codecInfo.name)
            val capabilities = codecInfo.getCapabilitiesForType(AUDIO_MIME)
            val audioCapabilities = capabilities.audioCapabilities
                ?: throw UnsupportedEncoderProfileException(
                    "MediaCodec AAC encoder ${codecInfo.name} does not expose audio capabilities"
                )
            requireUnsupported(audioCapabilities.isSampleRateSupported(plan.sampleRate)) {
                "MediaCodec AAC encoder ${codecInfo.name} does not support ${plan.sampleRate}Hz"
            }
            requireUnsupported(audioCapabilities.maxInputChannelCount >= plan.channelCount) {
                "MediaCodec AAC encoder ${codecInfo.name} does not support ${plan.channelCount} channels"
            }
            requireUnsupported(audioCapabilities.bitrateRange.contains(profile.audioBitrate)) {
                "MediaCodec AAC encoder ${codecInfo.name} does not support ${profile.audioBitrate}bps"
            }

            val format = createAudioProbeFormat(profile, selectionMode)
            codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            codec.start()
            started = true
            val outputCount = encodeSilentAudio(codec)
            if (outputCount <= 0) {
                throw EncoderOutputUnavailableException(
                    "MediaCodec AAC encoder ${codecInfo.name} produced no encoded packet"
                )
            }
            result = result.copy(
                configured = true,
                outputCount = outputCount,
                message = "Encoded AAC probe output with MediaCodec encoder ${codecInfo.name}"
            )
        } catch (error: Throwable) {
            failure = error
        } finally {
            val cleanupFailure = cleanupCodecProbe(null, codec, started)
            if (cleanupFailure != null) {
                failure?.addSuppressed(cleanupFailure) ?: run { failure = cleanupFailure }
            }
        }

        return failure?.let { error ->
            result.copy(
                configured = false,
                outputCount = 0,
                failureKind = classifyFailure(error),
                failureStage = if (result.failureStage.isNotEmpty()) {
                    result.failureStage
                } else if (error is EncoderOutputUnavailableException) {
                    "audio-encoded-output"
                } else {
                    "audio-encoder"
                },
                message = "MediaCodec AAC encoder ${result.codecName.ifBlank { "selection" }} failed: " +
                    safeMessage(error)
            )
        } ?: result
    }

    private fun createVideoProbeEncoder(
        selectionMode: AndroidMediaCodecProbeSelectionMode
    ): MediaCodec =
        when (selectionMode) {
            AndroidMediaCodecProbeSelectionMode.PLATFORM_DEFAULT ->
                MediaCodec.createEncoderByType(VIDEO_MIME)
            AndroidMediaCodecProbeSelectionMode.ROOT_ENCODER_DEFAULT -> {
                val candidates = CodecUtil.getAllEncoders(VIDEO_MIME, true, true)
                val selected = AndroidRootEncoderDefaultCodecPolicy.selectVideo(candidates) { codecInfo ->
                    codecInfo.getCapabilitiesForType(VIDEO_MIME).colorFormats.any { colorFormat ->
                        colorFormat == MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface
                    }
                } ?: throw UnsupportedEncoderProfileException(
                    "RootEncoder found no MediaCodec H.264 encoder with surface input"
                )
                MediaCodec.createByCodecName(selected.name)
            }
        }

    private fun createAudioProbeEncoder(
        selectionMode: AndroidMediaCodecProbeSelectionMode
    ): MediaCodec =
        when (selectionMode) {
            AndroidMediaCodecProbeSelectionMode.PLATFORM_DEFAULT ->
                MediaCodec.createEncoderByType(AUDIO_MIME)
            AndroidMediaCodecProbeSelectionMode.ROOT_ENCODER_DEFAULT -> {
                val candidates = CodecUtil.getAllEncoders(AUDIO_MIME, true)
                val selected = AndroidRootEncoderDefaultCodecPolicy.selectAudio(candidates)
                    ?: throw UnsupportedEncoderProfileException(
                        "RootEncoder found no MediaCodec AAC encoder"
                    )
                MediaCodec.createByCodecName(selected.name)
            }
        }

    private fun createAudioProbeFormat(
        profile: LiveCasterProfile,
        selectionMode: AndroidMediaCodecProbeSelectionMode
    ): MediaFormat = when (selectionMode) {
        AndroidMediaCodecProbeSelectionMode.PLATFORM_DEFAULT ->
            AndroidMediaCodecFormats.createAudio(profile)
        AndroidMediaCodecProbeSelectionMode.ROOT_ENCODER_DEFAULT ->
            AndroidMediaCodecFormats.createAudio(profile, ROOT_ENCODER_AUDIO_INPUT_SIZE_BYTES)
    }

    private fun createVideoProbeFormat(
        profile: LiveCasterProfile,
        selectionMode: AndroidMediaCodecProbeSelectionMode,
        cbrSupported: Boolean
    ): MediaFormat = when (selectionMode) {
        AndroidMediaCodecProbeSelectionMode.PLATFORM_DEFAULT ->
            AndroidMediaCodecFormats.createVideo(profile)
        AndroidMediaCodecProbeSelectionMode.ROOT_ENCODER_DEFAULT ->
            createRootEncoderVideoFormat(profile, cbrSupported)
    }

    private fun createRootEncoderVideoFormat(
        profile: LiveCasterProfile,
        includeCbrBitrateMode: Boolean
    ): MediaFormat = MediaFormat.createVideoFormat(VIDEO_MIME, profile.width, profile.height).apply {
        setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
        setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 0)
        setInteger(MediaFormat.KEY_BIT_RATE, profile.videoBitrate)
        setInteger(MediaFormat.KEY_FRAME_RATE, profile.fps)
        setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, AndroidMediaCodecFormats.VIDEO_I_FRAME_INTERVAL_SECONDS)
        if (includeCbrBitrateMode) {
            setInteger(MediaFormat.KEY_BITRATE_MODE, MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR)
        }
    }

    private fun drainVideoOutput(
        codec: MediaCodec,
        surface: Surface,
        onProfile: (String) -> Unit
    ): AndroidEncoderVideoOutputObservation =
        AndroidEncoderVideoProbeDriver.run(object : AndroidEncoderVideoProbePort {
            private val info = MediaCodec.BufferInfo()

            override fun nanoTime(): Long = System.nanoTime()

            override fun submitFrame() {
                surface.withMediaCodecHardwareCanvas { canvas ->
                    canvas.drawColor(Color.BLACK)
                }
            }

            override fun signalEndOfInputStream() = codec.signalEndOfInputStream()

            override fun dequeue(timeoutUs: Long): AndroidEncoderVideoProbeOutput {
                val outputIndex = codec.dequeueOutputBuffer(info, timeoutUs)
                return when {
                    outputIndex >= 0 -> {
                        AndroidEncoderVideoProbeOutput.Buffer(
                            sizeBytes = info.size,
                            codecConfig = info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0,
                            endOfStream = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0,
                            presentationTimeUs = info.presentationTimeUs
                        ).also { codec.releaseOutputBuffer(outputIndex, false) }
                    }
                    outputIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> observeVideoOutputFormat(codec).also {
                        val csd = codec.outputFormat.getByteBuffer("csd-0")?.duplicate()
                        val bytes = csd?.let { ByteArray(minOf(it.remaining(), 6)).also { data -> it.get(data) } }
                        onProfile(AndroidAvcSpsInspector.profileName(bytes))
                    }
                    else -> AndroidEncoderVideoProbeOutput.TryAgainLater
                }
            }
        })

    private fun observeVideoOutputFormat(codec: MediaCodec): AndroidEncoderVideoProbeOutput.FormatChanged {
        val outputFormat = codec.outputFormat
        return AndroidEncoderVideoProbeOutput.FormatChanged(
            width = outputFormat.positiveInt(MediaFormat.KEY_WIDTH),
            height = outputFormat.positiveInt(MediaFormat.KEY_HEIGHT),
            frameRate = outputFormat.positiveDouble(MediaFormat.KEY_FRAME_RATE)
        )
    }

    private fun MediaFormat.positiveInt(key: String): Int {
        if (!containsKey(key)) return 0
        val value = try {
            getInteger(key)
        } catch (error: Exception) {
            val floatValue = try {
                getFloat(key).toDouble()
            } catch (fallbackError: Exception) {
                return 0
            }
            if (
                !floatValue.isFinite() ||
                floatValue <= 0.0 ||
                floatValue > Int.MAX_VALUE.toDouble() ||
                floatValue % 1.0 != 0.0
            ) {
                return 0
            }
            floatValue.toInt()
        }
        return value.coerceAtLeast(0)
    }

    private fun MediaFormat.positiveDouble(key: String): Double {
        if (!containsKey(key)) return 0.0
        val value = try {
            getInteger(key).toDouble()
        } catch (error: Exception) {
            try {
                getFloat(key).toDouble()
            } catch (fallbackError: Exception) {
                return 0.0
            }
        }
        return value.takeIf { it.isFinite() && it > 0.0 } ?: 0.0
    }

    private fun encodeSilentAudio(codec: MediaCodec): Long {
        val deadline = System.nanoTime() + OUTPUT_DEADLINE_NANOS
        val info = MediaCodec.BufferInfo()
        val input = codec.inputFormat
        val sampleRate = input.getInteger(MediaFormat.KEY_SAMPLE_RATE)
        val bytesPerFrame = input.getInteger(MediaFormat.KEY_CHANNEL_COUNT) * AUDIO_PCM_BYTES_PER_SAMPLE
        var queuedFrames = 0
        var inputEnded = false
        var outputEnded = false
        var outputCount = 0L

        while (System.nanoTime() < deadline && !outputEnded) {
            if (!inputEnded) {
                val inputIndex = codec.dequeueInputBuffer(DEQUEUE_TIMEOUT_US)
                if (inputIndex >= 0) {
                    val inputBuffer = codec.getInputBuffer(inputIndex)
                        ?: throw EncoderOutputUnavailableException("MediaCodec AAC input buffer is unavailable")
                    inputBuffer.clear()
                    if (queuedFrames < AUDIO_PROBE_FRAME_TARGET) {
                        val frameCount = minOf(
                            inputBuffer.remaining() / bytesPerFrame,
                            AUDIO_PROBE_FRAME_TARGET - queuedFrames
                        )
                        if (frameCount <= 0) {
                            throw EncoderOutputUnavailableException("MediaCodec AAC input buffer is too small")
                        }
                        val byteCount = frameCount * bytesPerFrame
                        repeat(byteCount) { inputBuffer.put(0.toByte()) }
                        val presentationTimeUs = queuedFrames * 1_000_000L / sampleRate
                        codec.queueInputBuffer(inputIndex, 0, byteCount, presentationTimeUs, 0)
                        queuedFrames += frameCount
                    } else {
                        val presentationTimeUs = queuedFrames * 1_000_000L / sampleRate
                        codec.queueInputBuffer(
                            inputIndex,
                            0,
                            0,
                            presentationTimeUs,
                            MediaCodec.BUFFER_FLAG_END_OF_STREAM
                        )
                        inputEnded = true
                    }
                }
            }

            var outputIndex = codec.dequeueOutputBuffer(info, DEQUEUE_TIMEOUT_US)
            while (outputIndex >= 0) {
                if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
                    outputCount += 1
                }
                outputEnded = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
                codec.releaseOutputBuffer(outputIndex, false)
                if (outputEnded) break
                outputIndex = codec.dequeueOutputBuffer(info, 0)
            }
        }
        return outputCount
    }

    private fun cleanupCodecProbe(surface: Surface?, codec: MediaCodec?, started: Boolean): Throwable? {
        val failures = mutableListOf<Throwable>()
        fun attempt(action: () -> Unit) {
            try {
                action()
            } catch (error: Throwable) {
                failures += error
            }
        }
        if (surface != null) attempt(surface::release)
        if (started && codec != null) attempt(codec::stop)
        if (codec != null) attempt(codec::release)
        val primary = failures.firstOrNull() ?: return null
        failures.drop(1).forEach(primary::addSuppressed)
        return primary
    }

    private fun requireUnsupported(condition: Boolean, lazyMessage: () -> String) {
        if (!condition) throw UnsupportedEncoderProfileException(lazyMessage())
    }

    private fun combineFailureKinds(first: String, second: String): String {
        val failures = setOf(first, second)
        return when {
            "temporarily-unavailable" in failures -> "temporarily-unavailable"
            "internal-error" in failures -> "internal-error"
            "unsupported" in failures -> "unsupported"
            else -> "internal-error"
        }
    }

    private fun videoFailureStage(error: Throwable): String = when (error) {
        is UnsupportedEncoderProfileException -> "video-capabilities"
        is EncoderOutputUnavailableException -> "video-encoded-output-missing"
        else -> "video-encoder"
    }

    private fun classifyFailure(error: Throwable): String {
        val chain = generateSequence(error as Throwable?) { it.cause }.toList() + error.suppressed
        if (chain.any { it is UnsupportedEncoderProfileException || it is IllegalArgumentException }) {
            return "unsupported"
        }
        if (chain.any { throwable ->
                throwable is EncoderOutputUnavailableException ||
                    (throwable is MediaCodec.CodecException &&
                        (throwable.isTransient ||
                            throwable.isRecoverable ||
                            throwable.errorCode == MediaCodec.CodecException.ERROR_INSUFFICIENT_RESOURCE ||
                            throwable.errorCode == MediaCodec.CodecException.ERROR_RECLAIMED))
            }
        ) {
            return "temporarily-unavailable"
        }
        return "internal-error"
    }

    private fun safeMessage(error: Throwable): String {
        val primary = (error.message ?: error.javaClass.simpleName).take(160)
        val cleanup = error.suppressed.firstOrNull()?.let {
            (it.message ?: it.javaClass.simpleName).take(80)
        }
        return if (cleanup.isNullOrBlank()) primary else "$primary; cleanup: $cleanup"
    }

    private data class CodecProbeResult(
        val codecName: String = "",
        val configured: Boolean = false,
        val outputCount: Long = 0,
        val videoOutputObservation: AndroidEncoderVideoOutputObservation =
            AndroidEncoderVideoOutputObservation(),
        val videoOutputObservationVerified: Boolean = false,
        val colorFormat: String = "",
        val bitrateMode: String = "",
        val hardwareAccelerated: Boolean? = null,
        val softwareOnly: Boolean? = null,
        val profileLevels: List<String> = emptyList(),
        val failureKind: String = "none",
        val failureStage: String = "",
        val message: String = ""
    )

    private class UnsupportedEncoderProfileException(message: String) : IllegalArgumentException(message)
    private class EncoderOutputUnavailableException(message: String) : IllegalStateException(message)
}
