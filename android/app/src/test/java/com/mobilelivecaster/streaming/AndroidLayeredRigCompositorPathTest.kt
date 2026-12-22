package com.mobilelivecaster.streaming

import android.app.Application
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.opengl.GLES30 as GL
import com.pedro.library.view.GlInterface
import java.io.File
import java.lang.reflect.Proxy
import java.nio.Buffer
import java.nio.ByteBuffer
import java.util.Collections
import java.util.IdentityHashMap
import java.util.concurrent.CancellationException
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * SPEC §4.10 L-1〜L-26(Robolectric)。
 * L-27 は既存 3 クラス(AndroidLive2DCompositorPathTest / AndroidSceneCompositorCanvasRenderingTest /
 * AndroidLayeredRigGlesRendererTest)の無変更全件 PASS で担保する。
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = Application::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AndroidLayeredRigCompositorPathTest {
    private val context: Context get() = RuntimeEnvironment.getApplication()
    private val frameReady = AtomicInteger(0)
    private val clock = AtomicLong(1_000_000L)
    private val loader = FakeLoader()
    private val backend = FakeBackendFactory(loader)

    @After
    fun tearDown() {
        loader.gate?.countDown()
        backend.renderGate?.countDown()
        AndroidSceneCompositor.setVrmFrameReadyListener(null)
        AndroidLayeredRigRuntime.installForTest(null, null, null)
        AndroidSceneCompositor.release()
    }

    // ---------------------------------------------------------------------------------------------
    // L-1
    // ---------------------------------------------------------------------------------------------

    @Test
    fun graphWithoutRigCreatesNoWorkerThreadAndNotRequired() {
        install()
        val threadsBefore = rigThreads().size
        val graph = graph(node("text-1", "text", 2, payload("text" to q("hello"))))

        val canvas = AndroidSceneCompositor.prepareCanvas(context, graph)
        assertEquals(AndroidLayeredRigSummary(), canvas.result.layeredRigSummary)

        val gl = FakeGlInterface()
        val filter = AndroidSceneCompositor.applyToGlInterface(context, gl.proxy, graph, OUTPUT_WIDTH, OUTPUT_HEIGHT)
        assertEquals(AndroidLayeredRigSummary(), filter.layeredRigSummary)

        assertTrue("a mobile-live-layered-rig thread was created without a rig node", rigThreads().size <= threadsBefore)
        assertTrue(loader.directories.isEmpty())
    }

    // ---------------------------------------------------------------------------------------------
    // L-2
    // ---------------------------------------------------------------------------------------------

    @Test
    fun canvasPathSkipsUntilFirstFrameThenDrawsRig() {
        install()
        val graph = graph(rigNode(entries = rigEntries("rig-a", pose = arrayOf("headYaw" to 0.5, "mouthOpen" to 0.25))))

        backend.renderGate = CountDownLatch(1)
        try {
            val first = AndroidSceneCompositor.prepareCanvas(context, graph)
            assertTrue(first.result.skippedKinds.contains("layered-rig"))
            assertEquals("loading", first.result.layeredRigSummary.status)
            assertEquals("canvas", first.result.layeredRigSummary.path)
            backend.renderGate?.countDown()
            awaitTrue("frame-ready notification") { frameReady.get() >= 1 }
        } finally {
            backend.renderGate?.countDown()
            backend.renderGate = null
        }

        val second = prepareReady(graph)
        val overlays = overlaysOf(second)
        assertEquals(1, overlays.size)
        val bitmap = overlays.single().bitmap
        assertEquals(384, bitmap.width)
        assertEquals(384, bitmap.height)
        assertEquals(colorFor("rig-a", AndroidLayeredRigPose(headYaw = 0.5f, mouthOpen = 0.25f)), bitmap.getPixel(192, 192))
        assertEquals(0, bitmap.getPixel(0, 0).ushr(24))
        assertTrue(second.result.appliedKinds.contains("layered-rig"))
        assertEquals("ready", second.result.layeredRigSummary.status)
        assertEquals(1, second.result.layeredRigSummary.renderedSourceCount)
    }

    // ---------------------------------------------------------------------------------------------
    // L-3 / L-4
    // ---------------------------------------------------------------------------------------------

    @Test
    fun canvasPathPassesLeftAndRightBlinkIndependently() {
        install()
        val graph = graph(rigNode(entries = rigEntries("rig-a", pose = arrayOf("blinkL" to 1.0, "blinkR" to 0.0))))
        prepareReady(graph)
        val pose = backend.poses.last()
        assertEquals(1f, pose.eyeBlinkL, 1e-6f)
        assertEquals(0f, pose.eyeBlinkR, 1e-6f)
    }

    @Test
    fun canvasPathCommonBlinkFallback() {
        install()
        val graph = graph(rigNode(entries = rigEntries("rig-a", pose = arrayOf("blink" to 0.6))))
        prepareReady(graph)
        val pose = backend.poses.last()
        assertEquals(0.6f, pose.eyeBlinkL, 1e-6f)
        assertEquals(0.6f, pose.eyeBlinkR, 1e-6f)
    }

    @Test
    fun canvasNodeReplacementWithSamePackageStartsAtRest() {
        install()
        fun scene(id: String, yaw: Double) =
            graph(rigNode(id = id, entries = rigEntries("rig-a", pose = arrayOf("headYaw" to yaw))))
        val first = prepareReady(scene("first", 0.0))
        val source = checkNotNull(rigOverlays(first).single().rigFrameSource)
        clock.addAndGet(66L)
        AndroidSceneCompositor.prepareCanvas(context, scene("first", 1.0))
        awaitTrue("first head movement rendered") { backend.poses.lastOrNull()?.headYaw == 1f }
        clock.addAndGet(66L)
        awaitTrue("sway follow-up rendered") { backend.sways.any { !it.isZero } }

        clock.addAndGet(66L)
        prepareReady(scene("second", -1.0))
        assertNull(source.latestFrame())
        assertEquals(listOf("rig-a"), loader.directories.toList())
        assertEquals(RigSway.zero, backend.sways.last())
        assertEquals(-1f, backend.poses.last().headYaw, 0f)
    }

    // ---------------------------------------------------------------------------------------------
    // L-5
    // ---------------------------------------------------------------------------------------------

    @Test
    fun prepareCanvasDoesNotBlockOnBusyWorker() {
        install()
        val graph = graph(rigNode(entries = rigEntries("rig-a")))
        backend.renderGate = CountDownLatch(1)
        AndroidSceneCompositor.prepareCanvas(context, graph)
        assertTrue("worker never entered render", backend.renderEntered.await(5, TimeUnit.SECONDS))

        repeat(10) {
            val start = System.nanoTime()
            AndroidSceneCompositor.prepareCanvas(context, graph)
            val elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start)
            assertTrue("prepareCanvas blocked for ${elapsedMs}ms", elapsedMs < 1_000)
        }
    }

    // ---------------------------------------------------------------------------------------------
    // L-6 / L-7 / L-8 / L-9 / L-10 / L-11 / L-12 / L-13
    // ---------------------------------------------------------------------------------------------

    @Test
    fun filterPathSkipsUntilModelThenAddsRigFilter() {
        install()
        val graph = graph(rigNode(entries = rigEntries("rig-a")))
        val gl = FakeGlInterface()

        val first = AndroidSceneCompositor.applyToGlInterface(context, gl.proxy, graph, OUTPUT_WIDTH, OUTPUT_HEIGHT)
        assertEquals(0, gl.count("addFilter"))
        assertTrue(first.skippedKinds.contains("layered-rig"))
        assertEquals("root-encoder", first.layeredRigSummary.path)
        awaitTrue("model-loaded notification") { frameReady.get() >= 1 }

        gl.reset()
        val second = AndroidSceneCompositor.applyToGlInterface(context, gl.proxy, graph, OUTPUT_WIDTH, OUTPUT_HEIGHT)
        assertEquals(1, gl.count("clearFilters"))
        assertEquals(1, gl.count("addFilter"))
        assertTrue(gl.calls.indexOf("clearFilters") < gl.calls.indexOf("addFilter"))
        assertTrue(gl.addedFilters.single() is AndroidLayeredRigFilterRender)
        assertTrue(second.appliedKinds.contains("layered-rig"))
        assertEquals("the RootEncoder path must never create a worker backend", 0, backend.createCount.get())
    }

    @Test
    fun filterPathPoseOnlyUpdateTouchesNoGlInterfaceMethod() {
        install()
        val gl = FakeGlInterface()
        val filter = attachRig(gl, graph(rigNode(entries = rigEntries("rig-a", pose = arrayOf("headYaw" to 0.25)))))

        gl.reset()
        val result = AndroidSceneCompositor.applyToGlInterface(
            context, gl.proxy,
            graph(rigNode(entries = rigEntries("rig-a", pose = arrayOf("headYaw" to 0.75)))),
            OUTPUT_WIDTH, OUTPUT_HEIGHT,
        )
        assertTrue(gl.calls.toString(), gl.calls.isEmpty())
        assertEquals(0.75f, filter.core.latestInput().pose.headYaw, 1e-6f)
        assertTrue(result.appliedKinds.contains("layered-rig"))
    }

    @Test
    fun filterPathNodeReplacementWithSamePackageStartsAtRest() {
        val stub = StubGl()
        install(filterGl = stub)
        val gl = FakeGlInterface()
        fun scene(id: String, yaw: Double) =
            graph(rigNode(id = id, entries = rigEntries("rig-a", pose = arrayOf("headYaw" to yaw))))
        val first = attachRig(gl, scene("first", 0.0)).core
        first.onInit()
        first.compositeOnto(31, OUTPUT_WIDTH, OUTPUT_HEIGHT)

        AndroidSceneCompositor.applyToGlInterface(context, gl.proxy, scene("first", 1.0), OUTPUT_WIDTH, OUTPUT_HEIGHT)
        first.compositeOnto(31, OUTPUT_WIDTH, OUTPUT_HEIGHT)
        clock.addAndGet(66L)
        stub.swayOffsets.clear()
        first.compositeOnto(31, OUTPUT_WIDTH, OUTPUT_HEIGHT)
        assertTrue(stub.swayOffsets.any { (x, y) -> x != 0f || y != 0f })

        gl.reset()
        AndroidSceneCompositor.applyToGlInterface(context, gl.proxy, scene("second", -1.0), OUTPUT_WIDTH, OUTPUT_HEIGHT)
        val replacement = gl.addedFilters.filterIsInstance<AndroidLayeredRigFilterRender>().single().core
        assertNotSame(first, replacement)
        assertEquals(listOf("rig-a"), loader.directories.toList())
        first.onRelease()
        replacement.onInit()
        stub.swayOffsets.clear()
        clock.addAndGet(66L)
        replacement.compositeOnto(31, OUTPUT_WIDTH, OUTPUT_HEIGHT)
        assertEquals(-1f, replacement.latestInput().pose.headYaw, 0f)
        assertEquals(listOf(0f to 0f), stub.swayOffsets)
    }

    @Test
    fun filterPathTransformOnlyUpdateUsesFastPath() {
        install()
        val gl = FakeGlInterface()
        val entries = rigEntries("rig-a")
        val filter = attachRig(gl, graph(rigNode(entries = entries)))

        gl.reset()
        AndroidSceneCompositor.applyToGlInterface(
            context, gl.proxy,
            graph(rigNode(entries = entries, transform = transformJson(x = 0.125, rotation = 15.0, opacity = 0.5))),
            OUTPUT_WIDTH, OUTPUT_HEIGHT,
        )
        assertTrue(gl.calls.toString(), gl.calls.isEmpty())
        assertEquals(
            ResolvedOverlayTransform(0.125f, 0.25f, 0.25f, 0.5f, 15f, 0.5f),
            filter.core.latestInput().transform,
        )
        assertEquals(OUTPUT_WIDTH, filter.core.latestInput().outputWidth)
        assertEquals(OUTPUT_HEIGHT, filter.core.latestInput().outputHeight)
    }

    @Test
    fun fastPathIgnoresPayloadKeyOrder() {
        install()
        val gl = FakeGlInterface()
        val filter = attachRig(gl, graph(rigNode(entries = rigEntries("rig-a", pose = arrayOf("headYaw" to 0.25, "mouthOpen" to 0.5)))))

        gl.reset()
        val reordered = rigEntries("rig-a", pose = arrayOf("headYaw" to 0.5, "mouthOpen" to 0.75)).reversed()
        AndroidSceneCompositor.applyToGlInterface(
            context, gl.proxy, graph(rigNode(entries = reordered)), OUTPUT_WIDTH, OUTPUT_HEIGHT,
        )
        assertTrue(gl.calls.toString(), gl.calls.isEmpty())
        assertEquals(0.5f, filter.core.latestInput().pose.headYaw, 1e-6f)
    }

    @Test
    fun structureChangeRebuildsWithNewFilterInstance() {
        install()
        val gl = FakeGlInterface()
        val rig = rigEntries("rig-a")
        val textNode = node("text-1", "text", 3, payload("text" to q("hello")))
        val firstFilter = attachRig(gl, graph(rigNode(entries = rig)))

        // 1) text ノード追加
        gl.reset()
        AndroidSceneCompositor.applyToGlInterface(
            context, gl.proxy, graph(rigNode(entries = rig), textNode), OUTPUT_WIDTH, OUTPUT_HEIGHT,
        )
        assertEquals(1, gl.count("clearFilters"))
        val afterAdd = gl.addedFilters.filterIsInstance<AndroidLayeredRigFilterRender>().single()
        assertNotSame(firstFilter, afterAdd)

        // 2) order 変更
        gl.reset()
        AndroidSceneCompositor.applyToGlInterface(
            context, gl.proxy, graph(rigNode(order = 4, entries = rig), textNode), OUTPUT_WIDTH, OUTPUT_HEIGHT,
        )
        assertEquals(1, gl.count("clearFilters"))
        val afterOrder = gl.addedFilters.filterIsInstance<AndroidLayeredRigFilterRender>().single()
        assertNotSame(afterAdd, afterOrder)

        // 3) packageHash 変更(バインディングが変わるのでモデルの再ロード後に取り付く)
        val hashed = rigEntries("rig-a", hash = "a".repeat(64))
        val afterHash = attachRig(gl, graph(rigNode(order = 4, entries = hashed), textNode))
        assertEquals(1, gl.count("clearFilters"))
        assertNotSame(afterOrder, afterHash)
    }

    @Test
    fun newGlInterfaceInstanceForcesFullPath() {
        install()
        val graph = graph(rigNode(entries = rigEntries("rig-a")))
        val first = FakeGlInterface()
        attachRig(first, graph)

        val second = FakeGlInterface()
        AndroidSceneCompositor.applyToGlInterface(context, second.proxy, graph, OUTPUT_WIDTH, OUTPUT_HEIGHT)
        assertEquals(1, second.count("clearFilters"))
        assertEquals(1, second.count("addFilter"))
    }

    @Test
    fun fastPathDisabledWhenSceneHasLive2DOrVrm() {
        install()
        val live2d = node(
            "live2d-1", "live2d", 3,
            payload(
                "modelJsonUri" to q("file:///models/avatar/avatar.model3.json"),
                "live2dRuntimePoseJson" to q("{\"status\":\"active\"}"),
            ),
        )
        val graph = graph(rigNode(entries = rigEntries("rig-a")), live2d)
        val gl = FakeGlInterface()
        attachRig(gl, graph)

        gl.reset()
        AndroidSceneCompositor.applyToGlInterface(context, gl.proxy, graph, OUTPUT_WIDTH, OUTPUT_HEIGHT)
        assertEquals(1, gl.count("clearFilters"))
        gl.reset()
        AndroidSceneCompositor.applyToGlInterface(context, gl.proxy, graph, OUTPUT_WIDTH, OUTPUT_HEIGHT)
        assertEquals(1, gl.count("clearFilters"))
    }

    @Test
    fun fastPathDisabledWhenAnotherOverlayWasSkipped() {
        install()
        val missingImage = node(
            "image-1", "image", 3,
            payload("imageUri" to q("file:///nonexistent/layered-rig-missing.png")),
        )
        val graph = graph(rigNode(entries = rigEntries("rig-a")), missingImage)
        val gl = FakeGlInterface()
        attachRig(gl, graph)

        gl.reset()
        val result = AndroidSceneCompositor.applyToGlInterface(context, gl.proxy, graph, OUTPUT_WIDTH, OUTPUT_HEIGHT)
        assertEquals(1, gl.count("clearFilters"))
        assertTrue(result.skippedKinds.contains("image"))
    }

    // ---------------------------------------------------------------------------------------------
    // L-14 / L-15 / L-16
    // ---------------------------------------------------------------------------------------------

    @Test
    fun filterPathReportsReadyAfterGlInit() {
        val stub = StubGl()
        install(filterGl = stub)
        val graph = graph(rigNode(entries = rigEntries("rig-a")))
        val gl = FakeGlInterface()
        val filter = attachRig(gl, graph)

        filter.core.onInit()
        val result = AndroidSceneCompositor.applyToGlInterface(context, gl.proxy, graph, OUTPUT_WIDTH, OUTPUT_HEIGHT)
        val summary = result.layeredRigSummary
        assertEquals("ready", summary.status)
        assertEquals(1, summary.renderedSourceCount)
        assertTrue(summary.eglGeneration >= 1L)
    }

    @Test
    fun gpuUnsupportedIsFailClosedAndOtherSourcesContinue() {
        val stub = StubGl().apply { gles3 = false }
        install(filterGl = stub)
        val graph = rigTextSolidGraph()
        val gl = FakeGlInterface()
        val filter = attachRig(gl, graph)

        val before = frameReady.get()
        filter.core.onInit()
        awaitTrue("GPU-failure notification") { frameReady.get() >= before + 1 }

        gl.reset()
        val result = AndroidSceneCompositor.applyToGlInterface(context, gl.proxy, graph, OUTPUT_WIDTH, OUTPUT_HEIGHT)
        assertTrue(result.skippedKinds.contains("layered-rig"))
        assertEquals("E_RIG_GPU_UNSUPPORTED", result.layeredRigSummary.failureCode)
        assertEquals("failed", result.layeredRigSummary.status)
        assertTrue(result.appliedKinds.contains("solid"))
        assertTrue(result.appliedKinds.contains("text"))
        assertEquals(2, gl.count("addFilter"))
    }

    @Test
    fun gpuFailureRetriesAfterBackoff() {
        val stub = StubGl().apply { gles3 = false }
        install(filterGl = stub)
        clock.set(10_000L)
        val graph = rigTextSolidGraph()
        val gl = FakeGlInterface()
        val filter = attachRig(gl, graph)
        val before = frameReady.get()
        filter.core.onInit()
        awaitTrue("GPU-failure notification") { frameReady.get() >= before + 1 }

        clock.set(12_999L)
        gl.reset()
        AndroidSceneCompositor.applyToGlInterface(context, gl.proxy, graph, OUTPUT_WIDTH, OUTPUT_HEIGHT)
        assertFalse(gl.addedFilters.any { it is AndroidLayeredRigFilterRender })

        clock.set(13_000L)
        gl.reset()
        AndroidSceneCompositor.applyToGlInterface(context, gl.proxy, graph, OUTPUT_WIDTH, OUTPUT_HEIGHT)
        assertTrue(gl.addedFilters.any { it is AndroidLayeredRigFilterRender })
    }

    // ---------------------------------------------------------------------------------------------
    // L-17 / L-18 / L-19 / L-20 / L-21
    // ---------------------------------------------------------------------------------------------

    @Test
    fun invalidPackageIsFailClosedOnBothPaths() {
        install()
        loader.failure = LayeredRigLoadException("E_PNG_IHDR_MISMATCH")
        val graph = graph(
            rigNode(entries = rigEntries("rig-a")),
            node("text-1", "text", 3, payload("text" to q("hello"))),
        )

        AndroidSceneCompositor.prepareCanvas(context, graph)
        awaitTrue("failure notification") { frameReady.get() >= 1 }
        val canvas = AndroidSceneCompositor.prepareCanvas(context, graph)
        assertTrue(canvas.result.skippedKinds.contains("layered-rig"))
        assertEquals("E_PNG_IHDR_MISMATCH", canvas.result.layeredRigSummary.failureCode)
        assertEquals("failed", canvas.result.layeredRigSummary.status)
        assertTrue(canvas.result.appliedKinds.contains("text"))
        assertFalse(canvas.result.parseFailed)

        val gl = FakeGlInterface()
        val filter = AndroidSceneCompositor.applyToGlInterface(context, gl.proxy, graph, OUTPUT_WIDTH, OUTPUT_HEIGHT)
        assertTrue(filter.skippedKinds.contains("layered-rig"))
        assertEquals("E_PNG_IHDR_MISMATCH", filter.layeredRigSummary.failureCode)
        assertEquals("failed", filter.layeredRigSummary.status)
        assertTrue(filter.appliedKinds.contains("text"))
        assertFalse(filter.parseFailed)
        assertEquals(1, gl.count("addFilter"))
    }

    @Test
    fun invalidPayloadIsFailClosedWithoutStartingLoad() {
        install()
        val cases = listOf(
            "missing packageDirectory" to (listOf("headYaw" to "0.1") to "E_RIG_PAYLOAD_PACKAGE_DIR"),
            "outside packages root" to
                (listOf("packageDirectory" to q("/sdcard/layered-rig-packages/rig-a")) to "E_RIG_PAYLOAD_PACKAGE_DIR"),
            "malformed packageHash" to
                (listOf("packageDirectory" to q(packagePath("rig-a")), "packageHash" to q("XYZ")) to
                    "E_RIG_PAYLOAD_PACKAGE_HASH"),
        )
        for ((label, spec) in cases) {
            val (entries, code) = spec
            val graph = graph(
                rigNode(entries = entries),
                node("text-1", "text", 3, payload("text" to q("hello"))),
            )
            val canvas = AndroidSceneCompositor.prepareCanvas(context, graph)
            assertTrue(label, canvas.result.skippedKinds.contains("layered-rig"))
            assertEquals(label, code, canvas.result.layeredRigSummary.failureCode)
            assertTrue(label, canvas.result.appliedKinds.contains("text"))

            val gl = FakeGlInterface()
            val filter = AndroidSceneCompositor.applyToGlInterface(context, gl.proxy, graph, OUTPUT_WIDTH, OUTPUT_HEIGHT)
            assertTrue(label, filter.skippedKinds.contains("layered-rig"))
            assertEquals(label, code, filter.layeredRigSummary.failureCode)
            assertTrue(label, filter.appliedKinds.contains("text"))
        }
        Thread.sleep(100)
        assertTrue("loader must not be called: ${loader.directories}", loader.directories.isEmpty())
    }

    @Test
    fun secondRigNodeIsIgnoredWithSourceLimit() {
        install()
        val graph = graph(
            rigNode(id = "rig-1", order = 2, entries = rigEntries("rig-a")),
            rigNode(id = "rig-2", order = 3, entries = rigEntries("rig-b")),
        )
        val composition = prepareReady(graph)
        val summary = composition.result.layeredRigSummary
        assertEquals(2, summary.sourceCount)
        assertEquals(1, summary.ignoredSourceCount)
        assertTrue(composition.result.skippedKinds.contains("layered-rig"))
        assertTrue(composition.result.appliedKinds.contains("layered-rig"))
        assertEquals(listOf("rig-a"), loader.directories.distinct())
    }

    @Test
    fun underlayRigIsSkippedWithoutLoading() {
        install()
        val graph = graph(
            node("screen-1", "screen", 5),
            rigNode(order = 1, entries = rigEntries("rig-a")),
        )
        val composition = AndroidSceneCompositor.prepareCanvas(context, graph)
        assertTrue(composition.result.skippedKinds.contains("layered-rig"))
        assertEquals(0, composition.result.layeredRigSummary.sourceCount)
        Thread.sleep(100)
        assertTrue(loader.directories.isEmpty())
    }

    @Test
    fun invalidPoseFieldsDoNotHideRig() {
        install()
        // 標準 JSON として有効だが数値ではない値だけを使う(生の NaN / Infinity リテラルは org.json が拒否する)。
        val entries = rigEntries("rig-a") + listOf(
            "headYaw" to q("not-a-number"),
            "headPitch" to "true",
            "headRoll" to "null",
            "mouthOpen" to q("NaN"),
            "blink" to "{}",
            "blinkL" to "[]",
            "breathing" to q("bad"),
        )
        val graph = graph(rigNode(entries = entries))
        val composition = prepareReady(graph)
        assertFalse(composition.result.parseFailed)
        assertTrue(composition.result.appliedKinds.contains("layered-rig"))
        assertEquals(7, composition.result.layeredRigSummary.invalidPoseFieldCount)
        val pose = backend.poses.last()
        assertEquals(0f, pose.headYaw, 0f)
        assertEquals(0f, pose.headPitch, 0f)
        assertEquals(0f, pose.headRoll, 0f)
        assertEquals(0f, pose.mouthOpen, 0f)
        assertEquals(0f, pose.eyeBlinkL, 0f)
        assertEquals(0f, pose.eyeBlinkR, 0f)
        assertEquals(0f, pose.breath, 0f)
    }

    // ---------------------------------------------------------------------------------------------
    // L-22 / L-23 / L-24 / L-25 / L-26
    // ---------------------------------------------------------------------------------------------

    @Test
    fun compositorReleaseStopsRigAndDropsFrames() {
        install()
        val graph = graph(rigNode(entries = rigEntries("rig-a")))
        val composition = prepareReady(graph)
        val source = checkNotNull(rigOverlays(composition).single().rigFrameSource)
        assertNotNull(source.latestFrame())
        val filter = attachRig(FakeGlInterface(), graph)

        AndroidSceneCompositor.release()
        awaitTrue("backend destroyed") { backend.destroyCount.get() == 1 }
        assertEquals(1, backend.destroyCount.get())
        assertNull(source.latestFrame())
        assertTrue(filter.core.isReleased)

        val after = AndroidSceneCompositor.prepareCanvas(context, graph)
        assertTrue(after.result.skippedKinds.contains("layered-rig"))
        assertTrue(rigOverlays(after).isEmpty())
    }

    @Test
    fun releaseDuringLoadPublishesNothing() {
        install()
        val graph = graph(rigNode(entries = rigEntries("rig-a")))
        loader.gate = CountDownLatch(1)
        AndroidSceneCompositor.prepareCanvas(context, graph)
        assertTrue("loader never entered", loader.entered.await(5, TimeUnit.SECONDS))

        AndroidSceneCompositor.release()
        loader.gate?.countDown()
        Thread.sleep(300)
        assertEquals(0, backend.renderCount.get())
        assertFalse(AndroidLayeredRigRuntime.workerEvidence().framePublished)

        backend.renderGate = CountDownLatch(1)
        try {
            val next = AndroidSceneCompositor.prepareCanvas(context, graph)
            assertTrue(next.result.skippedKinds.contains("layered-rig"))
            assertEquals("loading", next.result.layeredRigSummary.status)
        } finally {
            backend.renderGate?.countDown()
            backend.renderGate = null
        }
    }

    @Test
    fun sceneReplacementWithDifferentPackageDropsOldFrames() {
        install()
        val graphA = graph(rigNode(entries = rigEntries("rig-a")))
        val graphB = graph(rigNode(entries = rigEntries("rig-b")))
        val compositionA = prepareReady(graphA)
        val sourceA = checkNotNull(rigOverlays(compositionA).single().rigFrameSource)
        assertNotNull(sourceA.latestFrame())

        AndroidSceneCompositor.prepareCanvas(context, graphB)
        assertNull("the previous package's frames must be dropped", sourceA.latestFrame())

        val compositionB = prepareReady(graphB)
        val bitmap = rigOverlays(compositionB).single().bitmap
        assertEquals(colorFor("rig-b", AndroidLayeredRigPose()), bitmap.getPixel(192, 192))
        assertEquals("ready", compositionB.result.layeredRigSummary.status)
    }

    @Test
    fun frameReadyListenerFiresForRigTransitionsButNotEveryFrame() {
        install()
        fun graphWithYaw(yaw: Double) =
            graph(rigNode(entries = rigEntries("rig-a", pose = arrayOf("headYaw" to yaw))))

        prepareReady(graphWithYaw(0.0))
        assertTrue(frameReady.get() >= 1)
        Thread.sleep(250) // ready 確定時の追加描画を出し切る
        val notified = frameReady.get()

        val renderBase = backend.renderCount.get()
        for (step in 1..10) {
            clock.addAndGet(66L)
            AndroidSceneCompositor.prepareCanvas(context, graphWithYaw(step / 16.0))
            awaitTrue("render #$step") { backend.renderCount.get() >= renderBase + step }
        }
        Thread.sleep(150)
        assertEquals("per-frame publishes must not notify", notified, frameReady.get())
    }

    @Test
    fun summaryStringMentionsRigOnlyWhenPresent() {
        install()
        val withRig = prepareReady(graph(rigNode(entries = rigEntries("rig-a"))))
        assertTrue(withRig.result.summary, withRig.result.summary.contains("Layered rig ready 1/1, failure none"))

        val withoutRig = AndroidSceneCompositor.prepareCanvas(
            context, graph(node("text-1", "text", 2, payload("text" to q("hello")))),
        )
        assertFalse(withoutRig.result.summary, withoutRig.result.summary.contains("Layered rig"))
    }

    // ---------------------------------------------------------------------------------------------
    // helpers
    // ---------------------------------------------------------------------------------------------

    private fun install(filterGl: LayeredRigGl? = null) {
        frameReady.set(0)
        AndroidSceneCompositor.setVrmFrameReadyListener { frameReady.incrementAndGet() }
        AndroidLayeredRigRuntime.installForTest(loader, backend, filterGl) { clock.get() }
    }

    private fun rigThreads(): Set<Thread> =
        Thread.getAllStackTraces().keys.filter { it.name == "mobile-live-layered-rig" }.toSet()

    private fun overlaysOf(composition: AndroidSceneCompositor.CanvasComposition): List<CanvasOverlayItem> {
        val field = AndroidSceneCompositor.CanvasComposition::class.java.getDeclaredField("overlays")
        field.isAccessible = true
        @Suppress("UNCHECKED_CAST")
        return field.get(composition) as List<CanvasOverlayItem>
    }

    private fun rigOverlays(composition: AndroidSceneCompositor.CanvasComposition) =
        overlaysOf(composition).filter { it.rigFrameSource != null }

    /** 最初のフレームが公開されるまで prepareCanvas を繰り返し、リグ overlay を含む合成を返す。 */
    private fun prepareReady(graph: String): AndroidSceneCompositor.CanvasComposition {
        var composition = AndroidSceneCompositor.prepareCanvas(context, graph)
        awaitTrue("rig overlay published") {
            composition = AndroidSceneCompositor.prepareCanvas(context, graph)
            rigOverlays(composition).isNotEmpty()
        }
        return composition
    }

    /** モデルがロードされてフィルターが取り付くまで適用を繰り返す。最後の適用の呼び出しだけが [gl] に残る。 */
    private fun attachRig(gl: FakeGlInterface, graph: String): AndroidLayeredRigFilterRender {
        var attached: AndroidLayeredRigFilterRender? = null
        awaitTrue("rig filter attached") {
            gl.reset()
            AndroidSceneCompositor.applyToGlInterface(context, gl.proxy, graph, OUTPUT_WIDTH, OUTPUT_HEIGHT)
            attached = gl.addedFilters.filterIsInstance<AndroidLayeredRigFilterRender>().singleOrNull()
            attached != null
        }
        return checkNotNull(attached)
    }

    private fun rigTextSolidGraph(): String = graph(
        rigNode(entries = rigEntries("rig-a")),
        node("text-1", "text", 3, payload("text" to q("hello"))),
        node("solid-1", "solid", 4, payload("color" to q("#FF0000"))),
    )

    private fun packagePath(name: String): String =
        File(LayeredRigPackageReferencePolicy.packagesRoot(context.filesDir), name).absolutePath

    private fun q(value: String): String = JSONObject.quote(value)

    private fun payload(vararg entries: Pair<String, String>): String =
        entries.joinToString(prefix = "{", postfix = "}", separator = ",") { (key, value) -> "${q(key)}:$value" }

    private fun transformJson(
        x: Double = 0.5, y: Double = 0.25, width: Double = 0.25, height: Double = 0.5,
        rotation: Double = 0.0, opacity: Double = 1.0,
    ) = """{"x":$x,"y":$y,"width":$width,"height":$height,"rotation":$rotation,"opacity":$opacity}"""

    private fun node(
        id: String, kind: String, order: Int, payload: String = "{}", transform: String = transformJson(),
    ) = """{"id":"$id","kind":"$kind","order":$order,"transform":$transform,"payload":$payload}"""

    private fun rigEntries(
        name: String,
        hash: String? = null,
        pose: Array<Pair<String, Double>> = emptyArray(),
    ): List<Pair<String, String>> = buildList {
        add("packageDirectory" to q(packagePath(name)))
        if (hash != null) add("packageHash" to q(hash))
        pose.forEach { add(it.first to it.second.toString()) }
    }

    private fun rigNode(
        id: String = "rig-1",
        order: Int = 2,
        entries: List<Pair<String, String>>,
        transform: String = transformJson(),
    ) = node(id, "layered-rig", order, payload(*entries.toTypedArray()), transform)

    private fun graph(vararg nodes: String) = nodes.joinToString(prefix = "[", postfix = "]", separator = ",")

    /** ディレクトリ名とポーズだけから決まる色。中心画素の期待値に使う。 */
    private fun colorFor(directory: String, pose: AndroidLayeredRigPose): Int {
        val red = 90 + (directory.hashCode() and 63)
        val green = 40 + (pose.mouthOpen * 100f).toInt()
        val blue = 60 + ((pose.headYaw + 1f) * 50f).toInt()
        return Color.rgb(red, green, blue)
    }

    private fun rigFrame(size: Int, color: Int): Bitmap {
        val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(Color.TRANSPARENT)
        val paint = Paint().apply { this.color = color; style = Paint.Style.FILL }
        Canvas(bitmap).drawRect(RectF(size / 4f, size / 4f, size * 3 / 4f, size * 3 / 4f), paint)
        return bitmap
    }

    private fun buildModel(): AndroidLayeredRigModel {
        val ids = LAYERED_RIG_LAYER_IDS
        val layers = ids.joinToString(",") { id ->
            val side = when {
                id.endsWith("-L") -> "\"L\""
                id.endsWith("-R") -> "\"R\""
                else -> "null"
            }
            val source = if (side == "null") id else id.dropLast(2)
            """
            {"id":"$id","source":"$source","side":$side,"texture":"$id.png",
            "rect":{"x":96,"y":160,"width":2,"height":2},"headWeight":0.7,"depth":0.6,
            "vertices":[96,160,98,160,96,162,97,160.5],"triangles":[0,1,3,1,2,3,2,0,3]}
            """.trimIndent()
        }
        val order = ids.reversed().joinToString(",") { "\"$it\"" }
        val json = """
            {"schemaVersion":1,"width":768,"height":768,"anchors":{"face":[384,240],"neck":[384,400],
            "mouth":[384,324],"eyes":{"L":{"lashLine":[430,250],"lashDrop":10},
            "R":{"lashLine":[320,250],"lashDrop":5}}},"drawOrder":[$order],"layers":[$layers]}
        """.trimIndent()
        val textures = ids.associate { "$it.png" to pngHeader(2, 2) }
        return AndroidLayeredRigModel.load(json.toByteArray(), textures) { DecodedRigPng(2, 2, IntArray(4)) }
    }

    private fun pngHeader(width: Int, height: Int): ByteArray = ByteBuffer.allocate(33)
        .put(byteArrayOf(137.toByte(), 80, 78, 71, 13, 10, 26, 10))
        .putInt(13).putInt(0x49484452).putInt(width).putInt(height).array()

    private inner class FakeLoader : LayeredRigModelLoader {
        val directories = CopyOnWriteArrayList<String>()
        val entered = CountDownLatch(1)
        @Volatile var failure: Throwable? = null
        @Volatile var gate: CountDownLatch? = null
        private val owners: MutableMap<AndroidLayeredRigModel, String> =
            Collections.synchronizedMap(IdentityHashMap())

        fun directoryOf(model: AndroidLayeredRigModel): String = owners[model] ?: "unknown"

        override fun load(directory: File, isCancelled: () -> Boolean): AndroidLayeredRigModel {
            directories.add(directory.name)
            entered.countDown()
            gate?.await(10, TimeUnit.SECONDS)
            if (isCancelled()) throw CancellationException("cancelled")
            failure?.let { throw it }
            return buildModel().also { owners[it] = directory.name }
        }
    }

    private inner class FakeBackendFactory(private val loader: FakeLoader) : LayeredRigFrameBackendFactory<Bitmap> {
        val createCount = AtomicInteger(0)
        val destroyCount = AtomicInteger(0)
        val renderCount = AtomicInteger(0)
        val poses = CopyOnWriteArrayList<AndroidLayeredRigPose>()
        val sways = CopyOnWriteArrayList<RigSway>()
        @Volatile var renderGate: CountDownLatch? = null
        val renderEntered = CountDownLatch(1)

        override fun create(width: Int, height: Int, eglGeneration: Long): LayeredRigFrameBackend<Bitmap> {
            createCount.incrementAndGet()
            return object : LayeredRigFrameBackend<Bitmap> {
                private var directory = "unknown"

                override fun load(model: AndroidLayeredRigModel) {
                    directory = loader.directoryOf(model)
                }

                override fun render(pose: AndroidLayeredRigPose, seconds: Double, sway: RigSway): Bitmap {
                    renderCount.incrementAndGet()
                    sways.add(sway)
                    poses.add(pose)
                    renderEntered.countDown()
                    renderGate?.await()
                    return rigFrame(width, colorFor(directory, pose))
                }

                override fun destroy() {
                    destroyCount.incrementAndGet()
                }
            }
        }
    }

    /** 全メソッドを成功させる最小の LayeredRigGl。RootEncoder GL スレッド役のテスト本体から呼ばれる。 */
    private class StubGl : LayeredRigGl {
        @Volatile var gles3 = true
        private val handle = Any()
        private var next = 100
        private var locations = 0
        private val swayLocations = mutableSetOf<Int>()
        val swayOffsets = mutableListOf<Pair<Float, Float>>()

        override fun context(): Any? = handle
        override fun supportsGles3() = gles3
        override fun integers(name: Int, count: Int): IntArray = when (name) {
            GL.GL_MAX_TEXTURE_SIZE -> intArrayOf(4096)
            GL.GL_MAX_VIEWPORT_DIMS -> intArrayOf(4096, 4096)
            else -> IntArray(count)
        }
        override fun enabled(capability: Int) = false
        override fun enable(capability: Int, enabled: Boolean) = Unit
        override fun checkError(operation: String) = Unit
        override fun link(vertex: String, fragment: String) = next++
        override fun create(kind: RigGlObject) = next++
        override fun delete(kind: RigGlObject, name: Int) = Unit
        override fun bind(target: Int, name: Int) = Unit
        override fun activeTexture(unit: Int) = Unit
        override fun bindSampler(name: Int) = Unit
        override fun bindVertexArray(name: Int) = Unit
        override fun useProgram(name: Int) = Unit
        override fun pixelStore(name: Int, value: Int) = Unit
        override fun bufferData(target: Int, byteCount: Int, data: Buffer) = Unit
        override fun vertexAttribute(index: Int) = Unit
        override fun textureImage(width: Int, height: Int, rgba: ByteBuffer?) = Unit
        override fun attachColorTexture(texture: Int) = Unit
        override fun framebufferStatus() = GL.GL_FRAMEBUFFER_COMPLETE
        override fun viewport(x: Int, y: Int, width: Int, height: Int) = Unit
        override fun colorMask(red: Boolean, green: Boolean, blue: Boolean, alpha: Boolean) = Unit
        override fun clearColorBuffer() = Unit
        override fun blendEquation(rgb: Int, alpha: Int) = Unit
        override fun blendFunc(srcRgb: Int, dstRgb: Int, srcAlpha: Int, dstAlpha: Int) = Unit
        override fun uniformLocation(program: Int, name: String): Int {
            val location = locations++
            if (name == "sway") swayLocations.add(location)
            return location
        }
        override fun uniform1i(location: Int, value: Int) = Unit
        override fun uniform1f(location: Int, value: Float) = Unit
        override fun uniform2f(location: Int, x: Float, y: Float) = Unit
        override fun uniform3f(location: Int, x: Float, y: Float, z: Float) = Unit
        override fun uniform4f(location: Int, x: Float, y: Float, z: Float, w: Float) {
            if (location in swayLocations) swayOffsets.add(x to y)
        }
        override fun drawElements(count: Int, type: Int) = Unit
        override fun readPixels(width: Int, height: Int, out: ByteBuffer) = Unit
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
            arrayOf(GlInterface::class.java),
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

    private companion object {
        const val OUTPUT_WIDTH = 1280
        const val OUTPUT_HEIGHT = 720
    }
}
