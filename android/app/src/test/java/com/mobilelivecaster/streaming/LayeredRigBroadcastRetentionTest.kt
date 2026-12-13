package com.mobilelivecaster.streaming

import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** PR 6 acceptance tests (SPEC section 8.4, RT-1 .. RT-8): the broadcast retention ledger. */
class LayeredRigBroadcastRetentionTest {
    @get:Rule
    val temp = TemporaryFolder()

    @Before
    fun clearBefore() {
        LayeredRigBroadcastRetention.clear()
    }

    @After
    fun clearAfter() {
        LayeredRigBroadcastRetention.clear()
    }

    private val root: File get() = File(temp.root, "layered-rig-packages")

    private fun dir(name: String): String = root.absolutePath + "/" + name

    @Test
    fun extractsLayeredRigPackageDirectories() {
        val graph = graphOf(
            rigNode("rig-1", dir("rig-a")),
            JSONObject().put("id", "screen-1").put("kind", "screen"),
            rigNode("rig-2", dir("rig-b")),
            JSONObject().put("id", "image-1").put("kind", "image")
                .put("payload", JSONObject().put("packageDirectory", dir("rig-not-a-rig"))),
        )

        assertEquals(setOf(dir("rig-a"), dir("rig-b")), LayeredRigBroadcastRetention.packageDirectories(graph))
    }

    @Test
    fun ignoresMalformedGraphs() {
        val malformed = listOf(
            "",
            "not json",
            "{",
            """{"kind":"layered-rig","payload":{"packageDirectory":"/x/rig-a"}}""",
            "\"layered-rig\"",
            """["layered-rig"]""",
            """[1,"x",null,{"kind":"layered-rig"},{"kind":"layered-rig","payload":5}]""",
            """[{"id":"layered-rig","kind":"image","name":"layered-rig","payload":{"packageDirectory":"/x/rig-a"}}]""",
            graphOf(rigNode("n", 5)),
            graphOf(rigNode("n", "")),
            graphOf(rigNode("n", null)),
        )
        for (json in malformed) {
            assertEquals(json, emptySet<String>(), LayeredRigBroadcastRetention.packageDirectories(json))
        }
    }

    @Test
    fun extractsFromTheOutgoingTransitionGraph() {
        val withRig = transitionOf(rigNode("outgoing", dir("rig-out")))
        assertEquals(setOf(dir("rig-out")), LayeredRigBroadcastRetention.transitionPackageDirectories(withRig))

        assertEquals(emptySet<String>(), LayeredRigBroadcastRetention.transitionPackageDirectories(""))
        assertEquals(emptySet<String>(), LayeredRigBroadcastRetention.transitionPackageDirectories("{not json"))
        assertEquals(
            emptySet<String>(),
            LayeredRigBroadcastRetention.transitionPackageDirectories(transitionOf(JSONObject().put("id", "screen").put("kind", "screen"))),
        )
    }

    @Test
    fun resolvesIdsThroughTheReferencePolicy() {
        val graph = graphOf(
            rigNode("1", dir("rig-a")),
            rigNode("2", root.absolutePath + "/../x"),
            rigNode("3", "/other/rig-b"),
            rigNode("4", dir(".staging-1")),
            rigNode("5", dir("a/b")),
            rigNode("6", ""),
        )

        LayeredRigBroadcastRetention.add(graph, "")

        assertEquals(setOf("rig-a"), LayeredRigBroadcastRetention.packageIds(root))
    }

    @Test
    fun accumulatesUntilCleared() {
        LayeredRigBroadcastRetention.add(graphOf(rigNode("1", dir("rig-a"))), "")
        LayeredRigBroadcastRetention.add(graphOf(rigNode("2", dir("rig-b"))), "")
        assertEquals(setOf("rig-a", "rig-b"), LayeredRigBroadcastRetention.packageIds(root))

        LayeredRigBroadcastRetention.clear()

        assertEquals(emptySet<String>(), LayeredRigBroadcastRetention.packageIds(root))
    }

    @Test
    fun resetReplacesTheSet() {
        LayeredRigBroadcastRetention.add(graphOf(rigNode("1", dir("rig-a"))), "")

        LayeredRigBroadcastRetention.resetTo(graphOf(rigNode("2", dir("rig-b"))))

        assertEquals(setOf("rig-b"), LayeredRigBroadcastRetention.packageIds(root))
    }

    @Test
    fun sessionUpdateSceneFeedsTheLedger() {
        try {
            LiveCasterSession.updateScene(
                graphOf(rigNode("incoming", dir("rig-a"))),
                transitionOf(rigNode("outgoing", dir("rig-b"))),
            )

            assertEquals(setOf("rig-a", "rig-b"), LayeredRigBroadcastRetention.packageIds(root))
        } finally {
            LiveCasterSession.updateScene("[]", "")
        }
    }

    @Test
    fun sessionStopClearsTheLedger() {
        try {
            LiveCasterSession.updateScene(
                graphOf(rigNode("incoming", dir("rig-a"))),
                transitionOf(rigNode("outgoing", dir("rig-b"))),
            )
            assertEquals(setOf("rig-a", "rig-b"), LayeredRigBroadcastRetention.packageIds(root))

            try {
                LiveCasterSession.markStopped()
            } catch (_: LinkageError) {
                // host JVM has no RN JNI for Arguments.createMap() in emit()
            }

            assertTrue(LayeredRigBroadcastRetention.packageIds(root).isEmpty())
        } finally {
            LiveCasterSession.updateScene("[]", "")
        }
    }

    // ---- fixtures -----------------------------------------------------------------------------

    private fun rigNode(nodeId: String, packageDirectory: Any?): JSONObject {
        val payload = JSONObject()
        if (packageDirectory != null) payload.put("packageDirectory", packageDirectory)
        return JSONObject().put("id", nodeId).put("kind", "layered-rig").put("payload", payload)
    }

    private fun graphOf(vararg nodes: JSONObject): String {
        val array = JSONArray()
        for (node in nodes) array.put(node)
        return array.toString()
    }

    private fun transitionOf(vararg outgoing: JSONObject): String {
        val graph = JSONArray()
        for (node in outgoing) graph.put(node)
        return JSONObject()
            .put("schemaVersion", 1)
            .put("transitionId", "native-transition-1")
            .put("kind", "fade")
            .put("durationMs", 500)
            .put("forceCut", false)
            .put("outgoingRenderGraph", graph)
            .toString()
    }
}
