package com.mobilelivecaster.streaming

import android.opengl.GLES30 as GL
import java.nio.Buffer
import java.nio.ByteBuffer
import java.nio.ShortBuffer
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidLayeredRigGlesRendererTest {
    @Test
    fun convertsStraightArgbToPremultipliedRgbaAndBuildsStaticGeometry() {
        val model = packageData().load()
        assertEquals(768, model.width)
        assertEquals(768, model.height)
        assertEquals(RigPoint(384f, 240f), model.anchors.face)
        assertEquals(LAYERED_RIG_LAYER_IDS.reversed(), model.drawOrder)
        assertEquals(model.drawOrder, model.layers.map { it.id })
        val layer = model.layers.first()
        assertArrayEquals(
            floatArrayOf(96f, 160f, 0f, 0f, 98f, 160f, 1f, 0f, 96f, 162f, 0f, 1f, 97f, 160.5f, 0.5f, 0.25f),
            layer.vertices, 0f,
        )
        assertArrayEquals(shortArrayOf(0, 1, 3, 1, 2, 3, 2, 0, 3), layer.indices)
        assertEquals(
            listOf(0, 0, 0, 0, 100, 50, 25, 128, 12, 34, 56, 255, 0, 0, 0, 0),
            layer.rgba.map { it.toInt() and 255 },
        )
    }

    @Test
    fun rejectsContractViolationsBeforeDecodeAndChecksDecodedSize() {
        val pkg = packageData()
        fun rejected(code: String, raw: String, textures: Map<String, ByteArray> = pkg.textures) {
            val error = assertThrows(LayeredRigLoadException::class.java) {
                AndroidLayeredRigModel.load(raw.toByteArray(), textures) { error("Unexpected decode") }
            }
            assertEquals(code, error.code)
        }
        rejected("E_SCHEMA_VERSION", pkg.json.replace("\"schemaVersion\":1", "\"schemaVersion\":2"))
        rejected("E_JSON_DUPLICATE_KEY", pkg.json.replace("\"width\":768", "\"width\":768,\"width\":768"))
        rejected("E_DRAW_ORDER", pkg.json.replaceFirst("\"front-hair\",\"eyelash-R\"", "\"eyelash-R\",\"eyelash-R\""))
        rejected("E_TRIANGLE_INDEX", pkg.json.replaceFirst("[0,1,3,", "[0,1,65535,"))
        rejected("E_FS_MISSING_TEXTURE", pkg.json, pkg.textures - "mouth.png")
        rejected("E_PNG_IHDR_MISMATCH", pkg.json, pkg.textures + ("mouth.png" to pngHeader(3, 2)))

        val bytes = pkg.json.toByteArray()
        assertEquals("E_PNG_DECODE", assertThrows(LayeredRigLoadException::class.java) {
            AndroidLayeredRigModel.load(bytes, pkg.textures) { null }
        }.code)
        assertEquals("E_PNG_DECODE_SIZE", assertThrows(LayeredRigLoadException::class.java) {
            AndroidLayeredRigModel.load(bytes, pkg.textures) { DecodedRigPng(1, 2, IntArray(2)) }
        }.code)
    }

    @Test
    fun clampsPoseAndSanitizesEveryNonFiniteInput() {
        val clamped = AndroidLayeredRigPose(-2f, 2f, 2f, -2f, 2f, 2f, -2f)
        assertEquals(listOf(-1f, 1f, 1f, 0f, 1f, 1f, 0f), clamped.components())
        for (unsafe in listOf(Float.NaN, Float.POSITIVE_INFINITY, Float.NEGATIVE_INFINITY)) {
            assertEquals(List(7) { 0f }, AndroidLayeredRigPose(unsafe, unsafe, unsafe, unsafe, unsafe, unsafe, unsafe).components())
        }
        assertEquals(0f, AndroidLayeredRigPose(breath = 1f).breathingOffset(Double.POSITIVE_INFINITY), 0f)
        assertEquals(1.5f, AndroidLayeredRigPose(breath = 5f).breathingOffset(1.2), 0.0001f)
    }

    @Test
    fun matchesPrototypeReferenceCoordinatesForHeadMotionAndBreathing() {
        val model = packageData().load()
        val motion = model.layers.first { it.id == "face" }.motion
        val point = RigPoint(430f, 280f)
        val expected = mapOf(
            "neutral" to RigPoint(430f, 280f),
            "yaw-positive" to RigPoint(432.57994f, 280.37154f),
            "yaw-negative" to RigPoint(427.42006f, 279.62846f),
            "pitch-positive" to RigPoint(430f, 282.17634f),
            "pitch-negative" to RigPoint(430f, 277.82366f),
            "roll-positive" to RigPoint(437.24003f, 283.03206f),
            "roll-negative" to RigPoint(422.58838f, 277.41559f),
        )
        for ((name, target) in expected) {
            assertPoint(target, deformRigVertex(point, motion, model.anchors, preset(name), 0.0))
        }
        val breathing = AndroidLayeredRigPose(breath = 1f)
        assertPoint(RigPoint(430f, 281.5f), deformRigVertex(point, motion, model.anchors, breathing, 1.2))
        assertPoint(RigPoint(430f, 278.5f), deformRigVertex(point, motion, model.anchors, breathing, 3.6))
        assertPoint(RigPoint(430f, 540.75f), deformRigVertex(RigPoint(430f, 540f), motion, model.anchors, breathing, 1.2))
        val combined = AndroidLayeredRigPose(headYaw = 1f, headPitch = -1f, headRoll = -1f, breath = 1f)
        assertPoint(RigPoint(425.05333f, 276.95666f), deformRigVertex(point, motion, model.anchors, combined, 1.2))
        for (id in listOf("topwear", "handwear", "back-hair")) {
            val body = model.layers.first { it.id == id }.motion.copy(headWeight = 0f)
            val expectedY = if (id == "back-hair") 280f else 281.5f
            assertPoint(RigPoint(430f, expectedY), deformRigVertex(point, body, model.anchors, breathing, 1.2))
        }
    }

    @Test
    fun appliesBindSpaceExpressionWithIndependentBlinksAndMouth() {
        val model = packageData().load()
        val anchors = model.anchors
        val point = RigPoint(430f, 260f)
        val both = preset("blink-both")
        val winkL = preset("wink-l")
        val winkR = preset("wink-r")
        for (source in listOf("eyewhite", "irides", "eyelash")) {
            for (side in listOf("L", "R")) {
                val layer = model.layers.first { it.id == "$source-$side" }.motion
                val closed = if (side == "L") winkL else winkR
                val open = if (side == "L") winkR else winkL
                val y = when (source) {
                    "eyelash" -> if (side == "L") 256.4f else 254.8f
                    else -> 250.6f
                }
                assertPoint(point, deformRigVertex(point, layer, anchors, open, 0.0))
                assertPoint(RigPoint(430f, y), deformRigVertex(point, layer, anchors, both, 0.0))
                assertPoint(RigPoint(430f, y), deformRigVertex(point, layer, anchors, closed, 0.0))
                assertEquals(if (source == "eyelash") 1f else 0f, closed.expression(layer, anchors).opacity, 0.0001f)
            }
        }
        val partial = AndroidLayeredRigPose(eyeBlinkL = 0.89f)
        val eye = model.layers.first { it.id == "irides-L" }.motion
        assertEquals(0.5f, partial.expression(eye, anchors).opacity, 0.0001f)

        val mouth = model.layers.first { it.id == "mouth" }.motion
        assertPoint(RigPoint(430f, 320.88f), deformRigVertex(RigPoint(430f, 300f), mouth, anchors, preset("neutral"), 0.0))
        assertPoint(point, deformRigVertex(point, mouth, anchors, preset("mouth-open"), 0.0))
        assertEquals(11, AndroidLayeredRigPose.presets.size)
    }

    @Test
    fun appliesSwayAfterPoseAtTheTipAndKeepsBindSpaceRootsFixed() {
        val model = packageData().load()
        val front = model.layers.first { it.id == "front-hair" }.copy(rect = RigRect(80, 100, 160, 96))
        val back = model.layers.first { it.id == "back-hair" }.copy(rect = front.rect, swayDepth = 1.0)
        val topwear = model.layers.first { it.id == "topwear" }.copy(rect = RigRect(80, 388, 160, 24))
        val face = model.layers.first { it.id == "face" }
        val pose = AndroidLayeredRigPose(0.8f, -0.5f, 0.6f, eyeBlinkR = 1f, mouthOpen = 0.7f, breath = 1f)
        val sway = RigSway(0.5, -0.5)
        for (layer in listOf(front, back, topwear, face)) {
            val offsets = computeRigLayerSway(layer.id, layer.swayDepth, layer.rect, model.anchors.swayNeckY, sway)
            val root = RigPoint(140f, offsets.rootY)
            assertEquals(deformRigVertex(root, layer, model.anchors, pose, 1.2),
                deformRigVertex(root, layer, model.anchors, pose, 1.2, sway))
            if (layer === face) assertTrue(offsets.isZero)
            for (weight in listOf(0.5f, 1f)) {
                val y = if (offsets.isZero) 220f else offsets.rootY + weight / offsets.invSpan
                val point = RigPoint(140f, y)
                val base = deformRigVertex(point, layer.motion, model.anchors, pose, 1.2)
                val actual = deformRigVertex(point, layer, model.anchors, pose, 1.2, sway)
                assertPoint(RigPoint(base.x + offsets.dx * weight, base.y + offsets.dy * weight), actual)
                for (invalid in listOf(RigSway.zero, RigSway(-0.0, -0.0), RigSway(Double.NaN, 1.0))) {
                    val still = deformRigVertex(point, layer, model.anchors, pose, 1.2, invalid)
                    assertEquals(base.x.toRawBits(), still.x.toRawBits())
                    assertEquals(base.y.toRawBits(), still.y.toRawBits())
                }
            }
        }
        assertTrue(computeRigLayerSway(front.id, 0.0, front.rect, 400.0, sway).dx > 0)
        assertTrue(computeRigLayerSway(back.id, 0.0, back.rect, 400.0, sway).dx < 0)
        assertEquals(RigSwayUniform(2.5f, -1.75f, 400f, 1f / 32),
            computeRigLayerSway(topwear.id, 1.0, topwear.rect, 400.0, RigSway(1.0, -1.0)))
    }

    @Test
    fun uploadsSwayByLayerIdAndClearsEveryLayerOnTheNextStaticDraw() {
        val gl = FakeGl()
        val before = gl.state()
        val renderer = AndroidLayeredRigGlesRenderer(gl)
        val model = packageData().load()
        renderer.load(model)
        val pose = AndroidLayeredRigPose(0.6f, 0.4f, -0.9f, eyeBlinkL = 1f, mouthOpen = 0.8f, breath = 1f)
        val sway = RigSway(0.75, -0.5)
        renderer.draw(pose, 1.2, sway)
        assertEquals(before, gl.state())
        for ((draw, layer) in gl.draws.zip(model.layers)) {
            val (dx, dy, rootY, invSpan) =
                computeRigLayerSway(layer.id, layer.swayDepth, layer.rect, model.anchors.swayNeckY, sway)
            assertEquals(layer.id, listOf(dx, dy, rootY, invSpan), draw.uniforms.getValue("sway"))
        }
        assertEquals(3, gl.draws.count { draw -> draw.uniforms.getValue("sway").any { it != 0f } })
        for (static in listOf(RigSway.zero, RigSway(-0.0, -0.0), RigSway(1.0, Double.NEGATIVE_INFINITY))) {
            gl.draws.clear()
            renderer.draw(pose, 1.2, static)
            assertTrue(gl.draws.all { it.uniforms.getValue("sway") == listOf(0f, 0f, 0f, 0f) })
            assertEquals(before, gl.state())
        }
        renderer.release()
    }

    @Test
    fun drawsAllLayersInPackageOrderWithStaticUnsignedShortIndicesAndCorrectUniforms() {
        val gl = FakeGl()
        val before = gl.state()
        val renderer = AndroidLayeredRigGlesRenderer(gl)
        val model = packageData().load()
        renderer.load(model, 384, 192)
        assertEquals(before, gl.state())
        assertNull(renderer.readRgbaTopDown())
        val pose = AndroidLayeredRigPose(1f, -1f, 1f, 1f, 0f, 0.5f, 1f)
        val frame = checkNotNull(renderer.draw(pose, 1.2))
        assertEquals(gl.textures.first(), frame.texture)
        assertEquals(384, frame.width)
        assertEquals(192, frame.height)
        assertEquals(before, gl.state())
        assertEquals(gl.textures.drop(1), gl.draws.map { it.texture })
        assertEquals(model.layers.size, gl.draws.size)
        assertEquals(40, gl.uploads)
        assertEquals(List(20) { shortArrayOf(0, 1, 3, 1, 2, 3, 2, 0, 3).toList() }, gl.indices)
        for ((i, draw) in gl.draws.withIndex()) {
            val motion = model.layers[i].motion
            assertEquals(9, draw.count)
            assertEquals(GL.GL_UNSIGNED_SHORT, draw.type)
            assertEquals(listOf(0f, 0f, 768f, 768f), draw.uniforms.getValue("frame"))
            assertEquals(listOf(384f, 240f), draw.uniforms.getValue("face"))
            assertEquals(listOf(384f, 400f), draw.uniforms.getValue("neck"))
            assertEquals(listOf(1f, -1f, pose.rollRadians), draw.uniforms.getValue("pose"))
            assertEquals(listOf(1.5f), draw.uniforms.getValue("breathe"))
            assertEquals(listOf(0f, 0f, 0f, 0f), draw.uniforms.getValue("sway"))
            assertEquals(listOf(0f), draw.uniforms.getValue("art"))
            assertEquals(listOf(motion.headWeight, motion.depth, motion.followsBreath), draw.uniforms.getValue("layer"))
            val expression = pose.expression(motion, model.anchors)
            assertEquals(
                listOf(expression.pivot, expression.scale, expression.drop, expression.opacity),
                draw.uniforms.getValue("expression"),
            )
        }
        val rgba = checkNotNull(renderer.readRgbaTopDown())
        assertEquals(191, rgba[0].toInt() and 255)
        assertEquals(0, rgba[384 * 4 * 191].toInt())
        assertEquals(before, gl.state())
        renderer.draw(preset("neutral"))
        assertEquals(40, gl.uploads)
        assertEquals(21, gl.textures.size)
        for (uniform in listOf("frame", "face", "neck", "art")) {
            assertEquals(1, gl.uniformWrites.count { it == uniform })
        }
        assertEquals(2, gl.uniformWrites.count { it == "pose" })
        assertEquals(2, gl.uniformWrites.count { it == "sway" })
        assertEquals(40, gl.uniformWrites.count { it == "expression" })
        renderer.release()
    }

    @Test
    fun readBindsBothFramebufferTargetsToRigFramebufferAndRestoresCallerBindings() {
        val gl = FakeGl()
        val renderer = AndroidLayeredRigGlesRenderer(gl)
        renderer.load(packageData().load())
        renderer.draw(preset("neutral"))
        val before = gl.state()
                checkNotNull(renderer.readRgbaTopDown())
        assertEquals(gl.framebufferName to gl.framebufferName, gl.readBindings)
        assertEquals(901, gl.integersSnapshot(GL.GL_DRAW_FRAMEBUFFER_BINDING))
        assertEquals(902, gl.integersSnapshot(GL.GL_READ_FRAMEBUFFER_BINDING))
        assertEquals(before, gl.state())

        gl.readBindings = null
        gl.failRead = true
        assertThrows(IllegalStateException::class.java) { renderer.readRgbaTopDown() }
        assertEquals(gl.framebufferName to gl.framebufferName, gl.readBindings)
        assertEquals(901, gl.integersSnapshot(GL.GL_DRAW_FRAMEBUFFER_BINDING))
        assertEquals(902, gl.integersSnapshot(GL.GL_READ_FRAMEBUFFER_BINDING))
        assertEquals(before, gl.state())
        renderer.release()
    }

    @Test
    fun recoversCallerStateAfterDrawFailureAndDiscardsFailedReplacement() {
        val gl = FakeGl()
        val renderer = AndroidLayeredRigGlesRenderer(gl)
        val model = packageData().load()
        val before = gl.state()
        renderer.load(model)
        gl.failDraw = true
        assertThrows(IllegalStateException::class.java) { renderer.draw(preset("neutral")) }
        assertEquals(before, gl.state())
        assertNull(renderer.readRgbaTopDown())

        gl.failTexture = gl.textures.size + 4
        assertThrows(IllegalStateException::class.java) { renderer.load(model) }
        assertEquals(before, gl.state())
        assertTrue(gl.live.isEmpty())
        assertNull(renderer.draw(preset("neutral")))
        assertNull(renderer.readRgbaTopDown())
        val deleted = gl.deleted.size
        renderer.release()
        renderer.release()
        assertEquals(deleted, gl.deleted.size)

        gl.failDraw = false
        renderer.load(model)
        renderer.draw(preset("neutral"))
        renderer.release()
        val afterSuccessfulRelease = gl.deleted.size
        renderer.release()
        assertTrue(gl.live.isEmpty())
        assertEquals(afterSuccessfulRelease, gl.deleted.size)
    }

    @Test
    fun releasesFramebufferAndTextureWhenFramebufferIsIncomplete() {
        val gl = FakeGl().apply { framebufferComplete = false }
        val renderer = AndroidLayeredRigGlesRenderer(gl)
        val before = gl.state()
        assertThrows(IllegalStateException::class.java) { renderer.load(packageData().load()) }
        assertEquals(before, gl.state())
        assertNull(renderer.draw(preset("neutral")))
        assertTrue(gl.live.isEmpty())
        assertEquals(
            listOf(RigGlObject.FRAMEBUFFER, RigGlObject.TEXTURE, RigGlObject.PROGRAM),
            gl.deleted.map { it.first },
        )
    }

    @Test
    fun guardsGlNamesAcrossContextsAndRebuildsAfterContextLoss() {
        val gl = FakeGl()
        val renderer = AndroidLayeredRigGlesRenderer(gl)
        val model = packageData().load()
        renderer.load(model)
        val owner = gl.currentContext
        gl.currentContext = Any()
        assertThrows(IllegalStateException::class.java) { renderer.draw(preset("neutral")) }
        assertThrows(IllegalStateException::class.java) { renderer.release() }
        assertThrows(IllegalStateException::class.java) { renderer.load(model) }
        assertTrue(gl.deleted.isEmpty())
        gl.currentContext = owner
        renderer.draw(preset("neutral"))

        gl.currentContext = null
        gl.live.clear() // EGL destroys the lost context's objects.
        renderer.onContextLost()
        assertNull(renderer.draw(preset("neutral")))
        renderer.release()
        gl.currentContext = Any()
        renderer.load(model)
        renderer.draw(preset("neutral"))
        renderer.release()
        assertTrue(gl.live.isEmpty())
        assertEquals(83, gl.deleted.size)
    }

    private fun assertPoint(expected: RigPoint, actual: RigPoint) {
        assertEquals(expected.x, actual.x, 0.0001f)
        assertEquals(expected.y, actual.y, 0.0001f)
    }

    private fun preset(name: String) = AndroidLayeredRigPose.presets.getValue(name)

    private fun AndroidLayeredRigPose.components() = listOf(
        headYaw, headPitch, headRoll, eyeBlinkL, eyeBlinkR, mouthOpen, breath,
    )

    private data class PackageData(val json: String, val textures: Map<String, ByteArray>) {
        fun load() = AndroidLayeredRigModel.load(json.toByteArray(), textures) {
            DecodedRigPng(2, 2, intArrayOf(0x00FF8800, 0x80C86432.toInt(), 0xFF0C2238.toInt(), 0))
        }
    }

    private fun packageData(): PackageData {
        val ids = LAYERED_RIG_LAYER_IDS
        val layers = ids.joinToString(",") { id ->
            val side = when {
                id.endsWith("-L") -> "\"L\""
                id.endsWith("-R") -> "\"R\""
                else -> "null"
            }
            val source = if (side == "null") id else id.dropLast(2)
            """
            {"id":"$id","source":"$source","side":$side,"texture":"$id.png",
            "rect":{"x":96,"y":160,"width":2,"height":2},"headWeight":0.7,"depth":0.6,
            "vertices":[96,160,98,160,96,162,97,160.5],"triangles":[0,1,3,1,2,3,2,0,3]}
            """.trimIndent()
        }
        val order = ids.reversed().joinToString(",") { "\"$it\"" }
        val json = """
            {"schemaVersion":1,"width":768,"height":768,"anchors":{"face":[384,240],"neck":[384,400],
            "mouth":[384,324],"eyes":{"L":{"lashLine":[430,250],"lashDrop":10},
            "R":{"lashLine":[320,250],"lashDrop":5}}},"drawOrder":[$order],"layers":[$layers]}
        """.trimIndent()
        return PackageData(json, ids.associate { "$it.png" to pngHeader(2, 2) })
    }

    private fun pngHeader(width: Int, height: Int): ByteArray = ByteBuffer.allocate(33)
        .put(byteArrayOf(137.toByte(), 80, 78, 71, 13, 10, 26, 10))
        .putInt(13).putInt(0x49484452).putInt(width).putInt(height).array()

    private data class Draw(val texture: Int, val count: Int, val type: Int, val uniforms: Map<String, List<Float>>)

    private class FakeGl : LayeredRigGl {
        var currentContext: Any? = Any()
        private var nextName = 1
        var failTexture = -1
        var failDraw = false
        var failRead = false
        var framebufferComplete = true
        var framebufferName = 0
        var readBindings: Pair<Int, Int>? = null
        val live = mutableSetOf<Pair<RigGlObject, Int>>()
        val deleted = mutableListOf<Pair<RigGlObject, Int>>()
        val textures = mutableListOf<Int>()
        val draws = mutableListOf<Draw>()
        val indices = mutableListOf<List<Short>>()
        val uniformWrites = mutableListOf<String>()
        var uploads = 0
        private val uniforms = mutableMapOf<String, List<Float>>()
        private val locations = mutableListOf<String>()
        private val capabilities = mutableSetOf(GL.GL_CULL_FACE, GL.GL_SCISSOR_TEST, GL.GL_DITHER, GL.GL_RASTERIZER_DISCARD)
        private val boundTextures = mutableMapOf(GL.GL_TEXTURE0 to 912, GL.GL_TEXTURE3 to 913)
        private val elementBuffers = mutableMapOf(905 to 914)
        private val integers = mutableMapOf(
            GL.GL_MAX_TEXTURE_SIZE to listOf(4096),
            GL.GL_MAX_VIEWPORT_DIMS to listOf(4096, 4096),
            GL.GL_DRAW_FRAMEBUFFER_BINDING to listOf(901),
            GL.GL_READ_FRAMEBUFFER_BINDING to listOf(902),
            GL.GL_VIEWPORT to listOf(5, 7, 321, 123),
            GL.GL_COLOR_WRITEMASK to listOf(0, 1, 0, 1),
            GL.GL_CURRENT_PROGRAM to listOf(903),
            GL.GL_ACTIVE_TEXTURE to listOf(GL.GL_TEXTURE3),
            GL.GL_SAMPLER_BINDING to listOf(904),
            GL.GL_VERTEX_ARRAY_BINDING to listOf(905),
            GL.GL_ARRAY_BUFFER_BINDING to listOf(906),
            GL.GL_PIXEL_UNPACK_BUFFER_BINDING to listOf(907),
            GL.GL_PIXEL_PACK_BUFFER_BINDING to listOf(908),
            GL.GL_BLEND_EQUATION_RGB to listOf(GL.GL_FUNC_SUBTRACT),
            GL.GL_BLEND_EQUATION_ALPHA to listOf(GL.GL_FUNC_REVERSE_SUBTRACT),
            GL.GL_BLEND_SRC_RGB to listOf(GL.GL_SRC_ALPHA),
            GL.GL_BLEND_DST_RGB to listOf(GL.GL_DST_ALPHA),
            GL.GL_BLEND_SRC_ALPHA to listOf(GL.GL_ZERO),
            GL.GL_BLEND_DST_ALPHA to listOf(GL.GL_ONE),
            GL.GL_PACK_ALIGNMENT to listOf(8),
            GL.GL_PACK_ROW_LENGTH to listOf(53),
            GL.GL_PACK_SKIP_ROWS to listOf(3),
            GL.GL_PACK_SKIP_PIXELS to listOf(2),
            GL.GL_UNPACK_ALIGNMENT to listOf(1),
            GL.GL_UNPACK_ROW_LENGTH to listOf(71),
            GL.GL_UNPACK_SKIP_ROWS to listOf(9),
            GL.GL_UNPACK_SKIP_PIXELS to listOf(4),
        )

        fun integersSnapshot(name: Int) = integer(name)

        fun state(): List<Any> = listOf(integers.toMap(), capabilities.toSet(), boundTextures.toMap(), elementBuffers[905]!!)

        override fun context() = currentContext
        override fun supportsGles3() = true
        override fun integers(name: Int, count: Int): IntArray = when (name) {
            GL.GL_TEXTURE_BINDING_2D -> intArrayOf(boundTextures[integer(GL.GL_ACTIVE_TEXTURE)] ?: 0)
            else -> integers[name]?.toIntArray() ?: IntArray(count)
        }

        private fun integer(name: Int) = integers(name, 1)[0]
        private fun set(name: Int, vararg values: Int) { integers[name] = values.toList() }

        override fun enabled(capability: Int) = capability in capabilities
        override fun enable(capability: Int, enabled: Boolean) {
            if (enabled) capabilities.add(capability) else capabilities.remove(capability)
        }
        override fun checkError(operation: String) = Unit
        override fun link(vertex: String, fragment: String): Int {
            assertTrue(vertex.startsWith("#version 300 es\n"))
            assertTrue(fragment.startsWith("#version 300 es\n"))
            locations.clear()
            return create(RigGlObject.PROGRAM)
        }
        override fun create(kind: RigGlObject) = nextName++.also {
            assertTrue(live.add(kind to it))
            if (kind == RigGlObject.FRAMEBUFFER) framebufferName = it
        }
        override fun delete(kind: RigGlObject, name: Int) {
            assertTrue(live.remove(kind to name))
            deleted.add(kind to name)
        }
        override fun bind(target: Int, name: Int) {
            when (target) {
                GL.GL_DRAW_FRAMEBUFFER -> set(GL.GL_DRAW_FRAMEBUFFER_BINDING, name)
                GL.GL_READ_FRAMEBUFFER -> set(GL.GL_READ_FRAMEBUFFER_BINDING, name)
                GL.GL_ARRAY_BUFFER -> set(GL.GL_ARRAY_BUFFER_BINDING, name)
                GL.GL_ELEMENT_ARRAY_BUFFER -> elementBuffers[integer(GL.GL_VERTEX_ARRAY_BINDING)] = name
                GL.GL_PIXEL_UNPACK_BUFFER -> set(GL.GL_PIXEL_UNPACK_BUFFER_BINDING, name)
                GL.GL_PIXEL_PACK_BUFFER -> set(GL.GL_PIXEL_PACK_BUFFER_BINDING, name)
                GL.GL_TEXTURE_2D -> boundTextures[integer(GL.GL_ACTIVE_TEXTURE)] = name
                else -> error("Unexpected binding $target")
            }
        }
        override fun activeTexture(unit: Int) { set(GL.GL_ACTIVE_TEXTURE, unit) }
        override fun bindSampler(name: Int) { set(GL.GL_SAMPLER_BINDING, name) }
        override fun bindVertexArray(name: Int) { set(GL.GL_VERTEX_ARRAY_BINDING, name) }
        override fun useProgram(name: Int) { set(GL.GL_CURRENT_PROGRAM, name) }
        override fun pixelStore(name: Int, value: Int) { set(name, value) }
        override fun bufferData(target: Int, byteCount: Int, data: Buffer) {
            if (target == GL.GL_ELEMENT_ARRAY_BUFFER) {
                assertTrue(elementBuffers.getValue(integer(GL.GL_VERTEX_ARRAY_BINDING)) != 0)
                assertEquals(byteCount, data.remaining() * Short.SIZE_BYTES)
                indices.add((data as ShortBuffer).let { buffer -> List(buffer.remaining()) { buffer.get(it) } })
            }
            uploads++
        }
        override fun vertexAttribute(index: Int) = Unit
        override fun textureImage(width: Int, height: Int, rgba: ByteBuffer?) {
            assertEquals(0, integer(GL.GL_PIXEL_UNPACK_BUFFER_BINDING))
            assertEquals(0, integer(GL.GL_UNPACK_ROW_LENGTH))
            assertEquals(0, integer(GL.GL_UNPACK_SKIP_ROWS))
            assertEquals(0, integer(GL.GL_UNPACK_SKIP_PIXELS))
            assertEquals(4, integer(GL.GL_UNPACK_ALIGNMENT))
            assertEquals(GL.GL_TEXTURE0, integer(GL.GL_ACTIVE_TEXTURE))
            if (rgba != null) assertEquals(width * height * 4, rgba.remaining())
            textures.add(integer(GL.GL_TEXTURE_BINDING_2D))
            check(textures.size != failTexture) { "Texture upload failed" }
        }
        override fun attachColorTexture(texture: Int) { assertTrue(RigGlObject.TEXTURE to texture in live) }
        override fun framebufferStatus() = if (framebufferComplete) GL.GL_FRAMEBUFFER_COMPLETE else GL.GL_FRAMEBUFFER_UNSUPPORTED
        override fun viewport(x: Int, y: Int, width: Int, height: Int) { set(GL.GL_VIEWPORT, x, y, width, height) }
        override fun colorMask(red: Boolean, green: Boolean, blue: Boolean, alpha: Boolean) {
            set(GL.GL_COLOR_WRITEMASK, *listOf(red, green, blue, alpha).map { if (it) 1 else 0 }.toIntArray())
        }
        override fun clearColorBuffer() {
            assertFalse(enabled(GL.GL_SCISSOR_TEST))
            assertEquals(listOf(1, 1, 1, 1), integers[GL.GL_COLOR_WRITEMASK])
        }
        override fun blendEquation(rgb: Int, alpha: Int) {
            set(GL.GL_BLEND_EQUATION_RGB, rgb)
            set(GL.GL_BLEND_EQUATION_ALPHA, alpha)
        }
        override fun blendFunc(srcRgb: Int, dstRgb: Int, srcAlpha: Int, dstAlpha: Int) {
            set(GL.GL_BLEND_SRC_RGB, srcRgb)
            set(GL.GL_BLEND_DST_RGB, dstRgb)
            set(GL.GL_BLEND_SRC_ALPHA, srcAlpha)
            set(GL.GL_BLEND_DST_ALPHA, dstAlpha)
        }
        override fun uniformLocation(program: Int, name: String) = locations.size.also { locations.add(name) }
        override fun uniform1i(location: Int, value: Int) = uniform1f(location, value.toFloat())
        override fun uniform1f(location: Int, value: Float) = setUniform(location, listOf(value))
        override fun uniform2f(location: Int, x: Float, y: Float) = setUniform(location, listOf(x, y))
        override fun uniform3f(location: Int, x: Float, y: Float, z: Float) = setUniform(location, listOf(x, y, z))
        override fun uniform4f(location: Int, x: Float, y: Float, z: Float, w: Float) =
            setUniform(location, listOf(x, y, z, w))

        private fun setUniform(location: Int, values: List<Float>) {
            val name = locations[location]
            uniforms[name] = values
            uniformWrites.add(name)
        }
        override fun drawElements(count: Int, type: Int) {
            check(!failDraw) { "Draw failed" }
            assertEquals(setOf(GL.GL_BLEND), capabilities)
            assertEquals(0, integer(GL.GL_SAMPLER_BINDING))
            assertEquals(GL.GL_FUNC_ADD, integer(GL.GL_BLEND_EQUATION_RGB))
            assertEquals(GL.GL_FUNC_ADD, integer(GL.GL_BLEND_EQUATION_ALPHA))
            assertEquals(GL.GL_ONE, integer(GL.GL_BLEND_SRC_RGB))
            assertEquals(GL.GL_ONE, integer(GL.GL_BLEND_SRC_ALPHA))
            assertEquals(GL.GL_ONE_MINUS_SRC_ALPHA, integer(GL.GL_BLEND_DST_RGB))
            assertEquals(GL.GL_ONE_MINUS_SRC_ALPHA, integer(GL.GL_BLEND_DST_ALPHA))
            assertEquals(902, integer(GL.GL_READ_FRAMEBUFFER_BINDING))
            draws.add(Draw(integer(GL.GL_TEXTURE_BINDING_2D), count, type, uniforms.toMap()))
        }
        override fun readPixels(width: Int, height: Int, out: ByteBuffer) {
            readBindings = integer(GL.GL_DRAW_FRAMEBUFFER_BINDING) to integer(GL.GL_READ_FRAMEBUFFER_BINDING)
            assertEquals(framebufferName, integer(GL.GL_DRAW_FRAMEBUFFER_BINDING))
            assertEquals(framebufferName, integer(GL.GL_READ_FRAMEBUFFER_BINDING))
            check(!failRead) { "Read failed" }
            assertEquals(0, integer(GL.GL_PIXEL_PACK_BUFFER_BINDING))
            assertEquals(0, integer(GL.GL_PACK_ROW_LENGTH))
            assertEquals(0, integer(GL.GL_PACK_SKIP_ROWS))
            assertEquals(0, integer(GL.GL_PACK_SKIP_PIXELS))
            assertEquals(4, integer(GL.GL_PACK_ALIGNMENT))
            for (y in 0 until height) out.put(y * width * 4, y.toByte())
        }
    }
}
