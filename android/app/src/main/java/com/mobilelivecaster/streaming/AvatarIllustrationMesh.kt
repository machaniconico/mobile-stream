package com.mobilelivecaster.streaming

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.sign
import kotlin.math.sqrt

internal data class AvatarIllustrationMeshRig(
    val columns: Int = 8,
    val rows: Int = 16,
    val faceCenterX: Float = 0.5f,
    val faceCenterY: Float = 0.42f,
    val faceRange: Float = 0.34f,
    val hairLineY: Float = 0.34f,
    val shoulderLineY: Float = 0.62f,
    val leftEyeX: Float = 0.42f,
    val rightEyeX: Float = 0.58f,
    val eyeLineY: Float = 0.35f,
    val mouthCenterX: Float = 0.5f,
    val mouthLineY: Float = 0.5f
)

internal data class AvatarIllustrationMeshMotion(
    val meshWarp: Float = 0f,
    val depthTilt: Float = 0f,
    val leftEyeSquint: Float = 0f,
    val rightEyeSquint: Float = 0f,
    val mouthDeform: Float = 0f,
    val hairSway: Float = 0f,
    val shoulderSway: Float = 0f
)

internal data class AvatarIllustrationMeshSafety(
    val isFinite: Boolean,
    val outerBoundaryFixed: Boolean,
    val maxDisplacement: Float,
    val minTriangleAreaRatio: Float,
    val appliedDisplacementScale: Float,
    val safetyIterations: Int
)

internal data class AvatarIllustrationMeshResult(
    val columns: Int,
    val rows: Int,
    val normalizedVertices: FloatArray,
    val safety: AvatarIllustrationMeshSafety
)

internal object AvatarIllustrationMesh {
    const val MAX_DISPLACEMENT = 0.04f
    const val MIN_TRIANGLE_AREA_RATIO = 0.25f

    private const val MAX_SAFETY_ITERATIONS = 64
    private const val SAFETY_SCALE_STEP = 0.8

    fun generate(
        inputRig: AvatarIllustrationMeshRig,
        inputMotion: AvatarIllustrationMeshMotion = AvatarIllustrationMeshMotion()
    ): AvatarIllustrationMeshResult {
        val rig = normalizeRig(inputRig)
        val motion = normalizeMotion(inputMotion)
        val neutral = createNeutralVertices(rig.columns, rig.rows)
        val displacements = createDisplacements(neutral, rig, motion)
        var displacementScale = 1.0
        var safetyIterations = 0
        var vertices = applyDisplacements(neutral, displacements, displacementScale)
        var minAreaRatio = minimumTriangleAreaRatio(vertices, rig.columns, rig.rows)

        while (
            (!vertices.all { it.isFinite() } || minAreaRatio < MIN_TRIANGLE_AREA_RATIO) &&
            safetyIterations < MAX_SAFETY_ITERATIONS
        ) {
            displacementScale *= SAFETY_SCALE_STEP
            safetyIterations += 1
            vertices = applyDisplacements(neutral, displacements, displacementScale)
            minAreaRatio = minimumTriangleAreaRatio(vertices, rig.columns, rig.rows)
        }

        if (!vertices.all { it.isFinite() } || minAreaRatio < MIN_TRIANGLE_AREA_RATIO) {
            displacementScale = 0.0
            vertices = neutral.copyOf()
            minAreaRatio = 1f
        }

        return AvatarIllustrationMeshResult(
            columns = rig.columns,
            rows = rig.rows,
            normalizedVertices = vertices,
            safety = AvatarIllustrationMeshSafety(
                isFinite = vertices.all { it.isFinite() },
                outerBoundaryFixed = hasFixedOuterBoundary(vertices, neutral, rig.columns, rig.rows),
                maxDisplacement = maximumDisplacement(vertices, neutral),
                minTriangleAreaRatio = minAreaRatio,
                appliedDisplacementScale = displacementScale.toFloat(),
                safetyIterations = safetyIterations
            )
        )
    }

    private fun normalizeRig(rig: AvatarIllustrationMeshRig): AvatarIllustrationMeshRig =
        AvatarIllustrationMeshRig(
            columns = rig.columns.coerceIn(4, 16),
            rows = rig.rows.coerceIn(8, 32),
            faceCenterX = finiteClamped(rig.faceCenterX, 0.5f, 0f, 1f),
            faceCenterY = finiteClamped(rig.faceCenterY, 0.42f, 0f, 1f),
            faceRange = finiteClamped(rig.faceRange, 0.34f, 0.08f, 0.6f),
            hairLineY = finiteClamped(rig.hairLineY, 0.34f, 0f, 1f),
            shoulderLineY = finiteClamped(rig.shoulderLineY, 0.62f, 0f, 1f),
            leftEyeX = finiteClamped(rig.leftEyeX, 0.42f, 0f, 1f),
            rightEyeX = finiteClamped(rig.rightEyeX, 0.58f, 0f, 1f),
            eyeLineY = finiteClamped(rig.eyeLineY, 0.35f, 0f, 1f),
            mouthCenterX = finiteClamped(rig.mouthCenterX, 0.5f, 0f, 1f),
            mouthLineY = finiteClamped(rig.mouthLineY, 0.5f, 0f, 1f)
        )

