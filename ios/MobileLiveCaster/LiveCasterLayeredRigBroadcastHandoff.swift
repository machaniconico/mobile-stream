import Foundation

// Host-side scene handoff for layered-rig sources (PR 5 SPEC §4.3).
// The RenderGraph from JS is split into a structural graph (persisted to the App Group, ACK-tracked) and the active
// rig pose (sent over the pose channel without a scene transaction).

enum LiveCasterLayeredRigSceneHandoff {
    struct Split: Equatable {
        let structuralRenderGraphJSON: String
        let containsLayeredRig: Bool
        let activeSourceID: String?
        let activePose: BroadcastLayeredRigPoseValues?
    }

    enum Decision: Equatable {
        case poseOnly
        case structural
    }

    static func split(renderGraphJSON: String, featureEnabled: Bool) -> Split {
        let passthrough = Split(structuralRenderGraphJSON: renderGraphJSON, containsLayeredRig: false, activeSourceID: nil, activePose: nil)
        let kind = BroadcastLayeredRigSourcePayload.kind
        guard mayContainLayeredRig(renderGraphJSON),
              let parsed = try? JSONSerialization.jsonObject(with: Data(renderGraphJSON.utf8)),
              let array = parsed as? [Any] else {
            return passthrough
        }
        var nodes: [[String: Any]] = []
        nodes.reserveCapacity(array.count)
        for element in array {
            guard let node = element as? [String: Any] else { return passthrough }
            nodes.append(node)
        }
        let isRig: ([String: Any]) -> Bool = { ($0["kind"] as? String) == kind }
        guard nodes.contains(where: isRig) else { return passthrough }

        guard featureEnabled else {
            let remaining = nodes.filter { !isRig($0) }
            guard let text = serialize(remaining) else { return passthrough }
            return Split(structuralRenderGraphJSON: text, containsLayeredRig: false, activeSourceID: nil, activePose: nil)
        }

        let references = nodes.enumerated().map { index, node in
            BroadcastLayeredRigNodeRef(
                index: index,
                id: BroadcastLayeredRigSceneSelection.renderNodeID(node["id"], index: index),
                kind: (node["kind"] as? String) ?? "",
                order: order(of: node, fallback: index)
            )
        }
        let selection = BroadcastLayeredRigSceneSelection.select(references)
        var activePose: BroadcastLayeredRigPoseValues?
        var activeSourceID: String?
        if let activeIndex = selection.activeIndex {
            let payload = (nodes[activeIndex]["payload"] as? [String: Any]) ?? [:]
            activePose = BroadcastLayeredRigSourcePayload.parsePose(payload).pose
            activeSourceID = BroadcastLayeredRigSceneSelection.poseSourceID(rawID: nodes[activeIndex]["id"], index: activeIndex)
        }

        let structural = nodes.map { node -> [String: Any] in
            guard isRig(node) else { return node }
            var rebuilt = node
            let original = (node["payload"] as? [String: Any]) ?? [:]
            var binding: [String: Any] = [:]
            if let directory = original["packageDirectory"] as? String,
               BroadcastLayeredRigSourcePayload.isValidPackageID(directory) {
                binding["packageDirectory"] = directory
            }
            if let hash = original["packageHash"] {
                binding["packageHash"] = hash
            }
            rebuilt["payload"] = binding
            return rebuilt
        }
        guard let text = serialize(structural) else { return passthrough }
        return Split(structuralRenderGraphJSON: text, containsLayeredRig: true, activeSourceID: activeSourceID, activePose: activePose)
    }

    /// Applies the same structural split to `transitionJson.outgoingRenderGraph` so a Fade never persists rig pose
    /// fields (INV-2) and a disabled build never forwards rig nodes through the outgoing graph either.
    /// Returns the input unchanged when no layered-rig node is present or the envelope is not a JSON object.
    static func structuralTransitionJSON(_ transitionJSON: String, featureEnabled: Bool) -> String {
        guard mayContainLayeredRig(transitionJSON),
              let parsed = try? JSONSerialization.jsonObject(with: Data(transitionJSON.utf8)),
              var root = parsed as? [String: Any],
              let outgoing = root["outgoingRenderGraph"] as? [Any],
              JSONSerialization.isValidJSONObject(outgoing),
              let outgoingData = try? JSONSerialization.data(withJSONObject: outgoing, options: [.sortedKeys]) else {
            return transitionJSON
        }
        let outgoingJSON = String(decoding: outgoingData, as: UTF8.self)
        let outgoingSplit = split(renderGraphJSON: outgoingJSON, featureEnabled: featureEnabled)
        guard outgoingSplit.structuralRenderGraphJSON != outgoingJSON,
              let structural = try? JSONSerialization.jsonObject(with: Data(outgoingSplit.structuralRenderGraphJSON.utf8)) else {
            return transitionJSON
        }
        root["outgoingRenderGraph"] = structural
        guard JSONSerialization.isValidJSONObject(root),
              let data = try? JSONSerialization.data(withJSONObject: root, options: [.sortedKeys]) else {
            return transitionJSON
        }
        return String(decoding: data, as: UTF8.self)
    }

