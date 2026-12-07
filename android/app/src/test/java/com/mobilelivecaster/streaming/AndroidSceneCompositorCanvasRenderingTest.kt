package com.mobilelivecaster.streaming

import android.app.Application
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import kotlin.math.abs
import kotlin.math.roundToInt

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = Application::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AndroidSceneCompositorCanvasRenderingTest {
    @Test
    fun neutralAndMalformedMeshFallbackMatchStaticBitmapRendering() {
        val source = createSourceBitmap()
        val transform = testTransform()
        val expected = render(CanvasOverlayItem(source, transform, fitBitmapToDestination = true))
        val malformed = render(
            CanvasOverlayItem(
                bitmap = source,
                transform = transform,
                pngTuberDeformation = CanvasPngTuberMeshDeformation(
                    columns = 2,
                    rows = 1,
                    normalizedVertices = floatArrayOf(0f, 0f),
                    canvasVertices = floatArrayOf(0f, 0f)
                ),
                fitBitmapToDestination = true
            )
        )

        assertArrayEquals(pixels(expected), pixels(malformed))
    }

    @Test
    fun neutralMeshSlicesAndMalformedFallbackShareAspectFitContentBounds() {
        val source = createWideOpaqueSourceBitmap()
        val transform = ResolvedOverlayTransform(0.2f, 0.1f, 0.6f, 0.8f, 0f, 1f)
        val neutral = CanvasOverlayItem(source, transform, fitBitmapToDestination = true)
        val malformed = CanvasOverlayItem(
            bitmap = source,
            transform = transform,
            pngTuberDeformation = CanvasPngTuberMeshDeformation(
                columns = 2,
                rows = 1,
                normalizedVertices = floatArrayOf(0f, 0f),
                canvasVertices = floatArrayOf(0f, 0f)
            ),
            fitBitmapToDestination = true
        )
        val mesh = CanvasOverlayItem(
            bitmap = source,
            transform = transform,
            pngTuberDeformation = CanvasPngTuberMeshDeformation(
                columns = 1,
                rows = 1,
                normalizedVertices = floatArrayOf(0f, 0f, 1f, 0f, 0f, 1f, 1f, 1f),
                canvasVertices = FloatArray(8)
            ),
            fitBitmapToDestination = true
        )
        val sliceBatch = AvatarIllustrationCanvasGeometry.createSliceVertexBatch(
            sourceWidth = source.width,
            sourceHeight = source.height,
            mappings = listOf(AvatarIllustrationSliceMapping(0, source.height, 0f, 0f, 1f, 1f))
        )!!
        val slices = CanvasOverlayItem(
            bitmap = source,
            transform = transform,
            pngTuberDeformation = CanvasPngTuberSliceDeformation(source, sliceBatch),
            fitBitmapToDestination = true
        )
        val fitted = AvatarIllustrationCanvasGeometry.aspectFitContentRect(
            sourceWidth = source.width,
            sourceHeight = source.height,
            destinationLeft = transform.x * TARGET_WIDTH,
            destinationTop = transform.y * TARGET_HEIGHT,
            destinationRight = (transform.x + transform.width) * TARGET_WIDTH,
            destinationBottom = (transform.y + transform.height) * TARGET_HEIGHT
        )!!
        val contentBounds = Rect(
            fitted.left.roundToInt(),
            fitted.top.roundToInt(),
            fitted.right.roundToInt(),
            fitted.bottom.roundToInt()
        )
        val rendered = listOf(neutral, malformed, mesh, slices).map(::render)

        rendered.forEachIndexed { index, bitmap ->
            assertNoForegroundOutside(bitmap, contentBounds)
            assertTrue("illustration path $index did not render inside its fitted content rect", isForeground(bitmap.getPixel(80, 60)))
        }
        assertArrayEquals(pixels(rendered[0]), pixels(rendered[1]))
    }

    @Test
    fun directMeshMatchesBakedReferenceWithRotationOpacityAndClipping() {
        val source = createSourceBitmap()
        val mesh = createMesh()
        val direct = CanvasOverlayItem(
            bitmap = source,
            transform = testTransform(),
            pngTuberDeformation = CanvasPngTuberMeshDeformation(
                columns = mesh.columns,
                rows = mesh.rows,
                normalizedVertices = mesh.normalizedVertices,
                canvasVertices = FloatArray(mesh.normalizedVertices.size)
            ),
            fitBitmapToDestination = true
        )
        val baked = CanvasOverlayItem(bakeMesh(source, mesh), testTransform(), fitBitmapToDestination = true)
        val expected = render(baked)
        val actual = render(direct)

        val comparisonRegion = Rect(96, 0, TARGET_WIDTH, TARGET_HEIGHT)
        assertForegroundGeometryEquivalent(expected, actual, comparisonRegion, mismatchRatioTolerance = 0.05)
        assertVisuallyEquivalent(
            expected = expected,
            actual = actual,
            comparisonRegion = comparisonRegion,
            meanTolerance = 20.0,
            outlierChannelThreshold = 64,
            outlierRatioTolerance = 0.15,
            maxChannelTolerance = 80,
            diagnosticName = "mesh"
        )
    }

    @Test
    fun directLegacySlicesMatchBakedReferenceWithoutSeamsOrEscapedPixels() {
        val source = createOpaqueSliceSourceBitmap()
        val motion = createSliceMotion()
        val mappings = createSliceMappings(source.height)
        val vertexBatch = AvatarIllustrationCanvasGeometry.createSliceVertexBatch(
            sourceWidth = source.width,
            sourceHeight = source.height,
            mappings = mappings
        )!!
        val transform = sliceTransform()
        val direct = CanvasOverlayItem(
            bitmap = source,
            transform = transform,
            pngTuberDeformation = CanvasPngTuberSliceDeformation(source, vertexBatch),
            fitBitmapToDestination = true
        )
        val baked = CanvasOverlayItem(
            AndroidSceneCompositor.createIllustrationSliceBitmap(source, motion),
            transform,
            fitBitmapToDestination = true
        )
        val expected = render(baked)
        val actual = render(direct)
        val destination = sliceDestinationRect()

        assertVisuallyEquivalent(
            expected = expected,
            actual = actual,
            comparisonRegion = destination,
            meanTolerance = 1.0,
            outlierChannelThreshold = 64,
            outlierRatioTolerance = 0.02,
            maxChannelTolerance = 96,
            diagnosticName = "slices"
        )
        assertNoForegroundOutside(actual, destination)
        assertNoHorizontalSliceSeams(actual, destination, mappings)
    }

    @Test
    fun directDeformationMatchesBakedReferenceInsideFadeLayer() {
        val source = createSourceBitmap()
        val mesh = createMesh()
        val outgoing = CanvasOverlayItem(createOutgoingBitmap(), ResolvedOverlayTransform(0f, 0f, 1f, 1f, 0f, 1f))
        val direct = CanvasOverlayItem(
            bitmap = source,
            transform = testTransform(),
            pngTuberDeformation = CanvasPngTuberMeshDeformation(
                columns = mesh.columns,
                rows = mesh.rows,
                normalizedVertices = mesh.normalizedVertices,
                canvasVertices = FloatArray(mesh.normalizedVertices.size)
            ),
            fitBitmapToDestination = true
        )
        val baked = CanvasOverlayItem(bakeMesh(source, mesh), testTransform(), fitBitmapToDestination = true)

        assertVisuallyEquivalent(
            expected = render(baked, globalAlpha = 0.43f, outgoing = outgoing),
            actual = render(direct, globalAlpha = 0.43f, outgoing = outgoing),
            comparisonRegion = Rect(96, 0, TARGET_WIDTH, TARGET_HEIGHT),
            meanTolerance = 8.0,
            outlierChannelThreshold = 32,
            outlierRatioTolerance = 0.0,
            maxChannelTolerance = 32,
            diagnosticName = "fade"
        )
    }

    @Test
    fun directLegacySlicesPreserveTransparencyTransformOpacityAndFade() {
        val source = createTransparentSliceSourceBitmap()
        val motion = createSliceMotion()
        val mappings = createSliceMappings(source.height)
        val vertexBatch = AvatarIllustrationCanvasGeometry.createSliceVertexBatch(
            sourceWidth = source.width,
            sourceHeight = source.height,
            mappings = mappings
        )!!
        val transform = transformedSliceTransform()
        val outgoing = CanvasOverlayItem(createOutgoingBitmap(), ResolvedOverlayTransform(0f, 0f, 1f, 1f, 0f, 1f))
        val direct = CanvasOverlayItem(
            bitmap = source,
            transform = transform,
            pngTuberDeformation = CanvasPngTuberSliceDeformation(source, vertexBatch),
            fitBitmapToDestination = true
        )
        val baked = CanvasOverlayItem(
            AndroidSceneCompositor.createIllustrationSliceBitmap(source, motion),
            transform,
            fitBitmapToDestination = true
        )

        val expected = render(baked, globalAlpha = 0.68f, outgoing = outgoing)
        val actual = render(direct, globalAlpha = 0.68f, outgoing = outgoing)
        val comparisonRegion = Rect(50, 5, 140, 108)
        val controlRegion = Rect(70, 25, 121, 90)
        val tolerance = PixelDifferenceTolerance(
            mean = 8.0,
            outlierChannelThreshold = 64,
            outlierRatio = 0.15,
            maxChannel = 100
        )

        assertVisuallyEquivalent(
            expected = expected,
            actual = actual,
            comparisonRegion = comparisonRegion,
            meanTolerance = tolerance.mean,
            outlierChannelThreshold = tolerance.outlierChannelThreshold,
            outlierRatioTolerance = tolerance.outlierRatio,
            maxChannelTolerance = tolerance.maxChannel,
            diagnosticName = "slice-transform-fade"
        )
        val missingDifference = measurePixelDifference(
            expected,
            renderWithoutOverlay(globalAlpha = 0.68f, outgoing = outgoing),
            controlRegion,
            tolerance.outlierChannelThreshold
        )
        assertFalse(
            "comparison accepted a completely missing direct slice render: ${missingDifference.describe()}",
            missingDifference.isWithin(tolerance)
        )
        val opacityIgnored = CanvasOverlayItem(
            bitmap = source,
            transform = transform.copy(opacity = 1f),
            pngTuberDeformation = CanvasPngTuberSliceDeformation(source, vertexBatch),
            fitBitmapToDestination = true
        )
        val opacityIgnoredDifference = measurePixelDifference(
            expected,
            render(opacityIgnored, globalAlpha = 0.68f, outgoing = outgoing),
            controlRegion,
            tolerance.outlierChannelThreshold
        )
        assertFalse(
            "comparison accepted a direct slice render that ignored opacity: ${opacityIgnoredDifference.describe()}",
            opacityIgnoredDifference.isWithin(tolerance)
        )
    }

    private fun render(
        overlay: CanvasOverlayItem,
        globalAlpha: Float = 1f,
        outgoing: CanvasOverlayItem? = null
    ): Bitmap {
        val output = Bitmap.createBitmap(TARGET_WIDTH, TARGET_HEIGHT, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(output)
        outgoing?.let { composition(it).draw(canvas, null, null, TARGET_WIDTH, TARGET_HEIGHT) }
        composition(overlay).draw(canvas, null, null, TARGET_WIDTH, TARGET_HEIGHT, globalAlpha)
        return output
    }

    private fun renderWithoutOverlay(globalAlpha: Float, outgoing: CanvasOverlayItem): Bitmap {
        val output = Bitmap.createBitmap(TARGET_WIDTH, TARGET_HEIGHT, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(output)
        composition(outgoing).draw(canvas, null, null, TARGET_WIDTH, TARGET_HEIGHT)
        AndroidSceneCompositor.CanvasComposition(
            result = AndroidCompositionResult(appliedCount = 0, skippedCount = 0, skippedKinds = emptySet()),
            overlays = emptyList()
        ).draw(canvas, null, null, TARGET_WIDTH, TARGET_HEIGHT, globalAlpha)
        return output
    }

    private fun composition(overlay: CanvasOverlayItem): AndroidSceneCompositor.CanvasComposition =
        AndroidSceneCompositor.CanvasComposition(
            result = AndroidCompositionResult(appliedCount = 1, skippedCount = 0, skippedKinds = emptySet()),
            overlays = listOf(overlay)
        )

    private fun createMesh(): AvatarIllustrationMeshResult = AvatarIllustrationMesh.generate(
        AvatarIllustrationMeshRig(
            columns = 4,
            rows = 8,
            faceCenterX = 0.46f,
            faceCenterY = 0.43f,
            faceRange = 0.38f,
            hairLineY = 0.22f,
            shoulderLineY = 0.76f,
            leftEyeX = 0.34f,
            rightEyeX = 0.59f,
            eyeLineY = 0.35f,
            mouthCenterX = 0.48f,
            mouthLineY = 0.55f
        ),
        AvatarIllustrationMeshMotion(
            meshWarp = 0.8f,
            depthTilt = 0.7f,
            leftEyeSquint = 0.9f,
            rightEyeSquint = 0.35f,
            mouthDeform = 0.85f,
            hairSway = -0.6f,
            shoulderSway = 0.55f
        )
    )

    private fun createSliceMappings(sourceHeight: Int): List<AvatarIllustrationSliceMapping> =
        AvatarIllustrationCanvasGeometry.createSliceMappings(
            sourceHeight = sourceHeight,
            sliceCount = 16,
            parameters = AvatarIllustrationSliceParameters(
                faceCenterX = 0.46f,
                faceCenterY = 0.43f,
                faceRange = 0.38f,
                hairLineY = 0.22f,
                shoulderLineY = 0.76f,
                leftEyeX = 0.34f,
                rightEyeX = 0.59f,
                eyeLineY = 0.35f,
                mouthCenterX = 0.48f,
                mouthLineY = 0.55f,
                meshWarp = 0.8f,
                depthTilt = 0.7f,
                eyeSquint = 0.62f,
                mouthDeform = 0.85f,
                hairSway = -0.6f,
                shoulderSway = 0.55f
            )
        )

    private fun createSliceMotion(): PngTuberMotion = PngTuberMotion(
        depthTilt = 0.7f,
        meshWarp = 0.8f,
        eyeSquint = 0.62f,
        leftEyeSquint = 0.62f,
        rightEyeSquint = 0.62f,
        mouthDeform = 0.85f,
        hairSway = -0.6f,
        shoulderSway = 0.55f,
        rig = PngTuberRig(
            deformationMode = "slices-v1",
            faceCenterX = 0.46f,
            faceCenterY = 0.43f,
            faceRange = 0.38f,
            hairLineY = 0.22f,
            shoulderLineY = 0.76f,
            leftEyeX = 0.34f,
            rightEyeX = 0.59f,
            eyeLineY = 0.35f,
            mouthCenterX = 0.48f,
            mouthLineY = 0.55f,
            sliceCount = 16
        )
    )

    private fun bakeMesh(source: Bitmap, mesh: AvatarIllustrationMeshResult): Bitmap {
        val output = Bitmap.createBitmap(source.width, source.height, Bitmap.Config.ARGB_8888)
        val vertices = FloatArray(mesh.normalizedVertices.size)
        assertTrue(
            AvatarIllustrationCanvasGeometry.mapMeshVertices(
                normalizedVertices = mesh.normalizedVertices,
                meshColumns = mesh.columns,
                meshRows = mesh.rows,
                destinationLeft = 0f,
                destinationTop = 0f,
                destinationRight = source.width.toFloat(),
                destinationBottom = source.height.toFloat(),
                outputVertices = vertices
            )
        )
        Canvas(output).drawBitmapMesh(source, mesh.columns, mesh.rows, vertices, 0, null, 0, bitmapPaint())
        return output
    }

    private fun createSourceBitmap(): Bitmap = Bitmap.createBitmap(48, 64, Bitmap.Config.ARGB_8888).also { bitmap ->
        bitmap.setHasAlpha(true)
        for (y in 0 until bitmap.height) {
            for (x in 0 until bitmap.width) {
                val edge = x < 3 || y < 3 || x >= bitmap.width - 3 || y >= bitmap.height - 3
                val alpha = if (edge) 0 else 255
                bitmap.setPixel(x, y, Color.argb(alpha, 48 + x * 3, 72 + y * 2, 72 + x + y))
            }
        }
    }

    private fun createWideOpaqueSourceBitmap(): Bitmap =
        Bitmap.createBitmap(64, 32, Bitmap.Config.ARGB_8888).also { bitmap ->
            for (y in 0 until bitmap.height) {
                for (x in 0 until bitmap.width) {
                    bitmap.setPixel(x, y, Color.rgb(64 + x * 2, 96 + y * 3, 144))
                }
            }
        }

    private fun createOpaqueSliceSourceBitmap(): Bitmap =
        Bitmap.createBitmap(SLICE_WIDTH, SLICE_HEIGHT, Bitmap.Config.ARGB_8888).also { bitmap ->
            for (y in 0 until bitmap.height) {
                for (x in 0 until bitmap.width) {
                    bitmap.setPixel(x, y, Color.rgb(64 + x * 2, 72 + y * 2, 112 + (x + y)))
                }
            }
        }

    private fun createTransparentSliceSourceBitmap(): Bitmap =
        Bitmap.createBitmap(47, 59, Bitmap.Config.ARGB_8888).also { bitmap ->
            bitmap.setHasAlpha(true)
            for (y in 0 until bitmap.height) {
                for (x in 0 until bitmap.width) {
                    val transparentEdge = x < 4 || y < 4 || x >= bitmap.width - 4 || y >= bitmap.height - 4
                    val translucentCenter = x in 17..29 && y in 18..40
                    val alpha = if (transparentEdge) 0 else if (translucentCenter) 96 else 224
                    val color = if (x < bitmap.width / 2) {
                        Color.argb(alpha, 232, 42, 176)
                    } else {
                        Color.argb(alpha, 24, 220, 196)
                    }
                    bitmap.setPixel(x, y, color)
                }
            }
        }

    private fun createOutgoingBitmap(): Bitmap = Bitmap.createBitmap(32, 32, Bitmap.Config.ARGB_8888).also { bitmap ->
        val canvas = Canvas(bitmap)
        canvas.drawColor(Color.rgb(18, 58, 92))
        val paint = Paint().apply { color = Color.rgb(220, 80, 130) }
        canvas.drawRect(4f, 5f, 27f, 25f, paint)
    }

    private fun testTransform(): ResolvedOverlayTransform = ResolvedOverlayTransform(
        x = 0.68f,
        y = 0.1f,
        width = 0.5f,
        height = 0.78f,
        rotation = 17f,
        opacity = 0.62f
    )

    private fun sliceTransform(): ResolvedOverlayTransform = ResolvedOverlayTransform(
        x = SLICE_LEFT.toFloat() / TARGET_WIDTH,
        y = SLICE_TOP.toFloat() / TARGET_HEIGHT,
        width = SLICE_WIDTH.toFloat() / TARGET_WIDTH,
        height = SLICE_HEIGHT.toFloat() / TARGET_HEIGHT,
        rotation = 0f,
        opacity = 1f
    )

    private fun transformedSliceTransform(): ResolvedOverlayTransform = ResolvedOverlayTransform(
        x = 0.38f,
        y = 0.12f,
        width = 0.43f,
        height = 0.69f,
        rotation = -11f,
        opacity = 0.72f
    )

    private fun sliceDestinationRect(): Rect =
        Rect(SLICE_LEFT, SLICE_TOP, SLICE_LEFT + SLICE_WIDTH, SLICE_TOP + SLICE_HEIGHT)

    private fun bitmapPaint(): Paint =
        Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG or Paint.DITHER_FLAG)

    private fun pixels(bitmap: Bitmap): IntArray =
        IntArray(bitmap.width * bitmap.height).also { values ->
            bitmap.getPixels(values, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
        }

    private fun assertVisuallyEquivalent(
        expected: Bitmap,
        actual: Bitmap,
        comparisonRegion: Rect,
        meanTolerance: Double,
        outlierChannelThreshold: Int,
        outlierRatioTolerance: Double,
        maxChannelTolerance: Int,
        diagnosticName: String
    ) {
        val tolerance = PixelDifferenceTolerance(
            mean = meanTolerance,
            outlierChannelThreshold = outlierChannelThreshold,
            outlierRatio = outlierRatioTolerance,
            maxChannel = maxChannelTolerance
        )
        val difference = measurePixelDifference(expected, actual, comparisonRegion, outlierChannelThreshold)
        val diagnostics = if (!difference.isWithin(tolerance)) {
            writeDiagnostics(diagnosticName, expected, actual)
        } else {
            null
        }
        assertTrue(
            "${difference.describe()} exceeded $tolerance" +
                diagnostics?.let { "; diagnostics: ${it.absolutePath}" }.orEmpty(),
            difference.isWithin(tolerance)
        )
    }

    private fun measurePixelDifference(
        expected: Bitmap,
        actual: Bitmap,
        comparisonRegion: Rect,
        outlierChannelThreshold: Int
    ): PixelDifference {
        require(expected.width == actual.width && expected.height == actual.height)
        require(
            comparisonRegion.left >= 0 &&
                comparisonRegion.top >= 0 &&
                comparisonRegion.right <= expected.width &&
                comparisonRegion.bottom <= expected.height &&
                !comparisonRegion.isEmpty
        )
        val expectedPixels = pixels(expected)
        val actualPixels = pixels(actual)
        var totalDifference = 0L
        var outlierCount = 0
        var maxChannelDifference = 0
        for (y in comparisonRegion.top until comparisonRegion.bottom) {
            for (x in comparisonRegion.left until comparisonRegion.right) {
                val index = y * expected.width + x
                val expectedColor = expectedPixels[index]
                val actualColor = actualPixels[index]
                val redDifference = abs(Color.red(expectedColor) - Color.red(actualColor))
                val greenDifference = abs(Color.green(expectedColor) - Color.green(actualColor))
                val blueDifference = abs(Color.blue(expectedColor) - Color.blue(actualColor))
                val alphaDifference = abs(Color.alpha(expectedColor) - Color.alpha(actualColor))
                val pixelMaxDifference = maxOf(redDifference, greenDifference, blueDifference, alphaDifference)
                totalDifference += redDifference + greenDifference + blueDifference + alphaDifference
                maxChannelDifference = maxOf(maxChannelDifference, pixelMaxDifference)
                if (pixelMaxDifference > outlierChannelThreshold) outlierCount += 1
            }
        }
        val comparedPixelCount = comparisonRegion.width() * comparisonRegion.height()
        val meanDifference = totalDifference.toDouble() / (comparedPixelCount * 4)
        val outlierRatio = outlierCount.toDouble() / comparedPixelCount
        return PixelDifference(
            mean = meanDifference,
            outlierRatio = outlierRatio,
            maxChannel = maxChannelDifference
        )
    }

    private fun assertForegroundGeometryEquivalent(
        expected: Bitmap,
        actual: Bitmap,
        comparisonRegion: Rect,
        mismatchRatioTolerance: Double
    ) {
        val expectedPixels = pixels(expected)
        val actualPixels = pixels(actual)
        var unionCount = 0
        var mismatchCount = 0
        for (y in comparisonRegion.top until comparisonRegion.bottom) {
            for (x in comparisonRegion.left until comparisonRegion.right) {
                val index = y * expected.width + x
                val expectedForeground = isForeground(expectedPixels[index])
                val actualForeground = isForeground(actualPixels[index])
                if (expectedForeground || actualForeground) unionCount += 1
                if (expectedForeground != actualForeground) mismatchCount += 1
            }
        }
        assertTrue("comparison region did not contain avatar pixels", unionCount > 0)
        val mismatchRatio = mismatchCount.toDouble() / unionCount
        assertTrue(
            "foreground geometry mismatch ratio $mismatchRatio exceeded $mismatchRatioTolerance",
            mismatchRatio <= mismatchRatioTolerance
        )
    }

    private fun assertNoForegroundOutside(bitmap: Bitmap, destination: Rect) {
        for (y in 0 until bitmap.height) {
            for (x in 0 until bitmap.width) {
                if (!destination.contains(x, y)) {
                    assertTrue("escaped slice pixel at ($x, $y)", !isForeground(bitmap.getPixel(x, y)))
                }
            }
        }
    }

    private fun assertNoHorizontalSliceSeams(
        bitmap: Bitmap,
        destination: Rect,
        mappings: List<AvatarIllustrationSliceMapping>
    ) {
        mappings.dropLast(1).forEach { mapping ->
            val boundaryY = destination.top + mapping.sourceBottom * destination.height() / SLICE_HEIGHT
            for (x in destination.left + 8 until destination.right - 8) {
                assertTrue("slice seam above y=$boundaryY at x=$x", isForeground(bitmap.getPixel(x, boundaryY - 1)))
                assertTrue("slice seam below y=$boundaryY at x=$x", isForeground(bitmap.getPixel(x, boundaryY)))
            }
        }
    }

    private fun isForeground(color: Int): Boolean =
        Color.red(color) + Color.green(color) + Color.blue(color) > 24

    private fun writeDiagnostics(name: String, expected: Bitmap, actual: Bitmap): File? = runCatching {
        File(System.getProperty("java.io.tmpdir"), "mobilelivecaster-canvas-test").also { directory ->
            directory.mkdirs()
            File(directory, "$name-expected.png").outputStream().use { output ->
                expected.compress(Bitmap.CompressFormat.PNG, 100, output)
            }
            File(directory, "$name-actual.png").outputStream().use { output ->
                actual.compress(Bitmap.CompressFormat.PNG, 100, output)
            }
        }
    }.getOrNull()

    private data class PixelDifference(
        val mean: Double,
        val outlierRatio: Double,
        val maxChannel: Int
    ) {
        fun isWithin(tolerance: PixelDifferenceTolerance): Boolean =
            mean <= tolerance.mean &&
                outlierRatio <= tolerance.outlierRatio &&
                maxChannel <= tolerance.maxChannel

        fun describe(): String =
            "mean channel difference $mean, outlier ratio $outlierRatio, max channel difference $maxChannel"
    }

    private data class PixelDifferenceTolerance(
        val mean: Double,
        val outlierChannelThreshold: Int,
        val outlierRatio: Double,
        val maxChannel: Int
    )

    private companion object {
        const val TARGET_WIDTH = 160
        const val TARGET_HEIGHT = 120
        const val SLICE_LEFT = 32
        const val SLICE_TOP = 24
        const val SLICE_WIDTH = 48
        const val SLICE_HEIGHT = 64
    }
}
