import Foundation

struct BroadcastSoundboardClip {
    let pcm: Data
    let sampleRate, channels: Int
    var frames: Int { (1...2).contains(channels) ? pcm.count / 2 / channels : 0 }

    init(pcm: Data, sampleRate: Int, channels: Int) {
        self.pcm = pcm
        self.sampleRate = sampleRate
        self.channels = channels
    }

    init(mappedPCMAt url: URL, sampleRate: Int, channels: Int) throws {
        self.init(pcm: try Data(contentsOf: url, options: .alwaysMapped), sampleRate: sampleRate, channels: channels)
    }
}

struct BroadcastSoundboardRender {
    var bgm, se: [Float]
}

private final class SoundboardVoice {
    let id: String
    let clip: BroadcastSoundboardClip
    var position = 0.0
    var release = 0
    init(_ id: String, _ clip: BroadcastSoundboardClip) { self.id = id; self.clip = clip }

    func add(_ output: inout [Float], _ index: Int, _ gain: Float, _ loop: Bool, _ rate: Double) -> Bool {
        let count = clip.frames
        let frame = Int(position)
        let fraction = Float(position - Double(frame))
        clip.pcm.withUnsafeBytes { (samples: UnsafeRawBufferPointer) in
            for channel in 0..<2 {
                func sample(_ i: Int) -> Float {
                    if i >= count && !loop { return 0 }
                    let offset = ((i == count ? 0 : i) * clip.channels + channel % clip.channels) * 2
                    return Float(samples.loadUnaligned(fromByteOffset: offset, as: Int16.self)) / 32768
                }
                let a = sample(frame)
                output[index + channel] += (a + (sample(frame + 1) - a) * fraction) * gain
            }
        }
        position += Double(clip.sampleRate) / rate
        if position >= Double(count) {
            if !loop { return false }
            position.formTruncatingRemainder(dividingBy: Double(count))
        }
        return true
    }
}

final class BroadcastSoundboardMixer {
    private let rate: Double
    private let declick: Int
    private(set) var configuration = BroadcastSoundboardConfiguration()
    private(set) var panicEpoch = 0
    private(set) var bgmTransport = "stopped"
    private(set) var lastStopReason: String?
    private(set) var stolenVoices = 0
    private var track: SoundboardVoice?
    private var voices = [SoundboardVoice](), tails = [SoundboardVoice]()
    private var fade = 0.0, bgmGain = 0.0, seGain = 0.0
    private var initialized = false, resuming = false, pausing = false
    var currentGain: Float = 1
    var bgmPositionFrames: Double { track?.position ?? 0 }
    var activeVoices: Int { voices.count }
    var hasAudio: Bool { track != nil || !voices.isEmpty || !tails.isEmpty }

    init(sampleRate: Double) {
        rate = sampleRate
        declick = max(1, Int((sampleRate * 0.005).rounded()))
    }

    func configure(_ next: BroadcastSoundboardConfiguration) -> Bool {
        guard next.panicEpoch >= panicEpoch,
              next.panicEpoch > configuration.panicEpoch || next.revision > configuration.revision else { return false }
        if !hasAudio { initialized = false }
        configuration = next
        panicEpoch = next.panicEpoch
        return true
    }

    func applyPreparedProfile(_ payload: [String: Any]?, restoringSeed: Bool = false) {
        clear(nil)
        initialized = false
        panicEpoch = 0
        let mic = payload?["micEffects"] as? [String: Any]
        configuration = .init(payload?["soundboard"] as? [String: Any] ?? [:], enabled: mic?["duckingEnabled"] as? Bool ?? false)
        if restoringSeed {
            panicEpoch = configuration.panicEpoch
        } else {
            configuration.revision = 0
            configuration.panicEpoch = 0
        }
    }

    func restore(_ payload: [String: Any]) {
        configuration = .init(payload, enabled: configuration.duckingEnabled)
        panicEpoch = configuration.panicEpoch
        pipelineRestarted()
    }

    var checkpoint: [String: Any] {
        var current = configuration
        if current.panicEpoch != panicEpoch { current.revision = 0 }
        current.panicEpoch = panicEpoch
        return current.payload
    }

