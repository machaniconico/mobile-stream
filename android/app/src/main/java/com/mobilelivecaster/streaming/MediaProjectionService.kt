package com.mobilelivecaster.streaming

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.content.pm.ServiceInfo
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationCompat
import com.mobilelivecaster.R
import com.pedro.common.ConnectChecker
import com.pedro.encoder.input.sources.audio.MicrophoneSource
import com.pedro.encoder.input.sources.video.NoVideoSource
import com.pedro.encoder.input.sources.video.ScreenSource
import com.pedro.library.generic.GenericStream
import kotlin.math.min
import org.json.JSONArray

internal data class AndroidMediaProjectionReleaseResult(
    val released: Boolean,
    val failure: Throwable?
)

class MediaProjectionService : Service() {
    companion object {
        const val ACTION_START_STREAM = AndroidMediaProjectionServiceActions.START_STREAM
        const val ACTION_STOP_STREAM = AndroidMediaProjectionServiceActions.STOP_STREAM
        const val ACTION_RECONNECT_STREAM = AndroidMediaProjectionServiceActions.RECONNECT_STREAM
        const val ACTION_UPDATE_QUALITY = AndroidMediaProjectionServiceActions.UPDATE_QUALITY
        const val ACTION_UPDATE_SCENE = AndroidMediaProjectionServiceActions.UPDATE_SCENE
        private const val CHANNEL_ID = "mobile_live_caster_stream"
        private const val NOTIFICATION_ID = 4309
        private const val MAX_RECONNECT_ATTEMPTS = 5
        private const val INITIAL_RECONNECT_DELAY_MS = 1_500L
        private const val MAX_RECONNECT_DELAY_MS = 15_000L
        private const val RECONNECT_ATTEMPT_TIMEOUT_MS = 20_000L
        private const val INITIAL_PUBLISH_TIMEOUT_MS = 45_000L
        private const val PLAYBACK_RECONNECT_WAIT_TIMEOUT_MS = 20_000L
        private const val NETWORK_RECOVERY_STABLE_MS = 1_000L
        private const val CONTINUITY_HEARTBEAT_INTERVAL_MS = 1_000L
        private const val GENERIC_AUDIO_SAMPLE_RATE = 44_100
        private const val LOG_TAG = "MobileLiveCaster"
    }

    private data class AppliedSceneUpdate(
        val compositionResult: AndroidCompositionResult,
        val message: String,
        val directStream: AndroidMediaCodecDirectStream?
    )

    private class SceneUpdateParseException(message: String, cause: Throwable? = null) :
        IllegalArgumentException(message, cause)

    private class ScenePublisherUnavailableException : IllegalStateException()

