package com.mobilelivecaster.streaming

import android.util.Base64
import android.util.JsonReader
import android.util.JsonToken
import java.io.StringReader
import org.json.JSONObject

internal data class LayeredRigMlManifest(
    val platform: String,
    val format: String,
    val version: String,
    val modelId: String,
    val sha256: String,
    val maxBytes: Int,
    val inputWidth: Int,
    val inputHeight: Int,
    val preprocessingVersion: String,
    val labelSchemaVersion: String,
    val deliverySource: String,
    val executionProvider: String?,
    val minApiLevel: Long?
)

internal data class LayeredRigMlRequest(
    val width: Int,
    val height: Int,
    val nativeImageHandle: String?,
    val rgbaBase64: String?,
    val manifest: LayeredRigMlManifest,
    val timeoutMs: Int,
    val operationGeneration: Double?
)

internal data class LayeredRigMlPriorResult(
    val space: String,
    val width: Int,
    val height: Int,
    val foregroundProb: ByteArray,
    val backend: String,
    val inferenceMs: Double,
    val partLabels: ByteArray? = null,
    val peakMemoryDeltaBytes: Long? = null
)

internal fun interface LayeredRigMlModelRunner {
    fun predict(request: LayeredRigMlRequest): LayeredRigMlPriorResult
}

