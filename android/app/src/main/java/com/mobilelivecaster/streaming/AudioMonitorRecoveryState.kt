package com.mobilelivecaster.streaming

import android.os.SystemClock

internal data class AudioMonitorRecoveryRequest(
    val generation: Long,
    val reason: String
)

internal data class AudioMonitorRecoverySnapshot(
    val lifecycleEventCount: Long = 0L,
    val routeChangeCount: Long = 0L,
    val interruptionCount: Long = 0L,
    val recoveryCount: Long = 0L,
    val recoveryFailureCount: Long = 0L,
    val lastRecoveryReason: String = "",
    val lastRecoveryAt: Long = 0L,
    val suspended: Boolean = false
)

internal object AudioMonitorRouteLossPolicy {
    fun shouldStopAfterHeadphonesOnlyEnabled(
        monitorActive: Boolean,
        wasHeadphonesOnly: Boolean,
        headphonesOnly: Boolean,
        hasOutputTrack: Boolean,
        headphonesConnected: Boolean,
        routedToHeadphones: Boolean
    ): Boolean =
        monitorActive &&
            !wasHeadphonesOnly &&
            headphonesOnly &&
            hasOutputTrack &&
            (!headphonesConnected || !routedToHeadphones)

    fun shouldStopImmediately(
        monitorActive: Boolean,
        headphonesOnly: Boolean,
        removedDeviceIds: Set<Int>,
        preferredDeviceId: Int?,
        routedDeviceId: Int?,
        headphonesConnected: Boolean
    ): Boolean {
        if (!monitorActive || !headphonesOnly || removedDeviceIds.isEmpty()) {
            return false
        }
        return !headphonesConnected ||
            preferredDeviceId != null && preferredDeviceId in removedDeviceIds ||
            routedDeviceId != null && routedDeviceId in removedDeviceIds
    }
}

internal class MonitorWriteProgressWatchdog(
    private val monotonicNowMs: () -> Long = SystemClock::elapsedRealtime,
    private val stallTimeoutMs: Long = STALL_TIMEOUT_MS
) {
    companion object {
        const val STALL_TIMEOUT_MS = 1_000L
    }

    init {
        require(stallTimeoutMs > 0L) { "Monitor write stall timeout must be positive" }
    }

    private var armed = false
    private var zeroWriteStartedAtMs = 0L
    private var lastObservedPlayedFrames = 0L

    fun observeZeroWrite(playedFrames: Long): Boolean {
        val boundedPlayedFrames = playedFrames.coerceAtLeast(0L)
        val nowMs = monotonicNowMs()
        if (!armed) {
            armed = true
            zeroWriteStartedAtMs = nowMs
            lastObservedPlayedFrames = boundedPlayedFrames
            return false
        }
        if (boundedPlayedFrames != lastObservedPlayedFrames) {
            zeroWriteStartedAtMs = nowMs
            lastObservedPlayedFrames = boundedPlayedFrames
            return false
        }
        return nowMs - zeroWriteStartedAtMs >= stallTimeoutMs
    }

    fun reset() {
        armed = false
        zeroWriteStartedAtMs = 0L
        lastObservedPlayedFrames = 0L
    }
}

