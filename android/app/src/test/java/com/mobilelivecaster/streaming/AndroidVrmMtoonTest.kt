package com.mobilelivecaster.streaming

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import kotlin.math.abs
import org.junit.Test

class AndroidVrmMtoonTest {
    @Test
    fun `matches shared native material descriptor and render vectors`() {
        val cases = javaClass.getResourceAsStream("/vrm/mtoon-parity.json")!!
            .bufferedReader().use { JSONArray(it.readText()) }
        for (index in 0 until cases.length()) exercise(cases.getJSONObject(index))
    }

    private fun exercise(vector: JSONObject) {
        val context = vector.getString("name")
        val model = vector.getJSONObject("model")
        val descriptor = AndroidVrmMtoon.parse(model)
        val expectedMaterials = vector.getJSONObject("materials")
        for (key in expectedMaterials.keys()) {
            val material = descriptor.materials.getValue(key.toInt())
            val actual = mapOf(
                "mtoon" to material.mtoon, "unlit" to material.unlit,
                "color" to material.color, "shade" to material.shade, "emission" to material.emission,
                "matcap" to material.matcap, "rim" to material.rim, "outline" to material.outline,
                "alphaMode" to material.alphaMode.name, "cutoff" to material.cutoff,
                "roughness" to material.roughness, "metallic" to material.metallic,
                "lighting" to with(material.lighting) { listOf(shift, toony, gi, rimPower, rimLift, rimMix) }
            )
            val expected = expectedMaterials.getJSONObject(key)
            for (field in expected.keys()) {
                val path = "$context material $key field $field"
                when (val value = expected.get(field)) {
                    is JSONArray -> assertVector(path, value, actual.getValue(field) as List<*>)
                    is Number -> assertEquals(path, value.toDouble(), actual.getValue(field) as Double, 1e-6)
                    else -> assertEquals(path, value, actual[field])
                }
            }
        }

        val expectedBinds = vector.getJSONObject("binds")
        assertEquals(context, expectedBinds.keys().asSequence().toSet(), descriptor.expressions.keys)
        for ((name, binds) in descriptor.expressions) {
            val expected = expectedBinds.getJSONArray(name)
            assertEquals("$context binds for $name", expected.length(), binds.size)
            binds.forEachIndexed { index, bind ->
                val row = expected.getJSONArray(index)
                assertEquals("$context index for $name", row.getInt(0), bind.index)
                assertEquals("$context channel for $name", row.getString(1), bind.channel.name)
                assertVector("$context target for $name", row, bind.target, offset = 2)
            }
        }

        val expectedBaselines = vector.optJSONObject("uvBaselines") ?: JSONObject()
        for (index in expectedBaselines.keys()) {
            val baselines = descriptor.materials.getValue(index.toInt()).uvBaselines
            val expected = expectedBaselines.getJSONObject(index)
            assertEquals(context, expected.keys().asSequence().toSet(), baselines.keys.map { it.parameter }.toSet())
            for ((slot, baseline) in baselines) {
                val row = expected.getJSONArray(slot.parameter)
                val transform = baseline.transform
                assertEquals(context, row.getString(0), baseline.scope.name)
                assertVector(context, row, transform.scale + transform.offset + transform.rotation, offset = 1)
            }
        }

        val expectedUv = vector.optJSONObject("uvBinds") ?: JSONObject()
        assertEquals(context, expectedUv.keys().asSequence().toSet(), descriptor.uvExpressions.keys)
        for ((name, binds) in descriptor.uvExpressions) {
            val expected = expectedUv.getJSONArray(name)
            assertEquals("$context UV binds for $name", expected.length(), binds.size)
            binds.forEachIndexed { index, bind ->
                val row = expected.getJSONArray(index)
                assertEquals(context, row.getInt(0), bind.materialIndex)
                assertEquals(context, row.getString(1), bind.scope.name)
                assertEquals(context, row.getString(2), bind.axes.name)
                assertVector(context, row, bind.target.scale + bind.target.offset, offset = 3)
            }
        }

        val labels = AndroidVrmMtoon.assignLabels(model, descriptor)
        val expectedLabels = vector.getJSONObject("labels")
        assertEquals(context, expectedLabels.keys().asSequence().associate { it.toInt() to expectedLabels.getString(it) }, labels)
        val materials = model.getJSONArray("materials")
        for ((index, label) in labels) assertEquals(context, label, materials.getJSONObject(index).getString("name"))
        val writers = vector.getJSONArray("instances").let { rows ->
            List(rows.length()) { index ->
                val row = rows.getJSONObject(index)
                val label = materials.getJSONObject(row.getInt("index")).getString("name")
                RecordingWriter(row, label)
            }
        }
        val runtime = VrmMaterialRuntime(descriptor, labels, writers)
        vector.optJSONArray("uvSamples")?.let { samples ->
            for (index in 0 until samples.length()) {
                val row = samples.getJSONArray(index)
                val writer = writers.single { it.id == row.getString(0) }
                val matrix = writer.writes.single { it.first == row.getString(1) }.second
                val u = row.getDouble(2)
                val v = row.getDouble(3)
                assertEquals(context, row.getDouble(4), u * matrix[0] + v * matrix[1] + matrix[2], 1e-6)
                assertEquals(context, row.getDouble(5), u * matrix[3] + v * matrix[4] + matrix[5], 1e-6)
            }
        }
        assertWrites("$context load", vector.getJSONObject("loadWrites"), writers)
        val frames = vector.getJSONArray("frames")
        for (index in 0 until frames.length()) {
            val frame = frames.getJSONObject(index)
            val weights = frame.getJSONObject("weights")
            runtime.apply(weights.keys().asSequence().associate {
                normalizeExpressionName(it) to when (weights.get(it)) {
                    "NaN" -> Float.NaN
                    "+Inf" -> Float.POSITIVE_INFINITY
                    "-Inf" -> Float.NEGATIVE_INFINITY
                    else -> weights.getDouble(it).toFloat()
                }
            })
            val phase = "$context frame $index"
            assertEquals(phase, frame.getInt("active"), runtime.activeExpressionCount)
            assertWrites(phase, frame.getJSONObject("writes"), writers)
        }
    }

