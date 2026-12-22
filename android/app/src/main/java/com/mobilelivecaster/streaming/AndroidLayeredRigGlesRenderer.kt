package com.mobilelivecaster.streaming

import android.opengl.GLES30 as GL

/** All GPU operations run on the thread where the owning EGL context is current. */
internal class AndroidLayeredRigGlesRenderer(private val gl: LayeredRigGl = AndroidLayeredRigGl) {
    /** Bottom-left texture origin (v = 1 at the top). Draw overwrites it. Load and release invalidate it. */
    data class Frame(val texture: Int, val width: Int, val height: Int)

    private data class Layer(
        val id: String, val rect: RigRect, val motion: RigLayerMotion, val swayDepth: Double,
        val vao: Int, val texture: Int, val count: Int,
    )

    private class Resources(val context: Any) {
        val names = mutableListOf<Pair<RigGlObject, Int>>()
        var program = 0
        var framebuffer = 0
        lateinit var frame: Frame
        lateinit var anchors: RigAnchors
        lateinit var uniforms: Map<String, Int>
        lateinit var layers: List<Layer>
        var rendered = false
    }

    private var resources: Resources? = null

    /** Publishes a model only after every GL allocation and upload succeeds. */
    fun load(model: AndroidLayeredRigModel, width: Int = model.width, height: Int = model.height) {
        val context = checkNotNull(gl.context()) { "A current EGL context is required" }
        check(gl.supportsGles3()) { "GLES 3.0 is required" }
        requireProgramCanChange()
        release()
        gl.checkError("Before loading layered rig")
        val limit = integer(GL.GL_MAX_TEXTURE_SIZE)
        val viewportLimit = gl.integers(GL.GL_MAX_VIEWPORT_DIMS, 2)
        require(width in 1..minOf(limit, viewportLimit[0]) && height in 1..minOf(limit, viewportLimit[1]))
        require(model.layers.all { it.rect.width <= limit && it.rect.height <= limit })

        val candidate = Resources(context)
        try {
            val vao = integer(GL.GL_VERTEX_ARRAY_BINDING)
            val program = integer(GL.GL_CURRENT_PROGRAM)
            val arrayBuffer = integer(GL.GL_ARRAY_BUFFER_BINDING)
            val framebuffer = integer(GL.GL_DRAW_FRAMEBUFFER_BINDING)
            try {
                withTextureUnitZero {
                    withPixelTransfer(GL.GL_PIXEL_UNPACK_BUFFER, GL.GL_PIXEL_UNPACK_BUFFER_BINDING, unpackStore) {
                        candidate.program = candidate.own(RigGlObject.PROGRAM, gl.link(vertexSource, fragmentSource))
                        candidate.uniforms = uniformNames.associateWith { name ->
                            gl.uniformLocation(candidate.program, name).also {
                                check(it >= 0) { "Missing layered rig uniform $name" }
                            }
                        }
                        val texture = candidate.texture(width, height)
                        candidate.framebuffer = candidate.create(RigGlObject.FRAMEBUFFER)
                        gl.bind(GL.GL_DRAW_FRAMEBUFFER, candidate.framebuffer)
                        gl.attachColorTexture(texture)
                        check(gl.framebufferStatus() == GL.GL_FRAMEBUFFER_COMPLETE) { "Incomplete layered rig framebuffer" }
                        gl.checkError("Creating layered rig framebuffer")
                        candidate.frame = Frame(texture, width, height)
                        candidate.anchors = model.anchors
                        candidate.layers = model.layers.map { candidate.upload(it) }
                        initializeUniforms(candidate, model.width, model.height)
                    }
                }
            } finally {
                gl.useProgram(program)
                gl.bind(GL.GL_DRAW_FRAMEBUFFER, framebuffer)
                gl.bindVertexArray(vao)
                gl.bind(GL.GL_ARRAY_BUFFER, arrayBuffer)
            }
        } catch (error: Throwable) {
            candidate.delete()
            throw error
        }
        resources = candidate
    }

