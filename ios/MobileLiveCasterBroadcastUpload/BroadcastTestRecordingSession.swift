import Foundation

enum BroadcastHandoffRoute: Equatable { case live, testRecording, rejected }

enum BroadcastHandoffDispatcher {
    static func dispatch(_ handoff: [String: Any], live: () -> Void, testRecording: () -> Void) -> BroadcastHandoffRoute {
        guard let mode = handoff["mode"] else { live(); return .live }
        guard mode as? String == "test-recording" else { return .rejected }
        testRecording()
        return .testRecording
    }
}

enum BroadcastTestRecordingStopPolicy {
    static func evaluate(elapsedMs: Int, writtenBytes: Int, durationMs: Int, maxBytes: Int) -> String? {
        if elapsedMs >= durationMs { return "max-duration" }
        return writtenBytes >= maxBytes ? "byte-limit" : nil
    }
}

protocol BroadcastTestRecordingWriter: AnyObject {
    var isReadyForVideo: Bool { get }
    var writtenBytes: Int { get }
    var audioIncluded: Bool { get }
    func start(outputURL: URL) -> Bool
    func appendVideo(_ sample: Any?, ptsMs: Int) -> Bool
    func finish() -> Bool
    func cancel()
}

extension BroadcastTestRecordingWriter {
    var audioIncluded: Bool { false }
}

struct TestRecordingRequest: Codable {
    struct Spec: Codable {
        let width, height, fps, videoBitrateKbps, audioBitrateKbps, maxBytes: Int
    }
    let schemaVersion, durationMs, epoch: Int
    let clipId: String
    let includeMic: Bool
    let spec: Spec

    var error: String? {
        guard schemaVersion == 1, LiveCasterTestRecordingClipStore.valid(clipId),
              (0...9_007_199_254_740_991).contains(epoch),
              (2...7680).contains(spec.width), (2...7680).contains(spec.height), (1...120).contains(spec.fps),
              (1...100_000).contains(spec.videoBitrateKbps), (1...100_000).contains(spec.audioBitrateKbps),
              (1...209_715_200).contains(spec.maxBytes) else { return "invalid-request" }
        return (5000...120000).contains(durationMs) ? nil : "invalid-duration"
    }
}

struct TestRecordingCommand: Codable {
    let schemaVersion, epoch: Int
    let clipId, reason: String?
    static func parse(_ json: String) -> Self? {
        guard let c = try? JSONDecoder().decode(Self.self, from: Data(json.utf8)), c.schemaVersion == 1,
              (0...9_007_199_254_740_991).contains(c.epoch),
              c.clipId.map(LiveCasterTestRecordingClipStore.valid) ?? true else { return nil }
        return c
    }
    var isAbort: Bool {
        ["privacy-shield", "stream-start", "stream-active", "user", "dispose", "timeout"].contains(reason ?? "")
    }
}

struct TestRecordingState {
    var epoch = 0
    var status = "idle"
    var request: TestRecordingRequest?
    var elapsed = 0
    var bytes = 0
    var error, stopped, aborted: String?
    var clip: [String: Any]?

    func json() -> String {
        let capability: [String: Any] = ["supported": true, "reason": NSNull(), "audio": "broadcast-mix",
                                         "playback": "native-player", "export": false]
        let state: [String: Any] = ["schemaVersion": 1, "backend": "ios-assetwriter", "capability": capability,
            "epoch": epoch, "status": status, "requestedDurationMs": request?.durationMs ?? 30000,
            "elapsedMs": elapsed, "recordedBytes": bytes, "maxBytes": request?.spec.maxBytes ?? 209_715_200,
            "clip": clip as Any, "stopReason": stopped as Any, "lastAbortReason": aborted as Any,
            "audioNotice": NSNull(), "lastError": error as Any]
        guard let data = try? JSONSerialization.data(withJSONObject: state) else { return "{}" }
        return String(decoding: data, as: UTF8.self)
    }
}

final class BroadcastTestRecordingSession {
    // Never retain ReplayKit frames beyond the callback.
    static let maxPendingFrames = 0
    let pendingFrameCount = 0
    private(set) var droppedFrames = 0
    private let store: LiveCasterTestRecordingClipStore
    private let writer: BroadcastTestRecordingWriter
    private let usableBytes, clock: () -> Int
    private var first: Int?
    private var frames = 0
    private(set) var state: TestRecordingState

