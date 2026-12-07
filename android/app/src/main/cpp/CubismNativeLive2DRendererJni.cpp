#include <jni.h>

#define LIVE2D_JNI(METHOD) Java_com_mobilelivecaster_streaming_CubismNativeLive2DRenderer_##METHOD

namespace {

void throwJava(JNIEnv* env, const char* type, const char* message) {
    if (env->ExceptionCheck()) return;
    if (jclass cls = env->FindClass(type)) {
        env->ThrowNew(cls, message);
        env->DeleteLocalRef(cls);
    }
}

}

#if defined(MLC_LIVE2D_NATIVE_SDK_ENABLED)

#include "CubismNativeLive2DRenderer.hpp"

#include <cmath>
#include <codecvt>
#include <new>
#include <type_traits>

namespace {

struct PendingJavaException {};

void checkJava(JNIEnv* env) {
    if (env->ExceptionCheck()) throw PendingJavaException{};
}

template<class Action>
auto translateExceptions(JNIEnv* env, Action action) -> decltype(action()) {
    try {
        return action();
    } catch (const PendingJavaException&) {
        // The VM already recorded the failure.
    } catch (const std::invalid_argument&) {
        throwJava(env, "java/lang/IllegalArgumentException", "Invalid Live2D renderer input");
    } catch (const live2d::RendererStateError& error) {
        throwJava(env, "java/lang/IllegalStateException", error.what());
    } catch (const std::bad_alloc&) {
        throwJava(env, "java/lang/OutOfMemoryError", "Live2D renderer allocation failed");
    } catch (...) {
        throwJava(env, "java/lang/RuntimeException", "Live2D renderer failed");
    }
    if constexpr (!std::is_void_v<decltype(action())>) return {};
}

void requireInput(bool valid) {
    if (!valid) throw std::invalid_argument("Invalid Live2D renderer input");
}

std::vector<std::uint8_t> bytes(JNIEnv* env, jbyteArray array, jsize maxBytes) {
    requireInput(array != nullptr);
    const jsize size = env->GetArrayLength(array);
    requireInput(size > 0 && size <= maxBytes);
    std::vector<std::uint8_t> result(size);
    env->GetByteArrayRegion(array, 0, size, reinterpret_cast<jbyte*>(result.data()));
    checkJava(env);
    return result;
}

std::uint8_t* pixels(JNIEnv* env, jobject buffer, jint width, jint height) {
    requireInput(buffer && width > 0 && height > 0 && width <= 2048 && height <= 2048);
    const jlong required = static_cast<jlong>(width) * height * 4;
    auto* result = static_cast<std::uint8_t*>(env->GetDirectBufferAddress(buffer));
    requireInput(result && env->GetDirectBufferCapacity(buffer) >= required);
    return result;
}

// The C++17 facet converts between JNI UTF-16 and the Core's UTF-8.
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
std::string toUtf8(const std::u16string& text) {
    if (text.empty()) return {};
    const std::codecvt_utf8_utf16<char16_t> converter;
    std::mbstate_t state{};
    std::string result(text.size() * 3, '\0');
    const char16_t* consumed = nullptr;
    char* written = nullptr;
    const auto end = text.data() + text.size();
    const auto status = converter.out(state, text.data(), end, consumed,
                                      result.data(), result.data() + result.size(), written);
    requireInput(status == std::codecvt_base::ok && consumed == end);
    result.resize(written - result.data());
    return result;
}

std::u16string toUtf16(const std::string& text) {
    if (text.empty()) return {};
    const std::codecvt_utf8_utf16<char16_t> converter;
    std::mbstate_t state{};
    std::u16string result(text.size(), u'\0');
    const char* consumed = nullptr;
    char16_t* written = nullptr;
    const auto end = text.data() + text.size();
    const auto status = converter.in(state, text.data(), end, consumed,
                                     result.data(), result.data() + result.size(), written);
    requireInput(status == std::codecvt_base::ok && consumed == end);
    result.resize(written - result.data());
    return result;
}
#pragma clang diagnostic pop

std::vector<std::string> parameterIds(JNIEnv* env, jobjectArray input, jsize count) {
    std::vector<std::string> result;
    result.reserve(count);
    for (jsize index = 0; index < count; ++index) {
        const auto id = static_cast<jstring>(env->GetObjectArrayElement(input, index));
        checkJava(env);
        requireInput(id != nullptr);
        const jsize length = env->GetStringLength(id);
        std::vector<jchar> text(length);
        if (length > 0) env->GetStringRegion(id, 0, length, text.data());
        env->DeleteLocalRef(id);
        checkJava(env);
        const std::u16string utf16(text.begin(), text.end());
        result.push_back(toUtf8(utf16));
    }
    return result;
}

jobjectArray javaIds(JNIEnv* env, const std::vector<std::string>& ids) {
    const jclass stringType = env->FindClass("java/lang/String");
    checkJava(env);
    const jobjectArray result = env->NewObjectArray(ids.size(), stringType, nullptr);
    env->DeleteLocalRef(stringType);
    checkJava(env);
    for (std::size_t index = 0; index < ids.size(); ++index) {
        const auto utf16 = toUtf16(ids[index]);
        const std::vector<jchar> text(utf16.begin(), utf16.end());
        const jstring value = env->NewString(text.data(), text.size());
        checkJava(env);
        env->SetObjectArrayElement(result, index, value);
        env->DeleteLocalRef(value);
        checkJava(env);
    }
    return result;
}

}

