package com.mobilelivecaster.streaming

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ComposeShader
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.OpenableColumns
import android.util.Log
import androidx.exifinterface.media.ExifInterface
import com.mobilelivecaster.BuildConfig
import com.pedro.encoder.input.gl.render.filters.`object`.BaseObjectFilterRender
import com.pedro.encoder.input.gl.render.filters.`object`.ImageObjectFilterRender
import com.pedro.library.generic.GenericStream
import com.pedro.library.view.GlInterface
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.InputStream
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.abs
import kotlin.math.roundToInt

data class AndroidVrmPoseSummary(
    val sourceCount: Int = 0,
    val posePayloadCount: Int = 0,
    val activePoseCount: Int = 0,
    val missingPoseCount: Int = 0,
    val modelUriCount: Int = 0,
    val modelVersions: Set<String> = emptySet(),
    val humanoidBoneCount: Int = 0,
    val expressionCount: Int = 0,
    val meshPrimitiveCount: Int = 0,
    val skinnedMeshPrimitiveCount: Int = 0,
    val skinJointCount: Int = 0,
    val positionAccessorCount: Int = 0,
    val vertexCount: Int = 0,
    val indexCount: Int = 0,
    val boundsAccessorCount: Int = 0,
    val skinningAttributePrimitiveCount: Int = 0,
    val trianglePrimitiveCount: Int = 0,
    val unsupportedPrimitiveModeCount: Int = 0,
    val normalAccessorCount: Int = 0,
    val texcoordAccessorCount: Int = 0,
    val morphTargetCount: Int = 0,
    val materialCount: Int = 0,
    val textureCount: Int = 0,
    val imageCount: Int = 0,
    val unsupportedImageMimeCount: Int = 0,
    val transparentMaterialCount: Int = 0,
    val poseBoneCount: Int = 0,
    val poseBoneAppliedCount: Int = 0,
    val poseBoneUnsupportedCount: Int = 0,
    val poseExpressionCount: Int = 0,
    val poseExpressionAppliedCount: Int = 0,
    val poseExpressionUnsupportedCount: Int = 0,
    val runtimeStatuses: Set<String> = emptySet(),
    val rendererStatus: String = "not-required",
    val rendererBackend: String = "none",
    val modelLoadedCount: Int = 0,
    val renderedSourceCount: Int = 0,
    val renderMissingCount: Int = 0,
    val renderFailureCount: Int = 0,
    val renderAttemptCount: Long = 0L,
    val renderSuccessCount: Long = 0L,
    val renderFailureAttemptCount: Long = 0L,
    val renderCoalescedRequestCount: Long = 0L,
    val lastRenderDurationMs: Long = 0L,
    val maxRenderDurationMs: Long = 0L,
    val lastRenderFailureCode: String = "none"
)

data class AndroidLive2DPoseSummary(
    val sourceCount: Int = 0,
    val posePayloadCount: Int = 0,
    val activePoseCount: Int = 0,
    val missingPoseCount: Int = 0,
    val runtimeStatuses: Set<String> = emptySet(),
    val rendererStatus: String = "not-required",
    val rendererBackend: String = "none",
    val sdkAvailable: Boolean = false,
    val sdkCoreVersion: Long = 0L,
    val sdkFingerprintVerified: Boolean = false,
    val sdkMode: String = "none",
    val sdkReleaseTrustVerified: Boolean = false,
    val modelLoadedCount: Int = 0,
    val renderedSourceCount: Int = 0,
    val renderMissingCount: Int = 0,
    val renderFailureCount: Int = 0,
    val renderAttemptCount: Long = 0L,
    val renderSuccessCount: Long = 0L,
    val renderedPixelCount: Long = 0L,
    val poseAppliedSourceCount: Int = 0,
    val renderCoalescedRequestCount: Long = 0L,
    val lastRenderDurationMs: Long = 0L,
    val maxRenderDurationMs: Long = 0L,
    val lastRenderFailureCode: String = "none"
)

data class AndroidStillImageAssetEvidence(
    val loaded: Boolean = false,
    val decodedPixelCount: Long = 0,
    val compositedPixelCount: Long = 0
)

data class AndroidLayeredRigSummary(
    val sourceCount: Int = 0,
    val ignoredSourceCount: Int = 0,
    val status: String = "not-required",
    val renderedSourceCount: Int = 0,
    val failureCode: String = "none",
    val path: String = "none",
    val invalidPoseFieldCount: Int = 0,
    val renderAttemptCount: Long = 0,
    val renderSuccessCount: Long = 0,
    val coalescedPoseCount: Long = 0,
    val staleDiscardCount: Long = 0,
    val eglGeneration: Long = 0
)

data class AndroidCompositionResult(
    val appliedCount: Int,
    val appliedKinds: List<String> = emptyList(),
    val skippedCount: Int,
    val skippedKinds: Set<String>,
    val parseFailed: Boolean = false,
    val stillImageAssetCount: Int = 0,
    val stillImageAssetLoadedCount: Int = 0,
    val stillImageAssetMissingCount: Int = 0,
    val stillImageAssetMissingKinds: Set<String> = emptySet(),
    val stillImageAssetDecodedCount: Int = 0,
    val stillImageAssetDecodedPixelCount: Long = 0,
    val stillImageAssetCompositedCount: Int = 0,
    val stillImageAssetCompositedPixelCount: Long = 0,
    val live2dPoseSummary: AndroidLive2DPoseSummary = AndroidLive2DPoseSummary(),
    val vrmPoseSummary: AndroidVrmPoseSummary = AndroidVrmPoseSummary(),
    val layeredRigSummary: AndroidLayeredRigSummary = AndroidLayeredRigSummary()
) {
    val summary: String
        get() {
            val base = when {
                parseFailed -> "Native composition skipped: invalid render graph"
                appliedCount == 0 && skippedCount == 0 -> "Native composition screen-only"
                skippedCount == 0 -> "Native overlays applied: $appliedCount"
                appliedCount == 0 -> "Native overlays pending: ${skippedKinds.joinToString("/")}"
                else -> "Native overlays applied: $appliedCount, pending: ${skippedKinds.joinToString("/")}"
            }
            val evidenceMessages = mutableListOf<String>()
            if (stillImageAssetCount > 0) {
                val missingSuffix = if (stillImageAssetMissingCount > 0) {
                    ", missing $stillImageAssetMissingCount: ${stillImageAssetMissingKinds.joinToString("/")}"
                } else {
                    ""
                }
                evidenceMessages.add("image assets $stillImageAssetLoadedCount/$stillImageAssetCount, decoded $stillImageAssetDecodedCount, pixels $stillImageAssetDecodedPixelCount, composited $stillImageAssetCompositedCount, pixels $stillImageAssetCompositedPixelCount$missingSuffix")
            }
            if (live2dPoseSummary.sourceCount > 0) {
                val statusSuffix = if (live2dPoseSummary.runtimeStatuses.isEmpty()) {
                    ""
                } else {
                    ", statuses ${live2dPoseSummary.runtimeStatuses.joinToString("/")}"
                }
                evidenceMessages.add("Live2D poses ${live2dPoseSummary.activePoseCount}/${live2dPoseSummary.sourceCount} active, payloads ${live2dPoseSummary.posePayloadCount}, missing ${live2dPoseSummary.missingPoseCount}$statusSuffix; renderer ${live2dPoseSummary.rendererStatus} ${live2dPoseSummary.rendererBackend}, SDK ${if (live2dPoseSummary.sdkAvailable) "verified" else "unavailable"}, models ${live2dPoseSummary.modelLoadedCount}, rendered ${live2dPoseSummary.renderedSourceCount}/${live2dPoseSummary.sourceCount}, pixels ${live2dPoseSummary.renderedPixelCount}, pose applied ${live2dPoseSummary.poseAppliedSourceCount}/${live2dPoseSummary.sourceCount}")
            }
            if (vrmPoseSummary.sourceCount > 0) {
                evidenceMessages.add("VRM poses ${vrmPoseSummary.activePoseCount}/${vrmPoseSummary.sourceCount} active, payloads ${vrmPoseSummary.posePayloadCount}, missing ${vrmPoseSummary.missingPoseCount}; VRM renderer ${vrmPoseSummary.rendererStatus} ${vrmPoseSummary.rendererBackend}, rendered ${vrmPoseSummary.renderedSourceCount}/${vrmPoseSummary.sourceCount}, models ${vrmPoseSummary.modelLoadedCount}/${vrmPoseSummary.modelUriCount}, bones ${vrmPoseSummary.humanoidBoneCount}, expressions ${vrmPoseSummary.expressionCount}, primitives ${vrmPoseSummary.meshPrimitiveCount}, triangles ${vrmPoseSummary.trianglePrimitiveCount}, unsupported modes ${vrmPoseSummary.unsupportedPrimitiveModeCount}, skinned ${vrmPoseSummary.skinnedMeshPrimitiveCount}, joints ${vrmPoseSummary.skinJointCount}, position accessors ${vrmPoseSummary.positionAccessorCount}, normals ${vrmPoseSummary.normalAccessorCount}, uvs ${vrmPoseSummary.texcoordAccessorCount}, vertices ${vrmPoseSummary.vertexCount}, indices ${vrmPoseSummary.indexCount}, bounds ${vrmPoseSummary.boundsAccessorCount}, skin attrs ${vrmPoseSummary.skinningAttributePrimitiveCount}, morphs ${vrmPoseSummary.morphTargetCount}, materials ${vrmPoseSummary.materialCount}, transparent materials ${vrmPoseSummary.transparentMaterialCount}, textures ${vrmPoseSummary.textureCount}, images ${vrmPoseSummary.imageCount}, unsupported image mimes ${vrmPoseSummary.unsupportedImageMimeCount}, pose bones ${vrmPoseSummary.poseBoneAppliedCount}/${vrmPoseSummary.poseBoneCount}, pose expressions ${vrmPoseSummary.poseExpressionAppliedCount}/${vrmPoseSummary.poseExpressionCount}, failed ${vrmPoseSummary.renderFailureCount}, render attempts ${vrmPoseSummary.renderAttemptCount}, successes ${vrmPoseSummary.renderSuccessCount}, failed attempts ${vrmPoseSummary.renderFailureAttemptCount}, coalesced ${vrmPoseSummary.renderCoalescedRequestCount}, last/max ${vrmPoseSummary.lastRenderDurationMs}/${vrmPoseSummary.maxRenderDurationMs}ms, last failure ${vrmPoseSummary.lastRenderFailureCode}")
            }
            if (layeredRigSummary.sourceCount > 0) {
                evidenceMessages.add("Layered rig ${layeredRigSummary.status} ${layeredRigSummary.renderedSourceCount}/${layeredRigSummary.sourceCount}, failure ${layeredRigSummary.failureCode}")
            }
            return if (evidenceMessages.isEmpty()) base else "$base; ${evidenceMessages.joinToString("; ")}"
        }
}

object AndroidSceneCompositor {
    private const val STILL_IMAGE_CACHE_MAX_BYTES = 32L * 1024L * 1024L
    private val live2DEvidenceLogger = if (BuildConfig.DEBUG) {
        val handler = Handler(Looper.getMainLooper())
        Live2DEvidenceLogger(
            nowMs = SystemClock::uptimeMillis,
            schedule = { task, delayMs -> handler.postDelayed(task, delayMs) },
            cancel = handler::removeCallbacks,
            log = { json -> Log.i("LiveCasterLive2DEvidence", json) }
        )
    } else {
        null
    }

    private val vrmMetadataCache = ConcurrentHashMap<String, AndroidVrmMetadataCacheEntry>()
    private val stillImageBitmapCache = SynchronizedByteLruCache<StillImageCacheKey, Bitmap>(
        maxBytes = STILL_IMAGE_CACHE_MAX_BYTES,
        sizeOfBytes = ::bitmapByteSize
    )
    private val layeredRigFilterLock = Any()
    private var layeredRigFilterState: LayeredRigFilterState? = null

    fun setVrmFrameReadyListener(listener: (() -> Unit)?) {
        AndroidVrmRenderer.setFrameReadyListener(listener)
        AndroidLive2DRenderer.setFrameReadyListener(listener)
        AndroidLayeredRigRuntime.setFrameReadyListener(listener)
    }

    fun release() {
        if (BuildConfig.DEBUG) live2DEvidenceLogger?.flush()
        chatArrivals = emptyMap()
        canvasChatFrames.keys.toList().forEach { it.recycle() }
        canvasChatFrames.clear()
        stillImageBitmapCache.clear()
        vrmMetadataCache.clear()
        AndroidVrmRenderer.release()
        AndroidLive2DRenderer.release()
        val attached = synchronized(layeredRigFilterLock) {
            val previous = layeredRigFilterState
            layeredRigFilterState = null
            previous
        }
        attached?.filter?.core?.retire()
        AndroidLayeredRigRuntime.release()
    }

    fun prepareCanvas(context: Context, renderGraphJson: String): CanvasComposition =
        prepareCanvas(context, renderGraphJson, outgoing = false)

    internal fun prepareCanvas(context: Context, renderGraphJson: String, outgoing: Boolean): CanvasComposition {
        val renderNodes = parseRenderGraph(renderGraphJson)
            ?: return CanvasComposition(
                result = AndroidCompositionResult(appliedCount = 0, skippedCount = 0, skippedKinds = emptySet(), parseFailed = true),
                overlays = emptyList()
            )
        prepareChat(renderNodes, outgoing)
        val primaryScreenOrder = renderNodes
            .filter { node -> node.kind == "screen" }
            .minOfOrNull { node -> node.order }
        val underlays = renderNodes
            .filter { node -> node.kind != "screen" && primaryScreenOrder != null && node.order <= primaryScreenOrder }
        val overlays = renderNodes
            .filter { node -> node.kind != "screen" && (primaryScreenOrder == null || node.order > primaryScreenOrder) }
            .sortedBy { node -> node.order }

        var appliedCount = 0
        val appliedKinds = mutableListOf<String>()
        var skippedCount = underlays.size
        val skippedKinds = underlays.mapTo(linkedSetOf()) { node -> node.kind }
        val stillImageNodes = overlays.filter(::requiresStillImageAsset)
        val stillImageEvidence = linkedMapOf<String, AndroidStillImageAssetEvidence>()
        val canvasOverlays = mutableListOf<CanvasOverlayItem>()
        val rigNodeCount = overlays.count { node -> node.kind == LayeredRigSourcePayload.KIND }
        val rigTarget = overlays.firstOrNull { node -> node.kind == LayeredRigSourcePayload.KIND }
        var rigAttempt: LayeredRigCanvasAttempt? = null

        overlays.forEach { node ->
            val overlay = if (node.kind == LayeredRigSourcePayload.KIND) {
                // Only the first rig by order is live; later ones are skipped with E_RIG_SOURCE_LIMIT.
                if (node === rigTarget) {
                    createLayeredRigCanvasOverlay(context, node, outgoing).also { rigAttempt = it }.overlay
                } else null
            } else {
                createCanvasOverlay(context, node, stillImageEvidence, outgoing)
            }
            if (overlay == null) {
                skippedCount += 1
                skippedKinds.add(node.kind)
                return@forEach
            }

            recordStillImageAssetComposited(stillImageEvidence, node)
            canvasOverlays.add(overlay)
            appliedCount += 1
            appliedKinds.add(resolveAppliedKind(node))
        }
        if (!outgoing && rigAttempt?.parse !is LayeredRigSourceParse.Valid) {
            AndroidLayeredRigRuntime.clearCanvasSource()
        }
        val missingStillImageNodes = stillImageNodes.filter { node ->
            stillImageEvidence[assetEvidenceKey(node)]?.loaded != true
        }
        val vrmPoseSummary = summarizeVrmPosePayloads(
            context,
            renderNodes,
            AndroidVrmRenderer.evidenceFor(vrmSourceReferences(renderNodes))
        )
        val live2dPoseSummary = summarizeLive2DPosePayloads(renderNodes)

        return CanvasComposition(
            result = AndroidCompositionResult(
                appliedCount = appliedCount,
                appliedKinds = appliedKinds.sorted(),
                skippedCount = skippedCount,
                skippedKinds = skippedKinds,
                stillImageAssetCount = stillImageNodes.size,
                stillImageAssetLoadedCount = stillImageEvidence.values.count { evidence -> evidence.loaded },
                stillImageAssetMissingCount = missingStillImageNodes.size,
                stillImageAssetMissingKinds = missingStillImageNodes.mapTo(linkedSetOf()) { node -> node.kind },
                stillImageAssetDecodedCount = stillImageEvidence.values.count { evidence -> evidence.loaded && evidence.decodedPixelCount > 0 },
                stillImageAssetDecodedPixelCount = stillImageEvidence.values.sumOf { evidence -> evidence.decodedPixelCount },
                stillImageAssetCompositedCount = stillImageEvidence.values.count { evidence -> evidence.loaded && evidence.compositedPixelCount > 0 },
                stillImageAssetCompositedPixelCount = stillImageEvidence.values.sumOf { evidence -> evidence.compositedPixelCount },
                live2dPoseSummary = live2dPoseSummary,
                vrmPoseSummary = vrmPoseSummary,
                layeredRigSummary = canvasLayeredRigSummary(rigNodeCount, rigAttempt)
            ),
            overlays = canvasOverlays,
            vrmSources = vrmSourceReferences(renderNodes),
            overlaySources = vrmSourceReferences(overlays),
            visibleVrmCount = overlays.count { it.kind == "vrm" && it.transform.opacity > 0f }
        )
    }

