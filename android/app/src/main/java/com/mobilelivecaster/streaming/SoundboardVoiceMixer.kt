package com.mobilelivecaster.streaming

import kotlin.math.roundToInt
import org.json.JSONObject

internal data class SoundboardClip(val pcm: ShortArray, val sampleRate: Int, val channels: Int) {
    val frames = if (channels in 1..2) pcm.size / channels else 0
}

internal data class SoundboardNativeConfig(
    val revision: Long = 0, val panicEpoch: Long = 0,
    val bgmVolume: Float = 0.3f, val bgmMuted: Boolean = false, val loop: Boolean = true,
    val fadeInMs: Int = 800, val fadeOutMs: Int = 1200,
    val seVolume: Float = 0.8f, val seMuted: Boolean = false, val padVolumes: Map<String, Float> = emptyMap(),
    val duckingEnabled: Boolean = false, val duckBgm: Boolean = true
) {
    companion object {
        private val padId = Regex("pad-(se|user)-[a-z0-9-]{1,48}")
        fun fromProfileJson(profileJson: String): SoundboardNativeConfig = runCatching {
            val root = JSONObject(profileJson)
            parse(root.optJSONObject("soundboard") ?: JSONObject(),
                root.optJSONObject("micEffects")?.optBoolean("duckingEnabled") == true).copy(revision = 0, panicEpoch = 0)
        }.getOrDefault(SoundboardNativeConfig())

        fun parse(board: JSONObject, enabled: Boolean): SoundboardNativeConfig {
            val bgm = board.optJSONObject("bgm") ?: JSONObject()
            val se = board.optJSONObject("se") ?: JSONObject()
            fun volume(obj: JSONObject, key: String, fallback: Float) =
                (obj.opt(key) as? Number)?.toFloat()?.takeIf { it.isFinite() }?.coerceIn(0f, 1f) ?: fallback
            val levels = mutableMapOf<String, Float>()
            se.optJSONArray("pads")?.let { pads ->
                repeat(pads.length()) { i ->
                    val pad = pads.optJSONObject(i) ?: return@repeat
                    val id = pad.optString("id")
                    if (padId.matches(id)) levels[id] = volume(pad, "volume", 1f)
                }
            }
            se.optJSONObject("padVolumes")?.let { values ->
                for (id in values.keys()) if (padId.matches(id)) levels[id] = volume(values, id, 1f)
            }
            return SoundboardNativeConfig(
                board.optLong("revision"), board.optLong("panicEpoch"),
                volume(bgm, "volume", 0.3f), bgm.optBoolean("muted"), bgm.optBoolean("loop", true),
                bgm.optInt("fadeInMs", 800).coerceIn(0, 5000), bgm.optInt("fadeOutMs", 1200).coerceIn(0, 5000),
                volume(se, "volume", 0.8f), se.optBoolean("muted"), levels, enabled,
                (board.optJSONObject("ducking") ?: board).optBoolean("duckBgm", true)
            )
        }
    }
}

internal class SoundboardRenderResult(val bgm: FloatArray, val se: FloatArray)

internal class SoundboardVoiceMixer(private var sampleRate: Int, initialConfig: SoundboardNativeConfig = SoundboardNativeConfig()) {
    private class Voice(val id: String, val clip: SoundboardClip) {
        var position = 0.0
        var release = 0
        fun add(output: FloatArray, index: Int, gain: Float, loop: Boolean, rate: Int): Boolean {
            val frame = position.toInt()
            val fraction = (position - frame).toFloat()
            val next = if (frame + 1 < clip.frames) frame + 1 else if (loop) 0 else -1
            for (channel in 0..1) {
                val offset = channel % clip.channels
                val a = clip.pcm[frame * clip.channels + offset].toFloat()
                val b = if (next < 0) 0f else clip.pcm[next * clip.channels + offset].toFloat()
                output[index + channel] += (a + (b - a) * fraction) * gain / 32768f
            }
            position += clip.sampleRate.toDouble() / rate
            if (position >= clip.frames) {
                if (!loop) return false
                position %= clip.frames
            }
            return true
        }
    }

