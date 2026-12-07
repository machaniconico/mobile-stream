package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MicEffectsProfileContractTest {
    @Test
    fun `missing dsp controls use neutral defaults`() {
        val effects = LiveCasterSession.parseProfileForInspection(profileJson()).micEffects

        assertFalse(effects.compressorAdvancedEnabled)
        assertEquals(-12f, effects.compressorThresholdDb, 0f)
        assertEquals(4f, effects.compressorRatio, 0f)
        assertEquals(6f, effects.compressorKneeDb, 0f)
        assertEquals(8f, effects.compressorAttackMs, 0f)
        assertEquals(120f, effects.compressorReleaseMs, 0f)
        assertEquals(0f, effects.compressorMakeupGainDb, 0f)
        assertEquals(0f, effects.eqLowDb, 0f)
        assertEquals(0f, effects.eqMidDb, 0f)
        assertEquals(0f, effects.eqHighDb, 0f)
        assertEquals(0f, effects.voicePitchSemitones, 0f)
        assertEquals(0f, effects.reverbMix, 0f)
        assertFalse(effects.duckingEnabled)
        assertEquals(-32f, effects.duckingThresholdDb, 0f)
        assertEquals(12f, effects.duckingAttenuationDb, 0f)
        assertEquals(20f, effects.duckingAttackMs, 0f)
        assertEquals(180f, effects.duckingHoldMs, 0f)
        assertEquals(350f, effects.duckingReleaseMs, 0f)
    }

    @Test
    fun `dsp controls preserve boundaries and clamp outside values`() {
        val effects = LiveCasterSession.parseProfileForInspection(
            profileJson(
                """
                {
                  "compressorAdvancedEnabled": true,
                  "compressorThresholdDb": -99,
                  "compressorRatio": 99,
                  "compressorKneeDb": 99,
                  "compressorAttackMs": 0,
                  "compressorReleaseMs": 9999,
                  "compressorMakeupGainDb": 99,
                  "eqLowDb": -12,
                  "eqMidDb": 12,
                  "eqHighDb": 99,
                  "voicePitchSemitones": -99,
                  "reverbMix": 0.75,
                  "duckingEnabled": true,
                  "duckingThresholdDb": -99,
                  "duckingAttenuationDb": 99,
                  "duckingAttackMs": 0,
                  "duckingHoldMs": 9999,
                  "duckingReleaseMs": 0
                }
                """.trimIndent()
            )
        ).micEffects

        assertTrue(effects.compressorAdvancedEnabled)
        assertEquals(-40f, effects.compressorThresholdDb, 0f)
        assertEquals(20f, effects.compressorRatio, 0f)
        assertEquals(12f, effects.compressorKneeDb, 0f)
        assertEquals(1f, effects.compressorAttackMs, 0f)
        assertEquals(1_000f, effects.compressorReleaseMs, 0f)
        assertEquals(12f, effects.compressorMakeupGainDb, 0f)
        assertEquals(-12f, effects.eqLowDb, 0f)
        assertEquals(12f, effects.eqMidDb, 0f)
        assertEquals(12f, effects.eqHighDb, 0f)
        assertEquals(-12f, effects.voicePitchSemitones, 0f)
        assertEquals(0.5f, effects.reverbMix, 0f)
        assertTrue(effects.duckingEnabled)
        assertEquals(-60f, effects.duckingThresholdDb, 0f)
        assertEquals(24f, effects.duckingAttenuationDb, 0f)
        assertEquals(5f, effects.duckingAttackMs, 0f)
        assertEquals(1_000f, effects.duckingHoldMs, 0f)
        assertEquals(50f, effects.duckingReleaseMs, 0f)
    }

    @Test
    fun `non finite dsp controls fall back to neutral values`() {
        val effects = LiveCasterSession.parseProfileForInspection(
            profileJson(
                """
                {
                  "compressorAdvancedEnabled": false,
                  "compressorThresholdDb": "NaN",
                  "compressorRatio": "Infinity",
                  "compressorKneeDb": "-Infinity",
                  "compressorAttackMs": "NaN",
                  "compressorReleaseMs": "Infinity",
                  "compressorMakeupGainDb": "NaN",
                  "eqLowDb": "NaN",
                  "eqMidDb": "Infinity",
                  "eqHighDb": "-Infinity",
                  "voicePitchSemitones": "NaN",
                  "reverbMix": "Infinity",
                  "duckingThresholdDb": "NaN",
                  "duckingAttenuationDb": "Infinity",
                  "duckingAttackMs": "-Infinity",
                  "duckingHoldMs": "NaN",
                  "duckingReleaseMs": "Infinity"
                }
                """.trimIndent()
            )
        ).micEffects

        assertFalse(effects.compressorAdvancedEnabled)
        assertEquals(-12f, effects.compressorThresholdDb, 0f)
        assertEquals(4f, effects.compressorRatio, 0f)
        assertEquals(6f, effects.compressorKneeDb, 0f)
        assertEquals(8f, effects.compressorAttackMs, 0f)
        assertEquals(120f, effects.compressorReleaseMs, 0f)
        assertEquals(0f, effects.compressorMakeupGainDb, 0f)
        assertEquals(0f, effects.eqLowDb, 0f)
        assertEquals(0f, effects.eqMidDb, 0f)
        assertEquals(0f, effects.eqHighDb, 0f)
        assertEquals(0f, effects.voicePitchSemitones, 0f)
        assertEquals(0f, effects.reverbMix, 0f)
        assertEquals(-32f, effects.duckingThresholdDb, 0f)
        assertEquals(12f, effects.duckingAttenuationDb, 0f)
        assertEquals(20f, effects.duckingAttackMs, 0f)
        assertEquals(180f, effects.duckingHoldMs, 0f)
        assertEquals(350f, effects.duckingReleaseMs, 0f)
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
