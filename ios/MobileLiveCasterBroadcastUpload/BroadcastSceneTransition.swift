import CoreFoundation
import Foundation

enum BroadcastSceneTransitionKind: String, Equatable {
    case cut
    case fade
}

private struct BroadcastSceneTransitionOrder: Comparable, Equatable {
    let timestamp: UInt64
    let sequence: UInt64

    static func < (lhs: BroadcastSceneTransitionOrder, rhs: BroadcastSceneTransitionOrder) -> Bool {
        lhs.timestamp == rhs.timestamp
            ? lhs.sequence < rhs.sequence
            : lhs.timestamp < rhs.timestamp
    }
}

struct BroadcastSceneTransition: Equatable {
    static let schemaVersion = 1
    static let maximumDurationMs = 2_000

    let transitionID: String
    let kind: BroadcastSceneTransitionKind
    let durationMs: Int
    let forceCut: Bool
    let outgoingRenderGraphJSON: String
    private let order: BroadcastSceneTransitionOrder

    var effectiveKind: BroadcastSceneTransitionKind {
        forceCut || kind == .cut || durationMs == 0 ? .cut : .fade
    }

    var effectiveDurationMs: Int {
        effectiveKind == .fade ? durationMs : 0
    }

    static func parse(json: String?) -> BroadcastSceneTransition? {
        guard
            let json,
            !json.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
            let data = json.data(using: .utf8),
            let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
            exactInteger(root["schemaVersion"]) == schemaVersion,
            let transitionID = normalizedTransitionID(root["transitionId"]),
            let order = transitionOrder(transitionID),
            let rawKind = root["kind"] as? String,
            let kind = BroadcastSceneTransitionKind(rawValue: rawKind),
            let durationMs = exactInteger(root["durationMs"]),
            (0...maximumDurationMs).contains(durationMs),
            let forceCut = exactBoolean(root["forceCut"]),
            let outgoingRenderGraph = root["outgoingRenderGraph"] as? [[String: Any]],
            JSONSerialization.isValidJSONObject(outgoingRenderGraph),
            let outgoingData = try? JSONSerialization.data(withJSONObject: outgoingRenderGraph, options: [.sortedKeys]),
            let outgoingRenderGraphJSON = String(data: outgoingData, encoding: .utf8)
        else {
            return nil
        }

        return BroadcastSceneTransition(
            transitionID: transitionID,
            kind: kind,
            durationMs: durationMs,
            forceCut: forceCut,
            outgoingRenderGraphJSON: outgoingRenderGraphJSON,
            order: order
        )
    }

    private static func normalizedTransitionID(_ value: Any?) -> String? {
        guard let rawValue = value as? String else {
            return nil
        }
        let transitionID = rawValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard (21...128).contains(transitionID.count), transitionID.hasPrefix("native-transition-") else {
            return nil
        }
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "_-"))
        guard transitionID.unicodeScalars.allSatisfy(allowed.contains) else {
            return nil
        }
        return transitionID
    }

    private static func transitionOrder(_ transitionID: String) -> BroadcastSceneTransitionOrder? {
        let suffix = transitionID.dropFirst("native-transition-".count)
        let components = suffix.split(separator: "-", omittingEmptySubsequences: false)
        guard
            components.count == 2,
            let timestamp = UInt64(String(components[0]), radix: 36),
            let sequence = UInt64(String(components[1]), radix: 36)
        else {
            return nil
        }
        return BroadcastSceneTransitionOrder(timestamp: timestamp, sequence: sequence)
    }

    private static func exactInteger(_ value: Any?) -> Int? {
        guard
            let number = value as? NSNumber,
            CFGetTypeID(number) != CFBooleanGetTypeID(),
            number.doubleValue.isFinite,
            number.doubleValue.rounded() == number.doubleValue,
            number.doubleValue >= Double(Int.min),
            number.doubleValue <= Double(Int.max)
        else {
            return nil
        }
        return number.intValue
    }

    private static func exactBoolean(_ value: Any?) -> Bool? {
        guard
            let number = value as? NSNumber,
            CFGetTypeID(number) == CFBooleanGetTypeID()
        else {
            return nil
        }
        return number.boolValue
    }

    fileprivate var monotonicOrder: (timestamp: UInt64, sequence: UInt64) {
        (order.timestamp, order.sequence)
    }
}

