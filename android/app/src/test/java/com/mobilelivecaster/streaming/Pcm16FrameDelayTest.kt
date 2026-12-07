package com.mobilelivecaster.streaming

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test

class Pcm16FrameDelayTest {
    @Test
    fun `delays interleaved stereo without crossing channel order`() {
        val delay = Pcm16FrameDelay(maximumDelayFrames = 4, channelCount = 2)
        val first = pcm(1, 2, 3, 4)
        val second = pcm(5, 6, 7, 8)

        delay.processInPlace(first, requestedDelayFrames = 2)
        delay.processInPlace(second, requestedDelayFrames = 2)

        assertArrayEquals(pcm(0, 0, 0, 0), first)
        assertArrayEquals(pcm(1, 2, 3, 4), second)
    }

    @Test
    fun `zero delay is an exact bypass and resets stale history`() {
        val delay = Pcm16FrameDelay(maximumDelayFrames = 2, channelCount = 1)
        val priming = pcm(10, 20)
        delay.processInPlace(priming, requestedDelayFrames = 2)
        val bypass = pcm(30, 40)

        delay.processInPlace(bypass, requestedDelayFrames = 0)

        assertArrayEquals(pcm(30, 40), bypass)
        val restarted = pcm(50, 60)
        delay.processInPlace(restarted, requestedDelayFrames = 2)
        assertArrayEquals(pcm(0, 0), restarted)
    }

    @Test
    fun `valid frame metadata follows the same fifo delay as pcm`() {
        val delay = PcmFrameValidityDelay(maximumDelayFrames = 4)
        val first = booleanArrayOf(true, false)
        val second = booleanArrayOf(false, true)

        delay.processInPlace(first, requestedDelayFrames = 2)
        delay.processInPlace(second, requestedDelayFrames = 2)

        assertEquals(listOf(false, false), first.toList())
        assertEquals(listOf(true, false), second.toList())
    }

    @Test
    fun `valid frame metadata bypass reset discards stale history`() {
        val delay = PcmFrameValidityDelay(maximumDelayFrames = 2)
        val priming = booleanArrayOf(true, true)
        delay.processInPlace(priming, requestedDelayFrames = 2)
        val bypass = booleanArrayOf(false, true)

        delay.processInPlace(bypass, requestedDelayFrames = 0)

        assertEquals(listOf(false, true), bypass.toList())
        val restarted = booleanArrayOf(true, true)
        delay.processInPlace(restarted, requestedDelayFrames = 2)
        assertEquals(listOf(false, false), restarted.toList())
    }

    @Test
    fun `validity scratch reuses capacity and clears only the active frame range`() {
        val scratch = PcmFrameValidityScratch()
        val first = scratch.prepare(frameCount = 4, validPrefixFrameCount = 4)

        val second = scratch.prepare(frameCount = 2, validPrefixFrameCount = 1)

        assertSame(first, second)
        assertEquals(listOf(true, false), second.take(2))
        assertEquals(listOf(true, true), second.drop(2))
        val grown = scratch.prepare(frameCount = 6, validPrefixFrameCount = 5)
        assertEquals(6, grown.size)
        assertEquals(listOf(true, true, true, true, true, false), grown.toList())
    }

    @Test
    fun `validity delay advances only through the active scratch range`() {
        val delay = PcmFrameValidityDelay(maximumDelayFrames = 2)
        val first = booleanArrayOf(true, true, true, true)
        val second = booleanArrayOf(false, false, false, false)

        delay.processInPlace(first, requestedDelayFrames = 2, frameCount = 2)
        delay.processInPlace(second, requestedDelayFrames = 2, frameCount = 2)

        assertEquals(listOf(false, false, true, true), first.toList())
        assertEquals(listOf(true, true, false, false), second.toList())
    }

    private fun pcm(vararg samples: Int): ByteArray = ByteArray(samples.size * 2).also { output ->
        samples.forEachIndexed { index, sample ->
            val value = sample.toShort().toInt()
            output[index * 2] = (value and 0xff).toByte()
            output[index * 2 + 1] = ((value shr 8) and 0xff).toByte()
        }
    }
}
