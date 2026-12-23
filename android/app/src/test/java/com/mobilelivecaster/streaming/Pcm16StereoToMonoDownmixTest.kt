package com.mobilelivecaster.streaming

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

class Pcm16StereoToMonoDownmixTest {
    @Test
    fun `averages left and right per frame`() {
        assertDownmix(
            listOf(1_000 to 3_000, -2_000 to -4_000, 32_767 to 32_767, -32_768 to -32_768),
            listOf(2_000, -3_000, 32_767, -32_768)
        )
    }

    @Test
    fun `truncates toward zero`() {
        assertDownmix(listOf(1 to 2, -1 to -2, -1 to 0, 32_767 to -32_768), listOf(1, -1, 0, 0))
    }

    @Test
    fun `halves the byte length and drops partial frames`() {
        val input = ByteArray(10) { it.toByte() }

        listOf(10 to 4, 7 to 2, 0 to 0, -4 to 0, 99 to 4).forEach { (valid, expected) ->
            assertEquals("valid=$valid", expected, Pcm16AudioMixer.downmixStereoToMono(input, valid).size)
        }
    }

    @Test
    fun `does not modify the input buffer`() {
        val input = ByteArray(16) { (it * 17 - 90).toByte() }
        val original = input.copyOf()

        Pcm16AudioMixer.downmixStereoToMono(input, input.size)

        assertArrayEquals(original, input)
    }

    @Test
    fun `identical channels pass through unchanged`() {
        val values = listOf(0, 1, -1, 1_234, -12_345, 32_767, -32_768)

        assertDownmix(values.map { it to it }, values)
    }

    private fun assertDownmix(frames: List<Pair<Int, Int>>, expected: List<Int>) {
        val input = littleEndian(frames.flatMap { listOf(it.first, it.second) })

        assertArrayEquals(littleEndian(expected), Pcm16AudioMixer.downmixStereoToMono(input, input.size))
    }

    private fun littleEndian(samples: List<Int>): ByteArray {
        val bytes = ByteArray(samples.size * 2)
        samples.forEachIndexed { index, sample ->
            bytes[index * 2] = (sample and 0xFF).toByte()
            bytes[index * 2 + 1] = ((sample shr 8) and 0xFF).toByte()
        }
        return bytes
    }
}
