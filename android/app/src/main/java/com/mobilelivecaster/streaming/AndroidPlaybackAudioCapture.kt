package com.mobilelivecaster.streaming

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.AudioRecordingConfiguration
import android.media.AudioRouting
import android.media.projection.MediaProjection
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.annotation.RequiresApi
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference
import kotlin.math.max

internal data class AndroidPlaybackAudioCaptureSnapshot(
    val status: String,
    val backend: String,
    val sampleRate: Int,
    val capturedFrames: Long,
    val droppedFrames: Long,
    val underrunFrames: Long,
    val bufferedFrames: Int,
    val lifecycleEventCount: Long,
    val routeChangeCount: Long,
    val interruptionCount: Long,
    val recoveryCount: Long,
    val recoveryFailureCount: Long,
    val unrecoveredEventCount: Long,
    val lastRecoveryReason: String,
    val lastRecoveryAt: Long,
    val suspended: Boolean,
    val lastError: String
)

internal class AndroidPlaybackAudioDeliveryResult {
    var bytesRead: Int = 0
        private set
    var captureGeneration: Long = 0L
        private set

    fun update(bytesRead: Int, captureGeneration: Long) {
        this.bytesRead = bytesRead.coerceAtLeast(0)
        this.captureGeneration = captureGeneration.coerceAtLeast(0L)
    }
}

internal fun safePlaybackAudioCaptureMessage(error: Throwable): String =
    (error.message ?: error.javaClass.simpleName).take(160)

