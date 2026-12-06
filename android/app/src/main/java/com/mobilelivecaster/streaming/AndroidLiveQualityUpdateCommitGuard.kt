package com.mobilelivecaster.streaming

internal data class AndroidLiveQualityUpdateTarget(
    val profile: LiveCasterProfile,
    val preparationGeneration: Long,
    val updateGeneration: Long
)

internal class AndroidLiveQualityUpdateCommitGuard {
    private var updateGeneration = 0L

    @Synchronized
    fun begin(
        profile: LiveCasterProfile,
        preparationGeneration: Long
    ): AndroidLiveQualityUpdateTarget {
        updateGeneration = if (updateGeneration == Long.MAX_VALUE) 1L else updateGeneration + 1L
        return AndroidLiveQualityUpdateTarget(
            profile = profile,
            preparationGeneration = preparationGeneration,
            updateGeneration = updateGeneration
        )
    }

    @Synchronized
    fun isCurrent(
        target: AndroidLiveQualityUpdateTarget,
        preparationGeneration: Long
    ): Boolean =
        target.preparationGeneration == preparationGeneration &&
            target.updateGeneration == updateGeneration

    @Synchronized
    fun runIfCurrent(
        target: AndroidLiveQualityUpdateTarget,
        preparationGeneration: Long,
        operation: () -> Unit
    ): Boolean {
        if (!isCurrent(target, preparationGeneration)) return false
        operation()
        return true
    }
}
