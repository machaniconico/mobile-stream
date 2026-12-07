package com.mobilelivecaster.streaming

import android.app.Application
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.AudioTrack
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.AudioDeviceInfoBuilder
import org.robolectric.shadows.ShadowAudioTrack
import org.robolectric.util.ReflectionHelpers

@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [35])
class MicProcessingEffectSnapshotTest {
    @Test
    fun `settings proof marker distinguishes defaults from a live effect snapshot`() {
        val fallback = NativeRuntimeAudioProcessing()
        assertEquals(false, fallback.micEffectsSettingsReported)
        assertEquals(false, fallback.micEffectsDuckingEnabled)
        assertEquals(-32f, fallback.micEffectsDuckingThresholdDb, 0f)
        assertEquals(12f, fallback.micEffectsDuckingAttenuationDb, 0f)
        assertEquals(20f, fallback.micEffectsDuckingAttackMs, 0f)
        assertEquals(180f, fallback.micEffectsDuckingHoldMs, 0f)
        assertEquals(350f, fallback.micEffectsDuckingReleaseMs, 0f)
        assertEquals(false, fallback.micEffectsDuckingSupported)
        assertEquals(false, fallback.micEffectsDuckingActive)
        assertEquals(0L, fallback.micEffectsDuckedFrames)
        assertEquals(1f, fallback.micEffectsDuckingCurrentGain, 0f)
        assertEquals(0f, fallback.micEffectsMaximumDuckingReductionDb, 0f)
        assertEquals("unavailable-rootencoder", fallback.micEffectsDuckingBackend)

        val effect = MicProcessingEffect(
            context = RuntimeEnvironment.getApplication(),
            settings = MicEffectsProfile(),
            sampleRate = 48_000,
            isStereo = true
        )
        try {
            val snapshot = effect.snapshot()
            assertEquals(true, snapshot.micEffectsSettingsReported)
        } finally {
            effect.release()
        }
    }

    @Test
    fun `snapshot exposes effective dsp settings after profile update`() {
        val effect = MicProcessingEffect(
            context = RuntimeEnvironment.getApplication(),
            settings = MicEffectsProfile(),
            sampleRate = 48_000,
            isStereo = true
        )
        try {
            effect.updateProfile(
                nextSettings = MicEffectsProfile(
                    enabled = true,
                    inputGainDb = 2.5f,
                    noiseGateDb = -52f,
                    compression = 0.65f,
                    compressorAdvancedEnabled = true,
                    compressorThresholdDb = -18f,
                    compressorRatio = 7f,
                    compressorKneeDb = 3f,
                    compressorAttackMs = 4f,
                    compressorReleaseMs = 240f,
                    compressorMakeupGainDb = 2.5f,
                    eqLowDb = -4.5f,
                    eqMidDb = 3.25f,
                    eqHighDb = 7f,
                    voicePitchSemitones = -5f,
                    reverbMix = 0.35f,
                    duckingEnabled = true,
                    duckingThresholdDb = -28f,
                    duckingAttenuationDb = 9f,
                    duckingAttackMs = 35f,
                    duckingHoldMs = 240f,
                    duckingReleaseMs = 480f
                ),
                nextBroadcastMixer = BroadcastMixerProfile()
            )
            effect.process(ByteArray(480 * 2 * 2))

            val warmingSnapshot = effect.snapshot()
            assertEquals(false, warmingSnapshot.micEffectsAppAudioAligned)
            assertEquals(false, warmingSnapshot.micEffectsTimestampAdjusted)

            effect.process(ByteArray(2_496 * 2 * 2))
            val snapshot = effect.snapshot()
            assertEquals(2.5f, snapshot.micEffectsInputGainDb, 0f)
            assertEquals(-52f, snapshot.micEffectsNoiseGateDb, 0f)
            assertEquals(0.65f, snapshot.micEffectsCompression, 0f)
            assertEquals(true, snapshot.micEffectsCompressorAdvancedEnabled)
            assertEquals(-18f, snapshot.micEffectsCompressorThresholdDb, 0f)
            assertEquals(7f, snapshot.micEffectsCompressorRatio, 0f)
            assertEquals(3f, snapshot.micEffectsCompressorKneeDb, 0f)
            assertEquals(4f, snapshot.micEffectsCompressorAttackMs, 0f)
            assertEquals(240f, snapshot.micEffectsCompressorReleaseMs, 0f)
            assertEquals(2.5f, snapshot.micEffectsCompressorMakeupGainDb, 0f)
            assertEquals(-4.5f, snapshot.micEffectsEqLowDb, 0f)
            assertEquals(3.25f, snapshot.micEffectsEqMidDb, 0f)
            assertEquals(7f, snapshot.micEffectsEqHighDb, 0f)
            assertEquals(-5f, snapshot.micEffectsVoicePitchSemitones, 0f)
            assertEquals(0.35f, snapshot.micEffectsReverbMix, 0f)
            assertEquals(true, snapshot.micEffectsDuckingEnabled)
            assertEquals(-28f, snapshot.micEffectsDuckingThresholdDb, 0f)
            assertEquals(9f, snapshot.micEffectsDuckingAttenuationDb, 0f)
            assertEquals(35f, snapshot.micEffectsDuckingAttackMs, 0f)
            assertEquals(240f, snapshot.micEffectsDuckingHoldMs, 0f)
            assertEquals(480f, snapshot.micEffectsDuckingReleaseMs, 0f)
            assertEquals(1_536, snapshot.micEffectsAlgorithmicLatencyFrames)
            assertEquals(32, snapshot.micEffectsAlgorithmicLatencyMs)
            assertEquals(2_496, snapshot.micEffectsAlignmentWarmupFrames)
            assertEquals(true, snapshot.micEffectsAppAudioAligned)
            assertEquals(true, snapshot.micEffectsTimestampAdjusted)
        } finally {
            effect.release()
        }
    }

