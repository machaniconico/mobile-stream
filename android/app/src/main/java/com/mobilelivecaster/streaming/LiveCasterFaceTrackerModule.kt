package com.mobilelivecaster.streaming

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.Image
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.util.Log
import android.view.Surface
import androidx.core.content.ContextCompat
import com.mobilelivecaster.MainActivity
import com.mobilelivecaster.streaming.AndroidFaceCameraOwner.StartResult
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.module.annotations.ReactModule
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.Face
import com.google.mlkit.vision.face.FaceContour
import com.google.mlkit.vision.face.FaceDetection
import com.google.mlkit.vision.face.FaceDetector
import com.google.mlkit.vision.face.FaceDetectorOptions
import com.google.mlkit.vision.face.FaceLandmark
import java.util.concurrent.Executor
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

@ReactModule(name = LiveCasterFaceTrackerModule.NAME)
class LiveCasterFaceTrackerModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        const val NAME = "LiveCasterFaceTracker"
        private const val FRAME_WIDTH = 480
        private const val FRAME_HEIGHT = 360
        private val moduleGate = AndroidFaceModuleGate()
    }

    private inner class RunResources(val id: Long) {
        var rotation = 0
        var reader: ImageReader? = null
        var detector: FaceDetector? = null
        var session: CameraCaptureSession? = null
        val imageLease = AndroidFaceImageLease { releaseResources(this) }
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val cameraThread = HandlerThread("LiveCasterFaceTracker").apply { start() }
    private val cameraHandler = Handler(cameraThread.looper)
    private val cameraExecutor = Executor { command -> check(cameraHandler.post(command)) }
    private val resources = mutableMapOf<Long, RunResources>()
    private val invalidated = AtomicBoolean(false)
    private var invalidationDrained = false
    private val owner = AndroidFaceCameraOwner<CameraDevice, NativeFaceFrame>(
        object : AndroidFaceCameraOwner.Driver<CameraDevice> {
            override fun hasPermission() = hasCameraPermission()
            override fun requestPermission(prompt: Long) = requestCameraPermission(prompt)
            override fun open(run: Long) = openCamera(run)
            override fun configure(run: Long, device: CameraDevice) = createCaptureSession(run, device)
            override fun retire(run: Long) = retireResources(run)
            override fun close(run: Long, device: CameraDevice) {
                runCatching { device.close() }.onFailure {
                    Log.w(NAME, "Face camera close request failed")
                }
            }
            override fun release(run: Long) {
                resources[run]?.imageLease?.releaseAfterDeviceClose()
            }
        }
    )

    override fun getName(): String = NAME

    @ReactMethod
    fun start(optionsJson: String, promise: Promise) {
        if (!cameraHandler.post {
            if (invalidated.get() || !moduleGate.acquire(this)) promise.resolve(false)
            else owner.start { completeStart(promise, it) }
        }) {
            promise.resolve(false)
        }
    }

    private fun completeStart(promise: Promise, result: StartResult) {
        when (result) {
            StartResult.Started -> promise.resolve(true)
            StartResult.Cancelled -> promise.resolve(false)
            is StartResult.Failed -> when (result.code) {
                "permission_activity_unavailable" ->
                    promise.reject(result.code, "Android activity cannot request camera permission")
                "camera_permission_missing" ->
                    promise.reject(result.code, "Camera permission is required for face tracking")
                else -> promise.reject(result.code, result.error)
            }
        }
    }

    @ReactMethod
    fun stop(promise: Promise) {
        if (!cameraHandler.post {
            if (moduleGate.canConfirmStop(this)) owner.stop { promise.resolve(true) }
            else promise.resolve(false)
        }) promise.resolve(false)
    }

    @ReactMethod
    fun getLatestFrame(promise: Promise) {
        if (!cameraHandler.post {
            val frame = if (invalidated.get()) null else owner.readFrame()?.let { Arguments.makeNativeMap(it.bridgeValues()) }
            promise.resolve(frame)
        }) promise.resolve(null)
    }

    @ReactMethod
    fun addListener(eventName: String) {
        // Required by NativeEventEmitter compatibility.
    }

    @ReactMethod
    fun removeListeners(count: Int) {
        // Required by NativeEventEmitter compatibility.
    }

    override fun invalidate() {
        if (invalidated.compareAndSet(false, true)) {
            cameraHandler.post {
                owner.stop {
                    moduleGate.release(this)
                    invalidationDrained = true
                    quitWorkerIfDrained()
                }
            }
        }
        super.invalidate()
    }

    @SuppressLint("MissingPermission")
    private fun openCamera(id: Long) {
        val run = RunResources(id)
        resources[id] = run
        run.detector = FaceDetection.getClient(
            FaceDetectorOptions.Builder()
                .setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_FAST)
                .setLandmarkMode(FaceDetectorOptions.LANDMARK_MODE_ALL)
                .setContourMode(FaceDetectorOptions.CONTOUR_MODE_ALL)
                .setClassificationMode(FaceDetectorOptions.CLASSIFICATION_MODE_ALL)
                .setMinFaceSize(0.16f)
                .enableTracking()
                .build()
        )

        val manager = reactContext.getSystemService(Context.CAMERA_SERVICE) as CameraManager
        val camera = findFrontCamera(manager)
        run.rotation = rotationCompensation(manager, camera.id, camera.isFrontFacing)
        val imageReader = ImageReader.newInstance(FRAME_WIDTH, FRAME_HEIGHT, ImageFormat.YUV_420_888, 2)
        run.reader = imageReader
        imageReader.setOnImageAvailableListener({ reader ->
            if (!invalidated.get() && owner.isRunning(id) && run.reader === reader) {
                val image = runCatching { reader.acquireLatestImage() }.getOrNull()
                    ?: return@setOnImageAvailableListener
                processImage(run, image)
            }
        }, cameraHandler)

        manager.openCamera(
            camera.id,
            object : CameraDevice.StateCallback() {
                override fun onOpened(camera: CameraDevice) {
                    owner.deviceOpened(id, camera)
                }

                override fun onDisconnected(camera: CameraDevice) {
                    if (owner.isRunning(id)) Log.w(NAME, "Face camera was disconnected")
                    owner.deviceFailed(id, camera, IllegalStateException("Face camera disconnected"))
                }

                override fun onError(camera: CameraDevice, error: Int) {
                    if (owner.isRunning(id)) Log.w(NAME, "Face camera stopped after a runtime error")
                    owner.deviceFailed(id, camera, IllegalStateException("Face camera error: $error"))
                }

                override fun onClosed(camera: CameraDevice) {
                    owner.deviceClosed(id, camera)
                }
            },
            cameraHandler
        )
    }

    private fun createCaptureSession(id: Long, camera: CameraDevice) {
        val run = checkNotNull(resources[id])
        val reader = checkNotNull(run.reader)
        camera.createCaptureSession(
            listOf(reader.surface),
            object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(session: CameraCaptureSession) {
                    if (run.session === session) return
                    if (session.device !== camera || !owner.canConfigure(id, camera)) {
                        runCatching { session.close() }
                        return
                    }
                    run.session = session
                    try {
                        val request = camera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                            addTarget(reader.surface)
                            set(CaptureRequest.CONTROL_MODE, CaptureRequest.CONTROL_MODE_AUTO)
                        }
                        session.setRepeatingRequest(request.build(), null, cameraHandler)
                        owner.captureReady(id, camera)
                    } catch (error: Throwable) {
                        owner.setupFailed(id, camera, error)
                    }
                }

                override fun onConfigureFailed(session: CameraCaptureSession) {
                    runCatching { session.close() }
                    if (session.device === camera) {
                        owner.setupFailed(id, camera, IllegalStateException("Face camera configuration failed"))
                    }
                }
            },
            cameraHandler
        )
    }

    private fun processImage(run: RunResources, image: Image) {
        if (!run.imageLease.begin()) {
            image.close()
            return
        }

        val observedAt = System.currentTimeMillis().toDouble()
        val task = try {
            val input = InputImage.fromMediaImage(image, run.rotation)
            checkNotNull(run.detector).process(input)
        } catch (_: Throwable) {
            try {
                if (!invalidated.get()) owner.publish(run.id, lostFrame(observedAt))
            } finally {
                try {
                    image.close()
                } finally {
                    run.imageLease.finish()
                }
            }
            return
        }
        task.addOnCompleteListener(cameraExecutor) { result ->
            try {
                try {
                    if (!invalidated.get() && owner.isRunning(run.id)) {
                        val frame = runCatching {
                            val largestFace = if (result.isSuccessful) {
                                result.result.maxByOrNull { it.boundingBox.width() * it.boundingBox.height() }
                            } else null
                            val rotated = run.rotation == 90 || run.rotation == 270
                            val width = if (rotated) FRAME_HEIGHT else FRAME_WIDTH
                            val height = if (rotated) FRAME_WIDTH else FRAME_HEIGHT
                            largestFace?.let { faceToFrame(it, width, height, observedAt) }
                        }.getOrNull() ?: lostFrame(observedAt)
                        owner.publish(run.id, frame)
                    }
                } finally {
                    image.close()
                }
            } finally {
                run.imageLease.finish()
            }
        }
    }

    private fun faceToFrame(face: Face, frameWidth: Int, frameHeight: Int, observedAt: Double): NativeFaceFrame {
        val box = face.boundingBox
        val confidence = clamp(max(box.width(), box.height()).toFloat() / max(FRAME_WIDTH, FRAME_HEIGHT).toFloat() * 1.9f, 0.45f, 0.98f)
        val yaw = clamp(face.headEulerAngleY / 36f, -1f, 1f)
        val pitch = clamp(face.headEulerAngleX / 32f, -1f, 1f)
        val roll = clamp(face.headEulerAngleZ / 45f, -1f, 1f)
        val leftBlink = clamp(1f - (face.leftEyeOpenProbability ?: 1f), 0f, 1f)
        val rightBlink = clamp(1f - (face.rightEyeOpenProbability ?: 1f), 0f, 1f)
        val smile = clamp(face.smilingProbability ?: mouthSmileFallback(face), 0f, 1f)

        return NativeFaceFrame(
            yaw = yaw.toDouble(),
            pitch = pitch.toDouble(),
            roll = roll.toDouble(),
            mouthOpen = estimateMouthOpen(face).toDouble(),
            leftBlink = leftBlink.toDouble(),
            rightBlink = rightBlink.toDouble(),
            smile = smile.toDouble(),
            browRaise = estimateBrowRaise(face).toDouble(),
            confidence = confidence.toDouble(),
            timestamp = observedAt,
            faceLandmarkAnalysis = faceLandmarkAnalysis(face, frameWidth, frameHeight, confidence)
        )
    }

    private fun lostFrame(observedAt: Double): NativeFaceFrame = NativeFaceFrame(
        yaw = 0.0,
        pitch = 0.0,
        roll = 0.0,
        mouthOpen = 0.0,
        leftBlink = 0.0,
        rightBlink = 0.0,
        smile = 0.0,
        browRaise = 0.0,
        confidence = 0.0,
        timestamp = observedAt,
        faceLandmarkAnalysis = null
    )

    private fun retireResources(id: Long) {
        val run = resources[id] ?: return
        run.imageLease.retire()
        runCatching { run.reader?.setOnImageAvailableListener(null, null) }
        runCatching { run.session?.close() }
        run.session = null
    }

    private fun releaseResources(run: RunResources) {
        if (resources.remove(run.id) !== run) return
        runCatching { run.reader?.close() }
        runCatching { run.detector?.close() }
        run.reader = null
        run.detector = null
        quitWorkerIfDrained()
    }

    private fun quitWorkerIfDrained() {
        if (invalidationDrained && resources.isEmpty()) cameraThread.quitSafely()
    }

    private fun findFrontCamera(manager: CameraManager): CameraSelection {
        for (cameraId in manager.cameraIdList) {
            val characteristics = manager.getCameraCharacteristics(cameraId)
            if (characteristics.get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_FRONT) {
                return CameraSelection(cameraId, true)
            }
        }
        return CameraSelection(manager.cameraIdList.first(), false)
    }

    private fun rotationCompensation(manager: CameraManager, cameraId: String, isFrontFacing: Boolean): Int {
        val rotation = reactApplicationContext.currentActivity?.windowManager?.defaultDisplay?.rotation ?: Surface.ROTATION_0
        val deviceRotation = when (rotation) {
            Surface.ROTATION_90 -> 90
            Surface.ROTATION_180 -> 180
            Surface.ROTATION_270 -> 270
            else -> 0
        }
        val sensorOrientation = manager.getCameraCharacteristics(cameraId).get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 0
        return if (isFrontFacing) {
            (sensorOrientation + deviceRotation) % 360
        } else {
            (sensorOrientation - deviceRotation + 360) % 360
        }
    }

    private fun estimateMouthOpen(face: Face): Float {
        val height = max(1, face.boundingBox.height()).toFloat()
        val upper = averageY(face.getContour(FaceContour.UPPER_LIP_BOTTOM)?.points)
        val lower = averageY(face.getContour(FaceContour.LOWER_LIP_TOP)?.points)
        if (upper != null && lower != null) {
            return clamp(abs(lower - upper) / height * 5.5f, 0f, 1f)
        }
        return clamp((face.smilingProbability ?: 0f) * 0.22f + max(0f, face.headEulerAngleX / 40f) * 0.18f, 0f, 1f)
    }

    private fun mouthSmileFallback(face: Face): Float {
        val left = averageY(face.getContour(FaceContour.LEFT_CHEEK)?.points)
        val right = averageY(face.getContour(FaceContour.RIGHT_CHEEK)?.points)
        val mouth = averageY(face.getContour(FaceContour.LOWER_LIP_TOP)?.points)
        if (left != null && right != null && mouth != null) {
            return clamp(((left + right) * 0.5f - mouth) / max(1, face.boundingBox.height()).toFloat() * 6f + 0.45f, 0f, 1f)
        }
        return 0f
    }

    private fun estimateBrowRaise(face: Face): Float {
        val height = max(1, face.boundingBox.height()).toFloat()
        val eyeY = averageY(
            listOfNotNull(
                face.getContour(FaceContour.LEFT_EYE)?.points,
                face.getContour(FaceContour.RIGHT_EYE)?.points
            ).flatten()
        )
        val browY = averageY(
            listOfNotNull(
                face.getContour(FaceContour.LEFT_EYEBROW_TOP)?.points,
                face.getContour(FaceContour.RIGHT_EYEBROW_TOP)?.points
            ).flatten()
        )
        if (eyeY != null && browY != null) {
            return clamp(((eyeY - browY) / height - 0.075f) * 7.5f, 0f, 1f)
        }
        return clamp(0.24f + max(0f, -face.headEulerAngleX / 35f) * 0.28f, 0f, 1f)
    }

    private fun faceLandmarkAnalysis(face: Face, frameWidth: Int, frameHeight: Int, confidence: Float): AndroidFaceLandmarkAnalysis {
        val box = face.boundingBox
        val top = normalizeY(box.top.toFloat(), frameHeight)
        val height = clamp(box.height().toFloat() / max(1, frameHeight).toFloat(), 0f, 1f)
        return AndroidFaceLandmarkAnalysis(
            confidence = confidence.toDouble(),
            faceCenter = normalizedPoint(box.centerX().toFloat(), box.top + box.height() * 0.54f, frameWidth, frameHeight, confidence),
            leftEye = nullablePoint(
                averagePoint(face.getContour(FaceContour.LEFT_EYE)?.points)
                    ?: face.getLandmark(FaceLandmark.LEFT_EYE)?.position,
                frameWidth,
                frameHeight,
                confidence
            ),
            rightEye = nullablePoint(
                averagePoint(face.getContour(FaceContour.RIGHT_EYE)?.points)
                    ?: face.getLandmark(FaceLandmark.RIGHT_EYE)?.position,
                frameWidth,
                frameHeight,
                confidence
            ),
            mouthCenter = nullablePoint(
                averagePoint(
                    listOfNotNull(
                        face.getContour(FaceContour.UPPER_LIP_BOTTOM)?.points,
                        face.getContour(FaceContour.LOWER_LIP_TOP)?.points
                    ).flatten()
                ) ?: face.getLandmark(FaceLandmark.MOUTH_BOTTOM)?.position,
                frameWidth,
                frameHeight,
                confidence
            ),
            hairLineY = clamp(top - height * 0.18f, 0f, 1f).toDouble(),
            shoulderLineY = clamp(top + height * 1.58f, 0f, 1f).toDouble()
        )
    }

    private fun nullablePoint(
        point: android.graphics.PointF?,
        frameWidth: Int,
        frameHeight: Int,
        confidence: Float
    ): AndroidFaceLandmarkPoint? =
        point?.let { normalizedPoint(it.x, it.y, frameWidth, frameHeight, confidence) }

    private fun normalizedPoint(x: Float, y: Float, frameWidth: Int, frameHeight: Int, confidence: Float): AndroidFaceLandmarkPoint =
        AndroidFaceLandmarkPoint(
            x = normalizeX(x, frameWidth).toDouble(),
            y = normalizeY(y, frameHeight).toDouble(),
            confidence = confidence.toDouble()
        )

    private fun normalizeX(x: Float, frameWidth: Int): Float = clamp(x / max(1, frameWidth).toFloat(), 0f, 1f)

    private fun normalizeY(y: Float, frameHeight: Int): Float = clamp(y / max(1, frameHeight).toFloat(), 0f, 1f)

    private fun averagePoint(points: List<android.graphics.PointF>?): android.graphics.PointF? {
        if (points.isNullOrEmpty()) {
            return null
        }
        val x = points.sumOf { point -> point.x.toDouble() }.toFloat() / points.size
        val y = points.sumOf { point -> point.y.toDouble() }.toFloat() / points.size
        return android.graphics.PointF(x, y)
    }

    private fun averageY(points: List<android.graphics.PointF>?): Float? {
        if (points.isNullOrEmpty()) {
            return null
        }
        return points.sumOf { point -> point.y.toDouble() }.toFloat() / points.size
    }

    private fun hasCameraPermission(): Boolean =
        ContextCompat.checkSelfPermission(reactContext, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED

    private fun requestCameraPermission(prompt: Long) {
        fun deliver(granted: Boolean?) {
            val failure = when (granted) {
                true -> null
                false -> StartResult.Failed("camera_permission_missing")
                null -> StartResult.Failed("permission_activity_unavailable")
            }
            cameraHandler.post { owner.permissionResult(prompt, failure) }
        }
        if (!mainHandler.post {
            val activity = reactApplicationContext.currentActivity as? MainActivity
            if (activity == null || invalidated.get()) deliver(null)
            else runCatching { activity.requestFaceTrackingCameraPermission(::deliver) }
                .onFailure { deliver(null) }
        }) {
            deliver(null)
        }
    }

    private fun clamp(value: Float, minValue: Float, maxValue: Float): Float = min(maxValue, max(minValue, value))

    private data class CameraSelection(
        val id: String,
        val isFrontFacing: Boolean
    )

}
