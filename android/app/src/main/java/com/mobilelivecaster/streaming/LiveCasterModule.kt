package com.mobilelivecaster.streaming

import android.content.Intent
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableArray
import com.facebook.react.bridge.WritableMap
import java.net.URI
import org.json.JSONObject

internal val SUPPORTED_STREAM_FRAME_RATES: Set<Int> = setOf(24, 25, 30, 50, 60)

data class LiveCasterHealth(
    val bitrateKbps: Int = 0,
    val droppedFrames: Int = 0,
    val fps: Int = 0,
    val elapsedSeconds: Int = 0,
    val reconnectAttempts: Int = 0,
    val message: String = "Ready"
)

internal class AndroidPreparationCancelledException : IllegalStateException(
    "Native stream preparation was cancelled before it could be committed."
)

internal data class AndroidSceneUpdate(
    val renderGraphJson: String,
    val transitionJson: String
)

internal data class AndroidSceneUpdateResult(
    val target: AndroidLiveSceneUpdateTarget,
    val requiresNativeDispatch: Boolean
)

data class NativeRuntimeComposition(
    val status: String = "unknown",
    val appliedCount: Int = 0,
    val appliedKinds: List<String> = emptyList(),
    val skippedCount: Int = 0,
    val skippedKinds: List<String> = emptyList(),
    val stillImageAssetCount: Int = 0,
    val stillImageAssetLoadedCount: Int = 0,
    val stillImageAssetMissingCount: Int = 0,
    val stillImageAssetMissingKinds: List<String> = emptyList(),
    val stillImageAssetDecodedCount: Int = 0,
    val stillImageAssetDecodedPixelCount: Long = 0,
    val stillImageAssetCompositedCount: Int = 0,
    val stillImageAssetCompositedPixelCount: Long = 0,
    val runtimeCompositorBackend: String = "none",
    val runtimeCompositedFrameCount: Long = 0,
    val runtimeDroppedFrameCount: Long = 0,
    val runtimeCompositionFailureCount: Long = 0,
    val transitionStatus: String = "idle",
    val transitionId: String = "",
    val transitionKind: String = "cut",
    val transitionDurationMs: Int = 0,
    val transitionProgress: Double = 0.0,
    val transitionCompletedCount: Long = 0,
    val transitionInterruptedCount: Long = 0,
    val transitionDowngradedCount: Long = 0,
    val transitionLastCompletedAt: Long = 0,
    val stillImageAssetAppGroupCount: Int = 0,
    val stillImageAssetAppGroupLoadedCount: Int = 0,
    val stillImageAssetAppGroupDecodedCount: Int = 0,
    val stillImageAssetAppGroupDecodedPixelCount: Long = 0,
    val stillImageAssetAppGroupCompositedCount: Int = 0,
    val stillImageAssetAppGroupCompositedPixelCount: Long = 0,
    val live2dSourceCount: Int = 0,
    val live2dPosePayloadCount: Int = 0,
    val live2dActivePoseCount: Int = 0,
    val live2dMissingPoseCount: Int = 0,
    val live2dRuntimeStatuses: List<String> = emptyList(),
    val live2dRendererStatus: String = "not-required",
    val live2dRendererBackend: String = "none",
    val live2dSdkAvailable: Boolean = false,
    val live2dSdkCoreVersion: Long = 0L,
    val live2dSdkFingerprintVerified: Boolean = false,
    val live2dSdkMode: String = "none",
    val live2dSdkReleaseTrustVerified: Boolean = false,
    val live2dModelLoadedCount: Int = 0,
    val live2dRenderedSourceCount: Int = 0,
    val live2dRenderMissingCount: Int = 0,
    val live2dRenderFailureCount: Int = 0,
    val live2dRenderAttemptCount: Long = 0L,
    val live2dRenderSuccessCount: Long = 0L,
    val live2dRenderedPixelCount: Long = 0L,
    val live2dPoseAppliedSourceCount: Int = 0,
    val live2dRenderCoalescedRequestCount: Long = 0L,
    val live2dLastRenderDurationMs: Long = 0L,
    val live2dMaxRenderDurationMs: Long = 0L,
    val live2dLastRenderFailureCode: String = "none",
    val vrmSourceCount: Int = 0,
    val vrmPosePayloadCount: Int = 0,
    val vrmActivePoseCount: Int = 0,
    val vrmMissingPoseCount: Int = 0,
    val vrmModelUriCount: Int = 0,
    val vrmModelVersions: List<String> = emptyList(),
    val vrmHumanoidBoneCount: Int = 0,
    val vrmExpressionCount: Int = 0,
    val vrmMeshPrimitiveCount: Int = 0,
    val vrmSkinnedMeshPrimitiveCount: Int = 0,
    val vrmSkinJointCount: Int = 0,
    val vrmPositionAccessorCount: Int = 0,
    val vrmVertexCount: Int = 0,
    val vrmIndexCount: Int = 0,
    val vrmBoundsAccessorCount: Int = 0,
    val vrmSkinningAttributePrimitiveCount: Int = 0,
    val vrmTrianglePrimitiveCount: Int = 0,
    val vrmUnsupportedPrimitiveModeCount: Int = 0,
    val vrmNormalAccessorCount: Int = 0,
    val vrmTexcoordAccessorCount: Int = 0,
    val vrmMorphTargetCount: Int = 0,
    val vrmMaterialCount: Int = 0,
    val vrmTextureCount: Int = 0,
    val vrmImageCount: Int = 0,
    val vrmUnsupportedImageMimeCount: Int = 0,
    val vrmTransparentMaterialCount: Int = 0,
    val vrmPoseBoneCount: Int = 0,
    val vrmPoseBoneAppliedCount: Int = 0,
    val vrmPoseBoneUnsupportedCount: Int = 0,
    val vrmPoseExpressionCount: Int = 0,
    val vrmPoseExpressionAppliedCount: Int = 0,
    val vrmPoseExpressionUnsupportedCount: Int = 0,
    val vrmRuntimeStatuses: List<String> = emptyList(),
    val vrmRendererStatus: String = "not-required",
    val vrmRendererBackend: String = "none",
    val vrmModelLoadedCount: Int = 0,
    val vrmRenderedSourceCount: Int = 0,
    val vrmRenderMissingCount: Int = 0,
    val vrmRenderFailureCount: Int = 0,
    val vrmRenderAttemptCount: Long = 0L,
    val vrmRenderSuccessCount: Long = 0L,
    val vrmRenderFailureAttemptCount: Long = 0L,
    val vrmRenderCoalescedRequestCount: Long = 0L,
    val vrmLastRenderDurationMs: Long = 0L,
    val vrmMaxRenderDurationMs: Long = 0L,
    val vrmLastRenderFailureCode: String = "none",
    val message: String = ""
) {
    fun asWritableMap(): WritableMap = Arguments.createMap().apply {
        putString("status", status)
        putInt("appliedCount", appliedCount)
        putArray("appliedKinds", appliedKinds.toWritableArray())
        putInt("skippedCount", skippedCount)
        putArray("skippedKinds", skippedKinds.toWritableArray())
        putInt("stillImageAssetCount", stillImageAssetCount)
        putInt("stillImageAssetLoadedCount", stillImageAssetLoadedCount)
        putInt("stillImageAssetMissingCount", stillImageAssetMissingCount)
        putArray("stillImageAssetMissingKinds", stillImageAssetMissingKinds.toWritableArray())
        putInt("stillImageAssetDecodedCount", stillImageAssetDecodedCount)
        putDouble("stillImageAssetDecodedPixelCount", stillImageAssetDecodedPixelCount.toDouble())
        putInt("stillImageAssetCompositedCount", stillImageAssetCompositedCount)
        putDouble("stillImageAssetCompositedPixelCount", stillImageAssetCompositedPixelCount.toDouble())
        putString("runtimeCompositorBackend", runtimeCompositorBackend)
        putDouble("runtimeCompositedFrameCount", runtimeCompositedFrameCount.toDouble())
        putDouble("runtimeDroppedFrameCount", runtimeDroppedFrameCount.toDouble())
        putDouble("runtimeCompositionFailureCount", runtimeCompositionFailureCount.toDouble())
        putString("transitionStatus", transitionStatus)
        putString("transitionId", transitionId)
        putString("transitionKind", transitionKind)
        putInt("transitionDurationMs", transitionDurationMs)
        putDouble("transitionProgress", transitionProgress)
        putDouble("transitionCompletedCount", transitionCompletedCount.toDouble())
        putDouble("transitionInterruptedCount", transitionInterruptedCount.toDouble())
        putDouble("transitionDowngradedCount", transitionDowngradedCount.toDouble())
        putDouble("transitionLastCompletedAt", transitionLastCompletedAt.toDouble())
        putInt("stillImageAssetAppGroupCount", stillImageAssetAppGroupCount)
        putInt("stillImageAssetAppGroupLoadedCount", stillImageAssetAppGroupLoadedCount)
        putInt("stillImageAssetAppGroupDecodedCount", stillImageAssetAppGroupDecodedCount)
        putDouble("stillImageAssetAppGroupDecodedPixelCount", stillImageAssetAppGroupDecodedPixelCount.toDouble())
        putInt("stillImageAssetAppGroupCompositedCount", stillImageAssetAppGroupCompositedCount)
        putDouble("stillImageAssetAppGroupCompositedPixelCount", stillImageAssetAppGroupCompositedPixelCount.toDouble())
        putInt("live2dSourceCount", live2dSourceCount)
        putInt("live2dPosePayloadCount", live2dPosePayloadCount)
        putInt("live2dActivePoseCount", live2dActivePoseCount)
        putInt("live2dMissingPoseCount", live2dMissingPoseCount)
        putArray("live2dRuntimeStatuses", live2dRuntimeStatuses.toWritableArray())
        putString("live2dRendererStatus", live2dRendererStatus)
        putString("live2dRendererBackend", live2dRendererBackend)
        putBoolean("live2dSdkAvailable", live2dSdkAvailable)
        putDouble("live2dSdkCoreVersion", live2dSdkCoreVersion.toDouble())
        putBoolean("live2dSdkFingerprintVerified", live2dSdkFingerprintVerified)
        putString("live2dSdkMode", live2dSdkMode)
        putBoolean("live2dSdkReleaseTrustVerified", live2dSdkReleaseTrustVerified)
        putInt("live2dModelLoadedCount", live2dModelLoadedCount)
        putInt("live2dRenderedSourceCount", live2dRenderedSourceCount)
        putInt("live2dRenderMissingCount", live2dRenderMissingCount)
        putInt("live2dRenderFailureCount", live2dRenderFailureCount)
        putDouble("live2dRenderAttemptCount", live2dRenderAttemptCount.toDouble())
        putDouble("live2dRenderSuccessCount", live2dRenderSuccessCount.toDouble())
        putDouble("live2dRenderedPixelCount", live2dRenderedPixelCount.toDouble())
        putInt("live2dPoseAppliedSourceCount", live2dPoseAppliedSourceCount)
        putDouble("live2dRenderCoalescedRequestCount", live2dRenderCoalescedRequestCount.toDouble())
        putDouble("live2dLastRenderDurationMs", live2dLastRenderDurationMs.toDouble())
        putDouble("live2dMaxRenderDurationMs", live2dMaxRenderDurationMs.toDouble())
        putString("live2dLastRenderFailureCode", live2dLastRenderFailureCode)
        putInt("vrmSourceCount", vrmSourceCount)
        putInt("vrmPosePayloadCount", vrmPosePayloadCount)
        putInt("vrmActivePoseCount", vrmActivePoseCount)
        putInt("vrmMissingPoseCount", vrmMissingPoseCount)
        putInt("vrmModelUriCount", vrmModelUriCount)
        putArray("vrmModelVersions", vrmModelVersions.toWritableArray())
        putInt("vrmHumanoidBoneCount", vrmHumanoidBoneCount)
        putInt("vrmExpressionCount", vrmExpressionCount)
        putInt("vrmMeshPrimitiveCount", vrmMeshPrimitiveCount)
        putInt("vrmSkinnedMeshPrimitiveCount", vrmSkinnedMeshPrimitiveCount)
        putInt("vrmSkinJointCount", vrmSkinJointCount)
        putInt("vrmPositionAccessorCount", vrmPositionAccessorCount)
        putInt("vrmVertexCount", vrmVertexCount)
        putInt("vrmIndexCount", vrmIndexCount)
        putInt("vrmBoundsAccessorCount", vrmBoundsAccessorCount)
        putInt("vrmSkinningAttributePrimitiveCount", vrmSkinningAttributePrimitiveCount)
        putInt("vrmTrianglePrimitiveCount", vrmTrianglePrimitiveCount)
        putInt("vrmUnsupportedPrimitiveModeCount", vrmUnsupportedPrimitiveModeCount)
        putInt("vrmNormalAccessorCount", vrmNormalAccessorCount)
        putInt("vrmTexcoordAccessorCount", vrmTexcoordAccessorCount)
        putInt("vrmMorphTargetCount", vrmMorphTargetCount)
        putInt("vrmMaterialCount", vrmMaterialCount)
        putInt("vrmTextureCount", vrmTextureCount)
        putInt("vrmImageCount", vrmImageCount)
        putInt("vrmUnsupportedImageMimeCount", vrmUnsupportedImageMimeCount)
        putInt("vrmTransparentMaterialCount", vrmTransparentMaterialCount)
        putInt("vrmPoseBoneCount", vrmPoseBoneCount)
        putInt("vrmPoseBoneAppliedCount", vrmPoseBoneAppliedCount)
        putInt("vrmPoseBoneUnsupportedCount", vrmPoseBoneUnsupportedCount)
        putInt("vrmPoseExpressionCount", vrmPoseExpressionCount)
        putInt("vrmPoseExpressionAppliedCount", vrmPoseExpressionAppliedCount)
        putInt("vrmPoseExpressionUnsupportedCount", vrmPoseExpressionUnsupportedCount)
        putArray("vrmRuntimeStatuses", vrmRuntimeStatuses.toWritableArray())
        putString("vrmRendererStatus", vrmRendererStatus)
        putString("vrmRendererBackend", vrmRendererBackend)
        putInt("vrmModelLoadedCount", vrmModelLoadedCount)
        putInt("vrmRenderedSourceCount", vrmRenderedSourceCount)
        putInt("vrmRenderMissingCount", vrmRenderMissingCount)
        putInt("vrmRenderFailureCount", vrmRenderFailureCount)
        putDouble("vrmRenderAttemptCount", vrmRenderAttemptCount.toDouble())
        putDouble("vrmRenderSuccessCount", vrmRenderSuccessCount.toDouble())
        putDouble("vrmRenderFailureAttemptCount", vrmRenderFailureAttemptCount.toDouble())
        putDouble("vrmRenderCoalescedRequestCount", vrmRenderCoalescedRequestCount.toDouble())
        putDouble("vrmLastRenderDurationMs", vrmLastRenderDurationMs.toDouble())
        putDouble("vrmMaxRenderDurationMs", vrmMaxRenderDurationMs.toDouble())
        putString("vrmLastRenderFailureCode", vrmLastRenderFailureCode)
        putString("message", message)
    }
}

