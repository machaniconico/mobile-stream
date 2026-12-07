package com.mobilelivecaster.streaming

import java.nio.ByteBuffer

internal interface CubismNativeLive2DBridge {
    fun rendererAbiVersion(): Int
    fun createRenderer(): Long
    fun loadModel(renderer: Long, moc3: ByteArray, pose3Json: ByteArray?, textureCount: Int): Array<String>
    fun bindTexture(renderer: Long, index: Int, premultipliedRgba: ByteBuffer, width: Int, height: Int)
    fun render(
        renderer: Long,
        width: Int,
        height: Int,
        parameterIds: Array<String>,
        values: FloatArray,
        outRgba: ByteBuffer
    ): Long
    fun unloadModel(renderer: Long)
    fun destroyRenderer(renderer: Long)
    fun outstandingAllocationCount(): Long

    companion object {
        const val EXPECTED_ABI_VERSION = 1
    }
}

internal class CubismNativeLive2DJniBridge : CubismNativeLive2DBridge {
    override fun rendererAbiVersion() = CubismNativeLive2DRenderer.nativeRendererAbiVersion()
    override fun createRenderer() = CubismNativeLive2DRenderer.nativeCreateRenderer()

    override fun loadModel(renderer: Long, moc3: ByteArray, pose3Json: ByteArray?, textureCount: Int) =
        CubismNativeLive2DRenderer.nativeLoadModel(renderer, moc3, pose3Json, textureCount)

    override fun bindTexture(renderer: Long, index: Int, premultipliedRgba: ByteBuffer, width: Int, height: Int) =
        CubismNativeLive2DRenderer.nativeBindTexture(renderer, index, premultipliedRgba, width, height)

    override fun render(
        renderer: Long,
        width: Int,
        height: Int,
        parameterIds: Array<String>,
        values: FloatArray,
        outRgba: ByteBuffer
    ) = CubismNativeLive2DRenderer.nativeRender(renderer, width, height, parameterIds, values, outRgba)

    override fun unloadModel(renderer: Long) = CubismNativeLive2DRenderer.nativeUnloadModel(renderer)
    override fun destroyRenderer(renderer: Long) = CubismNativeLive2DRenderer.nativeDestroyRenderer(renderer)
    override fun outstandingAllocationCount() = CubismNativeLive2DRenderer.nativeOutstandingAllocationCount()
}
