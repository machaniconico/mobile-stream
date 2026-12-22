struct BroadcastLayeredRigSecondaryMotion: Equatable {
    private static let stepsPerSecond = 120
    private static let stepSeconds = 1.0 / Double(stepsPerSecond)
    private static let microsecondsPerSecond = 1_000_000

    var sway: SIMD2<Double> = .zero
    var velocity: SIMD2<Double> = .zero
    var input: SIMD2<Double> = .zero
    var lastTimestampUs: Double?
    var remainder = 0
    var steps = 0
    var settled = true

    /// Matches the shared 120 Hz integrator, including Float32 quantization at the pose boundary.
    func advanced(yaw: Double, pitch: Double, roll: Double, nowUs: Double) -> Self {
        guard nowUs >= 0, nowUs <= 9_007_199_254_740_991, nowUs.rounded(.towardZero) == nowUs else {
            return self
        }
        let elapsedUs = lastTimestampUs.map { nowUs - $0 } ?? 0
        guard !elapsedUs.isFinite || elapsedUs >= 0 else { return self }
        let nextInput = SIMD2(
            Self.clamp(Self.normalized(yaw) + 0.25 * Self.normalized(roll), -1, 1),
            Self.normalized(pitch)
        )
        guard lastTimestampUs != nil, elapsedUs.isFinite,
              Self.isFinite(sway), Self.isFinite(velocity), Self.isFinite(input),
              (0..<Self.microsecondsPerSecond).contains(remainder), settled || elapsedUs < 1_000_000 else {
            return Self(input: nextInput, lastTimestampUs: nowUs)
        }

        var next = self
        next.lastTimestampUs = nowUs
        next.remainder = settled ? 0 : remainder + Int(min(elapsedUs, 250_000)) * Self.stepsPerSecond
        next.steps = 0
        while next.remainder >= Self.microsecondsPerSecond {
            (next.sway.x, next.velocity.x) = Self.stepAxis(next.sway.x, next.velocity.x)
            (next.sway.y, next.velocity.y) = Self.stepAxis(next.sway.y, next.velocity.y)
            next.steps += 1
            next.remainder -= Self.microsecondsPerSecond
            if next.sway == .zero && next.velocity == .zero {
                next.remainder = 0
                break
            }
        }
        if nextInput.x != input.x {
            next.velocity.x = Self.clamp(next.velocity.x - 12 * (nextInput.x - input.x), -18, 18)
        }
        if nextInput.y != input.y {
            next.velocity.y = Self.clamp(next.velocity.y - 12 * (nextInput.y - input.y), -18, 18)
        }
        next.input = nextInput
        next.settled = next.sway == .zero && next.velocity == .zero
        return next
    }

    static func layerUniform(
        id: String, depth: Double, rectY: Int, rectHeight: Int, neckY: Double, sway: SIMD2<Double>?
    ) -> SIMD4<Float> {
        guard let sway, sway != .zero, isFinite(sway) else { return .zero }
        let spring: SIMD2<Double>
        let parallax: SIMD2<Double>
        let maxOffset: SIMD2<Double>
        switch id {
        case "front-hair":
            (spring, parallax, maxOffset) = (SIMD2(5, 3), SIMD2(4, 2), SIMD2(8, 4.5))
        case "back-hair":
            (spring, parallax, maxOffset) = (SIMD2(4, 3), SIMD2(-12, -7), SIMD2(7, 4))
        case "topwear":
            (spring, parallax, maxOffset) = (SIMD2(2, 1.5), SIMD2(1, 0.5), SIMD2(2.5, 1.75))
        default:
            return .zero
        }
        let depthGain = 0.75 + 0.25 * clamp(depth, 0, 1)
        let dx = Float(clamp(sway.x * (spring.x + parallax.x * depthGain), -maxOffset.x, maxOffset.x))
        let dy = Float(clamp(sway.y * (spring.y + parallax.y * depthGain), -maxOffset.y, maxOffset.y))
        guard dx != 0 || dy != 0 else { return .zero }
        let rootY = id == "topwear" ? max(Double(rectY), neckY) : Double(rectY)
        let invSpan = 1 / max(32, Double(rectY) + Double(rectHeight) - rootY)
        return SIMD4(dx == 0 ? 0 : dx, dy == 0 ? 0 : dy, Float(rootY), Float(invSpan))
    }

    private static func stepAxis(_ position: Double, _ velocity: Double) -> (Double, Double) {
        var v = clamp(velocity + (-144 * position - 16 * velocity) * stepSeconds, -18, 18)
        let x = clamp(position + v * stepSeconds, -1, 1)
        if (x == 1 && v > 0) || (x == -1 && v < 0) { v = 0 }
        if abs(x) <= 0.0001 && abs(v) <= 0.001 { return (0, 0) }
        return (x, v)
    }

    private static func normalized(_ value: Double) -> Double {
        value.isFinite ? Double(Float(clamp(value, -1, 1))) : 0
    }

    private static func isFinite(_ value: SIMD2<Double>) -> Bool {
        value.x.isFinite && value.y.isFinite
    }

    private static func clamp(_ value: Double, _ minimum: Double, _ maximum: Double) -> Double {
        max(minimum, min(maximum, value))
    }
}
