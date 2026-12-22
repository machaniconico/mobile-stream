package com.mobilelivecaster.streaming

import android.app.Application
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import java.io.File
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
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * SPEC §4.11 N-1〜N-8(Robolectric)。Bitmap 裏打ちの Canvas に CanvasComposition.draw で描き、
 * 直接経路が「最新の公開フレームを 1 回だけ」描くことを画素で検証する。
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = Application::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AndroidLayeredRigCanvasDrawTest {
    private val context: Context get() = RuntimeEnvironment.getApplication()
    private val clock = AtomicLong(1_000_000L)
    private val loader = FakeLoader()
    private val backend = FakeBackendFactory(loader)

    @After
    fun tearDown() {
        backend.renderGate?.countDown()
        AndroidSceneCompositor.setVrmFrameReadyListener(null)
        AndroidLayeredRigRuntime.installForTest(null, null, null)
        AndroidSceneCompositor.release()
    }

    // ---------------------------------------------------------------------------------------------
    // N-1
    // ---------------------------------------------------------------------------------------------

    @Test
    fun drawsLatestPublishedFrameNotThePrepareTimeFrame() {
        install()
        val composition = prepareReady(rigGraph(yaw = 0.0))
        val source = checkNotNull(rigOverlays(composition).single().rigFrameSource)
        val prepareTimeColor = colorFor("rig-a", AndroidLayeredRigPose(headYaw = 0f))
        val latestColor = colorFor("rig-a", AndroidLayeredRigPose(headYaw = 1f))
        assertTrue(prepareTimeColor != latestColor)

        AndroidSceneCompositor.prepareCanvas(context, rigGraph(yaw = 1.0)) // 新しいポーズを送る
        awaitTrue("a newer frame is published") { source.latestFrame()?.getPixel(192, 192) == latestColor }

        val output = draw(composition, 100, 100)
        assertColorNear(latestColor, output.getPixel(50, 50))
    }

    // ---------------------------------------------------------------------------------------------
    // N-2
    // ---------------------------------------------------------------------------------------------

    @Test
    fun drawSkipsRigWhenFrameIsUnavailable() {
        install()
        val graph = graph(
            rigNode(transform = transformJson(x = 0.0, y = 0.0, width = 0.5, height = 1.0)),
            node(
                "solid-1", "solid", 3,
                payload("color" to q("#FF0000")),
                transformJson(x = 0.5, y = 0.0, width = 0.5, height = 1.0),
            ),
        )
        val composition = prepareReady(graph)
        assertEquals(2, overlaysOf(composition).size)

        AndroidSceneCompositor.release()
        val output = draw(composition, 100, 100) // 例外は出ない
        assertColorNear(Color.BLACK, output.getPixel(25, 50))
        assertColorNear(Color.RED, output.getPixel(75, 50))
    }

    // ---------------------------------------------------------------------------------------------
    // N-3
    // ---------------------------------------------------------------------------------------------

    @Test
    fun drawDoesNotBlockWhileWorkerIsBusy() {
        install()
        val composition = prepareReady(rigGraph(yaw = 0.0))

        backend.renderEntered = CountDownLatch(1)
        backend.renderGate = CountDownLatch(1)
        AndroidSceneCompositor.prepareCanvas(context, rigGraph(yaw = 0.5))
        assertTrue("worker never entered render", backend.renderEntered.await(5, TimeUnit.SECONDS))

        val start = System.nanoTime()
        repeat(30) { draw(composition, 100, 100) }
        val elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start)
        assertTrue("30 draws took ${elapsedMs}ms while the worker was busy", elapsedMs < 2_000)
    }

    // ---------------------------------------------------------------------------------------------
    // N-4
    // ---------------------------------------------------------------------------------------------

    @Test
    fun appliesOpacityExactlyOnce() {
        backend.frameProvider = { _, _, size -> solidFrame(size, Color.rgb(255, 0, 0)) }
        install()
        val graph = graph(rigNode(transform = transformJson(x = 0.0, y = 0.0, width = 1.0, height = 1.0, opacity = 0.5)))
        val composition = prepareReady(graph)

        val red = Color.red(draw(composition, 100, 100).getPixel(50, 50))
        assertTrue("opacity must be applied once (expected ~128, got $red)", red in 125..131)
    }

    // ---------------------------------------------------------------------------------------------
    // N-5
    // ---------------------------------------------------------------------------------------------

    @Test
    fun appliesRotationOnceClockwise() {
        backend.frameProvider = { _, _, size -> splitFrame(size, Color.rgb(255, 0, 0), Color.rgb(0, 0, 255)) }
        install()
        val graph = graph(
            rigNode(transform = transformJson(x = 0.25, y = 0.0, width = 0.5, height = 1.0, rotation = 90.0)),
        )
        val composition = prepareReady(graph)

        val output = draw(composition, 200, 100)
        assertColorNear(Color.rgb(255, 0, 0), output.getPixel(100, 25))
        assertColorNear(Color.rgb(0, 0, 255), output.getPixel(100, 75))
    }

    // ---------------------------------------------------------------------------------------------
    // N-6
    // ---------------------------------------------------------------------------------------------

    @Test
    fun aspectFitsRigInsideDestination() {
        install()
        val graph = graph(rigNode(transform = transformJson(x = 0.0, y = 0.0, width = 1.0, height = 1.0)))
        val composition = prepareReady(graph)

        val output = draw(composition, 400, 100)
        assertColorNear(colorFor("rig-a", AndroidLayeredRigPose()), output.getPixel(200, 50))
        assertColorNear(Color.BLACK, output.getPixel(50, 50))
        assertColorNear(Color.BLACK, output.getPixel(350, 50))
    }

    // ---------------------------------------------------------------------------------------------
    // N-7
    // ---------------------------------------------------------------------------------------------

    @Test
    fun outgoingAndIncomingCompositionsShareLatestFrame() {
        install()
        val graph = rigGraph(yaw = 0.0)
        val outgoing = prepareReady(graph)
        val incoming = prepareReady(graph)

        val expected = colorFor("rig-a", AndroidLayeredRigPose(headYaw = 0f))
        assertColorNear(expected, draw(outgoing, 100, 100).getPixel(50, 50))
        assertColorNear(expected, draw(incoming, 100, 100).getPixel(50, 50))
    }

    @Test
    fun outgoingFadeRetainsItsFrameWhenTheIncomingSceneRemovesTheRig() {
        install()
        val graph = rigGraph(yaw = 0.0)
        val old = prepareReady(graph)
        val previousSource = checkNotNull(rigOverlays(old).single().rigFrameSource)
        val outgoing = AndroidSceneCompositor.prepareCanvas(context, rigGraph(yaw = 1.0), outgoing = true)
        val incoming = AndroidSceneCompositor.prepareCanvas(context, graph())
        val expected = colorFor("rig-a", AndroidLayeredRigPose.neutral)
        assertColorNear(expected, draw(outgoing, 100, 100).getPixel(50, 50))
        assertColorNear(Color.BLACK, draw(incoming, 100, 100).getPixel(50, 50))
        assertEquals(null, previousSource.latestFrame())
    }

    // ---------------------------------------------------------------------------------------------
    // N-8
    // ---------------------------------------------------------------------------------------------

    @Test
    fun keepsPreviouslyDrawnBitmapUsableAfterNewFramesPublish() {
        install()
        val composition = prepareReady(rigGraph(yaw = 0.0))
        val source = checkNotNull(rigOverlays(composition).single().rigFrameSource)
        val held = checkNotNull(source.latestFrame())
        draw(composition, 100, 100)
        val pixelsBefore = pixelsOf(held)

        val renderBase = backend.renderCount.get()
        for (step in 1..5) {
            clock.addAndGet(66L)
            AndroidSceneCompositor.prepareCanvas(context, rigGraph(yaw = step / 8.0))
            awaitTrue("render #$step") { backend.renderCount.get() >= renderBase + step }
        }
        Thread.sleep(150)

        assertNotSame("new frames must be published as new bitmaps", held, source.latestFrame())
        assertFalse(held.isRecycled)
        assertTrue("a published bitmap must never be rewritten", pixelsBefore.contentEquals(pixelsOf(held)))
    }

    // ---------------------------------------------------------------------------------------------
    // helpers
    // ---------------------------------------------------------------------------------------------

    private fun install() {
        AndroidSceneCompositor.setVrmFrameReadyListener { }
        AndroidLayeredRigRuntime.installForTest(loader, backend, null) { clock.get() }
    }

    private fun draw(composition: AndroidSceneCompositor.CanvasComposition, width: Int, height: Int): Bitmap {
        val output = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        composition.draw(Canvas(output), null, null, width, height)
        return output
    }

    private fun pixelsOf(bitmap: Bitmap): IntArray =
        IntArray(bitmap.width * bitmap.height).also {
            bitmap.getPixels(it, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
        }

    private fun assertColorNear(expected: Int, actual: Int, tolerance: Int = 3) {
        val message = "expected #${Integer.toHexString(expected)} but was #${Integer.toHexString(actual)}"
        assertTrue(message, Math.abs(Color.red(expected) - Color.red(actual)) <= tolerance)
        assertTrue(message, Math.abs(Color.green(expected) - Color.green(actual)) <= tolerance)
        assertTrue(message, Math.abs(Color.blue(expected) - Color.blue(actual)) <= tolerance)
    }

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

    private fun rigGraph(yaw: Double): String = graph(
        rigNode(
            entries = rigEntries("rig-a", pose = arrayOf("headYaw" to yaw)),
            transform = transformJson(x = 0.0, y = 0.0, width = 1.0, height = 1.0),
        ),
    )

    private fun packagePath(name: String): String =
        File(LayeredRigPackageReferencePolicy.packagesRoot(context.filesDir), name).absolutePath

    private fun q(value: String): String = JSONObject.quote(value)

    private fun payload(vararg entries: Pair<String, String>): String =
        entries.joinToString(prefix = "{", postfix = "}", separator = ",") { (key, value) -> "${q(key)}:$value" }

    private fun transformJson(
        x: Double = 0.0, y: Double = 0.0, width: Double = 1.0, height: Double = 1.0,
        rotation: Double = 0.0, opacity: Double = 1.0,
    ) = """{"x":$x,"y":$y,"width":$width,"height":$height,"rotation":$rotation,"opacity":$opacity}"""

    private fun node(
        id: String, kind: String, order: Int, payload: String = "{}", transform: String = transformJson(),
    ) = """{"id":"$id","kind":"$kind","order":$order,"transform":$transform,"payload":$payload}"""

    private fun rigEntries(
        name: String,
        pose: Array<Pair<String, Double>> = emptyArray(),
    ): List<Pair<String, String>> = buildList {
        add("packageDirectory" to q(packagePath(name)))
        pose.forEach { add(it.first to it.second.toString()) }
    }

    private fun rigNode(
        id: String = "rig-1",
        order: Int = 2,
        entries: List<Pair<String, String>> = rigEntries("rig-a"),
        transform: String = transformJson(),
    ) = node(id, "layered-rig", order, payload(*entries.toTypedArray()), transform)

    private fun graph(vararg nodes: String) = nodes.joinToString(prefix = "[", postfix = "]", separator = ",")

    /** ディレクトリ名とポーズだけから決まる色。 */
    private fun colorFor(directory: String, pose: AndroidLayeredRigPose): Int {
        val red = 90 + (directory.hashCode() and 63)
        val green = 40 + (pose.mouthOpen * 100f).toInt()
        val blue = 60 + ((pose.headYaw + 1f) * 50f).toInt()
        return Color.rgb(red, green, blue)
    }

    /** 中央の矩形だけ塗り、周囲は透明(角 (0,0) は alpha 0)。 */
    private fun rigFrame(size: Int, color: Int): Bitmap {
        val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(Color.TRANSPARENT)
        val paint = Paint().apply { this.color = color; style = Paint.Style.FILL }
        Canvas(bitmap).drawRect(RectF(size / 4f, size / 4f, size * 3 / 4f, size * 3 / 4f), paint)
        return bitmap
    }

    private fun solidFrame(size: Int, color: Int): Bitmap =
        Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888).also { it.eraseColor(color) }

    private fun splitFrame(size: Int, left: Int, right: Int): Bitmap {
        val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val paint = Paint().apply { style = Paint.Style.FILL }
        paint.color = left
        canvas.drawRect(RectF(0f, 0f, size / 2f, size.toFloat()), paint)
        paint.color = right
        canvas.drawRect(RectF(size / 2f, 0f, size.toFloat(), size.toFloat()), paint)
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
        private val owners: MutableMap<AndroidLayeredRigModel, String> =
            Collections.synchronizedMap(IdentityHashMap())

        fun directoryOf(model: AndroidLayeredRigModel): String = owners[model] ?: "unknown"

        override fun load(directory: File, isCancelled: () -> Boolean): AndroidLayeredRigModel {
            if (isCancelled()) throw CancellationException("cancelled")
            return buildModel().also { owners[it] = directory.name }
        }
    }

    private inner class FakeBackendFactory(private val loader: FakeLoader) : LayeredRigFrameBackendFactory<Bitmap> {
        val renderCount = AtomicInteger(0)
        val poses = CopyOnWriteArrayList<AndroidLayeredRigPose>()
        @Volatile var renderGate: CountDownLatch? = null
        @Volatile var renderEntered = CountDownLatch(1)
        @Volatile var frameProvider: (String, AndroidLayeredRigPose, Int) -> Bitmap =
            { directory, pose, size -> rigFrame(size, colorFor(directory, pose)) }

        override fun create(width: Int, height: Int, eglGeneration: Long): LayeredRigFrameBackend<Bitmap> =
            object : LayeredRigFrameBackend<Bitmap> {
                private var directory = "unknown"

                override fun load(model: AndroidLayeredRigModel) {
                    directory = loader.directoryOf(model)
                }

                override fun render(pose: AndroidLayeredRigPose, seconds: Double, sway: RigSway): Bitmap {
                    renderCount.incrementAndGet()
                    poses.add(pose)
                    renderEntered.countDown()
                    renderGate?.await(10, TimeUnit.SECONDS)
                    return frameProvider(directory, pose, width)
                }

                override fun destroy() = Unit
            }
    }
}