    private var mediaProjection: MediaProjection? = null
    private var mediaProjectionCallback: MediaProjection.Callback? = null
    private var mediaProjectionSessionToken: MediaProjectionSessionToken? = null
    private var initialPublishTimeout: Runnable? = null
    private val mediaProjectionSessionGuard = MediaProjectionSessionGuard()
    private val publisherCallbackSessionGuard = PublisherCallbackSessionGuard()
    private var publisherCallbackSessionToken: PublisherCallbackSessionToken? = null
    private var genericStream: GenericStream? = null
    private var genericPublisherQueueCapacity = 0
    private var directMediaCodecStream: AndroidMediaCodecDirectStream? = null
    private var directCleanupPending = false
    private var nativeCleanupToken: AndroidNativeCleanupToken? = null
    private var sharedStreamResourcesReleased = true
    private val streamResourceReleaseCallbacks = mutableListOf<() -> Unit>()
    private var micProcessingEffect: MicProcessingEffect? = null
    private var nativeCompositionResult: AndroidCompositionResult? = null
    private val sceneTransitionState = AndroidSceneTransitionState()
    private val reconnectHandler = Handler(Looper.getMainLooper())
    private val continuityHandler = Handler(Looper.getMainLooper())
    private val vrmFrameReadyGate = AndroidVrmFrameReadyGate()
    private val vrmSceneUpdateRunnable = object : Runnable {
        override fun run() {
            if (!vrmFrameReadyGate.beginRun()) {
                return
            }
            try {
                if (!userRequestedStop && !terminalFailure && (genericStream != null || directMediaCodecStream != null)) {
                    updateStreamScene()
                }
            } finally {
                if (vrmFrameReadyGate.finishRun() && !continuityHandler.post(this)) {
                    vrmFrameReadyGate.cancel()
                }
            }
        }
    }
    private val reconnectGate = AndroidPublisherReconnectGate()
    private var reconnectAttempts = 0
    private var playbackReconnectWaitStartedAtMs: Long? = null
    private var userRequestedStop = false
    private var terminalFailure = false
    private var estimatedBytesWritten = 0L
    private var lastBitrateSampleAtMs: Long? = null
    @Volatile
    private var lastKnownBitrate = 0L
    private var lastNativeFps = 0
    private val videoFrameIntervalTracker = VideoFrameIntervalTracker()
    private val mediaContinuityTracker = MediaContinuityTracker()
    private val mediaStallRecoveryPolicy = MediaStallRecoveryPolicy()
    private val avSyncAccumulator = NativeRuntimeAvSyncAccumulator()
    private val liveVideoBitrateTracker = LiveVideoBitrateTracker()
    private val adaptiveBitrateController = NativeAdaptiveBitrateController()
    private val publishGenerationTracker = NativePublishGenerationTracker()
    @Volatile
    private var cumulativeReconnectCount = 0
    @Volatile
    private var lastKnownNetworkStatus = "unknown"
    private var observedBitrateUpdateFailureCount = 0L
    private var commandBusToken: AndroidMediaProjectionCommandBusToken? = null
    private val deviceResourceMonitor by lazy {
        DeviceResourceMonitor(applicationContext) { network ->
            lastKnownNetworkStatus = network.status
            reconnectHandler.post { handleNetworkStatusChanged(network.status) }
        }
    }
    private val mediaProjectionManager: MediaProjectionManager by lazy {
        applicationContext.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
    }
    private val publisherCallbackDelegate = object : ConnectChecker {
        override fun onConnectionStarted(url: String) = handleConnectionStarted()
        override fun onConnectionSuccess() = handleConnectionSuccess()
        override fun onConnectionFailed(reason: String) = handleConnectionFailed(reason)
        override fun onNewBitrate(bitrate: Long) = handleNewBitrate(bitrate)
        override fun onDisconnect() = handleDisconnect()
        override fun onAuthError() = handleAuthError()
        override fun onAuthSuccess() = handleAuthSuccess()
    }
    private val continuityHeartbeat = object : Runnable {
        override fun run() {
            if (userRequestedStop || terminalFailure || (genericStream == null && directMediaCodecStream == null)) {
                return
            }
            try {
                runAdaptiveBitrateHeartbeat()
                val continuity = updateNativeRuntimeFromActiveStream(message = LiveCasterSession.health.message)
                handleMediaStallRecovery(continuity)
                if (!userRequestedStop && !terminalFailure) {
                    continuityHandler.postDelayed(this, CONTINUITY_HEARTBEAT_INTERVAL_MS)
                }
            } catch (error: Exception) {
                stopStreamAfterFailure(error.message ?: "Native continuity heartbeat failed")
            } catch (error: Error) {
                stopAfterFatalError(error, error.message ?: "Native continuity heartbeat failed")
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        deviceResourceMonitor.start()
        commandBusToken = AndroidMediaProjectionServiceCommandBus.register { token, request ->
            val posted = continuityHandler.post {
                if (!AndroidMediaProjectionServiceCommandBus.isCurrent(token)) {
                    request.reject("service_unavailable", "Android streaming service is no longer available")
                    return@post
                }
                if (request.claimServiceDelivery()) handleControlRequest(request)
            }
            if (!posted) {
                request.reject("service_unavailable", "Android streaming service command queue is unavailable")
            }
        }
        AndroidSceneCompositor.setVrmFrameReadyListener {
            if (vrmFrameReadyGate.signal() && !continuityHandler.post(vrmSceneUpdateRunnable)) {
                vrmFrameReadyGate.cancel()
            }
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            directMediaCodecStream?.requestCaptureResizeToCurrentDisplay()
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_START_STREAM) {
            startForegroundCompat()
        }
        val command = resolveAndroidMediaProjectionServiceCommand(
            action = intent?.action,
            isRetry = flags and START_FLAG_RETRY != 0,
            hasActivePublisher = hasActivePublisher()
        )
        when (command) {
            AndroidMediaProjectionServiceCommand.START_STREAM -> startStreamFromSession()
            AndroidMediaProjectionServiceCommand.STOP_STREAM -> stopStream()
            AndroidMediaProjectionServiceCommand.RECONNECT_STREAM -> reconnectStream("Manual reconnect requested")
            AndroidMediaProjectionServiceCommand.UPDATE_QUALITY -> updateStreamQuality()
            AndroidMediaProjectionServiceCommand.UPDATE_SCENE -> updateStreamScene()
            AndroidMediaProjectionServiceCommand.REJECT_PROCESS_RESTART,
            AndroidMediaProjectionServiceCommand.REJECT_MISSING_PUBLISHER,
            AndroidMediaProjectionServiceCommand.REJECT_UNKNOWN_ACTION -> rejectStartCommand(command, startId)
        }
        return START_NOT_STICKY
    }

    private fun hasActivePublisher(): Boolean = genericStream != null || directMediaCodecStream != null

    private fun hasOwnedStreamResources(): Boolean =
        hasActivePublisher() ||
            mediaProjection != null ||
            directCleanupPending ||
            !sharedStreamResourcesReleased

    private fun rejectStartCommand(command: AndroidMediaProjectionServiceCommand, startId: Int) {
        val message = when (command) {
            AndroidMediaProjectionServiceCommand.REJECT_PROCESS_RESTART ->
                "Screen sharing stopped because Android restarted the streaming service. Start again and approve screen sharing"
            AndroidMediaProjectionServiceCommand.REJECT_MISSING_PUBLISHER ->
                "Publisher session is unavailable. Start again and approve screen sharing"
            AndroidMediaProjectionServiceCommand.REJECT_UNKNOWN_ACTION ->
                "Android streaming stopped after receiving an unsupported service command"
            else -> error("Only rejected service commands can reach rejectStartCommand")
        }
        if (command == AndroidMediaProjectionServiceCommand.REJECT_UNKNOWN_ACTION && hasOwnedStreamResources()) {
            LiveCasterSession.updateHealth(message = liveMessage("Ignored unsupported Android service command"))
            return
        }
        if (hasOwnedStreamResources()) {
            stopStreamAfterFailure(message)
            return
        }
        if (!stopSelfResult(startId)) {
            return
        }
        userRequestedStop = true
        terminalFailure = true
        reconnectHandler.removeCallbacksAndMessages(null)
        reconnectGate.cancel()
        stopContinuityHeartbeat()
        LiveCasterSession.fail(message)
    }

    private fun handleControlRequest(request: AndroidMediaProjectionControlRequest) {
        if (request.command == AndroidMediaProjectionControlCommand.UPDATE_SCENE) {
            if (LiveCasterSession.currentPreparationGeneration() != request.preparationGeneration) {
                request.reject("stale_scene_update", "Android live scene update belongs to an older session")
                return
            }
            handleCurrentGenerationControlRequest(request)
            return
        }
        val handled = LiveCasterSession.runIfPreparationGeneration(request.preparationGeneration) {
            handleCurrentGenerationControlRequest(request)
        }
        if (!handled) {
            request.reject("stale_service_command", "Android streaming command belongs to an older session")
        }
    }

    private fun handleCurrentGenerationControlRequest(request: AndroidMediaProjectionControlRequest) {
        if (request.command != AndroidMediaProjectionControlCommand.STOP_STREAM && !hasActivePublisher()) {
            request.reject(
                "publisher_unavailable",
                "Publisher session is unavailable. Start again and approve screen sharing"
            )
            return
        }
        when (request.command) {
            AndroidMediaProjectionControlCommand.STOP_STREAM -> {
                LiveCasterSession.markStopping()
                try {
                    request.complete()
                } finally {
                    stopStream()
                }
            }
            AndroidMediaProjectionControlCommand.RECONNECT_STREAM -> {
                request.complete()
                reconnectStream("Manual reconnect requested")
            }
            AndroidMediaProjectionControlCommand.UPDATE_QUALITY -> {
                updateStreamQuality(request)
            }
            AndroidMediaProjectionControlCommand.UPDATE_SCENE -> {
                updateStreamScene(request)
            }
        }
    }

    override fun onDestroy() {
        commandBusToken?.let(AndroidMediaProjectionServiceCommandBus::unregister)
        commandBusToken = null
        AndroidSceneCompositor.setVrmFrameReadyListener(null)
        continuityHandler.removeCallbacks(vrmSceneUpdateRunnable)
        vrmFrameReadyGate.cancel()
        deviceResourceMonitor.stop()
        reconnectHandler.removeCallbacksAndMessages(null)
        reconnectGate.cancel()
        stopContinuityHeartbeat()
        releaseStreamResources()
        super.onDestroy()
    }

    private fun startStreamFromSession(resetReconnectAttempts: Boolean = true) {
        when (
            resolveAndroidStreamStartDisposition(
                ownerRestartBlocked = AndroidNativeOwnerRestartGuard.reason() != null,
                processCleanupPending = AndroidNativeCleanupPendingGate.isPending(),
                directCleanupPending = directCleanupPending,
                hasDirectStream = directMediaCodecStream != null,
                hasGenericStream = genericStream != null
            )
        ) {
            AndroidStreamStartDisposition.OWNER_CLEANUP_FAILED -> {
                LiveCasterSession.fail(
                    AndroidNativeOwnerRestartGuard.reason()
                        ?: "Native stream cleanup was not confirmed. Restart MobileLiveCaster before streaming again."
                )
                stopSelf()
                return
            }
            AndroidStreamStartDisposition.CLEANUP_PENDING -> {
                LiveCasterSession.fail("Previous native stream is still stopping. Try again in a moment")
                return
            }
            AndroidStreamStartDisposition.ALREADY_ACTIVE -> {
                LiveCasterSession.updateHealth(message = liveMessage("A stream is already active"))
                return
            }
            AndroidStreamStartDisposition.ALLOW -> Unit
        }
        val profile = LiveCasterSession.profile
        val captureConsent = LiveCasterSession.consumeCaptureConsent()

        if (profile == null || captureConsent == null) {
            LiveCasterSession.fail("Screen capture consent expired. Start again and approve screen sharing")
            stopSelf()
            return
        }
        AndroidPublisherAudioReliabilityPolicy.publisherCompatibilityFailure(profile)?.let { message ->
            LiveCasterSession.fail(message)
            stopSelf()
            return
        }
        val initialSceneUpdate = LiveCasterSession.consumeSceneUpdate()

        try {
            userRequestedStop = false
            terminalFailure = false
            sharedStreamResourcesReleased = false
            if (resetReconnectAttempts) {
                reconnectAttempts = 0
                reconnectGate.cancel()
                sceneTransitionState.reset()
                resetNativeRuntimeCounters()
                liveVideoBitrateTracker.reset(profile.videoBitrate / 1_000)
                adaptiveBitrateController.reset(profile.videoBitrate / 1_000, SystemClock.elapsedRealtime())
                cumulativeReconnectCount = 0
                observedBitrateUpdateFailureCount = 0
            }
            val effectiveTargetKbps = adaptiveBitrateController
                .snapshot(SystemClock.elapsedRealtime())
                .effectiveTargetKbps
                .takeIf { it > 0 }
                ?: profile.videoBitrate / 1_000
            val streamProfile = profile.copy(videoBitrate = effectiveTargetKbps * 1_000)
            val encoderPreflight = AndroidMediaCodecProbe.inspect(streamProfile)
            LiveCasterSession.updateNativeRuntime(
                publisherState = "preparing",
                continuity = mediaContinuityTracker.record(null, null, active = false),
                device = deviceResourceMonitor.snapshot(),
                message = encoderPreflight.message
            )
            AndroidMediaCodecProbe.requirePassing(encoderPreflight)
            val projection = mediaProjectionManager.getMediaProjection(captureConsent.resultCode, captureConsent.data)
                ?: throw IllegalStateException("Could not create MediaProjection")
            attachMediaProjection(projection)
            armInitialPublishTimeout()

            if (streamProfile.androidPublisherMode == "mediacodec") {
                startDirectMediaCodecStream(projection, streamProfile, initialSceneUpdate.renderGraphJson)
                return
            }

            AndroidRootEncoderEncoderSettingsPolicy.requireSupported(streamProfile.encoderSettings)
            val microphoneSource = MicrophoneSource()
            micProcessingEffect?.release()
            micProcessingEffect = MicProcessingEffect(
                applicationContext,
                streamProfile.micEffects,
                streamProfile.broadcastMixer,
                broadcastTimelineAlignmentEnabled = false
            ).also { effect ->
                microphoneSource.setAudioEffect(effect)
            }

            val connectChecker = beginPublisherCallbackSession()
            val callbackToken = checkNotNull(publisherCallbackSessionToken) {
                "Publisher callback session token is unavailable"
            }
            val stream = GenericStream(
                baseContext,
                connectChecker,
                NoVideoSource(),
                microphoneSource
            ).apply {
                val streamClient = getStreamClient()
                val queueCapacity = AndroidRtmpMediaQueuePolicy.capacityFor(
                    videoFps = streamProfile.fps,
                    audioSampleRate = GENERIC_AUDIO_SAMPLE_RATE
                )
                streamClient.resizeCache(queueCapacity)
                genericPublisherQueueCapacity = queueCapacity
                streamClient.setReTries(MAX_RECONNECT_ATTEMPTS)
                getGlInterface().setForceRender(true, streamProfile.fps)
                setFpsListener { fps ->
                    dispatchPublisherCallback(callbackToken) {
                        lastNativeFps = fps
                        LiveCasterSession.updateHealth(fps = fps, message = LiveCasterSession.health.message)
                        updateNativeRuntimeFromStream(message = LiveCasterSession.health.message)
                    }
                }
            }
            genericStream?.release()
            genericStream = stream

            AndroidRootEncoderPreparationBindingGate.prepareAndRequireMatch(
                preflight = encoderPreflight.probe,
                prepareVideo = {
                    stream.prepareVideo(
                        streamProfile.width,
                        streamProfile.height,
                        streamProfile.videoBitrate,
                        fps = streamProfile.fps,
                        rotation = 0
                    )
                },
                prepareAudio = {
                    stream.prepareAudio(
                        sampleRate = GENERIC_AUDIO_SAMPLE_RATE,
                        isStereo = true,
                        bitrate = streamProfile.audioBitrate,
                        echoCanceler = true,
                        noiseSuppressor = true
                    )
                },
                inspectPrepared = {
                    AndroidRootEncoderPreparedCodecInspector.inspectPrepared(stream)
                }
            )
            LiveCasterSession.updateNativeRuntime(
                publisherState = "preparing",
                message = liveMessage("Verified RootEncoder codec identity")
            )

            nativeCompositionResult = AndroidSceneCompositor.apply(
                applicationContext,
                stream,
                initialSceneUpdate.renderGraphJson,
                outputWidth = streamProfile.width,
                outputHeight = streamProfile.height
            )
            updateNativeRuntimeFromStream(
                publisherState = "preparing",
                compositionResult = nativeCompositionResult,
                message = liveMessage("Preparing native stream")
            )
            stream.changeVideoSource(ScreenSource(applicationContext, projection))
            stream.startStream(profile.endpoint)
            liveVideoBitrateTracker.recordApplied(streamProfile.videoBitrate / 1_000)
            adaptiveBitrateController.recordApplied(streamProfile.videoBitrate / 1_000)
            when (LiveCasterSession.status) {
                LiveCasterStatus.Reconnecting -> LiveCasterSession.updateHealth(
                    reconnectAttempts = reconnectAttempts,
                    message = liveMessage("Reconnecting (${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS})")
                )
                LiveCasterStatus.Live -> Unit
                else -> LiveCasterSession.updateHealth(message = liveMessage("Connecting"))
            }
            startContinuityHeartbeat()
        } catch (error: Exception) {
            val message = error.message ?: "Android screen stream failed"
            if (LiveCasterSession.status == LiveCasterStatus.Reconnecting) {
                scheduleReconnect(message)
            } else {
                stopStreamAfterFailure(message)
            }
        } catch (error: Error) {
            stopAfterFatalError(error, error.message ?: "Android screen stream failed")
        }
    }

    private fun startDirectMediaCodecStream(
        projection: MediaProjection,
        profile: LiveCasterProfile,
        renderGraphJson: String
    ) {
        check(directMediaCodecStream == null) { "A direct MediaCodec stream is already active" }
        genericStream?.release()
        genericStream = null
        genericPublisherQueueCapacity = 0
        micProcessingEffect?.release()
        micProcessingEffect = null
        val directComposition = AndroidSceneCompositor.prepareCanvas(applicationContext, renderGraphJson)
        nativeCompositionResult = directComposition.result
        val directStream = AndroidMediaCodecDirectStream(
            applicationContext,
            beginPublisherCallbackSession(),
            liveVideoBitrateTracker,
            sceneTransitionState,
            ::handleDirectStreamFatalError
        )
        directMediaCodecStream = directStream
        lastNativeFps = profile.fps
        updateNativeRuntimeFromDirectStream(
            publisherState = "preparing",
            compositionResult = nativeCompositionResult,
            message = liveMessage("Preparing direct MediaCodec stream")
        )
        directStream.start(projection, profile, directComposition)
        when (LiveCasterSession.status) {
            LiveCasterStatus.Reconnecting -> LiveCasterSession.updateHealth(
                reconnectAttempts = reconnectAttempts,
                message = liveMessage("Reconnecting (${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS})")
            )
            LiveCasterStatus.Live -> Unit
            else -> LiveCasterSession.updateHealth(message = liveMessage("Connecting"))
        }
        val publisherState = when (LiveCasterSession.status) {
            LiveCasterStatus.Live -> "published"
            LiveCasterStatus.Reconnecting -> "reconnecting"
            else -> "connecting"
        }
        updateNativeRuntimeFromDirectStream(publisherState = publisherState, message = LiveCasterSession.health.message)
        startContinuityHeartbeat()
    }

    private fun updateStreamScene() {
        val sceneUpdate = LiveCasterSession.consumeSceneUpdate()
        val applied = applyStreamScene(sceneUpdate) ?: return
        LiveCasterSession.updateHealth(message = applied.message)
        reportAppliedSceneUpdate(applied)
    }

    private fun updateStreamScene(request: AndroidMediaProjectionControlRequest) {
        val target = request.sceneUpdate
        if (target == null) {
            request.reject("scene_update_failed", "Android scene update target is missing")
            return
        }
        if (!request.runIfPending { LiveCasterSession.isCurrentLiveSceneUpdate(target) }) {
            rejectStaleSceneUpdateIfPending(request)
            return
        }

        try {
            var applied: AppliedSceneUpdate? = null
            val completed = request.completeIf(
                commit = {
                    LiveCasterSession.applyAndCommitLiveSceneUpdate(target) {
                        applied = applyStreamScene(
                            sceneUpdate = AndroidSceneUpdate(
                                renderGraphJson = target.renderGraphJson,
                                transitionJson = target.transitionJson
                            ),
                            rejectParseFailure = true
                        ) ?: throw ScenePublisherUnavailableException()
                    }
                },
                afterCommit = {
                    val committedScene = checkNotNull(applied) {
                        "Android compositor acknowledged a scene update without an applied scene"
                    }
                    LiveCasterSession.updateHealth(message = committedScene.message)
                    reportAppliedSceneUpdate(committedScene)
                }
            )
            if (!completed) {
                rejectStaleSceneUpdateIfPending(request)
                return
            }
        } catch (_: ScenePublisherUnavailableException) {
            request.reject(
                "publisher_unavailable",
                "Active Android publisher is unavailable for the scene update"
            )
        } catch (error: SceneUpdateParseException) {
            request.reject(
                "scene_update_parse_failed",
                error.message ?: "Android compositor could not parse the scene update"
            )
        } catch (error: Exception) {
            if (request.isSettled()) throw error
            request.reject(
                "scene_update_apply_failed",
                error.message ?: "Android compositor could not apply the scene update"
            )
        } catch (error: Error) {
            request.reject(
                "scene_update_apply_failed",
                error.message ?: "Android compositor could not apply the scene update"
            )
            stopAfterFatalError(error, error.message ?: "Android compositor scene update failed")
        }
    }

    private fun applyStreamScene(
        sceneUpdate: AndroidSceneUpdate,
        rejectParseFailure: Boolean = false
    ): AppliedSceneUpdate? {
        val directStream = directMediaCodecStream
        val rootEncoderStream = genericStream
        if (directStream == null && rootEncoderStream == null) return null
        val transition = try {
            parseAndroidSceneTransitionOrNull(sceneUpdate.transitionJson)
        } catch (error: Exception) {
            throw SceneUpdateParseException("Native scene transition is invalid", error)
        }
        if (rejectParseFailure) {
            requireValidSceneRenderGraph(sceneUpdate.renderGraphJson)
        }
        if (directStream != null) {
            val outgoingComposition = transition
                ?.takeIf { it.kind == AndroidSceneTransitionKind.FADE }
                ?.let { AndroidSceneCompositor.prepareCanvas(applicationContext, it.outgoingRenderGraphJson, outgoing = true) }
            if (rejectParseFailure && outgoingComposition?.result?.parseFailed == true) {
                throw SceneUpdateParseException("Native outgoing scene render graph is invalid")
            }
            val composition = AndroidSceneCompositor.prepareCanvas(applicationContext, sceneUpdate.renderGraphJson)
            if (rejectParseFailure && composition.result.parseFailed) {
                throw SceneUpdateParseException("Native scene render graph is invalid")
            }
            if (transition == null) {
                directStream.updateComposition(composition)
            } else {
                directStream.updateComposition(
                    composition = composition,
                    outgoingComposition = outgoingComposition,
                    transition = transition,
                    completedAtMillis = System.currentTimeMillis()
                )
            }
            val message = liveMessage("Live scene updated")
            return AppliedSceneUpdate(
                compositionResult = composition.result,
                message = message,
                directStream = directStream
            )
        }

        val stream = rootEncoderStream ?: return null
        val compositionResult = AndroidSceneCompositor.apply(
            applicationContext,
            stream,
            sceneUpdate.renderGraphJson,
            outputWidth = LiveCasterSession.profile?.width ?: 1920,
            outputHeight = LiveCasterSession.profile?.height ?: 1080
        )
        if (rejectParseFailure && compositionResult.parseFailed) {
            throw SceneUpdateParseException("Native scene render graph is invalid")
        }
        val transitionResult = transition?.let {
            sceneTransitionState.apply(
                request = it,
                fadeSupported = false,
                completedAtMillis = System.currentTimeMillis()
            )
        }
        val message = liveMessage(
            if (transitionResult?.disposition == AndroidSceneTransitionDisposition.DOWNGRADED) {
                "Live scene updated; fade downgraded to cut in RootEncoder compatibility mode"
            } else {
                "Live scene updated"
            }
        )
        return AppliedSceneUpdate(
            compositionResult = compositionResult,
            message = message,
            directStream = null
        )
    }

    private fun reportAppliedSceneUpdate(applied: AppliedSceneUpdate) {
        nativeCompositionResult = applied.compositionResult
        val directStream = applied.directStream
        if (directStream != null) {
            updateNativeRuntimeFromDirectStream(
                publisherState = directStream.snapshot().publisherState,
                compositionResult = applied.compositionResult,
                message = applied.message
            )
        } else {
            updateNativeRuntimeFromStream(
                compositionResult = applied.compositionResult,
                message = applied.message
            )
        }
    }

    private fun rejectStaleSceneUpdateIfPending(request: AndroidMediaProjectionControlRequest) {
        if (!request.isSettled()) {
            request.reject(
                "stale_scene_update",
                "Android live scene update was superseded before compositor commit"
            )
        }
    }

    private fun requireValidSceneRenderGraph(renderGraphJson: String) {
        try {
            val renderGraph = JSONArray(renderGraphJson)
            repeat(renderGraph.length()) { index -> renderGraph.getJSONObject(index) }
        } catch (error: Exception) {
            throw SceneUpdateParseException("Native scene render graph is invalid", error)
        }
    }

    private fun reconnectStream(reason: String, scheduled: Boolean = false) {
        if (userRequestedStop || terminalFailure) {
            return
        }
        if (lastKnownNetworkStatus == "unavailable") {
            waitForNetwork(reason)
            return
        }
        val attemptToken = if (scheduled) {
            reconnectGate.tryBeginScheduled()
        } else {
            reconnectGate.tryBeginImmediate()
        }
        if (attemptToken == null) {
            return
        }
        if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
            reconnectGate.finishInFlight(attemptToken)
            stopStreamAfterFailure("Connection lost after ${MAX_RECONNECT_ATTEMPTS} reconnect attempts: $reason")
            return
        }
        reconnectHandler.removeCallbacksAndMessages(null)
        publishGenerationTracker.invalidate()
        reconnectAttempts += 1
        cumulativeReconnectCount += 1
        LiveCasterSession.markReconnecting(reconnectAttempts, "Reconnecting")

        val stream = genericStream
        val directStream = directMediaCodecStream
        if (directStream != null) {
            try {
                directStream.reconnectPublisher()
            } catch (error: AndroidPlaybackPublisherAdmissionDeferredException) {
                reconnectAttempts = (reconnectAttempts - 1).coerceAtLeast(0)
                cumulativeReconnectCount = (cumulativeReconnectCount - 1).coerceAtLeast(0)
                reconnectGate.finishInFlight(attemptToken)
                val nowMs = SystemClock.elapsedRealtime()
                val waitingSinceMs = playbackReconnectWaitStartedAtMs ?: nowMs
                playbackReconnectWaitStartedAtMs = waitingSinceMs
                if (nowMs - waitingSinceMs >= PLAYBACK_RECONNECT_WAIT_TIMEOUT_MS) {
                    stopStreamAfterFailure(
                        "App/game audio did not recover within " +
                            "${PLAYBACK_RECONNECT_WAIT_TIMEOUT_MS / 1_000}s while waiting to reconnect."
                    )
                    return
                }
                scheduleReconnect(error.message ?: "Waiting for captured app/game audio before reconnect")
                return
            } catch (error: Exception) {
                playbackReconnectWaitStartedAtMs = null
                reconnectGate.finishInFlight(attemptToken)
                scheduleReconnect(error.message ?: "Direct publisher reconnect failed")
                return
            } catch (error: Error) {
                reconnectGate.finishInFlight(attemptToken)
                stopAfterFatalError(error, error.message ?: "Direct publisher reconnect failed")
            }
            playbackReconnectWaitStartedAtMs = null
            if (!armReconnectAttemptTimeout(attemptToken)) {
                return
            }
            recordReconnectAttemptStarted(direct = true)
            return
        }
        if (stream == null) {
            reconnectGate.finishInFlight(attemptToken)
            stopStreamAfterFailure("Publisher session is unavailable. Start again and approve screen sharing")
            return
        }
        val retryAccepted = try {
            stream.getStreamClient().reTry(0L, reason)
        } catch (error: Exception) {
            reconnectGate.finishInFlight(attemptToken)
            scheduleReconnect(error.message ?: "Reconnect failed")
            return
        } catch (error: Error) {
            reconnectGate.finishInFlight(attemptToken)
            stopAfterFatalError(error, error.message ?: "Reconnect failed")
        }
        if (!retryAccepted) {
            reconnectGate.finishInFlight(attemptToken)
            stopStreamAfterFailure("Publisher reconnect was rejected. Start again and approve screen sharing")
            return
        }
        if (!armReconnectAttemptTimeout(attemptToken)) {
            return
        }
        recordReconnectAttemptStarted(direct = false)
    }

    private fun armReconnectAttemptTimeout(
        attemptToken: AndroidPublisherReconnectAttemptToken
    ): Boolean {
        val posted = reconnectHandler.postDelayed(
            {
                if (lastKnownNetworkStatus == "unavailable") {
                    waitForNetwork("Reconnect paused while the network is unavailable")
                    return@postDelayed
                }
                if (reconnectGate.finishInFlight(attemptToken)) {
                    stopStreamAfterFailure(
                        "Publisher reconnect timed out after ${RECONNECT_ATTEMPT_TIMEOUT_MS / 1_000}s. " +
                            "Streaming was stopped to prevent overlapping publisher attempts"
                    )
                }
            },
            RECONNECT_ATTEMPT_TIMEOUT_MS
        )
        if (!posted) {
            reconnectGate.finishInFlight(attemptToken)
            stopStreamAfterFailure("Publisher reconnect timeout scheduler is unavailable")
        }
        return posted
    }

    private fun recordReconnectAttemptStarted(direct: Boolean) {
        if (LiveCasterSession.status == LiveCasterStatus.Live) {
            return
        }
        val message = if (direct) {
            "Reconnecting publisher (${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS})"
        } else {
            "Reconnecting (${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS})"
        }
        try {
            LiveCasterSession.updateHealth(
                reconnectAttempts = reconnectAttempts,
                message = message
            )
            if (direct) {
                updateNativeRuntimeFromDirectStream(
                    publisherState = "reconnecting",
                    message = LiveCasterSession.health.message
                )
            } else {
                updateNativeRuntimeFromStream(
                    publisherState = "reconnecting",
                    message = LiveCasterSession.health.message
                )
            }
        } catch (error: Exception) {
            Log.w(LOG_TAG, "Reconnect telemetry update failed", error)
        } catch (error: Error) {
            stopAfterFatalError(error, error.message ?: "Reconnect telemetry update failed")
        }
    }

    private fun stopStream() {
        beginNativeCleanup()
        var fatalStopError: Error? = null
        try {
            val preparationState = AndroidNativeOwnerReleaseState()
            try {
                preparationState.execute(
                    {
                        userRequestedStop = true
                        terminalFailure = false
                        reconnectHandler.removeCallbacksAndMessages(null)
                        reconnectAttempts = 0
                        reconnectGate.cancel()
                        publishGenerationTracker.invalidate()
                        stopContinuityHeartbeat()
                    },
                    { captureFinalContinuitySample() }
                )
            } catch (error: Error) {
                fatalStopError = mergeFatalError(fatalStopError, error)
            }
        } finally {
            try {
                releaseStreamResources {
                    val restartRequired = AndroidNativeOwnerRestartGuard.reason()
                    if (restartRequired == null) {
                        LiveCasterSession.markStopped()
                    } else {
                        LiveCasterSession.fail(restartRequired)
                    }
                    stopSelf()
                }
            } catch (error: Error) {
                fatalStopError = mergeFatalError(fatalStopError, error)
            }
        }
        fatalStopError?.let { throw it }
    }

    private fun updateStreamQuality(request: AndroidMediaProjectionControlRequest? = null) {
        val qualityTarget = request?.qualityUpdate
        if (request != null && qualityTarget == null) {
            request.reject("quality_update_failed", "Android quality update target is missing")
            return
        }
        val profile = qualityTarget?.profile ?: LiveCasterSession.profile
        if (profile == null) {
            request?.reject("quality_update_failed", "Stream profile is missing")
            return
        }
        if (request != null && qualityTarget != null && !isCurrentQualityRequest(request, qualityTarget)) {
            request.reject("stale_quality_update", "Android live quality update belongs to an older session or request")
            return
        }
        val previousProfile = if (request != null) LiveCasterSession.profile else null
        if (request != null && previousProfile == null) {
            request.reject("quality_update_failed", "Previous Android stream profile is unavailable for a transactional update")
            return
        }
        val directStream = directMediaCodecStream
        val stream = genericStream
        if (stream != null) {
            AndroidPublisherAudioReliabilityPolicy.publisherCompatibilityFailure(profile)?.let { message ->
                if (request != null) {
                    request.reject("publisher_audio_unsupported", message)
                } else {
                    stopStreamAfterFailure(message)
                }
                return
            }
        }
        val requestedTargetKbps = profile.videoBitrate / 1_000
        if (directStream == null && stream == null) {
            if (request != null) {
                request.reject("quality_update_failed", "Active Android publisher is unavailable for the quality update")
                return
            }
            adaptiveBitrateController.requestBaselineChange(requestedTargetKbps)
            adaptiveBitrateController.recordApplied(requestedTargetKbps)
            return
        }
        var controllerSnapshot = adaptiveBitrateController.snapshot(SystemClock.elapsedRealtime())
        val baselineChanged = controllerSnapshot.baselineTargetKbps != requestedTargetKbps
        val previewedTargetKbps = if (baselineChanged) {
            val deviceSnapshot = deviceResourceMonitor.snapshot()
            if (request != null) {
                adaptiveBitrateController.previewBaselineChange(
                    baselineKbps = requestedTargetKbps,
                    thermalState = deviceSnapshot.thermalState,
                    memoryPressureState = deviceSnapshot.memoryPressureState
                )
            } else {
                adaptiveBitrateController.requestBaselineChange(
                    baselineKbps = requestedTargetKbps,
                    thermalState = deviceSnapshot.thermalState,
                    memoryPressureState = deviceSnapshot.memoryPressureState
                ).also {
                    controllerSnapshot = adaptiveBitrateController.snapshot(SystemClock.elapsedRealtime())
                }
            }
        } else {
            null
        }
        val effectiveTargetKbps = previewedTargetKbps ?: resolveNativeVideoBitrateTargetKbps(
            requestedTargetKbps = requestedTargetKbps,
            baselineChanged = baselineChanged,
            controller = controllerSnapshot
        )
        val effectiveProfile = profile.copy(videoBitrate = effectiveTargetKbps * 1_000)
        val previousAppliedTargetKbps = liveVideoBitrateTracker.snapshot().appliedTargetKbps
            .takeIf { it > 0 }
            ?: previousProfile?.videoBitrate?.div(1_000)
            ?: effectiveTargetKbps
        val requestGeneration = liveVideoBitrateTracker.recordRequested(effectiveTargetKbps)
        if (request != null && previousProfile != null) {
            val listenerAttached = request.attachOutcomeListener { outcome ->
                if (!outcome.completed) {
                    continuityHandler.post {
                        rollbackRejectedLiveQualityUpdate(
                            previousProfile = previousProfile,
                            previousAppliedTargetKbps = previousAppliedTargetKbps,
                            supersededRequestGeneration = requestGeneration
                        )
                    }
                }
            }
            if (!listenerAttached) {
                rollbackRejectedLiveQualityUpdate(
                    previousProfile = previousProfile,
                    previousAppliedTargetKbps = previousAppliedTargetKbps,
                    supersededRequestGeneration = requestGeneration
                )
                return
            }
        }
        if (directStream != null) {
            try {
                if (request != null && qualityTarget != null) {
                    directStream.updateProfile(
                        nextProfile = effectiveProfile,
                        requestGeneration = requestGeneration,
                        isCurrent = { isCurrentQualityRequest(request, qualityTarget) },
                        onComplete = { result ->
                            val posted = continuityHandler.post {
                                settleDirectQualityUpdate(
                                    request = request,
                                    target = qualityTarget,
                                    requestedTargetKbps = requestedTargetKbps,
                                    effectiveTargetKbps = effectiveTargetKbps,
                                    baselineChanged = baselineChanged,
                                    result = result
                                )
                            }
                            if (!posted) {
                                request.reject(
                                    "service_unavailable",
                                    "Android streaming service stopped before the quality update completed"
                                )
                            }
                        }
                    )
                    return
                }
                directStream.updateProfile(effectiveProfile, requestGeneration)
                lastNativeFps = profile.fps
                val message = liveMessage("Live video bitrate update requested at $effectiveTargetKbps kbps")
                LiveCasterSession.updateHealth(
                    fps = profile.fps,
                    message = message
                )
                updateNativeRuntimeFromDirectStream(
                    publisherState = directStream.snapshot().publisherState,
                    message = message
                )
            } catch (error: Exception) {
                try {
                    if (liveVideoBitrateTracker.recordFailure(effectiveTargetKbps, requestGeneration)) {
                        adaptiveBitrateController.recordFailure(
                            error.message ?: "Live quality update failed",
                            System.currentTimeMillis()
                        )
                    }
                    observedBitrateUpdateFailureCount = liveVideoBitrateTracker.snapshot().failureCount
                    updateNativeRuntimeFromDirectStream(
                        lastError = error.message ?: "Live quality update failed",
                        message = LiveCasterSession.health.message
                    )
                    request?.reject(
                        "quality_update_failed",
                        error.message ?: "Native video bitrate update failed"
                    )
                } catch (telemetryError: Error) {
                    stopAfterFatalError(telemetryError, telemetryError.message ?: "Live quality telemetry failed")
                }
            } catch (error: Error) {
                stopAfterFatalError(error, error.message ?: "Live quality update failed")
            }
            return
        }
        val activeStream = stream ?: return

        val updateResult = executeTrackedNativeVideoBitrateUpdate(
            targetKbps = effectiveTargetKbps,
            tracker = liveVideoBitrateTracker,
            requestGeneration = requestGeneration,
            applyBitrate = { activeStream.setVideoBitrateOnFly(effectiveProfile.videoBitrate) },
            afterBitrateApplied = {
                activeStream.getGlInterface().setForceRender(true, profile.fps)
                lastNativeFps = profile.fps
                micProcessingEffect?.updateProfile(profile.micEffects, profile.broadcastMixer)
                activeStream.requestKeyframe()
            },
            onBitrateApplied = if (request == null) adaptiveBitrateController::recordApplied else { _ -> },
            onBitrateFailure = { _, error ->
                adaptiveBitrateController.recordFailure(
                    error.message ?: "Live quality update failed",
                    System.currentTimeMillis()
                )
            }
        )
        if (!updateResult.trackerAccepted) {
            request?.reject(
                "stale_quality_update",
                "Android live quality update was superseded before the encoder result was accepted"
            )
            return
        }
        if (updateResult.bitrateApplied) {
            if (request != null && qualityTarget != null) {
                val completed = request.completeIf(
                    commit = {
                        val committed = LiveCasterSession.commitLiveQualityUpdate(qualityTarget, effectiveTargetKbps)
                        if (committed) {
                            if (baselineChanged) {
                                adaptiveBitrateController.recordBaselineApplied(
                                    baselineKbps = requestedTargetKbps,
                                    appliedTargetKbps = effectiveTargetKbps
                                )
                            } else {
                                adaptiveBitrateController.recordApplied(effectiveTargetKbps)
                            }
                        }
                        committed
                    },
                    afterCommit = {
                        updateNativeRuntimeFromStream(
                            lastError = updateResult.ancillaryFailure?.message ?: "",
                            message = LiveCasterSession.health.message
                        )
                    }
                )
                if (!completed && !request.isSettled()) {
                    request.reject(
                        "stale_quality_update",
                        "Android live quality update became stale before session commit"
                    )
                }
            } else {
                val message = liveMessage("Live video bitrate updated to $effectiveTargetKbps kbps")
                LiveCasterSession.updateHealth(
                    fps = profile.fps,
                    message = message
                )
                updateNativeRuntimeFromStream(
                    lastError = updateResult.ancillaryFailure?.message ?: "",
                    message = message
                )
            }
        } else {
            val error = updateResult.bitrateFailure ?: IllegalStateException("Live bitrate update failed")
            observedBitrateUpdateFailureCount = liveVideoBitrateTracker.snapshot().failureCount
            updateNativeRuntimeFromStream(
                lastError = error.message ?: "Live quality update failed",
                message = LiveCasterSession.health.message
            )
            request?.reject(
                "quality_update_failed",
                error.message ?: "Native video bitrate update failed"
            )
        }
    }

    private fun isCurrentQualityRequest(
        request: AndroidMediaProjectionControlRequest,
        target: AndroidLiveQualityUpdateTarget
    ): Boolean = request.runIfPending {
        LiveCasterSession.isCurrentLiveQualityUpdate(target)
    }

    private fun settleDirectQualityUpdate(
        request: AndroidMediaProjectionControlRequest,
        target: AndroidLiveQualityUpdateTarget,
        requestedTargetKbps: Int,
        effectiveTargetKbps: Int,
        baselineChanged: Boolean,
        result: NativeVideoBitrateUpdateResult
    ) {
        if (request.isSettled()) return
        if (!result.trackerAccepted || !isCurrentQualityRequest(request, target)) {
            request.reject(
                "stale_quality_update",
                "Android live quality update was superseded before the encoder result was accepted"
            )
            return
        }
        if (!result.bitrateApplied) {
            val error = result.bitrateFailure ?: IllegalStateException("Native video bitrate update failed")
            adaptiveBitrateController.recordFailure(
                error.message ?: "Native video bitrate update failed",
                System.currentTimeMillis()
            )
            observedBitrateUpdateFailureCount = liveVideoBitrateTracker.snapshot().failureCount
            updateNativeRuntimeFromDirectStream(
                lastError = error.message ?: "Native video bitrate update failed",
                message = LiveCasterSession.health.message
            )
            request.reject(
                "quality_update_failed",
                error.message ?: "Native video bitrate update failed"
            )
            return
        }

        lastNativeFps = target.profile.fps
        val completed = request.completeIf(
            commit = {
                val committed = LiveCasterSession.commitLiveQualityUpdate(target, effectiveTargetKbps)
                if (committed) {
                    if (baselineChanged) {
                        adaptiveBitrateController.recordBaselineApplied(
                            baselineKbps = requestedTargetKbps,
                            appliedTargetKbps = effectiveTargetKbps
                        )
                    } else {
                        adaptiveBitrateController.recordApplied(effectiveTargetKbps)
                    }
                }
                committed
            },
            afterCommit = {
                updateNativeRuntimeFromDirectStream(
                    lastError = result.ancillaryFailure?.message ?: "",
                    message = LiveCasterSession.health.message
                )
            }
        )
        if (!completed && !request.isSettled()) {
            request.reject(
                "stale_quality_update",
                "Android live quality update became stale before session commit"
            )
        }
    }

    private fun rollbackRejectedLiveQualityUpdate(
        previousProfile: LiveCasterProfile,
        previousAppliedTargetKbps: Int,
        supersededRequestGeneration: Long
    ) {
        val rollbackTargetKbps = previousAppliedTargetKbps.coerceAtLeast(1)
        val rollbackGeneration = liveVideoBitrateTracker.supersedeWithRollback(
            targetKbps = rollbackTargetKbps,
            supersededGeneration = supersededRequestGeneration
        ) ?: return
        adaptiveBitrateController.recordRollbackRequested(rollbackTargetKbps)
        val rollbackProfile = previousProfile.copy(videoBitrate = rollbackTargetKbps * 1_000)

        directMediaCodecStream?.let { directStream ->
            try {
                directStream.updateProfile(
                    nextProfile = rollbackProfile,
                    requestGeneration = rollbackGeneration,
                    onComplete = { result ->
                        continuityHandler.post {
                            settleDirectQualityRollback(
                                rollbackProfile = rollbackProfile,
                                rollbackGeneration = rollbackGeneration,
                                result = result
                            )
                        }
                    }
                )
            } catch (error: Exception) {
                if (liveVideoBitrateTracker.recordFailure(rollbackTargetKbps, rollbackGeneration)) {
                    failLiveQualityRollback(error)
                }
            }
            return
        }

        val activeStream = genericStream ?: return
        val result = executeTrackedNativeVideoBitrateUpdate(
            targetKbps = rollbackTargetKbps,
            tracker = liveVideoBitrateTracker,
            requestGeneration = rollbackGeneration,
            applyBitrate = { activeStream.setVideoBitrateOnFly(rollbackProfile.videoBitrate) },
            afterBitrateApplied = {
                activeStream.getGlInterface().setForceRender(true, rollbackProfile.fps)
                lastNativeFps = rollbackProfile.fps
                micProcessingEffect?.updateProfile(rollbackProfile.micEffects, rollbackProfile.broadcastMixer)
                activeStream.requestKeyframe()
            },
            onBitrateApplied = adaptiveBitrateController::recordApplied,
            onBitrateFailure = { _, error ->
                adaptiveBitrateController.recordFailure(
                    error.message ?: "Live quality rollback failed",
                    System.currentTimeMillis()
                )
            }
        )
        if (!result.trackerAccepted) return
        if (!result.bitrateApplied) {
            failLiveQualityRollback(
                result.bitrateFailure ?: IllegalStateException("Native video bitrate rollback failed")
            )
            return
        }
        updateNativeRuntimeFromStream(
            lastError = result.ancillaryFailure?.message ?: "",
            message = liveMessage("Rejected quality update rolled back to $rollbackTargetKbps kbps")
        )
    }

    private fun settleDirectQualityRollback(
        rollbackProfile: LiveCasterProfile,
        rollbackGeneration: Long,
        result: NativeVideoBitrateUpdateResult
    ) {
        if (!result.trackerAccepted || !liveVideoBitrateTracker.isCurrentRequest(rollbackGeneration)) return
        if (!result.bitrateApplied) {
            failLiveQualityRollback(
                result.bitrateFailure ?: IllegalStateException("Native video bitrate rollback failed")
            )
            return
        }
        val rollbackTargetKbps = rollbackProfile.videoBitrate / 1_000
        adaptiveBitrateController.recordApplied(rollbackTargetKbps)
        lastNativeFps = rollbackProfile.fps
        updateNativeRuntimeFromDirectStream(
            lastError = result.ancillaryFailure?.message ?: "",
            message = liveMessage("Rejected quality update rolled back to $rollbackTargetKbps kbps")
        )
    }

    private fun failLiveQualityRollback(error: Throwable) {
        val message = "Native encoder could not roll back a rejected quality update: ${error.message ?: "unknown error"}"
        adaptiveBitrateController.recordFailure(message, System.currentTimeMillis())
        stopStreamAfterFailure(message)
    }

    private fun resetNativeRuntimeCounters() {
        playbackReconnectWaitStartedAtMs = null
        estimatedBytesWritten = 0L
        lastBitrateSampleAtMs = null
        lastKnownBitrate = 0L
        lastNativeFps = 0
        videoFrameIntervalTracker.reset()
        mediaContinuityTracker.reset()
        mediaStallRecoveryPolicy.reset()
        avSyncAccumulator.reset()
        publishGenerationTracker.reset()
    }

    private fun recordBitrateSample(bitrate: Long): Long {
        val normalizedBitrate = bitrate.coerceAtLeast(0L)
        val now = System.currentTimeMillis()
        val previousAt = lastBitrateSampleAtMs
        if (previousAt != null) {
            val elapsedMs = (now - previousAt).coerceAtLeast(0L)
            val effectiveBitrate = if (lastKnownBitrate > 0L) {
                (lastKnownBitrate + normalizedBitrate) / 2L
            } else {
                normalizedBitrate
            }
            estimatedBytesWritten += ((effectiveBitrate * elapsedMs) / 8_000L).coerceAtLeast(0L)
        }
        lastKnownBitrate = normalizedBitrate
        lastBitrateSampleAtMs = now
        return estimatedBytesWritten
    }

    private fun currentDroppedVideoFrames(): Int {
        directMediaCodecStream?.snapshot()?.let { directSnapshot ->
            return directSnapshot.droppedVideoFrames.coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
        }
        val dropped = genericStream?.getStreamClient()?.getDroppedVideoFrames()
            ?: LiveCasterSession.health.droppedFrames.toLong()
        return dropped.coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
    }

    private fun runAdaptiveBitrateHeartbeat() {
        val nowElapsedMs = SystemClock.elapsedRealtime()
        val trackerSnapshot = liveVideoBitrateTracker.snapshot()
        var controllerSnapshot = adaptiveBitrateController.snapshot(nowElapsedMs)
        if (
            controllerSnapshot.pendingTargetKbps > 0 &&
            trackerSnapshot.requestGeneration > 0 &&
            trackerSnapshot.appliedRequestGeneration == trackerSnapshot.requestGeneration &&
            trackerSnapshot.appliedTargetKbps == controllerSnapshot.pendingTargetKbps
        ) {
            val appliedTargetKbps = trackerSnapshot.appliedTargetKbps
            val direction = if (appliedTargetKbps < controllerSnapshot.baselineTargetKbps) "lowered" else "restored"
            adaptiveBitrateController.recordApplied(trackerSnapshot.appliedTargetKbps)
            controllerSnapshot = adaptiveBitrateController.snapshot(nowElapsedMs)
            LiveCasterSession.updateHealth(
                message = liveMessage("Native adaptive bitrate $direction and confirmed at $appliedTargetKbps kbps")
            )
        }
        if (
            trackerSnapshot.failureCount > observedBitrateUpdateFailureCount &&
            trackerSnapshot.failedRequestGeneration == trackerSnapshot.requestGeneration &&
            controllerSnapshot.controllerState != "failed"
        ) {
            adaptiveBitrateController.recordFailure(
                "Native encoder rejected the adaptive bitrate target",
                System.currentTimeMillis()
            )
        }
        observedBitrateUpdateFailureCount = trackerSnapshot.failureCount

        val directSnapshot = directMediaCodecStream?.snapshot()
        val stream = genericStream
        val client = stream?.getStreamClient()
        val deviceSnapshot = deviceResourceMonitor.snapshot()
        val publisherState = directSnapshot?.publisherState
            ?: LiveCasterSession.nativeRuntime?.publisher?.state
            ?: ""
        val transportActive = when {
            directSnapshot != null -> directSnapshot.publisherState == "published"
            stream != null -> stream.isStreaming
            else -> false
        }
        val publishGeneration = publishGenerationTracker.currentGeneration()
        val active = isNativeAdaptiveBitrateActive(
            sessionLive = LiveCasterSession.status == LiveCasterStatus.Live,
            publishGeneration = publishGeneration,
            publisherState = publisherState,
            transportActive = transportActive
        )
        val decision = adaptiveBitrateController.evaluate(
            NativeAdaptiveBitrateSample(
                nowElapsedMs = nowElapsedMs,
                nowWallMs = System.currentTimeMillis(),
                active = active,
                publishGeneration = publishGeneration,
                congested = directSnapshot?.congested
                    ?: try {
                        client?.hasCongestion(AndroidRtmpMediaQueuePolicy.CONGESTION_PERCENT) == true
                    } catch (_: Exception) {
                        false
                    },
                queuedItems = directSnapshot?.itemsInCache ?: client?.getItemsInCache() ?: 0,
                cacheSize = directSnapshot?.cacheSize ?: genericPublisherQueueCapacity,
                measuredBitrateKbps = (lastKnownBitrate / 1_000L).coerceAtMost(Int.MAX_VALUE.toLong()).toInt(),
                // Encoder output rate drops on low-motion scenes even when the network is healthy.
                useMeasuredBitrate = false,
                droppedVideoFrames = directSnapshot?.publisherDroppedVideoFrames
                    ?: client?.getDroppedVideoFrames()
                    ?: 0L,
                cumulativeReconnectCount = cumulativeReconnectCount,
                thermalState = deviceSnapshot.thermalState,
                memoryPressureState = deviceSnapshot.memoryPressureState
            )
        ) ?: return

        val baselineProfile = LiveCasterSession.profile ?: return
        val effectiveProfile = baselineProfile.copy(videoBitrate = decision.targetKbps * 1_000)
        val requestGeneration = liveVideoBitrateTracker.recordRequested(decision.targetKbps)
        val usesDirectMediaCodec = directMediaCodecStream != null
        val messagePrefix = if (usesDirectMediaCodec) {
            "Native adaptive bitrate ${decision.type} requested at ${decision.targetKbps} kbps"
        } else if (decision.type == "reduce") {
            "Native adaptive bitrate lowered to ${decision.targetKbps} kbps"
        } else {
            "Native adaptive bitrate restored to ${decision.targetKbps} kbps"
        }
        val message = liveMessage("$messagePrefix: ${decision.reason}")

        try {
            val directStream = directMediaCodecStream
            if (directStream != null) {
                directStream.updateProfile(effectiveProfile, requestGeneration)
            } else {
                val activeStream = genericStream ?: throw IllegalStateException("Native stream is unavailable")
                val updateResult = executeTrackedNativeVideoBitrateUpdate(
                    targetKbps = decision.targetKbps,
                    tracker = liveVideoBitrateTracker,
                    requestGeneration = requestGeneration,
                    applyBitrate = { activeStream.setVideoBitrateOnFly(effectiveProfile.videoBitrate) },
                    afterBitrateApplied = { activeStream.requestKeyframe() },
                    onBitrateApplied = adaptiveBitrateController::recordApplied,
                    onBitrateFailure = { _, error ->
                        adaptiveBitrateController.recordFailure(
                            error.message ?: "Native adaptive bitrate update failed",
                            System.currentTimeMillis()
                        )
                    }
                )
                if (!updateResult.trackerAccepted) {
                    return
                }
                updateResult.bitrateFailure?.let { bitrateError ->
                    observedBitrateUpdateFailureCount = liveVideoBitrateTracker.snapshot().failureCount
                    updateNativeRuntimeFromStream(
                        lastError = bitrateError.message ?: "Native adaptive bitrate update failed",
                        message = LiveCasterSession.health.message
                    )
                    return
                }
                updateResult.ancillaryFailure?.let { ancillaryError ->
                    updateNativeRuntimeFromStream(
                        lastError = ancillaryError.message ?: "Native keyframe request failed",
                        message = message
                    )
                }
            }
            LiveCasterSession.updateHealth(message = message)
        } catch (error: Exception) {
            try {
                val safeError = (error.message ?: "Native adaptive bitrate update failed").take(160)
                if (liveVideoBitrateTracker.recordFailure(decision.targetKbps, requestGeneration)) {
                    adaptiveBitrateController.recordFailure(safeError, System.currentTimeMillis())
                }
                observedBitrateUpdateFailureCount = liveVideoBitrateTracker.snapshot().failureCount
                updateNativeRuntimeFromActiveStream(lastError = safeError, message = LiveCasterSession.health.message)
            } catch (telemetryError: Error) {
                stopAfterFatalError(telemetryError, telemetryError.message ?: "Adaptive bitrate telemetry failed")
            }
        } catch (error: Error) {
            stopAfterFatalError(error, error.message ?: "Native adaptive bitrate update failed")
        }
    }

    private fun updateNativeRuntimeFromActiveStream(
        publisherState: String? = null,
        encodedBytes: Long? = null,
        bytesWritten: Long? = null,
        lastError: String? = null,
        message: String = LiveCasterSession.health.message
    ): NativeRuntimeContinuity = if (directMediaCodecStream != null) {
            updateNativeRuntimeFromDirectStream(
                publisherState = publisherState,
                encodedBytes = encodedBytes,
                bytesWritten = bytesWritten,
                lastError = lastError,
                message = message
            )
        } else {
            updateNativeRuntimeFromStream(
                publisherState = publisherState,
                encodedBytes = encodedBytes,
                bytesWritten = bytesWritten,
                lastError = lastError,
                message = message
            )
        }

    private fun currentPublishEvidence(
        sentVideoFrames: Long?,
        sentAudioFrames: Long?,
        publisherState: String
    ): NativePublishGenerationSnapshot {
        val evidence = publishGenerationTracker.snapshot(sentVideoFrames, sentAudioFrames)
        return if (LiveCasterSession.status == LiveCasterStatus.Live && publisherState == "published") {
            evidence
        } else {
            evidence.copy(currentPublishVideoFrames = 0L, currentPublishAudioFrames = 0L)
        }
    }

    private fun updateNativeRuntimeFromDirectStream(
        publisherState: String? = null,
        compositionResult: AndroidCompositionResult? = null,
        encodedBytes: Long? = null,
        bytesWritten: Long? = null,
        lastError: String? = null,
        message: String = LiveCasterSession.health.message
    ): NativeRuntimeContinuity {
        val (snapshot, currentResult) = directMediaCodecStream?.snapshotWithComposition() ?: (null to null)
        val observedPublisherState = publisherState
            ?: snapshot?.publisherState
            ?: LiveCasterSession.nativeRuntime?.publisher?.state
            ?: ""
        val resolvedPublisherState = resolveNativePublisherState(LiveCasterSession.status, observedPublisherState)
        val publishEvidence = currentPublishEvidence(
            snapshot?.sentVideoFrames,
            snapshot?.sentAudioFrames,
            resolvedPublisherState
        )
        val continuity = mediaContinuityTracker.record(
            videoFrames = publishEvidence.currentPublishVideoFrames,
            audioFrames = publishEvidence.currentPublishAudioFrames,
            active = LiveCasterSession.status == LiveCasterStatus.Live && resolvedPublisherState == "published",
            videoCounterEpoch = publishEvidence.videoCounterEpoch,
            audioCounterEpoch = publishEvidence.audioCounterEpoch
        )
        val videoFrameInterval = videoFrameIntervalTracker.record(snapshot?.sentVideoFrames)
        LiveCasterSession.updateNativeRuntime(
            publisherState = resolvedPublisherState,
            compositionResult = currentResult ?: compositionResult ?: nativeCompositionResult,
            runtimeCompositorBackend = snapshot?.runtimeCompositorBackend,
            runtimeCompositedFrameCount = snapshot?.runtimeCompositedFrameCount,
            runtimeDroppedFrameCount = snapshot?.runtimeDroppedFrameCount,
            runtimeCompositionFailureCount = snapshot?.runtimeCompositionFailureCount,
            transitionTelemetry = sceneTransitionState.snapshot(),
            videoFrames = snapshot?.videoFrames,
            encodedBytes = encodedBytes ?: snapshot?.encodedBytes,
            sentVideoFrames = snapshot?.sentVideoFrames,
            sentAudioFrames = snapshot?.sentAudioFrames,
            publishGeneration = publishEvidence.publishGeneration,
            currentPublishVideoFrames = publishEvidence.currentPublishVideoFrames,
            currentPublishAudioFrames = publishEvidence.currentPublishAudioFrames,
            videoEncoderBackend = snapshot?.videoEncoderBackend ?: AndroidMediaCodecRtmpPublisher.VIDEO_BACKEND,
            audioEncoderBackend = snapshot?.audioEncoderBackend ?: AndroidMediaCodecRtmpPublisher.AUDIO_BACKEND,
            encoderProbe = snapshot?.encoderProbe,
            droppedVideoFrames = snapshot?.droppedVideoFrames,
            droppedAudioFrames = snapshot?.droppedAudioFrames,
            bytesWritten = bytesWritten ?: snapshot?.encodedBytes,
            videoFrameIntervalSampleCount = videoFrameInterval.sampleCount,
            videoFrameIntervalAverageMs = videoFrameInterval.averageMs,
            videoFrameIntervalMaxMs = videoFrameInterval.maxMs,
            videoFrameIntervalJitterMs = videoFrameInterval.jitterMs,
            cacheSize = snapshot?.cacheSize,
            itemsInCache = snapshot?.itemsInCache,
            congested = snapshot?.congested,
            bitrateAdaptation = liveVideoBitrateTracker.snapshot().toNativeRuntimeBitrateAdaptation(
                adaptiveBitrateController.snapshot(SystemClock.elapsedRealtime())
            ),
            lastError = lastError ?: snapshot?.lastError,
            audioProcessing = snapshot?.audioProcessing,
            continuity = continuity,
            avSync = avSyncAccumulator.combine(snapshot?.avSync),
            device = deviceResourceMonitor.snapshot(),
            message = message
        )
        return continuity
    }

    private fun updateNativeRuntimeFromStream(
        publisherState: String? = null,
        compositionResult: AndroidCompositionResult? = null,
        encodedBytes: Long? = null,
        bytesWritten: Long? = null,
        lastError: String? = null,
        message: String = LiveCasterSession.health.message
    ): NativeRuntimeContinuity {
        val client = genericStream?.getStreamClient()
        val sentVideoFrames = client?.getSentVideoFrames()
        val sentAudioFrames = client?.getSentAudioFrames()
        val droppedVideoFrames = client?.getDroppedVideoFrames()
        val droppedAudioFrames = client?.getDroppedAudioFrames()
        val previousPublisherState = LiveCasterSession.nativeRuntime?.publisher?.state.orEmpty()
        val observedPublisherState = publisherState
            ?: previousPublisherState.takeIf { it.isNotBlank() }
            ?: if (genericStream?.isStreaming == true) "connecting" else ""
        val resolvedPublisherState = resolveNativePublisherState(LiveCasterSession.status, observedPublisherState)
        val publishEvidence = currentPublishEvidence(sentVideoFrames, sentAudioFrames, resolvedPublisherState)
        val continuity = mediaContinuityTracker.record(
            videoFrames = publishEvidence.currentPublishVideoFrames,
            audioFrames = publishEvidence.currentPublishAudioFrames,
            active = LiveCasterSession.status == LiveCasterStatus.Live && resolvedPublisherState == "published",
            videoCounterEpoch = publishEvidence.videoCounterEpoch,
            audioCounterEpoch = publishEvidence.audioCounterEpoch
        )
        val videoFrameInterval = videoFrameIntervalTracker.record(sentVideoFrames)
        val estimatedBytes = estimatedBytesWritten.takeIf { it > 0L }
        LiveCasterSession.updateNativeRuntime(
            publisherState = resolvedPublisherState,
            compositionResult = compositionResult,
            runtimeCompositorBackend = "rootencoder-gl",
            runtimeCompositedFrameCount = sentVideoFrames,
            runtimeDroppedFrameCount = droppedVideoFrames,
            runtimeCompositionFailureCount = 0L,
            transitionTelemetry = sceneTransitionState.snapshot(),
            videoFrames = sentVideoFrames,
            encodedBytes = encodedBytes ?: estimatedBytes,
            sentVideoFrames = sentVideoFrames,
            sentAudioFrames = sentAudioFrames,
            publishGeneration = publishEvidence.publishGeneration,
            currentPublishVideoFrames = publishEvidence.currentPublishVideoFrames,
            currentPublishAudioFrames = publishEvidence.currentPublishAudioFrames,
            videoEncoderBackend = "rootencoder",
            audioEncoderBackend = "rootencoder",
            droppedVideoFrames = droppedVideoFrames,
            droppedAudioFrames = droppedAudioFrames,
            bytesWritten = bytesWritten ?: estimatedBytes,
            videoFrameIntervalSampleCount = videoFrameInterval.sampleCount,
            videoFrameIntervalAverageMs = videoFrameInterval.averageMs,
            videoFrameIntervalMaxMs = videoFrameInterval.maxMs,
            videoFrameIntervalJitterMs = videoFrameInterval.jitterMs,
            cacheSize = genericPublisherQueueCapacity,
            itemsInCache = client?.getItemsInCache(),
            congested = client?.hasCongestion(AndroidRtmpMediaQueuePolicy.CONGESTION_PERCENT),
            bitrateAdaptation = liveVideoBitrateTracker.snapshot().toNativeRuntimeBitrateAdaptation(
                adaptiveBitrateController.snapshot(SystemClock.elapsedRealtime())
            ),
            lastError = lastError,
            audioProcessing = micProcessingEffect?.snapshot(),
            continuity = continuity,
            device = deviceResourceMonitor.snapshot(),
            message = message
        )
        return continuity
    }

    private fun handleMediaStallRecovery(continuity: NativeRuntimeContinuity) {
        val publisherState = LiveCasterSession.nativeRuntime?.publisher?.state.orEmpty()
        val decision = mediaStallRecoveryPolicy.evaluate(
            continuity = continuity,
            active = LiveCasterSession.status == LiveCasterStatus.Live && publisherState == "published"
        )
        when (decision.action) {
            MediaStallRecoveryAction.NONE -> Unit
            MediaStallRecoveryAction.RECONNECT -> scheduleReconnect(decision.message)
            MediaStallRecoveryAction.FAIL -> stopStreamAfterFailure(decision.message)
        }
    }

    private fun stopStreamAfterFailure(message: String) {
        beginNativeCleanup()
        var fatalStopError: Error? = null
        try {
            val preparationState = AndroidNativeOwnerReleaseState()
            try {
                preparationState.execute(
                    {
                        userRequestedStop = true
                        terminalFailure = true
                        reconnectHandler.removeCallbacksAndMessages(null)
                        reconnectGate.cancel()
                        publishGenerationTracker.invalidate()
                        stopContinuityHeartbeat()
                    },
                    { captureFinalContinuitySample() },
                    { LiveCasterSession.clearCaptureConsent() },
                    { LiveCasterSession.fail(message) }
                )
            } catch (error: Error) {
                fatalStopError = mergeFatalError(fatalStopError, error)
            }
        } finally {
            try {
                releaseStreamResources {
                    stopSelf()
                }
            } catch (error: Error) {
                fatalStopError = mergeFatalError(fatalStopError, error)
            }
        }
        fatalStopError?.let { throw it }
    }

    private fun stopAfterFatalError(error: Error, message: String): Nothing {
        try {
            stopStreamAfterFailure(message)
        } catch (cleanupError: Error) {
            if (cleanupError !== error) error.addSuppressed(cleanupError)
        }
        throw error
    }

    private fun mergeFatalError(current: Error?, next: Error): Error {
        if (current == null) return next
        if (current !== next) current.addSuppressed(next)
        return current
    }

    private fun handleDirectStreamFatalError(
        failedStream: AndroidMediaCodecDirectStream,
        message: String
    ) {
        continuityHandler.postAtFrontOfQueue {
            if (userRequestedStop || terminalFailure || directMediaCodecStream !== failedStream) {
                return@postAtFrontOfQueue
            }
            var fatalTelemetryError: Error? = null
            try {
                updateNativeRuntimeFromDirectStream(
                    publisherState = "failed",
                    lastError = message,
                    message = message
                )
            } catch (error: Error) {
                fatalTelemetryError = error
            } finally {
                try {
                    stopStreamAfterFailure(message)
                } catch (cleanupError: Error) {
                    fatalTelemetryError = mergeFatalError(fatalTelemetryError, cleanupError)
                }
            }
            fatalTelemetryError?.let { throw it }
        }
    }

    private fun releaseStreamResources(onReleased: (() -> Unit)? = null) {
        beginNativeCleanup()
        var fatalReleaseError: Error? = null
        try {
            if (onReleased != null) streamResourceReleaseCallbacks += onReleased
        } catch (error: Error) {
            fatalReleaseError = mergeFatalError(fatalReleaseError, error)
        }
        try {
            invalidatePublisherCallbackSession()
        } catch (error: Error) {
            fatalReleaseError = mergeFatalError(fatalReleaseError, error)
        }
        val directStream = directMediaCodecStream
        directMediaCodecStream = null
        directStream?.let {
            AndroidDirectStreamCleanupQuarantine.retain(directStream)
            val activeEncoderProbe = try {
                directStream.snapshot().encoderProbe
            } catch (error: Exception) {
                try {
                    LiveCasterSession.updateNativeRuntime(
                        lastError = "Direct stream cleanup snapshot failed: ${(error.message ?: error.javaClass.simpleName).take(100)}",
                        message = LiveCasterSession.health.message
                    )
                } catch (telemetryError: Error) {
                    fatalReleaseError = mergeFatalError(fatalReleaseError, telemetryError)
                }
                null
            } catch (error: Error) {
                fatalReleaseError = mergeFatalError(fatalReleaseError, error)
                null
            }
            directCleanupPending = true
            try {
                directStream.stop { cleanupResult ->
                    AndroidDirectStreamCleanupQuarantine.complete(
                        directStream,
                        cleanupResult.released
                    )
                    val posted = try {
                        continuityHandler.post {
                        var fatalCallbackError: Error? = null
                        try {
                            val finalSnapshot = directStream.snapshot()
                            LiveCasterSession.updateNativeRuntime(
                                encoderProbe = finalSnapshot.encoderProbe,
                                lastError = finalSnapshot.lastError.takeIf(String::isNotBlank),
                                message = LiveCasterSession.health.message
                            )
                        } catch (error: Exception) {
                            try {
                                LiveCasterSession.updateNativeRuntime(
                                    lastError = "Direct stream final snapshot failed: ${(error.message ?: error.javaClass.simpleName).take(100)}",
                                    message = LiveCasterSession.health.message
                                )
                            } catch (telemetryError: Error) {
                                fatalCallbackError = mergeFatalError(fatalCallbackError, telemetryError)
                            }
                        } catch (error: Error) {
                            fatalCallbackError = mergeFatalError(fatalCallbackError, error)
                        }
                        try {
                            if (!cleanupResult.released) {
                                blockNativeRestartForCleanup(
                                    "Native stream cleanup was not confirmed (${cleanupResult.disposition.name.lowercase()}): " +
                                        "${cleanupResult.message}. Restart MobileLiveCaster before streaming again."
                                )
                            }
                        } catch (error: Error) {
                            fatalCallbackError = mergeFatalError(fatalCallbackError, error)
                        } finally {
                            directCleanupPending = false
                            if (directMediaCodecStream == null) {
                                try {
                                    finishSharedStreamResourceRelease()
                                } catch (error: Error) {
                                    fatalCallbackError = mergeFatalError(fatalCallbackError, error)
                                }
                            }
                        }
                            fatalCallbackError?.let { throw it }
                        }
                    } catch (error: Error) {
                        try {
                            finalizeRejectedDirectCleanupHandoff(
                                "Native cleanup completion could not reach the service thread. Restart MobileLiveCaster before streaming again."
                            )
                        } catch (cleanupError: Error) {
                            if (cleanupError !== error) error.addSuppressed(cleanupError)
                        }
                        throw error
                    }
                    if (!posted) {
                        finalizeRejectedDirectCleanupHandoff(
                            "Native cleanup completion could not reach the service thread. Restart MobileLiveCaster before streaming again."
                        )
                    }
                }
            } catch (error: Error) {
                fatalReleaseError = mergeFatalError(fatalReleaseError, error)
                try {
                    finalizeRejectedDirectCleanupHandoff(
                        "Native stream cleanup could not be started. Restart MobileLiveCaster before streaming again."
                    )
                } catch (cleanupError: Error) {
                    fatalReleaseError = mergeFatalError(fatalReleaseError, cleanupError)
                }
            }
            try {
                LiveCasterSession.updateNativeRuntime(
                    encoderProbe = activeEncoderProbe,
                    lastActiveEncoderProbe = activeEncoderProbe?.takeIf { it.status == "pass" },
                    message = LiveCasterSession.health.message
                )
            } catch (error: Error) {
                fatalReleaseError = mergeFatalError(fatalReleaseError, error)
            }
        }
        val sharedOwnerReleaseState = AndroidNativeOwnerReleaseState()
        try {
            sharedOwnerReleaseState.execute(
                { genericStream?.stopStream() },
                { genericStream?.release() },
                { micProcessingEffect?.release() }
            )
        } catch (error: Error) {
            fatalReleaseError = mergeFatalError(fatalReleaseError, error)
            AndroidNativeOwnerRestartGuard.block(
                "Native shared stream cleanup failed fatally: ${(error.message ?: error.javaClass.simpleName).take(120)}. " +
                    "Restart MobileLiveCaster before streaming again."
            )
        } finally {
            genericStream = null
            genericPublisherQueueCapacity = 0
            micProcessingEffect = null
        }
        sharedOwnerReleaseState.failure()?.let { error ->
            AndroidNativeOwnerRestartGuard.block(
                "Native shared stream cleanup was not confirmed: ${(error.message ?: error.javaClass.simpleName).take(120)}. " +
                    "Restart MobileLiveCaster before streaming again."
            )
        }
        if (directStream == null && !directCleanupPending) {
            try {
                finishSharedStreamResourceRelease()
            } catch (error: Error) {
                fatalReleaseError = mergeFatalError(fatalReleaseError, error)
            }
        } else if (!directCleanupPending) {
            try {
                finishSharedStreamResourceRelease()
            } catch (error: Error) {
                fatalReleaseError = mergeFatalError(fatalReleaseError, error)
            }
        }
        fatalReleaseError?.let { throw it }
    }

    private fun finalizeRejectedDirectCleanupHandoff(message: String) {
        AndroidNativeOwnerRestartGuard.block(message)
        directCleanupPending = false
        if (directMediaCodecStream == null) finishSharedStreamResourceRelease()
    }

    private fun finishSharedStreamResourceRelease() {
        var fatalReleaseError: Error? = null
        var fatalCallbackError: Error? = null
        try {
            if (!sharedStreamResourcesReleased) {
                val releaseState = AndroidNativeOwnerReleaseState()
                var projectionRelease = AndroidMediaProjectionReleaseResult(released = true, failure = null)
                try {
                    releaseState.execute(
                        { AndroidSceneCompositor.release() },
                        { projectionRelease = releaseMediaProjection() },
                        { stopForeground(STOP_FOREGROUND_REMOVE) }
                    )
                } catch (error: Error) {
                    fatalReleaseError = error
                } finally {
                    sharedStreamResourcesReleased = true
                }
                val releaseFailure = releaseState.failure() ?: projectionRelease.failure
                if (releaseFailure != null || !projectionRelease.released) {
                    blockNativeRestartForCleanup(
                        "Native shared resource cleanup was not confirmed: " +
                            "${(releaseFailure?.message ?: releaseFailure?.javaClass?.simpleName ?: "MediaProjection stop failed").take(120)}. " +
                            "Restart MobileLiveCaster before streaming again."
                    )
                }
            }
            val callbacks = streamResourceReleaseCallbacks.toList()
            streamResourceReleaseCallbacks.clear()
            callbacks.forEach { callback ->
                try {
                    callback()
                } catch (error: Error) {
                    if (fatalCallbackError == null) fatalCallbackError = error
                } catch (error: Exception) {
                    LiveCasterSession.updateNativeRuntime(
                        lastError = "Stream release callback failed: ${(error.message ?: error.javaClass.simpleName).take(100)}",
                        message = LiveCasterSession.health.message
                    )
                }
            }
        } finally {
            completeNativeCleanup()
        }
        (fatalReleaseError ?: fatalCallbackError)?.let { throw it }
    }

    @Synchronized
    private fun beginNativeCleanup() {
        if (nativeCleanupToken == null) {
            nativeCleanupToken = AndroidNativeCleanupPendingGate.begin()
        }
    }

    @Synchronized
    private fun completeNativeCleanup() {
        val token = nativeCleanupToken ?: return
        AndroidNativeCleanupPendingGate.complete(token)
        nativeCleanupToken = null
    }

    private fun attachMediaProjection(projection: MediaProjection) {
        val previousRelease = releaseMediaProjection()
        if (!previousRelease.released || previousRelease.failure != null) {
            blockNativeRestartForCleanup(
                "Previous MediaProjection release was not confirmed. Restart MobileLiveCaster before streaming again."
            )
        }
        check(previousRelease.released && previousRelease.failure == null) {
            "Previous MediaProjection release was not confirmed"
        }
        val token = mediaProjectionSessionGuard.attach()
        val callback = object : MediaProjection.Callback() {
            override fun onCapturedContentResize(width: Int, height: Int) {
                directMediaCodecStream?.requestCaptureResize(width, height)
            }

            override fun onStop() {
                if (mediaProjectionSessionGuard.recordStopped(token) != MediaProjectionStopDisposition.UNEXPECTED) {
                    return
                }
                handleUnexpectedMediaProjectionStop()
            }
        }
        projection.registerCallback(callback, continuityHandler)
        mediaProjection = projection
        mediaProjectionCallback = callback
        mediaProjectionSessionToken = token
    }

    private fun releaseMediaProjection(): AndroidMediaProjectionReleaseResult {
        val projection = mediaProjection
        val callback = mediaProjectionCallback
        val token = mediaProjectionSessionToken
        val releaseState = AndroidNativeOwnerReleaseState()
        var projectionStopConfirmed = projection == null
        if (projection != null && token != null) {
            mediaProjectionSessionGuard.expectStop(token)
        }
        try {
            releaseState.execute(
                {
                    if (projection != null && callback != null) {
                        projection.unregisterCallback(callback)
                    }
                },
                {
                    projection?.stop()
                    projectionStopConfirmed = true
                },
                {
                    if (token != null) mediaProjectionSessionGuard.detach(token)
                }
            )
        } finally {
            mediaProjection = null
            mediaProjectionCallback = null
            mediaProjectionSessionToken = null
        }
        return AndroidMediaProjectionReleaseResult(
            released = projectionStopConfirmed,
            failure = releaseState.failure()
        )
    }

    private fun blockNativeRestartForCleanup(message: String): String {
        val reason = AndroidNativeOwnerRestartGuard.block(message)
        LiveCasterSession.updateNativeRuntime(
            lastError = reason,
            message = LiveCasterSession.health.message
        )
        return reason
    }

    private fun handleUnexpectedMediaProjectionStop() {
        if (userRequestedStop || terminalFailure) {
            return
        }
        stopStreamAfterFailure("Screen sharing ended or the device was locked. Start again and approve screen sharing")
    }

    private fun startContinuityHeartbeat() {
        continuityHandler.removeCallbacks(continuityHeartbeat)
        continuityHandler.postDelayed(continuityHeartbeat, CONTINUITY_HEARTBEAT_INTERVAL_MS)
    }

    private fun stopContinuityHeartbeat() {
        continuityHandler.removeCallbacks(continuityHeartbeat)
        cancelInitialPublishTimeout()
    }

    private fun armInitialPublishTimeout() {
        cancelInitialPublishTimeout()
        val token = checkNotNull(mediaProjectionSessionToken)
        val timeout = Runnable {
            if (mediaProjectionSessionToken == token && !userRequestedStop && !terminalFailure) {
                initialPublishTimeout = null
                stopStreamAfterFailure(
                    "RTMP did not confirm the initial connection within ${INITIAL_PUBLISH_TIMEOUT_MS / 1_000}s."
                )
            }
        }
        check(continuityHandler.postDelayed(timeout, INITIAL_PUBLISH_TIMEOUT_MS)) {
            "Initial RTMP connection timeout scheduler is unavailable"
        }
        initialPublishTimeout = timeout
    }

    private fun cancelInitialPublishTimeout() {
        initialPublishTimeout?.let { continuityHandler.removeCallbacks(it) }
        initialPublishTimeout = null
    }

    private fun captureFinalContinuitySample() {
        if (genericStream != null || directMediaCodecStream != null) {
            updateNativeRuntimeFromActiveStream(message = LiveCasterSession.health.message)
        }
    }

    private fun scheduleReconnect(reason: String) {
        if (userRequestedStop || terminalFailure) {
            return
        }
        publishGenerationTracker.invalidate()

        if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
            reconnectGate.cancel()
            stopStreamAfterFailure("Connection lost after ${MAX_RECONNECT_ATTEMPTS} reconnect attempts: $reason")
            return
        }

        if (lastKnownNetworkStatus == "unavailable") {
            waitForNetwork(reason)
            return
        }

        if (!reconnectGate.trySchedule()) {
            return
        }

        val nextAttempt = reconnectAttempts + 1
        val retryDelayMs = min(
            MAX_RECONNECT_DELAY_MS,
            INITIAL_RECONNECT_DELAY_MS * (1L shl (nextAttempt - 1))
        )
        val delayMs = playbackReconnectWaitStartedAtMs?.let { waitingSinceMs ->
            val remainingMs = PLAYBACK_RECONNECT_WAIT_TIMEOUT_MS -
                (SystemClock.elapsedRealtime() - waitingSinceMs)
            min(retryDelayMs, remainingMs.coerceAtLeast(0L))
        } ?: retryDelayMs
        LiveCasterSession.markReconnecting(
            nextAttempt,
            "Reconnecting in ${delayMs / 1000}s (${nextAttempt}/${MAX_RECONNECT_ATTEMPTS}): ${reason.take(96)}"
        )
        updateNativeRuntimeFromActiveStream(
            publisherState = "reconnecting",
            lastError = reason.take(160),
            message = LiveCasterSession.health.message
        )
        reconnectHandler.removeCallbacksAndMessages(null)
        val posted = reconnectHandler.postDelayed(
            { reconnectStream(reason, scheduled = true) },
            delayMs
        )
        if (!posted) {
            reconnectGate.cancel()
            stopStreamAfterFailure("Publisher reconnect scheduler is unavailable")
        }
    }

