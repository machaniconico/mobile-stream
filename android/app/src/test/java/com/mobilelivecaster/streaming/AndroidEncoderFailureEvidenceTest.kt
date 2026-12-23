package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Test

class AndroidEncoderFailureEvidenceTest {
    @Test
    fun `passing evidence is returned untouched`() {
        val result = passingResult()

        assertSame(result, AndroidEncoderFailureEvidence.withCheckedVideoFormat(profile(), result))
    }

    @Test
    fun `unobserved failure reports the requested format`() {
        val result = failedResult(width = 0, height = 0, fps = 0)

        val checked = AndroidEncoderFailureEvidence.withCheckedVideoFormat(profile(), result)

        assertEquals(
            result.copy(probe = result.probe.copy(videoWidth = 1_280, videoHeight = 720, videoFps = 30)),
            checked
        )
    }

    @Test
    fun `observed values are kept and only missing fields are filled`() {
        val result = failedResult(width = 1_280, height = 704, fps = 0)

        val checked = AndroidEncoderFailureEvidence.withCheckedVideoFormat(profile(), result)

        assertEquals(1_280, checked.probe.videoWidth)
        assertEquals(704, checked.probe.videoHeight)
        assertEquals(30, checked.probe.videoFps)
    }

    @Test
    fun `filled failure evidence never passes or enters the recent cache`() {
        val profile = profile()
        val checked = AndroidEncoderFailureEvidence.withCheckedVideoFormat(
            profile,
            failedResult(width = 0, height = 0, fps = 0)
        )

        assertFalse(AndroidMediaCodecProbe.isPassing(checked))
        assertFalse(AndroidMediaCodecProbe.isRecentPassing(profile, checked, nowMillis = NOW))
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

    private fun passingResult(): AndroidEncoderCompatibilityResult =
        AndroidEncoderCompatibilityResult(
            probe = NativeRuntimeEncoderProbe(
                status = "pass",
                checkedAt = NOW - 1_000L,
                activeEncoderInstancesVerified = true,
                videoEncodedOutputCount = 1,
                audioEncodedOutputCount = 1,
                videoConfigured = true,
                audioConfigured = true,
                videoWidth = 1_280,
                videoHeight = 720,
                videoFps = 30
            ),
            videoBitrateKbps = 4_500,
            audioBitrateKbps = 160,
            videoOutputObservationVerified = true
        )

    private fun failedResult(width: Int, height: Int, fps: Int): AndroidEncoderCompatibilityResult =
        AndroidEncoderCompatibilityResult(
            probe = NativeRuntimeEncoderProbe(
                status = "fail",
                checkedAt = NOW - 1_000L,
                videoWidth = width,
                videoHeight = height,
                videoFps = fps
            ),
            videoBitrateKbps = 4_500,
            audioBitrateKbps = 160
        )

    private companion object {
        const val NOW = 1_000_000L
    }
}