    fun draw(pose: AndroidLayeredRigPose, seconds: Double = 0.0, sway: RigSway = RigSway.zero): Frame? {
        val current = resources ?: return null
        current.requireContext()
        current.rendered = false
        requireProgramCanChange()

        val framebuffer = integer(GL.GL_DRAW_FRAMEBUFFER_BINDING)
        val viewport = gl.integers(GL.GL_VIEWPORT, 4)
        val colorMask = gl.integers(GL.GL_COLOR_WRITEMASK, 4)
        val vao = integer(GL.GL_VERTEX_ARRAY_BINDING)
        val program = integer(GL.GL_CURRENT_PROGRAM)
        val enabled = drawCapabilities.map(gl::enabled)
        val blend = blendParameters.map(::integer)
        try {
            withTextureUnitZero {
                val sampler = integer(GL.GL_SAMPLER_BINDING)
                try {
                    gl.bindSampler(0)
                    gl.bind(GL.GL_DRAW_FRAMEBUFFER, current.framebuffer)
                    gl.viewport(0, 0, current.frame.width, current.frame.height)
                    drawCapabilities.forEach { gl.enable(it, it == GL.GL_BLEND) }
                    gl.colorMask(true, true, true, true)
                    gl.blendEquation(GL.GL_FUNC_ADD, GL.GL_FUNC_ADD)
                    gl.blendFunc(GL.GL_ONE, GL.GL_ONE_MINUS_SRC_ALPHA, GL.GL_ONE, GL.GL_ONE_MINUS_SRC_ALPHA)
                    gl.clearColorBuffer()
                    drawLayers(current, pose, seconds, sway)
                    gl.checkError("Drawing layered rig")
                } finally {
                    gl.bindSampler(sampler)
                }
            }
        } finally {
            gl.useProgram(program)
            gl.bindVertexArray(vao)
            gl.blendEquation(blend[0], blend[1])
            gl.blendFunc(blend[2], blend[3], blend[4], blend[5])
            drawCapabilities.forEachIndexed { i, capability -> gl.enable(capability, enabled[i]) }
            gl.colorMask(colorMask[0] != 0, colorMask[1] != 0, colorMask[2] != 0, colorMask[3] != 0)
            gl.viewport(viewport[0], viewport[1], viewport[2], viewport[3])
            gl.bind(GL.GL_DRAW_FRAMEBUFFER, framebuffer)
        }
        current.rendered = true
        return current.frame
    }

    /** CPU output boundary. Convert GL's bottom-up rows to top-down premultiplied RGBA8. */
    fun readRgbaTopDown(): ByteArray? {
        val current = resources ?: return null
        current.requireContext()
        if (!current.rendered) return null
        val (_, width, height) = current.frame
        val rowBytes = Math.multiplyExact(width, 4)
        val buffer = rigDirectBuffer(Math.multiplyExact(rowBytes, height))
        val drawFramebuffer = integer(GL.GL_DRAW_FRAMEBUFFER_BINDING)
        val readFramebuffer = integer(GL.GL_READ_FRAMEBUFFER_BINDING)
        try {
            // Some GLES 3.0 drivers validate the draw binding too, so an incomplete caller FBO there raises 0x506.
            gl.bind(GL.GL_DRAW_FRAMEBUFFER, current.framebuffer)
            gl.bind(GL.GL_READ_FRAMEBUFFER, current.framebuffer)
            withPixelTransfer(GL.GL_PIXEL_PACK_BUFFER, GL.GL_PIXEL_PACK_BUFFER_BINDING, packStore) {
                gl.readPixels(width, height, buffer)
                gl.checkError("Reading layered rig framebuffer")
            }
        } finally {
            gl.bind(GL.GL_READ_FRAMEBUFFER, readFramebuffer)
            gl.bind(GL.GL_DRAW_FRAMEBUFFER, drawFramebuffer)
        }
        val pixels = ByteArray(buffer.capacity())
        for (y in 0 until height) {
            buffer.position((height - 1 - y) * rowBytes)
            buffer.get(pixels, y * rowBytes, rowBytes)
        }
        return pixels
    }

    /** Release with the live owner current before retiring it or switching to another live context. */
    fun release() {
        val current = resources ?: return
        current.requireContext()
        current.delete()
        resources = null
    }

    /** Forget names after EGL context loss or destruction of the owning share group. */
    fun onContextLost() {
        resources = null
    }

    private fun Resources.requireContext() {
        check(gl.context() == context) { "The owning EGL context is not current" }
    }

    private fun Resources.own(kind: RigGlObject, name: Int): Int {
        check(name != 0) { "Unable to allocate layered rig $kind" }
        names.add(kind to name)
        return name
    }

    private fun Resources.create(kind: RigGlObject) = own(kind, gl.create(kind))

