package com.mobilelivecaster.streaming

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.util.JsonReader
import android.util.JsonToken
import org.json.JSONObject
import java.io.StringReader
import kotlin.math.roundToInt
import kotlin.math.roundToLong

internal data class ChatOverlayMessage(
    val id: String, val author: String, val body: String, val source: String, val pinned: Boolean,
    val kind: String, val arrivedAtMs: Long, val amountLabel: String, val badgeLabel: String,
    val platformLabel: String, val pinnedLabel: String)
internal data class ChatOverlayModel(
    val stylePreset: String, val showPlatformBadge: Boolean, val showBadges: Boolean,
    val highlightPinned: Boolean, val entryAnimation: String, val entryDurationMs: Int,
    val accentColor: Int, val showAuthor: Boolean, val maxMessages: Int, val fontSize: Float,
    val textColor: Int, val backgroundColor: Int, val backgroundOpacity: Float,
    val messages: List<ChatOverlayMessage>) {
    val isLegacyEquivalent: Boolean
        get() = stylePreset == "classic" && !showPlatformBadge && !showBadges &&
            entryAnimation == "none" && !(highlightPinned && messages.any { it.pinned })
}
internal data class ChatOverlayEntryState(val progress: Double, val opacity: Double, val translateY: Double, val scale: Double)
internal data class ChatOverlayRowLayout(val top: Int, val left: Int, val width: Int, val height: Int)

private data class ChatPreset(
    val accent: String, val background: String, val opacity: Double,
    val height: Double, val gap: Double, val radius: Double, val bar: Boolean
)

private val presets = mapOf(
    "classic" to ChatPreset("#2dd4bf", "#000000", 0.0, 1.22, 0.0, 0.18, false),
    "card" to ChatPreset("#38bdf8", "#0f172a", 0.72, 1.5, 0.16, 0.28, true),
    "bubble" to ChatPreset("#a78bfa", "#1e293b", 0.86, 1.6, 0.2, 0.8, false),
    "neon" to ChatPreset("#22d3ee", "#0b1020", 0.55, 1.5, 0.16, 0.2, true)
)
private val roles = mapOf("highlight" to "#f59e0b", "membership" to "#22c55e", "moderator" to "#3b82f6")

private fun JSONObject.number(key: String, fallback: Double) =
    (opt(key) as? Number)?.toDouble()?.takeIf { it.isFinite() } ?: fallback

internal object ChatOverlayPayloadParser {
    private val limits = mapOf("author" to 48, "body" to 240, "source" to 24, "id" to 64,
        "badgeLabel" to 16, "platformLabel" to 16, "amountLabel" to 16, "pinnedLabel" to 16)

    // Stream the array so discarded rows never build an object graph.
    private fun JsonReader.message(): ChatOverlayMessage? {
        val fields = mutableMapOf<String, String>()
        var pinned = false
        var invalidPin = false
        var invalidTime = false
        var arrived = 0L
        var kind = "normal"
        beginObject()
        while (hasNext()) {
            val key = nextName()
            when (key) {
                "pinned" -> {
                    invalidPin = peek() != JsonToken.BOOLEAN
                    if (invalidPin) skipValue() else pinned = nextBoolean()
                }
                "arrivedAtMs" -> {
                    invalidTime = peek() != JsonToken.NUMBER
                    if (invalidTime) skipValue() else {
                        arrived = nextString().toDoubleOrNull()?.takeIf { it.isFinite() && it > 0 }?.toLong() ?: 0
                    }
                }
                "kind" -> {
                    if (peek() == JsonToken.STRING) {
                        kind = nextString().takeIf { it in roles } ?: "normal"
                    } else {
                        skipValue()
                        kind = "normal"
                    }
                }
                in limits -> if (peek() == JsonToken.STRING) {
                    val value = nextString()
                    val limit = limits.getValue(key)
                    val count = minOf(limit, value.codePointCount(0, value.length))
                    fields[key] = value.substring(0, value.offsetByCodePoints(0, count))
                } else {
                    fields.remove(key)
                    skipValue()
                }
                else -> skipValue()
            }
        }
        endObject()
        if (invalidPin && invalidTime) {
            fields.remove("id")
            fields.remove("amountLabel")
        }
        return ChatOverlayMessage(fields["id"].orEmpty(), fields["author"] ?: return null,
            fields["body"] ?: return null, fields["source"].orEmpty(), pinned && !invalidPin, kind, if (invalidTime) 0 else arrived,
            fields["amountLabel"].orEmpty(), fields["badgeLabel"].orEmpty(),
            fields["platformLabel"].orEmpty(), fields["pinnedLabel"].orEmpty())
    }

