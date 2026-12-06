package com.mobilelivecaster.streaming

internal data class AndroidLiveSceneUpdateTarget(
    val renderGraphJson: String,
    val transitionJson: String,
    val preparationGeneration: Long,
    val updateGeneration: Long
)

internal class AndroidLiveSceneUpdateCommitGuard {
    private var updateGeneration = 0L

    @Synchronized
    fun begin(
        renderGraphJson: String,
        transitionJson: String,
        preparationGeneration: Long
    ): AndroidLiveSceneUpdateTarget {
        updateGeneration = if (updateGeneration == Long.MAX_VALUE) 1L else updateGeneration + 1L
        return AndroidLiveSceneUpdateTarget(
            renderGraphJson = renderGraphJson,
            transitionJson = transitionJson,
            preparationGeneration = preparationGeneration,
            updateGeneration = updateGeneration
        )
    }

    @Synchronized
    fun isCurrent(
        target: AndroidLiveSceneUpdateTarget,
        preparationGeneration: Long
    ): Boolean =
        target.preparationGeneration == preparationGeneration &&
            target.updateGeneration == updateGeneration

    @Synchronized
    fun runIfCurrent(
        target: AndroidLiveSceneUpdateTarget,
        preparationGeneration: Long,
        operation: () -> Unit
    ): Boolean {
        if (!isCurrent(target, preparationGeneration)) return false
        operation()
        return true
    }
}