internal class LayeredRigMlSegmentationBridge(
    private val runner: LayeredRigMlModelRunner = LayeredRigMlModelRunner { throw ModelNotProvisioned() }
) {
    class Rejected internal constructor(val code: String) : Exception(code)

    private class ModelNotProvisioned : Exception()

    fun predict(requestJson: String): String {
        val request = try {
            JsonReader(StringReader(requestJson)).use { reader ->
                reader.readRequest().also { require(reader.peek() == JsonToken.END_DOCUMENT) }
            }
        } catch (_: Exception) {
            throw Rejected("ml_invalid_request")
        }
        return try {
            runner.predict(request).toJson(request)
        } catch (_: ModelNotProvisioned) {
            throw Rejected("ml_model_not_provisioned")
        } catch (_: Exception) {
            throw Rejected(INFERENCE_FAILED)
        }
    }

    companion object {
        const val INFERENCE_FAILED = "ml_inference_failed"
        private const val MODEL_BYTES_LIMIT = 15 * 1024 * 1024
        private const val MODEL_AXIS_LIMIT = 1024
        private const val TIMEOUT_LIMIT_MS = 60_000
        private const val MAX_SAFE_INTEGER = 9_007_199_254_740_991L
        private val modelIdPattern = Regex("[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}")
        private val sha256Pattern = Regex("[a-f0-9]{64}")

        private fun JsonReader.readRequest(): LayeredRigMlRequest {
            var width = 0
            var height = 0
            var timeoutMs = 0
            var nativeImageHandle: String? = null
            var rgbaBase64: String? = null
            var operationGeneration: Double? = null
            var manifest: LayeredRigMlManifest? = null
            beginObject()
            while (hasNext()) {
                when (nextName()) {
                    "width" -> width = readPositiveInt(LayeredRigIllustrationIngress.SOURCE_AXIS_LIMIT)
                    "height" -> height = readPositiveInt(LayeredRigIllustrationIngress.SOURCE_AXIS_LIMIT)
                    "timeoutMs" -> timeoutMs = readPositiveInt(TIMEOUT_LIMIT_MS)
                    "nativeImageHandle" -> nativeImageHandle = readString()
                    "rgbaBase64" -> rgbaBase64 = readString()
                    "operationGeneration" -> operationGeneration = readNumber()
                    "manifest" -> manifest = readManifest()
                    else -> skipValue()
                }
            }
            endObject()
            require(LayeredRigIllustrationIngress.validSourceSize(width, height))
            require(timeoutMs > 0 && (!nativeImageHandle.isNullOrBlank() || !rgbaBase64.isNullOrBlank()))
            return LayeredRigMlRequest(
                width, height, nativeImageHandle, rgbaBase64, requireNotNull(manifest), timeoutMs, operationGeneration
            )
        }

        private fun JsonReader.readManifest(): LayeredRigMlManifest {
            var platform = ""
            var format = ""
            var version = ""
            var modelId = ""
            var sha256 = ""
            var maxBytes = 0
            var inputWidth = 0
            var inputHeight = 0
            var preprocessingVersion = ""
            var labelSchemaVersion = ""
            var deliverySource = ""
            var executionProvider: String? = null
            var minApiLevel: Long? = null
            beginObject()
            while (hasNext()) {
                when (nextName()) {
                    "platform" -> platform = readString()
                    "format" -> format = readString()
                    "version" -> version = readVersion(64)
                    "modelId" -> modelId = readString()
                    "sha256" -> sha256 = readString()
                    "maxBytes" -> maxBytes = readPositiveInt(MODEL_BYTES_LIMIT)
                    "inputWidth" -> inputWidth = readPositiveInt(MODEL_AXIS_LIMIT)
                    "inputHeight" -> inputHeight = readPositiveInt(MODEL_AXIS_LIMIT)
                    "preprocessingVersion" -> preprocessingVersion = readVersion(32)
                    "labelSchemaVersion" -> labelSchemaVersion = readVersion(32)
                    "deliverySource" -> deliverySource = readString()
                    "executionProvider" -> executionProvider = readString()
                    "minApiLevel" -> minApiLevel = readPositiveInteger(MAX_SAFE_INTEGER)
                    else -> skipValue()
                }
            }
            endObject()
            require(platform == "android" && (format == "onnx-ort-mobile" || format == "tflite-litert"))
            require(modelId.matches(modelIdPattern) && !modelId.contains("..") && sha256.matches(sha256Pattern))
            require(maxBytes > 0 && inputWidth > 0 && inputHeight > 0)
            require(version.isNotEmpty() && preprocessingVersion.isNotEmpty() && labelSchemaVersion.isNotEmpty())
            require(deliverySource == "on-demand-asset-pack" || deliverySource == "verified-https-cache")
            require(executionProvider == null || executionProvider == "xnnpack" || executionProvider == "cpu")
            require(minApiLevel == null || minApiLevel >= 24)
            return LayeredRigMlManifest(
                platform, format, version, modelId, sha256, maxBytes, inputWidth, inputHeight,
                preprocessingVersion, labelSchemaVersion, deliverySource, executionProvider, minApiLevel
            )
        }

        private fun JsonReader.readString(): String {
            require(peek() == JsonToken.STRING)
            return nextString()
        }

        private fun JsonReader.readVersion(limit: Int): String = readString().also { version ->
            require(version.length <= limit && version.isNotBlank() && version.none(Char::isISOControl))
        }

        private fun JsonReader.readNumber(): Double {
            require(peek() == JsonToken.NUMBER)
            return nextDouble().also { require(it.isFinite()) }
        }

        private fun JsonReader.readPositiveInteger(limit: Long): Long {
            val number = readNumber()
            require(number >= 1 && number <= limit.toDouble() && number % 1 == 0.0)
            return number.toLong()
        }

        private fun JsonReader.readPositiveInt(limit: Int): Int =
            readPositiveInteger(limit.toLong()).toInt()

        private fun LayeredRigMlPriorResult.toJson(request: LayeredRigMlRequest): String {
            val validSize = when (space) {
                "source" -> width == request.width && height == request.height
                "canvas" -> width == LayeredRigIllustrationIngress.OUTPUT_AXIS_LIMIT &&
                    height == LayeredRigIllustrationIngress.OUTPUT_AXIS_LIMIT
                else -> false
            }
            require(validSize && foregroundProb.size == width * height)
            require(partLabels == null || (
                partLabels.size == foregroundProb.size && partLabels.all { label ->
                    label == (-1).toByte() || label.toInt() in 0..LAYERED_RIG_LAYER_IDS.size
                }
            ))
            require(backend == "android-ort-xnnpack" || backend == "android-ort-cpu" || backend == "android-litert")
            require(inferenceMs.isFinite() && inferenceMs >= 0)
            require(peakMemoryDeltaBytes == null || peakMemoryDeltaBytes >= 0)
            return JSONObject()
                .put("space", space)
                .put("width", width)
                .put("height", height)
                .put("foregroundProbBase64", Base64.encodeToString(foregroundProb, Base64.NO_WRAP))
                .put("backend", backend)
                .put("inferenceMs", inferenceMs)
                .apply {
                    partLabels?.let { put("partLabelsBase64", Base64.encodeToString(it, Base64.NO_WRAP)) }
                    peakMemoryDeltaBytes?.let { put("peakMemoryDeltaBytes", it) }
                }
                .toString()
        }
    }
}
