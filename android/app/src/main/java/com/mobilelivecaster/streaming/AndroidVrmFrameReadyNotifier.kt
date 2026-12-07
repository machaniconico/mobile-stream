package com.mobilelivecaster.streaming

internal class AndroidVrmFrameReadyNotifier {
    @Volatile
    private var listener: (() -> Unit)? = null

    fun setListener(nextListener: (() -> Unit)?) {
        listener = nextListener
    }

    fun notifySafely(): Boolean {
        val callback = listener ?: return false
        return try {
            callback()
            true
        } catch (_: Throwable) {
            false
        }
    }
}
