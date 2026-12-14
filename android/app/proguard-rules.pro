# Add project specific ProGuard rules here.
# By default, the flags in this file are appended to flags specified
# in /usr/local/Cellar/android-sdk/24.3.3/tools/proguard/proguard-android.txt
# You can edit the include path and order by changing the proguardFiles
# directive in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# Add any project specific keep options here:

# RootEncoder 2.5.4 exposes only a fire-and-forget RTMP disconnect. The direct
# publisher reflects this suspend overload so stop completion can await ownership release.
-keepclassmembers class com.pedro.rtmp.rtmp.RtmpClient {
    private java.lang.Object disconnect(boolean, kotlin.coroutines.Continuation);
}

# JNI entry points use this Kotlin object's binary class and method names.
-keep class com.mobilelivecaster.streaming.Live2DPackageNativeStore {
    native <methods>;
}

# Cubism OpenGL ES backend JNI entry points bind to this class's binary and method names.
-keep class com.mobilelivecaster.streaming.CubismNativeLive2DRenderer {
    native <methods>;
}

# Keep the only class allowed to reference java.nio.file (absent below API 26) from being inlined or merged.
-keep class com.mobilelivecaster.streaming.LayeredRigNioDirectoryReader { *; }

# Signalsmith voice pitch JNI entry points bind to this class's binary and method names.
-keep class com.mobilelivecaster.streaming.SignalsmithVoicePitchNative {
    native <methods>;
}
