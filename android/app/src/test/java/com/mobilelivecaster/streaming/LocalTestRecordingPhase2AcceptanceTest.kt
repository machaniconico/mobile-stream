package com.mobilelivecaster.streaming

/*
 * R3 S7 independent acceptance tests: Feature 2 Phase 2 Android (SPEC 7.2, TR2-AND-01..16).
 *
 * Contract S8 must implement, all `internal` in this package. Items the SPEC leaves open are fixed here.
 *
 * TestRecordingClipStore.kt
 *   class TestRecordingClipStore(cacheDirectory: File)        // files live in cacheDirectory/test-recordings/
 *     fun begin(clipId: String): File?                        // <id>.mp4.part to write; deletes other clips
 *     fun commit(clipId: String, maxBytes: Long): Boolean     // .part -> <id>.mp4 when size is 1..maxBytes
 *     fun open(clipId: String): File?                         // committed <id>.mp4 only
 *     fun delete(clipId: String): Boolean                     // false for an unsafe id or path
 *     fun purgeAll()
 *
 * TestRecordingStopPolicy.kt
 *   object TestRecordingStopPolicy {
 *     fun evaluate(elapsedMs: Long, writtenBytes: Long, durationMs: Long, maxBytes: Long): String?
 *   }                                                         // null | "max-duration" | "byte-limit"
 *
 * TestRecordingSession.kt
 *   data class TestRecordingRequest(
 *       clipId: String, durationMs: Long, epoch: Long, width: Int, height: Int, fps: Int,
 *       videoBitrateKbps: Int, audioBitrateKbps: Int, maxBytes: Long, includeMic: Boolean)
 *   class TestRecordingPipelineResult(videoSamples: Long, durationMs: Long, audioIncluded: Boolean)
 *   interface TestRecordingPipeline {                         // projection capture + encoders + MediaMuxer
 *     fun start(outputFile: File, request: TestRecordingRequest)
 *     fun stop(): TestRecordingPipelineResult
 *     fun release()
 *   }
 *   fun interface TestRecordingSinkFactory { fun createPublishSink(): Any }   // never used by the session
 *   class TestRecordingSession(
 *       store: TestRecordingClipStore, pipeline: TestRecordingPipeline,
 *       liveStatus: () -> String, usableBytes: () -> Long, clock: () -> Long,
 *       sinkFactory: TestRecordingSinkFactory)
 *     fun start(requestJson: String): String?     // null = accepted ("preparing"), else error code
 *     fun onProjectionGranted()                   // store.begin + pipeline.start -> "recording"
 *     fun onProjectionDenied()                    // "error" / permission-denied
 *     fun onProgress(elapsedMs: Long, writtenBytes: Long)   // applies the stop policy and finalizes
 *     fun stop(commandJson: String): String?
 *     fun abort(commandJson: String): String?     // adopts the command epoch
 *     fun discard(commandJson: String): String?
 *     fun onLivePrepare()                         // abort("stream-start") semantics, deletes clips
 *     fun onEncoderFailure()
 *     fun onMuxerFailure()
 *     fun stateJson(): String                     // LocalTestRecordingState, backend android-mediamuxer
 *
 * TestRecordingPlayerSource (any TestRecording*.kt)
 *   object TestRecordingPlayerSource { fun resolve(store: TestRecordingClipStore, clipId: String?): File? }
 *
 * The React Native view manager is named "LiveCasterTestRecordingPlayerView".
 * LiveCasterNativeModule exposes testRecordingStart/Stop/Abort/Discard/GetState and the
 * `testRecordingEnabled` constant, purges on initialisation and in testRecordingStart, and its live
 * `prepare` calls `onLivePrepare()`.
 */

