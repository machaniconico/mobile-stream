package com.mobilelivecaster.streaming

/**
 * Monotonic EGL generation counter. Handles are compared with [Any.equals], never by reference: on Android
 * `eglGetCurrentContext()` returns a fresh `EGLContext` wrapper for the same native handle on every call, and the
 * wrapper's `equals` compares that native handle. A reused handle after a context loss is still a new generation
 * because [onContextLost] forgets the last observed handle.
 */
internal class LayeredRigEglGenerationTracker {
    private val lock = Any()
    private var lastHandle: Any? = null

    @Volatile
    var current: Long = 0L
        private set

    fun onContextCreated(handle: Any?): Long = synchronized(lock) {
        lastHandle = handle
        advance()
    }

    fun observe(handle: Any?): Long = synchronized(lock) {
        if (handle != lastHandle) {
            lastHandle = handle
            advance()
        } else {
            current
        }
    }

    fun onContextLost(): Long = synchronized(lock) {
        lastHandle = null
        advance()
    }

    fun isCurrent(generation: Long): Boolean = generation == current

    private fun advance(): Long {
        current += 1
        return current
    }
}
