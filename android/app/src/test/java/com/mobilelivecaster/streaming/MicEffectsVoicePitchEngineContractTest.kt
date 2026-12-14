package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * R3 acceptance tests for the `voicePitchEngine` profile contract
 * (SPEC section 6.4, P1-P3). Written before the implementation; do not edit
 * after the criteria are locked.
 */
class MicEffectsVoicePitchEngineContractTest {
    // P1
    @Test
    fun `missing voice pitch engine defaults to legacy`() {
        assertEquals("legacy", MicEffectsProfile().voicePitchEngine)

        val withoutKey = LiveCasterSession.parseProfileForInspection(
            profileJson("""{"enabled": true, "voicePitchSemitones": 5}""")
        ).micEffects
        assertEquals("legacy", withoutKey.voicePitchEngine)

        val withoutMicEffects = LiveCasterSession.parseProfileForInspection(profileJson()).micEffects
        assertEquals("legacy", withoutMicEffects.voicePitchEngine)
    }

    // P2
    @Test
    fun `only the exact signalsmith token opts in`() {
        val effects = LiveCasterSession.parseProfileForInspection(
            profileJson("""{"enabled": true, "voicePitchSemitones": 5, "voicePitchEngine": "signalsmith"}""")
        ).micEffects

        assertEquals("signalsmith", effects.voicePitchEngine)
        assertEquals(true, effects.enabled)
        assertEquals(5f, effects.voicePitchSemitones, 0f)

        val explicitLegacy = LiveCasterSession.parseProfileForInspection(
            profileJson("""{"voicePitchEngine": "legacy"}""")
        ).micEffects
        assertEquals("legacy", explicitLegacy.voicePitchEngine)
    }

    // P3
    @Test
    fun `unknown wrong-case and non-string engine values fail closed to legacy`() {
        val rawValues = listOf(
            "\"Signalsmith\"",
            "\" signalsmith\"",
            "\"signalsmith \"",
            "\"SIGNALSMITH\"",
            "\"\"",
            "\"stretch\"",
            "1",
            "true",
            "null",
            "{}"
        )
        for (raw in rawValues) {
            val effects = LiveCasterSession.parseProfileForInspection(
                profileJson("""{"enabled": true, "voicePitchEngine": $raw}""")
            ).micEffects
            assertEquals("voicePitchEngine=$raw must fail closed", "legacy", effects.voicePitchEngine)
        }
    }

    private fun profileJson(micEffectsJson: String? = null): String {
        val quality =
            """
            "quality": {
              "width": 1280,
              "height": 720,
              "fps": 30,
              "videoBitrateKbps": 4500,
              "audioBitrateKbps": 160
            }
            """.trimIndent()
        return if (micEffectsJson == null) {
            "{$quality}"
        } else {
            """{$quality,"micEffects":$micEffectsJson}"""
        }
    }
}