import java.io.File
import java.nio.file.Files
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class LocalTestRecordingPhase2AcceptanceTest {
    @get:Rule
    val temporaryFolder = TemporaryFolder()

    private val maxBytes = 209_715_200L
    private val margin = 67_108_864L

    // ---- Clip store ------------------------------------------------------

    @Test
    fun `TR2-AND-01 clip store rejects unsafe identifiers`() {
        val cache = temporaryFolder.newFolder("cache")
        val sentinel = File(cache, "x").apply { writeText("keep") }
        val store = TestRecordingClipStore(cache)
        val unsafe = listOf(
            "", "../x", "tr-a/b-1", "tr-A-1", "tr-a-1\u0000", "tr-" + "a".repeat(17) + "-1",
            "tr-a-" + "1".repeat(9), "sb-se-x"
        )

        for (id in unsafe) {
            assertNull(id, store.begin(id))
            assertFalse(id, store.commit(id, maxBytes))
            assertNull(id, store.open(id))
            assertFalse(id, store.delete(id))
        }
        assertEquals("keep", sentinel.readText())
        assertTrue(files(cache).map { it.name } == listOf("x"))
        assertNotNull(store.begin("tr-abc-1"))
    }

    @Test
    fun `TR2-AND-02 clip store refuses symlinks that leave the root`() {
        val outside = temporaryFolder.newFolder("outside")
        val target = File(outside, "tr-abc-1.mp4").apply { writeText("outside") }

        val linkedCache = temporaryFolder.newFolder("linked-root")
        Files.createSymbolicLink(File(linkedCache, "test-recordings").toPath(), outside.toPath())
        val linked = TestRecordingClipStore(linkedCache)
        assertNull(linked.begin("tr-abc-2"))
        assertNull(linked.open("tr-abc-1"))
        assertFalse(linked.delete("tr-abc-1"))

        val cache = temporaryFolder.newFolder("linked-file")
        val root = File(cache, "test-recordings").apply { mkdirs() }
        val store = TestRecordingClipStore(cache)
        Files.createSymbolicLink(File(root, "tr-abc-1.mp4").toPath(), target.toPath())
        assertNull(store.open("tr-abc-1"))
        assertFalse(store.delete("tr-abc-1"))
        Files.createSymbolicLink(File(root, "tr-abc-3.mp4.part").toPath(), target.toPath())
        assertNull(store.begin("tr-abc-3"))

        assertEquals("outside", target.readText())
        assertEquals(listOf("tr-abc-1.mp4"), files(outside).map { it.name })
    }

    @Test
    fun `TR2-AND-03 commit is atomic and cleans up after failure`() {
        val cache = temporaryFolder.newFolder("cache")
        val store = TestRecordingClipStore(cache)
        val root = File(cache, "test-recordings")
        val final = File(root, "tr-abc-1.mp4")

        for (size in listOf(0, 11)) {
            val part = store.begin("tr-abc-1")!!
            assertEquals("tr-abc-1.mp4.part", part.name)
            part.writeBytes(ByteArray(size))
            assertNull(store.open("tr-abc-1"))
            assertFalse("size $size", store.commit("tr-abc-1", 10))
            assertFalse(part.exists())
            assertFalse(final.exists())
        }
        for (size in listOf(1, 10)) {
            val part = store.begin("tr-abc-1")!!
            part.writeBytes(ByteArray(size) { 7 })
            assertTrue("size $size", store.commit("tr-abc-1", 10))
            assertFalse(part.exists())
            assertEquals(size.toLong(), store.open("tr-abc-1")!!.length())
            assertTrue(store.delete("tr-abc-1"))
        }
    }

    @Test
    fun `TR2-AND-04 purge removes every file under the root and nothing outside`() {
        val cache = temporaryFolder.newFolder("cache")
        val sibling = File(cache, "keep.mp4").apply { writeText("keep") }
        val root = File(cache, "test-recordings").apply { mkdirs() }
        for (name in listOf("tr-abc-1.mp4", "tr-abc-2.mp4.part", "unknown.bin", ".hidden")) {
            File(root, name).writeText(name)
        }
        Files.createSymbolicLink(File(root, "link").toPath(), sibling.toPath())

        TestRecordingClipStore(cache).purgeAll()

        assertTrue(root.listFiles().orEmpty().isEmpty())
        assertEquals("keep", sibling.readText())

        val module = mainSources().single { it.readText().contains("fun testRecordingStart(") }.readText()
        assertTrue(functionBodies(module, "fun testRecordingStart(").single().contains("purgeAll()"))
        val initialisers = functionBodies(module, "init {") + functionBodies(module, "fun initialize()")
        assertTrue("module initialisation must purge", initialisers.any { it.contains("purgeAll()") })
        for (name in listOf("testRecordingStop", "testRecordingAbort", "testRecordingDiscard", "testRecordingGetState")) {
            assertTrue(name, module.contains("fun $name("))
        }
        assertTrue(module.contains("testRecordingEnabled"))
    }

    @Test
    fun `TR2-AND-05 keeps a single clip under the cache test-recordings directory`() {
        val cache = temporaryFolder.newFolder("cache")
        val store = TestRecordingClipStore(cache)
        commitClip(store, "tr-abc-1")
        assertEquals(File(cache, "test-recordings").canonicalFile, store.open("tr-abc-1")!!.parentFile!!.canonicalFile)

        val next = store.begin("tr-abc-2")!!
        assertEquals(File(cache, "test-recordings").canonicalFile, next.parentFile!!.canonicalFile)
        assertNull(store.open("tr-abc-1"))
        next.writeText("second")
        assertTrue(store.commit("tr-abc-2", maxBytes))
        assertEquals(listOf("tr-abc-2.mp4"), files(cache).map { it.name })
    }

    @Test
    fun `TR2-AND-06 discard and abort delete files idempotently`() {
        val harness = Harness()
        harness.record("tr-abc-1")
        assertNull(harness.session.stop(harness.stopCommand("tr-abc-1")))
        assertEquals(1, harness.files().size)
        assertNull(harness.session.discard(harness.discardCommand("tr-abc-1")))
        assertNull(harness.session.discard(harness.discardCommand("tr-abc-1")))
        assertTrue(harness.files().isEmpty())
        assertEquals("idle", harness.state().getString("status"))

        harness.record("tr-abc-2")
        assertNull(harness.session.abort(harness.abortCommand(1, "privacy-shield")))
        assertNull(harness.session.abort(harness.abortCommand(2, "privacy-shield")))
        assertTrue(harness.files().isEmpty())
        val state = harness.state()
        assertEquals("idle", state.getString("status"))
        assertTrue(state.isNull("clip"))
        assertEquals(2L, state.getLong("epoch"))
        assertEquals("privacy-shield", state.getString("lastAbortReason"))
        assertTrue(harness.pipeline.releases >= 1)
    }

    // ---- Stop policy and limits ------------------------------------------

    @Test
    fun `TR2-AND-07 stop policy switches exactly at the duration and byte limits`() {
        fun evaluate(elapsed: Long, written: Long) = TestRecordingStopPolicy.evaluate(elapsed, written, 15_000, 1_000_000)
        assertNull(evaluate(14_999, 0))
        assertEquals("max-duration", evaluate(15_000, 0))
        assertEquals("max-duration", evaluate(15_001, 0))
        assertNull(evaluate(0, 999_999))
        assertEquals("byte-limit", evaluate(0, 1_000_000))
        assertEquals("byte-limit", evaluate(0, 1_000_001))

        for ((elapsed, written, reason) in listOf(
            Triple(15_000L, 10L, "max-duration"),
            Triple(2_000L, maxBytes, "byte-limit")
        )) {
            val harness = Harness()
            harness.record("tr-abc-1")
            harness.session.onProgress(elapsed - 1, written - 1)
            assertEquals("recording", harness.state().getString("status"))
            harness.session.onProgress(elapsed, written)
            assertEquals("ready", harness.state().getString("status"))
            assertEquals(reason, harness.state().getString("stopReason"))
            assertEquals(1, harness.pipeline.stops)
        }
    }

    @Test
    fun `TR2-AND-08 insufficient free space fails before creating a file`() {
        val harness = Harness()
        harness.usable = maxBytes + margin - 1
        assertEquals("storage-full", harness.session.start(harness.request("tr-abc-1")))
        assertTrue(harness.files().isEmpty())
        assertEquals(0, harness.pipeline.starts)

        harness.usable = maxBytes + margin
        assertNull(harness.session.start(harness.request("tr-abc-1")))
    }

    @Test
    fun `TR2-AND-09 state JSON matches the schema and leaks nothing`() {
        val harness = Harness()
        harness.record("tr-abc-1")
        val recording = harness.session.stateJson()
        assertNull(harness.session.stop(harness.stopCommand("tr-abc-1")))
        val ready = harness.session.stateJson()

        for (json in listOf(recording, ready)) {
            val state = JSONObject(json)
            assertEquals(
                setOf(
                    "schemaVersion", "backend", "capability", "status", "requestedDurationMs", "elapsedMs",
                    "recordedBytes", "maxBytes", "clip", "stopReason", "lastAbortReason", "audioNotice",
                    "lastError", "epoch"
                ),
                state.keys().asSequence().toSet()
            )
            assertEquals(
                setOf("supported", "reason", "audio", "playback", "export"),
                state.getJSONObject("capability").keys().asSequence().toSet()
            )
            assertEquals("android-mediamuxer", state.getString("backend"))
            val text = json.replace("\\/", "/")
            for (secret in listOf(
                harness.cache.path, harness.cache.canonicalPath, "cache", "test-recordings",
                ".mp4", ".part", "file:", "content:"
            )) {
                assertFalse(secret, text.contains(secret))
            }
        }
        val capability = JSONObject(ready).getJSONObject("capability")
        assertTrue(capability.getBoolean("supported"))
        assertEquals("broadcast-mix", capability.getString("audio"))
        assertEquals("native-player", capability.getString("playback"))
        assertFalse(capability.getBoolean("export"))
        val clip = JSONObject(ready).getJSONObject("clip")
        assertEquals(
            setOf(
                "clipId", "durationMs", "width", "height", "fps", "videoBitrateKbps", "audioBitrateKbps",
                "mimeType", "audioIncluded", "byteLength", "createdAt"
            ),
            clip.keys().asSequence().toSet()
        )
        assertEquals("video/mp4", clip.getString("mimeType"))
        assertEquals(64L, clip.getLong("byteLength"))
        assertEquals(5_000L, clip.getLong("durationMs"))
    }

    // ---- Exclusivity and network -----------------------------------------

    @Test
    fun `TR2-AND-10 live streaming excludes and preempts test recording`() {
        for (status in listOf("preparing", "live", "reconnecting", "stopping")) {
            val harness = Harness()
            harness.live = status
            assertEquals(status, "stream-active", harness.session.start(harness.request("tr-abc-1")))
            assertEquals(0, harness.pipeline.starts)
            assertTrue(harness.files().isEmpty())
        }

        val recording = Harness()
        recording.record("tr-abc-1")
        recording.session.onLivePrepare()
        assertEquals("idle", recording.state().getString("status"))
        assertEquals("stream-start", recording.state().getString("lastAbortReason"))
        assertTrue(recording.files().isEmpty())
        assertTrue(recording.pipeline.releases >= 1)

        val ready = Harness()
        ready.record("tr-abc-1")
        assertNull(ready.session.stop(ready.stopCommand("tr-abc-1")))
        ready.session.onLivePrepare()
        assertTrue(ready.state().isNull("clip"))
        assertTrue(ready.files().isEmpty())

        val module = mainSources().single { it.readText().contains("fun testRecordingStart(") }.readText()
        assertTrue(functionBodies(module, "fun prepare(").any { it.contains(".onLivePrepare()") })
    }

    @Test
    fun `TR2-AND-11 test recording never creates a network sink`() {
        val harness = Harness()
        harness.record("tr-abc-1")
        harness.session.onProgress(1_000, 100)
        assertNull(harness.session.stop(harness.stopCommand("tr-abc-1")))
        assertNull(harness.session.discard(harness.discardCommand("tr-abc-1")))
        harness.record("tr-abc-2")
        assertNull(harness.session.abort(harness.abortCommand(1, "user")))
        assertEquals(0, harness.sinks)

        val sources = testRecordingSources()
        assertTrue(sources.isNotEmpty())
        for (file in sources) {
            for (word in listOf("Socket", "Rtmp", "HttpURLConnection", "OkHttp")) {
                assertFalse("${file.name}: $word", file.readText().contains(word))
            }
        }
    }

    @Test
    fun `TR2-AND-12 validates start requests`() {
        fun rejected(code: String, mutate: (JSONObject) -> Unit) {
            val harness = Harness()
            val json = JSONObject(harness.request("tr-abc-1")).also(mutate).toString()
            assertEquals(json, code, harness.session.start(json))
            assertEquals(0, harness.pipeline.starts)
            assertTrue(harness.files().isEmpty())
        }
        rejected("invalid-request") { it.put("schemaVersion", 2) }
        rejected("invalid-request") { it.put("clipId", "../x") }
        rejected("invalid-request") { it.remove("spec") }
        for ((key, value) in listOf(
            "width" to 1L, "height" to 7_681L, "fps" to 0L, "fps" to 121L, "videoBitrateKbps" to 0L,
            "maxBytes" to 0L, "maxBytes" to maxBytes + 1
        )) {
            rejected("invalid-request") { it.getJSONObject("spec").put(key, value) }
        }
        rejected("invalid-duration") { it.put("durationMs", 4_999) }
        rejected("invalid-duration") { it.put("durationMs", 120_001) }
        assertEquals("invalid-request", Harness().session.start("not json"))

        val stale = Harness()
        assertNull(stale.session.abort(stale.abortCommand(3, "user")))
        assertEquals("stale-request", stale.session.start(stale.request("tr-abc-1", epoch = 2)))
        assertNull(stale.session.start(stale.request("tr-abc-1", epoch = 3)))

        val busy = Harness()
        busy.record("tr-abc-1")
        assertEquals("recording-busy", busy.session.start(busy.request("tr-abc-2")))
        assertEquals("recording", busy.state().getString("status"))
        assertEquals(listOf("tr-abc-1.mp4.part"), busy.files().map { it.name })
    }

    // ---- Failures --------------------------------------------------------

    @Test
    fun `TR2-AND-13 muxer, encoder and empty recording failures clean up`() {
        fun failed(code: String, act: (Harness) -> Unit) {
            val harness = Harness()
            harness.record("tr-abc-1")
            act(harness)
            assertEquals("error", harness.state().getString("status"))
            assertEquals(code, harness.state().getString("lastError"))
            assertTrue(harness.state().isNull("clip"))
            assertTrue(harness.files().isEmpty())
            assertTrue(harness.pipeline.releases >= 1)
        }
        failed("muxer-failed") { it.session.onMuxerFailure() }
        failed("encoder-failed") { it.session.onEncoderFailure() }
        failed("empty-recording") {
            it.pipeline.videoSamples = 0
            it.session.stop(it.stopCommand("tr-abc-1"))
        }
    }

    @Test
    fun `TR2-AND-14 denied projection consent reports permission-denied`() {
        val harness = Harness()
        assertNull(harness.session.start(harness.request("tr-abc-1")))
        assertEquals("preparing", harness.state().getString("status"))
        harness.session.onProjectionDenied()
        assertEquals("error", harness.state().getString("status"))
        assertEquals("permission-denied", harness.state().getString("lastError"))
        assertEquals(0, harness.pipeline.starts)
        assertTrue(harness.files().isEmpty())
    }

    @Test
    fun `TR2-AND-15 player resolves clip ids safely without new manifest entries`() {
        val cache = temporaryFolder.newFolder("cache")
        val store = TestRecordingClipStore(cache)
        commitClip(store, "tr-abc-1")
        assertEquals(store.open("tr-abc-1"), TestRecordingPlayerSource.resolve(store, "tr-abc-1"))
        for (id in listOf(null, "", "../x", "tr-abc-9", "file:///x.mp4", "/data/x.mp4")) {
            assertNull(id, TestRecordingPlayerSource.resolve(store, id))
        }
        val sources = mainSources().map { it.readText() }
        assertTrue(sources.any { it.contains("\"LiveCasterTestRecordingPlayerView\"") })
        assertTrue(sources.any { it.contains("TestRecordingPlayerSource.resolve(") })

        val manifest = File(mainDirectory(), "AndroidManifest.xml").readText()
        assertFalse(manifest.contains("<provider"))
        val permissions = Regex("""<uses-permission[^>]*android:name="([^"]+)"""")
            .findAll(manifest).map { it.groupValues[1].removePrefix("android.permission.") }.toSet()
        assertEquals(
            setOf(
                "INTERNET", "ACCESS_NETWORK_STATE", "CAMERA", "RECORD_AUDIO", "POST_NOTIFICATIONS",
                "FOREGROUND_SERVICE", "FOREGROUND_SERVICE_MEDIA_PROJECTION", "FOREGROUND_SERVICE_MICROPHONE"
            ),
            permissions
        )

        val pathArgument = Regex("""Log\.\w+\([^\n]*(path|absolutePath|canonicalPath|outputFile)""", RegexOption.IGNORE_CASE)
        for (file in testRecordingSources()) {
            assertFalse(file.name, pathArgument.containsMatchIn(file.readText()))
        }
    }

    @Test
    fun `TR2-AND-16 existing JVM tests remain present and enabled`() {
        val directory = listOf("src/test/java", "app/src/test/java", "android/app/src/test/java")
            .map(::File)
            .first { it.isDirectory }
        val tests = directory.walkTopDown().filter { it.isFile && it.extension == "kt" }.toList()
        assertTrue(tests.any { it.name == "SoundboardPhase2AcceptanceTest.kt" })
        val ignored = "@" + "Ignore"
        for (file in tests) assertFalse(file.name, file.readText().contains(ignored))
    }

    // ---- Helpers ---------------------------------------------------------

    private class FakePipeline : TestRecordingPipeline {
        var starts = 0
        var stops = 0
        var releases = 0
        var videoSamples = 150L

        override fun start(outputFile: File, request: TestRecordingRequest) {
            starts += 1
            outputFile.writeBytes(ByteArray(64) { 1 })
        }

        override fun stop(): TestRecordingPipelineResult {
            stops += 1
            return TestRecordingPipelineResult(videoSamples, 5_000L, true)
        }

        override fun release() {
            releases += 1
        }
    }

    private inner class Harness {
        val cache: File = temporaryFolder.newFolder()
        val pipeline = FakePipeline()
        var live = "idle"
        var usable = Long.MAX_VALUE
        var sinks = 0
        val session = TestRecordingSession(
            TestRecordingClipStore(cache),
            pipeline,
            { live },
            { usable },
            { 1_000L },
            TestRecordingSinkFactory {
                sinks += 1
                Any()
            }
        )

        fun request(clipId: String, epoch: Long = state().getLong("epoch")): String = JSONObject()
            .put("schemaVersion", 1)
            .put("clipId", clipId)
            .put("durationMs", 15_000)
            .put("epoch", epoch)
            .put(
                "spec",
                JSONObject().put("width", 1280).put("height", 720).put("fps", 30)
                    .put("videoBitrateKbps", 3500).put("audioBitrateKbps", 128).put("maxBytes", maxBytes)
            )
            .put("includeMic", false)
            .toString()

        fun record(clipId: String) {
            assertNull(session.start(request(clipId)))
            session.onProjectionGranted()
            assertEquals("recording", state().getString("status"))
        }

        fun stopCommand(clipId: String): String = JSONObject().put("schemaVersion", 1).put("clipId", clipId)
            .put("epoch", state().getLong("epoch")).put("reason", "user").toString()

        fun abortCommand(epoch: Long, reason: String): String =
            JSONObject().put("schemaVersion", 1).put("epoch", epoch).put("reason", reason).toString()

        fun discardCommand(clipId: String): String = JSONObject().put("schemaVersion", 1).put("clipId", clipId)
            .put("epoch", state().getLong("epoch")).toString()

        fun state() = JSONObject(session.stateJson())

        fun files(): List<File> = this@LocalTestRecordingPhase2AcceptanceTest.files(cache)
    }

    private fun files(root: File): List<File> = root.walkTopDown().filter { it.isFile }.sortedBy { it.name }.toList()

    private fun commitClip(store: TestRecordingClipStore, clipId: String) {
        store.begin(clipId)!!.writeText("clip")
        assertTrue(store.commit(clipId, maxBytes))
    }

    private fun mainDirectory(): File = listOf("src/main", "app/src/main", "android/app/src/main")
        .map(::File)
        .first { File(it, "java").isDirectory }

    private fun mainSources(): List<File> =
        File(mainDirectory(), "java").walkTopDown().filter { it.isFile && it.extension == "kt" }.toList()

    private fun testRecordingSources() = mainSources().filter { it.name.startsWith("TestRecording") }

    private fun functionBodies(source: String, signature: String): List<String> {
        val bodies = mutableListOf<String>()
        var start = source.indexOf(signature)
        while (start >= 0) {
            var index = source.indexOf('{', start)
            var depth = 0
            while (index in source.indices) {
                if (source[index] == '{') depth += 1
                if (source[index] == '}') depth -= 1
                if (depth == 0) break
                index += 1
            }
            if (index in source.indices) bodies.add(source.substring(start, index + 1))
            start = source.indexOf(signature, start + signature.length)
        }
        return bodies
    }
}