    fun apply(
        context: Context,
        stream: GenericStream,
        renderGraphJson: String,
        outputWidth: Int,
        outputHeight: Int
    ): AndroidCompositionResult =
        applyToGlInterface(context, stream.getGlInterface(), renderGraphJson, outputWidth, outputHeight)

    internal fun applyToGlInterface(
        context: Context,
        glInterface: GlInterface,
        renderGraphJson: String,
        outputWidth: Int,
        outputHeight: Int
    ): AndroidCompositionResult {
        val renderNodes = parseRenderGraph(renderGraphJson)
            ?: return AndroidCompositionResult(appliedCount = 0, skippedCount = 0, skippedKinds = emptySet(), parseFailed = true)

        prepareChat(renderNodes, outgoing = false)
        val primaryScreenOrder = renderNodes
            .filter { node -> node.kind == "screen" }
            .minOfOrNull { node -> node.order }
        val underlays = renderNodes
            .filter { node -> node.kind != "screen" && primaryScreenOrder != null && node.order <= primaryScreenOrder }
        val overlays = renderNodes
            .filter { node -> node.kind != "screen" && (primaryScreenOrder == null || node.order > primaryScreenOrder) }
            .sortedBy { node -> node.order }
        val rigNodeCount = overlays.count { node -> node.kind == LayeredRigSourcePayload.KIND }
        val rigTarget = overlays.firstOrNull { node -> node.kind == LayeredRigSourcePayload.KIND }
        val installedFrames = mutableListOf<AndroidVrmFrame>()
        val rigParse = rigTarget?.let { node -> parseLayeredRig(context, node) }
        val rigStructureKey = rigTarget?.let { node -> layeredRigStructureKey(renderNodes, node, outputWidth, outputHeight) }
        if (rigTarget != null && rigParse != null && rigStructureKey != null) {
            applyLayeredRigFastPath(glInterface, renderNodes, rigTarget, rigParse, rigStructureKey, rigNodeCount, outputWidth, outputHeight)
                ?.let { result -> return result }
        }

        glInterface.clearFilters()

        var appliedCount = 0
        val appliedKinds = mutableListOf<String>()
        var skippedCount = underlays.size
        val skippedKinds = underlays.mapTo(linkedSetOf()) { node -> node.kind }
        val stillImageNodes = overlays.filter(::requiresStillImageAsset)
        val stillImageEvidence = linkedMapOf<String, AndroidStillImageAssetEvidence>()
        var rigAttempt: LayeredRigFilterAttempt? = null
        var nonRigOverlaySkipped = false

        overlays.forEach { node ->
            if (node.kind == LayeredRigSourcePayload.KIND) {
                // Only the first rig by order is live; later ones are skipped with E_RIG_SOURCE_LIMIT.
                val filter = if (node === rigTarget && rigParse != null) {
                    createLayeredRigFilter(context, node, rigParse, outputWidth, outputHeight)
                        .also { rigAttempt = it }
                        .filter
                } else {
                    null
                }
                if (filter == null) {
                    skippedCount += 1
                    skippedKinds.add(node.kind)
                } else {
                    glInterface.addFilter(filter)
                    appliedCount += 1
                    appliedKinds.add(node.kind)
                }
                return@forEach
            }
            val pngTuberMotion = if (node.kind == "pngtuber") parsePngTuberMotion(node) else null
            val filterItem = createFilter(context, node, stillImageEvidence, pngTuberMotion)
            if (filterItem == null) {
                skippedCount += 1
                skippedKinds.add(node.kind)
                nonRigOverlaySkipped = true
                return@forEach
            }

            applyTransform(filterItem, node, pngTuberMotion, outputWidth, outputHeight)
            glInterface.addFilter(filterItem.filter)
            if (node.transform.opacity > 0f) filterItem.vrmFrame?.let(installedFrames::add)
            recordStillImageAssetComposited(stillImageEvidence, node)
            appliedCount += 1
            appliedKinds.add(resolveAppliedKind(node))
        }
        val missingStillImageNodes = stillImageNodes.filter { node ->
            stillImageEvidence[assetEvidenceKey(node)]?.loaded != true
        }
        // RootEncoder owns a copy after filter installation and has no separate post callback.
        adoptVrmSources(context, vrmSourceReferences(overlays))
        val vrmPoseSummary = summarizeVrmPosePayloads(
            context,
            renderNodes,
            AndroidVrmRenderer.evidenceFor(vrmSourceReferences(renderNodes), installedFrames)
        )
        val live2dPoseSummary = summarizeLive2DPosePayloads(renderNodes)

        val result = AndroidCompositionResult(
            appliedCount = appliedCount,
            appliedKinds = appliedKinds.sorted(),
            skippedCount = skippedCount,
            skippedKinds = skippedKinds,
            stillImageAssetCount = stillImageNodes.size,
            stillImageAssetLoadedCount = stillImageEvidence.values.count { evidence -> evidence.loaded },
            stillImageAssetMissingCount = missingStillImageNodes.size,
            stillImageAssetMissingKinds = missingStillImageNodes.mapTo(linkedSetOf()) { node -> node.kind },
            stillImageAssetDecodedCount = stillImageEvidence.values.count { evidence -> evidence.loaded && evidence.decodedPixelCount > 0 },
            stillImageAssetDecodedPixelCount = stillImageEvidence.values.sumOf { evidence -> evidence.decodedPixelCount },
            stillImageAssetCompositedCount = stillImageEvidence.values.count { evidence -> evidence.loaded && evidence.compositedPixelCount > 0 },
            stillImageAssetCompositedPixelCount = stillImageEvidence.values.sumOf { evidence -> evidence.compositedPixelCount },
            live2dPoseSummary = live2dPoseSummary,
            vrmPoseSummary = vrmPoseSummary,
            layeredRigSummary = rootEncoderLayeredRigSummary(rigNodeCount, rigAttempt)
        )
        val nextRigState = if (rigStructureKey != null) {
            LayeredRigFilterState(
                glInterface = glInterface,
                structureKey = rigStructureKey,
                filter = rigAttempt?.filter,
                fastPathEligible = !nonRigOverlaySkipped && !hasLive2DOrVrm(renderNodes),
                result = result
            )
        } else {
            null
        }
        synchronized(layeredRigFilterLock) { layeredRigFilterState = nextRigState }
        return result.withVrmCoverage()
    }

    private fun parseLayeredRig(context: Context, node: RenderGraphNode): LayeredRigSourceParse =
        LayeredRigSourcePayload.parse(node.payload, LayeredRigPackageReferencePolicy.packagesRoot(context.filesDir))

    private fun hasLive2DOrVrm(renderNodes: List<RenderGraphNode>): Boolean =
        renderNodes.any { node -> node.kind == "live2d" || node.kind == "vrm" }

    /**
     * Pose/transform-only updates of an attached rig touch no GlInterface method. Any change in structure, in the
     * GlInterface instance, a Live2D/VRM node (which re-reads frames through a full re-apply), a skipped non-rig
     * overlay or an unusable core forces the full clearFilters/addFilter path.
     */
    private fun applyLayeredRigFastPath(
        glInterface: GlInterface,
        renderNodes: List<RenderGraphNode>,
        rigTarget: RenderGraphNode,
        rigParse: LayeredRigSourceParse,
        structureKey: String,
        rigNodeCount: Int,
        outputWidth: Int,
        outputHeight: Int
    ): AndroidCompositionResult? {
        val previous = synchronized(layeredRigFilterLock) { layeredRigFilterState } ?: return null
        if (previous.glInterface !== glInterface || previous.structureKey != structureKey) return null
        if (!previous.fastPathEligible || hasLive2DOrVrm(renderNodes)) return null
        val filter = previous.filter ?: return null
        val core = filter.core
        if (core.isReleased || core.state.status == "failed") return null
        val valid = rigParse as? LayeredRigSourceParse.Valid ?: return null
        core.update(LayeredRigFrameInput(valid.pose, resolveLayeredRigTransform(rigTarget), outputWidth, outputHeight))
        return previous.result.copy(
            layeredRigSummary = rootEncoderLayeredRigSummary(rigNodeCount, LayeredRigFilterAttempt(valid, filter, null))
        )
    }

    private fun createLayeredRigFilter(
        context: Context,
        node: RenderGraphNode,
        parse: LayeredRigSourceParse,
        outputWidth: Int,
        outputHeight: Int
    ): LayeredRigFilterAttempt {
        val valid = when (parse) {
            is LayeredRigSourceParse.Invalid -> return LayeredRigFilterAttempt(parse, null, parse.code)
            is LayeredRigSourceParse.Valid -> parse
        }
        val binding = valid.binding
        val gpuSession = AndroidLayeredRigRuntime.rootEncoderGpuSession()
        AndroidLayeredRigRuntime.rootEncoderGpuFailure(binding, AndroidLayeredRigRuntime.nowMs())?.let { code ->
            return LayeredRigFilterAttempt(valid, null, code)
        }
        val model = AndroidLayeredRigRuntime.modelFor(context, binding, node.id)
            ?: return LayeredRigFilterAttempt(valid, null, null)
        val core = AndroidLayeredRigGlFilterCore(
            gl = AndroidLayeredRigRuntime.filterGl(),
            model = model,
            initialInput = LayeredRigFrameInput(valid.pose, resolveLayeredRigTransform(node), outputWidth, outputHeight),
            nowUs = AndroidLayeredRigRuntime::nowUs,
            onStateChanged = { state -> AndroidLayeredRigRuntime.reportRootEncoderGpuState(gpuSession, binding, state) }
        )
        return LayeredRigFilterAttempt(valid, AndroidLayeredRigFilterRender(core), null)
    }

    private fun rootEncoderLayeredRigSummary(rigNodeCount: Int, attempt: LayeredRigFilterAttempt?): AndroidLayeredRigSummary {
        if (rigNodeCount == 0 || attempt == null) return AndroidLayeredRigSummary()
        val valid = attempt.parse as? LayeredRigSourceParse.Valid
        val evidence = if (valid != null) AndroidLayeredRigRuntime.workerEvidence() else AndroidLayeredRigWorkerEvidence()
        val core = attempt.filter?.core
        val coreState = core?.state
        val (status, code) = when {
            attempt.failureCode != null -> "failed" to attempt.failureCode
            coreState != null -> when (coreState.status) {
                "ready" -> "ready" to "none"
                "failed" -> "failed" to coreState.code
                else -> "loading" to "none"
            }
            evidence.status == "failed" -> "failed" to evidence.failureCode
            else -> "loading" to "none"
        }
        return AndroidLayeredRigSummary(
            sourceCount = rigNodeCount,
            ignoredSourceCount = rigNodeCount - 1,
            status = status,
            renderedSourceCount = if (status == "ready") 1 else 0,
            failureCode = code,
            path = "root-encoder",
            invalidPoseFieldCount = valid?.invalidPoseFields?.size ?: 0,
            renderAttemptCount = evidence.renderAttemptCount,
            renderSuccessCount = evidence.renderSuccessCount,
            coalescedPoseCount = evidence.coalescedPoseCount,
            staleDiscardCount = evidence.staleDiscardCount,
            eglGeneration = core?.eglGeneration ?: 0L
        )
    }

    /** Parse, then submit the pose and take whatever frame is already published. Never waits for the worker. */
    private fun createLayeredRigCanvasOverlay(
        context: Context, node: RenderGraphNode, outgoing: Boolean,
    ): LayeredRigCanvasAttempt {
        val parse = parseLayeredRig(context, node)
        val valid = parse as? LayeredRigSourceParse.Valid ?: return LayeredRigCanvasAttempt(parse, null)
        val source = if (outgoing) null else AndroidLayeredRigRuntime.canvasFrameSource(
            context, valid.binding, valid.pose, node.id,
        )
        val frame = (if (outgoing) AndroidLayeredRigRuntime.canvasSnapshot(valid.binding, node.id) else source?.latestFrame())
            ?: return LayeredRigCanvasAttempt(parse, null)
        val overlay = CanvasOverlayItem(
            bitmap = frame,
            transform = resolveLayeredRigTransform(node),
            fitBitmapToDestination = true,
            rigFrameSource = source
        )
        return LayeredRigCanvasAttempt(parse, overlay)
    }

    private fun resolveLayeredRigTransform(node: RenderGraphNode): ResolvedOverlayTransform {
        val transform = node.transform
        return ResolvedOverlayTransform(
            x = transform.x.finiteOr(0f).coerceIn(0f, 1f),
            y = transform.y.finiteOr(0f).coerceIn(0f, 1f),
            width = transform.width.finiteOr(1f).coerceIn(0.01f, 1f),
            height = transform.height.finiteOr(1f).coerceIn(0.01f, 1f),
            rotation = transform.rotation.finiteOr(0f).coerceIn(-180f, 180f),
            opacity = transform.opacity.finiteOr(0f).coerceIn(0f, 1f)
        )
    }

    private fun Float.finiteOr(fallback: Float): Float = if (isFinite()) this else fallback

    private fun canvasLayeredRigSummary(rigNodeCount: Int, attempt: LayeredRigCanvasAttempt?): AndroidLayeredRigSummary {
        if (rigNodeCount == 0 || attempt == null) return AndroidLayeredRigSummary()
        val parse = attempt.parse
        val valid = parse as? LayeredRigSourceParse.Valid
        val evidence = if (valid != null) AndroidLayeredRigRuntime.workerEvidence() else AndroidLayeredRigWorkerEvidence()
        val (status, code) = when {
            parse is LayeredRigSourceParse.Invalid -> "failed" to parse.code
            attempt.overlay != null -> "ready" to "none"
            evidence.status == "failed" -> "failed" to evidence.failureCode
            else -> "loading" to "none"
        }
        return AndroidLayeredRigSummary(
            sourceCount = rigNodeCount,
            ignoredSourceCount = rigNodeCount - 1,
            status = status,
            renderedSourceCount = if (status == "ready") 1 else 0,
            failureCode = code,
            path = "canvas",
            invalidPoseFieldCount = valid?.invalidPoseFields?.size ?: 0,
            renderAttemptCount = evidence.renderAttemptCount,
            renderSuccessCount = evidence.renderSuccessCount,
            coalescedPoseCount = evidence.coalescedPoseCount,
            staleDiscardCount = evidence.staleDiscardCount,
            eglGeneration = evidence.eglGeneration
        )
    }

