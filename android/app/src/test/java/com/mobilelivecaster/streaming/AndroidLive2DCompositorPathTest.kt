package com.mobilelivecaster.streaming

import android.app.Application
import android.content.Context
import android.graphics.Bitmap
import com.pedro.encoder.input.gl.render.filters.`object`.ImageObjectFilterRender
import com.pedro.library.view.GlInterface
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.lang.reflect.Proxy
import java.util.concurrent.atomic.AtomicInteger

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = Application::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AndroidLive2DCompositorPathTest {
    private val context: Context get() = RuntimeEnvironment.getApplication()
    private val frameReady = AtomicInteger(0)

    @After
    fun tearDown() {
        AndroidSceneCompositor.setVrmFrameReadyListener(null)
        AndroidLive2DRenderer.installBackendFactoryForTest(null)
        AndroidSceneCompositor.release()
    }

    private class FakeGlInterface {
        val calls = mutableListOf<String>()
        val addedFilters = mutableListOf<Any?>()

        @Synchronized
        fun reset() {
            calls.clear()
            addedFilters.clear()
        }

        @Synchronized
        fun count(name: String): Int = calls.count { it == name }

        val proxy: GlInterface = Proxy.newProxyInstance(
            GlInterface::class.java.classLoader,
            arrayOf(GlInterface::class.java)
        ) { instance, method, args ->
            when (method.name) {
                "hashCode" -> System.identityHashCode(instance)
                "equals" -> instance === args?.firstOrNull()
                "toString" -> "FakeGlInterface"
                else -> {
                    synchronized(this) {
                        calls.add(method.name)
                        if (method.name == "addFilter") addedFilters.add(args?.lastOrNull())
                    }
                    when (method.returnType) {
                        java.lang.Boolean.TYPE -> false
                        java.lang.Integer.TYPE -> 0
                        java.lang.Long.TYPE -> 0L
                        java.lang.Float.TYPE -> 0f
                        java.lang.Double.TYPE -> 0.0
                        java.lang.Short.TYPE -> 0.toShort()
                        java.lang.Byte.TYPE -> 0.toByte()
                        java.lang.Character.TYPE -> 0.toChar()
                        else -> null
                    }
                }
            }
        } as GlInterface
    }

    private fun renderGraph(modelJsonUri: String = MODEL_URI): String {
        val node = JSONObject()
            .put("id", NODE_ID)
            .put("kind", "live2d")
            .put("order", 1)
            .put(
                "transform",
                JSONObject()
                    .put("x", 0.1).put("y", 0.1).put("width", 0.4).put("height", 0.8)
                    .put("rotation", 0.0).put("opacity", 1.0)
            )
            .put(
                "payload",
                JSONObject()
                    .put("modelJsonUri", modelJsonUri)
                    .put("live2dRuntimePoseJson", POSE_JSON)
            )
        return JSONArray().put(node).toString()
    }

    private fun overlaysOf(composition: AndroidSceneCompositor.CanvasComposition): List<CanvasOverlayItem> {
        val field = AndroidSceneCompositor.CanvasComposition::class.java.getDeclaredField("overlays")
        field.isAccessible = true
        @Suppress("UNCHECKED_CAST")
        return field.get(composition) as List<CanvasOverlayItem>
    }

    private fun installFake(factory: FakeLive2DRenderBackendFactory) {
        AndroidLive2DRenderer.installBackendFactoryForTest(factory)
        frameReady.set(0)
        AndroidSceneCompositor.setVrmFrameReadyListener { frameReady.incrementAndGet() }
    }

    private fun awaitFrameReady() = awaitTrue("frame-ready notification") { frameReady.get() >= 1 }

    private fun assertExpectedPixels(bitmap: Bitmap) {
        assertEquals(512, bitmap.width)
        assertEquals(768, bitmap.height)
        assertEquals(FakeLive2DRenderBackend.patternColor(POSE_JSON), bitmap.getPixel(256, 384))
        assertEquals(0, bitmap.getPixel(0, 0).ushr(24))
    }

    private fun assertFakeSummary(summary: AndroidLive2DPoseSummary) {
        assertEquals(1, summary.renderedSourceCount)
        assertEquals(98304L, summary.renderedPixelCount)
        assertEquals(1, summary.poseAppliedSourceCount)
        assertEquals(FakeLive2DRenderBackend.BACKEND_NAME, summary.rendererBackend)
        assertEquals("unavailable", summary.rendererStatus)
        assertFalse(summary.rendererStatus == "ready")
    }

    private fun mobileLive2dRenderThreads(): Set<Thread> =
        Thread.getAllStackTraces().keys.filter { it.name == "mobile-live-live2d-render" }.toSet()

    @Test
    fun canvasPathSkipsLive2DAndStaysUnavailableWithoutBackend() {
        val threadCountBefore = mobileLive2dRenderThreads().size
        val composition = AndroidSceneCompositor.prepareCanvas(context, renderGraph())
        assertTrue(overlaysOf(composition).isEmpty())
        assertTrue(composition.result.skippedKinds.contains("live2d"))
        val summary = composition.result.live2dPoseSummary
        assertEquals("unavailable", summary.rendererStatus)
        assertEquals("none", summary.rendererBackend)
        assertEquals(1, summary.renderMissingCount)
        assertEquals(0L, summary.renderedPixelCount)
        assertEquals(0L, summary.renderSuccessCount)
        assertTrue(
            "a mobile-live-live2d-render thread was created without a backend",
            mobileLive2dRenderThreads().size <= threadCountBefore
        )
    }

    @Test
    fun canvasPathDrawsFakeBackendPixels() {
        installFake(FakeLive2DRenderBackendFactory())
        val first = AndroidSceneCompositor.prepareCanvas(context, renderGraph())
        assertTrue(first.result.skippedKinds.contains("live2d"))
        awaitFrameReady()

        val second = AndroidSceneCompositor.prepareCanvas(context, renderGraph())
        val overlays = overlaysOf(second)
        assertEquals(1, overlays.size)
        assertExpectedPixels(overlays.single().bitmap)
        assertTrue(second.result.appliedKinds.contains("live2d"))
        assertFakeSummary(second.result.live2dPoseSummary)
    }

    @Test
    fun filterPathAddsFakeBackendImageFilter() {
        installFake(FakeLive2DRenderBackendFactory())
        val gl = FakeGlInterface()

        val first = AndroidSceneCompositor.applyToGlInterface(context, gl.proxy, renderGraph(), 1280, 720)
        assertEquals(0, gl.count("addFilter"))
        assertTrue(first.skippedKinds.contains("live2d"))
        awaitFrameReady()

        gl.reset()
        val second = AndroidSceneCompositor.applyToGlInterface(context, gl.proxy, renderGraph(), 1280, 720)
        assertEquals(1, gl.count("addFilter"))
        assertEquals(1, gl.count("clearFilters"))
        assertTrue(gl.calls.indexOf("clearFilters") < gl.calls.indexOf("addFilter"))
        assertTrue(gl.addedFilters.single() is ImageObjectFilterRender)
        assertTrue(second.appliedKinds.contains("live2d"))
        assertFakeSummary(second.live2dPoseSummary)

        val bitmap = AndroidLive2DRenderer.frameFor(context, NODE_ID, MODEL_URI, POSE_JSON)
        assertNotNull(bitmap)
        assertExpectedPixels(bitmap!!)
    }

    @Test
    fun backendFailureRemovesLive2DFromBothPathsAndRecordsFailure() {
        val factory = FakeLive2DRenderBackendFactory().apply { failure = IllegalStateException("injected") }
        installFake(factory)
        val gl = FakeGlInterface()

        AndroidSceneCompositor.prepareCanvas(context, renderGraph())
        awaitFrameReady()

        val canvas = AndroidSceneCompositor.prepareCanvas(context, renderGraph())
        assertTrue(overlaysOf(canvas).isEmpty())
        assertTrue(canvas.result.skippedKinds.contains("live2d"))
        val summary = canvas.result.live2dPoseSummary
        assertEquals("failed", summary.rendererStatus)
        assertEquals(1, summary.renderFailureCount)
        assertEquals(0L, summary.renderedPixelCount)

        gl.reset()
        val filter = AndroidSceneCompositor.applyToGlInterface(context, gl.proxy, renderGraph(), 1280, 720)
        assertEquals(0, gl.count("addFilter"))
        assertTrue(filter.skippedKinds.contains("live2d"))
    }

    @Test
    fun compositorReleaseDestroysBackendAndDropsFrames() {
        val factory = FakeLive2DRenderBackendFactory()
        installFake(factory)
        AndroidSceneCompositor.prepareCanvas(context, renderGraph())
        awaitFrameReady()
        assertEquals(1, overlaysOf(AndroidSceneCompositor.prepareCanvas(context, renderGraph())).size)

        AndroidSceneCompositor.release()
        awaitTrue("backend destroyed") { factory.destroyCount == 1 }
        assertEquals(1, factory.destroyCount)

        val after = AndroidSceneCompositor.prepareCanvas(context, renderGraph())
        assertTrue(overlaysOf(after).isEmpty())
        assertTrue(after.result.skippedKinds.contains("live2d"))
    }

    @Test
    fun vrmFrameReadyListenerAlsoFiresForLive2DFrames() {
        AndroidLive2DRenderer.installBackendFactoryForTest(FakeLive2DRenderBackendFactory())
        val calls = AtomicInteger(0)
        AndroidSceneCompositor.setVrmFrameReadyListener { calls.incrementAndGet() }
        AndroidSceneCompositor.prepareCanvas(context, renderGraph())
        awaitTrue("listener fired for a Live2D publish") { calls.get() >= 1 }
    }

    private companion object {
        const val NODE_ID = "live2d-1"
        const val MODEL_URI = "file:///models/avatar/avatar.model3.json"
        const val POSE_JSON =
            "{\"status\":\"active\",\"confidence\":1.0,\"expression\":\"neutral\"," +
                "\"parameters\":{\"ParamAngleX\":10.5,\"ParamMouthOpenY\":0.5}," +
                "\"lookAt\":{\"yaw\":0.0,\"pitch\":0.0}}"
    }
}