private fun List<String>.toWritableArray(): WritableArray =
    Arguments.createArray().also { array ->
        forEach { item -> array.pushString(item) }
    }

internal fun AndroidCompositionResult.toNativeRuntimeComposition(): NativeRuntimeComposition {
    val status = when {
        parseFailed -> "failed"
        skippedCount > 0 -> "pending"
        appliedCount > 0 -> "applied"
        else -> "screen-only"
    }
    return NativeRuntimeComposition(
        status = status,
        appliedCount = appliedCount,
        appliedKinds = appliedKinds.sorted(),
        skippedCount = skippedCount,
        skippedKinds = skippedKinds.toList().sorted(),
        stillImageAssetCount = stillImageAssetCount,
        stillImageAssetLoadedCount = stillImageAssetLoadedCount,
        stillImageAssetMissingCount = stillImageAssetMissingCount,
        stillImageAssetMissingKinds = stillImageAssetMissingKinds.toList().sorted(),
        stillImageAssetDecodedCount = stillImageAssetDecodedCount,
        stillImageAssetDecodedPixelCount = stillImageAssetDecodedPixelCount,
        stillImageAssetCompositedCount = stillImageAssetCompositedCount,
        stillImageAssetCompositedPixelCount = stillImageAssetCompositedPixelCount,
        live2dSourceCount = live2dPoseSummary.sourceCount,
        live2dPosePayloadCount = live2dPoseSummary.posePayloadCount,
        live2dActivePoseCount = live2dPoseSummary.activePoseCount,
        live2dMissingPoseCount = live2dPoseSummary.missingPoseCount,
        live2dRuntimeStatuses = live2dPoseSummary.runtimeStatuses.toList().sorted(),
        live2dRendererStatus = live2dPoseSummary.rendererStatus,
        live2dRendererBackend = live2dPoseSummary.rendererBackend,
        live2dSdkAvailable = live2dPoseSummary.sdkAvailable,
        live2dSdkCoreVersion = live2dPoseSummary.sdkCoreVersion,
        live2dSdkFingerprintVerified = live2dPoseSummary.sdkFingerprintVerified,
        live2dSdkMode = live2dPoseSummary.sdkMode,
        live2dSdkReleaseTrustVerified = live2dPoseSummary.sdkReleaseTrustVerified,
        live2dModelLoadedCount = live2dPoseSummary.modelLoadedCount,
        live2dRenderedSourceCount = live2dPoseSummary.renderedSourceCount,
        live2dRenderMissingCount = live2dPoseSummary.renderMissingCount,
        live2dRenderFailureCount = live2dPoseSummary.renderFailureCount,
        live2dRenderAttemptCount = live2dPoseSummary.renderAttemptCount,
        live2dRenderSuccessCount = live2dPoseSummary.renderSuccessCount,
        live2dRenderedPixelCount = live2dPoseSummary.renderedPixelCount,
        live2dPoseAppliedSourceCount = live2dPoseSummary.poseAppliedSourceCount,
        live2dRenderCoalescedRequestCount = live2dPoseSummary.renderCoalescedRequestCount,
        live2dLastRenderDurationMs = live2dPoseSummary.lastRenderDurationMs,
        live2dMaxRenderDurationMs = live2dPoseSummary.maxRenderDurationMs,
        live2dLastRenderFailureCode = live2dPoseSummary.lastRenderFailureCode,
        vrmSourceCount = vrmPoseSummary.sourceCount,
        vrmPosePayloadCount = vrmPoseSummary.posePayloadCount,
        vrmActivePoseCount = vrmPoseSummary.activePoseCount,
        vrmMissingPoseCount = vrmPoseSummary.missingPoseCount,
        vrmModelUriCount = vrmPoseSummary.modelUriCount,
        vrmModelVersions = vrmPoseSummary.modelVersions.toList().sorted(),
        vrmHumanoidBoneCount = vrmPoseSummary.humanoidBoneCount,
        vrmExpressionCount = vrmPoseSummary.expressionCount,
        vrmMeshPrimitiveCount = vrmPoseSummary.meshPrimitiveCount,
        vrmSkinnedMeshPrimitiveCount = vrmPoseSummary.skinnedMeshPrimitiveCount,
        vrmSkinJointCount = vrmPoseSummary.skinJointCount,
        vrmPositionAccessorCount = vrmPoseSummary.positionAccessorCount,
        vrmVertexCount = vrmPoseSummary.vertexCount,
        vrmIndexCount = vrmPoseSummary.indexCount,
        vrmBoundsAccessorCount = vrmPoseSummary.boundsAccessorCount,
        vrmSkinningAttributePrimitiveCount = vrmPoseSummary.skinningAttributePrimitiveCount,
        vrmTrianglePrimitiveCount = vrmPoseSummary.trianglePrimitiveCount,
        vrmUnsupportedPrimitiveModeCount = vrmPoseSummary.unsupportedPrimitiveModeCount,
        vrmNormalAccessorCount = vrmPoseSummary.normalAccessorCount,
        vrmTexcoordAccessorCount = vrmPoseSummary.texcoordAccessorCount,
        vrmMorphTargetCount = vrmPoseSummary.morphTargetCount,
        vrmMaterialCount = vrmPoseSummary.materialCount,
        vrmTextureCount = vrmPoseSummary.textureCount,
        vrmImageCount = vrmPoseSummary.imageCount,
        vrmUnsupportedImageMimeCount = vrmPoseSummary.unsupportedImageMimeCount,
        vrmTransparentMaterialCount = vrmPoseSummary.transparentMaterialCount,
        vrmPoseBoneCount = vrmPoseSummary.poseBoneCount,
        vrmPoseBoneAppliedCount = vrmPoseSummary.poseBoneAppliedCount,
        vrmPoseBoneUnsupportedCount = vrmPoseSummary.poseBoneUnsupportedCount,
        vrmPoseExpressionCount = vrmPoseSummary.poseExpressionCount,
        vrmPoseExpressionAppliedCount = vrmPoseSummary.poseExpressionAppliedCount,
        vrmPoseExpressionUnsupportedCount = vrmPoseSummary.poseExpressionUnsupportedCount,
        vrmRuntimeStatuses = vrmPoseSummary.runtimeStatuses.toList().sorted(),
        vrmRendererStatus = vrmPoseSummary.rendererStatus,
        vrmRendererBackend = vrmPoseSummary.rendererBackend,
        vrmModelLoadedCount = vrmPoseSummary.modelLoadedCount,
        vrmRenderedSourceCount = vrmPoseSummary.renderedSourceCount,
        vrmRenderMissingCount = vrmPoseSummary.renderMissingCount,
        vrmRenderFailureCount = vrmPoseSummary.renderFailureCount,
        vrmRenderAttemptCount = vrmPoseSummary.renderAttemptCount,
        vrmRenderSuccessCount = vrmPoseSummary.renderSuccessCount,
        vrmRenderFailureAttemptCount = vrmPoseSummary.renderFailureAttemptCount,
        vrmRenderCoalescedRequestCount = vrmPoseSummary.renderCoalescedRequestCount,
        vrmLastRenderDurationMs = vrmPoseSummary.lastRenderDurationMs,
        vrmMaxRenderDurationMs = vrmPoseSummary.maxRenderDurationMs,
        vrmLastRenderFailureCode = vrmPoseSummary.lastRenderFailureCode,
        message = summary
    )
}

