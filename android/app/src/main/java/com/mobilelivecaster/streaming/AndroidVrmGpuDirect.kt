package com.mobilelivecaster.streaming

import android.graphics.Bitmap
import android.graphics.ColorSpace
import android.hardware.HardwareBuffer
import android.opengl.EGL14 as EGL
import android.opengl.EGLConfig
import android.opengl.GLES30 as GL
import androidx.annotation.Keep
import androidx.annotation.RequiresApi
import com.google.android.filament.Engine
import com.google.android.filament.Fence
import com.google.android.filament.RenderTarget
import com.google.android.filament.Renderer
import com.google.android.filament.SwapChain
import com.google.android.filament.Texture
import com.google.android.filament.View
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Worker-local. A missed pose never changes ownership of an already published frame. */
internal class VrmGpuPolicy(enabled: Boolean, sdk: Int, hardwareCanvas: Boolean) {
    private var available = enabled && sdk >= 29 && hardwareCanvas

    fun <T> initialize(create: () -> T): T? {
        if (!available) return null
        return runCatching(create).onFailure { available = false }.getOrNull()
    }

    fun <T> render(hardwareCanvas: Boolean, gpu: () -> T?, cpu: () -> T): T {
        if (available && hardwareCanvas) {
            try {
                gpu()?.let { return it }
            } catch (_: VrmGpuSessionFailure) {
                available = false
            } catch (_: LinkageError) {
                available = false
            } catch (_: RuntimeException) {
                // Allocation, beginFrame, proof or wrapping failure: retry only this pose.
            } catch (_: OutOfMemoryError) {
                // A HardwareBuffer allocation may fail independently of the CPU path.
            }
        }
        return cpu()
    }
}

internal class VrmGpuSessionFailure : RuntimeException()

/** Run all registered releases, including when acquisition stops partway through. */
internal class VrmGpuResources : AutoCloseable {
    private val actions = ArrayDeque<() -> Unit>()
    fun defer(action: () -> Unit) = actions.addFirst(action)
    override fun close() {
        var failure: Throwable? = null
        while (actions.isNotEmpty()) {
            runCatching(actions.removeFirst()).onFailure { if (failure == null) failure = it }
        }
        failure?.let { throw it }
    }
}

@Keep
private object VrmGpuNative {
    init { System.loadLibrary("livecaster_vrm_gpu") }
    external fun bind(buffer: HardwareBuffer, image: LongArray): Int
    external fun destroy(image: Long): Boolean
}

@RequiresApi(29)
internal class AndroidVrmGpuDirect(private val width: Int, private val height: Int) : AutoCloseable {
    private val gl = AndroidLayeredRigGl
    private val display = EGL.eglGetDisplay(EGL.EGL_DEFAULT_DISPLAY)
    private var context = EGL.EGL_NO_CONTEXT
    private var surface = EGL.EGL_NO_SURFACE
    private val owned = VrmGpuResources()
    private val usage = HardwareBuffer.USAGE_GPU_COLOR_OUTPUT or HardwareBuffer.USAGE_GPU_SAMPLED_IMAGE
    private var program = 0
    private var proofFbo = 0
    private val result = ByteBuffer.allocateDirect(16).order(ByteOrder.nativeOrder()).asIntBuffer()

