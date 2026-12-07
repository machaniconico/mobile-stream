import Foundation

enum BroadcastRTMPReconnectAction: Equatable {
    case none
    case reconnect
    case waitForNetwork
    case fail
}

enum BroadcastRTMPReconnectNetworkStatus: String, Equatable {
    case available
    case limited
    case unavailable
    case unknown
}

struct BroadcastRTMPReconnectDecision: Equatable {
    let action: BroadcastRTMPReconnectAction
    let attempt: Int
    let maxAttempts: Int
    let delayMilliseconds: Int
    let cumulativeReconnectCount: Int
}

// Mutate this value only from the queue that owns the RTMP publisher.
struct BroadcastRTMPReconnectPolicy {
    private static let reconnectDelaysMilliseconds = [1_500, 3_000, 6_000, 12_000, 15_000]

    private var isActive = false
    private var consecutiveReconnectAttempts = 0
    private var cumulativeReconnectCount = 0
    private var pendingReconnectAttempt: Int?
    private(set) var networkStatus = BroadcastRTMPReconnectNetworkStatus.unknown
    private(set) var isWaitingForNetwork = false

    mutating func beginSession() {
        isActive = true
        consecutiveReconnectAttempts = 0
        cumulativeReconnectCount = 0
        pendingReconnectAttempt = nil
        isWaitingForNetwork = networkStatus == .unavailable
    }

    mutating func recordPublishSuccess() {
        guard isActive else {
            return
        }
        consecutiveReconnectAttempts = 0
        pendingReconnectAttempt = nil
        isWaitingForNetwork = false
    }

    mutating func recordNetworkStatus(_ status: BroadcastRTMPReconnectNetworkStatus) {
        networkStatus = status
        if isActive, status == .unavailable {
            pendingReconnectAttempt = nil
            isWaitingForNetwork = true
        }
    }

    mutating func recordConnectionFailure() -> BroadcastRTMPReconnectDecision {
        guard isActive else {
            return decision(action: .none, attempt: consecutiveReconnectAttempts)
        }

        pendingReconnectAttempt = nil
        if networkStatus == .unavailable {
            isWaitingForNetwork = true
            return decision(action: .waitForNetwork, attempt: consecutiveReconnectAttempts)
        }

        isWaitingForNetwork = false
        return planReconnect()
    }

    mutating func recordNetworkRecovery() -> BroadcastRTMPReconnectDecision {
        guard isActive, isWaitingForNetwork, networkStatus != .unavailable else {
            return decision(action: .none, attempt: consecutiveReconnectAttempts)
        }
        isWaitingForNetwork = false
        return planReconnect(delayMilliseconds: networkStatus == .available ? 0 : nil)
    }

    mutating func recordReconnectTransportStarted(_ attempt: Int) -> BroadcastRTMPReconnectDecision {
        guard
            isActive,
            pendingReconnectAttempt == attempt
        else {
            return decision(action: .none, attempt: consecutiveReconnectAttempts)
        }

        pendingReconnectAttempt = nil
        consecutiveReconnectAttempts = attempt
        cumulativeReconnectCount += 1
        return decision(action: .reconnect, attempt: attempt)
    }

    mutating func stop() {
        isActive = false
        pendingReconnectAttempt = nil
        isWaitingForNetwork = false
    }

    private mutating func planReconnect(
        delayMilliseconds: Int? = nil
    ) -> BroadcastRTMPReconnectDecision {

        let nextAttempt = consecutiveReconnectAttempts + 1
        guard nextAttempt <= Self.reconnectDelaysMilliseconds.count else {
            stop()
            return decision(action: .fail, attempt: nextAttempt)
        }

        pendingReconnectAttempt = nextAttempt
        return decision(
            action: .reconnect,
            attempt: nextAttempt,
            delayMilliseconds: delayMilliseconds ?? Self.reconnectDelaysMilliseconds[nextAttempt - 1]
        )
    }

    private func decision(
        action: BroadcastRTMPReconnectAction,
        attempt: Int,
        delayMilliseconds: Int = 0
    ) -> BroadcastRTMPReconnectDecision {
        BroadcastRTMPReconnectDecision(
            action: action,
            attempt: attempt,
            maxAttempts: Self.reconnectDelaysMilliseconds.count,
            delayMilliseconds: delayMilliseconds,
            cumulativeReconnectCount: cumulativeReconnectCount
        )
    }
}
