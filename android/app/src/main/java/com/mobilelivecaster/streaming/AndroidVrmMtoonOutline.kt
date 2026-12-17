package com.mobilelivecaster.streaming

import org.json.JSONArray
import org.json.JSONObject

internal data class MtoonOutlinePair(
    val sourcePrimitive: Int,
    val outlinePrimitive: Int,
    val materialIndex: Int
)

internal data class MtoonOutlineNode(
    val label: String,
    val primitiveCount: Int,
    val morphCount: Int,
    val pairs: List<MtoonOutlinePair>
)

internal data class MtoonOutlineCandidate(
    val modelData: VrmModelData,
    val materialLabels: Map<Int, String>,
    val nodes: List<MtoonOutlineNode>
)

internal object AndroidVrmMtoonOutline {
    const val GEOMETRY_BUDGET = 32L * 1024L * 1024L
    const val MAX_MORPH_TARGETS = 256

    private data class MeshEdit(
        val index: Int,
        val nodeIndices: List<Int>,
        val originalPrimitiveCount: Int,
        val morphCount: Int,
        val pairs: List<MtoonOutlinePair>
    )

    fun prepare(original: PreparedVrmModel, plan: MtoonSwapPlan): MtoonOutlineCandidate {
        val root = extractGlbJson(original.modelData)
        val materials = root.getJSONArray("materials")
        require(materials.length() == plan.eligible.size + plan.rejected.size) { "Expected original VRM material array" }
        val meshes = root.getJSONArray("meshes")
        val accessors = root.getJSONArray("accessors")
        val nodes = root.getJSONArray("nodes")
        val outlined = plan.eligible.filterValues { it.outline != null }
        require(outlined.isNotEmpty())
        val sourceMeshNodes = (0 until nodes.length()).mapNotNull { nodeIndex ->
            val node = nodes.getJSONObject(nodeIndex)
            if (!node.has("mesh")) return@mapNotNull null
            val mesh = gltfIndex(node.opt("mesh"), meshes.length()) ?: error("outline-morph-layout")
            mesh to nodeIndex
        }.groupBy({ it.first }, { it.second })
        var geometryBytes = 0L
        var estimatedJsonBytes = root.toString().toByteArray(Charsets.UTF_8).size.toLong()
        val edits = buildList {
            for (meshIndex in 0 until meshes.length()) {
                val nodeIndices = sourceMeshNodes[meshIndex].orEmpty()
                if (nodeIndices.isEmpty()) continue
                val mesh = meshes.getJSONObject(meshIndex)
                val primitives = mesh.getJSONArray("primitives")
                val pairs = buildList {
                    for (sourcePrimitive in 0 until primitives.length()) {
                        val primitive = primitives.getJSONObject(sourcePrimitive)
                        val material = gltfIndex(primitive.opt("material"), materials.length())
                        if (material in outlined) {
                            add(MtoonOutlinePair(sourcePrimitive, primitives.length() + size, checkNotNull(material)))
                        }
                    }
                }
                if (pairs.isEmpty()) continue
                val targetCount = targetCount(primitives, mesh, nodes, nodeIndices, materials)
                val copies = if (targetCount > 0) (nodeIndices.size - 1).coerceAtLeast(0) else 0
                val outlineBytes = pairs.sumOf { primitiveBytes(primitives.getJSONObject(it.sourcePrimitive), accessors) }
                val originalBytes = if (copies > 0) {
                    (0 until primitives.length()).sumOf { primitiveBytes(primitives.getJSONObject(it), accessors) }
                } else 0L
                geometryBytes = admitGeometry(
                    geometryBytes, outlineBytes, originalBytes, copies,
                    if (targetCount > 0) 1 else nodeIndices.size
                )
                val extraPrimitives = pairs.sumOf {
                    // The replacement material index can be longer than the authored one.
                    primitives.getJSONObject(it.sourcePrimitive).toString().toByteArray(Charsets.UTF_8).size.toLong() + 12
                }
                estimatedJsonBytes += extraPrimitives * (copies + 1L) +
                    (mesh.toString().toByteArray(Charsets.UTF_8).size + 1L) * copies
                require(estimatedJsonBytes <= MAX_VRM_JSON_BYTES) { "Prepared VRM JSON exceeds the mobile render limit" }
                add(MeshEdit(meshIndex, nodeIndices, primitives.length(), targetCount, pairs))
            }
        }
        require(edits.isNotEmpty()) { "Missing outline geometry" }
        val materialNames = labels(materials, "name")
        val labelByMaterial = outlined.keys.associateWith { index ->
            uniqueLabel(materialNames, "__mlc_vrm_outline_$index")
        }
        val syntheticIndices = outlined.keys.associateWith { index ->
            materials.length().also {
                materials.put(JSONObject(materials.getJSONObject(index).toString()).put("name", labelByMaterial.getValue(index)))
            }
        }
        val nodeNames = labels(nodes, "name")
        val expectedNodes = buildList {
            for (edit in edits) {
                val mesh = meshes.getJSONObject(edit.index)
                val primitives = mesh.getJSONArray("primitives")
                check(primitives.length() == edit.originalPrimitiveCount)
                for (pair in edit.pairs) {
                    primitives.put(JSONObject(primitives.getJSONObject(pair.sourcePrimitive).toString())
                        .put("material", syntheticIndices.getValue(pair.materialIndex)))
                }
                if (edit.morphCount > 0 && !mesh.has("weights")) {
                    mesh.put("weights", JSONArray(List(edit.morphCount) { 0 }))
                }
                val cloneJson = if (edit.morphCount > 0 && edit.nodeIndices.size > 1) mesh.toString() else null
                for ((position, nodeIndex) in edit.nodeIndices.withIndex()) {
                    val node = nodes.getJSONObject(nodeIndex)
                    if (cloneJson != null && position > 0) {
                        node.put("mesh", meshes.length())
                        meshes.put(JSONObject(cloneJson))
                    }
                    val label = original.nodeLookupNames[nodeIndex] ?: uniqueLabel(nodeNames, "__mlc_vrm_outline_node_$nodeIndex")
                    node.put("name", label)
                    add(MtoonOutlineNode(label, primitives.length(), edit.morphCount, edit.pairs))
                }
            }
        }
        require(expectedNodes.isNotEmpty()) { "Missing outline renderables" }
        return MtoonOutlineCandidate(replaceGlbJsonChunk(original.modelData, root), labelByMaterial, expectedNodes)
    }