    /// Cheap pre-filter before JSON decoding. A raw substring match alone is unsafe: JSON `\u` escapes
    /// (e.g. `"layered\u002drig"`) decode to `layered-rig` on the extension side, so any escape forces a full parse.
    static func mayContainLayeredRig(_ renderGraphJSON: String) -> Bool {
        renderGraphJSON.contains(BroadcastLayeredRigSourcePayload.kind) || renderGraphJSON.contains("\\u")
    }

    static func decideUpdate(previousStructuralJSON: String?, next: Split,
                             transitionJSONIsEmpty: Bool, hasActiveHandoff: Bool) -> Decision {
        guard next.containsLayeredRig,
              let previousStructuralJSON,
              previousStructuralJSON == next.structuralRenderGraphJSON,
              transitionJSONIsEmpty,
              hasActiveHandoff else {
            return .structural
        }
        return .poseOnly
    }

    private static func order(of node: [String: Any], fallback: Int) -> Int {
        BroadcastLayeredRigSceneSelection.renderNodeOrder(node["order"], fallback: fallback)
    }

    private static func serialize(_ nodes: [[String: Any]]) -> String? {
        guard JSONSerialization.isValidJSONObject(nodes),
              let data = try? JSONSerialization.data(withJSONObject: nodes, options: [.sortedKeys]) else {
            return nil
        }
        return String(decoding: data, as: UTF8.self)
    }
}

/// Writes pose samples for the active broadcast handoff, at most once per `minWriteIntervalMs` (trailing edge kept).
final class LiveCasterLayeredRigPosePublisher {
    private struct Session {
        let token: UInt64
        let handoffID: String
        let sessionID: String
        let startedAtMs: Int64
        var sequence: Int64 = 0
        var lastWriteAtMs: Int64?
        var lastSourceID: String?
        var pending: (sourceID: String, pose: BroadcastLayeredRigPoseValues)?
        var flushScheduled = false
        var flushGeneration: UInt64 = 0
    }

    private let write: ([String: Any]) -> Void
    private let nowMs: () -> Int64
    private let schedule: (_ delayMs: Int64, _ work: @escaping () -> Void) -> Void
    private let makeSessionID: () -> String
    private let minWriteIntervalMs: Int64
    private let lock = NSRecursiveLock()
    private var session: Session?
    private var nextToken: UInt64 = 0

    init(write: @escaping ([String: Any]) -> Void, nowMs: @escaping () -> Int64,
         schedule: @escaping (_ delayMs: Int64, _ work: @escaping () -> Void) -> Void,
         makeSessionID: @escaping () -> String, minWriteIntervalMs: Int64 = 66) {
        self.write = write
        self.nowMs = nowMs
        self.schedule = schedule
        self.makeSessionID = makeSessionID
        self.minWriteIntervalMs = max(0, minWriteIntervalMs)
    }

    func beginSession(handoffID: String) {
        lock.lock()
        defer { lock.unlock() }
        nextToken &+= 1
        session = Session(token: nextToken, handoffID: handoffID, sessionID: makeSessionID(), startedAtMs: max(0, nowMs()))
    }

    func publish(sourceID: String, pose: BroadcastLayeredRigPoseValues) {
        lock.lock()
        defer { lock.unlock() }
        guard var current = session else { return }
        let now = nowMs()
        if let lastWrite = current.lastWriteAtMs, now - lastWrite < minWriteIntervalMs {
            current.pending = (sourceID, pose)
            if !current.flushScheduled {
                scheduleFlush(&current, delayMs: lastWrite + minWriteIntervalMs - now)
            }
            session = current
            return
        }
        current.pending = nil
        // Any flush still in flight is superseded by this immediate write; its callback becomes a no-op.
        current.flushScheduled = false
        current.flushGeneration &+= 1
        emit(&current, sourceID: sourceID, pose: pose, now: now)
        session = current
    }

    func endSession() {
        lock.lock()
        defer { lock.unlock() }
        guard var current = session else { return }
        current.pending = nil
        if let sourceID = current.lastSourceID {
            emit(&current, sourceID: sourceID, pose: .neutral, now: nowMs())
        }
        session = nil
    }

