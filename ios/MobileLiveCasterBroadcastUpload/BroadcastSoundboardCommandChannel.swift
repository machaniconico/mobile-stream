import Foundation

struct BroadcastSoundboardCommandEntry: Codable {
    let sequence: Int
    let handoffId: String
    let commandJSON: String
    var deadline: TimeInterval?
}

struct BroadcastSoundboardCommandConsumer {
    let handoffId: String
    private(set) var lastAppliedSequence = 0

    init(handoffId: String, applied: Int = 0) {
        self.handoffId = handoffId
        lastAppliedSequence = applied
    }

    mutating func consume(_ entries: [BroadcastSoundboardCommandEntry], apply: (BroadcastSoundboardCommandEntry) -> Void) {
        for entry in entries.sorted(by: { $0.sequence < $1.sequence })
            where !handoffId.isEmpty && entry.handoffId == handoffId && entry.sequence > lastAppliedSequence {
            apply(entry)
            lastAppliedSequence = entry.sequence
        }
    }
}

enum BroadcastSoundboardCommandAcknowledgement {
    static func wait(sequence: Int, timeout: TimeInterval, pollInterval: TimeInterval,
                     readAppliedSequence: () -> Int) -> String? {
        let deadline = ProcessInfo.processInfo.systemUptime + timeout
        while readAppliedSequence() < sequence {
            let remaining = deadline - ProcessInfo.processInfo.systemUptime
            if remaining <= 0 { return "timeout" }
            Thread.sleep(forTimeInterval: min(remaining, max(0.001, pollInterval)))
        }
        return nil
    }
}

// Single writer per file. Only the extension publishes the applied watermark.
final class BroadcastSoundboardCommandChannel {
    let id: String
    private let directory: URL
    private var commands: URL { directory.appendingPathComponent("commands.json") }
    private var status: URL { directory.appendingPathComponent("status.json") }
    private var seed: URL { directory.appendingPathComponent("seed.json") }
    private var consumer: BroadcastSoundboardCommandConsumer
    private var nextReport = 0.0
    private var errors = [String: String]()

    convenience init?(group: String, handoff: String?) {
        guard let handoff, !handoff.isEmpty,
              let root = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else { return nil }
        self.init(root: root, handoff: handoff)
    }

    init(root: URL, handoff: String) {
        id = handoff
        directory = root.appendingPathComponent("soundboard-control", isDirectory: true)
        consumer = BroadcastSoundboardCommandConsumer(handoffId: handoff)
    }

    static func object(_ bytes: Data?) -> [String: Any]? {
        guard let bytes else { return nil }
        return try? JSONSerialization.jsonObject(with: bytes) as? [String: Any]
    }