internal class AndroidPlaybackAudioCapture private constructor(
    context: Context,
    private val audioRecordFactory: (() -> AudioRecord)?,
    initialAudioRecord: AudioRecord?,
    private val sampleRate: Int,
    private val frameSizeBytes: Int,
    private val readBufferSizeBytes: Int,
    initialStatus: String,
    initialError: String,
    private val onFatalError: (String) -> Unit,
    private val onTerminalFailure: (String) -> Unit
) {
    companion object {
        private const val BACKEND = "android-audio-playback-capture"
        private const val MAX_BUFFERED_AUDIO_MILLIS = 500
        private const val MAX_READ_AHEAD_CHUNKS = 3

        @SuppressLint("MissingPermission")
        fun create(
            context: Context,
            mediaProjection: MediaProjection,
            sampleRate: Int,
            channelMask: Int,
            channelCount: Int,
            readBufferSizeBytes: Int,
            onFatalError: (String) -> Unit = {},
            onTerminalFailure: (String) -> Unit = {}
        ): AndroidPlaybackAudioCapture {
            val frameSizeBytes = channelCount * 2
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
                return AndroidPlaybackAudioCapture(
                    context = context,
                    audioRecordFactory = null,
                    initialAudioRecord = null,
                    sampleRate = sampleRate,
                    frameSizeBytes = frameSizeBytes,
                    readBufferSizeBytes = readBufferSizeBytes,
                    initialStatus = "unsupported",
                    initialError = "Playback audio capture requires Android 10 or newer.",
                    onFatalError = onFatalError,
                    onTerminalFailure = onTerminalFailure
                )
            }
            val recordFactory = {
                createApi29AudioRecord(mediaProjection, sampleRate, channelMask, channelCount, readBufferSizeBytes)
            }
            return AndroidPlaybackAudioCapture(
                context = context,
                audioRecordFactory = recordFactory,
                initialAudioRecord = null,
                sampleRate = sampleRate,
                frameSizeBytes = frameSizeBytes,
                readBufferSizeBytes = readBufferSizeBytes,
                initialStatus = "ready",
                initialError = "",
                onFatalError = onFatalError,
                onTerminalFailure = onTerminalFailure
            )
        }

        @RequiresApi(Build.VERSION_CODES.Q)
        @SuppressLint("MissingPermission")
        private fun createApi29AudioRecord(
            mediaProjection: MediaProjection,
            sampleRate: Int,
            channelMask: Int,
            channelCount: Int,
            readBufferSizeBytes: Int
        ): AudioRecord {
            val captureConfiguration = AudioPlaybackCaptureConfiguration.Builder(mediaProjection)
                .addMatchingUsage(AudioAttributes.USAGE_GAME)
                .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
                .build()
            val format = AudioFormat.Builder()
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(sampleRate)
                .setChannelMask(channelMask)
                .build()
            val minimumBufferSize = AudioRecord.getMinBufferSize(
                sampleRate,
                channelMask,
                AudioFormat.ENCODING_PCM_16BIT
            )
            require(minimumBufferSize > 0) { "Playback AudioRecord buffer size is unavailable" }
            val record = AudioRecord.Builder()
                .setAudioFormat(format)
                .setBufferSizeInBytes(max(minimumBufferSize, readBufferSizeBytes * 4))
                .setAudioPlaybackCaptureConfig(captureConfiguration)
                .build()
            return record
        }
    }

    private val appContext = context.applicationContext
    private val audioManager = appContext.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val running = AtomicBoolean(false)
    private val capturedFrames = AtomicLong(0L)
    private val droppedFrames = AtomicLong(0L)
    private val underrunFrames = AtomicLong(0L)
    private val lifecycleGeneration = AtomicLong(0L)
    private val ringBuffer = PcmByteRingBuffer(
        capacityBytes = ((sampleRate.toLong() * frameSizeBytes * MAX_BUFFERED_AUDIO_MILLIS) / 1_000L).toInt(),
        frameSizeBytes = frameSizeBytes
    )
    private val recoveryState = AndroidAudioCaptureRecoveryState()
    private val ownerReleaseState = AndroidNativeOwnerReleaseState()
    private val workerFatalError = AtomicReference<Error?>(null)
    private val recordLock = Any()
    private val readerLock = Any()
    private val modeListenerLock = Any()
    private var initialRecord: AudioRecord? = initialAudioRecord
    private var activeRecord: PlaybackAudioRecordHandle? = null
    @Volatile private var started = false
    @Volatile private var statusBeforeStart = initialStatus
    @Volatile private var lastError = initialError
    @Volatile private var frameworkSilenced = false
    @Volatile private var audioModeSilenced = false
    private var readerThread: Thread? = null
    private var modeChangedListener: PlaybackModeChangedRegistration? = null
    private val fatalErrorReported = AtomicBoolean(false)
    private val terminalFailureNotifier = AndroidPlaybackTerminalFailureNotifier()

    fun start() {
        if (audioRecordFactory == null) return
        if (running.get()) return
        synchronized(readerLock) {
            if (readerThread?.isAlive == true) {
                lastError = "Previous playback reader is still stopping"
                return
            }
        }
        if (!running.compareAndSet(false, true)) {
            return
        }
        val sessionGeneration = lifecycleGeneration.incrementAndGet()
        fatalErrorReported.set(false)
        terminalFailureNotifier.reset()
        started = true
        capturedFrames.set(0L)
        droppedFrames.set(0L)
        underrunFrames.set(0L)
        ringBuffer.clear()
        lastError = ""
        recoveryState.activate(capturing = false)
        registerAudioModeListener(sessionGeneration)
        recordCaptureSilenceState()
        recoveryState.requestInitialCapture()
        val thread = Thread({ readLoop(sessionGeneration) }, "MLC-Playback-Audio")
        synchronized(readerLock) {
            readerThread = thread
        }
        thread.start()
    }

    fun readInto(
        destination: ByteArray,
        requestedBytes: Int,
        deliveryResult: AndroidPlaybackAudioDeliveryResult
    ) {
        deliveryResult.update(bytesRead = 0, captureGeneration = 0L)
        val alignedRequestedBytes = requestedBytes
            .coerceIn(0, destination.size)
            .let { it - it % frameSizeBytes }
        if (alignedRequestedBytes == 0) {
            return
        }
        val deliveryGeneration = recoveryState.currentDeliveryGeneration()
        if (deliveryGeneration == 0L) {
            discardBufferedAudio()
            destination.fill(0, 0, alignedRequestedBytes)
            recordUnderrun(alignedRequestedBytes)
            return
        }
        val trimLimit = (alignedRequestedBytes.toLong() * MAX_READ_AHEAD_CHUNKS.toLong())
            .coerceAtMost(Int.MAX_VALUE.toLong())
            .toInt()
        val trimmedBytes = ringBuffer.trimTo(trimLimit)
        if (trimmedBytes > 0) {
            droppedFrames.addAndGet((trimmedBytes / frameSizeBytes).toLong())
        }
        val bytesRead = ringBuffer.readZeroPadded(destination, alignedRequestedBytes)
        if (!recoveryState.isCurrentDeliveryGeneration(deliveryGeneration)) {
            if (bytesRead > 0) {
                droppedFrames.addAndGet((bytesRead / frameSizeBytes).toLong())
            }
            discardBufferedAudio()
            destination.fill(0, 0, alignedRequestedBytes)
            recordUnderrun(alignedRequestedBytes)
            return
        }
        if (bytesRead < alignedRequestedBytes) {
            recordUnderrun(alignedRequestedBytes - bytesRead)
        }
        deliveryResult.update(
            bytesRead = bytesRead,
            captureGeneration = deliveryGeneration
        )
    }

    fun snapshot(): AndroidPlaybackAudioCaptureSnapshot {
        val recovery = recoveryState.snapshot()
        return AndroidPlaybackAudioCaptureSnapshot(
            status = when {
                audioRecordFactory == null -> statusBeforeStart
                !started -> statusBeforeStart
                else -> recovery.status
            },
            backend = if (audioRecordFactory == null) "none" else BACKEND,
            sampleRate = sampleRate,
            capturedFrames = capturedFrames.get(),
            droppedFrames = droppedFrames.get(),
            underrunFrames = underrunFrames.get(),
            bufferedFrames = ringBuffer.sizeBytes() / frameSizeBytes,
            lifecycleEventCount = recovery.lifecycleEventCount,
            routeChangeCount = recovery.routeChangeCount,
            interruptionCount = recovery.interruptionCount,
            recoveryCount = recovery.recoveryCount,
            recoveryFailureCount = recovery.recoveryFailureCount,
            unrecoveredEventCount = recovery.unrecoveredEventCount,
            lastRecoveryReason = recovery.lastRecoveryReason,
            lastRecoveryAt = recovery.lastRecoveryAt,
            suspended = recovery.suspended,
            lastError = lastError
        )
    }

    fun currentActionableError(): String {
        val error = lastError
        if (error.isBlank()) return ""
        if (audioRecordFactory == null && statusBeforeStart == "unsupported") return error
        return if (started && recoveryState.shouldSurfaceError(includeTerminalFailure = true)) {
            error
        } else {
            ""
        }
    }

    fun currentDeliveryGeneration(): Long = recoveryState.currentDeliveryGeneration()

    fun ownerReleaseFailure(): Throwable? = workerFatalError.get() ?: ownerReleaseState.failure()

    fun stop() {
        running.set(false)
        lifecycleGeneration.incrementAndGet()
        recoveryState.deactivate()
        unregisterAudioModeListener()
        synchronized(readerLock) { readerThread }?.interrupt()
        discardBufferedAudio()
        if (statusBeforeStart != "unsupported") statusBeforeStart = "stopped"
    }

    fun awaitStopped(deadlineNanos: Long): Boolean {
        val thread = synchronized(readerLock) { readerThread }
        if (thread != null) {
            if (Thread.currentThread() === thread) return false
            joinThreadUntil(thread, deadlineNanos)
            if (thread.isAlive) return false
        }
        releaseInitialRecord()
        return true
    }

    private fun readLoop(sessionGeneration: Long) {
        val readBuffer = ByteArray(readBufferSizeBytes)
        val assembledBuffer = ByteArray(readBufferSizeBytes + frameSizeBytes - 1)
        val frameAccumulator = PcmFrameByteAccumulator(frameSizeBytes)
        try {
            while (isSessionActive(sessionGeneration)) {
                val record = ensureAudioRecord(sessionGeneration)
                if (record == null) {
                    waitForReader(sessionGeneration, 20L)
                    continue
                }
                val bytesRead = try {
                    record.read(readBuffer, 0, readBuffer.size, AudioRecord.READ_NON_BLOCKING)
                } catch (error: Exception) {
                    frameAccumulator.reset()
                    handleReadFailure(
                        record,
                        recoveryState.recordReadException(),
                        safePlaybackAudioCaptureMessage(error)
                    )
                    continue
                } catch (error: Error) {
                    reportFatalError(error)
                    throw error
                }
                if (!isSessionActive(sessionGeneration) || !isCurrentRecord(record, sessionGeneration)) break
                if (bytesRead > 0) {
                    val pending = recoveryState.recordReadResult(bytesRead)
                    if (pending != null) {
                        frameAccumulator.reset()
                        discardBufferedAudio()
                        detachRecord(record)?.let(::releaseRecord)
                        continue
                    }
                    val deliveryGeneration = recoveryState.currentDeliveryGeneration()
                    if (deliveryGeneration == 0L) {
                        frameAccumulator.reset()
                        continue
                    }
                    val alignedBytesRead = frameAccumulator.append(
                        source = readBuffer,
                        length = bytesRead,
                        captureGeneration = deliveryGeneration,
                        destination = assembledBuffer
                    )
                    if (alignedBytesRead > 0) {
                        capturedFrames.addAndGet((alignedBytesRead / frameSizeBytes).toLong())
                        val discardedBytes = ringBuffer.write(assembledBuffer, alignedBytesRead)
                        if (discardedBytes > 0) {
                            droppedFrames.addAndGet((discardedBytes / frameSizeBytes).toLong())
                        }
                    }
                    if (!recoveryState.isCurrentDeliveryGeneration(deliveryGeneration)) {
                        frameAccumulator.reset()
                        discardBufferedAudio()
                    }
                    continue
                }
                if (bytesRead == 0) {
                    val pending = recoveryState.recordReadResult(0)
                    if (pending != null) {
                        frameAccumulator.reset()
                        discardBufferedAudio()
                        detachRecord(record)?.let(::releaseRecord)
                    }
                    waitForReader(sessionGeneration, 5L)
                    continue
                }
                frameAccumulator.reset()
                handleReadFailure(
                    record,
                    recoveryState.recordReadResult(bytesRead),
                    "Playback AudioRecord read failed ($bytesRead)"
                )
            }
        } catch (error: Error) {
            workerFatalError.compareAndSet(null, error)
            throw error
        } finally {
            detachRecordForSession(sessionGeneration)?.let(::releaseRecord)
            releaseInitialRecord()
            if (!running.get()) {
                unregisterAudioModeListener()
            }
            synchronized(readerLock) {
                if (readerThread === Thread.currentThread()) readerThread = null
            }
        }
    }

    private fun ensureAudioRecord(sessionGeneration: Long): AudioRecord? {
        if (!isSessionActive(sessionGeneration)) return null
        if (recoveryState.hasTerminalFailure()) {
            stopReaderAfterTerminalFailure()
            detachRecordForSession(sessionGeneration)?.let(::releaseRecord)
            return null
        }
        val current = synchronized(recordLock) { activeRecord }
        if (current != null) {
            val recording = try {
                current.record.state == AudioRecord.STATE_INITIALIZED &&
                    current.record.recordingState == AudioRecord.RECORDSTATE_RECORDING
            } catch (_: Exception) {
                false
            }
            if (!recording) {
                recoveryState.recordStopped()
                discardBufferedAudio()
                detachRecord(current.record)?.let(::releaseRecord)
            }
        }

        val request = recoveryState.pendingRecovery()
        synchronized(recordLock) { activeRecord }?.let { handle ->
            if (request == null) return handle.record
            detachRecord(handle.record)?.let(::releaseRecord)
        }
        if (request == null || !isSessionActive(sessionGeneration)) return null

        val factory = audioRecordFactory ?: return null
        return try {
            val record = synchronized(recordLock) {
                initialRecord.also { initialRecord = null }
            } ?: factory()
            val handle = startAudioRecord(record, sessionGeneration)
            if (!attachRecord(handle)) {
                releaseRecord(handle)
                null
            } else if (recoveryState.recordRecoverySuccess(request, handle.routedDeviceId)) {
                discardBufferedAudio()
                lastError = ""
                recordCurrentSilenced(handle.record)
                handle.record
            } else {
                detachRecord(handle.record)?.let(::releaseRecord)
                null
            }
        } catch (error: Throwable) {
            lastError = safePlaybackAudioCaptureMessage(error)
            if (error is Error) {
                reportFatalError(error)
                throw error
            }
            recoveryState.recordRecoveryFailure(request)
            stopReaderAfterTerminalFailure()
            null
        }
    }

    private fun handleReadFailure(
        record: AudioRecord,
        request: AndroidAudioCaptureRecoveryRequest?,
        message: String
    ) {
        lastError = message.take(160)
        if (request != null || recoveryState.hasTerminalFailure()) {
            discardBufferedAudio()
            detachRecord(record)?.let(::releaseRecord)
        }
        stopReaderAfterTerminalFailure()
    }

    private fun startAudioRecord(record: AudioRecord, sessionGeneration: Long): PlaybackAudioRecordHandle {
        val routingListener = AudioRouting.OnRoutingChangedListener { routing ->
            if (routing === record && isCurrentRecord(record, sessionGeneration)) {
                val routeId = try {
                    record.routedDevice?.id
                } catch (_: Exception) {
                    null
                }
                if (recoveryState.recordRoute(routeId) != null) {
                    discardBufferedAudio()
                }
            }
        }
        val recordingCallback = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            object : AudioManager.AudioRecordingCallback() {
                override fun onRecordingConfigChanged(configs: MutableList<AudioRecordingConfiguration>) {
                    if (!isCurrentRecord(record, sessionGeneration)) return
                    val configuration = try {
                        record.activeRecordingConfiguration
                    } catch (_: Exception) {
                        null
                    } ?: return
                    frameworkSilenced = configuration.isClientSilenced
                    recoveryState.recordSilenced(frameworkSilenced)
                    if (frameworkSilenced) {
                        discardBufferedAudio()
                    }
                }
            }
        } else {
            null
        }
        val handle = PlaybackAudioRecordHandle(
            record = record,
            routingListener = routingListener,
            recordingCallback = recordingCallback,
            routedDeviceId = null,
            sessionGeneration = sessionGeneration
        )
        try {
            require(record.state == AudioRecord.STATE_INITIALIZED) {
                "Playback AudioRecord initialization failed"
            }
            record.addOnRoutingChangedListener(routingListener, Handler(Looper.getMainLooper()))
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && recordingCallback != null) {
                record.registerAudioRecordingCallback(appContext.mainExecutor, recordingCallback)
            }
            record.startRecording()
            require(record.recordingState == AudioRecord.RECORDSTATE_RECORDING) {
                "Playback AudioRecord did not enter recording state"
            }
            val routeId = try {
                record.routedDevice?.id
            } catch (_: Exception) {
                null
            }
            return handle.copy(routedDeviceId = routeId)
        } catch (error: Throwable) {
            releaseRecord(handle)
            throw error
        }
    }

    private fun attachRecord(handle: PlaybackAudioRecordHandle): Boolean = synchronized(recordLock) {
        if (!isSessionActive(handle.sessionGeneration) || activeRecord != null) return@synchronized false
        activeRecord = handle
        true
    }

    private fun detachRecord(expected: AudioRecord? = null): PlaybackAudioRecordHandle? = synchronized(recordLock) {
        val current = activeRecord ?: return@synchronized null
        if (expected != null && current.record !== expected) return@synchronized null
        activeRecord = null
        current
    }

    private fun detachRecordForSession(sessionGeneration: Long): PlaybackAudioRecordHandle? = synchronized(recordLock) {
        val current = activeRecord ?: return@synchronized null
        if (current.sessionGeneration != sessionGeneration) return@synchronized null
        activeRecord = null
        current
    }

    private fun isCurrentRecord(record: AudioRecord, sessionGeneration: Long): Boolean = synchronized(recordLock) {
        isSessionActive(sessionGeneration) &&
            activeRecord?.record === record &&
            activeRecord?.sessionGeneration == sessionGeneration
    }

    private fun recordCurrentSilenced(record: AudioRecord) {
        val sessionGeneration = synchronized(recordLock) {
            activeRecord?.takeIf { it.record === record }?.sessionGeneration
        } ?: return
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || !isCurrentRecord(record, sessionGeneration)) return
        val configuration = try {
            record.activeRecordingConfiguration
        } catch (_: Exception) {
            null
        } ?: return
        frameworkSilenced = configuration.isClientSilenced
        recoveryState.recordSilenced(frameworkSilenced)
        if (frameworkSilenced) {
            discardBufferedAudio()
        }
    }

    private fun registerAudioModeListener(sessionGeneration: Long) {
        audioModeSilenced = try {
            audioManager.mode != AudioManager.MODE_NORMAL
        } catch (_: Exception) {
            false
        }
        recoveryState.recordPolicySilenced(audioModeSilenced)
        if (audioModeSilenced) {
            discardBufferedAudio()
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
        val listener = AudioManager.OnModeChangedListener { mode ->
            if (!isSessionActive(sessionGeneration)) return@OnModeChangedListener
            audioModeSilenced = mode != AudioManager.MODE_NORMAL
            recoveryState.recordPolicySilenced(audioModeSilenced)
            if (audioModeSilenced) {
                discardBufferedAudio()
            }
        }
        try {
            synchronized(modeListenerLock) {
                if (!isSessionActive(sessionGeneration) || modeChangedListener != null) return@synchronized
                audioManager.addOnModeChangedListener(appContext.mainExecutor, listener)
                modeChangedListener = PlaybackModeChangedRegistration(listener, sessionGeneration)
            }
        } catch (error: Exception) {
            lastError = safePlaybackAudioCaptureMessage(error)
        }
    }

    private fun unregisterAudioModeListener() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            synchronized(modeListenerLock) {
                modeChangedListener.also { modeChangedListener = null }
            }?.let { registration ->
                ownerReleaseState.execute(
                    { audioManager.removeOnModeChangedListener(registration.listener) }
                )
            }
        }
        frameworkSilenced = false
        audioModeSilenced = false
    }

    private fun recordCaptureSilenceState() {
        recoveryState.recordSilenced(frameworkSilenced)
        recoveryState.recordPolicySilenced(audioModeSilenced)
        if (frameworkSilenced || audioModeSilenced) {
            discardBufferedAudio()
        }
    }

    private fun recordUnderrun(missingBytes: Int) {
        val missingFrames = missingBytes.coerceAtLeast(0) / frameSizeBytes
        if (missingFrames > 0) {
            underrunFrames.addAndGet(missingFrames.toLong())
        }
    }

    private fun discardBufferedAudio() {
        val discardedBytes = ringBuffer.clearAndGetDiscardedBytes()
        if (discardedBytes > 0) {
            droppedFrames.addAndGet((discardedBytes / frameSizeBytes).toLong())
        }
    }

    private fun stopReaderAfterTerminalFailure() {
        if (
            recoveryState.hasTerminalFailure() &&
            running.compareAndSet(true, false)
        ) {
            lifecycleGeneration.incrementAndGet()
            discardBufferedAudio()
            terminalFailureNotifier.notify(lastError, onTerminalFailure)
        }
    }

    private fun releaseRecord(handle: PlaybackAudioRecordHandle) {
        ownerReleaseState.execute(
            { handle.record.removeOnRoutingChangedListener(handle.routingListener) },
            {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && handle.recordingCallback != null) {
                    handle.record.unregisterAudioRecordingCallback(handle.recordingCallback)
                }
            },
            {
                if (handle.record.recordingState == AudioRecord.RECORDSTATE_RECORDING) handle.record.stop()
            },
            { handle.record.release() }
        )
    }

    private fun isSessionActive(sessionGeneration: Long): Boolean =
        running.get() && lifecycleGeneration.get() == sessionGeneration

    private fun waitForReader(sessionGeneration: Long, delayMillis: Long) {
        if (!isSessionActive(sessionGeneration)) return
        try {
            Thread.sleep(delayMillis)
        } catch (_: InterruptedException) {
            // stop() invalidates the session before interrupting the reader.
        }
    }

    private fun releaseUnstartedRecord(record: AudioRecord) {
        ownerReleaseState.execute(
            {
                if (record.recordingState == AudioRecord.RECORDSTATE_RECORDING) record.stop()
            },
            { record.release() }
        )
    }

    private fun releaseInitialRecord() {
        synchronized(recordLock) {
            initialRecord.also { initialRecord = null }
        }?.let(::releaseUnstartedRecord)
    }

    private fun reportFatalError(error: Error) {
        workerFatalError.compareAndSet(null, error)
        val message = safePlaybackAudioCaptureMessage(error)
        lastError = message
        recoveryState.recordFatal("capture-fatal-error")
        running.set(false)
        lifecycleGeneration.incrementAndGet()
        discardBufferedAudio()
        try {
            unregisterAudioModeListener()
        } catch (cleanupError: Error) {
            workerFatalError.compareAndSet(null, cleanupError)
            if (cleanupError !== error) error.addSuppressed(cleanupError)
        }
        synchronized(readerLock) { readerThread }?.interrupt()
        if (fatalErrorReported.compareAndSet(false, true)) {
            try {
                onFatalError(message)
            } catch (callbackError: Error) {
                if (callbackError !== error) error.addSuppressed(callbackError)
            } catch (_: Exception) {
                // The original fatal owner error remains authoritative.
            }
        }
    }

    private fun joinThreadUntil(thread: Thread, deadlineNanos: Long) {
        val remainingNanos = deadlineNanos - System.nanoTime()
        if (remainingNanos <= 0L) return
        val millis = remainingNanos / 1_000_000L
        val nanos = (remainingNanos % 1_000_000L).toInt()
        try {
            thread.join(millis, nanos)
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
        }
    }

}