    fun parse(payload: JSONObject): ChatOverlayModel? = runCatching {
        if (payload.number("chatSchemaVersion", 1.0) != 2.0) return null
        val raw = payload.opt("messagesJson") as? String ?: return null
        if (raw.length > 1_048_576) return null
        val max = payload.number("maxMessages", 4.0).coerceIn(1.0, 8.0).roundToInt()
        val messages = mutableListOf<ChatOverlayMessage>()
        JsonReader(StringReader(raw)).use { reader ->
            reader.beginArray()
            while (reader.hasNext()) {
                if (messages.size < max && reader.peek() == JsonToken.BEGIN_OBJECT) {
                    reader.message()?.let(messages::add)
                } else reader.skipValue()
            }
            reader.endArray()
            if (reader.peek() != JsonToken.END_DOCUMENT || messages.isEmpty()) return null
        }
        val preset = (payload.opt("stylePreset") as? String)?.takeIf { it in presets } ?: "classic"
        val accent = (payload.opt("accentColor") as? String)?.takeIf { it.matches(Regex("#[0-9a-fA-F]{6}")) }
        val animation = (payload.opt("entryAnimation") as? String)?.takeIf { it in listOf("fade", "slide-up", "pop") }
        ChatOverlayModel(preset, payload.opt("showPlatformBadge") as? Boolean ?: false,
            payload.opt("showBadges") as? Boolean ?: false, payload.opt("highlightPinned") as? Boolean ?: true,
            animation ?: "none", payload.number("entryDurationMs", 280.0).coerceIn(80.0, 1200.0).roundToInt(),
            Color.parseColor(accent ?: presets.getValue(preset).accent), payload.opt("showAuthor") as? Boolean ?: true,
            max, payload.number("fontSize", 34.0).coerceIn(10.0, 120.0).toFloat(),
            AndroidSceneCompositor.parseColor(payload.optString("color"), Color.WHITE),
            AndroidSceneCompositor.parseColor(payload.optString("backgroundColor"), Color.BLACK),
            payload.number("backgroundOpacity", 0.0).coerceIn(0.0, 1.0).toFloat(), messages)
    }.getOrNull()
}

internal object ChatOverlayEntryAnimation {
    private val steady = ChatOverlayEntryState(1.0, 1.0, 0.0, 1.0)

    fun evaluate(animation: String, elapsedMs: Long, durationMs: Int): ChatOverlayEntryState {
        if (elapsedMs < 0 || elapsedMs >= durationMs) return steady
        val p = elapsedMs.toDouble() / durationMs
        val q = p - 1
        val e = 1 + q * q * q
        return when (animation) {
            "fade" -> ChatOverlayEntryState(p, e, 0.0, 1.0)
            "slide-up" -> ChatOverlayEntryState(p, e, 1 - e, 1.0)
            "pop" -> ChatOverlayEntryState(p, e, 0.0, 0.8 + 0.2 * (1 + 2.70158 * q * q * q + 1.70158 * q * q))
            else -> steady
        }
    }
}

internal object ChatOverlayArrivalTracker {
    const val GRACE_MS = 3000L
    fun trackingKey(message: ChatOverlayMessage) =
        if (message.id.isNotEmpty() && message.pinned) "${message.id}#pin" else message.id

    fun observe(previous: Map<String, Long>, messages: List<ChatOverlayMessage>, nowMs: Long) = buildMap {
        for (message in messages) {
            val key = trackingKey(message)
            if (key.isEmpty()) continue
            val time = message.arrivedAtMs
            put(key, previous[key] ?: if (time > 0 && nowMs - time in 0..GRACE_MS) nowMs else 0L)
        }
    }
}

