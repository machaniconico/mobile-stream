package com.mobilelivecaster.streaming

import android.opengl.GLES30 as GL
import java.nio.Buffer
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicReference
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * SPEC §4.9 K-1〜K-21。純 JVM、状態機械型 FakeGl で RootEncoder GL スレッド側の合成コアを検証する。
 */
class AndroidLayeredRigGlFilterCoreTest {
    // ---------------------------------------------------------------------------------------------
    // K-1
    // ---------------------------------------------------------------------------------------------

    @Test
    fun initBuildsResourcesAndReportsReady() {
        val gl = FakeGl()
        val states = mutableListOf<LayeredRigGpuState>()
        val core = newCore(gl, states = states)
        core.onInit()
        assertEquals(LayeredRigGpuState("ready", "none"), core.state)
        assertEquals(1L, core.eglGeneration)
        assertEquals(listOf(LayeredRigGpuState("ready", "none")), states)
        assertTrue(gl.violations.toString(), gl.violations.isEmpty())
    }

    // ---------------------------------------------------------------------------------------------
    // K-2
    // ---------------------------------------------------------------------------------------------

    @Test
    fun compositeDrawsRigThenExactlyOneQuad() {
        val gl = FakeGl()
        val core = newCore(gl)
        core.onInit()
        core.compositeOnto(31, 1280, 720)

        assertEquals(21, gl.draws.size)
        assertTrue(gl.draws.take(20).all { it.count == 9 })
        assertTrue("layer draws must target the rig's own framebuffer", gl.draws.take(20).all { it.drawFbo != 31 })
        val quad = gl.draws.last()
        assertEquals(6, quad.count)
        assertEquals(GL.GL_UNSIGNED_SHORT, quad.type)
        assertEquals(31, quad.drawFbo)
        assertEquals(listOf(0, 0, 1280, 720), quad.viewport)
        assertTrue(quad.blendEnabled)
        assertEquals(
            listOf(GL.GL_ONE, GL.GL_ONE_MINUS_SRC_ALPHA, GL.GL_ONE, GL.GL_ONE_MINUS_SRC_ALPHA),
            quad.blendFunc,
        )
        assertEquals(1, gl.draws.count { it.count == 6 })
        assertTrue(gl.violations.toString(), gl.violations.isEmpty())
    }

    // ---------------------------------------------------------------------------------------------
    // K-3
    // ---------------------------------------------------------------------------------------------

    @Test
    fun appliesOpacityOnceOnCompositePassOnly() {
        val expressionAlphaColumns = mutableListOf<List<Float>>()
        for (opacity in listOf(0.5f, 1.0f)) {
            val gl = FakeGl()
            val core = newCore(gl, input = input(opacity = opacity))
            core.onInit()
            val before = gl.uniformWrites.size
            core.compositeOnto(31, 1280, 720)
            val writes = gl.uniformWrites.drop(before)

            val opacityWrites = writes.filter { it.name == "opacity" && it.kind == "1f" }
            assertEquals("uniform1f(opacity) must happen exactly once per composite pass", 1, opacityWrites.size)
            assertEquals(listOf(opacity), opacityWrites.single().values)
            assertEquals(0, writes.count { it.name == "opacity" && it.kind != "1f" })
            expressionAlphaColumns.add(writes.filter { it.name == "expression" }.map { it.values[3] })
            assertTrue(gl.violations.toString(), gl.violations.isEmpty())
        }
        assertTrue(expressionAlphaColumns[0].isNotEmpty())
        assertEquals(
            "scene opacity must not leak into the rig's own expression uniform",
            expressionAlphaColumns[0], expressionAlphaColumns[1],
        )
    }

    // ---------------------------------------------------------------------------------------------
    // K-4
    // ---------------------------------------------------------------------------------------------

    @Test
    fun restoresAllTrackedStateAfterInitCompositeRelease() {
        val gl = FakeGl()
        val core = newCore(gl)

        val beforeInit = gl.snapshot()
        core.onInit()
        assertEquals(beforeInit, gl.snapshot())

        val beforeComposite = gl.snapshot()
        core.compositeOnto(31, 1280, 720)
        assertEquals(beforeComposite, gl.snapshot())

        val beforeRelease = gl.snapshot()
        core.onRelease()
        assertEquals(beforeRelease, gl.snapshot())
        assertTrue(gl.violations.toString(), gl.violations.isEmpty())
    }

    // ---------------------------------------------------------------------------------------------
    // K-5
    // ---------------------------------------------------------------------------------------------

