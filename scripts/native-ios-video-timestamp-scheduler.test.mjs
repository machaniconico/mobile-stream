import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const sdkResult = spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], { encoding: "utf8" });
const macosSdk = sdkResult.status === 0 ? sdkResult.stdout.trim() : "";
const handler = readFileSync(
  resolve("ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift"),
  "utf8"
);

describe("iOS video timestamp scheduler", () => {
  it.skipIf(!macosSdk)("rebases a backward resume timestamp without breaking monotonic output", () => {
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "mlc-video-timestamp-"));
    const harness = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "video-timestamp-scheduler");
    const schedulerSource = extractSwiftBlock(
      handler,
      "fileprivate struct BroadcastVideoTimestampScheduler"
    );

    try {
      writeFileSync(
        harness,
        `import Foundation
import CoreMedia

${schedulerSource.replace("fileprivate struct", "struct")}

func seconds(_ time: CMTime) -> Double { CMTimeGetSeconds(time) }
func requireNear(_ actual: Double, _ expected: Double) {
    precondition(abs(actual - expected) < 0.000_001)
}

let duration = CMTime(value: 1, timescale: 30)
var scheduler = BroadcastVideoTimestampScheduler()
let first = scheduler.schedule(
    sourcePresentationTime: CMTime(seconds: 100, preferredTimescale: 600),
    frameDuration: duration
)!
let second = scheduler.schedule(
    sourcePresentationTime: CMTime(seconds: 100 + 1.0 / 30.0, preferredTimescale: 600),
    frameDuration: duration
)!
requireNear(seconds(first), 100)
requireNear(seconds(second), 100 + 1.0 / 30.0)

scheduler.resetForDiscontinuity()
let resumed = scheduler.schedule(sourcePresentationTime: .zero, frameDuration: duration)!
let resumedNext = scheduler.schedule(sourcePresentationTime: duration, frameDuration: duration)!
requireNear(seconds(resumed), 100 + 2.0 / 30.0)
requireNear(seconds(resumedNext), 100 + 3.0 / 30.0)
precondition(CMTimeCompare(resumed, second) > 0)

scheduler.resetForDiscontinuity()
let forwardResume = scheduler.schedule(
    sourcePresentationTime: CMTime(seconds: 105, preferredTimescale: 600),
    frameDuration: duration
)!
precondition(seconds(forwardResume) >= 105 - 0.000_001)

scheduler.resetForDiscontinuity()
let extremeForwardResume = scheduler.schedule(
    sourcePresentationTime: CMTime(seconds: 1_000_000_000, preferredTimescale: 600),
    frameDuration: duration
)!
requireNear(seconds(extremeForwardResume), 105 + 1.0 / 30.0)
let normalAfterExtreme = scheduler.schedule(
    sourcePresentationTime: CMTime(seconds: 105 + 2.0 / 30.0, preferredTimescale: 600),
    frameDuration: duration
)!
requireNear(seconds(normalAfterExtreme), 105 + 2.0 / 30.0)

scheduler.reset()
let resetFirst = scheduler.schedule(
    sourcePresentationTime: CMTime(seconds: 7, preferredTimescale: 600),
    frameDuration: duration
)!
requireNear(seconds(resetFirst), 7)
`,
        "utf8"
      );
      const compile = spawnSync(
        "xcrun",
        [
          "--sdk",
          "macosx",
          "swiftc",
          "-sdk",
          macosSdk,
          "-framework",
          "CoreMedia",
          harness,
          "-o",
          executable
        ],
        { encoding: "utf8", timeout: 5_000 }
      );
      expect(compile.status, compile.stderr || compile.stdout).toBe(0);
      const execute = spawnSync(executable, [], { encoding: "utf8", timeout: 5_000 });
      expect(execute.status, execute.stderr || execute.stdout).toBe(0);
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it("resets source mapping and forces a keyframe before pipeline pause completes", () => {
    const videoEncoder = extractSwiftBlock(handler, "final class BroadcastVideoEncoder");
    const pipeline = extractSwiftBlock(handler, "final class BroadcastUploadPipeline");
    const resetMethod = extractSwiftBlock(videoEncoder, "func resetForDiscontinuity()");
    const pauseMethod = extractSwiftBlock(pipeline, "func pause()");

    expect(resetMethod).toContain("presentationScheduler.resetForDiscontinuity()");
    expect(resetMethod).toContain("forceNextKeyframe = true");
    expect(pauseMethod).toContain("videoEncoder?.resetForDiscontinuity()");
    expect(pauseMethod.indexOf("videoEncoder?.resetForDiscontinuity()")).toBeLessThan(
      pauseMethod.indexOf("state = .paused")
    );
    expect(handler).not.toContain("private var nextFramePresentationTime");
  });
});

function extractSwiftBlock(source, signature) {
  const start = source.indexOf(signature);
  expect(start).toBeGreaterThanOrEqual(0);
  const opening = source.indexOf("{", start + signature.length);
  expect(opening).toBeGreaterThanOrEqual(0);
  let depth = 0;
  for (let index = opening; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  throw new Error(`Unterminated Swift block: ${signature}`);
}
