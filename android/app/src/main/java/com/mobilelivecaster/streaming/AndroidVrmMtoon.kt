package com.mobilelivecaster.streaming

import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.pow
import kotlin.math.sin

internal enum class VrmMaterialChannel(val components: Int) {
    COLOR(4), SHADE(3), EMISSION(3), MATCAP(3), RIM(3), OUTLINE(3)
}

internal enum class VrmAlphaMode { OPAQUE, MASK, BLEND }

internal data class UvTransform(
    val scale: List<Double> = listOf(1.0, 1.0),
    val offset: List<Double> = listOf(0.0, 0.0),
    val rotation: Double = 0.0
) {
    fun matrix(): FloatArray {
        val c = cos(rotation)
        val s = sin(rotation)
        // Filament's ubershader multiplies a row vector by this matrix.
        val values = doubleArrayOf(
            c * scale[0], -s * scale[1], offset[0],
            s * scale[0], c * scale[1], offset[1],
            0.0, 0.0, 1.0
        )
        return FloatArray(values.size) { i ->
            val value = values[i].toFloat()
            if (value == 0f) 0f else value
        }
    }
}

internal enum class UvSlot(val parameter: String) {
    BASE_COLOR("baseColorUvMatrix"), EMISSIVE("emissiveUvMatrix"), NORMAL("normalUvMatrix"),
    METALLIC_ROUGHNESS("metallicRoughnessUvMatrix"), OCCLUSION("occlusionUvMatrix")
}

internal enum class UvScope { ALL, MAIN, EMISSION }
internal enum class UvAxes { BOTH, S, T }
internal data class UvBind(val materialIndex: Int, val scope: UvScope, val target: UvTransform, val axes: UvAxes)
internal data class UvBaseline(val transform: UvTransform, val scope: UvScope)

internal data class Lighting(
    val shift: Double, val toony: Double, val gi: Double,
    val rimPower: Double, val rimLift: Double, val rimMix: Double
) {
    fun lit(): Double = (0.5 + (0.05 + shift.coerceIn(-1.0, 1.0)) /
        (2.0 * maxOf(1.0 - toony.sat(), 1e-5))).sat()

    companion object {
        val vrm1 = Lighting(0.0, 0.9, 0.9, 5.0, 0.0, 1.0)
        val vrm0 = legacy(0.0, 0.9, 0.1, 1.0, 0.0, 0.0)

        fun legacy(shift: Double, toony: Double, indirect: Double, power: Double, lift: Double, mix: Double): Lighting {
            val lo = shift.coerceIn(-1.0, 1.0)
            val hi = 1.0 + (lo - 1.0) * toony.sat()
            return Lighting(-(lo + hi) / 2.0, (1.0 - (hi - lo) / 2.0).sat(), (1.0 - indirect).sat(),
                power, lift, mix)
        }
    }
}

private fun Double.sat(): Double = coerceIn(0.0, 1.0)

internal data class VrmMaterial(
    val mtoon: Boolean,
    val unlit: Boolean,
    val color: List<Double>,
    val shade: List<Double>,
    val emission: List<Double>,
    val matcap: List<Double>,
    val rim: List<Double>,
    val outline: List<Double>,
    val roughness: Double,
    val metallic: Double,
    val alphaMode: VrmAlphaMode,
    val cutoff: Double,
    val gltfColor: List<Double>,
    val gltfEmission: List<Double>,
    val emissiveStrength: Float = 1.0f,
    val lighting: Lighting = Lighting.vrm1,
    val defaultLighting: Lighting = Lighting.vrm1,
    val uvBaselines: Map<UvSlot, UvBaseline> = emptyMap()
)

internal data class VrmMaterialBind(val index: Int, val channel: VrmMaterialChannel, val target: List<Double>)

internal data class VrmMaterialDescriptor(
    val materials: Map<Int, VrmMaterial> = emptyMap(),
    val expressions: Map<String, List<VrmMaterialBind>> = emptyMap(),
    val uvExpressions: Map<String, List<UvBind>> = emptyMap()
)

internal interface VrmMaterialWriter {
    val label: String
    val unlit: Boolean
    val masked: Boolean
    fun hasParameter(name: String): Boolean
    fun setMatrix(name: String, values: FloatArray)
    fun setScalar(name: String, value: Float)
    fun setColor(value: List<Float>)
    fun setEmission(value: List<Float>)
    fun setMaskThreshold(value: Float)
}

