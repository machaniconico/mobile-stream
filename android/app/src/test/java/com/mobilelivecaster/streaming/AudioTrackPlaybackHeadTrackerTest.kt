package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AudioTrackPlaybackHeadTrackerTest {
    @Test
    fun `accumulates playback progress from unsigned positions`() {
        val tracker = AudioTrackPlaybackHeadTracker()

        assertEquals(0L, tracker.observe(10))
        assertEquals(15L, tracker.observe(25))
        assertEquals(15L, tracker.observe(25))
    }

    @Test
    fun `continues across the unsigned playback-head wrap`() {
        val tracker = AudioTrackPlaybackHeadTracker()

        assertEquals(0L, tracker.observe(0xffff_fff0L.toInt()))
        assertEquals(32L, tracker.observe(0x10))
    }

    @Test
    fun `ignores implausible reverse resets on the same generation`() {
        val tracker = AudioTrackPlaybackHeadTracker()

        assertEquals(0L, tracker.observe(2_000))
        assertEquals(0L, tracker.observe(100))
        assertEquals(50L, tracker.observe(150))
    }

    @Test
    fun `reset starts a new track generation`() {
        val tracker = AudioTrackPlaybackHeadTracker()
        tracker.observe(5_000)

        tracker.reset()

        assertEquals(0L, tracker.observe(20))
    }

    @Test
    fun `queue flush rebase captures playback before the first post-flush observation`() {
        val tracker = AudioTrackPlaybackHeadTracker()
        tracker.observe(5_000)

        tracker.rebase(0)

        assertEquals(60L, tracker.observe(60))
    }

    @Test
    fun `post-flush partial playback restarts preserved stall evidence`() {
        var nowMs = 1_000L
        val tracker = AudioTrackPlaybackHeadTracker()
        val watchdog = MonitorPlaybackProgressWatchdog(
            monotonicNowMs = { nowMs },
            stallTimeoutMs = 3_000L,
            minimumAcceptedFramesWithoutProgress = 60L
        )

        tracker.observe(1_000)
        assertFalse(
            watchdog.observe(
                playedFrames = tracker.observe(1_240),
                pendingFrames = 60L,
                newlyAcceptedFrames = 60L
            )
        )
        tracker.rebase(0)
        watchdog.rebasePlayback(tracker.currentPlayedFrames())
        nowMs = 4_000L
        val playedFramesAfterFlush = tracker.observe(40)

        assertEquals(40L, playedFramesAfterFlush)
        assertFalse(
            watchdog.observe(
                playedFrames = playedFramesAfterFlush,
                pendingFrames = 60L,
                newlyAcceptedFrames = 100L
            )
        )
        nowMs = 6_999L
        assertFalse(watchdog.observe(playedFrames = playedFramesAfterFlush, pendingFrames = 60L))
        nowMs = 7_000L
        assertTrue(watchdog.observe(playedFrames = playedFramesAfterFlush, pendingFrames = 60L))
    }

    @Test
    fun `unsigned playback-head wrap restarts the monitor stall window`() {
        var nowMs = 1_000L
        val tracker = AudioTrackPlaybackHeadTracker()
        val watchdog = MonitorPlaybackProgressWatchdog(
            monotonicNowMs = { nowMs },
            stallTimeoutMs = 3_000L,
            minimumAcceptedFramesWithoutProgress = 60L
        )

        assertFalse(
            watchdog.observe(
                playedFrames = tracker.observe(0xffff_fff0L.toInt()),
                pendingFrames = 60L,
                newlyAcceptedFrames = 60L
            )
        )
        nowMs = 3_999L
        assertFalse(
            watchdog.observe(
                playedFrames = tracker.observe(0x10),
                pendingFrames = 60L,
                newlyAcceptedFrames = 60L
            )
        )
        nowMs = 6_998L
        assertFalse(
            watchdog.observe(
                playedFrames = tracker.observe(0x10),
                pendingFrames = 60L
            )
        )
        nowMs = 6_999L
        assertTrue(
            watchdog.observe(
                playedFrames = tracker.observe(0x10),
                pendingFrames = 60L
            )
        )
    }
}
