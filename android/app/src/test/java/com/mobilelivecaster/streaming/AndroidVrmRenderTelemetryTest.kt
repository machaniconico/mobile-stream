package com.mobilelivecaster.streaming

import java.io.FileNotFoundException
import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Test

class AndroidVrmRenderTelemetryTest {
    @Test
    fun `retains bounded operational counters durations and failure code`() {
        val telemetry = AndroidVrmRenderTelemetry()

        telemetry.recordAttempt()
        telemetry.recordSuccess(durationMs = 181L)
        telemetry.recordCoalescedRequest()
        telemetry.recordAttempt()
        telemetry.recordFailure(durationMs = 420L, failureCode = "model-io")

        assertEquals(
            AndroidVrmRenderTelemetrySnapshot(
                renderAttemptCount = 2L,
                renderSuccessCount = 1L,
                renderFailureAttemptCount = 1L,
                coalescedRequestCount = 1L,
                lastRenderDurationMs = 420L,
                maxRenderDurationMs = 420L,
                lastFailureCode = "model-io"
            ),
            telemetry.snapshot()
        )

        telemetry.reset()
        assertEquals(AndroidVrmRenderTelemetrySnapshot(), telemetry.snapshot())
    }

    @Test
    fun `rounds elapsed render duration up without accepting negative time`() {
        assertEquals(0L, AndroidVrmRenderTelemetry.elapsedDurationMs(5_000_000L, 4_000_000L))
        assertEquals(1L, AndroidVrmRenderTelemetry.elapsedDurationMs(0L, 1L))
        assertEquals(2L, AndroidVrmRenderTelemetry.elapsedDurationMs(0L, 1_000_001L))
    }

    @Test
    fun `classifies failures without retaining exception messages`() {
        assertEquals("memory-pressure", AndroidVrmRenderFailureClassifier.codeFor(OutOfMemoryError("secret")))
        assertEquals("asset-access", AndroidVrmRenderFailureClassifier.codeFor(SecurityException("secret")))
        assertEquals("model-not-found", AndroidVrmRenderFailureClassifier.codeFor(FileNotFoundException("secret")))
        assertEquals("model-io", AndroidVrmRenderFailureClassifier.codeFor(IOException("secret")))
        assertEquals("invalid-input", AndroidVrmRenderFailureClassifier.codeFor(IllegalArgumentException("secret")))
        assertEquals("renderer-state", AndroidVrmRenderFailureClassifier.codeFor(IllegalStateException("secret")))
        assertEquals("render-failure", AndroidVrmRenderFailureClassifier.codeFor(RuntimeException("secret")))
    }
}
