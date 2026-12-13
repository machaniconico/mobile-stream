import Foundation

// Host → Extension pose channel (PR 5 SPEC §3.3). The host writes one plist-compatible dictionary into the App Group
// defaults under `defaultsKey`; the extension polls it from its render worker and feeds it to a receiver.

enum BroadcastLayeredRigPoseChannel {
    static let defaultsKey = "MobileLiveCaster.layeredRigPose.v1"
    static let schemaVersion = 1
    static let maximumIdentifierLength = 128
    static let wirePoseKeys = ["headYaw", "headPitch", "headRoll", "mouthOpen", "blinkL", "blinkR", "breathing"]
}

struct BroadcastLayeredRigPoseSample: Equatable {
    let handoffID: String
    let sessionID: String
    let sessionStartedAtMs: Int64
    let sequence: Int64
    let sourceID: String
    let pose: BroadcastLayeredRigPoseValues
    let invalidPoseFields: [String]

    func encode() -> [String: Any] {
        let poseDictionary: [String: Any] = [
            "headYaw": NSNumber(value: pose.headYaw),
            "headPitch": NSNumber(value: pose.headPitch),
            "headRoll": NSNumber(value: pose.headRoll),
            "mouthOpen": NSNumber(value: pose.mouthOpen),
            "blinkL": NSNumber(value: pose.blinkL),
            "blinkR": NSNumber(value: pose.blinkR),
            "breathing": NSNumber(value: pose.breathing)
        ]
        return [
            "schemaVersion": NSNumber(value: BroadcastLayeredRigPoseChannel.schemaVersion),
            "handoffId": handoffID,
            "sessionId": sessionID,
            "sourceId": sourceID,
            "sessionStartedAt": NSNumber(value: sessionStartedAtMs),
            "sequence": NSNumber(value: sequence),
            "pose": poseDictionary
        ]
    }

    static func decode(_ raw: Any?) -> BroadcastLayeredRigPoseSample? {
        guard let dictionary = raw as? [String: Any],
              let schema = integer(dictionary["schemaVersion"]), schema == Int64(BroadcastLayeredRigPoseChannel.schemaVersion),
              let handoffID = identifier(dictionary["handoffId"]),
              let sessionID = identifier(dictionary["sessionId"]),
              let sourceID = identifier(dictionary["sourceId"]),
              let startedAt = integer(dictionary["sessionStartedAt"]), startedAt >= 0,
              let sequence = integer(dictionary["sequence"]), sequence >= 1,
              let poseDictionary = dictionary["pose"] as? [String: Any] else {
            return nil
        }
        // The wire pose carries per-eye values only; the common `blink` key is not part of the channel.
        var wirePose = poseDictionary
        wirePose.removeValue(forKey: "blink")
        let parsed = BroadcastLayeredRigSourcePayload.parsePose(wirePose)
        return BroadcastLayeredRigPoseSample(
            handoffID: handoffID,
            sessionID: sessionID,
            sessionStartedAtMs: startedAt,
            sequence: sequence,
            sourceID: sourceID,
            pose: parsed.pose,
            invalidPoseFields: parsed.invalidPoseFields
        )
    }

    private static func identifier(_ value: Any?) -> String? {
        guard let text = value as? String, !text.isEmpty,
              text.count <= BroadcastLayeredRigPoseChannel.maximumIdentifierLength else {
            return nil
        }
        return text
    }

    private static func integer(_ value: Any?) -> Int64? {
        guard let value, !(value is NSNull), let number = value as? NSNumber,
              CFGetTypeID(number) != CFBooleanGetTypeID() else {
            return nil
        }
        let double = number.doubleValue
        guard double.isFinite, double == double.rounded(.towardZero) else { return nil }
        return number.int64Value
    }
}

enum BroadcastLayeredRigPoseOffer: Equatable {
    case none
    case accepted
    case duplicate
    case rejected(String)
}

struct BroadcastLayeredRigPoseReceiver {
    private let handoffID: String
    private let staleAfterMs: UInt64
    private let neutralReturnMs: UInt64

    private(set) var acceptedCount = 0
    private(set) var rejectedCount = 0
    private(set) var lastSequence: Int64 = 0
    private(set) var invalidPoseFieldCount = 0

    private var sessionID: String?
    private var sessionStartedAtMs: Int64 = 0
    private var acceptedSourceID: String?
    private var acceptedPose: BroadcastLayeredRigPoseValues?
    private var acceptedAtMs: UInt64 = 0
    private var lastRejectionKey: String?

    init(handoffID: String, staleAfterMs: UInt64 = 1_000, neutralReturnMs: UInt64 = 300) {
        self.handoffID = handoffID
        self.staleAfterMs = staleAfterMs
        self.neutralReturnMs = neutralReturnMs
    }

    mutating func offer(_ raw: Any?, nowMs: UInt64) -> BroadcastLayeredRigPoseOffer {
        guard let raw, !(raw is NSNull) else { return .none }
        guard let sample = BroadcastLayeredRigPoseSample.decode(raw) else {
            return reject("schema", key: "schema")
        }
        let identity = "\(sample.handoffID)\u{0}\(sample.sessionID)\u{0}\(sample.sequence)"
        guard sample.handoffID == handoffID else {
            return reject("handoff", key: "handoff\u{0}" + identity)
        }
        if let sessionID {
            if sample.sessionID == sessionID {
                if sample.sequence == lastSequence { return .duplicate }
                if sample.sequence < lastSequence { return reject("sequence", key: "sequence\u{0}" + identity) }
            } else if sample.sessionStartedAtMs < sessionStartedAtMs {
                return reject("session", key: "session\u{0}" + identity)
            }
        }
        sessionID = sample.sessionID
        sessionStartedAtMs = sample.sessionStartedAtMs
        lastSequence = sample.sequence
        acceptedSourceID = sample.sourceID
        acceptedPose = sample.pose
        acceptedAtMs = nowMs
        acceptedCount += 1
        invalidPoseFieldCount += sample.invalidPoseFields.count
        lastRejectionKey = nil
        return .accepted
    }

    func resolve(activeSourceID: String?, fallback: BroadcastLayeredRigPoseValues, nowMs: UInt64)
        -> (pose: BroadcastLayeredRigPoseValues, stale: Bool) {
        guard let acceptedPose, let acceptedSourceID, let activeSourceID,
              acceptedSourceID.utf8.elementsEqual(activeSourceID.utf8) else {
            return (fallback, false)
        }
        let age = nowMs >= acceptedAtMs ? nowMs - acceptedAtMs : 0
        if age <= staleAfterMs { return (acceptedPose, false) }
        let progress: Double
        if neutralReturnMs == 0 {
            progress = 1
        } else {
            progress = min(1, Double(age - staleAfterMs) / Double(neutralReturnMs))
        }
        return (acceptedPose.scaled(by: 1 - progress), true)
    }

    private mutating func reject(_ reason: String, key: String) -> BroadcastLayeredRigPoseOffer {
        // Re-observing the same rejected sample (the channel is polled every frame) counts once.
        if lastRejectionKey != key {
            rejectedCount += 1
            lastRejectionKey = key
        }
        return .rejected(reason)
    }
}
