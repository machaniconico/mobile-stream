package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidRootEncoderEncoderSettingsPolicyTest {
    @Test
    fun `default settings are supported`() {
        assertTrue(
            AndroidRootEncoderEncoderSettingsPolicy.unsupportedSettings(AndroidEncoderSettings.DEFAULT).isEmpty()
        )
        AndroidRootEncoderEncoderSettingsPolicy.requireSupported(AndroidEncoderSettings.DEFAULT)
    }

    @Test
    fun `every non default setting is reported in a fixed order`() {
        val settings = AndroidEncoderSettings(4, AndroidVideoProfile.HIGH, AndroidBitrateMode.VBR, 48_000, 1)

        assertEquals(
            listOf("keyframeIntervalSec", "videoProfile", "bitrateMode", "audioSampleRateHz", "audioChannels"),
            AndroidRootEncoderEncoderSettingsPolicy.unsupportedSettings(settings)
        )
    }

    @Test
    fun `a single non default setting is rejected with the fixed message`() {
        val error = assertThrows(IllegalArgumentException::class.java) {
            AndroidRootEncoderEncoderSettingsPolicy.requireSupported(
                AndroidEncoderSettings(keyframeIntervalSec = 4)
            )
        }

        assertEquals(
            "RootEncoder compatibility publisher cannot apply advanced encoder settings " +
                "(keyframeIntervalSec). Switch the Android publisher to MediaCodec or restore the " +
                "default encoder settings.",
            error.message
        )
    }

    @Test
    fun `probe bitrate mode support is required only for the direct publisher`() {
        AndroidBitrateMode.values().forEach { mode ->
            assertTrue(
                AndroidMediaCodecProbeVideoContract.requiresBitrateModeSupport(
                    AndroidMediaCodecProbeSelectionMode.PLATFORM_DEFAULT,
                    mode
                )
            )
            assertFalse(
                AndroidMediaCodecProbeVideoContract.requiresBitrateModeSupport(
                    AndroidMediaCodecProbeSelectionMode.ROOT_ENCODER_DEFAULT,
                    mode
                )
            )
        }
    }
}