private data class PlaybackAudioRecordHandle(
    val record: AudioRecord,
    val routingListener: AudioRouting.OnRoutingChangedListener,
    val recordingCallback: AudioManager.AudioRecordingCallback?,
    val routedDeviceId: Int?,
    val sessionGeneration: Long
)

private data class PlaybackModeChangedRegistration(
    val listener: AudioManager.OnModeChangedListener,
    val sessionGeneration: Long
)

internal class PcmFrameByteAccumulator(private val frameSizeBytes: Int) {
    init {
        require(frameSizeBytes > 0) { "PCM frame size must be positive" }
    }

    private val pendingBytes = ByteArray((frameSizeBytes - 1).coerceAtLeast(0))
    private var pendingByteCount = 0
    private var captureGeneration = 0L

    fun append(
        source: ByteArray,
        length: Int,
        captureGeneration: Long,
        destination: ByteArray
    ): Int {
        if (captureGeneration <= 0L) {
            reset()
            return 0
        }
        if (this.captureGeneration != captureGeneration) {
            reset()
            this.captureGeneration = captureGeneration
        }

        val sourceLength = length.coerceIn(0, source.size)
        val totalLength = pendingByteCount + sourceLength
        require(destination.size >= totalLength) {
            "PCM frame accumulator destination is too small"
        }
        pendingBytes.copyInto(destination, 0, 0, pendingByteCount)
        source.copyInto(destination, pendingByteCount, 0, sourceLength)

        val alignedLength = totalLength - totalLength % frameSizeBytes
        pendingByteCount = totalLength - alignedLength
        if (pendingByteCount > 0) {
            destination.copyInto(
                pendingBytes,
                destinationOffset = 0,
                startIndex = alignedLength,
                endIndex = totalLength
            )
        }
        return alignedLength
    }

