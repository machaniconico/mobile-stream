package com.mobilelivecaster.streaming

import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import kotlin.math.abs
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
    fun matrix(): FloatArray = checkNotNull(matrixOrNull())

    fun matrixOrNull(): FloatArray? {
        val c = cos(rotation)
        val s = sin(rotation)
        // Filament's ubershader multiplies a row vector by this matrix.
        return floats(doubleArrayOf(
            c * scale[0], -s * scale[1], offset[0],
            s * scale[0], c * scale[1], offset[1],
            0.0, 0.0, 1.0
        ))
    }

    // Custom MToon multiplies this column-major matrix by a column vector (matrix * vec3(uv, 1)).
    fun customMatrix(): FloatArray = checkNotNull(customMatrixOrNull())

    fun customMatrixOrNull(): FloatArray? {
        val c = cos(rotation)
        val s = sin(rotation)
        return floats(doubleArrayOf(
            c * scale[0], s * scale[0], 0.0,
            -s * scale[1], c * scale[1], 0.0,
            offset[0], offset[1], 1.0
        ))
    }

    fun componentsFitFloat(): Boolean =
        scale.all(Double::isFiniteFloat) && offset.all(Double::isFiniteFloat) && rotation.isFiniteFloat()

    private fun floats(values: DoubleArray): FloatArray? {
        if (!values.all(Double::isFiniteFloat)) return null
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

/** A finite JSON number that fits a float without rounding to infinity or saturating (matches iOS isFiniteFloat). */
internal fun Double.isFiniteFloat(): Boolean = isFinite() && abs(this) <= Float.MAX_VALUE.toDouble()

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
    val uvExpressions: Map<String, List<UvBind>> = emptyMap(),
    val legacyUvExpressions: Map<String, List<UvBind>>? = null,
    val legacyColorExpressions: Map<String, List<VrmMaterialBind>>? = null,
    val vrm1UvExpressions: Map<String, List<UvBind>> = emptyMap()
)

internal enum class VrmWriterMode { UBERSHADER, CUSTOM_MTOON }

internal interface VrmMaterialWriter {
    val label: String
    val unlit: Boolean
    val masked: Boolean
    // Custom MToon instances report UNLIT, so the writer mode is explicit instead of inferred.
    val mode: VrmWriterMode get() = VrmWriterMode.UBERSHADER
    val outline: Boolean get() = false
    fun hasParameter(name: String): Boolean
    fun setMatrix(name: String, values: FloatArray)
    fun setScalar(name: String, value: Float)
    fun setColor(value: List<Float>)
    fun setEmission(value: List<Float>)
    fun setVector(name: String, value: List<Float>)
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
        val customLegacy = vrm0 != null && extensions?.has("VRMC_vrm") == false
        val materials = root.optJSONArray("materials") ?: return VrmMaterialDescriptor()
        val legacy = vrm0?.optJSONArray("materialProperties")
        val descriptors = linkedMapOf<Int, VrmMaterial>()
        val names = mutableMapOf<String, MutableList<Int>>()
        val customNames = mutableMapOf<String, MutableList<Int>>()
        for (index in 0 until materials.length()) {
            val material = materials.optJSONObject(index) ?: continue
            val properties = legacy?.optJSONObject(index)
            if (vrm0 != null) {
                val name = material.string("name")
                val legacyName = properties.string("name")
                val fallbackName = name ?: legacyName
                if (!fallbackName.isNullOrEmpty()) names.getOrPut(fallbackName) { mutableListOf() }.add(index)
                val customName = name?.takeIf(String::isNotEmpty) ?: legacyName
                if (customLegacy && !customName.isNullOrEmpty()) customNames.getOrPut(customName) { mutableListOf() }.add(index)
            }
            descriptors[index] = parseMaterial(material, properties)
        }
        val expressions = linkedMapOf<String, MutableList<VrmMaterialBind>>()
        val uvExpressions = linkedMapOf<String, MutableList<UvBind>>()
        val legacyUvExpressions = if (customLegacy) linkedMapOf<String, MutableList<UvBind>>() else null
        val legacyColorExpressions = if (customLegacy) linkedMapOf<String, MutableList<VrmMaterialBind>>() else null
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
                val binds = group.optJSONArray("materialValues")
                if (name != "unknown") {
                    val materialIndex: (JSONObject) -> Int? = { names[it.string("materialName")]?.singleOrNull() }
                    appendBinds(name, binds, descriptors, expressions, legacy = true, materialIndex = materialIndex)
                    appendUvBinds(name, binds, uvExpressions, materialIndex, ::legacyUvBind)
                }
                if (legacyUvExpressions == null || legacyColorExpressions == null) continue
                val customPreset = normalizeLegacyCustomName(group.string("presetName").orEmpty()) ?: continue
                val customName = if (customPreset.isEmpty() || customPreset == "unknown") {
                    normalizeLegacyCustomName(group.string("name").orEmpty()) ?: continue
                } else customPreset
                if (customName == "neutral" || customName == "unknown") continue
                val customIndex: (JSONObject) -> Int? = { customNames[it.string("materialName")]?.singleOrNull() }
                appendBinds(customName, binds, descriptors, legacyColorExpressions, legacy = true,
                    customLegacy = true, materialIndex = customIndex)
                appendUvBinds(customName, binds, legacyUvExpressions, customIndex) { material, bind ->
                    legacyUvBind(material, bind)?.takeIf { it.target.componentsFitFloat() }
                }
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
        return VrmMaterialDescriptor(descriptors, expressions, supportedUvExpressions,
            legacyUvExpressions, legacyColorExpressions, if (vrm1 != null) uvExpressions else emptyMap())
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

    fun readTransform(row: JSONObject, includeRotation: Boolean = true): UvTransform? {
        val scale = if (row.has("scale")) vector(row.optJSONArray("scale"), 2) ?: return null else listOf(1.0, 1.0)
        val offset = if (row.has("offset")) vector(row.optJSONArray("offset"), 2) ?: return null else listOf(0.0, 0.0)
        val rotation = if (includeRotation && row.has("rotation")) number(row.opt("rotation")) ?: return null else 0.0
        return UvTransform(scale, offset, rotation)
    }

