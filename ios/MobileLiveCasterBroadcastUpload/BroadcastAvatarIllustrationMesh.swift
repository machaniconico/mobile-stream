import Foundation

struct BroadcastAvatarIllustrationMeshRig {
    var meshColumns: Int = 8
    var meshRows: Int = 16
    var faceCenterX: Double = 0.5
    var faceCenterY: Double = 0.42
    var faceRange: Double = 0.34
    var hairLineY: Double = 0.34
    var shoulderLineY: Double = 0.62
    var leftEyeX: Double = 0.42
    var rightEyeX: Double = 0.58
    var eyeLineY: Double = 0.35
    var mouthCenterX: Double = 0.5
    var mouthLineY: Double = 0.5
}

struct BroadcastAvatarIllustrationMeshMotion {
    var meshWarp: Double = 0
    var depthTilt: Double = 0
    var eyeSquint: Double = 0
    var leftEyeSquint: Double?
    var rightEyeSquint: Double?
    var mouthDeform: Double = 0
    var hairSway: Double = 0
    var shoulderSway: Double = 0
}

struct BroadcastAvatarIllustrationMeshSafety {
    let isFinite: Bool
    let outerBoundaryFixed: Bool
    let maxDisplacement: Double
    let minTriangleAreaRatio: Double
    let appliedDisplacementScale: Double
    let safetyIterations: Int
}

struct BroadcastAvatarIllustrationMesh {
    let meshColumns: Int
    let meshRows: Int
    let vertices: [Double]
    let safety: BroadcastAvatarIllustrationMeshSafety
}

struct BroadcastAvatarIllustrationRenderPoint: Equatable {
    let x: Double
    let y: Double
}

struct BroadcastAvatarIllustrationRenderRect: Equatable {
    let minX: Double
    let minY: Double
    let width: Double
    let height: Double
}

struct BroadcastAvatarIllustrationResolvedExpressions: Equatable {
    let eyeSquint: Double
    let leftEyeSquint: Double
    let rightEyeSquint: Double
    let mouthDeform: Double
}

enum BroadcastAvatarIllustrationExpressionResolver {
    static func resolve(
        blink: Double = 0,
        eyeSquint: Double? = nil,
        leftEyeSquint: Double? = nil,
        rightEyeSquint: Double? = nil,
        mouthOpen: Double = 0,
        mouthDeform: Double = 0
    ) -> BroadcastAvatarIllustrationResolvedExpressions {
        let boundedBlink = bounded(blink)
        let boundedExplicitEyeSquint = bounded(eyeSquint)
        let boundedLeftEyeSquint = bounded(leftEyeSquint, fallback: boundedExplicitEyeSquint)
        let boundedRightEyeSquint = bounded(rightEyeSquint, fallback: boundedExplicitEyeSquint)
        let boundedEyeSquint = eyeSquint == nil
            ? (boundedLeftEyeSquint + boundedRightEyeSquint) * 0.5
            : boundedExplicitEyeSquint
        return BroadcastAvatarIllustrationResolvedExpressions(
            eyeSquint: max(boundedBlink, boundedEyeSquint),
            leftEyeSquint: max(boundedBlink, boundedLeftEyeSquint),
            rightEyeSquint: max(boundedBlink, boundedRightEyeSquint),
            mouthDeform: max(bounded(mouthOpen), bounded(mouthDeform))
        )
    }

    private static func bounded(_ value: Double?, fallback: Double = 0) -> Double {
        guard let value, value.isFinite else {
            return fallback
        }
        return min(max(value, 0), 1)
    }
}

enum BroadcastAvatarIllustrationFallbackGeometry {
    static func eyeHeight(
        squint: Double,
        openHeight: Double = 42,
        minimumHeight: Double = 5
    ) -> Double {
        let boundedSquint = squint.isFinite ? min(max(squint, 0), 1) : 0
        let boundedOpenHeight = openHeight.isFinite ? max(openHeight, 0) : 0
        let boundedMinimumHeight = minimumHeight.isFinite ? max(minimumHeight, 0) : 0
        return max(boundedOpenHeight * (1 - boundedSquint), boundedMinimumHeight)
    }
}

struct BroadcastAvatarIllustrationSliceGeometry: Equatable {
    let normalizedCenterY: Double
    let clipRect: BroadcastAvatarIllustrationRenderRect
}

struct BroadcastAvatarIllustrationRenderGeometry {
    let rect: BroadcastAvatarIllustrationRenderRect

