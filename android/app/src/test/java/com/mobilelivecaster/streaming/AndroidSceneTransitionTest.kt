package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidSceneTransitionTest {
    @Test
    fun `fade progress uses the first rendered frame as zero`() {
        val state = AndroidSceneTransitionState()
        state.apply(fade("native-transition-1", 1_000), fadeSupported = true, completedAtMillis = 0)

        val first = state.frame(nowNanos = 5_000_000_000L, completedAtMillis = 0)
        val halfway = state.frame(nowNanos = 5_500_000_000L, completedAtMillis = 0)
        val completed = state.frame(nowNanos = 6_000_000_000L, completedAtMillis = 42)

        assertTrue(first.usesFade)
        assertEquals(0.0, first.progress, 0.0)
        assertEquals(0.5, halfway.progress, 0.0)
        assertEquals(1.0, completed.progress, 0.0)
        assertTrue(completed.completed)
        assertEquals("completed", completed.telemetry.status)
        assertEquals(1L, completed.telemetry.completedCount)
        assertEquals(42L, completed.telemetry.lastCompletedAt)
    }

    @Test
    fun `duplicate and stale IDs do not restart an active fade`() {
        val state = AndroidSceneTransitionState()
        val active = fade("native-transition-2", 1_000)
        state.apply(active, fadeSupported = true, completedAtMillis = 0)
        state.frame(nowNanos = 1_000_000_000L, completedAtMillis = 0)
        assertEquals(0.5, state.frame(1_500_000_000L, 0).progress, 0.0)

        val duplicate = state.apply(active, fadeSupported = true, completedAtMillis = 0)
        val stale = state.apply(fade("native-transition-1", 1_000), fadeSupported = true, completedAtMillis = 0)

        assertEquals(AndroidSceneTransitionDisposition.IGNORED, duplicate.disposition)
        assertEquals(AndroidSceneTransitionDisposition.IGNORED, stale.disposition)
        assertEquals(0.75, state.frame(1_750_000_000L, 0).progress, 0.0)
        assertEquals(0L, state.snapshot().interruptedCount)
    }

    @Test
    fun `newer ID interrupts and replaces an active fade`() {
        val state = AndroidSceneTransitionState()
        state.apply(fade("native-transition-a-1", 1_000), fadeSupported = true, completedAtMillis = 0)
        state.frame(nowNanos = 1_000_000_000L, completedAtMillis = 0)
        state.frame(nowNanos = 1_500_000_000L, completedAtMillis = 0)

        val replacement = state.apply(
            fade("native-transition-a-2", 500),
            fadeSupported = true,
            completedAtMillis = 0
        )

        assertEquals(AndroidSceneTransitionDisposition.FADE, replacement.disposition)
        assertEquals(1L, replacement.telemetry.interruptedCount)
        assertEquals(0.0, state.frame(9_000_000_000L, 0).progress, 0.0)
    }

    @Test
    fun `cut and forceCut complete immediately`() {
        val cutState = AndroidSceneTransitionState()
        val cut = cutState.apply(
            request("native-transition-1", "cut", 500, forceCut = false),
            fadeSupported = true,
            completedAtMillis = 10
        )
        val forcedRequest = parseAndroidSceneTransition(
            transitionJson("native-transition-2", "fade", 500, forceCut = true)
        )
        val forced = cutState.apply(forcedRequest, fadeSupported = true, completedAtMillis = 20)

        assertEquals(AndroidSceneTransitionDisposition.CUT, cut.disposition)
        assertEquals("cut", cut.telemetry.status)
        assertEquals(1.0, cut.telemetry.progress, 0.0)
        assertEquals(AndroidSceneTransitionKind.CUT, forcedRequest.kind)
        assertEquals(0, forcedRequest.durationMs)
        assertEquals(AndroidSceneTransitionDisposition.CUT, forced.disposition)
        assertEquals(2L, forced.telemetry.completedCount)
        assertFalse(cutState.frame(100L, 100L).usesFade)
    }

    @Test
    fun `stale and duplicate forceCut always clear an active fade without double counting completion`() {
        listOf("native-transition-a-1", "native-transition-a-2").forEach { safetyId ->
            val state = AndroidSceneTransitionState()
            val active = fade("native-transition-a-2", 1_000)
            state.apply(active, fadeSupported = true, completedAtMillis = 0)
            state.frame(nowNanos = 1_000_000_000L, completedAtMillis = 0)

            val safetyCut = state.apply(
                request(safetyId, "fade", 1_000, forceCut = true),
                fadeSupported = true,
                completedAtMillis = 25
            )

            assertEquals(AndroidSceneTransitionDisposition.CUT, safetyCut.disposition)
            assertEquals("cut", safetyCut.telemetry.status)
            assertEquals("native-transition-a-2", safetyCut.telemetry.transitionId)
            assertEquals(0L, safetyCut.telemetry.completedCount)
            assertEquals(1L, safetyCut.telemetry.interruptedCount)
            assertEquals(25L, safetyCut.telemetry.lastCompletedAt)
            assertFalse(state.frame(2_000_000_000L, 30L).usesFade)
        }
    }

    @Test
    fun `zero duration fade is normalized to a cut`() {
        val request = request("native-transition-1", "fade", 0, forceCut = false)
        val state = AndroidSceneTransitionState()

        val result = state.apply(request, fadeSupported = true, completedAtMillis = 11)

        assertEquals(AndroidSceneTransitionKind.CUT, request.kind)
        assertEquals(AndroidSceneTransitionDisposition.CUT, result.disposition)
        assertEquals(1L, result.telemetry.completedCount)
    }

    @Test
    fun `unsupported fade reports downgrade tracking`() {
        val state = AndroidSceneTransitionState()

        val result = state.apply(
            fade("native-transition-1", 750),
            fadeSupported = false,
            completedAtMillis = 99
        )

        assertEquals(AndroidSceneTransitionDisposition.DOWNGRADED, result.disposition)
        assertEquals("downgraded", result.telemetry.status)
        assertEquals("fade", result.telemetry.kind)
        assertEquals(750, result.telemetry.durationMs)
        assertEquals(1.0, result.telemetry.progress, 0.0)
        assertEquals(1L, result.telemetry.completedCount)
        assertEquals(1L, result.telemetry.downgradedCount)
        assertEquals(99L, result.telemetry.lastCompletedAt)
    }

    @Test
    fun `runtime-only scene update retains pending transition until consumption`() {
        val transitionJson = transitionJson(
            "native-transition-1",
            "fade",
            500,
            forceCut = false
        )
        LiveCasterSession.updateScene("[{\"id\":\"incoming-1\"}]", transitionJson)
        LiveCasterSession.updateScene("[{\"id\":\"incoming-runtime\"}]", "")

        val consumed = LiveCasterSession.consumeSceneUpdate()
        val afterConsumption = LiveCasterSession.consumeSceneUpdate()

        assertEquals("[{\"id\":\"incoming-runtime\"}]", consumed.renderGraphJson)
        assertEquals(transitionJson, consumed.transitionJson)
        assertEquals("", afterConsumption.transitionJson)
        LiveCasterSession.updateScene("[]", "")
    }

    private fun fade(id: String, durationMs: Int): AndroidSceneTransitionRequest =
        request(id, "fade", durationMs, forceCut = false)

    private fun request(
        id: String,
        kind: String,
        durationMs: Int,
        forceCut: Boolean
    ): AndroidSceneTransitionRequest = parseAndroidSceneTransition(
        transitionJson(id, kind, durationMs, forceCut)
    )

    private fun transitionJson(id: String, kind: String, durationMs: Int, forceCut: Boolean): String =
        """{"schemaVersion":1,"transitionId":"$id","kind":"$kind","durationMs":$durationMs,"forceCut":$forceCut,"outgoingRenderGraph":[{"id":"screen","kind":"screen"}]}"""
}
