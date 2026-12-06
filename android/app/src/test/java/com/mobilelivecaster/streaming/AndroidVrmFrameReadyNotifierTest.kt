package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidVrmFrameReadyNotifierTest {
    @Test
    fun `isolates renderer state from callback failures`() {
        val notifier = AndroidVrmFrameReadyNotifier()
        var callbackCount = 0

        assertFalse(notifier.notifySafely())
        notifier.setListener {
            callbackCount += 1
            throw IllegalStateException("listener failed")
        }
        assertFalse(notifier.notifySafely())

        notifier.setListener { callbackCount += 1 }
        assertTrue(notifier.notifySafely())
        assertEquals(2, callbackCount)
    }
}