internal object AndroidVrmMtoon {
    private val white = listOf(1.0, 1.0, 1.0)
    private val black = listOf(0.0, 0.0, 0.0)
    private const val textureTransform = "KHR_texture_transform"

    fun parse(root: JSONObject): VrmMaterialDescriptor {
        val extensions = root.optJSONObject("extensions")
        val vrm1 = extensions?.optJSONObject("VRMC_vrm")
        val vrm0 = if (vrm1 == null) extensions?.optJSONObject("VRM") else null
        val materials = root.optJSONArray("materials") ?: return VrmMaterialDescriptor()
        val legacy = vrm0?.optJSONArray("materialProperties")
        val descriptors = linkedMapOf<Int, VrmMaterial>()
        val names = mutableMapOf<String, MutableList<Int>>()
        for (index in 0 until materials.length()) {
            val material = materials.optJSONObject(index) ?: continue
            val properties = legacy?.optJSONObject(index)
            if (vrm0 != null) {
                val name = material.string("name") ?: properties.string("name")
                if (!name.isNullOrEmpty()) names.getOrPut(name) { mutableListOf() }.add(index)
            }
            descriptors[index] = parseMaterial(material, properties)
        }
        val expressions = linkedMapOf<String, MutableList<VrmMaterialBind>>()
        val uvExpressions = linkedMapOf<String, MutableList<UvBind>>()
        if (vrm1 != null) {
            val rootExpressions = vrm1.optJSONObject("expressions")
            for (groupName in listOf("preset", "custom")) {
                val group = rootExpressions?.optJSONObject(groupName) ?: continue
                for (rawName in group.keys().asSequence().sortedWith(expressionOrder)) {
                    val name = normalizeExpressionName(rawName)
                    val expression = group.optJSONObject(rawName)
                    val materialIndex: (JSONObject) -> Int? = { bind ->
                        number(bind.opt("material"))?.takeIf {
                            it >= 0 && it < materials.length() && it == floor(it)
                        }?.toInt()?.takeIf(descriptors::containsKey)
                    }
                    appendBinds(name, expression?.optJSONArray("materialColorBinds"), descriptors, expressions,
                        legacy = false, materialIndex = materialIndex)
                    appendUvBinds(name, expression?.optJSONArray("textureTransformBinds"), uvExpressions, materialIndex) {
                        index, bind -> readTransform(bind, includeRotation = false)?.let { UvBind(index, UvScope.ALL, it, UvAxes.BOTH) }
                    }
                }
            }
        } else {
            val groups = vrm0?.optJSONObject("blendShapeMaster")?.optJSONArray("blendShapeGroups")
            for (index in 0 until (groups?.length() ?: 0)) {
                val group = groups?.optJSONObject(index) ?: continue
                val preset = normalizeExpressionName(group.string("presetName").orEmpty())
                val name = if (preset.isEmpty() || preset == "unknown") {
                    normalizeExpressionName(group.string("name").orEmpty())
                } else preset
                if (name == "unknown") continue
                val materialIndex: (JSONObject) -> Int? = { names[it.string("materialName")]?.singleOrNull() }
                val binds = group.optJSONArray("materialValues")
                appendBinds(name, binds, descriptors, expressions, legacy = true, materialIndex = materialIndex)
                appendUvBinds(name, binds, uvExpressions, materialIndex, ::legacyUvBind)
            }
        }

        val independentEmission = uvExpressions.values.flatten()
            .filter { it.scope == UvScope.EMISSION }.mapTo(hashSetOf()) { it.materialIndex }
        for ((index, descriptor) in descriptors) {
            descriptors[index] = descriptor.copy(uvBaselines = parseUvBaselines(
                materials.getJSONObject(index), legacy?.optJSONObject(index), index in independentEmission, vrm1 != null
            ))
        }
        val supportedUvExpressions = uvExpressions.mapValues { (_, binds) ->
            binds.filter { bind ->
                descriptors.getValue(bind.materialIndex).uvBaselines.values.any { it.scope == bind.scope }
            }
        }.filterValues { it.isNotEmpty() }
        return VrmMaterialDescriptor(descriptors, expressions, supportedUvExpressions)
    }