    private fun handleNetworkStatusChanged(status: String) {
        if (
            status != lastKnownNetworkStatus ||
            userRequestedStop ||
            terminalFailure ||
            !hasActivePublisher()
        ) {
            return
        }

        if (status == "unavailable") {
            val phase = reconnectGate.snapshot().phase
            if (
                phase == AndroidPublisherReconnectPhase.SCHEDULED ||
                phase == AndroidPublisherReconnectPhase.IN_FLIGHT ||
                phase == AndroidPublisherReconnectPhase.WAITING_FOR_NETWORK ||
                LiveCasterSession.status == LiveCasterStatus.Reconnecting
            ) {
                waitForNetwork("Network connection is unavailable")
            }
            return
        }

        val phase = reconnectGate.snapshot().phase
        if (
            phase != AndroidPublisherReconnectPhase.WAITING_FOR_NETWORK &&
            phase != AndroidPublisherReconnectPhase.IN_FLIGHT
        ) {
            return
        }

        reconnectHandler.removeCallbacksAndMessages(null)
        if (status == "available") {
            val posted = reconnectHandler.postDelayed(
                {
                    if (lastKnownNetworkStatus == "available") {
                        resumeAfterNetworkRecovery()
                    }
                },
                NETWORK_RECOVERY_STABLE_MS
            )
            if (!posted) {
                reconnectGate.cancel()
                stopStreamAfterFailure("Network recovery scheduler is unavailable")
            }
        } else {
            resumeAfterNetworkRecovery()
        }
    }

