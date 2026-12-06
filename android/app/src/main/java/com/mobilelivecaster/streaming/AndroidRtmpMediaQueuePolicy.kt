package com.mobilelivecaster.streaming

internal object AndroidRtmpMediaQueuePolicy {
    const val CONGESTION_PERCENT = 50f
    const val TARGET_QUEUE_DURATION_MS = 1_500L
    const val MIN_CAPACITY = 96
    const val MAX_CAPACITY = 180
    private const val AAC_SAMPLES_PER_FRAME = 1_024L

    fun capacityFor(videoFps: Int, audioSampleRate: Int): Int {
        require(videoFps > 0) { "RTMP queue video FPS must be positive" }
        require(audioSampleRate > 0) { "RTMP queue audio sample rate must be positive" }

        val audioFramesPerSecond =
            (audioSampleRate.toLong() + AAC_SAMPLES_PER_FRAME - 1L) / AAC_SAMPLES_PER_FRAME
        val mediaFramesPerSecond = videoFps.toLong() + audioFramesPerSecond
        val durationScaledCapacity =
            (mediaFramesPerSecond * TARGET_QUEUE_DURATION_MS + 999L) / 1_000L
        return durationScaledCapacity
            .coerceIn(MIN_CAPACITY.toLong(), MAX_CAPACITY.toLong())
            .toInt()
    }
}
