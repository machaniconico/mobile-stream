package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidEncoderVideoOutputEvidenceTest {
    @Test
    fun `accepts exact supported nominal frame rates`() {
        listOf(24, 25, 30, 50, 60).forEach { fps ->
            val evaluation = AndroidEncoderVideoOutputEvaluator.evaluate(
                target = target(fps),
                observation = observation(fps = fps.toDouble())
            )

            assertTrue("Expected exact ${fps}fps output to pass", evaluation.passed)
        }
    }

    @Test
    fun `rejects codec-adjusted dimensions`() {
        val evaluation = AndroidEncoderVideoOutputEvaluator.evaluate(
            target = target(30),
            observation = observation(height = 1_088, fps = 30.0)
        )

        assertFalse(evaluation.passed)
        assertEquals("video-output-size-mismatch", evaluation.failureStage)
        assertEquals("unsupported", evaluation.failureKind)
        assertTrue(evaluation.message.contains("1920x1088"))
    }

    @Test
    fun `accepts broadcast fractional nominal frame rate within tolerance`() {
        val evaluation = AndroidEncoderVideoOutputEvaluator.evaluate(
            target = target(30),
            observation = observation(fps = 29.97)
        )

        assertTrue(evaluation.passed)
        assertEquals(30, observation(fps = 29.97).nominalFrameRateForProbe(30))
    }

    @Test
    fun `rejects nominal frame rate outside broadcast tolerance`() {
        val evaluation = AndroidEncoderVideoOutputEvaluator.evaluate(
            target = target(30),
            observation = observation(fps = 25.0)
        )

        assertFalse(evaluation.passed)
        assertEquals("video-output-frame-rate-mismatch", evaluation.failureStage)
        assertEquals("unsupported", evaluation.failureKind)
        assertEquals(0, observation(fps = 25.0).nominalFrameRateForProbe(30))
    }

    @Test
    fun `uses the same absolute and relative tolerance at the boundary`() {
        assertTrue(AndroidEncoderFrameRatePolicy.matches(24, 23.25))
        assertFalse(AndroidEncoderFrameRatePolicy.matches(24, 23.24))
        assertTrue(AndroidEncoderFrameRatePolicy.matches(60, 58.2))
        assertFalse(AndroidEncoderFrameRatePolicy.matches(60, 58.19))
    }

    @Test
    fun `rejects absent output format and absent nominal frame rate`() {
        val absentFormat = AndroidEncoderVideoOutputEvaluator.evaluate(
            target = target(30),
            observation = observation(formatObserved = false, fps = 30.0)
        )
        val absentFrameRate = AndroidEncoderVideoOutputEvaluator.evaluate(
            target = target(30),
            observation = observation(fps = 0.0)
        )

        assertFalse(absentFormat.passed)
        assertEquals("video-output-format-unobserved", absentFormat.failureStage)
        assertEquals("temporarily-unavailable", absentFormat.failureKind)
        assertFalse(absentFrameRate.passed)
        assertEquals("video-output-frame-rate-missing", absentFrameRate.failureStage)
        assertEquals("temporarily-unavailable", absentFrameRate.failureKind)
    }

    @Test
    fun `requires positive non-config encoded output`() {
        val evaluation = AndroidEncoderVideoOutputEvaluator.evaluate(
            target = target(30),
            observation = observation(fps = 30.0, encodedOutputCount = 0)
        )

        assertFalse(evaluation.passed)
        assertEquals("video-encoded-output-missing", evaluation.failureStage)
        assertEquals("temporarily-unavailable", evaluation.failureKind)
    }

    @Test
    fun `one presentation timestamp does not supply missing nominal frame rate`() {
        val observation = observation(fps = 0.0, encodedOutputCount = 0)
            .recordEncodedOutput(presentationTimeUs = 12_345L)
        val evaluation = AndroidEncoderVideoOutputEvaluator.evaluate(target(30), observation)

        assertEquals(1L, observation.encodedOutputCount)
        assertEquals(listOf(12_345L), observation.presentationTimestampsUs)
        assertFalse(evaluation.passed)
        assertEquals("video-output-frame-rate-missing", evaluation.failureStage)
        assertEquals("temporarily-unavailable", evaluation.failureKind)
    }

    @Test
    fun `bounds retained presentation timestamps while preserving output count`() {
        val recorded = (0L until 300L).fold(observation(fps = 30.0, encodedOutputCount = 0)) { current, timestamp ->
            current.recordEncodedOutput(timestamp)
        }

        assertEquals(300L, recorded.encodedOutputCount)
        assertEquals(120, recorded.presentationTimestampsUs.size)
        assertEquals(180L, recorded.presentationTimestampsUs.first())
        assertEquals(299L, recorded.presentationTimestampsUs.last())
    }

    private fun target(fps: Int) = AndroidEncoderVideoOutputTarget(
        width = 1_920,
        height = 1_080,
        nominalFrameRate = fps
    )

    private fun observation(
        formatObserved: Boolean = true,
        width: Int = 1_920,
        height: Int = 1_080,
        fps: Double,
        encodedOutputCount: Long = 1
    ) = AndroidEncoderVideoOutputObservation(
        formatObserved = formatObserved,
        width = width,
        height = height,
        nominalFrameRate = fps,
        encodedOutputCount = encodedOutputCount
    )
}
