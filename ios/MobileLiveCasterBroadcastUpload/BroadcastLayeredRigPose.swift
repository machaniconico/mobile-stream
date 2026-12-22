import Foundation
import simd

struct BroadcastLayeredRigPose {
    let yaw: Float
    let pitch: Float
    let roll: Float
    let blinkL: Float
    let blinkR: Float
    let mouth: Float
    let breathing: Float

    init(
        yaw: Float = 0, pitch: Float = 0, roll: Float = 0,
        blinkL: Float = 0, blinkR: Float = 0, mouth: Float = 0, breathing: Float = 0
    ) {
        self.yaw = Self.sanitize(yaw, minimum: -1)
        self.pitch = Self.sanitize(pitch, minimum: -1)
        self.roll = Self.sanitize(roll, minimum: -1)
        self.blinkL = Self.sanitize(blinkL, minimum: 0)
        self.blinkR = Self.sanitize(blinkR, minimum: 0)
        self.mouth = Self.sanitize(mouth, minimum: 0)
        self.breathing = Self.sanitize(breathing, minimum: 0)
    }

    static let neutral = Self()

    private static func sanitize(_ value: Float, minimum: Float) -> Float {
        value.isFinite ? min(1, max(minimum, value)) : 0
    }

    var rollRadians: Float { roll * (.pi / 36) }

    func breathingOffset(seconds: Double) -> Float {
        guard seconds.isFinite else { return 0 }
        let phase = seconds.truncatingRemainder(dividingBy: 4.8) * (2 * Double.pi / 4.8)
        return Float(sin(phase) * Double(breathing) * 1.5)
    }

    func expression(for layer: BroadcastLayeredRigLayerMotion, anchors: BroadcastLayeredRigAnchors) -> SIMD4<Float> {
        if layer.source == "mouth" {
            return SIMD4(anchors.mouth.y, 0.13 + 0.87 * mouth, 0, 1)
        }

        let eye: BroadcastLayeredRigEye
        let blink: Float
        // L is the character's left eye, on the right of the image.
        switch layer.side {
        case "L": (eye, blink) = (anchors.left, blinkL)
        case "R": (eye, blink) = (anchors.right, blinkR)
        default: return SIMD4(0, 1, 0, 1)
        }

        switch layer.source {
        case "eyewhite", "irides":
            let fade = min(1, max(0, (blink - 0.78) / 0.22))
            return SIMD4(eye.lashLine.y, 1 - 0.94 * blink, 0, 1 - fade)
        case "eyelash":
            return SIMD4(eye.lashLine.y - eye.lashDrop, 1 - 0.68 * blink, blink * eye.lashDrop, 1)
        default:
            return SIMD4(0, 1, 0, 1)
        }
    }
}

struct BroadcastLayeredRigEye {
    let lashLine: SIMD2<Float>
    let lashDrop: Float
}

struct BroadcastLayeredRigAnchors {
    let face: SIMD2<Float>
    let neck: SIMD2<Float>
    let mouth: SIMD2<Float>
    let left: BroadcastLayeredRigEye
    let right: BroadcastLayeredRigEye
}

struct BroadcastLayeredRigLayerMotion {
    let source: String
    let side: String?
    let headWeight: Float
    let depth: Float

    var followsBreath: Float {
        headWeight > 0 || source == "topwear" || source == "handwear" ? 1 : 0
    }
}

// Match the MSL field order and 16-byte vector alignment.
struct BroadcastLayeredRigFrameUniforms {
    let frame: SIMD4<Float> // Bind-space origin and size.
    let face: SIMD2<Float>
    let neck: SIMD2<Float>
    let pose: SIMD4<Float> // Yaw, pitch, roll in radians, breathing offset.

    init(size: SIMD2<Float>, anchors: BroadcastLayeredRigAnchors, pose: BroadcastLayeredRigPose, seconds: Double) {
        frame = SIMD4(0, 0, size.x, size.y)
        face = anchors.face
        neck = anchors.neck
        self.pose = SIMD4(pose.yaw, pose.pitch, pose.rollRadians, pose.breathingOffset(seconds: seconds))
    }

    // CPU reference for the MSL vertex path, using original bind coordinates for the warp weights.
    func deform(
        _ position: SIMD2<Float>, layer: BroadcastLayeredRigLayerUniforms, sway: SIMD4<Float> = .zero
    ) -> SIMD2<Float> {
        let expression = layer.expression
        var p = position
        p.y = expression.x + (p.y - expression.x) * expression.y + expression.z
        let height = min(1.5, max(0, (neck.y - position.y) / (neck.y - face.y)))
        let lateral = min(1.3, max(-1.3, (position.x - face.x) / 78))
        let influence: Float = 0.56 + 0.44 * smoothstep(0, 1.15, height)
        let yaw = pose.x * layer.motion.x
        let pitch = pose.y * layer.motion.x
        let depth = layer.motion.y
        p.x += yaw * influence * (1.9 + 5.4 * depth - 2.7 * lateral * lateral)
        p.y += pitch * influence * (2.1 + 4 * depth - 1.7 * height * height)
        p.y += yaw * lateral * height * 1.2

        let roll = pose.z * layer.motion.x
        let c = cos(roll)
        let s = sin(roll)
        p -= neck
        p = neck + SIMD2(c * p.x - s * p.y, s * p.x + c * p.y)
        p.y += pose.w * layer.motion.z * (1 - smoothstep(neck.y, neck.y + 280, position.y))
        if sway.x != 0 || sway.y != 0 {
            let t = min(1, max(0, (position.y - sway.z) * sway.w))
            let weight = t * t * (3 - 2 * t)
            p += SIMD2(sway.x, sway.y) * weight
        }
        return p
    }

    func project(_ position: SIMD2<Float>) -> SIMD2<Float> {
        let normalized = (position - SIMD2(frame.x, frame.y)) / SIMD2(frame.z, frame.w)
        return normalized * SIMD2(2, -2) + SIMD2(-1, 1)
    }

    private func smoothstep(_ start: Float, _ end: Float, _ value: Float) -> Float {
        let t = min(1, max(0, (value - start) / (end - start)))
        return t * t * (3 - 2 * t)
    }
}

struct BroadcastLayeredRigLayerUniforms {
    let motion: SIMD4<Float> // Head weight, depth, breathing weight, explicit padding.
    let expression: SIMD4<Float> // Pivot Y, scale, drop, opacity.

    init(motion: BroadcastLayeredRigLayerMotion, anchors: BroadcastLayeredRigAnchors, pose: BroadcastLayeredRigPose) {
        self.motion = SIMD4(motion.headWeight, motion.depth, motion.followsBreath, 0)
        expression = pose.expression(for: motion, anchors: anchors)
    }
}