    /**
     * Every node's id/kind/order/transform/payload with JSON keys sorted. The live rig contributes neither its
     * transform nor its pose keys, so pose/transform-only changes keep the key stable.
     */
    private fun layeredRigStructureKey(
        renderNodes: List<RenderGraphNode>,
        rigTarget: RenderGraphNode,
        outputWidth: Int,
        outputHeight: Int
    ): String = buildString {
        append(outputWidth).append('x').append(outputHeight)
        renderNodes.forEach { node ->
            val isRig = node === rigTarget
            append('|').append(JSONObject.quote(node.id))
            append(',').append(JSONObject.quote(node.kind))
            append(',').append(node.order)
            if (!isRig) append(',').append(node.transform)
            append(',')
            appendCanonicalJson(node.payload, if (isRig) LayeredRigSourcePayload.POSE_KEYS else emptySet())
        }
    }

    private fun StringBuilder.appendCanonicalJson(value: Any?, excludedKeys: Set<String> = emptySet()) {
        when (value) {
            null, JSONObject.NULL -> append("null")
            is JSONObject -> {
                append('{')
                val keys = value.keys().asSequence().filter { key -> key !in excludedKeys }.sorted().toList()
                keys.forEachIndexed { index, key ->
                    if (index > 0) append(',')
                    append(JSONObject.quote(key)).append(':')
                    appendCanonicalJson(value.opt(key))
                }
                append('}')
            }
            is JSONArray -> {
                append('[')
                for (index in 0 until value.length()) {
                    if (index > 0) append(',')
                    appendCanonicalJson(value.opt(index))
                }
                append(']')
            }
            is String -> append(JSONObject.quote(value))
            else -> append(value.toString())
        }
    }

    private fun createFilter(
        context: Context,
        node: RenderGraphNode,
        stillImageEvidence: MutableMap<String, AndroidStillImageAssetEvidence>,
        pngTuberMotion: PngTuberMotion?
    ): RootEncoderFilterItem? {
        return when (node.kind) {
            "pngtuber" -> createPngTuberFilter(context, node, stillImageEvidence, requireNotNull(pngTuberMotion))
            "vrm" -> createVrmFilter(node)
            "live2d" -> createLive2DFilter(context, node)?.let { filter -> RootEncoderFilterItem(filter) }
            "text" -> createTextFilter(node)?.let { filter -> RootEncoderFilterItem(filter) }
            "chat" -> createChatFilter(node)?.let { filter -> RootEncoderFilterItem(filter) }
            "solid" -> RootEncoderFilterItem(createSolidFilter(node))
            "image" -> createImageFilter(context, node, stillImageEvidence)?.let { filter -> RootEncoderFilterItem(filter) }
            else -> null
        }
    }

    private fun createVrmFilter(node: RenderGraphNode): RootEncoderFilterItem? {
        val frame = AndroidVrmRenderer.displayFrame(node.id, node.payload.optString("modelUri")) ?: return null
        if (Build.VERSION.SDK_INT >= 26 && frame.bitmap.config == Bitmap.Config.HARDWARE) return null
        // The filter recycles the bitmap on upload. Never hand over the cached original.
        val copy = frame.bitmap.copy(Bitmap.Config.ARGB_8888, false) ?: return null
        return RootEncoderFilterItem(ImageObjectFilterRender().apply { setImage(copy) }, vrmFrame = frame)
    }

    private fun adoptVrmSources(context: Context, sources: List<AndroidVrmSourceReference>, hardwareCanvas: Boolean = false) {
        AndroidVrmRenderer.retainSources(sources)
        for (source in sources) {
            AndroidVrmRenderer.frameFor(context, source.id, source.modelUri, source.poseJson, hardwareCanvas)
        }
    }

    private fun createLive2DFilter(context: Context, node: RenderGraphNode): ImageObjectFilterRender? {
        val bitmap = createLive2DBitmap(context, node) ?: return null
        // RootEncoder recycles the bitmap it uploads, so the filter needs its own copy.
        val filterBitmap = bitmap.copy(Bitmap.Config.ARGB_8888, false) ?: return null
        return ImageObjectFilterRender().apply {
            setImage(filterBitmap)
        }
    }

    private fun createLive2DBitmap(context: Context, node: RenderGraphNode): Bitmap? =
        AndroidLive2DRenderer.frameFor(
            context = context,
            sourceId = node.id,
            modelJsonUri = node.payload.optString("modelJsonUri"),
            poseJson = node.payload.optString("live2dRuntimePoseJson")
        )

    private fun createPngTuberFilter(
        context: Context,
        node: RenderGraphNode,
        stillImageEvidence: MutableMap<String, AndroidStillImageAssetEvidence>,
        motion: PngTuberMotion
    ): RootEncoderFilterItem {
        val bitmap = createPngTuberBitmap(context, node, stillImageEvidence, motion)
        val filter = ImageObjectFilterRender().apply {
            setImage(bitmap)
        }
        return RootEncoderFilterItem(
            filter = filter,
            aspectFitSourceWidth = bitmap.width,
            aspectFitSourceHeight = bitmap.height
        )
    }

    private fun createPngTuberBitmap(
        context: Context,
        node: RenderGraphNode,
        stillImageEvidence: MutableMap<String, AndroidStillImageAssetEvidence>,
        motion: PngTuberMotion
    ): Bitmap {
        val sourceBitmap = createPngTuberSourceBitmap(context, node, stillImageEvidence)
            ?: createFallbackPngTuberBitmap(node, motion)
        return createIllustrationRigBitmap(sourceBitmap, motion)
    }

    private fun createPngTuberSourceBitmap(
        context: Context,
        node: RenderGraphNode,
        stillImageEvidence: MutableMap<String, AndroidStillImageAssetEvidence>
    ): Bitmap? {
        val imageUri = node.payload.optString("imageUri").trim()
        val loadedBitmap = if (imageUri.isNotEmpty()) {
            loadBitmap(context, imageUri)
        } else {
            null
        }
        recordStillImageAssetEvidence(stillImageEvidence, node, loadedBitmap)
        return loadedBitmap
    }

    private fun createTextFilter(node: RenderGraphNode): ImageObjectFilterRender? {
        createCaptionPlayback(node)?.let { playback ->
            return if (playback.firstAvailableFrame != null) AndroidCaptionImageFilter(playback) else null
        }
        val bitmap = createTextBitmap(node) ?: return null
        return ImageObjectFilterRender().apply {
            setImage(bitmap)
        }
    }

    private var chatArrivals = emptyMap<String, Map<String, Long>>()
    // Retired canvas compositions can be collected immediately, including pinned fades.
    private val canvasChatFrames = java.util.WeakHashMap<Bitmap, Unit>()

    private fun prepareChat(nodes: List<RenderGraphNode>, outgoing: Boolean) {
        val now = System.currentTimeMillis()
        val next = mutableMapOf<String, Map<String, Long>>()
        for (node in nodes) {
            if (node.kind != "chat") continue
            val model = ChatOverlayPayloadParser.parse(node.payload) ?: continue
            node.chatModel = model
            node.chatStarts = ChatOverlayArrivalTracker.observe(chatArrivals[node.id].orEmpty(), model.messages, now)
            next[node.id] = node.chatStarts
        }
        if (!outgoing) chatArrivals = next
    }

    private fun createChatFilter(node: RenderGraphNode): ImageObjectFilterRender? {
        val frames = createChatPlayback(node) ?: run {
            val bitmap = createChatBitmap(node) ?: return null
            return ImageObjectFilterRender().apply { setImage(bitmap) }
        }
        if (frames.playback.firstAvailableFrame == null) return null
        return AndroidCaptionImageFilter(frames.playback, frames.owned)
    }

    private fun createChatBitmap(node: RenderGraphNode, now: Long = System.currentTimeMillis()): Bitmap? =
        ChatOverlayBitmapRenderer.render(node.payload, node.chatModel, now, node.chatStarts)

    private class ChatFrames(val playback: AndroidCaptionPlayback<Bitmap>, val owned: MutableList<Bitmap>)

    private fun createChatPlayback(node: RenderGraphNode): ChatFrames? {
        val model = node.chatModel ?: return null
        val now = System.currentTimeMillis()
        val clock = SystemClock.elapsedRealtime()
        val boundaries = ChatOverlayAnimationPlan.stageBoundaries(model, node.chatStarts, now)
        if (boundaries.isEmpty()) return null
        // Reserve the settled image first. No sixth allocation is needed on failure.
        val final = createChatBitmap(node, boundaries.last()) ?: run {
            // A transient allocation failure may still allow one static retry.
            val retry = createChatBitmap(node, boundaries.last())
            return ChatFrames(AndroidCaptionPlayback(emptyList(), retry), listOfNotNull(retry).toMutableList())
        }
        val stages = mutableListOf<AndroidCaptionPlayback.Stage<Bitmap>>()
        val owned = mutableListOf(final)
        var time = now
        for (boundary in boundaries) {
            val bitmap = createChatBitmap(node, time)
            if (bitmap == null) {
                stages.forEach { it.frame?.recycle() }
                return ChatFrames(AndroidCaptionPlayback(emptyList(), final), mutableListOf(final))
            }
            owned.add(bitmap)
            stages.add(AndroidCaptionPlayback.Stage(clock + (boundary - now), bitmap))
            time = boundary
        }
        return ChatFrames(AndroidCaptionPlayback(stages, final), owned)
    }

    private fun createSolidFilter(node: RenderGraphNode): ImageObjectFilterRender {
        val bitmap = createSolidBitmap(node)
        return ImageObjectFilterRender().apply {
            setImage(bitmap)
        }
    }

    private fun createSolidBitmap(node: RenderGraphNode): Bitmap {
        val color = parseColor(node.payload.optString("color"), Color.TRANSPARENT)
        return Bitmap.createBitmap(64, 64, Bitmap.Config.ARGB_8888).apply {
            eraseColor(color)
        }
    }

    private fun createImageFilter(
        context: Context,
        node: RenderGraphNode,
        stillImageEvidence: MutableMap<String, AndroidStillImageAssetEvidence>
    ): ImageObjectFilterRender? {
        val bitmap = createImageBitmap(context, node, stillImageEvidence) ?: return null
        return ImageObjectFilterRender().apply {
            setImage(bitmap)
        }
    }

    private fun createImageBitmap(
        context: Context,
        node: RenderGraphNode,
        stillImageEvidence: MutableMap<String, AndroidStillImageAssetEvidence>
    ): Bitmap? {
        val uri = node.payload.optString("uri").trim()
        if (uri.isEmpty()) {
            recordStillImageAssetEvidence(stillImageEvidence, node, null)
            return null
        }

        val bitmap = loadBitmap(context, uri)
        recordStillImageAssetEvidence(stillImageEvidence, node, bitmap)
        if (bitmap == null) {
            return null
        }
        return bitmap
    }

    private fun applyTransform(
        filterItem: RootEncoderFilterItem,
        node: RenderGraphNode,
        pngTuberMotion: PngTuberMotion?,
        outputWidth: Int,
        outputHeight: Int
    ) {
        val baseTransform = resolveOverlayTransform(node, pngTuberMotion)
        val resolved = if (filterItem.aspectFitSourceWidth > 0 && filterItem.aspectFitSourceHeight > 0) {
            AvatarIllustrationCanvasGeometry.aspectFitOverlayTransform(
                sourceWidth = filterItem.aspectFitSourceWidth,
                sourceHeight = filterItem.aspectFitSourceHeight,
                outputWidth = outputWidth,
                outputHeight = outputHeight,
                transform = baseTransform
            ) ?: baseTransform
        } else {
            baseTransform
        }
        val filter = filterItem.filter
        filter.setScale(
            resolved.width * 100f,
            resolved.height * 100f
        )
        filter.setPosition(
            resolved.x * 100f,
            resolved.y * 100f
        )
        filter.setRotation(resolved.rotation.roundToInt())
        filter.setAlpha(resolved.opacity)
    }

    private fun createCanvasOverlay(
        context: Context,
        node: RenderGraphNode,
        stillImageEvidence: MutableMap<String, AndroidStillImageAssetEvidence>,
        outgoing: Boolean
    ): CanvasOverlayItem? {
        val pngTuberMotion = if (node.kind == "pngtuber") parsePngTuberMotion(node) else null
        val transform = resolveOverlayTransform(node, pngTuberMotion)
        if (node.kind == "vrm") {
            val frame = if (outgoing) {
                AndroidVrmRenderer.pinForFade(node.id, node.payload.optString("modelUri"))
            } else {
                AndroidVrmRenderer.displayFrame(node.id, node.payload.optString("modelUri"))
            } ?: return null
            return CanvasOverlayItem(frame.bitmap, transform, vrmFrame = frame)
        }
        if (node.kind == "pngtuber") {
            val motion = requireNotNull(pngTuberMotion)
            val bitmap = createPngTuberSourceBitmap(context, node, stillImageEvidence)
                ?: createFallbackPngTuberBitmap(node, motion)
            val deformation = createCanvasPngTuberDeformation(bitmap, motion)
            return CanvasOverlayItem(bitmap, transform, deformation, fitBitmapToDestination = true)
        }
        if (node.kind == "text") {
            createCaptionPlayback(node)?.let { playback ->
                val bitmap = playback.firstAvailableFrame ?: return null
                return CanvasOverlayItem(bitmap, transform, captionPlayback = playback)
            }
        }
        if (node.kind == "chat") {
            createChatPlayback(node)?.let { frames ->
                frames.owned.forEach { canvasChatFrames[it] = Unit }
                return CanvasOverlayItem(frames.playback.firstAvailableFrame ?: return null, transform,
                    captionPlayback = frames.playback)
            }
        }
        val bitmap = createCanvasBitmap(context, node, stillImageEvidence) ?: return null
        if (node.kind == "chat") canvasChatFrames[bitmap] = Unit
        return CanvasOverlayItem(bitmap, transform)
    }

    private fun createCanvasBitmap(
        context: Context,
        node: RenderGraphNode,
        stillImageEvidence: MutableMap<String, AndroidStillImageAssetEvidence>
    ): Bitmap? =
        when (node.kind) {
            "live2d" -> createLive2DBitmap(context, node)
            "text" -> createTextBitmap(node)
            "chat" -> createChatBitmap(node)
            "solid" -> createSolidBitmap(node)
            "image" -> createImageBitmap(context, node, stillImageEvidence)
            else -> null
        }

    private fun createCaptionPlayback(node: RenderGraphNode): AndroidCaptionPlayback<Bitmap>? {
        if (node.payload.optString("contentSource") != "runtime-caption") return null
        val json = node.payload.optString("captionPlaybackJson")
        if (json.isEmpty()) return null
        val timing = runCatching { JSONObject(json) }.getOrNull() ?: return null
        val stages = timing.optJSONArray("stages") ?: return null
        if (stages.length() !in 1..4) return null
        val wallMillis = System.currentTimeMillis()
        val elapsedMillis = SystemClock.elapsedRealtime()
        val frames = mutableListOf<AndroidCaptionPlayback.Stage<Bitmap>>()
        var previousDeadline = 0L
        for (index in 0 until stages.length()) {
            val stage = stages.optJSONObject(index) ?: return null
            val deadline = stage.optLong("expiresAtMs", 0L)
            if (deadline <= previousDeadline || !stage.has("text")) return null
            previousDeadline = deadline
            if (deadline > wallMillis) {
                val remaining = (deadline - wallMillis).coerceAtMost(30_000L)
                frames.add(AndroidCaptionPlayback.Stage(
                    elapsedMillis + remaining,
                    createTextBitmap(node, stage.optString("text"))
                ))
            }
        }
        return AndroidCaptionPlayback(frames, createTextBitmap(node, timing.optString("finalText")))
    }