    private fun appendUvBinds(
        name: String,
        binds: JSONArray?,
        expressions: MutableMap<String, MutableList<UvBind>>,
        materialIndex: (JSONObject) -> Int?,
        parseBind: (Int, JSONObject) -> UvBind?
    ) {
        if (name.isEmpty()) return
        for (i in 0 until (binds?.length() ?: 0)) {
            val row = binds?.optJSONObject(i) ?: continue
            val index = materialIndex(row) ?: continue
            val bind = parseBind(index, row) ?: continue
            expressions.getOrPut(name) { mutableListOf() }.add(bind)
        }
    }

    private fun readTransform(row: JSONObject, includeRotation: Boolean = true): UvTransform? {
        val scale = if (row.has("scale")) vector(row.optJSONArray("scale"), 2) ?: return null else listOf(1.0, 1.0)
        val offset = if (row.has("offset")) vector(row.optJSONArray("offset"), 2) ?: return null else listOf(0.0, 0.0)
        val rotation = if (includeRotation && row.has("rotation")) number(row.opt("rotation")) ?: return null else 0.0
        return UvTransform(scale, offset, rotation)
    }

    private fun unityTransform(values: List<Double>, scaleIndex: Int, offsetIndex: Int): UvTransform {
        val sy = values[scaleIndex + 1]
        return UvTransform(listOf(values[scaleIndex], sy), listOf(values[offsetIndex], 1.0 - sy - values[offsetIndex + 1]))
    }

    private fun legacyUvBind(index: Int, row: JSONObject): UvBind? {
        val property = row.string("propertyName") ?: return null
        val axes = when {
            property.endsWith("_S") -> UvAxes.S
            property.endsWith("_T") -> UvAxes.T
            else -> UvAxes.BOTH
        }
        val scope = when (if (axes == UvAxes.BOTH) property else property.dropLast(2)) {
            "_MainTex_ST" -> UvScope.MAIN
            "_EmissionMap_ST" -> UvScope.EMISSION
            else -> return null
        }
        val values = vector(row.optJSONArray("targetValue"), 4) ?: return null
        return UvBind(index, scope, unityTransform(values, 0, 2), axes)
    }

    private fun parseUvBaselines(
        material: JSONObject, legacy: JSONObject?, emissionBound: Boolean, vrm1: Boolean
    ): Map<UvSlot, UvBaseline> {
        val pbr = material.optJSONObject("pbrMetallicRoughness")
        val specular = material.optJSONObject("extensions")?.optJSONObject("KHR_materials_pbrSpecularGlossiness")
        fun JSONObject?.texture(key: String): JSONObject? = this?.optJSONObject(key)?.takeIf {
            number(it.opt("index"))?.let { index -> index >= 0 && index == floor(index) } == true
        }
        val textures = mapOf(
            UvSlot.BASE_COLOR to (specular.texture("diffuseTexture") ?: pbr.texture("baseColorTexture")),
            UvSlot.EMISSIVE to material.texture("emissiveTexture"),
            UvSlot.NORMAL to material.texture("normalTexture"),
            UvSlot.METALLIC_ROUGHNESS to if (specular == null) pbr.texture("metallicRoughnessTexture")
                else specular.texture("specularGlossinessTexture"),
            UvSlot.OCCLUSION to material.texture("occlusionTexture")
        )
        val legacyMtoon = legacy.string("shader") == "VRM/MToon"
        val vectors = if (legacyMtoon) legacy?.optJSONObject("vectorProperties") else null
        fun staticTransform(name: String): UvTransform? =
            vector(vectors?.optJSONArray("${name}_ST"), 4)?.let { unityTransform(it, 0, 2) }
                ?.takeIf { it.offset[1].toFloat().isFinite() }
                ?: vector(vectors?.optJSONArray(name), 4)?.let { unityTransform(it, 2, 0) }
                    ?.takeIf { it.offset[1].toFloat().isFinite() }
        val main = staticTransform("_MainTex")
        val emission = staticTransform("_EmissionMap")
        val shareEmission = legacyMtoon && emission == null && !emissionBound
        return buildMap {
            for ((slot, texture) in textures) {
                if (texture == null) continue
                val scope = when {
                    vrm1 -> UvScope.ALL
                    slot == UvSlot.BASE_COLOR || (legacyMtoon && slot == UvSlot.NORMAL) -> UvScope.MAIN
                    slot == UvSlot.EMISSIVE -> if (shareEmission) UvScope.MAIN else UvScope.EMISSION
                    else -> UvScope.ALL
                }
                val khr = texture.optJSONObject("extensions")?.optJSONObject(textureTransform)
                    ?.let(::readTransform)
                put(slot, UvBaseline(khr ?: when (scope) {
                    UvScope.MAIN -> main
                    UvScope.EMISSION -> emission
                    UvScope.ALL -> null
                } ?: UvTransform(), scope))
            }
        }
    }

