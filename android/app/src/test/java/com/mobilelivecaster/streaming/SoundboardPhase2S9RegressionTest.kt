package com.mobilelivecaster.streaming

import android.app.Application
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [35])
class SoundboardPhase2S9RegressionTest {
    @Test
    fun `partial stereo frame uses silence beyond both rendered buses`() {
        val mic = byteArrayOf(1, 0, 2, 0, 3, 0)
        val appAudio = ByteArray(6)
        val mixer = SoundboardVoiceMixer(48_000)
        assertArrayEquals(mic, Pcm16AudioMixer.mix(mic, appAudio, mixer.render(1)).pcm)
    }

    @Test
    fun `mono broadcast renders and downmixes all 441 frames of both buses`() {
        val rate = 44_100
        val frames = 441
        val mixer = SoundboardVoiceMixer(rate, SoundboardNativeConfig(
            bgmVolume = 0.5f, fadeInMs = 0, seVolume = 1f
        ))
        val bgm = SoundboardClip(ShortArray(frames * 2) { if (it % 2 == 0) 16_384 else 0 }, rate, 2)
        val se = SoundboardClip(ShortArray(frames * 2) { if (it % 2 == 0) 0 else 8_192 }, rate, 2)
        assertNull(mixer.playBgm("bgm-x", bgm))
        assertNull(mixer.triggerPad("pad-se-chime", se))
        val effect = MicProcessingEffect(
            context = RuntimeEnvironment.getApplication(),
            settings = MicEffectsProfile(),
            sampleRate = rate,
            isStereo = false
        )
        try {
            effect.soundboard = mixer
            val mic = ByteArray(882)
            val appAudio = ByteArray(882)
            val pcm = effect.processForBroadcast(mic, mic.size, appAudio, appAudio.size).pcm
            assertEquals(882, pcm.size)
            val samples = ByteBuffer.wrap(pcm).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
            repeat(frames) { frame ->
                val fade = (frame + 1).coerceAtMost(221) / 221.0
                val expected = 4096 + 4096 * fade
                assertTrue("mono frame $frame", abs(samples.get(frame) - expected) <= 1.0)
            }
            assertEquals(0, mixer.activeVoices)
        } finally {
            effect.release()
        }
    }

    @Test
    fun `restart restores bus targets before the first BGM fade and SE attack`() {
        val mixer = SoundboardVoiceMixer(48_000, SoundboardNativeConfig(
            bgmVolume = 0.5f, fadeInMs = 0, seVolume = 1f
        ))
        mixer.render(1)
        mixer.onPipelineRestart()
        assertEquals("pipeline-restart", mixer.lastStopReason)
        val clip = SoundboardClip(ShortArray(240) { 16_384 }, 48_000, 1)
        assertNull(mixer.playBgm("bgm-x", clip))
        assertNull(mixer.triggerPad("pad-se-chime", clip))

        val buses = mixer.render(240)
        buses.bgm.forEachIndexed { sample, value ->
            val expected = 0.25 * (sample / 2 + 1) / 240
            assertTrue("BGM sample $sample", abs(value - expected) <= 1.0 / 32768)
        }
        assertEquals(0.5f, buses.se[0], 0f)
        assertEquals(0.5f, buses.se[1], 0f)
    }
}
