#include "Live2DPackageStorePosix.hpp"

#include <jni.h>

#include <cstdint>
#include <memory>
#include <mutex>
#include <string>
#include <stdexcept>
#include <type_traits>
#include <unordered_map>

namespace {

using live2d::package_store::Lease;
using live2d::package_store::Transaction;

std::mutex handlesMutex;
std::uint64_t nextHandle = 1;
std::unordered_map<jlong, std::shared_ptr<Lease>> leases;
std::unordered_map<jlong, std::shared_ptr<Transaction>> transactions;
std::unordered_map<jlong, jlong> transactionLeases;

std::string utf16ToUtf8(JNIEnv* env, jstring value) {
    if (value == nullptr) throw std::invalid_argument("string argument is null");
    const jsize length = env->GetStringLength(value);
    const jchar* chars = env->GetStringChars(value, nullptr);
    if (chars == nullptr) throw std::runtime_error("could not read string argument");
    try {
        std::string result;
        result.reserve(static_cast<std::size_t>(length));
        for (jsize index = 0; index < length; ++index) {
            std::uint32_t codePoint = chars[index];
            if (codePoint == 0) throw std::invalid_argument("string argument contains NUL");
            if (codePoint >= 0xd800 && codePoint <= 0xdbff) {
                if (index + 1 >= length) {
                    throw std::invalid_argument("string argument contains an unpaired surrogate");
                }
                const std::uint32_t low = chars[++index];
                if (low < 0xdc00 || low > 0xdfff) {
                    throw std::invalid_argument("string argument contains an unpaired surrogate");
                }
                codePoint = 0x10000 + ((codePoint - 0xd800) << 10) + (low - 0xdc00);
            } else if (codePoint >= 0xdc00 && codePoint <= 0xdfff) {
                throw std::invalid_argument("string argument contains an unpaired surrogate");
            }

            if (codePoint <= 0x7f) {
                result.push_back(static_cast<char>(codePoint));
            } else if (codePoint <= 0x7ff) {
                result.push_back(static_cast<char>(0xc0 | (codePoint >> 6)));
                result.push_back(static_cast<char>(0x80 | (codePoint & 0x3f)));
            } else if (codePoint <= 0xffff) {
                result.push_back(static_cast<char>(0xe0 | (codePoint >> 12)));
                result.push_back(static_cast<char>(0x80 | ((codePoint >> 6) & 0x3f)));
                result.push_back(static_cast<char>(0x80 | (codePoint & 0x3f)));
            } else {
                result.push_back(static_cast<char>(0xf0 | (codePoint >> 18)));
                result.push_back(static_cast<char>(0x80 | ((codePoint >> 12) & 0x3f)));
                result.push_back(static_cast<char>(0x80 | ((codePoint >> 6) & 0x3f)));
                result.push_back(static_cast<char>(0x80 | (codePoint & 0x3f)));
            }
        }
        env->ReleaseStringChars(value, chars);
        chars = nullptr;
        return result;
    } catch (...) {
        if (chars != nullptr) env->ReleaseStringChars(value, chars);
        throw;
    }
}

class Utf8String {
public:
    Utf8String(JNIEnv* environment, jstring value) : value(utf16ToUtf8(environment, value)) {}
    const char* get() const { return value.c_str(); }

private:
    std::string value;
};

void throwIllegalState(JNIEnv* env, const char* message) noexcept {
    jclass exception = env->FindClass("java/lang/IllegalStateException");
    if (exception != nullptr) env->ThrowNew(exception, message);
}

template <typename Function>
auto guarded(JNIEnv* env, Function&& function) -> decltype(function()) {
    try {
        return function();
    } catch (const std::exception& error) {
        throwIllegalState(env, error.what());
    } catch (...) {
        throwIllegalState(env, "native Live2D package store failure");
    }
    using Result = decltype(function());
    if constexpr (!std::is_void_v<Result>) return Result{};
}

jlong addLease(const std::shared_ptr<Lease>& lease) {
    std::lock_guard<std::mutex> lock(handlesMutex);
    const jlong handle = static_cast<jlong>(nextHandle++);
    leases.emplace(handle, lease);
    return handle;
}

std::shared_ptr<Lease> getLease(jlong handle) {
    std::lock_guard<std::mutex> lock(handlesMutex);
    const auto found = leases.find(handle);
    if (found == leases.end()) throw std::invalid_argument("invalid Live2D storage lease");
    return found->second;
}

jlong addTransaction(const std::shared_ptr<Transaction>& transaction, jlong leaseHandle) {
    std::lock_guard<std::mutex> lock(handlesMutex);
    if (leases.find(leaseHandle) == leases.end()) {
        throw std::invalid_argument("Live2D storage lease was released during transaction creation");
    }
    const jlong handle = static_cast<jlong>(nextHandle++);
    const auto transactionResult = transactions.emplace(handle, transaction);
    try {
        transactionLeases.emplace(handle, leaseHandle);
    } catch (...) {
        transactions.erase(transactionResult.first);
        throw;
    }
    return handle;
}

std::shared_ptr<Transaction> getTransaction(jlong handle) {
    std::lock_guard<std::mutex> lock(handlesMutex);
    const auto found = transactions.find(handle);
    if (found == transactions.end()) throw std::invalid_argument("invalid Live2D transaction");
    return found->second;
}

}  // namespace