    private fun parseMaterial(material: JSONObject, legacy: JSONObject?): VrmMaterial {
        val pbr = material.optJSONObject("pbrMetallicRoughness")
        val extensions = material.optJSONObject("extensions")
        val mtoon = extensions?.optJSONObject("VRMC_materials_mtoon")
        val legacyMtoon = legacy.string("shader") == "VRM/MToon"
        val vectors = if (legacyMtoon) legacy?.optJSONObject("vectorProperties") else null
        val gltfColor = vector(pbr?.optJSONArray("baseColorFactor"), 4) ?: (white + 1.0)
        val specularGlossiness = extensions?.optJSONObject("KHR_materials_pbrSpecularGlossiness")
        val loaderColor = if (specularGlossiness == null) gltfColor else
            vector(specularGlossiness.optJSONArray("diffuseFactor"), 4) ?: (white + 1.0)
        val strength = (number(extensions?.optJSONObject("KHR_materials_emissive_strength")?.opt("emissiveStrength"))
            ?.takeIf { it >= 0 } ?: 1.0).toFloat()
        val gltfEmission = scaleEmission(vector(material.optJSONArray("emissiveFactor"), 3) ?: black, strength)
        val floats = legacy?.optJSONObject("floatProperties")
        fun legacyFloat(key: String, default: Double) = number(floats?.opt(key)) ?: default
        fun modernFloat(key: String, default: Double) = number(mtoon?.opt(key)) ?: default
        val lighting = if (legacyMtoon) Lighting.legacy(
            legacyFloat("_ShadeShift", 0.0), legacyFloat("_ShadeToony", 0.9),
            legacyFloat("_IndirectLightIntensity", 0.1), legacyFloat("_RimFresnelPower", 1.0),
            legacyFloat("_RimLift", 0.0), legacyFloat("_RimLightingMix", 0.0)
        ) else Lighting(
            modernFloat("shadingShiftFactor", 0.0), modernFloat("shadingToonyFactor", 0.9),
            modernFloat("giEqualizationFactor", 0.9), modernFloat("parametricRimFresnelPowerFactor", 5.0),
            modernFloat("parametricRimLiftFactor", 0.0), modernFloat("rimLightingMixFactor", 1.0)
        )
        return VrmMaterial(
            mtoon = legacyMtoon || mtoon != null,
            unlit = extensions?.optJSONObject("KHR_materials_unlit") != null,
            color = legacyVector(vectors, "_Color", VrmMaterialChannel.COLOR) ?: gltfColor,
            shade = legacyVector(vectors, "_ShadeColor", VrmMaterialChannel.SHADE)
                ?: vector(mtoon?.optJSONArray("shadeColorFactor"), 3) ?: white,
            emission = legacyVector(vectors, "_EmissionColor", VrmMaterialChannel.EMISSION) ?: gltfEmission,
            matcap = vector(mtoon?.optJSONArray("matcapFactor"), 3) ?: white,
            rim = legacyVector(vectors, "_RimColor", VrmMaterialChannel.RIM)
                ?: vector(mtoon?.optJSONArray("parametricRimColorFactor"), 3) ?: black,
            outline = legacyVector(vectors, "_OutlineColor", VrmMaterialChannel.OUTLINE)
                ?: vector(mtoon?.optJSONArray("outlineColorFactor"), 3) ?: black,
            roughness = number(pbr?.opt("roughnessFactor")) ?: 1.0,
            metallic = number(pbr?.opt("metallicFactor")) ?: 1.0,
            alphaMode = when (material.string("alphaMode")) {
                "MASK" -> VrmAlphaMode.MASK
                "BLEND" -> VrmAlphaMode.BLEND
                else -> VrmAlphaMode.OPAQUE
            },
            cutoff = (if (legacyMtoon) number(legacy?.optJSONObject("floatProperties")?.opt("_Cutoff")) else null)
                ?: number(material.opt("alphaCutoff")) ?: 0.5,
            gltfColor = loaderColor,
            gltfEmission = gltfEmission,
            emissiveStrength = strength,
            lighting = lighting,
            defaultLighting = if (legacyMtoon) Lighting.vrm0 else Lighting.vrm1
        )
    }

