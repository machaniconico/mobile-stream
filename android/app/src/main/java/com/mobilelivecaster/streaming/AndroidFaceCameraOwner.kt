package com.mobilelivecaster.streaming

import java.util.concurrent.atomic.AtomicReference

/** A rebuilt RN module cannot start Camera2 while its predecessor is still draining. */
internal class AndroidFaceModuleGate {
    private val owner = AtomicReference<Any?>(null)

    fun acquire(client: Any): Boolean = owner.get() === client || owner.compareAndSet(null, client)

    fun canConfirmStop(client: Any): Boolean = owner.get().let { it == null || it === client }

    fun release(client: Any) {
        owner.compareAndSet(client, null)
    }
}

/** All commands and platform callbacks are delivered on the same camera handler. */
internal class AndroidFaceCameraOwner<D : Any, F : Any>(private val driver: Driver<D>) {
    interface Driver<D : Any> {
        fun hasPermission(): Boolean
        fun requestPermission(prompt: Long)
        fun open(run: Long)
        fun configure(run: Long, device: D)
        fun retire(run: Long)
        fun close(run: Long, device: D)
        fun release(run: Long)
    }

    sealed interface StartResult {
        data object Started : StartResult
        data object Cancelled : StartResult
        data class Failed(val code: String, val error: Throwable? = null) : StartResult
    }

    private enum class Phase { PERMISSION, OPENING, CONFIGURING, RUNNING, CLOSING }

    private class Run<D : Any, F : Any>(
        val id: Long,
        val starts: MutableList<(StartResult) -> Unit>
    ) {
        var phase = Phase.PERMISSION
        var device: D? = null
        var closeIssued = false
        var frame: F? = null
        val stops = mutableListOf<() -> Unit>()
    }

    private var sequence = 0L
    private var current: Run<D, F>? = null
    private var pendingPrompt: Long? = null
    private val queuedStarts = mutableListOf<(StartResult) -> Unit>()

    fun start(complete: (StartResult) -> Unit) {
        val run = current
        when (run?.phase) {
            null -> begin(mutableListOf(complete))
            Phase.RUNNING -> complete(StartResult.Started)
            Phase.CLOSING -> queuedStarts += complete
            else -> run.starts += complete
        }
    }

    fun stop(complete: () -> Unit) {
        val cancelled = queuedStarts.toList()
        queuedStarts.clear()
        cancelled.forEach { it(StartResult.Cancelled) }

        val run = current
        if (run == null) {
            complete()
            return
        }
        run.stops += complete
        when (run.phase) {
            Phase.PERMISSION -> {
                run.phase = Phase.CLOSING
                settleStarts(run, StartResult.Cancelled)
                finishClose(run)
            }
            Phase.CLOSING -> Unit
            else -> retire(run, StartResult.Cancelled)
        }
    }

    fun permissionResult(prompt: Long, failure: StartResult.Failed? = null) {
        if (pendingPrompt != prompt) return
        pendingPrompt = null
        val run = current?.takeIf { it.phase == Phase.PERMISSION } ?: return
        if (failure == null && driver.hasPermission()) {
            submitOpen(run)
        } else {
            run.phase = Phase.CLOSING
            settleStarts(run, failure ?: StartResult.Failed("camera_permission_missing"))
            finishClose(run)
        }
    }

    fun deviceOpened(run: Long, device: D) {
        val active = current?.takeIf { it.id == run }
        when {
            active == null -> driver.close(run, device)
            active.device === device -> Unit
            active.phase == Phase.OPENING -> {
                active.device = device
                active.phase = Phase.CONFIGURING
                try {
                    driver.configure(run, device)
                } catch (error: Throwable) {
                    setupFailed(run, device, error)
                }
            }
            active.phase == Phase.CLOSING && active.device == null -> {
                active.device = device
                closeDevice(active)
            }
            else -> driver.close(run, device)
        }
    }

