package com.mobilelivecaster.streaming

import com.mobilelivecaster.BuildConfig
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * PR B boundary (JVM). The native module exposes exactly one voice pitch constant to JS.
 *
 * Contract the implementation must provide (SPEC section 3.4): `internal object VoicePitchNativeConstants` in this
 * package with `const val SIGNALSMITH_ENABLED_KEY = "voicePitchSignalsmithEnabled"` and
 * `fun values(enabled: Boolean = BuildConfig.VOICE_PITCH_SIGNALSMITH_ENABLED): Map<String, Any>`.
 *
 * `BuildConfig` is compared by mirror, never against a fixed value, so the test also passes when the build runs with
 * `-PliveCasterVoicePitchSignalsmithEnabled=true`.
 */
class VoicePitchNativeConstantsTest {
    private val filesDir = File("/data/user/0/com.mobilelivecaster/files")

    @Test
    fun `constants expose exactly the signalsmith flag key`() {
        val values = VoicePitchNativeConstants.values()
        assertEquals(setOf("voicePitchSignalsmithEnabled"), values.keys)
        assertEquals("voicePitchSignalsmithEnabled", VoicePitchNativeConstants.SIGNALSMITH_ENABLED_KEY)
        assertTrue(values["voicePitchSignalsmithEnabled"] is Boolean)

        assertEquals(setOf("voicePitchSignalsmithEnabled"), VoicePitchNativeConstants.values(enabled = true).keys)
        assertEquals(setOf("voicePitchSignalsmithEnabled"), VoicePitchNativeConstants.values(enabled = false).keys)
    }

    @Test
    fun `flag constant mirrors the build config`() {
        assertEquals(
            BuildConfig.VOICE_PITCH_SIGNALSMITH_ENABLED,
            VoicePitchNativeConstants.values()[VoicePitchNativeConstants.SIGNALSMITH_ENABLED_KEY]
        )
        assertEquals(true, VoicePitchNativeConstants.values(true)[VoicePitchNativeConstants.SIGNALSMITH_ENABLED_KEY])
        assertEquals(false, VoicePitchNativeConstants.values(false)[VoicePitchNativeConstants.SIGNALSMITH_ENABLED_KEY])
        assertEquals(true, VoicePitchNativeConstants.values(enabled = true)["voicePitchSignalsmithEnabled"])
        assertEquals(false, VoicePitchNativeConstants.values(enabled = false)["voicePitchSignalsmithEnabled"])
    }

    @Test
    fun `voice pitch constants never collide with layered rig constants`() {
        val voicePitch = VoicePitchNativeConstants.values()
        val layeredRig = LayeredRigNativeConstants.values(filesDir)

        assertTrue(voicePitch.keys.intersect(layeredRig.keys).isEmpty())
        assertEquals(1, voicePitch.size)
        assertEquals(2, layeredRig.size)

        val merged = layeredRig + voicePitch
        assertEquals(3, merged.size)
        assertEquals(
            setOf("layeredRigEnabled", "layeredRigPackagesRoot", "voicePitchSignalsmithEnabled"),
            merged.keys
        )
    }
}
