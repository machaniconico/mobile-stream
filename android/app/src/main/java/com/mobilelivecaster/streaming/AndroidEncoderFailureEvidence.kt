package com.mobilelivecaster.streaming

internal object AndroidEncoderFailureEvidence {
    fun withCheckedVideoFormat(
        profile: LiveCasterProfile,
        result: AndroidEncoderCompatibilityResult
    ): AndroidEncoderCompatibilityResult {
        if (result.status == "pass") return result

        val probe = result.probe
        return result.copy(
            probe = probe.copy(
                videoWidth = probe.videoWidth.takeIf { it > 0 } ?: profile.width,
                videoHeight = probe.videoHeight.takeIf { it > 0 } ?: profile.height,
                videoFps = probe.videoFps.takeIf { it > 0 } ?: profile.fps
            )
        )
    }
}
