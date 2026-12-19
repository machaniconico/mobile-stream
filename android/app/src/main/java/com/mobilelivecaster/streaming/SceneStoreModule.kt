package com.mobilelivecaster.streaming

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.graphics.PointF
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.system.Os
import android.util.Base64
import android.util.Log
import android.webkit.MimeTypeMap
import androidx.exifinterface.media.ExifInterface
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.module.annotations.ReactModule
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.Face
import com.google.mlkit.vision.face.FaceContour
import com.google.mlkit.vision.face.FaceDetection
import com.google.mlkit.vision.face.FaceDetector
import com.google.mlkit.vision.face.FaceDetectorOptions
import com.google.mlkit.vision.face.FaceLandmark
import com.google.android.gms.tasks.Task
import com.mobilelivecaster.BuildConfig
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.util.UUID
import java.util.concurrent.Executor
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import org.json.JSONArray
import org.json.JSONObject

@ReactModule(name = SceneStoreModule.NAME)
class SceneStoreModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        const val NAME = "LiveCasterSceneStore"
        private const val PREFS_NAME = "mobile_live_caster_scene_store"
        private const val SCENE_JSON = "scene_json"
        private const val SESSION_SUMMARIES_JSON = "session_summaries_json"
        private const val SESSION_SUMMARIES_ENCRYPTED = "session_summaries_encrypted_v1"
        private const val SESSION_SUMMARIES_PURPOSE = "session-summaries-v1"
        private const val VALIDATION_RUNS_JSON = "validation_runs_json"
        private const val VALIDATION_RUNS_ENCRYPTED = "validation_runs_encrypted_v1"
        private const val VALIDATION_RUNS_PURPOSE = "validation-runs-v1"
        internal const val SCENE_ASSETS_DIR = "scene-assets"
        private const val STILL_IMAGE_PICK_REQUEST_CODE = 42071
        private const val VRM_MODEL_PICK_REQUEST_CODE = 42072
        private const val LIVE2D_MODEL_PICK_REQUEST_CODE = 42073
        private const val LAYERED_RIG_PACKAGE_PICK_REQUEST_CODE = 42074
        private const val LAYERED_RIG_ZIP_PICK_REQUEST_CODE = 42075
        private const val LAYERED_RIG_ILLUSTRATION_PICK_REQUEST_CODE = 42076
        private const val LAYERED_RIG_IMPORT_FAILED = "layered_rig_import_failed"
        private const val SCENE_ASSET_STAGING_PREFIX = ".scene-asset-staging-"
        private const val TAG = "SceneStoreModule"
        private val sceneAssetCopyLock = Any()
    }

    private val diagnosticHistoryCipher = DiagnosticHistoryCipher()
    private val directExecutor = Executor { command -> command.run() }
    private val assetIoExecutor: ExecutorService = Executors.newSingleThreadExecutor { command ->
        Thread(command, "MobileLiveCaster-scene-asset-io").apply { isDaemon = true }
    }
    private val pendingLive2DCleanupStore = Live2DPendingCleanupStore(
        reactContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    )
    private val assetPromiseLock = Any()
    private val pendingAssetPromises = mutableSetOf<Promise>()
    private var live2DImportInFlight = false
    @Volatile
    private var moduleInvalidated = false
    private var pendingPicker: PendingSceneAssetPicker? = null
    private val layeredRigMlBridge = LayeredRigMlSegmentationBridge()
    private val layeredRigImportController by lazy {
        val filesDir = reactContext.filesDir
        val packagesRoot = LayeredRigPackageReferencePolicy.packagesRoot(filesDir)
        LayeredRigPackageImportController(
            filesDir,
            BuildConfig.LAYERED_RIG_ENABLED,
            { LayeredRigBroadcastRetention.packageIds(packagesRoot) },
            LayeredRigBroadcastRetention.lock
        )
    }
    private val activityEventListener: ActivityEventListener = object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
            if (
                requestCode != STILL_IMAGE_PICK_REQUEST_CODE &&
                requestCode != VRM_MODEL_PICK_REQUEST_CODE &&
                requestCode != LIVE2D_MODEL_PICK_REQUEST_CODE &&
                requestCode != LAYERED_RIG_PACKAGE_PICK_REQUEST_CODE &&
                requestCode != LAYERED_RIG_ZIP_PICK_REQUEST_CODE &&
                requestCode != LAYERED_RIG_ILLUSTRATION_PICK_REQUEST_CODE
            ) {
                return
            }

            val selection = consumePendingPickerResult(requestCode, resultCode, data) ?: return
            val promise = selection.promise
            val filenameHint = selection.filenameHint
            val assetKind = selection.assetKind
            val uri = selection.uri

            if (requestCode == LAYERED_RIG_ILLUSTRATION_PICK_REQUEST_CODE) {
                enqueuePickedLayeredRigIllustration(uri, promise)
                return
            }
            if (assetKind == SceneAssetKind.LAYERED_RIG_PACKAGE) {
                enqueuePickedLayeredRigPackageImport(selection, requestCode == LAYERED_RIG_ZIP_PICK_REQUEST_CODE)
                return
            }
            if (assetKind == SceneAssetKind.LIVE2D_MODEL) {
                enqueueLive2DModelPackageImport(
                    uri,
                    uri.toString(),
                    filenameHint,
                    promise,
                    promiseAlreadyRegistered = true
                )
                return
            }
            enqueueSceneAssetCopy(
                uri,
                uri.toString(),
                filenameHint,
                assetKind,
                promise,
                promiseAlreadyRegistered = true
            )
        }
    }

    init {
        reactContext.addActivityEventListener(activityEventListener)
        try {
            assetIoExecutor.execute { retryPendingLive2DPackageCleanup() }
        } catch (error: RejectedExecutionException) {
            Log.w(TAG, "Pending Live2D package cleanup could not be scheduled", error)
        }
    }

    override fun getName(): String = NAME

    private fun enqueuePickedLayeredRigPackageImport(selection: PendingSceneAssetSelection, zipOnly: Boolean) {
        enqueueLayeredRigPackageImport(selection.retainPackageIds, selection.promise, promiseAlreadyRegistered = true) {
            layeredRigContentSource(selection.uri, zipOnly)
        }
    }

    /** Runs on the I/O worker. A document under a tree grant can itself be a file. */
    private fun layeredRigContentSource(rawUri: Uri, zipOnly: Boolean = false): LayeredRigPackageSource {
        val uri = rawUri.normalizeScheme()
        val resolver = reactContext.contentResolver
        fun rejected(code: String) = LayeredRigPackageSource { LayeredRigPackageSourceRead.Rejected(code) }

        return try {
            val tree = DocumentsContract.isTreeUri(uri)
            val document = DocumentsContract.isDocumentUri(reactContext, uri)
            if (uri.scheme != "content" || (!tree && !document)) {
                return rejected("E_FS_ROOT_INVALID")
            }
            if (tree && (!document || DocumentsContract.getDocumentId(uri) == DocumentsContract.getTreeDocumentId(uri))) {
                if (zipOnly) return rejected("E_FS_ROOT_INVALID")
                return LayeredRigListingPackageSource(LayeredRigDocumentTreeListing(resolver, uri))
            }
            if (resolver.getType(uri) == DocumentsContract.Document.MIME_TYPE_DIR) {
                if (zipOnly || !tree) return rejected("E_FS_ROOT_INVALID")
                return LayeredRigListingPackageSource(
                    LayeredRigDocumentTreeListing(resolver, uri, DocumentsContract.getDocumentId(uri))
                )
            }
            val filename = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
                if (it.moveToFirst()) it.getString(0) else null
            } ?: return rejected(LayeredRigPackageStaging.IO_CODE)
            LayeredRigZipPackageSource(filename) { resolver.openInputStream(uri) }
        } catch (_: Exception) {
            rejected(LayeredRigPackageStaging.IO_CODE)
        }
    }

    override fun invalidate() {
        reactContext.removeActivityEventListener(activityEventListener)
        val (pickerPromise, assetPromises) = synchronized(assetPromiseLock) {
            moduleInvalidated = true
            live2DImportInFlight = false
            val picker = pendingPicker?.promise
            pendingPicker = null
            val assets = pendingAssetPromises.toList()
            pendingAssetPromises.clear()
            picker to assets
        }
        pickerPromise?.reject("scene_store_invalidated", "The scene store was invalidated")
        assetPromises.forEach { promise ->
            promise.reject("scene_store_invalidated", "The scene store was invalidated")
        }
        assetIoExecutor.shutdownNow()
        super.invalidate()
    }

    @ReactMethod
    fun saveScene(sceneJson: String, promise: Promise) {
        try {
            prefs().edit().putString(SCENE_JSON, sceneJson).apply()
            promise.resolve(true)
        } catch (error: Throwable) {
            promise.reject("scene_store_save_failed", error)
        }
    }

    @ReactMethod
    fun loadScene(promise: Promise) {
        try {
            promise.resolve(prefs().getString(SCENE_JSON, null))
        } catch (error: Throwable) {
            promise.reject("scene_store_load_failed", error)
        }
    }

    @ReactMethod
    fun clearScene(promise: Promise) {
        prefs().edit().remove(SCENE_JSON).apply()
        promise.resolve(true)
    }

    @ReactMethod
    fun prepareStillImageAsset(sourceUri: String, filenameHint: String, promise: Promise) {
        val trimmedUri = sourceUri.trim()
        if (trimmedUri.isEmpty()) {
            promise.reject("scene_asset_empty_uri", "Still-image asset URI is empty")
            return
        }

        enqueueSceneAssetCopy(
            Uri.parse(trimmedUri),
            trimmedUri,
            filenameHint,
            SceneAssetKind.STILL_IMAGE,
            promise
        )
    }

    @ReactMethod
    fun pickStillImageAsset(filenameHint: String, promise: Promise) {
        val activity = reactContext.currentActivity
        if (activity == null) {
            promise.reject("scene_asset_picker_unavailable", "No Activity is available to present the image picker")
            return
        }
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "image/*"
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        if (!registerPendingPicker(
                promise,
                filenameHint,
                SceneAssetKind.STILL_IMAGE,
                STILL_IMAGE_PICK_REQUEST_CODE
            )) {
            promise.reject("scene_asset_picker_busy", "A still-image picker is already open or unavailable")
            return
        }

        try {
            activity.startActivityForResult(intent, STILL_IMAGE_PICK_REQUEST_CODE)
        } catch (error: Throwable) {
            rejectPendingPickerStartFailure(promise, error)
        }
    }

    @ReactMethod
    fun analyzeStillImageAsset(sourceUri: String, promise: Promise) {
        val trimmedUri = sourceUri.trim()
        if (trimmedUri.isEmpty()) {
            promise.resolve(null)
            return
        }

        if (!registerAssetPromise(promise, requireExclusiveImport = false)) {
            promise.reject("scene_asset_analysis_unavailable", "Still-image analysis is unavailable")
            return
        }
        try {
            assetIoExecutor.execute {
                analyzeStillImageAssetOnWorker(trimmedUri, promise)
            }
        } catch (error: RejectedExecutionException) {
            settleAssetPromise(promise) {
                promise.reject("scene_asset_analysis_unavailable", "Still-image analysis is unavailable", error)
            }
        }
    }

    private fun analyzeStillImageAssetOnWorker(trimmedUri: String, promise: Promise) {
        var ownedBitmap: Bitmap? = null
        try {
            val decodedBitmap = decodeStillImageBitmap(trimmedUri)
            ownedBitmap = decodedBitmap
            if (decodedBitmap == null) {
                settleAssetPromise(promise) { promise.resolve(null) }
                return
            }
            val analysisBitmap = scaleStillImageBitmapForAnalysis(decodedBitmap)
            if (analysisBitmap !== decodedBitmap) {
                decodedBitmap.recycle()
                ownedBitmap = analysisBitmap
            }
            val result = analyzeStillImageBitmap(analysisBitmap)
            if (result == null) {
                recycleBitmap(analysisBitmap)
                ownedBitmap = null
                settleAssetPromise(promise) { promise.resolve(null) }
                return
            }

            val detector = createStillImageFaceDetectorOrNull()
            if (detector == null) {
                recycleBitmap(analysisBitmap)
                ownedBitmap = null
                settleAssetPromise(promise) { promise.resolve(result.toString()) }
                return
            }
            try {
                val inputImage = InputImage.fromBitmap(analysisBitmap, 0)
                observeStillImageFaceDetectionTask(
                    task = detector.process(inputImage),
                    executor = directExecutor,
                    onComplete = { faces ->
                        if (faces != null) {
                            runCatching {
                                createFaceDetectorInput(faces, analysisBitmap.width, analysisBitmap.height)?.let { detectorInput ->
                                    result.put("detectorInput", detectorInput)
                                }
                            }
                        }
                        settleAssetPromise(promise) { promise.resolve(result.toString()) }
                    },
                    onCleanup = {
                        detector.close()
                        recycleBitmap(analysisBitmap)
                    }
                )
                ownedBitmap = null
            } catch (_: Throwable) {
                detector.close()
                recycleBitmap(analysisBitmap)
                ownedBitmap = null
                settleAssetPromise(promise) { promise.resolve(result.toString()) }
            }
        } catch (error: Throwable) {
            ownedBitmap?.let(::recycleBitmap)
            settleAssetPromise(promise) { promise.reject("scene_asset_analysis_failed", error) }
        }
    }

    private fun createStillImageFaceDetectorOrNull(): FaceDetector? = runCatching {
        FaceDetection.getClient(
            FaceDetectorOptions.Builder()
                .setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_ACCURATE)
                .setLandmarkMode(FaceDetectorOptions.LANDMARK_MODE_ALL)
                .setContourMode(FaceDetectorOptions.CONTOUR_MODE_ALL)
                .setClassificationMode(FaceDetectorOptions.CLASSIFICATION_MODE_NONE)
                .setMinFaceSize(0.1f)
                .build()
        )
    }.getOrNull()

    @ReactMethod
    fun prepareVrmModelAsset(sourceUri: String, filenameHint: String, promise: Promise) {
        val trimmedUri = sourceUri.trim()
        if (trimmedUri.isEmpty()) {
            promise.reject("scene_asset_empty_uri", "VRM model asset URI is empty")
            return
        }

        enqueueSceneAssetCopy(
            Uri.parse(trimmedUri),
            trimmedUri,
            filenameHint,
            SceneAssetKind.VRM_MODEL,
            promise
        )
    }

    @ReactMethod
    fun pickVrmModelAsset(filenameHint: String, promise: Promise) {
        val activity = reactContext.currentActivity
        if (activity == null) {
            promise.reject("scene_asset_picker_unavailable", "No Activity is available to present the VRM model picker")
            return
        }
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            putExtra(
                Intent.EXTRA_MIME_TYPES,
                arrayOf("model/gltf-binary", "application/octet-stream", "application/x-vrm", "application/vnd.vrm")
            )
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        if (!registerPendingPicker(
                promise,
                filenameHint,
                SceneAssetKind.VRM_MODEL,
                VRM_MODEL_PICK_REQUEST_CODE
            )) {
            promise.reject("scene_asset_picker_busy", "A scene asset picker is already open or unavailable")
            return
        }

        try {
            activity.startActivityForResult(intent, VRM_MODEL_PICK_REQUEST_CODE)
        } catch (error: Throwable) {
            rejectPendingPickerStartFailure(promise, error)
        }
    }

    @ReactMethod
    fun prepareLive2DModelAsset(sourceUri: String, filenameHint: String, promise: Promise) {
        val trimmedUri = sourceUri.trim()
        if (trimmedUri.isEmpty()) {
            promise.reject("scene_asset_empty_uri", "Live2D model package URI is empty")
            return
        }

        val uri = Uri.parse(trimmedUri)
        enqueueLive2DModelPackageImport(uri, trimmedUri, filenameHint, promise)
    }

    @ReactMethod
    fun pickLive2DModelAsset(filenameHint: String, promise: Promise) {
        val activity = reactContext.currentActivity
        if (activity == null) {
            promise.reject("scene_asset_picker_unavailable", "No Activity is available to present the Live2D model picker")
            return
        }
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_GRANT_PREFIX_URI_PERMISSION)
        }
        if (!registerPendingPicker(
                promise,
                filenameHint,
                SceneAssetKind.LIVE2D_MODEL,
                LIVE2D_MODEL_PICK_REQUEST_CODE
            )) {
            promise.reject("scene_asset_picker_busy", "A scene asset picker is already open or unavailable")
            return
        }

        try {
            activity.startActivityForResult(intent, LIVE2D_MODEL_PICK_REQUEST_CODE)
        } catch (error: Throwable) {
            rejectPendingPickerStartFailure(promise, error)
        }
    }

    @ReactMethod
    fun discardLive2DModelAsset(modelJsonUri: String, promise: Promise) {
        if (!registerAssetPromise(promise, requireExclusiveImport = false)) {
            promise.reject("scene_asset_cleanup_unavailable", "Live2D model package cleanup is unavailable")
            return
        }
        try {
            assetIoExecutor.execute {
                try {
                    val removed = Live2DModelPackageImporter(reactContext, SCENE_ASSETS_DIR).discard(modelJsonUri)
                    settleAssetPromise(promise) { promise.resolve(removed) }
                } catch (error: Throwable) {
                    settleAssetPromise(promise) { promise.reject("scene_asset_cleanup_failed", error) }
                }
            }
        } catch (error: RejectedExecutionException) {
            settleAssetPromise(promise) {
                promise.reject("scene_asset_cleanup_unavailable", "Live2D model package cleanup is unavailable", error)
            }
        }
    }

    @ReactMethod
    fun prepareLayeredRigPackage(sourceUri: String, retainPackageIds: ReadableArray, promise: Promise) {
        enqueueLayeredRigPackageImport(retainPackageIds.toArrayList(), promise) {
            when (val resolution = LayeredRigImportSourcePolicy.resolve(sourceUri, layeredRigAppOwnedRoots())) {
                is LayeredRigImportSourcePolicy.Resolution.LocalDirectory ->
                    LayeredRigDirectoryPackageSource(resolution.directory)
                is LayeredRigImportSourcePolicy.Resolution.LocalZip ->
                    LayeredRigZipPackageSource(resolution.file.name) { FileInputStream(resolution.file) }
                is LayeredRigImportSourcePolicy.Resolution.ContentUri ->
                    layeredRigContentSource(Uri.parse(resolution.uri))
                LayeredRigImportSourcePolicy.Resolution.Untrusted -> null
            }
        }
    }

    @ReactMethod
    fun pickLayeredRigPackage(retainPackageIds: ReadableArray, promise: Promise) {
        pickLayeredRigSource(retainPackageIds, promise, LAYERED_RIG_PACKAGE_PICK_REQUEST_CODE)
    }

    @ReactMethod
    fun pickLayeredRigZipPackage(retainPackageIds: ReadableArray, promise: Promise) {
        pickLayeredRigSource(retainPackageIds, promise, LAYERED_RIG_ZIP_PICK_REQUEST_CODE)
    }

    @ReactMethod
    fun pickLayeredRigIllustration(promise: Promise) {
        if (!BuildConfig.LAYERED_RIG_ENABLED) {
            promise.reject("layered_rig_feature_disabled", "Layered rig sources are disabled in this build")
            return
        }
        val activity = reactContext.currentActivity
        if (activity == null) {
            promise.reject("scene_asset_picker_unavailable", "The illustration picker is unavailable")
            return
        }
        val requestCode = LAYERED_RIG_ILLUSTRATION_PICK_REQUEST_CODE
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            type = "image/*"
            putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("image/png", "image/jpeg"))
        }
        if (!registerPendingPicker(promise, "", SceneAssetKind.STILL_IMAGE, requestCode)) {
            promise.reject("scene_asset_picker_busy", "A scene asset picker is already open or unavailable")
            return
        }
        launchLayeredRigPicker(activity, intent, requestCode, promise, "The illustration picker could not be opened")
    }

    @ReactMethod
    fun predictLayeredRigForegroundPrior(requestJson: String, promise: Promise) {
        if (!BuildConfig.LAYERED_RIG_ENABLED) {
            promise.reject("layered_rig_feature_disabled", "Layered rig sources are disabled in this build")
            return
        }
        val failed = LayeredRigMlSegmentationBridge.INFERENCE_FAILED
        if (!registerAssetPromise(promise, requireExclusiveImport = false)) {
            promise.reject(failed, failed)
            return
        }
        try {
            assetIoExecutor.execute {
                if (moduleInvalidated) return@execute
                val result = try {
                    layeredRigMlBridge.predict(requestJson)
                } catch (error: Throwable) {
                    val code = (error as? LayeredRigMlSegmentationBridge.Rejected)?.code ?: failed
                    settleAssetPromise(promise) { promise.reject(code, code) }
                    return@execute
                }
                settleAssetPromise(promise) { promise.resolve(result) }
            }
        } catch (_: RejectedExecutionException) {
            settleAssetPromise(promise) { promise.reject(failed, failed) }
        }
    }

    @ReactMethod
    fun stageGeneratedLayeredRigZip(zipBase64: String, retainPackageIds: ReadableArray, promise: Promise) {
        if (!BuildConfig.LAYERED_RIG_ENABLED) {
            promise.reject("layered_rig_feature_disabled", "Layered rig sources are disabled in this build")
            return
        }
        if (zipBase64.length > LayeredRigIllustrationIngress.ZIP_BASE64_LIMIT) {
            val code = "E_RIG_GENERATED_ZIP_TOO_LARGE"
            promise.reject(code, code)
            return
        }
        enqueueLayeredRigPackageImport(retainPackageIds.toArrayList(), promise) { registerScratch ->
            val invalid = "E_IMAGE_SYNTHESIS_FAILED"
            val expectedSize = LayeredRigIllustrationIngress.zipDecodedLength(zipBase64)
                ?: throw LayeredRigIllustrationIngress.Rejected(invalid)
            val bytes = Base64.decode(zipBase64, Base64.NO_WRAP)
            if (bytes.size != expectedSize) throw LayeredRigIllustrationIngress.Rejected(invalid)
            val scratch = File.createTempFile("layered-rig-generated-", ".zip", reactContext.cacheDir)
            registerScratch(scratch)
            scratch.writeBytes(bytes)
            LayeredRigZipPackageSource(scratch.name) { FileInputStream(scratch) }
        }
    }

    private fun enqueuePickedLayeredRigIllustration(rawUri: Uri, promise: Promise) {
        try {
            assetIoExecutor.execute {
                if (moduleInvalidated) return@execute
                try {
                    val uri = rawUri.normalizeScheme()
                    require(uri.scheme == "content" && DocumentsContract.isDocumentUri(reactContext, uri))
                    val bytes = requireNotNull(reactContext.contentResolver.openInputStream(uri)).use {
                        LayeredRigIllustrationIngress.snapshot(it) { !moduleInvalidated }
                    }
                    if (moduleInvalidated) return@execute
                    val pixels = LayeredRigIllustrationIngress.decode(bytes)
                    val result = Arguments.createMap().apply {
                        putInt("width", pixels.width)
                        putInt("height", pixels.height)
                        putString("rgbaBase64", Base64.encodeToString(pixels.rgba, Base64.NO_WRAP))
                    }
                    settleAssetPromise(promise) { promise.resolve(result) }
                } catch (error: Throwable) {
                    val code = (error as? LayeredRigIllustrationIngress.Rejected)?.code ?: "E_IMAGE_DECODE_FAILED"
                    settleAssetPromise(promise) { promise.reject(code, code) }
                }
            }
        } catch (_: RejectedExecutionException) {
            settleAssetPromise(promise) { promise.reject("E_IMAGE_DECODE_FAILED", "E_IMAGE_DECODE_FAILED") }
        }
    }

    private fun pickLayeredRigSource(retainPackageIds: ReadableArray, promise: Promise, requestCode: Int) {
        if (!BuildConfig.LAYERED_RIG_ENABLED) {
            promise.reject("layered_rig_feature_disabled", "Layered rig sources are disabled in this build")
            return
        }
        val retain = retainPackageIds.toArrayList()
        val activity = reactContext.currentActivity
        if (activity == null) {
            promise.reject("scene_asset_picker_unavailable", "No Activity is available to present the layered rig package picker")
            return
        }
        val intent = if (requestCode == LAYERED_RIG_ZIP_PICK_REQUEST_CODE) {
            Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                type = "*/*"
                putExtra(
                    Intent.EXTRA_MIME_TYPES,
                    arrayOf("application/zip", "application/x-zip-compressed", "application/octet-stream")
                )
            }
        } else {
            Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_GRANT_PREFIX_URI_PERMISSION)
            }
        }
        if (!registerPendingPicker(
                promise,
                "",
                SceneAssetKind.LAYERED_RIG_PACKAGE,
                requestCode,
                retain
            )) {
            promise.reject("scene_asset_picker_busy", "A scene asset picker is already open or unavailable")
            return
        }

        launchLayeredRigPicker(activity, intent, requestCode, promise, "The layered rig package picker could not be opened")
    }

    @ReactMethod
    fun discardLayeredRigPackage(packageId: String, promise: Promise) {
        if (!registerAssetPromise(promise, requireExclusiveImport = false)) {
            promise.reject(LAYERED_RIG_IMPORT_FAILED, "Layered rig package cleanup is unavailable")
            return
        }
        try {
            assetIoExecutor.execute {
                val outcome = try {
                    layeredRigImportController.discard(packageId)
                } catch (error: Throwable) {
                    LayeredRigPackageImportController.Outcome.Rejected(LAYERED_RIG_IMPORT_FAILED, "Layered rig package cleanup failed")
                }
                settleLayeredRigOutcome(promise, outcome)
            }
        } catch (error: RejectedExecutionException) {
            settleAssetPromise(promise) {
                promise.reject(LAYERED_RIG_IMPORT_FAILED, "Layered rig package cleanup is unavailable", error)
            }
        }
    }

    @ReactMethod
    fun saveSessionSummaries(summariesJson: String, promise: Promise) {
        try {
            saveDiagnosticHistory(
                SESSION_SUMMARIES_ENCRYPTED,
                SESSION_SUMMARIES_JSON,
                SESSION_SUMMARIES_PURPOSE,
                summariesJson
            )
            promise.resolve(true)
        } catch (error: Throwable) {
            promise.reject("session_summary_store_save_failed", error)
        }
    }

    @ReactMethod
    fun loadSessionSummaries(promise: Promise) {
        try {
            promise.resolve(
                loadDiagnosticHistory(
                    SESSION_SUMMARIES_ENCRYPTED,
                    SESSION_SUMMARIES_JSON,
                    SESSION_SUMMARIES_PURPOSE
                )
            )
        } catch (error: Throwable) {
            promise.reject("session_summary_store_load_failed", error)
        }
    }

    @ReactMethod
    fun clearSessionSummaries(promise: Promise) {
        try {
            clearDiagnosticHistory(SESSION_SUMMARIES_ENCRYPTED, SESSION_SUMMARIES_JSON)
            promise.resolve(true)
        } catch (error: Throwable) {
            promise.reject("session_summary_store_clear_failed", error)
        }
    }

    @ReactMethod
    fun saveValidationRuns(runsJson: String, promise: Promise) {
        try {
            saveDiagnosticHistory(
                VALIDATION_RUNS_ENCRYPTED,
                VALIDATION_RUNS_JSON,
                VALIDATION_RUNS_PURPOSE,
                runsJson
            )
            promise.resolve(true)
        } catch (error: Throwable) {
            promise.reject("validation_run_store_save_failed", error)
        }
    }

    @ReactMethod
    fun loadValidationRuns(promise: Promise) {
        try {
            promise.resolve(
                loadDiagnosticHistory(
                    VALIDATION_RUNS_ENCRYPTED,
                    VALIDATION_RUNS_JSON,
                    VALIDATION_RUNS_PURPOSE
                )
            )
        } catch (error: Throwable) {
            promise.reject("validation_run_store_load_failed", error)
        }
    }

    @ReactMethod
    fun clearValidationRuns(promise: Promise) {
        try {
            clearDiagnosticHistory(VALIDATION_RUNS_ENCRYPTED, VALIDATION_RUNS_JSON)
            promise.resolve(true)
        } catch (error: Throwable) {
            promise.reject("validation_run_store_clear_failed", error)
        }
    }

    private fun prefs() = reactContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    private fun saveDiagnosticHistory(encryptedKey: String, legacyKey: String, purpose: String, plaintext: String) {
        val envelope = diagnosticHistoryCipher.encrypt(plaintext, purpose)
        check(prefs().edit().putString(encryptedKey, envelope).remove(legacyKey).commit()) {
            "Encrypted diagnostic history could not be committed"
        }
    }

    private fun loadDiagnosticHistory(encryptedKey: String, legacyKey: String, purpose: String): String? {
        val preferences = prefs()
        val encrypted = preferences.getString(encryptedKey, null)
        if (encrypted != null) {
            return diagnosticHistoryCipher.decrypt(encrypted, purpose)
        }
        val legacy = preferences.getString(legacyKey, null) ?: return null
        val envelope = diagnosticHistoryCipher.encrypt(legacy, purpose)
        check(preferences.edit().putString(encryptedKey, envelope).remove(legacyKey).commit()) {
            "Legacy diagnostic history could not be migrated"
        }
        return legacy
    }

    private fun clearDiagnosticHistory(encryptedKey: String, legacyKey: String) {
        check(prefs().edit().remove(encryptedKey).remove(legacyKey).commit()) {
            "Diagnostic history could not be cleared"
        }
    }

    private fun copySceneAsset(uri: Uri, rawUri: String, filenameHint: String, assetKind: SceneAssetKind): String =
        synchronized(sceneAssetCopyLock) {
            val extension = assetExtension(uri, filenameHint, assetKind)
            val baseName = safeAssetBaseName(assetBaseName(uri, filenameHint))
            val destinationDir = File(reactContext.filesDir, SCENE_ASSETS_DIR)
            check(destinationDir.mkdirs() || destinationDir.isDirectory) {
                "Scene assets directory could not be created"
            }
            destinationDir.listFiles()
                .orEmpty()
                .filter { it.name.startsWith(SCENE_ASSET_STAGING_PREFIX) }
                .forEach { stale ->
                    check(stale.delete() || !stale.exists()) {
                        "Stale scene asset staging data could not be removed"
                    }
                }

            val staging = File(destinationDir, "$SCENE_ASSET_STAGING_PREFIX${UUID.randomUUID()}")
            val destination = File(destinationDir, "$baseName-${UUID.randomUUID()}.$extension")
            var committed = false
            try {
                openSceneAssetInputStream(uri, rawUri, assetKind).use { input ->
                    FileOutputStream(staging).use { output ->
                        val buffer = ByteArray(64 * 1024)
                        var copiedBytes = 0L
                        while (true) {
                            if (Thread.currentThread().isInterrupted) {
                                throw InterruptedException("${assetKind.label} asset copy was interrupted")
                            }
                            val count = input.read(buffer)
                            if (count < 0) break
                            if (count == 0) continue
                            require(copiedBytes <= assetKind.maximumBytes - count) {
                                "${assetKind.label} asset exceeds ${assetKind.maximumBytes / (1024 * 1024)} MiB"
                            }
                            output.write(buffer, 0, count)
                            copiedBytes += count
                        }
                        output.fd.sync()
                    }
                }
                check(!destination.exists()) { "Scene asset destination already exists" }
                Os.rename(staging.absolutePath, destination.absolutePath)
                committed = true
                Uri.fromFile(destination).toString()
            } finally {
                if (!committed && staging.exists()) {
                    check(staging.delete() || !staging.exists()) {
                        "Scene asset staging file could not be removed"
                    }
                }
            }
        }

    private fun importLive2DModelPackage(uri: Uri, rawUri: String, filenameHint: String): String =
        Live2DModelPackageImporter(reactContext, SCENE_ASSETS_DIR).import(uri, rawUri, filenameHint)

    private fun enqueueSceneAssetCopy(
        uri: Uri,
        rawUri: String,
        filenameHint: String,
        assetKind: SceneAssetKind,
        promise: Promise,
        promiseAlreadyRegistered: Boolean = false
    ) {
        if (!promiseAlreadyRegistered && !registerAssetPromise(promise, requireExclusiveImport = false)) {
            promise.reject("scene_asset_copy_unavailable", "${assetKind.label} asset copy is unavailable")
            return
        }
        try {
            assetIoExecutor.execute {
                try {
                    val preparedUri = copySceneAsset(uri, rawUri, filenameHint, assetKind)
                    settleAssetPromise(promise) { promise.resolve(preparedUri) }
                } catch (error: Throwable) {
                    settleAssetPromise(promise) { promise.reject("scene_asset_copy_failed", error) }
                }
            }
        } catch (error: RejectedExecutionException) {
            settleAssetPromise(promise) {
                promise.reject("scene_asset_copy_unavailable", "${assetKind.label} asset copy is unavailable", error)
            }
        }
    }

    private fun enqueueLive2DModelPackageImport(
        uri: Uri,
        rawUri: String,
        filenameHint: String,
        promise: Promise,
        promiseAlreadyRegistered: Boolean = false
    ) {
        if (!promiseAlreadyRegistered && !registerAssetPromise(promise, requireExclusiveImport = true)) {
            promise.reject("scene_asset_import_busy", "A Live2D model package import is already running")
            return
        }
        try {
            assetIoExecutor.execute {
                var preparedUri: String? = null
                try {
                    val importedUri = importLive2DModelPackage(uri, rawUri, filenameHint)
                    preparedUri = importedUri
                    val settled = settleAssetPromise(promise, releaseExclusiveImport = true) {
                        promise.resolve(importedUri)
                    }
                    if (!settled) {
                        preparedUri = null
                        cleanupUnclaimedLive2DPackage(importedUri)
                    } else {
                        preparedUri = null
                    }
                } catch (error: Throwable) {
                    preparedUri?.let { unclaimedUri ->
                        preparedUri = null
                        try {
                            cleanupUnclaimedLive2DPackage(unclaimedUri)
                        } catch (cleanupError: Throwable) {
                            error.addSuppressed(cleanupError)
                        }
                    }
                    val settled = try {
                        settleAssetPromise(promise, releaseExclusiveImport = true) {
                            promise.reject("scene_asset_copy_failed", error)
                        }
                    } catch (settlementError: Throwable) {
                        error.addSuppressed(settlementError)
                        false
                    }
                    if (!settled) {
                        Log.e(TAG, "Live2D import failed after its result recipient became unavailable", error)
                    }
                }
            }
        } catch (error: RejectedExecutionException) {
            settleAssetPromise(promise, releaseExclusiveImport = true) {
                promise.reject("scene_asset_import_unavailable", "Live2D model package import is unavailable", error)
            }
        }
    }

    /** Stages on [assetIoExecutor]. [source] runs there too, because resolving a local path canonicalises it. */
    private fun enqueueLayeredRigPackageImport(
        retainPackageIds: List<Any?>,
        promise: Promise,
        promiseAlreadyRegistered: Boolean = false,
        source: (registerScratch: (File) -> Unit) -> LayeredRigPackageSource?
    ) {
        if (!promiseAlreadyRegistered && !registerAssetPromise(promise, requireExclusiveImport = false)) {
            promise.reject(LAYERED_RIG_IMPORT_FAILED, "Layered rig package import is unavailable")
            return
        }
        try {
            assetIoExecutor.execute {
                if (moduleInvalidated) return@execute
                var scratch: File? = null
                val outcome = try {
                    val importSource = if (BuildConfig.LAYERED_RIG_ENABLED) source { scratch = it } else null
                    layeredRigImportController.prepare(importSource, retainPackageIds) { !moduleInvalidated }
                } catch (error: LayeredRigIllustrationIngress.Rejected) {
                    LayeredRigPackageImportController.Outcome.Rejected(error.code, error.code)
                } catch (_: Throwable) {
                    LayeredRigPackageImportController.Outcome.Rejected(LAYERED_RIG_IMPORT_FAILED, "Layered rig package import failed")
                } finally {
                    scratch?.delete()
                }
                settleLayeredRigOutcome(promise, outcome)
            }
        } catch (_: RejectedExecutionException) {
            settleAssetPromise(promise) {
                promise.reject(LAYERED_RIG_IMPORT_FAILED, "Layered rig package import is unavailable")
            }
        }
    }

    private fun settleLayeredRigOutcome(promise: Promise, outcome: LayeredRigPackageImportController.Outcome) {
        settleAssetPromise(promise) {
            when (outcome) {
                is LayeredRigPackageImportController.Outcome.Staged -> promise.resolve(
                    Arguments.createMap().apply {
                        putString("packageId", outcome.packageId)
                        putString("packageHash", outcome.packageHash)
                    }
                )
                is LayeredRigPackageImportController.Outcome.Discarded -> promise.resolve(outcome.removed)
                is LayeredRigPackageImportController.Outcome.Rejected -> promise.reject(outcome.code, outcome.message)
            }
        }
    }

    private fun layeredRigAppOwnedRoots(): List<File> = listOfNotNull(
        reactContext.filesDir,
        reactContext.cacheDir,
        reactContext.getExternalFilesDir(null),
        reactContext.externalCacheDir
    )

    private fun registerAssetPromise(promise: Promise, requireExclusiveImport: Boolean): Boolean =
        synchronized(assetPromiseLock) {
            if (moduleInvalidated || (requireExclusiveImport && live2DImportInFlight)) {
                false
            } else {
                if (requireExclusiveImport) {
                    live2DImportInFlight = true
                }
                pendingAssetPromises += promise
                true
            }
        }

    private fun settleAssetPromise(
        promise: Promise,
        releaseExclusiveImport: Boolean = false,
        action: () -> Unit
    ): Boolean = synchronized(assetPromiseLock) {
        if (releaseExclusiveImport) {
            live2DImportInFlight = false
        }
        if (moduleInvalidated || !pendingAssetPromises.contains(promise)) {
            false
        } else {
            action()
            pendingAssetPromises.remove(promise)
            true
        }
    }

    private fun cleanupUnclaimedLive2DPackage(modelJsonUri: String) {
        var persistenceError: Throwable? = null
        var cleanupQueued = false
        try {
            pendingLive2DCleanupStore.add(modelJsonUri)
            cleanupQueued = true
        } catch (error: Throwable) {
            persistenceError = error
            cleanupQueued = runCatching {
                modelJsonUri in pendingLive2DCleanupStore.pendingUris()
            }.getOrDefault(false)
        }

        try {
            Live2DModelPackageImporter(reactContext, SCENE_ASSETS_DIR).discard(modelJsonUri)
            try {
                pendingLive2DCleanupStore.remove(modelJsonUri)
            } catch (error: Throwable) {
                Log.w(TAG, "A completed Live2D cleanup could not clear its retry record", error)
            }
        } catch (cleanupError: Throwable) {
            persistenceError?.let(cleanupError::addSuppressed)
            if (cleanupQueued) {
                Log.e(TAG, "Unclaimed Live2D package cleanup remains queued", cleanupError)
            } else {
                throw IllegalStateException(
                    "Unclaimed Live2D package could not be journaled or removed",
                    cleanupError
                )
            }
        }
    }

    private fun retryPendingLive2DPackageCleanup() {
        val importer = Live2DModelPackageImporter(reactContext, SCENE_ASSETS_DIR)
        val pendingUris = try {
            pendingLive2DCleanupStore.pendingUris()
        } catch (error: Throwable) {
            Log.e(TAG, "Pending Live2D package cleanup records could not be read", error)
            return
        }
        pendingUris.forEach { modelJsonUri ->
            if (Thread.currentThread().isInterrupted) return
            try {
                importer.discard(modelJsonUri)
                pendingLive2DCleanupStore.remove(modelJsonUri)
            } catch (error: Throwable) {
                Log.w(TAG, "Pending Live2D package cleanup remains queued", error)
            }
        }
    }

    private fun openSceneAssetInputStream(uri: Uri, rawUri: String, assetKind: SceneAssetKind) = when (uri.scheme?.lowercase()) {
        "content", "file" -> reactContext.contentResolver.openInputStream(uri)
            ?: throw IllegalArgumentException("${assetKind.label} asset URI could not be opened")
        null, "" -> FileInputStream(File(rawUri))
        else -> throw IllegalArgumentException("Unsupported ${assetKind.label} asset URI scheme: ${uri.scheme}")
    }

    private fun decodeStillImageBitmap(rawUri: String): Bitmap? {
        val uri = Uri.parse(rawUri)
        val orientation = readStillImageExifOrientation(uri, rawUri)
        val bounds = BitmapFactory.Options().apply {
            inJustDecodeBounds = true
        }
        openSceneAssetInputStream(uri, rawUri, SceneAssetKind.STILL_IMAGE).use { input ->
            BitmapFactory.decodeStream(input, null, bounds)
        }
        val decodeOptions = BitmapFactory.Options().apply {
            inPreferredConfig = Bitmap.Config.ARGB_8888
            inSampleSize = stillImageAnalysisSampleSize(bounds.outWidth, bounds.outHeight)
        }
        val bitmap = openSceneAssetInputStream(uri, rawUri, SceneAssetKind.STILL_IMAGE).use { input ->
            BitmapFactory.decodeStream(input, null, decodeOptions)
        }
        return applyExifOrientation(bitmap, orientation)
    }

    private fun stillImageAnalysisSampleSize(width: Int, height: Int): Int {
        val maxAnalysisSize = 512
        var sampleSize = 1
        val maxDimension = max(width, height)
        if (maxDimension <= 0) {
            return sampleSize
        }
        while (maxDimension / (sampleSize * 2) >= maxAnalysisSize) {
            sampleSize *= 2
        }
        return sampleSize
    }

    private fun readStillImageExifOrientation(uri: Uri, rawUri: String): Int = runCatching {
        openSceneAssetInputStream(uri, rawUri, SceneAssetKind.STILL_IMAGE).use { input ->
            ExifInterface(input).getAttributeInt(
                ExifInterface.TAG_ORIENTATION,
                ExifInterface.ORIENTATION_NORMAL
            )
        }
    }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)

    private fun applyExifOrientation(bitmap: Bitmap?, orientation: Int): Bitmap? {
        if (bitmap == null) {
            return null
        }
        val matrix = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
            ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
            ExifInterface.ORIENTATION_TRANSPOSE -> {
                matrix.postRotate(90f)
                matrix.postScale(-1f, 1f)
            }
            ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
            ExifInterface.ORIENTATION_TRANSVERSE -> {
                matrix.postRotate(270f)
                matrix.postScale(-1f, 1f)
            }
            ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
            else -> return bitmap
        }
        return runCatching {
            val oriented = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
            if (oriented != bitmap) {
                bitmap.recycle()
            }
            oriented
        }.getOrElse {
            bitmap
        }
    }

    private fun scaleStillImageBitmapForAnalysis(bitmap: Bitmap): Bitmap {
        val maxAnalysisSize = 512
        val maxDimension = max(bitmap.width, bitmap.height)
        if (maxDimension <= maxAnalysisSize) {
            return bitmap
        }
        val scale = maxAnalysisSize.toDouble() / maxDimension.toDouble()
        val width = max(1, (bitmap.width * scale).toInt())
        val height = max(1, (bitmap.height * scale).toInt())
        return Bitmap.createScaledBitmap(bitmap, width, height, true)
    }

    private fun analyzeStillImageBitmap(bitmap: Bitmap): JSONObject? {
        val width = bitmap.width
        val height = bitmap.height
        if (width <= 0 || height <= 0) {
            return null
        }
        val pixels = IntArray(width * height)
        bitmap.getPixels(pixels, 0, width, 0, 0, width, height)
        val sampleStep = max(1, ceil(max(width, height) / 512.0).toInt())
        val bounds = analyzeForegroundBounds(pixels, width, height, sampleStep)
        val imageAspectRatio = width.toDouble() / height.toDouble()
        val imageAnalysis = JSONObject()
            .put("imageAspectRatio", imageAspectRatio)
            .put("foregroundBounds", bounds?.toJson())
            .put("foregroundCoverage", bounds?.foregroundCoverage ?: 0.0)
            .put("confidence", bounds?.confidence ?: 0.0)
        val result = JSONObject()
            .put("imageAspectRatio", imageAspectRatio)
            .put("imageAnalysis", imageAnalysis)
        val landmarkAnalysis = createPixelFeatureLandmarks(pixels, width, height, sampleStep, bounds)
        if (landmarkAnalysis != null) {
            result.put("landmarkAnalysis", landmarkAnalysis)
        }
        return result
    }

    private fun analyzeForegroundBounds(
        pixels: IntArray,
        width: Int,
        height: Int,
        sampleStep: Int
    ): NativeRigBounds? {
        var minX = width
        var maxX = -1
        var minY = height
        var maxY = -1
        var foregroundSamples = 0
        var totalSamples = 0
        for (y in 0 until height step sampleStep) {
            for (x in 0 until width step sampleStep) {
                totalSamples += 1
                if (alphaOf(pixels[y * width + x]) <= 16) {
                    continue
                }
                foregroundSamples += 1
                minX = min(minX, x)
                maxX = max(maxX, x)
                minY = min(minY, y)
                maxY = max(maxY, y)
            }
        }
        if (foregroundSamples == 0 || totalSamples == 0) {
            return null
        }
        val left = minX.toDouble() / width.toDouble()
        val right = min(1.0, (maxX + sampleStep).toDouble() / width.toDouble())
        val top = minY.toDouble() / height.toDouble()
        val bottom = min(1.0, (maxY + sampleStep).toDouble() / height.toDouble())
        val foregroundCoverage = foregroundSamples.toDouble() / totalSamples.toDouble()
        val boundWidth = max(0.0, right - left)
        val boundHeight = max(0.0, bottom - top)
        return NativeRigBounds(
            left = left,
            right = right,
            top = top,
            bottom = bottom,
            width = boundWidth,
            height = boundHeight,
            foregroundCoverage = foregroundCoverage,
            confidence = clamp01(if (boundWidth * boundHeight > 0.0) foregroundCoverage / max(boundWidth * boundHeight, 0.01) else 0.0)
        )
    }

    private fun createPixelFeatureLandmarks(
        pixels: IntArray,
        width: Int,
        height: Int,
        sampleStep: Int,
        bounds: NativeRigBounds?
    ): JSONObject? {
        val activeBounds = bounds ?: NativeRigBounds(0.0, 1.0, 0.0, 1.0, 1.0, 1.0, 1.0, 0.0)
        if (activeBounds.width < 0.08 || activeBounds.height < 0.18) {
            return null
        }
        val minX = max(0, (activeBounds.left * width).toInt())
        val maxX = min(width - 1, ceil(activeBounds.right * width).toInt())
        val minY = max(0, ((activeBounds.top + activeBounds.height * 0.12) * height).toInt())
        val maxY = min(height - 1, ceil((activeBounds.top + activeBounds.height * 0.78) * height).toInt())
        var candidates = mutableListOf<NativeRigFeatureCandidate>()
        var foregroundSamples = 0
        var darkSamples = 0
        for (y in minY..maxY step sampleStep) {
            for (x in minX..maxX step sampleStep) {
                val pixel = pixels[y * width + x]
                if (alphaOf(pixel) <= 16) {
                    continue
                }
                foregroundSamples += 1
                val red = redOf(pixel)
                val green = greenOf(pixel)
                val blue = blueOf(pixel)
                val luma = 0.2126 * red + 0.7152 * green + 0.0722 * blue
                val saturation = rgbSaturation(red, green, blue)
                val darkStroke = luma <= 112.0
                val saturatedStroke = saturation >= 0.36 && luma <= 154.0
                if (!darkStroke && !saturatedStroke) {
                    continue
                }
                darkSamples += 1
                candidates.add(
                    NativeRigFeatureCandidate(
                        x = clamp01((x + sampleStep / 2.0) / width.toDouble()),
                        y = clamp01((y + sampleStep / 2.0) / height.toDouble()),
                        weight = clamp01((255.0 - luma) / 255.0 + saturation * 0.18)
                    )
                )
            }
        }
        if (foregroundSamples == 0 || candidates.size < 8) {
            return null
        }
        val centerX = activeBounds.left + activeBounds.width / 2.0
        val useLocalContrast = darkSamples.toDouble() / foregroundSamples > 0.42
        fun filterCentralStrokes(points: List<NativeRigFeatureCandidate>, heightFraction: Double): MutableList<NativeRigFeatureCandidate> {
            val radius = activeBounds.width * 0.16
            val distance = max(1, (activeBounds.height * height * heightFraction).roundToInt())
            fun opaqueLuma(x: Int, y: Int): Double {
                val pixel = pixels[y * width + x]
                return if (alphaOf(pixel) <= 16) -255.0 else
                    0.2126 * redOf(pixel) + 0.7152 * greenOf(pixel) + 0.0722 * blueOf(pixel)
            }
            return points.filterTo(mutableListOf()) { point ->
                if (kotlin.math.abs(point.x - centerX) > radius) return@filterTo false
                val x = (point.x * width - sampleStep / 2.0).roundToInt()
                val y = (point.y * height - sampleStep / 2.0).roundToInt()
                x >= 0 && x < width && y >= distance && y + distance < height &&
                    min(opaqueLuma(x, y - distance), opaqueLuma(x, y + distance)) - opaqueLuma(x, y) >= 35.0
            }
        }
        fun hasGapBetweenEyes(points: List<NativeRigFeatureCandidate>, leftX: Double, rightX: Double): Boolean {
            val sampleWidth = sampleStep.toDouble() / width
            val midpoint = (leftX + rightX) / 2.0
            val radius = max((rightX - leftX) * 0.15, sampleWidth)
            val start = midpoint - radius
            val end = midpoint + radius
            val columns = points.map { it.x }.filter { it > start && it < end }.sorted()
            var previous = start
            for (x in columns) {
                if (x - previous >= sampleWidth * 1.5) return true
                previous = x
            }
            return end - previous >= sampleWidth * 1.5
        }
        if (useLocalContrast) {
            candidates = filterCentralStrokes(candidates, 0.012)
            if (candidates.size < 8) return null
        }
        val eyeLine = findFeatureLine(
            candidates,
            activeBounds.top + activeBounds.height * 0.16,
            activeBounds.top + activeBounds.height * 0.52,
            height,
            sampleStep
        ) ?: return null
        val mouthSearchTop = max(activeBounds.top + activeBounds.height * 0.36, eyeLine.y + max(0.08, activeBounds.height * 0.12))
        val mouthSearchBottom = activeBounds.top + activeBounds.height * 0.76
        val minMouthY = eyeLine.y + 0.1
        val maxMouthY = eyeLine.y + 0.34
        val leftEye = createFeaturePoint(eyeLine.candidates.filter { it.x <= centerX })
        val rightEye = createFeaturePoint(eyeLine.candidates.filter { it.x > centerX })
        var mouthLine = findFeatureLine(
            candidates,
            mouthSearchTop,
            mouthSearchBottom,
            height,
            sampleStep
        )
        var eyeMouthGap = mouthLine?.let { it.y - eyeLine.y } ?: 0.0
        if ((eyeMouthGap < 0.1 || eyeMouthGap > 0.34) && leftEye != null && rightEye != null) {
            // Retry under the eye midpoint if a distant stroke wins the broad search.
            val midpoint = (leftEye.x + rightEye.x) / 2.0
            val radius = (rightEye.x - leftEye.x) / 5.0
            val minY = max(mouthSearchTop, minMouthY)
            val maxY = min(mouthSearchBottom, maxMouthY)
            mouthLine = findFeatureLine(
                candidates.filter { kotlin.math.abs(it.x - midpoint) <= radius && it.y >= minY && it.y <= maxY },
                minY, maxY, height, sampleStep
            )
            eyeMouthGap = mouthLine?.let { it.y - eyeLine.y } ?: 0.0
        }
        if (mouthLine == null || eyeMouthGap < 0.1 || eyeMouthGap > 0.34) {
            return null
        }
        val mouthCenter = createFeaturePoint(mouthLine.candidates) ?: return null
        if (leftEye == null && rightEye == null) {
            return null
        }
        if (useLocalContrast) {
            if (leftEye == null || rightEye == null) return null
            val spread = rightEye.x - leftEye.x
            val midpoint = (leftEye.x + rightEye.x) / 2.0
            if (spread < activeBounds.width * 0.08 || kotlin.math.abs(mouthCenter.x - midpoint) > spread / 3.0) return null
            if (!hasGapBetweenEyes(eyeLine.candidates, leftEye.x, rightEye.x)) return null
        }
        val eyePairSpread = if (leftEye != null && rightEye != null) {
            clamp01((rightEye.x - leftEye.x) / max(activeBounds.width * 0.28, Double.MIN_VALUE))
        } else {
            0.45
        }
        val lineStrength = clamp01((eyeLine.weight + mouthLine.weight) / max(candidates.size * 0.34, 1.0))
        val score = 0.56 + lineStrength * 0.24 + eyePairSpread * 0.12 + clamp01(eyeMouthGap / 0.2) * 0.08
        val confidence = min(if (useLocalContrast) 0.8 else 1.0, clamp01(score))
        var outputLeftEye = leftEye
        var outputRightEye = rightEye
        if (!useLocalContrast && leftEye != null && rightEye != null && kotlin.math.abs(mouthCenter.x - centerX) <= activeBounds.width * 0.08) {
            val central = filterCentralStrokes(eyeLine.candidates, 0.008)
            val leftStrokes = central.filter { it.x <= centerX }
            val rightStrokes = central.filter { it.x > centerX }
            val refinedLeft = if (leftStrokes.size >= 2) createFeaturePoint(leftStrokes) else null
            val refinedRight = if (rightStrokes.size >= 2) createFeaturePoint(rightStrokes) else null
            val stepWidth = sampleStep.toDouble() / width
            if (refinedLeft != null && refinedRight != null && refinedRight.x - refinedLeft.x >= activeBounds.width * 0.12 &&
                refinedLeft.x - leftEye.x >= stepWidth && rightEye.x - refinedRight.x >= stepWidth &&
                kotlin.math.abs(mouthCenter.x - (refinedLeft.x + refinedRight.x) / 2) <= (refinedRight.x - refinedLeft.x) / 4.0 &&
                hasGapBetweenEyes(central, refinedLeft.x, refinedRight.x)) {
                outputLeftEye = leftEye.copy(x = refinedLeft.x)
                outputRightEye = rightEye.copy(x = refinedRight.x)
            }
        }
        var outputMouthCenter = mouthCenter
        val leftSeed = outputLeftEye
        val rightSeed = outputRightEye
        if (leftSeed != null && rightSeed != null) {
            val refined = StillImageAutoRigAnchorRefiner.refine(
                pixels, width, height,
                StillImageAutoRigAnchorRefiner.Point(leftSeed.x, leftSeed.y),
                StillImageAutoRigAnchorRefiner.Point(rightSeed.x, rightSeed.y),
                StillImageAutoRigAnchorRefiner.Point(mouthCenter.x, mouthCenter.y),
                bounds?.height
            )
            if (refined != null) {
                outputLeftEye = leftSeed.copy(x = refined.leftEye.x, y = refined.leftEye.y)
                outputRightEye = rightSeed.copy(x = refined.rightEye.x, y = refined.rightEye.y)
                outputMouthCenter = mouthCenter.copy(x = refined.mouthCenter.x, y = refined.mouthCenter.y)
            }
        }
        return JSONObject()
            .put("confidence", confidence)
            .put("source", "pixel-features")
            .put("faceCenter", NativeRigPoint(mouthCenter.x, clamp(eyeLine.y + eyeMouthGap * 0.44, activeBounds.top + 0.08, activeBounds.bottom - 0.08), confidence).toJson())
            .put("leftEye", outputLeftEye?.copy(confidence = confidence)?.toJson())
            .put("rightEye", outputRightEye?.copy(confidence = confidence)?.toJson())
            .put("mouthCenter", outputMouthCenter.copy(confidence = confidence).toJson())
            .put("hairLineY", clamp01(max(activeBounds.top, eyeLine.y - eyeMouthGap * 0.85)))
            .put("shoulderLineY", clamp01(min(activeBounds.bottom, mouthLine.y + eyeMouthGap * 1.45)))
    }

    private fun createFaceDetectorInput(faces: List<Face>, width: Int, height: Int): JSONObject? {
        if (width <= 0 || height <= 0) {
            return null
        }
        val faceArray = JSONArray()
        faces
            .sortedByDescending { face -> face.boundingBox.width().toLong() * face.boundingBox.height().toLong() }
            .take(4)
            .forEach { face ->
                val box = face.boundingBox
                if (box.width() <= 0 || box.height() <= 0) {
                    return@forEach
                }
                val landmarks = JSONArray()
                appendDetectorLandmark(
                    landmarks,
                    "eye",
                    faceFeaturePoints(face, FaceContour.LEFT_EYE, FaceLandmark.LEFT_EYE)
                )
                appendDetectorLandmark(
                    landmarks,
                    "eye",
                    faceFeaturePoints(face, FaceContour.RIGHT_EYE, FaceLandmark.RIGHT_EYE)
                )
                val mouthPoints = listOfNotNull(
                    face.getContour(FaceContour.UPPER_LIP_BOTTOM)?.points,
                    face.getContour(FaceContour.LOWER_LIP_TOP)?.points
                ).flatten().ifEmpty {
                    listOfNotNull(
                        face.getLandmark(FaceLandmark.MOUTH_LEFT)?.position,
                        face.getLandmark(FaceLandmark.MOUTH_BOTTOM)?.position,
                        face.getLandmark(FaceLandmark.MOUTH_RIGHT)?.position
                    )
                }
                appendDetectorLandmark(landmarks, "mouth", mouthPoints)

                val hasBothEyes = landmarks.countLandmarkType("eye") >= 2
                val hasMouth = landmarks.countLandmarkType("mouth") >= 1
                val relativeFaceSize = max(
                    box.width().toDouble() / width.toDouble(),
                    box.height().toDouble() / height.toDouble()
                )
                val featureConfidence = when {
                    hasBothEyes && hasMouth -> 0.88
                    hasBothEyes || hasMouth -> 0.76
                    else -> 0.62
                }
                val confidence = max(featureConfidence, clamp01(relativeFaceSize * 1.9)).coerceAtMost(0.98)
                faceArray.put(
                    JSONObject()
                        .put(
                            "boundingBox",
                            JSONObject()
                                .put("x", box.left)
                                .put("y", box.top)
                                .put("width", box.width())
                                .put("height", box.height())
                        )
                        .put("confidence", confidence)
                        .put("landmarks", landmarks)
                )
            }
        return if (faceArray.length() == 0) null else JSONObject()
            .put("width", width)
            .put("height", height)
            .put("faces", faceArray)
    }

    private fun faceFeaturePoints(face: Face, contourType: Int, landmarkType: Int): List<PointF> =
        face.getContour(contourType)?.points?.takeIf { it.isNotEmpty() }
            ?: listOfNotNull(face.getLandmark(landmarkType)?.position)

    private fun appendDetectorLandmark(landmarks: JSONArray, type: String, points: List<PointF>) {
        val locations = JSONArray()
        points.asSequence()
            .filter { point -> point.x.isFinite() && point.y.isFinite() }
            .take(64)
            .forEach { point ->
                locations.put(JSONObject().put("x", point.x.toDouble()).put("y", point.y.toDouble()))
            }
        if (locations.length() > 0) {
            landmarks.put(JSONObject().put("type", type).put("locations", locations))
        }
    }

    private fun JSONArray.countLandmarkType(type: String): Int =
        (0 until length()).count { index -> optJSONObject(index)?.optString("type") == type }

    private fun recycleBitmap(bitmap: Bitmap) {
        if (!bitmap.isRecycled) {
            bitmap.recycle()
        }
    }

    private fun findFeatureLine(
        candidates: List<NativeRigFeatureCandidate>,
        minY: Double,
        maxY: Double,
        imageHeight: Int,
        sampleStep: Int
    ): NativeRigFeatureLine? {
        val rows = mutableMapOf<Int, NativeRigFeatureRow>()
        candidates.forEach { candidate ->
            if (candidate.y < minY || candidate.y > maxY) {
                return@forEach
            }
            val rowKey = ((candidate.y * imageHeight.toDouble()) / max(1, sampleStep).toDouble()).toInt()
            val row = rows[rowKey] ?: NativeRigFeatureRow()
            row.y = (row.y * row.count.toDouble() + candidate.y) / (row.count + 1).toDouble()
            row.weight += candidate.weight
            row.count += 1
            rows[rowKey] = row
        }
        if (rows.isEmpty()) {
            return null
        }
        val peak = rows.values.maxByOrNull { it.weight } ?: return null
        val searchedRowCount = max(1, ceil(((maxY - minY) * imageHeight) / max(1, sampleStep).toDouble()).toInt())
        val averageWeight = rows.values.sumOf { it.weight } / searchedRowCount.toDouble()
        if (peak.count < 2 || peak.weight < averageWeight * 1.45) {
            return null
        }
        val band = max(0.012, (sampleStep / max(imageHeight, 1).toDouble()) * 2.5)
        val lineCandidates = candidates.filter { kotlin.math.abs(it.y - peak.y) <= band }
        val lineWeight = lineCandidates.sumOf { it.weight }
        if (lineCandidates.size < 2 || lineWeight <= 0.0) {
            return null
        }
        return NativeRigFeatureLine(
            y = lineCandidates.sumOf { it.y * it.weight } / lineWeight,
            weight = lineWeight,
            candidates = lineCandidates
        )
    }

    private fun createFeaturePoint(candidates: List<NativeRigFeatureCandidate>): NativeRigPoint? {
        val weight = candidates.sumOf { it.weight }
        if (candidates.isEmpty() || weight <= 0.0) {
            return null
        }
        return NativeRigPoint(
            x = clamp01(candidates.sumOf { it.x * it.weight } / weight),
            y = clamp01(candidates.sumOf { it.y * it.weight } / weight),
            confidence = clamp01(0.55 + min(0.4, weight / 18.0))
        )
    }

    private fun assetExtension(uri: Uri, filenameHint: String, assetKind: SceneAssetKind): String {
        val typeExtension = runCatching {
            reactContext.contentResolver.getType(uri)?.let { MimeTypeMap.getSingleton().getExtensionFromMimeType(it) }
        }.getOrNull()
        val candidate = listOf(
            typeExtension,
            uri.lastPathSegment?.substringAfterLast('.', missingDelimiterValue = ""),
            filenameHint.substringAfterLast('.', missingDelimiterValue = "")
        ).firstOrNull { !it.isNullOrBlank() } ?: assetKind.fallbackExtension
        val extension = candidate.lowercase()
            .replace(Regex("[^a-z0-9]"), "")
            .take(16)
            .ifBlank { assetKind.fallbackExtension }
        if (assetKind == SceneAssetKind.VRM_MODEL && extension != "vrm" && extension != "glb") {
            throw IllegalArgumentException("VRM model asset must be a .vrm or .glb file")
        }
        return extension
    }

    private fun assetBaseName(uri: Uri, filenameHint: String): String =
        uri.lastPathSegment
            ?.substringAfterLast('/')
            ?.substringBeforeLast('.', missingDelimiterValue = "")
            ?.takeIf { it.isNotBlank() }
            ?: filenameHint.substringBeforeLast('.', missingDelimiterValue = filenameHint)

    private fun safeAssetBaseName(value: String): String {
        val sanitized = value.replace(Regex("[^A-Za-z0-9_-]"), "-").trim('-', '_').take(48)
        val baseName = sanitized.ifBlank { "still-image" }
        return if (
            baseName.startsWith("live2d-package-", ignoreCase = true) ||
            baseName.startsWith("live2d-staging-", ignoreCase = true) ||
            baseName.startsWith("scene-asset-staging-", ignoreCase = true)
        ) {
            "asset-$baseName"
        } else {
            baseName
        }
    }

    private fun registerPendingPicker(
        promise: Promise,
        filenameHint: String,
        assetKind: SceneAssetKind,
        requestCode: Int,
        retainPackageIds: List<Any?> = emptyList()
    ): Boolean =
        synchronized(assetPromiseLock) {
            if (moduleInvalidated || pendingPicker != null) {
                false
            } else {
                pendingPicker = PendingSceneAssetPicker(
                    promise = promise,
                    filenameHint = filenameHint.trim().ifBlank {
                        when (assetKind) {
                            SceneAssetKind.STILL_IMAGE -> "still-image"
                            SceneAssetKind.VRM_MODEL -> "avatar.vrm"
                            SceneAssetKind.LIVE2D_MODEL -> "live2d-model"
                            SceneAssetKind.LAYERED_RIG_PACKAGE -> "layered-rig-package"
                        }
                    },
                    assetKind = assetKind,
                    requestCode = requestCode,
                    retainPackageIds = retainPackageIds
                )
                true
            }
        }

    private fun consumePendingPickerResult(
        requestCode: Int,
        resultCode: Int,
        data: Intent?
    ): PendingSceneAssetSelection? = synchronized(assetPromiseLock) {
        val pending = pendingPicker ?: return@synchronized null
        if (pending.requestCode != requestCode) {
            return@synchronized null
        }
        pendingPicker = null

        val uri = if (resultCode == Activity.RESULT_OK) data?.data else null
        if (uri == null) {
            pending.promise.resolve(null)
            return@synchronized null
        }
        if (pending.assetKind == SceneAssetKind.LIVE2D_MODEL && live2DImportInFlight) {
            pending.promise.reject("scene_asset_import_busy", "A Live2D model package import is already running")
            return@synchronized null
        }
        if (pending.assetKind == SceneAssetKind.LIVE2D_MODEL) {
            live2DImportInFlight = true
        }
        pendingAssetPromises += pending.promise
        PendingSceneAssetSelection(
            promise = pending.promise,
            filenameHint = pending.filenameHint,
            assetKind = pending.assetKind,
            uri = uri,
            retainPackageIds = pending.retainPackageIds
        )
    }

    /**
     * §3.6: when the document-tree picker cannot be launched (no handler, security policy, …) the layered-rig picker
     * rejects with `scene_asset_picker_unavailable`, unlike the older pickers' `scene_asset_picker_failed`. The
     * pending-picker release happens under [assetPromiseLock] exactly like [rejectPendingPickerStartFailure].
     */
    private fun launchLayeredRigPicker(host: Activity, intent: Intent, requestCode: Int, promise: Promise, message: String) {
        try {
            host.startActivityForResult(intent, requestCode)
        } catch (_: Throwable) {
            synchronized(assetPromiseLock) {
                if (pendingPicker?.promise === promise) {
                    pendingPicker = null
                    promise.reject("scene_asset_picker_unavailable", message)
                }
            }
        }
    }

    private fun rejectPendingPickerStartFailure(promise: Promise, error: Throwable) {
        synchronized(assetPromiseLock) {
            if (pendingPicker?.promise === promise) {
                pendingPicker = null
                promise.reject("scene_asset_picker_failed", error)
            }
        }
    }
}