    private fun createTextBitmap(node: RenderGraphNode, value: String = node.payload.optString("text")): Bitmap? {
        val text = value.trim()
        if (text.isEmpty()) {
            return null
        }

        val mode = node.payload.optString("mode", "label")
        val contentSource = node.payload.optString("contentSource", "manual")
        val isSubtitleLike = mode == "subtitle" || mode == "caption" || contentSource == "runtime-caption"
        val maxLines = node.payload.optInt("maxLines", if (isSubtitleLike) 2 else 1).coerceIn(1, 4)
        val bitmapHeight = if (isSubtitleLike) 280 else 220
        val bitmap = Bitmap.createBitmap(960, bitmapHeight, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        val backgroundOpacity = node.payload.optDouble("backgroundOpacity", 0.0).toFloat().coerceIn(0f, 1f)
        if (backgroundOpacity > 0f) {
            val backgroundColor = parseColor(node.payload.optString("backgroundColor"), Color.BLACK)
            paint.color = Color.argb(
                (backgroundOpacity * 255f).roundToInt(),
                Color.red(backgroundColor),
                Color.green(backgroundColor),
                Color.blue(backgroundColor)
            )
            canvas.drawRoundRect(RectF(0f, 0f, 960f, bitmapHeight.toFloat()), 28f, 28f, paint)
        }

        paint.textSize = node.payload.optDouble("fontSize", 36.0).toFloat().coerceIn(8f, 220f)
        paint.isFakeBoldText = true
        paint.setShadowLayer(6f, 0f, 3f, Color.argb(210, 0, 0, 0))
        val align = node.payload.optString("align", "center")
        paint.textAlign = when (align) {
            "left" -> Paint.Align.LEFT
            "right" -> Paint.Align.RIGHT
            else -> Paint.Align.CENTER
        }
        val x = when (paint.textAlign) {
            Paint.Align.LEFT -> 30f
            Paint.Align.RIGHT -> 930f
            else -> 480f
        }
        val maxWidth = 900f
        val lines = text
            .split("\n")
            .map { line -> line.trim() }
            .filter { line -> line.isNotEmpty() }
            .flatMap { line -> wrapTextLine(line, paint, maxWidth) }
            .take(maxLines)
            .ifEmpty { listOf(text.take(240)) }
        val lineHeight = paint.textSize * 1.16f
        var baseline = (bitmapHeight - lineHeight * (lines.size - 1)) * 0.5f - (paint.descent() + paint.ascent()) * 0.5f
        val fillColor = parseColor(node.payload.optString("color"), Color.WHITE)
        val outlineWidth = node.payload.optDouble("outlineWidth", 0.0).toFloat().coerceIn(0f, 12f)
        lines.forEach { line ->
            val displayLine = ellipsize(line.take(240), paint, maxWidth)
            if (outlineWidth > 0f) {
                paint.style = Paint.Style.STROKE
                paint.strokeWidth = outlineWidth
                paint.color = parseColor(node.payload.optString("outlineColor"), Color.BLACK)
                canvas.drawText(displayLine, x, baseline, paint)
            }
            paint.style = Paint.Style.FILL
            paint.strokeWidth = 0f
            paint.color = fillColor
            canvas.drawText(displayLine, x, baseline, paint)
            baseline += lineHeight
        }
        return bitmap
    }

    private fun resolveOverlayTransform(
        node: RenderGraphNode,
        pngTuberMotion: PngTuberMotion?
    ): ResolvedOverlayTransform {
        val transform = node.transform
        val isPngTuber = node.kind == "pngtuber"
        val motion = if (isPngTuber) requireNotNull(pngTuberMotion) else PngTuberMotion()
        val width = transform.width.coerceIn(0.01f, 1f)
        val height = transform.height.coerceIn(0.01f, 1f)
        val scaledWidth = (width * motion.scaleX).coerceIn(0.01f, 1f)
        val scaledHeight = (height * motion.scaleY).coerceIn(0.01f, 1f)
        val centeredX = transform.x + motion.offsetX + (width - scaledWidth) * 0.5f
        val centeredY = transform.y + motion.offsetY + (height - scaledHeight) * 0.5f

        return ResolvedOverlayTransform(
            x = centeredX.coerceIn(0f, 1f),
            y = centeredY.coerceIn(0f, 1f),
            width = scaledWidth,
            height = scaledHeight,
            rotation = (transform.rotation + motion.rotation).coerceIn(-180f, 180f),
            opacity = transform.opacity.coerceIn(0f, 1f)
        )
    }

    class CanvasComposition internal constructor(
        result: AndroidCompositionResult,
        private val overlays: List<CanvasOverlayItem>,
        private val vrmSources: List<AndroidVrmSourceReference> = emptyList(),
        private val overlaySources: List<AndroidVrmSourceReference> = emptyList(),
        private val visibleVrmCount: Int = 0
    ) {
        private val prepared = result
        val result = prepared.withVrmCoverage()
        internal val hasOutgoingFrames get() =
            overlays.count { it.vrmFrame != null && it.transform.opacity > 0f } == visibleVrmCount

        internal fun adopt(context: Context) {
            if (!result.parseFailed) adoptVrmSources(context, overlaySources, hardwareCanvas = true)
        }

        internal fun postedResult(posted: List<AndroidVrmFrame>): AndroidCompositionResult {
            if (vrmSources.isEmpty() || posted.isEmpty()) return result
            val evidence = AndroidVrmRenderer.evidenceFor(vrmSources, posted)
            val summary = prepared.vrmPoseSummary
            val bones = evidence.appliedBoneCount.coerceAtMost(summary.poseBoneCount)
            val expressions = evidence.appliedExpressionCount.coerceAtMost(summary.poseExpressionCount)
            return prepared.copy(vrmPoseSummary = summary.copy(
                rendererStatus = evidence.status,
                modelLoadedCount = evidence.modelLoadedCount,
                renderedSourceCount = evidence.renderedSourceCount,
                renderMissingCount = evidence.renderMissingCount,
                renderFailureCount = maxOf(summary.renderFailureCount, evidence.renderFailureCount),
                poseBoneAppliedCount = bones,
                poseBoneUnsupportedCount = summary.poseBoneCount - bones,
                poseExpressionAppliedCount = expressions,
                poseExpressionUnsupportedCount = summary.poseExpressionCount - expressions
            )).withVrmCoverage()
        }

        private val screenPaint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.DITHER_FLAG)
        private val overlayPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG or Paint.DITHER_FLAG)

        fun draw(
            canvas: Canvas,
            screenBitmap: Bitmap?,
            screenSource: Rect?,
            targetWidth: Int,
            targetHeight: Int,
            globalAlpha: Float = 1f
        ) {
            drawAndCollect(canvas, screenBitmap, screenSource, targetWidth, targetHeight, globalAlpha)
        }

        internal fun drawAndCollect(
            canvas: Canvas,
            screenBitmap: Bitmap?,
            screenSource: Rect?,
            targetWidth: Int,
            targetHeight: Int,
            globalAlpha: Float
        ): List<AndroidVrmFrame> {
            val normalizedAlpha = globalAlpha.coerceIn(0f, 1f)
            if ((normalizedAlpha * 255f).roundToInt() == 0) return emptyList()
            val drawn = mutableListOf<AndroidVrmFrame>()
            val alphaLayer = if (normalizedAlpha < 1f) {
                canvas.saveLayerAlpha(
                    0f,
                    0f,
                    targetWidth.toFloat(),
                    targetHeight.toFloat(),
                    (normalizedAlpha * 255f).roundToInt().coerceIn(0, 255)
                )
            } else {
                null
            }
            try {
                canvas.drawColor(Color.BLACK)
                if (screenBitmap != null) {
                    val source = screenSource ?: Rect(0, 0, screenBitmap.width, screenBitmap.height)
                    AndroidVideoAspectFit.destinationRect(
                        sourceWidth = source.width(),
                        sourceHeight = source.height(),
                        targetWidth = targetWidth,
                        targetHeight = targetHeight
                    )?.let { destination ->
                        canvas.drawBitmap(
                            screenBitmap,
                            source,
                            RectF(
                                destination.left,
                                destination.top,
                                destination.right,
                                destination.bottom
                            ),
                            screenPaint
                        )
                    }
                }

                val frameTime = SystemClock.elapsedRealtime()
                overlays.forEach { overlay ->
                    val rigSource = overlay.rigFrameSource
                    if (rigSource != null) {
                        drawOverlay(canvas, overlay, rigSource, targetWidth, targetHeight)
                        return@forEach
                    }
                    val playback = overlay.captionPlayback
                    val bitmap = if (playback == null) overlay.bitmap else playback.frameAt(frameTime) ?: return@forEach
                    val transform = overlay.transform
                    val left = transform.x * targetWidth
                    val top = transform.y * targetHeight
                    val right = left + transform.width * targetWidth
                    val bottom = top + transform.height * targetHeight
                    val destination = overlay.destinationRect
                    destination.set(left, top, right, bottom)
                    val contentDestination = if (overlay.fitBitmapToDestination) {
                        val fitted = AvatarIllustrationCanvasGeometry.aspectFitContentRect(
                            sourceWidth = overlay.bitmap.width,
                            sourceHeight = overlay.bitmap.height,
                            destinationLeft = destination.left,
                            destinationTop = destination.top,
                            destinationRight = destination.right,
                            destinationBottom = destination.bottom
                        ) ?: return@forEach
                        overlay.contentDestinationRect.apply {
                            set(fitted.left, fitted.top, fitted.right, fitted.bottom)
                        }
                    } else {
                        destination
                    }
                    overlayPaint.alpha = (transform.opacity * 255f).roundToInt().coerceIn(0, 255)
                    val saveCount = canvas.save()
                    try {
                        canvas.rotate(transform.rotation, destination.centerX(), destination.centerY())
                        if (overlay.vrmFrame != null && Build.VERSION.SDK_INT >= 26 && bitmap.config == Bitmap.Config.HARDWARE) {
                            if (!canvas.isHardwareAccelerated) return@forEach
                            // GLES row zero is the bottom row. Filament flips only CPU readbacks.
                            canvas.scale(1f, -1f, contentDestination.centerX(), contentDestination.centerY())
                        }
                        drawCanvasOverlay(canvas, overlay, bitmap, contentDestination)
                        overlay.vrmFrame?.let { frame ->
                            if (overlayPaint.alpha > 0 && !contentDestination.isEmpty &&
                                !outsideClip(canvas, contentDestination)
                            ) drawn.add(frame)
                        }
                    } finally {
                        canvas.restoreToCount(saveCount)
                    }
                }
            } finally {
                overlayPaint.alpha = 255
                alphaLayer?.let(canvas::restoreToCount)
            }
            return drawn
        }

        @Suppress("DEPRECATION")
        private fun outsideClip(canvas: Canvas, destination: RectF): Boolean =
            if (Build.VERSION.SDK_INT >= 30) canvas.quickReject(destination)
            else canvas.quickReject(destination, Canvas.EdgeType.AA)

        private fun drawOverlay(
            canvas: Canvas,
            overlay: CanvasOverlayItem,
            rigSource: LayeredRigFrameSource<Bitmap>,
            targetWidth: Int,
            targetHeight: Int
        ) {
            val transform = overlay.transform
            val opacity = transform.opacity
            if (!opacity.isFinite() || opacity <= 0f) return
            try {
                // Read the latest published frame at draw time.
                val bitmap = rigSource.latestFrame() ?: return
                val left = transform.x * targetWidth
                val top = transform.y * targetHeight
                val right = left + transform.width * targetWidth
                val bottom = top + transform.height * targetHeight
                val destination = overlay.destinationRect
                destination.set(left, top, right, bottom)
                val contentDestination = if (overlay.fitBitmapToDestination) {
                    val fitted = AvatarIllustrationCanvasGeometry.aspectFitContentRect(
                        sourceWidth = bitmap.width,
                        sourceHeight = bitmap.height,
                        destinationLeft = destination.left,
                        destinationTop = destination.top,
                        destinationRight = destination.right,
                        destinationBottom = destination.bottom
                    ) ?: return
                    overlay.contentDestinationRect.apply {
                        set(fitted.left, fitted.top, fitted.right, fitted.bottom)
                    }
                } else {
                    destination
                }
                overlayPaint.alpha = (opacity.coerceIn(0f, 1f) * 255f).roundToInt()
                val saveCount = canvas.save()
                try {
                    canvas.rotate(transform.rotation, destination.centerX(), destination.centerY())
                    drawCanvasOverlay(canvas, overlay, bitmap, contentDestination)
                } finally {
                    canvas.restoreToCount(saveCount)
                }
            } catch (_: Exception) {
                // Skip this rig frame; the next frame tries again.
            }
        }

        private fun drawCanvasOverlay(canvas: Canvas, overlay: CanvasOverlayItem, bitmap: Bitmap, destination: RectF) {
            when (val deformation = overlay.pngTuberDeformation) {
                is CanvasPngTuberMeshDeformation -> drawMeshOverlay(canvas, overlay.bitmap, destination, deformation)
                is CanvasPngTuberSliceDeformation -> drawSliceOverlay(
                    canvas,
                    overlay.bitmap,
                    destination,
                    deformation,
                    overlay.sliceShader ?: deformation.bitmapShader
                )
                null -> canvas.drawBitmap(bitmap, null, destination, overlayPaint)
            }
        }

        private fun drawMeshOverlay(
            canvas: Canvas,
            bitmap: Bitmap,
            destination: RectF,
            deformation: CanvasPngTuberMeshDeformation
        ) {
            val mapped = AvatarIllustrationCanvasGeometry.mapMeshVertices(
                normalizedVertices = deformation.normalizedVertices,
                meshColumns = deformation.columns,
                meshRows = deformation.rows,
                destinationLeft = destination.left,
                destinationTop = destination.top,
                destinationRight = destination.right,
                destinationBottom = destination.bottom,
                outputVertices = deformation.canvasVertices
            )
            if (!mapped) {
                canvas.drawBitmap(bitmap, null, destination, overlayPaint)
                return
            }
            canvas.clipRect(destination)
            canvas.drawBitmapMesh(
                bitmap,
                deformation.columns,
                deformation.rows,
                deformation.canvasVertices,
                0,
                null,
                0,
                overlayPaint
            )
        }

