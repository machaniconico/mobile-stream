package com.mobilelivecaster.streaming

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AndroidLayeredRigPlacementMathTest {
    private fun transform(x: Float, y: Float, width: Float, height: Float, rotation: Float = 0f) =
        ResolvedOverlayTransform(x, y, width, height, rotation, 1f)

    private val wide = transform(0.25f, 0f, 0.5f, 1f)

    @Test
    fun fitsSquareSourceIntoWideDestinationCentered() {
        val rect = checkNotNull(AndroidLayeredRigPlacementMath.contentRect(wide, 768, 768, 400, 100))
        assertArrayEquals(floatArrayOf(150f, 0f, 250f, 100f), rect, 0.01f)
    }

    @Test
    fun fitsSquareSourceIntoTallDestinationCentered() {
        val tall = transform(0f, 0f, 0.5f, 1f)
        val rect = checkNotNull(AndroidLayeredRigPlacementMath.contentRect(tall, 768, 768, 200, 400))
        assertArrayEquals(floatArrayOf(0f, 150f, 100f, 250f), rect, 0.01f)
    }

    @Test
    fun cornersWithoutRotationMatchContentRect() {
        val corners = checkNotNull(AndroidLayeredRigPlacementMath.corners(wide, 768, 768, 400, 100))
        // [TL, TR, BR, BL]
        assertArrayEquals(floatArrayOf(150f, 0f, 250f, 0f, 250f, 100f, 150f, 100f), corners, 0.01f)
    }

    @Test
    fun rotatesClockwiseAboutDestinationCentre() {
        val rotated = transform(0.25f, 0f, 0.5f, 1f, rotation = 90f)
        val corners = checkNotNull(AndroidLayeredRigPlacementMath.corners(rotated, 768, 768, 400, 100))
        assertArrayEquals(floatArrayOf(250f, 0f, 250f, 100f, 150f, 100f, 150f, 0f), corners, 0.01f)
    }

    @Test
    fun negativeRotationIsCounterClockwise() {
        val rotated = transform(0.25f, 0f, 0.5f, 1f, rotation = -90f)
        val corners = checkNotNull(AndroidLayeredRigPlacementMath.corners(rotated, 768, 768, 400, 100))
        assertArrayEquals(floatArrayOf(150f, 100f, 150f, 0f, 250f, 0f, 250f, 100f), corners, 0.01f)
    }

    @Test
    fun returnsNullForDegenerateInput() {
        assertNull(AndroidLayeredRigPlacementMath.contentRect(wide, 0, 768, 400, 100))
        assertNull(AndroidLayeredRigPlacementMath.contentRect(wide, 768, 0, 400, 100))
        assertNull(AndroidLayeredRigPlacementMath.contentRect(wide, 768, 768, 0, 100))
        assertNull(AndroidLayeredRigPlacementMath.contentRect(wide, 768, 768, 400, 0))
        assertNull(AndroidLayeredRigPlacementMath.corners(wide, 0, 768, 400, 100))
        assertNull(AndroidLayeredRigPlacementMath.corners(wide, 768, 768, 0, 100))
    }
}
