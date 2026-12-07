package com.mobilelivecaster.streaming

import java.util.concurrent.ScheduledFuture
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit

internal enum class AndroidMediaProjectionControlCommand {
    STOP_STREAM,
    RECONNECT_STREAM,
    UPDATE_QUALITY,
    UPDATE_SCENE
}

internal data class AndroidMediaProjectionCommandBusToken(val generation: Long)

internal data class AndroidMediaProjectionControlSettlement(
    val completed: Boolean,
    val code: String = "",
    val message: String = ""
)

internal class AndroidMediaProjectionControlRequest(
    val command: AndroidMediaProjectionControlCommand,
    val preparationGeneration: Long,
    val qualityUpdate: AndroidLiveQualityUpdateTarget? = null,
    val sceneUpdate: AndroidLiveSceneUpdateTarget? = null,
    private val timeoutMillis: Long = DEFAULT_TIMEOUT_MILLIS,
    private val completion: () -> Unit,
    private val rejection: (String, String) -> Unit
) {
    private val settlementLock = Any()
    private var settled = false
    private var serviceDeliveryClaimed = false
    private var settlementListener: (() -> Unit)? = null
    private var outcomeListener: ((AndroidMediaProjectionControlSettlement) -> Unit)? = null
    private var timeoutFuture: ScheduledFuture<*>? = null

    init {
        require(timeoutMillis > 0L) { "Android service command timeout must be positive" }
        require((command == AndroidMediaProjectionControlCommand.UPDATE_QUALITY) == (qualityUpdate != null)) {
            "Android quality commands must carry their exact quality update target"
        }
        require(qualityUpdate == null || qualityUpdate.preparationGeneration == preparationGeneration) {
            "Android quality command preparation generation does not match its target"
        }
        require((command == AndroidMediaProjectionControlCommand.UPDATE_SCENE) == (sceneUpdate != null)) {
            "Android scene commands must carry their exact scene update target"
        }
        require(sceneUpdate == null || sceneUpdate.preparationGeneration == preparationGeneration) {
            "Android scene command preparation generation does not match its target"
        }
    }

    fun complete(): Boolean = settle(
        outcome = AndroidMediaProjectionControlSettlement(completed = true),
        callback = completion
    )

    fun completeIf(commit: () -> Boolean): Boolean = completeIf(commit, afterCommit = {})

    fun completeIf(
        commit: () -> Boolean,
        afterCommit: () -> Unit
    ): Boolean {
        val callbacks = synchronized(settlementLock) {
            if (settled || !commit()) return false
            claimConditionalCompletionLocked(afterCommit)
        }
        callbacks()
        return true
    }

    fun reject(code: String, message: String): Boolean = settle(
        outcome = AndroidMediaProjectionControlSettlement(
            completed = false,
            code = code,
            message = message
        )
    ) { rejection(code, message) }

    fun isSettled(): Boolean = synchronized(settlementLock) { settled }

    internal fun runIfPending(operation: () -> Boolean): Boolean = synchronized(settlementLock) {
        !settled && operation()
    }

    internal fun claimServiceDelivery(): Boolean = synchronized(settlementLock) {
        if (serviceDeliveryClaimed) return false
        if (settled && command != AndroidMediaProjectionControlCommand.STOP_STREAM) return false
        serviceDeliveryClaimed = true
        true
    }

    internal fun attachSettlementListener(listener: () -> Unit) {
        synchronized(settlementLock) {
            check(settlementListener == null) { "Android service command was dispatched more than once" }
            check(!settled) { "Android service command was settled before dispatch" }
            settlementListener = listener
        }
    }

    internal fun attachOutcomeListener(listener: (AndroidMediaProjectionControlSettlement) -> Unit): Boolean =
        synchronized(settlementLock) {
            check(outcomeListener == null) { "Android service command outcome listener was attached more than once" }
            if (settled) return@synchronized false
            outcomeListener = listener
            true
        }

    internal fun startTimeout() {
        val future = timeoutExecutor.schedule(
            {
                val (code, message) = when (command) {
                    AndroidMediaProjectionControlCommand.UPDATE_QUALITY ->
                        "quality_update_timeout" to "Timed out waiting for the Android video encoder to apply the quality update"
                    AndroidMediaProjectionControlCommand.UPDATE_SCENE ->
                        "scene_update_timeout" to "Timed out waiting for the Android compositor to apply the scene update"
                    else ->
                        "service_command_timeout" to "Timed out waiting for the Android streaming service command"
                }
                reject(code, message)
            },
            timeoutMillis,
            TimeUnit.MILLISECONDS
        )
        synchronized(settlementLock) {
            if (settled) {
                future.cancel(false)
            } else {
                timeoutFuture = future
            }
        }
    }

    private fun settle(
        outcome: AndroidMediaProjectionControlSettlement,
        callback: () -> Unit
    ): Boolean {
        val callbacks = synchronized(settlementLock) {
            if (settled) return false
            claimSettlementLocked(outcome, callback)
        }
        callbacks()
        return true
    }

    private fun claimSettlementLocked(
        outcome: AndroidMediaProjectionControlSettlement,
        callback: () -> Unit
    ): () -> Unit {
        settled = true
        timeoutFuture?.cancel(false)
        timeoutFuture = null
        val listener = settlementListener
        val outcomeCallback = outcomeListener
        return {
            try {
                listener?.invoke()
            } finally {
                try {
                    outcomeCallback?.invoke(outcome)
                } finally {
                    callback()
                }
            }
        }
    }

    private fun claimConditionalCompletionLocked(afterCommit: () -> Unit): () -> Unit {
        settled = true
        timeoutFuture?.cancel(false)
        timeoutFuture = null
        val listener = settlementListener
        val outcomeCallback = outcomeListener
        val success = AndroidMediaProjectionControlSettlement(completed = true)
        val failure = afterCommitFailureSettlement()
        return {
            try {
                listener?.invoke()
            } finally {
                try {
                    afterCommit()
                } catch (error: Throwable) {
                    invokeFailureCallback(error) { outcomeCallback?.invoke(failure) }
                    invokeFailureCallback(error) { rejection(failure.code, failure.message) }
                    throw error
                }
                try {
                    outcomeCallback?.invoke(success)
                } finally {
                    completion()
                }
            }
        }
    }

    private fun afterCommitFailureSettlement(): AndroidMediaProjectionControlSettlement {
        val (code, message) = when (command) {
            AndroidMediaProjectionControlCommand.UPDATE_QUALITY ->
                "quality_update_state_refresh_failed" to
                    "Android applied the video bitrate but could not refresh the native quality state"
            AndroidMediaProjectionControlCommand.UPDATE_SCENE ->
                "scene_update_state_refresh_failed" to
                    "Android applied the scene but could not refresh the native composition state"
            else ->
                "service_command_state_refresh_failed" to
                    "Android applied the service command but could not refresh its native state"
        }
        return AndroidMediaProjectionControlSettlement(
            completed = false,
            code = code,
            message = message
        )
    }

    private fun invokeFailureCallback(primary: Throwable, callback: () -> Unit) {
        try {
            callback()
        } catch (callbackError: Throwable) {
            if (callbackError !== primary) primary.addSuppressed(callbackError)
        }
    }

    private companion object {
        const val DEFAULT_TIMEOUT_MILLIS = 8_000L

        val timeoutExecutor = ScheduledThreadPoolExecutor(1) { runnable ->
            Thread(runnable, "MLC-ServiceCommandTimeout").apply { isDaemon = true }
        }.apply {
            removeOnCancelPolicy = true
            executeExistingDelayedTasksAfterShutdownPolicy = false
        }
    }
}

