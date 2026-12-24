package com.mobilelivecaster.streaming

import android.app.Application
import android.graphics.Bitmap
import android.graphics.Color
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import kotlin.math.abs

/** R3 S7 independent acceptance tests: Feature 3 Phase 2 Android (SPEC 7.5, CO2-AND-01..17). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = Application::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ChatOverlayPhase2AcceptanceTest {
    @Test
    fun `CO2-AND-01 parses the card payload`() {
        val model = parsed(cardPayload())

        assertEquals("card", model.stylePreset)
        assertEquals(300, model.entryDurationMs)
        assertEquals(4, model.maxMessages)
        assertEquals(34f, model.fontSize, 1e-4f)
        assertEquals(1, model.messages.size)
        assertEquals("m1", model.messages[0].id)
        assertEquals(10_000L, model.messages[0].arrivedAtMs)
        assertFalse(model.isLegacyEquivalent)
    }

    @Test
    fun `CO2-AND-02 unusable payloads fall back to the legacy path`() {
        val cases = linkedMapOf(
            "legacy keys only" to legacyPayload(),
            "schema version 1" to cardPayload().put("chatSchemaVersion", 1),
            "broken messagesJson" to cardPayload().put("messagesJson", "{oops"),
            "empty array" to cardPayload().put("messagesJson", "[]"),
            "no valid element" to cardPayload().put("messagesJson", "[1,null,\"x\"]"),
            "missing messagesJson" to cardPayload().apply { remove("messagesJson") }
        )

        for ((name, payload) in cases) {
            assertNull(name, ChatOverlayPayloadParser.parse(payload))
        }
    }

    @Test
    fun `CO2-AND-03 legacy equivalence depends on style and pinned highlight`() {
        val classic = cardPayload().put("stylePreset", "classic")
        assertTrue(parsed(classic).isLegacyEquivalent)

        val pinned = messages(message("m1"), message("m2", pinned = true))
        assertFalse(parsed(cardPayload().put("stylePreset", "classic").put("messagesJson", pinned)).isLegacyEquivalent)

        val unhighlighted = cardPayload()
            .put("stylePreset", "classic")
            .put("messagesJson", pinned)
            .put("highlightPinned", false)
        assertTrue(parsed(unhighlighted).isLegacyEquivalent)
    }

    @Test
    fun `CO2-AND-04 parser clamps and defaults hostile values`() {
        assertEquals(8, parsed(cardPayload().put("maxMessages", 99)).maxMessages)
        assertEquals(1, parsed(cardPayload().put("maxMessages", 0)).maxMessages)
        assertEquals(80, parsed(cardPayload().put("entryDurationMs", 5)).entryDurationMs)
        assertEquals(1200, parsed(cardPayload().put("entryDurationMs", 99_999)).entryDurationMs)
        assertEquals(120f, parsed(cardPayload().put("fontSize", 999)).fontSize, 1e-4f)
        assertEquals(10f, parsed(cardPayload().put("fontSize", 1)).fontSize, 1e-4f)
        assertEquals("classic", parsed(cardPayload().put("stylePreset", "x")).stylePreset)
        assertEquals("none", parsed(cardPayload().put("entryAnimation", "zoom")).entryAnimation)

        val oversized = message("m1")
            .put("author", "a".repeat(100))
            .put("body", "b".repeat(1000))
            .put("kind", "x")
            .put("arrivedAtMs", -5)
        val twelve = messages(oversized, *Array(11) { message("n$it") })
        for (maxMessages in listOf(4, 99)) {
            val model = parsed(cardPayload().put("messagesJson", twelve).put("maxMessages", maxMessages))
            assertTrue(model.messages.size <= model.maxMessages)
            val first = model.messages.first()
            assertTrue(first.author.codePointCount(0, first.author.length) <= 48)
            assertTrue(first.body.codePointCount(0, first.body.length) <= 240)
            assertEquals("normal", first.kind)
            assertEquals(0L, first.arrivedAtMs)
        }

        assertEquals(Color.parseColor("#38bdf8"), parsed(cardPayload().put("accentColor", "red")).accentColor)
        assertEquals(
            Color.parseColor("#2dd4bf"),
            parsed(cardPayload().put("stylePreset", "x").put("accentColor", "red")).accentColor
        )
    }

    @Test
    fun `CO2-AND-05 entry animation matches the shared vectors`() {
        data class Vector(
            val animation: String,
            val elapsedMs: Long,
            val progress: Double,
            val opacity: Double,
            val translateY: Double,
            val scale: Double
        )
        val vectors = mutableListOf(
            Vector("fade", 0, 0.0, 0.0, 0.0, 1.0),
            Vector("fade", 150, 0.5, 0.875, 0.0, 1.0),
            Vector("slide-up", 0, 0.0, 0.0, 1.0, 1.0),
            Vector("slide-up", 75, 0.25, 0.578125, 0.421875, 1.0),
            Vector("slide-up", 150, 0.5, 0.875, 0.125, 1.0),
            Vector("pop", 0, 0.0, 0.0, 0.0, 0.8),
            Vector("pop", 75, 0.25, 0.578125, 0.0, 0.9634819375),
            Vector("pop", 150, 0.5, 0.875, 0.0, 1.0175395)
        )
        for (animation in listOf("fade", "slide-up", "pop")) {
            vectors += Vector(animation, 300, 1.0, 1.0, 0.0, 1.0)
            vectors += Vector(animation, 301, 1.0, 1.0, 0.0, 1.0)
        }

        for (vector in vectors) {
            val state = ChatOverlayEntryAnimation.evaluate(vector.animation, vector.elapsedMs, 300)
            val label = "${vector.animation}@${vector.elapsedMs}"
            assertEquals("$label progress", vector.progress, state.progress, TOLERANCE)
            assertEquals("$label opacity", vector.opacity, state.opacity, TOLERANCE)
            assertEquals("$label translateY", vector.translateY, state.translateY, TOLERANCE)
            assertEquals("$label scale", vector.scale, state.scale, TOLERANCE)
        }

        val steady = listOf(
            Triple("none", 50L, 300),
            Triple("zoom", 50L, 300),
            Triple("fade", -1L, 300),
            Triple("fade", 50L, 0),
            Triple("fade", 50L, -10)
        )
        for ((animation, elapsedMs, durationMs) in steady) {
            val state = ChatOverlayEntryAnimation.evaluate(animation, elapsedMs, durationMs)
            val label = "$animation@$elapsedMs/$durationMs"
            assertEquals("$label progress", 1.0, state.progress, TOLERANCE)
            assertEquals("$label opacity", 1.0, state.opacity, TOLERANCE)
            assertEquals("$label translateY", 0.0, state.translateY, TOLERANCE)
            assertEquals("$label scale", 1.0, state.scale, TOLERANCE)
        }
    }

    @Test
    fun `CO2-AND-06 arrival tracker matches the shared vectors`() {
        val first = ChatOverlayArrivalTracker.observe(
            emptyMap(),
            listOf(
                tracked("a", false, 9_000),
                tracked("b", false, 1_000),
                tracked("", false, 9_900),
                tracked("c", true, 9_500),
                tracked("d", false, 10_500),
                tracked("e", false, 0)
            ),
            10_000
        )
        assertEquals(mapOf("a" to 10_000L, "b" to 0L, "c#pin" to 10_000L, "d" to 0L, "e" to 0L), first)

        val second = ChatOverlayArrivalTracker.observe(
            first,
            listOf(tracked("a", false, 9_000), tracked("f", false, 10_400)),
            10_500
        )
        assertEquals(mapOf("a" to 10_000L, "f" to 10_500L), second)

        assertEquals(3000L, ChatOverlayArrivalTracker.GRACE_MS)
        assertEquals(
            mapOf("g" to 10_000L, "h" to 0L),
            ChatOverlayArrivalTracker.observe(
                emptyMap(),
                listOf(tracked("g", false, 7_000), tracked("h", false, 6_999)),
                10_000
            )
        )

        assertEquals("", ChatOverlayArrivalTracker.trackingKey(tracked("", true, 0)))
        assertEquals("x#pin", ChatOverlayArrivalTracker.trackingKey(tracked("x", true, 0)))
        assertEquals("x", ChatOverlayArrivalTracker.trackingKey(tracked("x", false, 0)))
    }

    @Test
    fun `CO2-AND-07 row layout matches the shared vectors`() {
        fun rows(fontSize: Double, preset: String, requested: Int) =
            ChatOverlayLayout.rows(960, 360, 16, fontSize, preset, requested)
        fun expected(height: Int, vararg tops: Int) =
            tops.map { ChatOverlayRowLayout(top = it, left = 16, width = 928, height = height) }

        assertEquals(expected(51, 125, 181, 237, 293), rows(34.0, "card", 4))
        assertEquals(expected(96, 32, 140, 248), rows(60.0, "bubble", 8))
        assertEquals(expected(146, 52, 198), rows(120.0, "classic", 2))
        assertEquals(expected(192, 152), rows(120.0, "bubble", 3))
        assertTrue(rows(34.0, "card", 0).isEmpty())
        assertEquals(rows(120.0, "classic", 2), rows(120.0, "x", 2))
    }

    @Test
    fun `CO2-AND-08 animation plan yields bounded stage boundaries`() {
        fun boundaries(
            durationMs: Int,
            nowMs: Long,
            animation: String = "pop",
            arrivedAtMs: Long = 10_000
        ): List<Long> {
            val payload = cardPayload()
                .put("entryAnimation", animation)
                .put("entryDurationMs", durationMs)
                .put("messagesJson", messages(message("m1", arrivedAtMs = arrivedAtMs)))
            val result = ChatOverlayAnimationPlan.stageBoundaries(parsed(payload), emptyMap(), nowMs)
            assertTrue("at most 4 stages: $result", result.size <= 4)
            assertTrue("strictly increasing: $result", result.zipWithNext().all { (a, b) -> a < b })
            return result
        }

        assertEquals(4, ChatOverlayAnimationPlan.MAX_STAGES)
        assertEquals(listOf(10_070L, 10_140L, 10_210L, 10_280L), boundaries(280, 10_000))
        assertEquals(listOf(10_050L, 10_100L), boundaries(100, 10_000))
        assertEquals(listOf(10_280L), boundaries(280, 10_240))
        assertEquals(emptyList<Long>(), boundaries(280, 10_280))
        assertEquals(emptyList<Long>(), boundaries(280, 10_000, animation = "none"))
        assertEquals(emptyList<Long>(), boundaries(280, 100, arrivedAtMs = 0))
        assertEquals(4, boundaries(1200, 10_000).size)
    }

    @Test
    fun `CO2-AND-09 classic rich payload renders identically to the legacy path`() {
        val legacy = rendered(legacyPayload(), 0)
        val classic = rendered(cardPayload().put("stylePreset", "classic"), 0)

        for (bitmap in listOf(legacy, classic)) {
            assertEquals(960, bitmap.width)
            assertEquals(360, bitmap.height)
            assertEquals(Bitmap.Config.ARGB_8888, bitmap.config)
        }
        assertArrayEquals(pixels(legacy), pixels(classic))
        assertTrue(pixels(legacy).any { Color.alpha(it) == 255 })
    }

    @Test
    fun `CO2-AND-10 card preset draws accent bar and row background`() {
        val bitmap = rendered(cardPayload(), 20_000)

        assertEquals(960, bitmap.width)
        assertEquals(360, bitmap.height)
        assertPixel(bitmap, 18, 318, "#38bdf8", 255)
        assertPixel(bitmap, 900, 296, "#0f172a", 184)
        assertAlpha(bitmap, 480, 100, 0)
    }

    @Test
    fun `CO2-AND-11 fade entry follows the clock and tracked start`() {
        val payload = cardPayload().put("entryAnimation", "fade")

        assertAlpha(rendered(payload, 10_000), 900, 296, 0)
        assertAlpha(rendered(payload, 10_150), 900, 296, 161)
        assertAlpha(rendered(payload, 10_300), 900, 296, 184)

        val tracked = requireNotNull(
            ChatOverlayBitmapRenderer.render(payload, 10_200, mapOf("m1" to 10_200L))
        )
        assertAlpha(tracked, 900, 296, 0)
    }

    @Test
    fun `CO2-AND-12 highlight row uses the role color`() {
        val highlight = message("m2")
            .put("kind", "highlight")
            .put("badgeLabel", "ハイライト")
            .put("amountLabel", "¥500")
        val bitmap = rendered(
            cardPayload().put("showBadges", true).put("messagesJson", messages(message("m1"), highlight)),
            20_000
        )

        assertPixel(bitmap, 18, 318, "#f59e0b", 255)
        assertRgb(bitmap, 18, 262, "#38bdf8")
        val tinted = bitmap.getPixel(900, 296)
        val plain = bitmap.getPixel(900, 240)
        assertTrue(
            "highlight row must be tinted",
            abs(Color.red(tinted) - Color.red(plain)) > 8 ||
                abs(Color.green(tinted) - Color.green(plain)) > 8 ||
                abs(Color.blue(tinted) - Color.blue(plain)) > 8
        )
    }

    @Test
    fun `CO2-AND-13 classic pinned row has a tint without an accent bar`() {
        val bitmap = rendered(
            cardPayload()
                .put("stylePreset", "classic")
                .put("messagesJson", messages(message("m1", pinned = true))),
            20_000
        )

        assertPixel(bitmap, 900, 306, "#2dd4bf", 56)
        assertTrue(Color.alpha(bitmap.getPixel(18, 323)) < 200)
    }

    @Test
    fun `CO2-AND-14 blank content renders nothing`() {
        assertNull(ChatOverlayBitmapRenderer.render(legacyPayload().put("text", "   "), 0))
        assertNull(ChatOverlayBitmapRenderer.render(cardPayload().put("messagesJson", "[]").put("text", ""), 0))
    }

    @Test
    fun `CO2-AND-15 allocation failure returns null`() {
        for (payload in listOf(cardPayload(), legacyPayload())) {
            assertNull(
                ChatOverlayBitmapRenderer.render(payload, 0, allocate = { _, _ -> throw OutOfMemoryError() })
            )
        }
    }

    @Test
    fun `CO2-AND-16 hostile input never throws`() {
        val huge = "a".repeat(100_000)
        val oversized = message("m1")
        for (key in listOf("author", "body", "amountLabel", "badgeLabel", "platformLabel", "pinnedLabel")) {
            oversized.put(key, huge)
        }
        val many = JSONArray().put(oversized)
        repeat(9_999) { many.put(message("n$it")) }
        val payload = cardPayload()
            .put("text", "$huge\n".repeat(3))
            .put("messagesJson", many.toString())
            .put("maxMessages", 1_000_000)
            .put("fontSize", 1e9)
            .put("backgroundOpacity", -5)
            .put("color", "not-a-color")
            .put("backgroundColor", "not-a-color")

        val legacy = JSONObject(payload.toString()).apply { remove("chatSchemaVersion") }
        for (candidate in listOf(payload, legacy)) {
            val bitmap = ChatOverlayBitmapRenderer.render(candidate, 20_000)
            if (bitmap != null) {
                assertEquals(960, bitmap.width)
                assertEquals(360, bitmap.height)
            }
        }
        ChatOverlayPayloadParser.parse(payload)?.let { assertTrue(it.messages.size <= 8) }
    }

    @Test
    fun `CO2-AND-17 compositor and module are wired to the renderer`() {
        assertEquals(960, ChatOverlayBitmapRenderer.WIDTH)
        assertEquals(360, ChatOverlayBitmapRenderer.HEIGHT)
        assertEquals(16, ChatOverlayBitmapRenderer.PADDING)

        val compositor = source("AndroidSceneCompositor.kt")
        for (fragment in listOf(
            "ChatOverlayBitmapRenderer.render(",
            "ChatOverlayAnimationPlan.stageBoundaries(",
            "ChatOverlayArrivalTracker.observe(",
            "\"chat\" -> createChatFilter(node)",
            "\"chat\" -> createChatBitmap(node)"
        )) {
            assertTrue("compositor must contain $fragment", compositor.contains(fragment))
        }
        assertTrue(source("LiveCasterNativeModule.kt").contains("\"chatOverlayRichEnabled\" to true"))
        val renderer = source("ChatOverlayRenderer.kt")
        for (fragment in listOf("908f", "26f", "1.22f")) {
            assertTrue("renderer must keep legacy constant $fragment", renderer.contains(fragment))
        }
    }

    private fun source(name: String): String {
        val root = listOf("src/main/java", "app/src/main/java", "android/app/src/main/java")
            .map(::File)
            .first { it.isDirectory }
        val file = root.walkTopDown().firstOrNull { it.isFile && it.name == name }
        return requireNotNull(file) { "missing source $name" }.readText()
    }

    private fun message(
        id: String,
        pinned: Boolean = false,
        arrivedAtMs: Long = 10_000
    ): JSONObject = JSONObject()
        .put("author", "a")
        .put("body", "hi")
        .put("source", "manual")
        .put("pinned", pinned)
        .put("id", id)
        .put("kind", "normal")
        .put("arrivedAtMs", arrivedAtMs)
        .put("amountLabel", "")
        .put("badgeLabel", "")
        .put("platformLabel", "")
        .put("pinnedLabel", "")

    private fun messages(vararg values: JSONObject): String =
        JSONArray().apply { values.forEach { put(it) } }.toString()

    private fun legacyPayload(): JSONObject = JSONObject()
        .put("text", "a: hi")
        .put("fontSize", 34)
        .put("color", "#f8fafc")
        .put("maxMessages", 4)

    /** SPEC 7.5 P_CARD. */
    private fun cardPayload(): JSONObject = legacyPayload()
        .put("messagesJson", messages(message("m1")))
        .put("showAuthor", true)
        .put("backgroundColor", "#000000")
        .put("backgroundOpacity", 0)
        .put("chatSchemaVersion", 2)
        .put("stylePreset", "card")
        .put("showPlatformBadge", false)
        .put("showBadges", false)
        .put("highlightPinned", true)
        .put("entryAnimation", "none")
        .put("entryDurationMs", 300)
        .put("accentColor", "#38bdf8")

    private fun parsed(payload: JSONObject): ChatOverlayModel =
        requireNotNull(ChatOverlayPayloadParser.parse(payload))

    private fun rendered(payload: JSONObject, nowMs: Long): Bitmap =
        requireNotNull(ChatOverlayBitmapRenderer.render(payload, nowMs))

    private fun tracked(id: String, pinned: Boolean, arrivedAtMs: Long) = ChatOverlayMessage(
        id = id,
        author = "a",
        body = "b",
        source = "manual",
        pinned = pinned,
        kind = "normal",
        arrivedAtMs = arrivedAtMs,
        amountLabel = "",
        badgeLabel = "",
        platformLabel = "",
        pinnedLabel = ""
    )

    private fun pixels(bitmap: Bitmap): IntArray = IntArray(bitmap.width * bitmap.height).also {
        bitmap.getPixels(it, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
    }

    private fun assertAlpha(bitmap: Bitmap, x: Int, y: Int, alpha: Int) {
        val actual = Color.alpha(bitmap.getPixel(x, y))
        assertTrue("alpha at ($x,$y): expected $alpha, got $actual", abs(actual - alpha) <= 4)
    }

    private fun assertRgb(bitmap: Bitmap, x: Int, y: Int, hex: String) {
        val expected = Color.parseColor(hex)
        val actual = bitmap.getPixel(x, y)
        assertTrue(
            "rgb at ($x,$y): expected $hex, got #${Integer.toHexString(actual)}",
            abs(Color.red(actual) - Color.red(expected)) <= 8 &&
                abs(Color.green(actual) - Color.green(expected)) <= 8 &&
                abs(Color.blue(actual) - Color.blue(expected)) <= 8
        )
    }

    private fun assertPixel(bitmap: Bitmap, x: Int, y: Int, hex: String, alpha: Int) {
        assertAlpha(bitmap, x, y, alpha)
        assertRgb(bitmap, x, y, hex)
    }

    private companion object {
        const val TOLERANCE = 1e-4
    }
}