        private fun drawSliceOverlay(
            canvas: Canvas,
            bitmap: Bitmap,
            destination: RectF,
            deformation: CanvasPngTuberSliceDeformation,
            shader: Shader
        ) {
            val destinationWidth = destination.width()
            val destinationHeight = destination.height()
            if (destinationWidth <= 0f || destinationHeight <= 0f) return
            val mapped = AvatarIllustrationCanvasGeometry.mapSliceVertices(
                normalizedVertices = deformation.normalizedDestinationVertices,
                destinationLeft = destination.left,
                destinationTop = destination.top,
                destinationRight = destination.right,
                destinationBottom = destination.bottom,
                outputVertices = deformation.canvasVertices
            )
            if (!mapped) {
                canvas.drawBitmap(bitmap, null, destination, overlayPaint)
                return
            }
            canvas.clipRect(destination)
            val previousShader = overlayPaint.shader
            val previousAlpha = overlayPaint.alpha
            try {
                overlayPaint.shader = shader
                overlayPaint.alpha = 255
                canvas.drawVertices(
                    Canvas.VertexMode.TRIANGLES,
                    deformation.canvasVertices.size,
                    deformation.canvasVertices,
                    0,
                    deformation.sourceTextureVertices,
                    0,
                    null,
                    0,
                    null,
                    0,
                    0,
                    overlayPaint
                )
            } finally {
                overlayPaint.shader = previousShader
                overlayPaint.alpha = previousAlpha
            }
        }
    }

    private fun parsePngTuberMotion(node: RenderGraphNode): PngTuberMotion {
        val headYaw = node.payload.optDouble("headYaw", 0.0).toFloat().coerceIn(-1f, 1f)
        val headPitch = node.payload.optDouble("headPitch", 0.0).toFloat().coerceIn(-1f, 1f)
        val headRoll = node.payload.optDouble("headRoll", 0.0).toFloat().coerceIn(-1f, 1f)
        val bodyLean = node.payload.optDouble("bodyLean", 0.0).toFloat().coerceIn(-1f, 1f)
        val breathing = node.payload.optDouble("breathing", 0.0).toFloat().coerceIn(-1f, 1f)
        val bodyBounce = node.payload.optDouble("bodyBounce", 0.0).toFloat().coerceIn(-1f, 1f)
        val depthTilt = node.payload.optDouble("depthTilt", 0.0).toFloat().coerceIn(0f, 1f)
        val meshWarp = node.payload.optDouble("meshWarp", 0.0).toFloat().coerceIn(-1f, 1f)
        val blink = node.payload.optDouble("blink", 0.0).toFloat().coerceIn(0f, 1f)
        val eyeSquint = node.payload.optDouble("eyeSquint", 0.0).toFloat().coerceIn(0f, 1f)
        val leftEyeSquint = node.payload.optDouble("leftEyeSquint", eyeSquint.toDouble()).toFloat().coerceIn(0f, 1f)
        val rightEyeSquint = node.payload.optDouble("rightEyeSquint", eyeSquint.toDouble()).toFloat().coerceIn(0f, 1f)
        val sliceEyeSquint = if (node.payload.has("eyeSquint")) {
            eyeSquint
        } else {
            (leftEyeSquint + rightEyeSquint) * 0.5f
        }
        val mouthOpen = node.payload.optDouble("mouthOpen", 0.0).toFloat().coerceIn(0f, 1f)
        val mouthDeform = node.payload.optDouble("mouthDeform", 0.0).toFloat().coerceIn(0f, 1f)
        val expressions = AvatarIllustrationCanvasGeometry.resolveEffectiveExpressions(
            blink = blink,
            eyeSquint = sliceEyeSquint,
            leftEyeSquint = leftEyeSquint,
            rightEyeSquint = rightEyeSquint,
            mouthOpen = mouthOpen,
            mouthDeform = mouthDeform
        )
        val hairSway = node.payload.optDouble("hairSway", 0.0).toFloat().coerceIn(-1f, 1f)
        val shoulderSway = node.payload.optDouble("shoulderSway", 0.0).toFloat().coerceIn(-1f, 1f)
        val rig = parsePngTuberRig(node)
        return PngTuberMotion(
            offsetX = node.payload.optDouble("headX", 0.0).toFloat().coerceIn(-1f, 1f) * 0.025f,
            offsetY = (node.payload.optDouble("headY", 0.0).toFloat().coerceIn(-1f, 1f) + breathing - bodyBounce) * 0.025f,
            rotation = bodyLean * 10f + headRoll * 10f + headYaw * 4f,
            scaleX = (1f - abs(headYaw) * 0.08f - depthTilt * 0.04f).coerceIn(0.84f, 1.02f),
            scaleY = (1f - abs(headPitch) * 0.04f + breathing * 0.5f + expressions.mouthDeform * 0.014f).coerceIn(0.9f, 1.05f),
            depthTilt = depthTilt,
            meshWarp = meshWarp,
            eyeSquint = expressions.eyeSquint,
            leftEyeSquint = expressions.leftEyeSquint,
            rightEyeSquint = expressions.rightEyeSquint,
            mouthDeform = expressions.mouthDeform,
            hairSway = hairSway,
            shoulderSway = shoulderSway,
            rig = rig
        )
    }

    private fun parsePngTuberRig(node: RenderGraphNode): PngTuberRig =
        PngTuberRig(
            deformationMode = if (node.payload.optString("rigDeformationMode", "slices-v1") == "mesh-v1") {
                "mesh-v1"
            } else {
                "slices-v1"
            },
            meshColumns = node.payload.optInt("rigMeshColumns", 8).coerceIn(4, 16),
            meshRows = node.payload.optInt("rigMeshRows", 16).coerceIn(8, 32),
            faceCenterX = node.payload.optDouble("rigFaceCenterX", 0.5).toFloat().coerceIn(0.05f, 0.95f),
            faceCenterY = node.payload.optDouble("rigFaceCenterY", 0.42).toFloat().coerceIn(0.15f, 0.85f),
            faceRange = node.payload.optDouble("rigFaceRange", 0.34).toFloat().coerceIn(0.08f, 0.6f),
            hairLineY = node.payload.optDouble("rigHairLineY", 0.34).toFloat().coerceIn(0.05f, 0.55f),
            shoulderLineY = node.payload.optDouble("rigShoulderLineY", 0.62).toFloat().coerceIn(0.45f, 0.95f),
            leftEyeX = node.payload.optDouble("rigLeftEyeX", 0.42).toFloat().coerceIn(0.05f, 0.95f),
            rightEyeX = node.payload.optDouble("rigRightEyeX", 0.58).toFloat().coerceIn(0.05f, 0.95f),
            eyeLineY = node.payload.optDouble("rigEyeLineY", 0.35).toFloat().coerceIn(0.12f, 0.65f),
            mouthCenterX = node.payload.optDouble("rigMouthCenterX", 0.5).toFloat().coerceIn(0.05f, 0.95f),
            mouthLineY = node.payload.optDouble("rigMouthLineY", 0.5).toFloat().coerceIn(0.25f, 0.85f),
            sliceCount = node.payload.optInt("rigSliceCount", 24).coerceIn(12, 40)
        )

    private fun createFallbackPngTuberBitmap(node: RenderGraphNode, motion: PngTuberMotion): Bitmap {
        val bitmap = Bitmap.createBitmap(720, 960, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        val expression = node.payload.optString("expression", "neutral")
        val bodyColor = when (expression) {
            "happy" -> Color.rgb(34, 197, 94)
            "angry" -> Color.rgb(251, 113, 133)
            "surprised" -> Color.rgb(56, 189, 248)
            else -> Color.rgb(139, 92, 246)
        }

        paint.color = Color.argb(235, 45, 212, 191)
        canvas.drawRoundRect(RectF(190f, 540f, 530f, 900f), 150f, 110f, paint)
        paint.color = bodyColor
        canvas.drawOval(RectF(135f, 135f, 585f, 610f), paint)
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = 10f
        paint.color = Color.argb(220, 248, 250, 252)
        canvas.drawOval(RectF(135f, 135f, 585f, 610f), paint)
        paint.style = Paint.Style.FILL

        paint.color = Color.rgb(248, 250, 252)
        val eyeClose = motion.eyeSquint
        val eyeHeight = (42f * (1f - eyeClose)).coerceAtLeast(5f)
        val rig = motion.rig
        val leftEyeCenterX = 720f * rig.leftEyeX
        val rightEyeCenterX = 720f * rig.rightEyeX
        val eyeCenterY = 960f * rig.eyeLineY
        canvas.drawOval(RectF(leftEyeCenterX - 25f, eyeCenterY - eyeHeight / 2f, leftEyeCenterX + 25f, eyeCenterY + eyeHeight / 2f), paint)
        canvas.drawOval(RectF(rightEyeCenterX - 25f, eyeCenterY - eyeHeight / 2f, rightEyeCenterX + 25f, eyeCenterY + eyeHeight / 2f), paint)

        paint.color = Color.rgb(24, 24, 31)
        val mouthLevel = motion.mouthDeform
        val mouthHeight = 18f + mouthLevel * 86f
        val mouthCenterX = 720f * rig.mouthCenterX
        val mouthCenterY = 960f * rig.mouthLineY
        canvas.drawOval(RectF(mouthCenterX - 40f, mouthCenterY - mouthHeight / 2f, mouthCenterX + 40f, mouthCenterY + mouthHeight / 2f), paint)

        paint.color = Color.argb(210, 248, 250, 252)
        paint.textAlign = Paint.Align.CENTER
        paint.textSize = 42f
        canvas.drawText("PNGTuber", 360f, 930f, paint)

        return bitmap
    }

    private fun createIllustrationRigBitmap(bitmap: Bitmap, motion: PngTuberMotion): Bitmap {
        if (illustrationRigIntensity(motion) < 0.01f) {
            return bitmap
        }

        return if (motion.rig.deformationMode == "mesh-v1") {
            createIllustrationMeshBitmap(bitmap, motion)
        } else {
            createIllustrationSliceBitmap(bitmap, motion)
        }
    }

    private fun createCanvasPngTuberDeformation(
        bitmap: Bitmap,
        motion: PngTuberMotion
    ): CanvasPngTuberDeformation? {
        if (illustrationRigIntensity(motion) < 0.01f) {
            return null
        }
        val useHardwareCanvasCompatibleMesh =
            motion.rig.deformationMode == "mesh-v1" ||
                !AndroidMediaCodecHardwareCanvasPolicy.supportsDrawVertices(Build.VERSION.SDK_INT)
        if (useHardwareCanvasCompatibleMesh) {
            val mesh = createIllustrationMesh(motion)
            return CanvasPngTuberMeshDeformation(
                columns = mesh.columns,
                rows = mesh.rows,
                normalizedVertices = mesh.normalizedVertices,
                canvasVertices = FloatArray(mesh.normalizedVertices.size)
            )
        }
        val rig = motion.rig
        val mappings = AvatarIllustrationCanvasGeometry.createSliceMappings(
            sourceHeight = bitmap.height,
            sliceCount = rig.sliceCount,
            parameters = AvatarIllustrationSliceParameters(
                faceCenterX = rig.faceCenterX,
                faceCenterY = rig.faceCenterY,
                faceRange = rig.faceRange,
                hairLineY = rig.hairLineY,
                shoulderLineY = rig.shoulderLineY,
                leftEyeX = rig.leftEyeX,
                rightEyeX = rig.rightEyeX,
                eyeLineY = rig.eyeLineY,
                mouthCenterX = rig.mouthCenterX,
                mouthLineY = rig.mouthLineY,
                meshWarp = motion.meshWarp,
                depthTilt = motion.depthTilt,
                eyeSquint = motion.eyeSquint,
                mouthDeform = motion.mouthDeform,
                hairSway = motion.hairSway,
                shoulderSway = motion.shoulderSway
            )
        )
        val vertexBatch = AvatarIllustrationCanvasGeometry.createSliceVertexBatch(
            sourceWidth = bitmap.width,
            sourceHeight = bitmap.height,
            mappings = mappings
        ) ?: return null
        return CanvasPngTuberSliceDeformation(bitmap, vertexBatch)
    }

    private fun illustrationRigIntensity(motion: PngTuberMotion): Float =
        abs(motion.meshWarp) + motion.depthTilt + motion.eyeSquint + motion.leftEyeSquint +
            motion.rightEyeSquint + motion.mouthDeform + abs(motion.hairSway) + abs(motion.shoulderSway)

    private fun createIllustrationMeshBitmap(bitmap: Bitmap, motion: PngTuberMotion): Bitmap {
        val mesh = createIllustrationMesh(motion)
        val pixelVertices = mesh.normalizedVertices.copyOf()
        for (offset in pixelVertices.indices step 2) {
            pixelVertices[offset] *= bitmap.width.toFloat()
            pixelVertices[offset + 1] *= bitmap.height.toFloat()
        }
        val output = Bitmap.createBitmap(bitmap.width, bitmap.height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(output)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG or Paint.DITHER_FLAG)
        canvas.drawBitmapMesh(bitmap, mesh.columns, mesh.rows, pixelVertices, 0, null, 0, paint)
        return output
    }

    private fun createIllustrationMesh(motion: PngTuberMotion): AvatarIllustrationMeshResult {
        val rig = motion.rig
        return AvatarIllustrationMesh.generate(
            AvatarIllustrationMeshRig(
                columns = rig.meshColumns,
                rows = rig.meshRows,
                faceCenterX = rig.faceCenterX,
                faceCenterY = rig.faceCenterY,
                faceRange = rig.faceRange,
                hairLineY = rig.hairLineY,
                shoulderLineY = rig.shoulderLineY,
                leftEyeX = rig.leftEyeX,
                rightEyeX = rig.rightEyeX,
                eyeLineY = rig.eyeLineY,
                mouthCenterX = rig.mouthCenterX,
                mouthLineY = rig.mouthLineY
            ),
            AvatarIllustrationMeshMotion(
                meshWarp = motion.meshWarp,
                depthTilt = motion.depthTilt,
                leftEyeSquint = motion.leftEyeSquint,
                rightEyeSquint = motion.rightEyeSquint,
                mouthDeform = motion.mouthDeform,
                hairSway = motion.hairSway,
                shoulderSway = motion.shoulderSway
            )
        )
    }

    internal fun createIllustrationSliceBitmap(bitmap: Bitmap, motion: PngTuberMotion): Bitmap {
        val output = Bitmap.createBitmap(bitmap.width, bitmap.height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(output)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG or Paint.DITHER_FLAG)
        val rig = motion.rig
        val sliceCount = rig.sliceCount.coerceAtMost(bitmap.height)
        for (index in 0 until sliceCount) {
            val top = index * bitmap.height / sliceCount
            val bottom = ((index + 1) * bitmap.height / sliceCount).coerceAtMost(bitmap.height)
            val centerY = (top + bottom) * 0.5f / bitmap.height.coerceAtLeast(1)
            val faceFalloff = (1f - abs(centerY - rig.faceCenterY) / rig.faceRange).coerceIn(0f, 1f)
            val hairFalloff = if (centerY < rig.hairLineY) (1f - centerY / rig.hairLineY).coerceIn(0f, 1f) else 0f
            val shoulderFalloff = if (centerY > rig.shoulderLineY) {
                ((centerY - rig.shoulderLineY) / (1f - rig.shoulderLineY).coerceAtLeast(0.001f)).coerceIn(0f, 1f)
            } else {
                0f
            }
            val eyeFalloff = (1f - abs(centerY - rig.eyeLineY) / 0.045f).coerceIn(0f, 1f)
            val mouthFalloff = (1f - abs(centerY - rig.mouthLineY) / 0.06f).coerceIn(0f, 1f)
            val eyeCenterX = (rig.leftEyeX + rig.rightEyeX) * 0.5f
            val faceAnchorShift = (rig.faceCenterX - 0.5f) * motion.depthTilt * 0.012f * faceFalloff
            val eyeAnchorShift = (eyeCenterX - 0.5f) * motion.eyeSquint * 0.014f * eyeFalloff
            val mouthAnchorShift = (rig.mouthCenterX - 0.5f) * motion.mouthDeform * 0.018f * mouthFalloff
            val shiftX = bitmap.width * (
                motion.meshWarp * 0.026f * faceFalloff +
                    motion.hairSway * 0.024f * hairFalloff +
                    motion.shoulderSway * 0.018f * shoulderFalloff +
                    faceAnchorShift +
                    eyeAnchorShift +
                    mouthAnchorShift
                )
            val depthInset = bitmap.width * motion.depthTilt * 0.015f * faceFalloff
            val expressionInset = bitmap.width * (motion.eyeSquint * 0.012f * eyeFalloff - motion.mouthDeform * 0.01f * mouthFalloff)
            val src = Rect(0, top, bitmap.width, bottom)
            val dst = RectF(
                shiftX + depthInset + expressionInset,
                top.toFloat(),
                shiftX + bitmap.width - depthInset - expressionInset,
                bottom.toFloat()
            )
            canvas.drawBitmap(bitmap, src, dst, paint)
        }
        return output
    }

    private fun parseRenderGraph(renderGraphJson: String): List<RenderGraphNode>? {
        return try {
            val array = JSONArray(renderGraphJson)
            List(array.length()) { index ->
                val node = array.getJSONObject(index)
                RenderGraphNode(
                    id = node.optString("id", "node-$index"),
                    kind = node.optString("kind", "unknown"),
                    order = node.optInt("order", index),
                    transform = parseTransform(node.optJSONObject("transform")),
                    payload = node.optJSONObject("payload") ?: JSONObject()
                )
            }
        } catch (_: Throwable) {
            null
        }
    }

    private fun resolveAppliedKind(node: RenderGraphNode): String {
        if (node.kind != "text") {
            return node.kind
        }
        val mode = node.payload.optString("mode", "")
        val contentSource = node.payload.optString("contentSource", "")
        return if (mode == "subtitle" || mode == "caption" || contentSource == "runtime-caption") {
            "caption"
        } else {
            "text"
        }
    }

    private fun summarizeLive2DPosePayloads(renderNodes: List<RenderGraphNode>): AndroidLive2DPoseSummary {
        val live2dNodes = renderNodes.filter { node -> node.kind == "live2d" }
        if (live2dNodes.isEmpty()) {
            return AndroidLive2DPoseSummary()
        }

        var posePayloadCount = 0
        var activePoseCount = 0
        val runtimeStatuses = linkedSetOf<String>()

        live2dNodes.forEach { node ->
            val directStatus = normalizeLive2DRuntimeStatus(node.payload.optString("live2dRuntimeStatus"))
            val rawPose = node.payload.optString("live2dRuntimePoseJson").trim()
            var poseStatus = ""
            if (rawPose.isNotEmpty()) {
                try {
                    val pose = JSONObject(rawPose)
                    posePayloadCount += 1
                    poseStatus = normalizeLive2DRuntimeStatus(pose.optString("status", directStatus))
                } catch (_: Throwable) {
                    runtimeStatuses.add("invalid")
                }
            }

            val status = poseStatus.ifEmpty { directStatus.ifEmpty { "missing" } }
            if (status == "active") {
                activePoseCount += 1
            }
            runtimeStatuses.add(status)
        }

        val missingPoseCount = (live2dNodes.size - posePayloadCount).coerceAtLeast(0)
        if (missingPoseCount > 0) {
            runtimeStatuses.add("missing")
        }
        val sdkStatus = runCatching(::live2DNativeSdkStatus).getOrElse {
            Live2DNativeSdkStatus(
                available = false,
                coreVersion = 0L,
                fingerprint = "",
                mode = "none",
                releaseTrustVerified = false
            )
        }
        val poseSummary = AndroidLive2DPoseSummary(
            sourceCount = live2dNodes.size,
            posePayloadCount = posePayloadCount,
            activePoseCount = activePoseCount,
            missingPoseCount = missingPoseCount,
            runtimeStatuses = runtimeStatuses
        )
        val sources = live2dNodes.map { node ->
            AndroidLive2DSourceReference(node.id, node.payload.optString("modelJsonUri"))
        }
        val summary = mergeLive2DRendererEvidence(poseSummary, AndroidLive2DRenderer.evidenceFor(sources), sdkStatus)
        if (BuildConfig.DEBUG) logLive2DEvidence(summary)
        return summary
    }

    private fun logLive2DEvidence(summary: AndroidLive2DPoseSummary) {
        val json = JSONObject()
            .put("sourceCount", summary.sourceCount)
            .put("posePayloadCount", summary.posePayloadCount)
            .put("activePoseCount", summary.activePoseCount)
            .put("missingPoseCount", summary.missingPoseCount)
            .put("rendererStatus", summary.rendererStatus)
            .put("rendererBackend", summary.rendererBackend)
            .put("sdkAvailable", summary.sdkAvailable)
            .put("sdkCoreVersion", summary.sdkCoreVersion)
            .put("sdkFingerprintVerified", summary.sdkFingerprintVerified)
            .put("sdkMode", summary.sdkMode)
            .put("sdkReleaseTrustVerified", summary.sdkReleaseTrustVerified)
            .put("modelLoadedCount", summary.modelLoadedCount)
            .put("renderedSourceCount", summary.renderedSourceCount)
            .put("renderMissingCount", summary.renderMissingCount)
            .put("renderFailureCount", summary.renderFailureCount)
            .put("renderAttemptCount", summary.renderAttemptCount)
            .put("renderSuccessCount", summary.renderSuccessCount)
            .put("renderedPixelCount", summary.renderedPixelCount)
            .put("poseAppliedSourceCount", summary.poseAppliedSourceCount)
            .toString()
        live2DEvidenceLogger?.submit(json)
    }

    private fun summarizeVrmPosePayloads(
        context: Context,
        renderNodes: List<RenderGraphNode>,
        rendererEvidence: AndroidVrmRendererEvidence
    ): AndroidVrmPoseSummary {
        val vrmNodes = renderNodes.filter { node -> node.kind == "vrm" }
        if (vrmNodes.isEmpty()) {
            return AndroidVrmPoseSummary(
                rendererStatus = rendererEvidence.status,
                rendererBackend = rendererEvidence.backend,
                renderAttemptCount = rendererEvidence.renderAttemptCount,
                renderSuccessCount = rendererEvidence.renderSuccessCount,
                renderFailureAttemptCount = rendererEvidence.renderFailureAttemptCount,
                renderCoalescedRequestCount = rendererEvidence.coalescedRequestCount,
                lastRenderDurationMs = rendererEvidence.lastRenderDurationMs,
                maxRenderDurationMs = rendererEvidence.maxRenderDurationMs,
                lastRenderFailureCode = rendererEvidence.lastFailureCode
            )
        }

        var posePayloadCount = 0
        var activePoseCount = 0
        var modelUriCount = 0
        var modelLoadFailureCount = 0
        val modelVersions = linkedSetOf<String>()
        var humanoidBoneCount = 0
        var expressionCount = 0
        var meshPrimitiveCount = 0
        var skinnedMeshPrimitiveCount = 0
        var skinJointCount = 0
        var positionAccessorCount = 0
        var vertexCount = 0
        var indexCount = 0
        var boundsAccessorCount = 0
        var skinningAttributePrimitiveCount = 0
        var trianglePrimitiveCount = 0
        var unsupportedPrimitiveModeCount = 0
        var normalAccessorCount = 0
        var texcoordAccessorCount = 0
        var morphTargetCount = 0
        var materialCount = 0
        var textureCount = 0
        var imageCount = 0
        var unsupportedImageMimeCount = 0
        var transparentMaterialCount = 0
        var poseBoneCount = 0
        var poseExpressionCount = 0
        val runtimeStatuses = linkedSetOf<String>()

        vrmNodes.forEach { node ->
            val modelUri = node.payload.optString("modelUri").trim()
            if (modelUri.isNotEmpty()) {
                modelUriCount += 1
                val metadata = loadVrmModelMetadata(context, modelUri)
                if (metadata != null) {
                    modelVersions.add(metadata.version)
                    humanoidBoneCount += metadata.humanoidBoneNames.size
                    expressionCount += metadata.expressionNames.size
                    meshPrimitiveCount += metadata.meshPrimitiveCount
                    skinnedMeshPrimitiveCount += metadata.skinnedMeshPrimitiveCount
                    skinJointCount += metadata.skinJointCount
                    positionAccessorCount += metadata.positionAccessorCount
                    vertexCount += metadata.vertexCount
                    indexCount += metadata.indexCount
                    boundsAccessorCount += metadata.boundsAccessorCount
                    skinningAttributePrimitiveCount += metadata.skinningAttributePrimitiveCount
                    trianglePrimitiveCount += metadata.trianglePrimitiveCount
                    unsupportedPrimitiveModeCount += metadata.unsupportedPrimitiveModeCount
                    normalAccessorCount += metadata.normalAccessorCount
                    texcoordAccessorCount += metadata.texcoordAccessorCount
                    morphTargetCount += metadata.morphTargetCount
                    materialCount += metadata.materialCount
                    textureCount += metadata.textureCount
                    imageCount += metadata.imageCount
                    unsupportedImageMimeCount += metadata.unsupportedImageMimeCount
                    transparentMaterialCount += metadata.transparentMaterialCount
                } else {
                    modelLoadFailureCount += 1
                }
            }

            val directStatus = normalizeVrmRuntimeStatus(node.payload.optString("vrmRuntimeStatus"))
            val rawPose = node.payload.optString("vrmRuntimePoseJson").trim()
            var poseStatus = ""
            if (rawPose.isNotEmpty()) {
                try {
                    val pose = JSONObject(rawPose)
                    posePayloadCount += 1
                    poseStatus = normalizeVrmRuntimeStatus(pose.optString("status", directStatus))
                    val poseBones = extractVrmPoseBoneNames(pose)
                    val poseExpressions = extractActiveVrmPoseExpressionNames(pose)
                    poseBoneCount += poseBones.size
                    poseExpressionCount += poseExpressions.size
                } catch (_: Throwable) {
                    runtimeStatuses.add("invalid")
                }
            }

            val status = poseStatus.ifEmpty { directStatus.ifEmpty { "missing" } }
            if (status == "active") {
                activePoseCount += 1
            }
            runtimeStatuses.add(status)
        }

        val missingPoseCount = (vrmNodes.size - posePayloadCount).coerceAtLeast(0)
        if (missingPoseCount > 0) {
            runtimeStatuses.add("missing")
        }

        val effectivePoseBoneAppliedCount = rendererEvidence.appliedBoneCount.coerceAtMost(poseBoneCount)
        val effectivePoseExpressionAppliedCount = rendererEvidence.appliedExpressionCount.coerceAtMost(poseExpressionCount)

        return AndroidVrmPoseSummary(
            sourceCount = vrmNodes.size,
            posePayloadCount = posePayloadCount,
            activePoseCount = activePoseCount,
            missingPoseCount = missingPoseCount,
            modelUriCount = modelUriCount,
            modelVersions = modelVersions,
            humanoidBoneCount = humanoidBoneCount,
            expressionCount = expressionCount,
            meshPrimitiveCount = meshPrimitiveCount,
            skinnedMeshPrimitiveCount = skinnedMeshPrimitiveCount,
            skinJointCount = skinJointCount,
            positionAccessorCount = positionAccessorCount,
            vertexCount = vertexCount,
            indexCount = indexCount,
            boundsAccessorCount = boundsAccessorCount,
            skinningAttributePrimitiveCount = skinningAttributePrimitiveCount,
            trianglePrimitiveCount = trianglePrimitiveCount,
            unsupportedPrimitiveModeCount = unsupportedPrimitiveModeCount,
            normalAccessorCount = normalAccessorCount,
            texcoordAccessorCount = texcoordAccessorCount,
            morphTargetCount = morphTargetCount,
            materialCount = materialCount,
            textureCount = textureCount,
            imageCount = imageCount,
            unsupportedImageMimeCount = unsupportedImageMimeCount,
            transparentMaterialCount = transparentMaterialCount,
            poseBoneCount = poseBoneCount,
            poseBoneAppliedCount = effectivePoseBoneAppliedCount,
            poseBoneUnsupportedCount = (poseBoneCount - effectivePoseBoneAppliedCount).coerceAtLeast(0),
            poseExpressionCount = poseExpressionCount,
            poseExpressionAppliedCount = effectivePoseExpressionAppliedCount,
            poseExpressionUnsupportedCount = (poseExpressionCount - effectivePoseExpressionAppliedCount).coerceAtLeast(0),
            runtimeStatuses = runtimeStatuses,
            rendererStatus = rendererEvidence.status,
            rendererBackend = rendererEvidence.backend,
            modelLoadedCount = rendererEvidence.modelLoadedCount,
            renderedSourceCount = rendererEvidence.renderedSourceCount,
            renderMissingCount = rendererEvidence.renderMissingCount,
            renderFailureCount = maxOf(modelLoadFailureCount, rendererEvidence.renderFailureCount),
            renderAttemptCount = rendererEvidence.renderAttemptCount,
            renderSuccessCount = rendererEvidence.renderSuccessCount,
            renderFailureAttemptCount = rendererEvidence.renderFailureAttemptCount,
            renderCoalescedRequestCount = rendererEvidence.coalescedRequestCount,
            lastRenderDurationMs = rendererEvidence.lastRenderDurationMs,
            maxRenderDurationMs = rendererEvidence.maxRenderDurationMs,
            lastRenderFailureCode = rendererEvidence.lastFailureCode
        )
    }

    private fun vrmSourceReferences(renderNodes: List<RenderGraphNode>): List<AndroidVrmSourceReference> =
        renderNodes
            .filter { node -> node.kind == "vrm" }
            .map { node -> AndroidVrmSourceReference(
                node.id,
                node.payload.optString("modelUri").trim(),
                node.payload.optString("vrmRuntimePoseJson").trim()
            ) }

    private fun loadVrmModelMetadata(context: Context, rawUri: String): AndroidVrmModelMetadata? {
        val normalizedUri = rawUri.trim()
        if (normalizedUri.isEmpty()) {
            return null
        }
        val now = System.currentTimeMillis()
        val cached = vrmMetadataCache[normalizedUri]
        if (cached != null && (cached.metadata != null || now - cached.attemptedAtMs < VRM_METADATA_FAILURE_RETRY_MS)) {
            return cached.metadata
        }

        val metadata = try {
            openModelInputStream(context, normalizedUri).use { input ->
                readVrmGlbMetadata(input)
            }
        } catch (_: Throwable) {
            null
        }
        vrmMetadataCache[normalizedUri] = AndroidVrmMetadataCacheEntry(metadata, now)
        return metadata
    }

    private fun openModelInputStream(context: Context, rawUri: String): InputStream {
        val uri = Uri.parse(rawUri)
        return when (uri.scheme?.lowercase()) {
            "content" -> context.contentResolver.openInputStream(uri)
                ?: throw IllegalArgumentException("VRM model URI could not be opened")
            "file" -> FileInputStream(File(uri.path ?: ""))
            null, "" -> FileInputStream(File(rawUri))
            else -> throw IllegalArgumentException("Unsupported VRM model URI scheme: ${uri.scheme}")
        }
    }

    private fun readVrmGlbMetadata(input: InputStream): AndroidVrmModelMetadata? {
        val header = input.readExact(20) ?: return null
        if (header[0] != 0x67.toByte() || header[1] != 0x6c.toByte() || header[2] != 0x54.toByte() || header[3] != 0x46.toByte()) {
            return null
        }
        if (header.littleEndianInt(4) != 2) {
            return null
        }
        val declaredLength = header.littleEndianInt(8)
        val jsonLength = header.littleEndianInt(12)
        if (declaredLength < 20 || jsonLength <= 0 || jsonLength > MAX_VRM_JSON_CHUNK_BYTES || declaredLength < 20 + jsonLength) {
            return null
        }
        if (header[16] != 0x4a.toByte() || header[17] != 0x53.toByte() || header[18] != 0x4f.toByte() || header[19] != 0x4e.toByte()) {
            return null
        }
        val jsonBytes = input.readExact(jsonLength) ?: return null
        val json = jsonBytes.toString(Charsets.UTF_8)
        val root = JSONObject(json)
        val extensions = root.optJSONObject("extensions") ?: return null
        val vrm1 = extensions.optJSONObject("VRMC_vrm")
        val vrm0 = extensions.optJSONObject("VRM")
        val renderability = summarizeVrmGlbRenderability(root)
        return when {
            vrm1 != null -> AndroidVrmModelMetadata(
                version = "1.0",
                humanoidBoneNames = extractVrm1HumanoidBoneNames(vrm1),
                expressionNames = extractVrm1ExpressionNames(vrm1),
                meshPrimitiveCount = renderability.meshPrimitiveCount,
                skinnedMeshPrimitiveCount = renderability.skinnedMeshPrimitiveCount,
                skinJointCount = renderability.skinJointCount,
                positionAccessorCount = renderability.positionAccessorCount,
                vertexCount = renderability.vertexCount,
                indexCount = renderability.indexCount,
                boundsAccessorCount = renderability.boundsAccessorCount,
                skinningAttributePrimitiveCount = renderability.skinningAttributePrimitiveCount,
                trianglePrimitiveCount = renderability.trianglePrimitiveCount,
                unsupportedPrimitiveModeCount = renderability.unsupportedPrimitiveModeCount,
                normalAccessorCount = renderability.normalAccessorCount,
                texcoordAccessorCount = renderability.texcoordAccessorCount,
                morphTargetCount = renderability.morphTargetCount,
                materialCount = renderability.materialCount,
                textureCount = renderability.textureCount,
                imageCount = renderability.imageCount,
                unsupportedImageMimeCount = renderability.unsupportedImageMimeCount,
                transparentMaterialCount = renderability.transparentMaterialCount
            )
            vrm0 != null -> AndroidVrmModelMetadata(
                version = "0.x",
                humanoidBoneNames = extractVrm0HumanoidBoneNames(vrm0),
                expressionNames = extractVrm0ExpressionNames(vrm0),
                meshPrimitiveCount = renderability.meshPrimitiveCount,
                skinnedMeshPrimitiveCount = renderability.skinnedMeshPrimitiveCount,
                skinJointCount = renderability.skinJointCount,
                positionAccessorCount = renderability.positionAccessorCount,
                vertexCount = renderability.vertexCount,
                indexCount = renderability.indexCount,
                boundsAccessorCount = renderability.boundsAccessorCount,
                skinningAttributePrimitiveCount = renderability.skinningAttributePrimitiveCount,
                trianglePrimitiveCount = renderability.trianglePrimitiveCount,
                unsupportedPrimitiveModeCount = renderability.unsupportedPrimitiveModeCount,
                normalAccessorCount = renderability.normalAccessorCount,
                texcoordAccessorCount = renderability.texcoordAccessorCount,
                morphTargetCount = renderability.morphTargetCount,
                materialCount = renderability.materialCount,
                textureCount = renderability.textureCount,
                imageCount = renderability.imageCount,
                unsupportedImageMimeCount = renderability.unsupportedImageMimeCount,
                transparentMaterialCount = renderability.transparentMaterialCount
            )
            else -> null
        }
    }

    private fun summarizeVrmGlbRenderability(root: JSONObject): AndroidVrmRenderabilityMetadata {
        val meshes = root.optJSONArray("meshes")
        val accessors = root.optJSONArray("accessors")
        val meshPrimitiveCounts = mutableMapOf<Int, Int>()
        var meshPrimitiveCount = 0
        var positionAccessorCount = 0
        var vertexCount = 0
        var indexCount = 0
        var boundsAccessorCount = 0
        var skinningAttributePrimitiveCount = 0
        var trianglePrimitiveCount = 0
        var unsupportedPrimitiveModeCount = 0
        var normalAccessorCount = 0
        var texcoordAccessorCount = 0
        var morphTargetCount = 0
        if (meshes != null) {
            for (meshIndex in 0 until meshes.length()) {
                val primitives = meshes.optJSONObject(meshIndex)?.optJSONArray("primitives")
                val primitiveCount = primitives?.length() ?: 0
                meshPrimitiveCounts[meshIndex] = primitiveCount
                meshPrimitiveCount += primitiveCount
                if (primitives != null) {
                    for (primitiveIndex in 0 until primitives.length()) {
                        val primitive = primitives.optJSONObject(primitiveIndex) ?: continue
                        val attributes = primitive.optJSONObject("attributes")
                        if (primitive.optInt("mode", 4) == 4) {
                            trianglePrimitiveCount += 1
                        } else {
                            unsupportedPrimitiveModeCount += 1
                        }
                        val positionAccessorIndex = attributes?.optInt("POSITION", -1) ?: -1
                        if (positionAccessorIndex >= 0) {
                            val positionAccessor = accessors?.optJSONObject(positionAccessorIndex)
                            positionAccessorCount += 1
                            vertexCount += positionAccessor?.optInt("count", 0) ?: 0
                            val min = positionAccessor?.optJSONArray("min")
                            val max = positionAccessor?.optJSONArray("max")
                            if ((min?.length() ?: 0) >= 3 && (max?.length() ?: 0) >= 3) {
                                boundsAccessorCount += 1
                            }
                        }
                        val normalAccessorIndex = attributes?.optInt("NORMAL", -1) ?: -1
                        if (normalAccessorIndex >= 0 && accessors?.optJSONObject(normalAccessorIndex) != null) {
                            normalAccessorCount += 1
                        }
                        val texcoordAccessorIndex = attributes?.optInt("TEXCOORD_0", -1) ?: -1
                        if (texcoordAccessorIndex >= 0 && accessors?.optJSONObject(texcoordAccessorIndex) != null) {
                            texcoordAccessorCount += 1
                        }
                        val indexAccessorIndex = primitive.optInt("indices", -1)
                        if (indexAccessorIndex >= 0) {
                            indexCount += accessors?.optJSONObject(indexAccessorIndex)?.optInt("count", 0) ?: 0
                        }
                        if (attributes?.has("JOINTS_0") == true && attributes.has("WEIGHTS_0")) {
                            skinningAttributePrimitiveCount += 1
                        }
                        morphTargetCount += primitive.optJSONArray("targets")?.length() ?: 0
                    }
                }
            }
        }

        var skinnedMeshPrimitiveCount = 0
        root.optJSONArray("nodes")?.let { nodes ->
            for (index in 0 until nodes.length()) {
                val node = nodes.optJSONObject(index) ?: continue
                if (node.has("skin")) {
                    val meshIndex = node.optInt("mesh", -1)
                    skinnedMeshPrimitiveCount += meshPrimitiveCounts[meshIndex] ?: 0
                }
            }
        }

        var skinJointCount = 0
        root.optJSONArray("skins")?.let { skins ->
            for (index in 0 until skins.length()) {
                skinJointCount += skins.optJSONObject(index)?.optJSONArray("joints")?.length() ?: 0
            }
        }

        val materials = root.optJSONArray("materials")
        var transparentMaterialCount = 0
        if (materials != null) {
            for (index in 0 until materials.length()) {
                val alphaMode = materials.optJSONObject(index)?.optString("alphaMode", "OPAQUE")
                    ?.trim()
                    ?.uppercase(Locale.US)
                    ?: "OPAQUE"
                if (alphaMode.isNotEmpty() && alphaMode != "OPAQUE") {
                    transparentMaterialCount += 1
                }
            }
        }

        val images = root.optJSONArray("images")
        val imageCount = images?.length() ?: 0
        val unsupportedImageMimeCount = countUnsupportedVrmImageMimes(images)

        return AndroidVrmRenderabilityMetadata(
            meshPrimitiveCount = meshPrimitiveCount,
            skinnedMeshPrimitiveCount = skinnedMeshPrimitiveCount,
            skinJointCount = skinJointCount,
            positionAccessorCount = positionAccessorCount,
            vertexCount = vertexCount,
            indexCount = indexCount,
            boundsAccessorCount = boundsAccessorCount,
            skinningAttributePrimitiveCount = skinningAttributePrimitiveCount,
            trianglePrimitiveCount = trianglePrimitiveCount,
            unsupportedPrimitiveModeCount = unsupportedPrimitiveModeCount,
            normalAccessorCount = normalAccessorCount,
            texcoordAccessorCount = texcoordAccessorCount,
            morphTargetCount = morphTargetCount,
            materialCount = materials?.length() ?: 0,
            textureCount = maxOf(root.optJSONArray("textures")?.length() ?: 0, imageCount),
            imageCount = imageCount,
            unsupportedImageMimeCount = unsupportedImageMimeCount,
            transparentMaterialCount = transparentMaterialCount
        )
    }

    private fun countUnsupportedVrmImageMimes(images: JSONArray?): Int {
        if (images == null) {
            return 0
        }
        var unsupported = 0
        for (index in 0 until images.length()) {
            val image = images.optJSONObject(index) ?: continue
            val mimeType = image.optString("mimeType", "").trim().lowercase(Locale.US)
            val uri = image.optString("uri", "").trim().lowercase(Locale.US)
            val supportedMime = mimeType == "image/png" || mimeType == "image/jpeg"
            val supportedUri = uri.endsWith(".png") || uri.endsWith(".jpg") || uri.endsWith(".jpeg")
            if (!supportedMime && !supportedUri) {
                unsupported += 1
            }
        }
        return unsupported
    }

    private fun extractVrm1HumanoidBoneNames(vrm: JSONObject): Set<String> {
        val humanBones = vrm.optJSONObject("humanoid")?.optJSONObject("humanBones") ?: return emptySet()
        return jsonObjectKeys(humanBones)
    }

    private fun extractVrm0HumanoidBoneNames(vrm: JSONObject): Set<String> {
        val humanBones = vrm.optJSONObject("humanoid")?.optJSONArray("humanBones") ?: return emptySet()
        return buildSet {
            for (index in 0 until humanBones.length()) {
                val bone = humanBones.optJSONObject(index)?.optString("bone")?.trim().orEmpty()
                if (bone.isNotEmpty()) {
                    add(bone)
                }
            }
        }
    }

    private fun extractVrm1ExpressionNames(vrm: JSONObject): Set<String> {
        val expressions = vrm.optJSONObject("expressions") ?: return emptySet()
        return buildSet {
            expressions.optJSONObject("preset")?.let { addAll(jsonObjectKeys(it).map(::normalizeVrmExpressionName)) }
            expressions.optJSONObject("custom")?.let { addAll(jsonObjectKeys(it).map(::normalizeVrmExpressionName)) }
        }
    }

    private fun extractVrm0ExpressionNames(vrm: JSONObject): Set<String> {
        val blendShapeGroups = vrm.optJSONObject("blendShapeMaster")?.optJSONArray("blendShapeGroups") ?: return emptySet()
        return buildSet {
            for (index in 0 until blendShapeGroups.length()) {
                val group = blendShapeGroups.optJSONObject(index) ?: continue
                listOf(group.optString("presetName"), group.optString("name")).forEach { rawName ->
                    val name = normalizeVrmExpressionName(rawName)
                    if (name.isNotEmpty() && name != "unknown") {
                        add(name)
                    }
                }
            }
        }
    }

    private fun extractVrmPoseBoneNames(pose: JSONObject): Set<String> {
        val rotations = pose.optJSONArray("humanoidRotations") ?: return emptySet()
        return buildSet {
            for (index in 0 until rotations.length()) {
                val bone = rotations.optJSONObject(index)?.optString("bone")?.trim().orEmpty()
                if (bone.isNotEmpty()) {
                    add(bone)
                }
            }
        }
    }

    private fun extractActiveVrmPoseExpressionNames(pose: JSONObject): Set<String> {
        val expressions = pose.optJSONObject("expressions") ?: return emptySet()
        return buildSet {
            expressions.keys().forEach { rawName ->
                val name = normalizeVrmExpressionName(rawName)
                val weight = expressions.optDouble(rawName, 0.0)
                if (name.isNotEmpty() && name != "neutral" && weight > 0.001) {
                    add(name)
                }
            }
        }
    }

    private fun jsonObjectKeys(value: JSONObject): Set<String> = buildSet {
        value.keys().forEach { key ->
            val clean = key.trim()
            if (clean.isNotEmpty()) {
                add(clean)
            }
        }
    }

    private fun normalizeVrmExpressionName(rawName: String): String {
        return when (rawName.trim().lowercase(Locale.US)) {
            "neutral" -> "neutral"
            "a", "aa" -> "aa"
            "i", "ih" -> "ih"
            "u", "ou" -> "ou"
            "e", "ee" -> "ee"
            "o", "oh" -> "oh"
            "joy", "happy" -> "happy"
            "angry" -> "angry"
            "fun", "surprise", "surprised" -> "surprised"
            "blink" -> "blink"
            "lookleft" -> "lookLeft"
            "lookright" -> "lookRight"
            "lookup" -> "lookUp"
            "lookdown" -> "lookDown"
            "unknown" -> "unknown"
            else -> rawName.trim()
        }
    }

    private fun InputStream.readExact(byteCount: Int): ByteArray? {
        val output = ByteArrayOutputStream(byteCount)
        val buffer = ByteArray(8192)
        var remaining = byteCount
        while (remaining > 0) {
            val read = read(buffer, 0, minOf(buffer.size, remaining))
            if (read < 0) {
                return null
            }
            output.write(buffer, 0, read)
            remaining -= read
        }
        return output.toByteArray()
    }

    private fun ByteArray.littleEndianInt(offset: Int): Int {
        if (offset + 3 >= size) {
            return -1
        }
        return (this[offset].toInt() and 0xff) or
            ((this[offset + 1].toInt() and 0xff) shl 8) or
            ((this[offset + 2].toInt() and 0xff) shl 16) or
            ((this[offset + 3].toInt() and 0xff) shl 24)
    }

    private fun normalizeVrmRuntimeStatus(value: String): String {
        return value
            .trim()
            .lowercase()
            .replace(Regex("[^a-z0-9_-]"), "")
            .take(40)
    }

    private fun normalizeLive2DRuntimeStatus(value: String): String {
        return value
            .trim()
            .lowercase()
            .replace(Regex("[^a-z0-9_-]"), "")
            .take(40)
    }

    private fun parseTransform(transform: JSONObject?): RenderTransform {
        if (transform == null) {
            return RenderTransform()
        }

        return RenderTransform(
            x = transform.optDouble("x", 0.0).toFloat(),
            y = transform.optDouble("y", 0.0).toFloat(),
            width = transform.optDouble("width", 1.0).toFloat(),
            height = transform.optDouble("height", 1.0).toFloat(),
            rotation = transform.optDouble("rotation", 0.0).toFloat(),
            opacity = transform.optDouble("opacity", 1.0).toFloat()
        )
    }

    private fun loadBitmap(context: Context, rawUri: String): Bitmap? {
        return try {
            val source = resolveStillImageSource(context, rawUri) ?: return null
            val cacheKey = source.cacheKey
            if (cacheKey == null) {
                decodeStillImageBitmap(context, source)
            } else {
                stillImageBitmapCache.getOrPut(cacheKey) {
                    decodeStillImageBitmap(context, source)
                }
            }
        } catch (_: Throwable) {
            null
        }
    }

    private fun requiresStillImageAsset(node: RenderGraphNode): Boolean =
        node.kind == "pngtuber" || node.kind == "image"

    private data class StillImageSource(
        val rawUri: String,
        val uri: Uri,
        val cacheKey: StillImageCacheKey?
    )

    private data class ContentSourceMetadata(
        val byteSize: Long? = null,
        val lastModifiedMillis: Long? = null
    )

    private fun resolveStillImageSource(context: Context, rawUri: String): StillImageSource? {
        val uri = Uri.parse(rawUri)
        val scheme = uri.scheme?.lowercase(Locale.US)
        return when (scheme) {
            "content" -> {
                val metadata = queryContentSourceMetadata(context, uri)
                StillImageSource(
                    rawUri = rawUri,
                    uri = uri,
                    cacheKey = metadata.lastModifiedMillis?.let { lastModifiedMillis ->
                        StillImageCacheKey(rawUri, metadata.byteSize, lastModifiedMillis)
                    }
                )
            }
            "file" -> {
                val file = uri.path?.let(::File) ?: return null
                StillImageSource(
                    rawUri = rawUri,
                    uri = uri,
                    cacheKey = file.lastModified().takeIf { file.isFile && it > 0L }?.let { lastModifiedMillis ->
                        StillImageCacheKey(rawUri, file.length(), lastModifiedMillis)
                    }
                )
            }
            null, "" -> {
                val file = File(rawUri)
                StillImageSource(
                    rawUri = rawUri,
                    uri = uri,
                    cacheKey = file.lastModified().takeIf { file.isFile && it > 0L }?.let { lastModifiedMillis ->
                        StillImageCacheKey(rawUri, file.length(), lastModifiedMillis)
                    }
                )
            }
            else -> null
        }
    }

    private fun queryContentSourceMetadata(context: Context, uri: Uri): ContentSourceMetadata {
        var byteSize: Long? = null
        var lastModifiedMillis: Long? = null
        runCatching {
            context.contentResolver.query(
                uri,
                null,
                null,
                null,
                null
            )?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE)
                    if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) {
                        byteSize = cursor.getLong(sizeIndex).takeIf { it >= 0L }
                    }
                    val lastModifiedIndex = cursor.getColumnIndex("last_modified")
                    if (lastModifiedIndex >= 0 && !cursor.isNull(lastModifiedIndex)) {
                        lastModifiedMillis = normalizeTimestampMillis(cursor.getLong(lastModifiedIndex))
                    }
                    if (lastModifiedMillis == null) {
                        val dateModifiedIndex = cursor.getColumnIndex("date_modified")
                        if (dateModifiedIndex >= 0 && !cursor.isNull(dateModifiedIndex)) {
                            lastModifiedMillis = normalizeTimestampMillis(cursor.getLong(dateModifiedIndex))
                        }
                    }
                }
            }
        }
        if (byteSize == null) {
            runCatching {
                context.contentResolver.query(
                    uri,
                    arrayOf(OpenableColumns.SIZE),
                    null,
                    null,
                    null
                )?.use { cursor ->
                    if (cursor.moveToFirst()) {
                        val sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE)
                        if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) {
                            byteSize = cursor.getLong(sizeIndex).takeIf { it >= 0L }
                        }
                    }
                }
            }
        }
        return ContentSourceMetadata(byteSize = byteSize, lastModifiedMillis = lastModifiedMillis)
    }

    private fun normalizeTimestampMillis(value: Long): Long? {
        if (value <= 0L) {
            return null
        }
        return if (value < 10_000_000_000L) value * 1000L else value
    }

    private fun decodeStillImageBitmap(context: Context, source: StillImageSource): Bitmap? {
        val bounds = BitmapFactory.Options().apply {
            inJustDecodeBounds = true
        }
        openStillImageInputStream(context, source.uri, source.rawUri)?.use { input ->
            BitmapFactory.decodeStream(input, null, bounds)
        } ?: return null
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
            return null
        }
        val orientation = readStillImageExifOrientation(context, source.uri, source.rawUri)
        val plan = StillImageAssetPolicy.decodePlan(
            sourceWidth = bounds.outWidth,
            sourceHeight = bounds.outHeight,
            orientation = orientation
        )
        val decodeOptions = BitmapFactory.Options().apply {
            inPreferredConfig = Bitmap.Config.ARGB_8888
            inSampleSize = plan.inSampleSize
        }
        val decoded = openStillImageInputStream(context, source.uri, source.rawUri)?.use { input ->
            BitmapFactory.decodeStream(input, null, decodeOptions)
        } ?: return null
        val oriented = applyExifOrientation(decoded, orientation)
        return scaleBitmapExactly(oriented, plan.targetWidth, plan.targetHeight)
    }

    private fun openStillImageInputStream(context: Context, uri: Uri, rawUri: String): InputStream? =
        when (uri.scheme?.lowercase(Locale.US)) {
            "content", "file" -> context.contentResolver.openInputStream(uri)
            null, "" -> FileInputStream(File(rawUri))
            else -> null
        }

    private fun readStillImageExifOrientation(context: Context, uri: Uri, rawUri: String): Int = runCatching {
        openStillImageInputStream(context, uri, rawUri)?.use { input ->
            ExifInterface(input).getAttributeInt(
                ExifInterface.TAG_ORIENTATION,
                ExifInterface.ORIENTATION_NORMAL
            )
        } ?: ExifInterface.ORIENTATION_NORMAL
    }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)

    private fun applyExifOrientation(bitmap: Bitmap, orientation: Int): Bitmap {
        val matrix = Matrix()
        when (StillImageAssetPolicy.orientationOperation(orientation)) {
            StillImageOrientationOperation.FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
            StillImageOrientationOperation.ROTATE_180 -> matrix.postRotate(180f)
            StillImageOrientationOperation.FLIP_VERTICAL -> matrix.postScale(1f, -1f)
            StillImageOrientationOperation.TRANSPOSE -> {
                matrix.postRotate(90f)
                matrix.postScale(-1f, 1f)
            }
            StillImageOrientationOperation.ROTATE_90 -> matrix.postRotate(90f)
            StillImageOrientationOperation.TRANSVERSE -> {
                matrix.postRotate(270f)
                matrix.postScale(-1f, 1f)
            }
            StillImageOrientationOperation.ROTATE_270 -> matrix.postRotate(270f)
            StillImageOrientationOperation.NONE -> return bitmap
        }
        return runCatching {
            val oriented = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
            if (oriented !== bitmap) {
                bitmap.recycle()
            }
            oriented
        }.getOrDefault(bitmap)
    }

    private fun scaleBitmapExactly(bitmap: Bitmap, targetWidth: Int, targetHeight: Int): Bitmap {
        if (targetWidth <= 0 || targetHeight <= 0) {
            return bitmap
        }
        if (bitmap.width == targetWidth && bitmap.height == targetHeight) {
            return bitmap
        }
        val scaled = Bitmap.createBitmap(targetWidth, targetHeight, Bitmap.Config.ARGB_8888)
        scaled.setHasAlpha(true)
        val canvas = Canvas(scaled)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
            isFilterBitmap = true
        }
        canvas.drawBitmap(bitmap, null, Rect(0, 0, targetWidth, targetHeight), paint)
        // This bitmap has not entered the cache or render graph; published bitmaps are never recycled here.
        bitmap.recycle()
        return scaled
    }

    private fun bitmapByteSize(bitmap: Bitmap): Long =
        runCatching { bitmap.allocationByteCount.toLong() }
            .getOrDefault(bitmap.byteCount.toLong())
            .coerceAtLeast(bitmap.byteCount.toLong())

    private fun assetEvidenceKey(node: RenderGraphNode): String = "${node.kind}:${node.id}"

    private fun recordStillImageAssetEvidence(
        stillImageEvidence: MutableMap<String, AndroidStillImageAssetEvidence>,
        node: RenderGraphNode,
        bitmap: Bitmap?
    ) {
        if (!requiresStillImageAsset(node)) {
            return
        }
        stillImageEvidence[assetEvidenceKey(node)] = AndroidStillImageAssetEvidence(
            loaded = bitmap != null,
            decodedPixelCount = bitmap?.let { image -> image.width.toLong() * image.height.toLong() } ?: 0L,
            compositedPixelCount = if (bitmap != null) stillImageEvidence[assetEvidenceKey(node)]?.compositedPixelCount ?: 0L else 0L
        )
    }

    private fun recordStillImageAssetComposited(
        stillImageEvidence: MutableMap<String, AndroidStillImageAssetEvidence>,
        node: RenderGraphNode
    ) {
        if (!requiresStillImageAsset(node)) {
            return
        }
        val key = assetEvidenceKey(node)
        val current = stillImageEvidence[key] ?: return
        if (!current.loaded || current.decodedPixelCount <= 0L) {
            return
        }
        stillImageEvidence[key] = current.copy(compositedPixelCount = current.decodedPixelCount)
    }

    internal fun parseColor(value: String, fallback: Int): Int {
        return try {
            if (value.isBlank()) fallback else Color.parseColor(value)
        } catch (_: Throwable) {
            fallback
        }
    }

    internal fun ellipsize(value: String, paint: Paint, maxWidth: Float): String {
        if (paint.measureText(value) <= maxWidth) {
            return value
        }
        var candidate = value
        while (candidate.isNotEmpty() && paint.measureText("$candidate...") > maxWidth) {
            candidate = candidate.dropLast(1)
        }
        return if (candidate.isEmpty()) "..." else "$candidate..."
    }

    private fun wrapTextLine(value: String, paint: Paint, maxWidth: Float): List<String> {
        if (paint.measureText(value) <= maxWidth) {
            return listOf(value)
        }
        val words = value.split(Regex("\\s+")).filter { word -> word.isNotBlank() }
        if (words.size <= 1) {
            return wrapTextByCharacters(value, paint, maxWidth)
        }
        val lines = mutableListOf<String>()
        var current = ""
        words.forEach { word ->
            val candidate = if (current.isBlank()) word else "$current $word"
            if (paint.measureText(candidate) <= maxWidth) {
                current = candidate
            } else {
                if (current.isNotBlank()) {
                    lines.add(current)
                }
                current = word
            }
        }
        if (current.isNotBlank()) {
            lines.add(current)
        }
        return lines
    }

    private fun wrapTextByCharacters(value: String, paint: Paint, maxWidth: Float): List<String> {
        val lines = mutableListOf<String>()
        var current = ""
        value.forEach { character ->
            val candidate = current + character
            if (current.isNotEmpty() && paint.measureText(candidate) > maxWidth) {
                lines.add(current)
                current = character.toString()
            } else {
                current = candidate
            }
        }
        if (current.isNotEmpty()) {
            lines.add(current)
        }
        return lines.ifEmpty { listOf(ellipsize(value, paint, maxWidth)) }
    }
}