    @Test
    fun restoresStateWhenDrawFails() {
        // 6 = composite quad、9 = rig layer
        for (failingCount in listOf(6, 9)) {
            val gl = FakeGl().apply {
                failDrawCounts.add(failingCount)
                errorsOnFailure = 2
            }
            val core = newCore(gl)
            core.onInit()
            val before = gl.snapshot()
            core.compositeOnto(31, 1280, 720) // 例外は外に出ない
            assertEquals("draw count $failingCount", before, gl.snapshot())
            assertEquals(LayeredRigGpuState("failed", "E_RIG_GPU_FAILED"), core.state)
            assertEquals(0, gl.pendingErrors.size)
        }
    }

    // ---------------------------------------------------------------------------------------------
    // K-6
    // ---------------------------------------------------------------------------------------------

    @Test
    fun restoresStateWhenLoadFails() {
        val injections = listOf<Pair<String, (FakeGl) -> Unit>>(
            Pair<String, (FakeGl) -> Unit>("link") { gl -> gl.failLink = true },
            Pair<String, (FakeGl) -> Unit>("incomplete framebuffer") { gl -> gl.framebufferComplete = false },
            Pair<String, (FakeGl) -> Unit>("textureImage") { gl -> gl.failTextureAt = 2 },
        )
        for ((label, inject) in injections) {
            val gl = FakeGl().apply { errorsOnFailure = 1 }
            inject(gl)
            val before = gl.snapshot()
            val core = newCore(gl)
            core.onInit() // 例外は外に出ない
            assertEquals(label, before, gl.snapshot())
            assertEquals(label, "failed", core.state.status)
            assertTrue("$label: leaked ${gl.live}", gl.live.isEmpty())
            assertEquals(label, 0, gl.pendingErrors.size)
            core.compositeOnto(31, 1280, 720)
            assertEquals(label, before, gl.snapshot())
            assertTrue(label, gl.draws.isEmpty())
        }
    }

    // ---------------------------------------------------------------------------------------------
    // K-7
    // ---------------------------------------------------------------------------------------------

    @Test
    fun drainsGlErrorFlagsOnFailure() {
        val gl = FakeGl().apply {
            failDrawCounts.add(9)
            errorsOnFailure = 3
        }
        val core = newCore(gl)
        core.onInit()
        core.compositeOnto(31, 1280, 720)
        assertEquals("failed", core.state.status)
        assertEquals("pending GL errors must be drained before returning", 0, gl.pendingErrors.size)

        // 保留エラーを積んだまま初期化が失敗するケースでも、復帰時にフラグを残さない
        val initGl = FakeGl()
        repeat(3) { initGl.pendingErrors.addLast("GL error") }
        val initCore = newCore(initGl)
        initCore.onInit()
        assertEquals("failed", initCore.state.status)
        assertEquals(0, initGl.pendingErrors.size)
    }

    // ---------------------------------------------------------------------------------------------
    // K-8
    // ---------------------------------------------------------------------------------------------

    @Test
    fun unsupportedGlesIsFailClosedWithoutGlCalls() {
        val gl = FakeGl().apply { gles3 = false }
        val core = newCore(gl)
        core.onInit()
        core.compositeOnto(31, 1280, 720)
        assertEquals(LayeredRigGpuState("failed", "E_RIG_GPU_UNSUPPORTED"), core.state)
        assertTrue(gl.calls.toString(), gl.calls.all { it == "context" || it == "supportsGles3" })
        assertTrue(gl.calls.contains("supportsGles3"))
        assertTrue(gl.draws.isEmpty())
    }

    // ---------------------------------------------------------------------------------------------
    // K-9
    // ---------------------------------------------------------------------------------------------

    @Test
    fun noCurrentContextSkipsWithoutGlCalls() {
        val gl = FakeGl()
        val core = newCore(gl)
        core.onInit()
        gl.currentContext = null
        gl.calls.clear()
        core.compositeOnto(31, 1280, 720) // 例外は外に出ない
        assertTrue(gl.calls.toString(), gl.calls.all { it == "context" })
        assertTrue(gl.draws.isEmpty())
    }

    // ---------------------------------------------------------------------------------------------
    // K-10
    // ---------------------------------------------------------------------------------------------

    @Test
    fun usesLatestInputPerFrame() {
        val gl = FakeGl()
        val core = newCore(gl)
        core.onInit()
        val a = input(pose = AndroidLayeredRigPose(headYaw = 0.25f))
        val b = input(pose = AndroidLayeredRigPose(headYaw = -0.75f, headPitch = 0.5f))
        core.update(a)
        core.update(b)
        core.compositeOnto(31, 1280, 720)

        val layerDraw = gl.draws.first { it.count == 9 }
        assertEquals(listOf(b.pose.headYaw, b.pose.headPitch, b.pose.rollRadians), layerDraw.uniforms.getValue("pose"))
        assertSame(b, core.latestInput())
    }

