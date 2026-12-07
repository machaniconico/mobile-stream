package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class CubismNativeLive2DTexturePlanTest {
    private val limits = CubismNativeLive2DLimits()

    private fun squares(edge: Int, count: Int) = List(count) { CubismNativeLive2DTextureBounds(edge, edge) }

    @Test
    fun sampleSizeForBoundsLongEdgeToMaxEdge() {
        val plan = CubismNativeLive2DTexturePlan
        assertEquals(1, plan.sampleSizeFor(2048, 2048, 2048))
        assertEquals(2, plan.sampleSizeFor(2049, 10, 2048))
        assertEquals(2, plan.sampleSizeFor(4096, 4096, 2048))
        assertEquals(4, plan.sampleSizeFor(8192, 4096, 2048))
        assertEquals(8, plan.sampleSizeFor(16384, 16384, 2048))

        assertThrows(IllegalArgumentException::class.java) { plan.sampleSizeFor(0, 100, 2048) }
        assertThrows(IllegalArgumentException::class.java) { plan.sampleSizeFor(100, 0, 2048) }
        assertThrows(IllegalArgumentException::class.java) { plan.sampleSizeFor(-1, 100, 2048) }
        assertThrows(IllegalArgumentException::class.java) { plan.sampleSizeFor(100, -1, 2048) }
    }

    @Test
    fun planRaisesSampleSizeUntilDecodedBudgetFitsOrFails() {
        val plan = CubismNativeLive2DTexturePlan
        assertEquals(listOf(2, 2, 2, 2), plan.plan(squares(4096, 4), limits))
        assertEquals(List(8) { 4 }, plan.plan(squares(4096, 8), limits))
        assertThrows(OutOfMemoryError::class.java) { plan.plan(squares(16384, 16), limits) }
        assertThrows(IllegalArgumentException::class.java) { plan.plan(squares(64, 17), limits) }
    }
}