    private fun assertWrites(context: String, expected: JSONObject, writers: List<RecordingWriter>) {
        for (writer in writers) {
            val calls = expected.optJSONArray(writer.id) ?: JSONArray()
            val path = "$context instance ${writer.id}"
            assertEquals("$path writes", calls.length(), writer.writes.size)
            writer.writes.forEachIndexed { index, (parameter, values) ->
                val call = calls.getJSONArray(index)
                assertEquals(path, call.getString(0), parameter)
                assertVector("$path parameter $parameter", call, values, offset = 1)
            }
            writer.writes.clear()
        }
    }

    private fun assertVector(context: String, expected: JSONArray, actual: List<*>, offset: Int = 0) {
        assertEquals(context, expected.length() - offset, actual.size)
        actual.forEachIndexed { index, value ->
            val target = expected.getDouble(index + offset)
            assertEquals(context, target, (value as Number).toDouble(), maxOf(1e-6, abs(target) * 1e-7))
        }
    }

    private class RecordingWriter(row: JSONObject, override val label: String) : VrmMaterialWriter {
        val id: String = row.getString("id")
        override val unlit: Boolean = row.optBoolean("unlit")
        override val masked: Boolean = row.optBoolean("masked")
        private val parameters = row.optJSONArray("params")?.let { params ->
            List(params.length(), params::getString)
        } ?: listOf("roughnessFactor", "metallicFactor", "baseColorFactor", "emissiveFactor")
        val writes = mutableListOf<Pair<String, List<Float>>>()

        override fun hasParameter(name: String): Boolean = name in parameters
        override fun setMatrix(name: String, values: FloatArray) {
            assertFalse(values.any { it.toRawBits() == Int.MIN_VALUE })
            writes.add(name to values.toList())
        }
        override fun setScalar(name: String, value: Float) { writes.add(name to listOf(value)) }
        override fun setColor(value: List<Float>) { writes.add("baseColorFactor" to value) }
        override fun setEmission(value: List<Float>) { writes.add("emissiveFactor" to value) }
        override fun setMaskThreshold(value: Float) { writes.add("maskThreshold" to listOf(value)) }
    }
}
