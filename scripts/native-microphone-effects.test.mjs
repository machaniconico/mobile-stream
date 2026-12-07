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

describe("native microphone extended effects", () => {
  it.skipIf(!swiftSdk)(
    "executes iOS EQ, pitch, reverb, chunk, stereo, bypass, and runtime evidence checks",
    () => {
      const workspace = resolve(import.meta.dirname, "..");
      const handler = readFileSync(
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
      const recoveryTracker = readFileSync(
        join(
          workspace,
          "ios/MobileLiveCasterBroadcastUpload/AudioEncoderRecoveryTracker.swift",
        ),
        "utf8",
      );
      const configuration = declarationBlock(
        handler,
        "struct BroadcastMicEffectsConfiguration",
      );
      const processor = declarationBlock(
        handler,
        "private final class BroadcastMicrophoneProcessor",
      ).replace(
        "private final class BroadcastMicrophoneProcessor",
        "final class BroadcastMicrophoneProcessor",
      );
      const audioEncoder = declarationBlock(
        handler,
        "final class BroadcastAudioEncoder",
      );
      const audioStats = declarationBlock(
        handler,
        "struct BroadcastAudioEncoderStats",
      );

      for (const key of [
        "inputGainDb",
        "noiseGateDb",
        "compression",
        "compressorThresholdDb",
        "compressorRatio",
        "compressorKneeDb",
        "compressorAttackMs",
        "compressorReleaseMs",
        "compressorMakeupGainDb",
        "eqLowDb",
        "eqMidDb",
        "eqHighDb",
        "voicePitchSemitones",
        "reverbMix",
      ]) {
        expect(configuration).toContain(`let ${key}: Float`);
        expect(configuration).toContain(`\"${key}\": ${key}`);
        expect(audioStats).toContain(`configuration.${key}`);
        expect(audioStats).toContain(`\"${key}\": micEffects`);
      }
      expect(configuration).toContain("let compressorAdvancedEnabled: Bool");
      expect(configuration).toContain(
        '\"compressorAdvancedEnabled\": compressorAdvancedEnabled',
      );
      expect(audioStats).toContain("configuration.compressorAdvancedEnabled");
      expect(audioStats).toContain(
        '\"compressorAdvancedEnabled\": micEffectsCompressorAdvancedEnabled',
      );
      expect(audioStats).toContain('\"settingsReported\": true');
      expect(processor).toContain(
        "private static let lowShelfFrequencyHz: Double = 120",
      );
      expect(processor).toContain(
        "private static let midPeakFrequencyHz: Double = 1_500",
      );
      expect(processor).toContain("private static let midPeakQ: Double = 0.8");
      expect(processor).toContain(
        "private static let highShelfFrequencyHz: Double = 6_000",
      );
      expect(processor).toContain("private final class DualWindowPitchShifter");
      expect(processor).toContain("private final class ThreeTapRoomReverb");
      expect(processor).toContain("if !extendedEffectsBypassed");
      expect(processor).toContain("func reset()");
      expect(audioEncoder).not.toContain("guard pitchAlignmentReady else");
      expect(audioEncoder).not.toContain("pendingAppAlignmentDiscardFrames");
      expect(audioEncoder).toContain("microphoneProcessor.reset()");
      expect(audioEncoder).toContain("alignmentWarmupDiscardFrames");
      for (const [swiftConstant, androidConstant] of [
        [
          "pitchMaximumDelaySeconds: Double = 0.052",
          "PITCH_MAXIMUM_DELAY_SECONDS = 0.052",
        ],
        [
          "reverbFirstTapSeconds: Double = 0.0297",
          "REVERB_TAP_ONE_SECONDS = 0.0297",
        ],
        [
          "reverbSecondTapSeconds: Double = 0.0411",
          "REVERB_TAP_TWO_SECONDS = 0.0411",
        ],
        [
          "reverbThirdTapSeconds: Double = 0.0537",
          "REVERB_TAP_THREE_SECONDS = 0.0537",
        ],
        ["reverbFirstTapWeight: Float = 0.52", "REVERB_TAP_ONE_WEIGHT = 0.52f"],
        [
          "reverbSecondTapWeight: Float = 0.31",
          "REVERB_TAP_TWO_WEIGHT = 0.31f",
        ],
        [
          "reverbThirdTapWeight: Float = 0.17",
          "REVERB_TAP_THREE_WEIGHT = 0.17f",
        ],
        ["reverbFeedback: Float = 0.42", "REVERB_FEEDBACK = 0.42f"],
      ]) {
        expect(processor).toContain(swiftConstant);
        expect(androidProcessor).toContain(androidConstant);
      }
      expectOrdered(processor, [
        "normalized *= gain",
        "if equalizerEnabled",
        "if compressorEnabled",
        "normalized *= compressorMakeupGain",
        "switch configuration.presetId",
        "if pitchShiftEnabled",
        "if reverbEnabled",
        "if abs(normalized) > BroadcastAudioSoftLimiter.kneeStart",
      ]);
      expectOrdered(androidProcessor, [
        "normalized *= gain",
        "if (eqProcessingEnabled)",
        "if (compressorEnabled)",
        "normalized *= compressorMakeupGain",
        "normalized = when",
        "if (pitchProcessingEnabled)",
        "if (reverbProcessingEnabled)",
        "if (abs(normalized) > NativeAudioSoftLimiter.KNEE_START)",
      ]);

      const temporaryDirectory = mkdtempSync(
        join(tmpdir(), "mobile-live-caster-mic-effects-"),
      );
      const mainSource = join(temporaryDirectory, "main.swift");
      const executable = join(temporaryDirectory, "mic-effects-tests");
      const source = [
        "import Foundation\nimport AudioToolbox",
        configuration,
        declarationBlock(handler, "enum BroadcastAudioSource"),
        declarationBlock(handler, "struct BroadcastEncodedAudioFrame"),
        declarationBlock(
          handler,
          "fileprivate struct BroadcastMicrophoneProcessingResult",
        ).replace("fileprivate struct", "struct"),
        declarationBlock(
          handler,
          "fileprivate struct BroadcastMicrophoneMonitorSnapshot",
        ),
        declarationBlock(
          handler,
          "fileprivate struct BroadcastAudioLevelMeasurement",
        ),
        declarationBlock(
          handler,
          "fileprivate struct BroadcastAudioLevelWindow",
        ),
        declarationBlock(
          recoveryTracker,
          "struct BroadcastAudioEncoderRecoverySnapshot",
        ),
        declarationBlock(
          handler,
          "fileprivate enum BroadcastAudioSoftLimiter",
        ).replace("fileprivate enum", "enum"),
        declarationBlock(
          handler,
          "fileprivate final class BroadcastInterleavedFrameDelay",
        ).replace("fileprivate final class", "final class"),
        declarationBlock(
          handler,
          "fileprivate struct BroadcastAudioTimestampScheduler",
        ).replace("fileprivate struct", "struct"),
        processor,
        audioStats,
        swiftBehaviorTests,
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
          "iOS microphone extended effects behavioral tests passed",
        );
      } finally {
        rmSync(temporaryDirectory, { recursive: true, force: true });
      }
    },
    30_000,
  );
});

