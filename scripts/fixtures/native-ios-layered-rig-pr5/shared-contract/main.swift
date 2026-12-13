// PR 5 acceptance harness — SPEC §7.5 (shared iOS contract: digest, source payload, selection, pose channel).
// Compiled together with BroadcastLayeredRigPackageContract / PackageDigest / SourcePayload / PoseChannel.
// argv[1] = context JSON written by native-ios-layered-rig-shared-contract.test.mjs.
// Output: exactly one line per case, `PASS <id>` or `FAIL <id> <detail>`.
import Foundation

typealias Contract = BroadcastLayeredRigPackageContract
typealias Payload = BroadcastLayeredRigSourcePayload
typealias Digest = BroadcastLayeredRigPackageDigest
typealias Pose = BroadcastLayeredRigPoseValues
typealias Sample = BroadcastLayeredRigPoseSample
typealias Receiver = BroadcastLayeredRigPoseReceiver

struct Failure: Error { let detail: String }

func ensure(_ condition: @autoclosure () -> Bool, _ message: @autoclosure () -> String) throws {
    if !condition() { throw Failure(detail: message()) }
}

func emit(_ line: String) {
    FileHandle.standardOutput.write(Data((line + "\n").utf8))
}

func singleLine(_ text: String) -> String {
    text.replacingOccurrences(of: "\r", with: " ").replacingOccurrences(of: "\n", with: " ")
}

func report(_ id: String, _ body: () throws -> Void) {
    do {
        try body()
        emit("PASS \(id)")
    } catch let failure as Failure {
        emit("FAIL \(id) \(singleLine(failure.detail))")
    } catch {
        emit("FAIL \(id) unexpected error: \(singleLine(String(describing: error)))")
    }
}

func die(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(2)
}

func loadJSON(_ path: String) -> [String: Any] {
    guard let data = FileManager.default.contents(atPath: path),
          let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
        die("cannot read JSON at \(path)")
    }
    return object
}

guard CommandLine.arguments.count >= 2 else { die("usage: harness <context.json>") }
let context = loadJSON(CommandLine.arguments[1])
guard let fixturePath = context["fixture"] as? String,
      let scratchPath = context["scratch"] as? String,
      let packagePath = context["package"] as? String,
      let expectedDigest = context["expectedDigest"] as? String else {
    die("context is missing fixture / scratch / package / expectedDigest")
}
let fixture = loadJSON(fixturePath)
let scratch = URL(fileURLWithPath: scratchPath, isDirectory: true)
let fm = FileManager.default
let fileNames: [String] = ["rig.json"] + Contract.layerIds.map { $0 + ".png" }
var scratchCounter = 0

func number(_ value: Any?) -> Double? { (value as? NSNumber)?.doubleValue }

func readFiles(_ directory: String) throws -> [(name: String, bytes: Data)] {
    try fileNames.map { name in
        (name: name, bytes: try Data(contentsOf: URL(fileURLWithPath: directory).appendingPathComponent(name)))
    }
}

func copyPackage() throws -> URL {
    scratchCounter += 1
    let destination = scratch.appendingPathComponent("copy-\(scratchCounter)", isDirectory: true)
    try fm.copyItem(at: URL(fileURLWithPath: packagePath, isDirectory: true), to: destination)
    return destination
}

func components(_ pose: Pose) -> [Double] {
    [pose.headYaw, pose.headPitch, pose.headRoll, pose.mouthOpen, pose.blinkL, pose.blinkR, pose.breathing]
}

func ensureScaled(_ actual: Pose, of base: Pose, by factor: Double, _ label: String) throws {
    let got = components(actual)
    let want = components(base).map { $0 * factor }
    for index in 0..<got.count {
        try ensure(abs(got[index] - want[index]) <= 1e-9, "\(label): component \(index) got \(got[index]) want \(want[index])")
    }
}

