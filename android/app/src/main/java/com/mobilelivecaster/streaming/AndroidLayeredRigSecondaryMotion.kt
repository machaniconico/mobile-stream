package com.mobilelivecaster.streaming

import kotlin.math.abs

internal data class RigSway(val x: Double, val y: Double) {
    val isFinite get() = x.isFinite() && y.isFinite()
    val isZero get() = x == 0.0 && y == 0.0

    companion object {
        val zero = RigSway(0.0, 0.0)
    }
}

internal data class RigSwayUniform(val dx: Float, val dy: Float, val rootY: Float, val invSpan: Float) {
    val isZero get() = dx == 0f && dy == 0f

    companion object {
        val zero = RigSwayUniform(0f, 0f, 0f, 0f)
    }
}

internal data class AndroidLayeredRigSecondaryMotion(
    val sway: RigSway = RigSway.zero,
    val velocity: RigSway = RigSway.zero,
    val input: RigSway = RigSway.zero,
    val lastTimestampUs: Long? = null,
    val remainder: Long = 0,
    val steps: Int = 0,
    val settled: Boolean = true,
) {
    /** Uses the same integration and impulse order as layeredRigSecondaryMotion.ts. */
    fun advance(pose: AndroidLayeredRigPose, nowUs: Double): AndroidLayeredRigSecondaryMotion {
        if (!nowUs.isFinite() || nowUs < 0 || nowUs > MAX_SAFE_INTEGER || nowUs != nowUs.toLong().toDouble()) {
            return this
        }
        val timestamp = nowUs.toLong()
        val elapsed = lastTimestampUs?.let { timestamp - it } ?: 0
        if (elapsed < 0) return this

        // AndroidLayeredRigPose already clamps nonfinite values and stores each component as Float32.
        val nextInput = RigSway(
            (pose.headYaw.toDouble() + 0.25 * pose.headRoll.toDouble()).coerceIn(-1.0, 1.0),
            pose.headPitch.toDouble(),
        )
        if (lastTimestampUs == null || !sway.isFinite || !velocity.isFinite || !input.isFinite ||
            remainder !in 0 until MICROSECONDS_PER_SECOND || (!settled && elapsed >= RESET_ELAPSED_US)
        ) {
            return AndroidLayeredRigSecondaryMotion(input = nextInput, lastTimestampUs = timestamp)
        }

        var x = Axis(sway.x, velocity.x)
        var y = Axis(sway.y, velocity.y)
        var nextRemainder = if (settled) 0L else remainder + minOf(elapsed, MAX_ELAPSED_US) * STEPS_PER_SECOND
        var nextSteps = 0
        while (nextRemainder >= MICROSECONDS_PER_SECOND) {
            x = x.step()
            y = y.step()
            nextSteps += 1
            nextRemainder -= MICROSECONDS_PER_SECOND
            if (x.isZero && y.isZero) {
                nextRemainder = 0
                break
            }
        }
        x = x.applyImpulse(nextInput.x, input.x)
        y = y.applyImpulse(nextInput.y, input.y)
        return AndroidLayeredRigSecondaryMotion(
            sway = RigSway(x.position, y.position),
            velocity = RigSway(x.velocity, y.velocity),
            input = nextInput,
            lastTimestampUs = timestamp,
            remainder = nextRemainder,
            steps = nextSteps,
            settled = x.isZero && y.isZero,
        )
    }

    private data class Axis(val position: Double, val velocity: Double) {
        val isZero get() = position == 0.0 && velocity == 0.0

        fun step(): Axis {
            var nextVelocity = (velocity + (-144 * position - 16 * velocity) * STEP_SECONDS).coerceIn(-18.0, 18.0)
            val nextPosition = (position + nextVelocity * STEP_SECONDS).coerceIn(-1.0, 1.0)
            if ((nextPosition == 1.0 && nextVelocity > 0) || (nextPosition == -1.0 && nextVelocity < 0)) {
                nextVelocity = 0.0
            }
            if (abs(nextPosition) <= 0.0001 && abs(nextVelocity) <= 0.001) return Axis(0.0, 0.0)
            return Axis(nextPosition, nextVelocity)
        }

        fun applyImpulse(input: Double, previous: Double): Axis =
            if (input == previous) this else copy(velocity = (velocity - 12 * (input - previous)).coerceIn(-18.0, 18.0))
    }

    private companion object {
        const val STEPS_PER_SECOND = 120
        const val STEP_SECONDS = 1.0 / STEPS_PER_SECOND
        const val MICROSECONDS_PER_SECOND = 1_000_000L
        const val MAX_ELAPSED_US = 250_000L
        const val RESET_ELAPSED_US = 1_000_000L
        const val MAX_SAFE_INTEGER = 9_007_199_254_740_991.0
    }
}

private class RigSwayGain(val spring: Double, val parallax: Double, val maxOffset: Double) {
    fun offset(sway: Double, depthGain: Double): Float {
        val value = (sway * (spring + parallax * depthGain)).coerceIn(-maxOffset, maxOffset).toFloat()
        return if (value == 0f || value.isNaN()) 0f else value
    }
}

private class RigSwayGains(val x: RigSwayGain, val y: RigSwayGain)

private val layerSwayGains = mapOf(
    "front-hair" to RigSwayGains(RigSwayGain(5.0, 4.0, 8.0), RigSwayGain(3.0, 2.0, 4.5)),
    "back-hair" to RigSwayGains(RigSwayGain(4.0, -12.0, 7.0), RigSwayGain(3.0, -7.0, 4.0)),
    "topwear" to RigSwayGains(RigSwayGain(2.0, 1.0, 2.5), RigSwayGain(1.5, 0.5, 1.75)),
)

internal fun computeRigLayerSway(id: String, depth: Double, rect: RigRect, neckY: Double, sway: RigSway): RigSwayUniform {
    val gain = layerSwayGains[id] ?: return RigSwayUniform.zero
    if (!sway.isFinite || sway.isZero) return RigSwayUniform.zero
    val depthGain = 0.75 + 0.25 * depth.coerceIn(0.0, 1.0)
    val dx = gain.x.offset(sway.x, depthGain)
    val dy = gain.y.offset(sway.y, depthGain)
    if (dx == 0f && dy == 0f) return RigSwayUniform.zero
    val rectY = rect.y.toDouble()
    val rootY = if (id == "topwear") maxOf(rectY, neckY) else rectY
    val invSpan = 1.0 / maxOf(32.0, rectY + rect.height - rootY)
    return RigSwayUniform(dx, dy, rootY.toFloat(), invSpan.toFloat())
}