    private fun Resources.delete() {
        for ((kind, name) in names.asReversed()) gl.delete(kind, name)
    }

    private fun Resources.texture(width: Int, height: Int, rgba: ByteArray? = null): Int {
        val name = create(RigGlObject.TEXTURE)
        gl.bind(GL.GL_TEXTURE_2D, name)
        gl.textureImage(width, height, rgba?.let { rigDirectBuffer(it.size).apply { put(it); rewind() } })
        return name
    }

    private fun Resources.upload(layer: RigLayer): Layer {
        val vao = create(RigGlObject.VERTEX_ARRAY)
        gl.bindVertexArray(vao)
        gl.bind(GL.GL_ARRAY_BUFFER, create(RigGlObject.BUFFER))
        val vertexBytes = layer.vertices.size * Float.SIZE_BYTES
        val vertices = rigDirectBuffer(vertexBytes).asFloatBuffer().apply { put(layer.vertices); rewind() }
        gl.bufferData(GL.GL_ARRAY_BUFFER, vertexBytes, vertices)
        gl.vertexAttribute(0)
        gl.vertexAttribute(1)
        gl.bind(GL.GL_ELEMENT_ARRAY_BUFFER, create(RigGlObject.BUFFER))
        val indexBytes = layer.indices.size * Short.SIZE_BYTES
        val indices = rigDirectBuffer(indexBytes).asShortBuffer().apply { put(layer.indices); rewind() }
        gl.bufferData(GL.GL_ELEMENT_ARRAY_BUFFER, indexBytes, indices)
        val texture = texture(layer.rect.width, layer.rect.height, layer.rgba)
        gl.checkError("Uploading layered rig layer ${layer.id}")
        return Layer(layer.id, layer.rect, layer.motion, layer.swayDepth, vao, texture, layer.indices.size)
    }

    private fun initializeUniforms(current: Resources, width: Int, height: Int) {
        val u = current.uniforms
        val anchors = current.anchors
        gl.useProgram(current.program)
        gl.uniform1i(u.getValue("art"), 0)
        gl.uniform2f(u.getValue("face"), anchors.face.x, anchors.face.y)
        gl.uniform2f(u.getValue("neck"), anchors.neck.x, anchors.neck.y)
        gl.uniform4f(u.getValue("frame"), 0f, 0f, width.toFloat(), height.toFloat())
        gl.checkError("Initializing layered rig uniforms")
    }

    private fun drawLayers(current: Resources, pose: AndroidLayeredRigPose, seconds: Double, sway: RigSway) {
        val u = current.uniforms
        val anchors = current.anchors
        gl.useProgram(current.program)
        gl.uniform3f(u.getValue("pose"), pose.headYaw, pose.headPitch, pose.rollRadians)
        gl.uniform1f(u.getValue("breathe"), pose.breathingOffset(seconds))
        val swayLocation = u.getValue("sway")
        val activeSway = sway.isFinite && !sway.isZero
        if (!activeSway) gl.uniform4f(swayLocation, 0f, 0f, 0f, 0f)
        for (layer in current.layers) {
            val motion = layer.motion
            val expression = pose.expression(motion, anchors)
            gl.uniform3f(u.getValue("layer"), motion.headWeight, motion.depth, motion.followsBreath)
            gl.uniform4f(u.getValue("expression"), expression.pivot, expression.scale, expression.drop, expression.opacity)
            if (activeSway) {
                val (dx, dy, rootY, invSpan) =
                    computeRigLayerSway(layer.id, layer.swayDepth, layer.rect, anchors.swayNeckY, sway)
                gl.uniform4f(swayLocation, dx, dy, rootY, invSpan)
            }
            gl.bind(GL.GL_TEXTURE_2D, layer.texture)
            gl.bindVertexArray(layer.vao)
            gl.drawElements(layer.count, GL.GL_UNSIGNED_SHORT)
        }
    }

    private fun requireProgramCanChange() {
        check(integer(GL.GL_TRANSFORM_FEEDBACK_ACTIVE) == 0 || integer(GL.GL_TRANSFORM_FEEDBACK_PAUSED) != 0) {
            "Pause transform feedback before using the layered rig"
        }
    }

    private fun integer(name: Int) = gl.integers(name, 1)[0]