    fun createEngine(): Engine {
        val version = IntArray(2)
        check(display != EGL.EGL_NO_DISPLAY && EGL.eglInitialize(display, version, 0, version, 1))
        val extensions = EGL.eglQueryString(display, EGL.EGL_EXTENSIONS).split(' ')
        check(extensions.containsAll(listOf("EGL_KHR_image_base", "EGL_ANDROID_image_native_buffer",
            "EGL_ANDROID_get_native_client_buffer")))
        val configs = arrayOfNulls<EGLConfig>(1)
        val count = IntArray(1)
        val attrs = intArrayOf(EGL.EGL_RENDERABLE_TYPE, 0x40, EGL.EGL_SURFACE_TYPE, EGL.EGL_PBUFFER_BIT,
            EGL.EGL_RED_SIZE, 8, EGL.EGL_GREEN_SIZE, 8, EGL.EGL_BLUE_SIZE, 8, EGL.EGL_ALPHA_SIZE, 8, EGL.EGL_NONE)
        check(EGL.eglChooseConfig(display, attrs, 0, configs, 0, 1, count, 0) && count[0] > 0)
        context = EGL.eglCreateContext(display, configs[0], EGL.EGL_NO_CONTEXT,
            intArrayOf(EGL.EGL_CONTEXT_CLIENT_VERSION, 3, EGL.EGL_NONE), 0)
        check(context != EGL.EGL_NO_CONTEXT)
        surface = EGL.eglCreatePbufferSurface(display, configs[0],
            intArrayOf(EGL.EGL_WIDTH, 1, EGL.EGL_HEIGHT, 1, EGL.EGL_NONE), 0)
        check(surface != EGL.EGL_NO_SURFACE)
        makeCurrent()
        check(gl.supportsGles3() && "GL_OES_EGL_image" in GL.glGetString(GL.GL_EXTENSIONS).split(' '))
        check(HardwareBuffer.isSupported(width, height, HardwareBuffer.RGBA_8888, 1, usage))
        program = gl.link(VERTEX, FRAGMENT)
        owned.defer { gl.delete(RigGlObject.PROGRAM, program) }
        val proofTexture = texture(owned)
        GL.glTexStorage2D(GL.GL_TEXTURE_2D, 1, GL.GL_RGBA8UI, 1, 1)
        proofFbo = framebuffer(owned, proofTexture)
        // Exercise the actual format, transparent clear, integer read and wrap before sharing.
        val probe = publish { texture ->
            check(prove(texture) == AndroidVrmAlphaProof(0, 0))
            // A blank read alone would also pass with a broken sampler. Exercise a known
            // nonzero byte at both sides of the visibility boundary on this same import.
            var measured = AndroidVrmAlphaProof(0, 0)
            for (alpha in VRM_ALPHA_THRESHOLD..VRM_ALPHA_THRESHOLD + 1) {
                VrmGpuResources().use { temporary ->
                    framebuffer(temporary, texture)
                    GL.glClearColor(0f, 0f, 0f, alpha / 255f)
                    GL.glClear(GL.GL_COLOR_BUFFER_BIT)
                }
                val expected = if (alpha == VRM_ALPHA_THRESHOLD) 0 else MIN_VISIBLE_PIXEL_SAMPLES
                measured = prove(texture)
                check(measured == AndroidVrmAlphaProof(expected, alpha))
            }
            measured
        }
        probe.first.recycle()
        return Engine.Builder().backend(Engine.Backend.OPENGL).sharedContext(context).build()
    }

    private fun makeCurrent() {
        if (!EGL.eglMakeCurrent(display, surface, surface, context)) throw VrmGpuSessionFailure()
    }

    private fun texture(resources: VrmGpuResources): Int {
        val name = gl.create(RigGlObject.TEXTURE)
        check(name != 0)
        resources.defer { gl.delete(RigGlObject.TEXTURE, name) }
        GL.glBindTexture(GL.GL_TEXTURE_2D, name)
        GL.glTexParameteri(GL.GL_TEXTURE_2D, GL.GL_TEXTURE_MIN_FILTER, GL.GL_NEAREST)
        GL.glTexParameteri(GL.GL_TEXTURE_2D, GL.GL_TEXTURE_MAG_FILTER, GL.GL_NEAREST)
        return name
    }

    private fun framebuffer(resources: VrmGpuResources, texture: Int): Int {
        val name = gl.create(RigGlObject.FRAMEBUFFER)
        check(name != 0)
        resources.defer { gl.delete(RigGlObject.FRAMEBUFFER, name) }
        GL.glBindFramebuffer(GL.GL_FRAMEBUFFER, name)
        gl.attachColorTexture(texture)
        check(gl.framebufferStatus() == GL.GL_FRAMEBUFFER_COMPLETE)
        return name
    }

    private fun publish(draw: (Int) -> AndroidVrmAlphaProof): Pair<Bitmap, AndroidVrmAlphaProof> {
        makeCurrent()
        return HardwareBuffer.create(width, height, HardwareBuffer.RGBA_8888, 1, usage).use { buffer ->
            val resources = VrmGpuResources()
            val proof = try {
                val image = LongArray(1)
                resources.defer { if (image[0] != 0L) check(VrmGpuNative.destroy(image[0])) }
                val name = texture(resources)
                val status = VrmGpuNative.bind(buffer, image)
                check(status == 0) { "VRM EGL import failed ($status)" }
                VrmGpuResources().use { temporary ->
                    framebuffer(temporary, name)
                    GL.glClearColor(0f, 0f, 0f, 0f)
                    GL.glClear(GL.GL_COLOR_BUFFER_BIT)
                    GL.glBindFramebuffer(GL.GL_FRAMEBUFFER, 0)
                    GL.glBindTexture(GL.GL_TEXTURE_2D, 0)
                    GL.glFinish()
                    gl.checkError("VRM transparent clear")
                }
                draw(name)
            } finally {
                // On a driver timeout keep this single import alive until engine destruction.
                if (pendingRetirement) {
                    owned.defer { resources.close() }
                    // A failed drain may otherwise be suppressed by an earlier pose exception.
                    throw VrmGpuSessionFailure()
                }
                resources.close()
            }
            // The bitmap takes its own reference. Never re-import or recycle a published allocation.
            val bitmap = checkNotNull(Bitmap.wrapHardwareBuffer(buffer, ColorSpace.get(ColorSpace.Named.SRGB)))
            check(bitmap.config == Bitmap.Config.HARDWARE && !bitmap.isMutable)
            bitmap to proof
        }
    }

    private var pendingRetirement = false

    fun render(engine: Engine, renderer: Renderer, view: View, chain: SwapChain) = publish { name ->
        VrmGpuResources().use { resources ->
            renderInto(name, resources, engine, renderer, view, chain)
        }
    }

