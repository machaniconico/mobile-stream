import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const workspace = resolve(import.meta.dirname, "..");
const androidProcessor = readFileSync(
  resolve(
    workspace,
    "android/app/src/main/java/com/mobilelivecaster/streaming/MicPcmProcessor.kt",
  ),
  "utf8",
);
const androidEffect = readFileSync(
  resolve(
    workspace,
    "android/app/src/main/java/com/mobilelivecaster/streaming/MicProcessingEffect.kt",
  ),
  "utf8",
);
const androidBehaviorTests = readFileSync(
  resolve(
    workspace,
    "android/app/src/test/java/com/mobilelivecaster/streaming/MicPcmProcessorTest.kt",
  ),
  "utf8",
);
const iosHandler = readFileSync(
  resolve(workspace, "ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift"),
  "utf8",
);
const iosBehaviorTests = readFileSync(
  resolve(workspace, "scripts/native-microphone-noise-gate.test.mjs"),
  "utf8",
);

describe("native microphone noise gate parity", () => {
  it("keeps Android and iOS gate timing and thresholds identical", () => {
    const android = {
      detectorRelease: kotlinConstant("DETECTOR_RELEASE_SECONDS"),
      hold: kotlinConstant("GATE_HOLD_SECONDS"),
      attack: kotlinConstant("GATE_ATTACK_SECONDS"),
      release: kotlinConstant("GATE_RELEASE_SECONDS"),
      closeRatio: kotlinConstant("GATE_CLOSE_THRESHOLD_RATIO"),
      unityEpsilon: kotlinConstant("GATE_UNITY_EPSILON"),
    };
    const ios = {
      detectorRelease: swiftConstant("gateEnvelopeReleaseSeconds"),
      hold: swiftConstant("gateHoldSeconds"),
      attack: swiftConstant("gateAttackSeconds"),
      release: swiftConstant("gateReleaseSeconds"),
      closeRatio: swiftConstant("gateHysteresisRatio"),
      unityEpsilon: swiftConstant("gateUnityEpsilon"),
    };

    expect(android).toEqual({
      detectorRelease: 0.03,
      hold: 0.08,
      attack: 0.005,
      release: 0.12,
      closeRatio: 0.7,
      unityEpsilon: 0.0001,
    });
    expect(ios).toEqual(android);
  });

  it("retains a shared frame envelope and gain across PCM chunks", () => {
    expect(androidProcessor).toContain("private var detectorEnvelope = 0f");
    expect(androidProcessor).toContain("private var gateGain = 0f");
    expect(androidProcessor).toContain(
      "private var currentFrameSampleCount = 0",
    );
    expect(androidProcessor).toContain("private var currentFramePeak = 0f");
    expect(androidProcessor).toContain("private var currentFrameGateGain = 0f");
    expect(androidProcessor).toContain("currentFrameGateGain = gateGain");
    expect(androidProcessor).toContain(
      "updateGate(currentFramePeak, gateOpenThreshold)",
    );
    expect(androidProcessor).toContain(
      "framePeak + (detectorEnvelope - framePeak) * detectorReleaseCoefficient",
    );
    expect(androidProcessor).toContain(
      "currentFrameSampleCount == channelCount",
    );

    expect(iosHandler).toContain("private var gateEnvelope: Float = 0");
    expect(iosHandler).toContain("private var gateGain: Float = 0");
    expect(iosHandler).toContain("private var partialFrameSampleCount = 0");
    expect(iosHandler).toContain("private var partialFramePeak: Float = 0");
    expect(iosHandler).toContain("private var partialFrameGateGain: Float = 0");
    expect(iosHandler).toContain("partialFrameGateGain = frameGateGain");
    expect(iosHandler).toContain(
      "partialFrameSampleCount == partialFrameChannelCount",
    );
    expect(iosHandler).toContain(
      "gateEnvelope = framePeak + (gateEnvelope - framePeak) * envelopeReleaseCoefficient",
    );
    expect(iosHandler).toContain(
      "let frameIsGated = frameGateGain < 1 - Self.gateUnityEpsilon",
    );

    expect(androidProcessor).not.toContain(
      "if (abs(normalized) < gateThreshold)",
    );
    expect(iosHandler).not.toContain("if abs(normalized) < gateThreshold");
  });

  it("keeps DSP ordering aligned and executable edge-vector coverage present", () => {
    expectOrdered(androidProcessor, [
      "var normalized = inputNormalized * currentFrameGateGain",
      "normalized *= gain",
      "if (compressorEnabled)",
      "normalized = when",
      "if (abs(normalized) > NativeAudioSoftLimiter.KNEE_START)",
      "normalized = softLimit(normalized)",
    ]);
    expectOrdered(iosHandler, [
      "var normalized = sanitizedSample * frameGateGain",
      "normalized *= gain",
      "if compressorEnabled",
      "switch configuration.presetId",
      "if abs(normalized) > BroadcastAudioSoftLimiter.kneeStart",
      "processed[sampleIndex] = BroadcastAudioSoftLimiter.limit(normalized)",
    ]);

    expect(androidBehaviorTests).toContain(
      "stereo split after odd sample count matches contiguous output stats and state",
    );
    expect(iosBehaviorTests).toContain(
      "a stereo frame split across chunks must be bit-identical to whole-buffer processing",
    );
    expect(iosBehaviorTests).toContain("Double.greatestFiniteMagnitude");
  });

  it("resets Android gate state on the audio thread after live profile changes", () => {
    expect(androidProcessor).toContain(
      "private val gateResetGeneration = AtomicInteger(0)",
    );
    expect(androidProcessor).toContain("fun requestGateReset()");
    expect(androidProcessor).toContain(
      "val requestedGeneration = gateResetGeneration.get()",
    );
    expect(androidEffect).toContain(
      "currentSettings.enabled != nextSettings.enabled",
    );
    expect(androidEffect).toContain(
      "currentSettings.noiseGateDb.toBits() != nextSettings.noiseGateDb.toBits()",
    );
    expect(androidEffect).toContain("pcmProcessor.requestGateReset()");
  });
});

function kotlinConstant(name) {
  return sourceConstant(
    androidProcessor,
    new RegExp(`const val ${name} = ([0-9.eE+-]+)f?`),
    name,
  );
}

function swiftConstant(name) {
  return sourceConstant(
    iosHandler,
    new RegExp(`${name}: (?:Float|Double) = ([0-9.eE+-]+)`),
    name,
  );
}

function sourceConstant(source, pattern, name) {
  const match = source.match(pattern);
  expect(match, `Missing native noise-gate constant ${name}`).not.toBeNull();
  const value = Number(match[1]);
  expect(
    Number.isFinite(value),
    `Invalid native noise-gate constant ${name}`,
  ).toBe(true);
  return value;
}

function expectOrdered(source, fragments) {
  let previousIndex = -1;
  for (const fragment of fragments) {
    const index = source.indexOf(fragment, previousIndex + 1);
    expect(
      index,
      `Missing or out-of-order native DSP fragment: ${fragment}`,
    ).toBeGreaterThan(previousIndex);
    previousIndex = index;
  }
}
