package com.mobilelivecaster.streaming

internal data class AndroidVrmFrameReadyGateSnapshot(
    val scheduled: Boolean,
    val dirty: Boolean
)

internal class AndroidVrmFrameReadyGate {
    private var scheduled = false
    private var dirty = false

    @Synchronized
    fun signal(): Boolean {
        dirty = true
        if (scheduled) {
            return false
        }
        scheduled = true
        return true
    }

    @Synchronized
    fun beginRun(): Boolean {
        if (!scheduled) {
            return false
        }
        dirty = false
        return true
    }

    @Synchronized
    fun finishRun(): Boolean {
        if (!scheduled) {
            return false
        }
        if (dirty) {
            return true
        }
        scheduled = false
        return false
    }

    @Synchronized
    fun cancel() {
        scheduled = false
        dirty = false
    }

    @Synchronized
    fun snapshot(): AndroidVrmFrameReadyGateSnapshot = AndroidVrmFrameReadyGateSnapshot(
        scheduled = scheduled,
        dirty = dirty
    )
}