data class NativeRuntimeBitrateAdaptation(
    val status: String = "unknown",
    val initialTargetKbps: Int = 0,
    val requestedTargetKbps: Int = 0,
    val appliedTargetKbps: Int = 0,
    val minimumAppliedKbps: Int = 0,
    val updateCount: Long = 0,
    val failureCount: Long = 0,
    val lastUpdatedAt: Long = 0,
    val controlOwner: String = "none",
    val controllerState: String = "idle",
    val baselineTargetKbps: Int = 0,
    val effectiveTargetKbps: Int = 0,
    val floorTargetKbps: Int = 0,
    val pendingTargetKbps: Int = 0,
    val automaticReductionCount: Long = 0,
    val automaticRestorationCount: Long = 0,
    val pressureSampleCount: Int = 0,
    val healthySampleCount: Int = 0,
    val cooldownRemainingMs: Long = 0,
    val recoveryEligibleInMs: Long = 0,
    val publishGeneration: Int = 0,
    val cumulativeReconnectCount: Int = 0,
    val lastDecisionAt: Long = 0,
    val lastDecisionReason: String = ""
) {
    fun asWritableMap(): WritableMap = Arguments.createMap().apply {
        putString("status", status)
        putInt("initialTargetKbps", initialTargetKbps)
        putInt("requestedTargetKbps", requestedTargetKbps)
        putInt("appliedTargetKbps", appliedTargetKbps)
        putInt("minimumAppliedKbps", minimumAppliedKbps)
        putDouble("updateCount", updateCount.toDouble())
        putDouble("failureCount", failureCount.toDouble())
        putDouble("lastUpdatedAt", lastUpdatedAt.toDouble())
        putString("controlOwner", controlOwner)
        putString("controllerState", controllerState)
        putInt("baselineTargetKbps", baselineTargetKbps)
        putInt("effectiveTargetKbps", effectiveTargetKbps)
        putInt("floorTargetKbps", floorTargetKbps)
        putInt("pendingTargetKbps", pendingTargetKbps)
        putDouble("automaticReductionCount", automaticReductionCount.toDouble())
        putDouble("automaticRestorationCount", automaticRestorationCount.toDouble())
        putInt("pressureSampleCount", pressureSampleCount)
        putInt("healthySampleCount", healthySampleCount)
        putDouble("cooldownRemainingMs", cooldownRemainingMs.toDouble())
        putDouble("recoveryEligibleInMs", recoveryEligibleInMs.toDouble())
        putInt("publishGeneration", publishGeneration)
        putInt("cumulativeReconnectCount", cumulativeReconnectCount)
        putDouble("lastDecisionAt", lastDecisionAt.toDouble())
        putString("lastDecisionReason", lastDecisionReason)
    }
}

data class NativeRuntimePublisher(
    val state: String = "",
    val videoEncoderBackend: String = "",
    val audioEncoderBackend: String = "",
    val reconnectAttempts: Int = 0,
    val publishGeneration: Int = 0,
    val currentPublishVideoFrames: Long = 0,
    val currentPublishAudioFrames: Long = 0,
    val sentVideoFrames: Long = 0,
    val sentAudioFrames: Long = 0,
    val droppedVideoFrames: Long = 0,
    val droppedAudioFrames: Long = 0,
    val bytesWritten: Long = 0,
    val videoFrameIntervalSampleCount: Long = 0,
    val videoFrameIntervalAverageMs: Double = 0.0,
    val videoFrameIntervalMaxMs: Double = 0.0,
    val videoFrameIntervalJitterMs: Double = 0.0,
    val cacheSize: Int = 0,
    val itemsInCache: Int = 0,
    val congested: Boolean = false,
    val bitrateAdaptation: NativeRuntimeBitrateAdaptation = NativeRuntimeBitrateAdaptation(),
    val lastError: String = ""
) {
    fun asWritableMap(): WritableMap = Arguments.createMap().apply {
        putString("state", state)
        putString("videoEncoderBackend", videoEncoderBackend)
        putString("audioEncoderBackend", audioEncoderBackend)
        putInt("reconnectAttempts", reconnectAttempts)
        putInt("publishGeneration", publishGeneration)
        putDouble("currentPublishVideoFrames", currentPublishVideoFrames.toDouble())
        putDouble("currentPublishAudioFrames", currentPublishAudioFrames.toDouble())
        putDouble("sentVideoFrames", sentVideoFrames.toDouble())
        putDouble("sentAudioFrames", sentAudioFrames.toDouble())
        putDouble("droppedVideoFrames", droppedVideoFrames.toDouble())
        putDouble("droppedAudioFrames", droppedAudioFrames.toDouble())
        putDouble("bytesWritten", bytesWritten.toDouble())
        putDouble("videoFrameIntervalSampleCount", videoFrameIntervalSampleCount.toDouble())
        putDouble("videoFrameIntervalAverageMs", videoFrameIntervalAverageMs)
        putDouble("videoFrameIntervalMaxMs", videoFrameIntervalMaxMs)
        putDouble("videoFrameIntervalJitterMs", videoFrameIntervalJitterMs)
        putInt("cacheSize", cacheSize)
        putInt("itemsInCache", itemsInCache)
        putBoolean("congested", congested)
        putMap("bitrateAdaptation", bitrateAdaptation.asWritableMap())
        putString("lastError", lastError)
    }
}

data class NativeRuntimeEncoderProbe(
    val status: String = "unknown",
    val checkedAt: Long = 0,
    val activeEncoderInstancesVerified: Boolean = false,
    val videoEncodedOutputCount: Long = 0,
    val audioEncodedOutputCount: Long = 0,
    val videoBackend: String = "none",
    val audioBackend: String = "none",
    val videoCodecName: String = "",
    val audioCodecName: String = "",
    val videoMime: String = "",
    val audioMime: String = "",
    val videoConfigured: Boolean = false,
    val audioConfigured: Boolean = false,
    val videoColorFormat: String = "",
    val videoBitrateMode: String = "",
    val videoWidth: Int = 0,
    val videoHeight: Int = 0,
    val videoFps: Int = 0,
    val audioSampleRate: Int = 0,
    val audioChannelCount: Int = 0,
    val message: String = "",
    val videoMeasuredFps: Double = 0.0,
    val videoMeasuredFrameIntervalSampleCount: Int = 0
) {
    fun asWritableMap(): WritableMap = Arguments.createMap().apply {
        putString("status", status)
        putDouble("checkedAt", checkedAt.toDouble())
        putBoolean("activeEncoderInstancesVerified", activeEncoderInstancesVerified)
        putDouble("videoEncodedOutputCount", videoEncodedOutputCount.toDouble())
        putDouble("audioEncodedOutputCount", audioEncodedOutputCount.toDouble())
        putString("videoBackend", videoBackend)
        putString("audioBackend", audioBackend)
        putString("videoCodecName", videoCodecName)
        putString("audioCodecName", audioCodecName)
        putString("videoMime", videoMime)
        putString("audioMime", audioMime)
        putBoolean("videoConfigured", videoConfigured)
        putBoolean("audioConfigured", audioConfigured)
        putString("videoColorFormat", videoColorFormat)
        putString("videoBitrateMode", videoBitrateMode)
        putInt("videoWidth", videoWidth)
        putInt("videoHeight", videoHeight)
        putInt("videoFps", videoFps)
        putDouble("videoMeasuredFps", videoMeasuredFps)
        putInt("videoMeasuredFrameIntervalSampleCount", videoMeasuredFrameIntervalSampleCount)
        putInt("audioSampleRate", audioSampleRate)
        putInt("audioChannelCount", audioChannelCount)
        putString("message", message)
    }
}

internal fun AndroidEncoderCompatibilityResult.asWritableMap(): WritableMap =
    probe.asWritableMap().apply {
        putInt("schemaVersion", 1)
        putString("evidenceKind", "compatibility-preflight")
        if (AndroidMediaCodecProbe.isPassing(this@asWritableMap)) {
            putMap("appliedEncoderSettings", Arguments.createMap().apply {
                putInt("keyframeIntervalSec", encoderSettings.keyframeIntervalSec)
                putString("videoProfile", encoderSettings.videoProfile.wire)
                putString("bitrateMode", encoderSettings.bitrateMode.wire)
                putInt("audioSampleRateHz", encoderSettings.audioSampleRateHz)
                putInt("audioChannels", encoderSettings.audioChannels)
            })
        }
        putString("failureKind", failureKind)
        putInt("videoBitrateKbps", videoBitrateKbps)
        putInt("audioBitrateKbps", audioBitrateKbps)
        putBoolean("hardwareVideoEncoderRequired", false)
        putBoolean("hardwareVideoEncoderVerified", videoHardwareAccelerated == true)
        putString("failedStage", failureStage)
        putInt("nativeStatusCode", if (status == "pass") 0 else -1)
        videoHardwareAccelerated?.let { putBoolean("videoHardwareAccelerated", it) }
            ?: putNull("videoHardwareAccelerated")
        videoSoftwareOnly?.let { putBoolean("videoSoftwareOnly", it) }
            ?: putNull("videoSoftwareOnly")
        putArray("videoProfileLevels", videoProfileLevels.toWritableArray())
    }