    @Test
    fun `snapshot accumulates compressor activity and maximum gain reduction`() {
        val effect = MicProcessingEffect(
            context = RuntimeEnvironment.getApplication(),
            settings = MicEffectsProfile(
                enabled = true,
                noiseGateDb = -70f,
                compression = 1f
            ),
            sampleRate = 48_000,
            isStereo = false
        )
        try {
            val hot = pcm(*IntArray(4_800) { 26_214 })
            effect.process(hot)
            effect.process(pcm(*IntArray(4_800) { 26_214 }))

            val snapshot = effect.snapshot()
            assertEquals(9_600L, snapshot.micEffectsProcessedSamples)
            assertEquals(true, snapshot.micEffectsCompressedSamples > 4_800)
            assertEquals(true, snapshot.micEffectsMaximumCompressorGainReductionDb > 6f)
        } finally {
            effect.release()
        }
    }

    @Test
    fun `app audio continues during pitch warmup and live mute bypasses delayed history`() {
        val profile = MicEffectsProfile(enabled = true, voicePitchSemitones = 5f)
        val audibleMixer = BroadcastMixerProfile(
            appAudio = BroadcastMixerChannelProfile(volume = 1f)
        )
        val effect = MicProcessingEffect(
            context = RuntimeEnvironment.getApplication(),
            settings = profile,
            broadcastMixer = audibleMixer,
            sampleRate = 48_000,
            isStereo = true
        )
        try {
            val firstAppAudio = stereoRamp(start = 1, frameCount = 2_000)
            val secondAppAudio = stereoRamp(start = 2_001, frameCount = 2_000)

            effect.processCapturedMic(ByteArray(480 * 2 * 2), capturedByteCount = 0)
            val waitingSnapshot = effect.snapshot()
            assertEquals(1_536, waitingSnapshot.micEffectsAlgorithmicLatencyFrames)
            assertEquals(false, waitingSnapshot.micEffectsAppAudioAligned)
            val firstOutput = effect.processAppAudio(firstAppAudio, firstAppAudio.size)
            assertEquals(0, sampleAt(firstOutput, 0))
            assertEquals(1, sampleAt(firstOutput, 1_536 * 2))

            effect.processCapturedMic(ByteArray(480 * 2 * 2), capturedByteCount = 480 * 2)
            val secondOutput = effect.processAppAudio(secondAppAudio, secondAppAudio.size)
            assertEquals(465, sampleAt(secondOutput, 0))
            assertEquals(2_000, sampleAt(secondOutput, 1_535 * 2))
            assertEquals(2_001, sampleAt(secondOutput, 1_536 * 2))

            effect.processCapturedMic(ByteArray(2_496 * 2 * 2), capturedByteCount = 2_496 * 2)
            assertEquals(true, effect.snapshot().micEffectsAppAudioAligned)
            effect.processAppAudio(secondAppAudio, secondAppAudio.size)

            effect.updateProfile(
                nextSettings = profile,
                nextBroadcastMixer = audibleMixer.copy(
                    appAudio = BroadcastMixerChannelProfile(volume = 1f, muted = true)
                )
            )
            val muted = effect.processAppAudio(secondAppAudio, secondAppAudio.size)
            assertEquals(ByteArray(secondAppAudio.size).toList(), muted.toList())

            effect.updateProfile(
                nextSettings = profile,
                nextBroadcastMixer = audibleMixer
            )
            val unmuted = effect.processAppAudio(secondAppAudio, secondAppAudio.size)
            assertEquals(0, sampleAt(unmuted, 0))
            assertEquals(2_001, sampleAt(unmuted, 1_536 * 2))
        } finally {
            effect.release()
        }
    }

