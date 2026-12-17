#include <jni.h>
#include <dlfcn.h>
#include <android/hardware_buffer.h>
#include <EGL/egl.h>
#include <EGL/eglext.h>
#include <GLES2/gl2.h>
#include <GLES2/gl2ext.h>

namespace {
using FromJava = AHardwareBuffer* (*)(JNIEnv*, jobject);
enum Failure { Invalid = -1, MissingSymbol = -2, MissingExtension = -3,
               InvalidBuffer = -4, ImageFailed = -5, BindFailed = -6 };

template<typename T>
T extension(const char* name) {
    return reinterpret_cast<T>(eglGetProcAddress(name));
}
} // namespace

// The caller owns the bound GL_TEXTURE_2D and keeps the Java buffer open.
// Use an out parameter since a tagged image pointer can have its sign bit set.
extern "C" JNIEXPORT jint JNICALL
Java_com_mobilelivecaster_streaming_VrmGpuNative_bind(
        JNIEnv* env, jobject, jobject buffer, jlongArray result) {
    const auto display = eglGetCurrentDisplay();
    if (!buffer || !result || env->GetArrayLength(result) != 1 ||
        display == EGL_NO_DISPLAY || eglGetCurrentContext() == EGL_NO_CONTEXT) return Invalid;
    const auto client = extension<PFNEGLGETNATIVECLIENTBUFFERANDROIDPROC>("eglGetNativeClientBufferANDROID");
    const auto create = extension<PFNEGLCREATEIMAGEKHRPROC>("eglCreateImageKHR");
    const auto destroy = extension<PFNEGLDESTROYIMAGEKHRPROC>("eglDestroyImageKHR");
    const auto bind = extension<PFNGLEGLIMAGETARGETTEXTURE2DOESPROC>("glEGLImageTargetTexture2DOES");
    if (!client || !create || !destroy || !bind) return MissingExtension;

    void* lib = dlopen("libandroid.so", RTLD_NOW | RTLD_LOCAL);
    if (!lib) return MissingSymbol;
    const auto fromJava = reinterpret_cast<FromJava>(dlsym(lib, "AHardwareBuffer_fromHardwareBuffer"));
    // Borrowed reference, valid until Java closes the buffer.
    auto* hardware = fromJava ? fromJava(env, buffer) : nullptr;
    dlclose(lib);
    if (!fromJava) return MissingSymbol;
    if (!hardware || env->ExceptionCheck()) return InvalidBuffer;
    const auto native = client(hardware);
    if (!native) return InvalidBuffer;
    const auto image = create(display, EGL_NO_CONTEXT, EGL_NATIVE_BUFFER_ANDROID, native, nullptr);
    if (image == EGL_NO_IMAGE_KHR) return ImageFailed;
    const auto handle = reinterpret_cast<jlong>(image);
    env->SetLongArrayRegion(result, 0, 1, &handle);
    if (env->ExceptionCheck()) {
        destroy(display, image);
        return Invalid;
    }
    bind(GL_TEXTURE_2D, image);
    return glGetError() == GL_NO_ERROR ? 0 : BindFailed;
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_mobilelivecaster_streaming_VrmGpuNative_destroy(JNIEnv*, jobject, jlong handle) {
    const auto destroy = extension<PFNEGLDESTROYIMAGEKHRPROC>("eglDestroyImageKHR");
    const auto display = eglGetCurrentDisplay();
    return handle && destroy && display != EGL_NO_DISPLAY &&
           destroy(display, reinterpret_cast<EGLImageKHR>(handle));
}