    func applyQualityUpdate(_ payload: [String: Any]?) {
        if let mic = payload?["micEffects"] as? [String: Any], let enabled = mic["duckingEnabled"] as? Bool {
            configuration.duckingEnabled = enabled
        }
    }

    func playBgm(trackId: String, clip: BroadcastSoundboardClip) -> String? {
        guard !configuration.bgmMuted, configuration.bgmVolume > 0 else { return "bus-muted" }
        guard clip.frames > 0, clip.sampleRate > 0 else { return "invalid-clip" }
        if track?.id == trackId {
            resumeBgm()
            return nil
        }
        track = SoundboardVoice(trackId, clip)
        fade = 0
        resuming = false
        pausing = false
        bgmTransport = "playing"
        lastStopReason = nil
        return nil
    }
    func pauseBgm() {
        if track != nil && bgmTransport != "paused" {
            pausing = true
            bgmTransport = "stopping"
        }
    }
    func resumeBgm() {
        if track != nil && !configuration.bgmMuted && configuration.bgmVolume > 0 {
            resuming = pausing || bgmTransport == "paused"
            pausing = false
            bgmTransport = "playing"
        }
    }
    func stopBgm() {
        guard track != nil else { return }
        pausing = false
        if bgmTransport == "paused" {
            track = nil
            bgmTransport = "stopped"
            lastStopReason = "user"
        } else { bgmTransport = "stopping" }
    }

    private func release(_ voice: SoundboardVoice) {
        voice.release = declick
        if tails.count == 8 { tails.removeFirst() }
        tails.append(voice)
    }
    func stopAllSe() { voices.forEach(release); voices.removeAll() }
    func triggerPad(padId: String, clip: BroadcastSoundboardClip) -> String? {
        guard !configuration.seMuted, configuration.seVolume > 0 else { return "bus-muted" }
        guard clip.frames > 0, clip.sampleRate > 0 else { return "invalid-clip" }
        if let index = voices.firstIndex(where: { $0.id == padId }) {
            release(voices.remove(at: index))
        } else if voices.count == 8 {
            release(voices.removeFirst())
            stolenVoices += 1
        }
        voices.append(SoundboardVoice(padId, clip))
        return nil
    }
    private func clear(_ reason: String?) {
        track = nil
        fade = 0
        bgmTransport = "stopped"
        lastStopReason = reason
        voices.removeAll()
        tails.removeAll()
        bgmGain = 0
        seGain = 0
    }
    func panicStop(reason: String) {
        panicEpoch += 1
        initialized = true
        if reason == "privacy-shield" {
            configuration.bgmMuted = true
            configuration.seMuted = true
        }
        clear(reason)
    }
    func pipelineRestarted() {
        clear("pipeline-restart")
        initialized = false
    }

    func render(frames: Int, duckGains: [Float]?) -> BroadcastSoundboardRender {
        let zero = [Float](repeating: 0, count: frames * 2)
        var result = BroadcastSoundboardRender(bgm: zero, se: zero)
        let c = configuration
        let bgmTarget = c.bgmMuted ? 0 : Double(c.bgmVolume)
        let seTarget = c.seMuted ? 0 : Double(c.seVolume)
        if !initialized { bgmGain = bgmTarget; seGain = seTarget; initialized = true }
        let slope = 1 / Double(declick)
        let up = resuming ? slope : 1 / max(Double(declick), (Double(c.fadeInMs) * rate / 1000).rounded())
        let down = pausing ? slope : 1 / max(Double(declick), (Double(c.fadeOutMs) * rate / 1000).rounded())
        for frame in 0..<frames {
            bgmGain += min(slope, max(-slope, bgmTarget - bgmGain))
            seGain += min(slope, max(-slope, seTarget - seGain))
            if let voice = track, bgmTransport != "paused" {
                fade = bgmTransport == "playing" ? min(1, fade + up) : max(0, fade - down)
                let duck = c.duckingEnabled && c.duckBgm && frame < (duckGains?.count ?? 0) ? duckGains?[frame] ?? 1 : 1
                let alive = voice.add(&result.bgm, frame * 2, Float(fade * bgmGain) * duck, c.loop, rate)
                if !alive || (fade <= 1e-12 && bgmTransport == "stopping") {
                    if alive && pausing { bgmTransport = "paused" }
                    else {
                        track = nil
                        bgmTransport = "stopped"
                        lastStopReason = alive ? "user" : "ended"
                    }
                    fade = 0
                }
            }
            func mix(_ voice: SoundboardVoice) -> Bool {
                let releasing = voice.release > 0
                if releasing { voice.release -= 1 }
                let gain = Float(seGain) * (c.padVolumes[voice.id] ?? 1) * (releasing ? Float(voice.release) / Float(declick) : 1)
                return !voice.add(&result.se, frame * 2, gain, false, rate) || (releasing && voice.release == 0)
            }
            if !voices.isEmpty { voices.removeAll(where: mix) }
            if !tails.isEmpty { tails.removeAll(where: mix) }
        }
        return result
    }

