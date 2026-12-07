import Foundation

struct BroadcastMediaContinuitySnapshot: Equatable {
    let status: String
    let videoStalled: Bool
    let audioStalled: Bool
    let videoLastAdvancedAt: Double
    let audioLastAdvancedAt: Double
    let videoStallDurationMs: Int
    let audioStallDurationMs: Int
    let videoStallCount: Int
    let audioStallCount: Int
    let maxVideoStallDurationMs: Int
    let maxAudioStallDurationMs: Int
    let stallThresholdMs: Int

    func asDictionary() -> [String: Any] {
        [
            "status": status,
            "videoStalled": videoStalled,
            "audioStalled": audioStalled,
            "videoLastAdvancedAt": videoLastAdvancedAt,
            "audioLastAdvancedAt": audioLastAdvancedAt,
            "videoStallDurationMs": videoStallDurationMs,
            "audioStallDurationMs": audioStallDurationMs,
            "videoStallCount": videoStallCount,
            "audioStallCount": audioStallCount,
            "maxVideoStallDurationMs": maxVideoStallDurationMs,
            "maxAudioStallDurationMs": maxAudioStallDurationMs,
            "stallThresholdMs": stallThresholdMs
        ]
    }
}

struct BroadcastMediaContinuityHeartbeatGate {
    private(set) var generation = 0
    private(set) var enabled = false

    mutating func start() -> Int {
        generation += 1
        enabled = true
        return generation
    }

    mutating func stop() {
        enabled = false
        generation += 1
    }

    mutating func setEnabled(_ nextEnabled: Bool) {
        enabled = nextEnabled
    }

    func isCurrent(_ expectedGeneration: Int) -> Bool {
        generation == expectedGeneration
    }
}

struct BroadcastMediaContinuityTracker {
    private let stallThresholdMs: Int
    private let uptime: () -> TimeInterval
    private let wallClockMs: () -> Double
    private var initialized = false
    private var wasActive = false
    private var lastVideoMessages: Int?
    private var lastAudioMessages: Int?
    private var videoStarted = false
    private var audioStarted = false
    private var lastVideoAdvancedUptime = 0.0
    private var lastAudioAdvancedUptime = 0.0
    private var videoLastAdvancedAt = 0.0
    private var audioLastAdvancedAt = 0.0
    private var videoStalled = false
    private var audioStalled = false
    private var videoStallCount = 0
    private var audioStallCount = 0
    private var maxVideoStallDurationMs = 0
    private var maxAudioStallDurationMs = 0

    init(
        stallThresholdMs: Int = 5_000,
        uptime: @escaping () -> TimeInterval = { ProcessInfo.processInfo.systemUptime },
        wallClockMs: @escaping () -> Double = { Date().timeIntervalSince1970 * 1000 }
    ) {
        self.stallThresholdMs = max(1_000, stallThresholdMs)
        self.uptime = uptime
        self.wallClockMs = wallClockMs
    }

    mutating func reset() {
        let nowUptime = uptime()
        let nowWallMs = wallClockMs()
        initialized = true
        wasActive = false
        lastVideoMessages = nil
        lastAudioMessages = nil
        videoStarted = false
        audioStarted = false
        lastVideoAdvancedUptime = nowUptime
        lastAudioAdvancedUptime = nowUptime
        videoLastAdvancedAt = nowWallMs
        audioLastAdvancedAt = nowWallMs
        videoStalled = false
        audioStalled = false
        videoStallCount = 0
        audioStallCount = 0
        maxVideoStallDurationMs = 0
        maxAudioStallDurationMs = 0
    }

