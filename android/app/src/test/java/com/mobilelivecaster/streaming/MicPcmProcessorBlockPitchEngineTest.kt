package com.mobilelivecaster.streaming

import java.security.MessageDigest
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * R3 acceptance tests for the block pitch engine path of [MicPcmProcessor]
 * (SPEC section 6.2, K1-K12). Written before the implementation; do not edit
 * after the criteria are locked.
 */
class MicPcmProcessorBlockPitchEngineTest {
    /** Pure L-frame delay that records every call and can inject a failure. */
    private class FakeBlockVoicePitchEngine(
        override val latencyFrames: Int,
        private val channelCount: Int = 2
    ) : BlockVoicePitchEngine {
        private val delayLine = FloatArray(latencyFrames * channelCount)
        private var delayPosition = 0
        val receivedArrays = mutableListOf<FloatArray>()
        val receivedFrameCounts = mutableListOf<Int>()
        val receivedInputs = mutableListOf<FloatArray>()
        val semitoneRequests = mutableListOf<Float>()
        var resetCount = 0
        var closeCount = 0
        var failNextProcess = false

        val processCount: Int get() = receivedFrameCounts.size

        override fun setSemitones(semitones: Float) {
            semitoneRequests += semitones
        }

        override fun reset() {
            resetCount += 1
            delayLine.fill(0f)
            delayPosition = 0
        }

        override fun processInterleaved(samples: FloatArray, frameCount: Int): Boolean {
            receivedArrays += samples
            receivedFrameCounts += frameCount
            receivedInputs += samples.copyOf(frameCount * channelCount)
            if (failNextProcess) {
                failNextProcess = false
                // Deliberately leaves the (pre-pitch, i.e. dry) samples untouched.
                return false
            }
            for (frame in 0 until frameCount) {
                for (channel in 0 until channelCount) {
                    val delayIndex = delayPosition * channelCount + channel
                    val sampleIndex = frame * channelCount + channel
                    val delayed = delayLine[delayIndex]
                    delayLine[delayIndex] = samples[sampleIndex]
                    samples[sampleIndex] = delayed
                }
                delayPosition += 1
                if (delayPosition == latencyFrames) {
                    delayPosition = 0
                }
            }
            return true
        }

        override fun close() {
            closeCount += 1
        }
    }

    // K1
    @Test
    fun `legacy pitch output matches the pre-integration golden digest`() {
        val sampleRate = 44_100
        val processor = MicPcmProcessor(sampleRate, 2)
        val digest = MessageDigest.getInstance("SHA-256")
        val frames = sampleRate
        val input = ByteArray(frames * 2 * 2)
        for (frame in 0 until frames) {
            val t = frame.toDouble() / sampleRate
            val left = 0.22 * StrictMath.sin(2.0 * Math.PI * 220.0 * t) +
                0.14 * StrictMath.sin(2.0 * Math.PI * 1_330.0 * t)
            val right = 0.20 * StrictMath.sin(2.0 * Math.PI * 220.0 * t + 0.7) +
                0.16 * StrictMath.sin(2.0 * Math.PI * 1_330.0 * t + 1.1)
            for ((channel, value) in listOf(left, right).withIndex()) {
                val sample = Math.round(value * 32_767.0).toInt().coerceIn(-32_768, 32_767)
                val index = (frame * 2 + channel) * 2
                input[index] = (sample and 0xff).toByte()
                input[index + 1] = ((sample shr 8) and 0xff).toByte()
            }
        }
        // Split sizes are in samples on purpose: odd values leave a half frame
        // pending between callbacks, which only the legacy path may carry.
        val splitSamples = intArrayOf(1_764, 882, 7, 4_411, 2, 1_001, 3, 2_205)
        val segments = listOf(
            Triple(
                0,
                44_100,
                MicEffectsProfile(enabled = true, voicePitchSemitones = 5f, reverbMix = 0.3f)
            ),
            Triple(
                44_100,
                frames * 2,
                MicEffectsProfile(enabled = true, voicePitchSemitones = -4f, reverbMix = 0.3f)
            )
        )
        for ((startSample, endSample, profile) in segments) {
            var cursor = startSample
            var splitIndex = 0
            while (cursor < endSample) {
                val chunkSamples = minOf(
                    splitSamples[splitIndex % splitSamples.size],
                    endSample - cursor
                )
                splitIndex += 1
                val chunk = input.copyOfRange(cursor * 2, (cursor + chunkSamples) * 2)
                processor.process(chunk, profile)
                digest.update(chunk)
                cursor += chunkSamples
            }
        }
        val actual = digest.digest().joinToString("") { "%02x".format(it) }
        assertEquals(LEGACY_GOLDEN_SHA256, actual)
    }