internal class MonitorPlaybackProgressWatchdog(
    private val monotonicNowMs: () -> Long = SystemClock::elapsedRealtime,
    private val stallTimeoutMs: Long = STALL_TIMEOUT_MS,
    private val minimumAcceptedFramesWithoutProgress: Long = 1L
) {
    companion object {
        const val STALL_TIMEOUT_MS = 3_000L
        private const val UNSET_TIME = Long.MIN_VALUE
    }

    init {
        require(stallTimeoutMs > 0L) { "Monitor playback stall timeout must be positive" }
        require(minimumAcceptedFramesWithoutProgress > 0L) {
            "Monitor playback evidence floor must be positive"
        }
    }

    private var playbackBaselineInitialized = false
    private var lastObservedPlayedFrames = 0L
    private var acceptedFramesWithoutProgress = 0L
    private var firstAcceptanceWithoutProgressAtMs = UNSET_TIME

    fun observe(
        playedFrames: Long,
        pendingFrames: Long,
        newlyAcceptedFrames: Long = 0L
    ): Boolean {
        if (pendingFrames <= 0L) {
            reset()
            return false
        }
        val boundedPlayedFrames = playedFrames.coerceAtLeast(0L)
        val nowMs = monotonicNowMs()
        if (!playbackBaselineInitialized) {
            playbackBaselineInitialized = true
            lastObservedPlayedFrames = boundedPlayedFrames
        } else if (boundedPlayedFrames > lastObservedPlayedFrames) {
            lastObservedPlayedFrames = boundedPlayedFrames
            acceptedFramesWithoutProgress = 0L
            firstAcceptanceWithoutProgressAtMs = UNSET_TIME
        } else if (boundedPlayedFrames < lastObservedPlayedFrames) {
            // Same-track queue flushes rebase the tracker without proving playback progress.
            lastObservedPlayedFrames = boundedPlayedFrames
        }

        val boundedAcceptedFrames = newlyAcceptedFrames.coerceAtLeast(0L)
        if (boundedAcceptedFrames > 0L) {
            if (firstAcceptanceWithoutProgressAtMs == UNSET_TIME) {
                firstAcceptanceWithoutProgressAtMs = nowMs
            }
            acceptedFramesWithoutProgress = saturatingAdd(
                acceptedFramesWithoutProgress,
                boundedAcceptedFrames
            )
        }
        return firstAcceptanceWithoutProgressAtMs != UNSET_TIME &&
            acceptedFramesWithoutProgress >= minimumAcceptedFramesWithoutProgress &&
            nowMs - firstAcceptanceWithoutProgressAtMs >= stallTimeoutMs
    }

    fun rebasePlayback(playedFrames: Long) {
        playbackBaselineInitialized = true
        lastObservedPlayedFrames = playedFrames.coerceAtLeast(0L)
    }

    fun reset() {
        playbackBaselineInitialized = false
        lastObservedPlayedFrames = 0L
        acceptedFramesWithoutProgress = 0L
        firstAcceptanceWithoutProgressAtMs = UNSET_TIME
    }

    private fun saturatingAdd(left: Long, right: Long): Long =
        if (Long.MAX_VALUE - left < right) Long.MAX_VALUE else left + right
}

