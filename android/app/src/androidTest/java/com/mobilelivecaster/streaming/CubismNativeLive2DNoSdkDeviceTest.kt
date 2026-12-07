package com.mobilelivecaster.streaming

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Criteria 56-57: run against a binary built without the Cubism SDK (scripts/test-android-live2d-native.sh --no-sdk). */
@RunWith(AndroidJUnit4::class)
class CubismNativeLive2DNoSdkDeviceTest {
    @Test
    fun noSdkBinaryReportsAbiZeroAndProviderReturnsNull() {
        val bridge = CubismNativeLive2DJniBridge()
        assertEquals(0, bridge.rendererAbiVersion())
        assertNull(CubismNativeLive2DBackendProvider.resolve(InstrumentationRegistry.getInstrumentation().targetContext))
        assertEquals(-1L, bridge.outstandingAllocationCount())
    }

    @Test
    fun noSdkBinaryRejectsRendererCreation() {
        val error = assertThrows(IllegalStateException::class.java) { CubismNativeLive2DJniBridge().createRenderer() }
        assertTrue(error.message.orEmpty().contains("live2d-sdk-unavailable"))
    }
}
