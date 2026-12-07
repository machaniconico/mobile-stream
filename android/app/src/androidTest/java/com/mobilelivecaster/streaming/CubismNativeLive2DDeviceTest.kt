package com.mobilelivecaster.streaming

import android.content.Context
import android.graphics.Bitmap
import android.opengl.EGL14
import android.opengl.EGLContext
import android.opengl.EGLDisplay
import android.opengl.EGLSurface
import android.opengl.GLES20
import android.os.Debug
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.io.FileNotFoundException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutionException
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.zip.CRC32
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Real-device acceptance tests (criteria 41-55). The Haru fixture is pushed by
 * scripts/test-android-live2d-native.sh; a missing fixture fails every test.
 */
@RunWith(AndroidJUnit4::class)
class CubismNativeLive2DDeviceTest {
    private val context: Context get() = InstrumentationRegistry.getInstrumentation().targetContext
    private val fixtureRoot: File get() = File(context.cacheDir, "live2d-device-test")
    private val manifest: File get() = File(File(fixtureRoot, PACKAGE_NAME), MANIFEST_NAME)

    private class Frame(val bytes: ByteArray, val bitmap: Bitmap)

    private inner class Session<F : Any>(val backend: Live2DRenderBackend<F>, val executor: ExecutorService) {
        fun render(pose: String, uri: String = manifest.absolutePath): Live2DRenderOutcome<F> =
            executor.call { backend.render(Live2DRenderRequest("live2d-1", uri, pose, WIDTH, HEIGHT)) }

        fun destroy() = executor.call { backend.destroy() }
    }

    private val sessions = mutableListOf<Session<*>>()
    private val executors = mutableListOf<ExecutorService>()

    @Before
    fun requireFixture() {
        assertTrue("Haru fixture missing: ${manifest.absolutePath}", manifest.isFile)
    }

    @After
    fun releaseEverything() {
        sessions.forEach { runCatching { it.destroy() } }
        sessions.clear()
        executors.forEach { it.shutdownNow() }
        executors.clear()
        AndroidSceneCompositor.setVrmFrameReadyListener(null)
        AndroidLive2DRenderer.installBackendFactoryForTest(null)
        AndroidSceneCompositor.release()
        awaitRendererLeaseFree()
    }

    private fun newExecutor(): ExecutorService =
        Executors.newSingleThreadExecutor { Thread(it, "live2d-device-test") }.also { executors += it }

    private fun rawFactory() = { buffer: ByteBuffer, width: Int, height: Int ->
        val view = buffer.duplicate()
        view.clear()
        val bytes = ByteArray(width * height * 4)
        view.get(bytes)
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        bitmap.copyPixelsFromBuffer(ByteBuffer.wrap(bytes))
        Frame(bytes, bitmap)
    }

    private fun openRaw(root: File = fixtureRoot, executor: ExecutorService = newExecutor()): Session<Frame> {
        val backend = executor.call {
            CubismNativeLive2DBackend(
                CubismNativeLive2DJniBridge(),
                CubismNativeLive2DBitmapFactoryTextureDecoder(),
                root,
                CubismNativeLive2DLimits(),
                rawFactory()
            )
        }
        return Session(backend, executor).also { sessions += it }
    }

    private fun openBitmap(root: File = fixtureRoot, executor: ExecutorService = newExecutor()): Session<Bitmap> {
        val backend = executor.call {
            CubismNativeLive2DBackendFactory(
                CubismNativeLive2DJniBridge(),
                CubismNativeLive2DBitmapFactoryTextureDecoder(),
                root
            ).create()
        }
        return Session(backend, executor).also { sessions += it }
    }

    private fun closeSession(session: Session<*>) {
        session.destroy()
        sessions.remove(session)
    }

    private fun awaitRendererLeaseFree() {
        val executor = Executors.newSingleThreadExecutor()
        try {
            val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(15)
            while (true) {
                try {
                    executor.call {
                        val bridge = CubismNativeLive2DJniBridge()
                        bridge.destroyRenderer(bridge.createRenderer())
                    }
                    return
                } catch (error: IllegalStateException) {
                    if (System.nanoTime() > deadline) throw error
                    Thread.sleep(50)
                }
            }
        } finally {
            executor.shutdownNow()
        }
    }

    private fun pose(angleX: Double = 0.0, eye: Double = 1.0, extra: String = ""): String =
        """{"status":"active","confidence":1.0,"expression":"neutral","parameters":{"ParamAngleX":$angleX,""" +
            """"ParamEyeLOpen":$eye,"ParamEyeROpen":$eye$extra},"lookAt":{"yaw":0.0,"pitch":0.0}}"""

    private val p0 get() = pose()
    private val p1 get() = pose(angleX = 30.0)
    private val p2 get() = pose(eye = 0.0)

