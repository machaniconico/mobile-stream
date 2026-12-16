import Foundation

/// Dark-stroke refinement for pixel-feature anchors, matching the browser fallback.
enum LiveCasterStillImageAnchorRefiner {
    private static let alphaThreshold: UInt8 = 16
    private static let minimumLumaDrop = 24.0
    private static let searchRadiusX = 0.1
    private static let searchRadiusY = 0.035
    private static let maximumStrokeWidth = 0.16
    private static let maximumStrokeHeight = 0.07
    private static let minimumStrokePixels = 3
    private static let requiredScoreLead = 1.25

    struct Point: Equatable {
        let x: Double
        let y: Double

        fileprivate var isInsideImage: Bool {
            (0.0...1.0).contains(x) && (0.0...1.0).contains(y)
        }
    }

    struct Anchors: Equatable {
        let leftEye: Point
        let rightEye: Point
        let mouthCenter: Point
    }

    private struct Stroke {
        let point: Point
        let score: Double
    }

    /// A nil result leaves all baseline anchors in place.
    static func refine(
        pixels: [UInt8],
        width: Int,
        height: Int,
        leftEye: Point?,
        rightEye: Point?,
        mouthCenter: Point?,
        foregroundBoundsHeight: Double? = nil,
        premultipliedAlpha: Bool = false
    ) -> Anchors? {
        guard let leftEye, let rightEye, let mouthCenter,
              leftEye.isInsideImage, rightEye.isInsideImage, mouthCenter.isInsideImage,
              width > 0, height > 0, pixels.count / 4 / width >= height else {
            return nil
        }

        var boundsHeight = foregroundBoundsHeight ?? 1.0
        if !boundsHeight.isFinite || boundsHeight <= 0 { boundsHeight = 1.0 }
        let foregroundHeight = boundsHeight * Double(height)
        let roundedDistance = max(2, (0.02 * foregroundHeight).rounded())
        guard roundedDistance < Double(height) else { return nil }
        let distance = Int(roundedDistance)

        func opaqueLuma(x: Int, y: Int) -> Double? {
            let offset = (y * width + x) * 4
            let alpha = pixels[offset + 3]
            guard alpha > alphaThreshold else { return nil }
            var red = Double(pixels[offset])
            var green = Double(pixels[offset + 1])
            var blue = Double(pixels[offset + 2])
            if premultipliedAlpha && alpha < 255 {
                red = min(255.0, red * 255.0 / Double(alpha))
                green = min(255.0, green * 255.0 / Double(alpha))
                blue = min(255.0, blue * 255.0 / Double(alpha))
            }
            return 0.2126 * red + 0.7152 * green + 0.0722 * blue
        }

        func contrast(x: Int, y: Int) -> Double {
            guard y >= distance, y < height - distance,
                  let center = opaqueLuma(x: x, y: y),
                  let above = opaqueLuma(x: x, y: y - distance),
                  let below = opaqueLuma(x: x, y: y + distance) else {
                return 0
            }
            let drop = min(above, below) - center
            return drop >= minimumLumaDrop ? drop : 0
        }

        guard let refinedLeft = findStroke(width: width, height: height, contrast: contrast, seed: leftEye),
              let refinedRight = findStroke(width: width, height: height, contrast: contrast, seed: rightEye),
              let refinedMouth = findStroke(width: width, height: height, contrast: contrast, seed: mouthCenter) else {
            return nil
        }
        let eyeMouthGap = refinedMouth.y - (refinedLeft.y + refinedRight.y) / 2
        guard refinedLeft.x < refinedMouth.x, refinedMouth.x < refinedRight.x,
              (0.1...0.34).contains(eyeMouthGap) else {
            return nil
        }

        return Anchors(leftEye: refinedLeft, rightEye: refinedRight, mouthCenter: refinedMouth)
    }

    private static func findStroke(
        width: Int,
        height: Int,
        contrast: (Int, Int) -> Double,
        seed: Point
    ) -> Point? {
        let minX = max(0, Int(floor((seed.x - searchRadiusX) * Double(width))))
        let maxX = min(width - 1, Int(ceil((seed.x + searchRadiusX) * Double(width))))
        let minY = max(0, Int(floor((seed.y - searchRadiusY) * Double(height))))
        let maxY = min(height - 1, Int(ceil((seed.y + searchRadiusY) * Double(height))))
        var visited = [Bool](repeating: false, count: width * height)
        var strokes: [Stroke] = []

        for startY in minY...maxY {
            for startX in minX...maxX {
                let start = startY * width + startX
                if visited[start] || contrast(startX, startY) == 0 { continue }

                // Follow the whole stroke so a fringe or collar cannot pass as a short line.
                var stack = [start]
                visited[start] = true
                var score = 0.0
                var sumX = 0.0
                var sumY = 0.0
                var count = 0
                var left = startX
                var right = startX
                var top = startY
                var bottom = startY
                while let index = stack.popLast() {
                    let x = index % width
                    let y = index / width
                    let weight = contrast(x, y)
                    score += weight
                    sumX += (Double(x) + 0.5) * weight
                    sumY += (Double(y) + 0.5) * weight
                    count += 1
                    left = min(left, x)
                    right = max(right, x)
                    top = min(top, y)
                    bottom = max(bottom, y)
                    for nextY in max(0, y - 1)...min(height - 1, y + 1) {
                        for nextX in max(0, x - 1)...min(width - 1, x + 1) {
                            let next = nextY * width + nextX
                            if !visited[next] && contrast(nextX, nextY) > 0 {
                                visited[next] = true
                                stack.append(next)
                            }
                        }
                    }
                }
                let centroidX = sumX / score
                let centroidY = sumY / score
                if count >= minimumStrokePixels,
                   Double(right - left + 1) <= maximumStrokeWidth * Double(width),
                   Double(bottom - top + 1) <= maximumStrokeHeight * Double(height),
                   centroidX >= Double(minX), centroidX <= Double(maxX + 1),
                   centroidY >= Double(minY), centroidY <= Double(maxY + 1) {
                    let point = Point(x: centroidX / Double(width), y: centroidY / Double(height))
                    strokes.append(Stroke(point: point, score: score))
                }
            }
        }

        strokes.sort { $0.score > $1.score }
        guard let best = strokes.first else { return nil }
        if strokes.count > 1 && best.score < strokes[1].score * requiredScoreLead { return nil }
        return best.point
    }
}