    private fun normalizeMotion(motion: AvatarIllustrationMeshMotion): AvatarIllustrationMeshMotion =
        AvatarIllustrationMeshMotion(
            meshWarp = finiteClamped(motion.meshWarp, 0f, -1f, 1f),
            depthTilt = finiteClamped(motion.depthTilt, 0f, 0f, 1f),
            leftEyeSquint = finiteClamped(motion.leftEyeSquint, 0f, 0f, 1f),
            rightEyeSquint = finiteClamped(motion.rightEyeSquint, 0f, 0f, 1f),
            mouthDeform = finiteClamped(motion.mouthDeform, 0f, 0f, 1f),
            hairSway = finiteClamped(motion.hairSway, 0f, -1f, 1f),
            shoulderSway = finiteClamped(motion.shoulderSway, 0f, -1f, 1f)
        )

    private fun finiteClamped(value: Float, fallback: Float, minimum: Float, maximum: Float): Float =
        if (value.isFinite()) value.coerceIn(minimum, maximum) else fallback

    private fun createNeutralVertices(columns: Int, rows: Int): FloatArray {
        val vertexColumns = columns + 1
        val vertices = FloatArray(vertexColumns * (rows + 1) * 2)
        for (row in 0..rows) {
            for (column in 0..columns) {
                val offset = (row * vertexColumns + column) * 2
                vertices[offset] = column.toFloat() / columns
                vertices[offset + 1] = row.toFloat() / rows
            }
        }
        return vertices
    }

    private fun createDisplacements(
        neutral: FloatArray,
        rig: AvatarIllustrationMeshRig,
        motion: AvatarIllustrationMeshMotion
    ): DoubleArray {
        val displacements = DoubleArray(neutral.size)
        val faceCenterX = rig.faceCenterX.toDouble()
        val faceCenterY = rig.faceCenterY.toDouble()
        val faceRange = rig.faceRange.toDouble()
        val hairLineY = rig.hairLineY.toDouble()
        val shoulderLineY = rig.shoulderLineY.toDouble()
        val leftEyeX = rig.leftEyeX.toDouble()
        val rightEyeX = rig.rightEyeX.toDouble()
        val eyeLineY = rig.eyeLineY.toDouble()
        val mouthCenterX = rig.mouthCenterX.toDouble()
        val mouthLineY = rig.mouthLineY.toDouble()
        val meshWarp = motion.meshWarp.toDouble()
        val depthTilt = motion.depthTilt.toDouble()
        val leftEyeSquint = motion.leftEyeSquint.toDouble()
        val rightEyeSquint = motion.rightEyeSquint.toDouble()
        val mouthDeform = motion.mouthDeform.toDouble()
        val hairSway = motion.hairSway.toDouble()
        val shoulderSway = motion.shoulderSway.toDouble()
        val eyeSpread = max(abs(rightEyeX - leftEyeX), 0.08)
        val eyeRadiusX = (eyeSpread * 0.42).coerceIn(0.045, 0.095)
        val eyeRadiusY = (faceRange * 0.17).coerceIn(0.04, 0.085)
        val mouthRadiusX = max(eyeSpread * 0.72, faceRange * 0.32).coerceIn(0.075, 0.18)
        val mouthRadiusY = (faceRange * 0.28).coerceIn(0.06, 0.14)
        val faceRadiusX = max(eyeSpread * 1.35, faceRange * 0.72).coerceIn(0.12, 0.42)
        val faceRadiusY = (faceRange * 0.68).coerceIn(0.09, 0.4)
        val hairCenterY = (hairLineY + eyeLineY) * 0.5
        val hairRadiusY = (abs(eyeLineY - hairLineY) * 0.52).coerceIn(0.025, 0.14)
        val shoulderRadiusY = max((1.0 - shoulderLineY) * 0.32, faceRange * 0.18)
            .coerceIn(0.055, 0.18)
        val vertexColumns = rig.columns + 1

        for (row in 1 until rig.rows) {
            for (column in 1 until rig.columns) {
                val offset = (row * vertexColumns + column) * 2
                val x = neutral[offset].toDouble()
                val y = neutral[offset + 1].toDouble()
                var displacementX = 0.0
                var displacementY = 0.0

                val leftEyeWeight = compactRbf(x, y, leftEyeX, eyeLineY, eyeRadiusX, eyeRadiusY)
                val rightEyeWeight = compactRbf(x, y, rightEyeX, eyeLineY, eyeRadiusX, eyeRadiusY)
                displacementY += (eyeLineY - y) * 0.68 * leftEyeSquint * leftEyeWeight
                displacementY += (eyeLineY - y) * 0.68 * rightEyeSquint * rightEyeWeight

                val mouthWeight = compactRbf(
                    x,
                    y,
                    mouthCenterX,
                    mouthLineY,
                    mouthRadiusX,
                    mouthRadiusY
                )
                displacementY += sign(y - mouthLineY) * 0.02 * mouthDeform * mouthWeight

                val faceWeight = compactRbf(
                    x,
                    y,
                    faceCenterX,
                    faceCenterY,
                    faceRadiusX,
                    faceRadiusY
                )
                val faceX = (x - faceCenterX) / faceRadiusX
                val faceY = (y - faceCenterY) / faceRadiusY
                displacementX += meshWarp * 0.018 * faceWeight
                displacementX += depthTilt * 0.012 * faceX * faceWeight
                displacementY += depthTilt * 0.006 * faceY * faceWeight

                val hairWeight = compactRbf(
                    x,
                    y,
                    faceCenterX,
                    hairCenterY,
                    faceRadiusX * 1.08,
                    hairRadiusY
                )
                displacementX += hairSway * 0.02 * hairWeight

                val shoulderWeight = compactRbf(
                    x,
                    y,
                    faceCenterX,
                    shoulderLineY,
                    0.46,
                    shoulderRadiusY
                )
                displacementX += shoulderSway * 0.02 * shoulderWeight

                if (!displacementX.isFinite() || !displacementY.isFinite()) {
                    continue
                }
                val displacement = sqrt(displacementX * displacementX + displacementY * displacementY)
                val limit = MAX_DISPLACEMENT.toDouble() - 1e-7
                val scale = if (displacement > limit) limit / displacement else 1.0
                displacements[offset] = displacementX * scale
                displacements[offset + 1] = displacementY * scale
            }
        }
        return displacements
    }