    private fun waitForNetwork(reason: String) {
        if (userRequestedStop || terminalFailure) {
            return
        }
        val phase = reconnectGate.snapshot().phase
        reconnectHandler.removeCallbacksAndMessages(null)
        if (phase != AndroidPublisherReconnectPhase.IN_FLIGHT) {
            reconnectGate.waitForNetwork()
        }
        val waitingAttempt = (reconnectAttempts + 1).coerceAtMost(MAX_RECONNECT_ATTEMPTS)
        LiveCasterSession.markReconnecting(
            waitingAttempt,
            "Waiting for network (${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS} attempts used)"
        )
        updateNativeRuntimeFromActiveStream(
            publisherState = "reconnecting",
            lastError = reason.take(160),
            message = LiveCasterSession.health.message
        )
    }

    private fun resumeAfterNetworkRecovery() {
        if (
            userRequestedStop ||
            terminalFailure ||
            lastKnownNetworkStatus == "unavailable"
        ) {
            return
        }
        val snapshot = reconnectGate.snapshot()
        when (snapshot.phase) {
            AndroidPublisherReconnectPhase.WAITING_FOR_NETWORK -> {
                if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
                    reconnectGate.cancel()
                    stopStreamAfterFailure(
                        "Connection lost after ${MAX_RECONNECT_ATTEMPTS} reconnect attempts"
                    )
                    return
                }
                if (reconnectGate.tryScheduleAfterNetworkRecovery()) {
                    reconnectStream("Network connection restored", scheduled = true)
                }
            }
            AndroidPublisherReconnectPhase.IN_FLIGHT -> {
                val generation = snapshot.activeAttemptGeneration ?: return
                if (armReconnectAttemptTimeout(AndroidPublisherReconnectAttemptToken(generation))) {
                    LiveCasterSession.updateHealth(
                        message = "Network restored; reconnecting (${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS})"
                    )
                    updateNativeRuntimeFromActiveStream(
                        publisherState = "reconnecting",
                        message = LiveCasterSession.health.message
                    )
                }
            }
            AndroidPublisherReconnectPhase.IDLE,
            AndroidPublisherReconnectPhase.SCHEDULED -> Unit
        }
    }

    private fun startForegroundCompat() {
        val notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "MobileLiveCaster streaming",
                NotificationManager.IMPORTANCE_LOW
            )
            notificationManager.createNotificationChannel(channel)
        }
        val notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("MobileLiveCaster")
            .setContentText("Screen streaming is active")
            .setOngoing(true)
            .setSilent(true)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun beginPublisherCallbackSession(): ConnectChecker {
        invalidatePublisherCallbackSession()
        val token = publisherCallbackSessionGuard.attach()
        publisherCallbackSessionToken = token
        return GenerationScopedConnectChecker(
            publisherCallbackSessionGuard,
            token,
            publisherCallbackDelegate,
            callbackDispatcher = { callback -> dispatchPublisherCallback(callback) }
        )
    }

    private fun invalidatePublisherCallbackSession() {
        publisherCallbackSessionGuard.invalidate(publisherCallbackSessionToken)
        publisherCallbackSessionToken = null
    }

    private fun dispatchPublisherCallback(callback: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            callback()
        } else {
            continuityHandler.post { callback() }
        }
    }

    private fun dispatchPublisherCallback(
        token: PublisherCallbackSessionToken,
        callback: () -> Unit
    ) {
        dispatchPublisherCallback {
            publisherCallbackSessionGuard.dispatch(token, callback)
        }
    }

    private fun handleConnectionStarted() {
        publishGenerationTracker.invalidate()
        val reconnecting = LiveCasterSession.status == LiveCasterStatus.Reconnecting
        val message = if (reconnecting) LiveCasterSession.health.message else liveMessage("Connecting")
        LiveCasterSession.updateHealth(message = message)
        updateNativeRuntimeFromActiveStream(
            publisherState = if (reconnecting) "reconnecting" else "connecting",
            message = LiveCasterSession.health.message
        )
    }

    private fun handleConnectionSuccess() {
        if (userRequestedStop || terminalFailure) return
        if (lastKnownNetworkStatus == "unavailable") {
            publishGenerationTracker.invalidate()
            reconnectGate.finishInFlight()
            waitForNetwork("Connection was acknowledged after the network became unavailable")
            return
        }
        if (publishGenerationTracker.hasActiveGeneration()) return
        val directStream = directMediaCodecStream
        if (directStream != null && !directStream.confirmPublisherConnectionAdmission()) {
            return
        }
        cancelInitialPublishTimeout()
        reconnectHandler.removeCallbacksAndMessages(null)
        reconnectAttempts = 0
        reconnectGate.cancel()
        genericStream?.getStreamClient()?.setReTries(MAX_RECONNECT_ATTEMPTS)
        val (sentVideoFrames, sentAudioFrames) = currentSentFrameTotals()
        publishGenerationTracker.startGeneration(sentVideoFrames, sentAudioFrames)
        directMediaCodecStream?.requestKeyFrame()
        LiveCasterSession.markLive(liveMessage("Live"))
        updateNativeRuntimeFromActiveStream(publisherState = "published", lastError = "", message = LiveCasterSession.health.message)
    }

    private fun handleConnectionFailed(reason: String) {
        val reconnectPhase = reconnectGate.snapshot().phase
        if (reconnectPhase == AndroidPublisherReconnectPhase.SCHEDULED) {
            return
        }
        if (reconnectPhase == AndroidPublisherReconnectPhase.WAITING_FOR_NETWORK) {
            // Keep the recovery callback that owns this network-wait transition.
            return
        }
        reconnectHandler.removeCallbacksAndMessages(null)
        if (reconnectPhase == AndroidPublisherReconnectPhase.IN_FLIGHT) {
            reconnectGate.finishInFlight()
        }
        scheduleReconnect(reason)
    }

    private fun handleNewBitrate(bitrate: Long) {
        val bytesWritten = recordBitrateSample(bitrate)
        val droppedVideoFrames = currentDroppedVideoFrames()
        val live = LiveCasterSession.status == LiveCasterStatus.Live
        LiveCasterSession.updateHealth(
            bitrateKbps = (bitrate / 1000).toInt(),
            droppedFrames = droppedVideoFrames,
            fps = if (lastNativeFps > 0) lastNativeFps else LiveCasterSession.health.fps,
            message = if (live) "Live" else LiveCasterSession.health.message
        )
        updateNativeRuntimeFromActiveStream(
            publisherState = if (live) "published" else LiveCasterSession.nativeRuntime?.publisher?.state,
            encodedBytes = bytesWritten,
            bytesWritten = bytesWritten,
            message = LiveCasterSession.health.message
        )
    }

    private fun handleDisconnect() {
        publishGenerationTracker.invalidate()
        if (terminalFailure || userRequestedStop) {
            // Transport disconnect alone does not confirm capture and encoder teardown.
            return
        }
        if (LiveCasterSession.status == LiveCasterStatus.Reconnecting) {
            LiveCasterSession.updateHealth(message = "Reconnecting")
            updateNativeRuntimeFromActiveStream(publisherState = "reconnecting", message = LiveCasterSession.health.message)
            return
        }
        scheduleReconnect("Connection disconnected")
    }

    private fun handleAuthError() {
        reconnectHandler.removeCallbacksAndMessages(null)
        reconnectGate.cancel()
        updateNativeRuntimeFromActiveStream(publisherState = "failed", lastError = "RTMP authentication failed")
        stopStreamAfterFailure("RTMP authentication failed")
    }

    private fun handleAuthSuccess() {
        val reconnecting = LiveCasterSession.status == LiveCasterStatus.Reconnecting
        if (!reconnecting) {
            LiveCasterSession.updateHealth(message = liveMessage("Authenticated"))
        }
        updateNativeRuntimeFromActiveStream(
            publisherState = when {
                reconnecting -> "reconnecting"
                LiveCasterSession.status == LiveCasterStatus.Live -> "published"
                else -> "authenticated"
            },
            message = LiveCasterSession.health.message
        )
    }

    private fun currentSentFrameTotals(): Pair<Long?, Long?> {
        directMediaCodecStream?.snapshot()?.let { snapshot ->
            return snapshot.sentVideoFrames to snapshot.sentAudioFrames
        }
        val client = genericStream?.getStreamClient()
        return client?.getSentVideoFrames() to client?.getSentAudioFrames()
    }

    private fun liveMessage(prefix: String): String {
        val compositionSummary = nativeCompositionResult?.summary
        return if (compositionSummary.isNullOrBlank()) prefix else "$prefix; $compositionSummary"
    }
}