    private fun appendBinds(
        name: String,
        binds: JSONArray?,
        materials: Map<Int, VrmMaterial>,
        expressions: MutableMap<String, MutableList<VrmMaterialBind>>,
        legacy: Boolean,
        materialIndex: (JSONObject) -> Int?
    ) {
        if (name.isEmpty() || binds == null) return
        for (index in 0 until binds.length()) {
            val bind = binds.optJSONObject(index) ?: continue
            val material = materialIndex(bind) ?: continue
            val channel = when (bind.string(if (legacy) "propertyName" else "type")) {
                (if (legacy) "_Color" else "color") -> VrmMaterialChannel.COLOR
                (if (legacy) "_ShadeColor" else "shadeColor") -> VrmMaterialChannel.SHADE
                (if (legacy) "_EmissionColor" else "emissionColor") -> VrmMaterialChannel.EMISSION
                "emissiveColor" -> if (legacy) null else VrmMaterialChannel.EMISSION
                "matcapColor" -> if (legacy) null else VrmMaterialChannel.MATCAP
                (if (legacy) "_RimColor" else "rimColor") -> VrmMaterialChannel.RIM
                (if (legacy) "_OutlineColor" else "outlineColor") -> VrmMaterialChannel.OUTLINE
                else -> null
            } ?: continue
            val values = bind.optJSONArray("targetValue")
            val target = (if (legacy) legacyVector(values, channel) else vector(values, 4)?.take(channel.components))
                ?: continue
            val scaledTarget = if (!legacy && channel == VrmMaterialChannel.EMISSION) {
                scaleEmission(target, materials.getValue(material).emissiveStrength)
            } else target
            expressions.getOrPut(name) { mutableListOf() }.add(VrmMaterialBind(material, channel, scaledTarget))
        }
    }

    // Use the loader's float multiplication for both the baseline and VRM 1.0 targets.
    private fun scaleEmission(value: List<Double>, strength: Float): List<Double> =
        value.map { (it.toFloat() * strength).coerceIn(0f, Float.MAX_VALUE).toDouble() }

    fun assignLabels(root: JSONObject, descriptor: VrmMaterialDescriptor): Map<Int, String> {
        val materials = root.optJSONArray("materials") ?: return emptyMap()
        val used = (0 until materials.length()).mapNotNullTo(hashSetOf()) {
            // Filament receives a C string.
            materials.optJSONObject(it).string("name")?.substringBefore('\u0000')
        }
        val affected = descriptor.materials.filterValues { it.mtoon }.keys +
            descriptor.expressions.values.flatten().map { it.index } +
            descriptor.uvExpressions.values.flatten().map { it.materialIndex }
        return affected.sorted().associateWith { index ->
            val stem = "__mlc_vrm_mat_$index"
            var label = stem
            var suffix = 0
            while (!used.add(label)) label = "${stem}_${++suffix}"
            val material = materials.getJSONObject(index)
            material.put("name", label)
            clearInvalidUvTransforms(material)
            label
        }
    }

    private fun clearInvalidUvTransforms(material: JSONObject) {
        val pbr = material.optJSONObject("pbrMetallicRoughness")
        val specular = material.optJSONObject("extensions")?.optJSONObject("KHR_materials_pbrSpecularGlossiness")
        val textureInfos = listOf(
            pbr?.optJSONObject("baseColorTexture"), pbr?.optJSONObject("metallicRoughnessTexture"),
            specular?.optJSONObject("diffuseTexture"), specular?.optJSONObject("specularGlossinessTexture"),
            material.optJSONObject("normalTexture"), material.optJSONObject("emissiveTexture"),
            material.optJSONObject("occlusionTexture")
        )
        for (info in textureInfos) {
            val extensions = info?.optJSONObject("extensions") ?: continue
            if (!extensions.has(textureTransform)) continue
            val authored = extensions.optJSONObject(textureTransform)
            // The descriptor already holds the fallback. Keep malformed numeric fields away from gltfio.
            if (authored == null) {
                extensions.remove(textureTransform)
            } else if (readTransform(authored) == null) {
                authored.remove("scale")
                authored.remove("offset")
                authored.remove("rotation")
            }
        }
    }

