package com.mobilelivecaster.streaming

import android.media.MediaCodecInfo
import org.json.JSONObject

enum class AndroidVideoProfile(val wire: String) { BASELINE("baseline"), MAIN("main"), HIGH("high") }
enum class AndroidBitrateMode(val wire: String) { CBR("cbr"), VBR("vbr") }

data class AndroidEncoderSettings(
    val keyframeIntervalSec: Int = 2,
    val videoProfile: AndroidVideoProfile = AndroidVideoProfile.BASELINE,
    val bitrateMode: AndroidBitrateMode = AndroidBitrateMode.CBR,
    val audioSampleRateHz: Int = 44_100,
    val audioChannels: Int = 2
) {
    val isLegacyDefault: Boolean get() = this == DEFAULT

    companion object {
        val DEFAULT = AndroidEncoderSettings()

        fun parse(quality: JSONObject): AndroidEncoderSettings {
            fun invalid(key: String): Nothing =
                throw IllegalArgumentException("Stream quality field $key is not a supported encoder setting")

            fun integer(key: String, range: IntRange, default: Int): Int {
                if (!quality.has(key)) return default
                return try {
                    LiveCasterSession.requiredQualityInteger(quality, key, range)
                } catch (_: IllegalArgumentException) {
                    invalid(key)
                }
            }

            val rate = integer("audioSampleRateHz", 44_100..48_000, DEFAULT.audioSampleRateHz)
            if (rate != 44_100 && rate != 48_000) invalid("audioSampleRateHz")
            val profile = quality.opt("videoProfile") ?: DEFAULT.videoProfile.wire
            val mode = quality.opt("bitrateMode") ?: DEFAULT.bitrateMode.wire
            return AndroidEncoderSettings(
                integer("keyframeIntervalSec", 1..4, DEFAULT.keyframeIntervalSec),
                AndroidVideoProfile.entries.find { it.wire == profile } ?: invalid("videoProfile"),
                AndroidBitrateMode.entries.find { it.wire == mode } ?: invalid("bitrateMode"),
                rate,
                integer("audioChannels", 1..2, DEFAULT.audioChannels)
            )
        }
    }
}

internal object AndroidAvcLevelPolicy {
    private data class Level(val id: Int, val mbps: Int, val frameSize: Int, val maxBitrate: Int)
    private val levels = listOf(
        Level(0x100, 40_500, 1_620, 10_000_000),
        Level(0x200, 108_000, 3_600, 14_000_000),
        Level(0x400, 216_000, 5_120, 20_000_000),
        Level(0x800, 245_760, 8_192, 20_000_000),
        Level(0x1000, 245_760, 8_192, 50_000_000),
        Level(0x2000, 522_240, 8_704, 50_000_000),
        Level(0x4000, 589_824, 22_080, 135_000_000),
        Level(0x8000, 983_040, 36_864, 240_000_000),
        Level(0x10000, 2_073_600, 36_864, 240_000_000)
    )

    fun requiredLevel(width: Int, height: Int, fps: Int, bitrateBps: Int): Int? {
        val blocks = ((width + 15L) / 16) * ((height + 15L) / 16)
        return levels.firstOrNull {
            blocks <= it.frameSize && blocks * fps <= it.mbps && bitrateBps <= it.maxBitrate
        }?.id
    }

    fun supports(profileLevels: List<Pair<Int, Int>>, profile: Int, requiredLevel: Int): Boolean =
        profileLevels.any { (id, level) -> id == profile && level >= requiredLevel }
}

internal object AndroidAvcSpsInspector {
    fun profileName(csd0: ByteArray?): String {
        if (csd0 == null || csd0.size < 2) return "unknown"
        val offset = when {
            csd0[0].toInt() != 0 || csd0[1].toInt() != 0 -> 0
            csd0.getOrNull(2)?.toInt() == 1 -> 3
            csd0.getOrNull(2)?.toInt() == 0 && csd0.getOrNull(3)?.toInt() == 1 -> 4
            else -> return "unknown"
        }
        if (csd0.size < offset + 2 || csd0[offset].toInt() and 31 != 7) return "unknown"
        return when (csd0[offset + 1].toInt()) {
            66 -> "baseline"
            77 -> "main"
            100 -> "high"
            else -> "unknown"
        }
    }
}