extern "C" JNIEXPORT jint JNICALL LIVE2D_JNI(nativeRendererAbiVersion)(JNIEnv*, jclass) {
    return 1;
}

extern "C" JNIEXPORT jlong JNICALL LIVE2D_JNI(nativeCreateRenderer)(JNIEnv* env, jclass) {
    return translateExceptions(env, live2d::createRenderer);
}

extern "C" JNIEXPORT jobjectArray JNICALL LIVE2D_JNI(nativeLoadModel)(
    JNIEnv* env, jclass, jlong id, jbyteArray moc, jbyteArray pose, jint textureCount) {
    return translateExceptions(env, [&] {
        live2d::requireRendererOwner(id);
        requireInput(textureCount > 0 && textureCount <= 16);
        const auto mocBytes = bytes(env, moc, 32 << 20);
        const auto poseBytes = pose ? bytes(env, pose, 2 << 20) : std::vector<std::uint8_t>{};
        const auto ids = live2d::loadModel(id, mocBytes, poseBytes, textureCount);
        try {
            return javaIds(env, ids);
        } catch (...) {
            live2d::unloadModel(id);
            throw;
        }
    });
}

extern "C" JNIEXPORT void JNICALL LIVE2D_JNI(nativeBindTexture)(
    JNIEnv* env, jclass, jlong id, jint index, jobject buffer, jint width, jint height) {
    translateExceptions(env, [&] {
        live2d::requireRendererOwner(id);
        live2d::bindTexture(id, index, pixels(env, buffer, width, height), width, height);
    });
}

extern "C" JNIEXPORT jlong JNICALL LIVE2D_JNI(nativeRender)(
    JNIEnv* env, jclass, jlong id, jint width, jint height,
    jobjectArray parameters, jfloatArray assignments, jobject output) {
    return translateExceptions(env, [&] {
        live2d::requireRendererOwner(id);
        requireInput(parameters && assignments);
        const jsize count = env->GetArrayLength(parameters);
        requireInput(count == env->GetArrayLength(assignments));
        auto* outputPixels = pixels(env, output, width, height);
        auto ids = parameterIds(env, parameters, count);
        std::vector<float> values(count);
        if (count > 0) env->GetFloatArrayRegion(assignments, 0, count, values.data());
        checkJava(env);
        for (float value : values) requireInput(std::isfinite(value));
        return live2d::render(id, width, height, ids, values, outputPixels);
    });
}

extern "C" JNIEXPORT void JNICALL LIVE2D_JNI(nativeUnloadModel)(JNIEnv* env, jclass, jlong id) {
    translateExceptions(env, [&] { live2d::unloadModel(id); });
}

extern "C" JNIEXPORT void JNICALL LIVE2D_JNI(nativeDestroyRenderer)(JNIEnv* env, jclass, jlong id) {
    translateExceptions(env, [&] { live2d::destroyRenderer(id); });
}

extern "C" JNIEXPORT jlong JNICALL LIVE2D_JNI(nativeOutstandingAllocationCount)(JNIEnv* env, jclass) {
    return translateExceptions(env, live2d::outstandingAllocationCount);
}

#else

namespace {
void unavailable(JNIEnv* env) {
    throwJava(env, "java/lang/IllegalStateException", "live2d-sdk-unavailable");
}
}

extern "C" JNIEXPORT jint JNICALL LIVE2D_JNI(nativeRendererAbiVersion)(JNIEnv*, jclass) {
    return 0;
}

extern "C" JNIEXPORT jlong JNICALL LIVE2D_JNI(nativeCreateRenderer)(JNIEnv* env, jclass) {
    unavailable(env);
    return 0;
}

extern "C" JNIEXPORT jobjectArray JNICALL LIVE2D_JNI(nativeLoadModel)(
    JNIEnv* env, jclass, jlong, jbyteArray, jbyteArray, jint) {
    unavailable(env);
    return nullptr;
}

extern "C" JNIEXPORT void JNICALL LIVE2D_JNI(nativeBindTexture)(
    JNIEnv* env, jclass, jlong, jint, jobject, jint, jint) {
    unavailable(env);
}

extern "C" JNIEXPORT jlong JNICALL LIVE2D_JNI(nativeRender)(
    JNIEnv* env, jclass, jlong, jint, jint, jobjectArray, jfloatArray, jobject) {
    unavailable(env);
    return 0;
}

extern "C" JNIEXPORT void JNICALL LIVE2D_JNI(nativeUnloadModel)(JNIEnv* env, jclass, jlong) {
    unavailable(env);
}

extern "C" JNIEXPORT void JNICALL LIVE2D_JNI(nativeDestroyRenderer)(JNIEnv* env, jclass, jlong) {
    unavailable(env);
}

extern "C" JNIEXPORT jlong JNICALL LIVE2D_JNI(nativeOutstandingAllocationCount)(JNIEnv*, jclass) {
    return -1;
}

#endif
