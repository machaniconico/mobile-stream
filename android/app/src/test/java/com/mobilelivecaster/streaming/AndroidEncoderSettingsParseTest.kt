package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidEncoderSettingsParseTest {
    @Test
    fun `legacy quality without encoder keys resolves defaults`() {
        val settings = parse().encoderSettings

        assertEquals(AndroidEncoderSettings.DEFAULT, settings)
        assertTrue(settings.isLegacyDefault)
    }

    @Test
    fun `every supported encoder value is parsed`() {
        for (value in 1..4) {
            assertEquals(value, parse("keyframeIntervalSec" to "$value").encoderSettings.keyframeIntervalSec)
        }
        for (value in AndroidVideoProfile.values()) {
            assertEquals(value, parse("videoProfile" to "\"${value.wire}\"").encoderSettings.videoProfile)
        }
        for (value in AndroidBitrateMode.values()) {
            assertEquals(value, parse("bitrateMode" to "\"${value.wire}\"").encoderSettings.bitrateMode)
        }
        for (value in listOf(44_100, 48_000)) {
            assertEquals(value, parse("audioSampleRateHz" to "$value").encoderSettings.audioSampleRateHz)
        }
        for (value in listOf(1, 2)) {
            assertEquals(value, parse("audioChannels" to "$value").encoderSettings.audioChannels)
        }
        assertEquals(listOf("baseline", "main", "high"), AndroidVideoProfile.values().map { it.wire })
        assertEquals(listOf("cbr", "vbr"), AndroidBitrateMode.values().map { it.wire })
    }

    @Test
    fun `integral floating values are accepted`() {
        val settings = parse("keyframeIntervalSec" to "2.0", "audioSampleRateHz" to "48000.0").encoderSettings

        assertEquals(2, settings.keyframeIntervalSec)
        assertEquals(48_000, settings.audioSampleRateHz)
    }

    @Test
    fun `out of range numeric encoder values are rejected`() {
        val cases = mapOf(
            "keyframeIntervalSec" to listOf("0", "5", "-1", "2.5"),
            "audioSampleRateHz" to listOf("22050", "96000", "44100.5"),
            "audioChannels" to listOf("0", "3", "1.5")
        )

        cases.forEach { (key, values) ->
            values.forEach { value ->
                val error = assertThrows("$key=$value", IllegalArgumentException::class.java) {
                    parse(key to value)
                }
                assertEquals("Stream quality field $key is not a supported encoder setting", error.message)
            }
        }
    }

    @Test
    fun `wrong typed encoder values are rejected`() {
        assertAllRejected(
            mapOf(
                "keyframeIntervalSec" to listOf("\"2\"", "true", "null"),
                "videoProfile" to listOf("5", "null", "true"),
                "bitrateMode" to listOf("1", "null"),
                "audioSampleRateHz" to listOf("\"48000\""),
                "audioChannels" to listOf("\"2\"", "false")
            )
        )
    }

    @Test
    fun `string encoder values require exact lowercase match`() {
        assertAllRejected(
            mapOf(
                "videoProfile" to listOf("\"High\"", "\"HIGH\"", "\" high\"", "\"\"", "\"constrained-baseline\""),
                "bitrateMode" to listOf("\"CBR\"", "\"abr\"", "\"vbr \"")
            )
        )
    }

    @Test
    fun `one invalid encoder key rejects the whole profile`() {
        assertThrows(IllegalArgumentException::class.java) {
            parse(
                "keyframeIntervalSec" to "4",
                "videoProfile" to "\"high\"",
                "bitrateMode" to "\"vbr\"",
                "audioSampleRateHz" to "48000",
                "audioChannels" to "9"
            )
        }
    }

    @Test
    fun `encoder settings survive the full profile parse path`() {
        val profile = parse(
            "keyframeIntervalSec" to "4",
            "videoProfile" to "\"high\"",
            "bitrateMode" to "\"vbr\"",
            "audioSampleRateHz" to "48000",
            "audioChannels" to "1"
        )

        assertEquals(
            AndroidEncoderSettings(4, AndroidVideoProfile.HIGH, AndroidBitrateMode.VBR, 48_000, 1),
            profile.encoderSettings
        )
        assertEquals(1_280, profile.width)
        assertEquals(720, profile.height)
        assertEquals(30, profile.fps)
        assertEquals(4_500_000, profile.videoBitrate)
        assertEquals(160_000, profile.audioBitrate)
    }

    private fun assertAllRejected(cases: Map<String, List<String>>) {
        cases.forEach { (key, values) ->
            values.forEach { value ->
                assertThrows("$key=$value", IllegalArgumentException::class.java) {
                    parse(key to value)
                }
            }
        }
    }

    /** Values are raw JSON literals so that `2.0`, `null` and quoted strings reach the parser unchanged. */
    private fun parse(vararg extra: Pair<String, String>): LiveCasterProfile {
        val fields = listOf(
            "width" to "1280",
            "height" to "720",
            "fps" to "30",
            "videoBitrateKbps" to "4500",
            "audioBitrateKbps" to "160"
        ) + extra
        val quality = fields.joinToString(",") { (key, value) -> "\"$key\":$value" }
        return LiveCasterSession.parseProfileForInspection("{\"quality\":{$quality}}")
    }
}