data class NativeRuntimeAudioProcessing(
    val micEffectsSettingsReported: Boolean = false,
    val micEffectsEnabled: Boolean = false,
    val micEffectsPresetId: String = "clean",
    val micEffectsInputGainDb: Float = 0f,
    val micEffectsNoiseGateDb: Float = -60f,
    val micEffectsCompression: Float = 0.15f,
    val micEffectsCompressorAdvancedEnabled: Boolean = false,
    val micEffectsCompressorThresholdDb: Float = -12f,
    val micEffectsCompressorRatio: Float = 4f,
    val micEffectsCompressorKneeDb: Float = 6f,
    val micEffectsCompressorAttackMs: Float = 8f,
    val micEffectsCompressorReleaseMs: Float = 120f,
    val micEffectsCompressorMakeupGainDb: Float = 0f,
    val micEffectsEqLowDb: Float = 0f,
    val micEffectsEqMidDb: Float = 0f,
    val micEffectsEqHighDb: Float = 0f,
    val micEffectsVoicePitchSemitones: Float = 0f,
    val micEffectsReverbMix: Float = 0f,
    val micEffectsDuckingEnabled: Boolean = false,
    val micEffectsDuckingThresholdDb: Float = -32f,
    val micEffectsDuckingAttenuationDb: Float = 12f,
    val micEffectsDuckingAttackMs: Float = 20f,
    val micEffectsDuckingHoldMs: Float = 180f,
    val micEffectsDuckingReleaseMs: Float = 350f,
    val micEffectsDuckingSupported: Boolean = false,
    val micEffectsDuckingActive: Boolean = false,
    val micEffectsDuckedFrames: Long = 0L,
    val micEffectsDuckingCurrentGain: Float = 1f,
    val micEffectsMaximumDuckingReductionDb: Float = 0f,
    val micEffectsDuckingBackend: String = "unavailable-rootencoder",
    val micEffectsProcessedFrames: Long = 0,
    val micEffectsProcessedSamples: Long = 0,
    val micEffectsGatedSamples: Long = 0,
    val micEffectsCompressedSamples: Long = 0,
    val micEffectsMaximumCompressorGainReductionDb: Float = 0f,
    val micEffectsLimitedSamples: Long = 0,
    val micEffectsAlgorithmicLatencyFrames: Int = 0,
    val micEffectsAlgorithmicLatencyMs: Int = 0,
    val micEffectsAlignmentWarmupFrames: Int = 0,
    val micEffectsAppAudioAligned: Boolean = false,
    val micEffectsTimestampAdjusted: Boolean = false,
    val micRmsLevel: Float = 0f,
    val micPeakLevel: Float = 0f,
    val micSampleCount: Long = 0L,
    val micClippedSampleCount: Long = 0L,
    val micLevelUpdatedAt: Long = 0L,
    val appAudioRmsLevel: Float = 0f,
    val appAudioPeakLevel: Float = 0f,
    val appAudioSampleCount: Long = 0L,
    val appAudioClippedSampleCount: Long = 0L,
    val appAudioLevelUpdatedAt: Long = 0L,
    val mixedAudioRmsLevel: Float = 0f,
    val mixedAudioPeakLevel: Float = 0f,
    val mixedAudioSampleCount: Long = 0L,
    val mixedAudioClippedSampleCount: Long = 0L,
    val mixedAudioLevelUpdatedAt: Long = 0L,
    val micCaptureStatus: String = "unavailable",
    val micCaptureBackend: String = "none",
    val micCaptureSampleRate: Int = 0,
    val micCaptureLifecycleEventCount: Long = 0L,
    val micCaptureRouteChangeCount: Long = 0L,
    val micCaptureInterruptionCount: Long = 0L,
    val micCaptureRecoveryCount: Long = 0L,
    val micCaptureRecoveryFailureCount: Long = 0L,
    val micCaptureUnrecoveredEventCount: Long = 0L,
    val micCaptureFallbackFrames: Long = 0L,
    val micCaptureLastRecoveryReason: String = "",
    val micCaptureLastRecoveryAt: Long = 0L,
    val micCaptureSuspended: Boolean = false,
    val playbackCaptureStatus: String = "unavailable",
    val playbackCaptureBackend: String = "none",
    val playbackCaptureSampleRate: Int = 0,
    val playbackCapturedFrames: Long = 0L,
    val playbackDroppedFrames: Long = 0L,
    val playbackUnderrunFrames: Long = 0L,
    val playbackBufferedFrames: Int = 0,
    val playbackCaptureLifecycleEventCount: Long = 0L,
    val playbackCaptureRouteChangeCount: Long = 0L,
    val playbackCaptureInterruptionCount: Long = 0L,
    val playbackCaptureRecoveryCount: Long = 0L,
    val playbackCaptureRecoveryFailureCount: Long = 0L,
    val playbackCaptureUnrecoveredEventCount: Long = 0L,
    val playbackCaptureLastRecoveryReason: String = "",
    val playbackCaptureLastRecoveryAt: Long = 0L,
    val playbackCaptureSuspended: Boolean = false,
    val monitorEnabled: Boolean = false,
    val monitorRunning: Boolean = false,
    val monitorVolume: Float = 0f,
    val monitorHeadphonesOnly: Boolean = true,
    val monitorRoute: String = "unknown",
    val monitorOutputName: String = "Unknown",
    val monitorHeadphonesConnected: Boolean = false,
    val monitorWrittenFrames: Long = 0,
    val monitorDroppedFrames: Long = 0,
    val monitorWrittenBuffers: Long = 0,
    val monitorDroppedBuffers: Long = 0,
    val monitorEstimatedLatencyMs: Int = 0,
    val monitorLatencySource: String = "",
    val monitorLastError: String = "",
    val monitorLifecycleEventCount: Long = 0L,
    val monitorRouteChangeCount: Long = 0L,
    val monitorInterruptionCount: Long = 0L,
    val monitorRecoveryCount: Long = 0L,
    val monitorRecoveryFailureCount: Long = 0L,
    val monitorLastRecoveryReason: String = "",
    val monitorLastRecoveryAt: Long = 0L,
    val monitorSuspended: Boolean = false,
    val broadcastMicVolume: Float = 1f,
    val broadcastMicMuted: Boolean = false,
    val broadcastAppAudioVolume: Float = 0.85f,
    val broadcastAppAudioMuted: Boolean = false,
    val broadcastChatReadoutVolume: Float = 0.85f,
    val broadcastChatReadoutMuted: Boolean = false,
    val micEffectsVoicePitchEngineRequested: String = "legacy",
    val micEffectsVoicePitchEngineActive: String = "legacy",
    val micEffectsVoicePitchEngineFallbackReason: String = "",
    val micEffectsVoicePitchEngineFailureCount: Int = 0
) {
    fun asWritableMap(): WritableMap = Arguments.createMap().apply {
        putBoolean("micEffectsSettingsReported", micEffectsSettingsReported)
        putBoolean("micEffectsEnabled", micEffectsEnabled)
        putString("micEffectsPresetId", micEffectsPresetId)
        putDouble("micEffectsInputGainDb", micEffectsInputGainDb.toDouble())
        putDouble("micEffectsNoiseGateDb", micEffectsNoiseGateDb.toDouble())
        putDouble("micEffectsCompression", micEffectsCompression.toDouble())
        putBoolean("micEffectsCompressorAdvancedEnabled", micEffectsCompressorAdvancedEnabled)
        putDouble("micEffectsCompressorThresholdDb", micEffectsCompressorThresholdDb.toDouble())
        putDouble("micEffectsCompressorRatio", micEffectsCompressorRatio.toDouble())
        putDouble("micEffectsCompressorKneeDb", micEffectsCompressorKneeDb.toDouble())
        putDouble("micEffectsCompressorAttackMs", micEffectsCompressorAttackMs.toDouble())
        putDouble("micEffectsCompressorReleaseMs", micEffectsCompressorReleaseMs.toDouble())
        putDouble("micEffectsCompressorMakeupGainDb", micEffectsCompressorMakeupGainDb.toDouble())
        putDouble("micEffectsEqLowDb", micEffectsEqLowDb.toDouble())
        putDouble("micEffectsEqMidDb", micEffectsEqMidDb.toDouble())
        putDouble("micEffectsEqHighDb", micEffectsEqHighDb.toDouble())
        putDouble("micEffectsVoicePitchSemitones", micEffectsVoicePitchSemitones.toDouble())
        putDouble("micEffectsReverbMix", micEffectsReverbMix.toDouble())
        putBoolean("micEffectsDuckingEnabled", micEffectsDuckingEnabled)
        putDouble("micEffectsDuckingThresholdDb", micEffectsDuckingThresholdDb.toDouble())
        putDouble("micEffectsDuckingAttenuationDb", micEffectsDuckingAttenuationDb.toDouble())
        putDouble("micEffectsDuckingAttackMs", micEffectsDuckingAttackMs.toDouble())
        putDouble("micEffectsDuckingHoldMs", micEffectsDuckingHoldMs.toDouble())
        putDouble("micEffectsDuckingReleaseMs", micEffectsDuckingReleaseMs.toDouble())
        putBoolean("micEffectsDuckingSupported", micEffectsDuckingSupported)
        putBoolean("micEffectsDuckingActive", micEffectsDuckingActive)
        putDouble("micEffectsDuckedFrames", micEffectsDuckedFrames.toDouble())
        putDouble("micEffectsDuckingCurrentGain", micEffectsDuckingCurrentGain.toDouble())
        putDouble(
            "micEffectsMaximumDuckingReductionDb",
            micEffectsMaximumDuckingReductionDb.toDouble()
        )
        putString("micEffectsDuckingBackend", micEffectsDuckingBackend)
        putDouble("micEffectsProcessedFrames", micEffectsProcessedFrames.toDouble())
        putDouble("micEffectsProcessedSamples", micEffectsProcessedSamples.toDouble())
        putDouble("micEffectsGatedSamples", micEffectsGatedSamples.toDouble())
        putDouble("micEffectsCompressedSamples", micEffectsCompressedSamples.toDouble())
        putDouble(
            "micEffectsMaximumCompressorGainReductionDb",
            micEffectsMaximumCompressorGainReductionDb.toDouble()
        )
        putDouble("micEffectsLimitedSamples", micEffectsLimitedSamples.toDouble())
        putInt("micEffectsAlgorithmicLatencyFrames", micEffectsAlgorithmicLatencyFrames)
        putInt("micEffectsAlgorithmicLatencyMs", micEffectsAlgorithmicLatencyMs)
        putInt("micEffectsAlignmentWarmupFrames", micEffectsAlignmentWarmupFrames)
        putBoolean("micEffectsAppAudioAligned", micEffectsAppAudioAligned)
        putBoolean("micEffectsTimestampAdjusted", micEffectsTimestampAdjusted)
        putDouble("micRmsLevel", micRmsLevel.toDouble())
        putDouble("micPeakLevel", micPeakLevel.toDouble())
        putDouble("micSampleCount", micSampleCount.toDouble())
        putDouble("micClippedSampleCount", micClippedSampleCount.toDouble())
        putDouble("micLevelUpdatedAt", micLevelUpdatedAt.toDouble())
        putDouble("appAudioRmsLevel", appAudioRmsLevel.toDouble())
        putDouble("appAudioPeakLevel", appAudioPeakLevel.toDouble())
        putDouble("appAudioSampleCount", appAudioSampleCount.toDouble())
        putDouble("appAudioClippedSampleCount", appAudioClippedSampleCount.toDouble())
        putDouble("appAudioLevelUpdatedAt", appAudioLevelUpdatedAt.toDouble())
        putDouble("mixedAudioRmsLevel", mixedAudioRmsLevel.toDouble())
        putDouble("mixedAudioPeakLevel", mixedAudioPeakLevel.toDouble())
        putDouble("mixedAudioSampleCount", mixedAudioSampleCount.toDouble())
        putDouble("mixedAudioClippedSampleCount", mixedAudioClippedSampleCount.toDouble())
        putDouble("mixedAudioLevelUpdatedAt", mixedAudioLevelUpdatedAt.toDouble())
        putString("micCaptureStatus", micCaptureStatus)
        putString("micCaptureBackend", micCaptureBackend)
        putInt("micCaptureSampleRate", micCaptureSampleRate)
        putDouble("micCaptureLifecycleEventCount", micCaptureLifecycleEventCount.toDouble())
        putDouble("micCaptureRouteChangeCount", micCaptureRouteChangeCount.toDouble())
        putDouble("micCaptureInterruptionCount", micCaptureInterruptionCount.toDouble())
        putDouble("micCaptureRecoveryCount", micCaptureRecoveryCount.toDouble())
        putDouble("micCaptureRecoveryFailureCount", micCaptureRecoveryFailureCount.toDouble())
        putDouble("micCaptureUnrecoveredEventCount", micCaptureUnrecoveredEventCount.toDouble())
        putDouble("micCaptureFallbackFrames", micCaptureFallbackFrames.toDouble())
        putString("micCaptureLastRecoveryReason", micCaptureLastRecoveryReason)
        putDouble("micCaptureLastRecoveryAt", micCaptureLastRecoveryAt.toDouble())
        putBoolean("micCaptureSuspended", micCaptureSuspended)
        putString("playbackCaptureStatus", playbackCaptureStatus)
        putString("playbackCaptureBackend", playbackCaptureBackend)
        putInt("playbackCaptureSampleRate", playbackCaptureSampleRate)
        putDouble("playbackCapturedFrames", playbackCapturedFrames.toDouble())
        putDouble("playbackDroppedFrames", playbackDroppedFrames.toDouble())
        putDouble("playbackUnderrunFrames", playbackUnderrunFrames.toDouble())
        putInt("playbackBufferedFrames", playbackBufferedFrames)
        putDouble("playbackCaptureLifecycleEventCount", playbackCaptureLifecycleEventCount.toDouble())
        putDouble("playbackCaptureRouteChangeCount", playbackCaptureRouteChangeCount.toDouble())
        putDouble("playbackCaptureInterruptionCount", playbackCaptureInterruptionCount.toDouble())
        putDouble("playbackCaptureRecoveryCount", playbackCaptureRecoveryCount.toDouble())
        putDouble("playbackCaptureRecoveryFailureCount", playbackCaptureRecoveryFailureCount.toDouble())
        putDouble("playbackCaptureUnrecoveredEventCount", playbackCaptureUnrecoveredEventCount.toDouble())
        putString("playbackCaptureLastRecoveryReason", playbackCaptureLastRecoveryReason)
        putDouble("playbackCaptureLastRecoveryAt", playbackCaptureLastRecoveryAt.toDouble())
        putBoolean("playbackCaptureSuspended", playbackCaptureSuspended)
        putBoolean("monitorEnabled", monitorEnabled)
        putBoolean("monitorRunning", monitorRunning)
        putDouble("monitorVolume", monitorVolume.toDouble())
        putBoolean("monitorHeadphonesOnly", monitorHeadphonesOnly)
        putString("monitorRoute", monitorRoute)
        putString("monitorOutputName", monitorOutputName)
        putBoolean("monitorHeadphonesConnected", monitorHeadphonesConnected)
        putDouble("monitorWrittenFrames", monitorWrittenFrames.toDouble())
        putDouble("monitorDroppedFrames", monitorDroppedFrames.toDouble())
        putDouble("monitorWrittenBuffers", monitorWrittenBuffers.toDouble())
        putDouble("monitorDroppedBuffers", monitorDroppedBuffers.toDouble())
        putInt("monitorEstimatedLatencyMs", monitorEstimatedLatencyMs)
        putString("monitorLatencySource", monitorLatencySource)
        putString("monitorLastError", monitorLastError)
        putDouble("monitorLifecycleEventCount", monitorLifecycleEventCount.toDouble())
        putDouble("monitorRouteChangeCount", monitorRouteChangeCount.toDouble())
        putDouble("monitorInterruptionCount", monitorInterruptionCount.toDouble())
        putDouble("monitorRecoveryCount", monitorRecoveryCount.toDouble())
        putDouble("monitorRecoveryFailureCount", monitorRecoveryFailureCount.toDouble())
        putString("monitorLastRecoveryReason", monitorLastRecoveryReason)
        putDouble("monitorLastRecoveryAt", monitorLastRecoveryAt.toDouble())
        putBoolean("monitorSuspended", monitorSuspended)
        putDouble("broadcastMicVolume", broadcastMicVolume.toDouble())
        putBoolean("broadcastMicMuted", broadcastMicMuted)
        putDouble("broadcastAppAudioVolume", broadcastAppAudioVolume.toDouble())
        putBoolean("broadcastAppAudioMuted", broadcastAppAudioMuted)
        putDouble("broadcastChatReadoutVolume", broadcastChatReadoutVolume.toDouble())
        putBoolean("broadcastChatReadoutMuted", broadcastChatReadoutMuted)
        putString("micEffectsVoicePitchEngineRequested", micEffectsVoicePitchEngineRequested)
        putString("micEffectsVoicePitchEngineActive", micEffectsVoicePitchEngineActive)
        putString("micEffectsVoicePitchEngineFallbackReason", micEffectsVoicePitchEngineFallbackReason)
        putInt("micEffectsVoicePitchEngineFailureCount", micEffectsVoicePitchEngineFailureCount)
    }
}

