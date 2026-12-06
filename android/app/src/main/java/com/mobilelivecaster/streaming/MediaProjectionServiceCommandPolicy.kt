package com.mobilelivecaster.streaming

internal object AndroidMediaProjectionServiceActions {
    const val START_STREAM = "com.mobilelivecaster.streaming.START_STREAM"
    const val STOP_STREAM = "com.mobilelivecaster.streaming.STOP_STREAM"
    const val RECONNECT_STREAM = "com.mobilelivecaster.streaming.RECONNECT_STREAM"
    const val UPDATE_QUALITY = "com.mobilelivecaster.streaming.UPDATE_QUALITY"
    const val UPDATE_SCENE = "com.mobilelivecaster.streaming.UPDATE_SCENE"
}

internal enum class AndroidMediaProjectionServiceCommand {
    START_STREAM,
    STOP_STREAM,
    RECONNECT_STREAM,
    UPDATE_QUALITY,
    UPDATE_SCENE,
    REJECT_PROCESS_RESTART,
    REJECT_MISSING_PUBLISHER,
    REJECT_UNKNOWN_ACTION
}

internal fun resolveAndroidMediaProjectionServiceCommand(
    action: String?,
    isRetry: Boolean,
    hasActivePublisher: Boolean
): AndroidMediaProjectionServiceCommand = when {
    isRetry -> AndroidMediaProjectionServiceCommand.REJECT_PROCESS_RESTART
    action == null -> AndroidMediaProjectionServiceCommand.REJECT_PROCESS_RESTART
    action == AndroidMediaProjectionServiceActions.START_STREAM -> AndroidMediaProjectionServiceCommand.START_STREAM
    action == AndroidMediaProjectionServiceActions.STOP_STREAM -> AndroidMediaProjectionServiceCommand.STOP_STREAM
    action == AndroidMediaProjectionServiceActions.RECONNECT_STREAM -> if (hasActivePublisher) {
        AndroidMediaProjectionServiceCommand.RECONNECT_STREAM
    } else {
        AndroidMediaProjectionServiceCommand.REJECT_MISSING_PUBLISHER
    }
    action == AndroidMediaProjectionServiceActions.UPDATE_QUALITY -> if (hasActivePublisher) {
        AndroidMediaProjectionServiceCommand.UPDATE_QUALITY
    } else {
        AndroidMediaProjectionServiceCommand.REJECT_MISSING_PUBLISHER
    }
    action == AndroidMediaProjectionServiceActions.UPDATE_SCENE -> if (hasActivePublisher) {
        AndroidMediaProjectionServiceCommand.UPDATE_SCENE
    } else {
        AndroidMediaProjectionServiceCommand.REJECT_MISSING_PUBLISHER
    }
    else -> AndroidMediaProjectionServiceCommand.REJECT_UNKNOWN_ACTION
}
