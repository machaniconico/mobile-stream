package com.mobilelivecaster.streaming

import android.app.Application
import java.io.File
import java.io.FileNotFoundException
import java.nio.file.Files
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = Application::class)
class CubismNativeLive2DBackendTest {
    @get:Rule val temp = TemporaryFolder()

    private lateinit var assetsDir: File
    private lateinit var packageDir: File
    private val bridge = FakeCubismNativeLive2DBridge()
    private val decoder = FakeCubismNativeLive2DTextureDecoder()
    private val created = mutableListOf<CubismNativeLive2DBackend<String>>()

    @Before
    fun setUp() {
        assetsDir = temp.newFolder("assets")
        packageDir = writePackage(PACKAGE_A)
    }

    @After
    fun tearDown() {
        created.forEach { runCatching { it.destroy() } }
    }

    private fun writePackage(name: String): File {
        val dir = File(assetsDir, name)
        File(dir, "t").mkdirs()
        File(dir, "m.model3.json").writeText(MODEL_JSON)
        File(dir, "m.moc3").writeBytes(byteArrayOf(1, 2, 3, 4))
        File(dir, "m.pose3.json").writeText("""{"Type":"Live2D Pose","Groups":[]}""")
        File(dir, "t/0.png").writeBytes(byteArrayOf(10, 11))
        File(dir, "t/1.png").writeBytes(byteArrayOf(12, 13))
        return dir
    }

    private fun backend(limits: CubismNativeLive2DLimits = CubismNativeLive2DLimits()) =
        CubismNativeLive2DBackend<String>(bridge, decoder, assetsDir, limits) { _, w, h -> "frame-${w}x$h" }
            .also { created += it }

    private fun manifestUri(dir: File = packageDir): String = File(dir, "m.model3.json").absolutePath

    private fun request(uri: String = manifestUri(), pose: String = POSE_PA, width: Int = 512, height: Int = 768) =
        Live2DRenderRequest("live2d-1", uri, pose, width, height)

    @Test
    fun firstRenderLoadsModelBindsTexturesThenRenders() {
        val outcome = backend().render(request())

        assertEquals(
            listOf("createRenderer", "loadModel", "bindTexture(0)", "bindTexture(1)", "render(512,768)"),
            bridge.calls
        )
        val load = bridge.loadCalls.single()
        assertArrayEquals(byteArrayOf(1, 2, 3, 4), load.moc)
        assertNotNull(load.pose3Json)
        assertEquals(2, load.textureCount)
        assertEquals(98304L, outcome.visiblePixelCount)
    }

    @Test
    fun secondRenderWithSameModelDoesNotReload() {
        val backend = backend()
        backend.render(request())
        backend.render(request())

        assertEquals(1, bridge.count("loadModel"))
        assertEquals(2, bridge.count("bindTexture(0)") + bridge.count("bindTexture(1)"))
        assertEquals(2, bridge.renderCalls.size)
    }

    @Test
    fun modelChangeUnloadsBeforeLoadingNext() {
        val backend = backend()
        backend.render(request())
        val second = writePackage(PACKAGE_B)
        backend.render(request(uri = manifestUri(second)))

        val tail = bridge.calls.drop(bridge.calls.indexOf("render(512,768)") + 1)
        assertEquals(
            listOf("unloadModel", "loadModel", "bindTexture(0)", "bindTexture(1)", "render(512,768)"),
            tail
        )
        assertEquals(2, bridge.count("loadModel"))
    }

    @Test
    fun sendsOnlyResolvedAssignmentsInContractOrder() {
        val outcome = backend().render(request(pose = POSE_PA))

        val call = bridge.renderCalls.single()
        assertEquals(listOf("ParamAngleX", "ParamMouthOpenY", "ParamA"), call.parameterIds)
        assertEquals(listOf(10.5f, 0.5f, 0.5f), call.values)
        assertEquals(3, outcome.appliedParameterCount)
    }

    @Test
    fun blankPoseRendersNeutralWithZeroAppliedParameters() {
        val outcome = backend().render(request(pose = "  "))

        val call = bridge.renderCalls.single()
        assertTrue(call.parameterIds.isEmpty())
        assertTrue(call.values.isEmpty())
        assertEquals(0, outcome.appliedParameterCount)
    }

    @Test
    fun malformedPoseThrowsIllegalArgumentWithoutRendering() {
        val backend = backend()
        assertThrows(IllegalArgumentException::class.java) { backend.render(request(pose = "{")) }
        assertEquals(0, bridge.renderCalls.size)
        assertEquals(0, bridge.count("render(512,768)"))
    }

    @Test
    fun hugeParameterValueIsClampedToFiniteFloat() {
        backend().render(request(pose = """{"parameters":{"ParamAngleX":1e300}}"""))

        val call = bridge.renderCalls.single()
        assertEquals(listOf("ParamAngleX"), call.parameterIds)
        assertEquals(Float.MAX_VALUE, call.values[0], 0f)
    }

