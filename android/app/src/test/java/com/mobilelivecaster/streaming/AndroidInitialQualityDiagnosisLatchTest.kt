package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidInitialQualityDiagnosisLatchTest {
    @Test
    fun `AL-01 unclaimed latch with a successful commit is claimed`() {
        var commits = 0

        val claimed = AndroidInitialQualityDiagnosisLatch.claim(
            isClaimed = { false },
            commitClaim = {
                commits += 1
                true
            }
        )

        assertTrue(claimed)
        assertEquals(1, commits)
    }

    @Test
    fun `AL-01 already claimed latch is refused without another commit`() {
        var commits = 0

        val claimed = AndroidInitialQualityDiagnosisLatch.claim(
            isClaimed = { true },
            commitClaim = {
                commits += 1
                true
            }
        )

        assertFalse(claimed)
        assertEquals(0, commits)
    }

    @Test
    fun `AL-01 failed commit is refused`() {
        assertFalse(
            AndroidInitialQualityDiagnosisLatch.claim(
                isClaimed = { false },
                commitClaim = { false }
            )
        )
    }

    @Test
    fun `AL-01 exceptions are refused`() {
        assertFalse(
            AndroidInitialQualityDiagnosisLatch.claim(
                isClaimed = { throw IllegalStateException("read failed") },
                commitClaim = { true }
            )
        )
        assertFalse(
            AndroidInitialQualityDiagnosisLatch.claim(
                isClaimed = { false },
                commitClaim = { throw IllegalStateException("write failed") }
            )
        )
    }
}
