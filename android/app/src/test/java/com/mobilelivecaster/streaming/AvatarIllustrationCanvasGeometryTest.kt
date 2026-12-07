package com.mobilelivecaster.streaming

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AvatarIllustrationCanvasGeometryTest {
    @Test
    fun aspectFitsLandscapeAndPortraitSourcesWithCenteredLetterboxing() {
        val landscape = AvatarIllustrationCanvasGeometry.aspectFitContentRect(
            sourceWidth = 200,
            sourceHeight = 100,
            destinationLeft = 10f,
            destinationTop = 10f,
            destinationRight = 110f,
            destinationBottom = 110f
        )!!
        val portrait = AvatarIllustrationCanvasGeometry.aspectFitContentRect(
            sourceWidth = 100,
            sourceHeight = 200,
            destinationLeft = -50f,
            destinationTop = -40f,
            destinationRight = 50f,
            destinationBottom = 60f
        )!!

        assertEquals(10f, landscape.left, 0f)
        assertEquals(35f, landscape.top, 0f)
        assertEquals(110f, landscape.right, 0f)
        assertEquals(85f, landscape.bottom, 0f)
        assertEquals(-25f, portrait.left, 0f)
        assertEquals(-40f, portrait.top, 0f)
        assertEquals(25f, portrait.right, 0f)
        assertEquals(60f, portrait.bottom, 0f)
    }

    @Test
    fun aspectFitRectRemainsFiniteAndBoundedInsideDestination() {
        val fitted = AvatarIllustrationCanvasGeometry.aspectFitContentRect(
            sourceWidth = 3,
            sourceHeight = 2,
            destinationLeft = -180f,
            destinationTop = -240f,
            destinationRight = 180f,
            destinationBottom = 240f
        )!!

        assertTrue(listOf(fitted.left, fitted.top, fitted.right, fitted.bottom).all(Float::isFinite))
        assertTrue(fitted.left >= -180f)
        assertTrue(fitted.top >= -240f)
        assertTrue(fitted.right <= 180f)
        assertTrue(fitted.bottom <= 240f)
        assertEquals(360f / 240f, (fitted.right - fitted.left) / (fitted.bottom - fitted.top), 0.0001f)
    }

    @Test
    fun aspectFitRectFailsClosedForInvalidOrNonPositiveDimensions() {
        assertNull(AvatarIllustrationCanvasGeometry.aspectFitContentRect(0, 100, 0f, 0f, 100f, 100f))
        assertNull(AvatarIllustrationCanvasGeometry.aspectFitContentRect(100, -1, 0f, 0f, 100f, 100f))
        assertNull(AvatarIllustrationCanvasGeometry.aspectFitContentRect(100, 100, 0f, 0f, 0f, 100f))
        assertNull(AvatarIllustrationCanvasGeometry.aspectFitContentRect(100, 100, 0f, 20f, 100f, 20f))
        assertNull(AvatarIllustrationCanvasGeometry.aspectFitContentRect(100, 100, Float.NaN, 0f, 100f, 100f))
        assertNull(AvatarIllustrationCanvasGeometry.aspectFitContentRect(100, 100, 0f, 0f, Float.POSITIVE_INFINITY, 100f))
    }

    @Test
    fun effectiveExpressionsUsePreviewMaximaWithoutReducingStrongerMotion() {
        val resolved = AvatarIllustrationCanvasGeometry.resolveEffectiveExpressions(
            blink = 0.7f,
            eyeSquint = 0.4f,
            leftEyeSquint = 0.9f,
            rightEyeSquint = 0.2f,
            mouthOpen = 0.8f,
            mouthDeform = 0.3f
        )

        assertEquals(0.7f, resolved.eyeSquint, 0f)
        assertEquals(0.9f, resolved.leftEyeSquint, 0f)
        assertEquals(0.7f, resolved.rightEyeSquint, 0f)
        assertEquals(0.8f, resolved.mouthDeform, 0f)

        val strongerMotion = AvatarIllustrationCanvasGeometry.resolveEffectiveExpressions(
            blink = 0.1f,
            eyeSquint = 0.85f,
            leftEyeSquint = 0.95f,
            rightEyeSquint = 0.9f,
            mouthOpen = 0.2f,
            mouthDeform = 0.88f
        )
        assertEquals(0.85f, strongerMotion.eyeSquint, 0f)
        assertEquals(0.95f, strongerMotion.leftEyeSquint, 0f)
        assertEquals(0.9f, strongerMotion.rightEyeSquint, 0f)
        assertEquals(0.88f, strongerMotion.mouthDeform, 0f)
    }

    @Test
    fun rootEncoderOverlayAspectFitPreservesCenteredPortraitContentAndTransformMetadata() {
        val fitted = requireNotNull(
            AvatarIllustrationCanvasGeometry.aspectFitOverlayTransform(
                sourceWidth = 720,
                sourceHeight = 960,
                outputWidth = 1920,
                outputHeight = 1080,
                transform = ResolvedOverlayTransform(
                    x = 0.1f,
                    y = 0.2f,
                    width = 0.5f,
                    height = 0.4f,
                    rotation = 17f,
                    opacity = 0.63f
                )
            )
        )

        assertEquals(0.265625f, fitted.x, 0.000001f)
        assertEquals(0.2f, fitted.y, 0.000001f)
        assertEquals(0.16875f, fitted.width, 0.000001f)
        assertEquals(0.4f, fitted.height, 0.000001f)
        assertEquals(17f, fitted.rotation, 0f)
        assertEquals(0.63f, fitted.opacity, 0f)
    }

    @Test
    fun rootEncoderOverlayAspectFitRejectsInvalidOutputDimensions() {
        val transform = ResolvedOverlayTransform(0f, 0f, 1f, 1f, 0f, 1f)

        assertNull(AvatarIllustrationCanvasGeometry.aspectFitOverlayTransform(720, 960, 0, 1080, transform))
        assertNull(AvatarIllustrationCanvasGeometry.aspectFitOverlayTransform(720, 960, 1920, -1, transform))
        assertNull(AvatarIllustrationCanvasGeometry.aspectFitOverlayTransform(0, 960, 1920, 1080, transform))
    }

    @Test
    fun rejectsNonPositiveMeshTopology() {
        val normalized = floatArrayOf(0f, 0f, 0.5f, 0.25f, 1f, 1f)
        val output = FloatArray(normalized.size)

        val mapped = AvatarIllustrationCanvasGeometry.mapMeshVertices(
            normalizedVertices = normalized,
            meshColumns = 2,
            meshRows = 0,
            destinationLeft = -180f,
            destinationTop = -240f,
            destinationRight = 180f,
            destinationBottom = 240f,
            outputVertices = output
        )

        assertFalse(mapped)
        assertArrayEquals(FloatArray(normalized.size), output, 0f)
    }

    @Test
    fun mapsValidMeshTopologyIntoNegativeOriginDestinationUsingCallerOwnedBuffer() {
        val normalized = floatArrayOf(0f, 0f, 0.5f, 0f, 1f, 0f, 0f, 1f, 0.5f, 1f, 1f, 1f)
        val output = FloatArray(normalized.size)

        val mapped = AvatarIllustrationCanvasGeometry.mapMeshVertices(
            normalizedVertices = normalized,
            meshColumns = 2,
            meshRows = 1,
            destinationLeft = -180f,
            destinationTop = -240f,
            destinationRight = 180f,
            destinationBottom = 240f,
            outputVertices = output
        )

        assertTrue(mapped)
        assertArrayEquals(
            floatArrayOf(-180f, -240f, 0f, -240f, 180f, -240f, -180f, 240f, 0f, 240f, 180f, 240f),
            output,
            0f
        )
    }

    @Test
    fun rejectsUndersizedEqualMeshBuffersBeforeCanvasDrawing() {
        val normalized = floatArrayOf(0f, 0f)
        val output = floatArrayOf(7f, 8f)

        val mapped = AvatarIllustrationCanvasGeometry.mapMeshVertices(
            normalizedVertices = normalized,
            meshColumns = 2,
            meshRows = 1,
            destinationLeft = 0f,
            destinationTop = 0f,
            destinationRight = 100f,
            destinationBottom = 100f,
            outputVertices = output
        )

        assertFalse(mapped)
        assertArrayEquals(floatArrayOf(7f, 8f), output, 0f)
    }

    @Test
    fun rejectsMeshTopologyWhoseVertexCountOverflowsAnInt() {
        assertFalse(
            AvatarIllustrationCanvasGeometry.mapMeshVertices(
                normalizedVertices = floatArrayOf(),
                meshColumns = Int.MAX_VALUE,
                meshRows = 1,
                destinationLeft = 0f,
                destinationTop = 0f,
                destinationRight = 100f,
                destinationBottom = 100f,
                outputVertices = floatArrayOf()
            )
        )
    }

    @Test
    fun rejectsNonFiniteMappedMeshCoordinatesBeforeCanvasDrawing() {
        val normalized = floatArrayOf(0f, 0f, 1f, 0f, 0f, 1f, 1f, 1f)

        assertFalse(
            AvatarIllustrationCanvasGeometry.mapMeshVertices(
                normalizedVertices = normalized,
                meshColumns = 1,
                meshRows = 1,
                destinationLeft = -Float.MAX_VALUE,
                destinationTop = 0f,
                destinationRight = Float.MAX_VALUE,
                destinationBottom = 100f,
                outputVertices = FloatArray(normalized.size)
            )
        )
    }

    @Test
    fun precomputesContiguousNonOverlappingLegacySliceMappings() {
        val mappings = AvatarIllustrationCanvasGeometry.createSliceMappings(
            sourceHeight = 960,
            sliceCount = 24,
            parameters = defaultSliceParameters()
        )

        assertEquals(24, mappings.size)
        assertEquals(0, mappings.first().sourceTop)
        assertEquals(960, mappings.last().sourceBottom)
        mappings.zipWithNext().forEach { (current, next) ->
            assertEquals(current.sourceBottom, next.sourceTop)
            assertEquals(current.destinationBottom, next.destinationTop, 0f)
        }
        assertTrue(mappings.all { mapping ->
            mapping.destinationLeft.isFinite() &&
                mapping.destinationTop.isFinite() &&
                mapping.destinationRight.isFinite() &&
                mapping.destinationBottom.isFinite() &&
                mapping.destinationRight > mapping.destinationLeft
        })
        assertTrue(mappings.any { mapping -> mapping.destinationLeft != 0f || mapping.destinationRight != 1f })
    }

    @Test
    fun rejectsInvalidLegacySliceGeometry() {
        assertTrue(
            AvatarIllustrationCanvasGeometry.createSliceMappings(
                sourceHeight = 0,
                sliceCount = 24,
                parameters = defaultSliceParameters()
            ).isEmpty()
        )
        assertTrue(
            AvatarIllustrationCanvasGeometry.createSliceMappings(
                sourceHeight = 960,
                sliceCount = 24,
                parameters = defaultSliceParameters().copy(faceRange = Float.NaN)
            ).isEmpty()
        )
    }

    @Test
    fun capsLegacySliceCountAtSourceHeightWithoutZeroHeightRows() {
        val mappings = AvatarIllustrationCanvasGeometry.createSliceMappings(
            sourceHeight = 8,
            sliceCount = 24,
            parameters = defaultSliceParameters()
        )

        assertEquals(8, mappings.size)
        assertTrue(mappings.all { mapping -> mapping.sourceBottom == mapping.sourceTop + 1 })
        assertTrue(
            AvatarIllustrationCanvasGeometry.createSliceVertexBatch(
                sourceWidth = 8,
                sourceHeight = 8,
                mappings = mappings
            ) != null
        )
    }

    @Test
    fun createsOneBatchedTriangleListForLegacySlices() {
        val batch = AvatarIllustrationCanvasGeometry.createSliceVertexBatch(
            sourceWidth = 48,
            sourceHeight = 64,
            mappings = listOf(
                AvatarIllustrationSliceMapping(0, 32, 0.1f, 0f, 0.9f, 0.5f),
                AvatarIllustrationSliceMapping(32, 64, 0f, 0.5f, 1f, 1f)
            )
        )!!

        assertArrayEquals(
            floatArrayOf(
                0.1f, 0f, 0.9f, 0f, 0.9f, 0.5f, 0.1f, 0f, 0.9f, 0.5f, 0.1f, 0.5f,
                0f, 0.5f, 1f, 0.5f, 1f, 1f, 0f, 0.5f, 1f, 1f, 0f, 1f
            ),
            batch.normalizedDestinationVertices,
            0f
        )
        assertArrayEquals(
            floatArrayOf(
                0f, 0f, 48f, 0f, 48f, 32f, 0f, 0f, 48f, 32f, 0f, 32f,
                0f, 32f, 48f, 32f, 48f, 64f, 0f, 32f, 48f, 64f, 0f, 64f
            ),
            batch.sourceTextureVertices,
            0f
        )
    }

    @Test
    fun mapsBatchedSliceVerticesIntoTheFinalDestination() {
        val normalized = floatArrayOf(0f, 0f, 1f, 0f, 1f, 0.5f, 0f, 0f, 1f, 0.5f, 0f, 0.5f)
        val output = FloatArray(normalized.size)

        assertTrue(
            AvatarIllustrationCanvasGeometry.mapSliceVertices(
                normalizedVertices = normalized,
                destinationLeft = 20f,
                destinationTop = 10f,
                destinationRight = 100f,
                destinationBottom = 90f,
                outputVertices = output
            )
        )
        assertArrayEquals(
            floatArrayOf(20f, 10f, 100f, 10f, 100f, 50f, 20f, 10f, 100f, 50f, 20f, 50f),
            output,
            0f
        )
    }

    @Test
    fun rejectsInvalidSliceVertexBatchGeometry() {
        assertNull(
            AvatarIllustrationCanvasGeometry.createSliceVertexBatch(
                sourceWidth = 48,
                sourceHeight = 64,
                mappings = listOf(AvatarIllustrationSliceMapping(32, 32, 0f, 0f, 1f, 0.5f))
            )
        )
        assertFalse(
            AvatarIllustrationCanvasGeometry.mapSliceVertices(
                normalizedVertices = floatArrayOf(0f, 0f),
                destinationLeft = 0f,
                destinationTop = 0f,
                destinationRight = 100f,
                destinationBottom = 100f,
                outputVertices = FloatArray(2)
            )
        )
    }

    private fun defaultSliceParameters(): AvatarIllustrationSliceParameters = AvatarIllustrationSliceParameters(
        faceCenterX = 0.46f,
        faceCenterY = 0.42f,
        faceRange = 0.34f,
        hairLineY = 0.3f,
        shoulderLineY = 0.64f,
        leftEyeX = 0.36f,
        rightEyeX = 0.58f,
        eyeLineY = 0.35f,
        mouthCenterX = 0.48f,
        mouthLineY = 0.52f,
        meshWarp = 0.7f,
        depthTilt = 0.6f,
        eyeSquint = 0.45f,
        mouthDeform = 0.8f,
        hairSway = -0.5f,
        shoulderSway = 0.4f
    )
}