extern "C" JNIEXPORT jlong JNICALL
Java_com_mobilelivecaster_streaming_Live2DPackageNativeStore_nativeAcquire(
    JNIEnv* env, jclass, jstring parentPath, jstring storageName) {
    return guarded(env, [&] {
        Utf8String parent(env, parentPath);
        Utf8String storage(env, storageName);
        return addLease(live2d::package_store::acquire(parent.get(), storage.get()));
    });
}

extern "C" JNIEXPORT void JNICALL
Java_com_mobilelivecaster_streaming_Live2DPackageNativeStore_nativeRelease(JNIEnv*, jclass, jlong handle) noexcept {
    try {
        std::shared_ptr<Lease> lease;
        {
            std::lock_guard<std::mutex> lock(handlesMutex);
            const auto found = leases.find(handle);
            if (found == leases.end()) return;
            lease = found->second;
            for (;;) {
                auto transactionLease = transactionLeases.end();
                for (auto iterator = transactionLeases.begin(); iterator != transactionLeases.end(); ++iterator) {
                    if (iterator->second == handle) {
                        transactionLease = iterator;
                        break;
                    }
                }
                if (transactionLease == transactionLeases.end()) break;
                const auto transaction = transactions.find(transactionLease->first);
                if (transaction == transactions.end()) {
                    transactionLeases.erase(transactionLease);
                    continue;
                }
                const auto ownedTransaction = transaction->second;
                transactions.erase(transaction);
                transactionLeases.erase(transactionLease);
                live2d::package_store::closeTransaction(*ownedTransaction);
            }
            leases.erase(found);
        }
        live2d::package_store::release(*lease);
    } catch (...) {
    }
}

extern "C" JNIEXPORT void JNICALL
Java_com_mobilelivecaster_streaming_Live2DPackageNativeStore_nativeScavenge(JNIEnv* env, jclass, jlong handle) {
    guarded(env, [&] { live2d::package_store::scavenge(*getLease(handle)); });
}

extern "C" JNIEXPORT jlong JNICALL
Java_com_mobilelivecaster_streaming_Live2DPackageNativeStore_nativeCreateTransaction(
    JNIEnv* env, jclass, jlong leaseHandle, jstring directoryName) {
    return guarded(env, [&] {
        Utf8String name(env, directoryName);
        return addTransaction(
            live2d::package_store::createTransaction(*getLease(leaseHandle), name.get()), leaseHandle);
    });
}

extern "C" JNIEXPORT void JNICALL
Java_com_mobilelivecaster_streaming_Live2DPackageNativeStore_nativeCloseTransaction(
    JNIEnv* env, jclass, jlong handle) {
    guarded(env, [&] {
        std::shared_ptr<Transaction> transaction;
        {
            std::lock_guard<std::mutex> lock(handlesMutex);
            const auto found = transactions.find(handle);
            if (found == transactions.end()) return;
            transaction = found->second;
            transactions.erase(found);
            transactionLeases.erase(handle);
        }
        live2d::package_store::closeTransaction(*transaction);
    });
}

