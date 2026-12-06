package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidMediaCodecProbePredicateTest {
    @Test
    fun `passes only when status codecs and encoded output evidence all pass`() {
        assertTrue(
            AndroidMediaCodecProbe.isPassing(
                compatibility(status = "pass", videoConfigured = true, audioConfigured = true)
            )
        )
    }

    @Test
    fun `fails when status is fail even if both codecs report configured`() {
        assertFalse(
            AndroidMediaCodecProbe.isPassing(
                compatibility(status = "fail", videoConfigured = true, audioConfigured = true)
            )
        )
    }

    @Test
    fun `fails when video codec did not configure`() {
        assertFalse(
            AndroidMediaCodecProbe.isPassing(
                compatibility(status = "pass", videoConfigured = false, audioConfigured = true)
            )
        )
    }

    @Test
    fun `fails when audio codec did not configure`() {
        assertFalse(
            AndroidMediaCodecProbe.isPassing(
                compatibility(status = "pass", videoConfigured = true, audioConfigured = false)
            )
        )
    }

    @Test
    fun `fails closed on the default unknown probe`() {
        assertFalse(AndroidMediaCodecProbe.isPassing(AndroidEncoderCompatibilityResult(NativeRuntimeEncoderProbe())))
    }

    @Test
    fun `fails when configured codecs did not produce active encoded output`() {
        assertFalse(
            AndroidMediaCodecProbe.isPassing(
                compatibility(
                    status = "pass",
                    videoConfigured = true,
                    audioConfigured = true,
                    activeEncoderInstancesVerified = false
                )
            )
        )
    }

    @Test
    fun `failed launch validation throws a fixed message without probe details`() {
        val error = assertThrows(AndroidEncoderLaunchValidationFailedException::class.java) {
            AndroidMediaCodecProbe.requirePassing(
                AndroidEncoderCompatibilityResult(
                    NativeRuntimeEncoderProbe(
                        status = "fail",
                        message = "codec failure containing sensitive diagnostics"
                    )
                )
            )
        }

        assertEquals(
            "Device encoder validation failed during stream startup. " +
                "Choose a lower output resolution or frame rate and try again.",
            error.message
        )
    }

    @Test
    fun `missing cached evidence still asks to run the device encoder check`() {
        AndroidMediaCodecProbe.clearCachedPassingResult()
        val error = assertThrows(AndroidEncoderPreflightFailedException::class.java) {
            AndroidMediaCodecProbe.requireRecentPassing(profile())
        }

        assertTrue(error.message.orEmpty().endsWith("Run the device encoder check again."))
    }

    @Test
    fun `recent gate accepts only fresh evidence for the exact requested quality`() {
        val profile = profile()
        val now = 1_000_000L
        val result = compatibilityForProfile(profile, checkedAt = now - 1_000L)

        assertTrue(AndroidMediaCodecProbe.isRecentPassing(profile, result, nowMillis = now))
        assertFalse(AndroidMediaCodecProbe.isRecentPassing(profile.copy(fps = 60), result, nowMillis = now))
        assertFalse(
            AndroidMediaCodecProbe.isRecentPassing(
                profile.copy(videoBitrate = profile.videoBitrate + 1_000),
                result,
                nowMillis = now
            )
        )
    }

    @Test
    fun `requested value echo without observed output proof cannot pass or enter recent cache`() {
        val profile = profile()
        val now = 1_000_000L
        val forgedEcho = compatibilityForProfile(profile, checkedAt = now - 1_000L).copy(
            videoOutputObservationVerified = false
        )

        assertFalse(AndroidMediaCodecProbe.isPassing(forgedEcho))
        assertFalse(AndroidMediaCodecProbe.isRecentPassing(profile, forgedEcho, nowMillis = now))
    }

    @Test
    fun `recent gate rejects expired and implausibly future evidence`() {
        val profile = profile()
        val now = 1_000_000L

        assertFalse(
            AndroidMediaCodecProbe.isRecentPassing(
                profile,
                compatibilityForProfile(profile, checkedAt = now - 600_001L),
                nowMillis = now
            )
        )
        assertFalse(
            AndroidMediaCodecProbe.isRecentPassing(
                profile,
                compatibilityForProfile(profile, checkedAt = now + 60_001L),
                nowMillis = now
            )
        )
    }

    @Test
    fun `preparation cancellation only targets the matching non-active attempt`() {
        assertTrue(
            shouldCancelPreparation(
                requestedPreparationId = "prepare-a",
                currentPreparationId = "prepare-a",
                status = LiveCasterStatus.Preparing,
                streamStartCommitted = false
            )
        )
        assertFalse(
            shouldCancelPreparation(
                requestedPreparationId = "prepare-a",
                currentPreparationId = "prepare-b",
                status = LiveCasterStatus.Preparing,
                streamStartCommitted = false
            )
        )
        assertFalse(
            shouldCancelPreparation(
                requestedPreparationId = "prepare-a",
                currentPreparationId = "prepare-a",
                status = LiveCasterStatus.Live,
                streamStartCommitted = true
            )
        )
    }

    private fun compatibility(
        status: String,
        videoConfigured: Boolean,
        audioConfigured: Boolean,
        activeEncoderInstancesVerified: Boolean = true
    ): AndroidEncoderCompatibilityResult = AndroidEncoderCompatibilityResult(
        NativeRuntimeEncoderProbe(
            status = status,
            videoConfigured = videoConfigured,
            audioConfigured = audioConfigured,
            activeEncoderInstancesVerified = activeEncoderInstancesVerified,
            videoEncodedOutputCount = if (activeEncoderInstancesVerified) 1 else 0,
            audioEncodedOutputCount = if (activeEncoderInstancesVerified) 1 else 0,
            videoWidth = 1_280,
            videoHeight = 720,
            videoFps = 30
        ),
        videoOutputObservationVerified = activeEncoderInstancesVerified
    )

    private fun profile(): LiveCasterProfile = LiveCasterProfile(
        endpoint = "rtmps://example.invalid/live",
        streamKey = "test",
        androidPublisherMode = "mediacodec",
        width = 1_280,
        height = 720,
        fps = 30,
        videoBitrate = 4_500_000,
        audioBitrate = 160_000,
        micEffects = MicEffectsProfile(),
        broadcastMixer = BroadcastMixerProfile()
    )

    private fun compatibilityForProfile(
        profile: LiveCasterProfile,
        checkedAt: Long
    ): AndroidEncoderCompatibilityResult = AndroidEncoderCompatibilityResult(
        probe = NativeRuntimeEncoderProbe(
            status = "pass",
            checkedAt = checkedAt,
            activeEncoderInstancesVerified = true,
            videoEncodedOutputCount = 1,
            audioEncodedOutputCount = 1,
            videoConfigured = true,
            audioConfigured = true,
            videoWidth = profile.width,
            videoHeight = profile.height,
            videoFps = profile.fps
        ),
        videoBitrateKbps = profile.videoBitrate / 1_000,
        audioBitrateKbps = profile.audioBitrate / 1_000,
        videoOutputObservationVerified = true
    )
}
