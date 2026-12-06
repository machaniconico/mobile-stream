package com.mobilelivecaster.streaming

internal enum class AndroidPublisherReconnectPhase {
    IDLE,
    WAITING_FOR_NETWORK,
    SCHEDULED,
    IN_FLIGHT
}

internal data class AndroidPublisherReconnectAttemptToken(val generation: Long)

internal data class AndroidPublisherReconnectSnapshot(
    val phase: AndroidPublisherReconnectPhase,
    val activeAttemptGeneration: Long?
) {
    val waitingForNetwork: Boolean = phase == AndroidPublisherReconnectPhase.WAITING_FOR_NETWORK
    val scheduled: Boolean = phase == AndroidPublisherReconnectPhase.SCHEDULED
    val inFlight: Boolean = phase == AndroidPublisherReconnectPhase.IN_FLIGHT
}

internal class AndroidPublisherReconnectGate {
    private var phase = AndroidPublisherReconnectPhase.IDLE
    private var nextAttemptGeneration = 0L
    private var activeAttemptToken: AndroidPublisherReconnectAttemptToken? = null

    @Synchronized
    fun trySchedule(): Boolean = transition(
        expected = AndroidPublisherReconnectPhase.IDLE,
        next = AndroidPublisherReconnectPhase.SCHEDULED
    )

    @Synchronized
    fun waitForNetwork(): Boolean {
        if (
            phase == AndroidPublisherReconnectPhase.WAITING_FOR_NETWORK ||
            phase == AndroidPublisherReconnectPhase.IN_FLIGHT
        ) {
            return false
        }
        phase = AndroidPublisherReconnectPhase.WAITING_FOR_NETWORK
        activeAttemptToken = null
        return true
    }

    @Synchronized
    fun tryScheduleAfterNetworkRecovery(): Boolean = transition(
        expected = AndroidPublisherReconnectPhase.WAITING_FOR_NETWORK,
        next = AndroidPublisherReconnectPhase.SCHEDULED
    )

    @Synchronized
    fun tryBeginImmediate(): AndroidPublisherReconnectAttemptToken? =
        beginAttempt(AndroidPublisherReconnectPhase.IDLE)

    @Synchronized
    fun tryBeginScheduled(): AndroidPublisherReconnectAttemptToken? =
        beginAttempt(AndroidPublisherReconnectPhase.SCHEDULED)

    @Synchronized
    fun finishInFlight(): Boolean = finishInFlightLocked(activeAttemptToken)

    @Synchronized
    fun finishInFlight(token: AndroidPublisherReconnectAttemptToken): Boolean =
        finishInFlightLocked(token)

    @Synchronized
    fun cancel(): Boolean {
        if (phase == AndroidPublisherReconnectPhase.IDLE) {
            return false
        }
        phase = AndroidPublisherReconnectPhase.IDLE
        activeAttemptToken = null
        return true
    }

    @Synchronized
    fun snapshot(): AndroidPublisherReconnectSnapshot = AndroidPublisherReconnectSnapshot(
        phase = phase,
        activeAttemptGeneration = activeAttemptToken?.generation
    )

    private fun beginAttempt(
        expected: AndroidPublisherReconnectPhase
    ): AndroidPublisherReconnectAttemptToken? {
        if (phase != expected) {
            return null
        }
        nextAttemptGeneration = if (nextAttemptGeneration == Long.MAX_VALUE) {
            1L
        } else {
            nextAttemptGeneration + 1L
        }
        return AndroidPublisherReconnectAttemptToken(nextAttemptGeneration).also { token ->
            phase = AndroidPublisherReconnectPhase.IN_FLIGHT
            activeAttemptToken = token
        }
    }

    private fun finishInFlightLocked(token: AndroidPublisherReconnectAttemptToken?): Boolean {
        if (
            phase != AndroidPublisherReconnectPhase.IN_FLIGHT ||
            token == null ||
            activeAttemptToken != token
        ) {
            return false
        }
        phase = AndroidPublisherReconnectPhase.IDLE
        activeAttemptToken = null
        return true
    }

    private fun transition(
        expected: AndroidPublisherReconnectPhase,
        next: AndroidPublisherReconnectPhase
    ): Boolean {
        if (phase != expected) {
            return false
        }
        phase = next
        activeAttemptToken = null
        return true
    }
}
