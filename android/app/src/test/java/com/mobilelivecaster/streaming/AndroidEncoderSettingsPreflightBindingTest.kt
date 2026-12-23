package com.mobilelivecaster.streaming

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidEncoderSettingsPreflightBindingTest {
    private val advanced =
        AndroidEncoderSettings(4, AndroidVideoProfile.HIGH, AndroidBitrateMode.VBR, 48_000, 1)

    @Test
    fun `recent gate rejects evidence checked with different encoder settings`() {
        val profile = profile()
        val result = passingResult(profile)
        assertTrue(AndroidMediaCodecProbe.isRecentPassing(profile, result, nowMillis = NOW))

        listOf(
            AndroidEncoderSettings(keyframeIntervalSec = 4),
            AndroidEncoderSettings(videoProfile = AndroidVideoProfile.HIGH),
            AndroidEncoderSettings(bitrateMode = AndroidBitrateMode.VBR),
            AndroidEncoderSettings(audioSampleRateHz = 48_000),
            AndroidEncoderSettings(audioChannels = 1)
        ).forEach { settings ->
            assertFalse(
                settings.toString(),
                AndroidMediaCodecProbe.isRecentPassing(
                    profile.copy(encoderSettings = settings),
                    result,
                    nowMillis = NOW
                )
            )
        }
    }

    @Test
    fun `recent gate accepts evidence for identical encoder settings`() {
        val profile = profile().copy(encoderSettings = advanced)
        val result = passingResult(profile).copy(encoderSettings = advanced)

        assertTrue(AndroidMediaCodecProbe.isRecentPassing(profile, result, nowMillis = NOW))
    }

    @Test
    fun `legacy evidence still matches a legacy profile`() {
        val profile = profile()

        assertTrue(AndroidMediaCodecProbe.isRecentPassing(profile, passingResult(profile), nowMillis = NOW))
    }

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

    /** Built without `encoderSettings` so that legacy evidence keeps the default value. */
    private fun passingResult(profile: LiveCasterProfile): AndroidEncoderCompatibilityResult =
        AndroidEncoderCompatibilityResult(
            probe = NativeRuntimeEncoderProbe(
                status = "pass",
                checkedAt = NOW - 1_000L,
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

    private companion object {
        const val NOW = 1_000_000L
    }
}
