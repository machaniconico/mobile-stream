package com.mobilelivecaster.streaming

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class Pcm16AudioMixerTest {
    @Test
    fun `upmix duplicates every mono sample without changing order`() {
        val mono = pcm(1_000, -2_000, 3_000)

        val stereo = Pcm16AudioMixer.upmixMonoToStereo(mono, mono.size)

        assertArrayEquals(pcm(1_000, 1_000, -2_000, -2_000, 3_000, 3_000), stereo)
    }

    @Test
    fun `captured mono upmix reports the stereo valid prefix`() {
        val mono = pcm(1_000, 2_000, 3_000, 4_000)

        val halfCaptured = Pcm16AudioMixer.upmixCapturedMonoToStereo(mono, mono.size / 2)
        val oddCaptured = Pcm16AudioMixer.upmixCapturedMonoToStereo(mono, 3)

        assertArrayEquals(
            pcm(1_000, 1_000, 2_000, 2_000, 3_000, 3_000, 4_000, 4_000),
            halfCaptured.pcm
        )
        assertEquals(8, halfCaptured.validByteCount)
        assertEquals(4, oddCaptured.validByteCount)
    }

    @Test
    fun `mix preserves quiet sources and reports output levels`() {
        val result = Pcm16AudioMixer.mix(
            pcm(4_000, -4_000, 2_000, -2_000),
            pcm(3_000, -3_000, -1_000, 1_000)
        )

        assertArrayEquals(pcm(7_000, -7_000, 1_000, -1_000), result.pcm)
        assertEquals(4L, result.levels.sampleCount)
        assertEquals(0L, result.levels.clippedSampleCount)
        assertTrue(result.levels.rmsLevel > 0f)
        assertTrue(result.levels.peakLevel > 0f)
    }

    @Test
    fun `mix soft limits overload and counts potential clipping`() {
        val result = Pcm16AudioMixer.mix(
            pcm(30_000, -30_000),
            pcm(30_000, -30_000)
        )
        val samples = samples(result.pcm)

        assertEquals(2L, result.levels.clippedSampleCount)
        assertTrue(samples[0] in 28_000..NativeAudioSoftLimiter.PCM16_CEILING_SAMPLE)
        assertTrue(samples[1] in -NativeAudioSoftLimiter.PCM16_CEILING_SAMPLE..-28_000)
        assertTrue(result.levels.peakLevel < 0.9f)
    }

    @Test
    fun `mix counts exact full scale as potential clipping`() {
        val result = Pcm16AudioMixer.mix(
            pcm(16_384, -16_384),
            pcm(16_384, -16_384)
        )

        assertEquals(2L, result.levels.clippedSampleCount)
        assertTrue(samples(result.pcm).all { kotlin.math.abs(it) <= NativeAudioSoftLimiter.PCM16_CEILING_SAMPLE })
    }

    private fun pcm(vararg samples: Int): ByteArray = ByteArray(samples.size * 2).also { output ->
        samples.forEachIndexed { index, sample ->
            val value = sample.toShort().toInt()
            output[index * 2] = (value and 0xff).toByte()
            output[index * 2 + 1] = ((value shr 8) and 0xff).toByte()
        }
    }

    private fun samples(buffer: ByteArray): List<Int> = buffer.indices
        .step(2)
        .map { index ->
            ((buffer[index + 1].toInt() shl 8) or (buffer[index].toInt() and 0xff)).toShort().toInt()
        }
}