    static func aspectFit(
        sourceWidth: Double,
        sourceHeight: Double,
        in bounds: BroadcastAvatarIllustrationRenderRect
    ) -> BroadcastAvatarIllustrationRenderGeometry? {
        guard let contentRect = aspectFitContentRect(
            sourceWidth: sourceWidth,
            sourceHeight: sourceHeight,
            in: bounds
        ) else {
            return nil
        }
        return BroadcastAvatarIllustrationRenderGeometry(rect: contentRect)
    }

    static func aspectFitContentRect(
        sourceWidth: Double,
        sourceHeight: Double,
        in bounds: BroadcastAvatarIllustrationRenderRect
    ) -> BroadcastAvatarIllustrationRenderRect? {
        let dimensions = [sourceWidth, sourceHeight, bounds.minX, bounds.minY, bounds.width, bounds.height]
        guard dimensions.allSatisfy(\.isFinite),
              sourceWidth > 0,
              sourceHeight > 0,
              bounds.width > 0,
              bounds.height > 0 else {
            return nil
        }

        let boundsMaxX = bounds.minX + bounds.width
        let boundsMaxY = bounds.minY + bounds.height
        guard boundsMaxX.isFinite, boundsMaxY.isFinite else {
            return nil
        }

        let sourceAspect = sourceWidth / sourceHeight
        let boundsAspect = bounds.width / bounds.height
        let fitToWidth: Bool
        if sourceAspect.isFinite, sourceAspect > 0, boundsAspect.isFinite, boundsAspect > 0 {
            fitToWidth = sourceAspect > boundsAspect
        } else {
            let sourceLogAspect = log(sourceWidth) - log(sourceHeight)
            let boundsLogAspect = log(bounds.width) - log(bounds.height)
            guard sourceLogAspect.isFinite, boundsLogAspect.isFinite else {
                return nil
            }
            fitToWidth = sourceLogAspect > boundsLogAspect
        }

        let fittedWidth: Double
        let fittedHeight: Double
        if fitToWidth {
            fittedWidth = bounds.width
            fittedHeight = scaledDimension(bounds.width, by: sourceHeight, dividedBy: sourceWidth)
        } else {
            fittedWidth = scaledDimension(bounds.height, by: sourceWidth, dividedBy: sourceHeight)
            fittedHeight = bounds.height
        }

        guard fittedWidth.isFinite,
              fittedHeight.isFinite,
              fittedWidth > 0,
              fittedHeight > 0 else {
            return nil
        }

        let boundedWidth = min(fittedWidth, bounds.width)
        let boundedHeight = min(fittedHeight, bounds.height)
        let minX = bounds.minX + (bounds.width - boundedWidth) * 0.5
        let minY = bounds.minY + (bounds.height - boundedHeight) * 0.5
        let maxX = minX + boundedWidth
        let maxY = minY + boundedHeight
        guard [minX, minY, maxX, maxY].allSatisfy(\.isFinite),
              minX >= bounds.minX,
              minY >= bounds.minY,
              maxX <= boundsMaxX,
              maxY <= boundsMaxY else {
            return nil
        }

        return BroadcastAvatarIllustrationRenderRect(
            minX: minX,
            minY: minY,
            width: boundedWidth,
            height: boundedHeight
        )
    }

    private static func scaledDimension(
        _ containerDimension: Double,
        by sourceNumerator: Double,
        dividedBy sourceDenominator: Double
    ) -> Double {
        let direct = containerDimension * (sourceNumerator / sourceDenominator)
        if direct.isFinite, direct > 0 {
            return direct
        }
        return exp(log(containerDimension) + log(sourceNumerator) - log(sourceDenominator))
    }

    func meshSourcePoint(column: Int, row: Int, columns: Int, rows: Int) -> BroadcastAvatarIllustrationRenderPoint {
        BroadcastAvatarIllustrationRenderPoint(
            x: rect.minX + Double(column) * rect.width / Double(columns),
            y: rect.minY + Double(row) * rect.height / Double(rows)
        )
    }

    func meshDestinationPoint(
        column: Int,
        row: Int,
        columns: Int,
        vertices: [Double]
    ) -> BroadcastAvatarIllustrationRenderPoint {
        let offset = (row * (columns + 1) + column) * 2
        return BroadcastAvatarIllustrationRenderPoint(
            x: rect.minX + vertices[offset] * rect.width,
            y: rect.minY + vertices[offset + 1] * rect.height
        )
    }

