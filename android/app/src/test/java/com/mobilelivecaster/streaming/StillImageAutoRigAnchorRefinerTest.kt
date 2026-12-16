package com.mobilelivecaster.streaming

import com.mobilelivecaster.streaming.StillImageAutoRigAnchorRefiner.Anchors
import com.mobilelivecaster.streaming.StillImageAutoRigAnchorRefiner.Point
import kotlin.math.hypot
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class StillImageAutoRigAnchorRefinerTest {
    @Test
    fun snapsToTheBrowserPortraitAnchors() {
        val portraits = listOf(
            Portrait(),
            Portrait(opaqueBackground = true),
            Portrait(bangs = true),
            Portrait(collar = true),
            Portrait(shift = -34),
            Portrait(bangs = true, collar = true, faintSpecks = true, shift = 28)
        )
        for (portrait in portraits) {
            val seeds = portrait.seeds
            val refined = requireNotNull(portrait.refine(seeds))
            // The browser centroids coincide with the labeled pixel centers for these fixtures.
            assertAnchors(portrait.truth, refined)
            assertTrue(meanError(refined, portrait.truth) <= meanError(seeds, portrait.truth) * 0.7)
        }
    }

    @Test
    fun rejectsMissingMouthAndAmbiguousStrokesWithoutPartialRefinement() {
        assertNull(Portrait(mouth = false).refine())
        assertNull(Portrait(twinInk = ink).refine())
        assertNull(Portrait(twinInk = argb(50, 46, 50)).refine())
        assertNotNull(Portrait(twinInk = argb(76, 76, 76)).refine())
    }

    @Test
    fun rejectsLongStrokesThatExtendBeyondTheSearchWindow() {
        val portrait = Portrait()
        // Both replacement strokes cross the search window and are too wide as a whole.
        val bangs = portrait.pixels.copyOf()
        val collar = portrait.pixels.copyOf()
        fill(bangs, 50, 117, 137, 123, skin)
        fill(bangs, 50, 120, 137, 120, ink)
        fill(collar, 68, 174, 172, 178, skin)
        fill(collar, 68, 176, 172, 176, ink)
        assertNull(portrait.refine(input = bangs))
        assertNull(portrait.refine(input = collar))
    }

    @Test
    fun rejectsUnreadablePixelsAndIncompleteSeeds() {
        val portrait = Portrait()
        val pixels = portrait.pixels
        val seeds = portrait.seeds
        assertNull(portrait.refine(input = IntArray(4)))
        assertNull(portrait.refine(input = IntArray(width * height)))
        assertNull(StillImageAutoRigAnchorRefiner.refine(pixels, 0, height, seeds.leftEye, seeds.rightEye, seeds.mouthCenter))
        assertNull(StillImageAutoRigAnchorRefiner.refine(pixels, width, -1, seeds.leftEye, seeds.rightEye, seeds.mouthCenter))
        assertNull(StillImageAutoRigAnchorRefiner.refine(pixels, Int.MAX_VALUE, Int.MAX_VALUE, seeds.leftEye, seeds.rightEye, seeds.mouthCenter))
        assertNull(StillImageAutoRigAnchorRefiner.refine(pixels, width, height, seeds.leftEye, null, seeds.mouthCenter))
        assertNull(StillImageAutoRigAnchorRefiner.refine(pixels, width, height, null, null, null))
        // Semantic results bypass this pixel-feature-only entry point in SceneStoreModule.
    }

    @Test
    fun rejectsSwappedEyesAndImplausibleVerticalGaps() {
        val portrait = Portrait()
        val truth = portrait.truth
        assertNull(portrait.refine(seeded(truth.copy(leftEye = truth.rightEye, rightEye = truth.leftEye))))
        for (mouthY in listOf(144, 232)) {
            val pixels = portrait.pixels.copyOf()
            fill(pixels, 109, 174, 131, 178, skin)
            fill(pixels, 104, mouthY - 7, 136, mouthY + 7, skin)
            fill(pixels, 116, mouthY, 124, mouthY, ink)
            val seeds = portrait.seeds.copy(mouthCenter = point(120, mouthY))
            assertNull(portrait.refine(seeds, pixels))
        }
    }

    @Test
    fun rejectsOutOfRangeAndNonFiniteSeeds() {
        val left = Portrait(shift = -84)
        val leftInside = left.seeds.copy(leftEye = left.truth.leftEye)
        assertNotNull(left.refine(leftInside))
        assertNull(left.refine(leftInside.copy(leftEye = leftInside.leftEye.copy(x = -0.01))))

        val right = Portrait(shift = 84)
        val rightInside = right.seeds.copy(rightEye = right.truth.rightEye)
        assertNotNull(right.refine(rightInside))
        assertNull(right.refine(rightInside.copy(rightEye = rightInside.rightEye.copy(x = 1.01))))

        val portrait = Portrait()
        for (invalid in listOf(Double.NaN, Double.POSITIVE_INFINITY, -0.01, 1.01)) {
            assertNull(portrait.refine(portrait.seeds.copy(mouthCenter = Point(portrait.truth.mouthCenter.x, invalid))))
        }
    }

    @Test
    fun refinesSeedsFromTheBrowserAnalyzerAndSelector() {
        val portrait = Portrait()
        val selected = Anchors(
            Point(0.4229166666666667, 0.37656249999999963),
            Point(0.5812499999999999, 0.37656249999999963),
            Point(0.5020833333333329, 0.5515624999999997)
        )
        assertAnchors(portrait.truth, requireNotNull(portrait.refine(selected)))
    }

    @Test
    fun usesContrastWeightedEightConnectedCentroidsAndAlphaThreshold() {
        val portrait = Portrait()
        val pixels = portrait.pixels.copyOf()
        val background = argb(200, 200, 200)
        fill(pixels, 86, 112, 102, 128, background)
        pixels[119 * width + 93] = argb(80, 80, 80, 17)
        pixels[120 * width + 94] = argb(120, 120, 120, 17)
        pixels[121 * width + 95] = argb(160, 160, 160, 17)
        val expected = Point((93.5 * 120 + 94.5 * 80 + 95.5 * 40) / 240 / width,
            (119.5 * 120 + 120.5 * 80 + 121.5 * 40) / 240 / height)
        assertAnchors(portrait.truth.copy(leftEye = expected), requireNotNull(portrait.refine(input = pixels)))
        pixels[120 * width + 94] = argb(120, 120, 120, 16)
        assertNull(portrait.refine(input = pixels))
    }

    @Test
    fun invalidForegroundHeightUsesFullImageHeight() {
        val portrait = Portrait()
        val seeds = portrait.seeds
        fun refine(boundsHeight: Double?) = StillImageAutoRigAnchorRefiner.refine(
            portrait.pixels, width, height, seeds.leftEye, seeds.rightEye, seeds.mouthCenter, boundsHeight
        )
        val fullHeight = requireNotNull(refine(null))
        for (invalid in listOf(0.0, -1.0, Double.NaN, Double.POSITIVE_INFINITY)) {
            assertEquals(fullHeight, refine(invalid))
        }
    }

    private class Portrait(
        opaqueBackground: Boolean = false,
        shift: Int = 0,
        bangs: Boolean = false,
        collar: Boolean = false,
        faintSpecks: Boolean = false,
        mouth: Boolean = true,
        twinInk: Int? = null
    ) {
        val pixels = IntArray(width * height)
        val truth = Anchors(point(94 + shift, 120), point(146 + shift, 120), point(120 + shift, 176))
        val seeds = seeded(truth)
        // The browser alpha-mask fixture spans rows 28 through 300, inclusive.
        private val boundsHeight = if (opaqueBackground) 1.0 else 273.0 / height

        init {
            fun box(x0: Int, y0: Int, x1: Int, y1: Int, color: Int) =
                fill(pixels, x0 + shift, y0, x1 + shift, y1, color)

            if (opaqueBackground) pixels.fill(argb(214, 224, 240))
            ellipse(pixels, 120 + shift, 120, 72, 92, skin)
            box(70, 200, 170, 300, skin)
            if (bangs) {
                val hair = argb(62, 40, 34)
                box(56, 70, 184, 100, hair)
                for (x in listOf(70, 120, 170)) box(x - 2, 100, x + 2, 128, hair)
            }
            if (collar) box(56, 204, 184, 212, ink)
            ellipse(pixels, 94 + shift, 120, 8, 3, ink)
            ellipse(pixels, 146 + shift, 120, 8, 3, ink)
            if (mouth) ellipse(pixels, 120 + shift, 176, 11, 2, ink)
            if (faintSpecks) {
                for ((x, y) in listOf(106 to 112, 134 to 128, 132 to 170)) {
                    box(x, y, x + 2, y + 1, argb(178, 142, 128))
                }
            }
            if (twinInk != null) ellipse(pixels, 72 + shift, 120, 8, 3, twinInk)
        }

        fun refine(seeds: Anchors = this.seeds, input: IntArray = pixels) = StillImageAutoRigAnchorRefiner.refine(
            input, width, height, seeds.leftEye, seeds.rightEye, seeds.mouthCenter, boundsHeight
        )
    }

    private companion object {
        const val width = 240
        const val height = 320
        val skin = argb(236, 204, 186)
        val ink = argb(28, 22, 30)

        fun argb(r: Int, g: Int, b: Int, a: Int = 255) = (a shl 24) or (r shl 16) or (g shl 8) or b

        fun point(x: Int, y: Int) = Point((x + 0.5) / width, (y + 0.5) / height)

        fun seeded(truth: Anchors) = Anchors(
            Point(truth.leftEye.x - 0.045, truth.leftEye.y + 0.02),
            Point(truth.rightEye.x + 0.04, truth.rightEye.y - 0.018),
            Point(truth.mouthCenter.x + 0.035, truth.mouthCenter.y + 0.022)
        )

        fun fill(pixels: IntArray, x0: Int, y0: Int, x1: Int, y1: Int, color: Int) {
            for (y in maxOf(0, y0)..minOf(height - 1, y1)) {
                for (x in maxOf(0, x0)..minOf(width - 1, x1)) pixels[y * width + x] = color
            }
        }

        fun ellipse(pixels: IntArray, cx: Int, cy: Int, rx: Int, ry: Int, color: Int) {
            for (y in cy - ry..cy + ry) {
                for (x in cx - rx..cx + rx) {
                    val dx = (x - cx).toDouble() / rx
                    val dy = (y - cy).toDouble() / ry
                    if (dx * dx + dy * dy <= 1) pixels[y * width + x] = color
                }
            }
        }

        fun anchoredPoints(anchors: Anchors) = listOf(anchors.leftEye, anchors.rightEye, anchors.mouthCenter)

        fun meanError(actual: Anchors, expected: Anchors) = anchoredPoints(actual).zip(anchoredPoints(expected))
            .map { (a, b) -> hypot((a.x - b.x) * width, (a.y - b.y) * height) }.average()

        fun assertAnchors(expected: Anchors, actual: Anchors) {
            for ((truth, result) in anchoredPoints(expected).zip(anchoredPoints(actual))) {
                assertEquals(truth.x, result.x, 1e-12)
                assertEquals(truth.y, result.y, 1e-12)
            }
        }
    }
}
