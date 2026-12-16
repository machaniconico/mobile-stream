package com.mobilelivecaster.streaming

import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.pow

internal enum class VrmMaterialChannel(val components: Int) {
    COLOR(4), SHADE(3), EMISSION(3), MATCAP(3), RIM(3), OUTLINE(3)
}

internal enum class VrmAlphaMode { OPAQUE, MASK, BLEND }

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
    val emissiveStrength: Float = 1.0f
)

internal data class VrmMaterialBind(val index: Int, val channel: VrmMaterialChannel, val target: List<Double>)

internal data class VrmMaterialDescriptor(
    val materials: Map<Int, VrmMaterial> = emptyMap(),
    val expressions: Map<String, List<VrmMaterialBind>> = emptyMap()
)

internal interface VrmMaterialWriter {
    val label: String
    val unlit: Boolean
    val masked: Boolean
    fun hasParameter(name: String): Boolean
    fun setScalar(name: String, value: Float)
    fun setColor(value: List<Float>)
    fun setEmission(value: List<Float>)
    fun setMaskThreshold(value: Float)
}

internal object AndroidVrmMtoon {
    private val white = listOf(1.0, 1.0, 1.0)
    private val black = listOf(0.0, 0.0, 0.0)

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
        if (vrm1 != null) {
            val rootExpressions = vrm1.optJSONObject("expressions")
            for (groupName in listOf("preset", "custom")) {
                val group = rootExpressions?.optJSONObject(groupName) ?: continue
                for (rawName in group.keys().asSequence().sortedWith(expressionOrder)) {
                    appendBinds(
                        normalizeExpressionName(rawName), group.optJSONObject(rawName)?.optJSONArray("materialColorBinds"),
                        descriptors, expressions, legacy = false
                    ) { bind ->
                        val index = number(bind.opt("material")) ?: return@appendBinds null
                        if (index >= 0 && index < materials.length() && index == floor(index)) {
                            index.toInt().takeIf(descriptors::containsKey)
                        } else null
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
                appendBinds(name, group.optJSONArray("materialValues"), descriptors, expressions, legacy = true) {
                    names[it.string("materialName")]?.singleOrNull()
                }
            }
        }
        return VrmMaterialDescriptor(descriptors, expressions)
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
            emissiveStrength = strength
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
            descriptor.expressions.values.flatten().map { it.index }
        return affected.sorted().associateWith { index ->
            val stem = "__mlc_vrm_mat_$index"
            var label = stem
            var suffix = 0
            while (!used.add(label)) label = "${stem}_${++suffix}"
            materials.getJSONObject(index).put("name", label)
            label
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
        (value as? Number)?.toDouble()?.takeIf { abs(it) <= Float.MAX_VALUE }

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

    private class Instance(val writer: VrmMaterialWriter, val color: Boolean, val emission: Boolean) {
        var lastColor: List<Float>? = null
        var lastEmission: List<Float>? = null
    }

    private class Group(val material: VrmMaterial, val toon: Boolean, val instances: List<Instance>) {
        val color = if (toon) material.color else material.gltfColor
        val emission = if (toon) material.emission else material.gltfEmission
        val shade = material.shade
        val writesColor = instances.any { it.color }
        val writesEmission = instances.any { it.emission }
        val deltas = mutableListOf<Delta>()

        fun base(channel: VrmMaterialChannel): List<Double>? = when (channel) {
            VrmMaterialChannel.COLOR -> color.takeIf { writesColor }
            VrmMaterialChannel.SHADE -> shade.takeIf { toon && writesColor }
            VrmMaterialChannel.EMISSION -> emission.takeIf { writesEmission }
            else -> null
        }

        fun colorParameter(color: List<Double>, shade: List<Double>): List<Float> {
            if (!toon) return color.map { it.coerceIn(0.0, 1.0).toFloat() }
            return color.mapIndexed { index, value ->
                val tint = if (index < 3) 0.8 + 0.2 * shade[index].coerceIn(0.0, 1.0) else 1.0
                (value.coerceIn(0.0, 1.0) * tint).toFloat()
            }
        }

        fun initialize() {
            val baseColor = if (toon) colorParameter(color, shade) else color.map(Double::toFloat)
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
        groups = byIndex.values.flatten().filter { it.deltas.isNotEmpty() }
    }

    fun apply(weights: Map<String, Float>) {
        val active = mutableSetOf<String>()
        for (group in groups) {
            var color: MutableList<Double>? = null
            var shade: MutableList<Double>? = null
            var emission: MutableList<Double>? = null
            for ((name, channel, delta) in group.deltas) {
                val weight = weights[name] ?: continue
                if (!weight.isFinite() || weight <= 0.001f) continue
                val sum = when (channel) {
                    VrmMaterialChannel.COLOR -> color ?: group.color.toMutableList().also { color = it }
                    VrmMaterialChannel.SHADE -> shade ?: group.shade.toMutableList().also { shade = it }
                    VrmMaterialChannel.EMISSION -> emission ?: group.emission.toMutableList().also { emission = it }
                    else -> continue
                }
                for (index in sum.indices) sum[index] += weight.toDouble() * delta[index]
                active.add(name)
            }
            val base = if (color != null || shade != null || group.toon) {
                group.colorParameter(color ?: group.color, shade ?: group.shade)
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
        }
        activeExpressionCount = active.size
    }

    private companion object {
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
