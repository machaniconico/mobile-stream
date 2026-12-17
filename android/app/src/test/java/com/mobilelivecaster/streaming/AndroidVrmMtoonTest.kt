package com.mobilelivecaster.streaming

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.assertThrows
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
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

    private val outlineFixture: JSONObject by lazy {
        javaClass.getResourceAsStream("/vrm/mtoon-outline.json")!!.bufferedReader().use { JSONObject(it.readText()) }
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

    @Test
    fun `plans outlines from the shared native fixture`() {
        val cases = outlineFixture.getJSONArray("cases")
        for (i in 0 until cases.length()) {
            val vector = cases.getJSONObject(i)
            val name = vector.getString("name")
            val (_, _, plan) = planFor(vector)
            val expected = vector.getJSONObject("expected")
            val row = expected.getJSONObject("materials").getJSONObject("0")
            assertEquals(name, row.getBoolean("eligible"), 0 in plan.eligible)
            if (!row.getBoolean("eligible")) {
                assertEquals(name, row.getString("reason"), plan.rejected[0])
                continue
            }
            val material = plan.eligible.getValue(0)
            val outline = row.optJSONObject("outline")
            if (outline == null) assertNull(name, material.outline)
            else with(checkNotNull(material.outline)) {
                assertEquals(name, outline.getDouble("width"), width, maxOf(1e-6, width * 1e-7))
                assertEquals(name, outline.getBoolean("screen"), screen)
                assertEquals(name, outline.getBoolean("legacy"), legacy)
                assertEquals(name, outline.getDouble("maxDistance"), maxDistance, 1e-6)
                assertEquals(name, outline.getDouble("mix"), mix, 1e-6)
                assertVector(name, outline.getJSONArray("color"), color)
            }
            row.optJSONArray("mainUv")?.let {
                assertVector(name, it, material.uniforms.getValue("baseColorUvMatrix").toList())
            }
            row.optJSONObject("textures")?.getJSONObject("outlineWidthMultiplyMap")?.let {
                val binding = material.textures.single { it.slot == MtoonTextureSlot.OUTLINE_WIDTH }
                assertEquals(name, it.getInt("image"), binding.image)
                assertEquals(name, it.getBoolean("srgb"), binding.key.srgb)
            }
            expected.optJSONArray("textureRequests")?.let { requests ->
                assertEquals(name, List(requests.length()) { index ->
                    val tuple = requests.getJSONArray(index)
                    MtoonTextureKey(tuple.getInt(0), tuple.getBoolean(1)) to tuple.getBoolean(2)
                }, plan.textureRequests().toList())
            }
        }
    }

    @Test
    fun `rejects programmatic nonfinite outline numbers`() {
        val vector = outlineFixture.getJSONArray("cases").getJSONObject(3)
        for (nonfinite in listOf(Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY)) {
            val invalid = object : Number() {
                override fun toByte() = toInt().toByte()
                override fun toShort() = toInt().toShort()
                override fun toInt() = nonfinite.toInt()
                override fun toLong() = nonfinite.toLong()
                override fun toFloat() = nonfinite.toFloat()
                override fun toDouble() = nonfinite
            }
            val root = vector.getJSONObject("gltf")
            val extension = root.getJSONArray("materials").getJSONObject(0)
                .getJSONObject("extensions").getJSONObject("VRMC_materials_mtoon")
            extension.put("outlineWidthFactor", invalid)
            val (_, _, plan) = planFor(vector)
            assertEquals("outline-width", plan.rejected[0])
        }
    }

    @Test
    fun `augments shared indexed and nonindexed geometry without changing BIN or source`() {
        val fixture = outlineFixture.getJSONObject("geometry")
        val source = modelData(fixture.getJSONObject("gltf"), checkNotNull(bin(fixture)).bytes)
        val sourceBytes = source.bytes.copyOf()
        val prepared = prepareVrmModelForFilament(source)
        val preparedBytes = prepared.modelData.bytes.copyOf()
        val plan = outlinePlan(prepared)
        val candidate = AndroidVrmMtoonOutline.prepare(prepared, plan)
        assertArrayEquals(sourceBytes, source.bytes)
        assertArrayEquals(preparedBytes, prepared.modelData.bytes)
        assertArrayEquals(candidate.modelData.bytes, AndroidVrmMtoonOutline.prepare(prepared, plan).modelData.bytes)
        assertThrows(IllegalArgumentException::class.java) {
            AndroidVrmMtoonOutline.prepare(prepared.copy(modelData = candidate.modelData), plan)
        }
        val payload = checkNotNull(AndroidVrmMtoonSwap.locateGlbBin(candidate.modelData.bytes, candidate.modelData.size))
        val digest = MessageDigest.getInstance("SHA-256").apply {
            update(payload.bytes, payload.offset, payload.length)
        }.digest().joinToString("") { "%02x".format(it.toInt() and 255) }
        assertEquals(fixture.getString("binSha256"), digest)
        val before = extractGlbJson(prepared.modelData)
        val after = extractGlbJson(candidate.modelData)
        val meshes = after.getJSONArray("meshes")
        assertEquals(fixture.getInt("meshes"), meshes.length())
        assertEquals(before.getJSONArray("accessors").toString(), after.getJSONArray("accessors").toString())
        assertEquals(before.getJSONArray("skins").toString(), after.getJSONArray("skins").toString())
        val oldPrimitives = before.getJSONArray("meshes").getJSONObject(0).getJSONArray("primitives")
        val pairs = fixture.getJSONArray("pairs")
        val expectedPairs = mutableListOf<Triple<Int, Int, Int>>()
        for (i in 0 until pairs.length()) {
            val pair = pairs.getJSONArray(i)
            val mesh = pair.getInt(0)
            val sourceIndex = pair.getInt(1)
            val outlineIndex = pair.getInt(2)
            expectedPairs.add(Triple(mesh, sourceIndex, outlineIndex))
            val primitives = meshes.getJSONObject(mesh).getJSONArray("primitives")
            assertEquals(oldPrimitives.getJSONObject(sourceIndex).toString(), primitives.getJSONObject(sourceIndex).toString())
            val outline = JSONObject(primitives.getJSONObject(outlineIndex).toString())
            val material = after.getJSONArray("materials").getJSONObject(outline.getInt("material"))
            assertEquals(candidate.materialLabels[0], material.getString("name"))
            assertTrue(material.getString("name") != "__mlc_vrm_outline_0")
            assertEquals(oldPrimitives.getJSONObject(sourceIndex).toString(), outline.put("material", 0).toString())
        }
        assertEquals(expectedPairs, candidate.nodes.flatMapIndexed { mesh, node ->
            assertEquals(1, node.morphCount)
            assertEquals(4, node.primitiveCount)
            node.pairs.map { Triple(mesh, it.sourcePrimitive, it.outlinePrimitive) }
        })
        for (i in 0 until candidate.nodes.size) {
            val node = after.getJSONArray("nodes").getJSONObject(i)
            assertEquals(i, node.getInt("mesh"))
            assertEquals(candidate.nodes[i].label, node.getString("name"))
            assertEquals(before.getJSONArray("nodes").getJSONObject(i).getJSONArray("weights").toString(), node.getJSONArray("weights").toString())
            assertEquals("[0]", meshes.getJSONObject(i).getJSONArray("weights").toString())
        }
    }

    @Test
    fun `retains legacy mesh to node morph binds when reusing a mesh`() {
        val fixture = outlineFixture.getJSONObject("geometry")
        val root = fixture.getJSONObject("gltf")
        val extension = JSONObject("""{"VRM":{"materialProperties":[{"shader":"VRM/MToon","floatProperties":{"_OutlineWidthMode":1}},{}],
            "blendShapeMaster":{"blendShapeGroups":[{"presetName":"joy","binds":[{"mesh":0,"index":0,"weight":100}]}]}}}""")
        root.put("extensions", extension)
        root.getJSONArray("materials").getJSONObject(0).remove("extensions")
        val prepared = prepareVrmModelForFilament(modelData(root, checkNotNull(bin(fixture)).bytes))
        val candidate = AndroidVrmMtoonOutline.prepare(prepared, outlinePlan(prepared))
        assertEquals(setOf(0, 1), prepared.descriptor.morphNodeIndices)
        assertEquals(prepared.nodeLookupNames.values.toSet(), candidate.nodes.map { it.label }.toSet())
        val after = extractGlbJson(candidate.modelData)
        assertEquals(extension.toString(), after.getJSONObject("extensions").toString())
    }

    @Test
    fun `bounds morph counts and rejects unsafe expanded layouts`() {
        val fixture = outlineFixture.getJSONObject("geometry")
        val limits = outlineFixture.getJSONArray("geometryCases")
        for (i in 0 until limits.length()) {
            val vector = limits.getJSONObject(i)
            val count = vector.getInt("targets")
            val root = JSONObject(fixture.getJSONObject("gltf").toString())
            val nodes = root.getJSONArray("nodes")
            for (node in 0..1) nodes.getJSONObject(node).remove("weights")
            val primitives = root.getJSONArray("meshes").getJSONObject(0).getJSONArray("primitives")
            for (j in 0 until primitives.length()) primitives.getJSONObject(j).put("targets",
                JSONArray(List(count) { JSONObject().put("POSITION", 6) }))
            val prepared = prepareVrmModelForFilament(modelData(root, checkNotNull(bin(fixture)).bytes))
            val create = { AndroidVrmMtoonOutline.prepare(prepared, outlinePlan(prepared)) }
            if (vector.isNull("expected")) assertTrue(create().nodes.all { it.morphCount == count })
            else assertEquals(vector.getString("expected"), assertThrows(IllegalArgumentException::class.java) { create() }.message)
        }
        for (problem in listOf("inconsistent", "unlit NORMAL", "invalid accessor")) {
            val root = JSONObject(fixture.getJSONObject("gltf").toString())
            val primitive = root.getJSONArray("meshes").getJSONObject(0).getJSONArray("primitives").getJSONObject(1)
            when (problem) {
                "inconsistent" -> primitive.remove("targets")
                "unlit NORMAL" -> root.getJSONArray("materials").getJSONObject(0).getJSONObject("extensions")
                    .put("KHR_materials_unlit", JSONObject())
                "invalid accessor" -> primitive.getJSONArray("targets").getJSONObject(0).put("NORMAL", 99)
            }
            val prepared = prepareVrmModelForFilament(modelData(root, checkNotNull(bin(fixture)).bytes))
            assertEquals(problem,
                if (problem == "invalid accessor") "invalid-attribute" else "outline-morph-layout",
                runCatching { AndroidVrmMtoonOutline.prepare(prepared, outlinePlan(prepared)) }.exceptionOrNull()?.message)
        }
    }

    @Test
    fun `checks padded GLB and geometry admission without overflowing`() {
        val limits = outlineFixture.getJSONObject("limits")
        val json = limits.getLong("jsonBytes")
        val glb = limits.getLong("glbBytes")
        val geometry = limits.getLong("addedGeometryBytes")
        assertEquals(json.toInt() to glb.toInt(), preparedGlbLengths(json, glb - 20 - json))
        assertThrows(IllegalArgumentException::class.java) { preparedGlbLengths(json + 1, 0) }
        assertThrows(IllegalArgumentException::class.java) { preparedGlbLengths(json, glb - 20 - json + 4) }
        for (j in 0..3) assertEquals(4 to 24, preparedGlbLengths(4L - j, 0))
        assertEquals(geometry, AndroidVrmMtoonOutline.admitGeometry(0, geometry, 0, 0, 1))
        assertThrows(IllegalArgumentException::class.java) {
            AndroidVrmMtoonOutline.admitGeometry(0, geometry + 1, 0, 0, 1)
        }
        assertThrows(IllegalArgumentException::class.java) {
            AndroidVrmMtoonOutline.admitGeometry(0, geometry, geometry, Int.MAX_VALUE, Int.MAX_VALUE)
        }
        val malformed = modelData(JSONObject(), byteArrayOf(1, 2, 3, 4))
        val header = ByteBuffer.wrap(malformed.bytes).order(ByteOrder.LITTLE_ENDIAN)
        header.putInt(20 + header.getInt(12), -4)
        assertThrows(IllegalArgumentException::class.java) { extractGlbJson(malformed) }
        val missingBin = modelData(JSONObject(), null)
        assertNull(AndroidVrmMtoonSwap.locateGlbBin(missingBin.bytes, missingBin.size))
        assertEquals("{}", extractGlbJson(missingBin).toString())
        val texture = limits.getLong("textureBytes")
        assertTrue(AndroidVrmMtoonSwap.textureBudgetSupported(texture))
        assertFalse(AndroidVrmMtoonSwap.textureBudgetSupported(texture + 1))
    }

    @Test
    fun `dispatches outline expressions and shared Main UV with baseline restoration`() {
        val cases = outlineFixture.getJSONArray("cases")
        val vector = (0 until cases.length()).map(cases::getJSONObject)
            .single { it.getString("name") == "modern width only sets Main UV" }
        val root = vector.getJSONObject("gltf")
        val vrm = root.getJSONObject("extensions").getJSONObject("VRMC_vrm")
        vrm.put("expressions", JSONObject("""{"custom":{
            "shell":{"materialColorBinds":[{"material":0,"type":"outlineColor","targetValue":[1,1,1,0]}]},
            "broken":{"materialColorBinds":[{"material":0,"type":"outlineColor","targetValue":[1,1,1]}]},
            "pan":{"materialColorBinds":[{"material":0,"type":"color","targetValue":[0,0,1,0.5]}],
                "textureTransformBinds":[{"material":0,"scale":[4,6],"offset":[0.5,0.25]}]},
            "overflowA":{"textureTransformBinds":[{"material":0,"scale":[3e38,3e38],"offset":[0,0]}]},
            "overflowB":{"textureTransformBinds":[{"material":0,"scale":[3e38,3e38],"offset":[0,0]}]}
        }}"""))
        val (descriptor, labels, plan) = planFor(vector)
        fun writer(outline: Boolean) = RecordingWriter(
            JSONObject("""{"id":"writer","mode":"custom","outline":$outline,"params":["baseColorUvMatrix"]}"""),
            labels.getValue(0)
        )
        val surface = writer(false)
        val shell = writer(true)
        val runtime = VrmMaterialRuntime(descriptor, labels, listOf(surface, shell), plan.eligible)
        runtime.apply(mapOf("broken" to 1f))
        assertEquals(0, runtime.activeExpressionCount)
        assertTrue(shell.writes.isEmpty())
        val frames = outlineFixture.getJSONObject("expression")
        val weights = frames.getJSONArray("weights")
        for (i in 0 until weights.length()) {
            runtime.apply(mapOf("shell" to weights.getDouble(i).toFloat()))
            assertEquals(frames.getJSONArray("active").getInt(i), runtime.activeExpressionCount)
            if (frames.getJSONArray("writes").getBoolean(i)) {
                val (name, values) = shell.writes.single()
                assertEquals("outlineColorFactor", name)
                for (value in values) assertEquals(frames.getJSONArray("values").getDouble(i), value.toDouble(), 1e-6)
            } else assertTrue(shell.writes.isEmpty())
            assertTrue(surface.writes.isEmpty())
            shell.writes.clear()
        }
        runtime.apply(mapOf("pan" to 1f))
        assertEquals(surface.writes, shell.writes)
        assertEquals(listOf("baseColorFactor", "baseColorUvMatrix"), surface.writes.map { it.first })
        assertEquals(listOf(4f, 0f, 0f, 0f, 6f, 0f, .5f, .25f, 1f), surface.writes.last().second)
        surface.writes.clear()
        shell.writes.clear()
        runtime.apply(mapOf("overflowA" to 1f, "overflowB" to 1f))
        assertEquals(surface.writes, shell.writes)
        assertEquals(plan.eligible.getValue(0).uniforms.getValue("baseColorUvMatrix").toList(), surface.writes.last().second)
        surface.writes.clear()
        shell.writes.clear()
        runtime.apply(emptyMap())
        assertTrue(surface.writes.isEmpty())
        assertTrue(shell.writes.isEmpty())
        val surfaceOnly = VrmMaterialRuntime(descriptor, labels, listOf(surface), plan.eligible)
        surfaceOnly.apply(mapOf("shell" to 1f))
        assertEquals(0, surfaceOnly.activeExpressionCount)
    }

    @Test
    fun `converts legacy outline targets to linear before interpolation`() {
        val cases = outlineFixture.getJSONArray("cases")
        val vector = (0 until cases.length()).map(cases::getJSONObject)
            .single { it.getString("name") == "legacy world 0.5" }
        val root = vector.getJSONObject("gltf")
        root.getJSONObject("extensions").getJSONObject("VRM").put("blendShapeMaster",
            JSONObject("""{"blendShapeGroups":[{"presetName":"unknown","name":"shell","materialValues":[
                {"materialName":"outline","propertyName":"_OutlineColor","targetValue":[1,1,1,1]}]}]}"""))
        val (descriptor, labels, plan) = planFor(vector)
        val shell = RecordingWriter(JSONObject("""{"id":"legacy","mode":"custom","outline":true}"""), labels.getValue(0))
        val runtime = VrmMaterialRuntime(descriptor, labels, listOf(shell), plan.eligible)
        runtime.apply(mapOf("shell" to .5f))
        assertEquals("outlineColorFactor" to listOf(.5f, .5f, .5f), shell.writes.single())
    }

    @Test
    fun `discards the candidate before exactly one fallback at every transaction boundary`() {
        val faults = outlineFixture.getJSONArray("faults")
        val boundaries = List(faults.length(), faults::getString)
        for (fault in boundaries) {
            val events = mutableListOf<String>()
            val live = mutableSetOf<String>()
            val result = loadMtoonCandidate(true, inject = {
                if (it == fault) error(fault)
            }) { candidate ->
                if (candidate == null) {
                    assertTrue(fault, live.isEmpty())
                    events.add("ordinary")
                    "original"
                } else {
                    events.add("augmented")
                    candidate.discard = {
                        if (live.remove("writer")) events.add("writer")
                        if (live.remove("scene")) events.add("scene")
                        if (live.remove("asset")) events.add("asset")
                        if (live.remove("outline")) events.add("outline")
                        if (live.remove("surface")) events.add("surface")
                        for (texture in listOf("uploadTexture:0", "uploadTexture:1")) {
                            if (live.remove(texture)) events.add(texture)
                        }
                    }
                    for (boundary in boundaries) {
                        when (boundary) {
                            "loadResources" -> live.add("asset")
                            "uploadTexture:0", "uploadTexture:1" -> live.add(boundary)
                            "createOutline" -> live.add("surface")
                            "createExpressions" -> live.add("outline")
                            "assignMaterial:0" -> live.add("writer")
                            "insertScene" -> live.add("scene")
                        }
                        candidate.at(boundary.substringBefore(':'), boundary.substringAfter(':', "").toIntOrNull())
                    }
                    error("Expected injected failure")
                }
            }
            assertEquals(fault, "original", result)
            assertEquals(fault, "augmented", events.first())
            assertEquals(fault, "ordinary", events.last())
            assertEquals(fault, events.toSet().size, events.size)
            if ("outline" in events) assertTrue(fault, events.indexOf("asset") < events.indexOf("outline"))
        }
        val failed = assertThrows(IllegalStateException::class.java) {
            loadMtoonCandidate(true) { candidate ->
                if (candidate != null) error("candidate")
                error("ordinary")
            }
        }
        assertEquals("ordinary", failed.message)
    }

    private fun outlinePlan(prepared: PreparedVrmModel): MtoonSwapPlan =
        AndroidVrmMtoonSwap.plan(prepared.gltf, prepared.descriptor.materials, prepared.materialLookupNames,
            AndroidVrmMtoonSwap.locateGlbBin(prepared.modelData.bytes, prepared.modelData.size))

    private fun modelData(root: JSONObject, payload: ByteArray?): VrmModelData {
        val json = root.toString().toByteArray(Charsets.UTF_8)
        val jsonLength = (json.size + 3) and -4
        val paddedBin = payload?.let { (it.size + 3) and -4 } ?: 0
        val bytes = ByteBuffer.allocate(20 + jsonLength + if (payload == null) 0 else 8 + paddedBin)
            .order(ByteOrder.LITTLE_ENDIAN).apply {
                putInt(0x46546C67).putInt(2).putInt(capacity()).putInt(jsonLength).putInt(0x4E4F534A).put(json)
                while (position() < 20 + jsonLength) put(' '.code.toByte())
                if (payload != null) putInt(paddedBin).putInt(0x004E4942).put(payload)
            }.array()
        return VrmModelData(bytes, bytes.size)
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
        override val outline: Boolean = row.optBoolean("outline")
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
