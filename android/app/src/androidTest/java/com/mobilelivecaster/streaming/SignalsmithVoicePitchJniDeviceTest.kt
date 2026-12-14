package com.mobilelivecaster.streaming

import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlin.math.PI
import kotlin.math.sin
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * R3 acceptance tests for the Signalsmith JNI engine (SPEC section 6.5,
 * J1-J5). Run on an emulator or device with
 * `-PliveCasterVoicePitchSignalsmithEnabled=true`; CI does not execute them.
 * Written before the implementation; do not edit after the criteria are locked.
 */
@RunWith(AndroidJUnit4::class)
class SignalsmithVoicePitchJniDeviceTest {
    // J1
    @Test
    fun nativeLibraryLoadsAndCreatesAnEngineWithLatencyInsideTheBudgetWindow() {
        assertTrue("libraries must load on this build", SignalsmithVoicePitchNative.isAvailable())

        val engine = SignalsmithVoicePitchEngine.createOrNull(SAMPLE_RATE, 2, MAXIMUM_BLOCK_FRAMES)
        assertNotNull("engine must be created", engine)
        try {
            val latency = requireNotNull(engine).latencyFrames
            assertTrue("latency $latency below 35 ms", latency >= (SAMPLE_RATE * 0.035).toInt())
            assertTrue("latency $latency above 50 ms", latency <= (SAMPLE_RATE * 0.050).toInt())
        } finally {
            engine?.close()
        }
    }

    // J2
    @Test
    fun jniProcessShiftsASteadyToneUpward() {
        val engine = requireNotNull(
            SignalsmithVoicePitchEngine.createOrNull(SAMPLE_RATE, 2, MAXIMUM_BLOCK_FRAMES)
        )
        try {
            engine.setSemitones(12f)
            val totalFrames = SAMPLE_RATE * 2
            val chunkFrames = 882
            val output = FloatArray(totalFrames)
            val chunk = FloatArray(chunkFrames * 2)
            var frame = 0
            while (frame < totalFrames) {
                val count = minOf(chunkFrames, totalFrames - frame)
                for (local in 0 until count) {
                    val value = (0.25 * sin(2.0 * PI * INPUT_HZ * (frame + local) / SAMPLE_RATE)).toFloat()
                    chunk[local * 2] = value
                    chunk[local * 2 + 1] = value
                }
                assertTrue("process must succeed", engine.processInterleaved(chunk, count))
                for (local in 0 until count) {
                    output[frame + local] = chunk[local * 2]
                }
                frame += count
            }

            // Skip the warmup and the settling time, then measure over one second.
            val start = engine.latencyFrames + SAMPLE_RATE / 2
            val end = start + SAMPLE_RATE
            assertTrue(end <= totalFrames)
            var crossings = 0
            for (index in (start + 1) until end) {
                if (output[index - 1] < 0f && output[index] >= 0f) {
                    crossings += 1
                }
            }
            val measuredHz = crossings.toDouble() * SAMPLE_RATE / (end - start)
            assertTrue("zero-crossing frequency $measuredHz Hz is not above 330 Hz", measuredHz > 330.0)
        } finally {
            engine.close()
        }
    }

    // J3
    @Test
    fun closedEngineRejectsProcessingAndDoubleCloseIsSafe() {
        val engine = requireNotNull(
            SignalsmithVoicePitchEngine.createOrNull(SAMPLE_RATE, 2, MAXIMUM_BLOCK_FRAMES)
        )
        val latency = engine.latencyFrames
        val buffer = FloatArray(441 * 2) { 0.1f }

        assertTrue(engine.processInterleaved(buffer, 441))
        engine.close()
        assertFalse("a closed engine must reject processing", engine.processInterleaved(buffer, 441))
        engine.close()
        assertFalse(engine.processInterleaved(buffer, 441))
        assertEquals("latency stays readable after close", latency, engine.latencyFrames)
    }

    // J4
    @Test
    fun zeroHandleAndUndersizedBuffersAreRejectedWithoutCrashing() {
        assertTrue(SignalsmithVoicePitchNative.isAvailable())

        assertTrue(SignalsmithVoicePitchNative.nativeProcess(0L, FloatArray(882), 441) < 0)
        assertEquals(0, SignalsmithVoicePitchNative.nativeLatencyFrames(0L))
        SignalsmithVoicePitchNative.nativeSetSemitones(0L, 5f)
        SignalsmithVoicePitchNative.nativeReset(0L)
        SignalsmithVoicePitchNative.nativeRelease(0L)

        val handle = SignalsmithVoicePitchNative.nativeCreate(SAMPLE_RATE, 2, MAXIMUM_BLOCK_FRAMES)
        assertTrue("native engine must be created", handle != 0L)
        try {
            // Needs 441 * 2 samples, only 10 provided.
            assertTrue(SignalsmithVoicePitchNative.nativeProcess(handle, FloatArray(10), 441) < 0)
            assertTrue(SignalsmithVoicePitchNative.nativeProcess(handle, FloatArray(882), -1) < 0)
            // The engine is still usable after the rejected calls.
            assertEquals(0, SignalsmithVoicePitchNative.nativeProcess(handle, FloatArray(882), 441))
        } finally {
            SignalsmithVoicePitchNative.nativeRelease(handle)
        }
        // A zero handle release is a no-op, repeatedly.
        SignalsmithVoicePitchNative.nativeRelease(0L)
        SignalsmithVoicePitchNative.nativeRelease(0L)
    }

    // J5
    @Test
    fun oversizedChunksAreProcessedWithoutError() {
        val handle = SignalsmithVoicePitchNative.nativeCreate(SAMPLE_RATE, 2, MAXIMUM_BLOCK_FRAMES)
        assertTrue("native engine must be created", handle != 0L)
        try {
            val frameCount = 3 * MAXIMUM_BLOCK_FRAMES
            val buffer = FloatArray(frameCount * 2) { index ->
                (0.2 * sin(2.0 * PI * INPUT_HZ * (index / 2) / SAMPLE_RATE)).toFloat()
            }
            SignalsmithVoicePitchNative.nativeSetSemitones(handle, 7f)
            assertEquals(0, SignalsmithVoicePitchNative.nativeProcess(handle, buffer, frameCount))
        } finally {
            SignalsmithVoicePitchNative.nativeRelease(handle)
        }
    }

    private companion object {
        const val SAMPLE_RATE = 44_100
        const val MAXIMUM_BLOCK_FRAMES = SAMPLE_RATE / 10
        const val INPUT_HZ = 220.0
    }
}