    private fun legacyVector(vectors: JSONObject?, name: String, channel: VrmMaterialChannel): List<Double>? =
        legacyVector(vectors?.optJSONArray(name), channel)

    private fun legacyVector(values: JSONArray?, channel: VrmMaterialChannel): List<Double>? {
        val components = if (values?.length() == 4) 4 else channel.components
        val result = vector(values, components)?.take(channel.components) ?: return null
        return if (channel == VrmMaterialChannel.COLOR || channel == VrmMaterialChannel.SHADE) {
            result.mapIndexed { index, value ->
                when {
                    index >= 3 -> value
                    value <= 0.04045 -> value / 12.92
                    else -> ((value + 0.055) / 1.055).pow(2.4)
                }
            }
        } else result
    }

    private fun vector(values: JSONArray?, size: Int): List<Double>? {
        if (values?.length() != size) return null
        return List(size) { number(values.opt(it)) ?: return null }
    }

    private fun JSONObject?.string(key: String): String? = this?.opt(key) as? String
    private fun number(value: Any?): Double? =
        (value as? Number)?.toDouble()?.takeIf { it.toFloat().isFinite() }

    // Match std::string's UTF-8 ordering for expression names on iOS.
    internal val expressionOrder = Comparator<String> { first, second ->
        var offset = 0
        while (offset < first.length && offset < second.length) {
            val left = first.codePointAt(offset)
            val right = second.codePointAt(offset)
            if (left != right) return@Comparator left.compareTo(right)
            offset += Character.charCount(left)
        }
        first.length.compareTo(second.length)
    }
}

