package com.mobilelivecaster.streaming

internal class AndroidCaptionPlayback<T>(
    private val stages: List<Stage<T>>,
    private val finalFrame: T?
) {
    data class Stage<T>(val expiresAtMillis: Long, val frame: T?)

    val firstAvailableFrame: T?
        get() = stages.firstNotNullOfOrNull { it.frame } ?: finalFrame

    fun frameAt(elapsedMillis: Long): T? {
        for (stage in stages) {
            if (elapsedMillis < stage.expiresAtMillis) return stage.frame
        }
        return finalFrame
    }
}
