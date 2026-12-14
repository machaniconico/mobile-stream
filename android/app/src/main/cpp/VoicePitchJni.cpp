// JNI surface for com.mobilelivecaster.streaming.SignalsmithVoicePitchNative.
// Every entry point is static (jclass receiver), never raises a Java exception,
// and the process / reset / semitone paths perform no heap allocation.
#include <jni.h>

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <new>
#include <vector>

#include "MlcVoicePitchShifter.hpp"

namespace {

using mlc::voice_pitch::Config;
using mlc::voice_pitch::SignalsmithPitchShifter;
using mlc::voice_pitch::Status;

constexpr jint kProcessOk = 0;
constexpr jint kInvalidHandle = -1;
constexpr jint kInvalidArgument = -2;
constexpr jint kArrayCopyFailed = -3;
constexpr jint kShifterFailed = -4;

struct VoicePitchHandle {
    SignalsmithPitchShifter* shifter = nullptr;
    int channelCount = 0;
    int maximumBlockFrames = 0;
    // Interleaved scratch, preallocated at create to maximumBlockFrames * channelCount.
    std::vector<float> scratch;

    ~VoicePitchHandle() { SignalsmithPitchShifter::destroy(shifter); }
};

VoicePitchHandle* fromJava(jlong handle) {
    return reinterpret_cast<VoicePitchHandle*>(static_cast<std::intptr_t>(handle));
}

jlong toJava(VoicePitchHandle* handle) {
    return static_cast<jlong>(reinterpret_cast<std::intptr_t>(handle));
}

void zeroArrayRange(JNIEnv* env, jfloatArray array, VoicePitchHandle& handle, jsize sampleCount) {
    std::fill(handle.scratch.begin(), handle.scratch.end(), 0.0f);
    const jsize chunk = static_cast<jsize>(handle.scratch.size());
    for (jsize offset = 0; offset < sampleCount; offset += chunk) {
        const jsize length = std::min(chunk, sampleCount - offset);
        env->SetFloatArrayRegion(array, offset, length, handle.scratch.data());
        if (env->ExceptionCheck()) {
            env->ExceptionClear();
            return;
        }
    }
}

}  // namespace

extern "C" JNIEXPORT jlong JNICALL
Java_com_mobilelivecaster_streaming_SignalsmithVoicePitchNative_nativeCreate(
    JNIEnv*, jclass, jint sampleRate, jint channelCount, jint maximumBlockFrames) {
    try {
        SignalsmithPitchShifter* shifter =
            SignalsmithPitchShifter::create(Config{sampleRate, channelCount, maximumBlockFrames});
        if (shifter == nullptr) return 0;
        std::unique_ptr<VoicePitchHandle> handle(new (std::nothrow) VoicePitchHandle());
        if (!handle) {
            SignalsmithPitchShifter::destroy(shifter);
            return 0;
        }
        handle->shifter = shifter;
        handle->channelCount = channelCount;
        handle->maximumBlockFrames = maximumBlockFrames;
        handle->scratch.assign(
            static_cast<std::size_t>(maximumBlockFrames) * static_cast<std::size_t>(channelCount), 0.0f);
        return toJava(handle.release());
    } catch (...) {
        return 0;
    }
}

extern "C" JNIEXPORT jint JNICALL
Java_com_mobilelivecaster_streaming_SignalsmithVoicePitchNative_nativeLatencyFrames(
    JNIEnv*, jclass, jlong handle) {
    VoicePitchHandle* native = fromJava(handle);
    return native == nullptr ? 0 : native->shifter->latencyFrames();
}

extern "C" JNIEXPORT void JNICALL
Java_com_mobilelivecaster_streaming_SignalsmithVoicePitchNative_nativeSetSemitones(
    JNIEnv*, jclass, jlong handle, jfloat semitones) {
    VoicePitchHandle* native = fromJava(handle);
    if (native != nullptr) native->shifter->setSemitones(semitones);
}

extern "C" JNIEXPORT void JNICALL
Java_com_mobilelivecaster_streaming_SignalsmithVoicePitchNative_nativeReset(
    JNIEnv*, jclass, jlong handle) {
    VoicePitchHandle* native = fromJava(handle);
    if (native != nullptr) native->shifter->reset();
}

extern "C" JNIEXPORT jint JNICALL
Java_com_mobilelivecaster_streaming_SignalsmithVoicePitchNative_nativeProcess(
    JNIEnv* env, jclass, jlong handle, jfloatArray interleaved, jint frameCount) {
    VoicePitchHandle* native = fromJava(handle);
    if (native == nullptr) return kInvalidHandle;
    if (interleaved == nullptr || frameCount < 0) return kInvalidArgument;
    const std::int64_t requiredSamples =
        static_cast<std::int64_t>(frameCount) * static_cast<std::int64_t>(native->channelCount);
    if (static_cast<std::int64_t>(env->GetArrayLength(interleaved)) < requiredSamples) {
        return kInvalidArgument;
    }
    if (frameCount == 0) return kProcessOk;

    const jsize channels = static_cast<jsize>(native->channelCount);
    jint processed = 0;
    while (processed < frameCount) {
        const jint frames = std::min<jint>(native->maximumBlockFrames, frameCount - processed);
        const jsize offset = processed * channels;
        const jsize length = frames * channels;
        env->GetFloatArrayRegion(interleaved, offset, length, native->scratch.data());
        if (env->ExceptionCheck()) {
            env->ExceptionClear();
            return kArrayCopyFailed;
        }
        const Status status = native->shifter->processInterleaved(native->scratch.data(), frames);
        if (status != Status::ok) {
            // The whole call's output must be silent; earlier sub-blocks were already written back.
            zeroArrayRange(env, interleaved, *native, static_cast<jsize>(requiredSamples));
            return kShifterFailed;
        }
        env->SetFloatArrayRegion(interleaved, offset, length, native->scratch.data());
        if (env->ExceptionCheck()) {
            env->ExceptionClear();
            return kArrayCopyFailed;
        }
        processed += frames;
    }
    return kProcessOk;
}

extern "C" JNIEXPORT void JNICALL
Java_com_mobilelivecaster_streaming_SignalsmithVoicePitchNative_nativeRelease(
    JNIEnv*, jclass, jlong handle) {
    delete fromJava(handle);
}
