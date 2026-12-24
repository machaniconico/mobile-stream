/**
 * R3 S7 independent acceptance tests: Phase 2 iOS (SPEC 7.2, SB2-IOS-01..21).
 *
 * The four Swift sources below must compile together with the macOS SDK, so they
 * import only Foundation (no UIKit / ReplayKit) and share no duplicate top-level
 * names. The existing BroadcastMicEffectsConfiguration and BroadcastAudioDucker
 * are extracted verbatim from SampleHandler.swift and compiled alongside them.
 *
 * ios/MobileLiveCasterBroadcastUpload/BroadcastSoundboardMixer.swift
 *   struct BroadcastSoundboardClip {
 *     init(pcm: Data, sampleRate: Int, channels: Int)                       // PCM16 LE
 *     init(mappedPCMAt url: URL, sampleRate: Int, channels: Int) throws     // .alwaysMapped
 *   }
 *   struct BroadcastSoundboardConfiguration: Equatable {
 *     init()                                                                // SPEC 2.2 defaults
 *     var revision: Int; var panicEpoch: Int
 *     var bgmVolume: Float; var bgmMuted: Bool; var loop: Bool
 *     var fadeInMs: Int; var fadeOutMs: Int
 *     var seVolume: Float; var seMuted: Bool; var padVolumes: [String: Float]
 *     var duckingEnabled: Bool; var duckBgm: Bool
 *   }
 *   struct BroadcastSoundboardRender { var bgm: [Float]; var se: [Float] }   // stereo, +-1.0
 *   final class BroadcastSoundboardMixer {
 *     init(sampleRate: Double)
 *     var configuration: BroadcastSoundboardConfiguration { get }
 *     var panicEpoch: Int { get }
 *     func configure(_ next: BroadcastSoundboardConfiguration) -> Bool      // false when stale / old
 *     func applyPreparedProfile(_ payload: [String: Any]?)                  // panicEpoch 0
 *     func applyQualityUpdate(_ payload: [String: Any]?)                    // ignores `soundboard`
 *     func playBgm(trackId: String, clip: BroadcastSoundboardClip) -> String?   // nil = accepted
 *     func pauseBgm(); func resumeBgm(); func stopBgm(); func stopAllSe()
 *     func triggerPad(padId: String, clip: BroadcastSoundboardClip) -> String?
 *     func panicStop(reason: String)                                        // panicEpoch += 1
 *     func pipelineRestarted()
 *     func render(frames: Int, duckGains: [Float]?) -> BroadcastSoundboardRender
 *     var bgmTransport: String; var lastStopReason: String?; var bgmPositionFrames: Double
 *     var activeVoices: Int; var stolenVoices: Int
 *     func diagnosticsSnapshot() -> [String: Any]                           // JSON object
 *     static func addBuses(to mix: inout [Float], bgm: [Float]?, se: [Float]?)  // pre-limiter sum
 *   }
 *
 * SampleHandler.swift wiring asserted by source: it calls
 * `BroadcastSoundboardMixer.addBuses(` for the final mix and `applyPreparedProfile(`
 * exactly once (never from the quality update path).
 *
 * ios/MobileLiveCasterBroadcastUpload/BroadcastSoundboardCommandChannel.swift
 *   struct BroadcastSoundboardCommandEntry {
 *     init(sequence: Int, handoffId: String, commandJSON: String); let sequence: Int }
 *   struct BroadcastSoundboardCommandConsumer {
 *     init(handoffId: String)
 *     var lastAppliedSequence: Int { get }
 *     mutating func consume(_ entries: [BroadcastSoundboardCommandEntry],
 *                           apply: (BroadcastSoundboardCommandEntry) -> Void)
 *   }
 *   enum BroadcastSoundboardCommandAcknowledgement {
 *     static func wait(sequence: Int, timeout: TimeInterval, pollInterval: TimeInterval,
 *                      readAppliedSequence: () -> Int) -> String?          // nil or "timeout"
 *   }
 *
 * ios/MobileLiveCaster/LiveCasterSoundboardClipStore.swift
 *   final class LiveCasterSoundboardClipStore {
 *     init(rootDirectory: URL)
 *     func begin(clipId: String, sampleRate: Int, channels: Int) -> Bool
 *     func append(clipId: String, data: Data) -> Bool
 *     func commit(clipId: String, byteLength: Int, checksum: String) -> Bool
 *     func contains(clipId: String) -> Bool
 *     func delete(clipId: String) -> Bool
 *     func fileURL(clipId: String) -> URL?                                   // raw PCM16; nil if unsafe
 *   }
 *
 * ios/MobileLiveCaster/LiveCasterSoundboardWavImporter.swift
 *   struct LiveCasterSoundboardWavClip {
 *     let pcm: [Int16]; let sampleRate: Int; let channels: Int
 *     let durationMs: Int; let byteLength: Int; let checksum: String
 *   }
 *   enum LiveCasterSoundboardWavResult { case success(LiveCasterSoundboardWavClip); case failure(String) }
 *   enum LiveCasterSoundboardWavImporter {
 *     static func parse(_ data: Data, kind: String) -> LiveCasterSoundboardWavResult   // "bgm" | "se"
 *   }
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const sdkResult =
  process.platform === "darwin"
    ? spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], { encoding: "utf8" })
    : { status: 1, stdout: "" };
const swiftSdk = sdkResult.status === 0 ? sdkResult.stdout.trim() : "";

const workspace = resolve(import.meta.dirname, "..");
const extension = "ios/MobileLiveCasterBroadcastUpload";
const host = "ios/MobileLiveCaster";
const productionSources = [
  `${extension}/BroadcastSoundboardMixer.swift`,
  `${extension}/BroadcastSoundboardCommandChannel.swift`,
  `${host}/LiveCasterSoundboardClipStore.swift`,
  `${host}/LiveCasterSoundboardWavImporter.swift`,
];
const read = (path) => readFileSync(join(workspace, path), "utf8");

const typeBlock = (source, signature) => {
  const start = source.indexOf(signature);
  if (start < 0) throw new Error(`Missing declaration: ${signature}`);
  let depth = 0;
  for (let index = source.indexOf("{", start); index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}") depth -= 1;
    if (depth === 0) return source.slice(start, index + 1);
  }
  throw new Error(`Unterminated declaration: ${signature}`);
};

const harness = String.raw`import Foundation

func require(_ condition: @autoclosure () -> Bool, _ message: String, line: UInt = #line) {
    if !condition() {
        fputs("FAILED (line \(line)): \(message)\n", stderr)
        exit(1)
    }
}

func near(_ actual: Float, _ expected: Float, _ tolerance: Float, _ message: String, line: UInt = #line) {
    require(abs(actual - expected) <= tolerance, "\(message): \(actual) != \(expected)", line: line)
}

let lsb: Float = 1 / 32_768

func le(_ width: Int, _ values: [Int]) -> Data {
    var data = Data()
    for value in values {
        for byte in 0..<width { data.append(UInt8(truncatingIfNeeded: value >> (8 * byte))) }
    }
    return data
}

func pcmData(_ samples: [Int16]) -> Data { le(2, samples.map { Int($0) }) }

func clip(_ samples: [Int16], rate: Int = 48_000) -> BroadcastSoundboardClip {
    BroadcastSoundboardClip(pcm: pcmData(samples), sampleRate: rate, channels: 1)
}

func constantClip(_ value: Int16) -> BroadcastSoundboardClip {
    clip([Int16](repeating: value, count: 48_000))
}

func quiet(
    revision: Int = 1, panicEpoch: Int = 0, bgmVolume: Float = 0.5, bgmMuted: Bool = false,
    loop: Bool = true, seVolume: Float = 0.8, seMuted: Bool = false,
    duckingEnabled: Bool = false, duckBgm: Bool = true
) -> BroadcastSoundboardConfiguration {
    var value = BroadcastSoundboardConfiguration()
    value.revision = revision
    value.panicEpoch = panicEpoch
    value.bgmVolume = bgmVolume
    value.bgmMuted = bgmMuted
    value.loop = loop
    value.fadeInMs = 0
    value.fadeOutMs = 0
    value.seVolume = seVolume
    value.seMuted = seMuted
    value.duckingEnabled = duckingEnabled
    value.duckBgm = duckBgm
    return value
}

func mixer(_ configuration: BroadcastSoundboardConfiguration) -> BroadcastSoundboardMixer {
    let value = BroadcastSoundboardMixer(sampleRate: 48_000)
    require(value.configure(configuration), "the first configuration must be accepted")
    return value
}

func requireSilent(_ render: BroadcastSoundboardRender) {
    require(render.bgm.allSatisfy { $0 == 0 }, "BGM bus must be silent")
    require(render.se.allSatisfy { $0 == 0 }, "SE bus must be silent")
}

func duckingConfiguration() -> BroadcastMicEffectsConfiguration {
    BroadcastMicEffectsConfiguration(payload: [
        "duckingEnabled": true, "duckingThresholdDb": -32, "duckingAttenuationDb": 12,
        "duckingAttackMs": 20, "duckingHoldMs": 180, "duckingReleaseMs": 350,
    ])
}

func duckGains(_ ducker: inout BroadcastAudioDucker, frames: Int, mic: Float) -> [Float] {
    (0..<frames).map { _ in
        ducker.processFrame(
            microphoneSamples: [mic, mic], frameOffset: 0, channelCount: 2,
            microphoneGain: 1, sampleRate: 48_000)
    }
}

func fnv1a(_ data: Data) -> String {
    var hash: UInt32 = 0x811c9dc5
    for byte in data { hash = (hash ^ UInt32(byte)) &* 0x01000193 }
    return String(format: "%08x", hash)
}

// WAV fixtures.
func ascii(_ text: String) -> Data { Data(text.utf8) }
func chunk(_ name: String, _ body: Data) -> Data {
    ascii(name) + le(4, [body.count]) + body + Data(count: body.count % 2)
}
func riff(_ chunks: [Data]) -> Data {
    let body = chunks.reduce(Data(), +)
    return ascii("RIFF") + le(4, [body.count + 4]) + ascii("WAVE") + body
}
func fmtBody(_ tag: Int, _ channels: Int, _ rate: Int, _ bits: Int) -> Data {
    let align = channels * (bits / 8)
    return le(2, [tag, channels]) + le(4, [rate, rate * align]) + le(2, [align, bits])
}
func wav(_ tag: Int, _ channels: Int, _ rate: Int, _ bits: Int, _ data: Data) -> Data {
    riff([chunk("fmt ", fmtBody(tag, channels, rate, bits)), chunk("data", data)])
}
func pad(_ data: Data, _ size: Int, _ fill: UInt8 = 0) -> Data {
    data + Data(repeating: fill, count: max(0, size - data.count))
}

func parsed(_ data: Data, _ kind: String = "se", line: UInt = #line) -> LiveCasterSoundboardWavClip {
    switch LiveCasterSoundboardWavImporter.parse(data, kind: kind) {
    case .success(let value): return value
    case .failure(let code):
        require(false, "expected success, got \(code)", line: line)
        fatalError()
    }
}

func rejected(_ code: String, _ data: Data, _ kind: String = "se", line: UInt = #line) {
    switch LiveCasterSoundboardWavImporter.parse(data, kind: kind) {
    case .success: require(false, "expected \(code), got success", line: line)
    case .failure(let actual): require(actual == code, "expected \(code), got \(actual)", line: line)
    }
}

func prefix(_ data: Data, _ expected: [Int16], line: UInt = #line) {
    let value = parsed(data, line: line)
    require(Array(value.pcm.prefix(expected.count)) == expected,
            "converted samples \(value.pcm.prefix(expected.count)) != \(expected)", line: line)
}

func profilePayload(muted: Bool) -> [String: Any] {
    func userClip(_ id: String, _ label: String) -> [String: Any] {
        ["id": id, "label": label, "durationMs": 2000, "sampleRate": 48000, "channels": 1,
         "byteLength": 192000, "checksum": "0123abcd", "sourcePath": "file:///private-folder/\(label).wav"]
    }
    let pads: [[String: Any]] = [
        ["id": "pad-se-chime", "label": "chime", "volume": 0.5,
         "source": ["kind": "builtin", "presetId": "se-chime"]],
        ["id": "pad-user-one", "label": "SECRET-PAD-LABEL", "volume": 1,
         "source": ["kind": "user", "clip": userClip("sb-se-one", "SECRET-PAD-LABEL")]],
    ]
    let bgm: [String: Any] = [
        "volume": 0.45, "muted": muted, "loop": false, "fadeInMs": 100, "fadeOutMs": 200,
        "selectedTrackId": "sb-bgm-track1", "userTracks": [userClip("sb-bgm-track1", "SECRET-TRACK-LABEL")],
    ]
    let object: [String: Any] = [
        "soundboard": ["schemaVersion": 1, "bgm": bgm, "duckBgm": false,
                       "se": ["volume": 0.6, "muted": muted, "pads": pads]],
        "micEffects": ["duckingEnabled": true],
    ]
    // Round-trip through JSON so value types match the App Group payload.
    let data = try! JSONSerialization.data(withJSONObject: object)
    return try! JSONSerialization.jsonObject(with: data) as! [String: Any]
}

struct Lcg {
    var seed: Int
    mutating func next(_ bound: Int) -> Int {
        seed = (seed &* 1_103_515_245 &+ 12_345) & 0x7fff_ffff
        return (seed >> 8) % bound
    }
}

func temporaryDirectory() -> URL {
    let url = FileManager.default.temporaryDirectory.appendingPathComponent("sb2-" + UUID().uuidString)
    try! FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    return url
}

func files(under root: URL) -> [String] {
    (FileManager.default.enumerator(atPath: root.path)?.allObjects as? [String] ?? []).filter {
        var isDirectory: ObjCBool = false
        _ = FileManager.default.fileExists(atPath: root.appendingPathComponent($0).path, isDirectory: &isDirectory)
        return !isDirectory.boolValue
    }
}

var cases: [String: () -> Void] = [:]

cases["SB2-IOS-01"] = {
    let original: [Float] = [0.1, -0.2, 0.95, -1.2, 0, 0.333]
    let zeros = [Float](repeating: 0, count: original.count)
    for (bgm, se) in [(nil, nil), (zeros, zeros), (zeros, nil), (nil, zeros)] as [([Float]?, [Float]?)] {
        var mix = original
        BroadcastSoundboardMixer.addBuses(to: &mix, bgm: bgm, se: se)
        require(mix.map { $0.bitPattern } == original.map { $0.bitPattern }, "silent buses must not change the mix")
    }
    var mix: [Float] = [0.5, -0.5]
    BroadcastSoundboardMixer.addBuses(to: &mix, bgm: [0.25, 0.25], se: [0.125, -0.125])
    require(mix == [0.875, -0.375], "buses are summed before the limiter")
}

cases["SB2-IOS-02"] = {
    let threshold = Float(pow(10, Double(Float(-32)) / 20))
    let ducked = Float(pow(10, Double(Float(-12)) / 20))
    let attack = Float(exp(-1 / (Double(Float(20)) * 48_000 / 1_000)))
    let release = Float(exp(-1 / (Double(Float(350)) * 48_000 / 1_000)))
    var expected: Float = 1
    var hold = 0
    var ducker = BroadcastAudioDucker(configuration: duckingConfiguration())
    for (frames, mic) in [(960, Float(0.5)), (9_000, Float(0)), (20_000, Float(0)), (100, Float(0.5))] {
        for actual in duckGains(&ducker, frames: frames, mic: mic) {
            let exceeded = mic > threshold
            if exceeded { hold = 8_640 }
            let duck = exceeded || hold > 0
            if !exceeded && hold > 0 { hold -= 1 }
            let target: Float = duck ? ducked : 1
            expected = min(1, max(ducked, target + (expected - target) * (target < expected ? attack : release)))
            if abs(expected - target) <= 0.000_01 { expected = target }
            near(actual, expected, 0.000_001, "app audio gain changed")
        }
    }
}

cases["SB2-IOS-03"] = {
    let m1 = mixer(quiet(bgmVolume: 0.5))
    require(m1.playBgm(trackId: "bgm-m1", clip: constantClip(16_384)) == nil, "M1 play")
    let m1Out = m1.render(frames: 480, duckGains: nil)
    for frame in 0..<480 {
        let expected = 0.25 * min(1, Float(frame + 1) / 240)
        near(m1Out.bgm[frame * 2], expected, lsb, "M1 left \(frame)")
        near(m1Out.bgm[frame * 2 + 1], expected, lsb, "M1 right \(frame)")
    }

    let m2 = mixer(quiet(bgmVolume: 1))
    require(m2.playBgm(trackId: "bgm-m2", clip: clip((0..<1_000).map { Int16($0) }, rate: 44_100)) == nil, "M2 play")
    let m2Out = m2.render(frames: 1_000, duckGains: nil)
    for frame in 241..<1_000 {
        near(m2Out.bgm[frame * 2], Float(frame) * 0.91875 * lsb, lsb, "M2 value \(frame)")
        near(m2Out.bgm[frame * 2] - m2Out.bgm[(frame - 1) * 2], 0.91875 * lsb, 0.000_000_1, "M2 step \(frame)")
    }

    let values: [Int16] = [1_000, -2_000, 3_000, -4_000]
    let m3 = mixer(quiet(bgmVolume: 1))
    require(m3.playBgm(trackId: "bgm-m3", clip: clip(values)) == nil, "M3 play")
    let m3Out = m3.render(frames: 256, duckGains: nil)
    for frame in 240..<256 { near(m3Out.bgm[frame * 2], Float(values[frame % 4]) * lsb, lsb, "M3 \(frame)") }

    let m4 = mixer(quiet(bgmVolume: 1, loop: false))
    require(m4.playBgm(trackId: "bgm-m4", clip: clip(values)) == nil, "M4 play")
    let m4Out = m4.render(frames: 16, duckGains: nil)
    for frame in 0..<4 {
        near(m4Out.bgm[frame * 2], Float(values[frame]) * lsb * Float(frame + 1) / 240, lsb, "M4 \(frame)")
    }
    require(m4Out.bgm.dropFirst(8).allSatisfy { $0 == 0 }, "M4 is silent after the end")
    require(m4.bgmTransport == "stopped" && m4.lastStopReason == "ended", "M4 ends")

    for (duckBgm, expected) in [(true, Float(0.125)), (false, Float(0.25))] {
        let m5 = mixer(quiet(bgmVolume: 0.5, duckingEnabled: true, duckBgm: duckBgm))
        require(m5.playBgm(trackId: "bgm-m5", clip: constantClip(16_384)) == nil, "M5 play")
        _ = m5.render(frames: 480, duckGains: nil)
        for value in m5.render(frames: 8, duckGains: [Float](repeating: 0.5, count: 8)).bgm {
            near(value, expected, lsb, "M5 duckBgm=\(duckBgm)")
        }
    }
}

cases["SB2-IOS-04"] = {
    let polyphony = mixer(quiet(seVolume: 1))
    for index in 0..<9 {
        require(polyphony.triggerPad(padId: "pad-user-\(index)", clip: constantClip(Int16(100 * (index + 1)))) == nil,
                "trigger \(index)")
    }
    require(polyphony.activeVoices <= 8 && polyphony.stolenVoices == 1, "ninth voice steals one")
    let out = polyphony.render(frames: 480, duckGains: nil)
    require(polyphony.activeVoices == 8, "eight voices remain")
    near(out.se[479 * 2], 4_400 * lsb, lsb, "the oldest voice was stolen")

    let retrigger = mixer(quiet(seVolume: 1))
    let sound = clip((0..<48_000).map { $0 < 500 ? 4_000 : 8_000 })
    require(retrigger.triggerPad(padId: "pad-se-chime", clip: sound) == nil, "first trigger")
    _ = retrigger.render(frames: 1_000, duckGains: nil)
    require(retrigger.triggerPad(padId: "pad-se-chime", clip: sound) == nil, "retrigger")
    let second = retrigger.render(frames: 300, duckGains: nil)
    for frame in 0..<300 {
        let old = 8_000 * max(0, 1 - Float(frame + 1) / 240)
        near(second.se[frame * 2], (old + 4_000) * lsb, lsb, "retrigger \(frame)")
    }
    require(retrigger.activeVoices == 1 && retrigger.stolenVoices == 0, "retrigger is not stealing")

    for muted in [quiet(seVolume: 1, seMuted: true), quiet(seVolume: 0)] {
        let value = mixer(muted)
        require(value.triggerPad(padId: "pad-se-chime", clip: sound) == "bus-muted", "muted bus rejects")
        require(value.activeVoices == 0, "no voice while muted")
    }
}

cases["SB2-IOS-05"] = {
    var ducker = BroadcastAudioDucker(configuration: duckingConfiguration())
    let gains = duckGains(&ducker, frames: 960, mic: 0.5)
    let value = mixer(quiet(bgmVolume: 1, duckingEnabled: true))
    require(value.playBgm(trackId: "bgm-x", clip: constantClip(16_384)) == nil, "play")
    _ = value.render(frames: 480, duckGains: nil)
    let out = value.render(frames: 960, duckGains: gains)
    for frame in 0..<960 {
        let appSample = 0.5 * gains[frame]
        near(out.bgm[frame * 2], appSample, lsb, "BGM follows the app audio gain")
        near(out.bgm[frame * 2 + 1], appSample, lsb, "BGM follows the app audio gain")
    }
    require(gains.last! < 1, "the fixture must duck")
}

cases["SB2-IOS-06"] = {
    var ducker = BroadcastAudioDucker(configuration: duckingConfiguration())
    let gains = duckGains(&ducker, frames: 960, mic: 0.5)
    require(gains.last! < 1, "app audio is still attenuated")
    let value = mixer(quiet(bgmVolume: 1, duckingEnabled: true, duckBgm: false))
    require(value.playBgm(trackId: "bgm-x", clip: constantClip(16_384)) == nil, "play")
    _ = value.render(frames: 480, duckGains: nil)
    for sample in value.render(frames: 960, duckGains: gains).bgm { near(sample, 0.5, lsb, "BGM untouched") }
}

cases["SB2-IOS-07"] = {
    var ducker = BroadcastAudioDucker(configuration: duckingConfiguration())
    let micOn = Float(16_000) * lsb
    near(duckGains(&ducker, frames: 960, mic: micOn).last!, 0.526661, 0.001, "attack")
    near(duckGains(&ducker, frames: 19_040, mic: micOn).last!, 0.2511886, 0.001, "settled")
    near(duckGains(&ducker, frames: 8_640, mic: 0).last!, 0.2511886, 0.001, "hold")
    near(duckGains(&ducker, frames: 1, mic: 0).last!, 0.2512332, 0.001, "first release frame")
    near(duckGains(&ducker, frames: 16_799, mic: 0).last!, 0.724528, 0.001, "release")
    var below = BroadcastAudioDucker(configuration: duckingConfiguration())
    require(duckGains(&below, frames: 1, mic: 823 * lsb).last! == 1, "823 is below the threshold")
    var above = BroadcastAudioDucker(configuration: duckingConfiguration())
    require(duckGains(&above, frames: 1, mic: 824 * lsb).last! < 1, "824 is above the threshold")
}

cases["SB2-IOS-08"] = {
    let value = mixer(quiet())
    require(value.playBgm(trackId: "bgm-x", clip: constantClip(16_384)) == nil, "play")
    require(value.triggerPad(padId: "pad-se-chime", clip: constantClip(8_000)) == nil, "trigger")
    let before = value.render(frames: 480, duckGains: nil)
    require(before.bgm.contains { $0 != 0 } && before.se.contains { $0 != 0 }, "fixture is audible")
    value.panicStop(reason: "privacy-shield")
    require(value.activeVoices == 0 && value.bgmTransport == "stopped", "panic releases everything")
    require(value.lastStopReason == "privacy-shield" && value.bgmPositionFrames == 0, "panic rewinds")
    for _ in 0..<3 { requireSilent(value.render(frames: 960, duckGains: nil)) }
}

cases["SB2-IOS-09"] = {
    let value = mixer(quiet(revision: 1, bgmMuted: true, seMuted: true))
    value.panicStop(reason: "privacy-shield")
    require(value.panicEpoch == 1, "panic advances the epoch")
    require(!value.configure(quiet(revision: 2, panicEpoch: 0)), "stale configuration is dropped")
    require(value.configuration.bgmMuted && value.configuration.seMuted, "buses stay muted")
    require(value.playBgm(trackId: "bgm-x", clip: constantClip(16_384)) == "bus-muted", "BGM stays muted")
    require(value.triggerPad(padId: "pad-se-chime", clip: constantClip(16_384)) == "bus-muted", "SE stays muted")
    requireSilent(value.render(frames: 480, duckGains: nil))
    require(value.configure(quiet(revision: 5, panicEpoch: 1, bgmVolume: 0.5)), "current epoch is accepted")
    require(!value.configure(quiet(revision: 4, panicEpoch: 1, bgmVolume: 0.9)), "older revision is dropped")
    require(value.configuration.bgmVolume == 0.5, "newest revision wins")
}

cases["SB2-IOS-10"] = {
    let parent = temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: parent) }
    let sentinel = parent.appendingPathComponent("a")
    try! Data("keep".utf8).write(to: sentinel)
    let root = parent.appendingPathComponent("soundboard")
    let store = LiveCasterSoundboardClipStore(rootDirectory: root)
    let bytes = pcmData([1, 2, 3, 4])
    let unsafe = ["../a", "sb-se-A", "sb-se-a/b", "sb-se-a.pcm",
                  "sb-se-" + String(repeating: "a", count: 59), "", "a"]
    for id in unsafe {
        require(!store.begin(clipId: id, sampleRate: 48_000, channels: 1), "begin \(id)")
        require(!store.append(clipId: id, data: bytes), "append \(id)")
        require(!store.commit(clipId: id, byteLength: bytes.count, checksum: fnv1a(bytes)), "commit \(id)")
        require(!store.contains(clipId: id), "contains \(id)")
        require(!store.delete(clipId: id), "delete \(id)")
        require(store.fileURL(clipId: id) == nil, "fileURL \(id)")
    }
    require((try? String(contentsOf: sentinel, encoding: .utf8)) == "keep", "outside file untouched")
    require(files(under: parent) == ["a"], "nothing was written")
    require(store.begin(clipId: "sb-builtin-se-chime", sampleRate: 48_000, channels: 1), "builtin ids are valid")
}

cases["SB2-IOS-11"] = {
    let root = temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: root) }
    let store = LiveCasterSoundboardClipStore(rootDirectory: root)
    let bytes = pcmData((0..<2_000).map { Int16($0 - 1_000) })
    let id = "sb-se-good"
    func stage() {
        require(store.begin(clipId: id, sampleRate: 48_000, channels: 1), "begin")
        require(store.append(clipId: id, data: Data(bytes.prefix(1_000))), "append head")
        require(store.append(clipId: id, data: Data(bytes.dropFirst(1_000))), "append tail")
        require(!store.contains(clipId: id), "not visible before commit")
    }
    stage()
    require(!store.commit(clipId: id, byteLength: bytes.count + 2, checksum: fnv1a(bytes)), "length mismatch")
    require(!store.contains(clipId: id) && files(under: root).isEmpty, "no leftovers after length mismatch")
    stage()
    require(!store.commit(clipId: id, byteLength: bytes.count, checksum: "00000000"), "checksum mismatch")
    require(!store.contains(clipId: id) && files(under: root).isEmpty, "no leftovers after checksum mismatch")
    stage()
    require(store.commit(clipId: id, byteLength: bytes.count, checksum: fnv1a(bytes)), "commit")
    require(store.contains(clipId: id), "visible after commit")
    require((try? Data(contentsOf: store.fileURL(clipId: id)!)) == bytes, "stored bytes are intact")
    require(store.delete(clipId: id) && !store.contains(clipId: id), "delete")
}

cases["SB2-IOS-12"] = {
    for channels in 1...2 {
        for rate in [44_100, 48_000] {
            let samples = (0..<(rate / 10 * channels)).map { Int16($0 % 2_001 - 1_000) }
            let data = pcmData(samples)
            let value = parsed(wav(1, channels, rate, 16, data))
            require(value.pcm == samples && value.sampleRate == rate && value.channels == channels, "PCM16 round trip")
            require(value.durationMs == 100 && value.byteLength == data.count && value.checksum == fnv1a(data), "meta")
        }
    }
    prefix(wav(1, 1, 8_000, 8, pad(Data([0, 128, 255]), 400, 128)), [-32_768, 0, 32_512])
    prefix(wav(1, 1, 8_000, 24, pad(le(3, [-8_388_608, 0, 8_388_607, -1]), 1_200)), [-32_768, 0, 32_767, -1])
    prefix(wav(1, 1, 8_000, 32, pad(le(4, [-2_147_483_648, 0, 2_147_483_647, -1]), 1_600)),
           [-32_768, 0, 32_767, -1])
    let floats: [Float] = [.nan, .infinity, -.infinity, 1.5, -1.5, -1, 0, 0.5, -0.5]
    prefix(wav(3, 1, 8_000, 32, pad(le(4, floats.map { Int($0.bitPattern) }), 1_600)),
           [0, 0, 0, 32_767, -32_767, -32_767, 0, 16_384, -16_383])

    let body = pcmData([Int16](repeating: 5, count: 400))
    let guid = le(4, [1, 0x0010_0000, 0xAA00_0080, 0x719B_3800])
    let extensible = fmtBody(0xFFFE, 1, 8_000, 16) + le(2, [22, 16]) + le(4, [4]) + guid
    prefix(riff([chunk("fmt ", extensible), chunk("data", body)]), [5, 5])
    let good = chunk("fmt ", fmtBody(1, 1, 8_000, 16))
    prefix(riff([good, chunk("LIST", Data([1, 2, 3])), chunk("data", body)]), [5, 5])

    for magic in ["RF64", "ID3\u{4}", "OggS"] { rejected("unsupported-format", ascii(magic) + Data(count: 40)) }
    rejected("corrupt-file", ascii("RIFF") + Data(count: 7))
    for tag in [2, 6, 7, 85] { rejected("unsupported-encoding", wav(tag, 1, 8_000, 16, body)) }
    rejected("unsupported-encoding", wav(3, 1, 8_000, 64, Data(count: 3_200)))
    rejected("unsupported-encoding", wav(1, 1, 8_000, 12, body))
    for channels in [0, 3, 6] { rejected("unsupported-channel-layout", wav(1, channels, 8_000, 16, Data(count: 4_800))) }
    for rate in [96_000, 7_999, 0] { rejected("unsupported-sample-rate", wav(1, 1, rate, 16, body)) }

    func ofFrames(_ frames: Int) -> Data { wav(1, 1, 8_000, 16, Data(count: frames * 2)) }
    rejected("duration-too-short", ofFrames(392))
    _ = parsed(ofFrames(400))
    _ = parsed(ofFrames(80_000))
    rejected("duration-too-long", ofFrames(80_008))
    rejected("duration-too-short", ofFrames(7_992), "bgm")
    _ = parsed(ofFrames(8_000), "bgm")
    _ = parsed(ofFrames(1_440_000), "bgm")
    rejected("duration-too-long", ofFrames(1_440_008), "bgm")
    rejected("file-too-large", Data(count: 8 * 1024 * 1024 + 1))

    require(parsed(riff([good, ascii("data") + le(4, [0xFFFF_FFFF]) + body])).pcm.count == 400, "truncated data")
    rejected("corrupt-file", riff([good, ascii("JUNK") + le(4, [1_000_000]) + Data(count: 4)]))
    rejected("corrupt-file", riff([chunk("data", body)]))
    var badAlign = fmtBody(1, 1, 8_000, 16)
    badAlign[12] = 3
    rejected("corrupt-file", riff([chunk("fmt ", badAlign), chunk("data", body)]))
    let many = [Data](repeating: chunk("JUNK", Data()), count: 65)
    rejected("corrupt-file", riff([good] + many + [chunk("data", body)]))
    rejected("empty-audio", riff([good, chunk("data", Data())]))
}

cases["SB2-IOS-13"] = {
    let codes: Set<String> = [
        "unsupported-format", "unsupported-encoding", "unsupported-channel-layout",
        "unsupported-sample-rate", "file-too-large", "duration-too-short", "duration-too-long",
        "corrupt-file", "empty-audio",
    ]
    func probe(_ input: Data) {
        for kind in ["bgm", "se"] {
            switch LiveCasterSoundboardWavImporter.parse(input, kind: kind) {
            case .success(let value): require(value.byteLength <= input.count * 2, "bounded output")
            case .failure(let code): require(codes.contains(code), "unexpected code \(code)")
            }
        }
    }
    var random = Lcg(seed: 99)
    for iteration in 0..<1_000 {
        var input = Data((0..<random.next(512)).map { _ in UInt8(random.next(256)) })
        if iteration % 2 == 0 && input.count >= 12 {
            input.replaceSubrange(0..<4, with: ascii("RIFF"))
            input.replaceSubrange(8..<12, with: ascii("WAVE"))
        }
        probe(input)
    }
    let valid = wav(1, 1, 8_000, 16, Data(count: 800))
    for _ in 0..<500 {
        var broken = valid
        broken[random.next(broken.count)] = UInt8(random.next(256))
        probe(broken)
    }
    probe(riff([chunk("fmt ", fmtBody(1, 2, 48_000, 16)), ascii("data") + le(4, [0xFFFF_FFFF]) + Data(count: 8)]))
    probe(riff([ascii("fmt ") + le(4, [0x7FFF_FFFF])]))
    // A slice with a non-zero start index must not be read with absolute offsets.
    probe((Data(count: 3) + valid).dropFirst(3))
}

cases["SB2-IOS-14"] = {
    let value = BroadcastSoundboardMixer(sampleRate: 48_000)
    value.panicStop(reason: "user")
    let configuration = quiet(revision: 3, panicEpoch: 1, bgmVolume: 0.7, seVolume: 0.6)
    require(value.configure(configuration), "configure")
    require(value.playBgm(trackId: "bgm-x", clip: constantClip(16_384)) == nil, "play")
    require(value.triggerPad(padId: "pad-se-chime", clip: constantClip(8_000)) == nil, "trigger")
    _ = value.render(frames: 480, duckGains: nil)
    value.pipelineRestarted()
    require(value.activeVoices == 0 && value.bgmTransport == "stopped", "voices stop")
    require(value.lastStopReason == "pipeline-restart", "reason")
    require(value.configuration == configuration && value.panicEpoch == 1, "config and epoch are kept")
    requireSilent(value.render(frames: 960, duckGains: nil))
}

cases["SB2-IOS-15"] = {
    let value = BroadcastSoundboardMixer(sampleRate: 48_000)
    value.applyPreparedProfile(profilePayload(muted: false))
    let configuration = value.configuration
    require(configuration.panicEpoch == 0 && configuration.bgmVolume == 0.45, "BGM volume")
    require(!configuration.bgmMuted && !configuration.loop, "BGM flags")
    require(configuration.fadeInMs == 100 && configuration.fadeOutMs == 200, "fades")
    require(configuration.seVolume == 0.6 && !configuration.seMuted, "SE bus")
    require(configuration.padVolumes["pad-se-chime"] == 0.5 && !configuration.duckBgm, "pads and duckBgm")

    for payload in [nil, [:], ["soundboard": NSNull()]] as [[String: Any]?] {
        let fallback = BroadcastSoundboardMixer(sampleRate: 48_000)
        fallback.applyPreparedProfile(payload)
        let defaults = fallback.configuration
        require(defaults.bgmVolume == 0.3 && defaults.seVolume == 0.8, "default volumes")
        require(defaults.fadeInMs == 800 && defaults.fadeOutMs == 1_200, "default fades")
        require(defaults.loop && defaults.duckBgm && !defaults.bgmMuted && !defaults.seMuted, "default flags")
    }
}

cases["SB2-IOS-16"] = {
    let value = BroadcastSoundboardMixer(sampleRate: 48_000)
    value.applyPreparedProfile(profilePayload(muted: false))
    require(value.configure(quiet(revision: 1, bgmMuted: true, seMuted: true)), "mute")
    value.panicStop(reason: "privacy-shield")
    value.applyQualityUpdate(profilePayload(muted: false))
    require(value.configuration.bgmMuted && value.configuration.seMuted, "quality update cannot unmute")
    require(value.panicEpoch == 1, "quality update keeps the epoch")
    require(value.playBgm(trackId: "bgm-x", clip: constantClip(16_384)) == "bus-muted", "BGM stays muted")
    require(value.triggerPad(padId: "pad-se-chime", clip: constantClip(16_384)) == "bus-muted", "SE stays muted")
}

cases["SB2-IOS-17"] = {
    let value = BroadcastSoundboardMixer(sampleRate: 48_000)
    value.applyPreparedProfile(profilePayload(muted: false))
    require(value.playBgm(trackId: "sb-bgm-track1", clip: constantClip(16_384)) == nil, "play")
    require(value.triggerPad(padId: "pad-user-one", clip: constantClip(8_000)) == nil, "trigger")
    _ = value.render(frames: 480, duckGains: nil)
    let snapshot = value.diagnosticsSnapshot()
    require(JSONSerialization.isValidJSONObject(snapshot), "snapshot is JSON")
    require(snapshot["backend"] as? String == "ios-replaykit-mixer", "backend")
    let data = try! JSONSerialization.data(withJSONObject: snapshot, options: [.withoutEscapingSlashes])
    let json = String(data: data, encoding: .utf8)!
    for secret in ["SECRET-PAD-LABEL", "SECRET-TRACK-LABEL", "private-folder", "file:", ".pcm", ".wav"] {
        require(!json.contains(secret), "diagnostics leak \(secret)")
        require(!String(describing: value.configuration).contains(secret), "configuration leaks \(secret)")
    }
}

func entry(_ sequence: Int, _ handoff: String = "handoff-a") -> BroadcastSoundboardCommandEntry {
    BroadcastSoundboardCommandEntry(sequence: sequence, handoffId: handoff, commandJSON: "{\"type\":\"stop-all-se\"}")
}

cases["SB2-IOS-18"] = {
    var consumer = BroadcastSoundboardCommandConsumer(handoffId: "handoff-a")
    var applied: [Int] = []
    func consume(_ sequences: [Int]) {
        consumer.consume(sequences.map { entry($0) }) { applied.append($0.sequence) }
    }
    consume([3, 1, 2, 2])
    consume([1, 2, 3])
    consume([6, 5])
    // 4 arrives after 5 and 6 were applied: the order stays monotonic.
    consume([4, 6, 7])
    require(applied == [1, 2, 3, 5, 6, 7], "applied order was \(applied)")
    require(consumer.lastAppliedSequence == 7, "watermark")
}

cases["SB2-IOS-19"] = {
    var consumer = BroadcastSoundboardCommandConsumer(handoffId: "handoff-a")
    var count = 0
    consumer.consume([entry(1, "handoff-b"), entry(9, "handoff-b"), entry(2, "")]) { _ in count += 1 }
    require(count == 0 && consumer.lastAppliedSequence == 0, "foreign handoffs are ignored")
    consumer.consume([entry(1), entry(50, "handoff-b")]) { _ in count += 1 }
    require(count == 1 && consumer.lastAppliedSequence == 1, "foreign sequences never advance the watermark")
}

cases["SB2-IOS-20"] = {
    let started = Date()
    let missed = BroadcastSoundboardCommandAcknowledgement.wait(
        sequence: 4, timeout: 0.1, pollInterval: 0.01, readAppliedSequence: { 3 })
    require(missed == "timeout", "no acknowledgement times out")
    require(Date().timeIntervalSince(started) < 5, "the wait is bounded")
    var polls = 0
    let acknowledged = BroadcastSoundboardCommandAcknowledgement.wait(
        sequence: 4, timeout: 2, pollInterval: 0.01,
        readAppliedSequence: { polls += 1; return polls >= 3 ? 4 : 0 })
    require(acknowledged == nil, "acknowledged command succeeds")
}

cases["SB2-IOS-21"] = {
    let root = temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: root) }
    let url = root.appendingPathComponent("sb-bgm-mapped.pcm")
    try! pcmData([Int16](repeating: 16_384, count: 48_000)).write(to: url)
    try! FileManager.default.setAttributes([.posixPermissions: 0o400], ofItemAtPath: url.path)
    let mapped = try! BroadcastSoundboardClip(mappedPCMAt: url, sampleRate: 48_000, channels: 1)
    let value = mixer(quiet(bgmVolume: 1))
    require(value.playBgm(trackId: "sb-bgm-mapped", clip: mapped) == nil, "play mapped clip")
    let out = value.render(frames: 480, duckGains: nil)
    near(out.bgm[479 * 2], 0.5, lsb, "mapped samples are rendered")
    require(
        (try? BroadcastSoundboardClip(
            mappedPCMAt: root.appendingPathComponent("missing.pcm"), sampleRate: 48_000, channels: 1)) == nil,
        "a missing clip throws")
}

let arguments = CommandLine.arguments
guard arguments.count == 3, arguments[1] == "--case", let selected = cases[arguments[2]] else {
    fputs("unknown case\n", stderr)
    exit(2)
}
selected()
print("passed \(arguments[2])")
`;

describe("iOS soundboard Phase 2 acceptance", () => {
  let temporaryDirectory = "";
  let executable = "";
  let buildError = "";

  beforeAll(() => {
    if (!swiftSdk) return;
    temporaryDirectory = mkdtempSync(join(tmpdir(), "mobile-live-caster-soundboard-"));
    executable = join(temporaryDirectory, "soundboard-tests");
    const missing = productionSources.filter((path) => !existsSync(join(workspace, path)));
    if (missing.length) {
      buildError = `Missing Swift sources: ${missing.join(", ")}`;
      return;
    }
    const handler = read(`${extension}/SampleHandler.swift`);
    const duckerSource = join(temporaryDirectory, "ExistingDucker.swift");
    writeFileSync(
      duckerSource,
      [
        "import Foundation",
        typeBlock(handler, "struct BroadcastMicEffectsConfiguration"),
        typeBlock(handler, "struct BroadcastAudioDuckingSnapshot"),
        typeBlock(handler, "struct BroadcastAudioDucker {"),
      ].join("\n\n"),
    );
    const mainSource = join(temporaryDirectory, "main.swift");
    writeFileSync(mainSource, harness);
    const architecture = process.arch === "arm64" ? "arm64" : "x86_64";
    const compilation = spawnSync(
      "xcrun",
      [
        "--sdk",
        "macosx",
        "swiftc",
        "-sdk",
        swiftSdk,
        "-target",
        `${architecture}-apple-macosx15.0`,
        ...productionSources,
        duckerSource,
        mainSource,
        "-o",
        executable,
      ],
      { cwd: workspace, encoding: "utf8" },
    );
    if (compilation.status !== 0) buildError = compilation.stderr || compilation.stdout || "swiftc failed";
  }, 300_000);

  afterAll(() => {
    if (temporaryDirectory) rmSync(temporaryDirectory, { recursive: true, force: true });
  });

  const run = (id) => {
    expect(buildError).toBe("");
    const execution = spawnSync(executable, ["--case", id], {
      cwd: workspace,
      encoding: "utf8",
      timeout: 120_000,
    });
    expect(execution.status, execution.stderr || execution.stdout || String(execution.signal)).toBe(0);
    expect(execution.stdout).toContain(`passed ${id}`);
  };

  const handler = () => read(`${extension}/SampleHandler.swift`);
  const sourceContracts = {
    "SB2-IOS-01": () => expect(handler()).toContain("BroadcastSoundboardMixer.addBuses("),
    "SB2-IOS-15": () => expect(handler()).toContain("applyPreparedProfile("),
    // Seeding happens once; later quality updates must not reseed the soundboard.
    "SB2-IOS-16": () => expect(handler().match(/applyPreparedProfile\(/g)).toHaveLength(1),
    "SB2-IOS-17": () => {
      for (const path of productionSources) expect(read(path)).not.toMatch(/\b(print|NSLog|os_log|debugPrint)\s*\(/);
    },
    "SB2-IOS-21": () => {
      const mixer = read(`${extension}/BroadcastSoundboardMixer.swift`);
      expect(mixer).toContain(".alwaysMapped");
      for (const call of mixer.match(/Data\(contentsOf:[^)]*\)/g) ?? []) expect(call).toContain(".alwaysMapped");
    },
  };

  const acceptance = [
    ["SB2-IOS-01", "existing mix output is unchanged without soundboard input"],
    ["SB2-IOS-02", "ducker output for app audio is unchanged"],
    ["SB2-IOS-03", "voice mixer matches reference vectors M1 to M5"],
    ["SB2-IOS-04", "voice mixer enforces polyphony and retrigger rules"],
    ["SB2-IOS-05", "ducker applies one gain to app audio and BGM"],
    ["SB2-IOS-06", "ducker leaves BGM untouched when duckBgm is off"],
    ["SB2-IOS-07", "ducking envelope matches the reference values"],
    ["SB2-IOS-08", "panic hard cuts within one chunk"],
    ["SB2-IOS-09", "stale configs are dropped after a panic"],
    ["SB2-IOS-10", "clip store rejects unsafe identifiers"],
    ["SB2-IOS-11", "clip store commits atomically and verifies integrity"],
    ["SB2-IOS-12", "importer matches the reference parser"],
    ["SB2-IOS-13", "importer bounds memory and never throws"],
    ["SB2-IOS-14", "pipeline restart stops voices and keeps config"],
    ["SB2-IOS-15", "prepare seeds the initial soundboard config"],
    ["SB2-IOS-16", "quality update ignores the soundboard field"],
    ["SB2-IOS-17", "diagnostics never contain clip labels or paths"],
    ["SB2-IOS-18", "command journal applies each sequence once in order"],
    ["SB2-IOS-19", "commands bound to another handoff are ignored"],
    ["SB2-IOS-20", "unacknowledged commands time out"],
    ["SB2-IOS-21", "clips are memory mapped read only"],
  ];

  for (const [id, title] of acceptance) {
    it.skipIf(!swiftSdk)(
      `${id} ${title}`,
      () => {
        run(id);
        sourceContracts[id]?.();
      },
      180_000,
    );
  }
});
