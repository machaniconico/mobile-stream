package com.mobilelivecaster.streaming

import android.opengl.GLES30 as GL
import kotlin.math.cos
import kotlin.math.sin

internal class LayeredRigFrameInput(
    val pose: AndroidLayeredRigPose,
    val transform: ResolvedOverlayTransform,
    val outputWidth: Int,
    val outputHeight: Int,
)

/** `pending | ready | failed | released`. */
internal data class LayeredRigGpuState(val status: String, val code: String)

internal object AndroidLayeredRigPlacementMath {
    /** Aspect-preserving contain fit, centred. Output pixels, top-left origin: [left, top, right, bottom]. */
    fun contentRect(
        transform: ResolvedOverlayTransform,
        sourceWidth: Int,
        sourceHeight: Int,
        outputWidth: Int,
        outputHeight: Int,
    ): FloatArray? {
        if (sourceWidth <= 0 || sourceHeight <= 0 || outputWidth <= 0 || outputHeight <= 0) return null
        val left = transform.x * outputWidth
        val top = transform.y * outputHeight
        val width = transform.width * outputWidth
        val height = transform.height * outputHeight
        if (!(width > 0f && height > 0f) || !left.isFinite() || !top.isFinite()) return null
        val scale = minOf(width / sourceWidth, height / sourceHeight)
        val contentWidth = sourceWidth * scale
        val contentHeight = sourceHeight * scale
        val contentLeft = left + (width - contentWidth) / 2f
        val contentTop = top + (height - contentHeight) / 2f
        return floatArrayOf(contentLeft, contentTop, contentLeft + contentWidth, contentTop + contentHeight)
    }

    /** Image corners [TL, TR, BR, BL] as 8 floats, rotated clockwise (y down) about the destination centre. */
    fun corners(
        transform: ResolvedOverlayTransform,
        sourceWidth: Int,
        sourceHeight: Int,
        outputWidth: Int,
        outputHeight: Int,
    ): FloatArray? {
        val rect = contentRect(transform, sourceWidth, sourceHeight, outputWidth, outputHeight) ?: return null
        val centerX = (transform.x + transform.width / 2f) * outputWidth
        val centerY = (transform.y + transform.height / 2f) * outputHeight
        val radians = Math.toRadians(transform.rotation.toDouble())
        val c = cos(radians).toFloat()
        val s = sin(radians).toFloat()
        val points = floatArrayOf(rect[0], rect[1], rect[2], rect[1], rect[2], rect[3], rect[0], rect[3])
        for (i in points.indices step 2) {
            val dx = points[i] - centerX
            val dy = points[i + 1] - centerY
            points[i] = centerX + c * dx - s * dy
            points[i + 1] = centerY + s * dx + c * dy
        }
        return points
    }
}

/**
 * RootEncoder GL-thread compositor for one rig filter. Owns every GL object it creates, deletes them only while
 * the owning context is current, restores the tracked state set S on every exit and never throws.
 */