    fun admitGeometry(previous: Long, outline: Long, original: Long, copies: Int, outlineInstances: Int): Long {
        require(previous in 0..GEOMETRY_BUDGET && outline in 0..GEOMETRY_BUDGET &&
            original in 0..GEOMETRY_BUDGET && copies >= 0 && outlineInstances >= 0) { "outline-geometry-budget" }
        val added = outline * (copies + outlineInstances.toLong()) + original * copies
        require(added <= GEOMETRY_BUDGET - previous) { "outline-geometry-budget" }
        return previous + added
    }

    private fun primitiveBytes(primitive: JSONObject, accessors: JSONArray): Long {
        fun count(value: Any?): Long {
            val index = gltfIndex(value, accessors.length()) ?: error("invalid-attribute")
            return (gltfIndex(accessors.getJSONObject(index).opt("count"), Int.MAX_VALUE)
                ?: error("invalid-attribute")).toLong().also { require(it > 0) { "invalid-attribute" } }
        }
        val attributes = primitive.getJSONObject("attributes")
        val vertexCount = count(attributes.opt("POSITION"))
        val attributeCount = attributes.keys().asSequence().count()
        for (attribute in attributes.keys()) {
            require(count(attributes.opt(attribute)) == vertexCount) { "invalid-attribute" }
        }
        val indexCount = if (primitive.has("indices")) count(primitive.opt("indices")) else vertexCount
        val targets = primitive.optJSONArray("targets") ?: JSONArray()
        for (target in 0 until targets.length()) {
            val targetAttributes = targets.getJSONObject(target)
            for (attribute in targetAttributes.keys()) {
                require(count(targetAttributes.opt(attribute)) == vertexCount) { "invalid-attribute" }
            }
        }
        // Expanded attributes, generated tangent frames, UInt32 indices, and both morph buffers.
        val perVertex = (attributeCount.toLong() + 1) * 16 + targets.length() * 24L
        require(perVertex <= GEOMETRY_BUDGET / vertexCount) { "outline-geometry-budget" }
        return vertexCount * perVertex + indexCount * 4L
    }

    private fun targetCount(
        primitives: JSONArray, mesh: JSONObject, nodes: JSONArray, nodeIndices: List<Int>, materials: JSONArray
    ): Int {
        fun targets(primitive: JSONObject): JSONArray =
            if (primitive.has("targets")) primitive.optJSONArray("targets") ?: error("outline-morph-layout")
            else JSONArray()
        val count = targets(primitives.getJSONObject(0)).length()
        require(count <= MAX_MORPH_TARGETS) { "outline-morph-layout" }
        for (index in 0 until primitives.length()) {
            val primitive = primitives.getJSONObject(index)
            val layout = targets(primitive)
            require(layout.length() == count) { "outline-morph-layout" }
            val materialIndex = gltfIndex(primitive.opt("material"), materials.length())
            val unlit = materialIndex?.let { materials.getJSONObject(it).optJSONObject("extensions") }
                ?.has("KHR_materials_unlit") == true
            // The pinned loader skips morph tangent-frame generation for unlit material layouts.
            if (unlit) for (target in 0 until count) {
                require(!layout.getJSONObject(target).has("NORMAL")) { "outline-morph-layout" }
            }
        }
        for (owner in listOf(mesh) + nodeIndices.map(nodes::getJSONObject)) {
            if (!owner.has("weights")) continue
            require(AndroidVrmMtoon.vector(owner.optJSONArray("weights"), count) != null) { "outline-morph-layout" }
        }
        return count
    }

    private fun labels(array: JSONArray, key: String): MutableSet<String> =
        (0 until array.length()).mapNotNullTo(hashSetOf()) { array.optJSONObject(it)?.opt(key) as? String }

    private fun uniqueLabel(used: MutableSet<String>, prefix: String): String {
        if (used.add(prefix)) return prefix
        var suffix = 1
        while (!used.add("${prefix}_$suffix")) suffix++
        return "${prefix}_$suffix"
    }

    private fun gltfIndex(value: Any?, limit: Int): Int? {
        val number = (value as? Number)?.toDouble() ?: return null
        if (number !in 0.0..<limit.toDouble() || number != kotlin.math.floor(number)) return null
        return number.toInt()
    }
}

internal class MtoonCandidateAttempt(private val inject: (String) -> Unit) {
    var discard: () -> Unit = {}

    fun at(boundary: String, index: Int? = null) {
        inject(if (index == null) boundary else "$boundary:$index")
    }
}

/** A failed augmented attempt must completely release its asset and custom resources before the ordinary load. */
internal fun <T> loadMtoonCandidate(
    enabled: Boolean,
    inject: (String) -> Unit = {},
    load: (MtoonCandidateAttempt?) -> T
): T {
    if (enabled) {
        val attempt = MtoonCandidateAttempt(inject)
        try {
            return load(attempt)
        } catch (_: Exception) {
            attempt.discard()
        }
    }
    return load(null)
}
