package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class AudioMonitorRecoveryStateTest {
    @Test
    fun `temporary zero writes stay below the monitor recovery threshold`() {
        var nowMs = 1_000L
        val watchdog = MonitorWriteProgressWatchdog(
            monotonicNowMs = { nowMs },
            stallTimeoutMs = 1_000L
        )

        assertFalse(watchdog.observeZeroWrite(playedFrames = 0L))
        nowMs = 1_999L
        assertFalse(watchdog.observeZeroWrite(playedFrames = 0L))
    }

    @Test
    fun `continuous zero writes request monitor recovery at the threshold`() {
        var nowMs = 2_000L
        val watchdog = MonitorWriteProgressWatchdog(
            monotonicNowMs = { nowMs },
            stallTimeoutMs = 1_000L
        )

        assertFalse(watchdog.observeZeroWrite(playedFrames = 64L))
        nowMs = 3_000L

        assertTrue(watchdog.observeZeroWrite(playedFrames = 64L))
    }

    @Test
    fun `playback head progress restarts the monitor stall window`() {
        var nowMs = 3_000L
        val watchdog = MonitorWriteProgressWatchdog(
            monotonicNowMs = { nowMs },
            stallTimeoutMs = 1_000L
        )

        assertFalse(watchdog.observeZeroWrite(playedFrames = 0L))
        nowMs = 3_500L
        assertFalse(watchdog.observeZeroWrite(playedFrames = 480L))
        nowMs = 4_499L
        assertFalse(watchdog.observeZeroWrite(playedFrames = 480L))
        nowMs = 4_500L
        assertTrue(watchdog.observeZeroWrite(playedFrames = 480L))
    }

    @Test
    fun `positive write reset clears an earlier monitor zero-write window`() {
        var nowMs = 4_000L
        val watchdog = MonitorWriteProgressWatchdog(
            monotonicNowMs = { nowMs },
            stallTimeoutMs = 1_000L
        )

        assertFalse(watchdog.observeZeroWrite(playedFrames = 0L))
        nowMs = 5_000L
        watchdog.reset()
        assertFalse(watchdog.observeZeroWrite(playedFrames = 0L))
    }

    @Test
    fun `accepted output with a frozen playback head recovers at the threshold`() {
        var nowMs = 10_000L
        val watchdog = MonitorPlaybackProgressWatchdog(
            monotonicNowMs = { nowMs },
            stallTimeoutMs = 3_000L,
            minimumAcceptedFramesWithoutProgress = 60L
        )

        assertFalse(
            watchdog.observe(
                playedFrames = 0L,
                pendingFrames = 20L,
                newlyAcceptedFrames = 20L
            )
        )
        nowMs = 12_999L
        assertFalse(
            watchdog.observe(
                playedFrames = 0L,
                pendingFrames = 60L,
                newlyAcceptedFrames = 40L
            )
        )
        nowMs = 13_000L
        assertTrue(
            watchdog.observe(
                playedFrames = 0L,
                pendingFrames = 80L,
                newlyAcceptedFrames = 20L
            )
        )
    }

    @Test
    fun `accepted-frame evidence floor accumulates partial positive writes`() {
        var nowMs = 20_000L
        val watchdog = MonitorPlaybackProgressWatchdog(
            monotonicNowMs = { nowMs },
            stallTimeoutMs = 3_000L,
            minimumAcceptedFramesWithoutProgress = 60L
        )

        assertFalse(
            watchdog.observe(
                playedFrames = 0L,
                pendingFrames = 20L,
                newlyAcceptedFrames = 20L
            )
        )
        nowMs = 23_000L
        assertFalse(
            watchdog.observe(
                playedFrames = 0L,
                pendingFrames = 20L,
                newlyAcceptedFrames = 39L
            )
        )
        assertTrue(
            watchdog.observe(
                playedFrames = 0L,
                pendingFrames = 20L,
                newlyAcceptedFrames = 1L
            )
        )
    }

    @Test
    fun `playback progress restarts the accepted-output stall window`() {
        var nowMs = 30_000L
        val watchdog = MonitorPlaybackProgressWatchdog(
            monotonicNowMs = { nowMs },
            stallTimeoutMs = 3_000L,
            minimumAcceptedFramesWithoutProgress = 60L
        )

        assertFalse(
            watchdog.observe(0L, pendingFrames = 60L, newlyAcceptedFrames = 60L)
        )
        nowMs = 32_999L
        assertFalse(
            watchdog.observe(480L, pendingFrames = 60L, newlyAcceptedFrames = 60L)
        )
        nowMs = 35_998L
        assertFalse(watchdog.observe(playedFrames = 480L, pendingFrames = 60L))
        nowMs = 35_999L
        assertTrue(watchdog.observe(playedFrames = 480L, pendingFrames = 60L))
    }

    @Test
    fun `same-track queue rebase preserves accepted-output stall evidence`() {
        var nowMs = 40_000L
        val watchdog = MonitorPlaybackProgressWatchdog(
            monotonicNowMs = { nowMs },
            stallTimeoutMs = 3_000L,
            minimumAcceptedFramesWithoutProgress = 60L
        )

        assertFalse(
            watchdog.observe(240L, pendingFrames = 30L, newlyAcceptedFrames = 30L)
        )
        nowMs = 41_500L
        assertFalse(
            watchdog.observe(0L, pendingFrames = 20L, newlyAcceptedFrames = 20L)
        )
        nowMs = 43_000L
        assertTrue(
            watchdog.observe(0L, pendingFrames = 10L, newlyAcceptedFrames = 10L)
        )
    }

    @Test
    fun `drained output clears accepted-output stall evidence`() {
        var nowMs = 50_000L
        val watchdog = MonitorPlaybackProgressWatchdog(
            monotonicNowMs = { nowMs },
            stallTimeoutMs = 3_000L,
            minimumAcceptedFramesWithoutProgress = 60L
        )

        assertFalse(
            watchdog.observe(0L, pendingFrames = 60L, newlyAcceptedFrames = 60L)
        )
        nowMs = 53_000L
        assertFalse(watchdog.observe(playedFrames = 60L, pendingFrames = 0L))
        nowMs = 56_000L
        assertFalse(
            watchdog.observe(60L, pendingFrames = 60L, newlyAcceptedFrames = 60L)
        )
        nowMs = 59_000L
        assertTrue(watchdog.observe(playedFrames = 60L, pendingFrames = 60L))
    }

    @Test
    fun `track generation reset clears accepted-output stall evidence`() {
        var nowMs = 60_000L
        val watchdog = MonitorPlaybackProgressWatchdog(
            monotonicNowMs = { nowMs },
            stallTimeoutMs = 3_000L,
            minimumAcceptedFramesWithoutProgress = 60L
        )

        assertFalse(
            watchdog.observe(0L, pendingFrames = 60L, newlyAcceptedFrames = 60L)
        )
        nowMs = 63_000L
        watchdog.reset()
        assertFalse(
            watchdog.observe(0L, pendingFrames = 60L, newlyAcceptedFrames = 60L)
        )
    }

    @Test
    fun `enabling headphones-only stops an existing unsafe output immediately`() {
        assertTrue(
            AudioMonitorRouteLossPolicy.shouldStopAfterHeadphonesOnlyEnabled(
                monitorActive = true,
                wasHeadphonesOnly = false,
                headphonesOnly = true,
                hasOutputTrack = true,
                headphonesConnected = false,
                routedToHeadphones = false
            )
        )
        assertTrue(
            AudioMonitorRouteLossPolicy.shouldStopAfterHeadphonesOnlyEnabled(
                monitorActive = true,
                wasHeadphonesOnly = false,
                headphonesOnly = true,
                hasOutputTrack = true,
                headphonesConnected = true,
                routedToHeadphones = false
            )
        )
    }

    @Test
    fun `enabling headphones-only preserves a confirmed headphone output`() {
        assertFalse(
            AudioMonitorRouteLossPolicy.shouldStopAfterHeadphonesOnlyEnabled(
                monitorActive = true,
                wasHeadphonesOnly = false,
                headphonesOnly = true,
                hasOutputTrack = true,
                headphonesConnected = true,
                routedToHeadphones = true
            )
        )
        assertFalse(
            AudioMonitorRouteLossPolicy.shouldStopAfterHeadphonesOnlyEnabled(
                monitorActive = true,
                wasHeadphonesOnly = true,
                headphonesOnly = true,
                hasOutputTrack = true,
                headphonesConnected = false,
                routedToHeadphones = false
            )
        )
    }

    @Test
    fun `headphones-only route removal requires an immediate monitor stop`() {
        assertTrue(
            AudioMonitorRouteLossPolicy.shouldStopImmediately(
                monitorActive = true,
                headphonesOnly = true,
                removedDeviceIds = setOf(42),
                preferredDeviceId = 42,
                routedDeviceId = 42,
                headphonesConnected = false
            )
        )
        assertTrue(
            AudioMonitorRouteLossPolicy.shouldStopImmediately(
                monitorActive = true,
                headphonesOnly = true,
                removedDeviceIds = setOf(42),
                preferredDeviceId = 42,
                routedDeviceId = 42,
                headphonesConnected = true
            )
        )
    }

    @Test
    fun `unrelated route removal does not stop a safe active headphone route`() {
        assertFalse(
            AudioMonitorRouteLossPolicy.shouldStopImmediately(
                monitorActive = true,
                headphonesOnly = true,
                removedDeviceIds = setOf(7),
                preferredDeviceId = 42,
                routedDeviceId = 42,
                headphonesConnected = true
            )
        )
        assertFalse(
            AudioMonitorRouteLossPolicy.shouldStopImmediately(
                monitorActive = true,
                headphonesOnly = false,
                removedDeviceIds = setOf(42),
                preferredDeviceId = 42,
                routedDeviceId = 42,
                headphonesConnected = false
            )
        )
    }

    @Test
    fun `initial connected-device callback does not create a false recovery`() {
        val state = AudioMonitorRecoveryState { 1_000L }
        state.activate(setOf(10, 11))

        assertNull(state.recordAudioDevicesAdded(setOf(10, 11)))
        state.markAvailableWithoutRecovery()

        assertEquals(AudioMonitorRecoverySnapshot(), state.snapshot())
    }

    @Test
    fun `split initial-device callbacks do not create a false recovery`() {
        val state = AudioMonitorRecoveryState()
        state.activate(setOf(10, 11))

        assertNull(state.recordAudioDevicesAdded(setOf(10)))
        assertNull(state.recordAudioDevicesAdded(setOf(11)))

        assertEquals(AudioMonitorRecoverySnapshot(), state.snapshot())
    }

    @Test
    fun `new device requests recovery and records success`() {
        var nowMs = 1_000L
        val state = AudioMonitorRecoveryState { nowMs }
        state.activate(setOf(10))
        state.recordAudioDevicesAdded(setOf(10))

        val request = checkNotNull(state.recordAudioDevicesAdded(setOf(12)))
        assertEquals("audio-device-added", request.reason)
        assertTrue(state.snapshot().suspended)

        nowMs = 1_250L
        assertTrue(state.recordRecoverySuccess(request))
        assertEquals(
            AudioMonitorRecoverySnapshot(
                lifecycleEventCount = 1L,
                routeChangeCount = 1L,
                recoveryCount = 1L,
                lastRecoveryReason = "audio-device-added",
                lastRecoveryAt = 1_250L
            ),
            state.snapshot()
        )
    }

    @Test
    fun `stale recovery completion cannot clear a newer route change`() {
        val state = AudioMonitorRecoveryState { 2_000L }
        state.activate(emptySet())
        val added = checkNotNull(state.recordAudioDevicesAdded(setOf(20)))
        val removed = checkNotNull(state.recordAudioDevicesRemoved(setOf(20)))

        assertFalse(state.recordRecoverySuccess(added))
        assertEquals(removed, state.pendingRecovery())
        assertTrue(state.recordRecoverySuccess(removed))
        assertEquals(2L, state.snapshot().routeChangeCount)
        assertEquals(1L, state.snapshot().recoveryCount)
    }

    @Test
    fun `stopped track remains suspended across failure and then recovers`() {
        var nowMs = 3_000L
        val state = AudioMonitorRecoveryState { nowMs }
        state.activate(emptySet())

        val request = checkNotNull(state.recordInterruption("audio-track-stopped"))
        assertSame(request, state.recordInterruption("audio-track-stopped"))
        assertEquals(1L, state.snapshot().interruptionCount)

        assertTrue(state.recordRecoveryFailure(request))
        assertEquals(1L, state.snapshot().recoveryFailureCount)
        assertTrue(state.snapshot().suspended)

        nowMs = 3_500L
        assertTrue(state.recordRecoverySuccess(request))
        val snapshot = state.snapshot()
        assertEquals(1L, snapshot.recoveryCount)
        assertEquals("audio-track-stopped", snapshot.lastRecoveryReason)
        assertEquals(3_500L, snapshot.lastRecoveryAt)
        assertFalse(snapshot.suspended)
    }

    @Test
    fun `observed route change does not duplicate a callback recovery request`() {
        val state = AudioMonitorRecoveryState()
        state.activate(emptySet())
        val callbackRequest = checkNotNull(state.recordAudioDevicesAdded(setOf(30)))

        assertSame(callbackRequest, state.recordObservedOutputDeviceChange())
        assertEquals(1L, state.snapshot().routeChangeCount)
    }

    @Test
    fun `pending route recovery takes precedence over a playback interruption`() {
        val state = AudioMonitorRecoveryState()
        state.activate(emptySet())
        val routeRequest = checkNotNull(
            state.recordObservedOutputDeviceChange("output-device-changed")
        )

        assertSame(
            routeRequest,
            state.recordInterruption("audio-track-playback-head-stall")
        )
        val snapshot = state.snapshot()
        assertEquals(1L, snapshot.routeChangeCount)
        assertEquals(0L, snapshot.interruptionCount)
        assertEquals(routeRequest, state.pendingRecovery())
    }

    @Test
    fun `disable and release are idempotent and ignore later callbacks`() {
        val state = AudioMonitorRecoveryState()
        state.activate(emptySet())
        state.recordAudioDevicesAdded(setOf(40))

        state.deactivate()
        state.deactivate()
        assertNull(state.pendingRecovery())
        assertFalse(state.snapshot().suspended)

        state.activate(setOf(40))
        state.release()
        state.release()
        assertNull(state.recordAudioDevicesRemoved(setOf(40)))
        assertEquals(1L, state.snapshot().lifecycleEventCount)
        assertEquals(1L, state.snapshot().routeChangeCount)
    }
}
