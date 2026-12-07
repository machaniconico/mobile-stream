package com.mobilelivecaster.streaming

import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class Live2DPoseContractTest {
    @Test
    fun `parses and resolves the shared Live2D contract cases`() {
        val fixturePath = "src/domain/__fixtures__/live2d-pose-contract.json"
        val fixture = generateSequence(File("").canonicalFile) { it.parentFile }
            .map { it.resolve(fixturePath) }
            .firstOrNull { it.isFile } ?: error("Cannot find $fixturePath")
        val cases = JSONArray(fixture.readText())
        assertTrue("The shared fixture must contain cases", cases.length() > 0)
        for (index in 0 until cases.length()) {
            val entry = cases.getJSONObject(index)
            val name = entry.getString("name")
            val frame = if (entry.has("poseJson")) Live2DPoseContract.parse(entry.getString("poseJson")) else null
            val groups = if (entry.has("model3Json")) Live2DPoseContract.parseGroups(entry.getString("model3Json")) else null
            if (entry.has("poseJson")) {
                val expected = entry.optJSONObject("expected")?.let {
                    expectedFrame(it, entry.optInt("rejectedParameterCount"))
                }
                assertEquals(name, expected, frame)
            }
            if (entry.has("model3Json")) {
                val expected = entry.getJSONObject("expectedGroups")
                assertEquals(name, Live2DModelGroups(expected.strings("EyeBlink"), expected.strings("LipSync")), groups)
            }
            if (entry.has("expectedAssignments")) {
                val expected = entry.getJSONArray("expectedAssignments")
                val assignments = List(expected.length()) { position ->
                    val item = expected.getJSONObject(position)
                    Live2DParameterAssignment(item.getString("id"), item.getDouble("value"))
                }
                assertEquals(
                    name,
                    Live2DParameterAssignments(assignments, entry.getInt("skippedUnknownCount")),
                    Live2DPoseContract.resolveAssignments(
                        requireNotNull(frame), requireNotNull(groups), entry.strings("modelParameterIds").toSet()
                    )
                )
            }
        }
    }

    private fun expectedFrame(expected: JSONObject, rejectedCount: Int): Live2DPoseFrame {
        val parameters = expected.getJSONObject("parameters")
        val lookAt = expected.getJSONObject("lookAt")
        return Live2DPoseFrame(
            expected.getString("status"),
            expected.getDouble("confidence"),
            expected.getString("expression"),
            parameters.keys().asSequence().associateWith { parameters.getDouble(it) },
            Live2DLookAt(lookAt.getDouble("yaw"), lookAt.getDouble("pitch")),
            rejectedCount
        )
    }

    private fun JSONObject.strings(key: String): List<String> {
        val ids = getJSONArray(key)
        return List(ids.length()) { ids.getString(it) }
    }
}