    @Test
    fun integratesOncePerVisibleFrameAndResetsOnEglRecreation() {
        val gl = FakeGl()
        var time = 0L
        var clockReads = 0
        val core = newCore(gl, input = input(pose = AndroidLayeredRigPose.neutral), nowUs = {
            clockReads += 1
            time
        })
        core.onInit()
        val before = gl.snapshot()
        fun drawHasSway(): Boolean {
            gl.draws.clear()
            core.compositeOnto(31, 1280, 720)
            return gl.draws.any { it.count == 9 && it.uniforms.getValue("sway").take(2).any { axis -> axis != 0f } }
        }
        assertFalse(drawHasSway())
        val right = input(pose = AndroidLayeredRigPose(headYaw = 1f))
        core.update(right)
        assertFalse(drawHasSway())
        time += 8_334
        assertTrue(drawHasSway())
        assertEquals(3, clockReads)
        assertEquals(before, gl.snapshot())

        core.onInit()
        assertFalse(drawHasSway())
        core.update(input(pose = AndroidLayeredRigPose(headYaw = -1f)))
        assertFalse(drawHasSway())
        time += 66_000
        assertTrue(drawHasSway())
        repeat(30) {
            time += 66_000
            drawHasSway()
        }
        assertFalse(drawHasSway())
        assertEquals(before, gl.snapshot())
    }

    // ---------------------------------------------------------------------------------------------
    // K-11
    // ---------------------------------------------------------------------------------------------

    @Test
    fun updateIsSafeFromOtherThreadsDuringComposite() {
        val gl = FakeGl()
        val core = newCore(gl)
        core.onInit()
        val failure = AtomicReference<Throwable?>(null)
        val writers = List(2) { index ->
            Thread {
                try {
                    repeat(10_000) { step ->
                        val yaw = ((step % 200) / 200f) * (if (index == 0) 1f else -1f)
                        core.update(input(pose = AndroidLayeredRigPose(headYaw = yaw)))
                    }
                } catch (error: Throwable) {
                    failure.compareAndSet(null, error)
                }
            }.apply { start() }
        }
        repeat(1_000) { core.compositeOnto(31, 1280, 720) }
        writers.forEach { it.join(30_000) }
        assertNull(failure.get())
        assertTrue(writers.none { it.isAlive })
        assertEquals("ready", core.state.status)

        val last = input(pose = AndroidLayeredRigPose(headYaw = 0.375f, headPitch = -0.125f))
        core.update(last)
        gl.draws.clear()
        core.compositeOnto(31, 1280, 720)
        val layerDraw = gl.draws.last { it.count == 9 }
        assertEquals(listOf(0.375f, -0.125f, 0f), layerDraw.uniforms.getValue("pose"))
        assertSame(last, core.latestInput())
        assertTrue(gl.violations.toString(), gl.violations.isEmpty())
    }

    // ---------------------------------------------------------------------------------------------
    // K-12
    // ---------------------------------------------------------------------------------------------

    @Test
    fun zeroOpacityDrawsNothing() {
        val gl = FakeGl()
        val core = newCore(gl, input = input(opacity = 0f))
        core.onInit()
        val before = gl.snapshot()
        core.compositeOnto(31, 1280, 720)
        assertEquals(0, gl.draws.size)
        assertEquals(before, gl.snapshot())
    }

    // ---------------------------------------------------------------------------------------------
    // K-13
    // ---------------------------------------------------------------------------------------------

    @Test
    fun releaseDeletesEverythingInOwningContext() {
        val gl = FakeGl()
        val core = newCore(gl)
        core.onInit()
        assertTrue(gl.live.isNotEmpty())
        core.onRelease()
        assertTrue(gl.live.toString(), gl.live.isEmpty())
        assertEquals("released", core.state.status)
        assertTrue(core.isReleased)
        assertTrue(gl.violations.toString(), gl.violations.isEmpty())
    }

    // ---------------------------------------------------------------------------------------------
    // K-14
    // ---------------------------------------------------------------------------------------------

