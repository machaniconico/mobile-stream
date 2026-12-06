package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class StillImageAssetPolicyTest {
    @Test
    fun `decode plan downsamples and exactly scales oversized landscape assets`() {
        val plan = StillImageAssetPolicy.decodePlan(
            sourceWidth = 4000,
            sourceHeight = 3000,
            orientation = StillImageExifOrientation.NORMAL
        )

        assertEquals(2, plan.inSampleSize)
        assertEquals(1920, plan.targetWidth)
        assertEquals(1440, plan.targetHeight)
    }

    @Test
    fun `decode plan preserves rotated portrait output sizing`() {
        val plan = StillImageAssetPolicy.decodePlan(
            sourceWidth = 3000,
            sourceHeight = 4000,
            orientation = StillImageExifOrientation.ROTATE_90
        )

        assertEquals(2, plan.inSampleSize)
        assertEquals(1920, plan.targetWidth)
        assertEquals(1440, plan.targetHeight)
    }

    @Test
    fun `decode plan leaves smaller assets untouched`() {
        val plan = StillImageAssetPolicy.decodePlan(
            sourceWidth = 1280,
            sourceHeight = 720,
            orientation = StillImageExifOrientation.NORMAL
        )

        assertEquals(1, plan.inSampleSize)
        assertEquals(1280, plan.targetWidth)
        assertEquals(720, plan.targetHeight)
    }

    @Test
    fun `decode plan bounds near-threshold square decode memory`() {
        val plan = StillImageAssetPolicy.decodePlan(
            sourceWidth = 3839,
            sourceHeight = 3839,
            orientation = StillImageExifOrientation.NORMAL
        )

        assertEquals(2, plan.inSampleSize)
        assertEquals(1920, plan.targetWidth)
        assertEquals(1920, plan.targetHeight)
    }

    @Test
    fun `orientation policy matches EXIF semantics`() {
        val expectedOperations = mapOf(
            StillImageExifOrientation.NORMAL to StillImageOrientationOperation.NONE,
            StillImageExifOrientation.FLIP_HORIZONTAL to StillImageOrientationOperation.FLIP_HORIZONTAL,
            StillImageExifOrientation.ROTATE_180 to StillImageOrientationOperation.ROTATE_180,
            StillImageExifOrientation.FLIP_VERTICAL to StillImageOrientationOperation.FLIP_VERTICAL,
            StillImageExifOrientation.TRANSPOSE to StillImageOrientationOperation.TRANSPOSE,
            StillImageExifOrientation.ROTATE_90 to StillImageOrientationOperation.ROTATE_90,
            StillImageExifOrientation.TRANSVERSE to StillImageOrientationOperation.TRANSVERSE,
            StillImageExifOrientation.ROTATE_270 to StillImageOrientationOperation.ROTATE_270
        )

        expectedOperations.forEach { (orientation, operation) ->
            assertEquals(operation, StillImageAssetPolicy.orientationOperation(orientation))
        }
        assertEquals(StillImageOrientationOperation.NONE, StillImageAssetPolicy.orientationOperation(0))
        listOf(
            StillImageExifOrientation.TRANSPOSE,
            StillImageExifOrientation.ROTATE_90,
            StillImageExifOrientation.TRANSVERSE,
            StillImageExifOrientation.ROTATE_270
        ).forEach { orientation ->
            assertTrue(StillImageAssetPolicy.swapsDimensions(orientation))
        }
        listOf(
            StillImageExifOrientation.NORMAL,
            StillImageExifOrientation.FLIP_HORIZONTAL,
            StillImageExifOrientation.ROTATE_180,
            StillImageExifOrientation.FLIP_VERTICAL
        ).forEach { orientation ->
            assertFalse(StillImageAssetPolicy.swapsDimensions(orientation))
        }
    }

    @Test
    fun `cache key distinguishes URI size and freshness`() {
        val base = StillImageCacheKey("file:///asset.jpg", byteSize = 100L, lastModifiedMillis = 1_000L)

        assertNotEquals(base, base.copy(uri = "file:///other.jpg"))
        assertNotEquals(base, base.copy(byteSize = 101L))
        assertNotEquals(base, base.copy(lastModifiedMillis = 1_001L))
    }
}
