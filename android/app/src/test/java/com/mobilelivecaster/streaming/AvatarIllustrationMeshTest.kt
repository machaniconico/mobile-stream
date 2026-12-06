package com.mobilelivecaster.streaming

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.sign

class AvatarIllustrationMeshTest {
    @Test
    fun neutralMotionReturnsExactIdentityGrid() {
        val rig = testRig()
        val mesh = AvatarIllustrationMesh.generate(rig)

        assertArrayEquals(neutralVertices(rig.columns, rig.rows), mesh.normalizedVertices, 0f)
        assertEquals(0f, mesh.safety.maxDisplacement, 0f)
        assertEquals(1f, mesh.safety.minTriangleAreaRatio, 0.00001f)
    }

    @Test
    fun leftAndRightEyeSquintsStayInsideTheirOwnCompactRegions() {
        val rig = testRig()
        val neutral = neutralVertices(rig.columns, rig.rows)
        val left = AvatarIllustrationMesh.generate(
            rig,
            AvatarIllustrationMeshMotion(leftEyeSquint = 1f)
        )
        val right = AvatarIllustrationMesh.generate(
            rig,
            AvatarIllustrationMeshMotion(rightEyeSquint = 1f)
        )

        val leftChanged = changedOffsets(left.normalizedVertices, neutral)
        val rightChanged = changedOffsets(right.normalizedVertices, neutral)
        assertTrue(leftChanged.isNotEmpty())
        assertTrue(rightChanged.isNotEmpty())
        leftChanged.forEach { offset ->
            assertTrue(neutral[offset] < 0.5f)
            assertTrue(abs(neutral[offset + 1] - rig.eyeLineY) < 0.085f)
        }
        rightChanged.forEach { offset ->
            assertTrue(neutral[offset] > 0.5f)
            assertTrue(abs(neutral[offset + 1] - rig.eyeLineY) < 0.085f)
        }
    }

    @Test
    fun mouthExpandsAwayFromItsCenterInsideCompactRegion() {
        val rig = testRig()
        val neutral = neutralVertices(rig.columns, rig.rows)
        val mesh = AvatarIllustrationMesh.generate(
            rig,
            AvatarIllustrationMeshMotion(mouthDeform = 1f)
        )
        val changed = changedOffsets(mesh.normalizedVertices, neutral)

        assertTrue(changed.isNotEmpty())
        changed.forEach { offset ->
            val x = neutral[offset]
            val y = neutral[offset + 1]
            assertTrue(abs(x - rig.mouthCenterX) < 0.18f)
            assertTrue(abs(y - rig.mouthLineY) < 0.14f)
            assertEquals(sign(y - rig.mouthLineY), sign(mesh.normalizedVertices[offset + 1] - y), 0f)
        }
    }

    @Test
    fun combinedMotionKeepsOuterBoundaryFixed() {
        val rig = testRig()
        val neutral = neutralVertices(rig.columns, rig.rows)
        val mesh = AvatarIllustrationMesh.generate(rig, maximumMotion())
        val vertexColumns = rig.columns + 1

        for (row in 0..rig.rows) {
            for (column in 0..rig.columns) {
                if (row != 0 && row != rig.rows && column != 0 && column != rig.columns) continue
                val offset = (row * vertexColumns + column) * 2
                assertEquals(neutral[offset], mesh.normalizedVertices[offset], 0f)
                assertEquals(neutral[offset + 1], mesh.normalizedVertices[offset + 1], 0f)
            }
        }
        assertTrue(mesh.safety.outerBoundaryFixed)
    }

    @Test
    fun maximumMotionProducesFiniteBoundedNonFlippedTriangles() {
        val mesh = AvatarIllustrationMesh.generate(
            testRig().copy(columns = 99, rows = -4, faceCenterX = Float.NaN),
            maximumMotion()
        )

        assertEquals(16, mesh.columns)
        assertEquals(8, mesh.rows)
        assertTrue(mesh.normalizedVertices.all { it.isFinite() })
        assertTrue(mesh.safety.isFinite)
        assertTrue(mesh.safety.maxDisplacement <= AvatarIllustrationMesh.MAX_DISPLACEMENT)
        assertTrue(mesh.safety.minTriangleAreaRatio >= AvatarIllustrationMesh.MIN_TRIANGLE_AREA_RATIO)
        assertTrue(mesh.safety.appliedDisplacementScale in 0f..1f)
    }