    @Test
    fun releaseIsIdempotentAndCompositeAfterReleaseIsNoop() {
        val gl = FakeGl()
        val core = newCore(gl)
        core.onInit()
        core.onRelease()
        val deleteCalls = gl.deleteCalls.size
        val before = gl.snapshot()
        core.onRelease()
        assertEquals(deleteCalls, gl.deleteCalls.size)
        core.compositeOnto(31, 1280, 720)
        assertEquals(0, gl.draws.size)
        assertEquals(before, gl.snapshot())
        assertEquals(deleteCalls, gl.deleteCalls.size)
        assertTrue(gl.violations.toString(), gl.violations.isEmpty())
    }

    // ---------------------------------------------------------------------------------------------
    // K-15
    // ---------------------------------------------------------------------------------------------

    @Test
    fun releaseInForeignContextForgetsWithoutDeleting() {
        val gl = FakeGl()
        val core = newCore(gl)
        core.onInit()
        gl.currentContext = Any()
        core.onRelease() // 例外は外に出ない
        assertEquals(0, gl.deleteCalls.size)
        assertTrue(gl.violations.toString(), gl.violations.isEmpty())
    }

    // ---------------------------------------------------------------------------------------------
    // K-16
    // ---------------------------------------------------------------------------------------------

    @Test
    fun reinitWithoutReleaseTreatsContextAsLostEvenForSameHandle() {
        val gl = FakeGl()
        val handle = gl.currentContext
        val core = newCore(gl)
        core.onInit()
        // EGL が旧コンテキストの名前を破棄し、同じ handle の新コンテキストで名前が 1 から振り直される
        gl.live.clear()
        gl.nextName = FakeGl.FIRST_NAME
        assertSame(handle, gl.currentContext)

        core.onInit()
        assertEquals(2L, core.eglGeneration)
        assertEquals("old names must be forgotten, never deleted", 0, gl.deleteCalls.size)
        core.compositeOnto(31, 1280, 720)
        assertEquals(2L, core.eglGeneration)
        assertEquals(0, gl.deleteCalls.size)
        assertEquals("ready", core.state.status)
        assertEquals(21, gl.draws.size)
        assertTrue(gl.violations.toString(), gl.violations.isEmpty())
    }

    // ---------------------------------------------------------------------------------------------
    // K-17
    // ---------------------------------------------------------------------------------------------

    @Test
    fun contextHandleChangeAtCompositeRebuildsWithoutDeletingOldNames() {
        val gl = FakeGl()
        val core = newCore(gl)
        core.onInit()
        gl.live.clear()
        gl.currentContext = Any()

        core.compositeOnto(31, 1280, 720)
        assertEquals(2L, core.eglGeneration)
        assertEquals(0, gl.deleteCalls.size)
        assertTrue("rebuild draws 21 times or passes through this frame", gl.draws.size == 21 || gl.draws.isEmpty())
        assertFalse(core.state.status == "failed")
        assertTrue(gl.violations.toString(), gl.violations.isEmpty())
    }

    // ---------------------------------------------------------------------------------------------
    // K-18
    // ---------------------------------------------------------------------------------------------

    @Test
    fun reinitAfterReleaseRebuilds() {
        val gl = FakeGl()
        val core = newCore(gl)
        core.onInit()
        core.onRelease()
        core.onInit()
        core.compositeOnto(31, 1280, 720)
        assertEquals(2L, core.eglGeneration)
        assertEquals("ready", core.state.status)
        assertEquals(21, gl.draws.size)
        assertTrue(gl.violations.toString(), gl.violations.isEmpty())
    }

    // ---------------------------------------------------------------------------------------------
    // K-19
    // ---------------------------------------------------------------------------------------------

    @Test
    fun retireFreesResourcesOnNextGlCallback() {
        val gl = FakeGl()
        val core = newCore(gl)
        core.onInit()
        val retirer = Thread { core.retire() }
        retirer.start()
        retirer.join(10_000)
        assertFalse(retirer.isAlive)

        val before = gl.snapshot()
        core.compositeOnto(31, 1280, 720)
        assertTrue(gl.live.toString(), gl.live.isEmpty())
        assertEquals(0, gl.draws.size)
        assertEquals(before, gl.snapshot())

        val callsAfterFirst = gl.calls.filter { it != "context" }.size
        core.compositeOnto(31, 1280, 720)
        assertEquals("after retire every callback is a no-op", callsAfterFirst, gl.calls.filter { it != "context" }.size)
        assertEquals(0, gl.draws.size)
        assertTrue(gl.violations.toString(), gl.violations.isEmpty())
    }

    // ---------------------------------------------------------------------------------------------
    // K-20
    // ---------------------------------------------------------------------------------------------

