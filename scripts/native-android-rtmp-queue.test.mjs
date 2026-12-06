import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("Android RTMP media queue policy", () => {
  const policy = readFileSync(
    "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidRtmpMediaQueuePolicy.kt",
    "utf8",
  );
  const publisher = readFileSync(
    "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidMediaCodecRtmpPublisher.kt",
    "utf8",
  );
  const service = readFileSync(
    "android/app/src/main/java/com/mobilelivecaster/streaming/MediaProjectionService.kt",
    "utf8",
  );
  const policyTest = readFileSync(
    "android/app/src/test/java/com/mobilelivecaster/streaming/AndroidRtmpMediaQueuePolicyTest.kt",
    "utf8",
  );

  it("bounds queue duration across supported media rates", () => {
    expect(policy).toContain("TARGET_QUEUE_DURATION_MS = 1_500L");
    expect(policy).toContain("MIN_CAPACITY = 96");
    expect(policy).toContain("MAX_CAPACITY = 180");
    expect(policy).toContain("CONGESTION_PERCENT = 50f");
    expect(policy).toContain("audioFramesPerSecond");
    expect(policy).toContain("coerceIn(MIN_CAPACITY.toLong(), MAX_CAPACITY.toLong())");
    expect(policyTest).toContain("sizes the queue from video and AAC frame rates");
    expect(policyTest).toContain("clamps queue duration to production memory bounds");
  });

  it("configures and reports the actual direct publisher capacity", () => {
    expect(publisher).toContain("client.resizeCache(queueCapacity)");
    expect(publisher).toContain("configuredCacheSize = queueCapacity");
    expect(publisher).toContain("cacheSize = configuredCacheSize");
    expect(publisher).toContain(
      "client.hasCongestion(AndroidRtmpMediaQueuePolicy.CONGESTION_PERCENT)",
    );
    expect(publisher).not.toContain("cacheSize = client.cacheSize");
  });

  it("applies the same bounded policy to the RootEncoder compatibility path", () => {
    expect(service).toContain("private var genericPublisherQueueCapacity = 0");
    expect(service).toContain("streamClient.resizeCache(queueCapacity)");
    expect(service).toContain("genericPublisherQueueCapacity = queueCapacity");
    expect(service).toContain("cacheSize = genericPublisherQueueCapacity");
    expect(service).toContain(
      "client?.hasCongestion(AndroidRtmpMediaQueuePolicy.CONGESTION_PERCENT)",
    );
    expect(service).not.toContain("client?.getCacheSize()");
  });
});