enum BroadcastSceneTransitionStatus: String, Equatable {
    case idle
    case running
    case completed
    case cut
    case downgraded
}

struct BroadcastSceneTransitionTelemetry: Equatable {
    var transitionStatus: BroadcastSceneTransitionStatus
    var transitionID: String
    var transitionKind: String
    var transitionDurationMs: Int
    var transitionProgress: Double
    var transitionCompletedCount: Int
    var transitionInterruptedCount: Int
    var transitionDowngradedCount: Int
    var transitionLastCompletedAt: Double

    static let idle = BroadcastSceneTransitionTelemetry(
        transitionStatus: .idle,
        transitionID: "",
        transitionKind: BroadcastSceneTransitionKind.cut.rawValue,
        transitionDurationMs: 0,
        transitionProgress: 0,
        transitionCompletedCount: 0,
        transitionInterruptedCount: 0,
        transitionDowngradedCount: 0,
        transitionLastCompletedAt: 0
    )

    func asDictionary() -> [String: Any] {
        [
            "transitionStatus": transitionStatus.rawValue,
            "transitionId": transitionID,
            "transitionKind": transitionKind,
            "transitionDurationMs": transitionDurationMs,
            "transitionProgress": transitionProgress,
            "transitionCompletedCount": transitionCompletedCount,
            "transitionInterruptedCount": transitionInterruptedCount,
            "transitionDowngradedCount": transitionDowngradedCount,
            "transitionLastCompletedAt": transitionLastCompletedAt
        ]
    }
}

enum BroadcastSceneTransitionAcceptance: Equatable {
    case ignored
    case fade(BroadcastSceneTransition)
    case cut(BroadcastSceneTransition)
}

struct BroadcastSceneTransitionFrame: Equatable {
    let progress: Double
    let completed: Bool
}

struct BroadcastSceneTransitionStateMachine {
    private struct ActiveTransition {
        let transition: BroadcastSceneTransition
        var lastPresentationTimeSeconds: Double?
        var lastFallbackTimeSeconds: Double?
        var elapsedMs: Double
    }

    private var latestAcceptedOrder: (timestamp: UInt64, sequence: UInt64)?
    private var activeTransition: ActiveTransition?
    private(set) var telemetry = BroadcastSceneTransitionTelemetry.idle

    var isRunning: Bool {
        activeTransition != nil
    }

    mutating func reset() {
        latestAcceptedOrder = nil
        activeTransition = nil
        telemetry = .idle
    }

    mutating func accept(
        _ transition: BroadcastSceneTransition,
        completedAtMillis: Double
    ) -> BroadcastSceneTransitionAcceptance {
        let order = transition.monotonicOrder
        if let latestAcceptedOrder {
            let fresh = order.timestamp > latestAcceptedOrder.timestamp ||
                (order.timestamp == latestAcceptedOrder.timestamp && order.sequence > latestAcceptedOrder.sequence)
            if !fresh, transition.forceCut {
                if activeTransition != nil {
                    telemetry.transitionInterruptedCount += 1
                }
                activeTransition = nil
                telemetry.transitionStatus = .cut
                telemetry.transitionKind = BroadcastSceneTransitionKind.cut.rawValue
                telemetry.transitionDurationMs = 0
                telemetry.transitionProgress = 1
                telemetry.transitionLastCompletedAt = Self.normalizedCompletionTime(completedAtMillis)
                return .cut(transition)
            }
            guard fresh else {
                return .ignored
            }
        }

        if activeTransition != nil {
            telemetry.transitionInterruptedCount += 1
        }
        latestAcceptedOrder = order
        telemetry.transitionID = transition.transitionID
        telemetry.transitionKind = transition.effectiveKind.rawValue
        telemetry.transitionDurationMs = transition.effectiveDurationMs

        if transition.effectiveKind == .cut {
            activeTransition = nil
            telemetry.transitionStatus = .cut
            telemetry.transitionProgress = 1
            telemetry.transitionCompletedCount += 1
            telemetry.transitionLastCompletedAt = Self.normalizedCompletionTime(completedAtMillis)
            return .cut(transition)
        }

        activeTransition = ActiveTransition(
            transition: transition,
            lastPresentationTimeSeconds: nil,
            lastFallbackTimeSeconds: nil,
            elapsedMs: 0
        )
        telemetry.transitionStatus = .running
        telemetry.transitionProgress = 0
        return .fade(transition)
    }

