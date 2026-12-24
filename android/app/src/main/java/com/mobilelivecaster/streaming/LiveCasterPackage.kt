package com.mobilelivecaster.streaming

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider

class LiveCasterPackage : BaseReactPackage() {
    override fun createViewManagers(reactContext: ReactApplicationContext): List<com.facebook.react.uimanager.ViewManager<*, *>> =
        listOf(TestRecordingPlayerManager())

    override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
        when (name) {
            LiveCasterNativeModule.NAME -> LiveCasterNativeModule(reactContext)
            SecureProfileStoreModule.NAME -> SecureProfileStoreModule(reactContext)
            SceneStoreModule.NAME -> SceneStoreModule(reactContext)
            LiveCasterSpeechModule.NAME -> LiveCasterSpeechModule(reactContext)
            LiveCasterSpeechRecognitionModule.NAME -> LiveCasterSpeechRecognitionModule(reactContext)
            LiveCasterFaceTrackerModule.NAME -> LiveCasterFaceTrackerModule(reactContext)
            else -> null
        }

    override fun getReactModuleInfoProvider(): ReactModuleInfoProvider = ReactModuleInfoProvider {
        mapOf(
            LiveCasterNativeModule.NAME to ReactModuleInfo(
                LiveCasterNativeModule.NAME,
                LiveCasterNativeModule::class.java.name,
                false,
                false,
                false,
                ReactModuleInfo.classIsTurboModule(LiveCasterNativeModule::class.java)
            ),
            SecureProfileStoreModule.NAME to ReactModuleInfo(
                SecureProfileStoreModule.NAME,
                SecureProfileStoreModule::class.java.name,
                false,
                false,
                false,
                ReactModuleInfo.classIsTurboModule(SecureProfileStoreModule::class.java)
            ),
            SceneStoreModule.NAME to ReactModuleInfo(
                SceneStoreModule.NAME,
                SceneStoreModule::class.java.name,
                false,
                false,
                false,
                ReactModuleInfo.classIsTurboModule(SceneStoreModule::class.java)
            ),
            LiveCasterSpeechModule.NAME to ReactModuleInfo(
                LiveCasterSpeechModule.NAME,
                LiveCasterSpeechModule::class.java.name,
                false,
                false,
                false,
                ReactModuleInfo.classIsTurboModule(LiveCasterSpeechModule::class.java)
            ),
            LiveCasterSpeechRecognitionModule.NAME to ReactModuleInfo(
                LiveCasterSpeechRecognitionModule.NAME,
                LiveCasterSpeechRecognitionModule::class.java.name,
                false,
                false,
                false,
                ReactModuleInfo.classIsTurboModule(LiveCasterSpeechRecognitionModule::class.java)
            ),
            LiveCasterFaceTrackerModule.NAME to ReactModuleInfo(
                LiveCasterFaceTrackerModule.NAME,
                LiveCasterFaceTrackerModule::class.java.name,
                false,
                false,
                false,
                ReactModuleInfo.classIsTurboModule(LiveCasterFaceTrackerModule::class.java)
            )
        )
    }
}