data class NativeRuntimeContinuity(
    val status: String = "unknown",
    val videoStalled: Boolean = false,
    val audioStalled: Boolean = false,
    val videoLastAdvancedAt: Long = 0L,
    val audioLastAdvancedAt: Long = 0L,
    val videoStallDurationMs: Long = 0L,
    val audioStallDurationMs: Long = 0L,
    val videoStallCount: Long = 0L,
    val audioStallCount: Long = 0L,
    val maxVideoStallDurationMs: Long = 0L,
    val maxAudioStallDurationMs: Long = 0L,
    val stallThresholdMs: Long = 5_000L
) {
    fun asWritableMap(): WritableMap = Arguments.createMap().apply {
        putString("status", status)
        putBoolean("videoStalled", videoStalled)
        putBoolean("audioStalled", audioStalled)
        putDouble("videoLastAdvancedAt", videoLastAdvancedAt.toDouble())
        putDouble("audioLastAdvancedAt", audioLastAdvancedAt.toDouble())
        putDouble("videoStallDurationMs", videoStallDurationMs.toDouble())
        putDouble("audioStallDurationMs", audioStallDurationMs.toDouble())
        putDouble("videoStallCount", videoStallCount.toDouble())
        putDouble("audioStallCount", audioStallCount.toDouble())
        putDouble("maxVideoStallDurationMs", maxVideoStallDurationMs.toDouble())
        putDouble("maxAudioStallDurationMs", maxAudioStallDurationMs.toDouble())
        putDouble("stallThresholdMs", stallThresholdMs.toDouble())
    }
}

data class NativeRuntimeAvSync(
    val status: String = "unknown",
    val latestVideoTimestampMs: Long = 0L,
    val latestAudioTimestampMs: Long = 0L,
    val skewMs: Long = 0L,
    val maxAbsSkewMs: Long = 0L,
    val sampleCount: Long = 0L,
    val outOfSyncSampleCount: Long = 0L,
    val outOfSyncIncidentCount: Long = 0L,
    val criticalIncidentCount: Long = 0L,
    val consecutiveOutOfSyncSamples: Long = 0L,
    val maxConsecutiveOutOfSyncSamples: Long = 0L,
    val warningThresholdMs: Long = 150L,
    val criticalThresholdMs: Long = 500L,
    val critical: Boolean = false
) {
    fun asWritableMap(): WritableMap = Arguments.createMap().apply {
        putString("status", status)
        putDouble("latestVideoTimestampMs", latestVideoTimestampMs.toDouble())
        putDouble("latestAudioTimestampMs", latestAudioTimestampMs.toDouble())
        putDouble("skewMs", skewMs.toDouble())
        putDouble("maxAbsSkewMs", maxAbsSkewMs.toDouble())
        putDouble("sampleCount", sampleCount.toDouble())
        putDouble("outOfSyncSampleCount", outOfSyncSampleCount.toDouble())
        putDouble("outOfSyncIncidentCount", outOfSyncIncidentCount.toDouble())
        putDouble("criticalIncidentCount", criticalIncidentCount.toDouble())
        putDouble("consecutiveOutOfSyncSamples", consecutiveOutOfSyncSamples.toDouble())
        putDouble("maxConsecutiveOutOfSyncSamples", maxConsecutiveOutOfSyncSamples.toDouble())
        putDouble("warningThresholdMs", warningThresholdMs.toDouble())
        putDouble("criticalThresholdMs", criticalThresholdMs.toDouble())
        putBoolean("critical", critical)
    }
}

data class NativeRuntimeTelemetry(
    val platform: String = "android",
    val runtimeStatus: String,
    val updatedAt: Long = System.currentTimeMillis(),
    val stale: Boolean = false,
    val elapsedSeconds: Int = 0,
    val videoFrames: Long = 0,
    val encodedBytes: Long = 0,
    val droppedFrames: Long = 0,
    val publisher: NativeRuntimePublisher = NativeRuntimePublisher(),
    val encoderProbe: NativeRuntimeEncoderProbe? = null,
    val lastActiveEncoderProbe: NativeRuntimeEncoderProbe? = null,
    val device: NativeRuntimeDevice? = null,
    val composition: NativeRuntimeComposition = NativeRuntimeComposition(),
    val audioProcessing: NativeRuntimeAudioProcessing? = null,
    val continuity: NativeRuntimeContinuity? = null,
    val avSync: NativeRuntimeAvSync? = null,
    val message: String = ""
) {
    fun asWritableMap(): WritableMap = Arguments.createMap().apply {
        putString("platform", platform)
        putString("runtimeStatus", runtimeStatus)
        putDouble("updatedAt", updatedAt.toDouble())
        putBoolean("stale", stale)
        putInt("elapsedSeconds", elapsedSeconds)
        putDouble("videoFrames", videoFrames.toDouble())
        putDouble("encodedBytes", encodedBytes.toDouble())
        putDouble("droppedFrames", droppedFrames.toDouble())
        putMap("publisher", publisher.asWritableMap())
        encoderProbe?.let { putMap("encoderProbe", it.asWritableMap()) }
        lastActiveEncoderProbe?.let { putMap("lastActiveEncoderProbe", it.asWritableMap()) }
        device?.let { putMap("device", it.asWritableMap()) }
        putMap("composition", composition.asWritableMap())
        audioProcessing?.let { putMap("audioProcessing", it.asWritableMap()) }
        continuity?.let { putMap("continuity", it.asWritableMap()) }
        avSync?.let { putMap("avSync", it.asWritableMap()) }
        putString("message", message)
    }
}

enum class LiveCasterStatus(val jsValue: String) {
    Idle("idle"),
    Preparing("preparing"),
    Live("live"),
    Reconnecting("reconnecting"),
    Stopping("stopping"),
    Failed("failed")
}

internal fun shouldCancelPreparation(
    requestedPreparationId: String,
    currentPreparationId: String?,
    status: LiveCasterStatus,
    streamStartCommitted: Boolean
): Boolean =
    requestedPreparationId == currentPreparationId &&
        !streamStartCommitted &&
        status != LiveCasterStatus.Live &&
        status != LiveCasterStatus.Reconnecting &&
        status != LiveCasterStatus.Stopping

data class LiveCasterProfile(
    val endpoint: String,
    val streamKey: String,
    val androidPublisherMode: String,
    val width: Int,
    val height: Int,
    val fps: Int,
    val videoBitrate: Int,
    val audioBitrate: Int,
    val micEffects: MicEffectsProfile,
    val broadcastMixer: BroadcastMixerProfile,
    val encoderSettings: AndroidEncoderSettings = AndroidEncoderSettings.DEFAULT
)

internal data class AndroidQualityUpdateResult(
    val target: AndroidLiveQualityUpdateTarget,
    val requiresNativeDispatch: Boolean
) {
    val profile: LiveCasterProfile
        get() = target.profile
}

internal object AndroidLiveQualityUpdatePolicy {
    fun apply(
        currentProfile: LiveCasterProfile,
        nextProfile: LiveCasterProfile,
        liveUpdate: Boolean
    ): LiveCasterProfile {
        if (liveUpdate) {
            val restartRequiredFields = buildList {
                if (nextProfile.width != currentProfile.width) add("width")
                if (nextProfile.height != currentProfile.height) add("height")
                if (nextProfile.fps != currentProfile.fps) add("FPS")
                if (nextProfile.audioBitrate != currentProfile.audioBitrate) add("audio bitrate")
                val current = currentProfile.encoderSettings
                val next = nextProfile.encoderSettings
                if (next.keyframeIntervalSec != current.keyframeIntervalSec) add("keyframe interval")
                if (next.videoProfile != current.videoProfile) add("video profile")
                if (next.bitrateMode != current.bitrateMode) add("bitrate mode")
                if (next.audioSampleRateHz != current.audioSampleRateHz) add("audio sample rate")
                if (next.audioChannels != current.audioChannels) add("audio channels")
            }
            require(restartRequiredFields.isEmpty()) {
                "Live quality update cannot change ${restartRequiredFields.joinToString()}. " +
                    "Stop and restart the stream to apply those changes."
            }
        }

        return currentProfile.copy(
            width = nextProfile.width,
            height = nextProfile.height,
            fps = nextProfile.fps,
            videoBitrate = nextProfile.videoBitrate,
            audioBitrate = nextProfile.audioBitrate,
            micEffects = nextProfile.micEffects,
            broadcastMixer = nextProfile.broadcastMixer,
            encoderSettings = nextProfile.encoderSettings
        )
    }
}

data class LiveCasterCaptureConsent(
    val resultCode: Int,
    val data: Intent
)

data class MicEffectsProfile(
    val enabled: Boolean = false,
    val presetId: String = "clean",
    val inputGainDb: Float = 0f,
    val noiseGateDb: Float = -60f,
    val compression: Float = 0.15f,
    val compressorAdvancedEnabled: Boolean = false,
    val compressorThresholdDb: Float = -12f,
    val compressorRatio: Float = 4f,
    val compressorKneeDb: Float = 6f,
    val compressorAttackMs: Float = 8f,
    val compressorReleaseMs: Float = 120f,
    val compressorMakeupGainDb: Float = 0f,
    val eqLowDb: Float = 0f,
    val eqMidDb: Float = 0f,
    val eqHighDb: Float = 0f,
    val voicePitchSemitones: Float = 0f,
    val reverbMix: Float = 0f,
    val duckingEnabled: Boolean = false,
    val duckingThresholdDb: Float = -32f,
    val duckingAttenuationDb: Float = 12f,
    val duckingAttackMs: Float = 20f,
    val duckingHoldMs: Float = 180f,
    val duckingReleaseMs: Float = 350f,
    val monitorEnabled: Boolean = false,
    val monitorVolume: Float = 0.45f,
    val monitorHeadphonesOnly: Boolean = true,
    val voicePitchEngine: String = "legacy"
)

data class BroadcastMixerChannelProfile(
    val volume: Float = 1f,
    val muted: Boolean = false
) {
    fun effectiveVolume(): Float = if (muted) 0f else volume.coerceIn(0f, 1f)
}