    @Volatile var config = initialConfig
        private set
    @Volatile var panicEpoch = config.panicEpoch
        private set
    var bgmTransport = "stopped"
        private set
    var lastStopReason: String? = null
        private set
    var stolenVoices = 0
        private set
    private val voices = ArrayList<Voice>(8)
    private val tails = ArrayList<Voice>(8)
    private var track: Voice? = null
    private var fade = 0.0
    private var resuming = false
    private var pausing = false
    private var initialized = false
    private var bgmGain = 0.0
    private var seGain = 0.0
    private val declick get() = maxOf(1, (sampleRate * 0.005).roundToInt())
    val bgmPositionFrames get() = track?.position ?: 0.0
    val activeVoices get() = voices.size
    @Volatile var duckGain = 1f

    @Synchronized fun configure(next: SoundboardNativeConfig): Boolean {
        if (next.panicEpoch < panicEpoch || next.panicEpoch == config.panicEpoch && next.revision <= config.revision) return false
        if (!hasAudio()) initialized = false
        config = next
        panicEpoch = next.panicEpoch
        return true
    }
    @Synchronized fun setDucking(enabled: Boolean) {
        if (enabled != config.duckingEnabled) config = config.copy(duckingEnabled = enabled)
    }
    @Synchronized fun playBgm(trackId: String, clip: SoundboardClip): String? {
        if (config.bgmMuted || config.bgmVolume <= 0) return "bus-muted"
        if (clip.frames == 0 || clip.sampleRate <= 0) return "invalid-clip"
        if (track?.id == trackId) {
            resumeBgm()
            return null
        } else {
            track = Voice(trackId, clip)
            fade = 0.0
        }
        resuming = false
        pausing = false
        bgmTransport = "playing"
        lastStopReason = null
        return null
    }
    @Synchronized fun pauseBgm() {
        if (track != null && bgmTransport != "paused") {
            pausing = true
            bgmTransport = "stopping"
        }
    }
    @Synchronized fun resumeBgm() {
        if (track != null && !config.bgmMuted && config.bgmVolume > 0) {
            resuming = pausing || bgmTransport == "paused"
            pausing = false
            bgmTransport = "playing"
        }
    }
    @Synchronized fun stopBgm() {
        if (track == null) return
        pausing = false
        if (bgmTransport == "paused") {
            track = null
            bgmTransport = "stopped"
            lastStopReason = "user"
        } else bgmTransport = "stopping"
    }
    private fun release(voice: Voice) {
        voice.release = declick
        if (tails.size == 8) tails.removeAt(0)
        tails.add(voice)
    }
    @Synchronized fun stopAllSe() { voices.forEach(::release); voices.clear() }
    @Synchronized fun triggerPad(padId: String, clip: SoundboardClip): String? {
        if (config.seMuted || config.seVolume <= 0) return "bus-muted"
        if (clip.frames == 0 || clip.sampleRate <= 0) return "invalid-clip"
        val index = voices.indexOfFirst { it.id == padId }
        if (index >= 0) release(voices.removeAt(index))
        else if (voices.size == 8) {
            release(voices.removeAt(0))
            stolenVoices++
        }
        voices.add(Voice(padId, clip))
        return null
    }

    @Volatile var generation = 0L
        private set
    private fun clear(reason: String) {
        generation++
        voices.clear()
        tails.clear()
        track = null
        fade = 0.0
        bgmGain = 0.0
        seGain = 0.0
        bgmTransport = "stopped"
        lastStopReason = reason
    }
    @Synchronized fun panicStop(reason: String) {
        panicEpoch++
        initialized = true
        if (reason == "privacy-shield") config = config.copy(bgmMuted = true, seMuted = true)
        clear(reason)
    }
    @Synchronized fun onPipelineRestart(rate: Int = sampleRate) {
        sampleRate = rate
        clear("pipeline-restart")
        initialized = false
    }

