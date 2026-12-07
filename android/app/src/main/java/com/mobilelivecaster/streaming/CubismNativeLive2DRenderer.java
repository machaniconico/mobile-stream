package com.mobilelivecaster.streaming;

import java.nio.ByteBuffer;

final class CubismNativeLive2DRenderer {
    static {
        System.loadLibrary("livecaster_package_store");
    }

    private CubismNativeLive2DRenderer() {}

    static native int nativeRendererAbiVersion();
    static native long nativeCreateRenderer();
    static native String[] nativeLoadModel(long renderer, byte[] moc3, byte[] pose3Json, int textureCount);
    static native void nativeBindTexture(long renderer, int index, ByteBuffer rgba, int width, int height);
    static native long nativeRender(
        long renderer, int width, int height, String[] parameterIds, float[] values, ByteBuffer outRgba
    );
    static native void nativeUnloadModel(long renderer);
    static native void nativeDestroyRenderer(long renderer);
    static native long nativeOutstandingAllocationCount();
}