private fun ChatOverlayMessage.start(starts: Map<String, Long>) =
    if (id.isEmpty()) arrivedAtMs else starts[ChatOverlayArrivalTracker.trackingKey(this)] ?: arrivedAtMs

internal object ChatOverlayLayout {
    fun rows(boxWidth: Int, boxHeight: Int, padding: Int, fontSize: Double, stylePreset: String,
             requestedRows: Int): List<ChatOverlayRowLayout> {
        if (requestedRows <= 0) return emptyList()
        val preset = presets[stylePreset] ?: presets.getValue("classic")
        val height = (fontSize * preset.height).roundToInt()
        val gap = (fontSize * preset.gap).roundToInt()
        val n = minOf(requestedRows, maxOf(1, (boxHeight - 2 * padding + gap) / (height + gap)))
        return List(n) { i ->
            ChatOverlayRowLayout(boxHeight - padding + gap - (n - i) * (height + gap),
                padding, boxWidth - 2 * padding, height)
        }
    }
}

internal object ChatOverlayAnimationPlan {
    const val MAX_STAGES = 4
    fun stageBoundaries(model: ChatOverlayModel, startAtMsByKey: Map<String, Long>, nowMs: Long): List<Long> {
        if (model.entryAnimation == "none") return emptyList()
        val remaining = model.messages.maxOfOrNull {
            val start = it.start(startAtMsByKey)
            val elapsed = nowMs - start
            if (start > 0 && elapsed in 0L until model.entryDurationMs.toLong()) model.entryDurationMs - elapsed else 0L
        } ?: 0L
        val count = minOf(MAX_STAGES, ((remaining + 59) / 60).toInt())
        return List(count) { nowMs + (remaining.toDouble() * (it + 1) / count).roundToLong() }
    }
}
internal object ChatOverlayBitmapRenderer {
    const val WIDTH = 960
    const val HEIGHT = 360
    const val PADDING = 16

