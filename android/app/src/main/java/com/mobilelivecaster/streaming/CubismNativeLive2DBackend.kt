package com.mobilelivecaster.streaming

import android.content.Context
import android.graphics.Bitmap
import java.io.File
import java.nio.ByteBuffer

internal class CubismNativeLive2DBackend<F : Any>(
    private val bridge: CubismNativeLive2DBridge,
    private val decoder: CubismNativeLive2DTextureDecoder,
    assetsDirectory: File,
    private val limits: CubismNativeLive2DLimits,
    private val frameFactory: (ByteBuffer, Int, Int) -> F
) : Live2DRenderBackend<F> {
    private class LoadedModel(
        val uri: String,
        val groups: Live2DModelGroups,
        val parameterIds: Set<String>
    )

    private val files = CubismNativeLive2DModelFiles(assetsDirectory, limits)
    private val owner = Thread.currentThread()
    private val renderer = bridge.createRenderer()
    private var destroyed = false
    private var loaded: LoadedModel? = null
    private var output: ByteBuffer? = null

    override fun render(request: Live2DRenderRequest): Live2DRenderOutcome<F> {
        checkOwner()
        check(!destroyed) { "Live2D renderer has been destroyed" }
        val (width, height) = request.width to request.height
        require(width in 1..limits.maxOutputEdge && height in 1..limits.maxOutputEdge) {
            "Invalid Live2D output dimensions"
        }
        val byteCount = Math.multiplyExact(Math.multiplyExact(width, height), 4)
        val reference = files.parse(request.modelJsonUri)
        val model = loaded?.takeIf { it.uri == request.modelJsonUri }
            ?: load(request.modelJsonUri, reference)
        val pose = request.poseJson
        val assignments = if (pose.isBlank()) {
            emptyList()
        } else {
            val frame = requireNotNull(Live2DPoseContract.parse(pose)) { "Invalid Live2D pose JSON" }
            Live2DPoseContract.resolveAssignments(frame, model.groups, model.parameterIds).assignments
        }
        val ids = Array(assignments.size) { assignments[it].id }
        val maxValue = Float.MAX_VALUE.toDouble()
        val values = FloatArray(assignments.size) {
            assignments[it].value.coerceIn(-maxValue, maxValue).toFloat()
        }

        val pixels = output?.takeIf { it.capacity() == byteCount }
            ?: ByteBuffer.allocateDirect(byteCount).also { output = it }
        pixels.clear()
        val visible = bridge.render(renderer, width, height, ids, values, pixels)
        check(visible > 0) { "live2d-render-empty" }
        pixels.clear()
        return Live2DRenderOutcome(frameFactory(pixels, width, height), visible, assignments.size)
    }

    override fun destroy() {
        checkOwner()
        if (destroyed) return
        destroyed = true
        output = null
        var unloadFailure: Throwable? = null
        try {
            unload()
        } catch (failure: Throwable) {
            unloadFailure = failure
        }
        try {
            bridge.destroyRenderer(renderer)
        } catch (failure: Throwable) {
            if (unloadFailure == null) throw failure
            if (failure !== unloadFailure) unloadFailure.addSuppressed(failure)
        }
        unloadFailure?.let { throw it }
    }

    private fun checkOwner() {
        check(Thread.currentThread() === owner) { "Live2D renderer called from a different thread" }
    }

    private fun unload() {
        if (loaded == null) return
        loaded = null
        bridge.unloadModel(renderer)
    }

    private fun load(uri: String, reference: Live2DImportedPackageReference): LoadedModel {
        unload()
        val model = files.read(reference)
        val parameterIds = bridge.loadModel(renderer, model.moc3, model.pose3, model.textures.size)
        try {
            val bounds = model.textures.map { decoder.bounds(files.readTexture(it)) }
            val samples = CubismNativeLive2DTexturePlan.plan(bounds, limits)
            var remaining = limits.maxDecodedTextureBytes
            for ((index, texture) in model.textures.withIndex()) {
                val decoded = decoder.decode(files.readTexture(texture), samples[index])
                require(decoded.width in 1..limits.maxTextureEdge && decoded.height in 1..limits.maxTextureEdge) {
                    "Invalid decoded Live2D texture dimensions"
                }
                remaining -= decoded.width.toLong() * decoded.height * 4
                if (remaining < 0) throw OutOfMemoryError("Live2D textures exceed the decode budget")
                bridge.bindTexture(renderer, index, decoded.premultipliedRgba, decoded.width, decoded.height)
            }
            return LoadedModel(uri, model.groups, parameterIds.toSet()).also { loaded = it }
        } catch (failure: Throwable) {
            try {
                bridge.unloadModel(renderer)
            } catch (cleanupFailure: Throwable) {
                if (cleanupFailure !== failure) failure.addSuppressed(cleanupFailure)
            }
            throw failure
        }
    }
}

internal class CubismNativeLive2DBackendFactory(
    private val bridge: CubismNativeLive2DBridge,
    private val decoder: CubismNativeLive2DTextureDecoder,
    private val assetsDirectory: File,
    private val limits: CubismNativeLive2DLimits = CubismNativeLive2DLimits()
) : Live2DRenderBackendFactory<Bitmap> {
    override val backendName: String = Live2DRenderBackendNames.CUBISM_OPENGLES

    override fun create(): Live2DRenderBackend<Bitmap> =
        CubismNativeLive2DBackend(bridge, decoder, assetsDirectory, limits) { pixels, width, height ->
            Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).apply {
                setHasAlpha(true)
                setPremultiplied(true)
                copyPixelsFromBuffer(pixels)
            }
        }
}

internal class CubismNativeLive2DAvailability(
    sdkStatus: () -> Live2DNativeSdkStatus,
    abiVersion: () -> Int
) {
    val available: Boolean by lazy {
        runCatching {
            sdkStatus().available && abiVersion() == CubismNativeLive2DBridge.EXPECTED_ABI_VERSION
        }.getOrDefault(false)
    }
}

internal object CubismNativeLive2DBackendProvider {
    private val bridge = CubismNativeLive2DJniBridge()
    private val availability = CubismNativeLive2DAvailability(::live2DNativeSdkStatus, bridge::rendererAbiVersion)

    fun resolve(context: Context): Live2DRenderBackendFactory<Bitmap>? {
        if (!availability.available) return null
        return CubismNativeLive2DBackendFactory(
            bridge,
            CubismNativeLive2DBitmapFactoryTextureDecoder(),
            File(context.filesDir, SceneStoreModule.SCENE_ASSETS_DIR)
        )
    }
}