    @Test
    fun failedCoreStaysPassThroughUntilReinit() {
        val gl = FakeGl().apply {
            failDrawCounts.add(6)
            errorsOnFailure = 1
        }
        val states = mutableListOf<LayeredRigGpuState>()
        val core = newCore(gl, states = states)
        core.onInit()
        core.compositeOnto(31, 1280, 720)
        assertEquals("failed", core.state.status)
        val drawsAfterFailure = gl.draws.size
        val stateChanges = states.size
        val before = gl.snapshot()

        repeat(3) { core.compositeOnto(31, 1280, 720) }
        assertEquals(drawsAfterFailure, gl.draws.size)
        assertEquals(stateChanges, states.size)
        assertEquals(before, gl.snapshot())
    }

    // ---------------------------------------------------------------------------------------------
    // K-21
    // ---------------------------------------------------------------------------------------------

    @Test
    fun usesOnlyTextureUnitZero() {
        val gl = FakeGl()
        val core = newCore(gl)
        core.onInit()
        core.compositeOnto(31, 1280, 720)
        assertEquals(setOf(GL.GL_TEXTURE0, GL.GL_TEXTURE3), gl.activeTextureArgs.toSet())
        assertTrue(gl.violations.toString(), gl.violations.isEmpty())
    }

    // ---------------------------------------------------------------------------------------------
    // helpers
    // ---------------------------------------------------------------------------------------------

    private fun newCore(
        gl: FakeGl,
        input: LayeredRigFrameInput = input(),
        states: MutableList<LayeredRigGpuState>? = null,
        nowUs: () -> Long = { 1_200_000L },
    ) = AndroidLayeredRigGlFilterCore(gl, packageModel(), input, nowUs) { states?.add(it) }

    private fun input(
        pose: AndroidLayeredRigPose = AndroidLayeredRigPose(headYaw = 0.5f),
        opacity: Float = 1f,
        rotation: Float = 0f,
    ) = LayeredRigFrameInput(pose, ResolvedOverlayTransform(0.25f, 0.25f, 0.5f, 0.5f, rotation, opacity), 1280, 720)

    private fun packageModel(): AndroidLayeredRigModel {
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
        val textures = ids.associate { "$it.png" to pngHeader(2, 2) }
        return AndroidLayeredRigModel.load(json.toByteArray(), textures) { DecodedRigPng(2, 2, IntArray(4)) }
    }

    private fun pngHeader(width: Int, height: Int): ByteArray = ByteBuffer.allocate(33)
        .put(byteArrayOf(137.toByte(), 80, 78, 71, 13, 10, 26, 10))
        .putInt(13).putInt(0x49484452).putInt(width).putInt(height).array()

    private data class Draw(
        val count: Int,
        val type: Int,
        val drawFbo: Int,
        val viewport: List<Int>,
        val blendEnabled: Boolean,
        val blendFunc: List<Int>,
        val texture: Int,
        val uniforms: Map<String, List<Float>>,
    )

    private data class UniformWrite(val kind: String, val name: String, val values: List<Float>)

    /** 集合 S(SPEC §1.7)。進入時と復帰時で一致しなければならない値すべて。 */
    private data class StateSnapshot(
        val drawFbo: Int,
        val viewport: List<Int>,
        val colorMask: List<Int>,
        val enabled: Map<Int, Boolean>,
        val blend: List<Int>,
        val activeTexture: Int,
        val unit0Texture: Int,
        val sampler: Int,
        val vao: Int,
        val program: Int,
        val arrayBuffer: Int,
        val unpack: List<Int>,
        val unpackBuffer: Int,
    )

    /**
     * 状態機械型。名前 [FIRST_NAME] 以上は生成した物だけが live で、live にない名前の使用・削除は
     * 即 [violations] に記録して例外にする。それ未満は呼び出し元(RootEncoder)所有の名前。
     */
    private class FakeGl : LayeredRigGl {
        @Volatile var currentContext: Any? = Any()
        var gles3 = true
        var nextName = FIRST_NAME
        var errorsOnFailure = 0
        var failLink = false
        var framebufferComplete = true
        var failTextureAt = -1
        val failDrawCounts = mutableSetOf<Int>()

        val live = mutableSetOf<Pair<RigGlObject, Int>>()
        val deleted = mutableListOf<Pair<RigGlObject, Int>>()
        val deleteCalls = mutableListOf<Pair<RigGlObject, Int>>()
        val calls = mutableListOf<String>()
        val activeTextureArgs = mutableListOf<Int>()
        val draws = mutableListOf<Draw>()
        val uniformWrites = mutableListOf<UniformWrite>()
        val pendingErrors = ArrayDeque<String>()
        val violations = mutableListOf<String>()

