package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidPublisherAudioReliabilityPolicyTest {
    @Test
    fun `rootencoder rejects enabled app audio before capture starts`() {
        val profile = profile(mode = "rootencoder", appVolume = 0.85f, appMuted = false)

        assertTrue(AndroidPublisherAudioReliabilityPolicy.requiresPlaybackCapture(profile))
        assertNotNull(AndroidPublisherAudioReliabilityPolicy.publisherCompatibilityFailure(profile))
    }

    @Test
    fun `rootencoder permits explicitly muted app audio`() {
        val muted = profile(mode = "rootencoder", appVolume = 0.85f, appMuted = true)
        val zero = profile(mode = "rootencoder", appVolume = 0f, appMuted = false)

        assertFalse(AndroidPublisherAudioReliabilityPolicy.requiresPlaybackCapture(muted))
        assertNull(AndroidPublisherAudioReliabilityPolicy.publisherCompatibilityFailure(muted))
        assertNull(AndroidPublisherAudioReliabilityPolicy.publisherCompatibilityFailure(zero))
    }

    @Test
    fun `direct publisher requires nonterminal playback capture when app audio is enabled`() {
        val profile = profile(mode = "mediacodec", appVolume = 1f, appMuted = false)

        assertNull(AndroidPublisherAudioReliabilityPolicy.publisherCompatibilityFailure(profile))
        assertNull(AndroidPublisherAudioReliabilityPolicy.playbackCaptureAvailabilityFailure(profile, "capturing"))
        assertNull(AndroidPublisherAudioReliabilityPolicy.playbackCaptureAvailabilityFailure(profile, "recovering"))
        assertNotNull(
            AndroidPublisherAudioReliabilityPolicy.playbackCaptureAvailabilityFailure(
                profile,
                "failed",
                "capture-recovery-circuit-open"
            )
        )
        assertNotNull(AndroidPublisherAudioReliabilityPolicy.playbackCaptureAvailabilityFailure(profile, "unsupported"))
        assertNotNull(AndroidPublisherAudioReliabilityPolicy.playbackCaptureAvailabilityFailure(profile, null))
    }

    @Test
    fun `publisher admission waits for an active playback delivery generation`() {
        val required = profile(mode = "mediacodec", appVolume = 1f, appMuted = false)
        val muted = profile(mode = "mediacodec", appVolume = 1f, appMuted = true)

        assertFalse(AndroidPublisherAudioReliabilityPolicy.isPublisherAdmissionReady(required, "recovering", 0L))
        assertFalse(AndroidPublisherAudioReliabilityPolicy.isPublisherAdmissionReady(required, "capturing", 0L))
        assertTrue(AndroidPublisherAudioReliabilityPolicy.isPublisherAdmissionReady(required, "capturing", 1L))
        assertTrue(AndroidPublisherAudioReliabilityPolicy.isPublisherAdmissionReady(muted, null, 0L))

        val admission = checkNotNull(
            AndroidPublisherAudioReliabilityPolicy.publisherAdmission(required, "capturing", 7L)
        )
        assertTrue(AndroidPublisherAudioReliabilityPolicy.isPublisherAdmissionCurrent(required, admission, 7L))
        assertFalse(AndroidPublisherAudioReliabilityPolicy.isPublisherAdmissionCurrent(required, admission, 8L))
        assertFalse(AndroidPublisherAudioReliabilityPolicy.isPublisherAdmissionCurrent(muted, admission, 7L))
    }

    @Test
    fun `terminal playback failure stops only when app audio remains required`() {
        val enabled = profile(mode = "mediacodec", appVolume = 0.5f, appMuted = false)
        val muted = profile(mode = "mediacodec", appVolume = 0.5f, appMuted = true)

        assertNotNull(AndroidPublisherAudioReliabilityPolicy.terminalPlaybackCaptureFailure(enabled, "capture failed"))
        assertNull(AndroidPublisherAudioReliabilityPolicy.terminalPlaybackCaptureFailure(muted, "capture failed"))
    }

    @Test
    fun `terminal notifier invokes callback once until reset`() {
        val notifier = AndroidPlaybackTerminalFailureNotifier()
        val messages = mutableListOf<String>()

        assertTrue(notifier.notify("first") { messages += it })
        assertFalse(notifier.notify("second") { messages += it })
        assertEquals(listOf("first"), messages)

        notifier.reset()
        assertTrue(notifier.notify("third") { messages += it })
        assertEquals(listOf("first", "third"), messages)
    }

    private fun profile(mode: String, appVolume: Float, appMuted: Boolean): LiveCasterProfile = LiveCasterProfile(
        endpoint = "rtmps://example.invalid/live/key",
        streamKey = "",
        androidPublisherMode = mode,
        width = 1280,
        height = 720,
        fps = 30,
        videoBitrate = 4_000_000,
        audioBitrate = 128_000,
        micEffects = MicEffectsProfile(),
        broadcastMixer = BroadcastMixerProfile(
            appAudio = BroadcastMixerChannelProfile(volume = appVolume, muted = appMuted)
        )
    )
}