    private func scheduleFlush(_ current: inout Session, delayMs: Int64) {
        current.flushScheduled = true
        current.flushGeneration &+= 1
        let token = current.token
        let generation = current.flushGeneration
        schedule(max(0, delayMs)) { [weak self] in self?.flush(token: token, generation: generation) }
    }

    private func flush(token: UInt64, generation: UInt64) {
        lock.lock()
        defer { lock.unlock() }
        guard var current = session, current.token == token, current.flushGeneration == generation else { return }
        current.flushScheduled = false
        guard let pending = current.pending else {
            session = current
            return
        }
        // Re-check the interval at fire time: a late or early callback must never write closer than the minimum.
        let now = nowMs()
        if let lastWrite = current.lastWriteAtMs, now - lastWrite < minWriteIntervalMs {
            scheduleFlush(&current, delayMs: lastWrite + minWriteIntervalMs - now)
            session = current
            return
        }
        current.pending = nil
        emit(&current, sourceID: pending.sourceID, pose: pending.pose, now: now)
        session = current
    }

    private func emit(_ current: inout Session, sourceID: String, pose: BroadcastLayeredRigPoseValues, now: Int64) {
        current.sequence += 1
        current.lastWriteAtMs = now
        current.lastSourceID = sourceID
        let sample = BroadcastLayeredRigPoseSample(
            handoffID: current.handoffID,
            sessionID: current.sessionID,
            sessionStartedAtMs: current.startedAtMs,
            sequence: current.sequence,
            sourceID: sourceID,
            pose: pose,
            invalidPoseFields: []
        )
        write(sample.encode())
    }
}

/// Filters the extension's `sceneComposition` down to the sixteen layered-rig diagnostics keys (SPEC §5.6).
enum LiveCasterLayeredRigEvidencePolicy {
    static let keys = [
        "layeredRigSourceCount", "layeredRigIgnoredSourceCount", "layeredRigStatus", "layeredRigFailureCode",
        "layeredRigRenderedSourceCount", "layeredRigMemoryTier", "layeredRigOutputEdge", "layeredRigRenderAttemptCount",
        "layeredRigRenderSuccessCount", "layeredRigCoalescedPoseCount", "layeredRigStaleDiscardCount",
        "layeredRigPoseAcceptedCount", "layeredRigPoseRejectedCount", "layeredRigPoseStale",
        "layeredRigInvalidPoseFieldCount", "layeredRigGeneration"
    ]

    private static let statuses: Set<String> = ["not-required", "loading", "ready", "failed"]
    private static let tiers: Set<String> = ["normal", "loads-suspended", "reduced", "stopped", "unknown"]
    private static let unknownFailureCode = "E_RIG_UNKNOWN"

    static func sanitize(sceneComposition: [String: Any], isFresh: Bool) -> [String: Any] {
        guard isFresh, sceneComposition["layeredRigStatus"] != nil else { return [:] }
        var output: [String: Any] = [:]
        for key in keys {
            let value = sceneComposition[key]
            switch key {
            case "layeredRigStatus", "layeredRigFailureCode", "layeredRigMemoryTier":
                continue
            case "layeredRigPoseStale":
                output[key] = boolean(value)
            default:
                output[key] = count(value)
            }
        }
        var failureCode = sceneComposition["layeredRigFailureCode"] as? String ?? ""
        if !isValidFailureCode(failureCode) { failureCode = unknownFailureCode }
        var status = sceneComposition["layeredRigStatus"] as? String ?? ""
        if !statuses.contains(status) {
            status = "failed"
            failureCode = unknownFailureCode
        }
        var tier = sceneComposition["layeredRigMemoryTier"] as? String ?? ""
        if !tiers.contains(tier) { tier = "unknown" }
        output["layeredRigStatus"] = status
        output["layeredRigFailureCode"] = failureCode
        output["layeredRigMemoryTier"] = tier
        return output
    }

    static func isValidFailureCode(_ code: String) -> Bool {
        if code == "none" { return true }
        let bytes = Array(code.utf8)
        guard bytes.count >= 3, bytes.count <= 62, bytes[0] == 0x45, bytes[1] == 0x5F else { return false }
        return bytes.dropFirst(2).allSatisfy { ($0 >= 0x41 && $0 <= 0x5A) || ($0 >= 0x30 && $0 <= 0x39) || $0 == 0x5F }
    }

    private static func boolean(_ value: Any?) -> Bool {
        guard let number = value as? NSNumber, CFGetTypeID(number) == CFBooleanGetTypeID() else { return false }
        return number.boolValue
    }

    private static func count(_ value: Any?) -> Int {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return 0 }
        let double = number.doubleValue
        guard double.isFinite, double >= 0, double == double.rounded(.towardZero), double < 9.2e18 else { return 0 }
        return Int(number.int64Value)
    }
}