    mutating func frame(
        presentationTimeSeconds: Double,
        fallbackTimeSeconds: Double = .nan,
        completedAtMillis: Double
    ) -> BroadcastSceneTransitionFrame? {
        guard var activeTransition else {
            return nil
        }

        let presentationDelta = Self.nonnegativeDelta(
            current: presentationTimeSeconds,
            previous: activeTransition.lastPresentationTimeSeconds
        )
        let fallbackDelta = Self.nonnegativeDelta(
            current: fallbackTimeSeconds,
            previous: activeTransition.lastFallbackTimeSeconds
        )
        let elapsedDeltaSeconds = presentationDelta ?? fallbackDelta ?? 0
        activeTransition.elapsedMs += elapsedDeltaSeconds * 1_000
        if presentationTimeSeconds.isFinite {
            activeTransition.lastPresentationTimeSeconds = presentationTimeSeconds
        }
        if fallbackTimeSeconds.isFinite {
            activeTransition.lastFallbackTimeSeconds = fallbackTimeSeconds
        }
        let progress = BroadcastSceneTransitionBlendMath.clampedProgress(
            activeTransition.elapsedMs / Double(activeTransition.transition.effectiveDurationMs)
        )

        telemetry.transitionProgress = progress
        if progress >= 1 {
            self.activeTransition = nil
            telemetry.transitionStatus = .completed
            telemetry.transitionCompletedCount += 1
            telemetry.transitionLastCompletedAt = Self.normalizedCompletionTime(completedAtMillis)
            return BroadcastSceneTransitionFrame(progress: 1, completed: true)
        }

        self.activeTransition = activeTransition
        return BroadcastSceneTransitionFrame(progress: progress, completed: false)
    }

    @discardableResult
    mutating func downgradeActiveFadeToCut(completedAtMillis: Double) -> Bool {
        guard activeTransition != nil else {
            return false
        }
        activeTransition = nil
        telemetry.transitionStatus = .downgraded
        telemetry.transitionProgress = 1
        telemetry.transitionCompletedCount += 1
        telemetry.transitionDowngradedCount += 1
        telemetry.transitionLastCompletedAt = Self.normalizedCompletionTime(completedAtMillis)
        return true
    }

    private static func nonnegativeDelta(current: Double, previous: Double?) -> Double? {
        guard current.isFinite, let previous, previous.isFinite, current >= previous else {
            return nil
        }
        return current - previous
    }

    private static func normalizedCompletionTime(_ value: Double) -> Double {
        value.isFinite && value > 0 ? value : 0
    }
}

enum BroadcastSceneTransitionBlendMath {
    static func clampedProgress(_ progress: Double) -> Double {
        guard progress.isFinite else {
            return 0
        }
        return min(max(progress, 0), 1)
    }

    static func blend(outgoing: Double, incoming: Double, progress: Double) -> Double {
        let amount = clampedProgress(progress)
        return outgoing * (1 - amount) + incoming * amount
    }

    static func blendChannel(outgoing: UInt8, incoming: UInt8, progress: Double) -> UInt8 {
        UInt8(clamping: Int(blend(
            outgoing: Double(outgoing),
            incoming: Double(incoming),
            progress: progress
        ).rounded()))
    }
}