    fun reset(): Int {
        val discardedBytes = pendingByteCount
        pendingByteCount = 0
        captureGeneration = 0L
        return discardedBytes
    }

    fun pendingByteCount(): Int = pendingByteCount
}

internal class PcmByteRingBuffer(capacityBytes: Int, private val frameSizeBytes: Int) {
    init {
        require(frameSizeBytes > 0) { "PCM frame size must be positive" }
        require(capacityBytes >= frameSizeBytes) { "PCM ring capacity must contain at least one frame" }
    }

    private val buffer = ByteArray(capacityBytes - capacityBytes % frameSizeBytes)
    private var readIndex = 0
    private var writeIndex = 0
    private var bufferedBytes = 0

    @Synchronized
    fun write(source: ByteArray, length: Int): Int {
        var alignedLength = length.coerceIn(0, source.size)
        alignedLength -= alignedLength % frameSizeBytes
        if (alignedLength == 0) {
            return 0
        }

        var discardedBytes = 0
        var sourceOffset = 0
        if (alignedLength >= buffer.size) {
            discardedBytes = bufferedBytes + alignedLength - buffer.size
            sourceOffset = alignedLength - buffer.size
            alignedLength = buffer.size
            readIndex = 0
            writeIndex = 0
            bufferedBytes = 0
        } else {
            val overflowBytes = (bufferedBytes + alignedLength - buffer.size).coerceAtLeast(0)
            if (overflowBytes > 0) {
                discard(overflowBytes)
                discardedBytes += overflowBytes
            }
        }

        copyIntoRing(source, sourceOffset, alignedLength)
        bufferedBytes += alignedLength
        return discardedBytes
    }

