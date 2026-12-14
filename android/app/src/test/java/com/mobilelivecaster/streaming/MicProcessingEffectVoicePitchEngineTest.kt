package com.mobilelivecaster.streaming

import android.app.Application
import kotlin.math.abs
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * R3 acceptance tests for the block pitch engine integration of
 * [MicProcessingEffect] (SPEC section 6.3, E1-E11). Written before the
 * implementation; do not edit after the criteria are locked.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [35])
class MicProcessingEffectVoicePitchEngineTest {
    /** Pure L-frame delay that records lifecycle calls and can inject a failure. */
    private class FakeBlockVoicePitchEngine(
        override val latencyFrames: Int,
        private val channelCount: Int
    ) : BlockVoicePitchEngine {
        private val delayLine = FloatArray(latencyFrames * channelCount)
        private var delayPosition = 0
        var processCount = 0
        var resetCount = 0
        var closeCount = 0
        var failNextProcess = false

        override fun setSemitones(semitones: Float) = Unit

        override fun reset() {
            resetCount += 1
            delayLine.fill(0f)
            delayPosition = 0
        }

        override fun processInterleaved(samples: FloatArray, frameCount: Int): Boolean {
            processCount += 1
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

    private class FakeEngineFactory(private val latencyFrames: Int) {
        val calls = mutableListOf<Triple<Int, Int, Int>>()
        var engine: FakeBlockVoicePitchEngine? = null

        val factory: (Int, Int, Int) -> BlockVoicePitchEngine? = { sampleRate, channelCount, maximumBlockFrames ->
            calls += Triple(sampleRate, channelCount, maximumBlockFrames)
            FakeBlockVoicePitchEngine(latencyFrames, channelCount).also { engine = it }
        }
    }

    private class ScenarioResult(val pcm: ByteArray, val timelineOffsets: List<Long>)

    // E1
    @Test
    fun `default profile keeps the legacy engine and the 32 ms broadcast budget`() {
        val expectedOffsetUs = 1_411L * 1_000_000L / 44_100L
        val factory = FakeEngineFactory(1_764)
        for (supplied in listOf<((Int, Int, Int) -> BlockVoicePitchEngine?)?>(null, factory.factory)) {
            val effect = newEffect(MicEffectsProfile(), supplied)
            try {
                assertEquals(expectedOffsetUs, effect.broadcastTimelineOffsetUs())
                val snapshot = effect.snapshot()
                assertEquals("legacy", snapshot.micEffectsVoicePitchEngineRequested)
                assertEquals("legacy", snapshot.micEffectsVoicePitchEngineActive)
                assertEquals("", snapshot.micEffectsVoicePitchEngineFallbackReason)
                assertEquals(0, snapshot.micEffectsVoicePitchEngineFailureCount)
            } finally {
                effect.release()
            }
        }
        assertEquals("the legacy request never builds a block engine", 0, factory.calls.size)
    }

    // E2
    @Test
    fun `signalsmith request without a factory falls back to legacy with a reason`() {
        val effect = newEffect(signalsmithProfile(), factory = null)
        try {
            val snapshot = effect.snapshot()
            assertEquals("signalsmith", snapshot.micEffectsVoicePitchEngineRequested)
            assertEquals("legacy", snapshot.micEffectsVoicePitchEngineActive)
            assertTrue(
                "fallback reason must be non-empty",
                snapshot.micEffectsVoicePitchEngineFallbackReason.isNotEmpty()
            )
            assertTrue(
                snapshot.micEffectsVoicePitchEngineFallbackReason,
                snapshot.micEffectsVoicePitchEngineFallbackReason in
                    setOf("build-flag-disabled", "publisher-unsupported")
            )
            assertEquals(1_411L * 1_000_000L / 44_100L, effect.broadcastTimelineOffsetUs())
        } finally {
            effect.release()
        }
    }

    // E3
    @Test
    fun `signalsmith request with a failing factory falls back to legacy with a reason`() {
        var factoryCalls = 0
        val failing: (Int, Int, Int) -> BlockVoicePitchEngine? = { _, _, _ ->
            factoryCalls += 1
            null
        }
        val fallback = newEffect(signalsmithProfile(), failing)
        val legacy = newEffect(signalsmithProfile().copy(voicePitchEngine = "legacy"), factory = null)
        try {
            assertEquals(1, factoryCalls)
            val snapshot = fallback.snapshot()
            assertEquals("signalsmith", snapshot.micEffectsVoicePitchEngineRequested)
            assertEquals("legacy", snapshot.micEffectsVoicePitchEngineActive)
            assertEquals("engine-create-failed", snapshot.micEffectsVoicePitchEngineFallbackReason)
            assertEquals(legacy.broadcastTimelineOffsetUs(), fallback.broadcastTimelineOffsetUs())

            for (call in 0 until 3) {
                val source = ramp(call * 1_000, 1_000)
                val actual = fallback.processCapturedMic(source, source.size)
                val expected = legacy.processCapturedMic(source, source.size)
                assertArrayEquals("fallback output call $call", expected, actual)
            }
        } finally {
            fallback.release()
            legacy.release()
        }
    }

    // E4
    @Test
    fun `signalsmith session sizes the budget and video timeline offset from engine latency`() {
        val factory = FakeEngineFactory(1_764)
        val effect = newEffect(signalsmithProfile(), factory.factory)
        try {
            assertEquals(listOf(Triple(44_100, 2, 4_410)), factory.calls)
            assertEquals(40_000L, effect.broadcastTimelineOffsetUs())

            val mic = ramp(0, 441)
            val app = ramp(5_000, 441)
            val result = effect.processForBroadcast(
                micBuffer = mic,
                capturedMicByteCount = mic.size,
                appAudioBuffer = app,
                capturedAppAudioByteCount = app.size,
                appAudioCaptureGeneration = 1L
            )
            assertEquals(40_000L, result.timelineOffsetUs)
            val snapshot = effect.snapshot()
            assertEquals("signalsmith", snapshot.micEffectsVoicePitchEngineActive)
        } finally {
            effect.release()
        }
    }

    // E5
    @Test
    fun `signalsmith microphone and app audio impulses land on the same broadcast frame`() {
        val latency = 441
        val impulseFrame = 441 * 3 + 100
        val totalFrames = 441 * 12
        val micOnly = broadcastScenario(5f, true, false, latency, impulseFrame, totalFrames)
        val appOnly = broadcastScenario(5f, false, true, latency, impulseFrame, totalFrames)
        val both = broadcastScenario(5f, true, true, latency, impulseFrame, totalFrames)

        assertEquals("microphone impulse", impulseFrame + latency, peakFrame(micOnly.pcm))
        assertEquals("app audio impulse", impulseFrame + latency, peakFrame(appOnly.pcm))
        assertEquals("combined impulses", impulseFrame + latency, peakFrame(both.pcm))
        val landing = (impulseFrame + latency) * 2
        assertTrue(
            "both sources contribute to the same frame",
            abs(sampleAt(both.pcm, landing)) > abs(sampleAt(micOnly.pcm, landing)) &&
                abs(sampleAt(both.pcm, landing)) > abs(sampleAt(appOnly.pcm, landing))
        )
    }

    // E6
    @Test
    fun `signalsmith session keeps its fixed budget while pitch is bypassed`() {
        val latency = 441
        val expectedOffsetUs = latency.toLong() * 1_000_000L / 44_100L
        val impulseFrame = 441 * 3 + 100
        val totalFrames = 441 * 12

        val micOnly = broadcastScenario(0f, true, false, latency, impulseFrame, totalFrames)
        val appOnly = broadcastScenario(0f, false, true, latency, impulseFrame, totalFrames)
        assertEquals("bypassed microphone impulse", impulseFrame + latency, peakFrame(micOnly.pcm))
        assertEquals("bypassed app audio impulse", impulseFrame + latency, peakFrame(appOnly.pcm))
        assertEquals(listOf(expectedOffsetUs), micOnly.timelineOffsets.distinct())

        // Bypassed -> converted mid-stream: the budget and the landing frame stay fixed.
        val switchFrame = 441 * 4
        val lateImpulseFrame = 441 * 30 + 100
        val lateTotalFrames = 441 * 40
        val switchedMic = broadcastScenario(
            0f, true, false, latency, lateImpulseFrame, lateTotalFrames,
            switchAtFrame = switchFrame, switchToSemitones = 5f
        )
        val switchedApp = broadcastScenario(
            0f, false, true, latency, lateImpulseFrame, lateTotalFrames,
            switchAtFrame = switchFrame, switchToSemitones = 5f
        )
        assertEquals(listOf(expectedOffsetUs), switchedMic.timelineOffsets.distinct())
        assertEquals(lateImpulseFrame + latency, peakFrame(switchedMic.pcm))
        assertEquals(lateImpulseFrame + latency, peakFrame(switchedApp.pcm))

        // Converted -> bypassed mid-stream: the budget is unchanged.
        val switchedBack = broadcastScenario(
            5f, true, false, latency, lateImpulseFrame, lateTotalFrames,
            switchAtFrame = switchFrame, switchToSemitones = 0f
        )
        assertEquals(listOf(expectedOffsetUs), switchedBack.timelineOffsets.distinct())
    }

    // E7
    @Test
    fun `live engine change request never switches the active engine`() {
        val factory = FakeEngineFactory(1_764)
        val signalsmith = newEffect(signalsmithProfile(), factory.factory)
        try {
            assertEquals(40_000L, signalsmith.broadcastTimelineOffsetUs())
            signalsmith.updateProfile(signalsmithProfile().copy(voicePitchEngine = "legacy"), BroadcastMixerProfile())
            var snapshot = signalsmith.snapshot()
            assertEquals("legacy", snapshot.micEffectsVoicePitchEngineRequested)
            assertEquals("signalsmith", snapshot.micEffectsVoicePitchEngineActive)
            assertEquals(40_000L, signalsmith.broadcastTimelineOffsetUs())

            signalsmith.updateProfile(signalsmithProfile(), BroadcastMixerProfile())
            snapshot = signalsmith.snapshot()
            assertEquals("signalsmith", snapshot.micEffectsVoicePitchEngineRequested)
            assertEquals("signalsmith", snapshot.micEffectsVoicePitchEngineActive)
            assertEquals(40_000L, signalsmith.broadcastTimelineOffsetUs())
        } finally {
            signalsmith.release()
        }
        assertEquals("the engine is built exactly once", 1, factory.calls.size)

        val legacyFactory = FakeEngineFactory(1_764)
        val legacy = newEffect(MicEffectsProfile(enabled = true, voicePitchSemitones = 5f), legacyFactory.factory)
        val legacyOffsetUs = 1_411L * 1_000_000L / 44_100L
        try {
            assertEquals(legacyOffsetUs, legacy.broadcastTimelineOffsetUs())
            legacy.updateProfile(signalsmithProfile(), BroadcastMixerProfile())
            var snapshot = legacy.snapshot()
            assertEquals("signalsmith", snapshot.micEffectsVoicePitchEngineRequested)
            assertEquals("legacy", snapshot.micEffectsVoicePitchEngineActive)
            assertEquals(legacyOffsetUs, legacy.broadcastTimelineOffsetUs())

            legacy.updateProfile(signalsmithProfile().copy(voicePitchEngine = "legacy"), BroadcastMixerProfile())
            snapshot = legacy.snapshot()
            assertEquals("legacy", snapshot.micEffectsVoicePitchEngineRequested)
            assertEquals("legacy", snapshot.micEffectsVoicePitchEngineActive)
            assertEquals(legacyOffsetUs, legacy.broadcastTimelineOffsetUs())
        } finally {
            legacy.release()
        }
        assertEquals("a legacy session never builds an engine later", 0, legacyFactory.calls.size)
    }

    // E8
    @Test
    fun `release closes the block engine once and later callbacks stay silent`() {
        val factory = FakeEngineFactory(441)
        val effect = newEffect(signalsmithProfile(), factory.factory)
        val engine = requireNotNull(factory.engine)

        val warm = ramp(0, 1_000)
        effect.processCapturedMic(warm, warm.size)
        assertTrue(engine.processCount > 0)

        effect.release()
        effect.release()
        assertEquals(1, engine.closeCount)

        val processedBeforeRelease = engine.processCount
        val loud = ramp(8_000, 1_000)
        val output = effect.processCapturedMic(loud, loud.size)
        assertTrue("pitch-configured audio after release must be silent", output.all { it == 0.toByte() })
        assertEquals("a closed engine is never called again", processedBeforeRelease, engine.processCount)
        assertEquals(1, engine.closeCount)
    }

    // E9
    @Test
    fun `snapshot reports requested engine active engine fallback reason and failures`() {
        val defaults = newEffect(MicEffectsProfile(), factory = null)
        try {
            val snapshot = defaults.snapshot()
            assertEquals("legacy", snapshot.micEffectsVoicePitchEngineRequested)
            assertEquals("legacy", snapshot.micEffectsVoicePitchEngineActive)
            assertEquals("", snapshot.micEffectsVoicePitchEngineFallbackReason)
            assertEquals(0, snapshot.micEffectsVoicePitchEngineFailureCount)
        } finally {
            defaults.release()
        }

        val noFactory = newEffect(signalsmithProfile(), factory = null)
        try {
            val snapshot = noFactory.snapshot()
            assertEquals("signalsmith", snapshot.micEffectsVoicePitchEngineRequested)
            assertEquals("legacy", snapshot.micEffectsVoicePitchEngineActive)
            assertTrue(snapshot.micEffectsVoicePitchEngineFallbackReason.isNotEmpty())
            assertEquals(0, snapshot.micEffectsVoicePitchEngineFailureCount)
        } finally {
            noFactory.release()
        }

        val failingFactory = newEffect(signalsmithProfile(), factory = { _, _, _ -> null })
        try {
            val snapshot = failingFactory.snapshot()
            assertEquals("signalsmith", snapshot.micEffectsVoicePitchEngineRequested)
            assertEquals("legacy", snapshot.micEffectsVoicePitchEngineActive)
            assertEquals("engine-create-failed", snapshot.micEffectsVoicePitchEngineFallbackReason)
            assertEquals(0, snapshot.micEffectsVoicePitchEngineFailureCount)
        } finally {
            failingFactory.release()
        }

        val factory = FakeEngineFactory(441)
        val active = newEffect(signalsmithProfile(), factory.factory)
        try {
            val first = ramp(0, 1_000)
            active.processCapturedMic(first, first.size)
            var snapshot = active.snapshot()
            assertEquals("signalsmith", snapshot.micEffectsVoicePitchEngineRequested)
            assertEquals("signalsmith", snapshot.micEffectsVoicePitchEngineActive)
            assertEquals("", snapshot.micEffectsVoicePitchEngineFallbackReason)
            assertEquals(0, snapshot.micEffectsVoicePitchEngineFailureCount)

            val engine = requireNotNull(factory.engine)
            repeat(2) { failure ->
                engine.failNextProcess = true
                val failing = ramp(2_000 + failure * 1_000, 1_000)
                val output = active.processCapturedMic(failing, failing.size)
                assertTrue("failed engine output must be silent", output.all { it == 0.toByte() })
                snapshot = active.snapshot()
                assertEquals(failure + 1, snapshot.micEffectsVoicePitchEngineFailureCount)
                assertEquals("signalsmith", snapshot.micEffectsVoicePitchEngineActive)
            }
        } finally {
            active.release()
        }
    }

    // E10
    @Test
    fun `monitor never admits the block engine warmup prefix`() {
        for (validTailFrames in listOf(0, 64)) {
            val factory = FakeEngineFactory(441)
            val effect = newEffect(
                signalsmithProfile().copy(
                    monitorEnabled = true,
                    monitorHeadphonesOnly = true,
                    monitorVolume = 1f
                ),
                factory.factory
            )
            try {
                val prefix = constantStereo(12_000, frameCount = 300)
                effect.processCapturedMic(prefix, capturedByteCount = prefix.size)
                assertEquals(0L, effect.snapshot().monitorDroppedFrames)

                val boundary = constantStereo(12_000, frameCount = (441 - 300) + validTailFrames)
                val broadcast = effect.processCapturedMic(boundary, capturedByteCount = boundary.size)
                assertEquals(boundary.size, broadcast.size)
                assertEquals(
                    "no headphones: only warmup-complete frames reach route admission",
                    validTailFrames.toLong(),
                    effect.snapshot().monitorDroppedFrames
                )
            } finally {
                effect.release()
            }
        }
    }

    // E11
    @Test
    fun `snapshot latency reflects the block engine only after alignment is ready`() {
        val factory = FakeEngineFactory(1_764)
        val effect = newEffect(signalsmithProfile(), factory.factory)
        try {
            val warming = ramp(0, 480)
            effect.processCapturedMic(warming, warming.size)
            val warmingSnapshot = effect.snapshot()
            assertEquals(1_764, warmingSnapshot.micEffectsAlgorithmicLatencyFrames)
            assertEquals(false, warmingSnapshot.micEffectsAppAudioAligned)
            assertEquals(false, warmingSnapshot.micEffectsTimestampAdjusted)

            val rest = ramp(480, 1_764)
            effect.processCapturedMic(rest, rest.size)
            val ready = effect.snapshot()
            assertEquals(1_764, ready.micEffectsAlgorithmicLatencyFrames)
            assertEquals(40, ready.micEffectsAlgorithmicLatencyMs)
            assertEquals(1_764, ready.micEffectsAlignmentWarmupFrames)
            assertEquals(true, ready.micEffectsAppAudioAligned)
            assertEquals(true, ready.micEffectsTimestampAdjusted)
        } finally {
            effect.release()
        }
    }

    private fun signalsmithProfile() = MicEffectsProfile(
        enabled = true,
        noiseGateDb = -70f,
        compression = 0f,
        voicePitchSemitones = 5f,
        voicePitchEngine = "signalsmith"
    )

    private fun newEffect(
        settings: MicEffectsProfile,
        factory: ((Int, Int, Int) -> BlockVoicePitchEngine?)?,
        mixer: BroadcastMixerProfile = BroadcastMixerProfile()
    ) = MicProcessingEffect(
        context = RuntimeEnvironment.getApplication(),
        settings = settings,
        broadcastMixer = mixer,
        sampleRate = 44_100,
        isStereo = true,
        blockPitchEngineFactory = factory
    )

    /**
     * Streams a quiet DC baseline on the microphone (keeps the noise gate open)
     * plus optional single-frame impulses and returns the mixed broadcast PCM.
     */
    private fun broadcastScenario(
        semitones: Float,
        micImpulse: Boolean,
        appImpulse: Boolean,
        latency: Int,
        impulseFrame: Int,
        totalFrames: Int,
        switchAtFrame: Int? = null,
        switchToSemitones: Float = 0f
    ): ScenarioResult {
        val chunkFrames = 441
        val mixer = BroadcastMixerProfile()
        val profile = signalsmithProfile().copy(voicePitchSemitones = semitones)
        val factory = FakeEngineFactory(latency)
        val effect = newEffect(profile, factory.factory, mixer)
        val mixed = ByteArray(totalFrames * 4)
        val offsets = mutableListOf<Long>()
        try {
            offsets += effect.broadcastTimelineOffsetUs()
            var frame = 0
            while (frame < totalFrames) {
                if (switchAtFrame != null && frame == switchAtFrame) {
                    effect.updateProfile(profile.copy(voicePitchSemitones = switchToSemitones), mixer)
                    offsets += effect.broadcastTimelineOffsetUs()
                }
                val count = minOf(chunkFrames, totalFrames - frame)
                val start = frame
                val mic = stereoBuffer(count) { local ->
                    MIC_BASELINE + if (micImpulse && start + local == impulseFrame) IMPULSE else 0
                }
                val app = stereoBuffer(count) { local ->
                    if (appImpulse && start + local == impulseFrame) IMPULSE else 0
                }
                val result = effect.processForBroadcast(
                    micBuffer = mic,
                    capturedMicByteCount = mic.size,
                    appAudioBuffer = app,
                    capturedAppAudioByteCount = app.size,
                    appAudioCaptureGeneration = 1L
                )
                offsets += result.timelineOffsetUs
                result.pcm.copyInto(mixed, frame * 4)
                frame += count
            }
        } finally {
            effect.release()
        }
        return ScenarioResult(mixed, offsets)
    }

    private fun peakFrame(pcm: ByteArray): Int {
        var peakFrame = 0
        var peak = -1
        for (frame in 0 until pcm.size / 4) {
            val magnitude = abs(sampleAt(pcm, frame * 2))
            if (magnitude > peak) {
                peak = magnitude
                peakFrame = frame
            }
        }
        return peakFrame
    }

    private fun stereoBuffer(frameCount: Int, valueAt: (Int) -> Int): ByteArray {
        val buffer = ByteArray(frameCount * 4)
        for (frame in 0 until frameCount) {
            writeSample(buffer, frame * 2, valueAt(frame))
            writeSample(buffer, frame * 2 + 1, valueAt(frame))
        }
        return buffer
    }

    private fun ramp(start: Int, frameCount: Int): ByteArray =
        stereoBuffer(frameCount) { frame -> 2_000 + (start + frame) % 97 * 13 }

    private fun constantStereo(sample: Int, frameCount: Int): ByteArray =
        stereoBuffer(frameCount) { sample }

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
        const val MIC_BASELINE = 2_000
        const val IMPULSE = 12_000
    }
}