internal fun <ResultT> observeStillImageFaceDetectionTask(
    task: Task<ResultT>,
    executor: Executor,
    onComplete: (ResultT?) -> Unit,
    onCleanup: () -> Unit
) {
    task.addOnCompleteListener(executor) { completedTask ->
        try {
            val result = if (completedTask.isSuccessful) {
                runCatching { completedTask.result }.getOrNull()
            } else {
                null
            }
            onComplete(result)
        } finally {
            onCleanup()
        }
    }
}

private enum class SceneAssetKind(
    val label: String,
    val fallbackExtension: String,
    val maximumBytes: Long
) {
    STILL_IMAGE("Still-image", "png", 64L * 1024L * 1024L),
    VRM_MODEL("VRM model", "vrm", 80L * 1024L * 1024L),
    LIVE2D_MODEL("Live2D model package", "", 256L * 1024L * 1024L),
    LAYERED_RIG_PACKAGE("Layered rig package", "", (256L + 2048L) * 1024L)
}

private data class PendingSceneAssetPicker(
    val promise: Promise,
    val filenameHint: String,
    val assetKind: SceneAssetKind,
    val retainPackageIds: List<Any?> = emptyList(),
    val requestCode: Int
)

private data class PendingSceneAssetSelection(
    val promise: Promise,
    val filenameHint: String,
    val assetKind: SceneAssetKind,
    val retainPackageIds: List<Any?> = emptyList(),
    val uri: Uri
)

