import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const sdkResult =
  process.platform === "darwin"
    ? spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], { encoding: "utf8" })
    : { status: 1, stdout: "" };
const swiftSdk = sdkResult.status === 0 ? sdkResult.stdout.trim() : "";

describe("native microphone noise gate", () => {
  it.skipIf(!swiftSdk)("gates microphone audio with a stateful hysteresis envelope", () => {
    const workspace = resolve(import.meta.dirname, "..");
    const handler = readFileSync(
      join(workspace, "ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift"),
      "utf8",
    );
    const processor = declarationBlock(handler, "private final class BroadcastMicrophoneProcessor");
    expect(processor).toContain("private static let gateUnityEpsilon: Float = 0.0001");
    expect(processor).toContain("private static let minimumSampleRate: Double = 8_000");
    expect(processor).toContain("private static let maximumSampleRate: Double = 192_000");
    expect(processor).toContain("private var partialFrameSampleCount = 0");
    expect(processor).toContain("private var partialFramePeak: Float = 0");
    expect(processor).toContain("private var partialFrameGateGain: Float = 0");
    expect(processor).toContain("private var partialFrameChannelCount = 0");
    expect(processor).toContain("let resolvedChannelCount = min(max(channelCount, 1), 2)");
    expect(processor).not.toContain("frameStart + resolvedChannelCount");
    const resolvedRateIndex = processor.indexOf(
      "let resolvedSampleRate = Self.resolveSampleRate(sampleRate)",
    );
    expect(resolvedRateIndex).toBeGreaterThanOrEqual(0);
    expect(resolvedRateIndex).toBeLessThan(processor.indexOf("let robotStep"));
    expect(resolvedRateIndex).toBeLessThan(processor.indexOf("Darwin.exp"));
    expect(resolvedRateIndex).toBeLessThan(processor.indexOf("let gateHoldFrames = max(Int("));

    const liveUpdate = declarationBlock(handler, "func updateLiveProcessing(");
    const guardedLiveUpdate = declarationBlock(liveUpdate, "if micEffectsChanged");
    const unguardedLiveUpdate = liveUpdate.replace(guardedLiveUpdate, "");
    expect(liveUpdate).toContain("micEffectsChanged: Bool");
    for (const guardedLine of [
      "microphoneProcessor = BroadcastMicrophoneProcessor(configuration: micEffects)",
      "let monitorSnapshot = microphoneMonitor.updateConfiguration(micEffects)",
      "currentStats.updateMicEffectsConfiguration(micEffects)",
      "currentStats.recordMicrophoneMonitor(monitorSnapshot)",
    ]) {
      expect(guardedLiveUpdate).toContain(guardedLine);
      expect(unguardedLiveUpdate).not.toContain(guardedLine);
    }
    expect(liveUpdate).not.toContain("microphoneMonitor.finish()")
    expect(liveUpdate).not.toContain("microphoneMonitor = BroadcastMicrophoneMonitor")
    expect(unguardedLiveUpdate).toContain("appGain = broadcastMixer.appAudio.effectiveVolume");
    expect(unguardedLiveUpdate).toContain(
      "microphoneGain = broadcastMixer.mic.effectiveVolume",
    );
    expect(handler).toContain(
      "let micEffectsChanged = nextConfiguration.micEffects != currentConfiguration.micEffects",
    );
    const normalizedHandler = handler.replace(/\s+/g, " ");
    expect(normalizedHandler).toContain(
      [
        "liveProcessingAudioEncoder?.updateLiveProcessing(",
        "micEffects: nextConfiguration.micEffects,",
        "broadcastMixer: nextConfiguration.broadcastMixer,",
        "micEffectsChanged: micEffectsChanged",
        ")",
      ].join(" "),
    );
    expect(handler).not.toContain("micEffectsChanged: true");
    expect(handler).not.toContain("micEffectsChanged: false");
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "mobile-live-caster-mic-noise-gate-"));
    const mainSource = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "mic-noise-gate-tests");

    const source = [
      "import Foundation",
      declarationBlock(handler, "struct BroadcastMicEffectsConfiguration"),
      declarationBlock(handler, "fileprivate struct BroadcastMicrophoneProcessingResult").replace(
        "fileprivate struct",
        "struct",
      ),
      declarationBlock(handler, "fileprivate enum BroadcastAudioSoftLimiter").replace(
        "fileprivate enum",
        "enum",
      ),
      processor,
      `
func require(_ condition: @autoclosure () -> Bool, _ message: String) {
    if !condition() {
        fputs("FAILED: \\(message)\\n", stderr)
        exit(1)
    }
}

let sampleRate: Double = 48_000
// -40 dBFS gate: opens at 0.01, closes at 0.007 (0.7 hysteresis ratio).
let gated = BroadcastMicEffectsConfiguration(payload: [
    "enabled": true,
    "presetId": "clean",
    "inputGainDb": 0,
    "noiseGateDb": -40,
    "compression": 0
])
let openThreshold: Float = 0.01
let closeThreshold: Float = openThreshold * 0.7

private func makeProcessor() -> BroadcastMicrophoneProcessor {
    BroadcastMicrophoneProcessor(configuration: gated)
}

func tone(_ amplitude: Float, _ count: Int, channels: Int = 1) -> [Float] {
    (0..<(count * channels)).map { index in
        // Alternate sign so the frame peak equals the amplitude while the
        // waveform still swings like real audio rather than a DC offset.
        (index / channels) % 2 == 0 ? amplitude : -amplitude
    }
}

// --- initial silence -------------------------------------------------------
// A fresh processor starts closed at zero gain: sub-threshold noise must be
// silenced outright and reported as gated, never leaked at unity.
let silenceSamples = tone(0.002, 480)
let silence = makeProcessor().process(silenceSamples, channelCount: 1, sampleRate: sampleRate)
require(silence.applied, "enabled processing must report that it ran")
require(silence.samples.allSatisfy { $0 == 0 }, "a closed gate must fully silence sub-threshold noise")
require(
    silence.gatedSamples == silenceSamples.count,
    "every sample held below unity gate gain must be counted as gated"
)

// --- smooth attack and release --------------------------------------------
// 5ms attack (240 frames at 48kHz) then a 120ms release (5760 frames).
private let attackProcessor = makeProcessor()
let attack = attackProcessor.process(tone(0.5, 480), channelCount: 1, sampleRate: sampleRate)
require(abs(attack.samples[0]) < 0.5, "the gate must ramp in rather than open instantly")
require(
    abs(attack.samples[479]).isFinite && abs(abs(attack.samples[479]) - 0.5) < 0.001,
    "the gate must reach unity gain once the 5ms attack completes"
)
let attackMagnitudes = attack.samples.prefix(240).map { abs($0) }
require(
    zip(attackMagnitudes, attackMagnitudes.dropFirst()).allSatisfy { $0.0 <= $0.1 + 0.000_001 },
    "the attack ramp must rise monotonically"
)
require(
    attack.gatedSamples > 0 && attack.gatedSamples < 480,
    "only the attack ramp samples must be reported as gated"
)

// The gate stays fully open across a subsequent chunk: state persists.
let sustained = attackProcessor.process(tone(0.5, 480), channelCount: 1, sampleRate: sampleRate)
require(sustained.gatedSamples == 0, "a settled open gate must not report gated samples")
require(
    sustained.samples.allSatisfy { abs(abs($0) - 0.5) < 0.001 },
    "a settled open gate must pass audio at unity"
)

// --- hold and hysteresis ---------------------------------------------------
// After the signal falls silent the 80ms hold (3840 frames) must keep the gate
// open before the 120ms gain release begins, so speech tails are not chopped.
private let holdProcessor = makeProcessor()
_ = holdProcessor.process(tone(0.5, 4_800), channelCount: 1, sampleRate: sampleRate)
let hold = holdProcessor.process(tone(0.0, 3_000), channelCount: 1, sampleRate: sampleRate)
require(hold.gatedSamples == 0, "the gate must stay fully open for the 80ms hold after signal stops")

// A level between the close and open thresholds must not re-open a closed gate,
// but must hold an already-open gate open (hysteresis).
private let hysteresisProcessor = makeProcessor()
let betweenThresholds = (openThreshold + closeThreshold) / 2
let neverOpened = hysteresisProcessor.process(
    tone(betweenThresholds, 9_600),
    channelCount: 1,
    sampleRate: sampleRate
)
require(
    neverOpened.samples.allSatisfy { $0 == 0 },
    "a level below the open threshold must never open a closed gate"
)

// Run this far longer than the envelope release plus the hold: a level sitting
// between the two thresholds must hold the gate open indefinitely, not merely
// until the hold lapses. A one-second window is long enough that a gate without
// hysteresis (close threshold collapsed onto the open threshold) would close.
private let heldOpenProcessor = makeProcessor()
_ = heldOpenProcessor.process(tone(0.5, 4_800), channelCount: 1, sampleRate: sampleRate)
let heldOpen = heldOpenProcessor.process(
    tone(betweenThresholds, 48_000),
    channelCount: 1,
    sampleRate: sampleRate
)
require(
    heldOpen.gatedSamples == 0,
    "a level above the close threshold must hold an open gate open (hysteresis)"
)

// Fully below the close threshold, the gate eventually closes after the hold.
private let closingProcessor = makeProcessor()
_ = closingProcessor.process(tone(0.5, 4_800), channelCount: 1, sampleRate: sampleRate)
let closing = closingProcessor.process(tone(0.0, 48_000), channelCount: 1, sampleRate: sampleRate)
// Silent input makes the samples zero either way, so assert on the gate gain
// accounting instead: the hold must pass frames at unity before the gate closes.
require(
    closing.gatedSamples > 0 && closing.gatedSamples < 48_000,
    "the gate must hold open after signal stops and only then close"
)

// --- split chunk equivalence ----------------------------------------------
// Gate state persists across process() calls, so frame-aligned chunk boundaries
// during attack, hysteresis, detector release, hold, and gain release must not
// change stereo output or telemetry at all.
let splitFrameCount = 16_000
var wholeInput = [Float]()
wholeInput.reserveCapacity(splitFrameCount * 2)
for frame in 0..<splitFrameCount {
    let amplitude: Float
    switch frame {
    case 0..<200:
        amplitude = 0.002
    case 200..<800:
        amplitude = 0.5
    case 800..<2_000:
        amplitude = betweenThresholds
    default:
        amplitude = 0.004
    }
    let phase: Float = frame % 2 == 0 ? 1 : -1
    wholeInput.append(phase * amplitude)
    wholeInput.append(-phase * amplitude * 0.5)
}
let whole = makeProcessor().process(wholeInput, channelCount: 2, sampleRate: sampleRate)
private let splitProcessor = makeProcessor()
let chunkFrameCounts = [137, 663, 1_200, 3_000, 8_400, 1_000, 1_600]
var stitched = [Float]()
var splitGatedSamples = 0
var splitLimitedSamples = 0
var splitFrameOffset = 0
for frameCount in chunkFrameCounts {
    let sampleStart = splitFrameOffset * 2
    let sampleEnd = (splitFrameOffset + frameCount) * 2
    let chunk = splitProcessor.process(
        Array(wholeInput[sampleStart..<sampleEnd]),
        channelCount: 2,
        sampleRate: sampleRate
    )
    stitched.append(contentsOf: chunk.samples)
    splitGatedSamples += chunk.gatedSamples
    splitLimitedSamples += chunk.limitedSamples
    splitFrameOffset += frameCount
}
require(splitFrameOffset == splitFrameCount, "split fixture must consume every input frame")
require(stitched.count == whole.samples.count, "split processing must preserve sample count")
require(
    zip(stitched, whole.samples).allSatisfy { $0.0 == $0.1 },
    "gate state must persist across chunks so split processing is bit-identical"
)
require(
    splitGatedSamples == whole.gatedSamples,
    "gated sample accounting must be identical across chunk boundaries"
)
require(
    splitLimitedSamples == whole.limitedSamples,
    "limiter accounting must be identical across chunk boundaries"
)

// A stereo frame may straddle process() calls. Odd scalar boundaries must keep
// both channels on the captured frame gain and defer detector updates until the
// second channel arrives.
let oddSplitSampleCounts = [1, 3, 5, 7, 9, 11, 13, 4_001, 6_007, 3, 9_999, 1, 11_940]
require(
    oddSplitSampleCounts.reduce(0, +) == wholeInput.count,
    "odd split fixture must consume every input sample"
)
private let oddSplitProcessor = makeProcessor()
var oddStitched = [Float]()
var oddGatedSamples = 0
var oddLimitedSamples = 0
var oddSampleOffset = 0
for sampleCount in oddSplitSampleCounts {
    let sampleEnd = oddSampleOffset + sampleCount
    let chunk = oddSplitProcessor.process(
        Array(wholeInput[oddSampleOffset..<sampleEnd]),
        channelCount: 2,
        sampleRate: sampleRate
    )
    oddStitched.append(contentsOf: chunk.samples)
    oddGatedSamples += chunk.gatedSamples
    oddLimitedSamples += chunk.limitedSamples
    oddSampleOffset = sampleEnd
}
require(oddStitched.count == whole.samples.count, "odd splits must preserve sample count")
require(
    zip(oddStitched, whole.samples).allSatisfy { $0.0 == $0.1 },
    "a stereo frame split across chunks must be bit-identical to whole-buffer processing"
)
require(
    oddGatedSamples == whole.gatedSamples,
    "gated accounting must survive mid-frame chunk boundaries"
)
require(
    oddLimitedSamples == whole.limitedSamples,
    "limiter accounting must survive mid-frame chunk boundaries"
)

// --- stereo common gain and phase -----------------------------------------
// Both channels of an interleaved frame share one gain, so a correlated stereo
// pair stays correlated and the image never wanders during the ramp.
private let stereoProcessor = makeProcessor()
let stereoInput = tone(0.5, 480, channels: 2)
let stereo = stereoProcessor.process(stereoInput, channelCount: 2, sampleRate: sampleRate)
require(stereo.samples.count == stereoInput.count, "stereo processing must preserve sample count")
for frame in 0..<480 {
    let left = stereo.samples[frame * 2]
    let right = stereo.samples[frame * 2 + 1]
    require(left == right, "both channels of a frame must receive exactly the same gate gain")
}

// A louder right channel must not drag the left channel's gain independently:
// the frame peak drives one shared gain.
private let asymmetricProcessor = makeProcessor()
var asymmetricInput = [Float]()
for frame in 0..<480 {
    asymmetricInput.append(frame % 2 == 0 ? 0.2 : -0.2)
    asymmetricInput.append(frame % 2 == 0 ? 0.5 : -0.5)
}
let asymmetric = asymmetricProcessor.process(
    asymmetricInput,
    channelCount: 2,
    sampleRate: sampleRate
)
for frame in 0..<480 {
    let left = asymmetric.samples[frame * 2]
    let right = asymmetric.samples[frame * 2 + 1]
    if right != 0 {
        let ratio = left / right
        require(
            abs(abs(ratio) - 0.4) < 0.001,
            "the inter-channel ratio must be preserved exactly through the gate ramp"
        )
    }
}

// The frame peak is the maximum across the frame's channels, not merely the last
// channel: signal present on one channel alone must open the gate for the frame,
// and the silent channel must ride the same gain rather than being detected apart.
private let oneSidedProcessor = makeProcessor()
var oneSidedInput = [Float]()
for frame in 0..<960 {
    oneSidedInput.append(frame % 2 == 0 ? 0.5 : -0.5)
    oneSidedInput.append(0)
}
let oneSided = oneSidedProcessor.process(oneSidedInput, channelCount: 2, sampleRate: sampleRate)
require(
    abs(oneSided.samples[959 * 2]) > 0.49,
    "a peak on any channel must open the gate for the whole frame"
)
require(
    oneSided.samples[959 * 2 + 1] == 0,
    "a silent channel must stay silent while sharing the frame's gate gain"
)
require(
    oneSided.gatedSamples > 0 && oneSided.gatedSamples < oneSidedInput.count,
    "a one-sided frame peak must drive the same open ramp as a correlated pair"
)

// Changing layouts discards only an incomplete frame accumulator. Its captured
// peak must not leak into the first frame of the new layout.
private let channelResetProcessor = makeProcessor()
_ = channelResetProcessor.process([0.9], channelCount: 2, sampleRate: sampleRate)
let afterChannelReset = channelResetProcessor.process(
    tone(0.002, 480),
    channelCount: 1,
    sampleRate: sampleRate
)
require(
    afterChannelReset.samples.allSatisfy { $0 == 0 },
    "an incomplete frame peak must be discarded when channel count changes"
)
require(
    afterChannelReset.gatedSamples == 480,
    "channel-layout reset must leave the closed gate telemetry intact"
)

// With the same layout, the next chunk completes the pending frame and its peak
// advances control for the following frame.
private let partialFrameProcessor = makeProcessor()
_ = partialFrameProcessor.process([0.9], channelCount: 2, sampleRate: sampleRate)
let completedPartialFrame = partialFrameProcessor.process(
    [0.0, 0.002, 0.002],
    channelCount: 2,
    sampleRate: sampleRate
)
require(
    completedPartialFrame.samples[0] == 0,
    "the second channel of a straddling frame must keep its captured closed gain"
)
let oneAttackStep: Float = 1.0 / Float(0.005 * sampleRate)
require(
    abs(completedPartialFrame.samples[1] / 0.002 - oneAttackStep) < 0.000_001 &&
        completedPartialFrame.samples[1] == completedPartialFrame.samples[2],
    "a completed straddling frame must advance one shared gain for the next frame"
)

// --- bounded discontinuity -------------------------------------------------
// The ramp is what keeps the gate from clicking. Measure the gate gain itself on
// a constant-amplitude carrier (out / in), so the assertion tracks gate movement
// rather than the test signal's own steps. At 0.8 with unity input gain and no
// compression, the limiter is inactive, so out == in * gateGain exactly.
private let attackRampProcessor = makeProcessor()
let attackCarrier: Float = 0.8
let attackRamp = attackRampProcessor.process(
    tone(attackCarrier, 1_200),
    channelCount: 1,
    sampleRate: sampleRate
)
let attackStep: Float = 1.0 / Float(0.005 * sampleRate)
let attackGains = attackRamp.samples.map { abs($0) / attackCarrier }
require(
    attackGains[0] == 0,
    "the first frame must use the initial closed gain before its peak advances control"
)
require(
    abs(attackGains[1] - attackStep) < 0.000_001,
    "the second frame must use exactly one 5ms attack step"
)
require(abs(attackGains[120] - 0.5) < 0.001, "the 5ms attack must be halfway after 120 control steps")
require(attackGains[240] > 0.999, "the 5ms attack must reach unity after 240 control steps")
for index in 1..<attackGains.count {
    require(
        attackGains[index] - attackGains[index - 1] <= attackStep + 0.000_01,
        "gate gain must never jump by more than one attack step (no clicks)"
    )
}
require(attackGains[attackGains.count - 1] > 0.999, "the attack ramp must settle at unity")

// Drive the gate closed on a carrier that sits below the close threshold, so the
// 120ms release ramp stays observable instead of being masked by silent input.
private let releaseRampProcessor = makeProcessor()
_ = releaseRampProcessor.process(tone(0.8, 4_800), channelCount: 1, sampleRate: sampleRate)
let releaseCarrier: Float = 0.004
let releaseRamp = releaseRampProcessor.process(
    tone(releaseCarrier, 48_000),
    channelCount: 1,
    sampleRate: sampleRate
)
let releaseStep: Float = 1.0 / Float(0.120 * sampleRate)
let releaseGains = releaseRamp.samples.map { abs($0) / releaseCarrier }
let releaseStart = releaseGains.firstIndex { $0 < 1 - 0.000_01 } ?? -1
let releaseEnd = releaseGains.firstIndex { $0 <= 0.000_01 } ?? -1
let detectorReleaseCoefficient = Float(
    Darwin.exp(-1.0 / (0.030 * sampleRate))
)
var expectedEnvelope = attackCarrier
var firstBelowCloseFrame = 0
while true {
    expectedEnvelope = releaseCarrier +
        (expectedEnvelope - releaseCarrier) * detectorReleaseCoefficient
    if expectedEnvelope < closeThreshold {
        break
    }
    firstBelowCloseFrame += 1
}
let expectedReleaseStart = firstBelowCloseFrame + Int((0.080 * sampleRate).rounded()) + 1
require(
    abs(releaseStart - expectedReleaseStart) <= 1,
    "gain release must begin only after the 30ms detector decay and 80ms hold"
)
require(releaseEnd >= releaseStart, "the release ramp must reach zero")
let releaseFrameCount = releaseEnd - releaseStart + 1
require(
    abs(releaseFrameCount - Int((0.120 * sampleRate).rounded())) <= 2,
    "the gain release must take 120ms"
)
for index in 1..<releaseGains.count {
    require(
        releaseGains[index - 1] - releaseGains[index] <= releaseStep + 0.000_01,
        "gate gain must never drop by more than one release step (no clicks)"
    )
}
require(
    releaseGains[releaseGains.count - 1] < 0.001,
    "the gate must fully close once the hold expires and the release ramp completes"
)
require(releaseRamp.samples.allSatisfy { $0.isFinite }, "gate output must stay finite")

// --- finite safety ---------------------------------------------------------
// Resolve the sample rate before coefficient math and Int conversion. Every
// rejected value must be bit-identical to the 48kHz fallback, including finite
// values large enough to trap an unchecked Double-to-Int conversion.
let rateTestInput = tone(0.5, 1_200)
let fallbackRate = makeProcessor().process(
    rateTestInput,
    channelCount: 1,
    sampleRate: 48_000
)
let rejectedSampleRates: [Double] = [
    Double.nan,
    Double.infinity,
    -Double.infinity,
    -48_000,
    0,
    7_999,
    192_001,
    Double.greatestFiniteMagnitude,
    -Double.greatestFiniteMagnitude,
    Double.leastNonzeroMagnitude
]
for rejectedSampleRate in rejectedSampleRates {
    let rejected = makeProcessor().process(
        rateTestInput,
        channelCount: 1,
        sampleRate: rejectedSampleRate
    )
    require(
        rejected.samples.allSatisfy { $0.isFinite },
        "a rejected sample rate must produce finite output"
    )
    require(
        zip(rejected.samples, fallbackRate.samples).allSatisfy { $0.0 == $0.1 },
        "a rejected sample rate must use the exact 48kHz fallback behavior"
    )
}

let minimumRateCarrier: Float = 0.8
let minimumRate = makeProcessor().process(
    tone(minimumRateCarrier, 1_200),
    channelCount: 1,
    sampleRate: 8_000
)
let minimumRateGains = minimumRate.samples.map { abs($0) / minimumRateCarrier }
require(minimumRateGains[0] == 0, "8kHz must retain the one-frame control delay")
require(
    abs(minimumRateGains[1] - 1.0 / 40.0) < 0.000_001 && minimumRateGains[40] > 0.999,
    "8kHz must be accepted with a 40-frame 5ms attack"
)

let maximumRateCarrier: Float = 0.8
let maximumRate = makeProcessor().process(
    tone(maximumRateCarrier, 1_200),
    channelCount: 1,
    sampleRate: 192_000
)
let maximumRateGains = maximumRate.samples.map { abs($0) / maximumRateCarrier }
require(maximumRateGains[0] == 0, "192kHz must retain the one-frame control delay")
require(
    abs(maximumRateGains[1] - 1.0 / 960.0) < 0.000_001 && maximumRateGains[960] > 0.999,
    "192kHz must be accepted with a 960-frame 5ms attack"
)

let hostileChannelCount = makeProcessor().process(
    tone(0.5, 4),
    channelCount: Int.max,
    sampleRate: sampleRate
)
let supportedStereoChannelCount = makeProcessor().process(
    tone(0.5, 4),
    channelCount: 2,
    sampleRate: sampleRate
)
require(hostileChannelCount.samples.count == 4, "a hostile channel count must preserve samples")
require(
    hostileChannelCount.samples.allSatisfy { $0.isFinite },
    "a hostile channel count must not overflow frame arithmetic"
)
require(
    hostileChannelCount.samples == supportedStereoChannelCount.samples &&
        hostileChannelCount.gatedSamples == supportedStereoChannelCount.gatedSamples,
    "a hostile channel count must clamp to supported stereo and complete frames"
)
let negativeChannelCount = makeProcessor().process(
    tone(0.5, 4),
    channelCount: -1,
    sampleRate: sampleRate
)
require(negativeChannelCount.samples.count == 4, "a negative channel count must fall back to mono")
require(
    negativeChannelCount.samples.allSatisfy { $0.isFinite },
    "a negative channel count must produce finite output"
)

private let nonFiniteProcessor = makeProcessor()
_ = nonFiniteProcessor.process(tone(0.5, 4_800), channelCount: 1, sampleRate: sampleRate)
let nonFiniteSamples = nonFiniteProcessor.process(
    [Float.nan, 0.5, Float.infinity, -0.5, -Float.infinity],
    channelCount: 1,
    sampleRate: sampleRate
)
require(
    nonFiniteSamples.samples.allSatisfy { $0.isFinite },
    "non-finite input samples must never produce non-finite output"
)

print("iOS microphone noise gate behavioral tests passed")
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
      expect(compilation.status, compilation.stderr || compilation.stdout).toBe(0);

      const execution = spawnSync(executable, [], { cwd: workspace, encoding: "utf8" });
      expect(execution.status, execution.stderr || execution.stdout).toBe(0);
      expect(execution.stdout).toContain("iOS microphone noise gate behavioral tests passed");
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });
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