    @Test
    fun `headphone monitor never admits the pitch warmup prefix`() {
        for (validTailFrames in listOf(0, 64)) {
            val effect = MicProcessingEffect(
                context = RuntimeEnvironment.getApplication(),
                settings = MicEffectsProfile(
                    enabled = true, voicePitchSemitones = 5f,
                    monitorEnabled = true, monitorHeadphonesOnly = true, monitorVolume = 1f
                ),
                sampleRate = 48_000,
                isStereo = true
            )
            try {
                val prefix = stereoConstant(12_000, frameCount = 1_024)
                effect.processCapturedMic(prefix, capturedByteCount = prefix.size)
                assertEquals(0L, effect.snapshot().monitorDroppedFrames)

                val boundary = stereoConstant(12_000, frameCount = 1_472 + validTailFrames)
                val broadcast = effect.processCapturedMic(boundary, capturedByteCount = boundary.size)
                assertEquals(boundary.size, broadcast.size)
                assertEquals("no headphones: only source-ready frames reach route admission",
                    validTailFrames.toLong(), effect.snapshot().monitorDroppedFrames)
            } finally {
                effect.release()
            }
        }
    }

    @Test
    @Config(shadows = [RoutableMonitorAudioTrackShadow::class])
    fun `headphone track receives the processed stereo suffix after pitch warmup`() {
        val context = RuntimeEnvironment.getApplication()
        val headphones = AudioDeviceInfoBuilder.newBuilder().setType(AudioDeviceInfo.TYPE_WIRED_HEADPHONES).build()
        // Robolectric's builder sets the type but leaves the audio port role unset.
        ReflectionHelpers.setField(ReflectionHelpers.getField<Any>(headphones, "mPort"), "mRole", 2)
        val audioManager = requireNotNull(context.getSystemService(AudioManager::class.java))
        shadowOf(audioManager).setOutputDevices(listOf(headphones))
        ShadowAudioTrack.setRoutedDevice(headphones)
        val writes = mutableListOf<ByteArray>()
        val listener = ShadowAudioTrack.OnAudioDataWrittenListener { _, data, _ -> writes += data.copyOf() }
        ShadowAudioTrack.addAudioDataListener(listener)
        val effect = MicProcessingEffect(
            context = context,
            settings = MicEffectsProfile(
                enabled = true, voicePitchSemitones = 5f,
                monitorEnabled = true, monitorHeadphonesOnly = true, monitorVolume = 1f
            ),
            sampleRate = 48_000,
            isStereo = true
        )
        try {
            val prefix = stereoRamp(start = 10_000, frameCount = 1_024)
            effect.processCapturedMic(prefix, prefix.size)
            assertTrue(writes.isEmpty())
            val boundary = stereoRamp(start = 11_024, frameCount = 1_536)
            val broadcast = effect.processCapturedMic(boundary, boundary.size)
            val suffix = broadcast.copyOfRange(1_472 * 4, broadcast.size)
            assertTrue("the processed suffix must differ from the silent prefix", suffix.any { it != 0.toByte() })
            val snapshot = effect.snapshot()
            assertEquals(snapshot.monitorLastError, 64L, snapshot.monitorWrittenFrames)
            assertArrayEquals(suffix, writes.single())
        } finally {
            effect.release()
            ShadowAudioTrack.removeAudioDataListener(listener)
            ShadowAudioTrack.setRoutedDevice(null)
        }
    }

