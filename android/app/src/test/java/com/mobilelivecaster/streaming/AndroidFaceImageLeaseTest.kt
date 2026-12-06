package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidFaceImageLeaseTest {
    @Test
    fun replacementModuleCannotAcquireUntilTheRetiredOwnerReleases() {
        val gate = AndroidFaceModuleGate()
        val old = Any()
        val replacement = Any()

        assertTrue(gate.acquire(old))
        assertTrue(gate.acquire(old))
        assertFalse(gate.acquire(replacement))
        gate.release(replacement)
        assertFalse(gate.acquire(replacement))

        gate.release(old)
        assertTrue(gate.acquire(replacement))
        gate.release(old)
        assertFalse(gate.acquire(old))
    }

    @Test
    fun replacementStopIsUnconfirmedWhileThePredecessorIsStillDraining() {
        val gate = AndroidFaceModuleGate()
        val old = Any()
        val replacement = Any()

        assertTrue(gate.canConfirmStop(replacement))
        assertTrue(gate.acquire(old))
        assertTrue(gate.canConfirmStop(old))
        assertFalse(gate.canConfirmStop(replacement))
        gate.release(replacement)
        assertFalse(gate.canConfirmStop(replacement))

        gate.release(old)
        assertTrue(gate.canConfirmStop(replacement))
    }

    @Test
    fun closedDeviceDoesNotInvalidateAnImageThatIsStillBeingAnalyzed() {
        val events = mutableListOf<String>()
        val lease = AndroidFaceImageLease { events += "release" }

        assertTrue(lease.begin())
        assertFalse(lease.begin())
        lease.retire()
        lease.releaseAfterDeviceClose()
        assertFalse(lease.begin())
        assertTrue(events.isEmpty())

        events += "image-closed"
        lease.finish()
        lease.releaseAfterDeviceClose()
        assertEquals(listOf("image-closed", "release"), events)
    }

    @Test
    fun earlyImageCompletionCannotReleaseResourcesBeforeTheDeviceCloses() {
        var releases = 0
        val lease = AndroidFaceImageLease { releases++ }

        assertTrue(lease.begin())
        lease.retire()
        lease.finish()
        assertEquals(0, releases)
        assertFalse(lease.begin())

        lease.releaseAfterDeviceClose()
        lease.releaseAfterDeviceClose()
        assertEquals(1, releases)
    }
}
