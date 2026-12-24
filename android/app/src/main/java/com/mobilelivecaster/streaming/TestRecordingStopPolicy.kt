package com.mobilelivecaster.streaming

internal object TestRecordingStopPolicy {
    fun evaluate(elapsedMs: Long, writtenBytes: Long, durationMs: Long, maxBytes: Long): String? = when {
        elapsedMs >= durationMs -> "max-duration"
        writtenBytes >= maxBytes -> "byte-limit"
        else -> null
    }
}
