package com.mobilelivecaster.streaming

import kotlin.math.abs
import kotlin.math.max

internal data class AvatarIllustrationSliceParameters(
    val faceCenterX: Float,
    val faceCenterY: Float,
    val faceRange: Float,
    val hairLineY: Float,
    val shoulderLineY: Float,
    val leftEyeX: Float,
    val rightEyeX: Float,
    val eyeLineY: Float,
    val mouthCenterX: Float,
    val mouthLineY: Float,
    val meshWarp: Float,
    val depthTilt: Float,
    val eyeSquint: Float,
    val mouthDeform: Float,
    val hairSway: Float,
    val shoulderSway: Float
)

internal data class AvatarIllustrationSliceMapping(
    val sourceTop: Int,
    val sourceBottom: Int,
    val destinationLeft: Float,
    val destinationTop: Float,
    val destinationRight: Float,
    val destinationBottom: Float
)

internal data class AvatarIllustrationSliceVertexBatch(
    val normalizedDestinationVertices: FloatArray,
    val sourceTextureVertices: FloatArray
)

internal data class AvatarIllustrationContentRect(
    val left: Float,
    val top: Float,
    val right: Float,
    val bottom: Float
)

internal data class AvatarIllustrationEffectiveExpressions(
    val eyeSquint: Float,
    val leftEyeSquint: Float,
    val rightEyeSquint: Float,
    val mouthDeform: Float
)

internal object AvatarIllustrationCanvasGeometry {
    fun aspectFitContentRect(
        sourceWidth: Int,
        sourceHeight: Int,
        destinationLeft: Float,
        destinationTop: Float,
        destinationRight: Float,
        destinationBottom: Float
    ): AvatarIllustrationContentRect? {
        if (
            sourceWidth <= 0 ||
            sourceHeight <= 0 ||
            !destinationLeft.isFinite() ||
            !destinationTop.isFinite() ||
            !destinationRight.isFinite() ||
            !destinationBottom.isFinite()
        ) {
            return null
        }

        val left = destinationLeft.toDouble()
        val top = destinationTop.toDouble()
        val right = destinationRight.toDouble()
        val bottom = destinationBottom.toDouble()
        val destinationWidth = right - left
        val destinationHeight = bottom - top
        if (
            !destinationWidth.isFinite() ||
            !destinationHeight.isFinite() ||
            destinationWidth <= 0.0 ||
            destinationHeight <= 0.0
        ) {
            return null
        }

        val scale = minOf(
            destinationWidth / sourceWidth.toDouble(),
            destinationHeight / sourceHeight.toDouble()
        )
        if (!scale.isFinite() || scale <= 0.0) return null

        val contentWidth = (sourceWidth.toDouble() * scale).coerceAtMost(destinationWidth)
        val contentHeight = (sourceHeight.toDouble() * scale).coerceAtMost(destinationHeight)
        val horizontalInset = (destinationWidth - contentWidth) * 0.5
        val verticalInset = (destinationHeight - contentHeight) * 0.5
        val fittedLeft = (left + horizontalInset).toFloat().coerceIn(destinationLeft, destinationRight)
        val fittedTop = (top + verticalInset).toFloat().coerceIn(destinationTop, destinationBottom)
        val fittedRight = (right - horizontalInset).toFloat().coerceIn(destinationLeft, destinationRight)
        val fittedBottom = (bottom - verticalInset).toFloat().coerceIn(destinationTop, destinationBottom)
        if (
            !fittedLeft.isFinite() ||
            !fittedTop.isFinite() ||
            !fittedRight.isFinite() ||
            !fittedBottom.isFinite() ||
            fittedRight <= fittedLeft ||
            fittedBottom <= fittedTop
        ) {
            return null
        }
        return AvatarIllustrationContentRect(fittedLeft, fittedTop, fittedRight, fittedBottom)
    }

    fun resolveEffectiveExpressions(
        blink: Float,
        eyeSquint: Float,
        leftEyeSquint: Float,
        rightEyeSquint: Float,
        mouthOpen: Float,
        mouthDeform: Float
    ): AvatarIllustrationEffectiveExpressions {
        val normalizedBlink = finiteUnitExpression(blink)
        val normalizedEyeSquint = finiteUnitExpression(eyeSquint)
        val normalizedLeftEyeSquint = finiteUnitExpression(leftEyeSquint, normalizedEyeSquint)
        val normalizedRightEyeSquint = finiteUnitExpression(rightEyeSquint, normalizedEyeSquint)
        return AvatarIllustrationEffectiveExpressions(
            eyeSquint = max(normalizedBlink, normalizedEyeSquint),
            leftEyeSquint = max(normalizedBlink, normalizedLeftEyeSquint),
            rightEyeSquint = max(normalizedBlink, normalizedRightEyeSquint),
            mouthDeform = max(finiteUnitExpression(mouthOpen), finiteUnitExpression(mouthDeform))
        )
    }

