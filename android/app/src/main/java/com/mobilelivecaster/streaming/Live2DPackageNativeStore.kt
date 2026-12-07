package com.mobilelivecaster.streaming

import android.os.ParcelFileDescriptor
import java.io.Closeable

internal class Live2DPackageStorageLease private constructor(
    private var nativeHandle: Long
) : Closeable {
    companion object {
        fun acquire(parentPath: String, storageName: String): Live2DPackageStorageLease {
            require(
                storageName.isNotBlank() &&
                    storageName != "." &&
                    storageName != ".." &&
                    !storageName.contains('/') &&
                    !storageName.contains('\\') &&
                    !storageName.contains('\u0000')
            ) {
                "Live2D package storage name is invalid"
            }
            val handle = Live2DPackageNativeStore.nativeAcquire(parentPath, storageName)
            check(handle != 0L) { "Live2D package storage lease could not be acquired" }
            return Live2DPackageStorageLease(handle)
        }
    }

    fun scavenge() = Live2DPackageNativeStore.nativeScavenge(requireHandle())

    fun createTransaction(directoryName: String): Live2DPackageTransaction {
        val handle = Live2DPackageNativeStore.nativeCreateTransaction(requireHandle(), directoryName)
        check(handle != 0L) { "Live2D package transaction could not be created" }
        return Live2DPackageTransaction(handle)
    }

    fun storedPackageStats(): Live2DStoredPackageStats {
        val values = Live2DPackageNativeStore.nativeStoredPackageStats(requireHandle())
        check(values.size == 2) { "Live2D package storage returned invalid quota state" }
        return Live2DStoredPackageStats(values[0], values[1])
    }

    fun discard(packageName: String, manifestRelativePath: String): Boolean =
        Live2DPackageNativeStore.nativeDiscard(requireHandle(), packageName, manifestRelativePath)

    override fun close() {
        val handle = nativeHandle
        nativeHandle = 0L
        if (handle != 0L) {
            Live2DPackageNativeStore.nativeRelease(handle)
        }
    }

    private fun requireHandle(): Long {
        check(nativeHandle != 0L) { "Live2D package storage lease is closed" }
        return nativeHandle
    }
}

internal class Live2DPackageTransaction internal constructor(
    private var nativeHandle: Long
) : Closeable {
    fun ensureDirectory(relativePath: String) =
        Live2DPackageNativeStore.nativeEnsureDirectory(requireHandle(), relativePath)

    fun openNewFile(relativePath: String): ParcelFileDescriptor {
        val descriptor = Live2DPackageNativeStore.nativeOpenNewFile(requireHandle(), relativePath)
        check(descriptor >= 0) { "Live2D package file could not be created" }
        return ParcelFileDescriptor.adoptFd(descriptor)
    }

    fun readFile(relativePath: String, maximumBytes: Int): ByteArray =
        Live2DPackageNativeStore.nativeReadFile(requireHandle(), relativePath, maximumBytes)

    fun sealFile(relativePath: String, expectedSize: Long) =
        Live2DPackageNativeStore.nativeSealFile(requireHandle(), relativePath, expectedSize)

    fun commit() = Live2DPackageNativeStore.nativeCommit(requireHandle())

    fun abort() = Live2DPackageNativeStore.nativeAbort(requireHandle())

    fun verifyCommittedPublication(): Boolean =
        Live2DPackageNativeStore.nativeVerifyCommittedPublication(requireHandle())

    override fun close() {
        val handle = nativeHandle
        nativeHandle = 0L
        if (handle != 0L) {
            Live2DPackageNativeStore.nativeCloseTransaction(handle)
        }
    }

    private fun requireHandle(): Long {
        check(nativeHandle != 0L) { "Live2D package transaction is closed" }
        return nativeHandle
    }
}

internal data class Live2DStoredPackageStats(
    val packageCount: Long,
    val totalBytes: Long
)

internal data class Live2DNativeSdkStatus(
    val available: Boolean,
    val coreVersion: Long,
    val fingerprint: String,
    val mode: String,
    val releaseTrustVerified: Boolean
)

internal fun live2DNativeSdkStatus(): Live2DNativeSdkStatus {
    val fingerprint = Live2DPackageNativeStore.nativeSdkFingerprint()
    val available = Live2DPackageNativeStore.nativeSdkAvailable()
    val coreVersion = Live2DPackageNativeStore.nativeSdkCoreVersion()
    val mode = Live2DPackageNativeStore.nativeSdkMode().trim().lowercase()
    val releaseTrustVerified = Live2DPackageNativeStore.nativeSdkReleaseTrustVerified()
    return Live2DNativeSdkStatus(
        available = available && coreVersion > 0L && fingerprint.matches(Regex("^[0-9a-f]{64}$")),
        coreVersion = coreVersion,
        fingerprint = fingerprint,
        mode = if (mode == "development" || mode == "release") mode else "none",
        releaseTrustVerified = releaseTrustVerified && mode == "release"
    )
}