data class BroadcastMixerProfile(
    val mic: BroadcastMixerChannelProfile = BroadcastMixerChannelProfile(),
    val appAudio: BroadcastMixerChannelProfile = BroadcastMixerChannelProfile(volume = 0.85f),
    val chatReadout: BroadcastMixerChannelProfile = BroadcastMixerChannelProfile(volume = 0.85f)
)

object LiveCasterSession {
    internal val soundboard = SoundboardSession(48000)
    private data class EndpointParts(val endpoint: String, val streamKey: String)

    private val streamKeyPlaceholder = Regex("\\{stream_key\\}", RegexOption.IGNORE_CASE)
    private val bearerTokenPattern = Regex("\\b(Bearer|OAuth)\\s+[A-Za-z0-9._~+/=-]{12,}", RegexOption.IGNORE_CASE)
    private val authorizationHeaderPattern = Regex("\\b(Authorization\\s*:\\s*)(Bearer|OAuth)\\s+[^\\s,;]+", RegexOption.IGNORE_CASE)
    private val listeners = AndroidSessionListenerRegistry<(WritableMap) -> Unit>()

    var status: LiveCasterStatus = LiveCasterStatus.Idle
        private set
    var health: LiveCasterHealth = LiveCasterHealth()
        private set
    var profile: LiveCasterProfile? = null
        private set
    var renderGraphJson: String = "[]"
        private set
    private var pendingTransitionJson: String = ""
    var nativeRuntime: NativeRuntimeTelemetry? = null
        private set
    var captureResultCode: Int? = null
        private set
    var captureData: Intent? = null
        private set
    private var startedAtMillis: Long? = null
    private var snapshotSequence = 0L
    private var preparationGeneration = 0L
    private val liveSceneUpdateCommitGuard = AndroidLiveSceneUpdateCommitGuard()
    private val liveQualityUpdateCommitGuard = AndroidLiveQualityUpdateCommitGuard()
    private var currentPreparationId: String? = null
    @Volatile
    private var streamStartCommitted = false

    fun addListener(listener: (WritableMap) -> Unit) {
        listeners.add(
            listener = listener,
            snapshotFactory = ::snapshot,
            notify = { registeredListener, initialSnapshot ->
                registeredListener(initialSnapshot)
            }
        )
    }

    fun removeListener(listener: (WritableMap) -> Unit) {
        listeners.remove(listener)
    }

    fun prepare(
        renderGraphJson: String,
        profileJson: String,
        preparationId: String,
        isCancelled: () -> Boolean
    ) {
        require(preparationId.matches(Regex("[A-Za-z0-9_-]{8,128}"))) {
            "Native preparation ID is invalid"
        }
        val expectedPreparationGeneration = synchronized(this) { preparationGeneration }
        throwIfPreparationInvalidated(expectedPreparationGeneration, isCancelled)
        val parsedProfile = parseProfile(profileJson)
        throwIfPreparationInvalidated(expectedPreparationGeneration, isCancelled)
        AndroidMediaCodecProbe.requireRecentPassing(parsedProfile)
        throwIfPreparationInvalidated(expectedPreparationGeneration, isCancelled)

        synchronized(this) {
            if (preparationGeneration != expectedPreparationGeneration) {
                throw AndroidPreparationCancelledException()
            }
            check(!streamStartCommitted) {
                "The current stream start has already been committed. Stop it before preparing another stream"
            }
            throwIfPreparationCancelled(isCancelled)
            advancePreparationGenerationLocked()
            currentPreparationId = preparationId
            this.renderGraphJson = renderGraphJson
            LayeredRigBroadcastRetention.resetTo(renderGraphJson)
            pendingTransitionJson = ""
            profile = parsedProfile
            soundboard.onPrepare(profileJson)
            captureResultCode = null
            captureData = null
            startedAtMillis = null
            nativeRuntime = null
            setStatus(LiveCasterStatus.Preparing, "Waiting for screen capture permission")
        }
    }

    @Synchronized
    fun cancelPreparation(preparationId: String): Boolean {
        if (!shouldCancelPreparation(preparationId, currentPreparationId, status, streamStartCommitted)) {
            return false
        }
        advancePreparationGenerationLocked()
        currentPreparationId = null
        renderGraphJson = "[]"
        pendingTransitionJson = ""
        profile = null
        captureResultCode = null
        captureData = null
        startedAtMillis = null
        nativeRuntime = null
        LayeredRigBroadcastRetention.clear()
        status = LiveCasterStatus.Idle
        health = LiveCasterHealth(message = "Ready")
        emit()
        return true
    }

    private fun throwIfPreparationCancelled(isCancelled: () -> Boolean) {
        if (isCancelled()) {
            throw AndroidPreparationCancelledException()
        }
    }

    private fun throwIfPreparationInvalidated(expectedGeneration: Long, isCancelled: () -> Boolean) {
        throwIfPreparationCancelled(isCancelled)
        synchronized(this) {
            if (preparationGeneration != expectedGeneration) {
                throw AndroidPreparationCancelledException()
            }
        }
    }

    private fun advancePreparationGenerationLocked() {
        preparationGeneration = if (preparationGeneration == Long.MAX_VALUE) 1L else preparationGeneration + 1L
    }

    @Synchronized
    internal fun updateScene(renderGraphJson: String, transitionJson: String): AndroidSceneUpdateResult {
        if (transitionJson.isNotEmpty()) {
            parseAndroidSceneTransition(transitionJson)
        }
        val liveUpdate = status == LiveCasterStatus.Live || status == LiveCasterStatus.Reconnecting
        val target = liveSceneUpdateCommitGuard.begin(
            renderGraphJson = renderGraphJson,
            transitionJson = transitionJson,
            preparationGeneration = preparationGeneration
        )
        LayeredRigBroadcastRetention.add(renderGraphJson, transitionJson)
        if (!liveUpdate) {
            this.renderGraphJson = renderGraphJson
            if (transitionJson.isNotEmpty()) {
                pendingTransitionJson = transitionJson
            }
        }
        return AndroidSceneUpdateResult(
            target = target,
            requiresNativeDispatch = liveUpdate
        )
    }

    @Synchronized
    internal fun consumeSceneUpdate(): AndroidSceneUpdate = AndroidSceneUpdate(
        renderGraphJson = renderGraphJson,
        transitionJson = pendingTransitionJson
    ).also {
        pendingTransitionJson = ""
    }

    @Synchronized
    internal fun isCurrentLiveSceneUpdate(target: AndroidLiveSceneUpdateTarget): Boolean =
        (status == LiveCasterStatus.Live || status == LiveCasterStatus.Reconnecting) &&
            liveSceneUpdateCommitGuard.isCurrent(target, preparationGeneration)

    @Synchronized
    internal fun applyAndCommitLiveSceneUpdate(
        target: AndroidLiveSceneUpdateTarget,
        nativeApply: () -> Unit
    ): Boolean {
        if (status != LiveCasterStatus.Live && status != LiveCasterStatus.Reconnecting) return false
        return liveSceneUpdateCommitGuard.runIfCurrent(target, preparationGeneration) {
            nativeApply()
            renderGraphJson = target.renderGraphJson
            pendingTransitionJson = ""
        }
    }

    @Synchronized
    internal fun recordLiveSceneUpdateFailure(
        target: AndroidLiveSceneUpdateTarget,
        errorMessage: String
    ): Boolean {
        if (!liveSceneUpdateCommitGuard.isCurrent(target, preparationGeneration)) return false
        val safeError = redactSensitiveText(errorMessage.ifBlank { "Native scene update failed" }).take(160)
        val message = "Live scene update rejected: $safeError"
        health = health.copy(message = message)
        nativeRuntime = nativeRuntime?.copy(
            updatedAt = System.currentTimeMillis(),
            message = message
        )
        emit()
        return true
    }

    @Synchronized
    internal fun updateQuality(profileJson: String): AndroidQualityUpdateResult {
        val currentProfile = profile ?: throw IllegalStateException("Stream profile is missing")
        val nextProfile = parseProfile(profileJson)
        require(nextProfile.endpoint == currentProfile.endpoint && nextProfile.streamKey == currentProfile.streamKey) {
            "Quality update cannot change the stream destination"
        }
        val liveUpdate = status == LiveCasterStatus.Live || status == LiveCasterStatus.Reconnecting
        val updatedProfile = AndroidLiveQualityUpdatePolicy.apply(
            currentProfile = currentProfile,
            nextProfile = nextProfile,
            liveUpdate = liveUpdate
        )
        val target = liveQualityUpdateCommitGuard.begin(
            profile = updatedProfile,
            preparationGeneration = preparationGeneration
        )
        if (!liveUpdate) {
            profile = updatedProfile
            updateHealth(
                fps = updatedProfile.fps,
                message = "Quality target updated to ${updatedProfile.videoBitrate / 1000} kbps / ${updatedProfile.fps}fps"
            )
        }
        return AndroidQualityUpdateResult(
            target = target,
            requiresNativeDispatch = liveUpdate
        )
    }

    @Synchronized
    internal fun isCurrentLiveQualityUpdate(target: AndroidLiveQualityUpdateTarget): Boolean =
        (status == LiveCasterStatus.Live || status == LiveCasterStatus.Reconnecting) &&
            liveQualityUpdateCommitGuard.isCurrent(target, preparationGeneration)

    @Synchronized
    internal fun commitLiveQualityUpdate(
        target: AndroidLiveQualityUpdateTarget,
        appliedVideoBitrateKbps: Int
    ): Boolean {
        if (status != LiveCasterStatus.Live && status != LiveCasterStatus.Reconnecting) return false
        return liveQualityUpdateCommitGuard.runIfCurrent(target, preparationGeneration) {
            profile = target.profile
            val requestedVideoBitrateKbps = target.profile.videoBitrate / 1_000
            val message = if (requestedVideoBitrateKbps == appliedVideoBitrateKbps) {
                "Live video bitrate updated to $appliedVideoBitrateKbps kbps"
            } else {
                "Live video bitrate updated to $appliedVideoBitrateKbps kbps; target $requestedVideoBitrateKbps kbps"
            }
            updateHealth(fps = target.profile.fps, message = message)
        }
    }

    @Synchronized
    internal fun recordLiveQualityUpdateFailure(
        target: AndroidLiveQualityUpdateTarget,
        errorMessage: String
    ): Boolean {
        if (!liveQualityUpdateCommitGuard.isCurrent(target, preparationGeneration)) return false
        val safeError = redactSensitiveText(errorMessage.ifBlank { "Native video bitrate update failed" }).take(160)
        val message = "Live quality update rejected: $safeError"
        health = health.copy(message = message)
        nativeRuntime = nativeRuntime?.let { current ->
            current.copy(
                updatedAt = System.currentTimeMillis(),
                publisher = current.publisher.copy(lastError = safeError),
                message = message
            )
        }
        emit()
        return true
    }

    @Synchronized
    fun currentPreparationGeneration(): Long = preparationGeneration

    @Synchronized
    fun runIfPreparationGeneration(expectedGeneration: Long, operation: () -> Unit): Boolean {
        if (preparationGeneration != expectedGeneration) {
            return false
        }
        operation()
        return true
    }

    fun isStreamStartCommitted(): Boolean = streamStartCommitted

    @Synchronized
    fun commitCaptureConsent(preparationGeneration: Long, resultCode: Int, data: Intent): Boolean {
        if (this.preparationGeneration != preparationGeneration || streamStartCommitted) {
            return false
        }
        captureResultCode = resultCode
        captureData = data
        streamStartCommitted = true
        return true
    }

    @Synchronized
    fun consumeCaptureConsent(): LiveCasterCaptureConsent? {
        val resultCode = captureResultCode ?: return null
        val data = captureData ?: return null
        clearCaptureConsent()
        return LiveCasterCaptureConsent(resultCode, data)
    }

    @Synchronized
    fun clearCaptureConsent() {
        captureResultCode = null
        captureData = null
    }

    fun markStarting() {
        setStatus(LiveCasterStatus.Preparing, "Starting Android screen encoder")
    }

