package com.mobilelivecaster.streaming

import android.graphics.Bitmap
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLContext
import android.opengl.EGLDisplay
import android.opengl.EGLSurface
import java.nio.ByteBuffer

/**
 * Production worker backend: a private ES3 context on a 1x1 pbuffer renders into the renderer's own framebuffer
 * and reads back into a brand-new ARGB_8888 (premultiplied) Bitmap per frame. Published bitmaps are never reused.
 * Every method runs on the coordinator worker thread.
 */
internal class AndroidLayeredRigEglFrameBackend(
    private val width: Int,
    private val height: Int,
    private val gl: LayeredRigGl = AndroidLayeredRigGl,
) : LayeredRigFrameBackend<Bitmap> {
    private var display: EGLDisplay = EGL14.EGL_NO_DISPLAY
    private var context: EGLContext = EGL14.EGL_NO_CONTEXT
    private var surface: EGLSurface = EGL14.EGL_NO_SURFACE
    private val renderer = AndroidLayeredRigGlesRenderer(gl)

    init {
        try {
            createContext()
        } catch (error: Throwable) {
            destroyEgl()
            throw error
        }
    }

    override fun load(model: AndroidLayeredRigModel) {
        makeCurrent()
        try {
            renderer.load(model, width, height)
        } catch (error: Throwable) {
            throw translate(error)
        }
    }

    override fun render(pose: AndroidLayeredRigPose, seconds: Double, sway: RigSway): Bitmap {
        makeCurrent()
        val rgba = try {
            checkNotNull(renderer.draw(pose, seconds, sway)) { "Layered rig backend has no model" }
            checkNotNull(renderer.readRgbaTopDown()) { "Layered rig readback failed" }
        } catch (error: Throwable) {
            throw translate(error)
        }
        // Published frames must be immutable: fill a scratch bitmap, publish an immutable copy, recycle the scratch.
        val scratch = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val published = try {
            scratch.copyPixelsFromBuffer(ByteBuffer.wrap(rgba))
            scratch.copy(Bitmap.Config.ARGB_8888, false)
        } catch (error: Throwable) {
            throw LayeredRigGpuException(GPU_FAILED, error)
        } finally {
            scratch.recycle()
        }
        if (published == null) throw LayeredRigGpuException(GPU_FAILED)
        if (published.isMutable) {
            published.recycle()
            throw LayeredRigGpuException(GPU_FAILED)
        }
        return published
    }

    override fun destroy() {
        try {
            if (context != EGL14.EGL_NO_CONTEXT && makeCurrentOrFalse()) {
                try {
                    renderer.release()
                } catch (_: Throwable) {
                    renderer.onContextLost()
                }
            } else {
                renderer.onContextLost()
            }
        } finally {
            destroyEgl()
        }
    }

    private fun createContext() {
        display = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
        if (display == EGL14.EGL_NO_DISPLAY) throw LayeredRigGpuException(GPU_UNSUPPORTED)
        val version = IntArray(2)
        if (!EGL14.eglInitialize(display, version, 0, version, 1)) {
            display = EGL14.EGL_NO_DISPLAY
            throw LayeredRigGpuException(GPU_UNSUPPORTED)
        }
        val configs = arrayOfNulls<EGLConfig>(1)
        val count = IntArray(1)
        val attributes = intArrayOf(
            EGL14.EGL_RENDERABLE_TYPE, EGL_OPENGL_ES3_BIT,
            EGL14.EGL_SURFACE_TYPE, EGL14.EGL_PBUFFER_BIT,
            EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8, EGL14.EGL_ALPHA_SIZE, 8,
            EGL14.EGL_NONE,
        )
        if (!EGL14.eglChooseConfig(display, attributes, 0, configs, 0, 1, count, 0) || count[0] < 1) {
            throw LayeredRigGpuException(GPU_UNSUPPORTED)
        }
        val config = configs[0] ?: throw LayeredRigGpuException(GPU_UNSUPPORTED)
        context = EGL14.eglCreateContext(
            display, config, EGL14.EGL_NO_CONTEXT,
            intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 3, EGL14.EGL_NONE), 0,
        )
        if (context == EGL14.EGL_NO_CONTEXT) throw LayeredRigGpuException(GPU_UNSUPPORTED)
        surface = EGL14.eglCreatePbufferSurface(
            display, config, intArrayOf(EGL14.EGL_WIDTH, 1, EGL14.EGL_HEIGHT, 1, EGL14.EGL_NONE), 0,
        )
        if (surface == EGL14.EGL_NO_SURFACE) throw LayeredRigGpuException(GPU_FAILED)
        makeCurrent()
        if (!gl.supportsGles3()) throw LayeredRigGpuException(GPU_UNSUPPORTED)
    }

    private fun makeCurrent() {
        if (makeCurrentOrFalse()) return
        if (EGL14.eglGetError() == EGL_CONTEXT_LOST) {
            renderer.onContextLost()
            throw LayeredRigGpuException(CONTEXT_LOST)
        }
        throw LayeredRigGpuException(GPU_FAILED)
    }

    private fun makeCurrentOrFalse(): Boolean =
        display != EGL14.EGL_NO_DISPLAY && EGL14.eglMakeCurrent(display, surface, surface, context)

    private fun translate(error: Throwable): Throwable {
        if (error is LayeredRigGpuException) return error
        if (EGL14.eglGetError() == EGL_CONTEXT_LOST) {
            renderer.onContextLost()
            return LayeredRigGpuException(CONTEXT_LOST, error)
        }
        return LayeredRigGpuException(GPU_FAILED, error)
    }

    /** Never terminates the display: it is the process-wide default display shared with RootEncoder. */
    private fun destroyEgl() {
        if (display == EGL14.EGL_NO_DISPLAY) return
        EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
        if (surface != EGL14.EGL_NO_SURFACE) EGL14.eglDestroySurface(display, surface)
        if (context != EGL14.EGL_NO_CONTEXT) EGL14.eglDestroyContext(display, context)
        surface = EGL14.EGL_NO_SURFACE
        context = EGL14.EGL_NO_CONTEXT
        display = EGL14.EGL_NO_DISPLAY
        EGL14.eglReleaseThread()
    }

    private companion object {
        const val EGL_OPENGL_ES3_BIT = 0x40
        const val EGL_CONTEXT_LOST = 0x300E
        const val GPU_UNSUPPORTED = "E_RIG_GPU_UNSUPPORTED"
        const val GPU_FAILED = "E_RIG_GPU_FAILED"
        const val CONTEXT_LOST = "E_RIG_EGL_CONTEXT_LOST"
    }
}
