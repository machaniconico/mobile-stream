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

const workspace = resolve(import.meta.dirname, "..");
const androidProcessor = source(
  "android/app/src/main/java/com/mobilelivecaster/streaming/MicPcmProcessor.kt",
);
const androidEffect = source(
  "android/app/src/main/java/com/mobilelivecaster/streaming/MicProcessingEffect.kt",
);
const androidRuntime = source(
  "android/app/src/main/java/com/mobilelivecaster/streaming/LiveCasterModule.kt",
);
const androidBehaviorTests = source(
  "android/app/src/test/java/com/mobilelivecaster/streaming/MicPcmProcessorTest.kt",
);
const androidParserTests = source(
  "android/app/src/test/java/com/mobilelivecaster/streaming/MicEffectsProfileContractTest.kt",
);
const iosHandler = source(
  "ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift",
);
const iosBridge = source("ios/MobileLiveCaster/LiveCasterBridge.swift");
const iosBehaviorTests = source("scripts/native-microphone-effects.test.mjs");

const advancedCompressorFields = [
  {
    key: "compressorThresholdDb",
    suffix: "CompressorThresholdDb",
    androidDefault: "-12f",
    androidParser: 'boundedFloat("compressorThresholdDb", -12f, -40f, -3f)',
    iosHostFallback: "-12",
    iosParser:
      'Self.doubleValue(payload?["compressorThresholdDb"], fallback: -12, range: (-40)...(-3))',
    iosUploadParser:
      'Self.floatValue(payload?["compressorThresholdDb"], fallback: -12, range: (-40)...(-3))',
  },
  {
    key: "compressorRatio",
    suffix: "CompressorRatio",
    androidDefault: "4f",
    androidParser: 'boundedFloat("compressorRatio", 4f, 1f, 20f)',
    iosHostFallback: "4",
    iosParser:
      'Self.doubleValue(payload?["compressorRatio"], fallback: 4, range: 1...20)',
    iosUploadParser:
      'Self.floatValue(payload?["compressorRatio"], fallback: 4, range: 1...20)',
  },
  {
    key: "compressorKneeDb",
    suffix: "CompressorKneeDb",
    androidDefault: "6f",
    androidParser: 'boundedFloat("compressorKneeDb", 6f, 0f, 12f)',
    iosHostFallback: "6",
    iosParser:
      'Self.doubleValue(payload?["compressorKneeDb"], fallback: 6, range: 0...12)',
    iosUploadParser:
      'Self.floatValue(payload?["compressorKneeDb"], fallback: 6, range: 0...12)',
  },
  {
    key: "compressorAttackMs",
    suffix: "CompressorAttackMs",
    androidDefault: "8f",
    androidParser: 'boundedFloat("compressorAttackMs", 8f, 1f, 100f)',
    iosHostFallback: "8",
    iosParser:
      'Self.doubleValue(payload?["compressorAttackMs"], fallback: 8, range: 1...100)',
    iosUploadParser:
      'Self.floatValue(payload?["compressorAttackMs"], fallback: 8, range: 1...100)',
  },
  {
    key: "compressorReleaseMs",
    suffix: "CompressorReleaseMs",
    androidDefault: "120f",
    androidParser: 'boundedFloat("compressorReleaseMs", 120f, 20f, 1_000f)',
    iosHostFallback: "120",
    iosParser:
      'Self.doubleValue(payload?["compressorReleaseMs"], fallback: 120, range: 20...1_000)',
    iosUploadParser:
      'Self.floatValue(payload?["compressorReleaseMs"], fallback: 120, range: 20...1_000)',
  },
  {
    key: "compressorMakeupGainDb",
    suffix: "CompressorMakeupGainDb",
    androidDefault: "0f",
    androidParser: 'boundedFloat("compressorMakeupGainDb", 0f, 0f, 12f)',
    iosParser:
      'Self.doubleValue(payload?["compressorMakeupGainDb"], fallback: 0, range: 0...12)',
    iosUploadParser:
      'Self.floatValue(payload?["compressorMakeupGainDb"], fallback: 0, range: 0...12)',
  },
];