    @Synchronized
    fun markLive(message: String = "Live") {
        startedAtMillis = startedAtMillis ?: System.currentTimeMillis()
        status = LiveCasterStatus.Live
        updateHealth(reconnectAttempts = 0, message = message)
    }

    @Synchronized
    fun markReconnecting(attempt: Int = health.reconnectAttempts + 1, message: String = "Reconnecting") {
        status = LiveCasterStatus.Reconnecting
        health = health.copy(reconnectAttempts = attempt.coerceAtLeast(1), message = message)
        emit()
    }

    @Synchronized
    fun markStopping() {
        advancePreparationGenerationLocked()
        setStatus(LiveCasterStatus.Stopping, "Stopping")
    }

    @Synchronized
    fun markStopped() {
        advancePreparationGenerationLocked()
        status = LiveCasterStatus.Idle
        health = LiveCasterHealth(message = "Ready")
        startedAtMillis = null
        currentPreparationId = null
        pendingTransitionJson = ""
        streamStartCommitted = false
        LayeredRigBroadcastRetention.clear()
        nativeRuntime = nativeRuntime?.copy(
            runtimeStatus = status.jsValue,
            updatedAt = System.currentTimeMillis(),
            stale = false,
            elapsedSeconds = 0,
            continuity = nativeRuntime?.continuity?.copy(
                status = "inactive",
                videoStalled = false,
                audioStalled = false,
                videoStallDurationMs = 0L,
                audioStallDurationMs = 0L
            ),
            message = health.message
        )
        clearCaptureConsent()
        emit()
    }

    @Synchronized
    fun markStoppedIfPreparationGeneration(expectedGeneration: Long): Boolean {
        if (preparationGeneration != expectedGeneration) return false
        markStopped()
        return true
    }

    @Synchronized
    fun fail(message: String) {
        advancePreparationGenerationLocked()
        val safeMessage = redactSensitiveText(message)
        status = LiveCasterStatus.Failed
        health = health.copy(message = safeMessage)
        startedAtMillis = null
        currentPreparationId = null
        pendingTransitionJson = ""
        streamStartCommitted = false
        clearCaptureConsent()
        nativeRuntime = nativeRuntime?.let { current ->
            NativeRuntimeTelemetry(
                runtimeStatus = status.jsValue,
                elapsedSeconds = health.elapsedSeconds,
                videoFrames = current.videoFrames,
                encodedBytes = current.encodedBytes,
                droppedFrames = health.droppedFrames.toLong(),
                publisher = current.publisher.copy(
                    state = "failed",
                    reconnectAttempts = health.reconnectAttempts,
                    lastError = safeMessage
                ),
                encoderProbe = current.encoderProbe,
                lastActiveEncoderProbe = current.lastActiveEncoderProbe,
                device = current.device,
                composition = current.composition,
                audioProcessing = current.audioProcessing,
                continuity = current.continuity,
                avSync = current.avSync,
                message = safeMessage
            )
        }
        emit()
    }

    @Synchronized
    fun failIfPreparationGeneration(expectedGeneration: Long, message: String): Boolean {
        if (preparationGeneration != expectedGeneration) return false
        fail(message)
        return true
    }

    internal fun updateNativeRuntime(
        publisherState: String? = null,
        compositionResult: AndroidCompositionResult? = null,
        runtimeCompositorBackend: String? = null,
        runtimeCompositedFrameCount: Long? = null,
        runtimeDroppedFrameCount: Long? = null,
        runtimeCompositionFailureCount: Long? = null,
        transitionTelemetry: AndroidSceneTransitionTelemetry? = null,
        videoFrames: Long? = null,
        encodedBytes: Long? = null,
        sentVideoFrames: Long? = null,
        sentAudioFrames: Long? = null,
        publishGeneration: Int? = null,
        currentPublishVideoFrames: Long? = null,
        currentPublishAudioFrames: Long? = null,
        videoEncoderBackend: String? = null,
        audioEncoderBackend: String? = null,
        encoderProbe: NativeRuntimeEncoderProbe? = null,
        lastActiveEncoderProbe: NativeRuntimeEncoderProbe? = null,
        droppedVideoFrames: Long? = null,
        droppedAudioFrames: Long? = null,
        bytesWritten: Long? = null,
        videoFrameIntervalSampleCount: Long? = null,
        videoFrameIntervalAverageMs: Double? = null,
        videoFrameIntervalMaxMs: Double? = null,
        videoFrameIntervalJitterMs: Double? = null,
        cacheSize: Int? = null,
        itemsInCache: Int? = null,
        congested: Boolean? = null,
        bitrateAdaptation: NativeRuntimeBitrateAdaptation? = null,
        lastError: String? = null,
        audioProcessing: NativeRuntimeAudioProcessing? = null,
        continuity: NativeRuntimeContinuity? = null,
        avSync: NativeRuntimeAvSync? = null,
        device: NativeRuntimeDevice? = null,
        message: String = health.message
    ) {
        val current = nativeRuntime
        val currentComposition = current?.composition
        val composition = compositionResult?.toNativeRuntimeComposition()
            ?: currentComposition
            ?: NativeRuntimeComposition()
        val nextComposition = composition.copy(
            runtimeCompositorBackend = runtimeCompositorBackend ?: composition.runtimeCompositorBackend,
            runtimeCompositedFrameCount = runtimeCompositedFrameCount ?: composition.runtimeCompositedFrameCount,
            runtimeDroppedFrameCount = runtimeDroppedFrameCount ?: composition.runtimeDroppedFrameCount,
            runtimeCompositionFailureCount = runtimeCompositionFailureCount ?: composition.runtimeCompositionFailureCount,
            transitionStatus = transitionTelemetry?.status
                ?: currentComposition?.transitionStatus
                ?: composition.transitionStatus,
            transitionId = transitionTelemetry?.transitionId
                ?: currentComposition?.transitionId
                ?: composition.transitionId,
            transitionKind = transitionTelemetry?.kind
                ?: currentComposition?.transitionKind
                ?: composition.transitionKind,
            transitionDurationMs = transitionTelemetry?.durationMs
                ?: currentComposition?.transitionDurationMs
                ?: composition.transitionDurationMs,
            transitionProgress = transitionTelemetry?.progress
                ?: currentComposition?.transitionProgress
                ?: composition.transitionProgress,
            transitionCompletedCount = transitionTelemetry?.completedCount
                ?: currentComposition?.transitionCompletedCount
                ?: composition.transitionCompletedCount,
            transitionInterruptedCount = transitionTelemetry?.interruptedCount
                ?: currentComposition?.transitionInterruptedCount
                ?: composition.transitionInterruptedCount,
            transitionDowngradedCount = transitionTelemetry?.downgradedCount
                ?: currentComposition?.transitionDowngradedCount
                ?: composition.transitionDowngradedCount,
            transitionLastCompletedAt = transitionTelemetry?.lastCompletedAt
                ?: currentComposition?.transitionLastCompletedAt
                ?: composition.transitionLastCompletedAt
        )
        val publisher = current?.publisher ?: NativeRuntimePublisher()
        val nextPublisher = publisher.copy(
            state = publisherState ?: publisher.state,
            videoEncoderBackend = videoEncoderBackend ?: publisher.videoEncoderBackend,
            audioEncoderBackend = audioEncoderBackend ?: publisher.audioEncoderBackend,
            reconnectAttempts = health.reconnectAttempts,
            publishGeneration = publishGeneration ?: publisher.publishGeneration,
            currentPublishVideoFrames = currentPublishVideoFrames ?: publisher.currentPublishVideoFrames,
            currentPublishAudioFrames = currentPublishAudioFrames ?: publisher.currentPublishAudioFrames,
            sentVideoFrames = sentVideoFrames ?: publisher.sentVideoFrames,
            sentAudioFrames = sentAudioFrames ?: publisher.sentAudioFrames,
            droppedVideoFrames = droppedVideoFrames ?: publisher.droppedVideoFrames,
            droppedAudioFrames = droppedAudioFrames ?: publisher.droppedAudioFrames,
            bytesWritten = bytesWritten ?: publisher.bytesWritten,
            videoFrameIntervalSampleCount = videoFrameIntervalSampleCount ?: publisher.videoFrameIntervalSampleCount,
            videoFrameIntervalAverageMs = videoFrameIntervalAverageMs ?: publisher.videoFrameIntervalAverageMs,
            videoFrameIntervalMaxMs = videoFrameIntervalMaxMs ?: publisher.videoFrameIntervalMaxMs,
            videoFrameIntervalJitterMs = videoFrameIntervalJitterMs ?: publisher.videoFrameIntervalJitterMs,
            cacheSize = cacheSize ?: publisher.cacheSize,
            itemsInCache = itemsInCache ?: publisher.itemsInCache,
            congested = congested ?: publisher.congested,
            bitrateAdaptation = bitrateAdaptation ?: publisher.bitrateAdaptation,
            lastError = redactSensitiveText(lastError ?: publisher.lastError)
        )
        nativeRuntime = NativeRuntimeTelemetry(
            runtimeStatus = status.jsValue,
            elapsedSeconds = health.elapsedSeconds,
            videoFrames = videoFrames ?: current?.videoFrames ?: 0,
            encodedBytes = encodedBytes ?: current?.encodedBytes ?: 0,
            droppedFrames = droppedVideoFrames ?: current?.droppedFrames ?: health.droppedFrames.toLong(),
            publisher = nextPublisher,
            encoderProbe = encoderProbe ?: current?.encoderProbe,
            lastActiveEncoderProbe = lastActiveEncoderProbe ?: current?.lastActiveEncoderProbe,
            device = device ?: current?.device,
            composition = nextComposition,
            audioProcessing = audioProcessing ?: current?.audioProcessing,
            continuity = continuity ?: current?.continuity,
            avSync = avSync ?: current?.avSync,
            message = redactSensitiveText(message)
        )
        emit()
    }

    fun updateHealth(
        bitrateKbps: Int = health.bitrateKbps,
        droppedFrames: Int = health.droppedFrames,
        fps: Int = profile?.fps ?: health.fps,
        reconnectAttempts: Int = health.reconnectAttempts,
        message: String = health.message
    ) {
        val elapsed = startedAtMillis?.let { ((System.currentTimeMillis() - it) / 1000).toInt().coerceAtLeast(0) } ?: 0
        health = LiveCasterHealth(
            bitrateKbps = bitrateKbps,
            droppedFrames = droppedFrames,
            fps = fps,
            elapsedSeconds = elapsed,
            reconnectAttempts = reconnectAttempts,
            message = redactSensitiveText(message)
        )
        emit()
    }

    @Synchronized
    fun snapshot(): WritableMap {
        val healthMap = Arguments.createMap().apply {
            putInt("bitrateKbps", health.bitrateKbps)
            putInt("droppedFrames", health.droppedFrames)
            putInt("fps", health.fps)
            putInt("elapsedSeconds", health.elapsedSeconds)
            putInt("reconnectAttempts", health.reconnectAttempts)
            putString("message", health.message)
        }
        val stateMap = Arguments.createMap().apply {
            putString("status", status.jsValue)
            putDouble("startedAt", startedAtMillis?.toDouble() ?: 0.0)
            putMap("health", healthMap.copy())
            if (status == LiveCasterStatus.Failed) putString("error", health.message)
        }
        return Arguments.createMap().apply {
            putString("platform", "android")
            putDouble("snapshotSequence", (++snapshotSequence).toDouble())
            putMap("state", stateMap)
            putMap("health", healthMap)
            nativeRuntime?.let { runtime ->
                val map = runtime.asWritableMap()
                if (profile?.androidPublisherMode == "mediacodec") {
                    map.putMap("soundboard", Arguments.makeNativeMap(soundboard.mixer.state()))
                }
                putMap("nativeRuntime", map)
            }
        }
    }

