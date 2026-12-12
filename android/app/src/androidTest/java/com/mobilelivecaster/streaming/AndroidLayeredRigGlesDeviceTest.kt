package com.mobilelivecaster.streaming

import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLExt
import android.opengl.GLES30 as GL
import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.nio.ByteBuffer
import java.util.zip.CRC32
import java.util.zip.DeflaterOutputStream
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidLayeredRigGlesDeviceTest {
    @Test
    fun rendersFixedPosesAndPremultipliedEdgesIntoTransparentFramebuffer() = withGles3 {
        val renderer = AndroidLayeredRigGlesRenderer()
        val framebuffers = IntArray(2)
        GL.glGenFramebuffers(2, framebuffers, 0)
        GL.glBindFramebuffer(GL.GL_DRAW_FRAMEBUFFER, framebuffers[0])
        GL.glBindFramebuffer(GL.GL_READ_FRAMEBUFFER, framebuffers[1])
        GL.glViewport(3, 4, 11, 12)
        GL.glEnable(GL.GL_SCISSOR_TEST)
        GL.glScissor(0, 0, 1, 1)
        GL.glEnable(GL.GL_BLEND)
        GL.glBlendFuncSeparate(GL.GL_SRC_ALPHA, GL.GL_ONE, GL.GL_ZERO, GL.GL_ONE)
        GL.glColorMask(false, true, false, true)
        try {
            renderer.load(syntheticModel(), SIZE, SIZE)
            val frame = checkNotNull(renderer.draw(preset("neutral")))
            val neutral = checkNotNull(renderer.readRgbaTopDown())
            assertPixel(neutral, 0, 0, 0, 0, 0, 0)
            assertPixel(neutral, 54, SIZE - 81, 0, 0, 0, 0)
            assertPixel(neutral, 50, 80, 0, 0, 0, 0)
            assertPixel(neutral, 52, 80, 50, 25, 13, 64)
            assertPixel(neutral, 54, 80, 100, 50, 25, 128)
            assertPixel(neutral, 62, 80, 200, 100, 50, 255)
            assertPixel(neutral, 125, 80, 20, 40, 240, 255)

            for ((name, pose) in AndroidLayeredRigPose.presets) {
                if (name == "neutral") continue
                val pixels = render(renderer, pose)
                assertFalse(name, neutral.contentEquals(pixels))
                when (name) {
                    "blink-both" -> {
                        assertPixel(pixels, 62, 80, 0, 0, 0, 0)
                        assertPixel(pixels, 125, 80, 0, 0, 0, 0)
                    }
                    "wink-l" -> {
                        assertPixel(pixels, 62, 80, 0, 0, 0, 0)
                        assertPixel(pixels, 125, 80, 20, 40, 240, 255)
                    }
                    "wink-r" -> {
                        assertPixel(pixels, 62, 80, 200, 100, 50, 255)
                        assertPixel(pixels, 125, 80, 0, 0, 0, 0)
                    }
                    "mouth-open" -> {
                        assertPixel(neutral, 85, 130, 0, 0, 0, 0)
                        assertPixel(pixels, 85, 130, 30, 200, 70, 255)
                    }
                }
            }
            assertFalse(neutral.contentEquals(render(renderer, AndroidLayeredRigPose(breath = 1f), 1.2)))

            assertEquals(framebuffers[0], glIntegers(GL.GL_DRAW_FRAMEBUFFER_BINDING, 1)[0])
            assertEquals(framebuffers[1], glIntegers(GL.GL_READ_FRAMEBUFFER_BINDING, 1)[0])
            assertArrayEquals(intArrayOf(3, 4, 11, 12), glIntegers(GL.GL_VIEWPORT, 4))
            assertArrayEquals(intArrayOf(0, 1, 0, 1), glIntegers(GL.GL_COLOR_WRITEMASK, 4))
            assertTrue(GL.glIsEnabled(GL.GL_SCISSOR_TEST))
            assertTrue(GL.glIsEnabled(GL.GL_BLEND))
            assertEquals(GL.GL_SRC_ALPHA, glIntegers(GL.GL_BLEND_SRC_RGB, 1)[0])
            assertEquals(GL.GL_ZERO, glIntegers(GL.GL_BLEND_SRC_ALPHA, 1)[0])

            assertTrue(GL.glIsTexture(frame.texture))
            renderer.release()
            renderer.release()
            assertFalse(GL.glIsTexture(frame.texture))
            assertEquals(GL.GL_NO_ERROR, GL.glGetError())
        } finally {
            renderer.release()
            GL.glDeleteFramebuffers(2, framebuffers, 0)
        }
    }

    @Test
    fun rebuildsTheSameModelAfterEglContextDestruction() {
        val model = syntheticModel()
        val renderer = AndroidLayeredRigGlesRenderer()
        val first = withGles3 {
            renderer.load(model, SIZE, SIZE)
            render(renderer, preset("neutral"))
        }
        renderer.onContextLost()
        assertNull(renderer.draw(preset("neutral")))
        withGles3 {
            try {
                renderer.load(model, SIZE, SIZE)
                assertArrayEquals(first, render(renderer, preset("neutral")))
            } finally {
                renderer.release()
            }
            assertEquals(GL.GL_NO_ERROR, GL.glGetError())
        }
    }

    private fun render(renderer: AndroidLayeredRigGlesRenderer, pose: AndroidLayeredRigPose, seconds: Double = 0.0): ByteArray {
        checkNotNull(renderer.draw(pose, seconds))
        return checkNotNull(renderer.readRgbaTopDown())
    }

    private fun assertPixel(pixels: ByteArray, x: Int, y: Int, vararg expected: Int) {
        for (channel in expected.indices) {
            val actual = pixels[(y * SIZE + x) * 4 + channel].toInt() and 255
            val tolerance = if (expected[channel] == 0 || expected[channel] == 255) 0.0 else 1.0
            assertEquals("Pixel ($x, $y), channel $channel", expected[channel].toDouble(), actual.toDouble(), tolerance)
        }
    }

    private fun preset(name: String) = AndroidLayeredRigPose.presets.getValue(name)

    private fun glIntegers(name: Int, count: Int) = IntArray(count).also { GL.glGetIntegerv(name, it, 0) }

    private fun <T> withGles3(block: () -> T): T {
        val display = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
        check(display != EGL14.EGL_NO_DISPLAY)
        val version = IntArray(2)
        check(EGL14.eglInitialize(display, version, 0, version, 1))
        var context = EGL14.EGL_NO_CONTEXT
        var surface = EGL14.EGL_NO_SURFACE
        try {
            val config = arrayOfNulls<EGLConfig>(1)
            val count = IntArray(1)
            val configAttrs = intArrayOf(
                EGL14.EGL_RENDERABLE_TYPE, EGLExt.EGL_OPENGL_ES3_BIT_KHR,
                EGL14.EGL_SURFACE_TYPE, EGL14.EGL_PBUFFER_BIT,
                EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8,
                EGL14.EGL_BLUE_SIZE, 8, EGL14.EGL_ALPHA_SIZE, 8,
                EGL14.EGL_NONE,
            )
            check(EGL14.eglChooseConfig(display, configAttrs, 0, config, 0, config.size, count, 0) && count[0] > 0)
            context = EGL14.eglCreateContext(
                display, config[0], EGL14.EGL_NO_CONTEXT,
                intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 3, EGL14.EGL_NONE), 0,
            )
            check(context != EGL14.EGL_NO_CONTEXT)
            surface = EGL14.eglCreatePbufferSurface(
                display, config[0], intArrayOf(EGL14.EGL_WIDTH, 16, EGL14.EGL_HEIGHT, 16, EGL14.EGL_NONE), 0,
            )
            check(surface != EGL14.EGL_NO_SURFACE)
            check(EGL14.eglMakeCurrent(display, surface, surface, context))
            assertTrue(glIntegers(GL.GL_MAJOR_VERSION, 1)[0] >= 3)
            return block()
        } finally {
            EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
            if (surface != EGL14.EGL_NO_SURFACE) EGL14.eglDestroySurface(display, surface)
            if (context != EGL14.EGL_NO_CONTEXT) EGL14.eglDestroyContext(display, context)
            EGL14.eglTerminate(display)
            EGL14.eglReleaseThread()
        }
    }

    private fun syntheticModel(): AndroidLayeredRigModel {
        val ids = LAYERED_RIG_LAYER_IDS
        val textures = mutableMapOf<String, ByteArray>()
        val empty = png(1, 1) { byteArrayOf(0, 0, 0, 0) }
        val layers = ids.joinToString(",") { id ->
            val side = when {
                id.endsWith("-L") -> "\"L\""
                id.endsWith("-R") -> "\"R\""
                else -> "null"
            }
            val source = if (side == "null") id else id.dropLast(2)
            val rect = when (id) {
                "eyewhite-L" -> RigRect(97, 160, 32, 32)
                "eyewhite-R" -> RigRect(240, 160, 32, 32)
                "mouth" -> RigRect(160, 256, 32, 32)
                else -> RigRect(0, 0, 1, 1)
            }
            val texture = "$id.png"
            val (x, y, width, height) = rect
            textures[texture] = when (id) {
                "eyewhite-L" -> png(width, height) { column ->
                    when {
                        column < 8 -> byteArrayOf(0, 255.toByte(), 0, 0)
                        column < 16 -> byteArrayOf(200.toByte(), 100, 50, 128.toByte())
                        else -> byteArrayOf(200.toByte(), 100, 50, 255.toByte())
                    }
                }
                "eyewhite-R" -> png(width, height) { byteArrayOf(20, 40, 240.toByte(), 255.toByte()) }
                "mouth" -> png(width, height) { byteArrayOf(30, 200.toByte(), 70, 255.toByte()) }
                else -> empty
            }
            """
            {"id":"$id","source":"$source","side":$side,"texture":"$texture",
            "rect":{"x":$x,"y":$y,"width":$width,"height":$height},"headWeight":1,"depth":0.6,
            "vertices":[$x,$y,${x + width},$y,${x + width},${y + height},$x,${y + height}],
            "triangles":[0,1,2,0,2,3]}
            """.trimIndent()
        }
        val order = ids.joinToString(",") { "\"$it\"" }
        val json = """
            {"schemaVersion":1,"width":768,"height":768,"anchors":{"face":[180,160],"neck":[180,350],
            "mouth":[176,272],"eyes":{"L":{"lashLine":[112,176],"lashDrop":8},
            "R":{"lashLine":[256,176],"lashDrop":8}}},"drawOrder":[$order],"layers":[$layers]}
        """.trimIndent()
        return AndroidLayeredRigModel.load(json.toByteArray(), textures)
    }

    /** Generate straight RGBA PNGs, including nonzero RGB at zero alpha. */
    private fun png(width: Int, height: Int, pixel: (Int) -> ByteArray): ByteArray {
        val compressed = ByteArrayOutputStream()
        DeflaterOutputStream(compressed).use { deflate ->
            repeat(height) {
                deflate.write(0)
                for (x in 0 until width) deflate.write(pixel(x))
            }
        }
        val header = ByteBuffer.allocate(13).putInt(width).putInt(height).put(8).put(6).array()
        val png = ByteArrayOutputStream()
        DataOutputStream(png).use { output ->
            output.write(byteArrayOf(137.toByte(), 80, 78, 71, 13, 10, 26, 10))
            output.chunk("IHDR", header)
            output.chunk("IDAT", compressed.toByteArray())
            output.chunk("IEND", ByteArray(0))
        }
        return png.toByteArray()
    }

    private fun DataOutputStream.chunk(type: String, data: ByteArray) {
        val name = type.toByteArray(Charsets.US_ASCII)
        val crc = CRC32().apply { update(name); update(data) }
        writeInt(data.size)
        write(name)
        write(data)
        writeInt(crc.value.toInt())
    }

    private companion object {
        const val SIZE = 384
    }
}