    fun canConfigure(run: Long, device: D): Boolean =
        current?.let { it.id == run && it.device === device && it.phase == Phase.CONFIGURING } == true

    fun captureReady(run: Long, device: D) {
        if (!canConfigure(run, device)) return
        val active = checkNotNull(current)
        active.phase = Phase.RUNNING
        settleStarts(active, StartResult.Started)
    }

    fun setupFailed(run: Long, device: D, error: Throwable) {
        if (canConfigure(run, device)) retire(checkNotNull(current), failedStart(error))
    }

    fun deviceFailed(run: Long, device: D, error: Throwable) {
        val active = current?.takeIf { it.id == run && it.phase != Phase.PERMISSION }
        if (active == null || (active.device != null && active.device !== device)) {
            driver.close(run, device)
            return
        }
        active.device = device
        if (active.phase == Phase.CLOSING) closeDevice(active)
        else retire(active, failedStart(error))
    }

    fun deviceClosed(run: Long, device: D) {
        val active = current?.takeIf { it.id == run && it.device === device } ?: return
        if (active.phase != Phase.CLOSING) {
            active.phase = Phase.CLOSING
            active.frame = null
            driver.retire(run)
            settleStarts(active, failedStart(IllegalStateException("Face camera closed before it was ready")))
        }
        finishClose(active)
    }

    fun isRunning(run: Long): Boolean = current?.let { it.id == run && it.phase == Phase.RUNNING } == true

    fun publish(run: Long, frame: F): Boolean {
        if (!isRunning(run)) return false
        current?.frame = frame
        return true
    }

    fun readFrame(): F? = current?.frame

    private fun begin(starts: MutableList<(StartResult) -> Unit>) {
        val run = Run<D, F>(++sequence, starts)
        current = run
        if (pendingPrompt != null) return
        if (driver.hasPermission()) {
            submitOpen(run)
            return
        }
        val prompt = ++sequence
        pendingPrompt = prompt
        try {
            driver.requestPermission(prompt)
        } catch (error: Throwable) {
            permissionResult(prompt, StartResult.Failed("permission_activity_unavailable", error))
        }
    }

    private fun submitOpen(run: Run<D, F>) {
        run.phase = Phase.OPENING
        try {
            driver.open(run.id)
        } catch (error: Throwable) {
            retire(run, failedStart(error))
            if (run.device == null) finishClose(run)
        }
    }

    private fun retire(run: Run<D, F>, result: StartResult) {
        run.phase = Phase.CLOSING
        run.frame = null
        driver.retire(run.id)
        settleStarts(run, result)
        closeDevice(run)
    }

    private fun closeDevice(run: Run<D, F>) {
        val device = run.device ?: return
        if (run.closeIssued) return
        run.closeIssued = true
        driver.close(run.id, device)
    }

    private fun finishClose(run: Run<D, F>) {
        driver.release(run.id)
        current = null
        val next = queuedStarts.toMutableList()
        queuedStarts.clear()
        run.stops.forEach { it() }
        if (next.isNotEmpty()) begin(next)
    }

    private fun settleStarts(run: Run<D, F>, result: StartResult) {
        val completions = run.starts.toList()
        run.starts.clear()
        completions.forEach { it(result) }
    }

    private fun failedStart(error: Throwable) = StartResult.Failed("face_tracker_start_failed", error)
}

/** Keeps the detector and reader alive until the run's only acquired image is released. */
internal class AndroidFaceImageLease(private val releaseResources: () -> Unit) {
    private var busy = false
    private var retired = false
    private var deviceClosed = false
    private var released = false

    fun begin(): Boolean {
        if (busy || retired) return false
        busy = true
        return true
    }

    fun finish() {
        busy = false
        releaseIfReady()
    }

    fun retire() {
        retired = true
    }

    fun releaseAfterDeviceClose() {
        retire()
        deviceClosed = true
        releaseIfReady()
    }

    private fun releaseIfReady() {
        if (!deviceClosed || busy || released) return
        released = true
        releaseResources()
    }
}