internal fun resolveNativePublisherState(sessionStatus: LiveCasterStatus, observedState: String): String = when {
    observedState == "failed" -> "failed"
    sessionStatus == LiveCasterStatus.Reconnecting -> "reconnecting"
    sessionStatus == LiveCasterStatus.Preparing && observedState == "published" -> "connecting"
    else -> observedState
}

internal data class NativePublishGenerationSnapshot(
    val publishGeneration: Int = 0,
    val videoCounterEpoch: Int = 0,
    val audioCounterEpoch: Int = 0,
    val currentPublishVideoFrames: Long = 0,
    val currentPublishAudioFrames: Long = 0
)

internal class NativePublishGenerationTracker {
    private var publishGeneration = 0
    private var videoCounterEpoch = 0
    private var audioCounterEpoch = 0
    private var active = false
    private var videoBaseline: Long? = null
    private var audioBaseline: Long? = null
    private var lastSentVideoFrames: Long? = null
    private var lastSentAudioFrames: Long? = null

    @Synchronized
    fun reset(): NativePublishGenerationSnapshot {
        publishGeneration = 0
        videoCounterEpoch = 0
        audioCounterEpoch = 0
        active = false
        videoBaseline = null
        audioBaseline = null
        lastSentVideoFrames = null
        lastSentAudioFrames = null
        return NativePublishGenerationSnapshot()
    }

