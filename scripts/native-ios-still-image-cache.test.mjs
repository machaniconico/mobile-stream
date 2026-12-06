import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const swiftSdkLookup =
  process.platform === "darwin"
    ? spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], { encoding: "utf8" })
    : { status: 1, stdout: "" };
const swiftSdk = swiftSdkLookup.status === 0 ? swiftSdkLookup.stdout.trim() : "";

describe("iOS ReplayKit still-image cache", () => {
  it.skipIf(!swiftSdk)("executes strict deterministic byte-budget policy transitions", () => {
    const workspace = resolve(import.meta.dirname, "..");
    const policySource = join(
      workspace,
      "ios/MobileLiveCasterBroadcastUpload/BroadcastStillImageCachePolicy.swift",
    );
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "mobile-live-caster-image-cache-"));
    const mainSource = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "image-cache-policy-tests");

    writeFileSync(
      mainSource,
      `func require(_ condition: @autoclosure () -> Bool, _ message: String) {
    if !condition() {
        fatalError(message)
    }
}

var policy = BroadcastStillImageCachePolicy(byteBudget: 10)
require(policy.byteBudget == 10 && policy.totalBytes == 0, "policy must start empty")

require(policy.insert(key: "a", byteCount: 4).cached, "first value must cache")
require(policy.insert(key: "b", byteCount: 3).cached, "second value must cache")
let firstEviction = policy.insert(key: "c", byteCount: 4)
require(firstEviction.cached, "fitting value must cache after eviction")
require(firstEviction.evictedKeys == ["a"], "oldest value must evict first")
require(policy.totalBytes == 7, "eviction accounting must remain exact")
require(policy.keysInLeastRecentlyUsedOrder == ["b", "c"], "LRU order must be deterministic")

require(policy.recordAccess(for: "b"), "cached access must succeed")
require(policy.keysInLeastRecentlyUsedOrder == ["c", "b"], "access must promote recency")
let secondEviction = policy.insert(key: "d", byteCount: 6)
require(secondEviction.evictedKeys == ["c"], "promoted value must survive the next eviction")
require(policy.totalBytes == 9, "cache must stay strictly below its budget")
require(policy.keysInLeastRecentlyUsedOrder == ["b", "d"], "post-eviction order must be stable")

require(policy.insert(key: "e", byteCount: 1).cached, "exact-budget insertion must cache")
require(policy.totalBytes == policy.byteBudget, "exact-budget cache must be permitted")
let beforeOversized = policy.keysInLeastRecentlyUsedOrder
let oversized = policy.insert(key: "oversized", byteCount: 11)
require(!oversized.cached, "oversized value must be returned uncached")
require(oversized.evictedKeys.isEmpty, "oversized value must not evict useful entries")
require(policy.totalBytes == 10 && policy.keysInLeastRecentlyUsedOrder == beforeOversized, "oversized rejection must not mutate cache state")

let replacement = policy.insert(key: "b", byteCount: 5)
require(replacement.cached, "replacement within budget must cache")
require(replacement.evictedKeys == ["b", "d"], "replacement and pressure evictions must be ordered")
require(policy.totalBytes == 6, "replacement accounting must remove the previous cost")
require(policy.keysInLeastRecentlyUsedOrder == ["e", "b"], "replacement must become most recent")

let removed = policy.removeAll()
require(removed == ["e", "b"], "removeAll must report deterministic reference-release order")
require(policy.totalBytes == 0 && policy.keysInLeastRecentlyUsedOrder.isEmpty, "removeAll must clear policy state")
require(!policy.recordAccess(for: "missing"), "missing access must not mutate policy")

var zeroBudgetPolicy = BroadcastStillImageCachePolicy(byteBudget: 0)
require(!zeroBudgetPolicy.insert(key: "value", byteCount: 1).cached, "zero-byte budget must reject every value")
require(zeroBudgetPolicy.totalBytes == 0, "zero-byte rejection must preserve accounting")

var admission = BroadcastStillImageCacheAdmission()
let initialGeneration = admission.generation
require(admission.isEnabled, "cache admission must start enabled")
require(admission.setEnabled(false), "entering pressure must request an entry purge")
require(!admission.isEnabled && admission.generation != initialGeneration, "pressure must disable and invalidate admission")
require(!admission.permits(expectedGeneration: initialGeneration), "a pre-pressure decode must not be admitted")
let pressureGeneration = admission.generation
require(!admission.setEnabled(false), "repeated pressure samples must be idempotent")
require(admission.generation == pressureGeneration, "repeated pressure must not churn generations")
require(!admission.setEnabled(true), "leaving pressure must not request another purge")
require(admission.permits(expectedGeneration: admission.generation), "current post-pressure work must be admitted")
let enabledGeneration = admission.generation
admission.invalidate()
require(!admission.permits(expectedGeneration: enabledGeneration), "explicit purge must reject in-flight work")

let stableTargetA = broadcastStillImageTargetSize(
    width: 705,
    height: 1_001,
    pixelQuantum: 64,
    maximumLongEdge: 1_920,
    maximumPixelCount: 1_920 * 1_080
)
let stableTargetB = broadcastStillImageTargetSize(
    width: 735,
    height: 1_015,
    pixelQuantum: 64,
    maximumLongEdge: 1_920,
    maximumPixelCount: 1_920 * 1_080
)
require(stableTargetA == stableTargetB, "nearby animated sizes must share a decode bucket")
require(stableTargetA == BroadcastStillImageTargetSize(width: 768, height: 1_024), "decode bucket must round upward")

let boundedTarget = broadcastStillImageTargetSize(
    width: 4_000,
    height: 3_000,
    pixelQuantum: 64,
    maximumLongEdge: 1_920,
    maximumPixelCount: 1_920 * 1_080
)
require(max(boundedTarget.width, boundedTarget.height) <= 1_920, "decode target must enforce its long-edge cap")
require(boundedTarget.width * boundedTarget.height <= 1_920 * 1_080, "decode target must enforce its pixel budget")
require(
    broadcastStillImageTargetSize(
        width: Double.nan,
        height: 100,
        pixelQuantum: 64,
        maximumLongEdge: 1_920,
        maximumPixelCount: 1_920 * 1_080
    ) == BroadcastStillImageTargetSize(width: 0, height: 0),
    "invalid target dimensions must be rejected"
)

print("iOS still-image cache policy tests passed")
`,
      "utf8",
    );

    try {
      const targetArchitecture = process.arch === "arm64" ? "arm64" : "x86_64";
      const compilation = spawnSync(
        "xcrun",
        [
          "--sdk",
          "macosx",
          "swiftc",
          "-sdk",
          swiftSdk,
          "-target",
          `${targetArchitecture}-apple-macosx15.0`,
          policySource,
          mainSource,
          "-o",
          executable,
        ],
        { cwd: workspace, encoding: "utf8" },
      );
      expect(compilation.status, compilation.stderr || compilation.stdout).toBe(0);

      const execution = spawnSync(executable, [], { cwd: workspace, encoding: "utf8" });
      expect(execution.status, execution.stderr || execution.stdout).toBe(0);
      expect(execution.stdout).toContain("iOS still-image cache policy tests passed");
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it("wires ImageIO variants, pressure purges, and extension target membership", () => {
    const workspace = resolve(import.meta.dirname, "..");
    const cache = readFileSync(
      join(workspace, "ios/MobileLiveCasterBroadcastUpload/BroadcastStillImageCache.swift"),
      "utf8",
    );
    const sampleHandler = readFileSync(
      join(workspace, "ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift"),
      "utf8",
    );
    const project = readFileSync(
      join(workspace, "ios/MobileLiveCaster.xcodeproj/project.pbxproj"),
      "utf8",
    );

    expect(cache).toContain("static let byteBudget = 24 * 1_024 * 1_024");
    expect(cache).toContain("CGImageSourceCreateThumbnailAtIndex");
    expect(cache).toContain("kCGImageSourceCreateThumbnailWithTransform: true");
    expect(cache).toContain("targetPixelQuantum = 64");
    expect(cache).toContain("setStorageEnabled(_ enabled: Bool)");
    expect(cache).toContain("expectedGeneration: admissionSnapshot.generation");
    expect(cache.indexOf("guard admissionSnapshot.isEnabled else")).toBeLessThan(
      cache.indexOf("Self.downsampledImage(at: canonicalURL"),
    );
    expect(cache).not.toContain("UTType.png.identifier");
    expect(cache).not.toContain("UTType.jpeg.identifier");
    expect(cache).toContain("modificationTimeBits");
    expect(cache).toContain("fileNumber");
    expect(sampleHandler).not.toContain("private var cachedImages:");
    expect(sampleHandler).not.toContain("private var cachedRiggedImages:");
    expect(sampleHandler).toContain("BroadcastStillImageCache.shared.removeAll()");
    expect(sampleHandler).toContain("setStorageEnabled(Self.allowsStillImageCaching(for: state))");
    expect(project).toContain("BroadcastStillImageCachePolicy.swift in Sources");
    expect(project).toContain("BroadcastStillImageCache.swift in Sources");
  });
});