func ensurePose(_ actual: Pose, matches wanted: [String: Any], _ label: String) throws {
    let pairs: [(String, Double)] = [
        ("headYaw", actual.headYaw), ("headPitch", actual.headPitch), ("headRoll", actual.headRoll),
        ("mouthOpen", actual.mouthOpen), ("blinkL", actual.blinkL), ("blinkR", actual.blinkR),
        ("breathing", actual.breathing)
    ]
    for (key, value) in pairs {
        guard let expected = number(wanted[key]) else { throw Failure(detail: "\(label): fixture lacks \(key)") }
        try ensure(abs(value - expected) <= 1e-12, "\(label): \(key) got \(value) want \(expected)")
    }
}

// ---------------------------------------------------------------- digest (SW-D*)

report("SW-D1") {
    let files = try readFiles(packagePath)
    let digest = Digest.digest(files: files)
    try ensure(digest == expectedDigest, "in-memory digest \(String(describing: digest)) != node reference \(expectedDigest)")
    try ensure(expectedDigest.count == 64, "node reference is not 64 hex digits")
}

report("SW-D2") {
    var files = try readFiles(packagePath)
    let base = Digest.digest(files: files)
    try ensure(base != nil, "base digest is nil")
    var rig = files[0].bytes
    rig[0] ^= 0x01
    files[0].bytes = rig
    let changed = Digest.digest(files: files)
    try ensure(changed != nil, "digest of a flipped rig.json is nil")
    try ensure(changed != base, "digest did not change after flipping one byte of rig.json")
}

report("SW-D3") {
    var files = try readFiles(packagePath)
    let base = Digest.digest(files: files)
    try ensure(files[1].bytes != files[2].bytes, "fixture PNGs 1 and 2 are identical")
    let first = files[1].bytes
    files[1].bytes = files[2].bytes
    files[2].bytes = first
    let swapped = Digest.digest(files: files)
    try ensure(base != nil && swapped != nil, "digest is nil")
    try ensure(swapped != base, "digest did not change after swapping two PNG contents")
}

report("SW-D4") {
    let files = try readFiles(packagePath)
    let base = Digest.digest(files: files)
    for index in [0, 1, 7] {
        var shifted = files
        guard let moved = shifted[index].bytes.last else { throw Failure(detail: "file \(index) is empty") }
        shifted[index].bytes.removeLast()
        shifted[index + 1].bytes.insert(moved, at: 0)
        let digest = Digest.digest(files: shifted)
        try ensure(digest != nil, "digest of shifted files (\(index)) is nil")
        try ensure(digest != base, "moving the last byte of file \(index) into file \(index + 1) kept the digest")
    }
}

report("SW-D5") {
    let files = try readFiles(packagePath)
    var reordered = files
    reordered.swapAt(1, 2)
    try ensure(Digest.digest(files: reordered) == nil, "reordered files produced a digest")
    try ensure(Digest.digest(files: Array(files.dropLast())) == nil, "20 files produced a digest")
    var extra = files
    extra.append((name: "extra.png", bytes: Data([1])))
    try ensure(Digest.digest(files: extra) == nil, "22 files produced a digest")
    var renamed = files
    renamed[3].name = "other.png"
    try ensure(Digest.digest(files: renamed) == nil, "a renamed file produced a digest")
    try ensure(Digest.digest(files: []) == nil, "an empty list produced a digest")
}

report("SW-D6") {
    let memory = Digest.digest(files: try readFiles(packagePath))
    let adapter = Digest.digest(directoryAtPath: packagePath)
    try ensure(adapter.code == nil, "adapter returned code \(String(describing: adapter.code))")
    try ensure(adapter.digest != nil, "adapter returned no digest")
    try ensure(adapter.digest == memory, "adapter digest differs from the in-memory digest")
    try ensure(adapter.digest == expectedDigest, "adapter digest differs from the node reference")
}

report("SW-D7") {
    let copy = try copyPackage()
    scratchCounter += 1
    let outside = scratch.appendingPathComponent("outside-\(scratchCounter).png")
    try fm.copyItem(at: copy.appendingPathComponent("face.png"), to: outside)
    try fm.removeItem(at: copy.appendingPathComponent("face.png"))
    try fm.createSymbolicLink(atPath: copy.appendingPathComponent("face.png").path, withDestinationPath: outside.path)
    let result = Digest.digest(directoryAtPath: copy.path)
    try ensure(result.digest == nil, "a symlinked PNG still produced a digest")
    try ensure(result.code == "E_FS_SYMLINK", "code was \(String(describing: result.code))")
}