    fun aspectFitOverlayTransform(
        sourceWidth: Int,
        sourceHeight: Int,
        outputWidth: Int,
        outputHeight: Int,
        transform: ResolvedOverlayTransform
    ): ResolvedOverlayTransform? {
        if (outputWidth <= 0 || outputHeight <= 0) return null
        val fitted = aspectFitContentRect(
            sourceWidth = sourceWidth,
            sourceHeight = sourceHeight,
            destinationLeft = transform.x * outputWidth,
            destinationTop = transform.y * outputHeight,
            destinationRight = (transform.x + transform.width) * outputWidth,
            destinationBottom = (transform.y + transform.height) * outputHeight
        ) ?: return null
        return transform.copy(
            x = fitted.left / outputWidth,
            y = fitted.top / outputHeight,
            width = (fitted.right - fitted.left) / outputWidth,
            height = (fitted.bottom - fitted.top) / outputHeight
        )
    }

    fun mapMeshVertices(
        normalizedVertices: FloatArray,
        meshColumns: Int,
        meshRows: Int,
        destinationLeft: Float,
        destinationTop: Float,
        destinationRight: Float,
        destinationBottom: Float,
        outputVertices: FloatArray
    ): Boolean {
        val destinationWidth = destinationRight - destinationLeft
        val destinationHeight = destinationBottom - destinationTop
        val expectedVertexValueCountLong = if (meshColumns > 0 && meshRows > 0) {
            (meshColumns.toLong() + 1L) * (meshRows.toLong() + 1L) * 2L
        } else {
            -1L
        }
        if (
            expectedVertexValueCountLong > Int.MAX_VALUE ||
            normalizedVertices.size.toLong() != expectedVertexValueCountLong ||
            normalizedVertices.size != outputVertices.size ||
            normalizedVertices.size % 2 != 0 ||
            destinationWidth <= 0f ||
            destinationHeight <= 0f ||
            !destinationWidth.isFinite() ||
            !destinationHeight.isFinite() ||
            !destinationLeft.isFinite() ||
            !destinationTop.isFinite() ||
            !destinationRight.isFinite() ||
            !destinationBottom.isFinite()
        ) {
            return false
        }
        return mapNormalizedVertices(
            normalizedVertices,
            destinationLeft,
            destinationTop,
            destinationWidth,
            destinationHeight,
            outputVertices
        )
    }

    fun createSliceMappings(
        sourceHeight: Int,
        sliceCount: Int,
        parameters: AvatarIllustrationSliceParameters
    ): List<AvatarIllustrationSliceMapping> {
        if (sourceHeight <= 0 || sliceCount <= 0 || !parameters.areFinite()) {
            return emptyList()
        }
        val effectiveSliceCount = sliceCount.coerceAtMost(sourceHeight)
        return List(effectiveSliceCount) { index ->
            val top = index * sourceHeight / effectiveSliceCount
            val bottom = ((index + 1) * sourceHeight / effectiveSliceCount).coerceAtMost(sourceHeight)
            val centerY = (top + bottom) * 0.5f / sourceHeight.coerceAtLeast(1)
            val faceFalloff = (1f - abs(centerY - parameters.faceCenterY) / parameters.faceRange).coerceIn(0f, 1f)
            val hairFalloff = if (centerY < parameters.hairLineY) {
                (1f - centerY / parameters.hairLineY).coerceIn(0f, 1f)
            } else {
                0f
            }
            val shoulderFalloff = if (centerY > parameters.shoulderLineY) {
                ((centerY - parameters.shoulderLineY) / max(1f - parameters.shoulderLineY, 0.001f)).coerceIn(0f, 1f)
            } else {
                0f
            }
            val eyeFalloff = (1f - abs(centerY - parameters.eyeLineY) / 0.045f).coerceIn(0f, 1f)
            val mouthFalloff = (1f - abs(centerY - parameters.mouthLineY) / 0.06f).coerceIn(0f, 1f)
            val eyeCenterX = (parameters.leftEyeX + parameters.rightEyeX) * 0.5f
            val faceAnchorShift = (parameters.faceCenterX - 0.5f) * parameters.depthTilt * 0.012f * faceFalloff
            val eyeAnchorShift = (eyeCenterX - 0.5f) * parameters.eyeSquint * 0.014f * eyeFalloff
            val mouthAnchorShift = (parameters.mouthCenterX - 0.5f) * parameters.mouthDeform * 0.018f * mouthFalloff
            val shiftX =
                parameters.meshWarp * 0.026f * faceFalloff +
                    parameters.hairSway * 0.024f * hairFalloff +
                    parameters.shoulderSway * 0.018f * shoulderFalloff +
                    faceAnchorShift +
                    eyeAnchorShift +
                    mouthAnchorShift
            val depthInset = parameters.depthTilt * 0.015f * faceFalloff
            val expressionInset =
                parameters.eyeSquint * 0.012f * eyeFalloff - parameters.mouthDeform * 0.01f * mouthFalloff

            AvatarIllustrationSliceMapping(
                sourceTop = top,
                sourceBottom = bottom,
                destinationLeft = shiftX + depthInset + expressionInset,
                destinationTop = top.toFloat() / sourceHeight,
                destinationRight = shiftX + 1f - depthInset - expressionInset,
                destinationBottom = bottom.toFloat() / sourceHeight
            )
        }
    }

