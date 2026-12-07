// android/app/src/test/java/com/mobilelivecaster/streaming/LiveCasterSpeechStopAcknowledgementTest.kt
package com.mobilelivecaster.streaming

import android.app.Application
import android.os.Bundle
import android.os.Looper
import android.speech.tts.TextToSpeech
import com.facebook.react.bridge.BridgeReactContext
import com.facebook.react.bridge.Promise
import java.lang.reflect.InvocationHandler
import java.lang.reflect.Proxy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowTextToSpeech

@Implements(TextToSpeech::class)
class ScriptableShadowTextToSpeech : ShadowTextToSpeech() {
  enum class Mode { SUCCESS, ERROR, THROW }

  companion object {
    var mode = Mode.SUCCESS
    var stopCalls = 0
    val spokenIds = mutableListOf<String?>()
    fun reset() { mode = Mode.SUCCESS; stopCalls = 0; spokenIds.clear() }
  }

  @Implementation
  override fun stop(): Int {
    stopCalls++
    return when (mode) {
      Mode.SUCCESS -> TextToSpeech.SUCCESS
      Mode.ERROR -> TextToSpeech.ERROR
      Mode.THROW -> throw IllegalStateException("scripted tts stop failure")
    }
  }

  @Implementation
  override fun speak(text: CharSequence, queueMode: Int, params: Bundle?, utteranceId: String?): Int {
    spokenIds += utteranceId
    return super.speak(text, queueMode, params, utteranceId)
  }
}

class RecordingPromise {
  val calls = mutableListOf<Pair<String, List<Any?>>>()
  val promise: Promise = Proxy.newProxyInstance(
    Promise::class.java.classLoader, arrayOf(Promise::class.java),
    InvocationHandler { proxy, method, args ->
      when (method.name) {
        "equals" -> proxy === args?.get(0)
        "hashCode" -> System.identityHashCode(proxy)
        "toString" -> "RecordingPromise"
        else -> { calls += method.name to (args?.toList() ?: emptyList()); null }
      }
    },
  ) as Promise
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = Application::class, shadows = [ScriptableShadowTextToSpeech::class])
class LiveCasterSpeechStopAcknowledgementTest {
  private lateinit var module: LiveCasterSpeechModule
  private val shadowTts get() = ScriptableShadowTextToSpeech

  @Before
  fun setUp() {
    ScriptableShadowTextToSpeech.reset()
    module = LiveCasterSpeechModule(BridgeReactContext(RuntimeEnvironment.getApplication()))
  }

  private fun idle() = shadowOf(Looper.getMainLooper()).idle()
  private fun speak(text: String) = RecordingPromise().also { module.speak(text, 1.0, 1.0, 1.0, it.promise); idle() }
  private fun stop() = RecordingPromise().also { module.stop(it.promise); idle() }
  private fun initialize() { module.onInit(TextToSpeech.SUCCESS); idle() }
  private fun resolvedOnce(value: Boolean) = listOf("resolve" to listOf<Any?>(value))

  private fun activeUtterance(): RecordingPromise {
    val promise = speak("active")
    assertTrue("nothing submitted before onInit(SUCCESS)", shadowTts.spokenIds.isEmpty())
    initialize()
    assertEquals(1, shadowTts.spokenIds.size)
    return promise
  }

  private fun stopWithMode(mode: ScriptableShadowTextToSpeech.Mode, expected: Boolean) {
    activeUtterance()
    shadowTts.mode = mode
    val before = shadowTts.stopCalls
    val result = stop()
    idle()
    assertEquals(resolvedOnce(expected), result.calls)
    assertEquals(before + 1, shadowTts.stopCalls)
  }

  @Test fun stop_success_resolvesTrue() = stopWithMode(ScriptableShadowTextToSpeech.Mode.SUCCESS, true)

  @Test fun stop_error_resolvesFalse() = stopWithMode(ScriptableShadowTextToSpeech.Mode.ERROR, false)

  @Test fun stop_throws_resolvesFalseOnce() = stopWithMode(ScriptableShadowTextToSpeech.Mode.THROW, false)

  @Test
  fun stop_beforeInit_withoutRequests_resolvesTrue() {
    shadowTts.mode = ScriptableShadowTextToSpeech.Mode.ERROR
    assertEquals(resolvedOnce(true), stop().calls)
    initialize()
    assertEquals(0, shadowTts.stopCalls)
    assertTrue(shadowTts.spokenIds.isEmpty())
  }

  @Test
  fun stop_beforeInit_dropsHeldRequests() {
    shadowTts.mode = ScriptableShadowTextToSpeech.Mode.ERROR
    val held = listOf(speak("one"), speak("two"))
    val result = stop()
    assertEquals(resolvedOnce(true), result.calls)
    assertEquals(0, shadowTts.stopCalls)
    held.forEach { assertEquals("held request cancelled exactly once", 1, it.calls.size) }
    initialize()
    assertEquals(0, shadowTts.stopCalls)
    assertTrue("nothing submitted after init", shadowTts.spokenIds.isEmpty())
    held.forEach { assertEquals(1, it.calls.size) }
    assertEquals(1, result.calls.size)
  }

  @Test
  fun stop_afterTeardown_resolvesTrue() {
    activeUtterance()
    module.invalidate()
    idle()
    shadowTts.mode = ScriptableShadowTextToSpeech.Mode.ERROR
    val before = shadowTts.stopCalls
    assertEquals(resolvedOnce(true), stop().calls)
    assertEquals(before, shadowTts.stopCalls)
  }

  @Test
  fun stop_error_clearsOwners() {
    val active = activeUtterance()
    val id = shadowTts.spokenIds.single()
    val tts = requireNotNull(ShadowTextToSpeech.getLastTextToSpeechInstance())
    val listener = requireNotNull(Shadow.extract<ScriptableShadowTextToSpeech>(tts).getUtteranceProgressListener())
    shadowTts.mode = ScriptableShadowTextToSpeech.Mode.ERROR
    assertEquals(resolvedOnce(false), stop().calls)
    assertEquals("active utterance cancelled exactly once", 1, active.calls.size)
    val settled = active.calls.toList()
    listener.onDone(id)
    @Suppress("DEPRECATION") listener.onError(id)
    listener.onError(id, TextToSpeech.ERROR)
    idle()
    assertEquals("late callbacks are no-ops", settled, active.calls)
  }
}
