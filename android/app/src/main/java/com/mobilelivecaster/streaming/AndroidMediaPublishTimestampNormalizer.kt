package com.mobilelivecaster.streaming

internal class AndroidMediaPublishTimestampNormalizer(
    private val monotonicClockUs: () -> Long = { System.nanoTime() / 1_000L }
) {
    private var generationEpochObservedAtUs: Long? = null
    private val video = TrackState()
    private val audio = TrackState()

    @Synchronized
    fun reset() {
        resetGeneration()
    }

    @Synchronized
    fun startGeneration() {
        resetGeneration()
    }

    @Synchronized
    fun normalizeVideo(
        sourceTimestampUs: Long,
        observedAtUs: Long = monotonicClockUs(),
        timelineOffsetUs: Long = 0L
    ): Long = normalize(video, sourceTimestampUs, observedAtUs, timelineOffsetUs)

    @Synchronized
    fun normalizeAudio(sourceTimestampUs: Long, observedAtUs: Long = monotonicClockUs()): Long =
        normalize(audio, sourceTimestampUs, observedAtUs, timelineOffsetUs = 0L)

    private fun normalize(
        track: TrackState,
        sourceTimestampUs: Long,
        observedAtUs: Long,
        timelineOffsetUs: Long
    ): Long {
        val source = sourceTimestampUs.coerceAtLeast(0L)
        val observed = observedAtUs.coerceAtLeast(0L)
        val generationEpoch = generationEpochObservedAtUs
            ?: observed.also { generationEpochObservedAtUs = it }
        val firstSource = track.firstSourceUs
            ?: source.also { track.firstSourceUs = it }
        val firstObservedAt = track.firstObservedAtUs
            ?: observed.also { track.firstObservedAtUs = it }
        val candidate = saturatingAdd(
            nonNegativeDelta(firstObservedAt, generationEpoch),
            nonNegativeDelta(source, firstSource)
        )
        val timelineCandidate = saturatingAdd(candidate, timelineOffsetUs.coerceAtLeast(0L))
        val normalized = maxOf(track.lastNormalizedUs, timelineCandidate)
        track.lastNormalizedUs = normalized
        return normalized
    }

    private fun resetGeneration() {
        generationEpochObservedAtUs = null
        video.clear()
        audio.clear()
    }

    private fun nonNegativeDelta(value: Long, baseline: Long): Long =
        if (value <= baseline) 0L else value - baseline

    private fun saturatingAdd(left: Long, right: Long): Long =
        if (Long.MAX_VALUE - left < right) Long.MAX_VALUE else left + right

    private class TrackState {
        var firstSourceUs: Long? = null
        var firstObservedAtUs: Long? = null
        var lastNormalizedUs = 0L

        fun clear() {
            firstSourceUs = null
            firstObservedAtUs = null
            lastNormalizedUs = 0L
        }
    }
}
