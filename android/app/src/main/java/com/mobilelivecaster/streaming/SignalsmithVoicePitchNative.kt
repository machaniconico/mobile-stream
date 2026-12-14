package com.mobilelivecaster.streaming

/**
 * JNI surface of liblivecaster_voice_pitch. The library is loaded lazily on the
 * first [isAvailable] call (never from a static initializer), so a missing or
 * unloadable library resolves to `false` instead of a class initialization error.
 */
internal object SignalsmithVoicePitchNative {
    private const val LIBRARY_NAME = "livecaster_voice_pitch"

    private val libraryLoaded: Boolean by lazy(LazyThreadSafetyMode.SYNCHRONIZED) {
        try {
            System.loadLibrary(LIBRARY_NAME)
            true
        } catch (error: Throwable) {
            false
        }
    }

    @JvmStatic
    fun isAvailable(): Boolean = libraryLoaded

    /** Returns 0 when the engine cannot be created. */
    @JvmStatic
    external fun nativeCreate(sampleRate: Int, channelCount: Int, maximumBlockFrames: Int): Long

    /** Returns 0 for a zero handle. */
    @JvmStatic
    external fun nativeLatencyFrames(handle: Long): Int

    @JvmStatic
    external fun nativeSetSemitones(handle: Long, semitones: Float)

    @JvmStatic
    external fun nativeReset(handle: Long)

    /** Processes interleaved samples in place; returns 0 on success and a negative value on failure. */
    @JvmStatic
    external fun nativeProcess(handle: Long, interleaved: FloatArray, frameCount: Int): Int

    /** A zero handle is a no-op. */
    @JvmStatic
    external fun nativeRelease(handle: Long)
}
