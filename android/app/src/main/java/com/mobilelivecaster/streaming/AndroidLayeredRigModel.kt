package com.mobilelivecaster.streaming

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import org.json.JSONArray
import org.json.JSONObject

internal data class RigPoint(val x: Float, val y: Float)
internal data class RigEye(val lashLine: RigPoint, val lashDrop: Float)
internal data class RigAnchors(
    val face: RigPoint, val neck: RigPoint, val mouth: RigPoint, val left: RigEye, val right: RigEye,
    val swayNeckY: Double = neck.y.toDouble(),
)
internal data class RigRect(val x: Int, val y: Int, val width: Int, val height: Int)
internal data class RigLayerMotion(val source: String, val side: String?, val headWeight: Float, val depth: Float) {
    val followsBreath = if (headWeight > 0f || source == "topwear" || source == "handwear") 1f else 0f
}
internal data class RigLayer(
    val id: String,
    val rect: RigRect,
    val motion: RigLayerMotion,
    val vertices: FloatArray,
    val indices: ShortArray,
    val rgba: ByteArray,
    val swayDepth: Double = motion.depth.toDouble(),
)

internal class LayeredRigLoadException(val code: String) : IllegalArgumentException(code)

internal class AndroidLayeredRigModel private constructor(
    val width: Int,
    val height: Int,
    val anchors: RigAnchors,
    val drawOrder: List<String>,
    val layers: List<RigLayer>,
) {
    companion object {
        /** Load from a stable in-memory package. The caller owns file I/O and entry provenance. */
        fun load(rigJson: ByteArray, textures: Map<String, ByteArray>): AndroidLayeredRigModel =
            load(rigJson, textures, ::decodePng)

        internal fun load(
            rigJson: ByteArray,
            textures: Map<String, ByteArray>,
            decode: (ByteArray) -> DecodedRigPng?,
        ): AndroidLayeredRigModel {
            val entries = textures.map { (name, bytes) ->
                LayeredRigEntry(name, LayeredRigEntryKind.FILE, bytes.size.toLong(), bytes.copyOf(minOf(33, bytes.size)))
            } + LayeredRigEntry("rig.json", LayeredRigEntryKind.FILE, rigJson.size.toLong(), ByteArray(0))
            val result = LayeredRigPackageContract.validate(LayeredRigSnapshot(entries, rigJson))
            if (!result.ok) throw LayeredRigLoadException(checkNotNull(result.code))

            val root = JSONObject(rigJson.toString(Charsets.UTF_8))
            val rawAnchors = root.getJSONObject("anchors")
            val eyes = rawAnchors.getJSONObject("eyes")
            val neck = rawAnchors.getJSONArray("neck")
            val anchors = RigAnchors(
                rawAnchors.getJSONArray("face").point(), neck.point(),
                rawAnchors.getJSONArray("mouth").point(), eyes.getJSONObject("L").eye(), eyes.getJSONObject("R").eye(),
                neck.getDouble(1),
            )
            val order = root.getJSONArray("drawOrder").let { array -> List(array.length(), array::getString) }
            val byId = root.getJSONArray("layers").let { array ->
                (0 until array.length()).map(array::getJSONObject).associateBy { it.getString("id") }
            }
            val layers = order.map { id ->
                val raw = byId.getValue(id)
                val rect = raw.getJSONObject("rect").let {
                    RigRect(it.getInt("x"), it.getInt("y"), it.getInt("width"), it.getInt("height"))
                }
                val decoded = decode(textures.getValue(raw.getString("texture")))
                    ?: throw LayeredRigLoadException("E_PNG_DECODE")
                if (decoded.width != rect.width || decoded.height != rect.height ||
                    decoded.argb.size != rect.width * rect.height
                ) {
                    throw LayeredRigLoadException("E_PNG_DECODE_SIZE")
                }
                val positions = raw.getJSONArray("vertices")
                val vertices = FloatArray(positions.length() * 2)
                for (i in 0 until positions.length() step 2) {
                    val x = positions.getDouble(i)
                    val y = positions.getDouble(i + 1)
                    val offset = i * 2
                    vertices[offset] = x.toFloat()
                    vertices[offset + 1] = y.toFloat()
                    vertices[offset + 2] = ((x - rect.x) / rect.width).toFloat()
                    vertices[offset + 3] = ((y - rect.y) / rect.height).toFloat()
                }
                val triangles = raw.getJSONArray("triangles")
                val depth = raw.getDouble("depth")
                RigLayer(
                    id, rect,
                    RigLayerMotion(
                        raw.getString("source"), if (raw.isNull("side")) null else raw.getString("side"),
                        raw.getDouble("headWeight").toFloat(), depth.toFloat(),
                    ),
                    vertices, ShortArray(triangles.length()) { triangles.getInt(it).toShort() },
                    straightArgbToPremultipliedRgba(decoded.argb),
                    depth,
                )
            }
            return AndroidLayeredRigModel(root.getInt("width"), root.getInt("height"), anchors, order, layers)
        }

        private fun JSONArray.point() = RigPoint(getDouble(0).toFloat(), getDouble(1).toFloat())

        private fun JSONObject.eye() = RigEye(getJSONArray("lashLine").point(), getDouble("lashDrop").toFloat())

        internal fun decodePng(bytes: ByteArray): DecodedRigPng? {
            val options = BitmapFactory.Options().apply {
                inPreferredConfig = Bitmap.Config.ARGB_8888
                inPremultiplied = false
                inScaled = false
            }
            val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options) ?: return null
            return try {
                val pixels = IntArray(bitmap.width * bitmap.height)
                bitmap.getPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
                DecodedRigPng(bitmap.width, bitmap.height, pixels)
            } finally {
                bitmap.recycle()
            }
        }
    }
}

internal data class DecodedRigPng(val width: Int, val height: Int, val argb: IntArray)

internal fun straightArgbToPremultipliedRgba(argb: IntArray): ByteArray {
    val rgba = ByteArray(argb.size * 4)
    for ((index, pixel) in argb.withIndex()) {
        val alpha = pixel ushr 24
        val offset = index * 4
        rgba[offset] = premultiply(pixel ushr 16 and 255, alpha)
        rgba[offset + 1] = premultiply(pixel ushr 8 and 255, alpha)
        rgba[offset + 2] = premultiply(pixel and 255, alpha)
        rgba[offset + 3] = alpha.toByte()
    }
    return rgba
}

private fun premultiply(channel: Int, alpha: Int) = ((channel * alpha + 127) / 255).toByte()
