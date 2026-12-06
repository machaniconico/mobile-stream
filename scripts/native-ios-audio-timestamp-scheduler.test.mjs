import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const handler = readFileSync("ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift", "utf8");
const macosSdk = spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], {
  encoding: "utf8",
});
const sdkPath = macosSdk.status === 0 ? macosSdk.stdout.trim() : "";

describe("iOS audio timestamp scheduler", () => {
  it.skipIf(!sdkPath)("keeps AAC timestamps monotonic across backward and forward resume clocks", () => {
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "mlc-audio-timestamp-"));
    const harness = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "audio-timestamp-scheduler");
    const schedulerSource = extractSwiftBlock(
      handler,
      "fileprivate struct BroadcastAudioTimestampScheduler",
    );

    try {
      writeFileSync(
        harness,
        `${schedulerSource.replace("fileprivate struct", "struct")}

func requireNear(_ actual: Double, _ expected: Double) {
    precondition(abs(actual - expected) < 0.000_001)
}

let duration = 1024.0 / 48_000.0
var scheduler = BroadcastAudioTimestampScheduler()
precondition(scheduler.observeSourcePresentationTime(100, minimumFrameDurationSeconds: duration))
let first = scheduler.schedule(frameDurationSeconds: duration)!
let second = scheduler.schedule(frameDurationSeconds: duration)!
requireNear(first, 100)
requireNear(second, 100 + duration)

scheduler.resetForDiscontinuity()
precondition(scheduler.observeSourcePresentationTime(0, minimumFrameDurationSeconds: duration))
let resumed = scheduler.schedule(frameDurationSeconds: duration)!
requireNear(resumed, 100 + duration * 2)
precondition(resumed > second)

scheduler.resetForDiscontinuity()
precondition(scheduler.observeSourcePresentationTime(105, minimumFrameDurationSeconds: duration))
let forwardResume = scheduler.schedule(frameDurationSeconds: duration)!
requireNear(forwardResume, 105)

scheduler.reset()
precondition(scheduler.observeSourcePresentationTime(3, minimumFrameDurationSeconds: duration))
requireNear(scheduler.schedule(frameDurationSeconds: duration)!, 3)
precondition(!scheduler.observeSourcePresentationTime(.nan, minimumFrameDurationSeconds: duration))
precondition(!scheduler.observeSourcePresentationTime(
    9_007_199_254_740_992,
    minimumFrameDurationSeconds: duration
))
precondition(scheduler.observeSourcePresentationTime(4, minimumFrameDurationSeconds: duration))
requireNear(scheduler.schedule(frameDurationSeconds: duration)!, 3 + duration)
precondition(scheduler.schedule(frameDurationSeconds: 0) == nil)
precondition(scheduler.schedule(frameDurationSeconds: .infinity) == nil)
print("ok")
`,
        "utf8",
      );

      const compile = spawnSync(
        "xcrun",
        ["--sdk", "macosx", "swiftc", "-sdk", sdkPath, harness, "-o", executable],
        { encoding: "utf8" },
      );
      expect(compile.status, compile.stderr || compile.stdout).toBe(0);
      const execute = spawnSync(executable, [], { encoding: "utf8" });
      expect(execute.status, execute.stderr || execute.stdout).toBe(0);
      expect(execute.stdout.trim()).toBe("ok");
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it("rebases queued audio on discontinuity and fully resets only on encoder finish", () => {
    const audioEncoder = extractSwiftBlock(handler, "final class BroadcastAudioEncoder");
    const encodeLocked = extractSwiftBlock(
      audioEncoder,
      "private func encodeLocked(_ sampleBuffer: CMSampleBuffer, source: BroadcastAudioSource) throws -> Int",
    );
    const encodeMixedSamples = extractSwiftBlock(audioEncoder, "private func encodeMixedSamples(");
    const clearMixerQueues = extractSwiftBlock(audioEncoder, "private func clearMixerQueuesLocked()");
    const finish = extractSwiftBlock(audioEncoder, "func finish()");

    expect(encodeLocked).toContain(
      "mixerTimestampScheduler.observeSourcePresentationTime("
    );
    expect(encodeLocked).toContain("minimumFrameDurationSeconds: mixerFrameDurationSeconds");
    expect(encodeMixedSamples).toContain("mixerTimestampScheduler.schedule(");
    expect(clearMixerQueues).toContain("mixerTimestampScheduler.resetForDiscontinuity()");
    expect(finish).toContain("mixerTimestampScheduler.reset()");
    expect(audioEncoder).not.toContain("mixerNextPresentationTimeSeconds");
  });
});

function extractSwiftBlock(source, signature) {
  const start = source.indexOf(signature);
  expect(start).toBeGreaterThanOrEqual(0);
  const openingBrace = source.indexOf("{", start + signature.length);
  expect(openingBrace).toBeGreaterThanOrEqual(0);

  let depth = 0;
  for (let index = openingBrace; index < source.length; index += 1) {
    if (source[index] === "{") {
      depth += 1;
    } else if (source[index] === "}") {
      depth -= 1;
      if (depth === 0) {
        return source.slice(start, index + 1);
      }
    }
  }
  throw new Error(`unterminated Swift block: ${signature}`);
}