    private fun alpha(bytes: ByteArray, pixel: Int) = bytes[pixel * 4 + 3].toInt() and 0xFF
    private fun channel(bytes: ByteArray, pixel: Int, c: Int) = bytes[pixel * 4 + c].toInt() and 0xFF

    private fun countVisible(bitmap: Bitmap): Long {
        val pixels = IntArray(bitmap.width * bitmap.height)
        bitmap.getPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
        return pixels.count { (it ushr 24) > 8 }.toLong()
    }

    private fun differingPixels(a: ByteArray, b: ByteArray): List<Int> =
        (0 until WIDTH * HEIGHT).filter { p ->
            (0..3).any { c -> kotlin.math.abs(channel(a, p, c) - channel(b, p, c)) > 8 }
        }

    private fun crc(bitmap: Bitmap): Long {
        val buffer = ByteBuffer.allocate(bitmap.byteCount)
        bitmap.copyPixelsToBuffer(buffer)
        return CRC32().apply { update(buffer.array()) }.value
    }

    private fun copyPackage(label: String): File {
        val root = File(context.cacheDir, "live2d-device-test-work/$label").also {
            it.deleteRecursively()
            it.mkdirs()
        }
        File(fixtureRoot, PACKAGE_NAME).copyRecursively(File(root, PACKAGE_NAME), overwrite = true)
        return root
    }

    private fun mocPath(root: File): File {
        val dir = File(root, PACKAGE_NAME)
        val moc = JSONObject(File(dir, MANIFEST_NAME).readText()).getJSONObject("FileReferences").getString("Moc")
        return File(dir, moc)
    }

    private fun <T> ExecutorService.call(block: () -> T): T {
        val future = submit<T> { block() }
        try {
            return future.get(120, TimeUnit.SECONDS)
        } catch (error: ExecutionException) {
            throw error.cause ?: error
        }
    }

    @Test
    fun rendersVisiblePremultipliedPixelsForSampleModel() {
        val outcome = openRaw().render(p0)
        val frame = outcome.frame

        assertTrue("visible=${outcome.visiblePixelCount}", outcome.visiblePixelCount >= MIN_VISIBLE)
        assertEquals(countVisible(frame.bitmap), outcome.visiblePixelCount)
        for (pixel in 0 until WIDTH * HEIGHT) {
            val a = alpha(frame.bytes, pixel)
            for (c in 0..2) {
                assertTrue("pixel $pixel channel $c exceeds alpha", channel(frame.bytes, pixel, c) <= a + 1)
            }
        }
        assertEquals(0, alpha(frame.bytes, 0))
        assertEquals(0, alpha(frame.bytes, WIDTH - 1))
    }

    @Test
    fun renderIsDeterministicForIdenticalPose() {
        val session = openRaw()
        val first = session.render(p0).frame
        session.render(p1)
        val third = session.render(p0).frame

        assertArrayEquals(first.bytes, third.bytes)
    }

    @Test
    fun paramAngleXChangesPixels() {
        val session = openRaw()
        val a = session.render(p0).frame
        val b = session.render(p1).frame

        val changed = differingPixels(a.bytes, b.bytes).size
        assertTrue("changed=$changed", changed >= 1000)
    }

    @Test
    fun eyeOpenChangeIsConfinedToUpperHalf() {
        val session = openRaw()
        val open = session.render(p0).frame
        val closed = session.render(p2).frame

        val changed = differingPixels(open.bytes, closed.bytes)
        assertTrue("changed=${changed.size}", changed.size >= 50)
        val upper = changed.count { it / WIDTH < 384 }
        assertTrue("upper=$upper of ${changed.size}", upper * 100 >= changed.size * 95)
    }

    @Test
    fun unknownParameterIdsDoNotChangeAppliedCountOrPixels() {
        val session = openRaw()
        val base = session.render(p0)
        val withUnknown = session.render(pose(extra = ""","ParamDoesNotExist":1.0"""))

        assertEquals(3, base.appliedParameterCount)
        assertEquals(3, withUnknown.appliedParameterCount)
        assertArrayEquals(base.frame.bytes, withUnknown.frame.bytes)
    }

    @Test
    fun blankPoseRendersNeutralModel() {
        val outcome = openRaw().render("")

        assertEquals(0, outcome.appliedParameterCount)
        assertTrue("visible=${outcome.visiblePixelCount}", outcome.visiblePixelCount >= MIN_VISIBLE)
    }

