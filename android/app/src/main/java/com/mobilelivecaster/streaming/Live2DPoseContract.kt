package com.mobilelivecaster.streaming

internal data class Live2DLookAt(val yaw: Double = 0.0, val pitch: Double = 0.0)

internal data class Live2DPoseFrame(
    val status: String,
    val confidence: Double,
    val expression: String,
    val parameters: Map<String, Double>,
    val lookAt: Live2DLookAt,
    val rejectedParameterCount: Int
)

internal data class Live2DModelGroups(
    val eyeBlink: List<String> = emptyList(),
    val lipSync: List<String> = emptyList()
)

internal data class Live2DParameterAssignment(val id: String, val value: Double)

internal data class Live2DParameterAssignments(
    val assignments: List<Live2DParameterAssignment>,
    val skippedUnknownCount: Int
)

internal object Live2DPoseContract {
    private const val LEFT_EYE = "ParamEyeLOpen"
    private const val RIGHT_EYE = "ParamEyeROpen"
    private const val MOUTH = "ParamMouthOpenY"

    // Same order as the TS producer in src/domain/live2dRuntime.ts.
    private val canonicalIds = listOf(
        "ParamAngleX", "ParamAngleY", "ParamAngleZ", "ParamBodyAngleX", "ParamBodyAngleY",
        LEFT_EYE, RIGHT_EYE, MOUTH, "ParamMouthForm", "ParamBreath", "ParamCheek"
    )

    fun parse(json: String): Live2DPoseFrame? {
        val payload = parseObject(json) ?: return null
        val parameters = linkedMapOf<String, Double>()
        val rawParameters = payload["parameters"] as? Map<*, *> ?: emptyMap<String, Any?>()
        for ((id, rawValue) in rawParameters) {
            val value = finiteNumber(rawValue)
            if (id is String && value != null) parameters[id] = value
        }
        val lookAt = payload["lookAt"] as? Map<*, *>
        val expression = when (payload["expression"]) {
            "happy" -> "happy"
            "angry" -> "angry"
            "surprised" -> "surprised"
            else -> "neutral"
        }
        return Live2DPoseFrame(
            status = if (payload["status"] == "active") "active" else "idle",
            confidence = finiteNumber(payload["confidence"]) ?: 0.0,
            expression = expression,
            parameters = parameters,
            lookAt = Live2DLookAt(
                yaw = finiteNumber(lookAt?.get("yaw")) ?: 0.0,
                pitch = finiteNumber(lookAt?.get("pitch")) ?: 0.0
            ),
            rejectedParameterCount = rawParameters.size - parameters.size
        )
    }

    fun parseGroups(model3Json: String): Live2DModelGroups {
        val groups = parseObject(model3Json)?.get("Groups") as? List<*> ?: return Live2DModelGroups()
        val eyeBlink = linkedSetOf<String>()
        val lipSync = linkedSetOf<String>()
        for (group in groups) {
            val entry = group as? Map<*, *> ?: continue
            if (entry["Target"] != "Parameter") continue
            val ids = entry["Ids"] as? List<*> ?: continue
            when (entry["Name"]) {
                "EyeBlink" -> eyeBlink.addAll(ids.filterIsInstance<String>())
                "LipSync" -> lipSync.addAll(ids.filterIsInstance<String>())
            }
        }
        return Live2DModelGroups(eyeBlink.toList(), lipSync.toList())
    }

    fun resolveAssignments(
        frame: Live2DPoseFrame,
        groups: Live2DModelGroups,
        modelParameterIds: Set<String>
    ): Live2DParameterAssignments {
        val direct = frame.parameters
        val left = direct[LEFT_EYE]
        val right = direct[RIGHT_EYE]
        val blink = if (left != null && right != null) minOf(left, right) else null
        val fanOut = linkedMapOf<String, Double>()
        for (id in groups.eyeBlink) {
            val value = when (id) {
                LEFT_EYE -> left
                RIGHT_EYE -> right
                else -> blink
            }
            if (value != null && id !in direct) fanOut[id] = value
        }
        direct[MOUTH]?.let { mouth ->
            for (id in groups.lipSync) {
                if (id !in direct && id !in fanOut) fanOut[id] = mouth
            }
        }

        val orderedIds = (canonicalIds + fanOut.keys + direct.keys.sorted()).distinct()
        val assignments = mutableListOf<Live2DParameterAssignment>()
        var skippedUnknownCount = 0
        for (id in orderedIds) {
            val value = direct[id] ?: fanOut[id] ?: continue
            if (id in modelParameterIds) {
                assignments.add(Live2DParameterAssignment(id, value))
            } else {
                skippedUnknownCount++
            }
        }
        return Live2DParameterAssignments(assignments, skippedUnknownCount)
    }