    @Test
    fun mirroredAnchorsAndSignedMotionProduceMirroredVertices() {
        val rig = testRig().copy(
            faceCenterX = 0.46f,
            leftEyeX = 0.31f,
            rightEyeX = 0.57f,
            mouthCenterX = 0.47f
        )
        val motion = AvatarIllustrationMeshMotion(
            meshWarp = 0.7f,
            depthTilt = 0.8f,
            leftEyeSquint = 0.9f,
            rightEyeSquint = 0.25f,
            mouthDeform = 0.8f,
            hairSway = 0.6f,
            shoulderSway = -0.5f
        )
        val mirroredRig = rig.copy(
            faceCenterX = 1f - rig.faceCenterX,
            leftEyeX = 1f - rig.rightEyeX,
            rightEyeX = 1f - rig.leftEyeX,
            mouthCenterX = 1f - rig.mouthCenterX
        )
        val mirroredMotion = motion.copy(
            meshWarp = -motion.meshWarp,
            leftEyeSquint = motion.rightEyeSquint,
            rightEyeSquint = motion.leftEyeSquint,
            hairSway = -motion.hairSway,
            shoulderSway = -motion.shoulderSway
        )
        val mesh = AvatarIllustrationMesh.generate(rig, motion)
        val mirrored = AvatarIllustrationMesh.generate(mirroredRig, mirroredMotion)
        val vertexColumns = rig.columns + 1

        for (row in 0..rig.rows) {
            for (column in 0..rig.columns) {
                val offset = (row * vertexColumns + column) * 2
                val mirroredOffset = (row * vertexColumns + (rig.columns - column)) * 2
                assertEquals(1f - mesh.normalizedVertices[offset], mirrored.normalizedVertices[mirroredOffset], 0.000002f)
                assertEquals(mesh.normalizedVertices[offset + 1], mirrored.normalizedVertices[mirroredOffset + 1], 0.000002f)
            }
        }
    }

    @Test
    fun canonicalMotionMatchesSharedCrossPlatformVertices() {
        val rig = testRig().copy(
            columns = 8,
            rows = 16,
            faceCenterX = 0.46f,
            leftEyeX = 0.31f,
            rightEyeX = 0.57f,
            mouthCenterX = 0.47f
        )
        val mesh = AvatarIllustrationMesh.generate(
            rig,
            AvatarIllustrationMeshMotion(
                meshWarp = 0.7f,
                depthTilt = 0.8f,
                leftEyeSquint = 0.9f,
                rightEyeSquint = 0.25f,
                mouthDeform = 0.8f,
                hairSway = 0.6f,
                shoulderSway = -0.5f
            )
        )
        val expected = arrayOf(
            floatArrayOf(2f, 5f, 0.2535853f, 0.31416175f),
            floatArrayOf(3f, 6f, 0.38269398f, 0.37160128f),
            floatArrayOf(4f, 7f, 0.5132836f, 0.43728602f),
            floatArrayOf(5f, 8f, 0.6345039f, 0.5004900f),
            floatArrayOf(6f, 12f, 0.7481601f, 0.75f)
        )

        assertEquals(1f, mesh.safety.appliedDisplacementScale, 0f)
        assertEquals(0.01878977f, mesh.safety.maxDisplacement, 0.000002f)
        assertEquals(0.82892297f, mesh.safety.minTriangleAreaRatio, 0.00002f)
        val vertexColumns = mesh.columns + 1
        expected.forEach { value ->
            val offset = (value[1].toInt() * vertexColumns + value[0].toInt()) * 2
            assertEquals(value[2], mesh.normalizedVertices[offset], 0.000002f)
            assertEquals(value[3], mesh.normalizedVertices[offset + 1], 0.000002f)
        }
    }

    private fun testRig(): AvatarIllustrationMeshRig = AvatarIllustrationMeshRig(
        columns = 16,
        rows = 32,
        faceCenterX = 0.5f,
        faceCenterY = 0.45f,
        faceRange = 0.4f,
        hairLineY = 0.2f,
        shoulderLineY = 0.78f,
        leftEyeX = 0.36f,
        rightEyeX = 0.64f,
        eyeLineY = 0.35f,
        mouthCenterX = 0.5f,
        mouthLineY = 0.56f
    )

    private fun maximumMotion(): AvatarIllustrationMeshMotion = AvatarIllustrationMeshMotion(
        meshWarp = 1f,
        depthTilt = 1f,
        leftEyeSquint = 1f,
        rightEyeSquint = 1f,
        mouthDeform = 1f,
        hairSway = -1f,
        shoulderSway = 1f
    )

    private fun neutralVertices(columns: Int, rows: Int): FloatArray {
        val vertexColumns = columns + 1
        return FloatArray(vertexColumns * (rows + 1) * 2).also { vertices ->
            for (row in 0..rows) {
                for (column in 0..columns) {
                    val offset = (row * vertexColumns + column) * 2
                    vertices[offset] = column.toFloat() / columns
                    vertices[offset + 1] = row.toFloat() / rows
                }
            }
        }
    }

    private fun changedOffsets(vertices: FloatArray, neutral: FloatArray): List<Int> =
        vertices.indices
            .step(2)
            .filter { offset ->
                hypot(
                    (vertices[offset] - neutral[offset]).toDouble(),
                    (vertices[offset + 1] - neutral[offset + 1]).toDouble()
                ) > 1e-7
            }
}
