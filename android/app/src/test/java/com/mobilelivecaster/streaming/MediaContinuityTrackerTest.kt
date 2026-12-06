package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MediaContinuityTrackerTest {
    private class TestClock {
        var elapsedMs = 0L
        var wallMs = 1_780_000_000_000L

        fun advance(milliseconds: Long) {
            elapsedMs += milliseconds
            wallMs += milliseconds
        }
    }

    private fun tracker(clock: TestClock) = MediaContinuityTracker(
        stallThresholdMs = 5_000L,
        elapsedRealtimeMs = { clock.elapsedMs },
        wallClockMs = { clock.wallMs }
    )

    private fun MediaContinuityTracker.record(
        evidence: NativePublishGenerationSnapshot,
        active: Boolean
    ) = record(
        videoFrames = evidence.currentPublishVideoFrames,
        audioFrames = evidence.currentPublishAudioFrames,
        active = active,
        videoCounterEpoch = evidence.videoCounterEpoch,
        audioCounterEpoch = evidence.audioCounterEpoch
    )

    @Test
    fun detectsIndependentStallsAndRetainsRecoveryEvidence() {
        val clock = TestClock()
        val tracker = tracker(clock)
        tracker.reset()

        assertEquals("inactive", tracker.record(0L, 0L, active = false).status)
        assertEquals("warming-up", tracker.record(1L, 1L, active = true).status)

        clock.advance(5_000L)
        val bothStalled = tracker.record(1L, 1L, active = true)
        assertEquals("both-stalled", bothStalled.status)
        assertEquals(1L, bothStalled.videoStallCount)
        assertEquals(1L, bothStalled.audioStallCount)

        clock.advance(2_000L)
        val videoRecovered = tracker.record(2L, 1L, active = true)
        assertEquals("audio-stalled", videoRecovered.status)
        assertFalse(videoRecovered.videoStalled)
        assertTrue(videoRecovered.audioStalled)
        assertEquals(7_000L, videoRecovered.maxVideoStallDurationMs)
        assertEquals(7_000L, videoRecovered.maxAudioStallDurationMs)

        clock.advance(100L)
        val recovered = tracker.record(2L, 2L, active = true)
        assertEquals("healthy", recovered.status)
        assertEquals(1L, recovered.videoStallCount)
        assertEquals(1L, recovered.audioStallCount)
        assertEquals(7_000L, recovered.maxVideoStallDurationMs)
        assertEquals(7_100L, recovered.maxAudioStallDurationMs)
    }

    @Test
    fun reconnectAndCounterResetCreateANewBaselineWithoutFalseIncidents() {
        val clock = TestClock()
        val tracker = tracker(clock)
        tracker.reset()
        tracker.record(100L, 150L, active = true)

        clock.advance(12_000L)
        val reconnecting = tracker.record(100L, 150L, active = false)
        assertEquals("inactive", reconnecting.status)
        assertEquals(0L, reconnecting.videoStallCount)
        assertEquals(0L, reconnecting.audioStallCount)

        clock.advance(8_000L)
        val republished = tracker.record(1L, 1L, active = true)
        assertEquals("warming-up", republished.status)
        assertEquals(0L, republished.videoStallCount)
        assertEquals(0L, republished.audioStallCount)

        clock.advance(1_000L)
        val advancing = tracker.record(2L, 2L, active = true)
        assertEquals("healthy", advancing.status)
        assertEquals(0L, advancing.videoStallCount)
        assertEquals(0L, advancing.audioStallCount)
    }

    @Test
    fun detectsVideoOnlyStallWhileAudioContinues() {
        val clock = TestClock()
        val tracker = tracker(clock)
        tracker.reset()
        tracker.record(10L, 10L, active = true)

        repeat(5) { step ->
            clock.advance(1_000L)
            tracker.record(10L, 11L + step, active = true)
        }

        val videoStalled = tracker.record(10L, 16L, active = true)
        assertEquals("video-stalled", videoStalled.status)
        assertTrue(videoStalled.videoStalled)
        assertFalse(videoStalled.audioStalled)
        assertEquals(1L, videoStalled.videoStallCount)
        assertEquals(0L, videoStalled.audioStallCount)
    }

    @Test
    fun neverStartedAudioStallsAtBoundaryAndRetainsEvidenceAfterRecovery() {
        val clock = TestClock()
        val tracker = tracker(clock)
        tracker.reset()
        tracker.record(1L, 0L, active = true)

        clock.advance(4_999L)
        val warming = tracker.record(2L, 0L, active = true)
        assertEquals("warming-up", warming.status)
        assertFalse(warming.audioStalled)
        assertEquals(4_999L, warming.audioStallDurationMs)
        assertEquals(0L, warming.audioStallCount)

        clock.advance(1L)
        val stalled = tracker.record(3L, 0L, active = true)
        assertEquals("audio-stalled", stalled.status)
        assertTrue(stalled.audioStalled)
        assertEquals(1L, stalled.audioStallCount)
        assertEquals(5_000L, stalled.maxAudioStallDurationMs)

        clock.advance(2_000L)
        val stillStalled = tracker.record(4L, 0L, active = true)
        assertEquals(1L, stillStalled.audioStallCount)
        assertEquals(7_000L, stillStalled.maxAudioStallDurationMs)

        val recovered = tracker.record(5L, 1L, active = true)
        assertEquals("healthy", recovered.status)
        assertFalse(recovered.audioStalled)
        assertEquals(1L, recovered.audioStallCount)
        assertEquals(7_000L, recovered.maxAudioStallDurationMs)
    }

    @Test
    fun neverStartedVideoStallsWhileAudioAdvances() {
        val clock = TestClock()
        val tracker = tracker(clock)
        tracker.reset()
        tracker.record(0L, 1L, active = true)

        clock.advance(5_000L)
        val audioOnly = tracker.record(0L, 2L, active = true)

        assertEquals("video-stalled", audioOnly.status)
        assertTrue(audioOnly.videoStalled)
        assertFalse(audioOnly.audioStalled)
        assertEquals(1L, audioOnly.videoStallCount)
        assertEquals(0L, audioOnly.audioStallCount)
        assertEquals(5_000L, audioOnly.maxVideoStallDurationMs)
    }

    @Test
    fun bothNeverStartedTracksStallAtExactlyFiveSecondsWithoutRepeatedIncidents() {
        val clock = TestClock()
        val tracker = tracker(clock)
        tracker.reset()
        tracker.record(0L, 0L, active = true)

        clock.advance(4_999L)
        val warming = tracker.record(0L, 0L, active = true)
        assertEquals("warming-up", warming.status)
        assertEquals(0L, warming.videoStallCount)
        assertEquals(0L, warming.audioStallCount)

        clock.advance(1L)
        val stalled = tracker.record(0L, 0L, active = true)
        assertEquals("both-stalled", stalled.status)
        assertEquals(1L, stalled.videoStallCount)
        assertEquals(1L, stalled.audioStallCount)

        clock.advance(1_000L)
        val stillStalled = tracker.record(0L, 0L, active = true)
        assertEquals(1L, stillStalled.videoStallCount)
        assertEquals(1L, stillStalled.audioStallCount)
        assertEquals(6_000L, stillStalled.maxVideoStallDurationMs)
        assertEquals(6_000L, stillStalled.maxAudioStallDurationMs)
    }

    @Test
    fun lateFirstPositiveCounterRetainsUnsampledStartupTimeoutEvidence() {
        val clock = TestClock()
        val tracker = tracker(clock)
        tracker.reset()
        tracker.record(1L, 0L, active = true)

        clock.advance(4_999L)
        assertEquals("warming-up", tracker.record(2L, 0L, active = true).status)
        clock.advance(1_001L)
        val recovered = tracker.record(3L, 1L, active = true)

        assertEquals("healthy", recovered.status)
        assertFalse(recovered.audioStalled)
        assertEquals(0L, recovered.audioStallDurationMs)
        assertEquals(1L, recovered.audioStallCount)
        assertEquals(6_000L, recovered.maxAudioStallDurationMs)
    }

    @Test
    fun counterRollbackIsNotProgressUntilAnInactiveToActiveBaseline() {
        val clock = TestClock()
        val tracker = tracker(clock)
        tracker.reset()
        tracker.record(100L, 100L, active = true)

        clock.advance(4_999L)
        val rolledBack = tracker.record(0L, 0L, active = true)
        assertEquals(4_999L, rolledBack.videoStallDurationMs)
        assertEquals(4_999L, rolledBack.audioStallDurationMs)

        clock.advance(1L)
        val belowGenerationHighWater = tracker.record(1L, 1L, active = true)
        assertEquals("both-stalled", belowGenerationHighWater.status)
        assertEquals(1L, belowGenerationHighWater.videoStallCount)
        assertEquals(1L, belowGenerationHighWater.audioStallCount)

        assertEquals("inactive", tracker.record(1L, 1L, active = false).status)
        val republished = tracker.record(1L, 1L, active = true)
        assertEquals("warming-up", republished.status)
        assertEquals(1L, republished.videoStallCount)
        assertEquals(1L, republished.audioStallCount)

        clock.advance(1_000L)
        val advancing = tracker.record(2L, 2L, active = true)
        assertEquals("healthy", advancing.status)
        assertEquals(1L, advancing.videoStallCount)
        assertEquals(1L, advancing.audioStallCount)
    }

    @Test
    fun activePublisherRebaseClearsOnlyChangedChannelAndRetainsStallEvidence() {
        val clock = TestClock()
        val continuityTracker = tracker(clock)
        val publishTracker = NativePublishGenerationTracker()
        continuityTracker.reset()

        val baseline = publishTracker.startGeneration(sentVideoFrames = 0L, sentAudioFrames = 0L)
        assertEquals("warming-up", continuityTracker.record(baseline, active = true).status)

        clock.advance(1_000L)
        val flowing = publishTracker.snapshot(sentVideoFrames = 10L, sentAudioFrames = 10L)
        assertEquals("healthy", continuityTracker.record(flowing, active = true).status)

        clock.advance(5_000L)
        val stalledEvidence = publishTracker.snapshot(sentVideoFrames = 10L, sentAudioFrames = 10L)
        val bothStalled = continuityTracker.record(stalledEvidence, active = true)
        assertEquals("both-stalled", bothStalled.status)
        assertEquals(1L, bothStalled.videoStallCount)
        assertEquals(1L, bothStalled.audioStallCount)
        assertEquals(5_000L, bothStalled.maxVideoStallDurationMs)
        assertEquals(5_000L, bothStalled.maxAudioStallDurationMs)

        clock.advance(1_000L)
        val videoRebasedEvidence = publishTracker.snapshot(sentVideoFrames = 1L, sentAudioFrames = 10L)
        assertEquals(1, videoRebasedEvidence.videoCounterEpoch)
        assertEquals(0, videoRebasedEvidence.audioCounterEpoch)
        val videoRebased = continuityTracker.record(videoRebasedEvidence, active = true)
        assertEquals("audio-stalled", videoRebased.status)
        assertFalse(videoRebased.videoStalled)
        assertTrue(videoRebased.audioStalled)
        assertEquals(0L, videoRebased.videoStallDurationMs)
        assertEquals(6_000L, videoRebased.audioStallDurationMs)
        assertEquals(1L, videoRebased.videoStallCount)
        assertEquals(1L, videoRebased.audioStallCount)
        assertEquals(6_000L, videoRebased.maxVideoStallDurationMs)
        assertEquals(6_000L, videoRebased.maxAudioStallDurationMs)

        clock.advance(1_000L)
        val resumedEvidence = publishTracker.snapshot(sentVideoFrames = 2L, sentAudioFrames = 11L)
        val recovered = continuityTracker.record(resumedEvidence, active = true)
        assertEquals("healthy", recovered.status)
        assertEquals(1L, recovered.videoStallCount)
        assertEquals(1L, recovered.audioStallCount)
        assertEquals(6_000L, recovered.maxVideoStallDurationMs)
        assertEquals(7_000L, recovered.maxAudioStallDurationMs)
    }

    @Test
    fun activeAudioRebaseRetainsFullObservedStallAndLeavesVideoStalled() {
        val clock = TestClock()
        val continuityTracker = tracker(clock)
        val publishTracker = NativePublishGenerationTracker()
        continuityTracker.reset()

        val baseline = publishTracker.startGeneration(sentVideoFrames = 0L, sentAudioFrames = 0L)
        continuityTracker.record(baseline, active = true)
        clock.advance(1_000L)
        continuityTracker.record(
            publishTracker.snapshot(sentVideoFrames = 10L, sentAudioFrames = 10L),
            active = true
        )

        clock.advance(5_000L)
        val bothStalled = continuityTracker.record(
            publishTracker.snapshot(sentVideoFrames = 10L, sentAudioFrames = 10L),
            active = true
        )
        assertEquals("both-stalled", bothStalled.status)

        clock.advance(1_000L)
        val audioRebasedEvidence = publishTracker.snapshot(sentVideoFrames = 10L, sentAudioFrames = 1L)
        assertEquals(0, audioRebasedEvidence.videoCounterEpoch)
        assertEquals(1, audioRebasedEvidence.audioCounterEpoch)
        val audioRebased = continuityTracker.record(audioRebasedEvidence, active = true)
        assertEquals("video-stalled", audioRebased.status)
        assertTrue(audioRebased.videoStalled)
        assertFalse(audioRebased.audioStalled)
        assertEquals(6_000L, audioRebased.videoStallDurationMs)
        assertEquals(0L, audioRebased.audioStallDurationMs)
        assertEquals(1L, audioRebased.videoStallCount)
        assertEquals(1L, audioRebased.audioStallCount)
        assertEquals(6_000L, audioRebased.maxVideoStallDurationMs)
        assertEquals(6_000L, audioRebased.maxAudioStallDurationMs)
    }

    @Test
    fun activeCounterRebaseBeforeThresholdDoesNotCreateStallEvidence() {
        val clock = TestClock()
        val continuityTracker = tracker(clock)
        val publishTracker = NativePublishGenerationTracker()
        continuityTracker.reset()

        continuityTracker.record(
            publishTracker.startGeneration(sentVideoFrames = 0L, sentAudioFrames = 0L),
            active = true
        )
        clock.advance(1_000L)
        continuityTracker.record(
            publishTracker.snapshot(sentVideoFrames = 10L, sentAudioFrames = 10L),
            active = true
        )

        clock.advance(4_999L)
        val rebased = continuityTracker.record(
            publishTracker.snapshot(sentVideoFrames = 11L, sentAudioFrames = 1L),
            active = true
        )
        assertEquals("warming-up", rebased.status)
        assertFalse(rebased.videoStalled)
        assertFalse(rebased.audioStalled)
        assertEquals(0L, rebased.videoStallCount)
        assertEquals(0L, rebased.audioStallCount)
        assertEquals(0L, rebased.maxVideoStallDurationMs)
        assertEquals(0L, rebased.maxAudioStallDurationMs)

        clock.advance(1L)
        val resumed = continuityTracker.record(
            publishTracker.snapshot(sentVideoFrames = 12L, sentAudioFrames = 2L),
            active = true
        )
        assertEquals("healthy", resumed.status)
        assertEquals(0L, resumed.videoStallCount)
        assertEquals(0L, resumed.audioStallCount)
        assertEquals(0L, resumed.maxVideoStallDurationMs)
        assertEquals(0L, resumed.maxAudioStallDurationMs)
    }

    @Test
    fun neverStartedAudioDrivesTenSecondRecoveryAndExhaustsThePolicyBudget() {
        val clock = TestClock()
        val tracker = tracker(clock)
        val recoveryPolicy = MediaStallRecoveryPolicy(elapsedRealtimeMs = { clock.elapsedMs })
        tracker.reset()

        repeat(4) { generation ->
            val baseline = tracker.record(1L, 0L, active = true)
            assertEquals("warming-up", baseline.status)

            if (generation == 0) {
                clock.advance(9_999L)
                val shortStall = tracker.record(2L, 0L, active = true)
                assertEquals(
                    MediaStallRecoveryAction.NONE,
                    recoveryPolicy.evaluate(shortStall, active = true).action
                )
                clock.advance(1L)
            } else {
                clock.advance(10_000L)
            }

            val missingAudio = tracker.record(3L, 0L, active = true)
            assertEquals("audio-stalled", missingAudio.status)
            assertEquals(10_000L, missingAudio.audioStallDurationMs)
            assertEquals((generation + 1).toLong(), missingAudio.audioStallCount)

            val decision = recoveryPolicy.evaluate(missingAudio, active = true)
            if (generation < 3) {
                assertEquals(MediaStallRecoveryAction.RECONNECT, decision.action)
                assertEquals(generation + 1, decision.attempt)
            } else {
                assertEquals(MediaStallRecoveryAction.FAIL, decision.action)
                assertEquals(3, decision.attempt)
            }
            assertEquals(
                MediaStallRecoveryAction.NONE,
                recoveryPolicy.evaluate(missingAudio, active = true).action
            )

            val inactive = tracker.record(3L, 0L, active = false)
            assertEquals("inactive", inactive.status)
            assertEquals(
                MediaStallRecoveryAction.NONE,
                recoveryPolicy.evaluate(inactive, active = false).action
            )
        }
    }

    @Test
    fun finalSampleExtendsMaximumAndNewSessionResetClearsHistory() {
        val clock = TestClock()
        val tracker = tracker(clock)
        tracker.reset()
        tracker.record(10L, 10L, active = true)

        clock.advance(6_000L)
        tracker.record(10L, 10L, active = true)
        clock.advance(14_000L)
        val finalSample = tracker.record(10L, 10L, active = true)
        assertEquals(20_000L, finalSample.maxVideoStallDurationMs)
        assertEquals(20_000L, finalSample.maxAudioStallDurationMs)
        assertEquals(1L, finalSample.videoStallCount)
        assertEquals(1L, finalSample.audioStallCount)

        tracker.reset()
        val nextSession = tracker.record(null, null, active = false)
        assertEquals(0L, nextSession.videoStallCount)
        assertEquals(0L, nextSession.audioStallCount)
        assertEquals(0L, nextSession.maxVideoStallDurationMs)
        assertEquals(0L, nextSession.maxAudioStallDurationMs)
    }
}
