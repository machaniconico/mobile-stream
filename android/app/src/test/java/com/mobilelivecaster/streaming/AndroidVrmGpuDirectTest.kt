package com.mobilelivecaster.streaming

import android.app.Application
import android.graphics.Bitmap
import android.graphics.Canvas
import com.mobilelivecaster.BuildConfig
import com.pedro.library.view.GlInterface
import java.lang.reflect.Proxy
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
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

class AndroidVrmGpuDirectTest {
    @Test
    fun defaultOffOldApiAndRootEncoderNeverInitializeOrRenderGpu() {
        for (policy in listOf(VrmGpuPolicy(false, 35, true), VrmGpuPolicy(true, 28, true),
            VrmGpuPolicy(true, 35, false))) {
            var attempts = 0
            assertNull(policy.initialize { ++attempts })
            assertEquals(0, policy.render(true, { ++attempts }, { 0 }))
            assertEquals(0, attempts)
        }
        val active = VrmGpuPolicy(true, 29, true)
        assertEquals("cpu", active.render(false, { "hardware" }, { "cpu" }))
    }

    @Test
    fun missingJniOrFailedEglDisablesUntilNewSession() {
        for (failure in listOf(UnsatisfiedLinkError(), IllegalStateException())) {
            val policy = VrmGpuPolicy(true, 29, true)
            assertNull(policy.initialize<Unit> { throw failure })
            assertNull(policy.initialize { "second attempt" })
            assertEquals("cpu", policy.render(true, { "gpu" }, { "cpu" }))
            assertEquals("gpu", VrmGpuPolicy(true, 29, true).initialize { "gpu" })
        }
    }

    @Test
    fun rejectedPoseRetriesOnceWithoutChangingOutgoingFade() {
        val pin = AndroidSceneFadePin<AndroidVrmFrameId>()
        val outgoing = AndroidVrmFrameId(1, "source", "avatar", 1, 1)
        pin.update(AndroidSceneTransitionDisposition.FADE, outgoing)
        val running = AndroidSceneTransitionFrame(true, 0.5, false, AndroidSceneTransitionTelemetry())
        val policy = VrmGpuPolicy(true, 29, true)
        var retries = 0
        listOf(IllegalStateException("beginFrame"), OutOfMemoryError("buffer"), IllegalStateException("proof"))
            .forEachIndexed { index, fault ->
                val pose = outgoing.copy(poseRevision = index + 2L)
                val published = policy.render(true, { throw fault }, { retries++; pose })
                assertSame(pose, published)
                assertSame(outgoing, pin.frame(running))
                assertEquals("gpu", policy.render(true, { "gpu" }, { "cpu" }))
            }
        assertEquals(3, retries)
    }

    @Test
    fun fenceTimeoutDisablesFutureImportsAndCpuFailureStillEscapes() {
        val policy = VrmGpuPolicy(true, 29, true)
        assertEquals("cpu", policy.render(true, { throw VrmGpuSessionFailure() }, { "cpu" }))
        assertEquals("cpu", policy.render(true, { "gpu" }, { "cpu" }))
        assertThrows(IllegalStateException::class.java) {
            policy.render<String>(true, { "gpu" }, { error("readback failed") })
        }
    }

    @Test
    fun retirementRunsInReverseDependencyOrderEvenOnPartialFailure() {
        val order = listOf("image", "name", "drain", "color", "depth", "target", "detach")
        for (size in 1..order.size) {
            val resources = VrmGpuResources()
            val retired = mutableListOf<String>()
            order.take(size).forEach { item ->
                resources.defer {
                    retired.add(item)
                    if (item == "color") error("fault")
                }
            }
            if (size >= 4) assertThrows(IllegalStateException::class.java) { resources.close() }
            else resources.close()
            resources.close()
            assertEquals(order.take(size).reversed(), retired)
        }
    }

    @Test
    fun exactStrideByteThresholdAndEachCornerMatchProofContract() {
        val pixels = IntArray(32 * 10) { if (it % 16 == 0) 8 shl 24 else 255 shl 24 }
        val corners = listOf(0, 31, 288, 319)
        corners.forEach { pixels[it] = 0 }
        fun proof() = vrmAlphaProof(pixels, 32)
        assertEquals(0, proof().visibleSamples)
        for (i in 1..15) pixels[i * 16] = 9 shl 24
        assertFalse(proof().proven)
        pixels[256] = 9 shl 24
        assertEquals(AndroidVrmAlphaProof(16, 0), proof())
        for (corner in corners) {
            pixels[corner] = 31 shl 24
            assertTrue(proof().proven)
            pixels[corner] = 32 shl 24
            assertFalse(proof().proven)
            pixels[corner] = 0
        }
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class)
class AndroidVrmGpuCompositionTest {
    @Test
    fun cachedHardwareFrameCannotReachSoftwareCanvasOrRootEncoder() {
        val renderer = AndroidVrmRenderer
        val context = RuntimeEnvironment.getApplication()
        val graph = """[{"id":"avatar","kind":"vrm","payload":{"modelUri":"a.vrm","vrmRuntimePoseJson":"b"}}]"""
        val software = Bitmap.createBitmap(32, 32, Bitmap.Config.ARGB_8888)
        val hardware = checkNotNull(software.copy(Bitmap.Config.HARDWARE, false))
        assertEquals(Bitmap.Config.HARDWARE, hardware.config)
        val completed = Semaphore(0)
        var added = 0
        val gl = Proxy.newProxyInstance(GlInterface::class.java.classLoader, arrayOf(GlInterface::class.java)) { _, method, _ ->
            if (method.name == "addFilter") added++
            null
        } as GlInterface
        try {
            renderer.setFrameReadyListener { completed.release() }
            renderer.renderForTest = { RenderOutcome(hardware, AndroidVrmAlphaProof(16, 0), 0, 0, true) }
            renderer.frameFor(context, "avatar", "a.vrm", "b", hardwareCanvas = true)
            assertTrue(completed.tryAcquire(5, TimeUnit.SECONDS))
            val outgoing = AndroidSceneCompositor.prepareCanvas(context, graph, outgoing = true)
            assertTrue(outgoing.hasOutgoingFrames)
            assertTrue(outgoing.drawAndCollect(Canvas(software), null, null, 32, 32, 1f).isEmpty())
            renderer.renderForTest = { RenderOutcome(software, AndroidVrmAlphaProof(16, 0), 0, 0, true) }
            val skipped = AndroidSceneCompositor.applyToGlInterface(context, gl, graph, 32, 32)
            assertEquals(0, added)
            assertEquals(0, skipped.vrmPoseSummary.renderedSourceCount)
            if (BuildConfig.VRM_GPU_DIRECT_ENABLED) {
                // Same model and pose, but changing consumers must invalidate the in-flight route.
                assertTrue(completed.tryAcquire(5, TimeUnit.SECONDS))
                AndroidSceneCompositor.applyToGlInterface(context, gl, graph, 32, 32)
                assertEquals(1, added)
                assertTrue(outgoing.drawAndCollect(Canvas(software), null, null, 32, 32, 1f).isEmpty())
            }
        } finally {
            renderer.setFrameReadyListener(null)
            renderer.release()
            renderer.renderForTest = null
        }
    }
}