    fun unityTransform(values: List<Double>, scaleIndex: Int, offsetIndex: Int): UvTransform {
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
                ?.takeIf { it.offset[1].isFiniteFloat() }
                ?: vector(vectors?.optJSONArray(name), 4)?.let { unityTransform(it, 2, 0) }
                    ?.takeIf { it.offset[1].isFiniteFloat() }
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
        customLegacy: Boolean = false,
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
            val target = when {
                customLegacy -> customLegacyVector(values, channel)
                legacy -> legacyVector(values, channel)
                else -> vector(values, 4)?.take(channel.components)
            } ?: continue
            val scaledTarget = if (!legacy && channel == VrmMaterialChannel.EMISSION) {
                scaleEmission(target, materials.getValue(material).emissiveStrength)
            } else target
            expressions.getOrPut(name) { mutableListOf() }.add(VrmMaterialBind(material, channel, scaledTarget))
        }
    }

    // Use the loader's float multiplication for both the baseline and VRM 1.0 targets.
    fun scaleEmission(value: List<Double>, strength: Float): List<Double> =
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
            label
        }
    }

    // Keep the authored material data for planning, and sanitize only the tree passed to Filament.
    fun sourceForCustomSwap(root: JSONObject, labels: Map<Int, String>): JSONObject {
        val materials = root.optJSONArray("materials") ?: return root
        var authoredMaterials: JSONArray? = null
        for (index in labels.keys) {
            val material = materials.getJSONObject(index)
            val invalid = invalidUvTransforms(material)
            if (invalid.isEmpty()) continue
            val authored = authoredMaterials ?: JSONArray().also { copy ->
                for (i in 0 until materials.length()) copy.put(materials.get(i))
                authoredMaterials = copy
            }
            authored.put(index, JSONObject(material.toString()))
            for (extensions in invalid) {
                val transform = extensions.optJSONObject(textureTransform)
                if (transform == null) {
                    extensions.remove(textureTransform)
                } else {
                    transform.remove("scale")
                    transform.remove("offset")
                    transform.remove("rotation")
                }
            }
        }
        return authoredMaterials?.let { authored ->
            JSONObject().also { copy ->
                for (key in root.keys()) copy.put(key, root.get(key))
                copy.put("materials", authored)
            }
        } ?: root
    }

    private fun invalidUvTransforms(material: JSONObject): List<JSONObject> {
        val pbr = material.optJSONObject("pbrMetallicRoughness")
        val specular = material.optJSONObject("extensions")?.optJSONObject("KHR_materials_pbrSpecularGlossiness")
        val textureInfos = listOf(
            pbr?.optJSONObject("baseColorTexture"), pbr?.optJSONObject("metallicRoughnessTexture"),
            specular?.optJSONObject("diffuseTexture"), specular?.optJSONObject("specularGlossinessTexture"),
            material.optJSONObject("normalTexture"), material.optJSONObject("emissiveTexture"),
            material.optJSONObject("occlusionTexture")
        )
        return textureInfos.mapNotNull { info ->
            info?.optJSONObject("extensions")?.takeIf { extensions ->
                extensions.has(textureTransform) &&
                    extensions.optJSONObject(textureTransform)?.let(::readTransform) == null
            }
        }
    }

    fun legacyVector(vectors: JSONObject?, name: String, channel: VrmMaterialChannel): List<Double>? =
        legacyVector(vectors?.optJSONArray(name), channel)

    private fun legacyVector(values: JSONArray?, channel: VrmMaterialChannel): List<Double>? {
        val components = if (values?.length() == 4) 4 else channel.components
        val result = vector(values, components)?.take(channel.components) ?: return null
        return if (channel == VrmMaterialChannel.COLOR || channel == VrmMaterialChannel.SHADE) {
            result.mapIndexed { index, value -> if (index < 3) srgbToLinear(value) else value }
        } else result
    }

    fun customLegacyVector(values: JSONArray?, channel: VrmMaterialChannel): List<Double>? {
        val target = legacyVector(values, channel) ?: return null
        if (channel == VrmMaterialChannel.OUTLINE) return target.map { srgbToLinear(it.sat()) }
        if (channel != VrmMaterialChannel.RIM && channel != VrmMaterialChannel.EMISSION) return target
        return target.map { srgbToLinear(it.coerceAtLeast(0.0)) }.takeIf { it.all(Double::isFiniteFloat) }
    }

    private fun srgbToLinear(value: Double): Double =
        if (value <= 0.04045) value / 12.92 else ((value + 0.055) / 1.055).pow(2.4)

    fun vector(values: JSONArray?, size: Int): List<Double>? {
        if (values?.length() != size) return null
        return List(size) { number(values.opt(it)) ?: return null }
    }

    private fun JSONObject?.string(key: String): String? = this?.opt(key) as? String
    private fun number(value: Any?): Double? =
        (value as? Number)?.toDouble()?.takeIf { it.isFiniteFloat() }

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
    writers: Iterable<VrmMaterialWriter>,
    customMaterials: Map<Int, MtoonCustomMaterial> = emptyMap()
) {
    private data class Delta(val expression: String, val channel: VrmMaterialChannel, val components: List<Double>)

    private data class UvDelta(val expression: String, val scale: List<Double>, val offset: List<Double>)

    private class UvState(val slot: UvSlot, val baseline: UvTransform, val anchor: UvTransform, val instances: List<Instance>) {
        val neutral = baseline.matrix()
        val customNeutral = baseline.customMatrix()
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
            val transform = if (animated) baseline.copy(
                scale = List(2) { axis ->
                    val start = baseline.scale[axis]
                    val reference = anchor.scale[axis]
                    if (reference == 0.0) start + scale[axis] else start * (1.0 + scale[axis] / reference)
                },
                offset = List(2) { baseline.offset[it] + offset[it] }
            ) else null
            val validTransform = transform?.takeIf(UvTransform::componentsFitFloat)
            val matrix = validTransform?.matrixOrNull() ?: neutral
            val customMatrix = validTransform?.customMatrixOrNull() ?: customNeutral
            for (instance in instances) instance.writeMatrix(slot, if (instance.custom) customMatrix else matrix)
        }

        private fun UvAxes.includes(axis: Int): Boolean = this == UvAxes.BOTH || (this == UvAxes.S) == (axis == 0)
    }

    private class Instance(val writer: VrmMaterialWriter, val color: Boolean, val emission: Boolean) {
        val custom = writer.mode == VrmWriterMode.CUSTOM_MTOON
        var lastColor: List<Float>? = null
        var lastEmission: List<Float>? = null
        val lastVectors = mutableMapOf<String, List<Float>>()
        val lastMatrices = mutableMapOf<UvSlot, FloatArray>()

        fun writeMatrix(slot: UvSlot, matrix: FloatArray) {
            if (!matrix.contentEquals(lastMatrices[slot])) {
                writer.setMatrix(slot.parameter, matrix)
                lastMatrices[slot] = matrix
            }
        }

        fun writeVector(name: String, value: List<Float>) {
            if (lastVectors[name] != value) {
                writer.setVector(name, value)
                lastVectors[name] = value
            }
        }
    }

    // Custom MToon writes expression channels straight into the shader uniforms that the swap staged.
    private class CustomGroup(
        custom: MtoonCustomMaterial, val instances: List<Instance>, private val legacy: Boolean
    ) {
        private val channelInstances = customChannels.associateWith { channel ->
            if (channel == VrmMaterialChannel.OUTLINE) instances.filter { it.writer.outline } else instances
        }.filterValues { it.isNotEmpty() }
        val bases = channelInstances.keys.associateWith { channel ->
            val values = if (channel == VrmMaterialChannel.OUTLINE) checkNotNull(custom.outline).color
                else custom.uniforms.getValue(customParameter(channel)).map(Float::toDouble)
            values
        }
        val uv = custom.uvBaselines.mapNotNull { (slot, baseline) ->
            val matches = instances.filter { it.writer.hasParameter(slot.parameter) }
            // A Main UV baseline for auxiliary samplers does not replace the emission anchor.
            val anchor = if (slot == UvSlot.EMISSIVE && custom.textures.none { it.slot == MtoonTextureSlot.BASE_COLOR }) {
                baseline
            } else uvAnchor(custom.uvBaselines, baseline)
            if (matches.isEmpty()) null else baseline.scope to
                UvState(slot, baseline.transform, anchor.transform, matches)
        }
        val deltas = mutableListOf<Delta>()

        fun seed() {
            for ((channel, matches) in channelInstances) {
                val parameter = customParameter(channel)
                val baseline = clampCustom(channel, bases.getValue(channel), legacy)
                for (instance in matches) instance.lastVectors[parameter] = baseline
            }
            for ((_, state) in uv) {
                for (instance in state.instances) instance.lastMatrices[state.slot] = state.customNeutral
            }
        }

        fun apply(weights: Map<String, Float>, active: MutableSet<String>) {
            val sums = mutableMapOf<VrmMaterialChannel, MutableList<Double>>()
            for ((name, channel, delta) in deltas) {
                val weight = expressionWeight(weights, name) ?: continue
                val sum = sums.getOrPut(channel) { bases.getValue(channel).toMutableList() }
                for (index in sum.indices) sum[index] += weight * delta[index]
                active.add(name)
            }
            for ((channel, matches) in channelInstances) {
                val value = clampCustom(channel, sums[channel] ?: bases.getValue(channel), legacy)
                for (instance in matches) instance.writeVector(customParameter(channel), value)
            }
            for ((_, state) in uv) state.apply(weights, active)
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
                baseline.scope to UvState(slot, baseline.transform, uvAnchor(material.uvBaselines, baseline).transform, matches)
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
    private val customGroups: List<CustomGroup>
    private val legacyCustom = descriptor.legacyUvExpressions != null

    var activeExpressionCount: Int = 0
        private set

    init {
        val (customWriters, uberWriters) = writers.partition { it.mode == VrmWriterMode.CUSTOM_MTOON }
        val byLabel = uberWriters.groupBy { it.label }
        val customByLabel = customWriters.groupBy { it.label }
        val customByIndex = labels.mapNotNull { (index, label) ->
            val custom = customMaterials[index]?.takeIf { it.label == label } ?: return@mapNotNull null
            val matches = customByLabel[label].orEmpty().map { Instance(it, color = false, emission = false) }
            if (matches.isEmpty()) null else index to listOf(
                CustomGroup(custom, matches, legacyCustom).also(CustomGroup::seed)
            )
        }.toMap()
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
        val customColorExpressions = descriptor.legacyColorExpressions ?: descriptor.expressions
        for ((name, binds) in customColorExpressions.toSortedMap(AndroidVrmMtoon.expressionOrder)) {
            if (name == "neutral") continue
            for (bind in binds) {
                for (group in customByIndex[bind.index].orEmpty()) {
                    val base = group.bases[bind.channel] ?: continue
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
        val customUvExpressions = descriptor.legacyUvExpressions ?: descriptor.vrm1UvExpressions
        for ((name, binds) in customUvExpressions.toSortedMap(AndroidVrmMtoon.expressionOrder)) {
            if (name == "neutral") continue
            for (bind in binds) {
                for (group in customByIndex[bind.materialIndex].orEmpty()) {
                    for ((scope, state) in group.uv) if (scope == bind.scope) state.add(name, bind)
                }
            }
        }
        groups = byIndex.values.flatten().filter { group ->
            group.deltas.isNotEmpty() || group.uv.any { (_, state) -> state.deltas.isNotEmpty() }
        }
        customGroups = customByIndex.values.flatten().filter { group ->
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
        val customWeights = if (legacyCustom && customGroups.isNotEmpty()) buildMap {
            for ((rawName, weight) in weights) {
                if (!weight.isFinite()) continue
                val name = normalizeLegacyCustomName(rawName) ?: continue
                // Multiple spellings of the same name represent one expression.
                put(name, maxOf(getOrDefault(name, 0f), weight))
            }
        } else weights
        for (group in customGroups) group.apply(customWeights, active)
        activeExpressionCount = active.size
    }

    private companion object {
        val customChannels = listOf(
            VrmMaterialChannel.COLOR, VrmMaterialChannel.SHADE, VrmMaterialChannel.EMISSION,
            VrmMaterialChannel.RIM, VrmMaterialChannel.MATCAP, VrmMaterialChannel.OUTLINE
        )

        fun customParameter(channel: VrmMaterialChannel): String = when (channel) {
            VrmMaterialChannel.COLOR -> "baseColorFactor"
            VrmMaterialChannel.SHADE -> "shadeColorFactor"
            VrmMaterialChannel.EMISSION -> "emissiveFactor"
            VrmMaterialChannel.RIM -> "parametricRimColorFactor"
            VrmMaterialChannel.MATCAP -> "matcapFactor"
            VrmMaterialChannel.OUTLINE -> "outlineColorFactor"
        }

        fun clampCustom(channel: VrmMaterialChannel, value: List<Double>, legacy: Boolean): List<Float> =
            if (channel == VrmMaterialChannel.EMISSION || (legacy && channel == VrmMaterialChannel.RIM)) {
                emissionParameter(value)
            } else value.map { it.coerceIn(0.0, 1.0).toFloat() }

        fun uvAnchor(baselines: Map<UvSlot, UvBaseline>, baseline: UvBaseline): UvBaseline {
            val anchor = if (baseline.scope == UvScope.MAIN && UvSlot.BASE_COLOR !in baselines) {
                baselines[UvSlot.NORMAL]?.takeIf { it.scope == UvScope.MAIN }
            } else null
            return anchor ?: baselines.values.first { it.scope == baseline.scope }
        }

        fun expressionWeight(weights: Map<String, Float>, name: String): Double? =
            weights[name]?.takeIf { it.isFinite() && it > 0.001f }?.coerceAtMost(1f)?.toDouble()

        fun emissionParameter(value: List<Double>): List<Float> =
            value.map { it.coerceIn(0.0, Float.MAX_VALUE.toDouble()).toFloat() }
    }
}

private fun normalizeLegacyCustomName(rawName: String): String? {
    // The iOS pose path uses C strings, so an embedded NUL cannot address a custom bind.
    if ('\u0000' in rawName) return null
    return normalizeExpressionName(rawName.trim { it.isWhitespace() || it == '\u0085' || it == '\u200B' })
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

internal enum class MtoonVariant(val asset: String) {
    OPAQUE("materials/vrm_mtoon_opaque.filamat"),
    MASKED("materials/vrm_mtoon_masked.filamat"),
    FADE("materials/vrm_mtoon_fade.filamat"),
    OUTLINE_OPAQUE("materials/vrm_mtoon_outline_opaque.filamat"),
    OUTLINE_MASKED("materials/vrm_mtoon_outline_masked.filamat"),
    OUTLINE_FADE("materials/vrm_mtoon_outline_fade.filamat");

    fun outlineVariant(): MtoonVariant = when (this) {
        OPAQUE -> OUTLINE_OPAQUE
        MASKED -> OUTLINE_MASKED
        FADE -> OUTLINE_FADE
        else -> error("Expected a surface material")
    }
}

internal enum class MtoonTextureSlot(val parameter: String, val srgb: Boolean) {
    BASE_COLOR("baseColorMap", true),
    SHADE_MULTIPLY("shadeMultiplyMap", true),
    SHADING_SHIFT("shadingShiftMap", false),
    EMISSIVE("emissiveMap", true),
    RIM_MULTIPLY("rimMultiplyMap", true),
    MATCAP("matcapMap", true),
    NORMAL("normalMap", false),
    OUTLINE_WIDTH("outlineWidthMultiplyMap", false);

    companion object {
        val surface = listOf(BASE_COLOR, SHADE_MULTIPLY, SHADING_SHIFT, EMISSIVE, RIM_MULTIPLY, MATCAP, NORMAL)
        val outline = surface + OUTLINE_WIDTH
    }
}

// Names intentionally match Filament's TextureSampler enums.
internal enum class MtoonWrap(val gl: Int) { REPEAT(10497), CLAMP_TO_EDGE(33071), MIRRORED_REPEAT(33648) }
internal enum class MtoonMagFilter(val gl: Int) { NEAREST(9728), LINEAR(9729) }
internal enum class MtoonMinFilter(val gl: Int, val mipmapped: Boolean) {
    NEAREST(9728, false), LINEAR(9729, false),
    NEAREST_MIPMAP_NEAREST(9984, true), LINEAR_MIPMAP_NEAREST(9985, true),
    NEAREST_MIPMAP_LINEAR(9986, true), LINEAR_MIPMAP_LINEAR(9987, true)
}

internal data class MtoonSampler(
    val wrapS: MtoonWrap = MtoonWrap.REPEAT,
    val wrapT: MtoonWrap = MtoonWrap.REPEAT,
    val magFilter: MtoonMagFilter = MtoonMagFilter.LINEAR,
    val minFilter: MtoonMinFilter = MtoonMinFilter.LINEAR_MIPMAP_LINEAR
)

internal data class MtoonTextureKey(val image: Int, val srgb: Boolean)

internal data class MtoonTextureBinding(val slot: MtoonTextureSlot, val image: Int, val sampler: MtoonSampler) {
    val key: MtoonTextureKey get() = MtoonTextureKey(image, slot.srgb)
}

internal class MtoonImageBytes(
    val bytes: ByteArray, val offset: Int, val length: Int, val mimeType: String, val source: String
)

internal class GlbBin(val bytes: ByteArray, val offset: Int, val length: Int)

internal data class MtoonOutline(
    val width: Double,
    val screen: Boolean,
    val legacy: Boolean,
    val maxDistance: Double,
    val color: List<Double>,
    val mix: Double
) {
    fun uniforms(): Map<String, FloatArray> = mapOf(
        "outlineColorFactor" to color.map(Double::toFloat).toFloatArray(),
        "outlineLightingMixFactor" to floatArrayOf(mix.toFloat()),
        "outlineWidthFactor" to floatArrayOf(width.toFloat()),
        "outlineScreenMode" to floatArrayOf(if (screen) 1f else 0f),
        "outlineLegacy" to floatArrayOf(if (legacy) 1f else 0f),
        "outlineScaledMaxDistance" to floatArrayOf(maxDistance.toFloat())
    )
}

internal class MtoonCustomMaterial(
    val materialIndex: Int,
    val label: String,
    val variant: MtoonVariant,
    val maskThreshold: Float?,
    val doubleSided: Boolean,
    val uniforms: Map<String, FloatArray>,
    val textures: List<MtoonTextureBinding>,
    val uvBaselines: Map<UvSlot, UvBaseline>,
    val outline: MtoonOutline? = null
)

internal class MtoonSwapPlan(
    val eligible: Map<Int, MtoonCustomMaterial>,
    val rejected: Map<Int, String>,
    val images: Map<Int, MtoonImageBytes>
) {
    fun surfaceOnly(): MtoonSwapPlan =
        MtoonSwapPlan(eligible.filterValues { it.outline == null }, rejected, images)

    /** Unique GPU textures keyed by (image, sRGB); the value is whether any use samples mipmaps. */
    fun textureRequests(materials: Collection<MtoonCustomMaterial> = eligible.values): Map<MtoonTextureKey, Boolean> {
        val requests = sortedMapOf<MtoonTextureKey, Boolean>(compareBy({ it.image }, { it.srgb }))
        for (binding in materials.flatMap { it.textures }) {
            requests[binding.key] = requests[binding.key] == true || binding.sampler.minFilter.mipmapped
        }
        return requests
    }
}

internal data class MtoonLivePrimitive<T>(val renderable: T, val primitive: Int, val name: String)

/**
 * Pure eligibility, uniform, texture-source, and GLB bounds logic for the custom MToon swap.
 * Every rejection is a stable reason code shared with iOS through vrm/mtoon-custom-swap.json.
 */
internal object AndroidVrmMtoonSwap {
    const val TEXTURE_BUDGET_BYTES = 32L * 1024L * 1024L
    val lightDirection: FloatArray = run {
        val length = kotlin.math.sqrt(0.35 * 0.35 + 0.85 * 0.85 + 0.45 * 0.45)
        floatArrayOf((0.35 / length).toFloat(), (0.85 / length).toFloat(), (0.45 / length).toFloat())
    }
    val lightColor = floatArrayOf(1f, 1f, 1f)
    val ambientSkyColor = FloatArray(3) { (28_000.0 / 75_000.0).toFloat() }
    val ambientGroundColor = floatArrayOf(0f, 0f, 0f)

    private const val GLB_MAGIC = 0x46546C67
    private const val GLB_JSON = 0x4E4F534A
    private const val GLB_BIN = 0x004E4942
    private const val MAX_EXACT_INTEGER = 9_007_199_254_740_991.0
    private val allowedMaterialExtensions = setOf(
        "VRMC_materials_mtoon", "KHR_materials_unlit", "KHR_materials_emissive_strength"
    )
    private val pngMagic = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)
    private val jpegMagic = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte())
    private val dataUri = Regex("^data:(image/png|image/jpeg);base64,([A-Za-z0-9+/=]*)$")
    private const val TRANSFORM = "KHR_texture_transform"

    private class Rejection(val reason: String) : RuntimeException(reason, null, false, false)

    private fun reject(reason: String): Nothing = throw Rejection(reason)

    /** Matches iOS: positive, within the 16-bit image-size cap and the device's 2D texture limit. */
    const val MAX_TEXTURE_DIMENSION = 65_535

    fun textureDimensionsSupported(width: Int, height: Int, maxTextureSize: Int): Boolean {
        val limit = minOf(maxTextureSize, MAX_TEXTURE_DIMENSION)
        return width > 0 && height > 0 && width <= limit && height <= limit
    }

    /**
     * Restores every original binding (newest first) and frees custom resources only if all restores succeeded.
     * On any failure a replacement may still be bound to a live renderable, so nothing is freed and the caller
     * must keep the swap owned by the model until after destroyAsset. Returns whether resources were freed.
     */
    fun <B> rollback(bindings: List<B>, restore: (B) -> Boolean, free: () -> Unit): Boolean {
        var restored = true
        for (binding in bindings.asReversed()) {
            if (!runCatching { restore(binding) }.getOrDefault(false)) restored = false
        }
        if (restored) free()
        return restored
    }

    fun textureBudgetSupported(bytes: Long): Boolean = bytes in 0..TEXTURE_BUDGET_BYTES

    fun mipLevels(width: Int, height: Int): Int = 32 - Integer.numberOfLeadingZeros(maxOf(width, height, 1))

    fun textureBytes(width: Int, height: Int, levels: Int): Long {
        var total = 0L
        for (level in 0 until levels) {
            total += maxOf(1L, width.toLong() shr level) * maxOf(1L, height.toLong() shr level) * 4L
        }
        return total
    }

    /** Locates the GLB BIN chunk with unsigned, overflow-free bounds checks. */
    fun locateGlbBin(bytes: ByteArray, size: Int): GlbBin? {
        if (size < 20 || size > bytes.size) return null
        val header = java.nio.ByteBuffer.wrap(bytes, 0, size).order(java.nio.ByteOrder.LITTLE_ENDIAN)
        if (header.getInt(0) != GLB_MAGIC || header.getInt(4) != 2) return null
        val declared = header.getInt(8).toLong() and 0xFFFF_FFFFL
        if (declared < 20 || declared > size) return null
        if (header.getInt(16) != GLB_JSON) return null
        val binHeader = 20L + (header.getInt(12).toLong() and 0xFFFF_FFFFL)
        if (binHeader + 8 > declared) return null
        if (header.getInt((binHeader + 4).toInt()) != GLB_BIN) return null
        val binLength = header.getInt(binHeader.toInt()).toLong() and 0xFFFF_FFFFL
        if (binHeader + 8 + binLength > declared) return null
        return GlbBin(bytes, (binHeader + 8).toInt(), binLength.toInt())
    }

    /** Groups live renderable primitives by eligible material, matching original instance names exactly. */
    fun <T> matchLivePrimitives(
        live: List<MtoonLivePrimitive<T>>, plan: MtoonSwapPlan
    ): Map<Int, List<MtoonLivePrimitive<T>>> {
        val indexByLabel = plan.eligible.values.associate { it.label to it.materialIndex }
        return live.mapNotNull { primitive -> indexByLabel[primitive.name]?.let { it to primitive } }
            .groupBy({ it.first }, { it.second }).toSortedMap()
    }

    fun plan(
        root: JSONObject, descriptor: VrmMaterialDescriptor, labels: Map<Int, String>, bin: GlbBin?
    ): MtoonSwapPlan {
        val materials = root.optJSONArray("materials") ?: JSONArray()
        val modelReason = modelRejection(root)
        val extensions = root.optJSONObject("extensions")
        val legacy = if (extensions?.has("VRMC_vrm") == false) extensions.optJSONObject("VRM") else null
        val properties = legacy?.optJSONArray("materialProperties")?.takeIf { it.length() == materials.length() }
        val rawUvExpressions = descriptor.legacyUvExpressions ?: descriptor.vrm1UvExpressions
        val uvBinds = rawUvExpressions.filterKeys { it != "neutral" }.values.flatten().groupBy { it.materialIndex }
        val eligible = linkedMapOf<Int, MtoonCustomMaterial>()
        val rejected = linkedMapOf<Int, String>()
        val images = linkedMapOf<Int, MtoonImageBytes>()
        for (index in 0 until materials.length()) {
            try {
                if (modelReason != null) reject(modelReason)
                val material = materials.opt(index) as? JSONObject ?: reject("malformed-material")
                val resolved = linkedMapOf<Int, MtoonImageBytes>()
                val baseline = descriptor.materials[index]
                eligible[index] = if (legacy == null) {
                    planMaterial(root, index, material, labels[index], baseline, uvBinds[index].orEmpty(), bin, resolved)
                } else {
                    val row = properties?.optJSONObject(index) ?: reject("malformed-material")
                    planLegacyMaterial(root, index, material, row, labels[index], baseline,
                        uvBinds[index].orEmpty(), bin, resolved)
                }
                images.putAll(resolved)
            } catch (rejection: Rejection) {
                rejected[index] = rejection.reason
            }
        }
        return MtoonSwapPlan(eligible, rejected, images)
    }

    private fun modelRejection(root: JSONObject): String? {
        val extensions = root.opt("extensions") as? JSONObject ?: return "vrm-spec-version"
        if (extensions.has("VRMC_vrm")) {
            if (extensions.optJSONObject("VRMC_vrm")?.opt("specVersion") != "1.0") return "vrm-spec-version"
        } else if (extensions.optJSONObject("VRM") == null) return "vrm-spec-version"
        val meshes = root.optJSONArray("meshes")
        val primitives = (0 until (meshes?.length() ?: 0)).flatMap { mesh ->
            val list = meshes?.optJSONObject(mesh)?.optJSONArray("primitives")
            (0 until (list?.length() ?: 0)).mapNotNull { list?.optJSONObject(it) }
        }
        if (extensions.has("KHR_materials_variants") ||
            primitives.any { it.optJSONObject("extensions")?.has("KHR_materials_variants") == true }
        ) return "material-variants"
        val nodes = root.optJSONArray("nodes")
        if (extensions.has("KHR_lights_punctual") ||
            (0 until (nodes?.length() ?: 0)).any {
                nodes?.optJSONObject(it)?.optJSONObject("extensions")?.has("KHR_lights_punctual") == true
            }
        ) return "lights-punctual"
        return null
    }

    private fun planMaterial(
        root: JSONObject,
        index: Int,
        material: JSONObject,
        label: String?,
        descriptor: VrmMaterial?,
        uvBinds: List<UvBind>,
        bin: GlbBin?,
        images: MutableMap<Int, MtoonImageBytes>
    ): MtoonCustomMaterial {
        val extensions = optionalObject(material, "extensions") ?: reject("not-mtoon")
        val mtoon = extensions.opt("VRMC_materials_mtoon") as? JSONObject ?: reject("not-mtoon")
        if (mtoon.opt("specVersion") != "1.0") reject("mtoon-spec-version")
        if (label == null || descriptor == null) reject("unlabeled")
        val variant = when (material.opt("alphaMode")) {
            null, "OPAQUE" -> MtoonVariant.OPAQUE
            "MASK" -> MtoonVariant.MASKED
            "BLEND" -> MtoonVariant.FADE
            else -> reject("alpha-mode")
        }
        val pbr = checkMaterialFeatures(material, extensions)
        val outline = modernOutline(mtoon)
        if (mtoon.has("uvAnimationMaskTexture")) reject("uv-animation")
        for (key in listOf(
            "uvAnimationScrollXSpeedFactor", "uvAnimationScrollYSpeedFactor", "uvAnimationRotationSpeedFactor"
        )) {
            if (scalar(mtoon, key, 0.0) != 0.0) reject("uv-animation")
        }
        if (variant == MtoonVariant.FADE) {
            when (mtoon.opt("transparentWithZWrite")) {
                null, false -> Unit
                true -> reject("blend-zwrite")
                else -> reject("malformed-material")
            }
            if (scalar(mtoon, "renderQueueOffsetNumber", 0.0) != 0.0) reject("render-queue")
        }

        val doubleSided = when (val value = material.opt("doubleSided")) {
            null -> false
            is Boolean -> value
            else -> reject("malformed-material")
        }
        val cutoff = scalar(material, "alphaCutoff", 0.5).also { if (it < 0.0) reject("malformed-material") }
        val strength = (optionalObject(extensions, "KHR_materials_emissive_strength")
            ?.let { scalar(it, "emissiveStrength", 1.0) } ?: 1.0)
            .also { if (it < 0.0) reject("malformed-material") }.toFloat()
        val color = factor(pbr, "baseColorFactor", listOf(1.0, 1.0, 1.0, 1.0)).map { it.coerceIn(0.0, 1.0) }
        val emission = AndroidVrmMtoon.scaleEmission(factor(material, "emissiveFactor", listOf(0.0, 0.0, 0.0)), strength)
        val shade = factor(mtoon, "shadeColorFactor", listOf(0.0, 0.0, 0.0)).map { it.coerceIn(0.0, 1.0) }
        val matcap = factor(mtoon, "matcapFactor", listOf(1.0, 1.0, 1.0)).map { it.coerceIn(0.0, 1.0) }
        val rim = factor(mtoon, "parametricRimColorFactor", listOf(0.0, 0.0, 0.0)).map { it.coerceIn(0.0, 1.0) }

        val widthInfo = textureInfo(mtoon, "outlineWidthMultiplyTexture")
        val widthUv = widthInfo?.let { checkTextureInfo(it, transformable = true) ?: UvTransform() }
        if (outline == null && widthInfo != null) {
            resolveTexture(root, MtoonTextureSlot.OUTLINE_WIDTH, widthInfo, bin, mutableMapOf())
        }
        val infos = linkedMapOf(
            MtoonTextureSlot.BASE_COLOR to textureInfo(pbr, "baseColorTexture"),
            MtoonTextureSlot.SHADE_MULTIPLY to textureInfo(mtoon, "shadeMultiplyTexture"),
            MtoonTextureSlot.SHADING_SHIFT to textureInfo(mtoon, "shadingShiftTexture"),
            MtoonTextureSlot.EMISSIVE to textureInfo(material, "emissiveTexture"),
            MtoonTextureSlot.RIM_MULTIPLY to textureInfo(mtoon, "rimMultiplyTexture"),
            MtoonTextureSlot.MATCAP to textureInfo(mtoon, "matcapTexture"),
            MtoonTextureSlot.NORMAL to textureInfo(material, "normalTexture"),
            MtoonTextureSlot.OUTLINE_WIDTH to widthInfo?.takeIf { outline != null }
        )
        val transforms = infos.mapNotNull { (slot, info) ->
            info?.let { slot to (checkTextureInfo(it, slot != MtoonTextureSlot.MATCAP) ?: UvTransform()) }
        }.toMap()
        val main = transforms[MtoonTextureSlot.BASE_COLOR] ?: widthUv?.takeIf {
            outline != null && transforms.keys.none { slot -> slot.usesMainUv && slot != MtoonTextureSlot.OUTLINE_WIDTH }
        } ?: UvTransform()
        for ((slot, transform) in transforms) {
            if (slot.usesMainUv && !transform.matches(main)) reject("texture-transform")
        }
        if (infos[MtoonTextureSlot.NORMAL] != null) checkNormalUv(main, UvScope.ALL, uvBinds)
        val uv = buildMap {
            if (transforms.keys.any { it.usesMainUv }) put(UvSlot.BASE_COLOR, UvBaseline(main, UvScope.ALL))
            transforms[MtoonTextureSlot.EMISSIVE]?.let { put(UvSlot.EMISSIVE, UvBaseline(it, UvScope.ALL)) }
        }
        val bindings = infos.mapNotNull { (slot, info) ->
            info?.let { resolveTexture(root, slot, it, bin, images) }
        }
        checkGeometry(root, index, pinned = infos[MtoonTextureSlot.BASE_COLOR] != null ||
            infos[MtoonTextureSlot.EMISSIVE] != null || infos[MtoonTextureSlot.NORMAL] != null)

        val shiftScale = infos[MtoonTextureSlot.SHADING_SHIFT]?.let { scalar(it, "scale", 1.0) } ?: 0.0
        val normalScale = infos[MtoonTextureSlot.NORMAL]?.let { scalar(it, "scale", 1.0) } ?: 0.0
        val shading = listOf(
            scalar(mtoon, "shadingShiftFactor", 0.0), scalar(mtoon, "shadingToonyFactor", 0.9),
            shiftScale, scalar(mtoon, "giEqualizationFactor", 0.9)
        )
        val rimParams = listOf(
            scalar(mtoon, "parametricRimFresnelPowerFactor", 5.0),
            scalar(mtoon, "parametricRimLiftFactor", 0.0), scalar(mtoon, "rimLightingMixFactor", 1.0),
            if (infos[MtoonTextureSlot.MATCAP] != null) 1.0 else 0.0
        )
        return MtoonCustomMaterial(index, label, variant, maskThreshold(variant, cutoff), doubleSided,
            uniforms(color, shade, emission, matcap, rim, shading, rimParams, normalScale, uv), bindings, uv, outline)
    }

    private fun planLegacyMaterial(
        root: JSONObject,
        index: Int,
        material: JSONObject,
        properties: JSONObject,
        label: String?,
        descriptor: VrmMaterial?,
        uvBinds: List<UvBind>,
        bin: GlbBin?,
        images: MutableMap<Int, MtoonImageBytes>
    ): MtoonCustomMaterial {
        val extensions = optionalObject(material, "extensions")
        if (extensions?.has("VRMC_materials_mtoon") == true) reject("vrm-spec-version")
        val shader = properties.opt("shader") as? String ?: reject("malformed-material")
        if (shader != "VRM/MToon") reject("not-mtoon")
        if (label == null || descriptor == null) reject("unlabeled")
        val floats = optionalObject(properties, "floatProperties") ?: JSONObject()
        for (key in floats.keys()) {
            if (key !in parsedOutlineScalars) scalar(floats, key, 0.0)
        }
        val vectors = optionalObject(properties, "vectorProperties")
        val colorChannels = mapOf("_Color" to VrmMaterialChannel.COLOR, "_ShadeColor" to VrmMaterialChannel.SHADE,
            "_EmissionColor" to VrmMaterialChannel.EMISSION, "_RimColor" to VrmMaterialChannel.RIM,
            "_OutlineColor" to VrmMaterialChannel.OUTLINE)
        for (key in vectors?.keys()?.asSequence().orEmpty()) {
            val channel = colorChannels[key]
            val value = if (channel == null) AndroidVrmMtoon.vector(vectors?.optJSONArray(key), 4)
                else AndroidVrmMtoon.customLegacyVector(vectors?.optJSONArray(key), channel)
            if (value == null) reject("malformed-material")
        }
        val textures = optionalObject(properties, "textureProperties") ?: JSONObject()
        for (key in textures.keys()) scalar(textures, key, 0.0)
        val keywords = optionalObject(properties, "keywordMap")
        for (key in keywords?.keys()?.asSequence().orEmpty()) {
            if (keywords?.opt(key) !is Boolean) reject("malformed-material")
        }
        val variant = when (scalar(floats, "_BlendMode", 0.0)) {
            0.0 -> MtoonVariant.OPAQUE
            1.0 -> MtoonVariant.MASKED
            2.0 -> MtoonVariant.FADE
            3.0 -> reject("blend-zwrite")
            else -> reject("alpha-mode")
        }
        if (variant == MtoonVariant.FADE) {
            if (scalar(floats, "_ZWrite", 0.0) != 0.0) reject("blend-zwrite")
        }
        val queue = scalar(properties, "renderQueue", 3000.0)
        if (queue != floor(queue)) reject("malformed-material")
        if (variant == MtoonVariant.FADE && queue != 3000.0) reject("render-queue")
        val doubleSided = when (scalar(floats, "_CullMode", 2.0)) {
            0.0 -> true
            2.0 -> false
            else -> reject("cull-mode")
        }
        val pbr = checkMaterialFeatures(material, extensions)
        val outline = legacyOutline(floats, vectors, keywords)
        if (textures.has("_UvAnimMaskTexture") || listOf("_UvAnimScrollX", "_UvAnimScrollY", "_UvAnimRotation")
                .any { scalar(floats, it, 0.0) != 0.0 }
        ) reject("uv-animation")
        if (textures.has("_ShadingGradeTexture")) reject("shading-grade-texture")
        if (scalar(floats, "_LightColorAttenuation", 0.0) != 0.0) reject("light-color-attenuation")

        // Validate glTF defaults strictly before using the PR 2 descriptor's resolved colors.
        factor(pbr, "baseColorFactor", listOf(1.0, 1.0, 1.0, 1.0))
        factor(material, "emissiveFactor", listOf(0.0, 0.0, 0.0))
        optionalObject(extensions, "KHR_materials_emissive_strength")?.let {
            if (scalar(it, "emissiveStrength", 1.0) < 0.0) reject("malformed-material")
        }
        val gltfBase = textureInfo(pbr, "baseColorTexture")
        val gltfEmission = textureInfo(material, "emissiveTexture")
        val gltfNormal = textureInfo(material, "normalTexture")
        fun selected(key: String, fallback: JSONObject? = null): JSONObject? {
            if (!textures.has(key)) return fallback
            val authored = textures.get(key)
            val textureIndex = index(authored, root.optJSONArray("textures")?.length() ?: 0)
                ?: reject("invalid-texture")
            return if (index(fallback?.opt("index"), Int.MAX_VALUE) == textureIndex) fallback
                else JSONObject().put("index", authored)
        }
        val widthInfo = selected("_OutlineWidthTexture")
        if (outline == null && widthInfo != null) {
            resolveTexture(root, MtoonTextureSlot.OUTLINE_WIDTH, widthInfo, bin, mutableMapOf())
        }
        val infos = linkedMapOf(
            MtoonTextureSlot.BASE_COLOR to selected("_MainTex", gltfBase),
            MtoonTextureSlot.SHADE_MULTIPLY to selected("_ShadeTexture"),
            MtoonTextureSlot.EMISSIVE to selected("_EmissionMap", gltfEmission),
            MtoonTextureSlot.RIM_MULTIPLY to selected("_RimTexture"),
            MtoonTextureSlot.MATCAP to selected("_SphereAdd"),
            // _BumpMap wins; a core normalTexture is the fallback when it is absent.
            MtoonTextureSlot.NORMAL to selected("_BumpMap", gltfNormal),
            MtoonTextureSlot.OUTLINE_WIDTH to widthInfo?.takeIf { outline != null }
        )
        val baseKhr = gltfBase?.let { checkTextureInfo(it, transformable = true) }
        val emissionKhr = gltfEmission?.let { checkTextureInfo(it, transformable = true) }
            ?.takeUnless { textures.has("_EmissionMap") }
        gltfNormal?.let { checkTextureInfo(it, transformable = false) }
        fun staticTransform(key: String, scaleIndex: Int, offsetIndex: Int): UvTransform? {
            val values = AndroidVrmMtoon.vector(vectors?.optJSONArray(key), 4) ?: return null
            val transform = AndroidVrmMtoon.unityTransform(values, scaleIndex, offsetIndex)
            return transform.takeIf(UvTransform::componentsFitFloat) ?: reject("malformed-material")
        }
        val emissionInfo = infos[MtoonTextureSlot.EMISSIVE]
        val legacyMain = staticTransform("_MainTex_ST", 0, 2) ?: staticTransform("_MainTex", 2, 0)
        val legacyEmission = staticTransform("_EmissionMap_ST", 0, 2)
        val main = baseKhr?.takeIf { infos[MtoonTextureSlot.BASE_COLOR] === gltfBase } ?: legacyMain ?: UvTransform()
        // The legacy emission sampler uses MainTex UVs unless an explicit transform separates it.
        val independentEmission = emissionKhr != null || legacyEmission != null ||
            uvBinds.any { it.scope == UvScope.EMISSION }
        val uv = buildMap {
            if (infos.any { (slot, info) -> slot.usesMainUv && info != null }) {
                put(UvSlot.BASE_COLOR, UvBaseline(main, UvScope.MAIN))
            }
            if (emissionInfo != null) put(UvSlot.EMISSIVE, if (independentEmission) {
                UvBaseline(emissionKhr ?: legacyEmission ?: UvTransform(), UvScope.EMISSION)
            } else UvBaseline(main, UvScope.MAIN))
        }
        if (infos[MtoonTextureSlot.NORMAL] != null) checkNormalUv(main, UvScope.MAIN, uvBinds)
        val bindings = infos.mapNotNull { (slot, info) ->
            info?.let { resolveTexture(root, slot, it, bin, images) }
        }
        val textureCount = root.optJSONArray("textures")?.length() ?: 0
        // A legacy-only _BumpMap is not loaded by Filament, so only original glTF textures pin UV0.
        checkGeometry(root, index, pinned = listOfNotNull(gltfBase, gltfEmission, gltfNormal).any {
            index(it.opt("index"), textureCount)?.let { textureIndex -> root.optJSONArray("textures")?.optJSONObject(textureIndex) } != null
        })

        // _BumpScale pairs with _BumpMap; the core scale applies only to the core-only fallback.
        val coreNormalScale = gltfNormal?.let { scalar(it, "scale", 1.0) }
        val normalScale = if (textures.has("_BumpMap")) scalar(floats, "_BumpScale", 1.0) else coreNormalScale ?: 0.0
        val lighting = descriptor.lighting
        val matcap = infos[MtoonTextureSlot.MATCAP] != null
        val emission = AndroidVrmMtoon.customLegacyVector(vectors?.optJSONArray("_EmissionColor"),
            VrmMaterialChannel.EMISSION) ?: descriptor.emission
        val rim = AndroidVrmMtoon.customLegacyVector(vectors?.optJSONArray("_RimColor"),
            VrmMaterialChannel.RIM) ?: descriptor.rim.map(Double::sat)
        val uniforms = uniforms(
            descriptor.color.map(Double::sat), descriptor.shade.map(Double::sat), emission,
            List(3) { if (matcap) 1.0 else 0.0 }, rim,
            listOf(lighting.shift, lighting.toony, 0.0, lighting.gi),
            listOf(lighting.rimPower, lighting.rimLift, lighting.rimMix, if (matcap) 1.0 else 0.0), normalScale, uv
        )
        return MtoonCustomMaterial(index, label, variant, maskThreshold(variant, scalar(floats, "_Cutoff", 0.5)),
            doubleSided, uniforms, bindings, uv, outline)
    }

    private fun modernOutline(mtoon: JSONObject): MtoonOutline? {
        val mode = when (mtoon.opt("outlineWidthMode")) {
            null, "none" -> 0
            "worldCoordinates" -> 1
            "screenCoordinates" -> 2
            else -> reject("outline-mode")
        }
        val width = scalar(mtoon, "outlineWidthFactor", 0.0, "outline-width")
        if (width < 0.0) reject("outline-width")
        val color = factor(mtoon, "outlineColorFactor", List(3) { 0.0 })
        val mix = scalar(mtoon, "outlineLightingMixFactor", 1.0)
        if (color.any { it !in 0.0..1.0 } || mix !in 0.0..1.0) reject("malformed-material")
        return if (mode == 0 || width.toFloat() == 0f) null
            else MtoonOutline(width, mode == 2, false, 1.0, color, mix)
    }

    private val parsedOutlineScalars = setOf(
        "_OutlineWidthMode", "_OutlineWidth", "_OutlineScaledMaxDistance", "_OutlineColorMode",
        "_OutlineLightingMix", "_OutlineCullMode"
    )

    private fun legacyOutline(floats: JSONObject, vectors: JSONObject?, keywords: JSONObject?): MtoonOutline? {
        fun resolveMode(
            key: String, default: Int, first: Pair<String, Int>, second: Pair<String, Int>, reason: String
        ): Int {
            val active = listOf(first, second).filter { keywords?.opt(it.first) == true }
            if (active.size > 1) reject(reason)
            val inferred = active.singleOrNull()?.second
            val mode = scalar(floats, key, (inferred ?: default).toDouble(), reason)
            if (mode != default.toDouble() && mode != first.second.toDouble() && mode != second.second.toDouble()) {
                reject(reason)
            }
            if (inferred != null && mode != inferred.toDouble()) reject(reason)
            return mode.toInt()
        }
        val mode = resolveMode("_OutlineWidthMode", 0,
            "MTOON_OUTLINE_WIDTH_WORLD" to 1, "MTOON_OUTLINE_WIDTH_SCREEN" to 2, "outline-mode")
        val colorMode = resolveMode("_OutlineColorMode", 0,
            "MTOON_OUTLINE_COLOR_FIXED" to 0, "MTOON_OUTLINE_COLOR_MIXED" to 1, "outline-color-mode")
        val width = scalar(floats, "_OutlineWidth", 0.5, "outline-width")
        if (width < 0.0) reject("outline-width")
        val distance = scalar(floats, "_OutlineScaledMaxDistance", 1.0, "outline-distance")
        val mix = scalar(floats, "_OutlineLightingMix", 1.0)
        if (mix !in 0.0..1.0) reject("malformed-material")
        val authoredColor = factor(vectors, "_OutlineColor", List(4) { 0.0 })
        if (authoredColor.take(3).any { it !in 0.0..1.0 }) reject("malformed-material")
        val color = AndroidVrmMtoon.customLegacyVector(vectors?.optJSONArray("_OutlineColor"),
            VrmMaterialChannel.OUTLINE) ?: List(3) { 0.0 }
        val cull = scalar(floats, "_OutlineCullMode", 1.0, "outline-cull-mode")
        val normalized = width * if (mode == 2) 0.005 else 0.01
        if (mode == 0 || normalized.toFloat() == 0f) return null
        if (mode == 2 && distance.toFloat() <= 0f) reject("outline-distance")
        if (cull != 1.0) reject("outline-cull-mode")
        return MtoonOutline(normalized, mode == 2, true, distance, color, if (colorMode == 0) 0.0 else mix)
    }

    private fun checkMaterialFeatures(material: JSONObject, extensions: JSONObject?): JSONObject? {
        val pbr = optionalObject(material, "pbrMetallicRoughness")
        if (material.has("occlusionTexture")) reject("occlusion-texture")
        if (pbr?.has("metallicRoughnessTexture") == true) reject("metallic-roughness-texture")
        if (extensions?.keys()?.asSequence()?.any { it !in allowedMaterialExtensions } == true) reject("material-extension")
        return pbr
    }

    private fun maskThreshold(variant: MtoonVariant, cutoff: Double): Float? =
        if (variant == MtoonVariant.MASKED) cutoff.sat().toFloat() else null

    private fun uniforms(
        color: List<Double>, shade: List<Double>, emission: List<Double>, matcap: List<Double>, rim: List<Double>,
        shading: List<Double>, rimParams: List<Double>, normalScale: Double, uv: Map<UvSlot, UvBaseline>
    ): Map<String, FloatArray> = linkedMapOf(
        "baseColorFactor" to floats(color),
        "shadeColorFactor" to floats(shade),
        "emissiveFactor" to floats(emission.map { it.coerceIn(0.0, Float.MAX_VALUE.toDouble()) }),
        "matcapFactor" to floats(matcap),
        "parametricRimColorFactor" to floats(rim),
        "shadingParams" to floats(shading),
        "rimParams" to floats(rimParams),
        "normalScale" to floats(listOf(normalScale)),
        "lightDirection" to lightDirection.copyOf(),
        "lightColor" to lightColor.copyOf(),
        "ambientSkyColor" to ambientSkyColor.copyOf(),
        "ambientGroundColor" to ambientGroundColor.copyOf(),
        "baseColorUvMatrix" to (uv[UvSlot.BASE_COLOR]?.transform ?: UvTransform()).customMatrix(),
        "emissiveUvMatrix" to (uv[UvSlot.EMISSIVE]?.transform ?: UvTransform()).customMatrix()
    )

    private val MtoonTextureSlot.usesMainUv: Boolean
        get() = this != MtoonTextureSlot.EMISSIVE && this != MtoonTextureSlot.MATCAP

    private fun UvTransform.matches(other: UvTransform): Boolean =
        rotation == other.rotation && (0..1).all { scale[it] == other.scale[it] && offset[it] == other.offset[it] }

    private fun checkNormalUv(main: UvTransform, scope: UvScope, uvBinds: List<UvBind>) {
        if (main.rotation != 0.0 || main.scale.any { it <= 0.0 }) reject("texture-transform")
        for (bind in uvBinds) {
            if (bind.scope != scope) continue
            val scale = bind.target.scale
            if ((bind.axes != UvAxes.T && scale[0] < 0.0) || (bind.axes != UvAxes.S && scale[1] < 0.0)) {
                reject("texture-transform")
            }
        }
    }

    private fun checkTextureInfo(info: JSONObject, transformable: Boolean): UvTransform? {
        if (integer(info, "texCoord", 0) != 0) reject("tex-coord")
        val extensions = optionalObject(info, "extensions") ?: return null
        for (key in extensions.keys()) {
            if (key != TRANSFORM) reject("texture-extension")
        }
        val transform = optionalObject(extensions, TRANSFORM) ?: return null
        if (integer(transform, "texCoord", 0) != 0) reject("tex-coord")
        val values = AndroidVrmMtoon.readTransform(transform) ?: reject("malformed-material")
        if (!transformable && !values.matches(UvTransform())) reject("texture-transform")
        return values
    }

    private fun resolveTexture(
        root: JSONObject, slot: MtoonTextureSlot, info: JSONObject, bin: GlbBin?, images: MutableMap<Int, MtoonImageBytes>
    ): MtoonTextureBinding {
        val textures = root.optJSONArray("textures")
        val texture = index(info.opt("index"), textures?.length() ?: 0)?.let { textures?.opt(it) as? JSONObject }
            ?: reject("invalid-texture")
        if ((texture.opt("extensions") as? JSONObject)?.length()?.let { it > 0 } == true ||
            (texture.has("extensions") && texture.opt("extensions") !is JSONObject)
        ) reject("texture-extension")
        val imageCount = root.optJSONArray("images")?.length() ?: 0
        val image = index(texture.opt("source"), imageCount) ?: reject("invalid-texture")
        val sampler = if (!texture.has("sampler")) MtoonSampler() else {
            val samplers = root.optJSONArray("samplers")
            val row = index(texture.opt("sampler"), samplers?.length() ?: 0)
                ?.let { samplers?.opt(it) as? JSONObject } ?: reject("invalid-sampler")
            fun <E> code(key: String, values: Array<E>, gl: (E) -> Int, default: E): E {
                if (!row.has(key)) return default
                val value = index(row.opt(key), Int.MAX_VALUE) ?: reject("invalid-sampler")
                return values.firstOrNull { gl(it) == value } ?: reject("invalid-sampler")
            }
            MtoonSampler(
                code("wrapS", MtoonWrap.values(), MtoonWrap::gl, MtoonWrap.REPEAT),
                code("wrapT", MtoonWrap.values(), MtoonWrap::gl, MtoonWrap.REPEAT),
                code("magFilter", MtoonMagFilter.values(), MtoonMagFilter::gl, MtoonMagFilter.LINEAR),
                code("minFilter", MtoonMinFilter.values(), MtoonMinFilter::gl, MtoonMinFilter.LINEAR_MIPMAP_LINEAR)
            )
        }
        if (image !in images) images[image] = resolveImage(root, image, bin)
        return MtoonTextureBinding(slot, image, sampler)
    }

    fun resolveImage(root: JSONObject, imageIndex: Int, bin: GlbBin?): MtoonImageBytes {
        val image = root.optJSONArray("images")?.opt(imageIndex) as? JSONObject ?: reject("invalid-image")
        val uri = image.opt("uri")
        val hasView = image.has("bufferView")
        if ((uri == null) == !hasView) reject("invalid-image")
        val declaredMime = image.opt("mimeType")
        val resolved = if (uri != null) {
            if (uri !is String) reject("invalid-image")
            if (!uri.startsWith("data:")) reject("image-uri")
            val match = dataUri.matchEntire(uri) ?: reject("image-data-uri")
            val bytes = decodeBase64(match.groupValues[2]) ?: reject("image-data-uri")
            if (declaredMime != null && declaredMime != match.groupValues[1]) reject("image-mime")
            MtoonImageBytes(bytes, 0, bytes.size, match.groupValues[1], "data-uri")
        } else {
            if (declaredMime != "image/png" && declaredMime != "image/jpeg") reject("image-mime")
            val views = root.optJSONArray("bufferViews")
            val view = index(image.opt("bufferView"), views?.length() ?: 0)
                ?.let { views?.opt(it) as? JSONObject } ?: reject("buffer-bounds")
            if (index(view.opt("buffer"), Int.MAX_VALUE) != 0) reject("buffer-bounds")
            val buffer = root.optJSONArray("buffers")?.opt(0) as? JSONObject ?: reject("buffer-bounds")
            if (buffer.has("uri") || bin == null) reject("buffer-bounds")
            val bufferLength = size(buffer.opt("byteLength")) ?: reject("buffer-bounds")
            val offset = if (view.has("byteOffset")) size(view.opt("byteOffset")) ?: reject("buffer-bounds") else 0L
            val length = size(view.opt("byteLength")) ?: reject("buffer-bounds")
            if (bufferLength > bin.length || length == 0L || offset + length > bufferLength) reject("buffer-bounds")
            MtoonImageBytes(bin.bytes, bin.offset + offset.toInt(), length.toInt(), declaredMime as String, "bufferView")
        }
        val magic = if (resolved.mimeType == "image/png") pngMagic else jpegMagic
        if (resolved.length < magic.size ||
            magic.indices.any { resolved.bytes[resolved.offset + it] != magic[it] }
        ) reject("image-signature")
        return resolved
    }

    private fun checkGeometry(root: JSONObject, materialIndex: Int, pinned: Boolean) {
        val meshes = root.optJSONArray("meshes")
        val accessors = root.optJSONArray("accessors")
        val accessorCount = accessors?.length() ?: 0
        var referenced = false
        for (mesh in 0 until (meshes?.length() ?: 0)) {
            val primitives = meshes?.optJSONObject(mesh)?.optJSONArray("primitives") ?: continue
            for (p in 0 until primitives.length()) {
                val primitive = primitives.optJSONObject(p) ?: continue
                if (!primitive.has("material") || index(primitive.opt("material"), Int.MAX_VALUE) != materialIndex) {
                    continue
                }
                referenced = true
                if (primitive.has("mode") && index(primitive.opt("mode"), Int.MAX_VALUE) != 4) reject("primitive-mode")
                val attributes = primitive.opt("attributes") as? JSONObject ?: reject("missing-attribute")
                val position = index(attributes.opt("POSITION"), accessorCount) ?: reject("missing-attribute")
                val normal = index(attributes.opt("NORMAL"), accessorCount) ?: reject("missing-attribute")
                val uv = index(attributes.opt("TEXCOORD_0"), accessorCount) ?: reject("missing-attribute")
                if (position == normal || position == uv || normal == uv) reject("invalid-attribute")
                for ((accessor, type) in listOf(position to "VEC3", normal to "VEC3", uv to "VEC2")) {
                    if ((accessors?.opt(accessor) as? JSONObject)?.opt("type") != type) reject("invalid-attribute")
                }
                if (!pinned && attributes.keys().asSequence().any { it.startsWith("TEXCOORD_") && it != "TEXCOORD_0" }) {
                    reject("extra-uv-set")
                }
            }
        }
        if (!referenced) reject("unreferenced")
    }

    private fun textureInfo(owner: JSONObject?, key: String): JSONObject? {
        if (owner == null || !owner.has(key)) return null
        return owner.opt(key) as? JSONObject ?: reject("invalid-texture")
    }

    private fun optionalObject(owner: JSONObject?, key: String): JSONObject? {
        if (owner == null || !owner.has(key)) return null
        return owner.opt(key) as? JSONObject ?: reject("malformed-material")
    }

    private fun scalar(owner: JSONObject, key: String, default: Double, reason: String = "malformed-material"): Double {
        if (!owner.has(key)) return default
        return (owner.opt(key) as? Number)?.toDouble()?.takeIf { it.isFiniteFloat() } ?: reject(reason)
    }

    private fun integer(owner: JSONObject, key: String, default: Int): Int {
        if (!owner.has(key)) return default
        return index(owner.opt(key), Int.MAX_VALUE) ?: reject("malformed-material")
    }

    private fun factor(owner: JSONObject?, key: String, default: List<Double>): List<Double> {
        if (owner == null || !owner.has(key)) return default
        val values = owner.opt(key) as? JSONArray ?: reject("malformed-material")
        if (values.length() != default.size) reject("malformed-material")
        return List(default.size) {
            (values.opt(it) as? Number)?.toDouble()?.takeIf { value -> value.isFiniteFloat() }
                ?: reject("malformed-material")
        }
    }

    private fun floats(values: List<Double>): FloatArray = FloatArray(values.size) { values[it].toFloat() }

    /** A non-negative integral JSON number below [limit]. */
    private fun index(value: Any?, limit: Int): Int? {
        val number = (value as? Number)?.toDouble() ?: return null
        if (!number.isFinite() || number < 0 || number != floor(number) || number >= limit) return null
        return number.toInt()
    }

    /** A non-negative integral byte count/offset that fits a JVM array. */
    private fun size(value: Any?): Long? {
        val number = (value as? Number)?.toDouble() ?: return null
        if (!number.isFinite() || number < 0 || number != floor(number) || number > MAX_EXACT_INTEGER) return null
        return number.toLong().takeIf { it <= Int.MAX_VALUE }
    }

    private const val BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

    /** Strict canonical RFC 4648 base64 (padding required, no whitespace). */
    fun decodeBase64(text: String): ByteArray? {
        if (text.isEmpty() || text.length % 4 != 0) return null
        val padding = when {
            text.endsWith("==") -> 2
            text.endsWith("=") -> 1
            else -> 0
        }
        val output = ByteArray(text.length / 4 * 3 - padding)
        var buffer = 0
        var bits = 0
        var written = 0
        for (i in 0 until text.length - padding) {
            val value = BASE64.indexOf(text[i])
            if (value < 0) return null
            buffer = (buffer shl 6) or value
            bits += 6
            if (bits >= 8) {
                bits -= 8
                output[written++] = (buffer shr bits).toByte()
                buffer = buffer and ((1 shl bits) - 1)
            }
        }
        return if (buffer == 0 && written == output.size) output else null
    }
}