    func slice(index: Int, count: Int, overlap: Double = 1) -> BroadcastAvatarIllustrationSliceGeometry? {
        guard count > 0,
              index >= 0,
              index < count,
              rect.width.isFinite,
              rect.height.isFinite,
              rect.width > 0,
              rect.height > 0,
              overlap.isFinite,
              overlap >= 0 else {
            return nil
        }
        let top = Double(index) * rect.height / Double(count)
        let bottom = Double(index + 1) * rect.height / Double(count)
        return BroadcastAvatarIllustrationSliceGeometry(
            normalizedCenterY: (top + bottom) * 0.5 / rect.height,
            clipRect: BroadcastAvatarIllustrationRenderRect(
                minX: rect.minX - rect.width * 0.08,
                minY: rect.minY + top,
                width: rect.width * 1.16,
                height: max(1, bottom - top + overlap)
            )
        )
    }
}

enum BroadcastAvatarIllustrationMeshGenerator {
    static let maxDisplacement = 0.04
    static let minimumTriangleAreaRatio = 0.25

    private struct NormalizedRig {
        let meshColumns: Int
        let meshRows: Int
        let faceCenterX: Double
        let faceCenterY: Double
        let faceRange: Double
        let hairLineY: Double
        let shoulderLineY: Double
        let leftEyeX: Double
        let rightEyeX: Double
        let eyeLineY: Double
        let mouthCenterX: Double
        let mouthLineY: Double
    }

    static func generate(
        rig inputRig: BroadcastAvatarIllustrationMeshRig,
        motion inputMotion: BroadcastAvatarIllustrationMeshMotion = BroadcastAvatarIllustrationMeshMotion()
    ) -> BroadcastAvatarIllustrationMesh {
        let rig = normalize(inputRig)
        let neutral = neutralVertices(columns: rig.meshColumns, rows: rig.meshRows)
        let displacements = createDisplacements(neutral: neutral, rig: rig, motion: inputMotion)
        var scale = 1.0
        var iterations = 0
        var vertices = apply(neutral: neutral, displacements: displacements, scale: scale)
        var minimumAreaRatio = minAreaRatio(vertices, columns: rig.meshColumns, rows: rig.meshRows)

        while (!allFinite(vertices) || minimumAreaRatio < minimumTriangleAreaRatio) && iterations < 64 {
            scale *= 0.8
            iterations += 1
            vertices = apply(neutral: neutral, displacements: displacements, scale: scale)
            minimumAreaRatio = minAreaRatio(vertices, columns: rig.meshColumns, rows: rig.meshRows)
        }

        if !allFinite(vertices) || minimumAreaRatio < minimumTriangleAreaRatio {
            scale = 0
            vertices = neutral
            minimumAreaRatio = 1
        }

        return BroadcastAvatarIllustrationMesh(
            meshColumns: rig.meshColumns,
            meshRows: rig.meshRows,
            vertices: vertices,
            safety: BroadcastAvatarIllustrationMeshSafety(
                isFinite: allFinite(vertices),
                outerBoundaryFixed: hasFixedOuterBoundary(vertices, neutral: neutral, columns: rig.meshColumns, rows: rig.meshRows),
                maxDisplacement: maximumDisplacement(vertices, neutral: neutral),
                minTriangleAreaRatio: minimumAreaRatio,
                appliedDisplacementScale: scale,
                safetyIterations: iterations
            )
        )
    }

    private static func normalize(_ rig: BroadcastAvatarIllustrationMeshRig) -> NormalizedRig {
        NormalizedRig(
            meshColumns: clamp(rig.meshColumns, 4, 16),
            meshRows: clamp(rig.meshRows, 8, 32),
            faceCenterX: clamp(finite(rig.faceCenterX, fallback: 0.5), 0, 1),
            faceCenterY: clamp(finite(rig.faceCenterY, fallback: 0.42), 0, 1),
            faceRange: clamp(finite(rig.faceRange, fallback: 0.34), 0.08, 0.6),
            hairLineY: clamp(finite(rig.hairLineY, fallback: 0.34), 0, 1),
            shoulderLineY: clamp(finite(rig.shoulderLineY, fallback: 0.62), 0, 1),
            leftEyeX: clamp(finite(rig.leftEyeX, fallback: 0.42), 0, 1),
            rightEyeX: clamp(finite(rig.rightEyeX, fallback: 0.58), 0, 1),
            eyeLineY: clamp(finite(rig.eyeLineY, fallback: 0.35), 0, 1),
            mouthCenterX: clamp(finite(rig.mouthCenterX, fallback: 0.5), 0, 1),
            mouthLineY: clamp(finite(rig.mouthLineY, fallback: 0.5), 0, 1)
        )
    }