    @Test
    fun `snapshot reports sanitized values actually accepted by dsp`() {
        val effect = MicProcessingEffect(
            context = RuntimeEnvironment.getApplication(),
            settings = MicEffectsProfile(
                enabled = true,
                compressorAdvancedEnabled = true,
                compressorThresholdDb = Float.NaN,
                compressorRatio = 99f,
                compressorKneeDb = -99f,
                compressorAttackMs = Float.POSITIVE_INFINITY,
                compressorReleaseMs = 5_000f,
                compressorMakeupGainDb = -4f,
                eqLowDb = Float.NaN,
                eqMidDb = 99f,
                eqHighDb = -99f,
                voicePitchSemitones = Float.POSITIVE_INFINITY,
                reverbMix = 1f,
                duckingEnabled = true,
                duckingThresholdDb = Float.NaN,
                duckingAttenuationDb = Float.POSITIVE_INFINITY,
                duckingAttackMs = Float.NEGATIVE_INFINITY,
                duckingHoldMs = Float.NaN,
                duckingReleaseMs = Float.POSITIVE_INFINITY
            ),
            sampleRate = 48_000,
            isStereo = false
        )
        try {
            val snapshot = effect.snapshot()
            assertEquals(true, snapshot.micEffectsCompressorAdvancedEnabled)
            assertEquals(-12f, snapshot.micEffectsCompressorThresholdDb, 0f)
            assertEquals(20f, snapshot.micEffectsCompressorRatio, 0f)
            assertEquals(0f, snapshot.micEffectsCompressorKneeDb, 0f)
            assertEquals(8f, snapshot.micEffectsCompressorAttackMs, 0f)
            assertEquals(1_000f, snapshot.micEffectsCompressorReleaseMs, 0f)
            assertEquals(0f, snapshot.micEffectsCompressorMakeupGainDb, 0f)
            assertEquals(0f, snapshot.micEffectsEqLowDb, 0f)
            assertEquals(12f, snapshot.micEffectsEqMidDb, 0f)
            assertEquals(-12f, snapshot.micEffectsEqHighDb, 0f)
            assertEquals(0f, snapshot.micEffectsVoicePitchSemitones, 0f)
            assertEquals(0.5f, snapshot.micEffectsReverbMix, 0f)
            assertEquals(true, snapshot.micEffectsDuckingEnabled)
            assertEquals(-32f, snapshot.micEffectsDuckingThresholdDb, 0f)
            assertEquals(12f, snapshot.micEffectsDuckingAttenuationDb, 0f)
            assertEquals(20f, snapshot.micEffectsDuckingAttackMs, 0f)
            assertEquals(180f, snapshot.micEffectsDuckingHoldMs, 0f)
            assertEquals(350f, snapshot.micEffectsDuckingReleaseMs, 0f)
            assertEquals(0, snapshot.micEffectsAlgorithmicLatencyFrames)
            assertEquals(0, snapshot.micEffectsAlgorithmicLatencyMs)
            assertEquals(false, snapshot.micEffectsAppAudioAligned)
            assertEquals(false, snapshot.micEffectsTimestampAdjusted)
        } finally {
            effect.release()
        }
    }

