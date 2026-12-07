package com.mobilelivecaster.streaming

import java.util.concurrent.atomic.AtomicBoolean

internal data class AndroidPlaybackPublisherAdmission(
    val captureRequired: Boolean,
    val deliveryGeneration: Long
)

internal class AndroidPlaybackPublisherAdmissionDeferredException(message: String) :
    IllegalStateException(message)

internal object AndroidPublisherAudioReliabilityPolicy {
    private const val DIRECT_PUBLISHER_MODE = "mediacodec"

    fun requiresPlaybackCapture(profile: LiveCasterProfile): Boolean =
        profile.broadcastMixer.appAudio.effectiveVolume() > 0f

    fun publisherCompatibilityFailure(profile: LiveCasterProfile): String? {
        if (!requiresPlaybackCapture(profile) || profile.androidPublisherMode == DIRECT_PUBLISHER_MODE) {
            return null
        }
        return "Captured app/game audio is enabled, but the Android RootEncoder compatibility publisher " +
            "cannot send it. Select direct MediaCodec or mute App audio before starting."
    }

    fun playbackCaptureAvailabilityFailure(
        profile: LiveCasterProfile,
        captureStatus: String?,
        captureError: String = ""
    ): String? {
        if (!requiresPlaybackCapture(profile)) return null
        val normalizedStatus = captureStatus?.trim()?.lowercase().orEmpty()
        if (normalizedStatus.isNotEmpty() && normalizedStatus != "failed" && normalizedStatus != "unsupported") {
            return null
        }
        val detail = safeDetail(captureError)
        return buildString {
            append("Captured app/game audio is enabled, but Android playback capture is ")
            append(
                when (normalizedStatus) {
                    "unsupported" -> "not supported"
                    "failed" -> "unavailable after recovery"
                    else -> "unavailable"
                }
            )
            append(". Mute App audio or restart with direct MediaCodec on Android 10 or newer")
            if (detail.isNotEmpty()) append(" (").append(detail).append(")")
            append('.')
        }.take(160)
    }

    fun isPublisherAdmissionReady(
        profile: LiveCasterProfile,
        captureStatus: String?,
        deliveryGeneration: Long
    ): Boolean = publisherAdmission(profile, captureStatus, deliveryGeneration) != null

    fun publisherAdmission(
        profile: LiveCasterProfile,
        captureStatus: String?,
        deliveryGeneration: Long
    ): AndroidPlaybackPublisherAdmission? {
        if (!requiresPlaybackCapture(profile)) {
            return AndroidPlaybackPublisherAdmission(captureRequired = false, deliveryGeneration = 0L)
        }
        if (captureStatus?.trim()?.lowercase() != "capturing" || deliveryGeneration <= 0L) {
            return null
        }
        return AndroidPlaybackPublisherAdmission(
            captureRequired = true,
            deliveryGeneration = deliveryGeneration
        )
    }

    fun isPublisherAdmissionCurrent(
        profile: LiveCasterProfile,
        admission: AndroidPlaybackPublisherAdmission,
        currentDeliveryGeneration: Long
    ): Boolean {
        val captureRequired = requiresPlaybackCapture(profile)
        if (captureRequired != admission.captureRequired) return false
        return !captureRequired ||
            (admission.deliveryGeneration > 0L && admission.deliveryGeneration == currentDeliveryGeneration)
    }

    fun terminalPlaybackCaptureFailure(profile: LiveCasterProfile, captureError: String): String? {
        if (!requiresPlaybackCapture(profile)) return null
        val detail = safeDetail(captureError).ifBlank { "playback capture recovery was exhausted" }
        return "Captured app/game audio stopped and could not recover: $detail. The stream was stopped to prevent silent program audio."
            .take(160)
    }

    private fun safeDetail(value: String): String = value
        .replace(Regex("[\\u0000-\\u001f\\u007f-\\u009f]+"), " ")
        .trim()
        .take(96)
}

internal class AndroidPlaybackTerminalFailureNotifier {
    private val reported = AtomicBoolean(false)

    fun reset() {
        reported.set(false)
    }

    fun notify(message: String, callback: (String) -> Unit): Boolean {
        if (!reported.compareAndSet(false, true)) return false
        callback(message.trim().ifBlank { "Playback audio capture recovery was exhausted" }.take(160))
        return true
    }
}
