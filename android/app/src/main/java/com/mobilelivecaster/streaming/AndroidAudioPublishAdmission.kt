package com.mobilelivecaster.streaming

import java.util.ArrayDeque

internal data class AndroidAudioPublishAdmission(
    val presentationTimeUs: Long,
    val durationUs: Long,
    val playbackCaptureRequired: Boolean,
    val playbackCaptureGeneration: Long
) {
    val endPresentationTimeUs: Long
        get() = if (presentationTimeUs > Long.MAX_VALUE - durationUs) {
            Long.MAX_VALUE
        } else {
            presentationTimeUs + durationUs
        }
}

internal enum class AndroidAudioOutputCoverage {
    COMPLETE,
    NO_INPUT,
    AWAITING_TAIL,
    GAP,
    CAPTURE_CHANGED,
    INVALID_DURATION
}

internal class AndroidAudioPublishAdmissionTracker(
    private val maximumPendingInputs: Int = 512
) {
    private val pendingInputs = ArrayDeque<AndroidAudioPublishAdmission>()

    init {
        require(maximumPendingInputs > 0) { "Maximum pending audio inputs must be positive" }
    }

    @Synchronized
    fun recordQueuedInput(
        presentationTimeUs: Long,
        durationUs: Long,
        playbackCaptureRequired: Boolean,
        playbackCaptureGeneration: Long
    ) {
        if (durationUs <= 0L) return
        while (pendingInputs.size >= maximumPendingInputs) {
            pendingInputs.removeFirst()
        }
        pendingInputs.addLast(
            AndroidAudioPublishAdmission(
                presentationTimeUs = presentationTimeUs,
                durationUs = durationUs,
                playbackCaptureRequired = playbackCaptureRequired,
                playbackCaptureGeneration = playbackCaptureGeneration.coerceAtLeast(0L)
            )
        )
    }

    @Synchronized
    fun admissionForOutput(
        presentationTimeUs: Long,
        durationUs: Long
    ): AndroidAudioPublishAdmission? {
        if (durationUs <= 0L) return null
        while (
            pendingInputs.isNotEmpty() &&
            pendingInputs.first().endPresentationTimeUs <= presentationTimeUs
        ) {
            pendingInputs.removeFirst()
        }
        return scanOutputCoverage(
            presentationTimeUs,
            durationUs,
            complete = { required, generation ->
                AndroidAudioPublishAdmission(presentationTimeUs, durationUs, required, generation)
            },
            incomplete = { null }
        )
    }

    // Unlike sending an output, inspecting one must not retire earlier input spans.
    @Synchronized
    fun inspectOutputCoverage(presentationTimeUs: Long, durationUs: Long): AndroidAudioOutputCoverage {
        if (durationUs <= 0L) return AndroidAudioOutputCoverage.INVALID_DURATION
        return scanOutputCoverage(
            presentationTimeUs,
            durationUs,
            complete = { _, _ -> AndroidAudioOutputCoverage.COMPLETE },
            incomplete = { it }
        )
    }

    private inline fun <T> scanOutputCoverage(
        presentationTimeUs: Long,
        durationUs: Long,
        complete: (required: Boolean, generation: Long) -> T,
        incomplete: (AndroidAudioOutputCoverage) -> T
    ): T {
        val outputEndUs = if (presentationTimeUs > Long.MAX_VALUE - durationUs) {
            Long.MAX_VALUE
        } else {
            presentationTimeUs + durationUs
        }
        var coveredUntilUs = presentationTimeUs
        var required: Boolean? = null
        var generation = 0L
        for (candidate in pendingInputs) {
            if (candidate.endPresentationTimeUs <= coveredUntilUs) continue
            if (candidate.presentationTimeUs > coveredUntilUs) return incomplete(AndroidAudioOutputCoverage.GAP)
            if (required == null) {
                required = candidate.playbackCaptureRequired
                generation = candidate.playbackCaptureGeneration
            } else if (
                required != candidate.playbackCaptureRequired ||
                generation != candidate.playbackCaptureGeneration
            ) {
                return incomplete(AndroidAudioOutputCoverage.CAPTURE_CHANGED)
            }
            coveredUntilUs = maxOf(coveredUntilUs, candidate.endPresentationTimeUs)
            if (coveredUntilUs >= outputEndUs) {
                return complete(checkNotNull(required), generation)
            }
        }
        return incomplete(if (required == null) AndroidAudioOutputCoverage.NO_INPUT else AndroidAudioOutputCoverage.AWAITING_TAIL)
    }

    @Synchronized
    fun clear() {
        pendingInputs.clear()
    }
}

internal object AndroidAudioPublishAdmissionPolicy {
    fun allowsSend(
        admission: AndroidAudioPublishAdmission?,
        playbackCaptureCurrentlyRequired: Boolean,
        currentPlaybackCaptureGeneration: Long
    ): Boolean {
        if (admission == null) return false
        if (!admission.playbackCaptureRequired && !playbackCaptureCurrentlyRequired) return true
        return admission.playbackCaptureRequired &&
            playbackCaptureCurrentlyRequired &&
            admission.playbackCaptureGeneration > 0L &&
            admission.playbackCaptureGeneration == currentPlaybackCaptureGeneration
    }
}