    mutating func record(
        videoMessages: Int?,
        audioMessages: Int?,
        active: Bool
    ) -> BroadcastMediaContinuitySnapshot {
        if !initialized { reset() }
        let nowUptime = uptime()
        let nowWallMs = wallClockMs()

        if !active {
            wasActive = false
            lastVideoMessages = videoMessages ?? lastVideoMessages
            lastAudioMessages = audioMessages ?? lastAudioMessages
            videoStarted = false
            audioStarted = false
            lastVideoAdvancedUptime = nowUptime
            lastAudioAdvancedUptime = nowUptime
            videoLastAdvancedAt = nowWallMs
            audioLastAdvancedAt = nowWallMs
            videoStalled = false
            audioStalled = false
            return snapshot(status: "inactive", videoDurationMs: 0, audioDurationMs: 0)
        }

        if !wasActive {
            wasActive = true
            lastVideoMessages = videoMessages
            lastAudioMessages = audioMessages
            videoStarted = (videoMessages ?? 0) > 0
            audioStarted = (audioMessages ?? 0) > 0
            lastVideoAdvancedUptime = nowUptime
            lastAudioAdvancedUptime = nowUptime
            videoLastAdvancedAt = nowWallMs
            audioLastAdvancedAt = nowWallMs
            videoStalled = false
            audioStalled = false
            return snapshot(status: "warming-up", videoDurationMs: 0, audioDurationMs: 0)
        }

        let previousVideoMessages = lastVideoMessages
        let previousAudioMessages = lastAudioMessages
        let videoDurationBeforeProgressMs = max(0, Int((nowUptime - lastVideoAdvancedUptime) * 1000))
        let audioDurationBeforeProgressMs = max(0, Int((nowUptime - lastAudioAdvancedUptime) * 1000))
        let videoAdvanced = isForwardProgress(videoMessages, previous: previousVideoMessages)
        let audioAdvanced = isForwardProgress(audioMessages, previous: previousAudioMessages)

        if !videoStarted && videoAdvanced && videoDurationBeforeProgressMs >= stallThresholdMs {
            if !videoStalled { videoStallCount += 1 }
            maxVideoStallDurationMs = max(maxVideoStallDurationMs, videoDurationBeforeProgressMs)
        }
        if !audioStarted && audioAdvanced && audioDurationBeforeProgressMs >= stallThresholdMs {
            if !audioStalled { audioStallCount += 1 }
            maxAudioStallDurationMs = max(maxAudioStallDurationMs, audioDurationBeforeProgressMs)
        }

        if let videoMessages {
            if videoAdvanced {
                videoStarted = true
                lastVideoAdvancedUptime = nowUptime
                videoLastAdvancedAt = nowWallMs
                videoStalled = false
            }
            if previousVideoMessages == nil || videoMessages > previousVideoMessages! {
                lastVideoMessages = videoMessages
            }
        }
        if let audioMessages {
            if audioAdvanced {
                audioStarted = true
                lastAudioAdvancedUptime = nowUptime
                audioLastAdvancedAt = nowWallMs
                audioStalled = false
            }
            if previousAudioMessages == nil || audioMessages > previousAudioMessages! {
                lastAudioMessages = audioMessages
            }
        }

        let videoDurationMs = max(0, Int((nowUptime - lastVideoAdvancedUptime) * 1000))
        let audioDurationMs = max(0, Int((nowUptime - lastAudioAdvancedUptime) * 1000))
        let nextVideoStalled = videoDurationMs >= stallThresholdMs
        let nextAudioStalled = audioDurationMs >= stallThresholdMs
        if nextVideoStalled && !videoStalled { videoStallCount += 1 }
        if nextAudioStalled && !audioStalled { audioStallCount += 1 }
        videoStalled = nextVideoStalled
        audioStalled = nextAudioStalled
        if nextVideoStalled { maxVideoStallDurationMs = max(maxVideoStallDurationMs, videoDurationMs) }
        if nextAudioStalled { maxAudioStallDurationMs = max(maxAudioStallDurationMs, audioDurationMs) }

        let warmingUp = !videoStarted || !audioStarted
        let status: String
        if videoStalled && audioStalled {
            status = "both-stalled"
        } else if videoStalled {
            status = "video-stalled"
        } else if audioStalled {
            status = "audio-stalled"
        } else if warmingUp {
            status = "warming-up"
        } else {
            status = "healthy"
        }
        return snapshot(status: status, videoDurationMs: videoDurationMs, audioDurationMs: audioDurationMs)
    }

    private func isForwardProgress(_ current: Int?, previous: Int?) -> Bool {
        guard let current, current > 0 else { return false }
        guard let previous else { return true }
        return current > previous
    }

    private func snapshot(status: String, videoDurationMs: Int, audioDurationMs: Int) -> BroadcastMediaContinuitySnapshot {
        BroadcastMediaContinuitySnapshot(
            status: status,
            videoStalled: videoStalled,
            audioStalled: audioStalled,
            videoLastAdvancedAt: videoLastAdvancedAt,
            audioLastAdvancedAt: audioLastAdvancedAt,
            videoStallDurationMs: videoDurationMs,
            audioStallDurationMs: audioDurationMs,
            videoStallCount: videoStallCount,
            audioStallCount: audioStallCount,
            maxVideoStallDurationMs: maxVideoStallDurationMs,
            maxAudioStallDurationMs: maxAudioStallDurationMs,
            stallThresholdMs: stallThresholdMs
        )
    }
}