report("SW-D8") {
    let arbitrary = [expectedDigest, String(repeating: "f", count: 64), String(repeating: "0", count: 64)]
    for digest in arbitrary {
        let id = Digest.packageID(forDigest: digest)
        try ensure(id == "rig-" + digest, "package id was \(id)")
        try ensure(id.count == 68, "package id length \(id.count)")
        try ensure(Payload.isValidPackageID(id), "package id \(id) does not satisfy the id pattern")
    }
    try ensure(Digest.packageIDPrefix == "rig-", "prefix constant")
    try ensure(Digest.domainTag == "mlc-layered-rig-package-v1\n" && Digest.domainTag.utf8.count == 27, "domain tag constant")
}

// ---------------------------------------------------------------- payload (SW-P*)

report("SW-P0") {
    let keys = (fixture["poseKeys"] as? [String]) ?? []
    try ensure(keys.count == 8, "fixture poseKeys count \(keys.count)")
    try ensure(Payload.poseKeys == keys, "poseKeys \(Payload.poseKeys) != fixture \(keys)")
    try ensure(Payload.packageIDPattern == (fixture["packageIdPattern"] as? String), "package id pattern mismatch")
    try ensure(Payload.packageHashPattern == (fixture["packageHashPattern"] as? String), "package hash pattern mismatch")
    try ensure(Payload.kind == "layered-rig", "kind")
    try ensure(Payload.packageDirectoryError == "E_RIG_PAYLOAD_PACKAGE_DIR", "directory error constant")
    try ensure(Payload.packageHashError == "E_RIG_PAYLOAD_PACKAGE_HASH", "hash error constant")
}

for payloadCase in (fixture["payloadCases"] as? [[String: Any]]) ?? [] {
    guard let id = payloadCase["id"] as? String else { die("payload case without id") }
    report("SW-P:\(id)") {
        guard let payload = payloadCase["payload"] as? [String: Any],
              let want = payloadCase["expect"] as? [String: Any] else {
            throw Failure(detail: "malformed fixture case")
        }
        let wantValid = (want["valid"] as? Bool) ?? false
        switch Payload.parse(payload) {
        case .invalid(let code):
            try ensure(!wantValid, "expected valid, got invalid(\(code))")
            try ensure(code == (want["code"] as? String), "code \(code) != \(String(describing: want["code"]))")
        case .valid(let binding, let pose, let invalidPoseFields):
            try ensure(wantValid, "expected invalid(\(String(describing: want["code"]))), got valid")
            try ensure(binding.packageID == (want["packageID"] as? String), "packageID \(binding.packageID)")
            if let wantedHash = want["packageHash"] as? String {
                try ensure(binding.packageHash == wantedHash, "packageHash \(String(describing: binding.packageHash))")
            } else {
                try ensure(binding.packageHash == nil, "packageHash \(String(describing: binding.packageHash)) should be nil")
            }
            guard let wantedPose = want["pose"] as? [String: Any] else { throw Failure(detail: "fixture lacks pose") }
            try ensurePose(pose, matches: wantedPose, "pose")
            let wantedInvalid = (want["invalidPoseFields"] as? [String]) ?? []
            try ensure(invalidPoseFields == wantedInvalid, "invalidPoseFields \(invalidPoseFields) != \(wantedInvalid)")
        }
    }
}

