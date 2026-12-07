package com.mobilelivecaster.streaming

import android.graphics.Bitmap
import java.util.concurrent.atomic.AtomicInteger
import java.util.zip.CRC32

/**
 * Test-only backend that draws a deterministic pattern. It lives in src/test on purpose: it must
 * never ship and must never satisfy the release gate (its name is not a production backend name).
 */
internal class FakeLive2DRenderBackend(
    private val factory: FakeLive2DRenderBackendFactory
) : Live2DRenderBackend<Bitmap> {
    override fun render(request: Live2DRenderRequest): Live2DRenderOutcome<Bitmap> {
        factory.renderCounter.incrementAndGet()
        factory.failure?.let { throw it }
        val frame = Live2DPoseContract.parse(request.poseJson)
            ?: throw IllegalArgumentException("unparseable Live2D pose")
        val applied = Live2DPoseContract.resolveAssignments(
            frame,
            Live2DModelGroups(),
            STANDARD_PARAMETER_IDS
        ).assignments.size
        val width = request.width
        val height = request.height
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val color = patternColor(request.poseJson)
        val row = IntArray(width / 2) { color }
        for (y in height / 4 until height / 4 + height / 2) {
            bitmap.setPixels(row, 0, width / 2, width / 4, y, width / 2, 1)
        }
        return Live2DRenderOutcome(
            frame = bitmap,
            visiblePixelCount = (width / 2).toLong() * (height / 2).toLong(),
            appliedParameterCount = applied
        )
    }

    override fun destroy() {
        factory.destroyCounter.incrementAndGet()
    }

    companion object {
        const val BACKEND_NAME = "fake-test-pattern"

        val STANDARD_PARAMETER_IDS = setOf(
            "ParamAngleX", "ParamAngleY", "ParamAngleZ", "ParamBodyAngleX", "ParamBodyAngleY",
            "ParamEyeLOpen", "ParamEyeROpen", "ParamMouthOpenY", "ParamMouthForm", "ParamBreath", "ParamCheek"
        )

        fun patternColor(poseJson: String): Int {
            val crc = CRC32().apply { update(poseJson.toByteArray(Charsets.UTF_8)) }
            return (0xFF000000L or (crc.value and 0xFFFFFFL)).toInt()
        }
    }
}

internal class FakeLive2DRenderBackendFactory : Live2DRenderBackendFactory<Bitmap> {
    override val backendName: String = FakeLive2DRenderBackend.BACKEND_NAME

    /** When non-null, every render throws it. */
    @Volatile var failure: Throwable? = null

    internal val renderCounter = AtomicInteger(0)
    internal val createCounter = AtomicInteger(0)
    internal val destroyCounter = AtomicInteger(0)

    val renderCount: Int get() = renderCounter.get()
    val createCount: Int get() = createCounter.get()
    val destroyCount: Int get() = destroyCounter.get()

    override fun create(): Live2DRenderBackend<Bitmap> {
        createCounter.incrementAndGet()
        return FakeLive2DRenderBackend(this)
    }
}
