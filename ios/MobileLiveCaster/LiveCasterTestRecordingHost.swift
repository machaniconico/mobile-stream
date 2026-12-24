import Foundation
import React

// Owned by the bridge's serial state queue. Keep waiting for the lease to
// close even after a terminal event, so live capture cannot overlap cleanup.
final class LiveCasterTestRecordingHost {
    private typealias Channel = LiveCasterTestRecordingChannel
    private let store = LiveCasterTestRecordingClipStore.shared()
    private var state = TestRecordingState()
    private var snapshot: String?
    private var token: String?
    private var startReply: RCTPromiseResolveBlock?
    private var stopReply: RCTPromiseResolveBlock?
    private var timer: DispatchSourceTimer?
    private var started = false
    private var deadline = Date()
    var emit: ((String) -> Void)?
    var current: String { snapshot ?? state.json() }
    var busy: Bool { token != nil }

    init() {
        Channel.clear(.request)
        Channel.clear(.command)
        Channel.clear(.progress)
        store?.purgeAll()
    }

    func start(_ json: String, graph: String, profile: String, queue: DispatchQueue,
               resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock,
               picker: @escaping (Bool) throws -> Void) {
        guard !busy else { reject("recording-busy", "recording-busy", nil); return }
        guard let r = try? JSONDecoder().decode(TestRecordingRequest.self, from: Data(json.utf8)),
              let settings = try? JSONSerialization.jsonObject(with: Data(profile.utf8)) as? [String: Any],
              Set(settings.keys) == ["quality", "soundboard", "micEffects", "avatar", "faceTracking", "broadcastMixer", "androidPublisherMode"]
        else { reject("invalid-request", "invalid-request", nil); return }
        if let code = r.error { reject(code, code, nil); return }
        guard state.epoch == r.epoch else { reject("stale-request", "stale-request", nil); return }
        guard Channel.freeBytes >= r.spec.maxBytes + 67_108_864 else { reject("storage-full", "storage-full", nil); return }
        let id = UUID().uuidString
        Channel.clear(.command)
        Channel.clear(.progress)
        deadline = Date().addingTimeInterval(60)
        guard store?.purgeAll() == true, Channel.write(.request, [
            "mode": "test-recording", "id": id, "request": json, "graph": graph, "profile": settings,
            "expires": deadline.timeIntervalSince1970
        ]) else { reject("engine-failed", "engine-failed", nil); return }
        token = id
        state = TestRecordingState(epoch: r.epoch, status: "preparing", request: r)
        snapshot = nil
        started = false
        startReply = resolve
        let poller = DispatchSource.makeTimerSource(queue: queue)
        poller.schedule(deadline: .now(), repeating: .milliseconds(100))
        poller.setEventHandler { [weak self] in self?.poll() }
        timer = poller
        poller.resume()
        let mixer = settings["broadcastMixer"] as? [String: Any]
        let mic = mixer?["mic"] as? [String: Any]
        let allowMic = r.includeMic && mic?["muted"] as? Bool == false && (mic?["volume"] as? Double ?? 0) > 0
        DispatchQueue.main.async {
            guard Channel.read(.request)?["id"] as? String == id else { return }
            do { try picker(allowMic) }
            catch { queue.async { if self.token == id { self.failed("capture-unavailable") } } }
        }
    }

    private func poll() {
        guard let token else { return }
        if let response = Channel.read(.progress), response["id"] as? String == token,
           let text = response["state"] as? String,
           let object = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
           let status = object["status"] as? String, object["epoch"] as? Int == state.epoch {
            if status == "recording" && stopReply != nil {
                if Date() > deadline { failed("timeout") }
                return
            }
            if status == "recording" && !started {
                started = true
                deadline = Date().addingTimeInterval(Double(state.request?.durationMs ?? 30000) / 1000 + 10)
            }
            if status != "recording" {
                if LiveCasterBroadcastControlStore.isExtensionLeaseActive() {
                    if Date() > deadline { failed("timeout") }
                    return
                }
                resetChannel()
            }
            if snapshot != text {
                state.status = status
                snapshot = text
                emit?(text)
                completeReplies(text)
            }
        }
        if busy && Date() > deadline { failed("timeout") }
    }

    private func failed(_ code: String) {
        resetChannel()
        store?.purgeAll()
        state.status = "error"
        state.error = code
        snapshot = nil
        completeReplies(current)
        emit?(current)
    }

    private func completeReplies(_ text: String) {
        startReply?(text)
        stopReply?(text)
        startReply = nil
        stopReply = nil
    }

    private func resetChannel() {
        timer?.cancel()
        timer = nil
        token = nil
        Channel.clear(.request)
        Channel.clear(.command)
        Channel.clear(.progress)
    }

    func command(_ json: String, kind: String, resolve: @escaping RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        guard let c = TestRecordingCommand.parse(json) else { reject("invalid-request", "invalid-request", nil); return }
        guard c.epoch >= state.epoch, c.clipId == nil || state.request == nil || c.clipId == state.request?.clipId else {
            reject("stale-request", "stale-request", nil); return
        }
        if kind == "stop" {
            guard c.epoch == state.epoch, c.clipId == state.request?.clipId,
                  ["user", "max-duration", "byte-limit"].contains(c.reason ?? ""),
                  let token, started, stopReply == nil else { reject("not-recording", "not-recording", nil); return }
            guard Channel.write(.command, ["id": token, "kind": kind, "json": json]) else {
                reject("engine-failed", "engine-failed", nil); return
            }
            stopReply = resolve
            deadline = Date().addingTimeInterval(8)
            state.status = "stopping"
            state.stopped = c.reason
            snapshot = nil
            emit?(current)
            return
        }
        guard kind == "abort" ? c.isAbort : c.reason == nil else { reject("invalid-request", "invalid-request", nil); return }
        if let token {
            _ = Channel.write(.command, ["id": token, "kind": kind, "json": json])
            Channel.clear(.request)
            let until = Date().addingTimeInterval(4)
            while LiveCasterBroadcastControlStore.isExtensionLeaseActive() {
                if Date() >= until { reject("timeout", "timeout", nil); return }
                Thread.sleep(forTimeInterval: 0.02)
            }
        }
        resetChannel()
        let reason = c.isAbort && state.status == "idle" ? state.aborted : c.reason
        state = TestRecordingState(epoch: c.epoch, aborted: reason)
        snapshot = nil
        completeReplies(current)
        guard store?.purgeAll() == true else { reject("engine-failed", "engine-failed", nil); return }
        emit?(current)
        resolve(current)
    }

    func invalidate() {
        resetChannel()
        store?.purgeAll()
    }
}
