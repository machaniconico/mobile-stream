package com.mobilelivecaster.streaming

import java.io.File
import org.json.JSONObject

internal data class TestRecordingRequest(
    val clipId: String, val durationMs: Long, val epoch: Long, val width: Int, val height: Int,
    val fps: Int, val videoBitrateKbps: Int, val audioBitrateKbps: Int, val maxBytes: Long, val includeMic: Boolean
)

internal class TestRecordingPipelineResult(val videoSamples: Long, val durationMs: Long, val audioIncluded: Boolean)
internal interface TestRecordingPipeline {
    fun start(outputFile: File, request: TestRecordingRequest)
    fun stop(): TestRecordingPipelineResult
    fun release()
}
internal fun interface TestRecordingSinkFactory { fun createPublishSink(): Any }

private fun JSONObject.number(key: String, range: LongRange = 0..9_007_199_254_740_991L): Long {
    val value = get(key)
    require(value is Int || value is Long)
    return (value as Number).toLong().also { require(it in range) }
}

private fun command(text: String) = JSONObject(text).also { require(it.number("schemaVersion") == 1L) }

// All calls, including consent callbacks and encoder ticks, run on one recording thread.
internal class TestRecordingSession(
    private val store: TestRecordingClipStore, private val pipeline: TestRecordingPipeline,
    private val liveStatus: () -> String, private val usableBytes: () -> Long, private val clock: () -> Long,
    @Suppress("UNUSED_PARAMETER") sinkFactory: TestRecordingSinkFactory
) {
    var status = "idle"
        private set
    private var epoch = 0L
    private var request: TestRecordingRequest? = null
    private var elapsed = 0L
    private var bytes = 0L
    private var clip: JSONObject? = null
    private var error: String? = null
    private var stopped: String? = null
    private var aborted: String? = null

    fun start(requestJson: String): String? {
        if (liveStatus() !in setOf("idle", "failed")) return "stream-active"
        if (status in setOf("preparing", "recording", "stopping")) return "recording-busy"
        val next = runCatching {
            val json = command(requestJson)
            val id = json.get("clipId") as String
            require(TestRecordingClipStore.validId.matches(id))
            val spec = json.getJSONObject("spec")
            TestRecordingRequest(id, json.number("durationMs", Long.MIN_VALUE..Long.MAX_VALUE), json.number("epoch"),
                spec.number("width", 2L..7680).toInt(), spec.number("height", 2L..7680).toInt(),
                spec.number("fps", 1L..120).toInt(), spec.number("videoBitrateKbps", 1L..100_000).toInt(),
                spec.number("audioBitrateKbps", 1L..100_000).toInt(), spec.number("maxBytes", 1L..209_715_200),
                json.get("includeMic") as Boolean)
        }.getOrNull() ?: return "invalid-request"
        if (next.durationMs !in 5000L..120000) return "invalid-duration"
        if (next.epoch != epoch) return "stale-request"
        if (usableBytes() < next.maxBytes + 67_108_864) return "storage-full"
        reset()
        request = next
        status = "preparing"
        return null
    }

    fun onProjectionGranted() {
        if (status != "preparing") return
        val r = request ?: return
        val part = store.begin(r.clipId)
        if (part == null) { fail("muxer-failed"); return }
        try {
            pipeline.start(part, r)
            status = "recording"
        } catch (_: TestRecordingMuxerError) { onMuxerFailure() }
        catch (_: Exception) { onEncoderFailure() }
    }

    fun onProjectionDenied() { if (status == "preparing") fail("permission-denied") }
    fun onEncoderFailure() { fail("encoder-failed") }
    fun onMuxerFailure() { fail("muxer-failed") }

    fun onProgress(elapsedMs: Long, writtenBytes: Long) {
        if (status != "recording") return
        val r = request ?: return
        elapsed = maxOf(elapsed, elapsedMs)
        bytes = maxOf(bytes, writtenBytes)
        TestRecordingStopPolicy.evaluate(elapsed, bytes, r.durationMs, r.maxBytes)?.let(::finish)
    }

    fun stop(commandJson: String): String? {
        if (status != "recording") return "not-recording"
        val reason = runCatching {
            val c = command(commandJson)
            if (c.number("epoch") != epoch || c.get("clipId") != request?.clipId) return "stale-request"
            (c.get("reason") as String).also { require(it in setOf("user", "byte-limit", "max-duration")) }
        }.getOrNull() ?: return "invalid-request"
        return finish(reason)
    }

    private fun finish(reason: String): String? {
        val r = request ?: return "not-recording"
        status = "stopping"
        val result = runCatching { pipeline.stop() }.getOrNull() ?: return fail("muxer-failed")
        pipeline.release()
        if (result.videoSamples == 0L) return fail("empty-recording")
        if (!store.commit(r.clipId, r.maxBytes)) return fail("muxer-failed")
        bytes = store.open(r.clipId)?.length() ?: return fail("invalid-clip")
        elapsed = result.durationMs.coerceIn(1, 123000)
        clip = JSONObject().put("clipId", r.clipId).put("durationMs", elapsed).put("width", r.width)
            .put("height", r.height).put("fps", r.fps).put("videoBitrateKbps", r.videoBitrateKbps)
            .put("audioBitrateKbps", r.audioBitrateKbps).put("mimeType", "video/mp4")
            .put("audioIncluded", result.audioIncluded).put("byteLength", bytes).put("createdAt", clock())
        stopped = reason
        status = "ready"
        return null
    }

    fun abort(commandJson: String): String? = try {
        val c = command(commandJson)
        val next = c.number("epoch")
        val reason = c.get("reason") as String
        require(reason in setOf("privacy-shield", "stream-start", "stream-active", "user", "timeout", "dispose"))
        if (next < epoch) "stale-request" else {
            epoch = next
            clear(reason)
        }
    } catch (_: Exception) { "invalid-request" }

    fun discard(commandJson: String): String? = try {
        val c = command(commandJson)
        val id = c.get("clipId")
        require(id == JSONObject.NULL || (id is String && TestRecordingClipStore.validId.matches(id)))
        if (c.number("epoch") < epoch || (request != null && id != JSONObject.NULL && id != request?.clipId))
            "stale-request"
        else {
            epoch = c.number("epoch")
            clear(null)
        }
    } catch (_: Exception) { "invalid-request" }

    fun onLivePrepare() = clear("stream-start")

    private fun clear(reason: String?): String? {
        pipeline.release()
        val nextAbort = if (reason != null && status == "idle") aborted else reason
        reset()
        aborted = nextAbort
        return if (store.purgeAll()) null else "engine-failed"
    }

    private fun reset() {
        status = "idle"
        clip = null
        request = null
        error = null
        elapsed = 0
        bytes = 0
        stopped = null
        aborted = null
    }

    private fun fail(code: String): String {
        pipeline.release()
        store.purgeAll()
        clip = null
        status = "error"
        error = code
        return code
    }

    fun stateJson(): String = JSONObject().put("schemaVersion", 1).put("backend", "android-mediamuxer")
        .put("capability", JSONObject().put("supported", true).put("reason", JSONObject.NULL)
            .put("audio", "broadcast-mix").put("playback", "native-player").put("export", false))
        .put("status", status).put("requestedDurationMs", request?.durationMs ?: 30000)
        .put("elapsedMs", elapsed).put("recordedBytes", bytes).put("maxBytes", request?.maxBytes ?: 209_715_200)
        .put("clip", clip ?: JSONObject.NULL).put("stopReason", stopped ?: JSONObject.NULL)
        .put("lastAbortReason", aborted ?: JSONObject.NULL).put("audioNotice", JSONObject.NULL)
        .put("lastError", error ?: JSONObject.NULL).put("epoch", epoch).toString()
}

internal class TestRecordingMuxerError : Exception()
