package com.mobilelivecaster.streaming

import android.app.Application
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = Application::class)
class LayeredRigMlSegmentationBridgeTest {
    @Test
    fun passesValidatedRequestAndSerializesMockPrior() {
        val bridge = LayeredRigMlSegmentationBridge { request ->
            assertEquals(2, request.width)
            assertEquals(1, request.height)
            assertEquals(5_000, request.timeoutMs)
            assertEquals("AAAAAAAAAAA=", request.rgbaBase64)
            assertEquals(7.0, request.operationGeneration)
            assertEquals("fore-ground.v1", request.manifest.modelId)
            assertEquals("xnnpack", request.manifest.executionProvider)
            assertEquals(24L, request.manifest.minApiLevel)
            prior(request).copy(partLabels = byteArrayOf(0, -1), peakMemoryDeltaBytes = 256)
        }

        val result = JSONObject(bridge.predict(request().put("operationGeneration", 7).toString()))
        assertEquals("source", result.getString("space"))
        assertEquals(2, result.getInt("width"))
        assertEquals(1, result.getInt("height"))
        assertEquals("AP8=", result.getString("foregroundProbBase64"))
        assertEquals("AP8=", result.getString("partLabelsBase64"))
        assertEquals("android-ort-xnnpack", result.getString("backend"))
        assertEquals(1.25, result.getDouble("inferenceMs"), 0.0)
        assertEquals(256L, result.getLong("peakMemoryDeltaBytes"))
    }

    @Test
    fun acceptsNativeHandleAndOptionalManifestFieldsCanBeOmitted() {
        val request = request().put("nativeImageHandle", "image-7")
        request.remove("rgbaBase64")
        request.getJSONObject("manifest").apply {
            put("format", "tflite-litert")
            put("deliverySource", "on-demand-asset-pack")
            remove("executionProvider")
            remove("minApiLevel")
        }
        val bridge = LayeredRigMlSegmentationBridge { parsed ->
            assertEquals("image-7", parsed.nativeImageHandle)
            assertEquals("tflite-litert", parsed.manifest.format)
            prior(parsed).copy(backend = "android-litert")
        }
        val result = JSONObject(bridge.predict(request.toString()))
        assertFalse(result.has("partLabelsBase64"))
        assertFalse(result.has("peakMemoryDeltaBytes"))
    }

    @Test
    fun rejectsMalformedRequestsBeforeRunningTheModel() {
        val bridge = LayeredRigMlSegmentationBridge { error("Unexpected model call") }
        val malformedRequests = listOf(
            "",
            "[]",
            request().toString() + " []",
            request().toString().replace("\"android\"", "'android'"),
            request().put("width", "2").toString(),
            request().put("width", 4097).toString(),
            request().put("height", false).toString(),
            request().put("height", 0).toString(),
            request().put("height", 1.5).toString(),
            request().put("width", 4096).put("height", 2049).toString(),
            request().put("timeoutMs", 60_001).toString(),
            request().apply { remove("rgbaBase64") }.toString(),
            request().put("rgbaBase64", " ").put("nativeImageHandle", "").toString(),
            request().put("rgbaBase64", 7).toString(),
            request().put("manifest", "android").toString()
        )
        for (malformed in malformedRequests) {
            assertRejected("ml_invalid_request") { bridge.predict(malformed) }
        }
    }

    @Test
    fun rejectsInvalidModelManifestValues() {
        val bridge = LayeredRigMlSegmentationBridge { error("Unexpected model call") }
        val invalidFields = listOf(
            "platform" to "ios",
            "format" to "coreml-mlpackage",
            "modelId" to "a..b",
            "modelId" to "/name",
            "sha256" to "A".repeat(64),
            "sha256" to "a".repeat(63),
            "maxBytes" to 15 * 1024 * 1024 + 1,
            "maxBytes" to "5",
            "inputWidth" to 1025,
            "inputHeight" to true,
            "version" to " ",
            "preprocessingVersion" to "1\u0080",
            "labelSchemaVersion" to "",
            "deliverySource" to "https://example.com",
            "minApiLevel" to 23,
            "minApiLevel" to 24.5,
            "minApiLevel" to "24",
            "executionProvider" to "gpu",
            "executionProvider" to JSONObject.NULL
        )
        for ((field, value) in invalidFields) {
            val malformed = request().apply { getJSONObject("manifest").put(field, value) }
            assertRejected("ml_invalid_request") { bridge.predict(malformed.toString()) }
        }
    }

