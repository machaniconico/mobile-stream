/**
 * R3 S7 independent acceptance tests: Feature 2 Phase 2 iOS (SPEC 7.2, TR2-IOS-01..14).
 *
 * The two Swift sources below must compile together with the macOS SDK, so they import only
 * Foundation (no UIKit / ReplayKit / AVFoundation). Both belong to the app and/or extension targets.
 * Items the SPEC leaves open are fixed here.
 *
 * ios/MobileLiveCaster/LiveCasterTestRecordingClipStore.swift   (host + extension target)
 *   final class LiveCasterTestRecordingClipStore {
 *     init(cachesDirectory: URL)                        // files live in <caches>/test-recordings/
 *     static func cachesDirectory(inContainer: URL) -> URL   // <container>/Library/Caches
 *     func begin(clipId: String) -> URL?                // <id>.mp4.part (not created); deletes other clips
 *     func commit(clipId: String, maxBytes: Int) -> Bool     // .part -> <id>.mp4 when size is 1...maxBytes
 *     func fileURL(clipId: String) -> URL?              // committed <id>.mp4 only
 *     func delete(clipId: String) -> Bool
 *     func purgeAll()
 *   }
 *   enum LiveCasterTestRecordingPlayerSource {
 *     static func resolve(store: LiveCasterTestRecordingClipStore, clipId: String?) -> URL?
 *   }
 *
 * ios/MobileLiveCasterBroadcastUpload/BroadcastTestRecordingSession.swift
 *   enum BroadcastHandoffRoute: Equatable { case live, testRecording, rejected }
 *   enum BroadcastHandoffDispatcher {
 *     // no "mode" -> live; "test-recording" -> testRecording; anything else -> rejected (neither closure)
 *     static func dispatch(_ handoff: [String: Any], live: () -> Void,
 *                          testRecording: () -> Void) -> BroadcastHandoffRoute
 *   }
 *   enum BroadcastTestRecordingStopPolicy {
 *     static func evaluate(elapsedMs: Int, writtenBytes: Int, durationMs: Int, maxBytes: Int) -> String?
 *   }
 *   protocol BroadcastTestRecordingWriter: AnyObject {      // AVAssetWriter adapter lives elsewhere
 *     var isReadyForVideo: Bool { get }
 *     var writtenBytes: Int { get }
 *     func start(outputURL: URL) -> Bool
 *     func appendVideo(_ sample: Any?, ptsMs: Int) -> Bool  // false = writer failed
 *     func finish() -> Bool
 *     func cancel()
 *   }
 *   final class BroadcastTestRecordingSession {
 *     static let maxPendingFrames: Int
 *     init(store: LiveCasterTestRecordingClipStore, writer: BroadcastTestRecordingWriter,
 *          usableBytes: @escaping () -> Int, clock: @escaping () -> Int)
 *     var droppedFrames: Int { get }
 *     var pendingFrameCount: Int { get }
 *     func start(requestJSON: String) -> String?        // nil = accepted ("recording"); purges first
 *     func appendVideo(_ sample: Any?, ptsMs: Int)      // elapsed = ptsMs - first ptsMs
 *     func stop(commandJSON: String) -> String?
 *     func abort(commandJSON: String) -> String?        // adopts the command epoch
 *     func discard(commandJSON: String) -> String?
 *     func broadcastFinished()
 *     func stateJSON() -> String                        // LocalTestRecordingState, "ios-assetwriter"
 *   }
 *
 * The session source must not mention publishers, credentials, stream keys or RTMP at all.
 * The player is exposed as the React Native view "LiveCasterTestRecordingPlayerView" whose only
 * exported view property is `clipId`.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
const storePath = `${host}/LiveCasterTestRecordingClipStore.swift`;
const sessionPath = `${extension}/BroadcastTestRecordingSession.swift`;
const productionSources = [storePath, sessionPath];
const read = (path) => readFileSync(join(workspace, path), "utf8");
const sourcesIn = (directory, pattern = /\.(swift|m)$/) =>
  readdirSync(join(workspace, directory))
    .filter((name) => pattern.test(name))
    .map((name) => ({ name, text: read(`${directory}/${name}`) }));

const harness = String.raw`import Foundation

func require(_ condition: @autoclosure () -> Bool, _ message: String, line: UInt = #line) {
    if !condition() {
        fputs("FAILED (line \(line)): \(message)\n", stderr)
        exit(1)
    }
}

let maxBytes = 209_715_200
let margin = 67_108_864

func temporaryDirectory() -> URL {
    let url = FileManager.default.temporaryDirectory.appendingPathComponent("tr2-" + UUID().uuidString)
    try! FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    return url
}

func files(under root: URL) -> [String] {
    (FileManager.default.enumerator(atPath: root.path)?.allObjects as? [String] ?? []).filter {
        var isDirectory: ObjCBool = false
        _ = FileManager.default.fileExists(atPath: root.appendingPathComponent($0).path, isDirectory: &isDirectory)
        return !isDirectory.boolValue
    }.map { ($0 as NSString).lastPathComponent }.sorted()
}

func write(_ count: Int, to url: URL) { try! Data(repeating: 7, count: count).write(to: url) }

func commitClip(_ store: LiveCasterTestRecordingClipStore, _ id: String) {
    guard let part = store.begin(clipId: id) else { require(false, "begin \(id)"); return }
    write(4, to: part)
    require(store.commit(clipId: id, maxBytes: maxBytes), "commit \(id)")
}

final class FakeWriter: BroadcastTestRecordingWriter {
    var isReadyForVideo = true
    var writtenBytes = 0
    var startSucceeds = true
    var appendSucceeds = true
    var finishSucceeds = true
    var starts = 0
    var appends = 0
    var finishes = 0
    var cancels = 0
    private var output: URL?

    func start(outputURL: URL) -> Bool {
        starts += 1
        output = outputURL
        if startSucceeds { write(64, to: outputURL) }
        return startSucceeds
    }
    func appendVideo(_ sample: Any?, ptsMs: Int) -> Bool {
        appends += 1
        return appendSucceeds
    }
    func finish() -> Bool {
        finishes += 1
        return finishSucceeds
    }
    func cancel() { cancels += 1 }
}

func json(_ object: [String: Any]) -> String {
    String(data: try! JSONSerialization.data(withJSONObject: object), encoding: .utf8)!
}

func object(_ text: String) -> [String: Any] {
    try! JSONSerialization.jsonObject(with: Data(text.utf8)) as! [String: Any]
}

final class Harness {
    let caches = temporaryDirectory()
    let writer = FakeWriter()
    var usable = Int.max
    lazy var store = LiveCasterTestRecordingClipStore(cachesDirectory: caches)
    lazy var session = BroadcastTestRecordingSession(
        store: store, writer: writer, usableBytes: { [unowned self] in self.usable }, clock: { 1_000 })

    var state: [String: Any] { object(session.stateJSON()) }
    var status: String { state["status"] as? String ?? "" }
    var lastError: String? { state["lastError"] as? String }
    var stopReason: String? { state["stopReason"] as? String }
    var epoch: Int { state["epoch"] as? Int ?? -1 }
    var clip: [String: Any]? { state["clip"] as? [String: Any] }
    var files: [String] { recordedFiles(caches) }

    func requestObject(_ id: String, epoch: Int? = nil) -> [String: Any] {
        ["schemaVersion": 1, "clipId": id, "durationMs": 15_000, "epoch": epoch ?? self.epoch,
         "includeMic": false,
         "spec": ["width": 1280, "height": 720, "fps": 30, "videoBitrateKbps": 3500,
                  "audioBitrateKbps": 128, "maxBytes": maxBytes]]
    }
    func request(_ id: String, epoch: Int? = nil) -> String { json(requestObject(id, epoch: epoch)) }
    func record(_ id: String, line: UInt = #line) {
        let code = session.start(requestJSON: request(id))
        require(code == nil, "start \(id): \(code ?? "")", line: line)
        require(status == "recording", "recording, got \(status)", line: line)
    }
    func stop(_ id: String) -> String? {
        session.stop(commandJSON: json(["schemaVersion": 1, "clipId": id, "epoch": epoch, "reason": "user"]))
    }
    func abort(_ next: Int, _ reason: String) -> String? {
        session.abort(commandJSON: json(["schemaVersion": 1, "epoch": next, "reason": reason]))
    }
    func discard(_ id: String) -> String? {
        session.discard(commandJSON: json(["schemaVersion": 1, "clipId": id, "epoch": epoch]))
    }
}

// Harness.files shadows the global helper inside the class.
func recordedFiles(_ root: URL) -> [String] { files(under: root) }

let unsafeIds = ["", "../x", "tr-a/b-1", "tr-A-1", "tr-a-1\u{0}", "tr-" + String(repeating: "a", count: 17) + "-1",
                 "tr-a-" + String(repeating: "1", count: 9), "sb-se-x"]

var cases: [String: () -> Void] = [:]

cases["TR2-IOS-01"] = {
    let parent = temporaryDirectory()
    let caches = parent.appendingPathComponent("caches")
    try! FileManager.default.createDirectory(at: caches, withIntermediateDirectories: true)
    let sentinel = caches.appendingPathComponent("x")
    try! Data("keep".utf8).write(to: sentinel)
    let store = LiveCasterTestRecordingClipStore(cachesDirectory: caches)
    for id in unsafeIds {
        require(store.begin(clipId: id) == nil, "begin \(id)")
        require(!store.commit(clipId: id, maxBytes: maxBytes), "commit \(id)")
        require(store.fileURL(clipId: id) == nil, "fileURL \(id)")
        require(!store.delete(clipId: id), "delete \(id)")
    }
    require(files(under: parent) == ["x"], "nothing was written")
    require(store.begin(clipId: "tr-abc-1") != nil, "a valid id is accepted")

    let manager = FileManager.default
    let outside = temporaryDirectory()
    let target = outside.appendingPathComponent("tr-abc-1.mp4")
    try! Data("outside".utf8).write(to: target)

    let linkedCaches = temporaryDirectory()
    try! manager.createSymbolicLink(at: linkedCaches.appendingPathComponent("test-recordings"),
                                    withDestinationURL: outside)
    let linked = LiveCasterTestRecordingClipStore(cachesDirectory: linkedCaches)
    require(linked.begin(clipId: "tr-abc-2") == nil, "symlinked root: begin")
    require(linked.fileURL(clipId: "tr-abc-1") == nil, "symlinked root: open")
    require(!linked.delete(clipId: "tr-abc-1"), "symlinked root: delete")

    let fileCaches = temporaryDirectory()
    let root = fileCaches.appendingPathComponent("test-recordings")
    try! manager.createDirectory(at: root, withIntermediateDirectories: true)
    try! manager.createSymbolicLink(at: root.appendingPathComponent("tr-abc-1.mp4"), withDestinationURL: target)
    try! manager.createSymbolicLink(at: root.appendingPathComponent("tr-abc-3.mp4.part"), withDestinationURL: target)
    let fileStore = LiveCasterTestRecordingClipStore(cachesDirectory: fileCaches)
    require(fileStore.fileURL(clipId: "tr-abc-1") == nil, "symlinked file: open")
    require(!fileStore.delete(clipId: "tr-abc-1"), "symlinked file: delete")
    require(fileStore.begin(clipId: "tr-abc-3") == nil, "symlinked part: begin")
    require((try? String(contentsOf: target, encoding: .utf8)) == "outside", "outside file untouched")
}

cases["TR2-IOS-02"] = {
    let caches = temporaryDirectory()
    let store = LiveCasterTestRecordingClipStore(cachesDirectory: caches)
    for size in [0, 11] {
        let part = store.begin(clipId: "tr-abc-1")!
        require(part.lastPathComponent == "tr-abc-1.mp4.part", "part name")
        write(size, to: part)
        require(store.fileURL(clipId: "tr-abc-1") == nil, "not visible before commit")
        require(!store.commit(clipId: "tr-abc-1", maxBytes: 10), "size \(size) is rejected")
        require(files(under: caches).isEmpty, "no leftovers for size \(size)")
    }
    for size in [1, 10] {
        write(size, to: store.begin(clipId: "tr-abc-1")!)
        require(store.commit(clipId: "tr-abc-1", maxBytes: 10), "size \(size) commits")
        require(files(under: caches) == ["tr-abc-1.mp4"], "only the final file remains")
        require(store.delete(clipId: "tr-abc-1"), "delete")
    }
}

cases["TR2-IOS-03"] = {
    let container = temporaryDirectory()
    let caches = LiveCasterTestRecordingClipStore.cachesDirectory(inContainer: container)
    require(caches.standardizedFileURL.path == container.appendingPathComponent("Library/Caches").standardizedFileURL.path,
            "App Group caches directory")
    let store = LiveCasterTestRecordingClipStore(cachesDirectory: caches)
    commitClip(store, "tr-abc-1")
    require(store.fileURL(clipId: "tr-abc-1")!.deletingLastPathComponent().lastPathComponent == "test-recordings",
            "directory name")
    commitClip(store, "tr-abc-2")
    require(files(under: caches) == ["tr-abc-2.mp4"], "single clip")

    let root = caches.appendingPathComponent("test-recordings")
    write(3, to: root.appendingPathComponent("unknown.bin"))
    write(3, to: root.appendingPathComponent("tr-abc-3.mp4.part"))
    write(3, to: caches.appendingPathComponent("keep"))
    store.purgeAll()
    require(files(under: caches) == ["keep"], "purge clears only the recordings root")

    let h = Harness()
    let stale = h.caches.appendingPathComponent("test-recordings")
    try! FileManager.default.createDirectory(at: stale, withIntermediateDirectories: true)
    write(3, to: stale.appendingPathComponent("tr-old-1.mp4"))
    write(3, to: stale.appendingPathComponent("junk"))
    h.record("tr-new-1")
    require(h.files == ["tr-new-1.mp4.part"], "the extension purges when recording starts: \(h.files)")
}

cases["TR2-IOS-04"] = {
    let store = LiveCasterTestRecordingClipStore(cachesDirectory: temporaryDirectory())
    commitClip(store, "tr-abc-1")
    let url = store.fileURL(clipId: "tr-abc-1")!
    let values = try! URL(fileURLWithPath: url.path).resourceValues(forKeys: [.isExcludedFromBackupKey])
    require(values.isExcludedFromBackup == true, "the clip is excluded from backup")
}

cases["TR2-IOS-05"] = {
    var publishers = 0
    var credentialReads = 0
    var recordings = 0
    let h = Harness()
    let route = BroadcastHandoffDispatcher.dispatch(
        ["mode": "test-recording"],
        live: { credentialReads += 1; publishers += 1 },
        testRecording: { recordings += 1; h.record("tr-abc-1") })
    require(route == .testRecording, "route")
    require(recordings == 1 && publishers == 0 && credentialReads == 0, "no credentials and no publisher")
    require(h.stop("tr-abc-1") == nil, "stop")
}

cases["TR2-IOS-06"] = {
    func dispatch(_ handoff: [String: Any]) -> (BroadcastHandoffRoute, Int, Int) {
        var live = 0
        var test = 0
        let route = BroadcastHandoffDispatcher.dispatch(handoff, live: { live += 1 }, testRecording: { test += 1 })
        return (route, live, test)
    }
    for handoff in [[:], ["handoffId": "a"]] as [[String: Any]] {
        require(dispatch(handoff) == (.live, 1, 0), "a missing mode stays live")
    }
    for mode in ["", "Test-Recording", "test-recording ", "record", 1, NSNull()] as [Any] {
        require(dispatch(["mode": mode]) == (.rejected, 0, 0), "unknown mode \(mode) is rejected")
    }
}

cases["TR2-IOS-07"] = {
    func evaluate(_ elapsed: Int, _ written: Int) -> String? {
        BroadcastTestRecordingStopPolicy.evaluate(
            elapsedMs: elapsed, writtenBytes: written, durationMs: 15_000, maxBytes: 1_000_000)
    }
    require(evaluate(14_999, 0) == nil, "below duration")
    require(evaluate(15_000, 0) == "max-duration" && evaluate(15_001, 0) == "max-duration", "duration")
    require(evaluate(0, 999_999) == nil, "below bytes")
    require(evaluate(0, 1_000_000) == "byte-limit" && evaluate(0, 1_000_001) == "byte-limit", "bytes")

    let h = Harness()
    h.record("tr-abc-1")
    h.session.appendVideo(nil, ptsMs: 100_000)
    h.session.appendVideo(nil, ptsMs: 114_999)
    require(h.status == "recording", "elapsed is relative to the first frame")
    h.session.appendVideo(nil, ptsMs: 115_000)
    require(h.status == "ready" && h.stopReason == "max-duration", "auto stop on duration")
    require(h.writer.finishes == 1, "finalized once")

    let bytes = Harness()
    bytes.record("tr-abc-1")
    bytes.writer.writtenBytes = maxBytes - 1
    bytes.session.appendVideo(nil, ptsMs: 0)
    require(bytes.status == "recording", "below the byte limit")
    bytes.writer.writtenBytes = maxBytes
    bytes.session.appendVideo(nil, ptsMs: 33)
    require(bytes.status == "ready" && bytes.stopReason == "byte-limit", "auto stop on bytes")
}

cases["TR2-IOS-08"] = {
    let h = Harness()
    h.record("tr-abc-1")
    h.writer.isReadyForVideo = false
    for frame in 0..<1_000 { h.session.appendVideo(nil, ptsMs: frame * 10) }
    require(BroadcastTestRecordingSession.maxPendingFrames <= 8, "the pending queue has a small fixed cap")
    require(h.session.pendingFrameCount <= BroadcastTestRecordingSession.maxPendingFrames, "bounded queue")
    require(h.writer.appends == 0, "nothing is appended while the input is busy")
    require(h.session.droppedFrames + h.session.pendingFrameCount == 1_000, "every other frame is counted as dropped")
}

cases["TR2-IOS-09"] = {
    let h = Harness()
    h.record("tr-abc-1")
    h.session.appendVideo(nil, ptsMs: 0)
    require(h.abort(1, "stream-start") == nil, "abort")
    require(h.status == "idle" && h.clip == nil && h.epoch == 1, "idle is reported")
    require(h.state["lastAbortReason"] as? String == "stream-start", "reason")
    require(h.writer.cancels == 1 && h.writer.finishes == 0, "the writer is cancelled")
    require(h.files.isEmpty, "the partial file is deleted")
    h.session.appendVideo(nil, ptsMs: 33)
    h.session.broadcastFinished()
    require(h.writer.appends == 1 && h.status == "idle", "late events are ignored")
    require(h.abort(2, "stream-start") == nil, "abort is idempotent")

    let ready = Harness()
    ready.record("tr-abc-1")
    ready.session.appendVideo(nil, ptsMs: 0)
    require(ready.stop("tr-abc-1") == nil, "stop")
    require(ready.abort(1, "privacy-shield") == nil, "abort a kept clip")
    require(ready.files.isEmpty && ready.clip == nil, "the kept clip is deleted")
}

cases["TR2-IOS-10"] = {
    let h = Harness()
    h.record("tr-abc-1")
    h.session.appendVideo(nil, ptsMs: 0)
    h.session.appendVideo(nil, ptsMs: 5_000)
    let recording = h.session.stateJSON()
    require(h.stop("tr-abc-1") == nil, "stop")
    let ready = h.session.stateJSON()
    for text in [recording, ready] {
        let state = object(text)
        require(Set(state.keys) == ["schemaVersion", "backend", "capability", "status", "requestedDurationMs",
            "elapsedMs", "recordedBytes", "maxBytes", "clip", "stopReason", "lastAbortReason", "audioNotice",
            "lastError", "epoch"], "state keys \(state.keys)")
        let capability = state["capability"] as! [String: Any]
        require(Set(capability.keys) == ["supported", "reason", "audio", "playback", "export"], "capability keys")
        require(state["backend"] as? String == "ios-assetwriter", "backend")
        let plain = text.replacingOccurrences(of: "\\/", with: "/")
        for secret in [h.caches.path, "Caches", "test-recordings", ".mp4\"", ".part", "file:", "/private", "/var/"] {
            require(!plain.contains(secret), "state leaks \(secret)")
        }
    }
    let capability = object(ready)["capability"] as! [String: Any]
    require(capability["supported"] as? Bool == true && capability["export"] as? Bool == false, "capability")
    require(capability["audio"] as? String == "broadcast-mix", "audio")
    require(capability["playback"] as? String == "native-player", "playback")
    let clip = object(ready)["clip"] as! [String: Any]
    require(Set(clip.keys) == ["clipId", "durationMs", "width", "height", "fps", "videoBitrateKbps",
        "audioBitrateKbps", "mimeType", "audioIncluded", "byteLength", "createdAt"], "clip keys")
    require(clip["mimeType"] as? String == "video/mp4" && clip["byteLength"] as? Int == 64, "clip values")

    func rejected(_ code: String, line: UInt = #line, _ mutate: (inout [String: Any]) -> Void) {
        let value = Harness()
        var request = value.requestObject("tr-abc-1")
        mutate(&request)
        let actual = value.session.start(requestJSON: json(request))
        require(actual == code, "expected \(code), got \(actual ?? "nil")", line: line)
        require(value.writer.starts == 0 && value.files.isEmpty, "nothing starts", line: line)
    }
    rejected("invalid-request") { $0["schemaVersion"] = 2 }
    rejected("invalid-request") { $0["clipId"] = "../x" }
    rejected("invalid-request") { $0["spec"] = nil }
    for (key, bad) in [("width", 1), ("height", 7_681), ("fps", 0), ("fps", 121), ("videoBitrateKbps", 0),
                       ("maxBytes", 0), ("maxBytes", maxBytes + 1)] {
        rejected("invalid-request") {
            var spec = $0["spec"] as! [String: Any]
            spec[key] = bad
            $0["spec"] = spec
        }
    }
    rejected("invalid-duration") { $0["durationMs"] = 4_999 }
    rejected("invalid-duration") { $0["durationMs"] = 120_001 }
    require(Harness().session.start(requestJSON: "not json") == "invalid-request", "non JSON")

    let stale = Harness()
    require(stale.abort(3, "user") == nil, "abort")
    require(stale.session.start(requestJSON: stale.request("tr-abc-1", epoch: 2)) == "stale-request", "stale")
    let busy = Harness()
    busy.record("tr-abc-1")
    require(busy.session.start(requestJSON: busy.request("tr-abc-2")) == "recording-busy", "busy")
    require(busy.files == ["tr-abc-1.mp4.part"], "the active recording survives")
}

cases["TR2-IOS-11"] = {
    let full = Harness()
    full.usable = maxBytes + margin - 1
    require(full.session.start(requestJSON: full.request("tr-abc-1")) == "storage-full", "storage")
    require(full.writer.starts == 0 && full.files.isEmpty, "no file")
    full.usable = maxBytes + margin
    require(full.session.start(requestJSON: full.request("tr-abc-1")) == nil, "exactly enough space")

    func failed(_ code: String, _ value: Harness, line: UInt = #line) {
        require(value.status == "error" && value.lastError == code,
                "expected \(code), got \(value.status) \(value.lastError ?? "")", line: line)
        require(value.clip == nil && value.files.isEmpty, "cleaned up", line: line)
    }
    let start = Harness()
    start.writer.startSucceeds = false
    _ = start.session.start(requestJSON: start.request("tr-abc-1"))
    failed("muxer-failed", start)

    let append = Harness()
    append.record("tr-abc-1")
    append.writer.appendSucceeds = false
    append.session.appendVideo(nil, ptsMs: 0)
    failed("muxer-failed", append)

    let finish = Harness()
    finish.record("tr-abc-1")
    finish.session.appendVideo(nil, ptsMs: 0)
    finish.writer.finishSucceeds = false
    _ = finish.stop("tr-abc-1")
    failed("muxer-failed", finish)

    let empty = Harness()
    empty.record("tr-abc-1")
    _ = empty.stop("tr-abc-1")
    failed("empty-recording", empty)
}

cases["TR2-IOS-12"] = {
    let one = Harness()
    one.record("tr-abc-1")
    one.session.appendVideo(nil, ptsMs: 0)
    one.session.broadcastFinished()
    require(one.status == "ready" && one.stopReason == "user", "one frame finalizes as a user stop")
    require(one.writer.finishes == 1 && one.files == ["tr-abc-1.mp4"], "committed")

    let none = Harness()
    none.record("tr-abc-1")
    none.session.broadcastFinished()
    require(none.status == "error" && none.lastError == "empty-recording", "zero frames")
    require(none.files.isEmpty, "no leftovers")
}

cases["TR2-IOS-13"] = {
    let store = LiveCasterTestRecordingClipStore(cachesDirectory: temporaryDirectory())
    commitClip(store, "tr-abc-1")
    require(LiveCasterTestRecordingPlayerSource.resolve(store: store, clipId: "tr-abc-1")
            == store.fileURL(clipId: "tr-abc-1"), "resolves a committed clip")
    for id in [nil, "", "../x", "tr-abc-9", "file:///x.mp4", "/var/x.mp4"] as [String?] {
        require(LiveCasterTestRecordingPlayerSource.resolve(store: store, clipId: id) == nil,
                "unsafe id \(id ?? "nil")")
    }
}

let arguments = CommandLine.arguments
guard arguments.count == 3, arguments[1] == "--case", let selected = cases[arguments[2]] else {
    fputs("unknown case\n", stderr)
    exit(2)
}
selected()
print("passed \(arguments[2])")
`;

describe("iOS local test recording Phase 2 acceptance", () => {
  let temporaryDirectory = "";
  let executable = "";
  let buildError = "";

  beforeAll(() => {
    if (!swiftSdk) return;
    temporaryDirectory = mkdtempSync(join(tmpdir(), "mobile-live-caster-test-recording-"));
    executable = join(temporaryDirectory, "test-recording-tests");
    const missing = productionSources.filter((path) => !existsSync(join(workspace, path)));
    if (missing.length) {
      buildError = `Missing Swift sources: ${missing.join(", ")}`;
      return;
    }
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

  const sampleHandler = () => read(`${extension}/SampleHandler.swift`);
  const hostSources = () => sourcesIn(host);
  const joined = (sources) => sources.map((source) => source.text).join("\n");

  const sourceContracts = {
    "TR2-IOS-03": () => {
      const startup = hostSources().filter((source) => source.name !== "LiveCasterTestRecordingClipStore.swift");
      expect(
        startup.some(
          (source) => source.text.includes("LiveCasterTestRecordingClipStore") && source.text.includes(".purgeAll()"),
        ),
        "the host purges at startup",
      ).toBe(true);
      const project = read("ios/MobileLiveCaster.xcodeproj/project.pbxproj");
      expect(project).toContain("LiveCasterTestRecordingClipStore.swift in Sources");
      expect(project).toContain("BroadcastTestRecordingSession.swift in Sources");
    },
    "TR2-IOS-04": () => {
      const text = read(storePath);
      expect(text).toMatch(/isExcludedFromBackup\s*=\s*true/);
      expect(text).toContain("FileProtectionType.completeUntilFirstUserAuthentication");
    },
    "TR2-IOS-05": () => {
      expect(read(sessionPath)).not.toMatch(/publisher|credential|stream_?key|rtmp/i);
      expect(sampleHandler()).toContain("BroadcastHandoffDispatcher.dispatch(");
    },
    "TR2-IOS-08": () => {
      const writers = sourcesIn(extension, /\.swift$/).filter((source) => /AVAssetWriterInput\(/.test(source.text));
      expect(writers.length).toBeGreaterThan(0);
      for (const writer of writers) expect(writer.text).toContain("expectsMediaDataInRealTime = true");
    },
    "TR2-IOS-09": () => {
      expect(sampleHandler()).toContain("BroadcastTestRecordingSession");
      expect(sampleHandler()).toContain(".broadcastFinished()");
      const bridge = joined(hostSources());
      for (const name of [
        "testRecordingEnabled",
        "testRecordingStart",
        "testRecordingStop",
        "testRecordingAbort",
        "testRecordingDiscard",
        "testRecordingGetState",
      ]) {
        expect(bridge).toContain(name);
      }
    },
    "TR2-IOS-10": () => {
      for (const path of productionSources) expect(read(path)).not.toMatch(/\b(print|NSLog|os_log|debugPrint)\s*\(/);
    },
    "TR2-IOS-13": () => {
      const sources = hostSources();
      const all = joined(sources);
      expect(all).toContain("LiveCasterTestRecordingPlayerViewManager");
      expect(all).toContain("LiveCasterTestRecordingPlayerSource.resolve(");
      expect(all).toContain("AVPlayer");
      const playerExports = joined(
        sources.filter((source) => source.name.endsWith(".m") && source.text.includes("LiveCasterTestRecordingPlayer")),
      );
      const exported = [...playerExports.matchAll(/RCT_EXPORT_VIEW_PROPERTY\(\s*(\w+)/g)].map((match) => match[1]);
      expect(exported).toEqual(["clipId"]);
    },
  };

  const acceptance = [
    ["TR2-IOS-01", "clip store rejects unsafe identifiers and symlink escapes"],
    ["TR2-IOS-02", "clip store commits atomically and cleans up after failure"],
    ["TR2-IOS-03", "recordings live in the App Group caches, are purged and single"],
    ["TR2-IOS-04", "clips are excluded from backup and file protected"],
    ["TR2-IOS-05", "test-recording handoff reads no credentials and creates no publisher"],
    ["TR2-IOS-06", "missing handoff mode stays live and unknown modes are rejected"],
    ["TR2-IOS-07", "stop policy matches the Android boundaries"],
    ["TR2-IOS-08", "frames are dropped and counted while the writer input is busy"],
    ["TR2-IOS-09", "host abort stops the extension, deletes partial files and reports idle"],
    ["TR2-IOS-10", "state JSON matches the schema and requests are validated"],
    ["TR2-IOS-11", "storage, writer and empty recording failures use fixed codes"],
    ["TR2-IOS-12", "system broadcast end finalizes or reports an empty recording"],
    ["TR2-IOS-13", "player accepts only a clip id and resolves it natively"],
  ];

  for (const [id, title] of acceptance) {
    it.runIf(Boolean(swiftSdk))(
      `${id} ${title}`,
      () => {
        run(id);
        sourceContracts[id]?.();
      },
      180_000,
    );
  }

  it("TR2-IOS-14 existing native iOS test files remain present and enabled", () => {
    const names = readdirSync(join(workspace, "scripts")).filter((name) => /^native-ios-.*\.test\.mjs$/.test(name));
    expect(names).toContain("native-ios-soundboard-phase2.test.mjs");
    for (const name of names) {
      // `it.skipIf(!swiftSdk)` is the established platform guard; unconditional skips are not allowed.
      expect(read(`scripts/${name}`), name).not.toMatch(/\b(?:test|it|describe)\.(?:skip|only)\(/);
    }
  });
});
