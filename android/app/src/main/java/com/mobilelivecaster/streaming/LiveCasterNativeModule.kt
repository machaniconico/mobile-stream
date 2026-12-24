package com.mobilelivecaster.streaming

import android.util.Base64
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.json.JSONArray
import org.json.JSONObject
import android.app.Activity
import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.projection.MediaProjectionManager
import android.os.Build
import com.facebook.react.modules.core.PermissionAwareActivity
import com.facebook.react.modules.core.PermissionListener
import com.facebook.react.bridge.Arguments
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.mobilelivecaster.BuildConfig
import com.mobilelivecaster.MainActivity
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

internal class AndroidPreparationWork(
    private val resolver: (Any?) -> Unit,
    private val messageRejecter: (String, String) -> Unit,
    private val errorRejecter: (String, Throwable) -> Unit
) {
    val cancelled = AtomicBoolean(false)
    private val settled = AtomicBoolean(false)
    @Volatile
    var future: Future<*>? = null

    fun resolve(value: Any?) {
        if (settled.compareAndSet(false, true)) {
            resolver(value)
        }
    }

    fun reject(code: String, message: String) {
        if (settled.compareAndSet(false, true)) {
            messageRejecter(code, message)
        }
    }

    fun reject(code: String, error: Throwable) {
        if (settled.compareAndSet(false, true)) {
            errorRejecter(code, error)
        }
    }

    fun cancel(code: String, message: String) {
        cancelled.set(true)
        future?.cancel(true)
        reject(code, message)
    }
}

