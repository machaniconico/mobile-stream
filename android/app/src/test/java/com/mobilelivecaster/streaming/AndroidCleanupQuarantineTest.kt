package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidCleanupQuarantineTest {
    @Test
    fun cleanupOwnerRemainsReachableUntilConfirmedRelease() {
        val quarantine = AndroidCleanupQuarantine<Any>()
        val owner = Any()
        quarantine.retain(owner)
        quarantine.retain(owner)

        assertEquals(1, quarantine.size())
        assertTrue(quarantine.contains(owner))

        quarantine.complete(owner, released = false)

        assertEquals(1, quarantine.size())
        assertTrue(quarantine.contains(owner))

        quarantine.complete(owner, released = true)

        assertEquals(0, quarantine.size())
        assertFalse(quarantine.contains(owner))
    }

    @Test
    fun equalButDistinctOwnersAreTrackedByIdentity() {
        data class Owner(val id: String)
        val quarantine = AndroidCleanupQuarantine<Owner>()
        val first = Owner("same")
        val second = Owner("same")
        quarantine.retain(first)
        quarantine.retain(second)

        quarantine.release(first)

        assertFalse(quarantine.contains(first))
        assertTrue(quarantine.contains(second))
        assertEquals(1, quarantine.size())
    }
}