    @Test
    fun rejectsModelUriOutsideImportedPackageStore() {
        val backend = backend()
        val rejected = listOf(
            "file:///data/other/x.model3.json",
            "content://a/b.model3.json",
            "file://host" + manifestUri(),
            packageDir.absolutePath + "/../x.model3.json"
        )
        for (uri in rejected) {
            assertThrows(uri, IllegalArgumentException::class.java) { backend.render(request(uri = uri)) }
        }
        assertEquals(0, bridge.count("loadModel"))
    }

    @Test
    fun missingMocThrowsFileNotFound() {
        assertTrue(File(packageDir, "m.moc3").delete())
        assertThrows(FileNotFoundException::class.java) { backend().render(request()) }
    }

    @Test
    fun symlinkedTextureEscapingPackageIsRejected() {
        val outside = temp.newFile("outside.png").apply { writeBytes(byteArrayOf(9, 9)) }
        val texture = File(packageDir, "t/0.png")
        assertTrue(texture.delete())
        Files.createSymbolicLink(texture.toPath(), outside.toPath())

        assertThrows(IllegalArgumentException::class.java) { backend().render(request()) }
        assertEquals(0, bridge.count("bindTexture(0)") + bridge.count("bindTexture(1)"))
    }

    @Test
    fun oversizedMocIsRejected() {
        val backend = backend(CubismNativeLive2DLimits(maxMocBytes = 3))
        assertThrows(IllegalArgumentException::class.java) { backend.render(request()) }
        assertEquals(0, bridge.count("loadModel"))
    }

    @Test
    fun invalidPose3JsonIsRejectedBeforeNative() {
        File(packageDir, "m.pose3.json").writeText("{")
        assertThrows(IllegalArgumentException::class.java) { backend().render(request()) }
        assertEquals(0, bridge.count("loadModel"))
    }

    @Test
    fun outOfRangeOutputSizeIsRejected() {
        val backend = backend()
        assertThrows(IllegalArgumentException::class.java) { backend.render(request(width = 0)) }
        assertThrows(IllegalArgumentException::class.java) { backend.render(request(width = 2049)) }
        assertEquals(0, bridge.renderCalls.size)
    }

    @Test
    fun emptyNativeFrameThrowsIllegalState() {
        bridge.renderResult = 0L
        val error = assertThrows(IllegalStateException::class.java) { backend().render(request()) }
        assertEquals("live2d-render-empty", error.message)
    }

    @Test
    fun failedLoadLeavesNoModelAndNextRenderReloads() {
        bridge.loadModelFailures.add(IllegalArgumentException("bad moc"))
        val backend = backend()
        assertThrows(IllegalArgumentException::class.java) { backend.render(request()) }
        backend.render(request())

        assertEquals(2, bridge.count("loadModel"))
        assertEquals(0, bridge.count("unloadModel"))
        assertEquals(1, bridge.renderCalls.size)
    }

    @Test
    fun decoderOutOfMemoryPropagatesAndDestroyReleasesNativeOnce() {
        decoder.decodeFailure = OutOfMemoryError("decode")
        val backend = backend()
        assertThrows(OutOfMemoryError::class.java) { backend.render(request()) }

        backend.destroy()
        backend.destroy()
        assertEquals(1, bridge.count("destroyRenderer"))
    }

    @Test
    fun destroyIsIdempotentAndRenderAfterDestroyFails() {
        val backend = backend()
        backend.render(request())
        backend.destroy()
        backend.destroy()

        assertEquals(1, bridge.count("unloadModel"))
        assertEquals(1, bridge.count("destroyRenderer"))
        val callsAfterDestroy = bridge.calls.size
        assertThrows(IllegalStateException::class.java) { backend.render(request()) }
        assertEquals(callsAfterDestroy, bridge.calls.size)
    }

    @Test
    fun largeTexturesAreDecodedWithPlannedSampleSize() {
        decoder.bounds = CubismNativeLive2DTextureBounds(4096, 4096)
        backend().render(request())

        assertEquals(listOf(2, 2), decoder.decodeSampleSizes)
    }

    private companion object {
        const val PACKAGE_A = "live2d-package-haru-00000000-0000-4000-8000-000000000001"
        const val PACKAGE_B = "live2d-package-haru-00000000-0000-4000-8000-000000000002"
        const val MODEL_JSON =
            """{"Version":3,"FileReferences":{"Moc":"m.moc3","Textures":["t/0.png","t/1.png"],"Pose":"m.pose3.json"},""" +
                """"Groups":[{"Target":"Parameter","Name":"LipSync","Ids":["ParamA"]}]}"""
        const val POSE_PA =
            """{"status":"active","confidence":1.0,"expression":"neutral","parameters":""" +
                """{"ParamAngleX":10.5,"ParamMouthOpenY":0.5,"ParamAngleY":3.0},"lookAt":{"yaw":0.0,"pitch":0.0}}"""
    }
}
