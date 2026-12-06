import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const sdkResult =
  process.platform === "darwin"
    ? spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], {
        encoding: "utf8",
      })
    : { status: 1, stdout: "" };
const swiftSdk = sdkResult.status === 0 ? sdkResult.stdout.trim() : "";

describe("native microphone limiter", () => {
  it("keeps compressor makeup before the limiter on both platforms", () => {
    const workspace = resolve(import.meta.dirname, "..");
    const iosProcessor = readFileSync(
      join(
        workspace,
        "ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift",
      ),
      "utf8",
    );
    const androidProcessor = readFileSync(
      join(
        workspace,
        "android/app/src/main/java/com/mobilelivecaster/streaming/MicPcmProcessor.kt",
      ),
      "utf8",
    );

    expectOrdered(iosProcessor, [
      "normalized *= appliedGain",
      "normalized *= compressorMakeupGain",
      "if abs(normalized) > BroadcastAudioSoftLimiter.kneeStart",
      "processed[sampleIndex] = BroadcastAudioSoftLimiter.limit(normalized)",
    ]);
    expectOrdered(androidProcessor, [
      "normalized *= appliedGain",
      "normalized *= compressorMakeupGain",
      "if (abs(normalized) > NativeAudioSoftLimiter.KNEE_START)",
      "normalized = softLimit(normalized)",
    ]);
  });

  it.skipIf(!swiftSdk)(
    "keeps iOS unity gain below the limiter threshold",
    () => {
      const workspace = resolve(import.meta.dirname, "..");
      const handler = readFileSync(
        join(
          workspace,
          "ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift",
        ),
        "utf8",
      );
      const temporaryDirectory = mkdtempSync(
        join(tmpdir(), "mobile-live-caster-mic-limiter-"),
      );
      const mainSource = join(temporaryDirectory, "main.swift");
      const executable = join(temporaryDirectory, "mic-limiter-tests");

      const source = [
        "import Foundation",
        declarationBlock(handler, "struct BroadcastMicEffectsConfiguration"),
        declarationBlock(
          handler,
          "fileprivate struct BroadcastMicrophoneProcessingResult",
        ).replace("fileprivate struct", "struct"),
        declarationBlock(
          handler,
          "fileprivate enum BroadcastAudioSoftLimiter",
        ).replace("fileprivate enum", "enum"),
        declarationBlock(
          handler,
          "private final class BroadcastMicrophoneProcessor",
        ),
        `
func require(_ condition: @autoclosure () -> Bool, _ message: String) {
    if !condition() {
        fputs("FAILED: \\(message)\\n", stderr)
        exit(1)
    }
}

func approximatelyEqual(_ lhs: Float, _ rhs: Float, tolerance: Float = 0.000_001) -> Bool {
    abs(lhs - rhs) <= tolerance
}

// The noise gate starts closed at zero gain and ramps up over a 5ms attack, so a
// fresh processor would attenuate the opening samples of any chunk. These limiter
// assertions are about the limiter's steady-state transfer curve, not the gate
// envelope, so drive the gate fully open first and assert on the chunk that follows.
private func openedProcessor(_ configuration: BroadcastMicEffectsConfiguration) -> BroadcastMicrophoneProcessor {
    let processor = BroadcastMicrophoneProcessor(configuration: configuration)
    _ = processor.process(
        [Float](repeating: 0.5, count: 4_800),
        channelCount: 1,
        sampleRate: 48_000
    )
    return processor
}

let clean = BroadcastMicEffectsConfiguration(payload: [
    "enabled": true,
    "presetId": "clean",
    "inputGainDb": 0,
    "noiseGateDb": -70,
    "compression": 0
])
let quietSamples: [Float] = [-0.5, -0.1, 0, 0.1, 0.5]
let quiet = openedProcessor(clean).process(
    quietSamples,
    channelCount: 1,
    sampleRate: 48_000
)
require(quiet.applied, "enabled processing must report that it ran")
require(quiet.limitedSamples == 0, "ordinary samples must not be reported as limiter activity")
require(
    zip(quiet.samples, quietSamples).allSatisfy { pair in
        approximatelyEqual(pair.0, pair.1)
    },
    "sub-threshold clean audio must retain unity gain"
)

let hot = openedProcessor(clean).process(
    [-1, 1],
    channelCount: 1,
    sampleRate: 48_000
)
require(hot.limitedSamples == 2, "only over-threshold samples must count as limiter activity")
require(hot.samples.allSatisfy { abs($0) > 0.85 && abs($0) < 0.9 }, "the soft limiter must retain level with -1 dBFS headroom")
require(approximatelyEqual(hot.samples[0], -hot.samples[1]), "the limiter must remain sign-symmetric")

let maximumGain = BroadcastMicEffectsConfiguration(payload: [
    "enabled": true,
    "presetId": "clean",
    "inputGainDb": 12,
    "noiseGateDb": -70,
    "compression": 0,
    "eqLowDb": 12,
    "eqMidDb": 12,
    "eqHighDb": 12
])
let maximumGainResult = openedProcessor(maximumGain).process(
    [Float](repeating: 1, count: 4_800),
    channelCount: 1,
    sampleRate: 48_000
)
require(
    maximumGainResult.samples.allSatisfy { abs($0) <= BroadcastAudioSoftLimiter.truePeakCeiling },
    "legal maximum gain and EQ must remain below the true-peak ceiling"
)
require(
    maximumGainResult.samples.allSatisfy { abs($0) < 1 },
    "legal maximum gain and EQ must never emit full-scale samples"
)

let compressed = BroadcastMicEffectsConfiguration(payload: [
    "enabled": true,
    "presetId": "clean",
    "inputGainDb": 0,
    "noiseGateDb": -70,
    "compression": 1
])
let compressedResult = openedProcessor(compressed).process(
    [0.8],
    channelCount: 1,
    sampleRate: 48_000
)
require(compressedResult.limitedSamples == 0, "compression below the limiter threshold must not be mislabeled")
require(compressedResult.compressedSamples == 1, "steady compression must report compressor activity")
require(compressedResult.maximumCompressorGainReductionDb > 0, "compression must report gain reduction")

let makeupOnly = BroadcastMicEffectsConfiguration(payload: [
    "enabled": true,
    "presetId": "clean",
    "inputGainDb": 0,
    "noiseGateDb": -70,
    "compression": 0,
    "compressorAdvancedEnabled": true,
    "compressorThresholdDb": -40,
    "compressorRatio": 1,
    "compressorKneeDb": 0,
    "compressorAttackMs": 1,
    "compressorReleaseMs": 1_000,
    "compressorMakeupGainDb": 12
])
let makeupResult = openedProcessor(makeupOnly).process(
    [-0.5, 0.5],
    channelCount: 1,
    sampleRate: 48_000
)
require(makeupResult.compressedSamples == 0, "makeup-only mode must not report gain reduction")
require(makeupResult.maximumCompressorGainReductionDb == 0, "makeup-only mode must retain zero gain-reduction telemetry")
require(makeupResult.limitedSamples == 2, "makeup gain above the knee must be counted by the limiter")
require(
    makeupResult.samples.allSatisfy { abs($0) <= BroadcastAudioSoftLimiter.truePeakCeiling },
    "post-makeup samples must remain below the true-peak ceiling"
)
require(approximatelyEqual(makeupResult.samples[0], -makeupResult.samples[1]), "post-makeup limiting must remain sign-symmetric")

print("iOS microphone limiter behavioral tests passed")
`,
      ].join("\n\n");
      writeFileSync(mainSource, source, "utf8");

      try {
        const architecture = process.arch === "arm64" ? "arm64" : "x86_64";
        const compilation = spawnSync(
          "xcrun",
          [
            "--sdk",
            "macosx",
            "swiftc",
            "-sdk",
            swiftSdk,
            "-target",
            `${architecture}-apple-macosx15.0`,
            mainSource,
            "-o",
            executable,
          ],
          { cwd: workspace, encoding: "utf8" },
        );
        expect(
          compilation.status,
          compilation.stderr || compilation.stdout,
        ).toBe(0);

        const execution = spawnSync(executable, [], {
          cwd: workspace,
          encoding: "utf8",
        });
        expect(execution.status, execution.stderr || execution.stdout).toBe(0);
        expect(execution.stdout).toContain(
          "iOS microphone limiter behavioral tests passed",
        );
      } finally {
        rmSync(temporaryDirectory, { recursive: true, force: true });
      }
    },
  );
});

const declarationBlock = (source, signature) => {
  const start = source.indexOf(signature);
  expect(start).toBeGreaterThanOrEqual(0);
  const bodyStart = source.indexOf("{", start);
  let depth = 0;
  for (let index = bodyStart; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}") depth -= 1;
    if (depth === 0) return source.slice(start, index + 1);
  }
  throw new Error(`Unterminated declaration: ${signature}`);
};

const expectOrdered = (source, fragments) => {
  let previousIndex = -1;
  for (const fragment of fragments) {
    const index = source.indexOf(fragment, previousIndex + 1);
    expect(
      index,
      `Missing or out-of-order limiter fragment: ${fragment}`,
    ).toBeGreaterThan(previousIndex);
    previousIndex = index;
  }
};