enum BroadcastMediaStallRecoveryAction: String, Equatable {
    case none
    case reconnect
    case fail
}

struct BroadcastMediaStallRecoveryDecision: Equatable {
    let action: BroadcastMediaStallRecoveryAction
    let attempt: Int
    let maxAttempts: Int
    let message: String
}

struct BroadcastMediaStallRecoveryPolicy {
    private let recoveryThresholdMs: Int
    private let healthyResetMs: Int
    private let maxReconnectAttempts: Int
    private let uptime: () -> TimeInterval
    private var reconnectAttempts = 0
    private var recoveryIssuedForCurrentStall = false
    private var healthySinceUptime: TimeInterval?

    init(
        recoveryThresholdMs: Int = 10_000,
        healthyResetMs: Int = 30_000,
        maxReconnectAttempts: Int = 3,
        uptime: @escaping () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }
    ) {
        precondition(recoveryThresholdMs >= 1_000, "Media stall recovery threshold must be at least one second")
        precondition(healthyResetMs >= recoveryThresholdMs, "Healthy reset window must cover the recovery threshold")
        precondition(maxReconnectAttempts >= 1, "Media stall recovery requires at least one reconnect attempt")
        self.recoveryThresholdMs = recoveryThresholdMs
        self.healthyResetMs = healthyResetMs
        self.maxReconnectAttempts = maxReconnectAttempts
        self.uptime = uptime
    }

    mutating func reset() {
        reconnectAttempts = 0
        recoveryIssuedForCurrentStall = false
        healthySinceUptime = nil
    }

    mutating func evaluate(
        continuity: BroadcastMediaContinuitySnapshot,
        active: Bool
    ) -> BroadcastMediaStallRecoveryDecision {
        let nowUptime = uptime()
        guard active else {
            recoveryIssuedForCurrentStall = false
            healthySinceUptime = nil
            return noAction()
        }

        let stalledOutput: (label: String, durationMs: Int)?
        if continuity.videoStalled && continuity.audioStalled {
            stalledOutput = (
                label: "video/audio",
                durationMs: max(continuity.videoStallDurationMs, continuity.audioStallDurationMs)
            )
        } else if continuity.videoStalled {
            stalledOutput = (label: "video", durationMs: continuity.videoStallDurationMs)
        } else if continuity.audioStalled {
            stalledOutput = (label: "audio", durationMs: continuity.audioStallDurationMs)
        } else {
            stalledOutput = nil
        }
        guard let stalledOutput else {
            recoveryIssuedForCurrentStall = false
            if continuity.status == "healthy" {
                let healthyStartedAt = healthySinceUptime ?? nowUptime
                if healthySinceUptime == nil {
                    healthySinceUptime = healthyStartedAt
                }
                if
                    reconnectAttempts > 0,
                    Int((nowUptime - healthyStartedAt) * 1_000) >= healthyResetMs
                {
                    reconnectAttempts = 0
                    healthySinceUptime = nowUptime
                }
            } else {
                healthySinceUptime = nil
            }
            return noAction()
        }

        healthySinceUptime = nil
        guard
            stalledOutput.durationMs >= recoveryThresholdMs,
            !recoveryIssuedForCurrentStall
        else {
            return noAction()
        }

        recoveryIssuedForCurrentStall = true
        guard reconnectAttempts < maxReconnectAttempts else {
            return BroadcastMediaStallRecoveryDecision(
                action: .fail,
                attempt: reconnectAttempts,
                maxAttempts: maxReconnectAttempts,
                message: "Published \(stalledOutput.label) output stalled again after \(maxReconnectAttempts) native recovery attempts"
            )
        }

        reconnectAttempts += 1
        let stalledSeconds = stalledOutput.durationMs / 1_000
        return BroadcastMediaStallRecoveryDecision(
            action: .reconnect,
            attempt: reconnectAttempts,
            maxAttempts: maxReconnectAttempts,
            message: "Published \(stalledOutput.label) output has not advanced for \(stalledSeconds)s; native reconnect \(reconnectAttempts)/\(maxReconnectAttempts)"
        )
    }

    private func noAction() -> BroadcastMediaStallRecoveryDecision {
        BroadcastMediaStallRecoveryDecision(
            action: .none,
            attempt: reconnectAttempts,
            maxAttempts: maxReconnectAttempts,
            message: ""
        )
    }
}
