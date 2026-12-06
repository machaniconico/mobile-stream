package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidLiveQualityUpdatePolicyTest {
    @Test
    fun `live immutable encoder changes are rejected without changing the current profile`() {
        val current = profile()
        val changes = listOf(
            "width" to current.copy(width = 1920),
            "height" to current.copy(height = 1080),
            "FPS" to current.copy(fps = 60),
            "audio bitrate" to current.copy(audioBitrate = 192_000)
        )

        changes.forEach { (field, next) ->
            val before = current.copy()
            val error = assertThrows(IllegalArgumentException::class.java) {
                AndroidLiveQualityUpdatePolicy.apply(current, next, liveUpdate = true)
            }

            assertTrue(error.message.orEmpty().contains(field))
            assertTrue(error.message.orEmpty().contains("Stop and restart"))
            assertEquals(before, current)
        }
    }

    @Test
    fun `live video bitrate mic effects and mixer changes remain applicable`() {
        val current = profile()
        val next = current.copy(
            videoBitrate = 3_200_000,
            micEffects = current.micEffects.copy(enabled = true, presetId = "broadcast"),
            broadcastMixer = current.broadcastMixer.copy(
                appAudio = current.broadcastMixer.appAudio.copy(volume = 0.4f)
            )
        )

        val updated = AndroidLiveQualityUpdatePolicy.apply(current, next, liveUpdate = true)

        assertEquals(3_200_000, updated.videoBitrate)
        assertEquals(next.micEffects, updated.micEffects)
        assertEquals(next.broadcastMixer, updated.broadcastMixer)
        assertEquals(current.width, updated.width)
        assertEquals(current.height, updated.height)
        assertEquals(current.fps, updated.fps)
        assertEquals(current.audioBitrate, updated.audioBitrate)
    }

    @Test
    fun `pre-live updates may replace every quality field`() {
        val current = profile()
        val next = current.copy(
            width = 1920,
            height = 1080,
            fps = 60,
            videoBitrate = 8_000_000,
            audioBitrate = 192_000
        )

        val updated = AndroidLiveQualityUpdatePolicy.apply(current, next, liveUpdate = false)

        assertEquals(next.width, updated.width)
        assertEquals(next.height, updated.height)
        assertEquals(next.fps, updated.fps)
        assertEquals(next.videoBitrate, updated.videoBitrate)
        assertEquals(next.audioBitrate, updated.audioBitrate)
    }

    private fun profile(): LiveCasterProfile = LiveCasterProfile(
        endpoint = "rtmps://example.test/live/key",
        streamKey = "key",
        androidPublisherMode = "mediacodec",
        width = 1280,
        height = 720,
        fps = 30,
        videoBitrate = 4_500_000,
        audioBitrate = 128_000,
        micEffects = MicEffectsProfile(),
        broadcastMixer = BroadcastMixerProfile()
    )
}
