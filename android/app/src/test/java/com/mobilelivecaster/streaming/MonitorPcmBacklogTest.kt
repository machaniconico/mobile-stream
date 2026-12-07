package com.mobilelivecaster.streaming

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

class MonitorPcmBacklogTest {
    @Test
    fun `partial write remains queued ahead of newer audio`() {
        val backlog = MonitorPcmBacklog(capacityBytes = 16, frameSizeBytes = 4)
        val scratch = ByteArray(16)

        assertEquals(0, backlog.enqueue(bytes(0, 12)))
        assertEquals(12, backlog.peek(scratch))
        assertArrayEquals(bytes(0, 12), scratch.copyOf(12))

        assertEquals(4, backlog.discard(4))
        assertEquals(0, backlog.enqueue(bytes(12, 16)))
        assertEquals(12, backlog.peek(scratch))
        assertArrayEquals(bytes(4, 16), scratch.copyOf(12))
    }

    @Test
    fun `overflow drops oldest complete frames and retains live audio`() {
        val backlog = MonitorPcmBacklog(capacityBytes = 12, frameSizeBytes = 4)
        val scratch = ByteArray(12)

        backlog.enqueue(bytes(0, 12))
        val droppedBytes = backlog.enqueue(bytes(12, 20))

        assertEquals(8, droppedBytes)
        assertEquals(12, backlog.sizeBytes())
        assertEquals(12, backlog.peek(scratch))
        assertArrayEquals(bytes(8, 20), scratch)
    }

    @Test
    fun `oversized input replaces stale backlog with newest complete frames`() {
        val backlog = MonitorPcmBacklog(capacityBytes = 12, frameSizeBytes = 4)
        val scratch = ByteArray(12)

        backlog.enqueue(bytes(0, 8))
        val droppedBytes = backlog.enqueue(bytes(8, 28))

        assertEquals(16, droppedBytes)
        assertEquals(12, backlog.peek(scratch))
        assertArrayEquals(bytes(16, 28), scratch)
    }

    @Test
    fun `misaligned input and discard never split a PCM frame`() {
        val backlog = MonitorPcmBacklog(capacityBytes = 12, frameSizeBytes = 4)
        val scratch = ByteArray(12)

        backlog.enqueue(bytes(0, 10))
        assertEquals(8, backlog.sizeBytes())
        assertEquals(4, backlog.discard(7))
        assertEquals(4, backlog.peek(scratch))
        assertArrayEquals(bytes(4, 8), scratch.copyOf(4))
    }

    @Test
    fun `explicit source length ignores reusable scratch tail bytes`() {
        val backlog = MonitorPcmBacklog(capacityBytes = 12, frameSizeBytes = 4)
        val scratch = bytes(0, 12)
        val output = ByteArray(12)

        assertEquals(0, backlog.enqueue(scratch, length = 8))

        assertEquals(8, backlog.peek(output))
        assertArrayEquals(bytes(0, 8), output.copyOf(8))
    }

    @Test
    fun `clear reports abandoned bytes and resets wraparound state`() {
        val backlog = MonitorPcmBacklog(capacityBytes = 12, frameSizeBytes = 4)
        val scratch = ByteArray(12)

        backlog.enqueue(bytes(0, 12))
        backlog.discard(8)
        backlog.enqueue(bytes(12, 20))
        assertEquals(12, backlog.clear())
        assertEquals(0, backlog.sizeBytes())

        backlog.enqueue(bytes(20, 28))
        assertEquals(8, backlog.peek(scratch))
        assertArrayEquals(bytes(20, 28), scratch.copyOf(8))
    }

    private fun bytes(start: Int, endExclusive: Int): ByteArray =
        ByteArray(endExclusive - start) { offset -> (start + offset).toByte() }
}