    @Synchronized
    fun invalidate(): NativePublishGenerationSnapshot {
        active = false
        videoBaseline = null
        audioBaseline = null
        lastSentVideoFrames = null
        lastSentAudioFrames = null
        return NativePublishGenerationSnapshot(
            publishGeneration = publishGeneration,
            videoCounterEpoch = videoCounterEpoch,
            audioCounterEpoch = audioCounterEpoch
        )
    }

    @Synchronized
    fun startGeneration(
        sentVideoFrames: Long?,
        sentAudioFrames: Long?
    ): NativePublishGenerationSnapshot {
        if (active) {
            return snapshotLocked(sentVideoFrames, sentAudioFrames)
        }
        publishGeneration = if (publishGeneration == Int.MAX_VALUE) 1 else publishGeneration + 1
        active = true
        videoBaseline = sentVideoFrames?.coerceAtLeast(0L)
        audioBaseline = sentAudioFrames?.coerceAtLeast(0L)
        lastSentVideoFrames = videoBaseline
        lastSentAudioFrames = audioBaseline
        return snapshotLocked(sentVideoFrames, sentAudioFrames)
    }

    @Synchronized
    fun snapshot(sentVideoFrames: Long?, sentAudioFrames: Long?): NativePublishGenerationSnapshot =
        snapshotLocked(sentVideoFrames, sentAudioFrames)