    fun render(payload: JSONObject, nowMs: Long, startAtMsByKey: Map<String, Long> = emptyMap(),
               allocate: (Int, Int) -> Bitmap = { w, h -> Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888) }): Bitmap? =
        render(payload, ChatOverlayPayloadParser.parse(payload), nowMs, startAtMsByKey, allocate)

    fun render(payload: JSONObject, model: ChatOverlayModel?, nowMs: Long, starts: Map<String, Long>,
               allocate: (Int, Int) -> Bitmap = { w, h -> Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888) }): Bitmap? {
        var owned: Bitmap? = null
        return try {
            val rich = model?.takeUnless { it.isLegacyEquivalent }
            val text = (payload.opt("text") as? String).orEmpty()
            if (rich == null && text.isBlank()) return null
            val bitmap = allocate(WIDTH, HEIGHT)
            owned = bitmap
            val canvas = Canvas(bitmap)
            val paint = Paint(Paint.ANTI_ALIAS_FLAG)
            val opacity = rich?.backgroundOpacity ?: payload.optDouble("backgroundOpacity", 0.0).toFloat().coerceIn(0f, 1f)
            if (opacity > 0f) {
                paint.color = rich?.backgroundColor ?: AndroidSceneCompositor.parseColor(payload.optString("backgroundColor"), Color.BLACK)
                paint.alpha = (opacity * 255).roundToInt()
                canvas.drawRoundRect(RectF(0f, 0f, 960f, 360f), 28f, 28f, paint)
            }
            if (rich == null) {
                paint.color = AndroidSceneCompositor.parseColor(payload.optString("color"), Color.WHITE)
                paint.textSize = payload.optDouble("fontSize", 34.0).toFloat().coerceIn(10f, 120f)
                paint.isFakeBoldText = true
                paint.setShadowLayer(8f, 0f, 4f, Color.argb(220, 0, 0, 0))
                val maxMessages = payload.optInt("maxMessages", 4).coerceIn(1, 8)
                val lines = text.splitToSequence('\n').map { it.trim() }.filter { it.isNotEmpty() }.take(maxMessages).toList()
                val lineHeight = paint.textSize * 1.22f
                var baseline = 360f - 22f - lineHeight * (lines.size - 1)
                lines.forEach { line ->
                    canvas.drawText(AndroidSceneCompositor.ellipsize(line.take(1024), paint, 908f), 26f, baseline, paint)
                    baseline += lineHeight
                }
            } else {
                val rows = ChatOverlayLayout.rows(WIDTH, HEIGHT, PADDING, rich.fontSize.toDouble(),
                    rich.stylePreset, rich.messages.size)
                rows.forEachIndexed { index, row ->
                    val message = rich.messages[index]
                    val start = message.start(starts)
                    val state = ChatOverlayEntryAnimation.evaluate(rich.entryAnimation,
                        if (start > 0) nowMs - start else -1L, rich.entryDurationMs)
                    if (state.opacity > 0) drawRow(canvas, rich, message, row, state)
                }
            }
            bitmap
        } catch (_: Throwable) {
            owned?.recycle()
            null
        }
    }

    private fun drawRow(canvas: Canvas, model: ChatOverlayModel, message: ChatOverlayMessage,
                        row: ChatOverlayRowLayout, state: ChatOverlayEntryState) {
        val preset = presets.getValue(model.stylePreset)
        val font = model.fontSize
        val role = roles[message.kind] ?: if (message.pinned && model.highlightPinned) "#2dd4bf" else null
        val accent = role?.let(Color::parseColor) ?: model.accentColor
        val bar = preset.bar || message.kind in roles
        val width = maxOf(4, (font * 0.14).roundToInt())
        val radius = minOf(row.height / 2f, (font * preset.radius).roundToInt().toFloat())
        val bounds = RectF(0f, 0f, row.width.toFloat(), row.height.toFloat())
        canvas.save()
        canvas.translate(row.left.toFloat(), row.top + (state.translateY * row.height).toFloat())
        canvas.scale(state.scale.toFloat(), state.scale.toFloat(), bounds.centerX(), bounds.centerY())
        if (state.opacity < 1) canvas.saveLayerAlpha(null, (state.opacity * 255).roundToInt())
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        if (preset.opacity > 0) {
            paint.color = Color.parseColor(preset.background)
            paint.alpha = (preset.opacity * 255).roundToInt()
            canvas.drawRoundRect(bounds, radius, radius, paint)
        }
        if (role != null) {
            paint.color = accent
            paint.alpha = (0.22 * 255).roundToInt()
            canvas.drawRoundRect(bounds, radius, radius, paint)
        }
        if (bar) {
            paint.color = accent
            canvas.drawRect(0f, 0f, width.toFloat(), bounds.bottom, paint)
        }
        var x = if (bar) width + (font * 0.3).roundToInt().toFloat() else 10f
        var end = bounds.right - 10
        paint.isFakeBoldText = true
        paint.textSize = font * 0.62f
        val pad = font * 0.16f
        fun chip(label: String, trailing: Boolean = false) {
            if (label.isEmpty() || end - x <= 2 * pad) return
            val size = minOf(paint.measureText(label) + 2 * pad, end - x)
            val left = if (trailing) end - size else x
            paint.color = accent
            val inset = (row.height - font) / 2
            canvas.drawRoundRect(left, inset, left + size, row.height - inset, pad, pad, paint)
            paint.color = Color.BLACK
            canvas.drawText(AndroidSceneCompositor.ellipsize(label, paint, size - 2 * pad),
                left + pad, bounds.centerY() - (paint.ascent() + paint.descent()) / 2, paint)
            if (trailing) end = left - pad else x += size + pad
        }
        chip(message.amountLabel, true)
        chip(message.platformLabel)
        chip(message.pinnedLabel)
        chip(message.badgeLabel)
        if (x < end) {
            paint.textSize = font
            paint.color = model.textColor
            paint.setShadowLayer(8f, 0f, 4f, Color.argb(220, 0, 0, 0))
            val body = if (model.showAuthor) "${message.author}: ${message.body}" else message.body
            canvas.drawText(AndroidSceneCompositor.ellipsize(body, paint, end - x), x,
                bounds.centerY() - (paint.ascent() + paint.descent()) / 2, paint)
        }
        if (state.opacity < 1) canvas.restore()
        canvas.restore()
    }
}