    fun createSliceVertexBatch(
        sourceWidth: Int,
        sourceHeight: Int,
        mappings: List<AvatarIllustrationSliceMapping>
    ): AvatarIllustrationSliceVertexBatch? {
        if (sourceWidth <= 0 || sourceHeight <= 0 || mappings.isEmpty()) return null
        val valuesPerSlice = 12
        val vertexValueCount = mappings.size.toLong() * valuesPerSlice
        if (vertexValueCount > Int.MAX_VALUE) return null
        val destinationVertices = FloatArray(vertexValueCount.toInt())
        val textureVertices = FloatArray(vertexValueCount.toInt())
        mappings.forEachIndexed { index, mapping ->
            if (
                mapping.sourceTop < 0 ||
                mapping.sourceBottom > sourceHeight ||
                mapping.sourceBottom <= mapping.sourceTop ||
                !mapping.hasValidDestination()
            ) {
                return null
            }
            val offset = index * valuesPerSlice
            writeQuad(
                destinationVertices,
                offset,
                mapping.destinationLeft,
                mapping.destinationTop,
                mapping.destinationRight,
                mapping.destinationBottom
            )
            writeQuad(
                textureVertices,
                offset,
                0f,
                mapping.sourceTop.toFloat(),
                sourceWidth.toFloat(),
                mapping.sourceBottom.toFloat()
            )
        }
        return AvatarIllustrationSliceVertexBatch(destinationVertices, textureVertices)
    }

    fun mapSliceVertices(
        normalizedVertices: FloatArray,
        destinationLeft: Float,
        destinationTop: Float,
        destinationRight: Float,
        destinationBottom: Float,
        outputVertices: FloatArray
    ): Boolean {
        val destinationWidth = destinationRight - destinationLeft
        val destinationHeight = destinationBottom - destinationTop
        if (
            normalizedVertices.isEmpty() ||
            normalizedVertices.size % 12 != 0 ||
            normalizedVertices.size != outputVertices.size ||
            destinationWidth <= 0f ||
            destinationHeight <= 0f ||
            !destinationWidth.isFinite() ||
            !destinationHeight.isFinite() ||
            !destinationLeft.isFinite() ||
            !destinationTop.isFinite() ||
            !destinationRight.isFinite() ||
            !destinationBottom.isFinite()
        ) {
            return false
        }
        return mapNormalizedVertices(
            normalizedVertices,
            destinationLeft,
            destinationTop,
            destinationWidth,
            destinationHeight,
            outputVertices
        )
    }

    private fun mapNormalizedVertices(
        normalizedVertices: FloatArray,
        destinationLeft: Float,
        destinationTop: Float,
        destinationWidth: Float,
        destinationHeight: Float,
        outputVertices: FloatArray
    ): Boolean {
        if (!normalizedVertices.all(Float::isFinite)) return false
        for (offset in normalizedVertices.indices step 2) {
            val x = destinationLeft + normalizedVertices[offset] * destinationWidth
            val y = destinationTop + normalizedVertices[offset + 1] * destinationHeight
            if (!x.isFinite() || !y.isFinite()) return false
            outputVertices[offset] = x
            outputVertices[offset + 1] = y
        }
        return true
    }

    private fun AvatarIllustrationSliceMapping.hasValidDestination(): Boolean =
        destinationLeft.isFinite() &&
            destinationTop.isFinite() &&
            destinationRight.isFinite() &&
            destinationBottom.isFinite() &&
            destinationRight > destinationLeft &&
            destinationBottom > destinationTop

    private fun writeQuad(
        output: FloatArray,
        offset: Int,
        left: Float,
        top: Float,
        right: Float,
        bottom: Float
    ) {
        output[offset] = left
        output[offset + 1] = top
        output[offset + 2] = right
        output[offset + 3] = top
        output[offset + 4] = right
        output[offset + 5] = bottom
        output[offset + 6] = left
        output[offset + 7] = top
        output[offset + 8] = right
        output[offset + 9] = bottom
        output[offset + 10] = left
        output[offset + 11] = bottom
    }

    private fun AvatarIllustrationSliceParameters.areFinite(): Boolean =
        listOf(
            faceCenterX,
            faceCenterY,
            faceRange,
            hairLineY,
            shoulderLineY,
            leftEyeX,
            rightEyeX,
            eyeLineY,
            mouthCenterX,
            mouthLineY,
            meshWarp,
            depthTilt,
            eyeSquint,
            mouthDeform,
            hairSway,
            shoulderSway
        ).all(Float::isFinite) && faceRange > 0f

    private fun finiteUnitExpression(value: Float, fallback: Float = 0f): Float =
        if (value.isFinite()) value.coerceIn(0f, 1f) else fallback
}
