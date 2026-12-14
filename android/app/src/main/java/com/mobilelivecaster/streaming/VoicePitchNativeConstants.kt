package com.mobilelivecaster.streaming

import com.mobilelivecaster.BuildConfig

/**
 * Voice pitch constants exported to JS through `LiveCasterNativeModule.getConstants()`.
 * `voicePitchSignalsmithEnabled` mirrors the build-time flag `-PliveCasterVoicePitchSignalsmithEnabled=true`.
 */
internal object VoicePitchNativeConstants {
    const val SIGNALSMITH_ENABLED_KEY = "voicePitchSignalsmithEnabled"

    fun values(enabled: Boolean = BuildConfig.VOICE_PITCH_SIGNALSMITH_ENABLED): Map<String, Any> = mapOf(
        SIGNALSMITH_ENABLED_KEY to enabled
    )
}
