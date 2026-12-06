package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Test

class AndroidMediaPublishTimestampNormalizerTest {
    @Test
    fun `maps unrelated encoder epochs onto one observed publish timeline`() {
        val normalizer = AndroidMediaPublishTimestampNormalizer()
        normalizer.startGeneration()

        assertEquals(0L, normalizer.normalizeVideo(9_000_000L, observedAtUs = 1_000_000L))
        assertEquals(10_000L, normalizer.normalizeAudio(0L, observedAtUs = 1_010_000L))
        assertEquals(33_333L, normalizer.normalizeVideo(9_033_333L, observedAtUs = 1_033_333L))
        assertEquals(30_000L, normalizer.normalizeAudio(20_000L, observedAtUs = 1_030_000L))
    }

    @Test
    fun `starts a fresh common epoch after reconnect while encoders keep running`() {
        val normalizer = AndroidMediaPublishTimestampNormalizer()
        normalizer.startGeneration()
        normalizer.normalizeVideo(9_000_000L, observedAtUs = 1_000_000L)
        normalizer.normalizeAudio(0L, observedAtUs = 1_010_000L)

        normalizer.startGeneration()

        assertEquals(0L, normalizer.normalizeAudio(4_000_000L, observedAtUs = 8_000_000L))
        assertEquals(12_000L, normalizer.normalizeVideo(13_000_000L, observedAtUs = 8_012_000L))
        assertEquals(20_000L, normalizer.normalizeAudio(4_020_000L, observedAtUs = 8_020_000L))
        assertEquals(45_333L, normalizer.normalizeVideo(13_033_333L, observedAtUs = 8_045_333L))
    }

    @Test
    fun `delaying only later AAC preserves timestamps across reconnect`() {
        val normalizer = AndroidMediaPublishTimestampNormalizer()
        for ((epoch, hold) in listOf(1_000_000L to 30_000L, 8_000_000L to 50_000L)) {
            normalizer.startGeneration()
            assertEquals(0L, normalizer.normalizeVideo(9_000_000L, epoch))
            assertEquals(10_000L, normalizer.normalizeAudio(4_000_000L, epoch + 10_000L))
            assertEquals(33_333L, normalizer.normalizeVideo(9_033_333L, epoch + 33_333L))
            assertEquals(33_220L, normalizer.normalizeAudio(4_023_220L, epoch + 33_220L + hold))
        }
    }

    @Test
    fun `delaying the initial AAC changes the media anchor in a fresh generation`() {
        val normalizer = AndroidMediaPublishTimestampNormalizer()
        for (hold in listOf(30_000L, 50_000L)) {
            normalizer.startGeneration()
            assertEquals(0L, normalizer.normalizeAudio(4_000_000L, 1_000_000L))
            assertEquals(10_000L, normalizer.normalizeVideo(9_000_000L, 1_010_000L))

            normalizer.startGeneration()
            assertEquals(0L, normalizer.normalizeVideo(13_000_000L, 8_010_000L))
            assertEquals(hold - 10_000L, normalizer.normalizeAudio(8_000_000L, 8_000_000L + hold))
            assertEquals(hold + 13_220L, normalizer.normalizeAudio(8_023_220L, 8_060_000L + hold))
        }
    }

    @Test
    fun `clamps invalid and regressing source timestamps without wire regression`() {
        val normalizer = AndroidMediaPublishTimestampNormalizer()
        normalizer.startGeneration()

        assertEquals(0L, normalizer.normalizeVideo(-5L, observedAtUs = 500L))
        assertEquals(30_000L, normalizer.normalizeVideo(30_000L, observedAtUs = 530L))
        assertEquals(30_000L, normalizer.normalizeVideo(20_000L, observedAtUs = 540L))
        assertEquals(5_000L, normalizer.normalizeAudio(10_000L, observedAtUs = 5_500L))
        assertEquals(5_000L, normalizer.normalizeAudio(9_000L, observedAtUs = 5_600L))
    }

    @Test
    fun `video timeline offset survives independent encoder epoch normalization`() {
        val normalizer = AndroidMediaPublishTimestampNormalizer()
        normalizer.startGeneration()

        assertEquals(
            32_000L,
            normalizer.normalizeVideo(
                sourceTimestampUs = 9_000_000L,
                observedAtUs = 1_000_000L,
                timelineOffsetUs = 32_000L
            )
        )
        assertEquals(0L, normalizer.normalizeAudio(0L, observedAtUs = 1_000_000L))
        assertEquals(
            65_333L,
            normalizer.normalizeVideo(
                sourceTimestampUs = 9_033_333L,
                observedAtUs = 1_033_333L,
                timelineOffsetUs = 32_000L
            )
        )
        assertEquals(20_000L, normalizer.normalizeAudio(20_000L, observedAtUs = 1_020_000L))
    }

    @Test
    fun `timeline offset saturates without timestamp overflow`() {
        val normalizer = AndroidMediaPublishTimestampNormalizer()
        normalizer.startGeneration()

        assertEquals(
            Long.MAX_VALUE,
            normalizer.normalizeVideo(
                sourceTimestampUs = Long.MAX_VALUE,
                observedAtUs = 0L,
                timelineOffsetUs = Long.MAX_VALUE
            )
        )
    }
}
