package com.mobilelivecaster.streaming

import kotlin.math.abs
import kotlin.math.max

internal data class AndroidEncoderVideoOutputTarget(
    val width: Int,
    val height: Int,
    val nominalFrameRate: Int
)

internal data class AndroidEncoderVideoOutputObservation(
    val formatObserved: Boolean = false,
    val width: Int = 0,
    val height: Int = 0,
    val nominalFrameRate: Double = 0.0,
    val encodedOutputCount: Long = 0,
    val presentationTimestampsUs: List<Long> = emptyList()
) {
    companion object {
        internal const val MAX_RETAINED_PRESENTATION_TIMESTAMPS = 120
    }

    fun recordEncodedOutput(presentationTimeUs: Long): AndroidEncoderVideoOutputObservation = copy(
        encodedOutputCount = if (encodedOutputCount == Long.MAX_VALUE) Long.MAX_VALUE else encodedOutputCount + 1,
        presentationTimestampsUs = if (presentationTimeUs >= 0L) {
            presentationTimestampsUs
                .takeLast(MAX_RETAINED_PRESENTATION_TIMESTAMPS - 1) + presentationTimeUs
        } else {
            presentationTimestampsUs.takeLast(MAX_RETAINED_PRESENTATION_TIMESTAMPS)
        }
    )

    fun nominalFrameRateForProbe(requestedNominalFrameRate: Int): Int =
        requestedNominalFrameRate.takeIf {
            AndroidEncoderFrameRatePolicy.matches(it, nominalFrameRate)
        } ?: 0
}

internal object AndroidEncoderFrameRatePolicy {
    internal const val MIN_ABSOLUTE_TOLERANCE_FPS = 0.75
    internal const val RELATIVE_TOLERANCE_RATIO = 0.03

    fun matches(requestedFrameRate: Int, observedFrameRate: Double): Boolean {
        if (requestedFrameRate <= 0 || !observedFrameRate.isFinite() || observedFrameRate <= 0.0) {
            return false
        }
        val tolerance = max(
            MIN_ABSOLUTE_TOLERANCE_FPS,
            requestedFrameRate.toDouble() * RELATIVE_TOLERANCE_RATIO
        )
        return abs(observedFrameRate - requestedFrameRate.toDouble()) <= tolerance
    }
}

internal data class AndroidEncoderVideoOutputEvaluation(
    val passed: Boolean,
    val failureStage: String = "",
    val failureKind: String = "none",
    val message: String
)

internal object AndroidEncoderVideoOutputEvaluator {
    fun evaluate(
        target: AndroidEncoderVideoOutputTarget,
        observation: AndroidEncoderVideoOutputObservation
    ): AndroidEncoderVideoOutputEvaluation {
        if (target.width <= 0 || target.height <= 0 || target.nominalFrameRate <= 0) {
            return failure(
                stage = "video-output-target",
                failureKind = "internal-error",
                message = "Requested video output target is invalid."
            )
        }
        if (!observation.formatObserved) {
            return failure(
                stage = "video-output-format-unobserved",
                failureKind = "temporarily-unavailable",
                message = "Video encoder output format was not observed after output began."
            )
        }
        if (observation.width <= 0 || observation.height <= 0) {
            return failure(
                stage = "video-output-size-missing",
                failureKind = "temporarily-unavailable",
                message = "Video encoder output format did not report positive dimensions."
            )
        }
        if (observation.width != target.width || observation.height != target.height) {
            return failure(
                stage = "video-output-size-mismatch",
                failureKind = "unsupported",
                message = "Video encoder negotiated ${observation.width}x${observation.height}; " +
                    "expected ${target.width}x${target.height}."
            )
        }
        if (!observation.nominalFrameRate.isFinite() || observation.nominalFrameRate <= 0.0) {
            return failure(
                stage = "video-output-frame-rate-missing",
                failureKind = "temporarily-unavailable",
                message = "Video encoder output format did not report a positive nominal frame rate."
            )
        }
        if (!AndroidEncoderFrameRatePolicy.matches(target.nominalFrameRate, observation.nominalFrameRate)) {
            return failure(
                stage = "video-output-frame-rate-mismatch",
                failureKind = "unsupported",
                message = "Video encoder negotiated ${displayFrameRate(observation.nominalFrameRate)}fps; " +
                    "expected ${target.nominalFrameRate}fps."
            )
        }
        if (observation.encodedOutputCount <= 0L) {
            return failure(
                stage = "video-encoded-output-missing",
                failureKind = "temporarily-unavailable",
                message = "Video encoder produced no non-config encoded output."
            )
        }
        return AndroidEncoderVideoOutputEvaluation(
            passed = true,
            message = "Observed negotiated video format within frame-rate tolerance and non-config encoded output."
        )
    }

    private fun failure(
        stage: String,
        failureKind: String,
        message: String
    ) = AndroidEncoderVideoOutputEvaluation(
        passed = false,
        failureStage = stage,
        failureKind = failureKind,
        message = message
    )

    private fun displayFrameRate(frameRate: Double): String =
        if (frameRate % 1.0 == 0.0) frameRate.toInt().toString() else frameRate.toString()
}
