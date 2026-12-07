package com.mobilelivecaster.streaming

import java.io.File
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.PI
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class MicPcmProcessorTest {
    @Test
    fun `initial sub-threshold audio stays silent with the gate closed`() {
        val processor = processor(sampleRate = GATE_TEST_SAMPLE_RATE)
        val input = IntArray(50) { 1_000 }
        val pcm = pcmFrom(input)

        val stats = processor.process(pcm, gateProfile())

        assertTrue(samples(pcm).all { it == 0 })
        assertEquals(input.size, stats.processedSamples)
        assertEquals(input.size, stats.gatedSamples)
        assertEquals(0, stats.limitedSamples)
    }

    @Test
    fun `gate gain ramps smoothly on attack and release`() {
        val processor = processor(sampleRate = GATE_TEST_SAMPLE_RATE)
        val highFrameCount = 10
        val lowFrameCount = 340
        val input = IntArray(highFrameCount + lowFrameCount) { index ->
            if (index < highFrameCount) 8_000 else 1_000
        }
        val pcm = pcmFrom(input)

        processor.process(pcm, gateProfile())

        val output = samples(pcm)
        assertSamplesNear(
            expected = intArrayOf(0, 1_599, 3_199, 4_799, 6_399, 7_999),
            actual = output.copyOfRange(0, 6)
        )
        assertTrue(output.copyOfRange(6, highFrameCount).all { abs(it - 7_999) <= 1 })

        val lowOutput = output.copyOfRange(highFrameCount, output.size)
        val releaseStart = lowOutput.indexOfFirst { it < 995 }
        assertTrue("Release should start only after detector decay and hold", releaseStart >= 160)
        assertTrue("Release ramp should begin before the fixture ends", releaseStart >= 0)
        val nonZeroRelease = lowOutput.copyOfRange(releaseStart, lowOutput.size).takeWhile { it > 0 }
        assertTrue(nonZeroRelease.size in 118..121)
        nonZeroRelease.zipWithNext().forEach { (previous, next) ->
            assertTrue("Release must be monotonic", next <= previous)
            assertTrue("Release step was too large: $previous -> $next", previous - next <= 10)
        }
        assertEquals(0, lowOutput.last())
    }

    @Test
    fun `hysteresis prevents opening between thresholds and refreshes hold while open`() {
        val processor = processor(sampleRate = GATE_TEST_SAMPLE_RATE)
        val profile = gateProfile()

        val initiallyBetweenThresholds = pcmFrom(IntArray(200) { 1_500 })
        val initiallyBetweenStats = processor.process(initiallyBetweenThresholds, profile)
        assertTrue(samples(initiallyBetweenThresholds).all { it == 0 })
        assertEquals(200, initiallyBetweenStats.gatedSamples)

        val opening = pcmFrom(IntArray(5) { 8_000 })
        processor.process(opening, profile)
        assertTrue(abs(samples(opening).last() - 6_399) <= 1)

        val betweenWhileOpen = pcmFrom(IntArray(200) { 1_500 })
        val betweenWhileOpenStats = processor.process(betweenWhileOpen, profile)
        assertTrue(samples(betweenWhileOpen).all { abs(it - 1_499) <= 1 })
        assertEquals(0, betweenWhileOpenStats.gatedSamples)

        val insideHold = pcmFrom(IntArray(90) { 1_000 })
        processor.process(insideHold, profile)
        assertTrue(samples(insideHold).all { abs(it - 999) <= 1 })

        val afterHold = pcmFrom(IntArray(20) { 1_000 })
        processor.process(afterHold, profile)
        val afterHoldOutput = samples(afterHold)
        assertTrue(afterHoldOutput.copyOfRange(0, 7).all { abs(it - 999) <= 1 })
        assertTrue(afterHoldOutput[7] in 990..992)
        assertTrue(afterHoldOutput.last() in 890..892)
    }

    @Test
    fun `split chunks produce exactly the same output and stats`() {
        val profile = gateProfile()
        val input = IntArray(400 * 2)
        repeat(400) { frame ->
            val left = when {
                frame < 20 -> 1_000
                frame < 40 -> 8_000
                frame < 200 -> 1_500
                else -> 1_000
            }
            input[frame * 2] = left
            input[frame * 2 + 1] = -left / 2
        }

        val contiguousProcessor = processor(sampleRate = GATE_TEST_SAMPLE_RATE, channelCount = 2)
        val contiguousPcm = pcmFrom(input)
        val contiguousStats = contiguousProcessor.process(contiguousPcm, profile)

        val splitResult = processInFrameChunks(
            processor = processor(sampleRate = GATE_TEST_SAMPLE_RATE, channelCount = 2),
            profile = profile,
            input = input,
            channelCount = 2,
            frameChunks = intArrayOf(1, 4, 13, 2, 71, 3, 157, 149)
        )

        assertArrayEquals(samples(contiguousPcm), splitResult.output)
        assertEquals(contiguousStats, splitResult.stats)
    }

    @Test
    fun `stereo split after odd sample count matches contiguous output stats and state`() {
        val profile = gateProfile()
        val input = IntArray(40 * 2)
        repeat(40) { frame ->
            input[frame * 2] = when {
                frame < 8 -> 8_000
                frame < 20 -> 1_500
                else -> 1_000
            }
            input[frame * 2 + 1] = -1_000
        }
        val contiguousProcessor = processor(sampleRate = GATE_TEST_SAMPLE_RATE, channelCount = 2)
        val splitProcessor = processor(sampleRate = GATE_TEST_SAMPLE_RATE, channelCount = 2)
        val contiguousPcm = pcmFrom(input)
        val contiguousStats = contiguousProcessor.process(contiguousPcm, profile)

        val splitResult = processInSampleChunks(
            processor = splitProcessor,
            profile = profile,
            input = input,
            chunkSampleCounts = intArrayOf(1, 7, 3, 19, 5, 45)
        )

        assertArrayEquals(samples(contiguousPcm), splitResult.output)
        assertEquals(contiguousStats, splitResult.stats)

        val continuation = IntArray(120 * 2) { index ->
            val frame = index / 2
            if (index % 2 == 0 && frame < 10) 8_000 else if (index % 2 == 0) 1_000 else -500
        }
        val contiguousContinuation = pcmFrom(continuation)
        val splitContinuation = pcmFrom(continuation)
        val contiguousContinuationStats = contiguousProcessor.process(contiguousContinuation, profile)
        val splitContinuationStats = splitProcessor.process(splitContinuation, profile)
        assertArrayEquals(contiguousContinuation, splitContinuation)
        assertEquals(contiguousContinuationStats, splitContinuationStats)
    }

    @Test
    fun `stereo frames share one gate gain and preserve opposite phase`() {
        val processor = processor(sampleRate = GATE_TEST_SAMPLE_RATE, channelCount = 2)
        val input = IntArray(8 * 2) { index -> if (index % 2 == 0) 8_000 else -1_000 }
        val pcm = pcmFrom(input)

        val stats = processor.process(pcm, gateProfile())

        val output = samples(pcm)
        assertEquals(0, output[0])
        assertEquals(0, output[1])
        repeat(7) { offset ->
            val frame = offset + 1
            val left = output[frame * 2]
            val right = output[frame * 2 + 1]
            assertTrue("Left channel should retain positive phase", left > 0)
            assertTrue("Right channel should retain negative phase", right < 0)
            assertTrue("Channels received different gate gains", abs(left + 8 * right) <= 8)
        }
        assertEquals(10, stats.gatedSamples)
    }

    @Test
    fun `gate ramps bound adjacent output discontinuity`() {
        val processor = processor(sampleRate = GATE_TEST_SAMPLE_RATE, channelCount = 2)
        val highFrameCount = 10
        val lowFrameCount = 380
        val input = IntArray((highFrameCount + lowFrameCount) * 2)
        repeat(highFrameCount + lowFrameCount) { frame ->
            input[frame * 2] = if (frame < highFrameCount) 20_000 else 0
            input[frame * 2 + 1] = 1_000
        }
        val pcm = pcmFrom(input)

        processor.process(pcm, gateProfile())

        val output = samples(pcm)
        val rightChannel = IntArray(highFrameCount + lowFrameCount) { frame -> output[frame * 2 + 1] }
        var previous = 0
        var maximumDiscontinuity = 0
        rightChannel.forEach { current ->
            maximumDiscontinuity = maxOf(maximumDiscontinuity, abs(current - previous))
            previous = current
        }
        assertTrue(rightChannel.maxOrNull()!! >= 998)
        assertEquals(0, rightChannel.last())
        assertTrue("Adjacent discontinuity was $maximumDiscontinuity samples", maximumDiscontinuity <= 201)
    }

    @Test
    fun `incomplete final interleaved frame and trailing byte are handled safely`() {
        val processor = processor(sampleRate = GATE_TEST_SAMPLE_RATE, channelCount = 2)
        val pcm = pcm(8_000, -1_000, 8_000) + byteArrayOf(0x5a.toByte())

        val stats = processor.process(pcm, gateProfile())

        assertSamplesNear(intArrayOf(0, 0, 1_599), samples(pcm))
        assertEquals(3, stats.processedSamples)
        assertEquals(3, stats.gatedSamples)
        assertEquals(0x5a.toByte(), pcm.last())
    }

    @Test
    fun `audio-thread reset request closes the gate before the next chunk`() {
        val processor = processor(sampleRate = GATE_TEST_SAMPLE_RATE)
        val profile = gateProfile()
        openGate(processor, profile, sampleRate = GATE_TEST_SAMPLE_RATE)

        processor.requestGateReset()
        val pcm = pcm(1_000)
        val stats = processor.process(pcm, profile)

        assertEquals(0, samples(pcm).single())
        assertEquals(1, stats.gatedSamples)
    }

    @Test
    fun `clean audio keeps unity gain below the limiter threshold`() {
        val processor = processor()
        val profile = cleanProfile()
        openGate(processor, profile)
        val inputSamples = intArrayOf(-16_000, -3_200, 0, 3_200, 16_000)
        val pcm = pcmFrom(inputSamples)

        val stats = processor.process(pcm, profile)
        val outputSamples = samples(pcm)

        assertEquals(inputSamples.size, stats.processedSamples)
        assertEquals(0, stats.limitedSamples)
        outputSamples.zip(inputSamples).forEach { (actual, expected) ->
            assertTrue("Expected $expected at unity gain, got $actual", abs(actual - expected) <= 1)
        }
    }

    @Test
    fun `input gain remains ahead of compression and limiting`() {
        val processor = processor()
        val profile = cleanProfile().copy(inputGainDb = 6.0206f)
        openGate(processor, profile)
        val pcm = pcm(4_000)

        val stats = processor.process(pcm, profile)

        assertEquals(0, stats.limitedSamples)
        assertTrue(samples(pcm).single() in 7_998..8_001)
    }

    @Test
    fun `soft limiter counts only samples above its threshold`() {
        val processor = processor()
        val profile = cleanProfile()
        openGate(processor, profile)
        val pcm = pcm(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt())

        val stats = processor.process(pcm, profile)
        val outputSamples = samples(pcm)

        assertEquals(2, stats.limitedSamples)
        assertTrue(abs(outputSamples[0]) in 28_000..NativeAudioSoftLimiter.PCM16_CEILING_SAMPLE)
        assertTrue(abs(outputSamples[1]) in 28_000..NativeAudioSoftLimiter.PCM16_CEILING_SAMPLE)
        assertTrue(abs(abs(outputSamples[0]) - abs(outputSamples[1])) <= 1)
    }

    @Test
    fun `legal maximum gain and eq never reach full scale`() {
        val processor = processor()
        val profile = cleanProfile().copy(
            inputGainDb = 12f,
            eqLowDb = 12f,
            eqMidDb = 12f,
            eqHighDb = 12f
        )
        openGate(processor, profile)
        val pcm = pcm(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt())

        processor.process(pcm, profile)

        samples(pcm).forEach { sample ->
            assertTrue(abs(sample) <= NativeAudioSoftLimiter.PCM16_CEILING_SAMPLE)
            assertTrue(abs(sample) < Short.MAX_VALUE)
        }
    }

    @Test
    fun `compression below limiter threshold is not mislabeled as limiter activity`() {
        val processor = processor()
        val profile = cleanProfile().copy(compression = 1f)
        openGate(processor, profile)
        val pcm = pcmFrom(IntArray(PRODUCTION_SAMPLE_RATE / 4) { 26_000 })

        val stats = processor.process(pcm, profile)

        assertEquals(0, stats.limitedSamples)
        assertTrue(samples(pcm).last() < 20_000)
        assertTrue(stats.compressedSamples > 0)
        assertTrue(stats.maximumCompressorGainReductionDb > 2f)
    }

    @Test
    fun `compressor links stereo gain and preserves channel balance`() {
        val processor = processor(channelCount = 2)
        val profile = cleanProfile().copy(compression = 1f)
        openGate(processor, profile, channelCount = 2)
        val frameCount = PRODUCTION_SAMPLE_RATE / 4
        val input = IntArray(frameCount * 2) { sampleIndex ->
            if (sampleIndex % 2 == 0) 28_000 else 4_000
        }
        val pcm = pcmFrom(input)

        val stats = processor.process(pcm, profile)
        val output = samples(pcm)
        val left = output[output.size - 2]
        val right = output[output.size - 1]

        assertTrue(stats.compressedSamples > frameCount)
        assertTrue(stats.maximumCompressorGainReductionDb > 3f)
        assertTrue("Linked gain must preserve the 7:1 channel ratio", abs(left - right * 7) <= 7)
    }

    @Test
    fun `compressor release state survives chunks and returns toward unity`() {
        val processor = processor()
        val profile = cleanProfile().copy(compression = 1f)
        openGate(processor, profile)
        val loud = pcmFrom(IntArray(PRODUCTION_SAMPLE_RATE / 4) { 28_000 })
        processor.process(loud, profile)

        val earlyQuiet = pcmFrom(IntArray(PRODUCTION_SAMPLE_RATE / 100) { 3_000 })
        val earlyStats = processor.process(earlyQuiet, profile)
        val lateQuiet = pcmFrom(IntArray(PRODUCTION_SAMPLE_RATE) { 3_000 })
        processor.process(lateQuiet, profile)

        assertTrue(earlyStats.compressedSamples > 0)
        assertTrue(samples(earlyQuiet).first() < 2_500)
        assertTrue(samples(lateQuiet).last() in 2_990..3_000)
    }

    @Test
    fun `advanced compressor applies custom threshold ratio and hard knee`() {
        val advanced = cleanProfile().copy(
            compression = 0f,
            compressorAdvancedEnabled = true,
            compressorThresholdDb = -24f,
            compressorRatio = 10f,
            compressorKneeDb = 0f,
            compressorAttackMs = 1f,
            compressorReleaseMs = 120f
        )
        val reference = advanced.copy(compressorThresholdDb = -3f)
        val compressedProcessor = processor()
        val referenceProcessor = processor()
        openGate(compressedProcessor, cleanProfile())
        openGate(referenceProcessor, cleanProfile())
        val compressedPcm = pcmFrom(IntArray(PRODUCTION_SAMPLE_RATE / 4) { 12_000 })
        val referencePcm = pcmFrom(IntArray(PRODUCTION_SAMPLE_RATE / 4) { 12_000 })

        val compressedStats = compressedProcessor.process(compressedPcm, advanced)
        val referenceStats = referenceProcessor.process(referencePcm, reference)

        assertTrue(compressedStats.compressedSamples > PRODUCTION_SAMPLE_RATE / 8)
        assertEquals(0, referenceStats.compressedSamples)
        assertTrue(samples(compressedPcm).last() < samples(referencePcm).last() / 2)
    }

    @Test
    fun `advanced compressor attack and makeup controls affect the output safely`() {
        val base = cleanProfile().copy(
            compression = 0f,
            compressorAdvancedEnabled = true,
            compressorThresholdDb = -24f,
            compressorRatio = 12f,
            compressorKneeDb = 6f,
            compressorReleaseMs = 120f
        )
        val fastProcessor = processor()
        val slowProcessor = processor()
        openGate(fastProcessor, cleanProfile())
        openGate(slowProcessor, cleanProfile())
        val fastPcm = pcmFrom(IntArray(PRODUCTION_SAMPLE_RATE / 50) { 28_000 })
        val slowPcm = pcmFrom(IntArray(PRODUCTION_SAMPLE_RATE / 50) { 28_000 })
        fastProcessor.process(fastPcm, base.copy(compressorAttackMs = 1f))
        slowProcessor.process(slowPcm, base.copy(compressorAttackMs = 100f))
        assertTrue(samples(fastPcm).last() < samples(slowPcm).last() / 2)

        val makeupProcessor = processor()
        openGate(makeupProcessor, cleanProfile())
        val makeupPcm = pcmFrom(IntArray(PRODUCTION_SAMPLE_RATE / 4) { 28_000 })
        makeupProcessor.process(
            makeupPcm,
            base.copy(compressorAttackMs = 1f, compressorMakeupGainDb = 12f)
        )
        assertTrue(samples(makeupPcm).all { abs(it) <= NativeAudioSoftLimiter.PCM16_CEILING_SAMPLE })
    }

    @Test
    fun `legacy compressor ignores advanced values while advanced mode is disabled`() {
        val legacyProfile = cleanProfile().copy(compression = 0.7f)
        val ignoredAdvancedValues = legacyProfile.copy(
            compressorThresholdDb = -40f,
            compressorRatio = 20f,
            compressorKneeDb = 0f,
            compressorAttackMs = 100f,
            compressorReleaseMs = 1_000f,
            compressorMakeupGainDb = 12f
        )
        val input = IntArray(PRODUCTION_SAMPLE_RATE / 4) { 24_000 }
        val legacyPcm = pcmFrom(input)
        val compatibilityPcm = pcmFrom(input)

        val legacyStats = processor().process(legacyPcm, legacyProfile)
        val compatibilityStats = processor().process(compatibilityPcm, ignoredAdvancedValues)

        assertArrayEquals(legacyPcm, compatibilityPcm)
        assertEquals(legacyStats, compatibilityStats)
    }

    @Test
    fun `non finite profile values fall back without poisoning PCM`() {
        val processor = processor()
        val profile = cleanProfile().copy(
            inputGainDb = Float.NaN,
            noiseGateDb = Float.POSITIVE_INFINITY,
            compression = Float.NEGATIVE_INFINITY,
            eqLowDb = Float.NaN,
            eqMidDb = Float.POSITIVE_INFINITY,
            eqHighDb = Float.NEGATIVE_INFINITY,
            voicePitchSemitones = Float.NaN,
            reverbMix = Float.POSITIVE_INFINITY
        )
        openGate(processor, profile)
        val pcm = pcm(12_000)

        val stats = processor.process(pcm, profile)

        assertEquals(1, stats.processedSamples)
        assertTrue(samples(pcm).single() in 10_000..12_000)
        assertTrue(stats.compressedSamples > 0)
    }

    @Test
    fun `neutral dsp controls preserve the exact clean fixture`() {
        val processor = processor()
        val profile = cleanProfile().copy(
            eqLowDb = 0f,
            eqMidDb = 0f,
            eqHighDb = 0f,
            voicePitchSemitones = 0f,
            reverbMix = 0f
        )
        openGate(processor, profile)
        val pcm = pcm(-16_000, -3_200, 0, 3_200, 16_000)

        processor.process(pcm, profile)

        assertArrayEquals(intArrayOf(-15_999, -3_199, 0, 3_199, 15_999), samples(pcm))
    }

    @Test
    fun `three band eq boosts and cuts its target frequencies`() {
        val clean = cleanProfile()

        assertEqBoostAndCut(
            frequencyHz = 80.0,
            cleanProfile = clean,
            boostedProfile = clean.copy(eqLowDb = 6f),
            cutProfile = clean.copy(eqLowDb = -6f)
        )
        assertEqBoostAndCut(
            frequencyHz = 1_500.0,
            cleanProfile = clean,
            boostedProfile = clean.copy(eqMidDb = 6f),
            cutProfile = clean.copy(eqMidDb = -6f)
        )
        assertEqBoostAndCut(
            frequencyHz = 10_000.0,
            cleanProfile = clean,
            boostedProfile = clean.copy(eqHighDb = 6f),
            cutProfile = clean.copy(eqHighDb = -6f)
        )
    }

    @Test
    fun `eq runs before compression in the shared signal chain`() {
        val clean = cleanProfile()
        val input = IntArray(PRODUCTION_SAMPLE_RATE) { frame ->
            (
                sin(2.0 * PI * 1_500.0 * frame.toDouble() / PRODUCTION_SAMPLE_RATE.toDouble()) *
                    12_000.0
                ).roundToInt()
        }
        val compressedProcessor = processor()
        openGate(compressedProcessor, clean)
        val compressedPcm = pcmFrom(input)
        val compressedStats = compressedProcessor.process(
            compressedPcm,
            clean.copy(eqMidDb = 12f, compression = 1f)
        )
        val uncompressedProcessor = processor()
        openGate(uncompressedProcessor, clean)
        val uncompressedPcm = pcmFrom(input)
        val uncompressedStats = uncompressedProcessor.process(
            uncompressedPcm,
            clean.copy(eqMidDb = 12f, compression = 0f)
        )

        assertTrue(
            "A compressor after EQ must contain the boosted tone before the limiter",
            compressedStats.limitedSamples < PRODUCTION_SAMPLE_RATE / 20
        )
        assertTrue(
            "Fixture must reach the limiter when EQ is not followed by compression",
            uncompressedStats.limitedSamples > PRODUCTION_SAMPLE_RATE / 4
        )
        assertTrue(
            samples(compressedPcm).takeLast(PRODUCTION_SAMPLE_RATE / 4).maxOf { abs(it) } <
                samples(uncompressedPcm).takeLast(PRODUCTION_SAMPLE_RATE / 4).maxOf { abs(it) }
        )
    }

    @Test
    fun `source keeps the shared dsp stage order`() {
        val source = micPcmProcessorSource()
        val stages = listOf(
            "gain" to "normalized *= gain",
            "EQ" to "normalized = processEq(normalized, channelIndex)",
            "compression" to "if (compressorEnabled)",
            "preset" to "normalized = when {",
            "pitch" to "normalized = processPitch(normalized, channelIndex)",
            "reverb" to "normalized = processReverb(normalized, channelIndex, reverbMix)",
            "limiter" to "normalized = softLimit(normalized)"
        )
        val positions = stages.map { (name, marker) ->
            val position = source.indexOf(marker)
            assertTrue("Missing $name stage marker: $marker", position >= 0)
            name to position
        }

        positions.zipWithNext().forEach { (current, next) ->
            assertTrue(
                "Expected " + current.first + " before " + next.first,
                current.second < next.second
            )
        }
    }

    @Test
    fun `pitch shifter moves a steady voice tone in both directions`() {
        val sourceFrequencyHz = 220.0
        val raised = renderTone(
            profile = cleanProfile().copy(voicePitchSemitones = 12f),
            frequencyHz = sourceFrequencyHz,
            frameCount = PRODUCTION_SAMPLE_RATE * 2
        )
        val lowered = renderTone(
            profile = cleanProfile().copy(voicePitchSemitones = -12f),
            frequencyHz = sourceFrequencyHz,
            frameCount = PRODUCTION_SAMPLE_RATE * 2
        )
        val analysisStart = PRODUCTION_SAMPLE_RATE * 3 / 2

        val raisedFrequency = dominantFrequency(
            signal = raised,
            startIndex = analysisStart,
            minimumFrequencyHz = 320,
            maximumFrequencyHz = 520
        )
        val loweredFrequency = dominantFrequency(
            signal = lowered,
            startIndex = analysisStart,
            minimumFrequencyHz = 70,
            maximumFrequencyHz = 180
        )

        assertTrue("Expected raised pitch near 440 Hz, got $raisedFrequency", raisedFrequency in 420..460)
        assertTrue("Expected lowered pitch near 110 Hz, got $loweredFrequency", loweredFrequency in 96..124)
    }

    @Test
    fun `pitch warmup zeros only the exact unavailable prefix across callbacks`() {
        val processor = processor()
        val clean = cleanProfile()
        openGate(processor, clean)
        val profile = clean.copy(voicePitchSemitones = 5f)
        val maximumDelayFrames = processor.maximumPitchDelayFrames()
        val firstFrameCount = maximumDelayFrames / 2
        val first = pcmFrom(IntArray(firstFrameCount) { 8_000 })

        val firstStats = processor.process(first, profile)

        assertEquals(firstFrameCount, firstStats.pitchWarmupFrames)
        assertEquals(false, firstStats.pitchAlignmentReady)
        assertTrue(samples(first).all { it == 0 })

        val secondFrameCount = maximumDelayFrames
        val second = pcmFrom(IntArray(secondFrameCount) { 8_000 })
        val secondStats = processor.process(second, profile)
        val remainingWarmupFrames = maximumDelayFrames - firstFrameCount
        val secondSamples = samples(second)

        assertEquals(remainingWarmupFrames, secondStats.pitchWarmupFrames)
        assertEquals(true, secondStats.pitchAlignmentReady)
        assertTrue(secondSamples.take(remainingWarmupFrames).all { it == 0 })
        assertTrue(secondSamples.drop(remainingWarmupFrames).any { it != 0 })
    }

    @Test
    fun `room reverb emits a bounded decaying tail`() {
        val processor = processor()
        val clean = cleanProfile()
        openGate(processor, clean)
        val profile = clean.copy(reverbMix = 0.5f)
        val input = IntArray(PRODUCTION_SAMPLE_RATE)
        input[0] = 12_000
        val pcm = pcmFrom(input)

        processor.process(pcm, profile)

        val output = samples(pcm)
        val firstTapFrame = (PRODUCTION_SAMPLE_RATE * 0.0297).roundToInt()
        val earlyTailPeak = output
            .copyOfRange(firstTapFrame - 2, PRODUCTION_SAMPLE_RATE / 4)
            .maxOf { abs(it) }
        val lateTailPeak = output
            .copyOfRange(PRODUCTION_SAMPLE_RATE * 9 / 10, output.size)
            .maxOf { abs(it) }
        assertTrue("Reverb did not emit an audible tail", earlyTailPeak > 1_000)
        assertTrue("Reverb tail did not decay: early=$earlyTailPeak late=$lateTailPeak", lateTailPeak < 20)
        assertTrue(output.all { it in Short.MIN_VALUE..Short.MAX_VALUE })
    }

    @Test
    fun `dsp reset clears pending pitch and reverb history`() {
        val processor = processor()
        val clean = cleanProfile()
        openGate(processor, clean)
        val profile = clean.copy(voicePitchSemitones = 7f, reverbMix = 0.4f)
        processor.process(
            pcmFrom(IntArray(PRODUCTION_SAMPLE_RATE / 5) { frame -> if (frame == 0) 16_000 else 0 }),
            profile
        )

        processor.requestDspReset()
        val silence = pcmFrom(IntArray(PRODUCTION_SAMPLE_RATE / 5))
        processor.process(silence, profile)

        assertTrue(samples(silence).all { it == 0 })
    }

    @Test
    fun `live dsp change discards an incomplete stereo frame`() {
        val originalProfile = cleanProfile().copy(compression = 1f)
        val updatedProfile = cleanProfile().copy(compression = 0.5f)
        val transitioningProcessor = processor(channelCount = 2)
        val referenceProcessor = processor(channelCount = 2)
        val warmup = pcmFrom(IntArray(4_800 * 2) { 26_214 })
        transitioningProcessor.process(warmup.copyOf(), originalProfile)
        referenceProcessor.process(warmup.copyOf(), originalProfile)

        transitioningProcessor.process(pcmFrom(intArrayOf(26_214)), originalProfile)
        val transitioned = pcmFrom(intArrayOf(26_214, 26_214))
        val reference = pcmFrom(intArrayOf(26_214, 26_214))
        transitioningProcessor.process(transitioned, updatedProfile)
        referenceProcessor.process(reference, updatedProfile)

        assertArrayEquals(reference, transitioned)
        assertEquals(samples(transitioned)[0], samples(transitioned)[1])
    }

    @Test
    fun `active dsp is chunk invariant and keeps stereo on one control phase`() {
        val frameCount = 6_000
        val input = IntArray(frameCount * 2)
        repeat(frameCount) { frame ->
            val left = (
                sin(2.0 * PI * 330.0 * frame.toDouble() / PRODUCTION_SAMPLE_RATE.toDouble()) *
                    4_000.0
                ).roundToInt()
            input[frame * 2] = left
            input[frame * 2 + 1] = -left
        }
        val profile = cleanProfile().copy(
            compression = 0.7f,
            eqLowDb = 2f,
            eqMidDb = 4f,
            eqHighDb = -3f,
            voicePitchSemitones = 5f,
            reverbMix = 0.25f
        )
        val contiguousProcessor = processor(channelCount = 2)
        val contiguousPcm = pcmFrom(input)
        val contiguousStats = contiguousProcessor.process(contiguousPcm, profile)
        val leadingChunks = intArrayOf(1, 7, 3, 19, 5, 113, 401, 997, 2_049)
        val chunkSizes = leadingChunks + (input.size - leadingChunks.sum())

        val splitResult = processInSampleChunks(
            processor = processor(channelCount = 2),
            profile = profile,
            input = input,
            chunkSampleCounts = chunkSizes
        )

        assertArrayEquals(samples(contiguousPcm), splitResult.output)
        assertEquals(contiguousStats, splitResult.stats)
        val output = splitResult.output
        repeat(frameCount - 3_000) { offset ->
            val frame = offset + 3_000
            assertTrue(
                "Stereo control diverged at frame $frame",
                abs(output[frame * 2] + output[frame * 2 + 1]) <= 1
            )
        }
    }

    private fun processor(
        sampleRate: Int = PRODUCTION_SAMPLE_RATE,
        channelCount: Int = 1
    ) = MicPcmProcessor(sampleRate = sampleRate, channelCount = channelCount)

    private fun micPcmProcessorSource(): String {
        val relativePath =
            "src/main/java/com/mobilelivecaster/streaming/MicPcmProcessor.kt"
        val candidates = listOf(
            File(relativePath),
            File("app/$relativePath"),
            File("android/app/$relativePath")
        )
        return candidates.firstOrNull { it.isFile }?.readText()
            ?: error("Could not locate MicPcmProcessor.kt from " + File(".").absolutePath)
    }

    private fun assertEqBoostAndCut(
        frequencyHz: Double,
        cleanProfile: MicEffectsProfile,
        boostedProfile: MicEffectsProfile,
        cutProfile: MicEffectsProfile
    ) {
        val cleanRms = steadyToneRms(cleanProfile, frequencyHz)
        val boostedRms = steadyToneRms(boostedProfile, frequencyHz)
        val cutRms = steadyToneRms(cutProfile, frequencyHz)
        assertTrue(
            "Expected EQ boost at $frequencyHz Hz: clean=$cleanRms boost=$boostedRms",
            boostedRms > cleanRms * 1.55
        )
        assertTrue(
            "Expected EQ cut at $frequencyHz Hz: clean=$cleanRms cut=$cutRms",
            cutRms < cleanRms * 0.72
        )
    }

    private fun steadyToneRms(profile: MicEffectsProfile, frequencyHz: Double): Double {
        val output = renderTone(
            profile = profile,
            frequencyHz = frequencyHz,
            frameCount = PRODUCTION_SAMPLE_RATE
        )
        val startIndex = PRODUCTION_SAMPLE_RATE / 2
        var squaredSum = 0.0
        for (index in startIndex until output.size) {
            val value = output[index].toDouble()
            squaredSum += value * value
        }
        return sqrt(squaredSum / (output.size - startIndex).toDouble())
    }

    private fun renderTone(
        profile: MicEffectsProfile,
        frequencyHz: Double,
        frameCount: Int
    ): IntArray {
        val input = IntArray(frameCount) { frame ->
            (
                sin(2.0 * PI * frequencyHz * frame.toDouble() / PRODUCTION_SAMPLE_RATE.toDouble()) *
                    3_000.0
                ).roundToInt()
        }
        val pcm = pcmFrom(input)
        processor().process(pcm, profile)
        return samples(pcm)
    }

    private fun dominantFrequency(
        signal: IntArray,
        startIndex: Int,
        minimumFrequencyHz: Int,
        maximumFrequencyHz: Int
    ): Int {
        var bestFrequency = minimumFrequencyHz
        var bestPower = Double.NEGATIVE_INFINITY
        var frequency = minimumFrequencyHz
        while (frequency <= maximumFrequencyHz) {
            val coefficient = 2.0 * cos(
                2.0 * PI * frequency.toDouble() / PRODUCTION_SAMPLE_RATE.toDouble()
            )
            var previous = 0.0
            var previousPrevious = 0.0
            for (index in startIndex until signal.size) {
                val current = signal[index].toDouble() + coefficient * previous - previousPrevious
                previousPrevious = previous
                previous = current
            }
            val power =
                previous * previous +
                    previousPrevious * previousPrevious -
                    coefficient * previous * previousPrevious
            if (power > bestPower) {
                bestPower = power
                bestFrequency = frequency
            }
            frequency += 2
        }
        return bestFrequency
    }

    private fun cleanProfile() = MicEffectsProfile(
        enabled = true,
        presetId = "clean",
        inputGainDb = 0f,
        noiseGateDb = -70f,
        compression = 0f
    )

    private fun gateProfile() = cleanProfile().copy(noiseGateDb = -25f)

    private fun openGate(
        processor: MicPcmProcessor,
        profile: MicEffectsProfile,
        sampleRate: Int = PRODUCTION_SAMPLE_RATE,
        channelCount: Int = 1
    ) {
        val attackFrames = maxOf(1, (sampleRate * 0.005).roundToInt())
        processor.process(pcmFrom(IntArray(attackFrames * channelCount) { 12_000 }), profile)
    }

    private fun processInFrameChunks(
        processor: MicPcmProcessor,
        profile: MicEffectsProfile,
        input: IntArray,
        channelCount: Int,
        frameChunks: IntArray
    ): ChunkProcessingResult = processInSampleChunks(
        processor = processor,
        profile = profile,
        input = input,
        chunkSampleCounts = IntArray(frameChunks.size) { index -> frameChunks[index] * channelCount }
    )

    private fun processInSampleChunks(
        processor: MicPcmProcessor,
        profile: MicEffectsProfile,
        input: IntArray,
        chunkSampleCounts: IntArray
    ): ChunkProcessingResult {
        val output = IntArray(input.size)
        var sampleOffset = 0
        var processedSamples = 0
        var gatedSamples = 0
        var limitedSamples = 0
        var compressedSamples = 0
        var maximumCompressorGainReductionDb = 0f
        var pitchWarmupFrames = 0
        var pitchAlignmentReady = true
        chunkSampleCounts.forEach { chunkSampleCount ->
            val chunkPcm = pcmFrom(input.copyOfRange(sampleOffset, sampleOffset + chunkSampleCount))
            val stats = processor.process(chunkPcm, profile)
            samples(chunkPcm).copyInto(output, destinationOffset = sampleOffset)
            sampleOffset += chunkSampleCount
            processedSamples += stats.processedSamples
            gatedSamples += stats.gatedSamples
            limitedSamples += stats.limitedSamples
            compressedSamples += stats.compressedSamples
            maximumCompressorGainReductionDb = maxOf(
                maximumCompressorGainReductionDb,
                stats.maximumCompressorGainReductionDb
            )
            pitchWarmupFrames += stats.pitchWarmupFrames
            pitchAlignmentReady = stats.pitchAlignmentReady
        }
        assertEquals(input.size, sampleOffset)
        return ChunkProcessingResult(
            output = output,
            stats = MicPcmProcessingStats(
                processedSamples = processedSamples,
                gatedSamples = gatedSamples,
                limitedSamples = limitedSamples,
                compressedSamples = compressedSamples,
                maximumCompressorGainReductionDb = maximumCompressorGainReductionDb,
                pitchWarmupFrames = pitchWarmupFrames,
                pitchAlignmentReady = pitchAlignmentReady
            )
        )
    }

    private fun assertSamplesNear(expected: IntArray, actual: IntArray, tolerance: Int = 1) {
        assertEquals(expected.size, actual.size)
        expected.indices.forEach { index ->
            assertTrue(
                "Expected ${expected[index]} at $index, got ${actual[index]}",
                abs(expected[index] - actual[index]) <= tolerance
            )
        }
    }

    private fun pcm(vararg samples: Int): ByteArray = pcmFrom(samples)

    private fun pcmFrom(samples: IntArray): ByteArray = ByteArray(samples.size * 2).also { output ->
        samples.forEachIndexed { index, sample ->
            val value = sample.toShort().toInt()
            output[index * 2] = (value and 0xff).toByte()
            output[index * 2 + 1] = ((value shr 8) and 0xff).toByte()
        }
    }

    private fun samples(buffer: ByteArray): IntArray = IntArray(buffer.size / 2) { sampleIndex ->
        val byteIndex = sampleIndex * 2
        (
            (buffer[byteIndex + 1].toInt() shl 8) or
                (buffer[byteIndex].toInt() and 0xff)
            ).toShort().toInt()
    }

    private data class ChunkProcessingResult(
        val output: IntArray,
        val stats: MicPcmProcessingStats
    )

    private companion object {
        const val GATE_TEST_SAMPLE_RATE = 1_000
        const val PRODUCTION_SAMPLE_RATE = 48_000
    }
}
