package com.mobilelivecaster.streaming

import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import androidx.test.platform.app.InstrumentationRegistry
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidVrmMtoonOutlineDeviceTest {
    private val context get() = InstrumentationRegistry.getInstrumentation().targetContext

    @Test
    fun productionFaultsPublishExactlyTheOrdinaryGeometryAndAllowAnotherLoad() {
        withModels { original, replacement ->
            val faults = listOf(
                "serialize", "createAsset", "loadResources", "matchPrimitives", "loadMaterial",
                "uploadTexture:0", "uploadTexture:1", "createSurface", "createOutline", "createExpressions",
                "assignMaterial:0", "assignMaterial:1", "assignMaterial:3", "assignBlendOrder", "validateBinding", "insertScene"
            )
            var failing = ""
            var observed = 0
            val session = FilamentSession { boundary ->
                if (boundary == failing) {
                    observed++
                    error(boundary)
                }
            }
            try {
                for (fault in faults) {
                    failing = fault
                    observed = 0
                    session.render(context, original, "{}").bitmap.recycle()
                    assertEquals(fault, 1, observed)
                    val ordinary = session.modelResources()
                    assertEquals(fault, 2, ordinary.primitives)
                    assertEquals(fault, 0, ordinary.instances)
                    assertEquals(fault, 0, ordinary.textures)
                    failing = ""
                    val result = session.render(context, replacement, "{}")
                    assertEquals(fault, 4, session.modelResources().primitives)
                    assertOutlinePixels(result.bitmap)
                    result.bitmap.recycle()
                    session.unloadModel()
                    assertEmpty(session)
                }
            } finally {
                session.destroy()
            }
        }
    }

    @Test
    fun loadRenderReplaceAndReleaseOneHundredTimes() {
        withModels { first, second ->
            val session = FilamentSession()
            try {
                repeat(100) {
                    val left = session.render(context, first, "{}")
                    left.bitmap.recycle()
                    val right = session.render(context, second, "{}")
                    assertOutlinePixels(right.bitmap)
                    right.bitmap.recycle()
                    val resources = session.modelResources()
                    assertEquals(4, resources.primitives)
                    assertEquals(2, resources.instances)
                    assertEquals(2, resources.textures)
                    session.unloadModel()
                    assertEmpty(session)
                }
            } finally {
                session.destroy()
            }
        }
    }

    private fun assertEmpty(session: FilamentSession) {
        val resources = session.modelResources()
        assertTrue(resources.cachedMaterials in 0..6)
        assertEquals(MtoonModelResources(0, 0, 0, 0, false, resources.cachedMaterials), resources)
    }

    private fun assertOutlinePixels(bitmap: Bitmap) {
        val y = bitmap.height / 2
        val magenta = (0 until bitmap.width).count { x ->
            val pixel = bitmap.getPixel(x, y)
            Color.alpha(pixel) > 128 && Color.red(pixel) > 2 * Color.green(pixel) &&
                Color.blue(pixel) > 2 * Color.green(pixel)
        }
        assertTrue("Expected a magenta shell on the central scanline, found $magenta pixels", magenta > 0)
        assertTrue(Color.alpha(bitmap.getPixel(0, 0)) < 32)
    }

    private fun withModels(run: (String, String) -> Unit) {
        val first = File.createTempFile("mlc-outline-render-", ".glb", context.cacheDir)
        val second = File.createTempFile("mlc-outline-replace-", ".glb", context.cacheDir)
        try {
            val bytes = sphere()
            first.writeBytes(bytes)
            second.writeBytes(bytes)
            run(Uri.fromFile(first).toString(), Uri.fromFile(second).toString())
        } finally {
            first.delete()
            second.delete()
        }
    }

    private fun sphere(): ByteArray {
        val segments = 32
        val stride = segments + 1
        val vertexCount = stride * stride
        val data = ByteBuffer.allocate(262144).order(ByteOrder.LITTLE_ENDIAN)
        val views = JSONArray()
        val accessors = JSONArray()
        fun blob(write: () -> Unit): Int {
            while (data.position() % 4 != 0) data.put(0)
            val offset = data.position()
            write()
            val index = views.length()
            views.put(JSONObject().put("buffer", 0).put("byteOffset", offset).put("byteLength", data.position() - offset))
            return index
        }
        fun accessor(type: String, component: Int, count: Int, view: Int): JSONObject =
            JSONObject().put("type", type).put("componentType", component).put("count", count).put("bufferView", view)
        val positions = blob {
            for (row in 0..segments) for (col in 0..segments) {
                val latitude = PI * row / segments
                val longitude = 2 * PI * col / segments
                data.putFloat((sin(latitude) * cos(longitude)).toFloat()).putFloat(cos(latitude).toFloat())
                    .putFloat((sin(latitude) * sin(longitude)).toFloat())
            }
        }
        accessors.put(accessor("VEC3", 5126, vertexCount, positions).put("min", JSONArray(listOf(-1,-1,-1)))
            .put("max", JSONArray(listOf(1,1,1))))
        accessors.put(accessor("VEC3", 5126, vertexCount, positions))
        accessors.put(accessor("VEC2", 5126, vertexCount, blob {
            for (row in 0..segments) for (col in 0..segments) {
                data.putFloat(col.toFloat() / segments).putFloat(row.toFloat() / segments)
            }
        }))
        for (hemisphere in 0..1) {
            val indices = mutableListOf<Int>()
            for (row in hemisphere * segments / 2 until (hemisphere + 1) * segments / 2) {
                for (col in 0 until segments) {
                    val a = row * stride + col
                    val b = a + 1
                    val c = a + stride
                    val d = c + 1
                    if (row < segments - 1) indices.addAll(listOf(b, d, c))
                    if (row > 0) indices.addAll(listOf(a, b, c))
                }
            }
            accessors.put(accessor("SCALAR", 5123, indices.size, blob {
                for (index in indices) data.putShort(index.toShort())
            }))
        }
        val png = ByteArrayOutputStream().also { output ->
            val bitmap = Bitmap.createBitmap(2, 2, Bitmap.Config.ARGB_8888)
            bitmap.eraseColor(Color.WHITE)
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, output)
            bitmap.recycle()
        }.toByteArray()
        val image = blob { data.put(png) }
        val binLength = data.position()
        val root = JSONObject("""
            {"asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[0]}],"nodes":[{"mesh":0}],
             "meshes":[{"primitives":[
                {"material":0,"indices":3,"attributes":{"POSITION":0,"NORMAL":1,"TEXCOORD_0":2}},
                {"material":0,"indices":4,"attributes":{"POSITION":0,"NORMAL":1,"TEXCOORD_0":2}}]}],
             "extensions":{"VRMC_vrm":{"specVersion":"1.0"}},
             "materials":[{"name":"sphere","alphaMode":"BLEND",
                "pbrMetallicRoughness":{"baseColorFactor":[0,1,0,1],"baseColorTexture":{"index":0}},
                "extensions":{"VRMC_materials_mtoon":{"specVersion":"1.0","shadeColorFactor":[0,0.2,0],
                "outlineWidthMode":"screenCoordinates","outlineWidthFactor":0.01,"outlineColorFactor":[1,0,1],
                "outlineLightingMixFactor":0,"outlineWidthMultiplyTexture":{"index":0}}}}],
             "textures":[{"source":0}],"images":[{"bufferView":$image,"mimeType":"image/png"}]}
        """).put("accessors", accessors).put("bufferViews", views)
            .put("buffers", JSONArray().put(JSONObject().put("byteLength", binLength)))
        val json = root.toString().toByteArray(Charsets.UTF_8)
        val jsonLength = (json.size + 3) and -4
        val paddedBin = (binLength + 3) and -4
        return ByteBuffer.allocate(28 + jsonLength + paddedBin).order(ByteOrder.LITTLE_ENDIAN).apply {
            putInt(0x46546C67).putInt(2).putInt(capacity()).putInt(jsonLength).putInt(0x4E4F534A).put(json)
            while (position() < 20 + jsonLength) put(' '.code.toByte())
            putInt(paddedBin).putInt(0x004E4942).put(data.array(), 0, binLength)
        }.array()
    }
}