private const val MAX_VRM_JSON_CHUNK_BYTES = 16 * 1024 * 1024
private const val VRM_METADATA_FAILURE_RETRY_MS = 3_000L

private data class AndroidVrmMetadataCacheEntry(
    val metadata: AndroidVrmModelMetadata?,
    val attemptedAtMs: Long
)

private data class AndroidVrmModelMetadata(
    val version: String,
    val humanoidBoneNames: Set<String>,
    val expressionNames: Set<String>,
    val meshPrimitiveCount: Int,
    val skinnedMeshPrimitiveCount: Int,
    val skinJointCount: Int,
    val positionAccessorCount: Int,
    val vertexCount: Int,
    val indexCount: Int,
    val boundsAccessorCount: Int,
    val skinningAttributePrimitiveCount: Int,
    val trianglePrimitiveCount: Int,
    val unsupportedPrimitiveModeCount: Int,
    val normalAccessorCount: Int,
    val texcoordAccessorCount: Int,
    val morphTargetCount: Int,
    val materialCount: Int,
    val textureCount: Int,
    val imageCount: Int,
    val unsupportedImageMimeCount: Int,
    val transparentMaterialCount: Int
)

private data class AndroidVrmRenderabilityMetadata(
    val meshPrimitiveCount: Int,
    val skinnedMeshPrimitiveCount: Int,
    val skinJointCount: Int,
    val positionAccessorCount: Int,
    val vertexCount: Int,
    val indexCount: Int,
    val boundsAccessorCount: Int,
    val skinningAttributePrimitiveCount: Int,
    val trianglePrimitiveCount: Int,
    val unsupportedPrimitiveModeCount: Int,
    val normalAccessorCount: Int,
    val texcoordAccessorCount: Int,
    val morphTargetCount: Int,
    val materialCount: Int,
    val textureCount: Int,
    val imageCount: Int,
    val unsupportedImageMimeCount: Int,
    val transparentMaterialCount: Int
)

