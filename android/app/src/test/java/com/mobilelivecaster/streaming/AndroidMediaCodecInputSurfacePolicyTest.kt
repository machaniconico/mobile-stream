package com.mobilelivecaster.streaming

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidMediaCodecInputSurfacePolicyTest {
    @Test
    fun `uses mesh fallback before hardware Canvas supports drawVertices`() {
        assertFalse(AndroidMediaCodecHardwareCanvasPolicy.supportsDrawVertices(28))
        assertTrue(AndroidMediaCodecHardwareCanvasPolicy.supportsDrawVertices(29))
        assertTrue(AndroidMediaCodecHardwareCanvasPolicy.supportsDrawVertices(36))
    }
}