    @Test
    fun acceptsExactDocumentedLimits() {
        val request = request().put("width", 4096).put("height", 2048).put("timeoutMs", 60_000)
        request.getJSONObject("manifest").apply {
            put("maxBytes", 15 * 1024 * 1024)
            put("inputWidth", 1024)
            put("inputHeight", 1024)
        }
        assertRejected("ml_model_not_provisioned") {
            LayeredRigMlSegmentationBridge().predict(request.toString())
        }
    }

    @Test
    fun readsTheFullIllustrationPayload() {
        val rgbaBase64 = "A".repeat(3_145_728)
        val request = request().put("width", 768).put("height", 768).put("rgbaBase64", rgbaBase64)
        val bridge = LayeredRigMlSegmentationBridge {
            assertEquals(rgbaBase64, it.rgbaBase64)
            prior(it).copy(
                space = "canvas",
                foregroundProb = ByteArray(768 * 768),
                partLabels = ByteArray(768 * 768) { LAYERED_RIG_LAYER_IDS.size.toByte() }
            )
        }
        val result = JSONObject(bridge.predict(request.toString()))
        assertEquals("canvas", result.getString("space"))
        assertEquals(786_432, result.getString("foregroundProbBase64").length)
        assertEquals(786_432, result.getString("partLabelsBase64").length)
    }

    @Test
    fun rejectsUnavailableModelAndSanitizesRunnerFailures() {
        assertRejected("ml_model_not_provisioned") {
            LayeredRigMlSegmentationBridge().predict(request().toString())
        }
        assertRejected("ml_inference_failed") {
            LayeredRigMlSegmentationBridge { error("Private cache path") }.predict(request().toString())
        }
        assertRejected("ml_inference_failed") {
            LayeredRigMlSegmentationBridge { prior(it).copy(width = 3) }.predict(request().toString())
        }
        assertRejected("ml_inference_failed") {
            LayeredRigMlSegmentationBridge {
                prior(it).copy(partLabels = byteArrayOf(0, (LAYERED_RIG_LAYER_IDS.size + 1).toByte()))
            }.predict(request().toString())
        }
    }

    private fun assertRejected(code: String, action: () -> Unit) {
        val error = assertThrows(LayeredRigMlSegmentationBridge.Rejected::class.java) { action() }
        assertEquals(code, error.code)
        assertEquals(code, error.message)
    }

    private fun prior(request: LayeredRigMlRequest) = LayeredRigMlPriorResult(
        "source", request.width, request.height, byteArrayOf(0, -1), "android-ort-xnnpack", 1.25
    )

    private fun request() = JSONObject()
        .put("width", 2)
        .put("height", 1)
        .put("timeoutMs", 5_000)
        .put("rgbaBase64", "AAAAAAAAAAA=")
        .put(
            "manifest",
            JSONObject()
                .put("platform", "android")
                .put("format", "onnx-ort-mobile")
                .put("version", "1")
                .put("modelId", "fore-ground.v1")
                .put("sha256", "a".repeat(64))
                .put("maxBytes", 1024)
                .put("inputWidth", 128)
                .put("inputHeight", 128)
                .put("preprocessingVersion", "2")
                .put("labelSchemaVersion", "3")
                .put("deliverySource", "verified-https-cache")
                .put("executionProvider", "xnnpack")
                .put("minApiLevel", 24)
        )
}