describe("native microphone compressor parity", () => {
  it("keeps the professional compressor timing and curve identical", () => {
    const android = {
      thresholdDb: kotlinConstant("COMPRESSOR_THRESHOLD_DB"),
      kneeDb: kotlinConstant("COMPRESSOR_KNEE_DB"),
      attackSeconds: kotlinConstant("COMPRESSOR_ATTACK_SECONDS"),
      releaseSeconds: kotlinConstant("COMPRESSOR_RELEASE_SECONDS"),
      unityEpsilon: kotlinConstant("COMPRESSOR_UNITY_EPSILON"),
    };
    const ios = {
      thresholdDb: swiftConstant("compressorThresholdDb"),
      kneeDb: swiftConstant("compressorKneeDb"),
      attackSeconds: swiftConstant("compressorAttackSeconds"),
      releaseSeconds: swiftConstant("compressorReleaseSeconds"),
      unityEpsilon: swiftConstant("compressorUnityEpsilon"),
    };

    expect(android).toEqual({
      thresholdDb: -12,
      kneeDb: 6,
      attackSeconds: 0.008,
      releaseSeconds: 0.12,
      unityEpsilon: 0.0001,
    });
    expect(ios).toEqual(android);
  });

  it("links one detector and supports the same advanced transfer curve", () => {
    for (const fragment of [
      "private var currentFrameCompressorPeak = 0f",
      "private var currentFrameCompressorGain = 1f",
      "currentFrameCompressorGain = compressorGain",
      "currentFrameCompressorPeak = maxOf(currentFrameCompressorPeak, abs(normalized))",
      "framePeak = currentFrameCompressorPeak",
      "val coefficient = if (targetGain < compressorGain)",
    ]) {
      expect(androidProcessor).toContain(fragment);
    }
    for (const fragment of [
      "private var partialFrameCompressorPeak: Float = 0",
      "private var partialFrameCompressorGain: Float = 1",
      "partialFrameCompressorGain = compressorGain",
      "partialFrameCompressorPeak = max(partialFrameCompressorPeak, abs(normalized))",
      "framePeak: partialFrameCompressorPeak",
      "let coefficient = targetGain < compressorGain ? attackCoefficient : releaseCoefficient",
    ]) {
      expect(iosHandler).toContain(fragment);
    }

    expect(androidProcessor).toContain("resolvedKneeDb <= 0.0 ->");
    expect(androidProcessor).toContain(
      "val overThresholdDb = levelDb - thresholdDb.toDouble()",
    );
    expect(androidProcessor).toContain(
      "val reductionSlope = 1.0 - 1.0 / ratio.toDouble()",
    );
    expect(androidProcessor).toContain(
      "resolvedKneeDb <= 0.0 -> if (overThresholdDb <= 0.0) 0.0 else overThresholdDb * reductionSlope",
    );
    expect(androidProcessor).toContain(
      "reductionSlope * kneePosition * kneePosition / (2.0 * resolvedKneeDb)",
    );
    expect(androidProcessor).toContain(
      "return 10.0.pow(-gainReductionDb / 20.0).toFloat().coerceIn(0f, 1f)",
    );
    expect(androidProcessor).toContain(
      "-1.0 / (sampleRate.toDouble() * timeMs.toDouble() / 1_000.0)",
    );
    expect(iosHandler).toContain("if resolvedKneeDb <= 0");
    expect(iosHandler).toContain("let overThresholdDb = levelDb - thresholdDb");
    expect(iosHandler).toContain("let reductionSlope = 1 - 1 / Double(ratio)");
    expect(iosHandler).toContain(
      "gainReductionDb = overThresholdDb <= 0 ? 0 : overThresholdDb * reductionSlope",
    );
    expect(iosHandler).toContain(
      "reductionSlope * kneePosition * kneePosition / (2 * resolvedKneeDb)",
    );
    expect(iosHandler).toContain(
      "return Float(Darwin.pow(10, -gainReductionDb / 20))",
    );
    expect(iosHandler).toContain(
      "Darwin.exp(-1.0 / (resolvedCompressorAttackSeconds * resolvedSampleRate))",
    );
  });

  it("keeps simple mode compatibility while resolving advanced controls", () => {
    for (const fragment of [
      "val compressorRatio = if (compressorAdvancedEnabled)",
      "1f + compression * 7f",
      "val compressorMakeupGainDb = if (compressorAdvancedEnabled)",
      "compressorRatio > 1f || compressorMakeupGainDb > 0f",
      "compression > 0f",
    ]) {
      expect(androidProcessor).toContain(fragment);
    }
    for (const fragment of [
      "if configuration.compressorAdvancedEnabled",
      "compressorRatio = 1 + configuration.compression * 7",
      "compressorMakeupGain = 1",
      "compressorEnabled = configuration.compression > 0",
    ]) {
      expect(iosHandler).toContain(fragment);
    }
  });

  it("keeps parser defaults and bounds identical on Android and iOS", () => {
    expect(androidRuntime).toContain(
      "val compressorAdvancedEnabled: Boolean = false",
    );
    expect(androidRuntime).toContain(
      'compressorAdvancedEnabled = micEffects.optBoolean("compressorAdvancedEnabled", false)',
    );
    expect(iosBridge).toContain(
      'compressorAdvancedEnabled = Self.boolValue(payload?["compressorAdvancedEnabled"], fallback: false)',
    );
    expect(iosHandler).toContain(
      'compressorAdvancedEnabled = Self.boolValue(payload?["compressorAdvancedEnabled"], fallback: false)',
    );

    for (const field of advancedCompressorFields) {
      expect(androidRuntime).toContain(
        `val ${field.key}: Float = ${field.androidDefault}`,
      );
      expect(androidRuntime).toContain(`${field.key} = ${field.androidParser}`);
      expect(iosBridge).toContain(`let ${field.key}: Double`);
      expect(iosBridge).toContain(`${field.key} = ${field.iosParser}`);
      expect(iosBridge).toContain(`\"${field.key}\": ${field.key}`);
      expect(iosHandler).toContain(`let ${field.key}: Float`);
      expect(iosHandler).toContain(`${field.key} = ${field.iosUploadParser}`);
      expect(iosHandler).toContain(`\"${field.key}\": ${field.key}`);
    }

    expect(androidParserTests).toContain(
      "missing dsp controls use neutral defaults",
    );
    expect(androidParserTests).toContain(
      "dsp controls preserve boundaries and clamp outside values",
    );
    expect(androidParserTests).toContain(
      "non finite dsp controls fall back to neutral values",
    );
  });

  it("exports compressor activity and gain-reduction evidence on both platforms", () => {
    for (const key of [
      "micEffectsCompressedSamples",
      "micEffectsMaximumCompressorGainReductionDb",
    ]) {
      expect(androidEffect).toContain(key);
      expect(androidRuntime).toContain(key);
      expect(iosBridge).toContain(key);
    }
    expect(iosHandler).toContain(
      "micEffectsCompressedSamples += result.compressedSamples",
    );
    expect(iosHandler).toContain(
      "micEffectsMaximumCompressorGainReductionDb = max(",
    );
    expect(iosHandler).toContain(
      '"compressedSamples": micEffectsCompressedSamples',
    );
    expect(iosHandler).toContain(
      '"maximumCompressorGainReductionDb": micEffectsMaximumCompressorGainReductionDb',
    );
    expect(androidEffect).toContain(
      "micEffectsCompressedSamples += stats.compressedSamples.toLong()",
    );
    expectMatches(
      androidEffect,
      /micEffectsMaximumCompressorGainReductionDb\s*=\s*max\(\s*micEffectsMaximumCompressorGainReductionDb,\s*stats\.maximumCompressorGainReductionDb\s*\)/,
      "Android gain-reduction accumulation",
    );
    expectMatches(
      androidRuntime,
      /putDouble\(\s*"micEffectsCompressedSamples",\s*micEffectsCompressedSamples\.toDouble\(\)\s*\)/,
      "Android compressed-sample telemetry output",
    );
    expectMatches(
      androidRuntime,
      /putDouble\(\s*"micEffectsMaximumCompressorGainReductionDb",\s*micEffectsMaximumCompressorGainReductionDb\.toDouble\(\)\s*\)/,
      "Android gain-reduction telemetry output",
    );

    const telemetryFields = [
      {
        key: "compressorAdvancedEnabled",
        suffix: "CompressorAdvancedEnabled",
        androidWriter: "putBoolean",
        iosReader: "boolValue",
      },
      ...advancedCompressorFields.map((field) => ({
        ...field,
        androidWriter: "putDouble",
        iosReader: "doubleValue",
      })),
    ];
    for (const field of telemetryFields) {
      const runtimeKey = `micEffects${field.suffix}`;
      expectMatches(
        androidEffect,
        new RegExp(
          `${runtimeKey}\\s*=\\s*(?:effectiveDspSetting\\(\\s*)?currentSettings\\.${field.key}`,
        ),
        `Android ${field.key} snapshot assignment`,
      );
      expect(androidRuntime).toContain(`val ${runtimeKey}:`);
      const androidRuntimeValue =
        field.androidWriter === "putBoolean"
          ? runtimeKey
          : `${runtimeKey}\\.toDouble\\(\\)`;
      expectMatches(
        androidRuntime,
        new RegExp(
          `${field.androidWriter}\\(\\s*"${runtimeKey}",\\s*${androidRuntimeValue}\\s*\\)`,
        ),
        `Android ${field.key} telemetry output`,
      );
      expect(iosHandler).toContain(
        `micEffects${field.suffix} = configuration.${field.key}`,
      );
      expect(iosHandler).toContain(
        `\"${field.key}\": micEffects${field.suffix}`,
      );
      expect(iosBridge).toContain(
        `\"${runtimeKey}\": micEffects.${field.iosReader}(\"${field.key}\"${
          field.iosHostFallback === undefined
            ? ""
            : `, fallback: ${field.iosHostFallback}`
        })`,
      );
    }
  });

  it("preserves legacy iOS extension defaults in host telemetry flattening", () => {
    expect(iosHandler).toContain('"settingsReported": true');
    expect(iosBridge).toContain(
      '"micEffectsSettingsReported": micEffects.hasCompleteMicEffectsSettingsPayload()',
    );

    const hostFallbacks = [
      ["micEffectsNoiseGateDb", "noiseGateDb", "-60"],
      ["micEffectsCompression", "compression", "0.15"],
      ["micEffectsCompressorThresholdDb", "compressorThresholdDb", "-12"],
      ["micEffectsCompressorRatio", "compressorRatio", "4"],
      ["micEffectsCompressorKneeDb", "compressorKneeDb", "6"],
      ["micEffectsCompressorAttackMs", "compressorAttackMs", "8"],
      ["micEffectsCompressorReleaseMs", "compressorReleaseMs", "120"],
    ];

    for (const [runtimeKey, extensionKey, fallback] of hostFallbacks) {
      expect(iosBridge).toContain(
        `\"${runtimeKey}\": micEffects.doubleValue(\"${extensionKey}\", fallback: ${fallback})`,
      );
    }
  });

  it("rejects partial iOS mic-effect settings payloads before flattening", () => {
    for (const field of ["enabled", "compressorAdvancedEnabled"]) {
      expect(iosBridge).toContain(`strictBoolValue("${field}") != nil`);
    }
    expect(iosBridge).toContain('strictBoolValue("settingsReported") == true');
    expect(iosBridge).toContain('let presetId = self["presetId"] as? String');
    for (const field of [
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
      expect(iosBridge).toContain(`"${field}"`);
    }
    expect(iosBridge).toContain("strictFiniteDoubleValue(key) != nil");
    expect(iosBridge).toContain(
      "CFGetTypeID(numberValue) == CFBooleanGetTypeID()",
    );
    expect(iosBridge).toContain(
      "CFGetTypeID(numberValue) != CFBooleanGetTypeID()",
    );
  });

  it.skipIf(!swiftSdk)("strictly rejects type-confused iOS settings proof", () => {
    const dictionaryExtension = declarationBlock(
      iosBridge,
      "private extension Dictionary where Key == String, Value == Any",
    ).replace("private extension", "extension");
    const validPayload = `
let validPayload: [String: Any] = [
    "settingsReported": true,
    "enabled": true,
    "presetId": "broadcast",
    "compressorAdvancedEnabled": true,
    "inputGainDb": 3.0,
    "noiseGateDb": -48.0,
    "compression": 0.62,
    "duckingEnabled": false,
    "duckingThresholdDb": -32.0,
    "duckingAttenuationDb": 12.0,
    "duckingAttackMs": 20.0,
    "duckingHoldMs": 180.0,
    "duckingReleaseMs": 350.0,
    "compressorThresholdDb": -18.0,
    "compressorRatio": 6.0,
    "compressorKneeDb": 4.0,
    "compressorAttackMs": 5.0,
    "compressorReleaseMs": 220.0,
    "compressorMakeupGainDb": 2.0,
    "eqLowDb": 1.0,
    "eqMidDb": -1.0,
    "eqHighDb": 2.0,
    "voicePitchSemitones": 0.0,
    "reverbMix": 0.12
]
`;
    const temporaryDirectory = mkdtempSync(
      join(tmpdir(), "mobile-live-caster-mic-settings-proof-"),
    );
    const mainSource = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "mic-settings-proof-tests");
    writeFileSync(
      mainSource,
      [
        "import Foundation",
        dictionaryExtension,
        validPayload,
        `
func require(_ condition: @autoclosure () -> Bool, _ message: String) {
    if !condition() {
        fputs("FAILED: \\(message)\\n", stderr)
        exit(1)
    }
}

require(validPayload.hasCompleteMicEffectsSettingsPayload(), "valid payload")

func requireRejected(_ key: String, _ value: Any, _ message: String) {
    var payload = validPayload
    payload[key] = value
    require(!payload.hasCompleteMicEffectsSettingsPayload(), message)
}

requireRejected("settingsReported", "true", "string settings marker")
requireRejected("settingsReported", 1, "numeric settings marker")
requireRejected("enabled", 2, "numeric enabled flag")
requireRejected("compressorAdvancedEnabled", "false", "string advanced flag")
requireRejected("inputGainDb", true, "boolean numeric setting")
requireRejected("inputGainDb", "3", "string numeric setting")
requireRejected("compressorRatio", Double.nan, "non-finite numeric setting")
requireRejected("presetId", 123, "numeric preset")
requireRejected("presetId", "   ", "blank preset")

var missing = validPayload
missing.removeValue(forKey: "reverbMix")
require(!missing.hasCompleteMicEffectsSettingsPayload(), "missing numeric setting")
print("iOS mic settings proof type tests passed")
`,
      ].join("\n\n"),
      "utf8",
    );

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

      const execution = spawnSync(executable, [], {
        cwd: workspace,
        encoding: "utf8",
      });
      expect(execution.status, execution.stderr || execution.stdout).toBe(0);
      expect(execution.stdout).toContain(
        "iOS mic settings proof type tests passed",
      );
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it("marks only live Android mic-effect snapshots as settings-reported", () => {
    expect(androidRuntime).toContain(
      "val micEffectsSettingsReported: Boolean = false",
    );
    expect(androidRuntime).toContain(
      'putBoolean("micEffectsSettingsReported", micEffectsSettingsReported)',
    );
    expect(androidEffect).toContain("micEffectsSettingsReported = true");
  });

  it("requires native stereo-link, release, and chunk-invariance coverage", () => {
    expect(androidBehaviorTests).toContain(
      "compressor links stereo gain and preserves channel balance",
    );
    expect(androidBehaviorTests).toContain(
      "compressor release state survives chunks and returns toward unity",
    );
    expect(androidBehaviorTests).toContain("compression = 0.7f");
    expect(androidBehaviorTests).toContain(
      "advanced compressor applies custom threshold ratio and hard knee",
    );
    expect(androidBehaviorTests).toContain(
      "advanced compressor attack and makeup controls affect the output safely",
    );
    expect(androidBehaviorTests).toContain(
      "legacy compressor ignores advanced values while advanced mode is disabled",
    );

    expect(iosBehaviorTests).toContain(
      "linked compression must preserve inter-channel balance",
    );
    expect(iosBehaviorTests).toContain(
      "release must retain gain reduction across calls",
    );
    expect(iosBehaviorTests).toContain(
      "chunked compressor telemetry must match",
    );
    expect(iosBehaviorTests).toContain(
      "hard knee must not compress below threshold",
    );
    expect(iosBehaviorTests).toContain(
      "simple mode must ignore advanced compressor values",
    );
  });
});

function source(path) {
  return readFileSync(resolve(workspace, path), "utf8");
}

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

function sourceConstant(contents, pattern, name) {
  const match = contents.match(pattern);
  expect(match, `Missing native compressor constant ${name}`).not.toBeNull();
  const value = Number(match[1]);
  expect(
    Number.isFinite(value),
    `Invalid native compressor constant ${name}`,
  ).toBe(true);
  return value;
}

function expectMatches(contents, pattern, description) {
  expect(contents, `Missing ${description}`).toMatch(pattern);
}

function declarationBlock(contents, signature) {
  const start = contents.indexOf(signature);
  expect(start).toBeGreaterThanOrEqual(0);
  const bodyStart = contents.indexOf("{", start);
  let depth = 0;
  for (let index = bodyStart; index < contents.length; index += 1) {
    if (contents[index] === "{") depth += 1;
    if (contents[index] === "}") depth -= 1;
    if (depth === 0) return contents.slice(start, index + 1);
  }
  throw new Error(`Unterminated declaration: ${signature}`);
}
