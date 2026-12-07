import Foundation

enum BroadcastNetworkPathStatus: String {
    case available
    case limited
    case unavailable
    case unknown
}

enum BroadcastNetworkPathTransport: String {
    case wifi
    case cellular
    case ethernet
    case bluetooth
    case other
    case unknown
}

struct BroadcastNetworkPathObservation {
    let status: BroadcastNetworkPathStatus
    let transport: BroadcastNetworkPathTransport
    let expensive: Bool
    let constrained: Bool
    let metered: Bool
    let downstreamKbps: Int
    let upstreamKbps: Int
    let sampledAt: Double
}

struct BroadcastNetworkPathSnapshot: Equatable {
    let status: String
    let transport: String
    let expensive: Bool
    let constrained: Bool
    let metered: Bool
    let downstreamKbps: Int
    let upstreamKbps: Int
    let changeCount: Int
    let changedAt: Double
    let sampledAt: Double

    static func unknown(sampledAt: Double) -> BroadcastNetworkPathSnapshot {
        return BroadcastNetworkPathSnapshot(
            status: BroadcastNetworkPathStatus.unknown.rawValue,
            transport: BroadcastNetworkPathTransport.unknown.rawValue,
            expensive: false,
            constrained: false,
            metered: false,
            downstreamKbps: -1,
            upstreamKbps: -1,
            changeCount: 0,
            changedAt: sampledAt,
            sampledAt: sampledAt
        )
    }

    func sampled(at sampledAt: Double) -> BroadcastNetworkPathSnapshot {
        let effectiveSampledAt = Swift.max(sampledAt, changedAt)
        return BroadcastNetworkPathSnapshot(
            status: status,
            transport: transport,
            expensive: expensive,
            constrained: constrained,
            metered: metered,
            downstreamKbps: downstreamKbps,
            upstreamKbps: upstreamKbps,
            changeCount: changeCount,
            changedAt: changedAt,
            sampledAt: effectiveSampledAt
        )
    }

    func asDictionary() -> [String: Any] {
        [
            "status": status,
            "transport": transport,
            "expensive": expensive,
            "constrained": constrained,
            "metered": metered,
            "downstreamKbps": downstreamKbps,
            "upstreamKbps": upstreamKbps,
            "changeCount": changeCount,
            "changedAt": changedAt,
            "sampledAt": sampledAt
        ]
    }
}

struct BroadcastNetworkPathTracker {
    private struct Signature: Equatable {
        let status: BroadcastNetworkPathStatus
        let transport: BroadcastNetworkPathTransport
        let expensive: Bool
        let constrained: Bool
        let metered: Bool
    }

    private var signature: Signature?
    private var latestSnapshot: BroadcastNetworkPathSnapshot?

    mutating func record(_ observation: BroadcastNetworkPathObservation) -> BroadcastNetworkPathSnapshot {
        let nextSignature = Signature(
            status: observation.status,
            transport: observation.transport,
            expensive: observation.expensive,
            constrained: observation.constrained,
            metered: observation.metered
        )
        let signatureChanged = signature.map { $0 != nextSignature } ?? false
        let changeCount = (latestSnapshot?.changeCount ?? 0) + (signatureChanged ? 1 : 0)
        let changedAt = signatureChanged ? observation.sampledAt : (latestSnapshot?.changedAt ?? observation.sampledAt)
        let snapshot = BroadcastNetworkPathSnapshot(
            status: observation.status.rawValue,
            transport: observation.transport.rawValue,
            expensive: observation.expensive,
            constrained: observation.constrained,
            metered: observation.metered,
            downstreamKbps: observation.downstreamKbps,
            upstreamKbps: observation.upstreamKbps,
            changeCount: changeCount,
            changedAt: changedAt,
            sampledAt: observation.sampledAt
        )
        signature = nextSignature
        latestSnapshot = snapshot
        return snapshot
    }

    func snapshot(sampledAt: Double) -> BroadcastNetworkPathSnapshot? {
        latestSnapshot?.sampled(at: sampledAt)
    }

    mutating func reset() {
        signature = nil
        latestSnapshot = nil
    }
}