internal object AndroidMediaProjectionServiceCommandBus {
    private data class Registration(
        val token: AndroidMediaProjectionCommandBusToken,
        val handler: (AndroidMediaProjectionCommandBusToken, AndroidMediaProjectionControlRequest) -> Unit,
        val pending: MutableSet<AndroidMediaProjectionControlRequest> = mutableSetOf()
    )

    private var generation = 0L
    private var registration: Registration? = null

    fun register(
        handler: (AndroidMediaProjectionCommandBusToken, AndroidMediaProjectionControlRequest) -> Unit
    ): AndroidMediaProjectionCommandBusToken {
        val staleRequests: List<AndroidMediaProjectionControlRequest>
        val token: AndroidMediaProjectionCommandBusToken
        synchronized(this) {
            staleRequests = registration?.pending?.toList().orEmpty()
            generation = if (generation == Long.MAX_VALUE) 1L else generation + 1L
            token = AndroidMediaProjectionCommandBusToken(generation)
            registration = Registration(token = token, handler = handler)
        }
        rejectRequests(staleRequests, "service_replaced", "Android streaming service was replaced")
        return token
    }

    fun unregister(token: AndroidMediaProjectionCommandBusToken) {
        val pendingRequests: List<AndroidMediaProjectionControlRequest>
        synchronized(this) {
            val current = registration
            if (current?.token != token) return
            pendingRequests = current.pending.toList()
            registration = null
        }
        rejectRequests(pendingRequests, "service_unavailable", "Android streaming service stopped before the command completed")
    }

    fun dispatch(request: AndroidMediaProjectionControlRequest): Boolean {
        val supersededRequests: List<AndroidMediaProjectionControlRequest>
        val target = synchronized(this) {
            val current = registration ?: return false
            supersededRequests = when (request.command) {
                AndroidMediaProjectionControlCommand.UPDATE_QUALITY,
                AndroidMediaProjectionControlCommand.UPDATE_SCENE ->
                    current.pending.filter { it.command == request.command }
                else -> emptyList()
            }
            request.attachSettlementListener {
                synchronized(this) {
                    current.pending.remove(request)
                }
            }
            current.pending += request
            current
        }
        when (request.command) {
            AndroidMediaProjectionControlCommand.UPDATE_QUALITY -> rejectRequests(
                supersededRequests,
                "quality_update_superseded",
                "Android live quality update was superseded by a newer request"
            )
            AndroidMediaProjectionControlCommand.UPDATE_SCENE -> rejectRequests(
                supersededRequests,
                "scene_update_superseded",
                "Android live scene update was superseded by a newer request"
            )
            else -> Unit
        }
        request.startTimeout()
        if (request.isSettled() && request.command != AndroidMediaProjectionControlCommand.STOP_STREAM) return true
        try {
            target.handler(target.token, request)
        } catch (_: Throwable) {
            request.reject("service_command_failed", "Android streaming service could not accept the command")
        }
        return true
    }

    @Synchronized
    fun isCurrent(token: AndroidMediaProjectionCommandBusToken): Boolean = registration?.token == token

    private fun rejectRequests(
        requests: List<AndroidMediaProjectionControlRequest>,
        code: String,
        message: String
    ) {
        requests.forEach { request -> request.reject(code, message) }
    }
}
