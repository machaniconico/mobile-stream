import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

it("covers delayed launch, corrupt clip deletion, restart gain, and idle bridge commands", () => {
  const bridge = readFileSync("ios/MobileLiveCaster/LiveCasterBridge.swift", "utf8");
  expect(bridge).toContain("try channel.updateSeed(");
  const deletion = bridge.match(/func soundboardDeleteClip[^{]+\{\s+clipOperation\(resolve, reject\) (\{ store in[\s\S]*?\n        \})/);
  expect(deletion).toBeTruthy();
  const idleBridge = bridge.match(/private static func soundboardJSON[\s\S]*?(?=\n    @objc\(soundboardConfigure:)/)?.[0];
  expect(idleBridge).toContain('next.revision <= current.revision');
  expect(idleBridge).toContain('"lastStopReason": self.preparedSoundboardLastStopReason');
  expect(idleBridge).toContain('["privacy-shield", "stream-stop", "user"].contains(panicReason)');
  expect(bridge).toContain('self.preparedSoundboardLastStopReason = nil');
  if (process.platform !== "darwin") return;
  const dir = mkdtempSync(join(tmpdir(), "soundboard-s9-"));
  try {
    const main = join(dir, "main.swift");
    const executable = join(dir, "regression");
    writeFileSync(main, `
import Foundation
let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let store = LiveCasterSoundboardClipStore(rootDirectory: root)
func remove(_ id: String) -> Bool {
    let operation: (LiveCasterSoundboardClipStore) -> Bool = ${deletion[1]}
    return operation(store)
}
precondition(!store.delete(clipId: "sb-bgm-x"))
precondition(remove("sb-bgm-x") && remove("sb-se-x"))
precondition(!remove("../unsafe") && !remove("sb-bgm-../x") && !remove("sb-builtin-x"))
let orphan = store.fileURL(clipId: "sb-bgm-x")!
try Data([0, 0]).write(to: orphan)
precondition(store.metadata("sb-bgm-x") == nil)
precondition(remove("sb-bgm-x") && !FileManager.default.fileExists(atPath: orphan.path))

typealias RCTPromiseResolveBlock = (Any?) -> Void
typealias RCTPromiseRejectBlock = (String?, String?, Error?) -> Void
let liveCasterAppGroup = "unused"
final class IdleBridge {
    enum Status { case idle, live, reconnecting }
    let status = Status.idle
    let broadcastHandoffID: String? = nil
    private let stateQueue = DispatchQueue(label: "idle-bridge-regression")
    private var preparedSoundboard = BroadcastSoundboardConfiguration()
    private var preparedSoundboardLastStopReason: String?

    ${idleBridge}

    func submit(_ json: String, configure: Bool = false) -> [String: Any] {
        var reply = [String: Any]()
        sendSoundboard(json, configure: configure, { value in
            reply = BroadcastSoundboardCommandChannel.object(Data((value as! String).utf8))!
        }, { code, _, _ in
            reply = ["error": code!]
        })
        stateQueue.sync {}
        return reply
    }
}
let idle = IdleBridge()
precondition(idle.submit(#"{"revision":1}"#, configure: true)["configRevision"] as? Int == 1)
precondition(idle.submit(#"{"revision":5}"#, configure: true)["configRevision"] as? Int == 5)
precondition(idle.submit(#"{"revision":4}"#, configure: true)["error"] as? String == "stale-config")
precondition(idle.submit(#"{"revision":5}"#, configure: true)["error"] as? String == "stale-config")
precondition(idle.submit(#"{"type":"unknown-command"}"#)["error"] as? String == "engine-failed")
precondition(idle.submit(#"{"type":"panic-stop","reason":"invalid"}"#)["error"] as? String == "engine-failed")
precondition(idle.submit(#"{"type":"panic-stop"}"#)["error"] as? String == "engine-failed")
let panic = idle.submit(#"{"type":"panic-stop","reason":"privacy-shield"}"#)
precondition(panic["panicEpoch"] as? Int == 1)
precondition((panic["bgm"] as? [String: Any])?["lastStopReason"] as? String == "privacy-shield")
precondition(idle.submit(#"{"revision":6}"#, configure: true)["error"] as? String == "stale-config")
let configured = idle.submit(#"{"revision":1,"panicEpoch":1}"#, configure: true)
precondition(configured["configRevision"] as? Int == 1)
precondition((configured["bgm"] as? [String: Any])?["lastStopReason"] as? String == "privacy-shield")

let restarted = BroadcastSoundboardMixer(sampleRate: 48_000)
var levels = BroadcastSoundboardConfiguration()
levels.revision = 1
levels.bgmVolume = 0.5
levels.fadeInMs = 0
levels.seVolume = 1
precondition(restarted.configure(levels))
_ = restarted.render(frames: 1, duckGains: nil)
restarted.pipelineRestarted()
precondition(restarted.lastStopReason == "pipeline-restart")
let clip = BroadcastSoundboardClip(pcm: Data([UInt8](repeating: 0, count: 240).flatMap { [$0, 64] }),
                                  sampleRate: 48_000, channels: 1)
precondition(restarted.playBgm(trackId: "bgm-x", clip: clip) == nil)
precondition(restarted.triggerPad(padId: "pad-se-chime", clip: clip) == nil)
let buses = restarted.render(frames: 240, duckGains: nil)
for (sample, value) in buses.bgm.enumerated() {
    let expected = 0.25 * Double(sample / 2 + 1) / 240
    precondition(abs(Double(value) - expected) <= 1.0 / 32768, "BGM ramp after restart")
}
precondition(buses.se[0] == 0.5 && buses.se[1] == 0.5, "SE attack after restart")

func channel(_ id: String = "a") -> BroadcastSoundboardCommandChannel {
    BroadcastSoundboardCommandChannel(root: root, handoff: id)
}
let host = channel()
try host.prepare(BroadcastSoundboardConfiguration().payload)
let racing = channel()
_ = racing.initialProfile()
func submit(_ revision: Int, _ epoch: Int, _ volume: Float) throws -> Int {
    var config = BroadcastSoundboardConfiguration()
    config.revision = revision
    config.panicEpoch = epoch
    config.seVolume = volume
    var payload = config.payload
    payload["type"] = "configure"
    let sequence = try host.enqueue(String(decoding: JSONSerialization.data(withJSONObject: payload), as: UTF8.self))
    try host.updateSeed(config, sequence: sequence)
    return sequence
}
let sequence = try submit(10, 0, 0.1)
let boot = channel()
let mixer = BroadcastSoundboardMixer(sampleRate: 48000)
mixer.applyPreparedProfile(["soundboard": boot.initialProfile()!], restoringSeed: true)
precondition(mixer.configuration.seVolume == 0.1 && mixer.configuration.revision == 10)
precondition(mixer.diagnosticsSnapshot()["configRevision"] as? Int == 10)
precondition(channel("b").initialProfile() == nil)
let trigger = try host.enqueue(#"{"type":"trigger-pad","padId":"pad-se-chime"}"#)
Thread.sleep(forTimeInterval: 1.6)
var received = [String]()
racing.poll(apply: { json in
    received.append(BroadcastSoundboardCommandChannel.object(Data(json.utf8))!["type"] as! String)
    return nil
}, snapshot: { ([:], [:]) })
precondition(received == ["configure"])
precondition(host.awaitResult(sequence).1 == nil && host.awaitResult(trigger).1 == "timeout")

let second = channel("b")
try second.prepare(BroadcastSoundboardConfiguration().payload)
_ = try second.enqueue(#"{"type":"trigger-pad"}"#)
_ = try second.enqueue(#"{"type":"panic-stop","reason":"privacy-shield"}"#)
var after = BroadcastSoundboardConfiguration()
after.panicEpoch = 1
after.revision = 1
let latest = try second.enqueue(#"{"type":"configure","panicEpoch":1,"revision":1}"#)
try second.updateSeed(after, sequence: latest)
let consumer = channel("b")
mixer.applyPreparedProfile(["soundboard": consumer.initialProfile()!], restoringSeed: true)
consumer.poll(apply: { _ in fatalError("replayed seeded command") },
              snapshot: { (mixer.diagnosticsSnapshot(), mixer.checkpoint) })
precondition(mixer.panicEpoch == 1 && second.awaitResult(latest).1 == nil)
precondition(mixer.apply(#"{"type":"configure","revision":100,"panicEpoch":0}"#, store: nil) == "stale-config")
`);
    execFileSync("xcrun", ["--sdk", "macosx", "swiftc",
      "ios/MobileLiveCaster/LiveCasterSoundboardClipStore.swift",
      "ios/MobileLiveCasterBroadcastUpload/BroadcastSoundboardCommandChannel.swift",
      "ios/MobileLiveCasterBroadcastUpload/BroadcastSoundboardMixer.swift",
      main, "-o", executable]);
    execFileSync(executable, [dir], { cwd: dir });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);
