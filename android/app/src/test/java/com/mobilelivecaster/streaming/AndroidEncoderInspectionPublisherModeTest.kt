package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Test

class AndroidEncoderInspectionPublisherModeTest {
    @Test
    fun `inspection profile honors the root publisher mode`() {
        listOf(
            "mediacodec" to AndroidMediaCodecProbeSelectionMode.PLATFORM_DEFAULT,
            "rootencoder" to AndroidMediaCodecProbeSelectionMode.ROOT_ENCODER_DEFAULT,
            null to AndroidMediaCodecProbeSelectionMode.ROOT_ENCODER_DEFAULT,
            "MediaCodec" to AndroidMediaCodecProbeSelectionMode.PLATFORM_DEFAULT
        ).forEach { (mode, expected) ->
            val profile = parse(mode)

            assertEquals(
                "mode=$mode",
                expected,
                resolveAndroidMediaCodecProbeSelectionMode(profile.androidPublisherMode)
            )
        }
    }

    @Test
    fun `root encoder rejection reports the requested format and the fixed message`() {
        val profile = parse(null, "\"keyframeIntervalSec\":4")

        val result = AndroidMediaCodecProbe.inspect(profile)

        assertEquals("fail", result.probe.status)
        assertEquals("unsupported", result.failureKind)
        assertEquals("encoder-settings-unsupported", result.failureStage)
        assertEquals(
            "RootEncoder compatibility publisher cannot apply advanced encoder settings " +
                "(keyframeIntervalSec). Switch the Android publisher to MediaCodec or restore " +
                "the default encoder settings.",
            result.probe.message
        )
        assertEquals(1_280, result.probe.videoWidth)
        assertEquals(720, result.probe.videoHeight)
        assertEquals(30, result.probe.videoFps)
        assertEquals(4_500, result.videoBitrateKbps)
        assertEquals(160, result.audioBitrateKbps)
        assertEquals(44_100, result.probe.audioSampleRate)
        assertEquals(2, result.probe.audioChannelCount)
        assertFalse(AndroidMediaCodecProbe.isPassing(result))
        assertThrows(Exception::class.java) {
            AndroidMediaCodecProbe.requireRecentPassing(profile)
        }
    }

    private fun parse(mode: String?, vararg qualityExtra: String): LiveCasterProfile {
        val fields = listOf(
            "\"width\":1280",
            "\"height\":720",
            "\"fps\":30",
            "\"videoBitrateKbps\":4500",
            "\"audioBitrateKbps\":160"
        ) + qualityExtra
        val root = mutableListOf("\"quality\":{${fields.joinToString(",")}}")
        if (mode != null) {
            root.add("\"androidPublisherMode\":\"$mode\"")
        }
        return LiveCasterSession.parseProfileForInspection("{${root.joinToString(",")}}")
    }
}
