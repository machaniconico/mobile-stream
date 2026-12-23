package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidAudioPipelineFormatTest {
    @Test
    fun `default pipeline matches the legacy constants`() {
        val format = AndroidAudioPipelineFormat.from(AndroidEncoderSettings.DEFAULT)

        assertEquals(44_100, format.sampleRate)
        assertEquals(2, format.processingChannelCount)
        assertEquals(2, format.outputChannelCount)
        assertTrue(format.publisherStereo)
        assertEquals(1_764, format.micChunkBytes)
        assertEquals(3_528, format.processingChunkBytes)
        assertEquals(3_528, format.outputChunkBytes)
        assertEquals(4, format.outputFrameSizeBytes)
        assertEquals(23_220L, format.aacFrameDurationUs)
    }

    @Test
    fun `forty eight kilohertz scales every buffer`() {
        val format = format(sampleRate = 48_000, channels = 2)

        assertEquals(1_920, format.micChunkBytes)
        assertEquals(3_840, format.processingChunkBytes)
        assertEquals(3_840, format.outputChunkBytes)
        assertEquals(21_334L, format.aacFrameDurationUs)
    }

    @Test
    fun `mono output keeps stereo processing`() {
        val format = format(sampleRate = 44_100, channels = 1)

        assertEquals(2, format.processingChannelCount)
        assertEquals(3_528, format.processingChunkBytes)
        assertEquals(1, format.outputChannelCount)
        assertEquals(1_764, format.outputChunkBytes)
        assertEquals(2, format.outputFrameSizeBytes)
        assertFalse(format.publisherStereo)
    }

    @Test
    fun `forty eight kilohertz mono`() {
        val format = format(sampleRate = 48_000, channels = 1)

        assertEquals(1_920, format.outputChunkBytes)
        assertEquals(2, format.outputFrameSizeBytes)
        assertEquals(1_920, format.micChunkBytes)
        assertEquals(3_840, format.processingChunkBytes)
    }

    private fun format(sampleRate: Int, channels: Int) = AndroidAudioPipelineFormat.from(
        AndroidEncoderSettings(audioSampleRateHz = sampleRate, audioChannels = channels)
    )
}