        private var textureUploads = 0
        private val uniforms = mutableMapOf<String, List<Float>>()
        private val locationNames = mutableListOf<String>()
        private val capabilities = mutableSetOf(GL.GL_SCISSOR_TEST, GL.GL_DEPTH_TEST, GL.GL_SAMPLE_COVERAGE)
        private val boundTextures = mutableMapOf(GL.GL_TEXTURE0 to 55, GL.GL_TEXTURE3 to 913)
        private val integers = mutableMapOf(
            GL.GL_MAX_TEXTURE_SIZE to listOf(4096),
            GL.GL_MAX_VIEWPORT_DIMS to listOf(4096, 4096),
            GL.GL_DRAW_FRAMEBUFFER_BINDING to listOf(7),
            GL.GL_READ_FRAMEBUFFER_BINDING to listOf(8),
            GL.GL_VIEWPORT to listOf(1, 2, 30, 40),
            GL.GL_COLOR_WRITEMASK to listOf(1, 0, 1, 0),
            GL.GL_CURRENT_PROGRAM to listOf(9),
            GL.GL_ACTIVE_TEXTURE to listOf(GL.GL_TEXTURE3),
            GL.GL_SAMPLER_BINDING to listOf(904),
            GL.GL_VERTEX_ARRAY_BINDING to listOf(4),
            GL.GL_ARRAY_BUFFER_BINDING to listOf(6),
            GL.GL_PIXEL_UNPACK_BUFFER_BINDING to listOf(907),
            GL.GL_PIXEL_PACK_BUFFER_BINDING to listOf(908),
            GL.GL_BLEND_EQUATION_RGB to listOf(GL.GL_FUNC_SUBTRACT),
            GL.GL_BLEND_EQUATION_ALPHA to listOf(GL.GL_FUNC_REVERSE_SUBTRACT),
            GL.GL_BLEND_SRC_RGB to listOf(GL.GL_SRC_ALPHA),
            GL.GL_BLEND_DST_RGB to listOf(GL.GL_ONE),
            GL.GL_BLEND_SRC_ALPHA to listOf(GL.GL_ZERO),
            GL.GL_BLEND_DST_ALPHA to listOf(GL.GL_DST_ALPHA),
            GL.GL_PACK_ALIGNMENT to listOf(8),
            GL.GL_PACK_ROW_LENGTH to listOf(53),
            GL.GL_PACK_SKIP_ROWS to listOf(3),
            GL.GL_PACK_SKIP_PIXELS to listOf(2),
            GL.GL_UNPACK_ALIGNMENT to listOf(1),
            GL.GL_UNPACK_ROW_LENGTH to listOf(71),
            GL.GL_UNPACK_SKIP_ROWS to listOf(9),
            GL.GL_UNPACK_SKIP_PIXELS to listOf(4),
        )

        fun snapshot() = StateSnapshot(
            drawFbo = int1(GL.GL_DRAW_FRAMEBUFFER_BINDING),
            viewport = integers.getValue(GL.GL_VIEWPORT).toList(),
            colorMask = integers.getValue(GL.GL_COLOR_WRITEMASK).toList(),
            enabled = DRAW_CAPABILITIES.associateWith { it in capabilities },
            blend = BLEND_PARAMETERS.map(::int1),
            activeTexture = int1(GL.GL_ACTIVE_TEXTURE),
            unit0Texture = boundTextures[GL.GL_TEXTURE0] ?: 0,
            sampler = int1(GL.GL_SAMPLER_BINDING),
            vao = int1(GL.GL_VERTEX_ARRAY_BINDING),
            program = int1(GL.GL_CURRENT_PROGRAM),
            arrayBuffer = int1(GL.GL_ARRAY_BUFFER_BINDING),
            unpack = UNPACK_STORE.map(::int1),
            unpackBuffer = int1(GL.GL_PIXEL_UNPACK_BUFFER_BINDING),
        )

        private fun int1(name: Int) = integers[name]?.first() ?: 0
        private fun set(name: Int, vararg values: Int) { integers[name] = values.toList() }

        private fun violation(message: String): Nothing {
            violations.add(message)
            throw IllegalStateException(message)
        }

        private fun injected(message: String): Nothing {
            repeat(errorsOnFailure) { pendingErrors.addLast("GL error") }
            throw IllegalStateException(message)
        }

        private fun use(kind: RigGlObject, name: Int) {
            if (name >= FIRST_NAME && (kind to name) !in live) violation("use of dead $kind $name")
        }

