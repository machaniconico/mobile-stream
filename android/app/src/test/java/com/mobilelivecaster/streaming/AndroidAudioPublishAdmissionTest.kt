package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidAudioPublishAdmissionTest {
    @Test
    fun `inspection separates empty input from a contiguous partial frame`() {
        val tracker = AndroidAudioPublishAdmissionTracker()
        assertEquals(AndroidAudioOutputCoverage.NO_INPUT, tracker.inspectOutputCoverage(0L, 23_220L))
        tracker.recordQueuedInput(0L, 20_000L, true, 3L)
        assertEquals(AndroidAudioOutputCoverage.AWAITING_TAIL, tracker.inspectOutputCoverage(0L, 23_220L))
        assertNull(tracker.admissionForOutput(0L, 23_220L))
        tracker.recordQueuedInput(20_000L, 20_000L, true, 3L)
        assertEquals(AndroidAudioOutputCoverage.COMPLETE, tracker.inspectOutputCoverage(0L, 23_220L))
        assertEquals(3L, tracker.admissionForOutput(0L, 23_220L)?.playbackCaptureGeneration)
    }

    @Test
    fun `inspection separates a dated hole from incompatible capture`() {
        val hole = AndroidAudioPublishAdmissionTracker()
        hole.recordQueuedInput(0L, 20_000L, true, 3L)
        hole.recordQueuedInput(20_001L, 20_000L, true, 3L)
        assertEquals(AndroidAudioOutputCoverage.GAP, hole.inspectOutputCoverage(0L, 23_220L))
        assertNull(hole.admissionForOutput(0L, 23_220L))

        for ((required, generation) in listOf(true to 4L, false to 3L)) {
            val mixed = AndroidAudioPublishAdmissionTracker()
            mixed.recordQueuedInput(0L, 20_000L, true, 3L)
            mixed.recordQueuedInput(20_000L, 20_000L, required, generation)
            assertEquals(AndroidAudioOutputCoverage.CAPTURE_CHANGED, mixed.inspectOutputCoverage(0L, 23_220L))
            assertNull(mixed.admissionForOutput(0L, 23_220L))
        }
    }

    @Test
    fun `inspection of a later output never prunes earlier admissions`() {
        val tracker = AndroidAudioPublishAdmissionTracker()
        tracker.recordQueuedInput(0L, 20_000L, true, 3L)
        tracker.recordQueuedInput(20_000L, 20_000L, true, 3L)
        assertEquals(AndroidAudioOutputCoverage.COMPLETE, tracker.inspectOutputCoverage(20_000L, 20_000L))
        assertEquals(AndroidAudioOutputCoverage.INVALID_DURATION, tracker.inspectOutputCoverage(40_000L, 0L))
        assertEquals(3L, tracker.admissionForOutput(0L, 20_000L)?.playbackCaptureGeneration)
    }

    @Test
    fun `tracker resolves one AAC frame across multiple PCM input intervals`() {
        val tracker = AndroidAudioPublishAdmissionTracker()
        tracker.recordQueuedInput(0L, 20_000L, playbackCaptureRequired = true, playbackCaptureGeneration = 3L)
        tracker.recordQueuedInput(20_000L, 20_000L, playbackCaptureRequired = true, playbackCaptureGeneration = 3L)

        val admission = tracker.admissionForOutput(0L, 23_220L)

        assertEquals(3L, admission?.playbackCaptureGeneration)
        assertEquals(23_220L, admission?.durationUs)
    }

    @Test
    fun `output spanning capture generations fails closed`() {
        val tracker = AndroidAudioPublishAdmissionTracker()
        tracker.recordQueuedInput(0L, 20_000L, playbackCaptureRequired = true, playbackCaptureGeneration = 3L)
        tracker.recordQueuedInput(20_000L, 20_000L, playbackCaptureRequired = true, playbackCaptureGeneration = 4L)

        assertNull(tracker.admissionForOutput(0L, 23_220L))
    }

    @Test
    fun `missing PCM coverage cannot borrow a future admission`() {
        val tracker = AndroidAudioPublishAdmissionTracker()
        tracker.recordQueuedInput(40_000L, 20_000L, playbackCaptureRequired = true, playbackCaptureGeneration = 4L)

        assertNull(tracker.admissionForOutput(20_000L, 23_220L))
        assertEquals(4L, tracker.admissionForOutput(40_000L, 20_000L)?.playbackCaptureGeneration)
    }

    @Test
    fun `bounded tracker fails closed for evicted inputs`() {
        val tracker = AndroidAudioPublishAdmissionTracker(maximumPendingInputs = 2)
        tracker.recordQueuedInput(20_000L, 20_000L, playbackCaptureRequired = true, playbackCaptureGeneration = 1L)
        tracker.recordQueuedInput(40_000L, 20_000L, playbackCaptureRequired = true, playbackCaptureGeneration = 1L)
        tracker.recordQueuedInput(60_000L, 20_000L, playbackCaptureRequired = true, playbackCaptureGeneration = 1L)

        assertNull(tracker.admissionForOutput(20_000L, 20_000L))
        assertEquals(1L, tracker.admissionForOutput(40_000L, 20_000L)?.playbackCaptureGeneration)
    }

    @Test
    fun `send policy requires the exact current generation whenever app audio is required`() {
        val captured = AndroidAudioPublishAdmission(
            presentationTimeUs = 20_000L,
            durationUs = 23_220L,
            playbackCaptureRequired = true,
            playbackCaptureGeneration = 5L
        )
        val micOnly = AndroidAudioPublishAdmission(
            presentationTimeUs = 40_000L,
            durationUs = 23_220L,
            playbackCaptureRequired = false,
            playbackCaptureGeneration = 0L
        )

        assertTrue(AndroidAudioPublishAdmissionPolicy.allowsSend(captured, true, 5L))
        assertFalse(AndroidAudioPublishAdmissionPolicy.allowsSend(captured, true, 6L))
        assertFalse(AndroidAudioPublishAdmissionPolicy.allowsSend(captured, true, 0L))
        assertFalse(AndroidAudioPublishAdmissionPolicy.allowsSend(micOnly, true, 5L))
        assertTrue(AndroidAudioPublishAdmissionPolicy.allowsSend(micOnly, false, 0L))
        assertFalse(AndroidAudioPublishAdmissionPolicy.allowsSend(null, false, 0L))
    }
}
