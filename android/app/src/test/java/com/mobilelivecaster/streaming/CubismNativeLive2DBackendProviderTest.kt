package com.mobilelivecaster.streaming

import android.app.Application
import android.content.Context
import android.graphics.Bitmap
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = Application::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CubismNativeLive2DBackendProviderTest {
    @get:Rule val temp = TemporaryFolder()

    private val context: Context get() = RuntimeEnvironment.getApplication()

    private fun status(available: Boolean) = Live2DNativeSdkStatus(
        available = available,
        coreVersion = if (available) 1L else 0L,
        fingerprint = if (available) "a".repeat(64) else "",
        mode = if (available) "development" else "none",
        releaseTrustVerified = false
    )

    @Test
    fun unavailableWhenNativeLibraryCannotLoad() {
        val availability = CubismNativeLive2DAvailability(
            sdkStatus = { throw UnsatisfiedLinkError("no livecaster_package_store") },
            abiVersion = { 1 }
        )
        assertFalse(availability.available)
    }

    @Test
    fun unavailableWhenSdkStatusIsNotAvailable() {
        val availability = CubismNativeLive2DAvailability(sdkStatus = { status(false) }, abiVersion = { 1 })
        assertFalse(availability.available)
    }

    @Test
    fun unavailableWhenRendererAbiVersionDiffers() {
        for (abi in listOf(0, 2)) {
            val availability = CubismNativeLive2DAvailability(sdkStatus = { status(true) }, abiVersion = { abi })
            assertFalse("abi $abi", availability.available)
        }
    }

    @Test
    fun availableOnlyWhenSdkAvailableAndAbiMatchesAndDecisionIsMemoized() {
        var statusCalls = 0
        var abiCalls = 0
        val availability = CubismNativeLive2DAvailability(
            sdkStatus = { statusCalls++; status(true) },
            abiVersion = { abiCalls++; 1 }
        )
        repeat(100) { assertTrue(availability.available) }
        assertEquals(1, statusCalls)
        assertEquals(1, abiCalls)
    }

    @Test
    fun productionProviderReturnsNullOnJvmWithoutNativeLibrary() {
        assertNull(Live2DProductionBackendProvider.create(context))
    }

    @Test
    fun factoryReportsProductionBackendName() {
        val factory = CubismNativeLive2DBackendFactory(
            FakeCubismNativeLive2DBridge(),
            FakeCubismNativeLive2DTextureDecoder(),
            temp.newFolder("assets")
        )
        assertEquals("cubism-native-opengles", factory.backendName)
    }

    @Test
    fun bitmapFrameIsNewPremultipliedArgb8888PerRender() {
        val assets = temp.newFolder("assets")
        val packageDir = File(assets, "live2d-package-haru-00000000-0000-4000-8000-000000000001")
        File(packageDir, "t").mkdirs()
        File(packageDir, "m.model3.json").writeText(
            """{"Version":3,"FileReferences":{"Moc":"m.moc3","Textures":["t/0.png"]}}"""
        )
        File(packageDir, "m.moc3").writeBytes(byteArrayOf(1, 2, 3, 4))
        File(packageDir, "t/0.png").writeBytes(byteArrayOf(10, 11))

        val bridge = FakeCubismNativeLive2DBridge().apply {
            outputPrefix = byteArrayOf(0x80.toByte(), 0, 0, 0x80.toByte())
        }
        val backend = CubismNativeLive2DBackendFactory(bridge, FakeCubismNativeLive2DTextureDecoder(), assets).create()
        val request = Live2DRenderRequest(
            "live2d-1", File(packageDir, "m.model3.json").absolutePath, "{}", 512, 768
        )

        val first = backend.render(request).frame
        assertEquals(512, first.width)
        assertEquals(768, first.height)
        assertEquals(Bitmap.Config.ARGB_8888, first.config)
        assertTrue(first.hasAlpha())
        assertTrue(first.isPremultiplied)
        assertEquals(listOf<Byte>(0x80.toByte(), 0, 0, 0x80.toByte()), firstFourBytes(first))

        bridge.outputPrefix = byteArrayOf(0, 0x40, 0, 0x40)
        val second = backend.render(request).frame
        assertNotSame(first, second)
        assertEquals(listOf<Byte>(0, 0x40, 0, 0x40), firstFourBytes(second))
        assertEquals(listOf<Byte>(0x80.toByte(), 0, 0, 0x80.toByte()), firstFourBytes(first))

        backend.destroy()
        assertFalse(first.isRecycled)
        assertFalse(second.isRecycled)
    }

    @Test
    fun bitmapFactoryDecoderBoundsEdgeAndRejectsGarbage() {
        val source = Bitmap.createBitmap(4096, 1024, Bitmap.Config.ARGB_8888)
        val png = ByteArrayOutputStream().also { assertTrue(source.compress(Bitmap.CompressFormat.PNG, 100, it)) }
            .toByteArray()
        val decoder = CubismNativeLive2DBitmapFactoryTextureDecoder()

        assertEquals(CubismNativeLive2DTextureBounds(4096, 1024), decoder.bounds(png))
        val decoded = decoder.decode(png, 2)
        assertEquals(2048, decoded.width)
        assertEquals(decoded.width * decoded.height * 4, decoded.premultipliedRgba.remaining())

        val garbage = ByteArray(64) { (it * 31 + 7).toByte() }
        assertThrows(IllegalArgumentException::class.java) { decoder.bounds(garbage) }
        assertThrows(IllegalArgumentException::class.java) { decoder.decode(garbage, 1) }
    }

    private fun firstFourBytes(bitmap: Bitmap): List<Byte> {
        val buffer = ByteBuffer.allocate(bitmap.byteCount)
        bitmap.copyPixelsToBuffer(buffer)
        return List(4) { buffer.get(it) }
    }
}
