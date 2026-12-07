package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Test

class MediaStallRecoveryPolicyTest {
    private var nowMs = 0L

    private fun policy() = MediaStallRecoveryPolicy(
        recoveryThresholdMs = 10_000L,
        healthyResetMs = 30_000L,
        maxReconnectAttempts = 3,
        elapsedRealtimeMs = { nowMs }
    )

    @Test
    fun reconnectsOncePerSustainedVideoStall() {
        val policy = policy()

        assertEquals(
            MediaStallRecoveryAction.NONE,
            policy.evaluate(videoStalled(videoDurationMs = 9_999L), active = true).action
        )
        val reconnect = policy.evaluate(videoStalled(videoDurationMs = 10_000L), active = true)
        assertEquals(MediaStallRecoveryAction.RECONNECT, reconnect.action)
        assertEquals(1, reconnect.attempt)
        assertEquals(
            MediaStallRecoveryAction.NONE,
            policy.evaluate(videoStalled(videoDurationMs = 25_000L), active = true).action
        )
    }

    @Test
    fun failsClosedWhenMediaKeepsStallingAfterThreeRecoveries() {
        val policy = policy()

        repeat(3) { index ->
            val continuity = if (index == 1) audioStalled() else videoStalled()
            val reconnect = policy.evaluate(continuity, active = true)
            assertEquals(MediaStallRecoveryAction.RECONNECT, reconnect.action)
            assertEquals(index + 1, reconnect.attempt)
            policy.evaluate(inactive(), active = false)
        }

        val failure = policy.evaluate(audioStalled(), active = true)
        assertEquals(MediaStallRecoveryAction.FAIL, failure.action)
        assertEquals(3, failure.attempt)
        assertEquals(true, failure.message.contains("audio"))
    }

    @Test
    fun resetsRecoveryBudgetOnlyAfterSustainedHealthyVideo() {
        val policy = policy()
        assertEquals(MediaStallRecoveryAction.RECONNECT, policy.evaluate(videoStalled(), active = true).action)
        policy.evaluate(inactive(), active = false)

        nowMs = 1_000L
        policy.evaluate(healthy(), active = true)
        nowMs = 30_999L
        policy.evaluate(healthy(), active = true)
        policy.evaluate(inactive(), active = false)
        assertEquals(2, policy.evaluate(videoStalled(), active = true).attempt)

        policy.evaluate(inactive(), active = false)
        nowMs = 40_000L
        policy.evaluate(healthy(), active = true)
        nowMs = 70_000L
        policy.evaluate(healthy(), active = true)
        policy.evaluate(inactive(), active = false)
        assertEquals(1, policy.evaluate(videoStalled(), active = true).attempt)
    }

    @Test
    fun recoversAudioOnlyStallsAndIgnoresInactivePublisherState() {
        val policy = policy()

        assertEquals(
            MediaStallRecoveryAction.NONE,
            policy.evaluate(audioStalled(durationMs = 9_999L), active = true).action
        )
        val recovery = policy.evaluate(audioStalled(), active = true)
        assertEquals(MediaStallRecoveryAction.RECONNECT, recovery.action)
        assertEquals(1, recovery.attempt)
        assertEquals(true, recovery.message.contains("audio"))
        assertEquals(MediaStallRecoveryAction.NONE, policy.evaluate(audioStalled(), active = true).action)
        assertEquals(MediaStallRecoveryAction.NONE, policy.evaluate(videoStalled(), active = false).action)
    }

    @Test
    fun reportsCombinedVideoAndAudioStallsInRecoveryEvidence() {
        val policy = policy()
        val recovery = policy.evaluate(
            NativeRuntimeContinuity(
                status = "both-stalled",
                videoStalled = true,
                audioStalled = true,
                videoStallDurationMs = 10_000L,
                audioStallDurationMs = 12_000L
            ),
            active = true
        )

        assertEquals(MediaStallRecoveryAction.RECONNECT, recovery.action)
        assertEquals(true, recovery.message.contains("video/audio"))
        assertEquals(true, recovery.message.contains("12s"))
    }

    private fun videoStalled(videoDurationMs: Long = 10_000L) = NativeRuntimeContinuity(
        status = "video-stalled",
        videoStalled = true,
        videoStallDurationMs = videoDurationMs
    )

    private fun audioStalled(durationMs: Long = 10_000L) = NativeRuntimeContinuity(
        status = "audio-stalled",
        audioStalled = true,
        audioStallDurationMs = durationMs
    )

    private fun healthy() = NativeRuntimeContinuity(status = "healthy")

    private fun inactive() = NativeRuntimeContinuity(status = "inactive")
}