    // K2
    @Test
    fun `block engine latency drives nominal applied and maximum delay`() {
        val engine = FakeBlockVoicePitchEngine(latencyFrames = 1_764)
        val processor = MicPcmProcessor(44_100, 2, blockPitchEngine = engine)

        assertEquals(1_764, processor.nominalPitchAlgorithmicLatencyFrames())
        assertEquals(1_764, processor.maximumPitchDelayFrames())

        processor.process(steadyStereo(0, 441), pitchProfile(5f))
        assertEquals(1_764, processor.appliedAlgorithmicLatencyFrames())
        assertEquals(1_764, processor.nominalPitchAlgorithmicLatencyFrames())
        assertEquals(1_764, processor.maximumPitchDelayFrames())

        processor.process(steadyStereo(441, 441), pitchProfile(0f))
        assertEquals(0, processor.appliedAlgorithmicLatencyFrames())
        assertEquals(1_764, processor.nominalPitchAlgorithmicLatencyFrames())
        assertEquals(1_764, processor.maximumPitchDelayFrames())
    }

    // K3
    @Test
    fun `block engine warmup zeros exactly the latency prefix across callbacks`() {
        val engine = FakeBlockVoicePitchEngine(latencyFrames = 1_764)
        val processor = MicPcmProcessor(44_100, 2, blockPitchEngine = engine)
        val profile = pitchProfile(5f)

        val warmupFrames = mutableListOf<Int>()
        val ready = mutableListOf<Boolean>()
        val outputs = mutableListOf<ByteArray>()
        for (call in 0 until 3) {
            val buffer = steadyStereo(call * 882, 882)
            val stats = processor.process(buffer, profile)
            warmupFrames += stats.pitchWarmupFrames
            ready += stats.pitchAlignmentReady
            outputs += buffer
        }

        assertEquals(listOf(882, 882, 0), warmupFrames)
        assertEquals(1_764, warmupFrames.sum())
        // Alignment becomes ready in the callback that completes the warmup (legacy meaning).
        assertEquals(listOf(false, true, true), ready)
        assertTrue("first callback is fully silenced", outputs[0].all { it == 0.toByte() })
        assertTrue("second callback is fully silenced", outputs[1].all { it == 0.toByte() })
        assertTrue("third callback carries converted audio", outputs[2].any { it != 0.toByte() })
    }

    // K4
    @Test
    fun `block engine receives pre-pitch samples and reverb runs after it`() {
        val latency = 100
        val inputGainDb = 6f
        val dryEngine = FakeBlockVoicePitchEngine(latencyFrames = latency)
        val wetEngine = FakeBlockVoicePitchEngine(latencyFrames = latency)
        val dryProcessor = MicPcmProcessor(44_100, 2, blockPitchEngine = dryEngine)
        val wetProcessor = MicPcmProcessor(44_100, 2, blockPitchEngine = wetEngine)
        val dryProfile = pitchProfile(5f, reverbMix = 0f, inputGainDb = inputGainDb)
        val wetProfile = pitchProfile(5f, reverbMix = 0.3f, inputGainDb = inputGainDb)

        val activeFrames = 2_000
        val tailFrames = 4_000
        val activeInput = steadyStereo(0, activeFrames)
        val dryActive = activeInput.copyOf()
        val wetActive = activeInput.copyOf()
        dryProcessor.process(dryActive, dryProfile)
        wetProcessor.process(wetActive, wetProfile)
        val dryTail = ByteArray(tailFrames * 4)
        val wetTail = ByteArray(tailFrames * 4)
        dryProcessor.process(dryTail, dryProfile)
        wetProcessor.process(wetTail, wetProfile)

        // The engine sees gain-applied, reverb-free samples (after the 5 ms gate ramp).
        val gain = Math.pow(10.0, inputGainDb.toDouble() / 20.0).toFloat()
        val received = dryEngine.receivedInputs.first()
        for (frame in 300 until activeFrames) {
            for (channel in 0 until 2) {
                val expected = sampleAt(activeInput, frame * 2 + channel) / 32_768f * gain
                assertEquals(
                    "engine input at frame $frame channel $channel",
                    expected,
                    received[frame * 2 + channel],
                    1e-5f
                )
            }
        }
        // Reverb must not alter what the engine receives.
        assertEquals(dryEngine.receivedInputs.size, wetEngine.receivedInputs.size)
        for (index in dryEngine.receivedInputs.indices) {
            assertArrayEquals(
                dryEngine.receivedInputs[index],
                wetEngine.receivedInputs[index],
                0f
            )
        }

        // Without reverb the output is silent once the delayed dry signal has ended.
        for (frame in (latency + 5) until tailFrames) {
            assertEquals(0, sampleAt(dryTail, frame * 2))
            assertEquals(0, sampleAt(dryTail, frame * 2 + 1))
        }
        // With reverb the echo taps (~30-54 ms) ring on after the dry signal ended.
        var tailEnergy = 0L
        for (frame in 1_500 until 3_000) {
            tailEnergy += Math.abs(sampleAt(wetTail, frame * 2)).toLong()
        }
        assertTrue("reverb tail must follow the block engine output", tailEnergy > 0L)
    }

