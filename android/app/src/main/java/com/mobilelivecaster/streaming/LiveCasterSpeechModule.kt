package com.mobilelivecaster.streaming

import android.media.AudioAttributes
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.module.annotations.ReactModule
import java.util.Locale
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

@ReactModule(name = LiveCasterSpeechModule.NAME)
class LiveCasterSpeechModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext),
    TextToSpeech.OnInitListener {

    companion object {
        const val NAME = "LiveCasterSpeech"
        const val MAX_PENDING_UTTERANCES = 24
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val invalidated = AtomicBoolean(false)
    private val utteranceProgressListener = object : UtteranceProgressListener() {
        override fun onStart(utteranceId: String?) = Unit

        override fun onDone(utteranceId: String?) {
            resolveUtterance(utteranceId, true)
        }

        @Deprecated("Deprecated in Java")
        override fun onError(utteranceId: String?) {
            resolveUtterance(utteranceId, false)
        }

        override fun onError(utteranceId: String?, errorCode: Int) {
            resolveUtterance(utteranceId, false)
        }
    }
    private val pendingPromises = mutableMapOf<String, Promise>()
    private val pendingRequests = mutableListOf<SpeechRequest>()
    private var textToSpeech: TextToSpeech? = null
    private var ready = false
    private var initializationFinished = false

    init {
        textToSpeech = TextToSpeech(reactContext, this)
    }

    override fun getName(): String = NAME

    override fun initialize() {
        super.initialize()
        performOnMain {
            if (invalidated.get()) return@performOnMain
            textToSpeech?.setOnUtteranceProgressListener(utteranceProgressListener)
        }
    }

    override fun invalidate() {
        invalidated.set(true)
        performOnMain {
            clearPendingSpeech()
            textToSpeech?.stop()
            textToSpeech?.shutdown()
            textToSpeech = null
            ready = false
            initializationFinished = true
        }
        super.invalidate()
    }

    override fun onInit(status: Int) {
        performOnMain {
            if (invalidated.get()) return@performOnMain
            initializationFinished = true
            ready = status == TextToSpeech.SUCCESS
            if (ready) {
                textToSpeech?.setOnUtteranceProgressListener(utteranceProgressListener)
                textToSpeech?.language = Locale.getDefault()
                textToSpeech?.setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build()
                )
                val requests = pendingRequests.toList()
                pendingRequests.clear()
                requests.forEach { request ->
                    speakNow(request.text, request.rate, request.pitch, request.volume, request.promise)
                }
            } else {
                pendingRequests.forEach { request ->
                    request.promise.reject("speech_not_ready", "Text-to-speech engine is not available")
                }
                pendingRequests.clear()
            }
        }
    }

    @ReactMethod
    fun speak(text: String, rate: Double, pitch: Double, volume: Double, promise: Promise) {
        val request = SpeechRequest(text, rate, pitch, volume, promise)
        performOnMain {
            if (invalidated.get()) {
                promise.reject("speech_not_ready", "Text-to-speech engine is not ready")
                return@performOnMain
            }
            if (pendingRequests.size + pendingPromises.size >= MAX_PENDING_UTTERANCES) {
                promise.reject("speech_queue_full", "Text-to-speech queue is full")
                return@performOnMain
            }
            if (!ready) {
                if (initializationFinished) {
                    promise.reject("speech_not_ready", "Text-to-speech engine is not available")
                } else {
                    pendingRequests.add(request)
                }
                return@performOnMain
            }
            speakNow(request.text, request.rate, request.pitch, request.volume, request.promise)
        }
    }

    @ReactMethod
    fun stop(promise: Promise) {
        performOnMain {
            clearPendingSpeech()
            val speech = textToSpeech.takeIf { ready }
            val acknowledged = if (speech == null) {
                true
            } else {
                try {
                    speech.stop() == TextToSpeech.SUCCESS
                } catch (_: Exception) {
                    false
                }
            }
            promise.resolve(acknowledged)
        }
    }

    private fun speakNow(text: String, rate: Double, pitch: Double, volume: Double, promise: Promise) {
        val speech = textToSpeech
        if (speech == null) {
            promise.reject("speech_not_ready", "Text-to-speech engine is not ready")
            return
        }
        val utteranceId = UUID.randomUUID().toString()
        pendingPromises[utteranceId] = promise
        speech.setSpeechRate(rate.toFloat().coerceIn(0.5f, 1.5f))
        speech.setPitch(pitch.toFloat().coerceIn(0.5f, 1.5f))

        val params = Bundle().apply {
            putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, volume.toFloat().coerceIn(0f, 1f))
        }
        val result = speech.speak(text.take(400), TextToSpeech.QUEUE_ADD, params, utteranceId)
        if (result == TextToSpeech.ERROR) {
            pendingPromises.remove(utteranceId)
            promise.reject("speech_failed", "Text-to-speech engine rejected the utterance")
        }
    }

    private fun resolveUtterance(utteranceId: String?, success: Boolean) {
        if (utteranceId == null) {
            return
        }
        performOnMain {
            val promise = pendingPromises.remove(utteranceId) ?: return@performOnMain
            promise.resolve(success)
        }
    }

    private fun clearPendingSpeech() {
        pendingRequests.forEach { request -> request.promise.resolve(false) }
        pendingRequests.clear()
        pendingPromises.values.forEach { pending -> pending.resolve(false) }
        pendingPromises.clear()
    }

    private fun performOnMain(operation: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            operation()
        } else {
            mainHandler.post(operation)
        }
    }

    private data class SpeechRequest(
        val text: String,
        val rate: Double,
        val pitch: Double,
        val volume: Double,
        val promise: Promise
    )
}