internal class VrmMaterialRuntime(
    descriptor: VrmMaterialDescriptor,
    labels: Map<Int, String>,
    writers: Iterable<VrmMaterialWriter>
) {
    private data class Delta(val expression: String, val channel: VrmMaterialChannel, val components: List<Double>)

    private data class UvDelta(val expression: String, val scale: List<Double>, val offset: List<Double>)

    private class UvState(val slot: UvSlot, val baseline: UvTransform, val anchor: UvTransform, val instances: List<Instance>) {
        val neutral = baseline.matrix()
        val deltas = mutableListOf<UvDelta>()

        fun add(name: String, bind: UvBind) {
            val scale = List(2) { axis ->
                if (bind.axes.includes(axis)) bind.target.scale[axis] - anchor.scale[axis] else 0.0
            }
            val offset = List(2) { axis ->
                if (bind.axes.includes(axis)) bind.target.offset[axis] - anchor.offset[axis] else 0.0
            }
            if (scale.any { it != 0.0 } || offset.any { it != 0.0 }) deltas.add(UvDelta(name, scale, offset))
        }

        fun apply(weights: Map<String, Float>, active: MutableSet<String>) {
            if (deltas.isEmpty()) return
            val scale = DoubleArray(2)
            val offset = DoubleArray(2)
            var animated = false
            for ((name, deltaScale, deltaOffset) in deltas) {
                val weight = expressionWeight(weights, name) ?: continue
                for (axis in 0..1) {
                    scale[axis] += weight * deltaScale[axis]
                    offset[axis] += weight * deltaOffset[axis]
                }
                active.add(name)
                animated = true
            }
            val matrix = if (animated) baseline.copy(
                scale = List(2) { axis ->
                    val start = baseline.scale[axis]
                    val reference = anchor.scale[axis]
                    if (reference == 0.0) start + scale[axis] else start * (1.0 + scale[axis] / reference)
                },
                offset = List(2) { baseline.offset[it] + offset[it] }
            ).matrix().takeIf { it.all(Float::isFinite) } ?: neutral else neutral
            for (instance in instances) instance.writeMatrix(slot, matrix)
        }

        private fun UvAxes.includes(axis: Int): Boolean = this == UvAxes.BOTH || (this == UvAxes.S) == (axis == 0)
    }

    private class Instance(val writer: VrmMaterialWriter, val color: Boolean, val emission: Boolean) {
        var lastColor: List<Float>? = null
        var lastEmission: List<Float>? = null
        private val lastMatrices = mutableMapOf<UvSlot, FloatArray>()

        fun writeMatrix(slot: UvSlot, matrix: FloatArray) {
            if (!matrix.contentEquals(lastMatrices[slot])) {
                writer.setMatrix(slot.parameter, matrix)
                lastMatrices[slot] = matrix
            }
        }
    }

    private class Group(val material: VrmMaterial, val toon: Boolean, val instances: List<Instance>) {
        val color = if (toon) material.color else material.gltfColor
        val emission = if (toon) material.emission else material.gltfEmission
        val shade = material.shade
        val rim = material.rim
        val uv = material.uvBaselines.mapNotNull { (slot, baseline) ->
            val matches = instances.filter {
                (!material.unlit && !it.writer.unlit || slot == UvSlot.BASE_COLOR) &&
                    it.writer.hasParameter(slot.parameter)
            }
            if (matches.isEmpty()) null else {
                val anchor = if (baseline.scope == UvScope.MAIN && UvSlot.BASE_COLOR !in material.uvBaselines) {
                    material.uvBaselines[UvSlot.NORMAL]?.takeIf { it.scope == UvScope.MAIN }
                } else null
                val reference = anchor ?: material.uvBaselines.values.first { it.scope == baseline.scope }
                baseline.scope to UvState(slot, baseline.transform, reference.transform, matches)
            }
        }
        val shadeMix = with(material.lighting) {
            (0.2 + 0.4 * (material.defaultLighting.lit() - lit()) * (1.0 - 0.5 * gi.sat()) +
                0.1 * (0.9 - gi.sat())).coerceIn(0.0, 0.4)
        }
        val rimGain = with(material.lighting) {
            0.15 * (0.5 + rimLift).sat().pow(rimPower.coerceIn(1e-5, 100.0)) * (1.0 - 0.5 * rimMix.sat())
        }
        val writesColor = instances.any { it.color }
        val writesEmission = instances.any { it.emission }
        val deltas = mutableListOf<Delta>()

        fun base(channel: VrmMaterialChannel): List<Double>? = when (channel) {
            VrmMaterialChannel.COLOR -> color.takeIf { writesColor }
            VrmMaterialChannel.SHADE -> shade.takeIf { toon && writesColor }
            VrmMaterialChannel.EMISSION -> emission.takeIf { writesEmission }
            VrmMaterialChannel.RIM -> rim.takeIf { toon && writesColor }
            else -> null
        }

        fun colorParameter(color: List<Double>, shade: List<Double>, rim: List<Double>): List<Float> =
            color.mapIndexed { index, value ->
                val clamped = value.sat()
                if (toon && index < 3) {
                    (clamped * (1.0 - shadeMix * (1.0 - shade[index].sat())) + rimGain * rim[index].sat()).sat().toFloat()
                } else clamped.toFloat()
            }

        fun initialize() {
            val baseColor = if (toon) colorParameter(color, shade, rim) else color.map(Double::toFloat)
            val baseEmission = emissionParameter(emission)
            for (instance in instances) {
                if (instance.color) instance.lastColor = baseColor
                if (instance.emission) instance.lastEmission = baseEmission
                if (!toon) continue
                val writer = instance.writer
                if (writer.hasParameter("roughnessFactor")) writer.setScalar("roughnessFactor", 1f)
                if (writer.hasParameter("metallicFactor")) writer.setScalar("metallicFactor", 0f)
                if (instance.color) writer.setColor(baseColor)
                if (instance.emission) writer.setEmission(baseEmission)
                if (writer.masked) writer.setMaskThreshold(material.cutoff.coerceIn(0.0, 1.0).toFloat())
            }
            for ((_, state) in uv) {
                for (instance in state.instances) instance.writeMatrix(state.slot, state.neutral)
            }
        }
    }

    private val groups: List<Group>

    var activeExpressionCount: Int = 0
        private set

    init {
        val byLabel = writers.groupBy { it.label }
        val byIndex = labels.mapValues { (index, label) ->
            val material = descriptor.materials.getValue(index)
            byLabel[label].orEmpty().groupBy { material.mtoon && !material.unlit && !it.unlit }
                .map { (toon, matches) ->
                    val instances = matches.map {
                        Instance(
                            it, it.hasParameter("baseColorFactor"),
                            !material.unlit && !it.unlit && it.hasParameter("emissiveFactor")
                        )
                    }
                    Group(material, toon, instances).also(Group::initialize)
                }
        }
        for ((name, binds) in descriptor.expressions.toSortedMap(AndroidVrmMtoon.expressionOrder)) {
            if (name == "neutral") continue
            for (bind in binds) {
                for (group in byIndex[bind.index].orEmpty()) {
                    val base = group.base(bind.channel) ?: continue
                    val delta = base.mapIndexed { index, value -> bind.target[index] - value }
                    if (delta.any { it != 0.0 }) group.deltas.add(Delta(name, bind.channel, delta))
                }
            }
        }
        for ((name, binds) in descriptor.uvExpressions.toSortedMap(AndroidVrmMtoon.expressionOrder)) {
            if (name == "neutral") continue
            for (bind in binds) {
                for (group in byIndex[bind.materialIndex].orEmpty()) {
                    for ((scope, state) in group.uv) if (scope == bind.scope) state.add(name, bind)
                }
            }
        }
        groups = byIndex.values.flatten().filter { group ->
            group.deltas.isNotEmpty() || group.uv.any { (_, state) -> state.deltas.isNotEmpty() }
        }
    }

    fun apply(weights: Map<String, Float>) {
        val active = mutableSetOf<String>()
        for (group in groups) {
            var color: MutableList<Double>? = null
            var shade: MutableList<Double>? = null
            var emission: MutableList<Double>? = null
            var rim: MutableList<Double>? = null
            for ((name, channel, delta) in group.deltas) {
                val weight = expressionWeight(weights, name) ?: continue
                val sum = when (channel) {
                    VrmMaterialChannel.COLOR -> color ?: group.color.toMutableList().also { color = it }
                    VrmMaterialChannel.SHADE -> shade ?: group.shade.toMutableList().also { shade = it }
                    VrmMaterialChannel.EMISSION -> emission ?: group.emission.toMutableList().also { emission = it }
                    VrmMaterialChannel.RIM -> rim ?: group.rim.toMutableList().also { rim = it }
                    else -> continue
                }
                for (index in sum.indices) sum[index] += weight.toDouble() * delta[index]
                active.add(name)
            }
            val base = if (color != null || shade != null || group.toon) {
                group.colorParameter(color ?: group.color, shade ?: group.shade, rim ?: group.rim)
            } else group.color.map(Double::toFloat)
            val glow = emissionParameter(emission ?: group.emission)
            for (instance in group.instances) {
                if (instance.color && instance.lastColor != base) {
                    instance.writer.setColor(base)
                    instance.lastColor = base
                }
                if (instance.emission && instance.lastEmission != glow) {
                    instance.writer.setEmission(glow)
                    instance.lastEmission = glow
                }
            }
            for ((_, state) in group.uv) state.apply(weights, active)
        }
        activeExpressionCount = active.size
    }

    private companion object {
        fun expressionWeight(weights: Map<String, Float>, name: String): Double? =
            weights[name]?.takeIf { it.isFinite() && it > 0.001f }?.coerceAtMost(1f)?.toDouble()

        fun emissionParameter(value: List<Double>): List<Float> =
            value.map { it.coerceIn(0.0, Float.MAX_VALUE.toDouble()).toFloat() }
    }
}

internal fun normalizeExpressionName(rawName: String): String {
    return when (rawName.trim().lowercase(Locale.US)) {
        "neutral" -> "neutral"
        "a", "aa" -> "aa"
        "i", "ih" -> "ih"
        "u", "ou" -> "ou"
        "e", "ee" -> "ee"
        "o", "oh" -> "oh"
        "joy", "happy" -> "happy"
        "angry" -> "angry"
        "fun", "surprise", "surprised" -> "surprised"
        "blink" -> "blink"
        "lookleft" -> "lookLeft"
        "lookright" -> "lookRight"
        "lookup" -> "lookUp"
        "lookdown" -> "lookDown"
        "unknown" -> "unknown"
        else -> rawName.trim()
    }
}
