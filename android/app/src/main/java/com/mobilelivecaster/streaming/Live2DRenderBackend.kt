package com.mobilelivecaster.streaming

import android.content.Context
import android.graphics.Bitmap

internal data class Live2DRenderRequest(
    val sourceId: String,
    val modelJsonUri: String,
    val poseJson: String,
    val width: Int,
    val height: Int
)

internal data class Live2DRenderOutcome<F : Any>(
    val frame: F,
    val visiblePixelCount: Long,
    val appliedParameterCount: Int
)

internal interface Live2DRenderBackend<F : Any> {
    // Return a new frame on every call and report failures by throwing.
    fun render(request: Live2DRenderRequest): Live2DRenderOutcome<F>
    fun destroy()
}

internal interface Live2DRenderBackendFactory<F : Any> {
    val backendName: String
    fun create(): Live2DRenderBackend<F>
}

internal object Live2DRenderBackendNames {
    const val CUBISM_OPENGLES = "cubism-native-opengles"
}

internal object Live2DProductionBackendProvider { fun create(context: Context): Live2DRenderBackendFactory<Bitmap>? = CubismNativeLive2DBackendProvider.resolve(context) }