    @Test
    fun `RootEncoder path fails closed until direct broadcast processing is observed`() {
        val profile = MicEffectsProfile(
            duckingEnabled = true,
            duckingThresholdDb = -32f,
            duckingAttenuationDb = 12f,
            duckingAttackMs = 5f,
            duckingHoldMs = 180f,
            duckingReleaseMs = 50f
        )
        val effect = MicProcessingEffect(
            context = RuntimeEnvironment.getApplication(),
            settings = profile,
            broadcastMixer = BroadcastMixerProfile(
                mic = BroadcastMixerChannelProfile(volume = 1f),
                appAudio = BroadcastMixerChannelProfile(volume = 1f)
            ),
            sampleRate = 1_000,
            isStereo = true
        )
        try {
            effect.process(stereoConstant(sample = 20_000, frameCount = 2_000))
            val rootEncoderOnly = effect.snapshot()
            assertEquals(false, rootEncoderOnly.micEffectsDuckingSupported)
            assertEquals(false, rootEncoderOnly.micEffectsDuckingActive)
            assertEquals(0L, rootEncoderOnly.micEffectsDuckedFrames)
            assertEquals(1f, rootEncoderOnly.micEffectsDuckingCurrentGain, 0f)
            assertEquals("unavailable-rootencoder", rootEncoderOnly.micEffectsDuckingBackend)

            val mic = stereoConstant(sample = 20_000, frameCount = 2_000)
            val app = stereoConstant(sample = 10_000, frameCount = 2_000)
            effect.processForBroadcast(
                micBuffer = mic,
                capturedMicByteCount = mic.size,
                appAudioBuffer = app,
                capturedAppAudioByteCount = app.size
            )
            val direct = effect.snapshot()
            assertEquals(true, direct.micEffectsDuckingSupported)
            assertEquals(true, direct.micEffectsDuckingActive)
            assertEquals(true, direct.micEffectsDuckedFrames > 0L)
            assertEquals(true, direct.micEffectsDuckingCurrentGain < 1f)
            assertEquals(true, direct.micEffectsMaximumDuckingReductionDb > 0f)
            assertEquals("android-direct-mediacodec", direct.micEffectsDuckingBackend)

            effect.updateProfile(
                nextSettings = profile,
                nextBroadcastMixer = BroadcastMixerProfile(
                    mic = BroadcastMixerChannelProfile(volume = 0f, muted = false),
                    appAudio = BroadcastMixerChannelProfile(volume = 1f)
                )
            )
            val zeroFader = effect.snapshot()
            assertEquals(false, zeroFader.broadcastMicMuted)
            assertEquals(0f, zeroFader.broadcastMicVolume, 0f)
            assertEquals(false, zeroFader.micEffectsDuckingActive)
            assertEquals(1f, zeroFader.micEffectsDuckingCurrentGain, 0f)

            effect.updateProfile(
                nextSettings = profile.copy(duckingEnabled = false),
                nextBroadcastMixer = BroadcastMixerProfile()
            )
            val disabled = effect.snapshot()
            assertEquals(false, disabled.micEffectsDuckingActive)
            assertEquals(1f, disabled.micEffectsDuckingCurrentGain, 0f)
            assertEquals(true, disabled.micEffectsDuckingSupported)
        } finally {
            effect.release()
        }
    }