private data class RenderGraphNode(
    val id: String,
    val kind: String,
    val order: Int,
    val transform: RenderTransform,
    val payload: JSONObject,
    var chatModel: ChatOverlayModel? = null,
    var chatStarts: Map<String, Long> = emptyMap()
)

private data class RenderTransform(
    val x: Float = 0f,
    val y: Float = 0f,
    val width: Float = 1f,
    val height: Float = 1f,
    val rotation: Float = 0f,
    val opacity: Float = 1f
)

private class LayeredRigCanvasAttempt(
    val parse: LayeredRigSourceParse,
    val overlay: CanvasOverlayItem?
)

private class LayeredRigFilterAttempt(
    val parse: LayeredRigSourceParse,
    val filter: AndroidLayeredRigFilterRender?,
    val failureCode: String?
)

/** The last full RootEncoder application; the fast path only reuses it for the same GlInterface instance. */
private class LayeredRigFilterState(
    val glInterface: GlInterface,
    val structureKey: String,
    val filter: AndroidLayeredRigFilterRender?,
    val fastPathEligible: Boolean,
    val result: AndroidCompositionResult
)

private data class RootEncoderFilterItem(
    val filter: BaseObjectFilterRender,
    val vrmFrame: AndroidVrmFrame? = null,
    val aspectFitSourceWidth: Int = 0,
    val aspectFitSourceHeight: Int = 0
)