report("SW-P90") {
    let payload: [String: Any] = [
        "packageDirectory": "rig-a",
        "headYaw": NSNumber(value: Double.nan),
        "headPitch": NSNumber(value: -Double.infinity),
        "mouthOpen": NSNumber(value: Double.infinity),
        "breathing": NSNumber(value: 0.5)
    ]
    guard case .valid(_, let pose, let invalid) = Payload.parse(payload) else {
        throw Failure(detail: "non-finite pose values invalidated the whole payload")
    }
    try ensure(pose.headYaw == 0 && pose.headPitch == 0 && pose.mouthOpen == 0, "non-finite values were not zeroed: \(pose)")
    try ensure(pose.breathing == 0.5, "finite sibling value changed")
    try ensure(invalid == ["headYaw", "headPitch", "mouthOpen"], "invalidPoseFields \(invalid)")
    let direct = Payload.parsePose([
        "headRoll": NSNumber(value: Double.nan), "blinkL": NSNumber(value: Double.infinity), "blinkR": NSNumber(value: 0.25)
    ])
    try ensure(direct.pose.headRoll == 0 && direct.pose.blinkL == 0 && direct.pose.blinkR == 0.25, "parsePose zeroing: \(direct.pose)")
    try ensure(direct.invalidPoseFields == ["headRoll", "blinkL"], "parsePose invalid fields \(direct.invalidPoseFields)")
}

report("SW-P91") {
    for candidate in ["ｒｉｇ", "rig\u{0301}", "リグ", "ｒｉｇ-a", "rig-é"] {
        try ensure(!Payload.isValidPackageID(candidate), "\(candidate.unicodeScalars.map { $0.value }) was accepted")
    }
    try ensure(Payload.isValidPackageID("rig"), "plain ASCII id was rejected")
}

report("SW-P92") {
    let root = scratch.appendingPathComponent("layered-rig-packages", isDirectory: true)
    try ensure(BroadcastLayeredRigPackageReferencePolicy.rootDirectoryName == "layered-rig-packages", "root name constant")
    let derived = BroadcastLayeredRigPackageReferencePolicy.packagesRoot(sceneAssetsDirectory: scratch)
    try ensure(derived.lastPathComponent == "layered-rig-packages", "derived root \(derived.path)")
    try ensure(derived.deletingLastPathComponent().path == scratch.path, "derived root is not directly under the scene assets directory")
    let valid = ["rig-a", "rig-" + String(repeating: "a", count: 64), String(repeating: "a", count: 96)]
    for id in valid {
        guard let resolved = BroadcastLayeredRigPackageReferencePolicy.resolve(packageID: id, packagesRoot: root) else {
            throw Failure(detail: "valid id \(id) did not resolve")
        }
        try ensure(resolved.path == root.path + "/" + id, "resolved \(resolved.path)")
    }
    let invalid = ["", "..", ".", "a/b", "rig-a/", "/rig-a", " rig-a", String(repeating: "a", count: 97), "rig\u{0}a"]
    for id in invalid {
        try ensure(BroadcastLayeredRigPackageReferencePolicy.resolve(packageID: id, packagesRoot: root) == nil,
                   "invalid id \(id.unicodeScalars.map { $0.value }) resolved")
    }
}

// ---------------------------------------------------------------- selection (SW-N:*)

for selectionCase in (fixture["selectionCases"] as? [[String: Any]]) ?? [] {
    guard let id = selectionCase["id"] as? String else { die("selection case without id") }
    report("SW-N:\(id)") {
        guard let rawNodes = selectionCase["nodes"] as? [[String: Any]],
              let want = selectionCase["expect"] as? [String: Any] else {
            throw Failure(detail: "malformed fixture case")
        }
        var nodes: [BroadcastLayeredRigNodeRef] = []
        for (index, raw) in rawNodes.enumerated() {
            let nodeID = (raw["id"] as? String) ?? "node-\(index)"
            let order = (raw["order"] as? NSNumber)?.intValue ?? index
            nodes.append(BroadcastLayeredRigNodeRef(index: index, id: nodeID, kind: (raw["kind"] as? String) ?? "", order: order))
        }
        let selection = BroadcastLayeredRigSceneSelection.select(nodes)
        let wantedID = want["activeID"] as? String
        try ensure(selection.activeID == wantedID, "activeID \(String(describing: selection.activeID)) != \(String(describing: wantedID))")
        try ensure(selection.sourceCount == (want["sourceCount"] as? Int), "sourceCount \(selection.sourceCount)")
        try ensure(selection.ignoredSourceCount == (want["ignoredSourceCount"] as? Int), "ignoredSourceCount \(selection.ignoredSourceCount)")
        if let wantedID {
            guard let activeIndex = selection.activeIndex, nodes.indices.contains(activeIndex) else {
                throw Failure(detail: "activeIndex missing or out of range")
            }
            try ensure(nodes[activeIndex].id == wantedID, "activeIndex points at \(nodes[activeIndex].id)")
        } else {
            try ensure(selection.activeIndex == nil, "activeIndex should be nil")
        }
    }
}