    static func addBuses(to mix: inout [Float], bgm: [Float]?, se: [Float]?) {
        for case let bus? in [bgm, se] {
            for i in 0..<min(mix.count, bus.count) where bus[i] != 0 { mix[i] += bus[i] }
        }
    }

    func diagnosticsSnapshot() -> [String: Any] {
        let bgm: [String: Any] = ["transport": bgmTransport, "trackId": track?.id as Any,
            "positionMs": track.map { Int($0.position * 1000 / Double($0.clip.sampleRate)) } ?? 0,
            "durationMs": track.map { $0.clip.frames * 1000 / $0.clip.sampleRate } ?? 0,
            "lastStopReason": lastStopReason as Any]
        return ["backend": "ios-replaykit-mixer", "panicEpoch": panicEpoch, "bgm": bgm,
                "configRevision": configuration.panicEpoch == panicEpoch ? configuration.revision : 0,
                "capability": ["supported": true, "sidechain": "native-sidechain", "userImport": true, "auditionWhenIdle": false],
                "se": ["activeVoices": activeVoices, "activePadIds": voices.map(\.id), "stolenVoices": stolenVoices],
                "ducking": ["enabled": configuration.duckingEnabled, "duckBgm": configuration.duckBgm,
                            "currentGain": currentGain, "active": currentGain < 1, "sidechainStatus": "ok"],
                "clips": [:], "lastError": NSNull()]
    }

    func apply(_ json: String, store: LiveCasterSoundboardClipStore?) -> String? {
        guard let entry = BroadcastSoundboardCommandChannel.object(Data(json.utf8)) else { return "engine-failed" }
        switch entry["type"] as? String {
        case "configure":
            return configure(.init(entry, enabled: configuration.duckingEnabled)) ? nil : "stale-config"
        case "panic-stop":
            guard let reason = entry["reason"] as? String, ["user","stream-stop","privacy-shield"].contains(reason) else { return "engine-failed" }
            panicStop(reason: reason)
        case "pause-bgm": pauseBgm()
        case "resume-bgm": resumeBgm()
        case "stop-bgm": stopBgm()
        case "stop-all-se": stopAllSe()
        case "play-bgm", "trigger-pad":
            let bgm = entry["type"] as? String == "play-bgm"
            guard let id = entry[bgm ? "trackId" : "padId"] as? String else { return "invalid-clip" }
            let key: String
            if bgm && id.hasPrefix("bgm-") { key = "sb-builtin-" + id }
            else if bgm && id.hasPrefix("sb-bgm-") { key = id }
            else if !bgm && id.hasPrefix("pad-se-") { key = "sb-builtin-" + id.dropFirst(4) }
            else if !bgm && id.hasPrefix("pad-user-") { key = "sb-se-" + id.dropFirst(9) }
            else { return "invalid-clip" }
            guard let store, let url = store.fileURL(clipId: key), let meta = store.metadata(key),
                  let rate = meta["sampleRate"] as? Int, let channels = meta["channels"] as? Int,
                  let clip = try? BroadcastSoundboardClip(mappedPCMAt: url, sampleRate: rate, channels: channels)
            else { return "clip-missing" }
            return bgm ? playBgm(trackId: id, clip: clip) : triggerPad(padId: id, clip: clip)
        default: return "engine-failed"
        }
        return nil
    }
}
