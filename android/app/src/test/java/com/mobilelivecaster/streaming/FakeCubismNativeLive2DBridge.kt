package com.mobilelivecaster.streaming

import java.nio.ByteBuffer

/** Test double for the JNI seam. Records every call in order; failures can be injected. */
internal class FakeCubismNativeLive2DBridge : CubismNativeLive2DBridge {
    class LoadCall(val moc: ByteArray, val pose3Json: ByteArray?, val textureCount: Int)
    class RenderCall(
        val width: Int,
        val height: Int,
        val parameterIds: List<String>,
        val values: List<Float>
    )

    val calls = mutableListOf<String>()
    val loadCalls = mutableListOf<LoadCall>()
    val renderCalls = mutableListOf<RenderCall>()

    var abiVersion = 1
    var modelIds: Array<String> = arrayOf("ParamAngleX", "ParamMouthOpenY", "ParamA")
    var renderResult = 98304L
    /** Bytes written to the start of the output buffer on every render. */
    var outputPrefix: ByteArray? = null

    /** Consumed one per call, in order; a null entry means "succeed". */
    val loadModelFailures = ArrayDeque<Throwable?>()
    val renderFailures = ArrayDeque<Throwable?>()

    fun count(name: String): Int = calls.count { it == name }

    override fun rendererAbiVersion(): Int = abiVersion

    override fun createRenderer(): Long {
        calls += "createRenderer"
        return 7L
    }

    override fun loadModel(renderer: Long, moc3: ByteArray, pose3Json: ByteArray?, textureCount: Int): Array<String> {
        calls += "loadModel"
        loadCalls += LoadCall(moc3.copyOf(), pose3Json?.copyOf(), textureCount)
        loadModelFailures.removeFirstOrNull()?.let { throw it }
        return modelIds
    }

    override fun bindTexture(renderer: Long, index: Int, premultipliedRgba: ByteBuffer, width: Int, height: Int) {
        calls += "bindTexture($index)"
    }

    override fun render(
        renderer: Long,
        width: Int,
        height: Int,
        parameterIds: Array<String>,
        values: FloatArray,
        outRgba: ByteBuffer
    ): Long {
        calls += "render($width,$height)"
        renderCalls += RenderCall(width, height, parameterIds.toList(), values.toList())
        renderFailures.removeFirstOrNull()?.let { throw it }
        outputPrefix?.let { prefix ->
            val view = outRgba.duplicate()
            view.position(0)
            view.put(prefix)
        }
        return renderResult
    }

    override fun unloadModel(renderer: Long) {
        calls += "unloadModel"
    }

    override fun destroyRenderer(renderer: Long) {
        calls += "destroyRenderer"
    }

    override fun outstandingAllocationCount(): Long = 0L
}