    @Test
    fun `direct ducking ignores loud microphone padding beyond the captured prefix`() {
        val effect = MicProcessingEffect(
            context = RuntimeEnvironment.getApplication(),
            settings = MicEffectsProfile(
                duckingEnabled = true,
                duckingThresholdDb = -32f,
                duckingAttackMs = 5f
            ),
            broadcastMixer = BroadcastMixerProfile(
                mic = BroadcastMixerChannelProfile(volume = 1f),
                appAudio = BroadcastMixerChannelProfile(volume = 1f)
            ),
            sampleRate = 1_000,
            isStereo = true
        )
        try {
            val mic = stereoConstant(sample = 20_000, frameCount = 2_000)
            pcm(0, 0).copyInto(mic, destinationOffset = 0)
            val app = stereoConstant(sample = 10_000, frameCount = 2_000)
            effect.processForBroadcast(
                micBuffer = mic,
                capturedMicByteCount = 5,
                appAudioBuffer = app,
                capturedAppAudioByteCount = app.size
            )

            val snapshot = effect.snapshot()
            assertEquals(true, snapshot.micEffectsDuckingSupported)
            assertEquals(false, snapshot.micEffectsDuckingActive)
            assertEquals(0L, snapshot.micEffectsDuckedFrames)
            assertEquals(1f, snapshot.micEffectsDuckingCurrentGain, 0f)
        } finally {
            effect.release()
        }
    }

    @Test
    fun `compatibility path does not claim direct timeline alignment`() {
        val effect = MicProcessingEffect(
            context = RuntimeEnvironment.getApplication(),
            settings = MicEffectsProfile(enabled = true, voicePitchSemitones = 4f),
            sampleRate = 48_000,
            isStereo = true,
            broadcastTimelineAlignmentEnabled = false
        )
        try {
            effect.process(ByteArray(3_000 * 2 * 2))

            val snapshot = effect.snapshot()
            assertEquals(true, snapshot.micEffectsAlgorithmicLatencyFrames > 0)
            assertEquals(false, snapshot.micEffectsAppAudioAligned)
            assertEquals(false, snapshot.micEffectsTimestampAdjusted)
            assertEquals(0L, effect.broadcastTimelineOffsetUs())
        } finally {
            effect.release()
        }
    }

    @Test
    fun `broadcast keeps a fixed latency budget when pitch is bypassed`() {
        val effect = MicProcessingEffect(
            context = RuntimeEnvironment.getApplication(),
            settings = MicEffectsProfile(enabled = false),
            sampleRate = 48_000,
            isStereo = true
        )
        try {
            val firstMic = stereoRamp(start = 1, frameCount = 2_000)
            val secondMic = stereoRamp(start = 2_001, frameCount = 2_000)
            val first = effect.processForBroadcast(
                micBuffer = firstMic,
                capturedMicByteCount = firstMic.size / 2,
                appAudioBuffer = ByteArray(firstMic.size),
                capturedAppAudioByteCount = 0
            )
            val second = effect.processForBroadcast(
                micBuffer = secondMic,
                capturedMicByteCount = secondMic.size / 2,
                appAudioBuffer = ByteArray(secondMic.size),
                capturedAppAudioByteCount = 0
            )

            assertEquals(32_000L, first.timelineOffsetUs)
            assertEquals(0, sampleAt(first.pcm, 0))
            assertEquals(0, sampleAt(first.pcm, (1_536 - 1) * 2))
            assertEquals(1, sampleAt(first.pcm, 1_536 * 2))
            assertEquals(465, sampleAt(second.pcm, 0))

            effect.updateProfile(
                nextSettings = MicEffectsProfile(enabled = false),
                nextBroadcastMixer = BroadcastMixerProfile(
                    mic = BroadcastMixerChannelProfile(muted = true)
                )
            )
            val muted = effect.processForBroadcast(
                micBuffer = secondMic,
                capturedMicByteCount = secondMic.size / 2,
                appAudioBuffer = ByteArray(secondMic.size),
                capturedAppAudioByteCount = 0
            )
            assertEquals(ByteArray(secondMic.size).toList(), muted.pcm.toList())
        } finally {
            effect.release()
        }
    }

