package com.mobilelivecaster.streaming

/*
 * R3 S7 independent acceptance tests: Phase 2 Android (SPEC 7.2, SB2-AND-01..17).
 *
 * Contract S8 must implement, all `internal` in this package.
 *
 * Pcm16AudioMixer (all buffers are PCM16 LE with the same layout):
 *   fun mix(mic: ByteArray, appAudio: ByteArray,
 *           soundboardBgm: ByteArray?, soundboardSe: ByteArray?): Pcm16MixResult
 *
 * BroadcastSidechainDucker (new trailing optional arguments):
 *   fun processInPlace(postFaderMicPcm, appAudioPcm, micSilent, micFrameValidity = null,
 *                      bgmPcm: ByteArray? = null, duckBgm: Boolean = true)
 *
 * SoundboardVoiceMixer.kt:
 *   data class SoundboardClip(pcm: ShortArray, sampleRate: Int, channels: Int)
 *   data class SoundboardNativeConfig(
 *       revision: Long = 0, panicEpoch: Long = 0,
 *       bgmVolume: Float = 0.3f, bgmMuted: Boolean = false, loop: Boolean = true,
 *       fadeInMs: Int = 800, fadeOutMs: Int = 1200,
 *       seVolume: Float = 0.8f, seMuted: Boolean = false, padVolumes: Map<String, Float> = emptyMap(),
 *       duckingEnabled: Boolean = false, duckBgm: Boolean = true)
 *     companion: fun fromProfileJson(profileJson: String): SoundboardNativeConfig   // never throws
 *   class SoundboardRenderResult(val bgm: FloatArray, val se: FloatArray)          // stereo, +-1.0
 *   class SoundboardVoiceMixer(sampleRate: Int, initialConfig: SoundboardNativeConfig = SoundboardNativeConfig())
 *     val config: SoundboardNativeConfig
 *     val panicEpoch: Long
 *     fun configure(next: SoundboardNativeConfig): Boolean   // false when stale epoch / old revision
 *     fun playBgm(trackId: String, clip: SoundboardClip): String?   // null = accepted, else error code
 *     fun pauseBgm() / resumeBgm() / stopBgm() / stopAllSe()
 *     fun triggerPad(padId: String, clip: SoundboardClip): String?
 *     fun panicStop(reason: String)                           // panicEpoch += 1
 *     fun onPipelineRestart()
 *     fun render(frames: Int, duckGains: FloatArray? = null): SoundboardRenderResult
 *     val bgmTransport: String; val lastStopReason: String?; val bgmPositionFrames: Double
 *     val activeVoices: Int; val stolenVoices: Int
 *
 * SoundboardVoiceMixer.kt or a sibling file:
 *   class SoundboardSession(sampleRate: Int)   // the seam LiveCasterNativeModule calls
 *     val mixer: SoundboardVoiceMixer
 *     fun onPrepare(profileJson: String)        // seeds config, panicEpoch 0
 *     fun onUpdateQuality(profileJson: String)  // ignores the `soundboard` field
 *     fun stateJson(): String                   // SoundboardRuntimeState shape
 *
 * SoundboardPcmClipStore.kt:
 *   class SoundboardPcmClipStore(rootDirectory: File)          // the soundboard/ directory
 *     fun begin(clipId: String, sampleRate: Int, channels: Int): Boolean
 *     fun append(clipId: String, chunk: ByteArray): Boolean
 *     fun commit(clipId: String, byteLength: Int, checksum: String): Boolean
 *     fun open(clipId: String): SoundboardClip?
 *     fun contains(clipId: String): Boolean
 *     fun delete(clipId: String): Boolean
 *
 * SoundboardWavImporter.kt:
 *   sealed class SoundboardWavResult {
 *     class Ok(val pcm: ShortArray, val sampleRate: Int, val channels: Int,
 *              val durationMs: Int, val byteLength: Int, val checksum: String) : SoundboardWavResult()
 *     class Error(val code: String) : SoundboardWavResult()
 *   }
 *   object SoundboardWavImporter { fun parse(bytes: ByteArray, kind: String): SoundboardWavResult }  // "bgm" | "se"
 */