@ReactModule(name = LiveCasterNativeModule.NAME)
class LiveCasterNativeModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    private data class PendingCaptureStart(
        val promise: Promise,
        val preparationGeneration: Long
    )

    companion object {
        const val NAME = "LiveCasterNative"
        private const val PICK_SOUND = 7303
        private const val START_PERMISSIONS_REQUEST = 7302
    }

    private val captureConsentRequestGuard = CaptureConsentRequestGuard<PendingCaptureStart>()
    private val preparationExecutor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "MobileLiveCaster-native-prepare").apply { isDaemon = true }
    }
    private val preparationWorks = ConcurrentHashMap<String, AndroidPreparationWork>()
    private val latestPreparationId = AtomicReference<String?>(null)
    private var permissionPromise: Promise? = null
    private val sessionListener: (WritableMap) -> Unit = { snapshot ->
        if (reactContext.hasActiveReactInstance()) {
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("LiveCasterSnapshot", snapshot)
        }
    }

    private val permissionListener = PermissionListener { requestCode, _, _ ->
        if (requestCode != START_PERMISSIONS_REQUEST) return@PermissionListener false
        val promise = permissionPromise
        permissionPromise = null
        val report = createPermissionReport()
        if (missingStartPermissions().isNotEmpty()) {
            LiveCasterSession.fail("Microphone and notification permissions are required before going live")
        }
        promise?.resolve(report)
        true
    }

    private val activityEventListener: ActivityEventListener = object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
            if (recordingConsent.complete(requestCode) { _, id ->
                recordingHandler.post { handleConsent(id, resultCode, data) }
            }) return
            if (requestCode == PICK_SOUND) {
                finishImport(if (resultCode == Activity.RESULT_OK) data?.data else null)
                return
            }
            captureConsentRequestGuard.complete(requestCode) { _, pendingStart ->
                val promise = pendingStart.promise
                val restartReason = AndroidNativeOwnerRestartGuard.reason()
                if (restartReason != null) {
                    LiveCasterSession.fail(restartReason)
                    promise.reject("native_restart_required", restartReason)
                } else if (AndroidNativeCleanupPendingGate.isPending()) {
                    val message = "Previous native stream is still stopping. Try again after cleanup finishes"
                    LiveCasterSession.fail(message)
                    promise.reject("native_cleanup_pending", message)
                } else if (resultCode != Activity.RESULT_OK || data == null) {
                    LiveCasterSession.fail("Screen capture permission was cancelled")
                    promise.reject("screen_capture_cancelled", "Screen capture permission was cancelled")
                } else {
                    try {
                        check(
                            LiveCasterSession.commitCaptureConsent(
                                preparationGeneration = pendingStart.preparationGeneration,
                                resultCode = resultCode,
                                data = data
                            )
                        ) { "Screen capture request was replaced before approval" }
                        LiveCasterSession.markStarting()
                        val serviceIntent = Intent(reactContext, MediaProjectionService::class.java).apply {
                            action = MediaProjectionService.ACTION_START_STREAM
                        }
                        ContextCompat.startForegroundService(reactContext, serviceIntent)
                        promise.resolve(LiveCasterSession.snapshot())
                    } catch (error: Throwable) {
                        LiveCasterSession.fail(error.message ?: "Screen capture service could not be started")
                        promise.reject("screen_capture_start_failed", error)
                    }
                }
            }
        }
    }

    private val recordingStore = TestRecordingClipStore(reactContext.cacheDir)
    private val recordingThread = android.os.HandlerThread("local-recording").apply { start() }
    private val recordingHandler = android.os.Handler(recordingThread.looper)
    private val recordingConsent = CaptureConsentRequestGuard<String>(32761, 65534)
    private val capture = TestRecordingCapture(reactContext, recordingHandler)
    private val recording = TestRecordingSession(recordingStore, capture,
        { if (preparationWorks.isNotEmpty()) "preparing" else LiveCasterSession.status.jsValue },
        { reactContext.cacheDir.usableSpace }, System::currentTimeMillis, TestRecordingSinkFactory { error("Local only") })
    @Volatile private var recordingId: String? = null
    private var pendingRecording: Promise? = null

    private fun emitRecording() {
        if (reactContext.hasActiveReactInstance()) {
            reactContext.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("liveCasterTestRecordingState", recording.stateJson())
        }
    }

    private fun cancelConsent() {
        recordingConsent.cancel()
        recordingId?.let { TestRecordingService.pending.remove(it) }
        recordingId = null
        pendingRecording?.reject("cancelled", "cancelled")
        pendingRecording = null
    }

    private fun handleConsent(id: String, result: Int, data: Intent?) {
        if (recordingId != id) return
        if (result != Activity.RESULT_OK || data == null) {
            completeConsent(id, null)
            return
        }
        capture.consent = data
        TestRecordingService.pending[id] = { end ->
            if (!recordingHandler.post { completeConsent(id, end) }) end?.invoke()
        }
        try {
            TestRecordingService.start(reactContext, id, recordingMic)
        } catch (_: Exception) {
            TestRecordingService.pending.remove(id)
            completeConsent(id, null)
        }
    }

    private fun completeConsent(id: String, end: (() -> Unit)?) {
        if (id != recordingId) { end?.invoke(); return }
        capture.endService = end
        if (end == null) recording.onProjectionDenied() else recording.onProjectionGranted()
        pendingRecording?.resolve(recording.stateJson())
        pendingRecording = null
        emitRecording()
        if (recording.status == "recording") pump(id, 0)
    }

    private fun pump(id: String, previous: Long) {
        if (recordingId != id || recording.status != "recording") return
        try { capture.tick(recording) }
        catch (_: TestRecordingMuxerError) { recording.onMuxerFailure() }
        catch (_: Exception) { recording.onEncoderFailure() }
        val now = android.os.SystemClock.elapsedRealtime()
        val notify = now - previous >= 200 || recording.status != "recording"
        if (notify) emitRecording()
        if (recording.status == "recording") recordingHandler.postDelayed({ pump(id, if (notify) now else previous) }, 5)
    }

    @Volatile private var recordingMic = false

    private fun requestRecordingConsent(id: String, token: CaptureConsentRequestToken) {
        if (recordingId != id) return
        try {
            val activity = checkNotNull(reactContext.currentActivity)
            if (recordingMic && reactContext.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                val requester = activity as? PermissionAwareActivity ?: error("permission-denied")
                requester.requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 7304,
                    PermissionListener { code, _, results ->
                        if (code != 7304) return@PermissionListener false
                        if (results.firstOrNull() == PackageManager.PERMISSION_GRANTED) requestRecordingConsent(id, token)
                        else recordingHandler.post { completeConsent(id, null) }
                        true
                    })
                return
            }
            val manager = reactContext.getSystemService(MediaProjectionManager::class.java)
            activity.startActivityForResult(manager.createScreenCaptureIntent(), token.requestCode)
        } catch (_: Exception) {
            recordingHandler.post { completeConsent(id, null) }
        }
    }

    @ReactMethod
    fun testRecordingStart(request: String, graph: String, profile: String, promise: Promise) {
        recordingHandler.post {
            val settings = runCatching { JSONObject(profile) }.getOrNull()
            if (settings == null || settings.optString("androidPublisherMode") != "mediacodec") {
                promise.reject("not-supported", "not-supported")
                return@post
            }
            val code = recording.start(request)
            if (code != null) { promise.reject(code, code); return@post }
            if (!recordingStore.purgeAll()) {
                recording.onMuxerFailure()
                promise.resolve(recording.stateJson())
                return@post
            }
            capture.graph = graph
            capture.profile = settings
            recordingMic = JSONObject(request).getBoolean("includeMic") &&
                LiveCasterSession.parseBroadcastMixer(settings.optJSONObject("broadcastMixer")).mic.effectiveVolume() > 0
            val id = java.util.UUID.randomUUID().toString()
            recordingId = id
            pendingRecording = promise
            val token = recordingConsent.begin(id)
            reactContext.runOnUiQueueThread { requestRecordingConsent(id, token) }
        }
    }

    private fun recordingCommand(promise: Promise, action: () -> String?) {
        recordingHandler.post {
            val code = action()
            if (code != null) promise.reject(code, code) else {
                if (recording.status == "idle") cancelConsent()
                promise.resolve(recording.stateJson())
            }
            emitRecording()
        }
    }

    @ReactMethod
    fun testRecordingStop(command: String, promise: Promise) = recordingCommand(promise) { recording.stop(command) }

    @ReactMethod
    fun testRecordingAbort(command: String, promise: Promise) = recordingCommand(promise) { recording.abort(command) }

    @ReactMethod
    fun testRecordingDiscard(command: String, promise: Promise) = recordingCommand(promise) { recording.discard(command) }

    @ReactMethod
    fun testRecordingGetState(promise: Promise) {
        recordingHandler.post { promise.resolve(recording.stateJson()) }
    }

    init {
        recordingStore.purgeAll()
        reactContext.addActivityEventListener(activityEventListener)
        LiveCasterSession.addListener(sessionListener)
    }

    override fun getName(): String = NAME

    override fun getConstants(): Map<String, Any> = LayeredRigNativeConstants.values(reactContext.filesDir) + VoicePitchNativeConstants.values() + mapOf("soundboardEnabled" to true, "testRecordingEnabled" to true, "chatOverlayRichEnabled" to true)

    private val clipExecutor = Executors.newSingleThreadExecutor()
    private val clips by lazy { SoundboardPcmClipStore(File(reactContext.filesDir, "soundboard")) }
    private data class Import(val kind: String, val id: String, val promise: Promise)
    private val pendingImport = AtomicReference<Import?>(null)

    private fun Promise.failSoundboard(code: String) = reject(code, code)

    private fun clipOperation(promise: Promise, action: () -> Boolean) {
        clipExecutor.execute {
            if (runCatching(action).getOrDefault(false)) promise.resolve(null)
            else promise.failSoundboard("storage-failed")
        }
    }

    @ReactMethod
    fun soundboardStageClipBegin(clipId: String, metaJson: String, promise: Promise) = clipOperation(promise) {
        val meta = JSONObject(metaJson)
        clipId.startsWith("sb-builtin-") && clips.begin(clipId, meta.getInt("sampleRate"), meta.getInt("channels"))
    }

    @ReactMethod
    fun soundboardStageClipAppend(clipId: String, base64: String, promise: Promise) = clipOperation(promise) {
        val bytes = if (base64.length <= 349528) runCatching { Base64.decode(base64, Base64.NO_WRAP) }.getOrNull() else null
        if (bytes == null || bytes.size > 262144) {
            clips.abort(clipId)
            false
        } else clips.append(clipId, bytes)
    }

    @ReactMethod
    fun soundboardStageClipCommit(clipId: String, byteLength: Int, checksum: String, promise: Promise) =
        clipOperation(promise) { clips.commit(clipId, byteLength, checksum) }

    @ReactMethod
    fun soundboardDeleteClip(clipId: String, promise: Promise) = clipOperation(promise) {
        SoundboardPcmClipStore.validId.matches(clipId) &&
            (clipId.startsWith("sb-bgm-") || clipId.startsWith("sb-se-")) &&
            (!clips.contains(clipId) || clips.delete(clipId))
    }

    @ReactMethod
    fun soundboardListClips(promise: Promise) {
        clipExecutor.execute {
            runCatching { JSONArray(clips.list()).toString() }
                .onSuccess { promise.resolve(it) }.onFailure { promise.failSoundboard("storage-failed") }
        }
    }

    @ReactMethod
    fun soundboardImportClip(kind: String, clipId: String, promise: Promise) {
        if (kind !in listOf("se", "bgm") || !clipId.startsWith("sb-$kind-") || !SoundboardPcmClipStore.validId.matches(clipId))
            return promise.failSoundboard("invalid-clip")
        val request = Import(kind, clipId, promise)
        if (!pendingImport.compareAndSet(null, request)) return promise.failSoundboard("import-busy")
        reactContext.runOnUiQueueThread {
            runCatching {
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("audio/*").putExtra(Intent.EXTRA_LOCAL_ONLY, true)
                checkNotNull(reactContext.currentActivity).startActivityForResult(intent, PICK_SOUND)
            }.onFailure {
                if (pendingImport.compareAndSet(request, null)) promise.failSoundboard("read-failed")
            }
        }
    }

    private fun finishImport(uri: android.net.Uri?) {
        val request = pendingImport.get() ?: return
        val (kind, id, promise) = request
        clipExecutor.execute {
            try {
                if (uri == null) return@execute promise.failSoundboard("cancelled")
                if (uri.scheme != "content") return@execute promise.failSoundboard("read-failed")
                val input = reactContext.contentResolver.openInputStream(uri) ?: return@execute promise.failSoundboard("read-failed")
                val bytes = input.use {
                    val sink = java.io.ByteArrayOutputStream()
                    val buffer = ByteArray(65536)
                    while (true) {
                        val count = it.read(buffer)
                        if (count < 0) break
                        if (count == 0) return@execute promise.failSoundboard("read-failed")
                        if (sink.size() + count > SoundboardWavImporter.limit(kind)) return@execute promise.failSoundboard("file-too-large")
                        sink.write(buffer, 0, count)
                    }
                    sink.toByteArray()
                }
                when (val clip = SoundboardWavImporter.parse(bytes, kind)) {
                    is SoundboardWavResult.Error -> promise.failSoundboard(clip.code)
                    is SoundboardWavResult.Ok -> {
                        if (clips.contains(id) || !clips.begin(id, clip.sampleRate, clip.channels))
                            return@execute promise.failSoundboard("storage-failed")
                        val block = ByteBuffer.allocate(65536).order(ByteOrder.LITTLE_ENDIAN)
                        var offset = 0
                        while (offset < clip.pcm.size) {
                            val count = minOf(clip.pcm.size - offset, block.capacity() / 2)
                            block.asShortBuffer().put(clip.pcm, offset, count)
                            if (!clips.append(id, block.array().copyOf(count * 2))) return@execute promise.failSoundboard("storage-failed")
                            offset += count
                        }
                        if (!clips.commit(id, clip.byteLength, clip.checksum)) return@execute promise.failSoundboard("storage-failed")
                        promise.resolve(JSONObject().put("id", id).put("sampleRate", clip.sampleRate).put("channels", clip.channels)
                            .put("durationMs", clip.durationMs).put("byteLength", clip.byteLength).put("checksum", clip.checksum).toString())
                    }
                }
            } catch (_: OutOfMemoryError) {
                clips.abort(id)
                promise.failSoundboard("file-too-large")
            } catch (_: Exception) {
                clips.abort(id)
                promise.failSoundboard("read-failed")
            } finally {
                pendingImport.compareAndSet(request, null)
            }
        }
    }

    @ReactMethod
    fun soundboardConfigure(configJson: String, promise: Promise) {
        if (LiveCasterSession.profile?.androidPublisherMode == "rootencoder") return promise.failSoundboard("not-supported")
        val mixer = LiveCasterSession.soundboard.mixer
        val next = runCatching { SoundboardNativeConfig.parse(JSONObject(configJson), mixer.config.duckingEnabled) }
            .getOrNull() ?: return promise.failSoundboard("engine-failed")
        if (!mixer.configure(next)) return promise.failSoundboard("stale-config")
        promise.resolve(JSONObject(mixer.state()).toString())
    }

    @ReactMethod
    fun soundboardCommand(commandJson: String, promise: Promise) {
        if (LiveCasterSession.profile?.androidPublisherMode == "rootencoder") return promise.failSoundboard("not-supported")
        val cmd = runCatching { JSONObject(commandJson) }.getOrNull() ?: return promise.failSoundboard("engine-failed")
        val mixer = LiveCasterSession.soundboard.mixer
        val type = cmd.optString("type")
        if (type in listOf("play-bgm", "resume-bgm", "trigger-pad") && LiveCasterSession.status != LiveCasterStatus.Live)
            return promise.failSoundboard("not-live")
        val generation = mixer.generation
        if (type == "panic-stop") {
            val reason = cmd.optString("reason")
            if (reason !in listOf("user", "stream-stop", "privacy-shield")) return promise.failSoundboard("engine-failed")
            mixer.panicStop(reason)
            promise.resolve(JSONObject(mixer.state()).toString())
            return
        }
        clipExecutor.execute {
            val bgm = type == "play-bgm"
            val id = cmd.optString(if (bgm) "trackId" else "padId")
            val clip = if (bgm || type == "trigger-pad") {
                val key = when {
                    bgm && id.startsWith("sb-bgm-") -> id
                    bgm && id.startsWith("bgm-") -> "sb-builtin-$id"
                    !bgm && id.startsWith("pad-user-") -> "sb-se-" + id.removePrefix("pad-user-")
                    !bgm && id.startsWith("pad-se-") -> "sb-builtin-" + id.removePrefix("pad-")
                    else -> return@execute promise.failSoundboard("invalid-clip")
                }
                clips.open(key) ?: return@execute promise.failSoundboard("clip-missing")
            } else null
            synchronized(mixer) {
                if (mixer !== LiveCasterSession.soundboard.mixer || generation != mixer.generation)
                    return@execute promise.failSoundboard("cancelled")
                val error = when (type) {
                    "play-bgm" -> mixer.playBgm(id, checkNotNull(clip))
                    "trigger-pad" -> mixer.triggerPad(id, checkNotNull(clip))
                    "pause-bgm" -> { mixer.pauseBgm(); null }
                    "resume-bgm" -> { mixer.resumeBgm(); null }
                    "stop-bgm" -> { mixer.stopBgm(); null }
                    "stop-all-se" -> { mixer.stopAllSe(); null }
                    else -> "engine-failed"
                }
                if (error != null) promise.failSoundboard(error) else promise.resolve(JSONObject(mixer.state()).toString())
            }
        }
    }

    override fun invalidate() {
        recordingHandler.post {
            cancelConsent()
            recording.onLivePrepare()
            recordingThread.quitSafely()
        }
        pendingImport.getAndSet(null)?.promise?.failSoundboard("cancelled")
        clipExecutor.shutdownNow()
        preparationWorks.values.forEach { work ->
            work.cancel(
                "module_invalidated",
                "Native stream preparation was cancelled because the module was invalidated"
            )
        }
        preparationWorks.clear()
        latestPreparationId.set(null)
        preparationExecutor.shutdownNow()
        captureConsentRequestGuard.cancel()?.promise?.reject(
            "module_invalidated",
            "Screen capture request was cancelled because the native module was invalidated"
        )
        LiveCasterSession.removeListener(sessionListener)
        reactContext.removeActivityEventListener(activityEventListener)
        super.invalidate()
    }

    @ReactMethod
    fun registerE2ePublishListener() {
        if (!BuildConfig.DEBUG) return
        val activity = reactContext.currentActivity as? MainActivity ?: return
        activity.runOnUiThread { activity.registerE2ePublishListener(reactContext) }
    }

    @ReactMethod
    fun getSnapshot(promise: Promise) {
        promise.resolve(LiveCasterSession.snapshot())
    }

    @ReactMethod
    fun getAudioRoute(promise: Promise) {
        try {
            promise.resolve(createAudioRouteReport())
        } catch (error: Throwable) {
            promise.reject("audio_route_failed", error)
        }
    }

    @ReactMethod
    fun getDeviceCapabilities(promise: Promise) {
        try {
            promise.resolve(Arguments.makeNativeMap(AndroidDeviceCapabilities.sample(reactContext)))
        } catch (_: Exception) {
            promise.reject("device_capabilities_failed", "Device capabilities could not be sampled.")
        }
    }

    @ReactMethod
    fun loadOnboardingState(promise: Promise) {
        try {
            val store = AndroidOnboardingStateStore
            val prefs = reactContext.getSharedPreferences(store.PREFS_NAME, Context.MODE_PRIVATE)
            promise.resolve(store.load { prefs.getString(store.KEY, null) })
        } catch (_: Exception) {
            promise.reject("onboarding_state_unavailable", "Onboarding state could not be read.")
        }
    }

    @ReactMethod
    fun saveOnboardingState(stateJson: String?, promise: Promise) {
        val saved = try {
            val store = AndroidOnboardingStateStore
            val prefs = reactContext.getSharedPreferences(store.PREFS_NAME, Context.MODE_PRIVATE)
            stateJson != null && store.save(stateJson,
                write = { json -> prefs.edit().putString(store.KEY, json).commit() },
                remove = { prefs.edit().remove(store.KEY).commit() },
                read = { prefs.getString(store.KEY, null) }
            )
        } catch (_: Exception) {
            false
        }
        promise.resolve(saved)
    }

    @ReactMethod
    fun claimInitialQualityDiagnosis(promise: Promise) {
        val claimed = runCatching {
            val prefs = reactContext.getSharedPreferences("mobile_live_caster_first_run", Context.MODE_PRIVATE)
            val key = "initial_quality_diagnosis_claimed"
            AndroidInitialQualityDiagnosisLatch.claim(
                isClaimed = { prefs.getBoolean(key, false) },
                commitClaim = { prefs.edit().putBoolean(key, true).commit() }
            )
        }.getOrDefault(false)
        promise.resolve(claimed)
    }

    @ReactMethod
    fun inspectEncoder(profileJson: String, promise: Promise) {
        try {
            val profile = LiveCasterSession.parseProfileForInspection(profileJson)
            promise.resolve(AndroidMediaCodecProbe.inspect(profile).asWritableMap())
        } catch (_: Exception) {
            AndroidMediaCodecProbe.clearCachedPassingResult()
            promise.reject(
                "encoder_inspection_failed",
                "Encoder inspection requires a valid stream quality profile."
            )
        }
    }

    @ReactMethod
    fun prepare(renderGraphJson: String, profileJson: String, preparationId: String, promise: Promise) {
        val cleanup = java.util.concurrent.FutureTask<String?> {
            cancelConsent()
            recording.onLivePrepare()
        }
        recordingHandler.post(cleanup)
        if (runCatching { cleanup.get(5, java.util.concurrent.TimeUnit.SECONDS) }.getOrDefault("engine-failed") != null) {
            promise.reject("engine-failed", "engine-failed")
            return
        }
        val normalizedPreparationId = preparationId.trim()
        if (!normalizedPreparationId.matches(Regex("[A-Za-z0-9_-]{8,128}"))) {
            promise.reject("invalid_preparation_id", "Native preparation ID is invalid")
            return
        }
        cancelPendingCaptureRequest(
            code = "capture_replaced",
            message = "Screen capture request was replaced by a new stream preparation"
        )
        latestPreparationId.getAndSet(normalizedPreparationId)?.takeIf { it != normalizedPreparationId }?.let { previousId ->
            preparationWorks.remove(previousId)?.let { previousWork ->
                previousWork.cancel("prepare_replaced", "Stream preparation was replaced by a newer request")
            }
        }
        val work = AndroidPreparationWork(
            resolver = promise::resolve,
            messageRejecter = { code, message -> promise.reject(code, message) },
            errorRejecter = { code, error -> promise.reject(code, error) }
        )
        preparationWorks[normalizedPreparationId] = work
        try {
            work.future = preparationExecutor.submit {
                try {
                    LiveCasterSession.prepare(
                        renderGraphJson = renderGraphJson,
                        profileJson = profileJson,
                        preparationId = normalizedPreparationId,
                        isCancelled = {
                            work.cancelled.get() ||
                                latestPreparationId.get() != normalizedPreparationId ||
                                Thread.currentThread().isInterrupted
                        }
                    )
                    if (work.cancelled.get() || latestPreparationId.get() != normalizedPreparationId) {
                        throw AndroidPreparationCancelledException()
                    }
                    work.resolve(LiveCasterSession.snapshot())
                } catch (error: AndroidPreparationCancelledException) {
                    LiveCasterSession.cancelPreparation(normalizedPreparationId)
                    work.reject("prepare_cancelled", error)
                } catch (error: Throwable) {
                    if (latestPreparationId.compareAndSet(normalizedPreparationId, null)) {
                        if (LiveCasterSession.isStreamStartCommitted()) {
                            work.reject("prepare_while_stream_active", error)
                        } else {
                            LiveCasterSession.fail(error.message ?: "Invalid stream profile")
                            work.reject("prepare_failed", error)
                        }
                    } else {
                        work.reject("prepare_replaced", "Stream preparation was replaced by a newer request")
                    }
                } finally {
                    preparationWorks.remove(normalizedPreparationId, work)
                }
            }
        } catch (error: Throwable) {
            preparationWorks.remove(normalizedPreparationId, work)
            latestPreparationId.compareAndSet(normalizedPreparationId, null)
            work.reject("prepare_failed", error)
        }
        if (work.cancelled.get()) {
            work.future?.cancel(true)
        }
    }

    @ReactMethod
    fun cancelPrepare(preparationId: String, promise: Promise) {
        val normalizedPreparationId = preparationId.trim()
        if (!normalizedPreparationId.matches(Regex("[A-Za-z0-9_-]{8,128}"))) {
            promise.reject("invalid_preparation_id", "Native preparation ID is invalid")
            return
        }
        latestPreparationId.compareAndSet(normalizedPreparationId, null)
        preparationWorks.remove(normalizedPreparationId)?.let { work ->
            work.cancel("prepare_cancelled", "Native stream preparation was cancelled after timing out")
        }
        LiveCasterSession.cancelPreparation(normalizedPreparationId)
        promise.resolve(LiveCasterSession.snapshot())
    }

    @ReactMethod
    fun ensurePermissions(promise: Promise) {
        val missing = missingStartPermissions()
        if (missing.isEmpty()) {
            promise.resolve(createPermissionReport())
            return
        }

        val activity = reactApplicationContext.currentActivity
        if (activity !is PermissionAwareActivity) {
            val message = "Android activity cannot request runtime permissions"
            LiveCasterSession.fail(message)
            promise.reject("permission_activity_unavailable", message)
            return
        }

        if (permissionPromise != null) {
            promise.reject("permission_request_pending", "Runtime permission request is already pending")
            return
        }

        permissionPromise = promise
        activity.requestPermissions(missing.toTypedArray(), START_PERMISSIONS_REQUEST, permissionListener)
    }

    @ReactMethod
    fun start(promise: Promise) {
        AndroidNativeOwnerRestartGuard.reason()?.let { reason ->
            LiveCasterSession.fail(reason)
            promise.reject("native_restart_required", reason)
            return
        }
        if (AndroidNativeCleanupPendingGate.isPending()) {
            val message = "Previous native stream is still stopping. Try again after cleanup finishes"
            LiveCasterSession.fail(message)
            promise.reject("native_cleanup_pending", message)
            return
        }
        if (LiveCasterSession.isStreamStartCommitted()) {
            promise.reject("stream_active", "A stream is already starting, live, or stopping")
            return
        }
        val activity = reactApplicationContext.currentActivity
        if (activity == null) {
            LiveCasterSession.fail("Android activity is not available")
            promise.reject("activity_unavailable", "Android activity is not available")
            return
        }
        val profile = LiveCasterSession.profile
        if (profile == null) {
            LiveCasterSession.fail("Stream profile is missing")
            promise.reject("profile_missing", "Stream profile is missing")
            return
        }
        AndroidPublisherAudioReliabilityPolicy.publisherCompatibilityFailure(profile)?.let { message ->
            LiveCasterSession.fail(message)
            promise.reject("publisher_audio_unsupported", message)
            return
        }
        val missingPermissions = missingStartPermissions()
        if (missingPermissions.isNotEmpty()) {
            LiveCasterSession.fail("Microphone and notification permissions are required before going live")
            promise.reject(
                "permissions_missing",
                "Missing permissions: ${missingPermissions.joinToString(", ")}"
            )
            return
        }

        val requestToken = captureConsentRequestGuard.beginIfIdle(
            PendingCaptureStart(
                promise = promise,
                preparationGeneration = LiveCasterSession.currentPreparationGeneration()
            )
        )
        if (requestToken == null) {
            promise.reject("capture_pending", "Screen capture permission is already pending")
            return
        }
        val manager = reactContext.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        try {
            activity.startActivityForResult(manager.createScreenCaptureIntent(), requestToken.requestCode)
        } catch (error: Throwable) {
            val cancelledStart = captureConsentRequestGuard.cancel()
            if (cancelledStart != null) {
                LiveCasterSession.fail(error.message ?: "Screen capture permission could not be requested")
                cancelledStart.promise.reject("screen_capture_request_failed", error)
            }
        }
    }

    @ReactMethod
    fun stop(promise: Promise) {
        val cancelledCaptureRequest = cancelPendingCaptureRequest(
            code = "screen_capture_cancelled",
            message = "Screen capture request was stopped before approval"
        )
        val expectedGeneration = LiveCasterSession.currentPreparationGeneration()
        val request = AndroidMediaProjectionControlRequest(
            command = AndroidMediaProjectionControlCommand.STOP_STREAM,
            preparationGeneration = expectedGeneration,
            completion = { promise.resolve(LiveCasterSession.snapshot()) },
            rejection = { code, message ->
                promise.reject(code, message)
            }
        )
        if (!AndroidMediaProjectionServiceCommandBus.dispatch(request)) {
            val canConfirmWithoutService =
                LiveCasterSession.status == LiveCasterStatus.Idle ||
                    (cancelledCaptureRequest && !LiveCasterSession.isStreamStartCommitted())
            if (canConfirmWithoutService) {
                LiveCasterSession.markStoppedIfPreparationGeneration(expectedGeneration)
                promise.resolve(LiveCasterSession.snapshot())
            } else {
                promise.reject(
                    "service_unavailable",
                    "Android streaming service could not confirm that the broadcast stopped"
                )
            }
        }
    }

    private fun cancelPendingCaptureRequest(code: String, message: String): Boolean {
        val pendingRequest = captureConsentRequestGuard.cancel() ?: return false
        pendingRequest.promise.reject(code, message)
        return true
    }

    @ReactMethod
    fun reconnect(promise: Promise) {
        dispatchRequiredControlCommand(
            command = AndroidMediaProjectionControlCommand.RECONNECT_STREAM,
            promise = promise,
            unavailableCode = "publisher_unavailable",
            unavailableMessage = "Publisher session is unavailable. Start again and approve screen sharing"
        )
    }

    @ReactMethod
    fun updateScene(renderGraphJson: String, transitionJson: String, promise: Promise) {
        try {
            val sceneUpdate = LiveCasterSession.updateScene(renderGraphJson, transitionJson)
            if (sceneUpdate.requiresNativeDispatch) {
                val target = sceneUpdate.target
                val request = AndroidMediaProjectionControlRequest(
                    command = AndroidMediaProjectionControlCommand.UPDATE_SCENE,
                    preparationGeneration = target.preparationGeneration,
                    sceneUpdate = target,
                    completion = { promise.resolve(LiveCasterSession.snapshot()) },
                    rejection = { code, message ->
                        LiveCasterSession.recordLiveSceneUpdateFailure(target, message)
                        promise.reject(code, message)
                    }
                )
                if (!AndroidMediaProjectionServiceCommandBus.dispatch(request)) {
                    request.reject(
                        "publisher_unavailable",
                        "Active Android publisher is unavailable for the scene update"
                    )
                }
                return
            }
            promise.resolve(LiveCasterSession.snapshot())
        } catch (error: Throwable) {
            promise.reject("scene_update_parse_failed", error)
        }
    }

    @ReactMethod
    fun updateQuality(profileJson: String, promise: Promise) {
        try {
            val qualityUpdate = LiveCasterSession.updateQuality(profileJson)
            if (qualityUpdate.requiresNativeDispatch) {
                val target = qualityUpdate.target
                val request = AndroidMediaProjectionControlRequest(
                    command = AndroidMediaProjectionControlCommand.UPDATE_QUALITY,
                    preparationGeneration = target.preparationGeneration,
                    qualityUpdate = target,
                    completion = { promise.resolve(LiveCasterSession.snapshot()) },
                    rejection = { code, message ->
                        LiveCasterSession.recordLiveQualityUpdateFailure(target, message)
                        promise.reject(code, message)
                    }
                )
                if (!AndroidMediaProjectionServiceCommandBus.dispatch(request)) {
                    request.reject(
                        "quality_update_failed",
                        "Active Android publisher is unavailable for the quality update"
                    )
                }
                return
            }
            promise.resolve(LiveCasterSession.snapshot())
        } catch (error: Throwable) {
            promise.reject("quality_update_failed", error)
        }
    }

    private fun dispatchRequiredControlCommand(
        command: AndroidMediaProjectionControlCommand,
        promise: Promise,
        unavailableCode: String,
        unavailableMessage: String
    ): Boolean {
        val expectedGeneration = LiveCasterSession.currentPreparationGeneration()
        val request = AndroidMediaProjectionControlRequest(
            command = command,
            preparationGeneration = expectedGeneration,
            completion = { promise.resolve(LiveCasterSession.snapshot()) },
            rejection = { code, message ->
                LiveCasterSession.failIfPreparationGeneration(expectedGeneration, message)
                promise.reject(code, message)
            }
        )
        if (AndroidMediaProjectionServiceCommandBus.dispatch(request)) {
            return true
        }
        LiveCasterSession.failIfPreparationGeneration(expectedGeneration, unavailableMessage)
        promise.reject(unavailableCode, unavailableMessage)
        return false
    }

    @ReactMethod
    fun addListener(eventName: String) {
        // Required by NativeEventEmitter.
    }

    @ReactMethod
    fun removeListeners(count: Int) {
        // Required by NativeEventEmitter.
    }

    private fun missingStartPermissions(): List<String> {
        val permissions = mutableListOf(Manifest.permission.RECORD_AUDIO)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            permissions.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        return permissions.filter { permission ->
            ContextCompat.checkSelfPermission(reactContext, permission) != PackageManager.PERMISSION_GRANTED
        }
    }

    private fun createPermissionReport(): WritableMap {
        val missing = missingStartPermissions()
        val missingArray = Arguments.createArray()
        missing.forEach { permission -> missingArray.pushString(permission) }
        return Arguments.createMap().apply {
            putBoolean("granted", missing.isEmpty())
            putArray("missing", missingArray)
            putString(
                "message",
                if (missing.isEmpty()) "Streaming permissions granted" else "Streaming permissions are missing"
            )
        }
    }

    private fun createAudioRouteReport(): WritableMap {
        val audioManager = reactContext.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val outputDevices = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
        val headphonesConnected = outputDevices.any { isHeadphoneDevice(it) }
        val device = outputDevices.firstOrNull { isHeadphoneDevice(it) }
            ?: outputDevices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
            ?: outputDevices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }
            ?: outputDevices.firstOrNull()
        val route = routeKind(device)
        val outputName = device?.productName?.toString()?.trim()?.takeIf { it.isNotEmpty() } ?: routeLabel(route)
        val stale = device == null

        return Arguments.createMap().apply {
            putString("route", route)
            putString("outputName", outputName)
            putBoolean("headphonesConnected", headphonesConnected)
            putString("checkedAt", isoNow())
            putBoolean("stale", stale)
            putString(
                "summary",
                if (stale) {
                    "Android audio output route could not be resolved."
                } else {
                    "$outputName route is active; headphones ${if (headphonesConnected) "connected" else "not connected"}."
                }
            )
            putString(
                "recommendation",
                if (headphonesConnected) {
                    "Keep headphones connected while self-monitoring is enabled."
                } else {
                    "Connect wired, USB, or Bluetooth headphones before enabling self-monitoring."
                }
            )
        }
    }

    private fun isHeadphoneDevice(device: AudioDeviceInfo): Boolean =
        when (device.type) {
            AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
            AudioDeviceInfo.TYPE_WIRED_HEADSET,
            AudioDeviceInfo.TYPE_USB_HEADSET,
            AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> true
            else -> false
        }

    private fun routeKind(device: AudioDeviceInfo?): String =
        when (device?.type) {
            AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "speaker"
            AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "receiver"
            AudioDeviceInfo.TYPE_WIRED_HEADPHONES -> "wired-headphones"
            AudioDeviceInfo.TYPE_WIRED_HEADSET -> "wired-headset"
            AudioDeviceInfo.TYPE_USB_HEADSET -> "usb-headset"
            AudioDeviceInfo.TYPE_BLUETOOTH_A2DP -> "bluetooth-a2dp"
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> "bluetooth-sco"
            AudioDeviceInfo.TYPE_HDMI -> "hdmi"
            null -> "unknown"
            else -> "other"
        }

    private fun routeLabel(route: String): String =
        when (route) {
            "speaker" -> "Speaker"
            "receiver" -> "Receiver"
            "wired-headphones" -> "Wired headphones"
            "wired-headset" -> "Wired headset"
            "usb-headset" -> "USB headset"
            "bluetooth-a2dp" -> "Bluetooth headphones"
            "bluetooth-sco" -> "Bluetooth headset"
            "hdmi" -> "HDMI"
            else -> "Unknown output"
        }

    private fun isoNow(): String =
        SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }.format(Date())
}