    // K5
    @Test
    fun `zero pitch bypasses the block engine entirely`() {
        val engine = FakeBlockVoicePitchEngine(latencyFrames = 1_764)
        val withEngine = MicPcmProcessor(44_100, 2, blockPitchEngine = engine)
        val reference = MicPcmProcessor(44_100, 2)
        val profile = pitchProfile(0f, reverbMix = 0.3f, inputGainDb = 3f)
        val splitSamples = intArrayOf(882, 7, 1_001, 2, 441)

        var cursorFrame = 0
        var splitIndex = 0
        repeat(12) {
            val samples = splitSamples[splitIndex % splitSamples.size]
            splitIndex += 1
            // Split sizes are in samples, so odd sizes leave a half frame pending (legacy carry).
            val source = steadyStereo(cursorFrame, samples).copyOf(samples * 2)
            cursorFrame += samples / 2
            val actual = source.copyOf()
            val expected = source.copyOf()
            withEngine.process(actual, profile)
            reference.process(expected, profile)
            assertArrayEquals(expected, actual)
        }

        assertEquals(0, engine.processCount)
        assertEquals(0, engine.resetCount)
        assertEquals(0, engine.semitoneRequests.size)
        assertEquals(0, engine.closeCount)
    }

    // K6
    @Test
    fun `dsp reset request resets the block engine and restarts warmup`() {
        val latency = 882
        val engine = FakeBlockVoicePitchEngine(latencyFrames = latency)
        val processor = MicPcmProcessor(44_100, 2, blockPitchEngine = engine)
        val profile = pitchProfile(5f)

        val warmups = mutableListOf<Int>()
        for (call in 0 until 3) {
            warmups += processor.process(steadyStereo(call * 441, 441), profile).pitchWarmupFrames
        }
        assertEquals(listOf(441, 441, 0), warmups)

        val resetsBefore = engine.resetCount
        val semitoneRequestsBefore = engine.semitoneRequests.size
        processor.requestDspReset()
        val restarted = steadyStereo(1_323, 441)
        val firstStats = processor.process(restarted, profile)

        assertEquals(resetsBefore + 1, engine.resetCount)
        assertEquals(semitoneRequestsBefore + 1, engine.semitoneRequests.size)
        assertEquals(5f, engine.semitoneRequests.last(), 0f)
        assertEquals(441, firstStats.pitchWarmupFrames)
        assertFalse(firstStats.pitchAlignmentReady)
        assertTrue("restarted warmup is silent", restarted.all { it == 0.toByte() })

        val secondStats = processor.process(steadyStereo(1_764, 441), profile)
        assertEquals(441, secondStats.pitchWarmupFrames)
        assertTrue(secondStats.pitchAlignmentReady)
        val thirdStats = processor.process(steadyStereo(2_205, 441), profile)
        assertEquals(0, thirdStats.pitchWarmupFrames)
        // No further resets were issued without a new reset request.
        assertEquals(resetsBefore + 1, engine.resetCount)
    }

