package com.mobilelivecaster.streaming

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import java.nio.ByteBuffer
import java.nio.ByteOrder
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

    private val swapFixture: JSONObject by lazy {
        javaClass.getResourceAsStream("/vrm/mtoon-custom-swap.json")!!.bufferedReader().use { JSONObject(it.readText()) }
    }

    @Test
    fun `plans custom MToon swaps from the shared fixture`() {
        val cases = swapFixture.getJSONArray("cases")
        assertTrue(cases.length() > 0)
        for (index in 0 until cases.length()) exerciseSwap(cases.getJSONObject(index))
    }

    private fun bin(vector: JSONObject): GlbBin? = vector.optString("binBase64").takeIf { it.isNotEmpty() }?.let {
        val bytes = AndroidVrmMtoonSwap.decodeBase64(it)!!
        GlbBin(bytes, 0, bytes.size)
    }

    private fun planFor(vector: JSONObject): Triple<VrmMaterialDescriptor, Map<Int, String>, MtoonSwapPlan> {
        val model = vector.getJSONObject("gltf")
        vector.optJSONObject("sanitizedBaseColorTransforms")?.let { expected ->
            val json = model.toString().toByteArray(Charsets.UTF_8)
            val jsonLength = (json.size + 3) and -4
            val bytes = ByteBuffer.allocate(20 + jsonLength).order(ByteOrder.LITTLE_ENDIAN).apply {
                putInt(0x46546C67)
                putInt(2)
                putInt(capacity())
                putInt(jsonLength)
                putInt(0x4E4F534A)
                put(json)
                while (hasRemaining()) put(' '.code.toByte())
            }.array()
            val prepared = prepareVrmModelForFilament(VrmModelData(bytes, bytes.size))
            val glb = prepared.modelData
            val length = ByteBuffer.wrap(glb.bytes).order(ByteOrder.LITTLE_ENDIAN).getInt(12)
            val sanitized = JSONObject(String(glb.bytes, 20, length, Charsets.UTF_8))
            for (index in expected.keys()) {
                val extensions = sanitized.getJSONArray("materials").getJSONObject(index.toInt())
                    .getJSONObject("pbrMetallicRoughness").getJSONObject("baseColorTexture").getJSONObject("extensions")
                if (expected.isNull(index)) assertFalse(extensions.has("KHR_texture_transform"))
                else assertEquals(expected.getJSONObject(index).toString(), extensions.getJSONObject("KHR_texture_transform").toString())
            }
            val descriptor = prepared.descriptor.materials
            val labels = prepared.materialLookupNames
            return Triple(descriptor, labels, AndroidVrmMtoonSwap.plan(prepared.gltf, descriptor, labels, bin(vector)))
        }
        val descriptor = AndroidVrmMtoon.parse(model)
        vector.optJSONObject("rawOnlyLegacyUv")?.let { expected ->
            val filtered = descriptor.uvExpressions
            val raw = descriptor.legacyUvExpressions!!
            val rawOnly = raw.mapValues { (name, binds) ->
                binds.filterNot { it in filtered[name].orEmpty() }
            }.filterValues { it.isNotEmpty() }
            val expectedOnly = expected.keys().asSequence().associateWith { name ->
                val binds = expected.getJSONArray(name)
                List(binds.length()) { index ->
                    val bind = binds.getJSONObject(index)
                    val target = bind.getJSONObject("target")
                    fun components(key: String) = target.getJSONArray(key).let { listOf(it.getDouble(0), it.getDouble(1)) }
                    UvBind(bind.getInt("materialIndex"), UvScope.valueOf(bind.getString("scope")),
                        UvTransform(components("scale"), components("offset"), target.getDouble("rotation")),
                        UvAxes.valueOf(bind.getString("axes")))
                }
            }
            assertEquals(vector.getString("name"), expectedOnly, rawOnly)
        }
        val labels = AndroidVrmMtoon.assignLabels(model, descriptor)
        val source = AndroidVrmMtoon.sourceForCustomSwap(model, labels)
        return Triple(descriptor, labels, AndroidVrmMtoonSwap.plan(source, descriptor, labels, bin(vector)))
    }

    private fun exerciseSwap(vector: JSONObject) {
        val context = vector.getString("name")
        val (descriptor, labels, plan) = planFor(vector)
        val expected = vector.getJSONObject("expected")
        val expectedLabels = expected.getJSONObject("labels")
        assertEquals(context, expectedLabels.keys().asSequence().associate { it.toInt() to expectedLabels.getString(it) }, labels)
        val materials = expected.getJSONObject("materials")
        assertEquals(context, materials.keys().asSequence().map(String::toInt).toSet(), plan.eligible.keys + plan.rejected.keys)
        for (key in materials.keys()) {
            val index = key.toInt()
            val row = materials.getJSONObject(key)
            val path = "$context material $index"
            if (!row.getBoolean("eligible")) {
                assertNull(path, plan.eligible[index])
                assertEquals(path, row.getString("reason"), plan.rejected[index])
                continue
            }
            assertNull("$path rejected ${plan.rejected[index]}", plan.rejected[index])
            val material = plan.eligible.getValue(index)
            assertEquals(path, row.getString("label"), material.label)
            assertEquals(path, row.getString("variant"), material.variant.name.lowercase())
            if (row.isNull("maskThreshold")) assertNull(path, material.maskThreshold)
            else assertEquals(path, row.getDouble("maskThreshold"), material.maskThreshold!!.toDouble(), 1e-7)
            assertEquals(path, row.getBoolean("doubleSided"), material.doubleSided)
            assertEquals(path, row.getString("culling"), if (material.doubleSided) "NONE" else "BACK")
            val uniforms = row.getJSONObject("uniforms")
            assertEquals(path, uniforms.keys().asSequence().toSet(), material.uniforms.keys)
            for ((name, values) in material.uniforms) {
                assertVector("$path uniform $name", uniforms.getJSONArray(name), values.toList())
            }
            row.optJSONArray("uberBaseColorUvMatrix")?.let { uber ->
                val transform = descriptor.materials.getValue(index).uvBaselines.getValue(UvSlot.BASE_COLOR).transform
                assertVector("$path uber matrix", uber, transform.matrix().toList())
            }
            val textures = row.getJSONObject("textures")
            assertEquals(path, textures.keys().asSequence().toSet(), material.textures.map { it.slot.parameter }.toSet())
            for (binding in material.textures) {
                val texture = textures.getJSONObject(binding.slot.parameter)
                val texturePath = "$path texture ${binding.slot.parameter}"
                assertEquals(texturePath, texture.getInt("image"), binding.image)
                assertEquals(texturePath, texture.getBoolean("srgb"), binding.slot.srgb)
                assertEquals(texturePath, texture.getString("wrapS"), binding.sampler.wrapS.name)
                assertEquals(texturePath, texture.getString("wrapT"), binding.sampler.wrapT.name)
                assertEquals(texturePath, texture.getString("magFilter"), binding.sampler.magFilter.name)
                assertEquals(texturePath, texture.getString("minFilter"), binding.sampler.minFilter.name)
            }
        }
        val images = expected.optJSONObject("images") ?: JSONObject()
        assertEquals(context, images.keys().asSequence().map(String::toInt).toSet(), plan.images.keys)
        for ((index, image) in plan.images) {
            val row = images.getJSONObject(index.toString())
            assertEquals(context, row.getString("source"), image.source)
            assertEquals(context, row.getString("mimeType"), image.mimeType)
            assertEquals(context, row.getInt("byteLength"), image.length)
        }
        val requests = expected.optJSONArray("textureRequests") ?: JSONArray()
        assertEquals(context, List(requests.length()) { requests.getJSONArray(it).let { r -> listOf(r.get(0), r.get(1), r.get(2)) } },
            plan.textureRequests().map { (key, mip) -> listOf(key.image, key.srgb, mip) })
        val live = vector.optJSONArray("live") ?: return
        val primitives = List(live.length()) { live.getJSONArray(it).let { row -> MtoonLivePrimitive(row.getString(0), row.getInt(1), row.getString(2)) } }
        val commit = expected.getJSONObject("commit")
        val matches = AndroidVrmMtoonSwap.matchLivePrimitives(primitives, plan)
        assertEquals(context, commit.keys().asSequence().map(String::toInt).toSet(), matches.keys)
        for ((index, matched) in matches) {
            val rows = commit.getJSONArray(index.toString())
            assertEquals(context, List(rows.length()) { rows.getJSONArray(it).let { r -> r.getString(0) to r.getInt(1) } },
                matched.map { it.renderable to it.primitive })
        }
    }

    @Test
    fun `rejects custom texture dimensions beyond the device and 16-bit limits`() {
        assertTrue(AndroidVrmMtoonSwap.textureDimensionsSupported(1, 1, 4096))
        assertTrue(AndroidVrmMtoonSwap.textureDimensionsSupported(4096, 4096, 4096))
        assertFalse(AndroidVrmMtoonSwap.textureDimensionsSupported(4097, 1, 4096))
        assertFalse(AndroidVrmMtoonSwap.textureDimensionsSupported(1, 4097, 4096))
        assertFalse(AndroidVrmMtoonSwap.textureDimensionsSupported(0, 1, 4096))
        assertFalse(AndroidVrmMtoonSwap.textureDimensionsSupported(1, -1, 4096))
        assertTrue(AndroidVrmMtoonSwap.textureDimensionsSupported(65_535, 65_535, Int.MAX_VALUE))
        assertFalse(AndroidVrmMtoonSwap.textureDimensionsSupported(65_536, 1, Int.MAX_VALUE))
    }

    @Test
    fun `rollback keeps custom resources alive until asset teardown when a restore fails`() {
        val events = mutableListOf<String>()
        val freed = AndroidVrmMtoonSwap.rollback(
            listOf(1, 2, 3),
            { binding ->
                events += "restore $binding"
                if (binding == 2) error("restore failed")
                true
            },
            { events += "free" }
        )
        assertFalse(freed)
        assertEquals(listOf("restore 3", "restore 2", "restore 1"), events)
        // The model keeps the swap; teardown destroys the asset before freeing the replacements.
        events += "destroyAsset"
        if (!freed) events += "free"
        assertEquals(events.indexOf("destroyAsset") + 1, events.indexOf("free"))

        events.clear()
        assertFalse(AndroidVrmMtoonSwap.rollback(listOf(1, 2), { events += "restore $it"; it != 2 }, { events += "free" }))
        assertEquals(listOf("restore 2", "restore 1"), events)

        events.clear()
        assertTrue(AndroidVrmMtoonSwap.rollback(listOf(1, 2), { events += "restore $it"; true }, { events += "free" }))
        assertEquals(listOf("restore 2", "restore 1", "free"), events)
    }

    @Test
    fun `custom and uber UV matrices agree on the shared parity sample`() {
        val parity = swapFixture.getJSONObject("uvParity")
        val transform = UvTransform(
            listOf(parity.getJSONArray("scale").getDouble(0), parity.getJSONArray("scale").getDouble(1)),
            listOf(parity.getJSONArray("offset").getDouble(0), parity.getJSONArray("offset").getDouble(1)),
            parity.getDouble("rotation")
        )
        val (u, v) = parity.getJSONArray("input").let { it.getDouble(0) to it.getDouble(1) }
        val expected = parity.getJSONArray("expected")
        assertEquals(-0.95, expected.getDouble(0), 0.0)
        assertEquals(0.275, expected.getDouble(1), 0.0)
        val uber = transform.matrix()
        val custom = transform.customMatrix()
        assertVector("uber", parity.getJSONArray("uberMatrix"), uber.toList())
        assertVector("custom", parity.getJSONArray("customMatrix"), custom.toList())
        assertEquals(-0.95, u * uber[0] + v * uber[1] + uber[2], 1e-6)
        assertEquals(0.275, u * uber[3] + v * uber[4] + uber[5], 1e-6)
        assertEquals(-0.95, u * custom[0] + v * custom[3] + custom[6], 1e-6)
        assertEquals(0.275, u * custom[1] + v * custom[4] + custom[7], 1e-6)
        assertFalse(custom.any { it.toRawBits() == Int.MIN_VALUE })
    }

    @Test
    fun `locates the GLB BIN chunk with overflow-safe bounds`() {
        val cases = swapFixture.getJSONArray("glbCases")
        for (index in 0 until cases.length()) {
            val row = cases.getJSONObject(index)
            val size = row.getInt("fileBytes")
            val buffer = ByteBuffer.allocate(size).order(ByteOrder.LITTLE_ENDIAN)
            val jsonLength = row.getLong("jsonChunkLength")
            buffer.putInt(0, 0x46546C67).putInt(4, 2).putInt(8, row.getLong("declaredLength").toInt())
                .putInt(12, jsonLength.toInt()).putInt(16, 0x4E4F534A)
            if (20 + jsonLength + 8 <= size) {
                buffer.putInt((20 + jsonLength).toInt(), row.optLong("binChunkLength").toInt())
                buffer.putInt((24 + jsonLength).toInt(), row.optLong("binChunkType", 0x004E4942).toInt())
            }
            val bin = AndroidVrmMtoonSwap.locateGlbBin(buffer.array(), size)
            val context = row.getString("name")
            if (row.isNull("bin")) {
                assertNull(context, bin)
            } else {
                val expected = row.getJSONArray("bin")
                assertEquals(context, expected.getInt(0), bin!!.offset)
                assertEquals(context, expected.getInt(1), bin.length)
            }
        }
        assertNull(AndroidVrmMtoonSwap.locateGlbBin(ByteArray(8), 8))
    }

    @Test
    fun `computes texture mip chains and the per-model budget`() {
        assertEquals(swapFixture.getJSONObject("constants").getLong("textureBudgetBytes"), AndroidVrmMtoonSwap.TEXTURE_BUDGET_BYTES)
        val sizes = swapFixture.getJSONArray("textureSizes")
        for (index in 0 until sizes.length()) {
            val row = sizes.getJSONArray(index)
            val levels = if (row.getBoolean(2)) AndroidVrmMtoonSwap.mipLevels(row.getInt(0), row.getInt(1)) else 1
            assertEquals(row.toString(), row.getInt(3), levels)
            assertEquals(row.toString(), row.getLong(4), AndroidVrmMtoonSwap.textureBytes(row.getInt(0), row.getInt(1), levels))
        }
        val constants = swapFixture.getJSONObject("constants")
        assertVector("light", constants.getJSONArray("lightDirection"), AndroidVrmMtoonSwap.lightDirection.toList())
        assertVector("sky", constants.getJSONArray("ambientSkyColor"), AndroidVrmMtoonSwap.ambientSkyColor.toList())
    }

    @Test
    fun `decodes only strict canonical base64`() {
        assertEquals("Man", String(AndroidVrmMtoonSwap.decodeBase64("TWFu")!!))
        assertEquals("Ma", String(AndroidVrmMtoonSwap.decodeBase64("TWE=")!!))
        assertEquals("M", String(AndroidVrmMtoonSwap.decodeBase64("TQ==")!!))
        for (invalid in listOf("", "TWF", "TW=u", "====", "TR==", "TWE\n", "T WE=")) {
            assertNull(invalid, AndroidVrmMtoonSwap.decodeBase64(invalid))
        }
    }

    @Test
    fun `drives mixed uber and custom writers from the shared runtime vectors`() {
        val cases = swapFixture.getJSONArray("runtimeCases")
        for (index in 0 until cases.length()) {
            val vector = cases.getJSONObject(index)
            val context = vector.getString("name")
            val (descriptor, labels, plan) = planFor(vector)
            val eligibility = vector.getJSONObject("eligibility")
            for (key in eligibility.keys()) {
                val expected = eligibility.get(key)
                if (expected == true) assertTrue(context, key.toInt() in plan.eligible)
                else assertEquals(context, expected, plan.rejected[key.toInt()])
            }
            val materials = vector.getJSONObject("gltf").getJSONArray("materials")
            val writers = vector.getJSONArray("instances").let { rows ->
                List(rows.length()) { row ->
                    val instance = rows.getJSONObject(row)
                    RecordingWriter(instance, materials.getJSONObject(instance.getInt("index")).getString("name"))
                }
            }
            val runtime = VrmMaterialRuntime(descriptor, labels, writers, plan.eligible)
            assertWrites("$context load", vector.getJSONObject("loadWrites"), writers)
            val frames = vector.getJSONArray("frames")
            for (frameIndex in 0 until frames.length()) {
                val frame = frames.getJSONObject(frameIndex)
                val weights = frame.getJSONObject("weights")
                runtime.apply(weights.keys().asSequence().associate { it to weights.getDouble(it).toFloat() })
                val phase = "$context frame $frameIndex"
                assertEquals(phase, frame.getInt("active"), runtime.activeExpressionCount)
                frame.optJSONObject("resetToStagedMain")?.let { resets ->
                    for (id in resets.keys()) {
                        val staged = plan.eligible.getValue(resets.getInt(id)).uniforms.getValue("baseColorUvMatrix")
                        val reset = writers.single { it.id == id }.writes.single { it.first == "baseColorUvMatrix" }
                        assertEquals("$phase $id exact staged Main UV reset", staged.toList(), reset.second)
                    }
                }
                assertWrites(phase, frame.getJSONObject("writes"), writers)
            }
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
        override val mode: VrmWriterMode =
            if (row.optString("mode") == "custom") VrmWriterMode.CUSTOM_MTOON else VrmWriterMode.UBERSHADER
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
        override fun setVector(name: String, value: List<Float>) { writes.add(name to value) }
        override fun setMaskThreshold(value: Float) { writes.add("maskThreshold" to listOf(value)) }
    }
}
