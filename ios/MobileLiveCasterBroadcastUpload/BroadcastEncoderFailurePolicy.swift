import Foundation

enum BroadcastEncoderFailureMedia: String, Equatable {
    case video
    case audio
}

struct BroadcastEncoderFailurePolicySnapshot: Equatable {
    let videoConsecutiveFailureCount: Int
    let audioConsecutiveFailureCount: Int
    let terminalFailureCount: Int
    let terminalFailureIssued: Bool
    let lastFailureMedia: String
    let lastFailureReason: String

    static let empty = BroadcastEncoderFailurePolicySnapshot(
        videoConsecutiveFailureCount: 0,
        audioConsecutiveFailureCount: 0,
        terminalFailureCount: 0,
        terminalFailureIssued: false,
        lastFailureMedia: "",
        lastFailureReason: ""
    )

    func asDictionary() -> [String: Any] {
        [
            "videoConsecutiveFailureCount": videoConsecutiveFailureCount,
            "audioConsecutiveFailureCount": audioConsecutiveFailureCount,
            "terminalFailureCount": terminalFailureCount,
            "terminalFailureIssued": terminalFailureIssued,
            "lastFailureMedia": lastFailureMedia,
            "lastFailureReason": lastFailureReason
        ]
    }
}

struct BroadcastEncoderFailureDecision: Equatable {
    let shouldStop: Bool
    let media: BroadcastEncoderFailureMedia
    let consecutiveFailureCount: Int
    let immediate: Bool
    let reason: String
}

struct BroadcastEncoderFailurePolicy {
    private let consecutiveFailureLimit: Int
    private var videoConsecutiveFailureCount = 0
    private var audioConsecutiveFailureCount = 0
    private var terminalFailureCount = 0
    private var terminalFailureIssued = false
    private var lastFailureMedia = ""
    private var lastFailureReason = ""

    init(consecutiveFailureLimit: Int = 3) {
        precondition(consecutiveFailureLimit > 0, "Encoder failure limit must be positive")
        self.consecutiveFailureLimit = consecutiveFailureLimit
    }

    var snapshot: BroadcastEncoderFailurePolicySnapshot {
        BroadcastEncoderFailurePolicySnapshot(
            videoConsecutiveFailureCount: videoConsecutiveFailureCount,
            audioConsecutiveFailureCount: audioConsecutiveFailureCount,
            terminalFailureCount: terminalFailureCount,
            terminalFailureIssued: terminalFailureIssued,
            lastFailureMedia: lastFailureMedia,
            lastFailureReason: lastFailureReason
        )
    }

    mutating func reset() {
        videoConsecutiveFailureCount = 0
        audioConsecutiveFailureCount = 0
        terminalFailureCount = 0
        terminalFailureIssued = false
        lastFailureMedia = ""
        lastFailureReason = ""
    }

    mutating func resetTransientFailures() {
        videoConsecutiveFailureCount = 0
        audioConsecutiveFailureCount = 0
    }

    mutating func recordSuccess(_ media: BroadcastEncoderFailureMedia) {
        switch media {
        case .video:
            videoConsecutiveFailureCount = 0
        case .audio:
            audioConsecutiveFailureCount = 0
        }
    }

    mutating func recordFailure(
        _ media: BroadcastEncoderFailureMedia,
        immediate: Bool,
        reason: String
    ) -> BroadcastEncoderFailureDecision {
        let consecutiveFailureCount: Int
        switch media {
        case .video:
            videoConsecutiveFailureCount += 1
            consecutiveFailureCount = videoConsecutiveFailureCount
        case .audio:
            audioConsecutiveFailureCount += 1
            consecutiveFailureCount = audioConsecutiveFailureCount
        }

        let sanitizedReason = Self.sanitize(reason)
        lastFailureMedia = media.rawValue
        lastFailureReason = sanitizedReason
        let thresholdReached = consecutiveFailureCount >= consecutiveFailureLimit
        let shouldStop = !terminalFailureIssued && (immediate || thresholdReached)
        if shouldStop {
            terminalFailureIssued = true
            terminalFailureCount += 1
        }
        return BroadcastEncoderFailureDecision(
            shouldStop: shouldStop,
            media: media,
            consecutiveFailureCount: consecutiveFailureCount,
            immediate: immediate,
            reason: sanitizedReason
        )
    }

    private static func sanitize(_ value: String) -> String {
        let filtered = value.unicodeScalars.map { scalar in
            CharacterSet.controlCharacters.contains(scalar) ? " " : String(scalar)
        }.joined()
        return String(filtered.trimmingCharacters(in: .whitespacesAndNewlines).prefix(160))
    }
}