    private inline fun withTextureUnitZero(block: () -> Unit) {
        val unit = integer(GL.GL_ACTIVE_TEXTURE)
        gl.activeTexture(GL.GL_TEXTURE0)
        val texture = integer(GL.GL_TEXTURE_BINDING_2D)
        try {
            block()
        } finally {
            gl.bind(GL.GL_TEXTURE_2D, texture)
            gl.activeTexture(unit)
        }
    }

    private inline fun withPixelTransfer(target: Int, binding: Int, store: IntArray, block: () -> Unit) {
        val buffer = integer(binding)
        val previous = store.map(::integer)
        try {
            gl.bind(target, 0)
            store.forEachIndexed { index, name -> gl.pixelStore(name, if (index == 0) 4 else 0) }
            block()
        } finally {
            store.forEachIndexed { index, name -> gl.pixelStore(name, previous[index]) }
            gl.bind(target, buffer)
        }
    }

    companion object {
        private val uniformNames = listOf("frame", "face", "neck", "pose", "layer", "expression", "breathe", "sway", "art")
        private val drawCapabilities = intArrayOf(
            GL.GL_BLEND, GL.GL_SCISSOR_TEST, GL.GL_DEPTH_TEST, GL.GL_STENCIL_TEST,
            GL.GL_CULL_FACE, GL.GL_DITHER, GL.GL_RASTERIZER_DISCARD,
            GL.GL_SAMPLE_ALPHA_TO_COVERAGE, GL.GL_SAMPLE_COVERAGE,
        )
        private val blendParameters = intArrayOf(
            GL.GL_BLEND_EQUATION_RGB, GL.GL_BLEND_EQUATION_ALPHA, GL.GL_BLEND_SRC_RGB,
            GL.GL_BLEND_DST_RGB, GL.GL_BLEND_SRC_ALPHA, GL.GL_BLEND_DST_ALPHA,
        )
        private val unpackStore = intArrayOf(
            GL.GL_UNPACK_ALIGNMENT, GL.GL_UNPACK_ROW_LENGTH, GL.GL_UNPACK_SKIP_PIXELS, GL.GL_UNPACK_SKIP_ROWS,
        )
        private val packStore = intArrayOf(
            GL.GL_PACK_ALIGNMENT, GL.GL_PACK_ROW_LENGTH, GL.GL_PACK_SKIP_PIXELS, GL.GL_PACK_SKIP_ROWS,
        )

        internal val vertexSource = """
            #version 300 es
            precision highp float;
            layout(location = 0) in vec2 position;
            layout(location = 1) in vec2 uv;
            uniform vec4 frame;
            uniform vec2 face;
            uniform vec2 neck;
            uniform vec3 pose;
            uniform vec3 layer;
            uniform vec4 expression;
            uniform float breathe;
            uniform vec4 sway;
            out vec2 texCoord;

            void main() {
                vec2 p = position;
                p.y = expression.x + (p.y - expression.x) * expression.y + expression.z;
                float headWeight = layer.x;
                float depth = layer.y;
                float height = clamp((neck.y - position.y) / (neck.y - face.y), 0.0, 1.5);
                float lateral = clamp((p.x - face.x) / 78.0, -1.3, 1.3);
                float influence = mix(0.56, 1.0, smoothstep(0.0, 1.15, height));
                p.x += pose.x * headWeight * influence * (1.9 + 5.4 * depth - 2.7 * lateral * lateral);
                p.y += pose.y * headWeight * influence * (2.1 + 4.0 * depth - 1.7 * height * height);
                p.y += pose.x * headWeight * lateral * height * 1.2;
                float roll = pose.z * headWeight;
                float c = cos(roll), s = sin(roll);
                p = neck + mat2(c, s, -s, c) * (p - neck);
                p.y += breathe * layer.z * (1.0 - smoothstep(neck.y, neck.y + 280.0, position.y));
                if (any(notEqual(sway.xy, vec2(0.0)))) {
                    float t = clamp((position.y - sway.z) * sway.w, 0.0, 1.0);
                    p.xy += sway.xy * (t * t * (3.0 - 2.0 * t));
                }
                vec2 normalized = (p - frame.xy) / frame.zw;
                gl_Position = vec4(normalized * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
                texCoord = uv;
            }
        """.trimIndent()

        internal val fragmentSource = """
            #version 300 es
            precision highp float;
            in vec2 texCoord;
            uniform sampler2D art;
            uniform vec4 expression;
            out vec4 color;

            void main() {
                color = texture(art, texCoord) * expression.w;
            }
        """.trimIndent()
    }
}