internal data class AndroidVideoFormatPlan(
    val iFrameIntervalSec: Int,
    val bitrateMode: Int,
    val avcProfile: Int?,
    val avcLevel: Int?
)

internal data class AndroidAudioFormatPlan(val sampleRate: Int, val channelCount: Int)

internal object AndroidEncoderFormatPlan {
    fun video(profile: LiveCasterProfile): AndroidVideoFormatPlan {
        val settings = profile.encoderSettings
        val avcProfile = when (settings.videoProfile) {
            AndroidVideoProfile.BASELINE -> null
            AndroidVideoProfile.MAIN -> MediaCodecInfo.CodecProfileLevel.AVCProfileMain
            AndroidVideoProfile.HIGH -> MediaCodecInfo.CodecProfileLevel.AVCProfileHigh
        }
        val level = avcProfile?.let {
            requireNotNull(AndroidAvcLevelPolicy.requiredLevel(
                profile.width, profile.height, profile.fps, profile.videoBitrate
            )) { "Requested stream exceeds AVC level 5.2" }
        }
        val mode = when (settings.bitrateMode) {
            AndroidBitrateMode.CBR -> AndroidMediaCodecFormats.DEFAULT_BITRATE_MODE
            AndroidBitrateMode.VBR -> MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_VBR
        }
        return AndroidVideoFormatPlan(settings.keyframeIntervalSec, mode, avcProfile, level)
    }

    fun audio(profile: LiveCasterProfile) = AndroidAudioFormatPlan(
        profile.encoderSettings.audioSampleRateHz, profile.encoderSettings.audioChannels
    )
}

internal class AndroidAudioPipelineFormat private constructor(val sampleRate: Int, val outputChannelCount: Int) {
    val processingChannelCount = MIXER_AUDIO_OUTPUT_CHANNEL_COUNT
    val publisherStereo = outputChannelCount == 2
    val outputFrameSizeBytes = outputChannelCount * 2
    private val chunkFrames = sampleRate * 20 / 1_000
    val micChunkBytes = chunkFrames * 2
    val processingChunkBytes = micChunkBytes * processingChannelCount
    val outputChunkBytes = chunkFrames * outputFrameSizeBytes
    val aacFrameDurationUs = (1_024 * 1_000_000L + sampleRate - 1) / sampleRate

    companion object {
        fun from(settings: AndroidEncoderSettings) =
            AndroidAudioPipelineFormat(settings.audioSampleRateHz, settings.audioChannels)
    }
}

internal object AndroidRootEncoderEncoderSettingsPolicy {
    fun unsupportedSettings(settings: AndroidEncoderSettings): List<String> = buildList {
        val defaults = AndroidEncoderSettings.DEFAULT
        if (settings.keyframeIntervalSec != defaults.keyframeIntervalSec) add("keyframeIntervalSec")
        if (settings.videoProfile != defaults.videoProfile) add("videoProfile")
        if (settings.bitrateMode != defaults.bitrateMode) add("bitrateMode")
        if (settings.audioSampleRateHz != defaults.audioSampleRateHz) add("audioSampleRateHz")
        if (settings.audioChannels != defaults.audioChannels) add("audioChannels")
    }

    fun message(fields: List<String>) =
        "RootEncoder compatibility publisher cannot apply advanced encoder settings (${fields.joinToString()}). " +
            "Switch the Android publisher to MediaCodec or restore the default encoder settings."

    fun requireSupported(settings: AndroidEncoderSettings) {
        val fields = unsupportedSettings(settings)
        require(fields.isEmpty()) { message(fields) }
    }
}
