package com.mobilelivecaster.streaming

import android.speech.SpeechRecognizer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidCaptionRecognitionFailureActionTest {
    @Test
    fun `unsupported or unavailable languages and permission failure do not loop`() {
        listOf(
            SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED,
            SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE,
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS
        ).forEach { error ->
            val action = androidCaptionRecognitionFailureAction(error)
            assertNull(action.retryDelayMs)
            assertTrue(action.reportError)
        }
    }

    @Test
    fun `silence busy and client errors retain their silent retry delays`() {
        listOf(
            SpeechRecognizer.ERROR_NO_MATCH to 350L,
            SpeechRecognizer.ERROR_SPEECH_TIMEOUT to 350L,
            SpeechRecognizer.ERROR_RECOGNIZER_BUSY to 350L,
            SpeechRecognizer.ERROR_CLIENT to 500L
        ).forEach { (error, delay) ->
            val action = androidCaptionRecognitionFailureAction(error)
            assertEquals(delay, action.retryDelayMs)
            assertFalse(action.reportError)
        }
    }

    @Test
    fun `network disconnection and unknown errors are reported and retried`() {
        listOf(
            SpeechRecognizer.ERROR_NETWORK_TIMEOUT,
            SpeechRecognizer.ERROR_SERVER_DISCONNECTED,
            999
        ).forEach { error ->
            val action = androidCaptionRecognitionFailureAction(error)
            assertEquals(1_000L, action.retryDelayMs)
            assertTrue(action.reportError)
        }
    }
}