// ---------------------------------------------------------------- pose channel (SW-C*)

func seedPose(_ s: Double) -> Pose {
    Pose(headYaw: s, headPitch: -s / 2, headRoll: s / 4, mouthOpen: s, blinkL: s / 2, blinkR: s / 4, breathing: s / 8)
}

let fallbackPose = seedPose(0.125)

func makeSample(handoff: String = "h1", session: String = "s1", started: Int64 = 1000, seq: Int64,
                source: String = "src", pose: Pose) -> Sample {
    Sample(handoffID: handoff, sessionID: session, sessionStartedAtMs: started, sequence: seq,
           sourceID: source, pose: pose, invalidPoseFields: [])
}

func newReceiver() -> Receiver { Receiver(handoffID: "h1") }

report("SW-C1") {
    let sample = Sample(handoffID: "h1", sessionID: "s1", sessionStartedAtMs: 1_700_000_000_123, sequence: 9_000_000_000,
                        sourceID: "src", pose: seedPose(0.75), invalidPoseFields: [])
    let wire = sample.encode()
    try ensure(Set(wire.keys) == ["schemaVersion", "handoffId", "sessionId", "sourceId", "sessionStartedAt", "sequence", "pose"],
               "wire keys \(wire.keys.sorted())")
    let poseWire = wire["pose"] as? [String: Any]
    try ensure(Set((poseWire ?? [:]).keys) == ["headYaw", "headPitch", "headRoll", "mouthOpen", "blinkL", "blinkR", "breathing"],
               "pose wire keys \((poseWire ?? [:]).keys.sorted())")
    try ensure(Sample.decode(wire) == sample, "decode(encode(sample)) differs")
    for format in [PropertyListSerialization.PropertyListFormat.binary, .xml] {
        try ensure(PropertyListSerialization.propertyList(wire, isValidFor: format), "wire is not plist compatible (\(format))")
        let data = try PropertyListSerialization.data(fromPropertyList: wire, format: format, options: 0)
        let back = try PropertyListSerialization.propertyList(from: data, options: [], format: nil)
        try ensure(Sample.decode(back) == sample, "decode after plist round trip (\(format)) differs")
    }
}

report("SW-C2") {
    var receiver = newReceiver()
    for (offset, seq) in [Int64(1), 2, 5].enumerated() {
        let outcome = receiver.offer(makeSample(seq: seq, pose: seedPose(0.5)).encode(), nowMs: UInt64(100 + offset))
        try ensure(outcome == .accepted, "sequence \(seq) outcome \(outcome)")
    }
    try ensure(receiver.acceptedCount == 3, "acceptedCount \(receiver.acceptedCount)")
    try ensure(receiver.lastSequence == 5, "lastSequence \(receiver.lastSequence)")
    try ensure(receiver.rejectedCount == 0, "rejectedCount \(receiver.rejectedCount)")
}

report("SW-C3") {
    var receiver = newReceiver()
    let wire = makeSample(seq: 2, pose: seedPose(0.8)).encode()
    try ensure(receiver.offer(wire, nowMs: 1000) == .accepted, "first offer")
    for step in 1..<10 {
        let outcome = receiver.offer(wire, nowMs: 1000 + UInt64(step) * 100)
        try ensure(outcome == .duplicate, "repeat \(step) outcome \(outcome)")
    }
    try ensure(receiver.acceptedCount == 1 && receiver.rejectedCount == 0 && receiver.lastSequence == 2 &&
               receiver.invalidPoseFieldCount == 0, "counters changed")
    let held = receiver.resolve(activeSourceID: "src", fallback: fallbackPose, nowMs: 2000)
    try ensure(held.pose == seedPose(0.8) && !held.stale, "acceptance time moved: pose at +1000ms \(held)")
    let ramp = receiver.resolve(activeSourceID: "src", fallback: fallbackPose, nowMs: 2150)
    try ensure(ramp.stale, "not stale at +1150ms; duplicates refreshed the accept time")
    try ensureScaled(ramp.pose, of: seedPose(0.8), by: 0.5, "ramp")
}