        override fun context(): Any? { calls.add("context"); return currentContext }
        override fun supportsGles3(): Boolean { calls.add("supportsGles3"); return gles3 }
        override fun integers(name: Int, count: Int): IntArray {
            calls.add("integers")
            return when (name) {
                GL.GL_TEXTURE_BINDING_2D -> intArrayOf(boundTextures[int1(GL.GL_ACTIVE_TEXTURE)] ?: 0)
                else -> integers[name]?.toIntArray() ?: IntArray(count)
            }
        }

        override fun enabled(capability: Int): Boolean { calls.add("enabled"); return capability in capabilities }
        override fun enable(capability: Int, enabled: Boolean) {
            calls.add("enable")
            if (enabled) capabilities.add(capability) else capabilities.remove(capability)
        }

        override fun checkError(operation: String) {
            calls.add("checkError")
            if (pendingErrors.isNotEmpty()) {
                pendingErrors.removeFirst()
                throw IllegalStateException("$operation: pending GL error")
            }
        }

        override fun link(vertex: String, fragment: String): Int {
            calls.add("link")
            if (failLink) injected("link failed")
            return create(RigGlObject.PROGRAM)
        }

        override fun create(kind: RigGlObject): Int {
            calls.add("create")
            val name = nextName++
            live.add(kind to name)
            return name
        }

        override fun delete(kind: RigGlObject, name: Int) {
            calls.add("delete")
            deleteCalls.add(kind to name)
            if (!live.remove(kind to name)) violation("delete of dead $kind $name")
            deleted.add(kind to name)
        }

        override fun bind(target: Int, name: Int) {
            calls.add("bind")
            when (target) {
                GL.GL_DRAW_FRAMEBUFFER -> { use(RigGlObject.FRAMEBUFFER, name); set(GL.GL_DRAW_FRAMEBUFFER_BINDING, name) }
                GL.GL_READ_FRAMEBUFFER -> { use(RigGlObject.FRAMEBUFFER, name); set(GL.GL_READ_FRAMEBUFFER_BINDING, name) }
                GL.GL_ARRAY_BUFFER -> { use(RigGlObject.BUFFER, name); set(GL.GL_ARRAY_BUFFER_BINDING, name) }
                GL.GL_ELEMENT_ARRAY_BUFFER -> use(RigGlObject.BUFFER, name)
                GL.GL_PIXEL_UNPACK_BUFFER -> set(GL.GL_PIXEL_UNPACK_BUFFER_BINDING, name)
                GL.GL_PIXEL_PACK_BUFFER -> set(GL.GL_PIXEL_PACK_BUFFER_BINDING, name)
                GL.GL_TEXTURE_2D -> {
                    use(RigGlObject.TEXTURE, name)
                    boundTextures[int1(GL.GL_ACTIVE_TEXTURE)] = name
                }
                else -> violation("Unexpected binding target $target")
            }
        }

        override fun activeTexture(unit: Int) {
            calls.add("activeTexture")
            activeTextureArgs.add(unit)
            set(GL.GL_ACTIVE_TEXTURE, unit)
        }

        override fun bindSampler(name: Int) { calls.add("bindSampler"); set(GL.GL_SAMPLER_BINDING, name) }
        override fun bindVertexArray(name: Int) {
            calls.add("bindVertexArray")
            use(RigGlObject.VERTEX_ARRAY, name)
            set(GL.GL_VERTEX_ARRAY_BINDING, name)
        }

        override fun useProgram(name: Int) {
            calls.add("useProgram")
            use(RigGlObject.PROGRAM, name)
            set(GL.GL_CURRENT_PROGRAM, name)
        }

        override fun pixelStore(name: Int, value: Int) { calls.add("pixelStore"); set(name, value) }
        override fun bufferData(target: Int, byteCount: Int, data: Buffer) { calls.add("bufferData") }
        override fun vertexAttribute(index: Int) { calls.add("vertexAttribute") }
        override fun textureImage(width: Int, height: Int, rgba: ByteBuffer?) {
            calls.add("textureImage")
            textureUploads++
            if (textureUploads == failTextureAt) injected("Texture upload failed")
        }

        override fun attachColorTexture(texture: Int) {
            calls.add("attachColorTexture")
            use(RigGlObject.TEXTURE, texture)
        }

        override fun framebufferStatus(): Int {
            calls.add("framebufferStatus")
            return if (framebufferComplete) GL.GL_FRAMEBUFFER_COMPLETE else GL.GL_FRAMEBUFFER_UNSUPPORTED
        }

