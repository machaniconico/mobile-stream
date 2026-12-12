package com.mobilelivecaster.streaming

import java.io.File
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LayeredRigSourcePayloadTest {
    private val root = File("/data/user/0/app/files/layered-rig-packages")
    private val validDirectory: String = "${root.absolutePath}/seethrough-01"
    private val validHash = "3f1c" + "0".repeat(60)

    @Test
    fun parsesFullPayload() {
        val parsed = parse(
            "packageDirectory" to validDirectory,
            "packageHash" to validHash,
            "headYaw" to 0.12, "headPitch" to -0.05, "headRoll" to 0.0,
            "mouthOpen" to 0.3,
            "blink" to 0.0, "blinkL" to 0.9, "blinkR" to 0.1,
            "breathing" to 0.6,
        )
        val valid = valid(parsed)
        assertEquals(LayeredRigBinding(validDirectory, validHash), valid.binding)
        val expected = listOf(0.12f, -0.05f, 0f, 0.9f, 0.1f, 0.3f, 0.6f)
        val actual = components(valid.pose)
        assertEquals(expected.size, actual.size)
        for (i in expected.indices) assertEquals("component $i", expected[i], actual[i], EPS)
        assertTrue(valid.invalidPoseFields.isEmpty())
    }

    @Test
    fun missingPoseFieldsDefaultToNeutral() {
        val valid = valid(parse("packageDirectory" to validDirectory))
        assertEquals(List(7) { 0f }, components(valid.pose))
        assertNull(valid.binding.packageHash)
        assertEquals(validDirectory, valid.binding.packageDirectory)
        assertTrue(valid.invalidPoseFields.isEmpty())
    }

    @Test
    fun fallsBackToCommonBlinkPerSide() {
        val common = valid(parse("packageDirectory" to validDirectory, "blink" to 0.8)).pose
        assertEquals(0.8f, common.eyeBlinkL, EPS)
        assertEquals(0.8f, common.eyeBlinkR, EPS)

        val leftOverride = valid(parse("packageDirectory" to validDirectory, "blink" to 0.8, "blinkL" to 0.1)).pose
        assertEquals(0.1f, leftOverride.eyeBlinkL, EPS)
        assertEquals(0.8f, leftOverride.eyeBlinkR, EPS)

        val rightOnly = valid(parse("packageDirectory" to validDirectory, "blinkR" to 0.4)).pose
        assertEquals(0f, rightOnly.eyeBlinkL, EPS)
        assertEquals(0.4f, rightOnly.eyeBlinkR, EPS)
    }

    @Test
    fun clampsOutOfRangeValues() {
        val valid = valid(
            parse(
                "packageDirectory" to validDirectory,
                "headYaw" to 5, "headPitch" to -5, "mouthOpen" to 2, "blinkL" to -1, "breathing" to 9,
            )
        )
        assertEquals(1f, valid.pose.headYaw, EPS)
        assertEquals(-1f, valid.pose.headPitch, EPS)
        assertEquals(1f, valid.pose.mouthOpen, EPS)
        assertEquals(0f, valid.pose.eyeBlinkL, EPS)
        assertEquals(1f, valid.pose.breath, EPS)
        assertTrue(valid.invalidPoseFields.isEmpty())
    }

    @Test
    fun treatsNonNumbersAndNonFiniteAsMissing() {
        val valid = valid(
            parse(
                "packageDirectory" to validDirectory,
                "headYaw" to "0.5",
                "mouthOpen" to true,
                "blinkL" to JSONObject.NULL,
                "blink" to 0.7,
                "breathing" to Double.NaN,
            )
        )
        assertEquals(0f, valid.pose.headYaw, EPS)
        assertEquals(0f, valid.pose.mouthOpen, EPS)
        assertEquals(0.7f, valid.pose.eyeBlinkL, EPS)
        assertEquals(0.7f, valid.pose.eyeBlinkR, EPS)
        assertEquals(0f, valid.pose.breath, EPS)
        assertEquals(setOf("headYaw", "mouthOpen", "blinkL", "breathing"), valid.invalidPoseFields)

        val infinite = valid(parse("packageDirectory" to validDirectory, "headPitch" to Double.POSITIVE_INFINITY))
        assertEquals(0f, infinite.pose.headPitch, EPS)
        assertEquals(setOf("headPitch"), infinite.invalidPoseFields)
    }

    @Test
    fun rejectsMissingOrInvalidPackageDirectory() {
        val expected = LayeredRigSourceParse.Invalid("E_RIG_PAYLOAD_PACKAGE_DIR")
        assertEquals("missing key", expected, parse("headYaw" to 0.1))
        assertEquals("number", expected, parse("packageDirectory" to 12345))
        assertEquals("empty", expected, parse("packageDirectory" to ""))
        assertEquals("outside root", expected, parse("packageDirectory" to "/etc/passwd"))
        assertEquals("nested", expected, parse("packageDirectory" to "$validDirectory/sub"))
        assertEquals("scheme", expected, parse("packageDirectory" to "file://$validDirectory"))
    }

    @Test
    fun rejectsMalformedPackageHash() {
        val expected = LayeredRigSourceParse.Invalid("E_RIG_PAYLOAD_PACKAGE_HASH")
        assertEquals("63 digits", expected, parse("packageDirectory" to validDirectory, "packageHash" to "a".repeat(63)))
        assertEquals("65 digits", expected, parse("packageDirectory" to validDirectory, "packageHash" to "a".repeat(65)))
        assertEquals("upper case", expected, parse("packageDirectory" to validDirectory, "packageHash" to "A".repeat(64)))
        assertEquals("non hex", expected, parse("packageDirectory" to validDirectory, "packageHash" to "g".repeat(64)))
        assertEquals("number", expected, parse("packageDirectory" to validDirectory, "packageHash" to 123))
    }

    @Test
    fun ignoresUnknownKeysAndAliases() {
        val valid = valid(
            parse(
                "packageDirectory" to validDirectory,
                "yaw" to 1, "mouth" to 1, "foo" to JSONObject(),
            )
        )
        assertEquals(0f, valid.pose.headYaw, EPS)
        assertEquals(0f, valid.pose.mouthOpen, EPS)
        assertEquals(List(7) { 0f }, components(valid.pose))
        assertTrue(valid.invalidPoseFields.isEmpty())
    }

    @Test
    fun poseKeysAreExactlyTheEightContractKeys() {
        assertEquals(
            setOf("headYaw", "headPitch", "headRoll", "mouthOpen", "blink", "blinkL", "blinkR", "breathing"),
            LayeredRigSourcePayload.POSE_KEYS,
        )
        assertEquals("layered-rig", LayeredRigSourcePayload.KIND)
    }

    // ---- helpers ------------------------------------------------------------------------------

    /**
     * org.json rejects NaN / Infinity when they are stored (`JSONObject(Map)` and `put` both throw
     * "JSON does not allow non-finite numbers."), so the payload hands the raw values to the parser
     * through `opt` / `has` instead. That is the only way a non-finite Double can reach the production code.
     */
    private class RawValuesJsonObject(private val raw: Map<String, Any>) : JSONObject() {
        override fun has(key: String): Boolean = raw.containsKey(key)
        override fun opt(key: String): Any? = raw[key]
    }

    private fun parse(vararg entries: Pair<String, Any>): LayeredRigSourceParse {
        val payload = RawValuesJsonObject(linkedMapOf<String, Any>(*entries))
        return LayeredRigSourcePayload.parse(payload, root)
    }

    private fun valid(parsed: LayeredRigSourceParse): LayeredRigSourceParse.Valid {
        assertTrue("expected Valid but was $parsed", parsed is LayeredRigSourceParse.Valid)
        return parsed as LayeredRigSourceParse.Valid
    }

    /** yaw, pitch, roll, blinkL, blinkR, mouth, breath. */
    private fun components(pose: AndroidLayeredRigPose): List<Float> = listOf(
        pose.headYaw, pose.headPitch, pose.headRoll, pose.eyeBlinkL, pose.eyeBlinkR, pose.mouthOpen, pose.breath,
    )

    private companion object {
        const val EPS = 1e-6f
    }
}