report("SW-C4") {
    var receiver = newReceiver()
    try ensure(receiver.offer(makeSample(seq: 5, pose: seedPose(0.6)).encode(), nowMs: 100) == .accepted, "sequence 5")
    let older = makeSample(seq: 3, pose: seedPose(0.2)).encode()
    for attempt in 1...3 {
        let outcome = receiver.offer(older, nowMs: 100 + UInt64(attempt))
        try ensure(outcome == .rejected("sequence"), "attempt \(attempt) outcome \(outcome)")
    }
    try ensure(receiver.rejectedCount == 1, "rejectedCount \(receiver.rejectedCount)")
    try ensure(receiver.acceptedCount == 1 && receiver.lastSequence == 5, "accepted state changed")
    let resolved = receiver.resolve(activeSourceID: "src", fallback: fallbackPose, nowMs: 200)
    try ensure(resolved.pose == seedPose(0.6) && !resolved.stale, "pose is not that of sequence 5")
}

report("SW-C5") {
    var receiver = newReceiver()
    let outcome = receiver.offer(makeSample(handoff: "other", seq: 1, pose: seedPose(0.5)).encode(), nowMs: 100)
    try ensure(outcome == .rejected("handoff"), "outcome \(outcome)")
    try ensure(receiver.acceptedCount == 0, "acceptedCount \(receiver.acceptedCount)")
    let resolved = receiver.resolve(activeSourceID: "src", fallback: fallbackPose, nowMs: 100)
    try ensure(resolved.pose == fallbackPose && !resolved.stale, "rejected sample influenced the pose")
}

report("SW-C6") {
    var receiver = newReceiver()
    try ensure(receiver.offer(makeSample(session: "s1", started: 1000, seq: 5, pose: seedPose(0.3)).encode(), nowMs: 100) == .accepted, "s1")
    let next = receiver.offer(makeSample(session: "s2", started: 2000, seq: 1, pose: seedPose(0.7)).encode(), nowMs: 200)
    try ensure(next == .accepted, "newer session outcome \(next)")
    try ensure(receiver.lastSequence == 1, "sequence was not restarted: \(receiver.lastSequence)")
    try ensure(receiver.offer(makeSample(session: "s2", started: 2000, seq: 2, pose: seedPose(0.9)).encode(), nowMs: 300) == .accepted,
               "sequence 2 of the new session")
    let sameStart = receiver.offer(makeSample(session: "s3", started: 2000, seq: 1, pose: seedPose(0.4)).encode(), nowMs: 400)
    try ensure(sameStart == .accepted, "equal start time outcome \(sameStart)")
    let resolved = receiver.resolve(activeSourceID: "src", fallback: fallbackPose, nowMs: 400)
    try ensure(resolved.pose == seedPose(0.4), "pose is not from the latest session")
}

report("SW-C7") {
    var receiver = newReceiver()
    try ensure(receiver.offer(makeSample(session: "s2", started: 2000, seq: 3, pose: seedPose(0.7)).encode(), nowMs: 100) == .accepted, "s2")
    let older = receiver.offer(makeSample(session: "s0", started: 500, seq: 99, pose: seedPose(0.1)).encode(), nowMs: 200)
    try ensure(older == .rejected("session"), "older session outcome \(older)")
    let resolved = receiver.resolve(activeSourceID: "src", fallback: fallbackPose, nowMs: 200)
    try ensure(resolved.pose == seedPose(0.7), "older session influenced the pose")
}

