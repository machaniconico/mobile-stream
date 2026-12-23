package com.mobilelivecaster.streaming

import android.media.MediaCodecInfo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class AndroidEncoderFormatPlanTest {
    private val cbr = MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR
    private val vbr = MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_VBR

    @Test
    fun `default plan matches the legacy fixed format`() {
        val profile = profile()
        val video = AndroidEncoderFormatPlan.video(profile)
        val audio = AndroidEncoderFormatPlan.audio(profile)

        assertEquals(2, video.iFrameIntervalSec)
        assertEquals(cbr, video.bitrateMode)
        assertNull(video.avcProfile)
        assertNull(video.avcLevel)
        assertEquals(44_100, audio.sampleRate)
        assertEquals(2, audio.channelCount)
    }

    @Test
    fun `keyframe interval and bitrate mode follow the settings`() {
        listOf(1, 3, 4).forEach { interval ->
            val plan = AndroidEncoderFormatPlan.video(
                profile(AndroidEncoderSettings(keyframeIntervalSec = interval))
            )
            assertEquals(interval, plan.iFrameIntervalSec)
        }
        val plan = AndroidEncoderFormatPlan.video(
            profile(AndroidEncoderSettings(bitrateMode = AndroidBitrateMode.VBR))
        )
        assertEquals(vbr, plan.bitrateMode)
    }

    @Test
    fun `main and high set both profile and level`() {
        val main = AndroidEncoderFormatPlan.video(
            profile(AndroidEncoderSettings(videoProfile = AndroidVideoProfile.MAIN))
        )
        val high = AndroidEncoderFormatPlan.video(
            profile(AndroidEncoderSettings(videoProfile = AndroidVideoProfile.HIGH))
        )

        assertEquals(2, main.avcProfile)
        assertEquals(0x200, main.avcLevel)
        assertEquals(8, high.avcProfile)
        assertEquals(0x200, high.avcLevel)
    }

    @Test
    fun `baseline never sets profile or level`() {
        val plan = AndroidEncoderFormatPlan.video(
            profile(AndroidEncoderSettings(4, AndroidVideoProfile.BASELINE, AndroidBitrateMode.VBR, 48_000, 1))
        )

        assertNull(plan.avcProfile)
        assertNull(plan.avcLevel)
    }

    @Test
    fun `audio plan follows sample rate and channels`() {
        val plan = AndroidEncoderFormatPlan.audio(
            profile(AndroidEncoderSettings(audioSampleRateHz = 48_000, audioChannels = 1))
        )

        assertEquals(48_000, plan.sampleRate)
        assertEquals(1, plan.channelCount)
    }

    @Test
    fun `a level beyond the table fails closed`() {
        val profile = profile(AndroidEncoderSettings(videoProfile = AndroidVideoProfile.HIGH))
            .copy(width = 3_840, height = 2_160, fps = 120)

        assertThrows(IllegalArgumentException::class.java) {
            AndroidEncoderFormatPlan.video(profile)
        }
    }

    private fun profile(
        settings: AndroidEncoderSettings = AndroidEncoderSettings.DEFAULT
    ): LiveCasterProfile = LiveCasterProfile(
        endpoint = "rtmps://example.invalid/live",
        streamKey = "test",
        androidPublisherMode = "mediacodec",
        width = 1_280,
        height = 720,
        fps = 30,
        videoBitrate = 3_500_000,
        audioBitrate = 128_000,
        micEffects = MicEffectsProfile(),
        broadcastMixer = BroadcastMixerProfile(),
        encoderSettings = settings
    )
}
