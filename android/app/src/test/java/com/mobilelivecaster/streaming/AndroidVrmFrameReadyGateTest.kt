package com.mobilelivecaster.streaming

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidVrmFrameReadyGateTest {
    @Test
    fun `coalesces a burst into one scheduled update`() {
        val gate = AndroidVrmFrameReadyGate()
        assertTrue(gate.signal())
        assertFalse(gate.signal())
        assertFalse(gate.signal())
        assertTrue(gate.beginRun())
        assertFalse(gate.finishRun())
        assertTrue(gate.signal())
    }

    @Test
    fun `requests one follow-up when a frame arrives during an update`() {
        val gate = AndroidVrmFrameReadyGate()
        assertTrue(gate.signal())
        assertTrue(gate.beginRun())
        assertFalse(gate.signal())
        assertTrue(gate.finishRun())
        assertTrue(gate.beginRun())
        assertFalse(gate.finishRun())
        assertFalse(gate.snapshot().scheduled)
    }

    @Test
    fun `cancel invalidates queued work and permits a fresh signal`() {
        val gate = AndroidVrmFrameReadyGate()
        assertTrue(gate.signal())
        gate.cancel()
        assertFalse(gate.beginRun())
        assertFalse(gate.snapshot().dirty)
        assertTrue(gate.signal())
    }
}
