package com.mobilelivecaster.streaming

import org.json.JSONArray
import org.json.JSONObject

internal const val ANDROID_SCENE_TRANSITION_MAX_DURATION_MS = 2_000

internal enum class AndroidSceneTransitionKind(val value: String) {
    CUT("cut"),
    FADE("fade")
}

internal data class AndroidSceneTransitionRequest(
    val transitionId: String,
    val kind: AndroidSceneTransitionKind,
    val durationMs: Int,
    val forceCut: Boolean,
    val outgoingRenderGraphJson: String
)

internal enum class AndroidSceneTransitionDisposition {
    IGNORED,
    FADE,
    CUT,
    DOWNGRADED
}

internal data class AndroidSceneTransitionTelemetry(
    val status: String = "idle",
    val transitionId: String = "",
    val kind: String = "cut",
    val durationMs: Int = 0,
    val progress: Double = 0.0,
    val completedCount: Long = 0,
    val interruptedCount: Long = 0,
    val downgradedCount: Long = 0,
    val lastCompletedAt: Long = 0
)

internal data class AndroidSceneTransitionUpdateResult(
    val disposition: AndroidSceneTransitionDisposition,
    val telemetry: AndroidSceneTransitionTelemetry
)

internal data class AndroidSceneTransitionFrame(
    val usesFade: Boolean,
    val progress: Double,
    val completed: Boolean,
    val telemetry: AndroidSceneTransitionTelemetry
)

internal fun parseAndroidSceneTransitionOrNull(transitionJson: String): AndroidSceneTransitionRequest? =
    if (transitionJson.isEmpty()) null else parseAndroidSceneTransition(transitionJson)

internal fun parseAndroidSceneTransition(transitionJson: String): AndroidSceneTransitionRequest {
    require(transitionJson.isNotBlank()) { "Native scene transition JSON cannot be blank" }
    val root = JSONObject(transitionJson)
    require(root.requireInteger("schemaVersion", 1..1) == 1) {
        "Unsupported native scene transition schema version"
    }

    val transitionId = root.requireString("transitionId")
    require(transitionId.length <= 128 && TRANSITION_ID_PATTERN.matches(transitionId)) {
        "Native scene transition ID is invalid"
    }
    val requestedKind = when (val kind = root.requireString("kind")) {
        AndroidSceneTransitionKind.CUT.value -> AndroidSceneTransitionKind.CUT
        AndroidSceneTransitionKind.FADE.value -> AndroidSceneTransitionKind.FADE
        else -> throw IllegalArgumentException("Unsupported native scene transition kind: $kind")
    }
    val requestedDurationMs = root.requireInteger(
        "durationMs",
        0..ANDROID_SCENE_TRANSITION_MAX_DURATION_MS
    )
    val forceCutValue = root.get("forceCut")
    require(forceCutValue is Boolean) { "Native scene transition forceCut must be a boolean" }
    val outgoingRenderGraph = root.get("outgoingRenderGraph")
    require(outgoingRenderGraph is JSONArray) {
        "Native scene transition outgoingRenderGraph must be an array"
    }
    repeat(outgoingRenderGraph.length()) { index ->
        require(outgoingRenderGraph.get(index) is JSONObject) {
            "Native scene transition outgoingRenderGraph entries must be objects"
        }
    }

    val immediate = forceCutValue ||
        requestedKind == AndroidSceneTransitionKind.CUT ||
        requestedDurationMs == 0
    return AndroidSceneTransitionRequest(
        transitionId = transitionId,
        kind = if (immediate) AndroidSceneTransitionKind.CUT else AndroidSceneTransitionKind.FADE,
        durationMs = if (immediate) 0 else requestedDurationMs,
        forceCut = forceCutValue,
        outgoingRenderGraphJson = outgoingRenderGraph.toString()
    )
}

// The direct compositor owns this pin under its composition lock, separately from incoming refreshes.
internal class AndroidSceneFadePin<T> {
    private var outgoing: T? = null

    fun update(disposition: AndroidSceneTransitionDisposition, candidate: T?) {
        when (disposition) {
            AndroidSceneTransitionDisposition.FADE -> outgoing = candidate
            AndroidSceneTransitionDisposition.CUT,
            AndroidSceneTransitionDisposition.DOWNGRADED -> clear()
            AndroidSceneTransitionDisposition.IGNORED -> Unit
        }
    }

    fun frame(transition: AndroidSceneTransitionFrame): T? {
        val pinned = outgoing.takeIf { transition.usesFade }
        if (transition.completed || !transition.usesFade) clear()
        return pinned
    }

    fun clear() { outgoing = null }
}

internal class AndroidSceneTransitionState {
    private data class ActiveFade(
        val request: AndroidSceneTransitionRequest,
        var startedAtNanos: Long? = null
    )

    private var latestTransitionId: String? = null
    private var activeFade: ActiveFade? = null
    private var telemetry = AndroidSceneTransitionTelemetry()

    @Synchronized
    fun reset() {
        latestTransitionId = null
        activeFade = null
        telemetry = AndroidSceneTransitionTelemetry()
    }

