#include <jni.h>

#include <cstdint>

#if defined(MLC_LIVE2D_NATIVE_SDK_ENABLED)
#include <CubismFramework.hpp>
#include <Live2DCubismCore.hpp>
#endif

#if !defined(MLC_LIVE2D_NATIVE_SDK_FINGERPRINT)
#define MLC_LIVE2D_NATIVE_SDK_FINGERPRINT ""
#endif
#if !defined(MLC_LIVE2D_NATIVE_SDK_MODE)
#define MLC_LIVE2D_NATIVE_SDK_MODE "none"
#endif
#if !defined(MLC_LIVE2D_NATIVE_SDK_RELEASE_TRUST_VERIFIED)
#define MLC_LIVE2D_NATIVE_SDK_RELEASE_TRUST_VERIFIED 0
#endif

extern "C" JNIEXPORT jboolean JNICALL
Java_com_mobilelivecaster_streaming_Live2DPackageNativeStore_nativeSdkAvailable(
    JNIEnv*, jclass) noexcept {
#if defined(MLC_LIVE2D_NATIVE_SDK_ENABLED)
    static_cast<void>(Live2D::Cubism::Framework::CubismFramework::IsStarted());
    return Live2D::Cubism::Core::csmGetVersion() > 0 ? JNI_TRUE : JNI_FALSE;
#else
    return JNI_FALSE;
#endif
}

extern "C" JNIEXPORT jlong JNICALL
Java_com_mobilelivecaster_streaming_Live2DPackageNativeStore_nativeSdkCoreVersion(
    JNIEnv*, jclass) noexcept {
#if defined(MLC_LIVE2D_NATIVE_SDK_ENABLED)
    return static_cast<jlong>(
        static_cast<std::uint32_t>(Live2D::Cubism::Core::csmGetVersion()));
#else
    return 0;
#endif
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_mobilelivecaster_streaming_Live2DPackageNativeStore_nativeSdkFingerprint(
    JNIEnv* env, jclass) {
    return env->NewStringUTF(MLC_LIVE2D_NATIVE_SDK_FINGERPRINT);
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_mobilelivecaster_streaming_Live2DPackageNativeStore_nativeSdkMode(
    JNIEnv* env, jclass) {
    return env->NewStringUTF(MLC_LIVE2D_NATIVE_SDK_MODE);
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_mobilelivecaster_streaming_Live2DPackageNativeStore_nativeSdkReleaseTrustVerified(
    JNIEnv*, jclass) noexcept {
    return MLC_LIVE2D_NATIVE_SDK_RELEASE_TRUST_VERIFIED ? JNI_TRUE : JNI_FALSE;
}
