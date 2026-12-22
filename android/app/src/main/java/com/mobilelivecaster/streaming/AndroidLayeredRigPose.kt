package com.mobilelivecaster.streaming

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

internal class AndroidLayeredRigPose(
    headYaw: Float = 0f,
    headPitch: Float = 0f,
    headRoll: Float = 0f,
    eyeBlinkL: Float = 0f,
    eyeBlinkR: Float = 0f,
    mouthOpen: Float = 0f,
    breath: Float = 0f,
) {
    val headYaw = clamp(headYaw, -1f)
    val headPitch = clamp(headPitch, -1f)
    val headRoll = clamp(headRoll, -1f)
    val eyeBlinkL = clamp(eyeBlinkL, 0f)
    val eyeBlinkR = clamp(eyeBlinkR, 0f)
    val mouthOpen = clamp(mouthOpen, 0f)
    val breath = clamp(breath, 0f)
    val rollRadians get() = headRoll * (PI / 36).toFloat()

    fun breathingOffset(seconds: Double): Float =
        if (seconds.isFinite()) (sin((seconds % 4.8) * (2 * PI / 4.8)) * breath * 1.5).toFloat() else 0f

    companion object {
        private fun clamp(value: Float, min: Float) = if (value.isFinite()) value.coerceIn(min, 1f) else 0f

        val neutral = AndroidLayeredRigPose()
        val presets = mapOf(
            "neutral" to neutral,
            "blink-both" to AndroidLayeredRigPose(eyeBlinkL = 1f, eyeBlinkR = 1f),
            "wink-l" to AndroidLayeredRigPose(eyeBlinkL = 1f),
            "mouth-open" to AndroidLayeredRigPose(mouthOpen = 1f),
            "yaw-positive" to AndroidLayeredRigPose(headYaw = 1f),
            "yaw-negative" to AndroidLayeredRigPose(headYaw = -1f),
            "pitch-positive" to AndroidLayeredRigPose(headPitch = 1f),
            "pitch-negative" to AndroidLayeredRigPose(headPitch = -1f),
            "roll-positive" to AndroidLayeredRigPose(headRoll = 1f),
            "roll-negative" to AndroidLayeredRigPose(headRoll = -1f),
            "wink-r" to AndroidLayeredRigPose(eyeBlinkR = 1f),
        )
    }
}

internal data class RigExpression(val pivot: Float, val scale: Float, val drop: Float, val opacity: Float)

internal fun AndroidLayeredRigPose.expression(layer: RigLayerMotion, anchors: RigAnchors): RigExpression {
    val blink: Float
    val eye: RigEye?
    when (layer.side) {
        "L" -> {
            blink = eyeBlinkL
            eye = anchors.left
        }
        "R" -> {
            blink = eyeBlinkR
            eye = anchors.right
        }
        else -> {
            blink = 0f
            eye = null
        }
    }
    if (layer.source == "mouth") return RigExpression(anchors.mouth.y, 0.13f + 0.87f * mouthOpen, 0f, 1f)
    if (eye != null) {
        when (layer.source) {
            "eyewhite", "irides" -> return RigExpression(
                eye.lashLine.y, 1f - blink * 0.94f, 0f, 1f - ((blink - 0.78f) / 0.22f).coerceIn(0f, 1f),
            )
            "eyelash" -> return RigExpression(
                eye.lashLine.y - eye.lashDrop, 1f - blink * 0.68f, blink * eye.lashDrop, 1f,
            )
        }
    }
    return RigExpression(0f, 1f, 0f, 1f)
}

/** CPU reference for the vertex shader. Positions are in the rig's top-left coordinate space. */
internal fun deformRigVertex(
    position: RigPoint,
    layer: RigLayer,
    anchors: RigAnchors,
    pose: AndroidLayeredRigPose,
    seconds: Double,
    sway: RigSway = RigSway.zero,
): RigPoint = deformRigVertex(
    position, layer.motion, anchors, pose, seconds,
    computeRigLayerSway(layer.id, layer.swayDepth, layer.rect, anchors.swayNeckY, sway),
)

/** CPU reference for the vertex shader. Positions are in the rig's top-left coordinate space. */
internal fun deformRigVertex(
    position: RigPoint,
    layer: RigLayerMotion,
    anchors: RigAnchors,
    pose: AndroidLayeredRigPose,
    seconds: Double,
): RigPoint = deformRigVertex(position, layer, anchors, pose, seconds, RigSwayUniform.zero)

private fun deformRigVertex(
    position: RigPoint,
    layer: RigLayerMotion,
    anchors: RigAnchors,
    pose: AndroidLayeredRigPose,
    seconds: Double,
    sway: RigSwayUniform,
): RigPoint {
    val expression = pose.expression(layer, anchors)
    val (face, neck) = anchors
    val height = ((neck.y - position.y) / (neck.y - face.y)).coerceIn(0f, 1.5f)
    val lateral = ((position.x - face.x) / 78f).coerceIn(-1.3f, 1.3f)
    val influence = 0.56f + 0.44f * smoothstep(0f, 1.15f, height)
    val yaw = pose.headYaw * layer.headWeight
    val pitch = pose.headPitch * layer.headWeight
    val depth = layer.depth
    val x = position.x + yaw * influence * (1.9f + 5.4f * depth - 2.7f * lateral * lateral)
    var y = expression.pivot + (position.y - expression.pivot) * expression.scale + expression.drop
    y += pitch * influence * (2.1f + 4f * depth - 1.7f * height * height)
    y += yaw * lateral * height * 1.2f
    val roll = pose.rollRadians * layer.headWeight
    val c = cos(roll)
    val s = sin(roll)
    val breath = pose.breathingOffset(seconds) * layer.followsBreath *
        (1f - smoothstep(neck.y, neck.y + 280f, position.y))
    val resultX = neck.x + (c * (x - neck.x) - s * (y - neck.y))
    val resultY = neck.y + (s * (x - neck.x) + c * (y - neck.y)) + breath
    if (sway.isZero) return RigPoint(resultX, resultY)
    val t = ((position.y - sway.rootY) * sway.invSpan).coerceIn(0f, 1f)
    val weight = t * t * (3f - 2f * t)
    return RigPoint(resultX + sway.dx * weight, resultY + sway.dy * weight)
}

private fun smoothstep(start: Float, end: Float, value: Float): Float {
    val t = ((value - start) / (end - start)).coerceIn(0f, 1f)
    return t * t * (3f - 2f * t)
}
