package com.mobilelivecaster.streaming

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

class PcmByteRingBufferTest {
    @Test
    fun `ring preserves stereo frame order across wraparound`() {
        val ring = PcmByteRingBuffer(capacityBytes = 16, frameSizeBytes = 4)
        val firstRead = ByteArray(8)
        val secondRead = ByteArray(12)

        assertEquals(0, ring.write(bytes(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11), 12))
        assertEquals(8, ring.read(firstRead, firstRead.size))
        assertArrayEquals(bytes(0, 1, 2, 3, 4, 5, 6, 7), firstRead)
        assertEquals(0, ring.write(bytes(12, 13, 14, 15, 16, 17, 18, 19), 8))
        assertEquals(12, ring.read(secondRead, secondRead.size))
        assertArrayEquals(bytes(8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19), secondRead)
    }

    @Test
    fun `ring drops oldest complete frames on overflow`() {
        val ring = PcmByteRingBuffer(capacityBytes = 12, frameSizeBytes = 4)
        val output = ByteArray(12)

        ring.write(bytes(0, 1, 2, 3, 4, 5, 6, 7), 8)
        assertEquals(4, ring.write(bytes(8, 9, 10, 11, 12, 13, 14, 15), 8))
        assertEquals(12, ring.read(output, output.size))
        assertArrayEquals(bytes(4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15), output)
    }

    @Test
    fun `trim bounds read ahead to a complete frame budget`() {
        val ring = PcmByteRingBuffer(capacityBytes = 20, frameSizeBytes = 4)
        val output = ByteArray(8)
        ring.write(bytes(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15), 16)

        assertEquals(8, ring.trimTo(8))
        assertEquals(8, ring.read(output, output.size))
        assertArrayEquals(bytes(8, 9, 10, 11, 12, 13, 14, 15), output)
    }

    @Test
    fun `partial reads replace stale destination audio with frame-aligned silence`() {
        val ring = PcmByteRingBuffer(capacityBytes = 16, frameSizeBytes = 4)
        val output = ByteArray(12) { 99 }
        ring.write(bytes(0, 1, 2, 3, 4, 5, 6, 7), 8)

        assertEquals(8, ring.readZeroPadded(output, output.size))

        assertArrayEquals(bytes(0, 1, 2, 3, 4, 5, 6, 7, 0, 0, 0, 0), output)
    }

    @Test
    fun `capture resumes with only new frames after consecutive empty reads`() {
        val ring = PcmByteRingBuffer(capacityBytes = 16, frameSizeBytes = 4)
        val output = ByteArray(8) { 99 }

        repeat(3) {
            assertEquals(0, ring.readZeroPadded(output, output.size))
            assertArrayEquals(ByteArray(output.size), output)
            output.fill(99)
        }

        ring.write(bytes(20, 21, 22, 23), 4)
        assertEquals(4, ring.readZeroPadded(output, output.size))
        assertArrayEquals(bytes(20, 21, 22, 23, 0, 0, 0, 0), output)
    }

    @Test
    fun `clear reports every buffered frame discarded at a discontinuity`() {
        val ring = PcmByteRingBuffer(capacityBytes = 16, frameSizeBytes = 4)
        ring.write(bytes(0, 1, 2, 3, 4, 5, 6, 7), 8)

        assertEquals(8, ring.clearAndGetDiscardedBytes())
        assertEquals(0, ring.clearAndGetDiscardedBytes())
        assertEquals(0, ring.sizeBytes())
    }

    private fun bytes(vararg values: Int): ByteArray = ByteArray(values.size) { index -> values[index].toByte() }
}