    @Synchronized
    fun currentGeneration(): Int = publishGeneration

    @Synchronized
    fun hasActiveGeneration(): Boolean = active

    private fun snapshotLocked(
        sentVideoFrames: Long?,
        sentAudioFrames: Long?
    ): NativePublishGenerationSnapshot {
        if (!active) {
            return NativePublishGenerationSnapshot(
                publishGeneration = publishGeneration,
                videoCounterEpoch = videoCounterEpoch,
                audioCounterEpoch = audioCounterEpoch
            )
        }
        val currentPublishVideoFrames = videoDelta(sentVideoFrames)
        val currentPublishAudioFrames = audioDelta(sentAudioFrames)
        return NativePublishGenerationSnapshot(
            publishGeneration = publishGeneration,
            videoCounterEpoch = videoCounterEpoch,
            audioCounterEpoch = audioCounterEpoch,
            currentPublishVideoFrames = currentPublishVideoFrames,
            currentPublishAudioFrames = currentPublishAudioFrames
        )
    }

    private fun videoDelta(sentVideoFrames: Long?): Long {
        val total = sentVideoFrames?.coerceAtLeast(0L) ?: return 0L
        val baseline = videoBaseline
        if (baseline == null) {
            videoBaseline = total
            lastSentVideoFrames = total
            return 0L
        }
        if (lastSentVideoFrames?.let { total < it } == true) {
            videoCounterEpoch = nextCounterEpoch(videoCounterEpoch)
            videoBaseline = total
            lastSentVideoFrames = total
            return 0L
        }
        lastSentVideoFrames = total
        return total - baseline
    }

