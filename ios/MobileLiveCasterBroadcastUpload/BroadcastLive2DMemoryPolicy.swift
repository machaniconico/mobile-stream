import Foundation

struct BroadcastLive2DTexturePlan {
    let sampleSize: Int
    let decodedBounds: [(width: Int, height: Int)]
    let totalDecodedBytes: UInt64
}

struct BroadcastLive2DMemoryPolicy: Equatable {
    var reserveBytes: UInt64 = 12 * 1024 * 1024
    var purgeFloorBytes: UInt64 = 6 * 1024 * 1024
    var fixedOverheadBytes: UInt64 = 10 * 1024 * 1024
    var maxMocBytes = 8 * 1024 * 1024
    var maxJsonBytes = 2 * 1024 * 1024
    var maxTextureCount = 16
    var maxTextureEdge = 1024
    var maxDecodedTextureBytes = 16 * 1024 * 1024
    var maxSampleSize = 8

    func estimatedCostBytes(mocBytes: UInt64, decodedTextureBytes: UInt64) -> UInt64 {
        let (mocCost, mocOverflow) = mocBytes.multipliedReportingOverflow(by: 3)
        let (assetCost, assetOverflow) = mocCost.addingReportingOverflow(decodedTextureBytes)
        let (total, totalOverflow) = assetCost.addingReportingOverflow(fixedOverheadBytes)
        return mocOverflow || assetOverflow || totalOverflow ? .max : total
    }

    func admits(estimatedCostBytes: UInt64, availableBytes: UInt64) -> Bool {
        availableBytes == 0 ||
            (availableBytes >= reserveBytes && estimatedCostBytes <= availableBytes - reserveBytes)
    }

    func shouldPurge(level: BroadcastLive2DMemoryPressureLevel, availableBytes: UInt64) -> Bool {
        level == .critical || (availableBytes > 0 && availableBytes < purgeFloorBytes)
    }

    func planTextures(bounds: [(width: Int, height: Int)], budgetBytes: UInt64) throws -> BroadcastLive2DTexturePlan {
        guard !bounds.isEmpty, bounds.count <= maxTextureCount,
              bounds.allSatisfy({ $0.width > 0 && $0.height > 0 }) else {
            throw BroadcastLive2DRenderError.invalidInput("texture bounds")
        }

        let budget = min(budgetBytes, UInt64(max(0, maxDecodedTextureBytes)))
        var sampleSize = 1
        while sampleSize <= maxSampleSize {
            let decoded = bounds.map { bound in
                (width: (bound.width - 1) / sampleSize + 1, height: (bound.height - 1) / sampleSize + 1)
            }
            if let total = decodedBytes(for: decoded, within: budget) {
                return BroadcastLive2DTexturePlan(sampleSize: sampleSize, decodedBounds: decoded, totalDecodedBytes: total)
            }
            guard sampleSize <= maxSampleSize / 2 else { break }
            sampleSize *= 2
        }
        throw BroadcastLive2DRenderError.memoryPressure
    }

    private func decodedBytes(for bounds: [(width: Int, height: Int)], within budget: UInt64) -> UInt64? {
        var remaining = budget
        for (width, height) in bounds {
            guard max(width, height) <= maxTextureEdge else { return nil }
            let rowBudget = remaining / 4 / UInt64(height)
            guard UInt64(width) <= rowBudget else { return nil }
            remaining -= UInt64(width) * UInt64(height) * 4
        }
        return budget - remaining
    }
}
