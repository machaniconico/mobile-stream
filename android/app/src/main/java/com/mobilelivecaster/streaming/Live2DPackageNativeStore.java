package com.mobilelivecaster.streaming;

final class Live2DPackageNativeStore {
    static {
        System.loadLibrary("livecaster_package_store");
    }

    private Live2DPackageNativeStore() {}

    static native long nativeAcquire(String parentPath, String storageName);
    static native void nativeRelease(long lease);
    static native void nativeScavenge(long lease);
    static native long nativeCreateTransaction(long lease, String directoryName);
    static native void nativeCloseTransaction(long transaction);
    static native void nativeEnsureDirectory(long transaction, String relativePath);
    static native int nativeOpenNewFile(long transaction, String relativePath);
    static native void nativeSealFile(long transaction, String relativePath, long expectedSize);
    static native byte[] nativeReadFile(long transaction, String relativePath, int maximumBytes);
    static native void nativeCommit(long transaction);
    static native void nativeAbort(long transaction);
    static native boolean nativeVerifyCommittedPublication(long transaction);
    static native long[] nativeStoredPackageStats(long lease);
    static native boolean nativeDiscard(long lease, String packageName, String manifestRelativePath);
    static native boolean nativeSdkAvailable();
    static native long nativeSdkCoreVersion();
    static native String nativeSdkFingerprint();
    static native String nativeSdkMode();
    static native boolean nativeSdkReleaseTrustVerified();
}
