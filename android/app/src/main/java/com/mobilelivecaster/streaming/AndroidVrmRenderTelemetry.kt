package com.mobilelivecaster.streaming

import java.io.FileNotFoundException
import java.io.IOException

internal data class AndroidVrmRenderTelemetrySnapshot(
    val renderAttemptCount: Long = 0L,
    val renderSuccessCount: Long = 0L,
    val renderFailureAttemptCount: Long = 0L,
    val coalescedRequestCount: Long = 0L,
    val lastRenderDurationMs: Long = 0L,
    val maxRenderDurationMs: Long = 0L,
    val lastFailureCode: String = "none"
)

internal class AndroidVrmRenderTelemetry {
    private var renderAttemptCount = 0L
    private var renderSuccessCount = 0L
    private var renderFailureAttemptCount = 0L
    private var coalescedRequestCount = 0L
    private var lastRenderDurationMs = 0L
    private var maxRenderDurationMs = 0L
    private var lastFailureCode = "none"

    @Synchronized
    fun recordAttempt() {
        renderAttemptCount = incrementCapped(renderAttemptCount)
    }

    @Synchronized
    fun recordSuccess(durationMs: Long) {
        renderSuccessCount = incrementCapped(renderSuccessCount)
        recordDuration(durationMs)
    }

    @Synchronized
    fun recordFailure(durationMs: Long, failureCode: String) {
        renderFailureAttemptCount = incrementCapped(renderFailureAttemptCount)
        recordDuration(durationMs)
        lastFailureCode = failureCode.takeIf { it.isNotBlank() } ?: "render-failure"
    }

    @Synchronized
    fun recordCoalescedRequest() {
        coalescedRequestCount = incrementCapped(coalescedRequestCount)
    }

    @Synchronized
    fun snapshot(): AndroidVrmRenderTelemetrySnapshot = AndroidVrmRenderTelemetrySnapshot(
        renderAttemptCount = renderAttemptCount,
        renderSuccessCount = renderSuccessCount,
        renderFailureAttemptCount = renderFailureAttemptCount,
        coalescedRequestCount = coalescedRequestCount,
        lastRenderDurationMs = lastRenderDurationMs,
        maxRenderDurationMs = maxRenderDurationMs,
        lastFailureCode = lastFailureCode
    )

    @Synchronized
    fun reset() {
        renderAttemptCount = 0L
        renderSuccessCount = 0L
        renderFailureAttemptCount = 0L
        coalescedRequestCount = 0L
        lastRenderDurationMs = 0L
        maxRenderDurationMs = 0L
        lastFailureCode = "none"
    }

    private fun recordDuration(durationMs: Long) {
        lastRenderDurationMs = durationMs.coerceIn(0L, MAX_JAVASCRIPT_SAFE_INTEGER)
        maxRenderDurationMs = maxOf(maxRenderDurationMs, lastRenderDurationMs)
    }

    private fun incrementCapped(value: Long): Long =
        if (value >= MAX_JAVASCRIPT_SAFE_INTEGER) MAX_JAVASCRIPT_SAFE_INTEGER else value + 1L

    companion object {
        private const val NANOS_PER_MILLISECOND = 1_000_000L
        private const val MAX_JAVASCRIPT_SAFE_INTEGER = 9_007_199_254_740_991L

        fun elapsedDurationMs(startNanos: Long, endNanos: Long): Long {
            val elapsedNanos = (endNanos - startNanos).coerceAtLeast(0L)
            val wholeMilliseconds = elapsedNanos / NANOS_PER_MILLISECOND
            return (wholeMilliseconds + if (elapsedNanos % NANOS_PER_MILLISECOND == 0L) 0L else 1L)
                .coerceAtMost(MAX_JAVASCRIPT_SAFE_INTEGER)
        }
    }
}

internal object AndroidVrmRenderFailureClassifier {
    fun codeFor(error: Throwable): String = when (error) {
        is OutOfMemoryError -> "memory-pressure"
        is SecurityException -> "asset-access"
        is FileNotFoundException -> "model-not-found"
        is IOException -> "model-io"
        is IllegalArgumentException -> "invalid-input"
        is IllegalStateException -> "renderer-state"
        else -> "render-failure"
    }
}
