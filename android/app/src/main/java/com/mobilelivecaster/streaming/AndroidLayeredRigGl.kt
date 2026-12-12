package com.mobilelivecaster.streaming

import android.opengl.EGL14
import android.opengl.GLES30 as GL
import java.nio.Buffer
import java.nio.ByteBuffer
import java.nio.ByteOrder

internal enum class RigGlObject { PROGRAM, VERTEX_ARRAY, BUFFER, TEXTURE, FRAMEBUFFER }

internal interface LayeredRigGl {
    fun context(): Any?
    fun supportsGles3(): Boolean
    fun integers(name: Int, count: Int): IntArray
    fun enabled(capability: Int): Boolean
    fun enable(capability: Int, enabled: Boolean)
    fun checkError(operation: String)
    fun link(vertex: String, fragment: String): Int
    fun create(kind: RigGlObject): Int
    fun delete(kind: RigGlObject, name: Int)
    fun bind(target: Int, name: Int)
    fun activeTexture(unit: Int)
    fun bindSampler(name: Int)
    fun bindVertexArray(name: Int)
    fun useProgram(name: Int)
    fun pixelStore(name: Int, value: Int)
    fun bufferData(target: Int, byteCount: Int, data: Buffer)
    fun vertexAttribute(index: Int)
    fun textureImage(width: Int, height: Int, rgba: ByteBuffer?)
    fun attachColorTexture(texture: Int)
    fun framebufferStatus(): Int
    fun viewport(x: Int, y: Int, width: Int, height: Int)
    fun colorMask(red: Boolean, green: Boolean, blue: Boolean, alpha: Boolean)
    fun clearColorBuffer()
    fun blendEquation(rgb: Int, alpha: Int)
    fun blendFunc(srcRgb: Int, dstRgb: Int, srcAlpha: Int, dstAlpha: Int)
    fun uniformLocation(program: Int, name: String): Int
    fun uniform1i(location: Int, value: Int)
    fun uniform1f(location: Int, value: Float)
    fun uniform2f(location: Int, x: Float, y: Float)
    fun uniform3f(location: Int, x: Float, y: Float, z: Float)
    fun uniform4f(location: Int, x: Float, y: Float, z: Float, w: Float)
    fun drawElements(count: Int, type: Int)
    fun readPixels(width: Int, height: Int, out: ByteBuffer)
}

internal object AndroidLayeredRigGl : LayeredRigGl {
    override fun context(): Any? = EGL14.eglGetCurrentContext().takeUnless { it == EGL14.EGL_NO_CONTEXT }
    override fun supportsGles3() = GL.glGetString(GL.GL_VERSION)?.startsWith("OpenGL ES 3.") == true
    override fun integers(name: Int, count: Int) = IntArray(count).also { GL.glGetIntegerv(name, it, 0) }
    override fun enabled(capability: Int) = GL.glIsEnabled(capability)
    override fun enable(capability: Int, enabled: Boolean) {
        if (enabled) GL.glEnable(capability) else GL.glDisable(capability)
    }

    override fun checkError(operation: String) {
        val error = GL.glGetError()
        check(error == GL.GL_NO_ERROR) { "$operation: GL error 0x${error.toString(16)}" }
    }

    override fun link(vertex: String, fragment: String): Int {
        val program = GL.glCreateProgram()
        check(program != 0) { "Unable to create layered rig program" }
        var linked = false
        try {
            attachShader(program, GL.GL_VERTEX_SHADER, vertex)
            attachShader(program, GL.GL_FRAGMENT_SHADER, fragment)
            GL.glLinkProgram(program)
            val status = IntArray(1)
            GL.glGetProgramiv(program, GL.GL_LINK_STATUS, status, 0)
            check(status[0] == GL.GL_TRUE) { GL.glGetProgramInfoLog(program) }
            linked = true
            return program
        } finally {
            if (!linked) GL.glDeleteProgram(program)
        }
    }

    private fun attachShader(program: Int, type: Int, source: String) {
        val shader = GL.glCreateShader(type)
        check(shader != 0) { "Unable to create layered rig shader" }
        try {
            GL.glShaderSource(shader, source)
            GL.glCompileShader(shader)
            val status = IntArray(1)
            GL.glGetShaderiv(shader, GL.GL_COMPILE_STATUS, status, 0)
            check(status[0] == GL.GL_TRUE) { GL.glGetShaderInfoLog(shader) }
            GL.glAttachShader(program, shader)
        } finally {
            GL.glDeleteShader(shader)
        }
    }

    override fun create(kind: RigGlObject): Int {
        val names = IntArray(1)
        when (kind) {
            RigGlObject.VERTEX_ARRAY -> GL.glGenVertexArrays(1, names, 0)
            RigGlObject.BUFFER -> GL.glGenBuffers(1, names, 0)
            RigGlObject.TEXTURE -> GL.glGenTextures(1, names, 0)
            RigGlObject.FRAMEBUFFER -> GL.glGenFramebuffers(1, names, 0)
            RigGlObject.PROGRAM -> error("Use link to create the program")
        }
        return names[0]
    }