    private fun renderInto(name: Int, resources: VrmGpuResources, engine: Engine, renderer: Renderer,
                           view: View, chain: SwapChain): AndroidVrmAlphaProof {
        // Filament destroys wrappers asynchronously. Drain those commands before deleting the GL name.
        pendingRetirement = true
        resources.defer {
            if (!engine.flushAndWait(TIMEOUT_NS)) throw VrmGpuSessionFailure()
            pendingRetirement = false
        }
        fun builder() = Texture.Builder().width(width).height(height).levels(1).samples(1)
            .sampler(Texture.Sampler.SAMPLER_2D)
        val color = builder().format(Texture.InternalFormat.RGBA8)
            .usage(Texture.Usage.COLOR_ATTACHMENT or Texture.Usage.SAMPLEABLE)
            .importTexture(name.toLong() and 0xffffffffL).build(engine)
        resources.defer { engine.destroyTexture(color) }
        val depth = builder().format(Texture.InternalFormat.DEPTH24)
            .usage(Texture.Usage.DEPTH_ATTACHMENT).build(engine)
        resources.defer { engine.destroyTexture(depth) }
        val target = RenderTarget.Builder().texture(RenderTarget.AttachmentPoint.COLOR, color)
            .texture(RenderTarget.AttachmentPoint.DEPTH, depth).build(engine)
        resources.defer { engine.destroyRenderTarget(target) }
        resources.defer { view.setRenderTarget(null) }
        view.setRenderTarget(target)
        check(renderer.beginFrame(chain, System.nanoTime()))
        try {
            renderer.render(view)
        } finally {
            renderer.endFrame()
        }
        val fence = engine.createFence()
        try {
            if (fence.wait(Fence.Mode.FLUSH, TIMEOUT_NS) != Fence.FenceStatus.CONDITION_SATISFIED)
                throw VrmGpuSessionFailure()
        } finally {
            engine.destroyFence(fence)
        }
        return prove(name).also { check(it.proven) }
    }

    private fun prove(name: Int): AndroidVrmAlphaProof {
        GL.glBindFramebuffer(GL.GL_FRAMEBUFFER, proofFbo)
        GL.glViewport(0, 0, 1, 1)
        GL.glClearBufferuiv(GL.GL_COLOR, 0, intArrayOf(0, 0, 0, 0), 0)
        GL.glUseProgram(program)
        GL.glActiveTexture(GL.GL_TEXTURE0)
        GL.glBindTexture(GL.GL_TEXTURE_2D, name)
        // Sampling state may have changed while the shared name was bound in Filament.
        GL.glTexParameteri(GL.GL_TEXTURE_2D, GL.GL_TEXTURE_MIN_FILTER, GL.GL_NEAREST)
        GL.glDrawArrays(GL.GL_TRIANGLES, 0, 3)
        result.put(3, 0)
        GL.glReadPixels(0, 0, 1, 1, GL.GL_RGBA_INTEGER, GL.GL_UNSIGNED_INT, result)
        gl.checkError("VRM proof")
        check(result[3] == 1)
        return AndroidVrmAlphaProof(result[0], result[1])
    }

    override fun close() {
        try {
            owned.close()
        } finally {
            // The process-wide display is shared with other renderers.
            if (context != EGL.EGL_NO_CONTEXT) {
                EGL.eglMakeCurrent(display, EGL.EGL_NO_SURFACE, EGL.EGL_NO_SURFACE, EGL.EGL_NO_CONTEXT)
                if (surface != EGL.EGL_NO_SURFACE) EGL.eglDestroySurface(display, surface)
                EGL.eglDestroyContext(display, context)
                EGL.eglReleaseThread()
            }
        }
    }

    private companion object {
        const val TIMEOUT_NS = 3_000_000_000L
        const val VERTEX = """#version 300 es
void main() {
    vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
    gl_Position = vec4(p, 0.0, 1.0);
}"""
        const val FRAGMENT = """#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D avatar;
layout(location=0) out highp uvec4 proof;
uint alphaAt(ivec2 p) { return uint(texelFetch(avatar, p, 0).a * 255.0 + 0.5); }
void main() {
    ivec2 size = textureSize(avatar, 0);
    ivec2 last = size - 1;
    uint corner = max(max(alphaAt(ivec2(0)), alphaAt(last)),
                      max(alphaAt(ivec2(last.x, 0)), alphaAt(ivec2(0, last.y))));
    uint visible = 0u;
    for (int i = 0; i < size.x * size.y; i += $PIXEL_SAMPLE_STEP) {
        if (alphaAt(ivec2(i % size.x, last.y - i / size.x)) > ${VRM_ALPHA_THRESHOLD}u) {
            if (++visible >= ${MIN_VISIBLE_PIXEL_SAMPLES}u) break;
        }
    }
    proof = uvec4(visible, corner, 0u, 1u);
}"""
    }
}
