package com.mobilelivecaster.streaming

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.util.Base64
import androidx.exifinterface.media.ExifInterface
import androidx.test.core.app.ApplicationProvider
import com.facebook.react.bridge.BridgeReactContext
import com.facebook.react.bridge.JavaOnlyArray
import com.facebook.react.bridge.PromiseImpl
import com.facebook.react.bridge.ReadableMap
import com.mobilelivecaster.BuildConfig
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class LayeredRigIllustrationDecodeTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()

    @Test
    fun returnsTightlyPackedTopDownStraightRgbaAndDownfits() {
        val bytes = encode(2, 2, Bitmap.CompressFormat.PNG) {
            it.setPixels(intArrayOf(Color.RED, Color.GREEN, Color.BLUE, Color.argb(128, 200, 100, 50)), 0, 2, 0, 0, 2, 2)
        }
        val small = LayeredRigIllustrationIngress.decode(bytes)
        assertEquals(2, small.width)
        assertEquals(2, small.height)
        assertEquals(listOf(255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255), small.rgba.take(12).map { it.toInt() and 255 })
        for ((channel, expected) in listOf(200, 100, 50, 128).withIndex()) {
            assertEquals(expected.toDouble(), (small.rgba[12 + channel].toInt() and 255).toDouble(), 1.0)
        }

        val large = LayeredRigIllustrationIngress.decode(encode(2048, 1024, Bitmap.CompressFormat.PNG) {
            it.eraseColor(Color.WHITE)
        })
        assertEquals(768, large.width)
        assertEquals(384, large.height)
        assertEquals(768 * 384 * 4, large.rgba.size)
    }

    @Test
    fun appliesJpegExifOrientationToDimensionsAndContent() {
        val file = File.createTempFile("rig-exif-", ".jpg", context.cacheDir)
        try {
            val jpeg = encode(80, 40, Bitmap.CompressFormat.JPEG) { bitmap ->
                val colors = IntArray(80 * 40) { if (it % 80 < 40) Color.RED else Color.BLUE }
                bitmap.setPixels(colors, 0, 80, 0, 0, 80, 40)
            }
            file.writeBytes(jpeg)
            ExifInterface(file).apply {
                setAttribute(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_ROTATE_90.toString())
                saveAttributes()
            }
            val result = LayeredRigIllustrationIngress.decode(file.readBytes())
            assertEquals(40, result.width)
            assertEquals(80, result.height)
            val top = (10 * result.width + 10) * 4
            val bottom = (70 * result.width + 10) * 4
            assertTrue((result.rgba[top].toInt() and 255) > 230)
            assertTrue((result.rgba[bottom + 2].toInt() and 255) > 230)
        } finally {
            file.delete()
        }
    }

    @Test
    fun rejectsCorruptAndIncompleteImages() {
        val png = encode(32, 32, Bitmap.CompressFormat.PNG) { it.eraseColor(Color.RED) }
        val jpeg = encode(32, 32, Bitmap.CompressFormat.JPEG) { it.eraseColor(Color.BLUE) }
        val corruptPng = png.copyOf().also { it[it.lastIndex] = (it.last().toInt() xor 1).toByte() }
        for (bad in listOf(byteArrayOf(1, 2, 3), png.copyOf(png.size - 12), corruptPng, jpeg.copyOf(jpeg.size - 2))) {
            assertThrows(Exception::class.java) { LayeredRigIllustrationIngress.decode(bad) }
        }
    }

    @Test
    fun generatedZipStagesAndFailedReplacementPreservesExistingPackage() {
        val temp = File.createTempFile("rig-ingress-", ".dir", context.cacheDir)
        check(temp.delete() && temp.mkdir())
        val files = File(temp, "files").apply { check(mkdir()) }
        val cache = File(temp, "cache").apply { check(mkdir()) }
        val module = SceneStoreModule(object : BridgeReactContext(context) {
            override fun getFilesDir(): File = files
            override fun getCacheDir(): File = cache
        })
        try {
            val texture = encode(1, 1, Bitmap.CompressFormat.PNG) { it.eraseColor(Color.WHITE) }
            val zip = ByteArrayOutputStream().also { output ->
                ZipOutputStream(output).use { archive ->
                    val entries = LAYERED_RIG_LAYER_IDS.map { "$it.png" to texture } + ("rig.json" to rigJson())
                    for ((name, bytes) in entries) {
                        archive.putNextEntry(ZipEntry(name))
                        archive.write(bytes)
                        archive.closeEntry()
                    }
                }
            }.toByteArray()
            val staged = stage(module, zip, JavaOnlyArray.of())
            if (!BuildConfig.LAYERED_RIG_ENABLED) {
                assertEquals("layered_rig_feature_disabled", staged.code)
                assertTrue(cache.list().orEmpty().isEmpty())
                return
            }
            assertTrue(staged.code, staged.code == null)
            val id = checkNotNull(staged.map.getString("packageId"))
            assertEquals("rig-${staged.map.getString("packageHash")}", id)
            val packageDir = File(LayeredRigPackageReferencePolicy.packagesRoot(files), id)
            assertTrue(LayeredRigPackageContract.validateDirectory(packageDir).ok)
            assertTrue(cache.list().orEmpty().isEmpty())

            val failed = stage(module, zip.copyOf(zip.size / 2), JavaOnlyArray.of(id))
            assertEquals("layered_rig_package_invalid", failed.code)
            assertTrue(LayeredRigPackageContract.validateDirectory(packageDir).ok)
            assertEquals(listOf(id), packageDir.parentFile?.list()?.toList())
            assertTrue(cache.list().orEmpty().isEmpty())
        } finally {
            module.invalidate()
            temp.deleteRecursively()
        }
    }

    private data class StageResult(val map: ReadableMap, val code: String? = null)

    private fun stage(module: SceneStoreModule, zip: ByteArray, retain: JavaOnlyArray): StageResult {
        val results = ArrayBlockingQueue<StageResult>(1)
        val promise = PromiseImpl(
            { values -> results.add(StageResult(values.single() as ReadableMap)) },
            { values ->
                val error = values.single() as ReadableMap
                results.add(StageResult(error, error.getString("code")))
            },
        )
        module.stageGeneratedLayeredRigZip(Base64.encodeToString(zip, Base64.NO_WRAP), retain, promise)
        return checkNotNull(results.poll(10, TimeUnit.SECONDS))
    }

    private fun encode(width: Int, height: Int, format: Bitmap.CompressFormat, init: (Bitmap) -> Unit): ByteArray {
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        try {
            init(bitmap)
            val output = ByteArrayOutputStream()
            check(bitmap.compress(format, 100, output))
            return output.toByteArray()
        } finally {
            bitmap.recycle()
        }
    }

    private fun rigJson(): ByteArray {
        val layers = LAYERED_RIG_LAYER_IDS.joinToString(",") { id ->
            val side = if (id.endsWith("-L") || id.endsWith("-R")) "\"${id.last()}\"" else "null"
            """
            {"id":"$id","source":"test","side":$side,"texture":"$id.png",
            "rect":{"x":0,"y":0,"width":1,"height":1},"headWeight":1,"depth":0.6,
            "vertices":[0,0,1,0,1,1,0,1],"triangles":[0,1,2,0,2,3]}
            """.trimIndent()
        }
        val order = LAYERED_RIG_LAYER_IDS.joinToString(",") { "\"$it\"" }
        return """
            {"schemaVersion":1,"width":768,"height":768,"anchors":{"face":[180,160],"neck":[180,350],
            "mouth":[176,272],"eyes":{"L":{"lashLine":[112,176],"lashDrop":8},
            "R":{"lashLine":[256,176],"lashDrop":8}}},"drawOrder":[$order],"layers":[$layers]}
        """.trimIndent().toByteArray()
    }
}