internal fun AndroidCompositionResult.withVrmCoverage(): AndroidCompositionResult {
    val unproven = appliedKinds.count { it == "vrm" } - vrmPoseSummary.renderedSourceCount
    if (unproven <= 0) return this
    val kinds = appliedKinds.toMutableList()
    repeat(unproven) { kinds.remove("vrm") }
    return copy(
        appliedCount = appliedCount - unproven,
        appliedKinds = kinds,
        skippedCount = skippedCount + unproven,
        skippedKinds = skippedKinds + "vrm"
    )
}

internal class CanvasOverlayItem(
    val bitmap: Bitmap,
    val transform: ResolvedOverlayTransform,
    val pngTuberDeformation: CanvasPngTuberDeformation? = null,
    val fitBitmapToDestination: Boolean = false,
    val captionPlayback: AndroidCaptionPlayback<Bitmap>? = null,
    val rigFrameSource: LayeredRigFrameSource<Bitmap>? = null,
    val vrmFrame: AndroidVrmFrame? = null
) {
    val destinationRect = RectF()
    val contentDestinationRect = RectF()
    val sliceShader = (pngTuberDeformation as? CanvasPngTuberSliceDeformation)
        ?.shaderForOpacity(transform.opacity)
}

private class AndroidCaptionImageFilter(
    private val playback: AndroidCaptionPlayback<Bitmap>,
    private val pendingChatFrames: MutableList<Bitmap>? = null
) : ImageObjectFilterRender() {
    private var imageSet = false
    private var currentFrame: Bitmap? = null

    override fun drawFilter() {
        val frame = playback.frameAt(SystemClock.elapsedRealtime())
        if (!imageSet || currentFrame !== frame) {
            currentFrame = frame
            imageSet = true
            // RootEncoder owns and recycles each bitmap on its first texture upload.
            setImage(frame ?: Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888))
            if (frame != null) pendingChatFrames?.remove(frame)
        }
        super.drawFilter()
    }

    override fun release() {
        // Frames skipped by the GL clock have never been handed to RootEncoder.
        pendingChatFrames?.forEach { it.recycle() }
        pendingChatFrames?.clear()
        super.release()
    }
}

internal sealed interface CanvasPngTuberDeformation

internal class CanvasPngTuberMeshDeformation(
    val columns: Int,
    val rows: Int,
    val normalizedVertices: FloatArray,
    val canvasVertices: FloatArray
) : CanvasPngTuberDeformation

internal class CanvasPngTuberSliceDeformation(
    bitmap: Bitmap,
    vertexBatch: AvatarIllustrationSliceVertexBatch
) : CanvasPngTuberDeformation {
    val normalizedDestinationVertices = vertexBatch.normalizedDestinationVertices
    val sourceTextureVertices = vertexBatch.sourceTextureVertices
    val canvasVertices = FloatArray(vertexBatch.normalizedDestinationVertices.size)
    val bitmapShader = BitmapShader(bitmap, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP)

    fun shaderForOpacity(opacity: Float): Shader {
        val alpha = (opacity.coerceIn(0f, 1f) * 255f).roundToInt().coerceIn(0, 255)
        if (alpha >= 255) return bitmapShader
        return ComposeShader(
            bitmapShader,
            LinearGradient(
                0f,
                0f,
                1f,
                0f,
                Color.argb(alpha, 255, 255, 255),
                Color.argb(alpha, 255, 255, 255),
                Shader.TileMode.CLAMP
            ),
            PorterDuff.Mode.DST_IN
        )
    }
}

internal data class ResolvedOverlayTransform(
    val x: Float,
    val y: Float,
    val width: Float,
    val height: Float,
    val rotation: Float,
    val opacity: Float
)

internal data class PngTuberMotion(
    val offsetX: Float = 0f,
    val offsetY: Float = 0f,
    val rotation: Float = 0f,
    val scaleX: Float = 1f,
    val scaleY: Float = 1f,
    val depthTilt: Float = 0f,
    val meshWarp: Float = 0f,
    val eyeSquint: Float = 0f,
    val leftEyeSquint: Float = 0f,
    val rightEyeSquint: Float = 0f,
    val mouthDeform: Float = 0f,
    val hairSway: Float = 0f,
    val shoulderSway: Float = 0f,
    val rig: PngTuberRig = PngTuberRig()
)

internal data class PngTuberRig(
    val deformationMode: String = "slices-v1",
    val meshColumns: Int = 8,
    val meshRows: Int = 16,
    val faceCenterX: Float = 0.5f,
    val faceCenterY: Float = 0.42f,
    val faceRange: Float = 0.34f,
    val hairLineY: Float = 0.34f,
    val shoulderLineY: Float = 0.62f,
    val leftEyeX: Float = 0.42f,
    val rightEyeX: Float = 0.58f,
    val eyeLineY: Float = 0.35f,
    val mouthCenterX: Float = 0.5f,
    val mouthLineY: Float = 0.5f,
    val sliceCount: Int = 24
)