    @Synchronized
    fun apply(
        request: AndroidSceneTransitionRequest,
        fadeSupported: Boolean,
        completedAtMillis: Long
    ): AndroidSceneTransitionUpdateResult {
        if (!isFreshTransitionId(request.transitionId)) {
            if (request.forceCut) {
                val interruptedCount = telemetry.interruptedCount + if (activeFade != null) 1 else 0
                activeFade = null
                telemetry = telemetry.copy(
                    status = "cut",
                    kind = AndroidSceneTransitionKind.CUT.value,
                    durationMs = 0,
                    progress = 1.0,
                    interruptedCount = interruptedCount,
                    lastCompletedAt = completedAtMillis.coerceAtLeast(0)
                )
                return AndroidSceneTransitionUpdateResult(
                    AndroidSceneTransitionDisposition.CUT,
                    telemetry
                )
            }
            return AndroidSceneTransitionUpdateResult(
                AndroidSceneTransitionDisposition.IGNORED,
                telemetry
            )
        }

        val interruptedCount = telemetry.interruptedCount + if (activeFade != null) 1 else 0
        latestTransitionId = request.transitionId
        activeFade = null
        val immediate = request.forceCut ||
            request.kind == AndroidSceneTransitionKind.CUT ||
            request.durationMs <= 0
        val disposition = when {
            immediate -> {
                telemetry = telemetry.copy(
                    status = "cut",
                    transitionId = request.transitionId,
                    kind = AndroidSceneTransitionKind.CUT.value,
                    durationMs = 0,
                    progress = 1.0,
                    completedCount = telemetry.completedCount + 1,
                    interruptedCount = interruptedCount,
                    lastCompletedAt = completedAtMillis.coerceAtLeast(0)
                )
                AndroidSceneTransitionDisposition.CUT
            }
            !fadeSupported -> {
                telemetry = telemetry.copy(
                    status = "downgraded",
                    transitionId = request.transitionId,
                    kind = AndroidSceneTransitionKind.FADE.value,
                    durationMs = request.durationMs,
                    progress = 1.0,
                    completedCount = telemetry.completedCount + 1,
                    interruptedCount = interruptedCount,
                    downgradedCount = telemetry.downgradedCount + 1,
                    lastCompletedAt = completedAtMillis.coerceAtLeast(0)
                )
                AndroidSceneTransitionDisposition.DOWNGRADED
            }
            else -> {
                activeFade = ActiveFade(request)
                telemetry = telemetry.copy(
                    status = "running",
                    transitionId = request.transitionId,
                    kind = AndroidSceneTransitionKind.FADE.value,
                    durationMs = request.durationMs,
                    progress = 0.0,
                    interruptedCount = interruptedCount
                )
                AndroidSceneTransitionDisposition.FADE
            }
        }
        return AndroidSceneTransitionUpdateResult(disposition, telemetry)
    }

    @Synchronized
    fun frame(nowNanos: Long, completedAtMillis: Long): AndroidSceneTransitionFrame {
        val fade = activeFade ?: return AndroidSceneTransitionFrame(
            usesFade = false,
            progress = telemetry.progress,
            completed = false,
            telemetry = telemetry
        )
        val startedAtNanos = fade.startedAtNanos ?: nowNanos.also { fade.startedAtNanos = it }
        val elapsedNanos = (nowNanos - startedAtNanos).coerceAtLeast(0L)
        val durationNanos = fade.request.durationMs.toLong() * NANOS_PER_MILLISECOND
        val progress = (elapsedNanos.toDouble() / durationNanos.toDouble()).coerceIn(0.0, 1.0)
        val completed = progress >= 1.0
        telemetry = if (completed) {
            activeFade = null
            telemetry.copy(
                status = "completed",
                progress = 1.0,
                completedCount = telemetry.completedCount + 1,
                lastCompletedAt = completedAtMillis.coerceAtLeast(0)
            )
        } else {
            telemetry.copy(status = "running", progress = progress)
        }
        return AndroidSceneTransitionFrame(
            usesFade = true,
            progress = progress,
            completed = completed,
            telemetry = telemetry
        )
    }

    @Synchronized
    fun snapshot(): AndroidSceneTransitionTelemetry = telemetry

    private fun isFreshTransitionId(candidate: String): Boolean {
        val latest = latestTransitionId ?: return true
        if (candidate == latest) return false
        val candidateOrder = transitionIdOrder(candidate)
        val latestOrder = transitionIdOrder(latest)
        return if (candidateOrder != null && latestOrder != null && candidateOrder.size == latestOrder.size) {
            compareTransitionIdOrder(candidateOrder, latestOrder) > 0
        } else {
            candidate > latest
        }
    }
}

private fun JSONObject.requireString(name: String): String {
    val value = get(name)
    require(value is String && value == value.trim() && value.isNotEmpty()) {
        "Native scene transition $name must be a non-empty string"
    }
    return value
}

private fun JSONObject.requireInteger(name: String, range: IntRange): Int {
    val value = get(name)
    require(value is Number) { "Native scene transition $name must be an integer" }
    val doubleValue = value.toDouble()
    require(doubleValue.isFinite() && doubleValue % 1.0 == 0.0) {
        "Native scene transition $name must be a finite integer"
    }
    require(doubleValue >= range.first && doubleValue <= range.last) {
        "Native scene transition $name is outside the supported range"
    }
    return doubleValue.toInt()
}

private fun transitionIdOrder(transitionId: String): List<Long>? {
    val suffix = transitionId.removePrefix(TRANSITION_ID_PREFIX)
    if (suffix == transitionId || suffix.isEmpty()) return null
    val components = suffix.split('-')
    if (components.any(String::isEmpty)) return null
    return components.map { component -> component.toLongOrNull(36) ?: return null }
}

private fun compareTransitionIdOrder(candidate: List<Long>, latest: List<Long>): Int {
    candidate.indices.forEach { index ->
        val comparison = candidate[index].compareTo(latest[index])
        if (comparison != 0) return comparison
    }
    return 0
}

private const val TRANSITION_ID_PREFIX = "native-transition-"
private val TRANSITION_ID_PATTERN = Regex("^native-transition-[A-Za-z0-9][A-Za-z0-9_-]{0,109}$")
private const val NANOS_PER_MILLISECOND = 1_000_000L
