package com.mobilelivecaster.streaming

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

    init {
        reactContext.addActivityEventListener(activityEventListener)
        LiveCasterSession.addListener(sessionListener)
    }

    override fun getName(): String = NAME

    override fun getConstants(): Map<String, Any> = LayeredRigNativeConstants.values(reactContext.filesDir) + VoicePitchNativeConstants.values()

    override fun invalidate() {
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