    @Synchronized
    fun read(destination: ByteArray, length: Int): Int {
        return readLocked(destination, length)
    }

    @Synchronized
    fun readZeroPadded(destination: ByteArray, length: Int): Int {
        val alignedRequestedBytes = minOf(length.coerceAtLeast(0), destination.size)
            .let { it - it % frameSizeBytes }
        if (alignedRequestedBytes == 0) {
            return 0
        }
        destination.fill(0, 0, alignedRequestedBytes)
        return readLocked(destination, alignedRequestedBytes)
    }

    private fun readLocked(destination: ByteArray, length: Int): Int {
        var bytesToRead = minOf(length.coerceAtLeast(0), destination.size, bufferedBytes)
        bytesToRead -= bytesToRead % frameSizeBytes
        if (bytesToRead == 0) {
            return 0
        }
        val firstLength = minOf(bytesToRead, buffer.size - readIndex)
        buffer.copyInto(destination, 0, readIndex, readIndex + firstLength)
        val remainingLength = bytesToRead - firstLength
        if (remainingLength > 0) {
            buffer.copyInto(destination, firstLength, 0, remainingLength)
        }
        readIndex = (readIndex + bytesToRead) % buffer.size
        bufferedBytes -= bytesToRead
        return bytesToRead
    }

    @Synchronized
    fun trimTo(maxBytes: Int): Int {
        val alignedMaxBytes = maxBytes.coerceAtLeast(0).let { it - it % frameSizeBytes }
        val bytesToDiscard = (bufferedBytes - alignedMaxBytes).coerceAtLeast(0)
        discard(bytesToDiscard)
        return bytesToDiscard
    }

    @Synchronized
    fun sizeBytes(): Int = bufferedBytes

    @Synchronized
    fun clear() {
        clearLocked()
    }

    @Synchronized
    fun clearAndGetDiscardedBytes(): Int {
        val discardedBytes = bufferedBytes
        clearLocked()
        return discardedBytes
    }

    private fun clearLocked() {
        readIndex = 0
        writeIndex = 0
        bufferedBytes = 0
    }

    private fun copyIntoRing(source: ByteArray, sourceOffset: Int, length: Int) {
        val firstLength = minOf(length, buffer.size - writeIndex)
        source.copyInto(buffer, writeIndex, sourceOffset, sourceOffset + firstLength)
        val remainingLength = length - firstLength
        if (remainingLength > 0) {
            source.copyInto(buffer, 0, sourceOffset + firstLength, sourceOffset + length)
        }
        writeIndex = (writeIndex + length) % buffer.size
    }

    private fun discard(length: Int) {
        val alignedLength = minOf(length - length % frameSizeBytes, bufferedBytes)
        if (alignedLength <= 0) {
            return
        }
        readIndex = (readIndex + alignedLength) % buffer.size
        bufferedBytes -= alignedLength
    }
}
