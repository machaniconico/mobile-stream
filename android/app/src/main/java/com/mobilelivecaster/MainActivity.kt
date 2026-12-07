package com.mobilelivecaster

import android.Manifest
import android.content.Intent
import android.os.Bundle
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.ReactApplication
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.util.UUID

class MainActivity : ReactActivity() {
  private data class FacePermission(
      val key: String,
      val launcher: ActivityResultLauncher<String>,
      val complete: (Boolean?) -> Unit
  )

  private var facePermission: FacePermission? = null
  private var pendingE2ePublish: Pair<String, String?>? = null
  private var e2eListenerContext: ReactContext? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (BuildConfig.DEBUG) readE2ePublishIntent(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    if (BuildConfig.DEBUG) readE2ePublishIntent(intent)
  }

  private fun readE2ePublishIntent(intent: Intent) {
    if ((intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return
    val url = intent.getStringExtra("e2e_rtmp_url") ?: return
    pendingE2ePublish = url to intent.getStringExtra("e2e_publisher_mode")
    intent.removeExtra("e2e_rtmp_url")
    intent.removeExtra("e2e_publisher_mode")
    emitPendingE2ePublish()
  }

  internal fun registerE2ePublishListener(context: ReactContext) {
    if (!BuildConfig.DEBUG) return
    e2eListenerContext = context
    emitPendingE2ePublish()
  }

  private fun emitPendingE2ePublish() {
    val request = pendingE2ePublish ?: return
    val context = (application as ReactApplication).reactHost?.currentReactContext ?: return
    // An active React instance can exist before MobileApp subscribes on cold start.
    if (context !== e2eListenerContext || !context.hasActiveReactInstance()) return
    pendingE2ePublish = null
    val event = Arguments.createMap().apply {
      putString("url", request.first)
      putString("publisherMode", request.second)
    }
    context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
        .emit("LiveCasterE2ePublish", event)
  }

  internal fun requestFaceTrackingCameraPermission(complete: (Boolean?) -> Unit) {
    if (isFinishing || isDestroyed || facePermission != null) {
      complete(null)
      return
    }

    // Use a distinct result key rather than ReactActivity's shared permission listener.
    val key = "face-camera-${UUID.randomUUID()}"
    val launcher = activityResultRegistry.register(key, ActivityResultContracts.RequestPermission()) { granted ->
      finishFacePermission(key, granted)
    }
    facePermission = FacePermission(key, launcher, complete)
    try {
      launcher.launch(Manifest.permission.CAMERA)
    } catch (_: RuntimeException) {
      finishFacePermission(key, null)
    }
  }

  private fun finishFacePermission(key: String, granted: Boolean?) {
    val pending = facePermission?.takeIf { it.key == key } ?: return
    facePermission = null
    pending.launcher.unregister()
    pending.complete(granted)
  }

  override fun onDestroy() {
    facePermission?.let { finishFacePermission(it.key, null) }
    super.onDestroy()
  }

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "MobileLiveCaster"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)
}