    private fun renderPads(list: ArrayList<Voice>, output: FloatArray, index: Int) {
        for (i in list.lastIndex downTo 0) {
            val voice = list[i]
            val releasing = voice.release > 0
            val gain = (config.padVolumes[voice.id] ?: 1f) * seGain.toFloat() *
                (if (releasing) --voice.release / declick.toFloat() else 1f)
            if (!voice.add(output, index, gain, false, sampleRate) || releasing && voice.release == 0) list.removeAt(i)
        }
    }
    @Synchronized fun hasAudio() = track != null || voices.isNotEmpty() || tails.isNotEmpty()

    @Synchronized fun render(frames: Int, duckGains: FloatArray? = null): SoundboardRenderResult {
        val out = SoundboardRenderResult(FloatArray(frames * 2), FloatArray(frames * 2))
        val c = config
        val targetBgm = if (c.bgmMuted) 0.0 else c.bgmVolume.toDouble()
        val targetSe = if (c.seMuted) 0.0 else c.seVolume.toDouble()
        if (!initialized) {
            initialized = true
            bgmGain = targetBgm
            seGain = targetSe
        }
        val slope = 1.0 / declick
        val up = if (resuming) slope else 1.0 / maxOf(declick, (c.fadeInMs * sampleRate / 1000.0).roundToInt())
        val down = if (pausing) slope else 1.0 / maxOf(declick, (c.fadeOutMs * sampleRate / 1000.0).roundToInt())
        repeat(frames) { frame ->
            bgmGain += (targetBgm - bgmGain).coerceIn(-slope, slope)
            seGain += (targetSe - seGain).coerceIn(-slope, slope)
            val voice = track
            if (voice != null && bgmTransport != "paused") {
                fade = if (bgmTransport == "playing") minOf(1.0, fade + up) else maxOf(0.0, fade - down)
                val duck = if (c.duckingEnabled && c.duckBgm) duckGains?.getOrNull(frame) ?: 1f else 1f
                val alive = voice.add(out.bgm, frame * 2, (fade * bgmGain).toFloat() * duck, c.loop, sampleRate)
                if (!alive || fade <= 1e-12 && bgmTransport == "stopping") {
                    if (alive && pausing) bgmTransport = "paused"
                    else {
                        bgmTransport = "stopped"
                        lastStopReason = if (alive) "user" else "ended"
                        track = null
                    }
                    fade = 0.0
                }
            }
            renderPads(voices, out.se, frame * 2)
            renderPads(tails, out.se, frame * 2)
        }
        return out
    }

    @Synchronized fun state(): Map<String, Any?> = mapOf(
        "backend" to "android-direct-mediacodec", "panicEpoch" to panicEpoch.toDouble(),
        "configRevision" to if (config.panicEpoch == panicEpoch) config.revision.toDouble() else 0.0,
        "capability" to mapOf("supported" to true, "userImport" to true, "auditionWhenIdle" to false,
            "sidechain" to "native-sidechain"),
        "bgm" to mapOf("transport" to bgmTransport, "trackId" to track?.id, "lastStopReason" to lastStopReason,
            "positionMs" to (track?.let { (it.position * 1000 / it.clip.sampleRate).toInt() } ?: 0),
            "durationMs" to (track?.let { (it.clip.frames * 1000L / it.clip.sampleRate).toInt() } ?: 0)),
        "se" to mapOf("activeVoices" to activeVoices, "activePadIds" to voices.map { it.id }, "stolenVoices" to stolenVoices),
        "ducking" to mapOf("enabled" to config.duckingEnabled, "duckBgm" to config.duckBgm,
            "active" to (duckGain < 1), "currentGain" to duckGain.toDouble(), "sidechainStatus" to "ok"),
        "clips" to emptyMap<String, String>(), "lastError" to null
    )
}

internal class SoundboardSession(private val sampleRate: Int) {
    @Volatile var mixer = SoundboardVoiceMixer(sampleRate)
        private set
    fun onPrepare(profileJson: String) {
        mixer = SoundboardVoiceMixer(sampleRate, SoundboardNativeConfig.fromProfileJson(profileJson))
    }
    fun onUpdateQuality(profileJson: String) {
        val mic = runCatching { JSONObject(profileJson).optJSONObject("micEffects") }.getOrNull() ?: return
        mixer.setDucking(mic.optBoolean("duckingEnabled"))
    }
    fun stateJson() = JSONObject(mixer.state()).toString()
}