internal class AndroidLayeredRigGlFilterCore(
    private val gl: LayeredRigGl,
    private val model: AndroidLayeredRigModel,
    initialInput: LayeredRigFrameInput,
    private val nowUs: () -> Long,
    private val onStateChanged: (LayeredRigGpuState) -> Unit = {},
) {
    private class Resources(val context: Any, val generation: Long) {
        val names = mutableListOf<Pair<RigGlObject, Int>>()
        var program = 0
        var vertexArray = 0
        var vertexBuffer = 0
        var opacityLocation = -1
        var motion = AndroidLayeredRigSecondaryMotion()
    }

    private class SavedState(
        val drawFramebuffer: Int,
        val viewport: IntArray,
        val colorMask: IntArray,
        val enabled: BooleanArray,
        val blend: IntArray,
        val activeTexture: Int,
        val texture0: Int,
        val sampler: Int,
        val vertexArray: Int,
        val program: Int,
        val arrayBuffer: Int,
        val unpack: IntArray,
        val unpackBuffer: Int,
    )

    @Volatile
    private var input: LayeredRigFrameInput = initialInput

    @Volatile
    var state: LayeredRigGpuState = LayeredRigGpuState(PENDING, NONE)
        private set

    @Volatile
    private var retired = false

    private val tracker = LayeredRigEglGenerationTracker()
    private val renderer = AndroidLayeredRigGlesRenderer(gl)

    // GL thread only.
    private var resources: Resources? = null
    private var retiredCleanupDone = false

    val eglGeneration: Long get() = tracker.current

    val isReleased: Boolean get() = retired || state.status == RELEASED

    /** Any thread. The newest input wins; the GL thread reads it once per frame. */
    fun update(input: LayeredRigFrameInput) {
        this.input = input
    }

    fun latestInput(): LayeredRigFrameInput = input

    /** Any thread. GL objects are freed on the next GL callback that runs in the owning context. */
    fun retire() {
        retired = true
    }

    fun onInit() {
        try {
            val context = gl.context()
            tracker.onContextCreated(context)
            forgetResources()
            if (retired) {
                cleanupRetired()
                return
            }
            if (context == null) {
                setState(LayeredRigGpuState(FAILED, GPU_FAILED))
                return
            }
            if (!gl.supportsGles3()) {
                setState(LayeredRigGpuState(FAILED, GPU_UNSUPPORTED))
                return
            }
            if (guarded { build(context) }) setState(LayeredRigGpuState(READY, NONE))
        } catch (_: Throwable) {
            failQuietly()
        }
    }

    fun compositeOnto(framebuffer: Int, width: Int, height: Int) {
        try {
            if (retired) {
                cleanupRetired()
                return
            }
            val context = gl.context() ?: return
            val status = state.status
            if (status == FAILED || status == RELEASED) return
            val current = input
            val opacity = current.transform.opacity
            if (!(opacity > 0f)) {
                resources?.motion = AndroidLayeredRigSecondaryMotion()
                return
            }
            val corners = AndroidLayeredRigPlacementMath.corners(
                current.transform, model.width, model.height, width, height,
            ) ?: return

            val generation = tracker.observe(context)
            val existing = resources
            // Structural comparison: the same native EGL context comes back as a new wrapper object every frame.
            val rebuild = existing == null || existing.context != context || existing.generation != generation
            if (rebuild) {
                forgetResources()
                if (!gl.supportsGles3()) {
                    setState(LayeredRigGpuState(FAILED, GPU_UNSUPPORTED))
                    return
                }
            }
            val drawn = guarded {
                if (rebuild) build(context)
                drawComposite(checkNotNull(resources), current, opacity, corners, framebuffer, width, height)
            }
            if (drawn && state.status == PENDING) setState(LayeredRigGpuState(READY, NONE))
        } catch (_: Throwable) {
            failQuietly()
        }
    }

    fun onRelease() {
        try {
            releaseResources()
            if (retired) retiredCleanupDone = true
            setState(LayeredRigGpuState(RELEASED, NONE))
        } catch (_: Throwable) {
            resources = null
            renderer.onContextLost()
            setState(LayeredRigGpuState(RELEASED, NONE))
        }
    }

    // ---- internals ----------------------------------------------------------------------------

    private fun cleanupRetired() {
        if (retiredCleanupDone) return
        if (resources != null && gl.context() == null) return
        releaseResources()
        retiredCleanupDone = true
        setState(LayeredRigGpuState(RELEASED, NONE))
    }

    /** Deletes owned names in the owning context; forgets them anywhere else. Never touches S. */
    private fun releaseResources() {
        val current = resources ?: return
        resources = null
        val context = gl.context()
        if (context == null || context != current.context || !tracker.isCurrent(current.generation)) {
            renderer.onContextLost()
            return
        }
        try {
            renderer.release()
            deleteNames(current)
        } catch (_: Throwable) {
            renderer.onContextLost()
            drainErrors()
        }
    }

    private fun forgetResources() {
        resources = null
        renderer.onContextLost()
    }

    private fun build(context: Any) {
        val candidate = Resources(context, tracker.current)
        try {
            candidate.program = candidate.own(RigGlObject.PROGRAM, gl.link(compositeVertexSource, compositeFragmentSource))
            candidate.opacityLocation = gl.uniformLocation(candidate.program, "opacity")
            val art = gl.uniformLocation(candidate.program, "art")
            check(candidate.opacityLocation >= 0 && art >= 0) { "Missing layered rig composite uniform" }
            gl.useProgram(candidate.program)
            gl.uniform1i(art, 0)
            candidate.vertexArray = candidate.own(RigGlObject.VERTEX_ARRAY, gl.create(RigGlObject.VERTEX_ARRAY))
            gl.bindVertexArray(candidate.vertexArray)
            candidate.vertexBuffer = candidate.own(RigGlObject.BUFFER, gl.create(RigGlObject.BUFFER))
            gl.bind(GL.GL_ARRAY_BUFFER, candidate.vertexBuffer)
            gl.bufferData(GL.GL_ARRAY_BUFFER, QUAD_BYTES, quadBuffer(FloatArray(QUAD_FLOATS)))
            gl.vertexAttribute(0)
            gl.vertexAttribute(1)
            val indexBuffer = candidate.own(RigGlObject.BUFFER, gl.create(RigGlObject.BUFFER))
            gl.bind(GL.GL_ELEMENT_ARRAY_BUFFER, indexBuffer)
            val indices = rigDirectBuffer(QUAD_INDICES.size * Short.SIZE_BYTES).asShortBuffer()
                .apply { put(QUAD_INDICES); rewind() }
            gl.bufferData(GL.GL_ELEMENT_ARRAY_BUFFER, QUAD_INDICES.size * Short.SIZE_BYTES, indices)
            gl.checkError("Creating layered rig composite pass")
            renderer.load(model)
        } catch (error: Throwable) {
            deleteNames(candidate)
            throw error
        }
        resources = candidate
    }

    private fun drawComposite(
        current: Resources,
        input: LayeredRigFrameInput,
        opacity: Float,
        corners: FloatArray,
        framebuffer: Int,
        width: Int,
        height: Int,
    ) {
        val timestampUs = nowUs()
        current.motion = current.motion.advance(input.pose, timestampUs.toDouble())
        val seconds = (timestampUs / 1_000L) / 1_000.0
        val frame = checkNotNull(renderer.draw(input.pose, seconds, current.motion.sway)) {
            "Layered rig renderer is not loaded"
        }
        gl.bind(GL.GL_DRAW_FRAMEBUFFER, framebuffer)
        gl.viewport(0, 0, width, height)
        gl.colorMask(true, true, true, true)
        for (capability in drawCapabilities) gl.enable(capability, capability == GL.GL_BLEND)
        gl.blendEquation(GL.GL_FUNC_ADD, GL.GL_FUNC_ADD)
        gl.blendFunc(GL.GL_ONE, GL.GL_ONE_MINUS_SRC_ALPHA, GL.GL_ONE, GL.GL_ONE_MINUS_SRC_ALPHA)
        gl.useProgram(current.program)
        gl.uniform1f(current.opacityLocation, opacity.coerceAtMost(1f))
        gl.bindSampler(0)
        gl.bind(GL.GL_TEXTURE_2D, frame.texture)
        gl.bindVertexArray(current.vertexArray)
        gl.bind(GL.GL_ARRAY_BUFFER, current.vertexBuffer)
        gl.bufferData(GL.GL_ARRAY_BUFFER, QUAD_BYTES, quadBuffer(quadVertices(corners, width, height)))
        gl.drawElements(QUAD_INDICES.size, GL.GL_UNSIGNED_SHORT)
        gl.checkError("Compositing layered rig")
    }

    /**
     * Runs [block] between a save and a restore of S. A failure frees owned names in the current (owning) context,
     * moves the core to `failed`, and drains GL error flags so RootEncoder's own checks do not misfire.
     */
    private inline fun guarded(block: () -> Unit): Boolean {
        val saved = try {
            saveState()
        } catch (_: Throwable) {
            failAndCleanup(null)
            return false
        }
        var failed = false
        try {
            block()
        } catch (_: Throwable) {
            failed = true
        }
        if (failed || !restoreState(saved)) {
            failAndCleanup(saved)
            return false
        }
        return true
    }

    private fun failAndCleanup(saved: SavedState?) {
        val current = resources
        resources = null
        try {
            renderer.release()
        } catch (_: Throwable) {
            renderer.onContextLost()
        }
        if (current != null) {
            try {
                deleteNames(current)
            } catch (_: Throwable) {
                // Names that cannot be deleted are forgotten; the context owns them.
            }
        }
        if (saved != null) restoreState(saved)
        drainErrors()
        setState(LayeredRigGpuState(FAILED, GPU_FAILED))
    }

    private fun failQuietly() {
        resources = null
        renderer.onContextLost()
        drainErrors()
        setState(LayeredRigGpuState(FAILED, GPU_FAILED))
    }

    private fun drainErrors() {
        repeat(MAX_ERROR_DRAIN) {
            try {
                gl.checkError("Draining layered rig GL errors")
                return
            } catch (_: Throwable) {
                // Each failed check consumes one pending error flag.
            }
        }
    }

    private fun deleteNames(current: Resources) {
        val names = current.names.asReversed().toList()
        current.names.clear()
        for ((kind, name) in names) gl.delete(kind, name)
    }

    private fun Resources.own(kind: RigGlObject, name: Int): Int {
        check(name != 0) { "Unable to allocate layered rig $kind" }
        names.add(kind to name)
        return name
    }

    private fun integer(name: Int) = gl.integers(name, 1)[0]

    private fun saveState(): SavedState {
        val drawFramebuffer = integer(GL.GL_DRAW_FRAMEBUFFER_BINDING)
        val viewport = gl.integers(GL.GL_VIEWPORT, 4).copyOf()
        val colorMask = gl.integers(GL.GL_COLOR_WRITEMASK, 4).copyOf()
        val enabled = BooleanArray(drawCapabilities.size) { gl.enabled(drawCapabilities[it]) }
        val blend = IntArray(blendParameters.size) { integer(blendParameters[it]) }
        val vertexArray = integer(GL.GL_VERTEX_ARRAY_BINDING)
        val program = integer(GL.GL_CURRENT_PROGRAM)
        val arrayBuffer = integer(GL.GL_ARRAY_BUFFER_BINDING)
        val unpack = IntArray(unpackStore.size) { integer(unpackStore[it]) }
        val unpackBuffer = integer(GL.GL_PIXEL_UNPACK_BUFFER_BINDING)
        val activeTexture = integer(GL.GL_ACTIVE_TEXTURE)
        val texture0: Int
        val sampler: Int
        try {
            gl.activeTexture(GL.GL_TEXTURE0)
            texture0 = integer(GL.GL_TEXTURE_BINDING_2D)
            sampler = integer(GL.GL_SAMPLER_BINDING)
        } catch (error: Throwable) {
            // The unit switch above already happened: put the caller's active texture unit back before failing.
            attempt { gl.activeTexture(activeTexture) }
            throw error
        }
        return SavedState(
            drawFramebuffer, viewport, colorMask, enabled, blend, activeTexture, texture0, sampler,
            vertexArray, program, arrayBuffer, unpack, unpackBuffer,
        )
    }

    private fun restoreState(saved: SavedState): Boolean {
        var restored = true
        fun restore(block: () -> Unit) {
            if (!attempt(block)) restored = false
        }

        restore { gl.useProgram(saved.program) }
        restore { gl.bindVertexArray(saved.vertexArray) }
        restore { gl.bind(GL.GL_ARRAY_BUFFER, saved.arrayBuffer) }
        restore { gl.bind(GL.GL_DRAW_FRAMEBUFFER, saved.drawFramebuffer) }
        restore { gl.viewport(saved.viewport[0], saved.viewport[1], saved.viewport[2], saved.viewport[3]) }
        restore {
            gl.colorMask(saved.colorMask[0] != 0, saved.colorMask[1] != 0, saved.colorMask[2] != 0, saved.colorMask[3] != 0)
        }
        drawCapabilities.forEachIndexed { index, capability -> restore { gl.enable(capability, saved.enabled[index]) } }
        restore { gl.blendEquation(saved.blend[0], saved.blend[1]) }
        restore { gl.blendFunc(saved.blend[2], saved.blend[3], saved.blend[4], saved.blend[5]) }
        unpackStore.forEachIndexed { index, name -> restore { gl.pixelStore(name, saved.unpack[index]) } }
        restore { gl.bind(GL.GL_PIXEL_UNPACK_BUFFER, saved.unpackBuffer) }
        restore { gl.bindSampler(saved.sampler) }
        restore {
            gl.activeTexture(GL.GL_TEXTURE0)
            gl.bind(GL.GL_TEXTURE_2D, saved.texture0)
        }
        restore { gl.activeTexture(saved.activeTexture) }
        restore { gl.checkError("Restoring layered rig GL state") }
        return restored
    }

    private inline fun attempt(block: () -> Unit): Boolean =
        try {
            block()
            true
        } catch (_: Throwable) {
            false
        }

    private fun setState(next: LayeredRigGpuState) {
        if (state == next) return
        state = next
        try {
            onStateChanged(next)
        } catch (_: Throwable) {
            // Reporting is best effort and must never break the GL thread.
        }
    }

    private companion object {
        const val PENDING = "pending"
        const val READY = "ready"
        const val FAILED = "failed"
        const val RELEASED = "released"
        const val NONE = "none"
        const val GPU_FAILED = "E_RIG_GPU_FAILED"
        const val GPU_UNSUPPORTED = "E_RIG_GPU_UNSUPPORTED"
        const val MAX_ERROR_DRAIN = 8
        const val QUAD_FLOATS = 16
        const val QUAD_BYTES = QUAD_FLOATS * 4
        val QUAD_INDICES = shortArrayOf(0, 1, 2, 0, 2, 3)

        val drawCapabilities = intArrayOf(
            GL.GL_BLEND, GL.GL_SCISSOR_TEST, GL.GL_DEPTH_TEST, GL.GL_STENCIL_TEST,
            GL.GL_CULL_FACE, GL.GL_DITHER, GL.GL_RASTERIZER_DISCARD,
            GL.GL_SAMPLE_ALPHA_TO_COVERAGE, GL.GL_SAMPLE_COVERAGE,
        )
        val blendParameters = intArrayOf(
            GL.GL_BLEND_EQUATION_RGB, GL.GL_BLEND_EQUATION_ALPHA, GL.GL_BLEND_SRC_RGB,
            GL.GL_BLEND_DST_RGB, GL.GL_BLEND_SRC_ALPHA, GL.GL_BLEND_DST_ALPHA,
        )
        val unpackStore = intArrayOf(
            GL.GL_UNPACK_ALIGNMENT, GL.GL_UNPACK_ROW_LENGTH, GL.GL_UNPACK_SKIP_PIXELS, GL.GL_UNPACK_SKIP_ROWS,
        )

        /**
         * Interleaved (x, y, u, v) in clip space for corners [TL, TR, BR, BL]. The rig frame texture has its
         * origin at the bottom-left (v = 1 at the top of the art), so the image top maps to v = 1.
         */
        fun quadVertices(corners: FloatArray, width: Int, height: Int): FloatArray {
            val uv = floatArrayOf(0f, 1f, 1f, 1f, 1f, 0f, 0f, 0f)
            val out = FloatArray(QUAD_FLOATS)
            for (corner in 0 until 4) {
                out[corner * 4] = corners[corner * 2] / width * 2f - 1f
                out[corner * 4 + 1] = 1f - corners[corner * 2 + 1] / height * 2f
                out[corner * 4 + 2] = uv[corner * 2]
                out[corner * 4 + 3] = uv[corner * 2 + 1]
            }
            return out
        }

        fun quadBuffer(values: FloatArray) = rigDirectBuffer(QUAD_BYTES).asFloatBuffer().apply { put(values); rewind() }

        val compositeVertexSource = """
            #version 300 es
            precision highp float;
            layout(location = 0) in vec2 position;
            layout(location = 1) in vec2 uv;
            out vec2 texCoord;

            void main() {
                gl_Position = vec4(position, 0.0, 1.0);
                texCoord = uv;
            }
        """.trimIndent()

        val compositeFragmentSource = """
            #version 300 es
            precision mediump float;
            in vec2 texCoord;
            uniform sampler2D art;
            uniform float opacity;
            out vec4 color;

            void main() {
                color = texture(art, texCoord) * opacity;
            }
        """.trimIndent()
    }
}
