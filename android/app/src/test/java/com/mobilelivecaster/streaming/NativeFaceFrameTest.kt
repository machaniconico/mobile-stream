package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NativeFaceFrameTest {
    private val point = AndroidFaceLandmarkPoint(x = 0.4, y = 0.6, confidence = 0.85)
    private val landmarks = AndroidFaceLandmarkAnalysis(
        confidence = 0.9,
        faceCenter = point,
        leftEye = null,
        rightEye = point,
        mouthCenter = null,
        hairLineY = 0.2,
        shoulderLineY = 0.8
    )

    private fun frame(analysis: AndroidFaceLandmarkAnalysis?) = NativeFaceFrame(
        yaw = 0.45, pitch = -0.12, roll = 0.03, mouthOpen = 0.51,
        leftBlink = 0.21, rightBlink = 0.1, smile = 0.65, browRaise = 0.3,
        confidence = 0.9, timestamp = 1750000000123.0, faceLandmarkAnalysis = analysis
    )

    @Test
    fun repeatedReadsBuildEqualButIndependentPayloads() {
        val cached = frame(landmarks)
        val first = cached.bridgeValues()
        val second = cached.bridgeValues()
        val firstLandmarks = first["faceLandmarkAnalysis"] as Map<*, *>
        val secondLandmarks = second["faceLandmarkAnalysis"] as Map<*, *>

        assertEquals(first, second)
        assertNotSame(first, second)
        assertNotSame(firstLandmarks, secondLandmarks)
        assertNotSame(firstLandmarks["faceCenter"], secondLandmarks["faceCenter"])
        assertNotSame(firstLandmarks["rightEye"], secondLandmarks["rightEye"])
        val expectedPoint = mapOf("x" to 0.4, "y" to 0.6, "confidence" to 0.85)
        assertEquals(mapOf(
            "yaw" to 0.45, "pitch" to -0.12, "roll" to 0.03, "mouthOpen" to 0.51,
            "leftBlink" to 0.21, "rightBlink" to 0.1, "smile" to 0.65, "browRaise" to 0.3,
            "confidence" to 0.9, "timestamp" to 1750000000123.0,
            "faceLandmarkAnalysis" to mapOf(
                "confidence" to 0.9, "faceCenter" to expectedPoint, "leftEye" to null,
                "rightEye" to expectedPoint, "mouthCenter" to null, "hairLineY" to 0.2,
                "shoulderLineY" to 0.8
            )
        ), first)
    }

    @Test
    fun missingLandmarksRemainAnExplicitNull() {
        val values = frame(null).bridgeValues()
        assertTrue(values.containsKey("faceLandmarkAnalysis"))
        assertNull(values["faceLandmarkAnalysis"])
    }
}