    private static func neutralVertices(columns: Int, rows: Int) -> [Double] {
        let vertexColumns = columns + 1
        var vertices = Array(repeating: 0.0, count: vertexColumns * (rows + 1) * 2)
        for row in 0...rows {
            for column in 0...columns {
                let offset = (row * vertexColumns + column) * 2
                vertices[offset] = Double(column) / Double(columns)
                vertices[offset + 1] = Double(row) / Double(rows)
            }
        }
        return vertices
    }

    private static func createDisplacements(
        neutral: [Double],
        rig: NormalizedRig,
        motion: BroadcastAvatarIllustrationMeshMotion
    ) -> [Double] {
        var displacements = Array(repeating: 0.0, count: neutral.count)
        let legacyEyeSquint = clamp(finite(motion.eyeSquint, fallback: 0), 0, 1)
        let leftEyeSquint = clamp(finite(motion.leftEyeSquint, fallback: legacyEyeSquint), 0, 1)
        let rightEyeSquint = clamp(finite(motion.rightEyeSquint, fallback: legacyEyeSquint), 0, 1)
        let mouthDeform = clamp(finite(motion.mouthDeform, fallback: 0), 0, 1)
        let meshWarp = clamp(finite(motion.meshWarp, fallback: 0), -1, 1)
        let depthTilt = clamp(finite(motion.depthTilt, fallback: 0), 0, 1)
        let hairSway = clamp(finite(motion.hairSway, fallback: 0), -1, 1)
        let shoulderSway = clamp(finite(motion.shoulderSway, fallback: 0), -1, 1)
        let eyeSpread = max(abs(rig.rightEyeX - rig.leftEyeX), 0.08)
        let eyeRadiusX = clamp(eyeSpread * 0.42, 0.045, 0.095)
        let eyeRadiusY = clamp(rig.faceRange * 0.17, 0.04, 0.085)
        let mouthRadiusX = clamp(max(eyeSpread * 0.72, rig.faceRange * 0.32), 0.075, 0.18)
        let mouthRadiusY = clamp(rig.faceRange * 0.28, 0.06, 0.14)
        let faceRadiusX = clamp(max(eyeSpread * 1.35, rig.faceRange * 0.72), 0.12, 0.42)
        let faceRadiusY = clamp(rig.faceRange * 0.68, 0.09, 0.4)
        let hairCenterY = (rig.hairLineY + rig.eyeLineY) * 0.5
        let hairRadiusY = clamp(abs(rig.eyeLineY - rig.hairLineY) * 0.52, 0.025, 0.14)
        let shoulderRadiusY = clamp(max((1 - rig.shoulderLineY) * 0.32, rig.faceRange * 0.18), 0.055, 0.18)

        let vertexColumns = rig.meshColumns + 1
        for row in 1..<rig.meshRows {
            for column in 1..<rig.meshColumns {
                let offset = (row * vertexColumns + column) * 2
                let x = neutral[offset]
                let y = neutral[offset + 1]
                var displacementX = 0.0
                var displacementY = 0.0

                let leftEyeWeight = compactRbf(x, y, rig.leftEyeX, rig.eyeLineY, eyeRadiusX, eyeRadiusY)
                let rightEyeWeight = compactRbf(x, y, rig.rightEyeX, rig.eyeLineY, eyeRadiusX, eyeRadiusY)
                displacementY += (rig.eyeLineY - y) * 0.68 * leftEyeSquint * leftEyeWeight
                displacementY += (rig.eyeLineY - y) * 0.68 * rightEyeSquint * rightEyeWeight

                let mouthWeight = compactRbf(x, y, rig.mouthCenterX, rig.mouthLineY, mouthRadiusX, mouthRadiusY)
                displacementY += sign(y - rig.mouthLineY) * 0.02 * mouthDeform * mouthWeight

                let faceWeight = compactRbf(x, y, rig.faceCenterX, rig.faceCenterY, faceRadiusX, faceRadiusY)
                let faceX = (x - rig.faceCenterX) / faceRadiusX
                let faceY = (y - rig.faceCenterY) / faceRadiusY
                displacementX += meshWarp * 0.018 * faceWeight
                displacementX += depthTilt * 0.012 * faceX * faceWeight
                displacementY += depthTilt * 0.006 * faceY * faceWeight

                let hairWeight = compactRbf(x, y, rig.faceCenterX, hairCenterY, faceRadiusX * 1.08, hairRadiusY)
                displacementX += hairSway * 0.02 * hairWeight

                let shoulderWeight = compactRbf(x, y, rig.faceCenterX, rig.shoulderLineY, 0.46, shoulderRadiusY)
                displacementX += shoulderSway * 0.02 * shoulderWeight

                guard displacementX.isFinite, displacementY.isFinite else {
                    continue
                }
                let magnitude = hypot(displacementX, displacementY)
                let displacementLimit = maxDisplacement - 1e-7
                let displacementScale = magnitude > displacementLimit ? displacementLimit / magnitude : 1
                displacements[offset] = displacementX * displacementScale
                displacements[offset + 1] = displacementY * displacementScale
            }
        }
        return displacements
    }