internal class AudioMonitorRecoveryState(
    private val wallClockMs: () -> Long = System::currentTimeMillis
) {
    private enum class Trigger {
        ROUTE_CHANGE,
        INTERRUPTION
    }

    private var active = false
    private var released = false
    private var initialDeviceIds = emptySet<Int>()
    private var nextGeneration = 0L
    private var pendingRecovery: AudioMonitorRecoveryRequest? = null
    private var pendingTrigger: Trigger? = null
    private var lifecycleEventCount = 0L
    private var routeChangeCount = 0L
    private var interruptionCount = 0L
    private var recoveryCount = 0L
    private var recoveryFailureCount = 0L
    private var lastRecoveryReason = ""
    private var lastRecoveryAt = 0L
    private var suspended = false

    @Synchronized
    fun activate(connectedDeviceIds: Set<Int>) {
        if (active || released) {
            return
        }
        active = true
        initialDeviceIds = connectedDeviceIds.toSet()
        pendingRecovery = null
        pendingTrigger = null
        suspended = false
    }

    @Synchronized
    fun deactivate() {
        if (!active) {
            return
        }
        active = false
        initialDeviceIds = emptySet()
        pendingRecovery = null
        pendingTrigger = null
        suspended = false
    }

    @Synchronized
    fun release() {
        if (released) {
            return
        }
        released = true
        active = false
        initialDeviceIds = emptySet()
        pendingRecovery = null
        pendingTrigger = null
        suspended = false
    }

    @Synchronized
    fun recordAudioDevicesAdded(deviceIds: Set<Int>): AudioMonitorRecoveryRequest? {
        if (!active || deviceIds.isEmpty()) {
            return null
        }
        if (initialDeviceIds.isNotEmpty()) {
            val unexpectedDeviceIds = deviceIds - initialDeviceIds
            initialDeviceIds = initialDeviceIds - deviceIds
            if (unexpectedDeviceIds.isEmpty()) {
                return null
            }
            initialDeviceIds = emptySet()
        }
        return requestRouteRecovery("audio-device-added")
    }

    @Synchronized
    fun recordAudioDevicesRemoved(deviceIds: Set<Int>): AudioMonitorRecoveryRequest? {
        if (!active || deviceIds.isEmpty()) {
            return null
        }
        initialDeviceIds = emptySet()
        return requestRouteRecovery("audio-device-removed")
    }

    @Synchronized
    fun recordObservedOutputDeviceChange(
        reason: String = "output-device-changed"
    ): AudioMonitorRecoveryRequest? {
        if (!active) {
            return null
        }
        if (pendingRecovery != null && pendingTrigger == Trigger.ROUTE_CHANGE) {
            return pendingRecovery
        }
        return requestRouteRecovery(reason)
    }

    @Synchronized
    fun recordInterruption(reason: String): AudioMonitorRecoveryRequest? {
        if (!active) {
            return null
        }
        if (pendingRecovery != null) {
            return pendingRecovery
        }
        lifecycleEventCount += 1L
        interruptionCount += 1L
        return requestRecovery(reason, Trigger.INTERRUPTION)
    }

    @Synchronized
    fun pendingRecovery(): AudioMonitorRecoveryRequest? = pendingRecovery

    @Synchronized
    fun recordRecoverySuccess(request: AudioMonitorRecoveryRequest): Boolean {
        if (!active || pendingRecovery?.generation != request.generation) {
            return false
        }
        recoveryCount += 1L
        lastRecoveryReason = request.reason
        lastRecoveryAt = wallClockMs()
        pendingRecovery = null
        pendingTrigger = null
        suspended = false
        return true
    }

    @Synchronized
    fun recordRecoveryFailure(request: AudioMonitorRecoveryRequest): Boolean {
        if (!active || pendingRecovery?.generation != request.generation) {
            return false
        }
        recoveryFailureCount += 1L
        lastRecoveryReason = request.reason
        lastRecoveryAt = wallClockMs()
        suspended = true
        return true
    }

    @Synchronized
    fun markUnavailable() {
        if (active) {
            suspended = true
        }
    }

    @Synchronized
    fun markAvailableWithoutRecovery() {
        if (active && pendingRecovery == null) {
            suspended = false
        }
    }

    @Synchronized
    fun snapshot(): AudioMonitorRecoverySnapshot = AudioMonitorRecoverySnapshot(
        lifecycleEventCount = lifecycleEventCount,
        routeChangeCount = routeChangeCount,
        interruptionCount = interruptionCount,
        recoveryCount = recoveryCount,
        recoveryFailureCount = recoveryFailureCount,
        lastRecoveryReason = lastRecoveryReason,
        lastRecoveryAt = lastRecoveryAt,
        suspended = suspended
    )

    private fun requestRouteRecovery(reason: String): AudioMonitorRecoveryRequest {
        lifecycleEventCount += 1L
        routeChangeCount += 1L
        return requestRecovery(reason, Trigger.ROUTE_CHANGE)
    }

    private fun requestRecovery(reason: String, trigger: Trigger): AudioMonitorRecoveryRequest {
        nextGeneration += 1L
        return AudioMonitorRecoveryRequest(nextGeneration, reason).also { request ->
            pendingRecovery = request
            pendingTrigger = trigger
            suspended = true
        }
    }
}