    private fun setStatus(nextStatus: LiveCasterStatus, message: String) {
        status = nextStatus
        health = health.copy(message = redactSensitiveText(message))
        emit()
    }

    private fun emit() {
        val snapshot = snapshot()
        listeners.dispatch(
            snapshotFactory = { snapshot.copy() },
            notify = { listener, listenerSnapshot -> listener(listenerSnapshot) }
        )
    }

    private fun parseProfile(profileJson: String): LiveCasterProfile {
        val root = JSONObject(profileJson)
        val destination = root.getJSONObject("destination")
        val quality = root.getJSONObject("quality")
        val endpointParts = buildEndpointParts(
            destination.getString("serverUrl"),
            destination.optString("streamKey", "")
        )

        require(endpointParts.endpoint.startsWith("rtmp://") || endpointParts.endpoint.startsWith("rtmps://")) {
            "Only RTMP and RTMPS endpoints are supported"
        }

        return buildProfile(root, quality, endpointParts.endpoint, endpointParts.streamKey)
    }

    /**
     * Parses only the quality fields for a standalone encoder capability check. Destination
     * fields are intentionally not required or validated here: manual encoder inspection must
     * work before a stream key is entered. Does not touch any LiveCasterSession state.
     */
    internal fun parseProfileForInspection(profileJson: String): LiveCasterProfile {
        val root = JSONObject(profileJson)
        val quality = root.getJSONObject("quality")
        return buildProfile(root, quality, endpoint = "", streamKey = "")
    }

    private fun buildProfile(root: JSONObject, quality: JSONObject, endpoint: String, streamKey: String): LiveCasterProfile {
        val width = requiredQualityInteger(quality, "width", 360..3_840)
        val height = requiredQualityInteger(quality, "height", 360..2_160)
        val fps = requiredQualityInteger(quality, "fps", 15..60)
        require(fps in SUPPORTED_STREAM_FRAME_RATES) {
            "Stream quality field fps must be one of ${SUPPORTED_STREAM_FRAME_RATES.sorted().joinToString()}"
        }
        val videoBitrateKbps = requiredQualityInteger(quality, "videoBitrateKbps", 800..20_000)
        val audioBitrateKbps = requiredQualityInteger(quality, "audioBitrateKbps", 64..320)

        return LiveCasterProfile(
            endpoint = endpoint,
            streamKey = streamKey,
            androidPublisherMode = normalizeAndroidPublisherMode(root.optString("androidPublisherMode", "rootencoder")),
            width = width,
            height = height,
            fps = fps,
            videoBitrate = videoBitrateKbps * 1_000,
            audioBitrate = audioBitrateKbps * 1_000,
            encoderSettings = AndroidEncoderSettings.parse(quality),
            micEffects = parseMicEffects(root.optJSONObject("micEffects")),
            broadcastMixer = parseBroadcastMixer(root.optJSONObject("broadcastMixer"))
        )
    }

    internal fun requiredQualityInteger(quality: JSONObject, key: String, range: IntRange): Int {
        val rawValue = quality.get(key)
        require(rawValue is Number) { "Stream quality field $key must be an integer" }
        val value = rawValue.toDouble()
        require(value.isFinite() && value % 1.0 == 0.0) {
            "Stream quality field $key must be a finite integer"
        }
        require(value >= range.first.toDouble() && value <= range.last.toDouble()) {
            "Stream quality field $key is outside the supported mobile encoder range"
        }
        return value.toInt()
    }

    private fun normalizeAndroidPublisherMode(mode: String): String =
        if (mode.trim().equals("mediacodec", ignoreCase = true)) "mediacodec" else "rootencoder"

    internal fun parseMicEffects(micEffects: JSONObject?): MicEffectsProfile {
        if (micEffects == null) {
            return MicEffectsProfile()
        }

        fun boundedFloat(key: String, fallback: Float, minimum: Float, maximum: Float): Float {
            val rawValue = micEffects.optDouble(key, fallback.toDouble())
            return if (rawValue.isFinite()) {
                rawValue.coerceIn(minimum.toDouble(), maximum.toDouble()).toFloat()
            } else {
                fallback
            }
        }

        return MicEffectsProfile(
            enabled = micEffects.optBoolean("enabled", false),
            presetId = micEffects.optString("presetId", "clean"),
            inputGainDb = boundedFloat("inputGainDb", 0f, -12f, 12f),
            noiseGateDb = boundedFloat("noiseGateDb", -60f, -70f, -25f),
            compression = boundedFloat("compression", 0.15f, 0f, 1f),
            compressorAdvancedEnabled = micEffects.optBoolean("compressorAdvancedEnabled", false),
            compressorThresholdDb = boundedFloat("compressorThresholdDb", -12f, -40f, -3f),
            compressorRatio = boundedFloat("compressorRatio", 4f, 1f, 20f),
            compressorKneeDb = boundedFloat("compressorKneeDb", 6f, 0f, 12f),
            compressorAttackMs = boundedFloat("compressorAttackMs", 8f, 1f, 100f),
            compressorReleaseMs = boundedFloat("compressorReleaseMs", 120f, 20f, 1_000f),
            compressorMakeupGainDb = boundedFloat("compressorMakeupGainDb", 0f, 0f, 12f),
            eqLowDb = boundedFloat("eqLowDb", 0f, -12f, 12f),
            eqMidDb = boundedFloat("eqMidDb", 0f, -12f, 12f),
            eqHighDb = boundedFloat("eqHighDb", 0f, -12f, 12f),
            voicePitchSemitones = boundedFloat("voicePitchSemitones", 0f, -12f, 12f),
            reverbMix = boundedFloat("reverbMix", 0f, 0f, 0.5f),
            duckingEnabled = micEffects.optBoolean("duckingEnabled", false),
            duckingThresholdDb = boundedFloat("duckingThresholdDb", -32f, -60f, -10f),
            duckingAttenuationDb = boundedFloat("duckingAttenuationDb", 12f, 0f, 24f),
            duckingAttackMs = boundedFloat("duckingAttackMs", 20f, 5f, 250f),
            duckingHoldMs = boundedFloat("duckingHoldMs", 180f, 0f, 1_000f),
            duckingReleaseMs = boundedFloat("duckingReleaseMs", 350f, 50f, 2_000f),
            monitorEnabled = micEffects.optBoolean("monitorEnabled", false),
            monitorVolume = boundedFloat("monitorVolume", 0.45f, 0f, 1f),
            monitorHeadphonesOnly = micEffects.optBoolean("monitorHeadphonesOnly", true),
            // Only the exact JSON string "signalsmith" opts in; anything else fails closed.
            voicePitchEngine = if (micEffects.opt("voicePitchEngine") == "signalsmith") "signalsmith" else "legacy"
        )
    }

    internal fun parseBroadcastMixer(mixer: JSONObject?): BroadcastMixerProfile {
        if (mixer == null) {
            return BroadcastMixerProfile()
        }
        return BroadcastMixerProfile(
            mic = parseBroadcastMixerChannel(mixer.optJSONObject("mic"), BroadcastMixerChannelProfile()),
            appAudio = parseBroadcastMixerChannel(mixer.optJSONObject("appAudio"), BroadcastMixerChannelProfile(volume = 0.85f)),
            chatReadout = parseBroadcastMixerChannel(mixer.optJSONObject("chatReadout"), BroadcastMixerChannelProfile(volume = 0.85f))
        )
    }

    private fun parseBroadcastMixerChannel(channel: JSONObject?, fallback: BroadcastMixerChannelProfile): BroadcastMixerChannelProfile {
        if (channel == null) {
            return fallback
        }
        return BroadcastMixerChannelProfile(
            volume = channel.optDouble("volume", fallback.volume.toDouble()).toFloat().coerceIn(0f, 1f),
            muted = channel.optBoolean("muted", fallback.muted)
        )
    }

    private fun buildEndpoint(serverUrl: String, streamKey: String): String {
        return buildEndpointParts(serverUrl, streamKey).endpoint
    }

    private fun buildEndpointParts(serverUrl: String, streamKey: String): EndpointParts {
        var normalizedServerUrl = serverUrl.trim().trimEnd('/')
        var normalizedStreamKey = normalizeStreamKeyForServer(normalizedServerUrl, streamKey)

        splitPublishUrl(normalizedStreamKey)?.let { parts ->
            normalizedServerUrl = parts.endpoint
            normalizedStreamKey = parts.streamKey
        }

        require(normalizedStreamKey.isNotEmpty()) {
            "Stream key is required"
        }

        if (normalizedServerUrl.endsWith("/$normalizedStreamKey")) {
            return EndpointParts(normalizedServerUrl, normalizedStreamKey)
        }

        if (streamKeyPlaceholder.containsMatchIn(normalizedServerUrl)) {
            return EndpointParts(streamKeyPlaceholder.replace(normalizedServerUrl) { normalizedStreamKey }, normalizedStreamKey)
        }

        return EndpointParts("$normalizedServerUrl/$normalizedStreamKey", normalizedStreamKey)
    }

    private fun splitPublishUrl(value: String): EndpointParts? {
        val normalized = value.trim()
        if (!normalized.startsWith("rtmp://", ignoreCase = true) && !normalized.startsWith("rtmps://", ignoreCase = true)) {
            return null
        }

        return try {
            val uri = URI(normalized)
            val scheme = uri.scheme?.lowercase()
            val host = uri.host
            if ((scheme != "rtmp" && scheme != "rtmps") || host.isNullOrBlank()) {
                return null
            }

            val segments = uri.path
                ?.trim('/')
                ?.split('/')
                ?.filter { it.isNotEmpty() }
                ?: emptyList()
            if (segments.size < 2) {
                return null
            }

            val port = if (uri.port >= 0) ":${uri.port}" else ""
            val endpointPath = segments.dropLast(1).joinToString("/")
            val query = uri.rawQuery?.takeIf { it.isNotBlank() }?.let { "?$it" } ?: ""
            val endpoint = "$scheme://$host$port/$endpointPath"
            val extractedStreamKey = "${segments.last()}$query"
            EndpointParts(endpoint, extractedStreamKey)
        } catch (_: Exception) {
            null
        }
    }

    private fun redactSensitiveText(value: String): String {
        if (value.isBlank()) {
            return value
        }

        val currentProfile = profile
        val secretCandidates = listOfNotNull(
            currentProfile?.endpoint,
            currentProfile?.streamKey
        ).filter { it.length >= 4 }

        return secretCandidates
            .fold(value) { message, secret -> message.replace(secret, "[redacted]") }
            .replace(authorizationHeaderPattern) { "${it.groupValues[1]}${it.groupValues[2]} [redacted]" }
            .replace(bearerTokenPattern) { "${it.groupValues[1]} [redacted]" }
    }

    private fun normalizeStreamKeyForServer(serverUrl: String, streamKey: String): String {
        val normalizedStreamKey = streamKey.trim().trimStart('/')
        val lastServerPathSegment = getLastServerPathSegment(serverUrl)

        if (
            lastServerPathSegment != null &&
            normalizedStreamKey.lowercase().startsWith("${lastServerPathSegment.lowercase()}/")
        ) {
            return normalizedStreamKey.substring(lastServerPathSegment.length + 1)
        }

        return normalizedStreamKey
    }

    private fun getLastServerPathSegment(serverUrl: String): String? {
        val staticServerUrl = streamKeyPlaceholder.replace(serverUrl) { "" }.trimEnd('/')
        val schemeIndex = staticServerUrl.indexOf("://")
        val pathStart = if (schemeIndex >= 0) {
            staticServerUrl.indexOf('/', schemeIndex + 3)
        } else {
            staticServerUrl.indexOf('/')
        }

        if (pathStart < 0) {
            return null
        }

        return staticServerUrl
            .substring(pathStart)
            .trim('/')
            .split('/')
            .filter { it.isNotEmpty() }
            .lastOrNull()
    }
}
