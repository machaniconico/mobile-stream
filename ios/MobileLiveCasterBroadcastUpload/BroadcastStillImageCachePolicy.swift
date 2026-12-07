import Foundation

struct BroadcastStillImageCacheInsertion {
    let cached: Bool
    let evictedKeys: [String]
}

struct BroadcastStillImageTargetSize: Equatable {
    let width: Int
    let height: Int
}

struct BroadcastStillImageCacheAdmission {
    private(set) var isEnabled = true
    private(set) var generation: UInt64 = 0

    mutating func setEnabled(_ enabled: Bool) -> Bool {
        guard enabled != isEnabled else {
            return false
        }
        isEnabled = enabled
        generation &+= 1
        return !enabled
    }

    mutating func invalidate() {
        generation &+= 1
    }

    func permits(expectedGeneration: UInt64) -> Bool {
        isEnabled && generation == expectedGeneration
    }
}

func broadcastStillImageTargetSize(
    width rawWidth: Double,
    height rawHeight: Double,
    pixelQuantum: Int,
    maximumLongEdge: Int,
    maximumPixelCount: Int
) -> BroadcastStillImageTargetSize {
    guard
        rawWidth.isFinite,
        rawHeight.isFinite,
        rawWidth > 0,
        rawHeight > 0,
        pixelQuantum > 0,
        maximumLongEdge > 0,
        maximumPixelCount > 0
    else {
        return BroadcastStillImageTargetSize(width: 0, height: 0)
    }

    func constrained(_ inputWidth: Double, _ inputHeight: Double) -> (Double, Double) {
        var width = inputWidth
        var height = inputHeight
        let longEdge = max(width, height)
        if longEdge > Double(maximumLongEdge) {
            let scale = Double(maximumLongEdge) / longEdge
            width *= scale
            height *= scale
        }
        let pixelCount = width * height
        if pixelCount > Double(maximumPixelCount) {
            let scale = sqrt(Double(maximumPixelCount) / pixelCount)
            width *= scale
            height *= scale
        }
        return (width, height)
    }

    var (width, height) = constrained(rawWidth, rawHeight)
    let quantum = Double(pixelQuantum)
    width = ceil(width / quantum) * quantum
    height = ceil(height / quantum) * quantum
    (width, height) = constrained(width, height)

    return BroadcastStillImageTargetSize(
        width: max(1, Int(width.rounded(.down))),
        height: max(1, Int(height.rounded(.down)))
    )
}

struct BroadcastStillImageCachePolicy {
    let byteBudget: Int

    private(set) var totalBytes = 0
    private var costsByKey: [String: Int] = [:]
    private var keysByRecency: [String] = []

    init(byteBudget: Int) {
        self.byteBudget = max(0, byteBudget)
    }

    var keysInLeastRecentlyUsedOrder: [String] {
        keysByRecency
    }

    func contains(_ key: String) -> Bool {
        costsByKey[key] != nil
    }

    mutating func recordAccess(for key: String) -> Bool {
        guard costsByKey[key] != nil else {
            return false
        }
        promote(key)
        return true
    }

    mutating func insert(key: String, byteCount: Int) -> BroadcastStillImageCacheInsertion {
        guard byteCount > 0, byteCount <= byteBudget else {
            return BroadcastStillImageCacheInsertion(cached: false, evictedKeys: [])
        }

        var evictedKeys: [String] = []
        if let existingCost = costsByKey.removeValue(forKey: key) {
            totalBytes -= existingCost
            keysByRecency.removeAll { $0 == key }
            evictedKeys.append(key)
        }

        while byteCount > byteBudget - totalBytes, let leastRecentlyUsedKey = keysByRecency.first {
            keysByRecency.removeFirst()
            if let evictedCost = costsByKey.removeValue(forKey: leastRecentlyUsedKey) {
                totalBytes -= evictedCost
                evictedKeys.append(leastRecentlyUsedKey)
            }
        }

        costsByKey[key] = byteCount
        keysByRecency.append(key)
        totalBytes += byteCount
        return BroadcastStillImageCacheInsertion(cached: true, evictedKeys: evictedKeys)
    }

    mutating func removeAll() -> [String] {
        let removedKeys = keysByRecency
        costsByKey.removeAll(keepingCapacity: true)
        keysByRecency.removeAll(keepingCapacity: true)
        totalBytes = 0
        return removedKeys
    }

    private mutating func promote(_ key: String) {
        keysByRecency.removeAll { $0 == key }
        keysByRecency.append(key)
    }
}
