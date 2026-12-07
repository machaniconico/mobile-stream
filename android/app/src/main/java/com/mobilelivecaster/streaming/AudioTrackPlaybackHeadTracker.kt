package com.mobilelivecaster.streaming

internal class AudioTrackPlaybackHeadTracker {
    private var lastRawPosition = UNSET_POSITION
    private var playedFrames = 0L

    fun observe(rawPosition: Int): Long {
        val unsignedPosition = rawPosition.toLong() and UINT32_MASK
        val previousPosition = lastRawPosition
        lastRawPosition = unsignedPosition
        if (previousPosition == UNSET_POSITION) return playedFrames

        val delta = (unsignedPosition - previousPosition) and UINT32_MASK
        if (delta <= MAX_FORWARD_DELTA) {
            playedFrames = saturatingAdd(playedFrames, delta)
        }
        return playedFrames
    }

    fun currentPlayedFrames(): Long = playedFrames

    fun rebase(rawPosition: Int) {
        lastRawPosition = rawPosition.toLong() and UINT32_MASK
        playedFrames = 0L
    }

    fun reset() {
        lastRawPosition = UNSET_POSITION
        playedFrames = 0L
    }

    private fun saturatingAdd(left: Long, right: Long): Long =
        if (Long.MAX_VALUE - left < right) Long.MAX_VALUE else left + right

    private companion object {
        const val UINT32_MASK = 0xffff_ffffL
        const val MAX_FORWARD_DELTA = 0x7fff_ffffL
        const val UNSET_POSITION = Long.MIN_VALUE
    }
}
