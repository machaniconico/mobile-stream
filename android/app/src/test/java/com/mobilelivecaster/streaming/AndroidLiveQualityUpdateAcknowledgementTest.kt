package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidLiveQualityUpdateAcknowledgementTest {
    @Test
    fun `target does not mutate profile before correlated commit`() {
        val guard = AndroidLiveQualityUpdateCommitGuard()
        val original = profile(4_500_000)
        val requested = profile(3_200_000)
        var committed = original

        val target = guard.begin(requested, preparationGeneration = 7L)

        assertEquals(original, committed)
        assertTrue(
            guard.runIfCurrent(target, preparationGeneration = 7L) {
                committed = target.profile
            }
        )
        assertEquals(requested, committed)
    }

    @Test
    fun `superseded and stale targets cannot commit`() {
        val guard = AndroidLiveQualityUpdateCommitGuard()
        val original = profile(4_500_000)
        var committed = original
        val first = guard.begin(profile(3_200_000), preparationGeneration = 7L)
        val second = guard.begin(profile(2_400_000), preparationGeneration = 7L)

        assertFalse(guard.runIfCurrent(first, 7L) { committed = first.profile })
        assertFalse(guard.runIfCurrent(second, 8L) { committed = second.profile })
        assertEquals(original, committed)
        assertTrue(guard.runIfCurrent(second, 7L) { committed = second.profile })
        assertEquals(second.profile, committed)
    }

    @Test
    fun `direct primary failure leaves profile untouched`() {
        val original = profile(4_500_000)
        var committed = original

        val result = executeCorrelatedDirectProfileUpdate(
            isCurrent = { true },
            executePrimary = {
                NativeVideoBitrateUpdateResult(
                    bitrateApplied = false,
                    bitrateFailure = IllegalStateException("bitrate rejected")
                )
            },
            commitProfile = {
                committed = profile(3_200_000)
                null
            }
        )

        assertFalse(result.bitrateApplied)
        assertEquals("bitrate rejected", result.bitrateFailure?.message)
        assertEquals(original, committed)
    }

    @Test
    fun `direct success commits only after primary apply`() {
        val events = mutableListOf<String>()

        val result = executeCorrelatedDirectProfileUpdate(
            isCurrent = { true },
            executePrimary = {
                events += "primary"
                NativeVideoBitrateUpdateResult(bitrateApplied = true)
            },
            commitProfile = {
                events += "commit"
                null
            },
            afterProfileCommitted = { events += "ancillary" }
        )

        assertTrue(result.bitrateApplied)
        assertEquals(listOf("primary", "commit", "ancillary"), events)
    }

    @Test
    fun `direct result that becomes stale after primary apply cannot commit`() {
        var currentCheck = 0
        var committed = false

        val result = executeCorrelatedDirectProfileUpdate(
            isCurrent = { currentCheck++ == 0 },
            executePrimary = { NativeVideoBitrateUpdateResult(bitrateApplied = true) },
            commitProfile = {
                committed = true
                null
            }
        )

        assertTrue(result.bitrateApplied)
        assertFalse(result.trackerAccepted)
        assertFalse(committed)
    }

    @Test
    fun `direct commit failure rejects the transaction and skips ancillary work`() {
        val events = mutableListOf<String>()

        val result = executeCorrelatedDirectProfileUpdate(
            isCurrent = { true },
            executePrimary = {
                events += "primary"
                NativeVideoBitrateUpdateResult(bitrateApplied = true)
            },
            commitProfile = {
                events += "commit-rejected"
                IllegalStateException("playback capture unavailable")
            },
            afterProfileCommitted = { events += "ancillary" }
        )

        assertFalse(result.bitrateApplied)
        assertEquals("playback capture unavailable", result.bitrateFailure?.message)
        assertEquals(listOf("primary", "commit-rejected"), events)
    }

    private fun profile(videoBitrate: Int): LiveCasterProfile = LiveCasterProfile(
        endpoint = "rtmps://example.test/live/key",
        streamKey = "key",
        androidPublisherMode = "mediacodec",
        width = 1280,
        height = 720,
        fps = 30,
        videoBitrate = videoBitrate,
        audioBitrate = 128_000,
        micEffects = MicEffectsProfile(),
        broadcastMixer = BroadcastMixerProfile()
    )
}