    init(store: LiveCasterTestRecordingClipStore, writer: BroadcastTestRecordingWriter,
         usableBytes: @escaping () -> Int, clock: @escaping () -> Int, epoch: Int = 0) {
        self.store = store
        self.writer = writer
        self.usableBytes = usableBytes
        self.clock = clock
        state = TestRecordingState(epoch: epoch)
    }

    func stateJSON() -> String { state.json() }

    func start(requestJSON: String) -> String? {
        guard state.status != "recording" else { return "recording-busy" }
        guard let r = try? JSONDecoder().decode(TestRecordingRequest.self, from: Data(requestJSON.utf8)) else { return "invalid-request" }
        if let error = r.error { return error }
        guard r.epoch == state.epoch else { return "stale-request" }
        guard usableBytes() >= r.spec.maxBytes + 67_108_864 else { return "storage-full" }
        state = TestRecordingState(epoch: r.epoch, status: "recording", request: r)
        frames = 0
        first = nil
        droppedFrames = 0
        guard let part = store.begin(clipId: r.clipId), writer.start(outputURL: part) else { return fail("muxer-failed") }
        return nil
    }

    func appendVideo(_ sample: Any?, ptsMs: Int) {
        guard state.status == "recording", let r = state.request, ptsMs >= 0 else { return }
        if first == nil { first = ptsMs }
        state.elapsed = max(state.elapsed, ptsMs - (first ?? ptsMs))
        if writer.isReadyForVideo {
            guard writer.appendVideo(sample, ptsMs: ptsMs) else { fail("muxer-failed"); return }
            frames += 1
        } else { droppedFrames += 1 }
        state.bytes = writer.writtenBytes
        if let reason = BroadcastTestRecordingStopPolicy.evaluate(elapsedMs: state.elapsed, writtenBytes: state.bytes,
                durationMs: r.durationMs, maxBytes: r.spec.maxBytes) { _ = finish(reason) }
    }

    func stop(commandJSON: String) -> String? {
        guard let c = TestRecordingCommand.parse(commandJSON), let reason = c.reason,
              ["user", "max-duration", "byte-limit"].contains(reason) else { return "invalid-request" }
        guard c.epoch == state.epoch, c.clipId == state.request?.clipId else { return "stale-request" }
        guard state.status == "recording" else { return "not-recording" }
        // A valid stop is acknowledged even when finalization publishes an error state.
        _ = finish(reason)
        return nil
    }

    func broadcastFinished() {
        if state.status == "recording" { _ = finish("user") }
    }

    func finish(_ reason: String) -> String? {
        guard state.status == "recording", let r = state.request else { return "not-recording" }
        guard frames > 0 else { return fail("empty-recording") }
        let s = r.spec
        guard writer.finish(), store.commit(clipId: r.clipId, maxBytes: s.maxBytes),
              let url = store.fileURL(clipId: r.clipId), let count = store.size(url) else { return fail("muxer-failed") }
        state.bytes = count
        state.clip = ["clipId": r.clipId, "durationMs": max(1, state.elapsed), "width": s.width, "height": s.height,
                      "fps": s.fps, "videoBitrateKbps": s.videoBitrateKbps, "audioBitrateKbps": s.audioBitrateKbps,
                      "mimeType": "video/mp4", "audioIncluded": writer.audioIncluded, "byteLength": count, "createdAt": clock()]
        state.status = "ready"
        state.stopped = reason
        return nil
    }

    func abort(commandJSON: String) -> String? {
        guard let c = TestRecordingCommand.parse(commandJSON), c.isAbort else { return "invalid-request" }
        return clear(c)
    }

    func discard(commandJSON: String) -> String? {
        guard let c = TestRecordingCommand.parse(commandJSON), c.reason == nil else { return "invalid-request" }
        if let id = c.clipId, let r = state.request, id != r.clipId { return "stale-request" }
        return clear(c)
    }

    private func clear(_ c: TestRecordingCommand) -> String? {
        guard c.epoch >= state.epoch else { return "stale-request" }
        if state.status == "recording" { writer.cancel() }
        let reason = c.isAbort && state.status == "idle" ? state.aborted : c.reason
        state = TestRecordingState(epoch: c.epoch, aborted: reason)
        return store.purgeAll() ? nil : "engine-failed"
    }

    @discardableResult func fail(_ code: String) -> String {
        writer.cancel()
        store.purgeAll()
        state.status = "error"
        state.error = code
        state.clip = nil
        return code
    }
}