        override fun viewport(x: Int, y: Int, width: Int, height: Int) {
            calls.add("viewport")
            set(GL.GL_VIEWPORT, x, y, width, height)
        }

        override fun colorMask(red: Boolean, green: Boolean, blue: Boolean, alpha: Boolean) {
            calls.add("colorMask")
            set(GL.GL_COLOR_WRITEMASK, *listOf(red, green, blue, alpha).map { if (it) 1 else 0 }.toIntArray())
        }

        override fun clearColorBuffer() { calls.add("clearColorBuffer") }
        override fun blendEquation(rgb: Int, alpha: Int) {
            calls.add("blendEquation")
            set(GL.GL_BLEND_EQUATION_RGB, rgb)
            set(GL.GL_BLEND_EQUATION_ALPHA, alpha)
        }

        override fun blendFunc(srcRgb: Int, dstRgb: Int, srcAlpha: Int, dstAlpha: Int) {
            calls.add("blendFunc")
            set(GL.GL_BLEND_SRC_RGB, srcRgb)
            set(GL.GL_BLEND_DST_RGB, dstRgb)
            set(GL.GL_BLEND_SRC_ALPHA, srcAlpha)
            set(GL.GL_BLEND_DST_ALPHA, dstAlpha)
        }

        override fun uniformLocation(program: Int, name: String): Int {
            calls.add("uniformLocation")
            use(RigGlObject.PROGRAM, program)
            locationNames.add(name)
            return locationNames.size - 1
        }

        override fun uniform1i(location: Int, value: Int) { calls.add("uniform1i"); record("1i", location, listOf(value.toFloat())) }
        override fun uniform1f(location: Int, value: Float) { calls.add("uniform1f"); record("1f", location, listOf(value)) }
        override fun uniform2f(location: Int, x: Float, y: Float) { calls.add("uniform2f"); record("2f", location, listOf(x, y)) }
        override fun uniform3f(location: Int, x: Float, y: Float, z: Float) {
            calls.add("uniform3f")
            record("3f", location, listOf(x, y, z))
        }

        override fun uniform4f(location: Int, x: Float, y: Float, z: Float, w: Float) {
            calls.add("uniform4f")
            record("4f", location, listOf(x, y, z, w))
        }

        private fun record(kind: String, location: Int, values: List<Float>) {
            val name = locationNames[location]
            uniforms[name] = values
            uniformWrites.add(UniformWrite(kind, name, values))
        }

        override fun drawElements(count: Int, type: Int) {
            calls.add("drawElements")
            if (count in failDrawCounts) injected("Draw failed")
            draws.add(
                Draw(
                    count = count,
                    type = type,
                    drawFbo = int1(GL.GL_DRAW_FRAMEBUFFER_BINDING),
                    viewport = integers.getValue(GL.GL_VIEWPORT).toList(),
                    blendEnabled = GL.GL_BLEND in capabilities,
                    blendFunc = listOf(
                        int1(GL.GL_BLEND_SRC_RGB), int1(GL.GL_BLEND_DST_RGB),
                        int1(GL.GL_BLEND_SRC_ALPHA), int1(GL.GL_BLEND_DST_ALPHA),
                    ),
                    texture = boundTextures[int1(GL.GL_ACTIVE_TEXTURE)] ?: 0,
                    uniforms = uniforms.toMap(),
                ),
            )
        }

        override fun readPixels(width: Int, height: Int, out: ByteBuffer) { calls.add("readPixels") }

        companion object {
            const val FIRST_NAME = 100
            val DRAW_CAPABILITIES = listOf(
                GL.GL_BLEND, GL.GL_SCISSOR_TEST, GL.GL_DEPTH_TEST, GL.GL_STENCIL_TEST,
                GL.GL_CULL_FACE, GL.GL_DITHER, GL.GL_RASTERIZER_DISCARD,
                GL.GL_SAMPLE_ALPHA_TO_COVERAGE, GL.GL_SAMPLE_COVERAGE,
            )
            val BLEND_PARAMETERS = listOf(
                GL.GL_BLEND_EQUATION_RGB, GL.GL_BLEND_EQUATION_ALPHA, GL.GL_BLEND_SRC_RGB,
                GL.GL_BLEND_DST_RGB, GL.GL_BLEND_SRC_ALPHA, GL.GL_BLEND_DST_ALPHA,
            )
            val UNPACK_STORE = listOf(
                GL.GL_UNPACK_ALIGNMENT, GL.GL_UNPACK_ROW_LENGTH, GL.GL_UNPACK_SKIP_PIXELS, GL.GL_UNPACK_SKIP_ROWS,
            )
        }
    }
}
