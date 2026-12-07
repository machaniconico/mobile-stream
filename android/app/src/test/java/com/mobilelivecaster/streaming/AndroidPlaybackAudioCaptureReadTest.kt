package com.mobilelivecaster.streaming

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

class AndroidPlaybackAudioCaptureReadTest {
    @Test
    fun boundsReaderExceptionTelemetry() {
        val message = "capture read failed " + "x".repeat(200)

        val result = safePlaybackAudioCaptureMessage(SecurityException(message))

        assertEquals(160, result.length)
        assertEquals(message.take(160), result)
    }

    @Test
    fun deliveryResultRetainsCurrentGenerationAcrossOrdinaryUnderruns() {
        val result = AndroidPlaybackAudioDeliveryResult()

        result.update(bytesRead = 0, captureGeneration = 42L)

        assertEquals(0, result.bytesRead)
        assertEquals(42L, result.captureGeneration)
    }

    @Test
    fun `frame accumulator carries a short read suffix into the next read`() {
        val accumulator = PcmFrameByteAccumulator(frameSizeBytes = 4)
        val output = ByteArray(8)

        assertEquals(0, accumulator.append(bytes(0, 3), 3, 7L, output))
        assertEquals(3, accumulator.pendingByteCount())
        assertEquals(4, accumulator.append(bytes(3, 4), 1, 7L, output))

        assertArrayEquals(bytes(0, 4), output.copyOf(4))
        assertEquals(0, accumulator.pendingByteCount())
    }

    @Test
    fun `frame accumulator reconstructs every possible split within a stereo frame`() {
        for (split in 1 until 4) {
            val accumulator = PcmFrameByteAccumulator(frameSizeBytes = 4)
            val output = ByteArray(12)

            assertEquals(0, accumulator.append(bytes(0, split), split, 8L, output))
            assertEquals(8, accumulator.append(bytes(split, 8), 8 - split, 8L, output))
            assertArrayEquals(bytes(0, 8), output.copyOf(8))
            assertEquals(0, accumulator.pendingByteCount())
        }
    }

    @Test
    fun `frame accumulator preserves byte order across repeated split reads`() {
        val accumulator = PcmFrameByteAccumulator(frameSizeBytes = 4)
        val output = ByteArray(12)

        assertEquals(0, accumulator.append(bytes(0, 1), 1, 9L, output))
        assertEquals(4, accumulator.append(bytes(1, 6), 5, 9L, output))
        assertArrayEquals(bytes(0, 4), output.copyOf(4))
        assertEquals(2, accumulator.pendingByteCount())

        assertEquals(4, accumulator.append(bytes(6, 8), 2, 9L, output))
        assertArrayEquals(bytes(4, 8), output.copyOf(4))
        assertEquals(0, accumulator.pendingByteCount())
    }

    @Test
    fun `frame accumulator retains a suffix across a zero-byte poll`() {
        val accumulator = PcmFrameByteAccumulator(frameSizeBytes = 4)
        val output = ByteArray(8)

        assertEquals(0, accumulator.append(bytes(0, 2), 2, 11L, output))
        assertEquals(0, accumulator.append(ByteArray(0), 0, 11L, output))
        assertEquals(2, accumulator.pendingByteCount())
        assertEquals(4, accumulator.append(bytes(2, 4), 2, 11L, output))
        assertArrayEquals(bytes(0, 4), output.copyOf(4))
    }

    @Test
    fun `frame accumulator never joins bytes from different capture generations`() {
        val accumulator = PcmFrameByteAccumulator(frameSizeBytes = 4)
        val output = ByteArray(8)

        assertEquals(0, accumulator.append(bytes(0, 3), 3, 13L, output))
        assertEquals(4, accumulator.append(bytes(10, 14), 4, 14L, output))

        assertArrayEquals(bytes(10, 14), output.copyOf(4))
        assertEquals(0, accumulator.pendingByteCount())
    }

    @Test
    fun `frame accumulator reset reports and clears an incomplete frame`() {
        val accumulator = PcmFrameByteAccumulator(frameSizeBytes = 4)
        val output = ByteArray(8)

        accumulator.append(bytes(0, 2), 2, 15L, output)

        assertEquals(2, accumulator.reset())
        assertEquals(0, accumulator.pendingByteCount())
        assertEquals(0, accumulator.append(bytes(2, 4), 2, 15L, output))
    }

    @Test
    fun `incomplete carry survives ring overflow while complete-frame accounting stays exact`() {
        val accumulator = PcmFrameByteAccumulator(frameSizeBytes = 4)
        val ring = PcmByteRingBuffer(capacityBytes = 12, frameSizeBytes = 4)
        val assembled = ByteArray(24)
        val output = ByteArray(12)
        var capturedFrames = 0
        var droppedFrames = 0

        assertEquals(0, accumulator.append(bytes(0, 2), 2, 16L, assembled))
        val firstLength = accumulator.append(bytes(2, 18), 16, 16L, assembled)
        capturedFrames += firstLength / 4
        droppedFrames += ring.write(assembled, firstLength) / 4
        assertEquals(2, accumulator.pendingByteCount())

        val secondLength = accumulator.append(bytes(18, 20), 2, 16L, assembled)
        capturedFrames += secondLength / 4
        droppedFrames += ring.write(assembled, secondLength) / 4

        assertEquals(5, capturedFrames)
        assertEquals(2, droppedFrames)
        assertEquals(12, ring.read(output, output.size))
        assertArrayEquals(bytes(8, 20), output)
    }

    private fun bytes(start: Int, endExclusive: Int): ByteArray =
        ByteArray(endExclusive - start) { offset -> (start + offset).toByte() }
}
