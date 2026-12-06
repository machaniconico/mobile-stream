package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Test

class MediaProjectionServiceCommandPolicyTest {
    @Test
    fun `null restart intent is rejected even if stale state claims a publisher`() {
        assertEquals(
            AndroidMediaProjectionServiceCommand.REJECT_PROCESS_RESTART,
            resolveAndroidMediaProjectionServiceCommand(
                action = null,
                isRetry = false,
                hasActivePublisher = true
            )
        )
    }

    @Test
    fun `retry delivery is rejected even when it repeats a valid start action`() {
        assertEquals(
            AndroidMediaProjectionServiceCommand.REJECT_PROCESS_RESTART,
            resolveAndroidMediaProjectionServiceCommand(
                action = AndroidMediaProjectionServiceActions.START_STREAM,
                isRetry = true,
                hasActivePublisher = false
            )
        )
    }

    @Test
    fun `start and stop commands do not require an existing publisher`() {
        assertEquals(
            AndroidMediaProjectionServiceCommand.START_STREAM,
            resolveAndroidMediaProjectionServiceCommand(
                AndroidMediaProjectionServiceActions.START_STREAM,
                isRetry = false,
                hasActivePublisher = false
            )
        )
        assertEquals(
            AndroidMediaProjectionServiceCommand.STOP_STREAM,
            resolveAndroidMediaProjectionServiceCommand(
                AndroidMediaProjectionServiceActions.STOP_STREAM,
                isRetry = false,
                hasActivePublisher = false
            )
        )
    }

    @Test
    fun `publisher commands are accepted only while a publisher exists`() {
        val commands = listOf(
            AndroidMediaProjectionServiceActions.RECONNECT_STREAM to AndroidMediaProjectionServiceCommand.RECONNECT_STREAM,
            AndroidMediaProjectionServiceActions.UPDATE_QUALITY to AndroidMediaProjectionServiceCommand.UPDATE_QUALITY,
            AndroidMediaProjectionServiceActions.UPDATE_SCENE to AndroidMediaProjectionServiceCommand.UPDATE_SCENE
        )

        commands.forEach { (action, expected) ->
            assertEquals(
                expected,
                resolveAndroidMediaProjectionServiceCommand(action, isRetry = false, hasActivePublisher = true)
            )
            assertEquals(
                AndroidMediaProjectionServiceCommand.REJECT_MISSING_PUBLISHER,
                resolveAndroidMediaProjectionServiceCommand(action, isRetry = false, hasActivePublisher = false)
            )
        }
    }

    @Test
    fun `blank and unknown actions are rejected`() {
        listOf("", "com.mobilelivecaster.streaming.UNKNOWN").forEach { action ->
            assertEquals(
                AndroidMediaProjectionServiceCommand.REJECT_UNKNOWN_ACTION,
                resolveAndroidMediaProjectionServiceCommand(action, isRetry = false, hasActivePublisher = false)
            )
        }
    }
}
