package com.mobilelivecaster.streaming

import android.app.Application
import android.graphics.Bitmap
import com.pedro.library.view.GlInterface
import java.lang.reflect.Proxy
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
import org.junit.After
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidVrmFrameOwnershipTest {
    private val old = AndroidVrmFrameId(1, "avatar", "a.vrm", 1, 1)
    private val latest = old.copy(poseRevision = 3)
    private val valid = AndroidVrmAlphaProof(16, 31)

    @Test
    fun ownershipSurvivesPoseChangesButNotReplacementReinsertionOrReset() {
        assertTrue(old.matches(1, "avatar", "a.vrm", latest.modelRevision))
        assertFalse(old.matches(1, "avatar", "replacement.vrm", 1))
        assertFalse(old.matches(1, "other", "a.vrm", 1))
        assertFalse(old.matches(1, "avatar", null, null))
        assertFalse(old.matches(1, "avatar", "a.vrm", 4))
        assertFalse(old.matches(2, "avatar", "a.vrm", 1))
    }

    @Test
    fun currentPoseRequiresActualPostAndBothAlphaChecks() {
        assertTrue(latest.proves(3, "ready", valid, true))
        assertFalse(latest.proves(3, "ready", valid, false))
        assertFalse(old.proves(3, "ready", valid, true))
        assertFalse(latest.proves(3, "ready", valid.copy(visibleSamples = 15), true))
        assertFalse(latest.proves(3, "ready", valid.copy(maxCornerAlpha = 32), true))
        assertFalse(latest.proves(3, "degraded", valid, true))
        assertFalse(latest.proves(3, "failed", valid, true))
    }

    @Test
    fun skippedAndStaleOverlaysDoNotInflateAppliedCounts() {
        val prepared = AndroidCompositionResult(
            appliedCount = 2, appliedKinds = listOf("text", "vrm"),
            skippedCount = 1, skippedKinds = setOf("image"),
            vrmPoseSummary = AndroidVrmPoseSummary(sourceCount = 1, renderMissingCount = 1)
        )
        val skipped = prepared.withVrmCoverage()
        assertEquals(1, skipped.appliedCount)
        assertEquals(listOf("text"), skipped.appliedKinds)
        assertEquals(2, skipped.skippedCount)
        assertEquals(setOf("image", "vrm"), skipped.skippedKinds)
        assertEquals(skipped, skipped.withVrmCoverage())
        val posted = prepared.copy(vrmPoseSummary = AndroidVrmPoseSummary(sourceCount = 1, renderedSourceCount = 1))
        assertSame(posted, posted.withVrmCoverage())
    }

    @Test
    fun fadeKeepsOutgoingSnapshotAcrossIncomingRefreshAndReleasesOnEveryExit() {
        val pin = AndroidSceneFadePin<AndroidVrmFrameId>()
        val running = AndroidSceneTransitionFrame(true, 0.5, false, AndroidSceneTransitionTelemetry())
        pin.update(AndroidSceneTransitionDisposition.FADE, old)
        pin.update(AndroidSceneTransitionDisposition.IGNORED, latest)
        assertSame(old, pin.frame(running))
        assertSame(old, pin.frame(running.copy(completed = true)))
        assertNull(pin.frame(running))
        for (exit in listOf(AndroidSceneTransitionDisposition.CUT, AndroidSceneTransitionDisposition.DOWNGRADED)) {
            pin.update(AndroidSceneTransitionDisposition.FADE, old)
            pin.update(exit, latest)
            assertNull(pin.frame(running))
        }
        pin.update(AndroidSceneTransitionDisposition.FADE, old)
        pin.update(AndroidSceneTransitionDisposition.FADE, latest)
        assertSame(latest, pin.frame(running))
        pin.clear()
        assertNull(pin.frame(running))
    }

    @Test
    fun failedPostNeverReturnsDrawnEvidenceOrAdvancesFrameCount() {
        var count = 0
        var proof: AndroidVrmFrameId? = null
        fun submit(post: () -> Unit) {
            proof = drawAndPostMediaCodecFrame(post) { latest }
            count++
        }
        assertThrows(IllegalStateException::class.java) { submit { error("unlock failed") } }
        assertNull(proof)
        assertEquals(0, count)
        submit { assertNull(proof) }
        assertSame(latest, proof)
        assertEquals(1, count)
        val drawFailure = assertThrows(IllegalArgumentException::class.java) {
            drawAndPostMediaCodecFrame({ error("unlock failed") }) { throw IllegalArgumentException("draw") }
        }
        assertEquals("unlock failed", drawFailure.suppressed.single().message)
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = Application::class)
class AndroidVrmCompositionOwnershipTest {
    private val context get() = RuntimeEnvironment.getApplication()
    private val renderer = AndroidVrmRenderer
    private val started = LinkedBlockingQueue<String>()
    private val resume = Semaphore(0)
    private val completed = Semaphore(0)
    private val source = AndroidVrmSourceReference("avatar", "a.vrm", "b")
    private val graph = """[{"id":"avatar","kind":"vrm","payload":{"modelUri":"a.vrm","vrmRuntimePoseJson":"b"}}]"""

    private fun request(pose: String) = renderer.frameFor(context, source.id, source.modelUri, pose)

    private fun start(pose: String) {
        renderer.setFrameReadyListener { completed.release() }
        renderer.renderForTest = { requested ->
            started.add(requested)
            check(resume.tryAcquire(5, TimeUnit.SECONDS))
            check(requested != "failure")
            RenderOutcome(Bitmap.createBitmap(2, 2, Bitmap.Config.ARGB_8888),
                AndroidVrmAlphaProof(16, 0), 0, 0, requested != "degraded")
        }
        request(pose)
        assertEquals(pose, started.poll(5, TimeUnit.SECONDS))
    }

    private fun finish() {
        resume.release()
        assertTrue(completed.tryAcquire(5, TimeUnit.SECONDS))
    }

    @After
    fun release() {
        renderer.setFrameReadyListener(null)
        renderer.release()
        resume.release()
        renderer.renderForTest = null
    }

    @Test
    fun supersededFrameDisplaysUntilCurrentPoseCompletesAndOnlyInstalledFramesCount() {
        start("a")
        request("b")
        finish()
        assertEquals("b", started.poll(5, TimeUnit.SECONDS))
        val previous = checkNotNull(request("b"))
        assertEquals(0, renderer.evidenceFor(listOf(source), listOf(previous)).renderedSourceCount)
        finish()
        val current = checkNotNull(request("b"))
        assertTrue(current.id.poseRevision > previous.id.poseRevision)
        assertEquals(1, renderer.evidenceFor(listOf(source), listOf(current)).renderedSourceCount)
        val replacement = AndroidSceneCompositor.prepareCanvas(context, graph.replace("a.vrm", "other.vrm"))
        assertSame(current, renderer.pinForFade(source.id, source.modelUri))
        var added = 0
        val gl = Proxy.newProxyInstance(GlInterface::class.java.classLoader, arrayOf(GlInterface::class.java)) { _, method, _ ->
            if (method.name == "addFilter") added++
            null
        } as GlInterface
        val result = AndroidSceneCompositor.applyToGlInterface(context, gl, graph, 640, 480)
        assertEquals(1, added)
        assertEquals(1, result.vrmPoseSummary.renderedSourceCount)
        assertEquals(listOf("vrm"), result.appliedKinds)
        replacement.adopt(context)
        assertNull(renderer.pinForFade(source.id, source.modelUri))
    }

    @Test
    fun supersededFailureStillSurfaces() {
        start("a")
        finish()
        val retained = checkNotNull(request("failure"))
        assertEquals("failure", started.poll(5, TimeUnit.SECONDS))
        request("b")
        finish()
        val evidence = renderer.evidenceFor(listOf(source))
        assertSame(retained, request("b"))
        assertNull(renderer.pinForFade(source.id, source.modelUri))
        assertEquals("failed", evidence.status)
        assertEquals(1L, evidence.renderFailureAttemptCount)
    }

    @Test
    fun initialLoadFailureSurfacesWhenPoseAdvancesBeforeFirstPost() {
        renderer.setFrameReadyListener { completed.release() }
        renderer.renderForTest = { requested ->
            started.add(requested)
            error("filament load failed")
        }
        request("a")
        assertEquals("a", started.poll(5, TimeUnit.SECONDS))
        assertTrue(completed.tryAcquire(5, TimeUnit.SECONDS))
        val composition = AndroidSceneCompositor.prepareCanvas(context, graph)
        composition.adopt(context)
        assertEquals("failed", composition.postedResult(emptyList()).vrmPoseSummary.rendererStatus)
    }

    @Test
    fun degradedFrameCannotBePinned() {
        start("degraded")
        finish()
        assertTrue(request("degraded") != null)
        assertNull(renderer.pinForFade(source.id, source.modelUri))
    }

    @Test
    fun underlayDoesNotRequireAnOutgoingVrmFrameForFade() {
        val outgoing = """[{"kind":"vrm","order":0},{"kind":"screen","order":1}]"""
        fun supported(json: String) = AndroidSceneCompositor.prepareCanvas(context, json, outgoing = true).hasOutgoingFrames
        assertTrue(supported(outgoing))
        assertFalse(supported(graph))
        assertTrue(supported("""[{"kind":"vrm","transform":{"opacity":0}}]"""))
        val transition = AndroidSceneTransitionRequest("1", AndroidSceneTransitionKind.FADE, 300, false, outgoing)
        val result = AndroidSceneTransitionState().apply(transition, supported(outgoing), 0L)
        assertEquals(AndroidSceneTransitionDisposition.FADE, result.disposition)
    }
}