    func prepare(_ profile: [String: Any], through sequence: Int = 0) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try JSONSerialization.data(withJSONObject: ["id": id, "profile": profile, "through": sequence]).write(to: seed, options: .atomic)
    }

    private func read(_ url: URL) -> [String: Any]? {
        let payload = Self.object(try? Data(contentsOf: url))
        return payload?["id"] as? String == id ? payload : nil
    }

    // A replacement encoder must never replay voices already acknowledged by its predecessor.
    func resume() -> [String: Any]? {
        guard let previous = read(status), let applied = previous["applied"] as? Int else { return nil }
        consumer = .init(handoffId: id, applied: applied)
        errors = previous["errors"] as? [String: String] ?? [:]
        return previous["configuration"] as? [String: Any]
    }

    // A seed can already include a prefix of configuration and panic commands.
    // Read the watermark and profile atomically so a panic is never applied twice.
    func initialProfile() -> [String: Any]? {
        guard let saved = read(seed), let profile = saved["profile"] as? [String: Any] else { return nil }
        consumer = .init(handoffId: id, applied: saved["through"] as? Int ?? 0)
        return profile
    }

    func updateSeed(_ next: BroadcastSoundboardConfiguration, sequence: Int) throws {
        guard read(status) == nil, let saved = read(seed),
              let profile = saved["profile"] as? [String: Any] else { return }
        let current = BroadcastSoundboardConfiguration(profile, enabled: false)
        let through = saved["through"] as? Int ?? 0
        var epoch = current.panicEpoch
        for entry in entries() where entry.handoffId == id && entry.sequence > through && entry.sequence < sequence {
            switch Self.object(Data(entry.commandJSON.utf8))?["type"] as? String {
            case "panic-stop": epoch += 1
            case "configure": continue
            default: return // A playback command needs the original journal order.
            }
        }
        guard next.panicEpoch >= epoch,
              next.panicEpoch > current.panicEpoch || next.revision > current.revision else { return }
        try prepare(next.payload, through: sequence)
    }

    var snapshot: [String: Any]? { read(status)?["state"] as? [String: Any] }

    private func entries() -> [BroadcastSoundboardCommandEntry] {
        guard let data = try? Data(contentsOf: commands) else { return [] }
        return (try? JSONDecoder().decode([BroadcastSoundboardCommandEntry].self, from: data)) ?? []
    }

    func enqueue(_ json: String) throws -> Int {
        let applied = read(status)?["applied"] as? Int ?? 0
        var pending = entries().filter { $0.handoffId == id && $0.sequence > applied }
        let latest = max(applied, pending.last?.sequence ?? 0)
        guard latest < Int.max else { throw CocoaError(.fileWriteUnknown) }
        let sequence = latest + 1
        let type = Self.object(Data(json.utf8))?["type"] as? String
        let panic = type == "panic-stop"
        if panic {
            pending.removeAll { Self.object(Data($0.commandJSON.utf8))?["type"] as? String != "panic-stop" }
        }
        guard pending.count < 64 else { throw CocoaError(.fileWriteUnknown) }
        pending.append(.init(sequence: sequence, handoffId: id, commandJSON: json,
                             deadline: panic || type == "configure" ? nil : ProcessInfo.processInfo.systemUptime + 1.5))
        try JSONEncoder().encode(pending).write(to: commands, options: .atomic)
        return sequence
    }

    func awaitResult(_ sequence: Int) -> (String?, String?) {
        var result: [String: Any]?
        let timeout = BroadcastSoundboardCommandAcknowledgement.wait(sequence: sequence, timeout: 1.5, pollInterval: 0.02) {
            result = self.read(self.status)
            return result?["applied"] as? Int ?? 0
        }
        if let timeout { return (nil, timeout) }
        if let code = (result?["errors"] as? [String: String])?[String(sequence)] { return (nil, code) }
        guard let state = result?["state"], let data = try? JSONSerialization.data(withJSONObject: state) else {
            return (nil, "engine-failed")
        }
        return (String(decoding: data, as: UTF8.self), nil)
    }

    func poll(apply: (String) -> String?, snapshot: () -> ([String: Any], [String: Any])) {
        let before = consumer.lastAppliedSequence
        let batch = entries()
        consumer.consume(batch) { entry in
            let expired = (entry.deadline ?? .infinity) < ProcessInfo.processInfo.systemUptime
            errors[String(entry.sequence)] = expired ? "timeout" : apply(entry.commandJSON)
        }
        let applied = consumer.lastAppliedSequence
        let now = ProcessInfo.processInfo.systemUptime
        guard before != applied || now >= nextReport else { return }
        nextReport = now + 0.25
        errors = errors.filter { (Int($0.key) ?? 0) > applied - 128 }
        let (state, configuration) = snapshot()
        let payload: [String: Any] = ["id": id, "applied": applied, "state": state,
                                      "configuration": configuration, "errors": errors]
        try? JSONSerialization.data(withJSONObject: payload).write(to: status, options: .atomic)
    }
}

struct BroadcastSoundboardConfiguration: Equatable {
    var revision = 0, panicEpoch = 0
    var bgmVolume: Float = 0.3, seVolume: Float = 0.8
    var bgmMuted = false, seMuted = false, loop = true
    var fadeInMs = 800, fadeOutMs = 1200
    var padVolumes = [String: Float]()
    var duckingEnabled = false, duckBgm = true

    init() {}
    init(_ board: [String: Any], enabled: Bool) {
        let bgm = board["bgm"] as? [String: Any] ?? [:]
        let se = board["se"] as? [String: Any] ?? [:]
        func volume(_ value: Any?, _ fallback: Float) -> Float {
            min(1, max(0, (value as? NSNumber)?.floatValue ?? fallback))
        }
        revision = board["revision"] as? Int ?? 0
        panicEpoch = board["panicEpoch"] as? Int ?? 0
        bgmVolume = volume(bgm["volume"], 0.3)
        seVolume = volume(se["volume"], 0.8)
        bgmMuted = bgm["muted"] as? Bool ?? false
        seMuted = se["muted"] as? Bool ?? false
        loop = bgm["loop"] as? Bool ?? true
        fadeInMs = min(5000, max(0, bgm["fadeInMs"] as? Int ?? 800))
        fadeOutMs = min(5000, max(0, bgm["fadeOutMs"] as? Int ?? 1200))
        duckingEnabled = enabled
        let duck = board["ducking"] as? [String: Any] ?? board
        duckBgm = duck["duckBgm"] as? Bool ?? true
        var volumes = se["padVolumes"] as? [String: Any] ?? [:]
        for pad in se["pads"] as? [[String: Any]] ?? [] {
            if let id = pad["id"] as? String { volumes[id] = pad["volume"] }
        }
        for (id, v) in volumes where id.range(of: #"\Apad-(se|user)-[a-z0-9-]{1,48}\z"#, options: .regularExpression) != nil {
            padVolumes[id] = volume(v, 1)
        }
    }
}


extension BroadcastSoundboardConfiguration {
    var payload: [String: Any] {
        ["bgm": ["volume": bgmVolume, "muted": bgmMuted, "loop": loop, "fadeInMs": fadeInMs, "fadeOutMs": fadeOutMs],
         "se": ["volume": seVolume, "muted": seMuted, "padVolumes": padVolumes], "duckBgm": duckBgm,
         "revision": revision, "panicEpoch": panicEpoch]
    }
}