    // K7
    @Test
    fun `semitone changes reach the block engine clamped`() {
        val engine = FakeBlockVoicePitchEngine(latencyFrames = 100)
        val processor = MicPcmProcessor(44_100, 2, blockPitchEngine = engine)

        processor.process(steadyStereo(0, 200), pitchProfile(5f))
        processor.process(steadyStereo(200, 200), pitchProfile(-4f))
        processor.process(steadyStereo(400, 200), pitchProfile(99f))

        assertEquals(listOf(5f, -4f, 12f), engine.semitoneRequests)
    }

    // K8
    @Test
    fun `block engine failure emits silence and never the dry microphone`() {
        val latency = 100
        val engine = FakeBlockVoicePitchEngine(latencyFrames = latency)
        val processor = MicPcmProcessor(44_100, 2, blockPitchEngine = engine)
        val profile = pitchProfile(5f)

        val warm = steadyStereo(0, 300)
        processor.process(warm, profile)
        assertTrue("warmed up engine produces converted audio", warm.any { it != 0.toByte() })

        val resetsBeforeFailure = engine.resetCount
        engine.failNextProcess = true
        val failing = steadyStereo(300, 200)
        processor.process(failing, profile)
        assertTrue("a failed block must be fully silent", failing.all { it == 0.toByte() })

        val recovering = steadyStereo(500, 300)
        val stats = processor.process(recovering, profile)
        assertTrue("engine is reset after a failure", engine.resetCount > resetsBeforeFailure)
        assertEquals(latency, stats.pitchWarmupFrames)
        for (frame in 0 until latency) {
            assertEquals(0, sampleAt(recovering, frame * 2))
            assertEquals(0, sampleAt(recovering, frame * 2 + 1))
        }
        assertTrue(
            "audio resumes after the restarted warmup",
            (latency until 300).any { sampleAt(recovering, it * 2) != 0 }
        )
    }

    // K9
    @Test
    fun `closed processor emits silence for pitch-configured audio and close is idempotent`() {
        val pitchedEngine = FakeBlockVoicePitchEngine(latencyFrames = 100)
        val pitched = MicPcmProcessor(44_100, 2, blockPitchEngine = pitchedEngine)
        pitched.close()
        pitched.close()
        assertEquals(1, pitchedEngine.closeCount)
        val silent = steadyStereo(0, 600)
        pitched.process(silent, pitchProfile(5f))
        assertTrue("pitch-configured audio after close must be silent", silent.all { it == 0.toByte() })
        assertEquals(0, pitchedEngine.processCount)

        val plainEngine = FakeBlockVoicePitchEngine(latencyFrames = 100)
        val closedPlain = MicPcmProcessor(44_100, 2, blockPitchEngine = plainEngine)
        val reference = MicPcmProcessor(44_100, 2)
        closedPlain.close()
        closedPlain.close()
        assertEquals(1, plainEngine.closeCount)
        val profile = pitchProfile(0f, reverbMix = 0.3f)
        val actual = steadyStereo(0, 600)
        val expected = actual.copyOf()
        closedPlain.process(actual, profile)
        reference.process(expected, profile)
        assertArrayEquals(expected, actual)
        assertTrue("pitch-free audio still passes after close", actual.any { it != 0.toByte() })
        assertEquals(0, plainEngine.processCount)
    }

    // K10
    @Test
    fun `trailing incomplete frame is zeroed and not carried under the block engine`() {
        val latency = 100
        val engine = FakeBlockVoicePitchEngine(latencyFrames = latency)
        val processor = MicPcmProcessor(44_100, 2, blockPitchEngine = engine)
        val profile = pitchProfile(5f)

        processor.process(steadyStereo(0, 500), profile)

        // 50 complete frames, one orphan left sample, one stray byte.
        val ragged = ByteArray(50 * 4 + 2 + 1)
        steadyStereo(500, 50).copyInto(ragged)
        ragged[200] = 0x20
        ragged[201] = 0x4e // orphan sample 20000
        ragged[202] = 0x7f
        processor.process(ragged, profile)

        assertEquals(50, engine.receivedFrameCounts.last())
        assertEquals("the orphan sample is silenced", 0, sampleAt(ragged, 100))

        // The next callback starts on a fresh frame boundary: left stays positive, right negative.
        val next = ByteArray(40 * 4)
        for (frame in 0 until 40) {
            writeSample(next, frame * 2, 5_000)
            writeSample(next, frame * 2 + 1, -5_000)
        }
        processor.process(next, profile)

        assertEquals(40, engine.receivedFrameCounts.last())
        val received = engine.receivedInputs.last()
        for (frame in 0 until 40) {
            assertTrue("left channel of frame $frame", received[frame * 2] > 0f)
            assertTrue("right channel of frame $frame", received[frame * 2 + 1] < 0f)
        }
    }

