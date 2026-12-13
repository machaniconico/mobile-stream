import Foundation

/// OS memory pressure mapped onto the layered-rig policy. The values are ordered by severity.
enum BroadcastLayeredRigMemoryPressureLevel: Int {
    case normal = 0
    case warning = 1
    case critical = 2
}

/// Degradation tiers. A higher tier never allows more than a lower one:
/// new loads stop first, then the output size and rate drop, then the rig stops.
enum BroadcastLayeredRigMemoryTier: Int, Comparable {
    case normal = 0
    case loadsSuspended = 1
    case reduced = 2
    case stopped = 3

    var wireName: String {
        switch self {
        case .normal: return "normal"
        case .loadsSuspended: return "loads-suspended"
        case .reduced: return "reduced"
        case .stopped: return "stopped"
        }
    }

    static func < (left: Self, right: Self) -> Bool {
        left.rawValue < right.rawValue
    }
}

/// Sizes taken from a package's `rig.json` and PNG byte lengths, used before any decode or GPU work.
struct BroadcastLayeredRigPackageMeasure: Equatable {
    let textureTexels: UInt64
    let vertexCount: UInt64
    let triangleCount: UInt64
    let maxLayerTexels: UInt64
    let maxPngBytes: UInt64
    let jsonBytes: UInt64

    /// Returns `nil` when `rig.json` is not an object with a `layers` array of well-formed layers.
    static func measure(rigJSON: Data, pngByteLengths: [UInt64]) -> BroadcastLayeredRigPackageMeasure? {
        guard let root = (try? JSONSerialization.jsonObject(with: rigJSON)) as? [String: Any],
              let layers = root["layers"] as? [Any] else {
            return nil
        }
        var textureTexels: UInt64 = 0
        var vertexCount: UInt64 = 0
        var triangleCount: UInt64 = 0
        var maxLayerTexels: UInt64 = 0
        for entry in layers {
            guard let layer = entry as? [String: Any],
                  let rect = layer["rect"] as? [String: Any],
                  let width = wholeNumber(rect["width"]),
                  let height = wholeNumber(rect["height"]),
                  let vertices = layer["vertices"] as? [Any],
                  let triangles = layer["triangles"] as? [Any] else {
                return nil
            }
            let texels = BroadcastLayeredRigSaturating.multiply(width, height)
            textureTexels = BroadcastLayeredRigSaturating.add(textureTexels, texels)
            maxLayerTexels = max(maxLayerTexels, texels)
            vertexCount = BroadcastLayeredRigSaturating.add(vertexCount, UInt64(vertices.count / 2))
            triangleCount = BroadcastLayeredRigSaturating.add(triangleCount, UInt64(triangles.count / 3))
        }
        return BroadcastLayeredRigPackageMeasure(
            textureTexels: textureTexels,
            vertexCount: vertexCount,
            triangleCount: triangleCount,
            maxLayerTexels: maxLayerTexels,
            maxPngBytes: pngByteLengths.max() ?? 0,
            jsonBytes: UInt64(rigJSON.count)
        )
    }

    private static func wholeNumber(_ value: Any?) -> UInt64? {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
        let double = number.doubleValue
        guard double.isFinite, double >= 0, double.rounded(.towardZero) == double, double < 9_007_199_254_740_992 else {
            return nil
        }
        return UInt64(double)
    }
}

struct BroadcastLayeredRigMemoryEstimate: Equatable {
    let loadPeakBytes: UInt64
    let steadyBytes: UInt64
    let estimateBytes: UInt64
}

enum BroadcastLayeredRigSaturating {
    static func add(_ left: UInt64, _ right: UInt64) -> UInt64 {
        let (value, overflow) = left.addingReportingOverflow(right)
        return overflow ? .max : value
    }

    static func multiply(_ left: UInt64, _ right: UInt64) -> UInt64 {
        let (value, overflow) = left.multipliedReportingOverflow(by: right)
        return overflow ? .max : value
    }

    static func sum(_ values: UInt64...) -> UInt64 {
        values.reduce(0, add)
    }
}

struct BroadcastLayeredRigMemoryPolicy: Equatable {
    var maxRigBytes: UInt64 = 8 * 1024 * 1024
    var reserveBytes: UInt64 = 12 * 1024 * 1024
    var reduceFloorBytes: UInt64 = 10 * 1024 * 1024
    var stopFloorBytes: UInt64 = 6 * 1024 * 1024
    var fixedOverheadBytes: UInt64 = 1024 * 1024
    var manifestTransientCapBytes: UInt64 = 1024 * 1024
    var sustainedWarningMs: UInt64 = 5_000
    var recoveryHoldMs: UInt64 = 10_000