import java.io.ByteArrayOutputStream
import java.io.File
import kotlin.math.abs
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class SoundboardPhase2AcceptanceTest {
    @get:Rule
    val temporaryFolder = TemporaryFolder()

    private val rate = 48_000
    private val lsb = 1f / 32_768f

    // ---- Mixer and voices ------------------------------------------------

    @Test
    fun `SB2-AND-01 mix is byte identical without soundboard input`() {
        val random = Lcg(17)
        val mic = pcm(*IntArray(4_096) { random.sample() })
        val app = pcm(*IntArray(4_096) { random.sample() })
        val expected = Pcm16AudioMixer.mix(mic, app)
        val silence = ByteArray(mic.size)

        for (actual in listOf(
            Pcm16AudioMixer.mix(mic, app, null, null),
            Pcm16AudioMixer.mix(mic, app, silence, silence),
            Pcm16AudioMixer.mix(mic, app, silence, null),
            Pcm16AudioMixer.mix(mic, app, null, silence)
        )) {
            assertArrayEquals(expected.pcm, actual.pcm)
            assertEquals(expected.levels, actual.levels)
        }
    }

    @Test
    fun `SB2-AND-02 mixes four buses through the soft limiter`() {
        fun constant(value: Int) = pcm(*IntArray(64) { value })
        val result = Pcm16AudioMixer.mix(constant(16_384), constant(9_830), constant(6_554), constant(6_554))

        for (index in 0 until 64) assertEquals(29_204, sampleAt(result.pcm, index))
        assertEquals(64L, result.levels.clippedSampleCount)
        assertEquals(64L, result.levels.sampleCount)
    }

    @Test
    fun `SB2-AND-03 voice mixer matches reference vectors`() {
        // M1: declick-floor fade-in of a constant clip.
        val m1 = SoundboardVoiceMixer(rate, quietConfig(bgmVolume = 0.5f))
        assertNull(m1.playBgm("bgm-m1", constantClip(16_384)))
        val m1Out = m1.render(480)
        for (frame in 0 until 480) {
            val expected = 0.25f * minOf(1f, (frame + 1) / 240f)
            assertEquals(expected, m1Out.bgm[frame * 2], lsb)
            assertEquals(expected, m1Out.bgm[frame * 2 + 1], lsb)
        }

        // M2: linear resampling of a 44.1 kHz ramp at 48 kHz.
        val m2 = SoundboardVoiceMixer(rate, quietConfig(bgmVolume = 1f))
        assertNull(m2.playBgm("bgm-m2", SoundboardClip(ShortArray(1_000) { it.toShort() }, 44_100, 1)))
        val m2Out = m2.render(1_000)
        for (frame in 241 until 1_000) {
            assertEquals(frame * 0.91875f * lsb, m2Out.bgm[frame * 2], lsb)
            assertEquals(0.91875f * lsb, m2Out.bgm[frame * 2] - m2Out.bgm[(frame - 1) * 2], 1e-7f)
        }

        // M3: loop wraps sample exactly.
        val values = shortArrayOf(1_000, -2_000, 3_000, -4_000)
        val fourFrames = SoundboardClip(values, rate, 1)
        val m3 = SoundboardVoiceMixer(rate, quietConfig(bgmVolume = 1f))
        assertNull(m3.playBgm("bgm-m3", fourFrames))
        val m3Out = m3.render(256)
        for (frame in 240 until 256) assertEquals(values[frame % 4] * lsb, m3Out.bgm[frame * 2], lsb)

        // M4: without loop the voice ends after four frames.
        val m4 = SoundboardVoiceMixer(rate, quietConfig(bgmVolume = 1f, loop = false))
        assertNull(m4.playBgm("bgm-m4", fourFrames))
        val m4Out = m4.render(16)
        for (frame in 0 until 4) assertEquals(values[frame] * lsb * (frame + 1) / 240f, m4Out.bgm[frame * 2], lsb)
        for (index in 8 until 32) assertEquals(0f, m4Out.bgm[index], 0f)
        assertEquals("stopped", m4.bgmTransport)
        assertEquals("ended", m4.lastStopReason)

        // M5: duck gain applies only when ducking and duckBgm are both on.
        for ((duckBgm, expected) in listOf(true to 0.125f, false to 0.25f)) {
            val m5 = SoundboardVoiceMixer(rate, quietConfig(bgmVolume = 0.5f, duckingEnabled = true, duckBgm = duckBgm))
            assertNull(m5.playBgm("bgm-m5", constantClip(16_384)))
            m5.render(480)
            val out = m5.render(8, FloatArray(8) { 0.5f })
            for (value in out.bgm) assertEquals(expected, value, lsb)
        }
    }

    @Test
    fun `SB2-AND-04 voice mixer enforces polyphony and retrigger rules`() {
        val polyphony = SoundboardVoiceMixer(rate, quietConfig(seVolume = 1f))
        for (index in 0 until 9) {
            assertNull(polyphony.triggerPad("pad-user-$index", constantClip(100 * (index + 1))))
        }
        assertTrue(polyphony.activeVoices <= 8)
        assertEquals(1, polyphony.stolenVoices)
        val out = polyphony.render(480)
        assertEquals(8, polyphony.activeVoices)
        // The oldest voice (100) was stolen: 200 + 300 + ... + 900 remain.
        assertEquals(4_400 * lsb, out.se[479 * 2], lsb)

        val retrigger = SoundboardVoiceMixer(rate, quietConfig(seVolume = 1f))
        val clip = SoundboardClip(ShortArray(48_000) { if (it < 500) 4_000 else 8_000 }, rate, 1)
        assertNull(retrigger.triggerPad("pad-se-chime", clip))
        retrigger.render(1_000)
        assertNull(retrigger.triggerPad("pad-se-chime", clip))
        val second = retrigger.render(300)
        for (frame in 0 until 300) {
            val oldVoice = 8_000f * maxOf(0f, 1f - (frame + 1) / 240f)
            assertEquals((oldVoice + 4_000f) * lsb, second.se[frame * 2], lsb)
        }
        assertEquals(1, retrigger.activeVoices)
        assertEquals(0, retrigger.stolenVoices)

        for (muted in listOf(quietConfig(seVolume = 1f, seMuted = true), quietConfig(seVolume = 0f))) {
            val mixer = SoundboardVoiceMixer(rate, muted)
            assertEquals("bus-muted", mixer.triggerPad("pad-se-chime", clip))
            assertEquals(0, mixer.activeVoices)
        }
    }

    // ---- Ducker ----------------------------------------------------------

    @Test
    fun `SB2-AND-05 ducker applies one gain to app audio and BGM`() {
        val profile = duckingProfile()
        val mic = stereo(960, 16_000)
        val app = stereo(960, 12_000)
        val bgm = app.copyOf()
        BroadcastSidechainDucker(rate, 2, profile).processInPlace(mic, app, micSilent = false, bgmPcm = bgm)
        assertArrayEquals(app, bgm)
        assertTrue(sampleAt(app, 1_918) < 12_000)

        val withoutBgm = stereo(960, 12_000)
        BroadcastSidechainDucker(rate, 2, profile).processInPlace(mic, withoutBgm, micSilent = false)
        assertArrayEquals(app, withoutBgm)

        // Unchanged from the pre-soundboard recurrence.
        val alpha = 1.0 - kotlin.math.exp(-1.0 / 960.0)
        val ducked = Math.pow(10.0, -12.0 / 20.0)
        var gain = 1.0
        for (frame in 0 until 960) {
            gain += (ducked - gain) * alpha
            val expected = (12_000 * gain).toInt()
            assertTrue(abs(expected - sampleAt(withoutBgm, frame * 2)) <= 1)
        }
    }

    @Test
    fun `SB2-AND-06 ducker leaves BGM untouched when duckBgm is off`() {
        val app = stereo(960, 12_000)
        val bgm = stereo(960, 12_000)
        val original = bgm.copyOf()
        BroadcastSidechainDucker(rate, 2, duckingProfile())
            .processInPlace(stereo(960, 16_000), app, micSilent = false, bgmPcm = bgm, duckBgm = false)
        assertArrayEquals(original, bgm)
        assertTrue(sampleAt(app, 1_918) < 12_000)
    }

    @Test
    fun `SB2-AND-07 ducking envelope matches the reference values`() {
        val ducker = BroadcastSidechainDucker(rate, 2, duckingProfile())
        var lastBgm = 0
        fun feed(frames: Int, micValue: Int): Float {
            val app = stereo(frames, 30_000)
            val bgm = stereo(frames, 30_000)
            ducker.processInPlace(stereo(frames, micValue), app, micSilent = false, bgmPcm = bgm)
            lastBgm = sampleAt(bgm, frames * 2 - 1)
            return ducker.snapshot().currentGain
        }
        fun check(expected: Float, actual: Float) {
            assertEquals(expected, actual, 1e-3f)
            assertEquals(expected, lastBgm / 30_000f, 1e-3f)
        }

        check(0.526661f, feed(960, 16_000))
        check(0.2511886f, feed(19_040, 16_000))
        check(0.2511886f, feed(8_640, 0))
        check(0.2512332f, feed(1, 0))
        check(0.724528f, feed(16_799, 0))

        assertEquals(1f, BroadcastSidechainDucker(rate, 2, duckingProfile()).also {
            it.processInPlace(stereo(1, 823), stereo(1, 30_000), micSilent = false)
        }.snapshot().currentGain, 0f)
        assertTrue(BroadcastSidechainDucker(rate, 2, duckingProfile()).also {
            it.processInPlace(stereo(1, 824), stereo(1, 30_000), micSilent = false)
        }.snapshot().currentGain < 1f)
    }

    // ---- Panic, stale config, restart -----------------------------------

    @Test
    fun `SB2-AND-08 panic hard cuts within one chunk`() {
        val mixer = playingMixer()
        mixer.panicStop("privacy-shield")
        assertEquals(0, mixer.activeVoices)
        assertEquals("stopped", mixer.bgmTransport)
        assertEquals("privacy-shield", mixer.lastStopReason)
        assertEquals(0.0, mixer.bgmPositionFrames, 0.0)
        repeat(3) { assertSilent(mixer.render(960)) }
    }

    @Test
    fun `SB2-AND-09 stale configs are dropped after a panic`() {
        val mixer = SoundboardVoiceMixer(rate)
        val muted = quietConfig(revision = 1, bgmMuted = true, seMuted = true)
        assertTrue(mixer.configure(muted))
        mixer.panicStop("privacy-shield")
        assertEquals(1L, mixer.panicEpoch)

        assertFalse(mixer.configure(quietConfig(revision = 2, panicEpoch = 0)))
        assertTrue(mixer.config.bgmMuted)
        assertTrue(mixer.config.seMuted)
        assertEquals("bus-muted", mixer.playBgm("bgm-x", constantClip(16_384)))
        assertEquals("bus-muted", mixer.triggerPad("pad-se-chime", constantClip(16_384)))
        assertSilent(mixer.render(480))

        assertTrue(mixer.configure(quietConfig(revision = 5, panicEpoch = 1, bgmVolume = 0.5f)))
        assertFalse(mixer.configure(quietConfig(revision = 4, panicEpoch = 1, bgmVolume = 0.9f)))
        assertEquals(0.5f, mixer.config.bgmVolume, 0f)
    }

    @Test
    fun `SB2-AND-14 pipeline restart stops voices and keeps config`() {
        val mixer = SoundboardVoiceMixer(rate)
        mixer.panicStop("user")
        val config = quietConfig(revision = 3, panicEpoch = 1, bgmVolume = 0.7f, seVolume = 0.6f)
        assertTrue(mixer.configure(config))
        assertNull(mixer.playBgm("bgm-x", constantClip(16_384)))
        assertNull(mixer.triggerPad("pad-se-chime", constantClip(8_000)))
        mixer.render(480)

        mixer.onPipelineRestart()

        assertEquals(0, mixer.activeVoices)
        assertEquals("stopped", mixer.bgmTransport)
        assertEquals("pipeline-restart", mixer.lastStopReason)
        assertEquals(config, mixer.config)
        assertEquals(1L, mixer.panicEpoch)
        assertSilent(mixer.render(960))
    }

    // ---- Clip store ------------------------------------------------------

    @Test
    fun `SB2-AND-10 clip store rejects unsafe identifiers`() {
        val parent = temporaryFolder.newFolder("files")
        val sentinel = File(parent, "a").apply { writeText("keep") }
        val root = File(parent, "soundboard")
        val store = SoundboardPcmClipStore(root)
        val bytes = pcm(1, 2, 3, 4)
        val unsafe = listOf("../a", "sb-se-A", "sb-se-a/b", "sb-se-a.pcm", "sb-se-" + "a".repeat(59), "", "a")

        for (id in unsafe) {
            assertFalse(id, store.begin(id, rate, 1))
            assertFalse(id, store.append(id, bytes))
            assertFalse(id, store.commit(id, bytes.size, fnv1a(bytes)))
            assertNull(id, store.open(id))
            assertFalse(id, store.contains(id))
            assertFalse(id, store.delete(id))
        }
        assertEquals("keep", sentinel.readText())
        assertTrue(root.walkTopDown().none { it.isFile })
        assertTrue(parent.listFiles().orEmpty().all { it.name == "a" || it.name == "soundboard" })
        assertTrue(store.begin("sb-builtin-se-chime", rate, 1))
    }

    @Test
    fun `SB2-AND-11 clip store commits atomically and verifies integrity`() {
        val root = temporaryFolder.newFolder("soundboard")
        val store = SoundboardPcmClipStore(root)
        val bytes = pcm(*IntArray(2_000) { it - 1_000 })
        val id = "sb-se-good"

        fun stage() {
            assertTrue(store.begin(id, rate, 1))
            assertTrue(store.append(id, bytes.copyOfRange(0, 1_000)))
            assertTrue(store.append(id, bytes.copyOfRange(1_000, bytes.size)))
            assertFalse("not visible before commit", store.contains(id))
        }

        stage()
        assertFalse(store.commit(id, bytes.size + 2, fnv1a(bytes)))
        assertFalse(store.contains(id))
        assertTrue(root.walkTopDown().none { it.isFile })

        stage()
        assertFalse(store.commit(id, bytes.size, "00000000"))
        assertFalse(store.contains(id))
        assertTrue(root.walkTopDown().none { it.isFile })

        stage()
        assertTrue(store.commit(id, bytes.size, fnv1a(bytes)))
        assertTrue(store.contains(id))
        val clip = store.open(id)
        assertNotNull(clip)
        assertEquals(rate, clip!!.sampleRate)
        assertEquals(1, clip.channels)
        assertArrayEquals(ShortArray(2_000) { (it - 1_000).toShort() }, clip.pcm)
        assertTrue(store.delete(id))
        assertFalse(store.contains(id))
    }

    // ---- WAV importer ----------------------------------------------------

    @Test
    fun `SB2-AND-12 importer matches the reference parser`() {
        // SB-WAV-02: PCM16 round trip.
        for (channels in 1..2) for (sampleRate in listOf(44_100, 48_000)) {
            val samples = IntArray(sampleRate / 10 * channels) { (it % 2_001) - 1_000 }
            val data = pcm(*samples)
            val ok = parseOk(wav(1, channels, sampleRate, 16, data))
            assertArrayEquals(ShortArray(samples.size) { samples[it].toShort() }, ok.pcm)
            assertEquals(sampleRate, ok.sampleRate)
            assertEquals(channels, ok.channels)
            assertEquals(100, ok.durationMs)
            assertEquals(data.size, ok.byteLength)
            assertEquals(fnv1a(data), ok.checksum)
        }

        // SB-WAV-03: conversions. 400 frames at 8 kHz = the 50 ms minimum.
        assertPrefix(wav(1, 1, 8_000, 8, pad(bytes(0, 128, 255), 400, 128)), -32_768, 0, 32_512)
        assertPrefix(
            wav(1, 1, 8_000, 24, pad(le(3, -8_388_608, 0, 8_388_607, -1), 1_200, 0)),
            -32_768, 0, 32_767, -1
        )
        assertPrefix(
            wav(1, 1, 8_000, 32, pad(le(4, Int.MIN_VALUE, 0, Int.MAX_VALUE, -1), 1_600, 0)),
            -32_768, 0, 32_767, -1
        )
        val floats = floatArrayOf(
            Float.NaN, Float.POSITIVE_INFINITY, Float.NEGATIVE_INFINITY, 1.5f, -1.5f, -1f, 0f, 0.5f, -0.5f
        )
        val floatData = le(4, *IntArray(floats.size) { java.lang.Float.floatToRawIntBits(floats[it]) })
        assertPrefix(
            wav(3, 1, 8_000, 32, pad(floatData, 1_600, 0)),
            0, 0, 0, 32_767, -32_767, -32_767, 0, 16_384, -16_383
        )

        // SB-WAV-04: extensible PCM.
        val body = pcm(*IntArray(400) { 5 })
        val extension = le(2, 22, 16) + le(4, 4) + le(4, 1, 0x00100000, 0xAA000080.toInt(), 0x719B3800)
        assertPrefix(riff(chunk("fmt ", fmtBody(0xFFFE, 1, 8_000, 16) + extension), chunk("data", body)), 5, 5)

        // SB-WAV-05: unknown odd-sized chunk with padding.
        assertPrefix(
            riff(chunk("fmt ", fmtBody(1, 1, 8_000, 16)), chunk("LIST", bytes(1, 2, 3)), chunk("data", body)),
            5, 5
        )

        // SB-WAV-06: containers.
        for (magic in listOf("RF64", "ID3\u0004", "OggS")) {
            assertError("unsupported-format", ascii(magic) + ByteArray(40))
        }
        assertError("corrupt-file", ascii("RIFF") + ByteArray(7))

        // SB-WAV-07: encodings.
        for (tag in listOf(2, 6, 7, 85)) assertError("unsupported-encoding", wav(tag, 1, 8_000, 16, body))
        assertError("unsupported-encoding", wav(3, 1, 8_000, 64, ByteArray(3_200)))
        assertError("unsupported-encoding", wav(1, 1, 8_000, 12, body))

        // SB-WAV-08: layouts and rates.
        for (channels in listOf(0, 3, 6)) {
            assertError("unsupported-channel-layout", wav(1, channels, 8_000, 16, ByteArray(4_800)))
        }
        for (sampleRate in listOf(96_000, 7_999, 0)) {
            assertError("unsupported-sample-rate", wav(1, 1, sampleRate, 16, body))
        }

        // SB-WAV-09: duration bounds per kind.
        fun ofFrames(frames: Int) = wav(1, 1, 8_000, 16, ByteArray(frames * 2))
        assertError("duration-too-short", ofFrames(392), "se")
        parseOk(ofFrames(400), "se")
        parseOk(ofFrames(80_000), "se")
        assertError("duration-too-long", ofFrames(80_008), "se")
        assertError("duration-too-short", ofFrames(7_992), "bgm")
        parseOk(ofFrames(8_000), "bgm")
        parseOk(ofFrames(1_440_000), "bgm")
        assertError("duration-too-long", ofFrames(1_440_008), "bgm")

        // SB-WAV-10: size is checked before parsing.
        assertError("file-too-large", ByteArray(8 * 1024 * 1024 + 1), "se")

        // SB-WAV-11: hostile headers.
        val good = chunk("fmt ", fmtBody(1, 1, 8_000, 16))
        val truncated = parseOk(riff(good, ascii("data") + le(4, -1) + body))
        assertEquals(400, truncated.pcm.size)
        assertError("corrupt-file", riff(good, ascii("JUNK") + le(4, 1_000_000) + ByteArray(4)))
        assertError("corrupt-file", riff(chunk("data", body)))
        val badAlign = fmtBody(1, 1, 8_000, 16).also { it[12] = 3 }
        assertError("corrupt-file", riff(chunk("fmt ", badAlign), chunk("data", body)))
        val manyChunks = Array(65) { chunk("JUNK", ByteArray(0)) }
        assertError("corrupt-file", riff(good, *manyChunks, chunk("data", body)))
        assertError("empty-audio", riff(good, chunk("data", ByteArray(0))))
    }

    @Test
    fun `SB2-AND-13 importer bounds memory and never throws`() {
        val codes = setOf(
            "unsupported-format", "unsupported-encoding", "unsupported-channel-layout",
            "unsupported-sample-rate", "file-too-large", "duration-too-short", "duration-too-long",
            "corrupt-file", "empty-audio"
        )
        fun probe(input: ByteArray) {
            for (kind in listOf("bgm", "se")) {
                when (val result = SoundboardWavImporter.parse(input, kind)) {
                    // 8 bit is the widest expansion: two output bytes per input byte.
                    is SoundboardWavResult.Ok -> assertTrue(result.byteLength <= input.size * 2)
                    is SoundboardWavResult.Error -> assertTrue(result.code, result.code in codes)
                }
            }
        }

        val random = Lcg(99)
        repeat(1_000) { iteration ->
            val input = ByteArray(random.next(512)) { random.next(256).toByte() }
            if (iteration % 2 == 0 && input.size >= 12) {
                ascii("RIFF").copyInto(input, 0)
                ascii("WAVE").copyInto(input, 8)
            }
            probe(input)
        }
        val valid = wav(1, 1, 8_000, 16, ByteArray(800))
        repeat(500) {
            val broken = valid.copyOf()
            broken[random.next(broken.size)] = random.next(256).toByte()
            probe(broken)
        }
        // A declared size far beyond the input must not drive allocation.
        probe(riff(chunk("fmt ", fmtBody(1, 2, 48_000, 16)), ascii("data") + le(4, -1) + ByteArray(8)))
        probe(riff(ascii("fmt ") + le(4, Int.MAX_VALUE)))
    }

    // ---- Native module, config, diagnostics ------------------------------

    @Test
    fun `SB2-AND-15 prepare seeds the initial soundboard config`() {
        val session = SoundboardSession(rate)
        session.onPrepare(profileJson(muted = false))
        val config = session.mixer.config
        assertEquals(0L, config.panicEpoch)
        assertEquals(0.45f, config.bgmVolume, 1e-6f)
        assertFalse(config.bgmMuted)
        assertFalse(config.loop)
        assertEquals(100, config.fadeInMs)
        assertEquals(200, config.fadeOutMs)
        assertEquals(0.6f, config.seVolume, 1e-6f)
        assertFalse(config.seMuted)
        assertEquals(0.5f, config.padVolumes.getValue("pad-se-chime"), 1e-6f)
        assertFalse(config.duckBgm)

        for (json in listOf("{}", "not json", """{"soundboard":null}""")) {
            val fallback = SoundboardNativeConfig.fromProfileJson(json)
            assertEquals(0.3f, fallback.bgmVolume, 1e-6f)
            assertEquals(0.8f, fallback.seVolume, 1e-6f)
            assertEquals(800, fallback.fadeInMs)
            assertEquals(1_200, fallback.fadeOutMs)
            assertTrue(fallback.loop)
            assertTrue(fallback.duckBgm)
            assertFalse(fallback.bgmMuted)
            assertFalse(fallback.seMuted)
        }

        assertTrue(
            "a production caller must seed the session on prepare",
            mainSources().any { !it.readText().contains("class SoundboardSession") && it.readText().contains(".onPrepare(") }
        )
    }

    @Test
    fun `SB2-AND-16 updateQuality ignores the soundboard field`() {
        val session = SoundboardSession(rate)
        session.onPrepare(profileJson(muted = false))
        assertTrue(session.mixer.configure(quietConfig(revision = 1, bgmMuted = true, seMuted = true)))
        session.mixer.panicStop("privacy-shield")

        session.onUpdateQuality(profileJson(muted = false))

        assertTrue(session.mixer.config.bgmMuted)
        assertTrue(session.mixer.config.seMuted)
        assertEquals(1L, session.mixer.panicEpoch)
        assertEquals("bus-muted", session.mixer.playBgm("bgm-x", constantClip(16_384)))
        assertEquals("bus-muted", session.mixer.triggerPad("pad-se-chime", constantClip(16_384)))

        // The module's updateQuality must never reseed the soundboard.
        for (body in mainSources().flatMap { functionBodies(it.readText(), "fun updateQuality(") }) {
            assertFalse(body.contains(".onPrepare("))
            assertFalse(body.contains("fromProfileJson"))
        }
    }

    @Test
    fun `SB2-AND-17 diagnostics never contain clip labels or paths`() {
        val session = SoundboardSession(rate)
        session.onPrepare(profileJson(muted = false))
        assertNull(session.mixer.playBgm("sb-bgm-track1", constantClip(16_384)))
        assertNull(session.mixer.triggerPad("pad-user-one", constantClip(8_000)))
        session.mixer.render(480)

        val json = session.stateJson()
        val state = JSONObject(json)
        assertEquals("android-direct-mediacodec", state.getString("backend"))
        assertEquals("playing", state.getJSONObject("bgm").getString("transport"))
        assertEquals(1, state.getJSONObject("se").getInt("activeVoices"))
        for (secret in listOf("SECRET-PAD-LABEL", "SECRET-TRACK-LABEL", "private-folder", "content:", "file:", ".pcm", ".wav")) {
            assertFalse(secret, json.contains(secret))
            assertFalse(secret, session.mixer.config.toString().contains(secret))
        }
    }

    // ---- Helpers ---------------------------------------------------------

    private fun quietConfig(
        revision: Long = 1,
        panicEpoch: Long = 0,
        bgmVolume: Float = 0.5f,
        bgmMuted: Boolean = false,
        loop: Boolean = true,
        seVolume: Float = 0.8f,
        seMuted: Boolean = false,
        duckingEnabled: Boolean = false,
        duckBgm: Boolean = true
    ) = SoundboardNativeConfig(
        revision = revision,
        panicEpoch = panicEpoch,
        bgmVolume = bgmVolume,
        bgmMuted = bgmMuted,
        loop = loop,
        fadeInMs = 0,
        fadeOutMs = 0,
        seVolume = seVolume,
        seMuted = seMuted,
        duckingEnabled = duckingEnabled,
        duckBgm = duckBgm
    )

    private fun constantClip(value: Int) = SoundboardClip(ShortArray(48_000) { value.toShort() }, rate, 1)

    private fun playingMixer(): SoundboardVoiceMixer {
        val mixer = SoundboardVoiceMixer(rate, quietConfig())
        assertNull(mixer.playBgm("bgm-x", constantClip(16_384)))
        assertNull(mixer.triggerPad("pad-se-chime", constantClip(8_000)))
        val out = mixer.render(480)
        assertTrue(out.bgm.any { it != 0f })
        assertTrue(out.se.any { it != 0f })
        return mixer
    }

    private fun assertSilent(result: SoundboardRenderResult) {
        assertTrue(result.bgm.all { it == 0f })
        assertTrue(result.se.all { it == 0f })
    }

    private fun duckingProfile() = MicEffectsProfile(
        duckingEnabled = true,
        duckingThresholdDb = -32f,
        duckingAttenuationDb = 12f,
        duckingAttackMs = 20f,
        duckingHoldMs = 180f,
        duckingReleaseMs = 350f
    )

    private fun stereo(frames: Int, value: Int) = pcm(*IntArray(frames * 2) { value })

    private fun pcm(vararg samples: Int): ByteArray = le(2, *samples)

    private fun sampleAt(buffer: ByteArray, index: Int): Int =
        ((buffer[index * 2 + 1].toInt() shl 8) or (buffer[index * 2].toInt() and 0xff)).toShort().toInt()

    private fun le(width: Int, vararg values: Int): ByteArray =
        ByteArray(values.size * width) { (values[it / width] shr (8 * (it % width))).toByte() }

    private fun bytes(vararg values: Int) = ByteArray(values.size) { values[it].toByte() }

    private fun pad(data: ByteArray, size: Int, fill: Int) =
        data + ByteArray(maxOf(0, size - data.size)) { fill.toByte() }

    private fun ascii(text: String) = text.toByteArray(Charsets.US_ASCII)

    private fun chunk(name: String, body: ByteArray) =
        ascii(name) + le(4, body.size) + body + ByteArray(body.size % 2)

    private fun riff(vararg chunks: ByteArray): ByteArray {
        val output = ByteArrayOutputStream()
        output.write(ascii("RIFF"))
        output.write(le(4, 4 + chunks.sumOf { it.size }))
        output.write(ascii("WAVE"))
        chunks.forEach(output::write)
        return output.toByteArray()
    }

    private fun fmtBody(tag: Int, channels: Int, sampleRate: Int, bits: Int): ByteArray {
        val align = channels * (bits / 8)
        return le(2, tag, channels) + le(4, sampleRate, sampleRate * align) + le(2, align, bits)
    }

    private fun wav(tag: Int, channels: Int, sampleRate: Int, bits: Int, data: ByteArray) =
        riff(chunk("fmt ", fmtBody(tag, channels, sampleRate, bits)), chunk("data", data))

    private fun parseOk(input: ByteArray, kind: String = "se"): SoundboardWavResult.Ok {
        val result = SoundboardWavImporter.parse(input, kind)
        assertTrue(
            (result as? SoundboardWavResult.Error)?.code ?: "ok",
            result is SoundboardWavResult.Ok
        )
        return result as SoundboardWavResult.Ok
    }

    private fun assertError(code: String, input: ByteArray, kind: String = "se") {
        val result = SoundboardWavImporter.parse(input, kind)
        assertTrue("expected $code", result is SoundboardWavResult.Error)
        assertEquals(code, (result as SoundboardWavResult.Error).code)
    }

    private fun assertPrefix(input: ByteArray, vararg expected: Int) {
        val ok = parseOk(input)
        assertArrayEquals(
            ShortArray(expected.size) { expected[it].toShort() },
            ok.pcm.copyOfRange(0, expected.size)
        )
    }

    private fun fnv1a(data: ByteArray): String {
        var hash = 0x811c9dc5.toInt()
        for (byte in data) hash = (hash xor (byte.toInt() and 0xff)) * 0x01000193
        return Integer.toHexString(hash).padStart(8, '0')
    }

    private fun profileJson(muted: Boolean): String {
        fun userClip(id: String, label: String) = JSONObject()
            .put("id", id).put("label", label).put("durationMs", 2_000).put("sampleRate", 48_000)
            .put("channels", 1).put("byteLength", 192_000).put("checksum", "0123abcd")
            .put("sourcePath", "content://private-folder/$label.wav")
        val pads = JSONArray()
            .put(
                JSONObject().put("id", "pad-se-chime").put("label", "チャイム").put("volume", 0.5)
                    .put("source", JSONObject().put("kind", "builtin").put("presetId", "se-chime"))
            )
            .put(
                JSONObject().put("id", "pad-user-one").put("label", "SECRET-PAD-LABEL").put("volume", 1)
                    .put(
                        "source",
                        JSONObject().put("kind", "user").put("clip", userClip("sb-se-one", "SECRET-PAD-LABEL"))
                    )
            )
        val bgm = JSONObject()
            .put("volume", 0.45).put("muted", muted).put("loop", false)
            .put("fadeInMs", 100).put("fadeOutMs", 200).put("selectedTrackId", "sb-bgm-track1")
            .put("userTracks", JSONArray().put(userClip("sb-bgm-track1", "SECRET-TRACK-LABEL")))
        val se = JSONObject().put("volume", 0.6).put("muted", muted).put("pads", pads)
        return JSONObject()
            .put("soundboard", JSONObject().put("schemaVersion", 1).put("bgm", bgm).put("se", se).put("duckBgm", false))
            .put("micEffects", JSONObject().put("duckingEnabled", true))
            .toString()
    }

    private fun mainSources(): List<File> {
        val root = listOf("src/main/java", "app/src/main/java", "android/app/src/main/java")
            .map(::File)
            .first { it.isDirectory }
        return root.walkTopDown().filter { it.isFile && it.extension == "kt" }.toList()
    }

    private fun functionBodies(source: String, signature: String): List<String> {
        val bodies = mutableListOf<String>()
        var start = source.indexOf(signature)
        while (start >= 0) {
            var index = source.indexOf('{', start)
            var depth = 0
            while (index in source.indices) {
                if (source[index] == '{') depth += 1
                if (source[index] == '}') depth -= 1
                if (depth == 0) break
                index += 1
            }
            if (index in source.indices) bodies.add(source.substring(start, index + 1))
            start = source.indexOf(signature, start + signature.length)
        }
        return bodies
    }

    private class Lcg(private var seed: Long) {
        fun next(bound: Int): Int {
            seed = (seed * 1_103_515_245L + 12_345L) and 0x7fff_ffffL
            return ((seed shr 8) % bound).toInt()
        }

        fun sample(): Int = next(65_536) - 32_768
    }
}