extern "C" JNIEXPORT void JNICALL
Java_com_mobilelivecaster_streaming_Live2DPackageNativeStore_nativeEnsureDirectory(
    JNIEnv* env, jclass, jlong handle, jstring relativePath) {
    guarded(env, [&] {
        Utf8String path(env, relativePath);
        live2d::package_store::ensureDirectory(*getTransaction(handle), path.get());
    });
}

extern "C" JNIEXPORT jint JNICALL
Java_com_mobilelivecaster_streaming_Live2DPackageNativeStore_nativeOpenNewFile(
    JNIEnv* env, jclass, jlong handle, jstring relativePath) {
    return guarded(env, [&] {
        Utf8String path(env, relativePath);
        return static_cast<jint>(live2d::package_store::openNewFile(*getTransaction(handle), path.get()));
    });
}

extern "C" JNIEXPORT void JNICALL
Java_com_mobilelivecaster_streaming_Live2DPackageNativeStore_nativeSealFile(
    JNIEnv* env, jclass, jlong handle, jstring relativePath, jlong expectedSize) {
    guarded(env, [&] {
        Utf8String path(env, relativePath);
        live2d::package_store::sealFile(*getTransaction(handle), path.get(), expectedSize);
    });
}

extern "C" JNIEXPORT jbyteArray JNICALL
Java_com_mobilelivecaster_streaming_Live2DPackageNativeStore_nativeReadFile(
    JNIEnv* env, jclass, jlong handle, jstring relativePath, jint maximumBytes) {
    return guarded(env, [&] {
        Utf8String path(env, relativePath);
        const auto bytes = live2d::package_store::readFile(
            *getTransaction(handle), path.get(), maximumBytes);
        jbyteArray result = env->NewByteArray(static_cast<jsize>(bytes.size()));
        if (result == nullptr) throw std::runtime_error("could not allocate native byte array");
        if (!bytes.empty()) {
            env->SetByteArrayRegion(
                result, 0, static_cast<jsize>(bytes.size()),
                reinterpret_cast<const jbyte*>(bytes.data()));
        }
        return result;
    });
}

extern "C" JNIEXPORT void JNICALL
Java_com_mobilelivecaster_streaming_Live2DPackageNativeStore_nativeCommit(JNIEnv* env, jclass, jlong handle) {
    guarded(env, [&] { live2d::package_store::commit(*getTransaction(handle)); });
}

extern "C" JNIEXPORT void JNICALL
Java_com_mobilelivecaster_streaming_Live2DPackageNativeStore_nativeAbort(JNIEnv* env, jclass, jlong handle) {
    guarded(env, [&] { live2d::package_store::abort(*getTransaction(handle)); });
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_mobilelivecaster_streaming_Live2DPackageNativeStore_nativeVerifyCommittedPublication(
    JNIEnv* env, jclass, jlong handle) {
    return guarded(env, [&] {
        return static_cast<jboolean>(
            live2d::package_store::verifyCommittedPublication(*getTransaction(handle)));
    });
}

extern "C" JNIEXPORT jlongArray JNICALL
Java_com_mobilelivecaster_streaming_Live2DPackageNativeStore_nativeStoredPackageStats(
    JNIEnv* env, jclass, jlong handle) {
    return guarded(env, [&] {
        const auto stats = live2d::package_store::storedPackageStats(*getLease(handle));
        const jlong values[2] = {stats.committedCount, stats.totalBytes};
        jlongArray result = env->NewLongArray(2);
        if (result == nullptr) throw std::runtime_error("could not allocate native stats array");
        env->SetLongArrayRegion(result, 0, 2, values);
        return result;
    });
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_mobilelivecaster_streaming_Live2DPackageNativeStore_nativeDiscard(
    JNIEnv* env, jclass, jlong leaseHandle, jstring packageName, jstring manifestRelativePath) {
    return guarded(env, [&] {
        Utf8String package(env, packageName);
        Utf8String manifest(env, manifestRelativePath);
        return static_cast<jboolean>(live2d::package_store::discard(
            *getLease(leaseHandle), package.get(), manifest.get()));
    });
}