    /// One BGRA8 frame of `edge × edge`.
    static func outputBytes(edge: Int) -> UInt64 {
        guard edge > 0 else { return 0 }
        let side = UInt64(edge)
        return BroadcastLayeredRigSaturating.multiply(BroadcastLayeredRigSaturating.multiply(side, side), 4)
    }

    /// The shared readback buffer, whose rows are padded to 256 bytes.
    static func readbackBytes(edge: Int) -> UInt64 {
        guard edge > 0 else { return 0 }
        let side = UInt64(edge)
        let rowBytes = (BroadcastLayeredRigSaturating.add(BroadcastLayeredRigSaturating.multiply(side, 4), 255)) & ~UInt64(255)
        return BroadcastLayeredRigSaturating.multiply(rowBytes, side)
    }

    func estimate(_ measure: BroadcastLayeredRigPackageMeasure, outputEdge: Int) -> BroadcastLayeredRigMemoryEstimate {
        typealias S = BroadcastLayeredRigSaturating
        let textureBytes = S.multiply(measure.textureTexels, 4)
        let geometryBytes = S.add(S.multiply(measure.vertexCount, 16), S.multiply(measure.triangleCount, 6))
        let transientBytes = S.add(measure.maxPngBytes, S.multiply(S.multiply(measure.maxLayerTexels, 4), 2))
        let manifestBytes = min(S.multiply(measure.jsonBytes, 4), manifestTransientCapBytes)
        let loadPeakBytes = S.sum(textureBytes, geometryBytes, transientBytes, manifestBytes, fixedOverheadBytes)
        let steadyBytes = S.sum(
            textureBytes, geometryBytes,
            S.multiply(Self.outputBytes(edge: outputEdge), 3), Self.readbackBytes(edge: outputEdge),
            fixedOverheadBytes
        )
        return BroadcastLayeredRigMemoryEstimate(
            loadPeakBytes: loadPeakBytes, steadyBytes: steadyBytes, estimateBytes: max(loadPeakBytes, steadyBytes)
        )
    }

    /// `availableBytes == 0` means the remaining memory could not be measured.
    func admits(estimateBytes: UInt64, availableBytes: UInt64) -> Bool {
        guard estimateBytes <= maxRigBytes else { return false }
        if availableBytes == 0 { return true }
        return availableBytes >= reserveBytes && estimateBytes <= availableBytes - reserveBytes
    }

    func targetTier(
        level: BroadcastLayeredRigMemoryPressureLevel, pressureSinceMs: UInt64?,
        availableBytes: UInt64, nowMs: UInt64
    ) -> BroadcastLayeredRigMemoryTier {
        if level == .critical || (availableBytes > 0 && availableBytes < stopFloorBytes) {
            return .stopped
        }
        if availableBytes > 0 && availableBytes < reduceFloorBytes {
            return .reduced
        }
        if level == .warning {
            if let since = pressureSinceMs, nowMs >= since, nowMs - since >= sustainedWarningMs {
                return .reduced
            }
            return .loadsSuspended
        }
        return .normal
    }
}

/// Escalates at once and recovers only after the lower target has held for `recoveryHoldMs`.
struct BroadcastLayeredRigMemoryTierTracker {
    let policy: BroadcastLayeredRigMemoryPolicy
    private(set) var tier: BroadcastLayeredRigMemoryTier = .normal
    private var pressureSinceMs: UInt64?
    private var recoveryStartedMs: UInt64?
    private var recoveryTarget: BroadcastLayeredRigMemoryTier = .normal

    init(policy: BroadcastLayeredRigMemoryPolicy = .init()) {
        self.policy = policy
    }

    mutating func update(
        level: BroadcastLayeredRigMemoryPressureLevel, availableBytes: UInt64, nowMs: UInt64
    ) -> BroadcastLayeredRigMemoryTier {
        if level == .normal {
            pressureSinceMs = nil
        } else if pressureSinceMs == nil {
            pressureSinceMs = nowMs
        }
        let target = policy.targetTier(
            level: level, pressureSinceMs: pressureSinceMs, availableBytes: availableBytes, nowMs: nowMs
        )
        if target >= tier {
            tier = target
            recoveryStartedMs = nil
            recoveryTarget = .normal
            return tier
        }
        if let started = recoveryStartedMs {
            recoveryTarget = max(recoveryTarget, target)
            if nowMs >= started, nowMs - started >= policy.recoveryHoldMs {
                tier = recoveryTarget
                recoveryStartedMs = nil
                recoveryTarget = .normal
            }
        } else {
            recoveryStartedMs = nowMs
            recoveryTarget = target
        }
        return tier
    }
}