report("SW-C8") {
    let valid = makeSample(seq: 1, pose: seedPose(0.5)).encode()
    var cases: [(String, Any?)] = []
    for key in ["schemaVersion", "handoffId", "sessionId", "sourceId", "sessionStartedAt", "sequence", "pose"] {
        var broken = valid
        broken.removeValue(forKey: key)
        cases.append(("missing \(key)", broken))
    }
    func mutated(_ key: String, _ value: Any) -> [String: Any] {
        var broken = valid
        broken[key] = value
        return broken
    }
    cases.append(("sequence 0", mutated("sequence", Int64(0))))
    cases.append(("sequence negative", mutated("sequence", Int64(-4))))
    cases.append(("sequence string", mutated("sequence", "1")))
    cases.append(("schemaVersion 2", mutated("schemaVersion", 2)))
    cases.append(("schemaVersion string", mutated("schemaVersion", "1")))
    cases.append(("handoffId number", mutated("handoffId", 5)))
    cases.append(("sessionId empty", mutated("sessionId", "")))
    cases.append(("sourceId empty", mutated("sourceId", "")))
    cases.append(("sessionId 129 chars", mutated("sessionId", String(repeating: "s", count: 129))))
    cases.append(("sessionStartedAt negative", mutated("sessionStartedAt", Int64(-1))))
    cases.append(("pose not a dictionary", mutated("pose", "x")))
    cases.append(("raw string", "string"))
    cases.append(("raw array", [1, 2, 3]))
    cases.append(("raw empty dictionary", [String: Any]()))
    cases.append(("raw number", 5))
    for (label, raw) in cases {
        var receiver = newReceiver()
        let outcome = receiver.offer(raw, nowMs: 100)
        try ensure(outcome == .rejected("schema"), "\(label): outcome \(outcome)")
        try ensure(receiver.acceptedCount == 0, "\(label): accepted")
    }
}

report("SW-C9") {
    var receiver = newReceiver()
    _ = receiver.offer(makeSample(seq: 4, pose: seedPose(0.5)).encode(), nowMs: 100)
    let before = (receiver.acceptedCount, receiver.rejectedCount, receiver.lastSequence, receiver.invalidPoseFieldCount)
    let outcome = receiver.offer(nil, nowMs: 200)
    try ensure(outcome == .none, "outcome \(outcome)")
    let after = (receiver.acceptedCount, receiver.rejectedCount, receiver.lastSequence, receiver.invalidPoseFieldCount)
    try ensure(before == after, "counters changed: \(before) -> \(after)")
    var fresh = newReceiver()
    try ensure(fresh.offer(nil, nowMs: 0) == .none, "fresh receiver outcome")
    try ensure(fresh.rejectedCount == 0 && fresh.acceptedCount == 0, "fresh receiver counters")
}

report("SW-C10") {
    var receiver = newReceiver()
    let before = receiver.resolve(activeSourceID: "src", fallback: fallbackPose, nowMs: 5000)
    try ensure(before.pose == fallbackPose && !before.stale, "before any sample: \(before)")
    try ensure(receiver.offer(makeSample(seq: 1, pose: seedPose(0.9)).encode(), nowMs: 5000) == .accepted, "accept")
    let other = receiver.resolve(activeSourceID: "other", fallback: fallbackPose, nowMs: 5000)
    try ensure(other.pose == fallbackPose && !other.stale, "another source: \(other)")
    let none = receiver.resolve(activeSourceID: nil, fallback: fallbackPose, nowMs: 5000)
    try ensure(none.pose == fallbackPose && !none.stale, "nil source: \(none)")
    let late = receiver.resolve(activeSourceID: "other", fallback: fallbackPose, nowMs: 90_000)
    try ensure(late.pose == fallbackPose && !late.stale, "another source long after: \(late)")
}

report("SW-C11") {
    var receiver = newReceiver()
    try ensure(receiver.offer(makeSample(seq: 1, pose: seedPose(0.9)).encode(), nowMs: 1000) == .accepted, "accept")
    for now in [UInt64(1000), 1500, 2000] {
        let resolved = receiver.resolve(activeSourceID: "src", fallback: fallbackPose, nowMs: now)
        try ensure(resolved.pose == seedPose(0.9) && !resolved.stale, "at \(now): \(resolved)")
    }
}