private data class NativeRigBounds(
    val left: Double,
    val right: Double,
    val top: Double,
    val bottom: Double,
    val width: Double,
    val height: Double,
    val foregroundCoverage: Double,
    val confidence: Double
) {
    fun toJson(): JSONObject = JSONObject()
        .put("left", left)
        .put("right", right)
        .put("top", top)
        .put("bottom", bottom)
        .put("width", width)
        .put("height", height)
}

private data class NativeRigFeatureCandidate(
    val x: Double,
    val y: Double,
    val weight: Double
)

private data class NativeRigFeatureLine(
    val y: Double,
    val weight: Double,
    val candidates: List<NativeRigFeatureCandidate>
)

private data class NativeRigPoint(
    val x: Double,
    val y: Double,
    val confidence: Double
) {
    fun toJson(): JSONObject = JSONObject()
        .put("x", x)
        .put("y", y)
        .put("confidence", confidence)
}

private class NativeRigFeatureRow {
    var y: Double = 0.0
    var weight: Double = 0.0
    var count: Int = 0
}

private fun alphaOf(pixel: Int): Int = pixel ushr 24 and 0xff

private fun redOf(pixel: Int): Int = pixel shr 16 and 0xff

private fun greenOf(pixel: Int): Int = pixel shr 8 and 0xff

private fun blueOf(pixel: Int): Int = pixel and 0xff

private fun rgbSaturation(red: Int, green: Int, blue: Int): Double {
    val maxValue = max(red, max(green, blue)).toDouble()
    val minValue = min(red, min(green, blue)).toDouble()
    return if (maxValue <= 0.0) 0.0 else clamp01((maxValue - minValue) / maxValue)
}

private fun clamp01(value: Double): Double = clamp(value, 0.0, 1.0)

private fun clamp(value: Double, minValue: Double, maxValue: Double): Double = max(minValue, min(maxValue, value))