    // K11
    @Test
    fun `block engine scratch is reused across steady-state callbacks`() {
        val engine = FakeBlockVoicePitchEngine(latencyFrames = 100)
        val processor = MicPcmProcessor(44_100, 2, blockPitchEngine = engine)
        val profile = pitchProfile(5f)

        repeat(6) { call ->
            processor.process(steadyStereo(call * 441, 441), profile)
        }

        assertEquals(6, engine.receivedArrays.size)
        val first = engine.receivedArrays.first()
        for (array in engine.receivedArrays) {
            assertSame("scratch FloatArray must be reused", first, array)
        }
    }

    // K12
    @Test
    fun `stereo frames stay on one warmup and gate phase under the block engine`() {
        val latency = 100
        val engine = FakeBlockVoicePitchEngine(latencyFrames = latency)
        val processor = MicPcmProcessor(44_100, 2, blockPitchEngine = engine)
        val profile = pitchProfile(5f)

        val first = identicalStereo(0, 60)
        val second = identicalStereo(60, 240)
        processor.process(first, profile)
        processor.process(second, profile)
        val output = first + second

        for (frame in 0 until 300) {
            val left = sampleAt(output, frame * 2)
            val right = sampleAt(output, frame * 2 + 1)
            assertEquals("L == R at frame $frame", left, right)
            if (frame < latency) {
                assertEquals("warmup frame $frame is silent", 0, left)
            }
        }
        for (frame in (latency + 2) until 300) {
            assertNotEquals("frame $frame is past the warmup", 0, sampleAt(output, frame * 2))
        }
    }

    private fun pitchProfile(
        semitones: Float,
        reverbMix: Float = 0f,
        inputGainDb: Float = 0f
    ) = MicEffectsProfile(
        enabled = true,
        inputGainDb = inputGainDb,
        noiseGateDb = -70f,
        compression = 0f,
        voicePitchSemitones = semitones,
        reverbMix = reverbMix
    )

    private fun steadyStereo(startFrame: Int, frameCount: Int): ByteArray {
        val buffer = ByteArray(frameCount * 4)
        for (frame in 0 until frameCount) {
            val absolute = startFrame + frame
            writeSample(buffer, frame * 2, 3_000 + (absolute % 11) * 7)
            writeSample(buffer, frame * 2 + 1, -(3_000 + (absolute % 5) * 11))
        }
        return buffer
    }

    private fun identicalStereo(startFrame: Int, frameCount: Int): ByteArray {
        val buffer = ByteArray(frameCount * 4)
        for (frame in 0 until frameCount) {
            val value = 3_000 + ((startFrame + frame) % 11) * 7
            writeSample(buffer, frame * 2, value)
            writeSample(buffer, frame * 2 + 1, value)
        }
        return buffer
    }

    private fun writeSample(buffer: ByteArray, sampleIndex: Int, value: Int) {
        val short = value.toShort().toInt()
        buffer[sampleIndex * 2] = (short and 0xff).toByte()
        buffer[sampleIndex * 2 + 1] = ((short shr 8) and 0xff).toByte()
    }

    private fun sampleAt(buffer: ByteArray, sampleIndex: Int): Int {
        val byteIndex = sampleIndex * 2
        return (
            (buffer[byteIndex + 1].toInt() shl 8) or
                (buffer[byteIndex].toInt() and 0xff)
            ).toShort().toInt()
    }

    private companion object {
        /** SHA-256 of the legacy output, captured from main@7fb1ce1 before the integration. */
        const val LEGACY_GOLDEN_SHA256 =
            "93d58508c3ebdd3c2989a48e1cc8ffae4b17f4d963d985527b695e73be5dcdde"
    }
}