    @Test
    fun destroyAndRecreateTwentyFiveCyclesWithoutLeak() {
        val bridge = CubismNativeLive2DJniBridge()
        System.gc()
        val heapBefore = Debug.getNativeHeapAllocatedSize()
        var allocationsAfterFive = -1L
        repeat(25) { cycle ->
            val session = openRaw()
            session.render(p0)
            session.render(p1)
            closeSession(session)
            if (cycle == 4) allocationsAfterFive = bridge.outstandingAllocationCount()
        }
        val allocationsAfterTwentyFive = bridge.outstandingAllocationCount()

        assertTrue("allocation counter unavailable", allocationsAfterFive >= 0)
        assertEquals(allocationsAfterFive, allocationsAfterTwentyFive)
        System.gc()
        val growth = Debug.getNativeHeapAllocatedSize() - heapBefore
        assertTrue("native heap grew by $growth bytes", growth < 16L shl 20)
    }

    @Test
    fun destroyDoesNotRecycleOrMutatePublishedBitmaps() {
        val first = openBitmap()
        val bitmapA = first.render(p0).frame
        val bitmapB = first.render(p1).frame
        val crcA = crc(bitmapA)
        val crcB = crc(bitmapB)
        closeSession(first)

        val second = openBitmap()
        second.render(p2)
        second.render(p1)

        assertFalse(bitmapA.isRecycled)
        assertFalse(bitmapB.isRecycled)
        assertEquals(crcA, crc(bitmapA))
        assertEquals(crcB, crc(bitmapB))
    }

    @Test
    fun corruptMocFailsWithInvalidInputAndRendererRecovers() {
        val mutations = listOf<Pair<String, (ByteArray) -> ByteArray>>(
            "empty" to { ByteArray(0) },
            "truncated" to { it.copyOf(4096) },
            "xor" to { original ->
                original.copyOf().also { for (i in 64 until 64 + 4096) it[i] = (it[i].toInt() xor 0xFF).toByte() }
            }
        )
        for ((label, mutate) in mutations) {
            val root = copyPackage("corrupt-$label")
            try {
                val moc = mocPath(root)
                moc.writeBytes(mutate(moc.readBytes()))
                val broken = openRaw(root)
                val error = assertThrows(label, IllegalArgumentException::class.java) {
                    broken.render(p0, File(File(root, PACKAGE_NAME), MANIFEST_NAME).absolutePath)
                }
                assertEquals(label, "invalid-input", AndroidVrmRenderFailureClassifier.codeFor(error))
                closeSession(broken)

                val healthy = openRaw()
                assertTrue(label, healthy.render(p0).visiblePixelCount >= MIN_VISIBLE)
                closeSession(healthy)
            } finally {
                root.deleteRecursively()
            }
        }
    }

    @Test
    fun missingTextureFailsWithModelNotFound() {
        val root = copyPackage("missing-texture")
        try {
            val texture = File(root, PACKAGE_NAME).walkTopDown().first { it.name == "texture_00.png" }
            assertTrue(texture.delete())
            val session = openRaw(root)
            val error = assertThrows(FileNotFoundException::class.java) {
                session.render(p0, File(File(root, PACKAGE_NAME), MANIFEST_NAME).absolutePath)
            }
            assertEquals("model-not-found", AndroidVrmRenderFailureClassifier.codeFor(error))
        } finally {
            sessions.toList().forEach { runCatching { closeSession(it) } }
            root.deleteRecursively()
        }
    }

    @Test
    fun compositorCanvasPathPublishesRealBackendFrameAndEvidence() {
        val factory = CubismNativeLive2DBackendFactory(
            CubismNativeLive2DJniBridge(),
            CubismNativeLive2DBitmapFactoryTextureDecoder(),
            fixtureRoot
        )
        val frameReady = CountDownLatch(1)
        AndroidLive2DRenderer.installBackendFactoryForTest(factory)
        AndroidSceneCompositor.setVrmFrameReadyListener { frameReady.countDown() }
        val graph = renderGraph()

        AndroidSceneCompositor.prepareCanvas(context, graph)
        assertTrue("no frame within 60s", frameReady.await(60, TimeUnit.SECONDS))
        val composition = AndroidSceneCompositor.prepareCanvas(context, graph)

        val field = AndroidSceneCompositor.CanvasComposition::class.java.getDeclaredField("overlays")
        field.isAccessible = true
        @Suppress("UNCHECKED_CAST")
        val overlays = field.get(composition) as List<CanvasOverlayItem>
        assertEquals(1, overlays.size)
        val bitmap = overlays.single().bitmap
        assertEquals(WIDTH, bitmap.width)
        assertEquals(HEIGHT, bitmap.height)
        assertTrue(countVisible(bitmap) > 0)

        val summary = composition.result.live2dPoseSummary
        assertEquals("cubism-native-opengles", summary.rendererBackend)
        assertEquals("ready", summary.rendererStatus)
        assertTrue(summary.renderedPixelCount > 0)
        assertTrue(summary.poseAppliedSourceCount > 0)
        assertEquals(live2DNativeSdkStatus().mode, summary.sdkMode)
    }

