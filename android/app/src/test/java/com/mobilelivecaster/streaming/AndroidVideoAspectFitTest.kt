package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidVideoAspectFitTest {
    @Test
    fun `same aspect ratio fills the output without distortion`() {
        val destination = requireNotNull(
            AndroidVideoAspectFit.destinationRect(1920, 1080, 1280, 720)
        )

        assertRect(destination, left = 0f, top = 0f, right = 1280f, bottom = 720f)
        assertEquals(16f / 9f, destination.width / destination.height, 0.0001f)
    }

    @Test
    fun `portrait input is centered with opaque side bars supplied by the canvas`() {
        val destination = requireNotNull(
            AndroidVideoAspectFit.destinationRect(1080, 1920, 1280, 720)
        )

        assertRect(destination, left = 437.5f, top = 0f, right = 842.5f, bottom = 720f)
        assertEquals(1080f / 1920f, destination.width / destination.height, 0.0001f)
    }

    @Test
    fun `landscape input is centered inside portrait output`() {
        val destination = requireNotNull(
            AndroidVideoAspectFit.destinationRect(1920, 1080, 720, 1280)
        )

        assertRect(destination, left = 0f, top = 437.5f, right = 720f, bottom = 842.5f)
        assertEquals(1920f / 1080f, destination.width / destination.height, 0.0001f)
    }

    @Test
    fun `four by three input is pillarboxed without cropping`() {
        val destination = requireNotNull(
            AndroidVideoAspectFit.destinationRect(1024, 768, 1280, 720)
        )

        assertRect(destination, left = 160f, top = 0f, right = 1120f, bottom = 720f)
    }

    @Test
    fun `capture surface is created with source aspect before projection`() {
        assertEquals(
            AndroidVideoCaptureSize(width = 405, height = 720),
            AndroidVideoAspectFit.captureSize(1080, 1920, 1280, 720)
        )
        assertEquals(
            AndroidVideoCaptureSize(width = 720, height = 405),
            AndroidVideoAspectFit.captureSize(1920, 1080, 720, 1280)
        )
        assertEquals(
            AndroidVideoCaptureSize(width = 960, height = 720),
            AndroidVideoAspectFit.captureSize(1024, 768, 1280, 720)
        )
    }

    @Test
    fun `invalid dimensions are rejected`() {
        assertNull(AndroidVideoAspectFit.destinationRect(0, 720, 1280, 720))
        assertNull(AndroidVideoAspectFit.destinationRect(1280, -1, 1280, 720))
        assertNull(AndroidVideoAspectFit.destinationRect(1280, 720, 0, 720))
        assertNull(AndroidVideoAspectFit.destinationRect(1280, 720, 1280, -1))
        assertNull(AndroidVideoAspectFit.captureSize(0, 720, 1280, 720))
    }

    @Test
    fun `large dimensions remain finite`() {
        val destination = requireNotNull(
            AndroidVideoAspectFit.destinationRect(Int.MAX_VALUE, Int.MAX_VALUE, 3840, 2160)
        )

        assertTrue(destination.left.isFinite())
        assertTrue(destination.top.isFinite())
        assertTrue(destination.right.isFinite())
        assertTrue(destination.bottom.isFinite())
        assertTrue(destination.width > 0f)
        assertTrue(destination.height > 0f)
    }

    private fun assertRect(
        actual: AndroidVideoDestinationRect,
        left: Float,
        top: Float,
        right: Float,
        bottom: Float
    ) {
        assertEquals(left, actual.left, 0.0001f)
        assertEquals(top, actual.top, 0.0001f)
        assertEquals(right, actual.right, 0.0001f)
        assertEquals(bottom, actual.bottom, 0.0001f)
    }
}
