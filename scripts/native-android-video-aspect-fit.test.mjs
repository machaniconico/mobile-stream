import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("Android direct MediaCodec aspect-fit video rendering", () => {
  it("keeps capture geometry, black framing, and the compositor connected", () => {
    const aspectFit = readFileSync(
      "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidVideoAspectFit.kt",
      "utf8",
    );
    const compositor = readFileSync(
      "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidSceneCompositor.kt",
      "utf8",
    );
    const directStream = readFileSync(
      "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidMediaCodecDirectStream.kt",
      "utf8",
    );
    const resizeTransaction = readFileSync(
      "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidCaptureResizeTransaction.kt",
      "utf8",
    );
    const service = readFileSync(
      "android/app/src/main/java/com/mobilelivecaster/streaming/MediaProjectionService.kt",
      "utf8",
    );
    const quarantine = readFileSync(
      "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidCleanupQuarantine.kt",
      "utf8",
    );

    expect(aspectFit).toContain("val scale = minOf(");
    expect(aspectFit).toContain("val left = (targetWidth - scaledWidth) / 2.0");
    expect(aspectFit).toContain("val top = (targetHeight - scaledHeight) / 2.0");
    expect(compositor).toContain("canvas.drawColor(Color.BLACK)");
    expect(compositor).toContain("AndroidVideoAspectFit.destinationRect(");
    expect(compositor).not.toContain(
      "RectF(0f, 0f, targetWidth.toFloat(), targetHeight.toFloat()),\n                        screenPaint",
    );
    expect(directStream).toContain("screenSource = screenSourceRect.takeIf { screenBitmap != null }");
    expect(directStream).toContain("val captureSize = captureSizeForCurrentDisplay(nextProfile)");
    expect(directStream).toContain("appContext.resources.configuration.densityDpi");
    expect(directStream).toContain("applyPendingCaptureResize()");
    expect(directStream).toContain("AndroidCaptureResizeTransaction.execute(");
    expect(directStream).toContain("captureResizeMailbox.takePending()");
    expect(directStream).toContain("retainReaderForCloseRetry = retainedScreenImageReaders::retain");
    expect(directStream).toContain("closeOwnedScreenImageReadersWithRetry()");
    expect(resizeTransaction).toContain("setSurface(null)");
    expect(resizeTransaction).toContain("resizeDisplay(nextSize)");
    expect(resizeTransaction).toContain("setSurface(surfaceOf(nextReader))");
    expect(resizeTransaction).toContain("resizeDisplay(currentSize)");
    expect(resizeTransaction).toContain("setSurface(previousReader?.let(surfaceOf))");
    expect(resizeTransaction).toContain("if (primary !== secondary)");
    expect(directStream).toContain("windowManager.maximumWindowMetrics.bounds");
    expect(service).toContain("override fun onCapturedContentResize(width: Int, height: Int)");
    expect(service).toContain("directMediaCodecStream?.requestCaptureResize(width, height)");
    expect(service).toContain("directMediaCodecStream?.requestCaptureResizeToCurrentDisplay()");
    const quarantineRetain = "AndroidDirectStreamCleanupQuarantine.retain(directStream)";
    const streamStop = "directStream.stop { cleanupResult ->";
    expect(service).toContain(quarantineRetain);
    expect(service).toContain(streamStop);
    expect(service.indexOf(quarantineRetain)).toBeLessThan(service.indexOf(streamStop));
    expect(service).toContain(
      "AndroidDirectStreamCleanupQuarantine.complete(\n" +
        "                        directStream,\n" +
        "                        cleanupResult.released\n" +
        "                    )",
    );
    expect(quarantine).toContain("if (owners.none { it === owner })");
    expect(quarantine).toContain("if (released) {\n            release(owner)\n        }");
  });
});