    private fun renderGraph(): String {
        val node = JSONObject()
            .put("id", "live2d-1")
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
                    .put("modelJsonUri", "file://" + manifest.absolutePath)
                    .put("live2dRuntimePoseJson", p0)
            )
        return JSONArray().put(node).toString()
    }

    @Test
    fun productionProviderReturnsCubismFactoryOnSdkBuild() {
        assertEquals("cubism-native-opengles", Live2DProductionBackendProvider.create(context)?.backendName)
    }

    @Test
    fun secondRendererWhileOneIsAliveFailsWithRendererState() {
        val executor = newExecutor()
        val first = openBitmap(executor = executor)
        val error = assertThrows(IllegalStateException::class.java) { openBitmap(executor = executor) }
        assertEquals("renderer-state", AndroidVrmRenderFailureClassifier.codeFor(error))

        closeSession(first)
        val third = openBitmap(executor = executor)
        assertTrue(third.render(p0).visiblePixelCount >= MIN_VISIBLE)
    }

    @Test
    fun foreignThreadCallsFailWithoutCorruptingRenderer() {
        val owner = newExecutor()
        val foreign = newExecutor()
        val session = openRaw(executor = owner)
        session.render(p0)
        val request = Live2DRenderRequest("live2d-1", manifest.absolutePath, p0, WIDTH, HEIGHT)

        assertThrows(IllegalStateException::class.java) { foreign.call { session.backend.render(request) } }
        assertThrows(IllegalStateException::class.java) { foreign.call { session.backend.destroy() } }

        assertTrue(session.render(p0).visiblePixelCount >= MIN_VISIBLE)
        closeSession(session)
        val again = openRaw(executor = owner)
        assertTrue(again.render(p0).visiblePixelCount >= MIN_VISIBLE)
    }

    @Test
    fun coexistsWithAnotherEglContextInProcess() {
        val other = newExecutor()
        var display: EGLDisplay = EGL14.EGL_NO_DISPLAY
        var eglContext: EGLContext = EGL14.EGL_NO_CONTEXT
        var surface: EGLSurface = EGL14.EGL_NO_SURFACE
        other.call {
            display = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
            val version = IntArray(2)
            assertTrue(EGL14.eglInitialize(display, version, 0, version, 1))
            val configAttributes = intArrayOf(
                EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT,
                EGL14.EGL_SURFACE_TYPE, EGL14.EGL_PBUFFER_BIT,
                EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8, EGL14.EGL_ALPHA_SIZE, 8,
                EGL14.EGL_NONE
            )
            val configs = arrayOfNulls<android.opengl.EGLConfig>(1)
            val count = IntArray(1)
            assertTrue(EGL14.eglChooseConfig(display, configAttributes, 0, configs, 0, 1, count, 0))
            assertEquals(1, count[0])
            eglContext = EGL14.eglCreateContext(
                display, configs[0], EGL14.EGL_NO_CONTEXT,
                intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE), 0
            )
            assertNotNull(eglContext)
            assertTrue(eglContext != EGL14.EGL_NO_CONTEXT)
            surface = EGL14.eglCreatePbufferSurface(
                display, configs[0], intArrayOf(EGL14.EGL_WIDTH, 16, EGL14.EGL_HEIGHT, 16, EGL14.EGL_NONE), 0
            )
            assertTrue(surface != EGL14.EGL_NO_SURFACE)
            assertTrue(EGL14.eglMakeCurrent(display, surface, surface, eglContext))
            GLES20.glClearColor(0f, 0f, 0f, 1f)
            GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT)
        }
        try {
            val live2d = openRaw()
            assertTrue(live2d.render(p0).visiblePixelCount >= MIN_VISIBLE)
            closeSession(live2d)

            other.call {
                assertTrue(EGL14.eglMakeCurrent(display, surface, surface, eglContext))
                GLES20.glClearColor(0.25f, 0.5f, 0.75f, 1f)
                GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT)
                val pixel = ByteBuffer.allocateDirect(4).order(ByteOrder.nativeOrder())
                GLES20.glReadPixels(0, 0, 1, 1, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, pixel)
                assertEquals(0, GLES20.glGetError())
                assertEquals(64.0, (pixel.get(0).toInt() and 0xFF).toDouble(), 1.0)
                assertEquals(128.0, (pixel.get(1).toInt() and 0xFF).toDouble(), 1.0)
                assertEquals(191.0, (pixel.get(2).toInt() and 0xFF).toDouble(), 1.0)
            }
        } finally {
            other.call {
                EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
                EGL14.eglDestroySurface(display, surface)
                EGL14.eglDestroyContext(display, eglContext)
            }
        }
    }

    private companion object {
        const val PACKAGE_NAME = "live2d-package-haru-00000000-0000-4000-8000-000000000001"
        const val MANIFEST_NAME = "Haru.model3.json"
        const val WIDTH = 512
        const val HEIGHT = 768
        const val MIN_VISIBLE = 7864L
    }
}
