package com.mobilelivecaster.streaming

import android.media.MediaCodecInfo
import android.media.MediaFormat

internal object AndroidMediaCodecFormats {
    const val VIDEO_MIME = MediaFormat.MIMETYPE_VIDEO_AVC
    const val AUDIO_MIME = MediaFormat.MIMETYPE_AUDIO_AAC
    const val AUDIO_SAMPLE_RATE = 44_100
    const val AUDIO_CHANNEL_COUNT = 2
    const val VIDEO_I_FRAME_INTERVAL_SECONDS = 2
    const val DEFAULT_AUDIO_INPUT_SIZE_BYTES = AUDIO_SAMPLE_RATE * 20 / 1_000 * AUDIO_CHANNEL_COUNT * 2

    fun createVideo(profile: LiveCasterProfile): MediaFormat =
        MediaFormat.createVideoFormat(VIDEO_MIME, profile.width, profile.height).apply {
            setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
            setInteger(MediaFormat.KEY_BIT_RATE, profile.videoBitrate)
            setInteger(MediaFormat.KEY_FRAME_RATE, profile.fps)
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, VIDEO_I_FRAME_INTERVAL_SECONDS)
            setInteger(MediaFormat.KEY_BITRATE_MODE, MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR)
        }

    fun createAudio(
        profile: LiveCasterProfile,
        maxInputSizeBytes: Int = DEFAULT_AUDIO_INPUT_SIZE_BYTES
    ): MediaFormat =
        MediaFormat.createAudioFormat(AUDIO_MIME, AUDIO_SAMPLE_RATE, AUDIO_CHANNEL_COUNT).apply {
            setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
            setInteger(MediaFormat.KEY_BIT_RATE, profile.audioBitrate)
            setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, maxInputSizeBytes)
        }
}
