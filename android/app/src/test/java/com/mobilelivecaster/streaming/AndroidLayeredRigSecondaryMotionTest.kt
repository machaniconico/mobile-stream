package com.mobilelivecaster.streaming

import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidLayeredRigSecondaryMotionTest {
    @Test
    fun replaysEverySharedStateAndUniformBitPattern() {
        val fixture = generateSequence(File(".").canonicalFile, File::getParentFile)
            .map { File(it, "src/domain/__fixtures__/layered-rig-secondary-motion.json") }
            .first { it.isFile }
        val json = JSONObject(fixture.readText())
        val layers = json.getJSONArray("layers")
        val neckY = json.getJSONArray("neck").getDouble(1)
        val sequences = json.getJSONArray("sequences")
        for (i in 0 until sequences.length()) {
            val sequence = sequences.getJSONObject(i)
            val frames = sequence.getJSONArray("frames")
            var state = AndroidLayeredRigSecondaryMotion()
            for (j in 0 until frames.length()) {
                val frame = frames.getJSONObject(j)
                val pose = frame.getJSONArray("pose")
                val now = frame.getLong("nowUs")
                val name = "${sequence.getString("name")}, frame $j at $now µs"
                state = state.advance(
                    AndroidLayeredRigPose(pose.getDouble(0).toFloat(), pose.getDouble(1).toFloat(), pose.getDouble(2).toFloat()),
                    now.toDouble(),
                )
                val expected = frame.getJSONObject("expected")
                assertPair(name, expected.getJSONArray("sway"), state.sway)
                assertPair(name, expected.getJSONArray("velocity"), state.velocity)
                assertPair(name, expected.getJSONArray("input"), state.input)
                assertEquals(name, expected.getInt("steps"), state.steps)
                assertEquals(name, expected.getLong("remainder"), state.remainder)
                assertEquals(name, expected.getLong("lastTimestampUs"), state.lastTimestampUs)
                assertEquals(name, expected.getBoolean("settled"), state.settled)
                if (state.settled) assertAtRest(state)
                for (k in 0 until layers.length()) {
                    val layer = layers.getJSONObject(k)
                    val id = layer.getString("id")
                    val rect = layer.getJSONObject("rect")
                    val bounds = RigRect(rect.getInt("x"), rect.getInt("y"), rect.getInt("width"), rect.getInt("height"))
                    val (dx, dy, rootY, invSpan) =
                        computeRigLayerSway(id, layer.getDouble("depth"), bounds, neckY, state.sway)
                    val expectedBits = expected.getJSONObject("uniformBits").getJSONArray(id)
                    assertEquals("$name, $id", List(4, expectedBits::getLong), listOf(dx, dy, rootY, invSpan).map {
                        it.toRawBits().toUInt().toLong()
                    })
                }
            }
        }
    }

    @Test
    fun guardsClocksAndResetsInvalidOrPausedMotion() {
        val dry = AndroidLayeredRigSecondaryMotion()
        val rest = dry.advance(pose(), 0.0)
        val moving = rest.advance(pose(1f, -1f), 0.0)
        for (bad in listOf(-1.0, Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY, 0.5)) {
            assertSame(dry, dry.advance(pose(1f), bad))
            assertSame(moving, moving.advance(pose(-1f), bad))
        }
        assertEquals(RigSway.zero, dry.advance(pose(Float.NaN, Float.NEGATIVE_INFINITY, Float.POSITIVE_INFINITY), 0.0).input)
        assertEquals(RigSway(1.0, -1.0), dry.advance(pose(2f, -2f, 2f), 0.0).input)
        val atCap = moving.advance(pose(1f, -1f), 250_000.0)
        for ((elapsed, steps, remainder) in listOf(
            Triple(249_999.0, 29, 999_880L), Triple(250_000.0, 30, 0L),
            Triple(250_001.0, 30, 0L), Triple(999_999.0, 30, 0L),
        )) {
            val next = moving.advance(pose(1f, -1f), elapsed)
            assertEquals(steps, next.steps)
            assertEquals(remainder, next.remainder)
            if (elapsed >= 250_000.0) assertEquals(atCap.sway, next.sway)
        }
        val opposite = pose(-1f, 1f)
        for (pausedAt in listOf(1_000_000.0, 1_000_001.0)) {
            val reset = moving.advance(opposite, pausedAt)
            assertAtRest(reset)
            assertEquals(pausedAt.toLong(), reset.lastTimestampUs)
            assertEquals(RigSway(-1.0, 1.0), reset.input)
        }
        for (corrupt in listOf(
            moving.copy(sway = RigSway(Double.NaN, 0.0)),
            moving.copy(velocity = RigSway(0.0, Double.POSITIVE_INFINITY)),
            moving.copy(input = RigSway(Double.NEGATIVE_INFINITY, 0.0)),
            moving.copy(remainder = 1_000_000),
        )) {
            val reset = corrupt.advance(opposite, 8_334.0)
            assertAtRest(reset)
            assertEquals(RigSway(-1.0, 1.0), reset.input)
        }
    }

    @Test
    fun capsOutwardVelocityAndSnapsAxesIndependentlyAtThresholds() {
        val rest = AndroidLayeredRigSecondaryMotion().advance(pose(), 0.0)
        val outward = rest.copy(
            sway = RigSway(0.99, -0.99), velocity = RigSway(18.0, -18.0), settled = false,
        ).advance(pose(), 8_334.0)
        assertEquals(RigSway(1.0, -1.0), outward.sway)
        assertEquals(RigSway.zero, outward.velocity)
        val inward = outward.copy(velocity = RigSway(-1.0, 1.0)).advance(pose(), 16_667.0)
        assertEquals(-2.066666666666667, inward.velocity.x, 1e-9)
        assertEquals(2.066666666666667, inward.velocity.y, 1e-9)
        assertEquals(0.9827777777777778, inward.sway.x, 1e-9)
        assertEquals(-0.9827777777777778, inward.sway.y, 1e-9)

        val h = 1.0 / 120
        for ((position, speed, settled) in listOf(
            Triple(0.00009999999, 0.00099999999, true), Triple(0.0001, 0.001, true),
            Triple(0.00010000001, 0.001, false), Triple(0.0001, 0.00100000001, false),
        )) {
            val beforeX = position - speed * h
            val beforeV = (speed + 144 * beforeX * h) / (1 - 16 * h)
            val start = rest.copy(sway = RigSway(beforeX, -beforeX), velocity = RigSway(beforeV, -beforeV), settled = false)
            val next = start.advance(pose(), 8_334.0)
            assertEquals(settled, next.settled)
            if (settled) assertAtRest(next)
            val mixed = start.copy(sway = RigSway(beforeX, 0.5), velocity = RigSway(beforeV, 1.0)).advance(pose(), 8_334.0)
            assertFalse(mixed.settled)
            assertEquals((if (settled) 0.0 else position).toRawBits(), mixed.sway.x.toRawBits())
            assertEquals((if (settled) 0.0 else speed).toRawBits(), mixed.velocity.x.toRawBits())
        }
    }

    @Test
    fun matchesCommonTimesAtAllFrameCadencesAndIgnoresExpressionsAtRest() {
        val inputs = mapOf(
            0L to pose(-0.4f, 0.3f), 222_222L to pose(0.7f, -0.35f, 0.1f),
            355_556L to pose(-0.9f, -0.35f, 0.8f), 588_889L to pose(0.4f, 0.1f, -0.6f),
        )
        val checkpoints = inputs.keys + (0L..2_000_000L step 100_000L)
        fun play(interval: Double): List<AndroidLayeredRigSecondaryMotion> {
            val schedule = (checkpoints + generateSequence(1) { it + 1 }
                .map { (it * interval).toLong() }.takeWhile { it < 2_000_000L }).sorted()
            var state = AndroidLayeredRigSecondaryMotion()
            var input = pose()
            var steps = 0
            return schedule.mapNotNull { now ->
                input = inputs[now] ?: input
                state = state.advance(input, now.toDouble())
                steps += state.steps
                if (now in checkpoints) state.copy(steps = steps) else null
            }
        }
        val reference = play(1_000_000.0 / 120)
        for (interval in listOf(1_000_000.0 / 60, 1_000_000.0 / 30, 66_000.0, 133_000.0)) {
            assertEquals(reference, play(interval))
        }
        val end = reference.last()
        assertAtRest(end)
        val expressions = AndroidLayeredRigPose(0.4f, 0.1f, -0.6f, eyeBlinkL = 1f, mouthOpen = 0.7f, breath = 1f)
        assertAtRest(end.advance(expressions, 3_000_000.0))
    }

    private fun pose(yaw: Float = 0f, pitch: Float = 0f, roll: Float = 0f) = AndroidLayeredRigPose(yaw, pitch, roll)

    private fun assertPair(name: String, expected: JSONArray, pair: RigSway) {
        assertEquals(name, expected.getDouble(0), pair.x, 1e-9)
        assertEquals(name, expected.getDouble(1), pair.y, 1e-9)
    }

    private fun assertAtRest(state: AndroidLayeredRigSecondaryMotion) {
        assertTrue(state.settled)
        assertEquals(RigSway.zero, state.sway)
        assertEquals(RigSway.zero, state.velocity)
        assertEquals(0L, state.remainder)
    }
}
