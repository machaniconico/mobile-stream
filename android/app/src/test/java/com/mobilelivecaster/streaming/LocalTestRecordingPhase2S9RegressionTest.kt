package com.mobilelivecaster.streaming

import java.io.File
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class LocalTestRecordingPhase2S9RegressionTest {
    @get:Rule val cache = TemporaryFolder()

    @Test fun idleAbortOnlyAdvancesEpoch() {
        val pipeline = object : TestRecordingPipeline {
            override fun start(outputFile: File, request: TestRecordingRequest) = Unit
            override fun stop(): TestRecordingPipelineResult = error("unexpected stop")
            override fun release() = Unit
        }
        val session = TestRecordingSession(TestRecordingClipStore(cache.root), pipeline,
            { "idle" }, { Long.MAX_VALUE }, { 0L }) { error("unexpected publish") }
        fun abort(epoch: Int, reason: String): JSONObject {
            assertNull(session.abort("""{"schemaVersion":1,"epoch":$epoch,"reason":"$reason"}"""))
            return JSONObject(session.stateJson()).also {
                assertEquals(epoch, it.getInt("epoch"))
                assertEquals("idle", it.getString("status"))
            }
        }
        assertTrue(abort(1, "stream-start").get("lastAbortReason") == JSONObject.NULL)
        assertNull(session.start("""{"schemaVersion":1,"epoch":1,"durationMs":5000,"clipId":"tr-s9-1",
            "includeMic":false,"spec":{"width":1280,"height":720,"fps":30,"videoBitrateKbps":3500,
            "audioBitrateKbps":128,"maxBytes":1000000}}"""))
        session.onProjectionGranted()
        assertEquals("recording", session.status)
        assertEquals("stream-start", abort(2, "stream-start").getString("lastAbortReason"))
        assertEquals("stream-start", abort(3, "privacy-shield").getString("lastAbortReason"))
        session.onLivePrepare()
        assertEquals("stream-start", JSONObject(session.stateJson()).getString("lastAbortReason"))
    }

    @Test fun delayedKeyframeSetsOneOriginForBothTracks() {
        val startUs = 38_000_000L
        val timeline = TestRecordingMuxTimeline(startUs)
        fun video(us: Long, key: Boolean = false) = timeline.timestamp(true, key, startUs + us)
        fun audio(us: Long) = timeline.timestamp(false, false, us)
        assertNull(audio(900_000))
        assertNull(video(950_000))
        assertEquals(0L, video(1_000_000, true))
        assertNull(audio(999_999))
        assertEquals(0L, audio(1_000_000))
        assertEquals(20_000L, audio(1_020_000))
        assertEquals(33_000L, video(1_033_000))
        assertEquals(20_000L, audio(1_010_000))
        assertEquals(33_000L, video(1_025_000))
    }
}