    private fun audioDelta(sentAudioFrames: Long?): Long {
        val total = sentAudioFrames?.coerceAtLeast(0L) ?: return 0L
        val baseline = audioBaseline
        if (baseline == null) {
            audioBaseline = total
            lastSentAudioFrames = total
            return 0L
        }
        if (lastSentAudioFrames?.let { total < it } == true) {
            audioCounterEpoch = nextCounterEpoch(audioCounterEpoch)
            audioBaseline = total
            lastSentAudioFrames = total
            return 0L
        }
        lastSentAudioFrames = total
        return total - baseline
    }

    private fun nextCounterEpoch(current: Int): Int = if (current == Int.MAX_VALUE) 1 else current + 1
}

private fun LiveVideoBitrateSnapshot.toNativeRuntimeBitrateAdaptation(
    controller: NativeAdaptiveBitrateSnapshot
): NativeRuntimeBitrateAdaptation =
    NativeRuntimeBitrateAdaptation(
        status = status,
        initialTargetKbps = initialTargetKbps,
        requestedTargetKbps = requestedTargetKbps,
        appliedTargetKbps = appliedTargetKbps,
        minimumAppliedKbps = minimumAppliedKbps,
        updateCount = updateCount,
        failureCount = failureCount,
        lastUpdatedAt = lastUpdatedAt,
        controlOwner = controller.controlOwner,
        controllerState = controller.controllerState,
        baselineTargetKbps = controller.baselineTargetKbps,
        effectiveTargetKbps = controller.effectiveTargetKbps,
        floorTargetKbps = controller.floorTargetKbps,
        pendingTargetKbps = controller.pendingTargetKbps,
        automaticReductionCount = controller.automaticReductionCount,
        automaticRestorationCount = controller.automaticRestorationCount,
        pressureSampleCount = controller.pressureSampleCount,
        healthySampleCount = controller.healthySampleCount,
        cooldownRemainingMs = controller.cooldownRemainingMs,
        recoveryEligibleInMs = controller.recoveryEligibleInMs,
        publishGeneration = controller.publishGeneration,
        cumulativeReconnectCount = controller.cumulativeReconnectCount,
        lastDecisionAt = controller.lastDecisionAt,
        lastDecisionReason = controller.lastDecisionReason
    )

private data class VideoFrameIntervalSnapshot(
    val sampleCount: Long = 0,
    val averageMs: Double = 0.0,
    val maxMs: Double = 0.0,
    val jitterMs: Double = 0.0
)

private class VideoFrameIntervalTracker {
    private var lastSentVideoFrames: Long? = null
    private var lastSampleAtMs: Long? = null
    private var sampleCount = 0L
    private var totalIntervalMs = 0.0
    private var minIntervalMs = Double.POSITIVE_INFINITY
    private var maxIntervalMs = 0.0

    fun reset() {
        lastSentVideoFrames = null
        lastSampleAtMs = null
        sampleCount = 0L
        totalIntervalMs = 0.0
        minIntervalMs = Double.POSITIVE_INFINITY
        maxIntervalMs = 0.0
    }

    fun record(sentVideoFrames: Long?): VideoFrameIntervalSnapshot {
        val totalFrames = sentVideoFrames ?: return snapshot()
        val nowMs = SystemClock.elapsedRealtime()
        val previousFrames = lastSentVideoFrames
        val previousAtMs = lastSampleAtMs
        if (previousFrames != null && previousAtMs != null && totalFrames > previousFrames) {
            val frameDelta = totalFrames - previousFrames
            val elapsedMs = (nowMs - previousAtMs).coerceAtLeast(1L)
            val intervalMs = elapsedMs.toDouble() / frameDelta.toDouble()
            sampleCount += frameDelta
            totalIntervalMs += intervalMs * frameDelta.toDouble()
            minIntervalMs = minOf(minIntervalMs, intervalMs)
            maxIntervalMs = maxOf(maxIntervalMs, intervalMs)
        }
        lastSentVideoFrames = totalFrames
        lastSampleAtMs = nowMs
        return snapshot()
    }

    private fun snapshot(): VideoFrameIntervalSnapshot {
        if (sampleCount <= 0L) {
            return VideoFrameIntervalSnapshot()
        }
        val averageMs = totalIntervalMs / sampleCount.toDouble()
        val safeMinMs = if (minIntervalMs.isFinite()) minIntervalMs else 0.0
        return VideoFrameIntervalSnapshot(
            sampleCount = sampleCount,
            averageMs = averageMs,
            maxMs = maxIntervalMs,
            jitterMs = (maxIntervalMs - safeMinMs).coerceAtLeast(0.0)
        )
    }
}

internal class MediaContinuityTracker(
    private val stallThresholdMs: Long = 5_000L,
    private val elapsedRealtimeMs: () -> Long = SystemClock::elapsedRealtime,
    private val wallClockMs: () -> Long = System::currentTimeMillis
) {
    private var initialized = false
    private var wasActive = false
    private var lastVideoFrames: Long? = null
    private var lastAudioFrames: Long? = null
    private var lastVideoCounterEpoch: Int? = null
    private var lastAudioCounterEpoch: Int? = null
    private var videoStarted = false
    private var audioStarted = false
    private var lastVideoAdvancedElapsedMs = 0L
    private var lastAudioAdvancedElapsedMs = 0L
    private var videoLastAdvancedAt = 0L
    private var audioLastAdvancedAt = 0L
    private var videoStalled = false
    private var audioStalled = false
    private var videoStallCount = 0L
    private var audioStallCount = 0L
    private var maxVideoStallDurationMs = 0L
    private var maxAudioStallDurationMs = 0L

    @Synchronized
    fun reset() {
        val nowElapsedMs = elapsedRealtimeMs()
        val nowWallMs = wallClockMs()
        initialized = true
        wasActive = false
        lastVideoFrames = null
        lastAudioFrames = null
        lastVideoCounterEpoch = null
        lastAudioCounterEpoch = null
        videoStarted = false
        audioStarted = false
        lastVideoAdvancedElapsedMs = nowElapsedMs
        lastAudioAdvancedElapsedMs = nowElapsedMs
        videoLastAdvancedAt = nowWallMs
        audioLastAdvancedAt = nowWallMs
        videoStalled = false
        audioStalled = false
        videoStallCount = 0L
        audioStallCount = 0L
        maxVideoStallDurationMs = 0L
        maxAudioStallDurationMs = 0L
    }

    @Synchronized
    fun record(
        videoFrames: Long?,
        audioFrames: Long?,
        active: Boolean,
        videoCounterEpoch: Int = 0,
        audioCounterEpoch: Int = 0
    ): NativeRuntimeContinuity {
        if (!initialized) {
            reset()
        }
        val nowElapsedMs = elapsedRealtimeMs()
        val nowWallMs = wallClockMs()

        if (!active) {
            wasActive = false
            lastVideoFrames = videoFrames ?: lastVideoFrames
            lastAudioFrames = audioFrames ?: lastAudioFrames
            lastVideoCounterEpoch = videoCounterEpoch
            lastAudioCounterEpoch = audioCounterEpoch
            videoStarted = false
            audioStarted = false
            lastVideoAdvancedElapsedMs = nowElapsedMs
            lastAudioAdvancedElapsedMs = nowElapsedMs
            videoLastAdvancedAt = nowWallMs
            audioLastAdvancedAt = nowWallMs
            videoStalled = false
            audioStalled = false
            return snapshot("inactive", 0L, 0L)
        }

        if (!wasActive) {
            wasActive = true
            lastVideoFrames = videoFrames
            lastAudioFrames = audioFrames
            lastVideoCounterEpoch = videoCounterEpoch
            lastAudioCounterEpoch = audioCounterEpoch
            videoStarted = (videoFrames ?: 0L) > 0L
            audioStarted = (audioFrames ?: 0L) > 0L
            lastVideoAdvancedElapsedMs = nowElapsedMs
            lastAudioAdvancedElapsedMs = nowElapsedMs
            videoLastAdvancedAt = nowWallMs
            audioLastAdvancedAt = nowWallMs
            videoStalled = false
            audioStalled = false
            return snapshot("warming-up", 0L, 0L)
        }

        val videoEpochChanged = lastVideoCounterEpoch != videoCounterEpoch
        val audioEpochChanged = lastAudioCounterEpoch != audioCounterEpoch
        if (videoEpochChanged) {
            rebaselineVideo(videoFrames, nowElapsedMs, nowWallMs)
        }
        if (audioEpochChanged) {
            rebaselineAudio(audioFrames, nowElapsedMs, nowWallMs)
        }
        lastVideoCounterEpoch = videoCounterEpoch
        lastAudioCounterEpoch = audioCounterEpoch

        val previousVideoFrames = lastVideoFrames
        val previousAudioFrames = lastAudioFrames
        val videoDurationBeforeProgressMs = (nowElapsedMs - lastVideoAdvancedElapsedMs).coerceAtLeast(0L)
        val audioDurationBeforeProgressMs = (nowElapsedMs - lastAudioAdvancedElapsedMs).coerceAtLeast(0L)
        val videoAdvanced = isForwardProgress(videoFrames, previousVideoFrames)
        val audioAdvanced = isForwardProgress(audioFrames, previousAudioFrames)

        if (!videoStarted && videoAdvanced && videoDurationBeforeProgressMs >= stallThresholdMs) {
            if (!videoStalled) videoStallCount += 1L
            maxVideoStallDurationMs = maxOf(maxVideoStallDurationMs, videoDurationBeforeProgressMs)
        }
        if (!audioStarted && audioAdvanced && audioDurationBeforeProgressMs >= stallThresholdMs) {
            if (!audioStalled) audioStallCount += 1L
            maxAudioStallDurationMs = maxOf(maxAudioStallDurationMs, audioDurationBeforeProgressMs)
        }

        if (videoFrames != null) {
            if (videoAdvanced) {
                if (videoStalled) {
                    maxVideoStallDurationMs = maxOf(maxVideoStallDurationMs, videoDurationBeforeProgressMs)
                }
                videoStarted = true
                lastVideoAdvancedElapsedMs = nowElapsedMs
                videoLastAdvancedAt = nowWallMs
                videoStalled = false
            }
            if (previousVideoFrames == null || videoFrames > previousVideoFrames) {
                lastVideoFrames = videoFrames
            }
        }
        if (audioFrames != null) {
            if (audioAdvanced) {
                if (audioStalled) {
                    maxAudioStallDurationMs = maxOf(maxAudioStallDurationMs, audioDurationBeforeProgressMs)
                }
                audioStarted = true
                lastAudioAdvancedElapsedMs = nowElapsedMs
                audioLastAdvancedAt = nowWallMs
                audioStalled = false
            }
            if (previousAudioFrames == null || audioFrames > previousAudioFrames) {
                lastAudioFrames = audioFrames
            }
        }

        val videoDurationMs = (nowElapsedMs - lastVideoAdvancedElapsedMs).coerceAtLeast(0L)
        val audioDurationMs = (nowElapsedMs - lastAudioAdvancedElapsedMs).coerceAtLeast(0L)
        val nextVideoStalled = videoDurationMs >= stallThresholdMs
        val nextAudioStalled = audioDurationMs >= stallThresholdMs
        if (nextVideoStalled && !videoStalled) videoStallCount += 1L
        if (nextAudioStalled && !audioStalled) audioStallCount += 1L
        videoStalled = nextVideoStalled
        audioStalled = nextAudioStalled
        if (nextVideoStalled) maxVideoStallDurationMs = maxOf(maxVideoStallDurationMs, videoDurationMs)
        if (nextAudioStalled) maxAudioStallDurationMs = maxOf(maxAudioStallDurationMs, audioDurationMs)

        val warmingUp = !videoStarted || !audioStarted
        val status = when {
            videoStalled && audioStalled -> "both-stalled"
            videoStalled -> "video-stalled"
            audioStalled -> "audio-stalled"
            warmingUp -> "warming-up"
            else -> "healthy"
        }
        return snapshot(status, videoDurationMs, audioDurationMs)
    }

    private fun rebaselineVideo(videoFrames: Long?, nowElapsedMs: Long, nowWallMs: Long) {
        if (videoStalled) {
            val observedStallDurationMs = (nowElapsedMs - lastVideoAdvancedElapsedMs).coerceAtLeast(0L)
            maxVideoStallDurationMs = maxOf(maxVideoStallDurationMs, observedStallDurationMs)
        }
        lastVideoFrames = videoFrames
        videoStarted = (videoFrames ?: 0L) > 0L
        lastVideoAdvancedElapsedMs = nowElapsedMs
        videoLastAdvancedAt = nowWallMs
        videoStalled = false
    }

    private fun rebaselineAudio(audioFrames: Long?, nowElapsedMs: Long, nowWallMs: Long) {
        if (audioStalled) {
            val observedStallDurationMs = (nowElapsedMs - lastAudioAdvancedElapsedMs).coerceAtLeast(0L)
            maxAudioStallDurationMs = maxOf(maxAudioStallDurationMs, observedStallDurationMs)
        }
        lastAudioFrames = audioFrames
        audioStarted = (audioFrames ?: 0L) > 0L
        lastAudioAdvancedElapsedMs = nowElapsedMs
        audioLastAdvancedAt = nowWallMs
        audioStalled = false
    }

    private fun isForwardProgress(current: Long?, previous: Long?): Boolean =
        current != null && current > 0L && (previous == null || current > previous)

    private fun snapshot(status: String, videoDurationMs: Long, audioDurationMs: Long) = NativeRuntimeContinuity(
        status = status,
        videoStalled = videoStalled,
        audioStalled = audioStalled,
        videoLastAdvancedAt = videoLastAdvancedAt,
        audioLastAdvancedAt = audioLastAdvancedAt,
        videoStallDurationMs = videoDurationMs,
        audioStallDurationMs = audioDurationMs,
        videoStallCount = videoStallCount,
        audioStallCount = audioStallCount,
        maxVideoStallDurationMs = maxVideoStallDurationMs,
        maxAudioStallDurationMs = maxAudioStallDurationMs,
        stallThresholdMs = stallThresholdMs
    )
}