    @Test
    fun `live faders apply after independent residual delays without cross channel silence`() {
        val effect = MicProcessingEffect(
            context = RuntimeEnvironment.getApplication(),
            settings = MicEffectsProfile(enabled = false),
            broadcastMixer = BroadcastMixerProfile(
                mic = BroadcastMixerChannelProfile(volume = 1f),
                appAudio = BroadcastMixerChannelProfile(volume = 1f)
            ),
            sampleRate = 48_000,
            isStereo = true
        )
        try {
            val mic = stereoConstant(sample = 1_000, frameCount = 2_000)
            val appAudio = stereoConstant(sample = 2_000, frameCount = 2_000)
            effect.processForBroadcast(
                micBuffer = mic,
                capturedMicByteCount = mic.size / 2,
                appAudioBuffer = appAudio,
                capturedAppAudioByteCount = appAudio.size
            )

            effect.updateProfile(
                nextSettings = MicEffectsProfile(enabled = false),
                nextBroadcastMixer = BroadcastMixerProfile(
                    mic = BroadcastMixerChannelProfile(volume = 0.5f),
                    appAudio = BroadcastMixerChannelProfile(volume = 1f)
                )
            )
            val faded = effect.processForBroadcast(
                micBuffer = mic,
                capturedMicByteCount = mic.size / 2,
                appAudioBuffer = appAudio,
                capturedAppAudioByteCount = appAudio.size
            )
            assertEquals(2_500, sampleAt(faded.pcm, 0))

            effect.updateProfile(
                nextSettings = MicEffectsProfile(enabled = false),
                nextBroadcastMixer = BroadcastMixerProfile(
                    mic = BroadcastMixerChannelProfile(muted = true),
                    appAudio = BroadcastMixerChannelProfile(volume = 1f)
                )
            )
            val micMuted = effect.processForBroadcast(
                micBuffer = mic,
                capturedMicByteCount = mic.size / 2,
                appAudioBuffer = appAudio,
                capturedAppAudioByteCount = appAudio.size
            )
            assertEquals(2_000, sampleAt(micMuted.pcm, 0))

            effect.updateProfile(
                nextSettings = MicEffectsProfile(enabled = false),
                nextBroadcastMixer = BroadcastMixerProfile(
                    mic = BroadcastMixerChannelProfile(volume = 1f),
                    appAudio = BroadcastMixerChannelProfile(volume = 1f)
                )
            )
            val micUnmuted = effect.processForBroadcast(
                micBuffer = mic,
                capturedMicByteCount = mic.size / 2,
                appAudioBuffer = appAudio,
                capturedAppAudioByteCount = appAudio.size
            )
            assertEquals(2_000, sampleAt(micUnmuted.pcm, 0))
        } finally {
            effect.release()
        }
    }

    @Test
    fun `app meter delays partial capture validity with delivered pcm`() {
        val effect = MicProcessingEffect(
            context = RuntimeEnvironment.getApplication(),
            settings = MicEffectsProfile(enabled = false),
            broadcastMixer = BroadcastMixerProfile(
                mic = BroadcastMixerChannelProfile(muted = true),
                appAudio = BroadcastMixerChannelProfile(volume = 1f)
            ),
            sampleRate = 1_000,
            isStereo = true
        )
        try {
            val frameCount = 1_000
            val capturedFrameCount = 500
            val appAudio = ByteArray(frameCount * 2 * 2)
            val capturedPrefix = stereoConstant(sample = 1_000, frameCount = capturedFrameCount)
            capturedPrefix.copyInto(appAudio)
            repeat(2) {
                effect.processForBroadcast(
                    micBuffer = ByteArray(appAudio.size),
                    capturedMicByteCount = 0,
                    appAudioBuffer = appAudio,
                    capturedAppAudioByteCount = capturedPrefix.size
                )
            }

            val snapshot = effect.snapshot()
            val expectedLevel = 1_000f / 32_768f
            assertEquals(2_000L, snapshot.appAudioSampleCount)
            assertEquals(expectedLevel, snapshot.appAudioRmsLevel, 0.00001f)
            assertEquals(expectedLevel, snapshot.appAudioPeakLevel, 0.00001f)
            assertEquals(0L, snapshot.appAudioClippedSampleCount)
        } finally {
            effect.release()
        }
    }

