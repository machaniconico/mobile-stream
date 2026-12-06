package com.mobilelivecaster

import android.Manifest
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import java.util.UUID

class MainActivity : ReactActivity() {
  private data class FacePermission(
      val key: String,
      val launcher: ActivityResultLauncher<String>,
      val complete: (Boolean?) -> Unit
  )

  private var facePermission: FacePermission? = null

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