    private fun compactRbf(
        x: Double,
        y: Double,
        centerX: Double,
        centerY: Double,
        radiusX: Double,
        radiusY: Double
    ): Double {
        val normalizedX = (x - centerX) / radiusX.coerceAtLeast(Double.MIN_VALUE)
        val normalizedY = (y - centerY) / radiusY.coerceAtLeast(Double.MIN_VALUE)
        val radiusSquared = normalizedX * normalizedX + normalizedY * normalizedY
        val compactDistance = max(0.0, 1.0 - radiusSquared)
        return compactDistance * compactDistance
    }

    private fun applyDisplacements(neutral: FloatArray, displacements: DoubleArray, scale: Double): FloatArray =
        FloatArray(neutral.size) { index -> (neutral[index] + displacements[index] * scale).toFloat() }

    private fun minimumTriangleAreaRatio(vertices: FloatArray, columns: Int, rows: Int): Float {
        val neutralDoubleArea = 1.0 / (columns * rows)
        val vertexColumns = columns + 1
        var minimumRatio = Double.POSITIVE_INFINITY
        for (row in 0 until rows) {
            for (column in 0 until columns) {
                val topLeft = row * vertexColumns + column
                val topRight = topLeft + 1
                val bottomLeft = topLeft + vertexColumns
                val bottomRight = bottomLeft + 1
                minimumRatio = minOf(
                    minimumRatio,
                    triangleArea(vertices, topLeft, topRight, bottomLeft) / neutralDoubleArea,
                    triangleArea(vertices, topRight, bottomRight, bottomLeft) / neutralDoubleArea
                )
            }
        }
        return if (minimumRatio.isFinite()) minimumRatio.toFloat() else 0f
    }

    private fun triangleArea(vertices: FloatArray, first: Int, second: Int, third: Int): Double {
        val firstOffset = first * 2
        val secondOffset = second * 2
        val thirdOffset = third * 2
        val firstX = vertices[firstOffset].toDouble()
        val firstY = vertices[firstOffset + 1].toDouble()
        val secondX = vertices[secondOffset].toDouble()
        val secondY = vertices[secondOffset + 1].toDouble()
        val thirdX = vertices[thirdOffset].toDouble()
        val thirdY = vertices[thirdOffset + 1].toDouble()
        return (secondX - firstX) * (thirdY - firstY) - (secondY - firstY) * (thirdX - firstX)
    }

    private fun hasFixedOuterBoundary(
        vertices: FloatArray,
        neutral: FloatArray,
        columns: Int,
        rows: Int
    ): Boolean {
        val vertexColumns = columns + 1
        for (row in 0..rows) {
            for (column in 0..columns) {
                if (row != 0 && row != rows && column != 0 && column != columns) continue
                val offset = (row * vertexColumns + column) * 2
                if (vertices[offset] != neutral[offset] || vertices[offset + 1] != neutral[offset + 1]) return false
            }
        }
        return true
    }

    private fun maximumDisplacement(vertices: FloatArray, neutral: FloatArray): Float {
        var maximum = 0.0
        for (offset in vertices.indices step 2) {
            val deltaX = (vertices[offset] - neutral[offset]).toDouble()
            val deltaY = (vertices[offset + 1] - neutral[offset + 1]).toDouble()
            maximum = max(maximum, sqrt(deltaX * deltaX + deltaY * deltaY))
        }
        return maximum.toFloat()
    }
}
