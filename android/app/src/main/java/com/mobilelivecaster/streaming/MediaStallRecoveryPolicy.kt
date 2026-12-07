package com.mobilelivecaster.streaming

import android.os.SystemClock

internal enum class MediaStallRecoveryAction {
    NONE,
    RECONNECT,
    FAIL
}

internal data class MediaStallRecoveryDecision(
    val action: MediaStallRecoveryAction,
    val attempt: Int,
    val maxAttempts: Int,
    val message: String
)

internal class MediaStallRecoveryPolicy(
    private val recoveryThresholdMs: Long = 10_000L,
    private val healthyResetMs: Long = 30_000L,
    private val maxReconnectAttempts: Int = 3,
    private val elapsedRealtimeMs: () -> Long = SystemClock::elapsedRealtime
) {
    private var reconnectAttempts = 0
    private var recoveryIssuedForCurrentStall = false
    private var healthySinceMs: Long? = null

    init {
        require(recoveryThresholdMs >= 1_000L) { "Media stall recovery threshold must be at least one second" }
        require(healthyResetMs >= recoveryThresholdMs) { "Healthy reset window must cover the recovery threshold" }
        require(maxReconnectAttempts >= 1) { "Media stall recovery requires at least one reconnect attempt" }
    }

    @Synchronized
    fun reset() {
        reconnectAttempts = 0
        recoveryIssuedForCurrentStall = false
        healthySinceMs = null
    }

    @Synchronized
    fun evaluate(
        continuity: NativeRuntimeContinuity,
        active: Boolean
    ): MediaStallRecoveryDecision {
        val nowMs = elapsedRealtimeMs()
        if (!active) {
            recoveryIssuedForCurrentStall = false
            healthySinceMs = null
            return none()
        }

        val stalledOutput: Pair<String, Long>? = when {
            continuity.videoStalled && continuity.audioStalled ->
                "video/audio" to maxOf(continuity.videoStallDurationMs, continuity.audioStallDurationMs)
            continuity.videoStalled -> "video" to continuity.videoStallDurationMs
            continuity.audioStalled -> "audio" to continuity.audioStallDurationMs
            else -> null
        }
        if (stalledOutput == null) {
            recoveryIssuedForCurrentStall = false
            if (continuity.status == "healthy") {
                val healthyStartedAt = healthySinceMs ?: nowMs.also { healthySinceMs = it }
                if (reconnectAttempts > 0 && nowMs - healthyStartedAt >= healthyResetMs) {
                    reconnectAttempts = 0
                    healthySinceMs = nowMs
                }
            } else {
                healthySinceMs = null
            }
            return none()
        }

        healthySinceMs = null
        val (outputLabel, stallDurationMs) = stalledOutput
        if (stallDurationMs < recoveryThresholdMs || recoveryIssuedForCurrentStall) {
            return none()
        }

        recoveryIssuedForCurrentStall = true
        if (reconnectAttempts >= maxReconnectAttempts) {
            return MediaStallRecoveryDecision(
                action = MediaStallRecoveryAction.FAIL,
                attempt = reconnectAttempts,
                maxAttempts = maxReconnectAttempts,
                message = "Published $outputLabel output stalled again after $maxReconnectAttempts native recovery attempts"
            )
        }

        reconnectAttempts += 1
        val stalledSeconds = stallDurationMs / 1_000L
        return MediaStallRecoveryDecision(
            action = MediaStallRecoveryAction.RECONNECT,
            attempt = reconnectAttempts,
            maxAttempts = maxReconnectAttempts,
            message = "Published $outputLabel output has not advanced for ${stalledSeconds}s; native reconnect $reconnectAttempts/$maxReconnectAttempts"
        )
    }

    private fun none() = MediaStallRecoveryDecision(
        action = MediaStallRecoveryAction.NONE,
        attempt = reconnectAttempts,
        maxAttempts = maxReconnectAttempts,
        message = ""
    )
}
