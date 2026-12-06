package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class AndroidRtmpMediaQueuePolicyTest {
    @Test
    fun `sizes the queue from video and AAC frame rates`() {
        assertEquals(102, AndroidRtmpMediaQueuePolicy.capacityFor(videoFps = 24, audioSampleRate = 44_100))
        assertEquals(111, AndroidRtmpMediaQueuePolicy.capacityFor(videoFps = 30, audioSampleRate = 44_100))
        assertEquals(116, AndroidRtmpMediaQueuePolicy.capacityFor(videoFps = 30, audioSampleRate = 48_000))
        assertEquals(161, AndroidRtmpMediaQueuePolicy.capacityFor(videoFps = 60, audioSampleRate = 48_000))
    }

    @Test
    fun `clamps queue duration to production memory bounds`() {
        assertEquals(96, AndroidRtmpMediaQueuePolicy.capacityFor(videoFps = 1, audioSampleRate = 8_000))
        assertEquals(180, AndroidRtmpMediaQueuePolicy.capacityFor(videoFps = 240, audioSampleRate = 192_000))
        assertEquals(50f, AndroidRtmpMediaQueuePolicy.CONGESTION_PERCENT)
    }

    @Test
    fun `rejects invalid media rates`() {
        assertThrows(IllegalArgumentException::class.java) {
            AndroidRtmpMediaQueuePolicy.capacityFor(videoFps = 0, audioSampleRate = 48_000)
        }
        assertThrows(IllegalArgumentException::class.java) {
            AndroidRtmpMediaQueuePolicy.capacityFor(videoFps = 30, audioSampleRate = 0)
        }
    }
}