    @Test
    fun `app capture generation change clears only stale app delay history`() {
        val effect = MicProcessingEffect(
            context = RuntimeEnvironment.getApplication(),
            settings = MicEffectsProfile(enabled = false),
            broadcastMixer = BroadcastMixerProfile(),
            sampleRate = 1_000,
            isStereo = true
        )
        try {
            val frameCount = 32
            val firstMic = stereoConstant(sample = 1_000, frameCount = frameCount)
            val firstApp = stereoConstant(sample = 2_000, frameCount = frameCount)
            effect.processForBroadcast(
                micBuffer = firstMic,
                capturedMicByteCount = firstMic.size,
                appAudioBuffer = firstApp,
                capturedAppAudioByteCount = firstApp.size,
                appAudioCaptureGeneration = 10L
            )

            val nextMic = stereoConstant(sample = 3_000, frameCount = frameCount)
            val discontinuity = effect.processForBroadcast(
                micBuffer = nextMic,
                capturedMicByteCount = nextMic.size,
                appAudioBuffer = ByteArray(firstApp.size),
                capturedAppAudioByteCount = 0,
                appAudioCaptureGeneration = 0L
            )

            assertEquals(1_000, sampleAt(discontinuity.pcm, 0))
        } finally {
            effect.release()
        }
    }

    @Test
    fun `broadcast processing preserves caller-owned microphone and app buffers`() {
        val effect = MicProcessingEffect(
            context = RuntimeEnvironment.getApplication(),
            settings = MicEffectsProfile(enabled = true, presetId = "robot"),
            broadcastMixer = BroadcastMixerProfile(),
            sampleRate = 1_000,
            isStereo = true
        )
        try {
            val mic = stereoRamp(start = 100, frameCount = 64)
            val app = stereoRamp(start = 500, frameCount = 64)
            val expectedMic = mic.copyOf()
            val expectedApp = app.copyOf()

            effect.processForBroadcast(
                micBuffer = mic,
                capturedMicByteCount = mic.size,
                appAudioBuffer = app,
                capturedAppAudioByteCount = app.size,
                appAudioCaptureGeneration = 1L
            )

            assertArrayEquals(expectedMic, mic)
            assertArrayEquals(expectedApp, app)
        } finally {
            effect.release()
        }
    }

    private fun pcm(vararg samples: Int): ByteArray = ByteArray(samples.size * 2).also { output ->
        samples.forEachIndexed { index, sample ->
            val value = sample.toShort().toInt()
            output[index * 2] = (value and 0xff).toByte()
            output[index * 2 + 1] = ((value shr 8) and 0xff).toByte()
        }
    }

    private fun stereoRamp(start: Int, frameCount: Int): ByteArray =
        pcm(*IntArray(frameCount * 2) { sampleIndex -> start + sampleIndex / 2 })

    private fun stereoConstant(sample: Int, frameCount: Int): ByteArray =
        pcm(*IntArray(frameCount * 2) { sample })

    private fun sampleAt(buffer: ByteArray, sampleIndex: Int): Int {
        val byteIndex = sampleIndex * 2
        return (
            (buffer[byteIndex + 1].toInt() shl 8) or
                (buffer[byteIndex].toInt() and 0xff)
            ).toShort().toInt()
    }
}

@Implements(AudioTrack::class)
class RoutableMonitorAudioTrackShadow : ShadowAudioTrack() {
    @Implementation
    fun native_setOutputDevice(deviceId: Int): Boolean = deviceId >= 0
}