    private static func compactRbf(
        _ x: Double,
        _ y: Double,
        _ centerX: Double,
        _ centerY: Double,
        _ radiusX: Double,
        _ radiusY: Double
    ) -> Double {
        let normalizedX = (x - centerX) / max(radiusX, Double.ulpOfOne)
        let normalizedY = (y - centerY) / max(radiusY, Double.ulpOfOne)
        let radiusSquared = normalizedX * normalizedX + normalizedY * normalizedY
        guard radiusSquared.isFinite, radiusSquared < 1 else {
            return 0
        }
        let compactDistance = 1 - radiusSquared
        return compactDistance * compactDistance
    }

    private static func apply(neutral: [Double], displacements: [Double], scale: Double) -> [Double] {
        zip(neutral, displacements).map { $0 + $1 * scale }
    }

    private static func minAreaRatio(_ vertices: [Double], columns: Int, rows: Int) -> Double {
        let neutralDoubleArea = 1 / Double(columns * rows)
        let vertexColumns = columns + 1
        var minimumRatio = Double.infinity
        for row in 0..<rows {
            for column in 0..<columns {
                let topLeft = row * vertexColumns + column
                let topRight = topLeft + 1
                let bottomLeft = topLeft + vertexColumns
                let bottomRight = bottomLeft + 1
                minimumRatio = min(
                    minimumRatio,
                    triangleArea(vertices, topLeft, topRight, bottomLeft) / neutralDoubleArea,
                    triangleArea(vertices, topRight, bottomRight, bottomLeft) / neutralDoubleArea
                )
            }
        }
        return minimumRatio.isFinite ? minimumRatio : 0
    }

    private static func triangleArea(_ vertices: [Double], _ first: Int, _ second: Int, _ third: Int) -> Double {
        let firstOffset = first * 2
        let secondOffset = second * 2
        let thirdOffset = third * 2
        let firstX = vertices[firstOffset]
        let firstY = vertices[firstOffset + 1]
        let secondX = vertices[secondOffset]
        let secondY = vertices[secondOffset + 1]
        let thirdX = vertices[thirdOffset]
        let thirdY = vertices[thirdOffset + 1]
        return (secondX - firstX) * (thirdY - firstY) - (secondY - firstY) * (thirdX - firstX)
    }

    private static func hasFixedOuterBoundary(
        _ vertices: [Double],
        neutral: [Double],
        columns: Int,
        rows: Int
    ) -> Bool {
        let vertexColumns = columns + 1
        for row in 0...rows {
            for column in 0...columns where row == 0 || row == rows || column == 0 || column == columns {
                let offset = (row * vertexColumns + column) * 2
                if vertices[offset] != neutral[offset] || vertices[offset + 1] != neutral[offset + 1] {
                    return false
                }
            }
        }
        return true
    }

    private static func maximumDisplacement(_ vertices: [Double], neutral: [Double]) -> Double {
        var maximum = 0.0
        for offset in stride(from: 0, to: vertices.count, by: 2) {
            maximum = max(maximum, hypot(vertices[offset] - neutral[offset], vertices[offset + 1] - neutral[offset + 1]))
        }
        return maximum
    }

    private static func allFinite(_ values: [Double]) -> Bool {
        values.allSatisfy(\.isFinite)
    }

    private static func finite(_ value: Double?, fallback: Double) -> Double {
        guard let value, value.isFinite else {
            return fallback
        }
        return value
    }

    private static func clamp<T: Comparable>(_ value: T, _ lowerBound: T, _ upperBound: T) -> T {
        min(max(value, lowerBound), upperBound)
    }

    private static func sign(_ value: Double) -> Double {
        value == 0 ? 0 : (value > 0 ? 1 : -1)
    }
}