report("SW-C12") {
    var receiver = newReceiver()
    try ensure(receiver.offer(makeSample(seq: 1, pose: seedPose(0.8)).encode(), nowMs: 1000) == .accepted, "accept")
    let half = receiver.resolve(activeSourceID: "src", fallback: fallbackPose, nowMs: 2150)
    try ensure(half.stale, "+1150ms should be stale")
    try ensureScaled(half.pose, of: seedPose(0.8), by: 0.5, "+1150ms")
    for now in [UInt64(2300), 6000] {
        let neutral = receiver.resolve(activeSourceID: "src", fallback: fallbackPose, nowMs: now)
        try ensure(neutral.stale, "at \(now) should be stale")
        try ensure(components(neutral.pose).allSatisfy { $0 == 0 }, "at \(now) pose \(neutral.pose) is not neutral")
    }
    let quarter = receiver.resolve(activeSourceID: "src", fallback: fallbackPose, nowMs: 2075)
    try ensureScaled(quarter.pose, of: seedPose(0.8), by: 0.75, "+1075ms")
}

report("SW-C13") {
    var receiver = newReceiver()
    try ensure(receiver.offer(makeSample(seq: 1, pose: seedPose(0.8)).encode(), nowMs: 1000) == .accepted, "first accept")
    let neutral = receiver.resolve(activeSourceID: "src", fallback: fallbackPose, nowMs: 5000)
    try ensure(neutral.stale && components(neutral.pose).allSatisfy { $0 == 0 }, "not neutral before the new sample")
    try ensure(receiver.offer(makeSample(seq: 2, pose: seedPose(0.4)).encode(), nowMs: 6000) == .accepted, "newer sequence")
    let resumed = receiver.resolve(activeSourceID: "src", fallback: fallbackPose, nowMs: 6000)
    try ensure(resumed.pose == seedPose(0.4) && !resumed.stale, "resumed: \(resumed)")
    let later = receiver.resolve(activeSourceID: "src", fallback: fallbackPose, nowMs: 7000)
    try ensure(later.pose == seedPose(0.4) && !later.stale, "within the stale threshold of the new sample: \(later)")
}

report("SW-C14") {
    var receiver = newReceiver()
    let source = Pose(headYaw: 0.5, headPitch: 0.25, headRoll: 0.125, mouthOpen: 0.75, blinkL: 0.5, blinkR: 0.5, breathing: 0.5)
    var wire = makeSample(seq: 1, pose: source).encode()
    var poseWire = (wire["pose"] as? [String: Any]) ?? [:]
    try ensure(!poseWire.isEmpty, "encoded sample has no pose dictionary")
    poseWire["headYaw"] = "0.5"
    poseWire["mouthOpen"] = true
    wire["pose"] = poseWire
    try ensure(receiver.offer(wire, nowMs: 1000) == .accepted, "sample with invalid numbers was not accepted")
    try ensure(receiver.invalidPoseFieldCount == 2, "invalidPoseFieldCount \(receiver.invalidPoseFieldCount)")
    let resolved = receiver.resolve(activeSourceID: "src", fallback: fallbackPose, nowMs: 1000)
    try ensure(resolved.pose.headYaw == 0 && resolved.pose.mouthOpen == 0, "invalid values were not zeroed: \(resolved.pose)")
    try ensure(resolved.pose.headPitch == 0.25 && resolved.pose.headRoll == 0.125 && resolved.pose.breathing == 0.5,
               "valid siblings changed: \(resolved.pose)")
}

report("SW-C15") {
    try ensure(BroadcastLayeredRigPoseChannel.defaultsKey == "MobileLiveCaster.layeredRigPose.v1", "defaults key")
    try ensure(BroadcastLayeredRigPoseChannel.schemaVersion == 1, "schema version")
    let defaults = Receiver(handoffID: "h")
    try ensure(defaults.acceptedCount == 0 && defaults.rejectedCount == 0 && defaults.invalidPoseFieldCount == 0, "initial counters")
}