    override fun delete(kind: RigGlObject, name: Int) {
        val names = intArrayOf(name)
        when (kind) {
            RigGlObject.PROGRAM -> GL.glDeleteProgram(name)
            RigGlObject.VERTEX_ARRAY -> GL.glDeleteVertexArrays(1, names, 0)
            RigGlObject.BUFFER -> GL.glDeleteBuffers(1, names, 0)
            RigGlObject.TEXTURE -> GL.glDeleteTextures(1, names, 0)
            RigGlObject.FRAMEBUFFER -> GL.glDeleteFramebuffers(1, names, 0)
        }
    }

    override fun bind(target: Int, name: Int) {
        when (target) {
            GL.GL_TEXTURE_2D -> GL.glBindTexture(target, name)
            GL.GL_DRAW_FRAMEBUFFER, GL.GL_READ_FRAMEBUFFER -> GL.glBindFramebuffer(target, name)
            else -> GL.glBindBuffer(target, name)
        }
    }

    override fun activeTexture(unit: Int) = GL.glActiveTexture(unit)
    override fun bindSampler(name: Int) = GL.glBindSampler(0, name)
    override fun bindVertexArray(name: Int) = GL.glBindVertexArray(name)
    override fun useProgram(name: Int) = GL.glUseProgram(name)
    override fun pixelStore(name: Int, value: Int) = GL.glPixelStorei(name, value)
    override fun bufferData(target: Int, byteCount: Int, data: Buffer) =
        GL.glBufferData(target, byteCount, data, GL.GL_STATIC_DRAW)

    override fun vertexAttribute(index: Int) {
        GL.glEnableVertexAttribArray(index)
        GL.glVertexAttribPointer(index, 2, GL.GL_FLOAT, false, 4 * Float.SIZE_BYTES, index * 2 * Float.SIZE_BYTES)
    }

    override fun textureImage(width: Int, height: Int, rgba: ByteBuffer?) {
        val target = GL.GL_TEXTURE_2D
        GL.glTexParameteri(target, GL.GL_TEXTURE_MIN_FILTER, GL.GL_LINEAR)
        GL.glTexParameteri(target, GL.GL_TEXTURE_MAG_FILTER, GL.GL_LINEAR)
        GL.glTexParameteri(target, GL.GL_TEXTURE_WRAP_S, GL.GL_CLAMP_TO_EDGE)
        GL.glTexParameteri(target, GL.GL_TEXTURE_WRAP_T, GL.GL_CLAMP_TO_EDGE)
        GL.glTexImage2D(target, 0, GL.GL_RGBA8, width, height, 0, GL.GL_RGBA, GL.GL_UNSIGNED_BYTE, rgba)
    }

    override fun attachColorTexture(texture: Int) =
        GL.glFramebufferTexture2D(GL.GL_DRAW_FRAMEBUFFER, GL.GL_COLOR_ATTACHMENT0, GL.GL_TEXTURE_2D, texture, 0)

    override fun framebufferStatus() = GL.glCheckFramebufferStatus(GL.GL_DRAW_FRAMEBUFFER)
    override fun viewport(x: Int, y: Int, width: Int, height: Int) = GL.glViewport(x, y, width, height)
    override fun colorMask(red: Boolean, green: Boolean, blue: Boolean, alpha: Boolean) =
        GL.glColorMask(red, green, blue, alpha)

    override fun clearColorBuffer() = GL.glClearBufferfv(GL.GL_COLOR, 0, transparent, 0)
    override fun blendEquation(rgb: Int, alpha: Int) = GL.glBlendEquationSeparate(rgb, alpha)
    override fun blendFunc(srcRgb: Int, dstRgb: Int, srcAlpha: Int, dstAlpha: Int) =
        GL.glBlendFuncSeparate(srcRgb, dstRgb, srcAlpha, dstAlpha)

    override fun uniformLocation(program: Int, name: String) = GL.glGetUniformLocation(program, name)
    override fun uniform1i(location: Int, value: Int) = GL.glUniform1i(location, value)
    override fun uniform1f(location: Int, value: Float) = GL.glUniform1f(location, value)
    override fun uniform2f(location: Int, x: Float, y: Float) = GL.glUniform2f(location, x, y)
    override fun uniform3f(location: Int, x: Float, y: Float, z: Float) = GL.glUniform3f(location, x, y, z)
    override fun uniform4f(location: Int, x: Float, y: Float, z: Float, w: Float) = GL.glUniform4f(location, x, y, z, w)
    override fun drawElements(count: Int, type: Int) = GL.glDrawElements(GL.GL_TRIANGLES, count, type, 0)
    override fun readPixels(width: Int, height: Int, out: ByteBuffer) =
        GL.glReadPixels(0, 0, width, height, GL.GL_RGBA, GL.GL_UNSIGNED_BYTE, out)

    private val transparent = floatArrayOf(0f, 0f, 0f, 0f)
}

internal fun rigDirectBuffer(size: Int) = ByteBuffer.allocateDirect(size).order(ByteOrder.nativeOrder())
