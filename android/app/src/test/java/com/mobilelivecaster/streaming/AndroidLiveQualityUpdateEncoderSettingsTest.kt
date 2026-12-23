package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidLiveQualityUpdateEncoderSettingsTest {
    private val advanced =
        AndroidEncoderSettings(4, AndroidVideoProfile.HIGH, AndroidBitrateMode.VBR, 48_000, 1)

    @Test
    fun `live update rejects every encoder setting change`() {
        val current = profile()
        listOf(
            "keyframe interval" to AndroidEncoderSettings(keyframeIntervalSec = 4),
            "video profile" to AndroidEncoderSettings(videoProfile = AndroidVideoProfile.HIGH),
            "bitrate mode" to AndroidEncoderSettings(bitrateMode = AndroidBitrateMode.VBR),
            "audio sample rate" to AndroidEncoderSettings(audioSampleRateHz = 48_000),
            "audio channels" to AndroidEncoderSettings(audioChannels = 1)
        ).forEach { (label, settings) ->
            val error = assertThrows(label, IllegalArgumentException::class.java) {
                AndroidLiveQualityUpdatePolicy.apply(
                    current,
                    current.copy(encoderSettings = settings),
                    liveUpdate = true
                )
            }
            assertTrue(error.message, error.message.orEmpty().contains(label))
        }
    }

    @Test
    fun `live update lists encoder fields after the legacy fields`() {
        val current = profile()
        val error = assertThrows(IllegalArgumentException::class.java) {
            AndroidLiveQualityUpdatePolicy.apply(
                current,
                current.copy(fps = 60, encoderSettings = advanced),
                liveUpdate = true
            )
        }

        assertTrue(
            error.message,
            error.message.orEmpty().startsWith(
                "Live quality update cannot change FPS, keyframe interval, video profile, " +
                    "bitrate mode, audio sample rate, audio channels."
            )
        )
    }

    @Test
    fun `live video bitrate change keeps the encoder settings`() {
        val current = profile().copy(encoderSettings = advanced)

        val updated = AndroidLiveQualityUpdatePolicy.apply(
            current,
            current.copy(videoBitrate = 3_200_000),
            liveUpdate = true
        )

        assertEquals(3_200_000, updated.videoBitrate)
        assertEquals(advanced, updated.encoderSettings)
    }

    @Test
    fun `pre live update replaces the encoder settings`() {
        val current = profile()
        val next = current.copy(encoderSettings = advanced)

        val updated = AndroidLiveQualityUpdatePolicy.apply(current, next, liveUpdate = false)

        assertEquals(next.encoderSettings, updated.encoderSettings)
    }

    private fun profile(): LiveCasterProfile = LiveCasterProfile(
        endpoint = "rtmps://example.invalid/live",
        streamKey = "test",
        androidPublisherMode = "mediacodec",
        width = 1_280,
        height = 720,
        fps = 30,
        videoBitrate = 4_500_000,
        audioBitrate = 128_000,
        micEffects = MicEffectsProfile(),
        broadcastMixer = BroadcastMixerProfile()
    )
}
