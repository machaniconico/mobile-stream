package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidPublisherReconnectGateTest {
    @Test
    fun scheduledAttemptCoalescesDuplicatesUntilItFinishes() {
        val gate = AndroidPublisherReconnectGate()

        assertTrue(gate.trySchedule())
        assertFalse(gate.trySchedule())
        assertNull(gate.tryBeginImmediate())
        assertEquals(AndroidPublisherReconnectPhase.SCHEDULED, gate.snapshot().phase)

        val attempt = gate.tryBeginScheduled()
        assertNotNull(attempt)
        assertNull(gate.tryBeginScheduled())
        assertNull(gate.tryBeginImmediate())
        assertFalse(gate.trySchedule())
        assertTrue(gate.snapshot().inFlight)
        assertEquals(attempt?.generation, gate.snapshot().activeAttemptGeneration)

        assertTrue(gate.finishInFlight())
        assertFalse(gate.finishInFlight())
        assertEquals(AndroidPublisherReconnectPhase.IDLE, gate.snapshot().phase)
    }

    @Test
    fun immediateAttemptBlocksScheduledRecoveryUntilItFinishes() {
        val gate = AndroidPublisherReconnectGate()

        assertNotNull(gate.tryBeginImmediate())
        assertFalse(gate.trySchedule())
        assertNull(gate.tryBeginImmediate())

        assertTrue(gate.finishInFlight())
        assertTrue(gate.trySchedule())
        assertTrue(gate.snapshot().scheduled)
    }

    @Test
    fun cancelReleasesScheduledAndInFlightOwnership() {
        val gate = AndroidPublisherReconnectGate()

        assertFalse(gate.cancel())
        assertTrue(gate.trySchedule())
        assertTrue(gate.cancel())
        assertNotNull(gate.tryBeginImmediate())
        assertTrue(gate.cancel())
        assertEquals(AndroidPublisherReconnectPhase.IDLE, gate.snapshot().phase)
    }

    @Test
    fun failureCompletionCannotCancelAStillScheduledAttempt() {
        val gate = AndroidPublisherReconnectGate()

        assertTrue(gate.trySchedule())
        assertFalse(gate.finishInFlight())
        assertTrue(gate.snapshot().scheduled)
    }

    @Test
    fun staleTimeoutTokenCannotFinishANewerAttempt() {
        val gate = AndroidPublisherReconnectGate()
        val first = checkNotNull(gate.tryBeginImmediate())
        assertTrue(gate.finishInFlight(first))

        val second = checkNotNull(gate.tryBeginImmediate())
        assertFalse(gate.finishInFlight(first))
        assertTrue(gate.snapshot().inFlight)
        assertEquals(second.generation, gate.snapshot().activeAttemptGeneration)
        assertTrue(gate.finishInFlight(second))
    }

    @Test
    fun scheduledAttemptCanWaitForNetworkWithoutStartingTransport() {
        val gate = AndroidPublisherReconnectGate()

        assertTrue(gate.trySchedule())
        assertTrue(gate.waitForNetwork())
        assertTrue(gate.snapshot().waitingForNetwork)
        assertNull(gate.tryBeginScheduled())
        assertFalse(gate.trySchedule())

        assertTrue(gate.tryScheduleAfterNetworkRecovery())
        assertTrue(gate.snapshot().scheduled)
        assertNotNull(gate.tryBeginScheduled())
    }

    @Test
    fun inFlightAttemptKeepsOwnershipWhileNetworkIsUnavailable() {
        val gate = AndroidPublisherReconnectGate()
        val attempt = checkNotNull(gate.tryBeginImmediate())

        assertFalse(gate.waitForNetwork())
        assertTrue(gate.snapshot().inFlight)
        assertEquals(attempt.generation, gate.snapshot().activeAttemptGeneration)
        assertFalse(gate.tryScheduleAfterNetworkRecovery())
        assertTrue(gate.finishInFlight(attempt))
    }
}
