package com.mobilelivecaster.streaming

import kotlin.math.exp
import kotlin.math.pow
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BroadcastSidechainDuckerTest {
    @Test
    fun `stereo detector links both app channels from either mic channel peak`() {
        val profile = MicEffectsProfile(
            duckingEnabled = true,
            duckingThresholdDb = -20f,
            duckingAttenuationDb = 12f,
            duckingAttackMs = 5f,
            duckingHoldMs = 0f,
            duckingReleaseMs = 50f
        )
        val belowThreshold = BroadcastSidechainDucker(1_000, 2, profile)
        val unchangedApp = pcm(12_000, 12_000)
        val expectedUnchangedApp = unchangedApp.copyOf()
        belowThreshold.processInPlace(
            postFaderMicPcm = pcm(3_000, -3_000),
            appAudioPcm = unchangedApp,
            micSilent = false
        )
        assertArrayEquals(expectedUnchangedApp, unchangedApp)

        val linked = BroadcastSidechainDucker(1_000, 2, profile)
        val app = pcm(12_000, 12_000)
        linked.processInPlace(
            postFaderMicPcm = pcm(0, -10_000),
            appAudioPcm = app,
            micSilent = false
        )

        assertEquals(sampleAt(app, 0), sampleAt(app, 1))
        assertTrue(sampleAt(app, 0) in 1 until 12_000)
        assertTrue(linked.snapshot().active)
    }

    @Test
    fun `attack hold and release follow per-frame exponential smoothing`() {
        val attenuationDb = 12.0
        val attackFrames = 5.0
        val releaseFrames = 50.0
        val profile = MicEffectsProfile(
            duckingEnabled = true,
            duckingThresholdDb = -20f,
            duckingAttenuationDb = attenuationDb.toFloat(),
            duckingAttackMs = attackFrames.toFloat(),
            duckingHoldMs = 2f,
            duckingReleaseMs = releaseFrames.toFloat()
        )
        val ducker = BroadcastSidechainDucker(1_000, 2, profile)

        val targetGain = 10.0.pow(-attenuationDb / 20.0)
        val attackCoefficient = 1.0 - exp(-1.0 / attackFrames)
        val releaseCoefficient = 1.0 - exp(-1.0 / releaseFrames)
        val gainAfterAttack = smoothedGain(1.0, targetGain, attackCoefficient)
        val gainAfterHoldOne = smoothedGain(gainAfterAttack, targetGain, attackCoefficient)
        val gainAfterHoldTwo = smoothedGain(gainAfterHoldOne, targetGain, attackCoefficient)
        val gainAfterRelease = smoothedGain(gainAfterHoldTwo, 1.0, releaseCoefficient)

        assertEquals(expectedSample(gainAfterAttack), processFrame(ducker, micSample = 10_000))
        assertEquals(expectedSample(gainAfterHoldOne), processFrame(ducker, micSample = 0))
        assertEquals(expectedSample(gainAfterHoldTwo), processFrame(ducker, micSample = 0))
        assertEquals(expectedSample(gainAfterRelease), processFrame(ducker, micSample = 0))

        val snapshot = ducker.snapshot()
        assertEquals(gainAfterRelease.toFloat(), snapshot.currentGain, 0.000001f)
        assertEquals(4L, snapshot.duckedFrames)
        assertTrue(snapshot.maximumReductionDb > 0f)
    }

    @Test
    fun `threshold activity reloads the full hold across process calls`() {
        val ducker = BroadcastSidechainDucker(
            sampleRate = 1_000,
            channelCount = 2,
            initialProfile = MicEffectsProfile(
                duckingEnabled = true,
                duckingThresholdDb = -20f,
                duckingAttenuationDb = 12f,
                duckingAttackMs = 5f,
                duckingHoldMs = 2f,
                duckingReleaseMs = 50f
            )
        )

        val firstTrigger = processFrame(ducker, micSample = 10_000)
        val firstHold = processFrame(ducker, micSample = 0)
        val retrigger = processFrame(ducker, micSample = 10_000)
        val reloadedHoldOne = processFrame(ducker, micSample = 0)
        val reloadedHoldTwo = processFrame(ducker, micSample = 0)
        val released = processFrame(ducker, micSample = 0)

        assertTrue(firstHold < firstTrigger)
        assertTrue(retrigger < firstHold)
        assertTrue(reloadedHoldOne < retrigger)
        assertTrue(reloadedHoldTwo < reloadedHoldOne)
        assertTrue(released > reloadedHoldTwo)
    }

    @Test
    fun `mic mute and disabled profile reset immediately to unity`() {
        val enabledProfile = MicEffectsProfile(
            duckingEnabled = true,
            duckingThresholdDb = -20f,
            duckingAttenuationDb = 12f,
            duckingAttackMs = 5f,
            duckingHoldMs = 100f,
            duckingReleaseMs = 50f
        )
        val ducker = BroadcastSidechainDucker(1_000, 2, enabledProfile)
        processFrame(ducker, micSample = 10_000)
        assertTrue(ducker.snapshot().currentGain < 1f)

        val mutedApp = pcm(10_000, -10_000)
        val expectedMutedApp = mutedApp.copyOf()
        ducker.processInPlace(
            postFaderMicPcm = pcm(10_000, 10_000),
            appAudioPcm = mutedApp,
            micSilent = true
        )
        assertArrayEquals(expectedMutedApp, mutedApp)
        assertFalse(ducker.snapshot().active)
        assertEquals(1f, ducker.snapshot().currentGain, 0f)

        processFrame(ducker, micSample = 10_000)
        ducker.updateProfile(enabledProfile.copy(duckingEnabled = false))
        val disabledApp = pcm(10_000, -10_000)
        val expectedDisabledApp = disabledApp.copyOf()
        ducker.processInPlace(
            postFaderMicPcm = pcm(10_000, 10_000),
            appAudioPcm = disabledApp,
            micSilent = false
        )
        assertArrayEquals(expectedDisabledApp, disabledApp)
        assertFalse(ducker.snapshot().active)
        assertEquals(1f, ducker.snapshot().currentGain, 0f)
    }

    @Test
    fun `non finite settings fall back safely and reset clears statistics`() {
        val ducker = BroadcastSidechainDucker(
            sampleRate = 1_000,
            channelCount = 2,
            initialProfile = MicEffectsProfile(
                duckingEnabled = true,
                duckingThresholdDb = Float.NaN,
                duckingAttenuationDb = Float.POSITIVE_INFINITY,
                duckingAttackMs = Float.NaN,
                duckingHoldMs = Float.NEGATIVE_INFINITY,
                duckingReleaseMs = Float.NaN
            )
        )
        val app = pcm(Short.MAX_VALUE.toInt(), Short.MIN_VALUE.toInt())
        ducker.processInPlace(
            postFaderMicPcm = pcm(Short.MAX_VALUE.toInt(), 0),
            appAudioPcm = app,
            micSilent = false
        )

        val processed = ducker.snapshot()
        assertTrue(processed.currentGain.isFinite())
        assertTrue(processed.currentGain in 0f..1f)
        assertTrue(processed.maximumReductionDb.isFinite())
        assertEquals(BroadcastSidechainDucker.DIRECT_BACKEND, processed.backend)

        ducker.reset()
        val reset = ducker.snapshot()
        assertFalse(reset.active)
        assertEquals(0L, reset.duckedFrames)
        assertEquals(1f, reset.currentGain, 0f)
        assertEquals(0f, reset.maximumReductionDb, 0f)
        assertTrue(reset.supported)
    }

    private fun processFrame(ducker: BroadcastSidechainDucker, micSample: Int): Int {
        val app = pcm(10_000, 10_000)
        ducker.processInPlace(
            postFaderMicPcm = pcm(micSample, micSample),
            appAudioPcm = app,
            micSilent = false
        )
        assertEquals(sampleAt(app, 0), sampleAt(app, 1))
        return sampleAt(app, 0)
    }

    private fun smoothedGain(current: Double, target: Double, coefficient: Double): Double =
        current + (target - current) * coefficient

    private fun expectedSample(gain: Double): Int = (10_000.0 * gain).toInt()

    private fun pcm(vararg samples: Int): ByteArray = ByteArray(samples.size * 2).also { output ->
        samples.forEachIndexed { index, sample ->
            output[index * 2] = (sample and 0xff).toByte()
            output[index * 2 + 1] = ((sample shr 8) and 0xff).toByte()
        }
    }

    private fun sampleAt(buffer: ByteArray, sampleIndex: Int): Int {
        val byteIndex = sampleIndex * 2
        return (
            (buffer[byteIndex + 1].toInt() shl 8) or
                (buffer[byteIndex].toInt() and 0xff)
            ).toShort().toInt()
    }
}