const swiftBehaviorTests = String.raw`
func require(_ condition: @autoclosure () -> Bool, _ message: String) {
    if !condition() {
        fputs("FAILED: \(message)\n", stderr)
        exit(1)
    }
}

let sampleRate = 48_000.0

func configuration(_ values: [String: Any] = [:]) -> BroadcastMicEffectsConfiguration {
    var payload: [String: Any] = [
        "enabled": true,
        "presetId": "clean",
        "inputGainDb": 0,
        "noiseGateDb": -70,
        "compression": 0
    ]
    values.forEach { payload[$0.key] = $0.value }
    return BroadcastMicEffectsConfiguration(payload: payload)
}

func sine(frequency: Double, frameCount: Int, amplitude: Float = 0.05) -> [Float] {
    (0..<frameCount).map { frame in
        amplitude * Float(Darwin.sin(2 * Double.pi * frequency * Double(frame) / sampleRate))
    }
}

func stereo(_ mono: [Float]) -> [Float] {
    var output = [Float]()
    output.reserveCapacity(mono.count * 2)
    for sample in mono {
        output.append(sample)
        output.append(sample)
    }
    return output
}

func rms<S: Collection>(_ samples: S) -> Double where S.Element == Float {
    guard !samples.isEmpty else { return 0 }
    let energy = samples.reduce(0.0) { sum, sample in
        sum + Double(sample) * Double(sample)
    }
    return Darwin.sqrt(energy / Double(samples.count))
}

func positiveCrossingFrequency<S: Collection>(_ samples: S, sampleRate: Double) -> Double
where S.Element == Float {
    var previous: Float?
    var crossings = 0
    var count = 0
    for sample in samples {
        if let previous, previous <= 0, sample > 0 {
            crossings += 1
        }
        previous = sample
        count += 1
    }
    return count > 1 ? Double(crossings) * sampleRate / Double(count - 1) : 0
}

// Shared configuration contract: defaults, finite fallback, clamps, and dictionary evidence.
let defaults = BroadcastMicEffectsConfiguration(payload: nil)
require(!defaults.compressorAdvancedEnabled, "advanced compressor must default off")
require(defaults.compressorThresholdDb == -12, "compressor threshold must default to -12 dB")
require(defaults.compressorRatio == 4, "compressor ratio must default to 4:1")
require(defaults.compressorKneeDb == 6, "compressor knee must default to 6 dB")
require(defaults.compressorAttackMs == 8, "compressor attack must default to 8 ms")
require(defaults.compressorReleaseMs == 120, "compressor release must default to 120 ms")
require(defaults.compressorMakeupGainDb == 0, "compressor makeup gain must default to zero")
require(defaults.eqLowDb == 0, "low EQ must default to zero")
require(defaults.eqMidDb == 0, "mid EQ must default to zero")
require(defaults.eqHighDb == 0, "high EQ must default to zero")
require(defaults.voicePitchSemitones == 0, "pitch must default to zero")
require(defaults.reverbMix == 0, "reverb must default to zero")
let defaultsDictionary = defaults.asDictionary()
for key in [
    "compressorAdvancedEnabled",
    "compressorThresholdDb",
    "compressorRatio",
    "compressorKneeDb",
    "compressorAttackMs",
    "compressorReleaseMs",
    "compressorMakeupGainDb",
    "eqLowDb",
    "eqMidDb",
    "eqHighDb",
    "voicePitchSemitones",
    "reverbMix"
] {
    require(defaultsDictionary[key] != nil, "configuration dictionary must include \(key)")
}

let bounded = BroadcastMicEffectsConfiguration(payload: [
    "compressorAdvancedEnabled": true,
    "compressorThresholdDb": -100,
    "compressorRatio": 100,
    "compressorKneeDb": -1,
    "compressorAttackMs": Float.infinity,
    "compressorReleaseMs": 5_000,
    "compressorMakeupGainDb": -1,
    "eqLowDb": 30,
    "eqMidDb": -30,
    "eqHighDb": Float.infinity,
    "voicePitchSemitones": -30,
    "reverbMix": 2
])
require(bounded.compressorAdvancedEnabled, "advanced compressor boolean must parse")
require(bounded.compressorThresholdDb == -40, "compressor threshold must clamp to -40 dB")
require(bounded.compressorRatio == 20, "compressor ratio must clamp to 20:1")
require(bounded.compressorKneeDb == 0, "compressor knee must clamp to hard knee")
require(bounded.compressorAttackMs == 8, "non-finite attack must use its 8 ms fallback")
require(bounded.compressorReleaseMs == 1_000, "compressor release must clamp to 1000 ms")
require(bounded.compressorMakeupGainDb == 0, "compressor makeup gain must clamp to zero")
require(bounded.eqLowDb == 12, "low EQ must clamp to +12 dB")
require(bounded.eqMidDb == -12, "mid EQ must clamp to -12 dB")
require(bounded.eqHighDb == 0, "non-finite high EQ must use its zero fallback")
require(bounded.voicePitchSemitones == -12, "pitch must clamp to -12 semitones")
require(bounded.reverbMix == 0.5, "reverb mix must clamp to 0.5")

// ReplayKit runtime evidence exposes the values actually used by this processor generation.
let applied = configuration([
    "inputGainDb": 2.5,
    "noiseGateDb": -52,
    "compression": 0.4,
    "compressorAdvancedEnabled": true,
    "compressorThresholdDb": -18,
    "compressorRatio": 6,
    "compressorKneeDb": 3,
    "compressorAttackMs": 4,
    "compressorReleaseMs": 240,
    "compressorMakeupGainDb": 2,
    "eqLowDb": 2.5,
    "eqMidDb": -3.5,
    "eqHighDb": 4.5,
    "voicePitchSemitones": 5,
    "reverbMix": 0.25
])
var stats = BroadcastAudioEncoderStats()
stats.configureMicEffects(applied)
var micEffectsPayload = stats.asDictionary()["micEffects"] as! [String: Any]
require(micEffectsPayload["settingsReported"] as? Bool == true, "runtime payload must prove current-build settings")
require(micEffectsPayload["inputGainDb"] as? Float == 2.5, "runtime payload must expose applied input gain")
require(micEffectsPayload["noiseGateDb"] as? Float == -52, "runtime payload must expose applied gate threshold")
require(micEffectsPayload["compression"] as? Float == 0.4, "runtime payload must expose applied compression")
require(micEffectsPayload["compressorAdvancedEnabled"] as? Bool == true, "runtime payload must expose advanced mode")
require(micEffectsPayload["compressorThresholdDb"] as? Float == -18, "runtime payload must expose compressor threshold")
require(micEffectsPayload["compressorRatio"] as? Float == 6, "runtime payload must expose compressor ratio")
require(micEffectsPayload["compressorKneeDb"] as? Float == 3, "runtime payload must expose compressor knee")
require(micEffectsPayload["compressorAttackMs"] as? Float == 4, "runtime payload must expose compressor attack")
require(micEffectsPayload["compressorReleaseMs"] as? Float == 240, "runtime payload must expose compressor release")
require(micEffectsPayload["compressorMakeupGainDb"] as? Float == 2, "runtime payload must expose compressor makeup gain")
require(micEffectsPayload["eqLowDb"] as? Float == 2.5, "runtime payload must expose applied low EQ")
require(micEffectsPayload["eqMidDb"] as? Float == -3.5, "runtime payload must expose applied mid EQ")
require(micEffectsPayload["eqHighDb"] as? Float == 4.5, "runtime payload must expose applied high EQ")
require(micEffectsPayload["voicePitchSemitones"] as? Float == 5, "runtime payload must expose applied pitch")
require(micEffectsPayload["reverbMix"] as? Float == 0.25, "runtime payload must expose applied reverb")
let latencyProcessor = BroadcastMicrophoneProcessor(configuration: applied)
let latencyEvidence = latencyProcessor.process(
    [Float](repeating: 0.1, count: 1_024),
    channelCount: 1,
    sampleRate: sampleRate
)
stats.recordMicrophoneProcessing(latencyEvidence, sampleRate: sampleRate)
micEffectsPayload = stats.asDictionary()["micEffects"] as! [String: Any]
require(micEffectsPayload["algorithmicLatencyFrames"] as? Int == 1_536, "runtime payload must expose pitch latency frames")
require(micEffectsPayload["algorithmicLatencyMs"] as? Int == 32, "runtime payload must expose pitch latency milliseconds")
require(micEffectsPayload["alignmentWarmupFrames"] as? Int == 2_496, "runtime payload must expose alignment warm-up")
require(latencyEvidence.alignmentWarmupDiscardFrames == 1_024, "warm-up telemetry must count the exact unavailable prefix")
require(micEffectsPayload["appAudioAligned"] as? Bool == false, "runtime payload must not confirm alignment during warm-up")
require(micEffectsPayload["timestampAdjusted"] as? Bool == false, "runtime payload must not confirm timestamp adjustment during warm-up")
let readyLatencyEvidence = latencyProcessor.process(
    [Float](repeating: 0.1, count: 2_000),
    channelCount: 1,
    sampleRate: sampleRate
)
stats.recordMicrophoneProcessing(readyLatencyEvidence, sampleRate: sampleRate)
stats.recordPitchTimestampAdjustment(
    latencyFrames: readyLatencyEvidence.algorithmicLatencyFrames,
    alignmentReady: readyLatencyEvidence.alignmentReady
)
micEffectsPayload = stats.asDictionary()["micEffects"] as! [String: Any]
require(readyLatencyEvidence.alignmentWarmupDiscardFrames == 1_472, "crossing callback must discard only the remaining warm-up")
require(micEffectsPayload["appAudioAligned"] as? Bool == true, "runtime payload must confirm alignment only after warm-up")
require(micEffectsPayload["timestampAdjusted"] as? Bool == true, "runtime payload must confirm an emitted adjusted timestamp")
let liveUpdate = configuration([
    "eqLowDb": -1,
    "eqMidDb": 1,
    "eqHighDb": -2,
    "voicePitchSemitones": -4,
    "reverbMix": 0.1
])
stats.updateMicEffectsConfiguration(liveUpdate)
micEffectsPayload = stats.asDictionary()["micEffects"] as! [String: Any]
require(micEffectsPayload["eqLowDb"] as? Float == -1, "runtime payload must refresh low EQ")
require(micEffectsPayload["voicePitchSemitones"] as? Float == -4, "runtime payload must refresh pitch")
require(micEffectsPayload["reverbMix"] as? Float == 0.1, "runtime payload must refresh reverb")

var compressorStats = BroadcastAudioEncoderStats()
let compressorConfiguration = configuration(["compression": 1])
compressorStats.configureMicEffects(compressorConfiguration)
let compressorProcessor = BroadcastMicrophoneProcessor(configuration: compressorConfiguration)
_ = compressorProcessor.process(
    [Float](repeating: 0.8, count: 4_800),
    channelCount: 1,
    sampleRate: sampleRate
)
let compressorEvidence = compressorProcessor.process(
    [Float](repeating: 0.8, count: 4_800),
    channelCount: 1,
    sampleRate: sampleRate
)
compressorStats.recordMicrophoneProcessing(compressorEvidence, sampleRate: sampleRate)
let compressorPayload = compressorStats.asDictionary()["micEffects"] as! [String: Any]
require(compressorPayload["compressedSamples"] as? Int == 4_800, "runtime payload must count compressed samples")
require(
    (compressorPayload["maximumCompressorGainReductionDb"] as? Float ?? 0) > 6,
    "runtime payload must expose maximum compressor gain reduction"
)

// The app-audio delay and continuously encoded warm-up keep game and pitched mic audio on one timeline.
let alignmentDelay = BroadcastInterleavedFrameDelay(maximumDelayFrames: 4, maximumChannelCount: 2)
let delayedFirst = alignmentDelay.process([1, 2, 3, 4], delayFrames: 2, channelCount: 2)
let delayedSecond = alignmentDelay.process([5, 6, 7, 8], delayFrames: 2, channelCount: 2)
require(delayedFirst == [0, 0, 0, 0], "app-audio alignment must begin with bounded silence")
require(delayedSecond == [1, 2, 3, 4], "app-audio alignment must preserve stereo frame order")
var timestampScheduler = BroadcastAudioTimestampScheduler()
require(
    timestampScheduler.observeSourcePresentationTime(10, minimumFrameDurationSeconds: 1_024 / sampleRate),
    "alignment timestamp source must be accepted"
)
let alignedTimestamp = timestampScheduler.schedule(frameDurationSeconds: 1_024 / sampleRate)!
    - Double(1_536) / sampleRate
require(abs(alignedTimestamp - 9.968) < 0.000_001, "pitch timestamp compensation must match delayed content")
let nextAlignedTimestamp = timestampScheduler.schedule(frameDurationSeconds: 1_024 / sampleRate)!
    - Double(1_536) / sampleRate
require(nextAlignedTimestamp > alignedTimestamp, "pitch-compensated timestamps must remain monotonic")

// Explicit zero controls and omitted controls must preserve the legacy clean path bit-for-bit.
let implicitBypass = configuration()
let explicitBypass = configuration([
    "eqLowDb": 0,
    "eqMidDb": 0,
    "eqHighDb": 0,
    "voicePitchSemitones": 0,
    "reverbMix": 0
])
let bypassInput = stereo(sine(frequency: 337, frameCount: 12_000, amplitude: 0.2))
let implicitResult = BroadcastMicrophoneProcessor(configuration: implicitBypass).process(
    bypassInput,
    channelCount: 2,
    sampleRate: sampleRate
)
let explicitResult = BroadcastMicrophoneProcessor(configuration: explicitBypass).process(
    bypassInput,
    channelCount: 2,
    sampleRate: sampleRate
)
require(implicitResult.samples == explicitResult.samples, "all-zero controls must be exact clean bypass")
require(implicitResult.gatedSamples == explicitResult.gatedSamples, "bypass gate telemetry must match")
require(implicitResult.limitedSamples == explicitResult.limitedSamples, "bypass limiter telemetry must match")

// Advanced controls must be inert while simple mode is selected.
let simpleLegacyCompression = configuration(["compression": 0.7])
let ignoredAdvancedControls = configuration([
    "compression": 0.7,
    "compressorAdvancedEnabled": false,
    "compressorThresholdDb": -40,
    "compressorRatio": 20,
    "compressorKneeDb": 0,
    "compressorAttackMs": 100,
    "compressorReleaseMs": 1_000,
    "compressorMakeupGainDb": 12
])
let simpleCompatibilityInput = [Float](repeating: 0.4, count: 4_800)
let simpleBaseline = BroadcastMicrophoneProcessor(configuration: simpleLegacyCompression).process(
    simpleCompatibilityInput,
    channelCount: 1,
    sampleRate: sampleRate
)
let ignoredAdvancedResult = BroadcastMicrophoneProcessor(configuration: ignoredAdvancedControls).process(
    simpleCompatibilityInput,
    channelCount: 1,
    sampleRate: sampleRate
)
require(ignoredAdvancedResult.samples == simpleBaseline.samples, "simple mode must ignore advanced compressor values")
require(ignoredAdvancedResult.gatedSamples == simpleBaseline.gatedSamples, "simple mode gate telemetry must remain compatible")
require(ignoredAdvancedResult.compressedSamples == simpleBaseline.compressedSamples, "simple mode compressor telemetry must remain compatible")
require(ignoredAdvancedResult.maximumCompressorGainReductionDb == simpleBaseline.maximumCompressorGainReductionDb, "simple mode gain-reduction telemetry must remain compatible")
require(ignoredAdvancedResult.limitedSamples == simpleBaseline.limitedSamples, "simple mode limiter telemetry must remain compatible")

// RBJ responses at the documented bands.
func measuredTone(_ values: [String: Any], frequency: Double) -> Double {
    let result = BroadcastMicrophoneProcessor(configuration: configuration(values)).process(
        sine(frequency: frequency, frameCount: 48_000),
        channelCount: 1,
        sampleRate: sampleRate
    )
    return rms(result.samples.suffix(12_000))
}
let lowBaseline = measuredTone([:], frequency: 80)
let lowBoost = measuredTone(["eqLowDb": 6], frequency: 80)
require(lowBoost > lowBaseline * 1.6, "the 120 Hz low shelf must boost low frequencies")
let midBaseline = measuredTone([:], frequency: 1_500)
let midCut = measuredTone(["eqMidDb": -6], frequency: 1_500)
require(midCut < midBaseline * 0.65, "the 1.5 kHz peaking EQ must cut the mid band")
let highBaseline = measuredTone([:], frequency: 10_000)
let highBoost = measuredTone(["eqHighDb": 6], frequency: 10_000)
require(highBoost > highBaseline * 1.6, "the 6 kHz high shelf must boost high frequencies")

// Dual-window pitch direction after the delay lines have reached steady state.
func measuredPitch(_ semitones: Float) -> Double {
    let result = BroadcastMicrophoneProcessor(configuration: configuration([
        "voicePitchSemitones": semitones
    ])).process(
        sine(frequency: 220, frameCount: 96_000, amplitude: 0.1),
        channelCount: 1,
        sampleRate: sampleRate
    )
    return positiveCrossingFrequency(result.samples.suffix(48_000), sampleRate: sampleRate)
}
let upwardFrequency = measuredPitch(12)
let downwardFrequency = measuredPitch(-12)
require(upwardFrequency > 330, "positive semitones must shift pitch upward")
require(downwardFrequency < 165 && downwardFrequency > 60, "negative semitones must shift pitch downward")

// Room state must survive process calls and produce a bounded, decaying tail.
func warmedReverbProcessor() -> BroadcastMicrophoneProcessor {
    let processor = BroadcastMicrophoneProcessor(configuration: configuration(["reverbMix": 0.5]))
    _ = processor.process(
        [Float](repeating: 0.1, count: 4_800),
        channelCount: 1,
        sampleRate: sampleRate
    )
    return processor
}
let reverbTail = warmedReverbProcessor().process(
    [Float](repeating: 0, count: 48_000),
    channelCount: 1,
    sampleRate: sampleRate
)
let earlyTail = rms(reverbTail.samples.prefix(4_000))
let lateTail = rms(reverbTail.samples.suffix(4_000))
require(earlyTail > 0.000_1, "reverb must emit a tail after dry input stops")
require(lateTail < earlyTail * 0.2, "bounded feedback reverb must decay")
require(reverbTail.samples.allSatisfy { $0.isFinite && abs($0) <= 1 }, "reverb tail must stay bounded")

// Combined effects must be independent of arbitrary scalar chunk boundaries.
let combinedConfiguration = configuration([
    "compression": 0.7,
    "eqLowDb": 2,
    "eqMidDb": -1.5,
    "eqHighDb": 3,
    "voicePitchSemitones": 5,
    "reverbMix": 0.3
])
var combinedInput = [Float]()
combinedInput.reserveCapacity(32_000)
for frame in 0..<16_000 {
    let value = Float(
        0.34 * Darwin.sin(2 * Double.pi * 311 * Double(frame) / sampleRate) +
        0.05 * Darwin.sin(2 * Double.pi * 2_300 * Double(frame) / sampleRate)
    )
    combinedInput.append(value)
    combinedInput.append(value)
}
let whole = BroadcastMicrophoneProcessor(configuration: combinedConfiguration).process(
    combinedInput,
    channelCount: 2,
    sampleRate: sampleRate
)
let splitProcessor = BroadcastMicrophoneProcessor(configuration: combinedConfiguration)
let splitPattern = [1, 3, 7, 511, 2, 1_003, 5, 2_047, 9]
var stitched = [Float]()
stitched.reserveCapacity(combinedInput.count)
var splitGatedSamples = 0
var splitCompressedSamples = 0
var splitMaximumCompressorGainReductionDb: Float = 0
var splitLimitedSamples = 0
var splitWarmupDiscardFrames = 0
var splitAlignmentReady = true
var offset = 0
var patternIndex = 0
while offset < combinedInput.count {
    let count = min(splitPattern[patternIndex % splitPattern.count], combinedInput.count - offset)
    let result = splitProcessor.process(
        Array(combinedInput[offset..<(offset + count)]),
        channelCount: 2,
        sampleRate: sampleRate
    )
    stitched.append(contentsOf: result.samples)
    splitGatedSamples += result.gatedSamples
    splitCompressedSamples += result.compressedSamples
    splitMaximumCompressorGainReductionDb = max(
        splitMaximumCompressorGainReductionDb,
        result.maximumCompressorGainReductionDb
    )
    splitLimitedSamples += result.limitedSamples
    splitWarmupDiscardFrames += result.alignmentWarmupDiscardFrames
    splitAlignmentReady = result.alignmentReady
    offset += count
    patternIndex += 1
}
require(stitched == whole.samples, "stateful DSP must be bit-identical across scalar chunk boundaries")
require(splitGatedSamples == whole.gatedSamples, "chunked gate telemetry must match")
require(splitCompressedSamples == whole.compressedSamples, "chunked compressor telemetry must match")
require(
    splitMaximumCompressorGainReductionDb == whole.maximumCompressorGainReductionDb,
    "chunked maximum compressor gain reduction must match"
)
require(splitLimitedSamples == whole.limitedSamples, "chunked limiter telemetry must match")
require(splitWarmupDiscardFrames == whole.alignmentWarmupDiscardFrames, "warm-up discard count must be chunk invariant")
require(splitAlignmentReady == whole.alignmentReady, "alignment readiness must be chunk invariant")
for frame in 0..<16_000 {
    require(whole.samples[frame * 2] == whole.samples[frame * 2 + 1], "stereo channels must share DSP phase")
}

// A stereo-linked detector must apply one gain value per frame and preserve the image.
let linkedCompressor = BroadcastMicrophoneProcessor(configuration: configuration(["compression": 1]))
var linkedInput = [Float]()
linkedInput.reserveCapacity(9_600)
for _ in 0..<4_800 {
    linkedInput.append(0.8)
    linkedInput.append(0.8 / 7)
}
_ = linkedCompressor.process(linkedInput, channelCount: 2, sampleRate: sampleRate)
let linkedSteadyState = linkedCompressor.process(linkedInput, channelCount: 2, sampleRate: sampleRate)
require(linkedSteadyState.compressedSamples == linkedInput.count, "steady linked compression must report every sample")
require(linkedSteadyState.maximumCompressorGainReductionDb > 6, "linked compression must report meaningful gain reduction")
for frame in 0..<4_800 {
    let left = linkedSteadyState.samples[frame * 2]
    let right = linkedSteadyState.samples[frame * 2 + 1]
    require(right != 0, "linked compressor quiet channel must remain audible")
    require(abs(left / right - 7) < 0.001, "linked compression must preserve inter-channel balance")
}

// Gain reduction must survive process calls and recover on the slower release envelope.
let releaseProcessor = BroadcastMicrophoneProcessor(configuration: configuration(["compression": 1]))
_ = releaseProcessor.process(
    [Float](repeating: 0.8, count: 4_800),
    channelCount: 1,
    sampleRate: sampleRate
)
let earlyRelease = releaseProcessor.process(
    [Float](repeating: 0.1, count: 480),
    channelCount: 1,
    sampleRate: sampleRate
)
let lateRelease = releaseProcessor.process(
    [Float](repeating: 0.1, count: 96_000),
    channelCount: 1,
    sampleRate: sampleRate
)
require(earlyRelease.samples.first! < 0.08, "release must retain gain reduction across calls")
require(lateRelease.samples.last! > 0.099, "release must recover toward unity on sustained quiet input")

// A zero-width knee must stay inactive below threshold while a soft knee bends there.
let advancedHardKnee = configuration([
    "compressorAdvancedEnabled": true,
    "compressorThresholdDb": -12,
    "compressorRatio": 20,
    "compressorKneeDb": 0,
    "compressorAttackMs": 1,
    "compressorReleaseMs": 120
])
let advancedSoftKnee = configuration([
    "compressorAdvancedEnabled": true,
    "compressorThresholdDb": -12,
    "compressorRatio": 20,
    "compressorKneeDb": 6,
    "compressorAttackMs": 1,
    "compressorReleaseMs": 120
])
let hardKneeProcessor = BroadcastMicrophoneProcessor(configuration: advancedHardKnee)
let softKneeProcessor = BroadcastMicrophoneProcessor(configuration: advancedSoftKnee)
_ = hardKneeProcessor.process([Float](repeating: 0.1, count: 4_800), channelCount: 1, sampleRate: sampleRate)
_ = softKneeProcessor.process([Float](repeating: 0.1, count: 4_800), channelCount: 1, sampleRate: sampleRate)
let belowThreshold = [Float](repeating: 0.24, count: 4_800)
let hardKneeResult = hardKneeProcessor.process(belowThreshold, channelCount: 1, sampleRate: sampleRate)
let softKneeResult = softKneeProcessor.process(belowThreshold, channelCount: 1, sampleRate: sampleRate)
require(hardKneeResult.compressedSamples == 0, "hard knee must not compress below threshold")
require(softKneeResult.compressedSamples > 0, "soft knee must compress inside its knee region")
require(softKneeResult.samples.last! < hardKneeResult.samples.last!, "advanced knee width must affect the transfer curve")
let hardKneeAboveThreshold = hardKneeProcessor.process(
    [Float](repeating: 0.5, count: 4_800),
    channelCount: 1,
    sampleRate: sampleRate
)
let aboveThresholdInputDb = 20 * Darwin.log10(0.5)
let expectedHardKneeOutputDb = -12 + (aboveThresholdInputDb + 12) / 20
let expectedHardKneeOutput = Float(Darwin.pow(10, expectedHardKneeOutputDb / 20))
require(hardKneeAboveThreshold.compressedSamples > 0, "hard knee must compress above threshold")
require(
    abs(hardKneeAboveThreshold.samples.last! - expectedHardKneeOutput) < 0.001,
    "hard knee steady-state output must honor the configured 20:1 ratio"
)

// A format transition must discard a stereo frame that ended in the previous sample rate.
let rateTransitionConfiguration = configuration(["compression": 1])
let rateTransitionProcessor = BroadcastMicrophoneProcessor(configuration: rateTransitionConfiguration)
let rateReferenceProcessor = BroadcastMicrophoneProcessor(configuration: rateTransitionConfiguration)
let rateWarmup = [Float](repeating: 0.8, count: 9_600)
_ = rateTransitionProcessor.process(rateWarmup, channelCount: 2, sampleRate: sampleRate)
_ = rateReferenceProcessor.process(rateWarmup, channelCount: 2, sampleRate: sampleRate)
_ = rateTransitionProcessor.process([0.8], channelCount: 2, sampleRate: sampleRate)
let rateTransition = rateTransitionProcessor.process([0.1, 0.1], channelCount: 2, sampleRate: 8_000)
let rateReference = rateReferenceProcessor.process([0.1, 0.1], channelCount: 2, sampleRate: 8_000)
require(
    rateTransition.samples == rateReference.samples,
    "sample-rate changes must discard incomplete stereo compressor frames"
)

// Channel-local histories must not leak a one-sided signal into the silent side.
var oneSidedInput = [Float]()
oneSidedInput.reserveCapacity(16_000)
for frame in 0..<8_000 {
    oneSidedInput.append(
        0.1 * Float(Darwin.sin(2 * Double.pi * 440 * Double(frame) / sampleRate))
    )
    oneSidedInput.append(0)
}
let oneSided = BroadcastMicrophoneProcessor(configuration: combinedConfiguration).process(
    oneSidedInput,
    channelCount: 2,
    sampleRate: sampleRate
)
require(
    (0..<8_000).allSatisfy { oneSided.samples[$0 * 2 + 1] == 0 },
    "EQ, pitch, and reverb histories must remain channel-local"
)
require(oneSided.samples.contains { $0 != 0 }, "the active channel must still produce output")

// A live format change discards an incomplete frame and all format-dependent DSP history.
let formatTransitionProcessor = BroadcastMicrophoneProcessor(configuration: combinedConfiguration)
_ = formatTransitionProcessor.process(
    Array(combinedInput.prefix(12_000)),
    channelCount: 2,
    sampleRate: sampleRate
)
_ = formatTransitionProcessor.process([0.25], channelCount: 2, sampleRate: sampleRate)
let afterFormatTransition = formatTransitionProcessor.process(
    [Float](repeating: 0, count: 8_000),
    channelCount: 1,
    sampleRate: 8_000
)
require(
    afterFormatTransition.samples.allSatisfy { $0 == 0 },
    "format changes must clear pending pitch, reverb, EQ, and partial-frame history"
)

// Recovery must clear pitch history so pre-interruption microphone audio cannot leak after resume.
let recoveryProcessor = BroadcastMicrophoneProcessor(configuration: combinedConfiguration)
_ = recoveryProcessor.process(combinedInput, channelCount: 2, sampleRate: sampleRate)
recoveryProcessor.reset()
let recoveredSilence = recoveryProcessor.process(
    [Float](repeating: 0, count: 1_024),
    channelCount: 2,
    sampleRate: sampleRate
)
require(!recoveredSilence.alignmentReady, "recovered pitch processing must warm from a clean state")
require(recoveredSilence.alignmentWarmupDiscardFrames == 512, "recovery warm-up must use exact stereo frame counts")
require(recoveredSilence.samples.allSatisfy { $0 == 0 }, "recovery must not replay stale pitch or reverb history")

// Rejected rates resolve before allocation/coefficient math, and hostile samples stay finite.
let hostileInput = sine(frequency: 440, frameCount: 8_000, amplitude: 0.1) + [
    Float.nan,
    Float.infinity,
    -Float.infinity
]
let fallback = BroadcastMicrophoneProcessor(configuration: combinedConfiguration).process(
    hostileInput,
    channelCount: 1,
    sampleRate: sampleRate
)
let rejected = BroadcastMicrophoneProcessor(configuration: combinedConfiguration).process(
    hostileInput,
    channelCount: 1,
    sampleRate: Double.greatestFiniteMagnitude
)
require(rejected.samples == fallback.samples, "invalid sample rates must use exact 48 kHz DSP behavior")
require(rejected.samples.allSatisfy { $0.isFinite }, "hostile samples must not poison DSP state")
let lowRate = BroadcastMicrophoneProcessor(configuration: configuration(["eqHighDb": 12])).process(
    sine(frequency: 3_000, frameCount: 8_000),
    channelCount: 2,
    sampleRate: 8_000
)
require(lowRate.samples.allSatisfy { $0.isFinite }, "Nyquist-clamped EQ must stay finite at 8 kHz")

print("iOS microphone extended effects behavioral tests passed")
`;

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
      `Missing or out-of-order DSP fragment: ${fragment}`,
    ).toBeGreaterThan(previousIndex);
    previousIndex = index;
  }
};