    private fun finiteNumber(value: Any?): Double? = (value as? Double)?.takeIf { it.isFinite() }

    private fun parseObject(json: String): Map<*, *>? = try {
        JsonReader(json).readObject()
    } catch (_: IllegalArgumentException) {
        null
    }

    // A small strict reader keeps JVM and Android on the same JSON syntax and lets overflowed
    // numbers reach finiteNumber without making the rest of the object unparseable.
    private class JsonReader(private val json: String) {
        private var offset = 0

        fun readObject(): Map<String, Any?> {
            require(consume('{'))
            val result = readMembers(depth = 1)
            skipWhitespace()
            require(offset == json.length)
            return result
        }

        private fun readMembers(depth: Int): Map<String, Any?> {
            val properties = linkedMapOf<String, Any?>()
            if (consume('}')) return properties
            do {
                val key = readString()
                require(consume(':'))
                val value = readValue(depth)
                // Match Foundation's first-wins behavior for duplicate JSON object members.
                if (!properties.containsKey(key)) properties[key] = value
            } while (consume(','))
            require(consume('}'))
            return properties
        }

        private fun readElements(depth: Int): List<Any?> {
            val elements = mutableListOf<Any?>()
            if (consume(']')) return elements
            do {
                elements.add(readValue(depth))
            } while (consume(','))
            require(consume(']'))
            return elements
        }

        private fun readValue(depth: Int): Any? {
            require(depth < 512)
            skipWhitespace()
            return when (json.getOrNull(offset)) {
                '{' -> {
                    offset++
                    readMembers(depth + 1)
                }
                '[' -> {
                    offset++
                    readElements(depth + 1)
                }
                '"' -> readString()
                't' -> readLiteral("true", true)
                'f' -> readLiteral("false", false)
                'n' -> readLiteral("null", null)
                else -> {
                    val number = requireNotNull(numberToken.matchAt(json, offset))
                    offset = number.range.last + 1
                    number.value.toDouble()
                }
            }
        }

        private fun readString(): String {
            require(consume('"'))
            val value = buildString {
                while (true) {
                    val character = requireNotNull(json.getOrNull(offset++))
                    when {
                        character == '"' -> break
                        character == '\\' -> append(readEscape())
                        character >= ' ' -> append(character)
                        else -> throw IllegalArgumentException("Invalid JSON string")
                    }
                }
            }
            if (value.any { it.isSurrogate() }) {
                require(Charsets.UTF_8.newEncoder().canEncode(value))
            }
            return value
        }

        private fun readEscape(): Char = when (val character = json.getOrNull(offset++)) {
            '"', '\\', '/' -> character
            'b' -> '\b'
            'f' -> '\u000C'
            'n' -> '\n'
            'r' -> '\r'
            't' -> '\t'
            'u' -> {
                val end = offset + 4
                require(end <= json.length)
                val hex = json.substring(offset, end)
                require(hex.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' })
                offset = end
                hex.toInt(16).toChar()
            }
            else -> throw IllegalArgumentException("Invalid JSON escape")
        }

        private fun readLiteral(literal: String, value: Any?): Any? {
            require(json.startsWith(literal, offset))
            offset += literal.length
            return value
        }

        private fun consume(character: Char): Boolean {
            skipWhitespace()
            if (json.getOrNull(offset) != character) return false
            offset++
            return true
        }

        private fun skipWhitespace() {
            while (offset < json.length && json[offset] in " \t\r\n") offset++
        }

        private companion object {
            val numberToken = Regex("""-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?""")
        }
    }
}
