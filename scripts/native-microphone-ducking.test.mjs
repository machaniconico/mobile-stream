import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const workspace = resolve(import.meta.dirname, "..");
const handler = readFileSync(
  join(workspace, "ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift"),
  "utf8",
);
const bridge = readFileSync(
  join(workspace, "ios/MobileLiveCaster/LiveCasterBridge.swift"),
  "utf8",
);
const sdkResult =
  process.platform === "darwin"
    ? spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], {
        encoding: "utf8",
      })
    : { status: 1, stdout: "" };
const swiftSdk = sdkResult.status === 0 ? sdkResult.stdout.trim() : "";

describe("native iOS microphone ducking", () => {
  it("wires persisted settings, ReplayKit mixing, telemetry, and strict host proof", () => {
    const hostConfiguration = declarationBlock(
      bridge,
      "struct LiveCasterMicEffectsConfiguration",
    );
    const extensionConfiguration = declarationBlock(
      handler,
      "struct BroadcastMicEffectsConfiguration",
    );
    const ducker = declarationBlock(handler, "struct BroadcastAudioDucker");
    const encoder = declarationBlock(handler, "final class BroadcastAudioEncoder");
    const stats = declarationBlock(handler, "struct BroadcastAudioEncoderStats");
    const liveProcessingUpdateKey = declarationBlock(
      handler,
      "private static func liveProcessingUpdateKey(",
    );
    const completeSettings = declarationBlock(
      bridge,
      "private extension Dictionary where Key == String, Value == Any",
    );

    const settings = [
      ["duckingEnabled", "Bool", "false"],
      ["duckingThresholdDb", "Double", "-32"],
      ["duckingAttenuationDb", "Double", "12"],
      ["duckingAttackMs", "Double", "20"],
      ["duckingHoldMs", "Double", "180"],
      ["duckingReleaseMs", "Double", "350"],
    ];
    for (const [key, hostType, fallback] of settings) {
      const extensionType = hostType === "Double" ? "Float" : hostType;
      expect(hostConfiguration).toContain(`let ${key}: ${hostType}`);
      expect(extensionConfiguration).toContain(`let ${key}: ${extensionType}`);
      expect(hostConfiguration).toContain(`payload?["${key}"]`);
      expect(extensionConfiguration).toContain(`payload?["${key}"]`);
      expect(hostConfiguration).toContain(`"${key}": ${key}`);
      expect(extensionConfiguration).toContain(`"${key}": ${key}`);
      expect(hostConfiguration).toContain(`fallback: ${fallback}`);
      expect(extensionConfiguration).toContain(`fallback: ${fallback}`);
    }

    expect(bridge).toContain('"micEffects": micEffects.payload');
    expect(handler).toContain(
      "let micEffectsChanged = nextConfiguration.micEffects != currentConfiguration.micEffects",
    );
    expect(encoder).toContain("microphoneDucker.updateConfiguration(micEffects)");
    expect(encoder).toContain("microphoneDucker.processFrame(");
    expect(encoder).toContain("microphoneGain: microphoneGain");
    expect(encoder).toContain("appSamples[index] * appGain * duckingGain");
    expect(encoder).toContain("microphoneDucker.resetEnvelope()");
    expect(ducker).toContain("let postFaderMagnitude = abs(sample * microphoneGain)");
    expect(ducker).toContain("framePeak = max(framePeak, postFaderMagnitude)");
    expect(ducker).toContain("Darwin.exp(-1 / durationFrames)");
    expect(ducker).toContain("holdFramesRemaining = configuredHoldFrames");
    expect(handler).toContain("let liveProcessingUpdateKey = Self.liveProcessingUpdateKey(");
    expect(handler).toContain("|\\(liveProcessingUpdateKey)");
    expect(liveProcessingUpdateKey).toContain('"micEffects": micEffects.asDictionary()');
    expect(liveProcessingUpdateKey).toContain(
      '"broadcastMixer": broadcastMixer.asDictionary()',
    );
    expect(liveProcessingUpdateKey).toContain("options: [.sortedKeys]");

    for (const key of [
      "duckingEnabled",
      "duckingThresholdDb",
      "duckingAttenuationDb",
      "duckingAttackMs",
      "duckingHoldMs",
      "duckingReleaseMs",
      "duckingSupported",
      "duckingActive",
      "duckedFrames",
      "duckingCurrentGain",
      "maximumDuckingReductionDb",
      "duckingBackend",
    ]) {
      expect(stats).toContain(`"${key}"`);
    }
    expect(stats).toContain('micEffectsDuckingBackend = "ios-replaykit-mixer"');
    expect(stats).toContain("micEffectsDuckingSupported = true");

    for (const key of [
      "micEffectsDuckingEnabled",
      "micEffectsDuckingThresholdDb",
      "micEffectsDuckingAttenuationDb",
      "micEffectsDuckingAttackMs",
      "micEffectsDuckingHoldMs",
      "micEffectsDuckingReleaseMs",
      "micEffectsDuckingSupported",
      "micEffectsDuckingActive",
      "micEffectsDuckedFrames",
      "micEffectsDuckingCurrentGain",
      "micEffectsMaximumDuckingReductionDb",
      "micEffectsDuckingBackend",
    ]) {
      expect(bridge).toContain(`"${key}"`);
    }
    expect(bridge).toContain(
      '"micEffectsDuckingBackend": micEffects.stringValue("duckingBackend", fallback: "none")',
    );
    expect(completeSettings).toContain('strictBoolValue("duckingEnabled") != nil');
    for (const key of [
      "duckingThresholdDb",
      "duckingAttenuationDb",
      "duckingAttackMs",
      "duckingHoldMs",
      "duckingReleaseMs",
    ]) {
      expect(completeSettings).toContain(`"${key}"`);
    }
  });

  it.skipIf(!swiftSdk)(
    "executes parser, stereo-link, attack, hold, release, reset, and non-finite behavior",
    () => {
      const temporaryDirectory = mkdtempSync(
        join(tmpdir(), "mobile-live-caster-ducking-"),
      );
      const mainSource = join(temporaryDirectory, "main.swift");
      const executable = join(temporaryDirectory, "ducking-tests");
      const source = [
        "import Foundation\nimport Darwin",
        declarationBlock(
          bridge,
          "struct LiveCasterMicEffectsConfiguration",
        ),
        declarationBlock(
          handler,
          "struct BroadcastMicEffectsConfiguration",
        ),
        declarationBlock(handler, "struct BroadcastMixerConfiguration"),
        declarationBlock(handler, "struct BroadcastMixerChannelConfiguration"),
        declarationBlock(handler, "struct BroadcastAudioDuckingSnapshot"),
        declarationBlock(handler, "struct BroadcastAudioDucker"),
        declarationBlock(
          handler,
          "private static func liveProcessingUpdateKey(",
        ).replace(
          "private static func liveProcessingUpdateKey(",
          "func liveProcessingUpdateKey(",
        ),
        declarationBlock(
          bridge,
          "private extension Dictionary where Key == String, Value == Any",
        ).replace("private extension", "extension"),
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
          "iOS microphone ducking behavioral tests passed",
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

func near(_ lhs: Float, _ rhs: Float, tolerance: Float = 0.000_001) -> Bool {
    abs(lhs - rhs) <= tolerance
}

func extensionConfiguration(_ values: [String: Any] = [:]) -> BroadcastMicEffectsConfiguration {
    var payload: [String: Any] = [
        "enabled": true,
        "presetId": "clean",
        "duckingEnabled": true,
        "duckingThresholdDb": -32,
        "duckingAttenuationDb": 12,
        "duckingAttackMs": 20,
        "duckingHoldMs": 180,
        "duckingReleaseMs": 350
    ]
    values.forEach { payload[$0.key] = $0.value }
    return BroadcastMicEffectsConfiguration(payload: payload)
}

let extensionDefaults = BroadcastMicEffectsConfiguration(payload: nil)
require(!extensionDefaults.duckingEnabled, "extension ducking must default disabled")
require(extensionDefaults.duckingThresholdDb == -32, "extension threshold default")
require(extensionDefaults.duckingAttenuationDb == 12, "extension attenuation default")
require(extensionDefaults.duckingAttackMs == 20, "extension attack default")
require(extensionDefaults.duckingHoldMs == 180, "extension hold default")
require(extensionDefaults.duckingReleaseMs == 350, "extension release default")

let hostDefaults = LiveCasterMicEffectsConfiguration(payload: nil)
require(!hostDefaults.duckingEnabled, "host ducking must default disabled")
require(hostDefaults.duckingThresholdDb == -32, "host threshold default")
require(hostDefaults.duckingAttenuationDb == 12, "host attenuation default")
require(hostDefaults.duckingAttackMs == 20, "host attack default")
require(hostDefaults.duckingHoldMs == 180, "host hold default")
require(hostDefaults.duckingReleaseMs == 350, "host release default")

let boundedExtension = BroadcastMicEffectsConfiguration(payload: [
    "duckingThresholdDb": -100,
    "duckingAttenuationDb": 100,
    "duckingAttackMs": 1,
    "duckingHoldMs": 2_000,
    "duckingReleaseMs": 10
])
require(boundedExtension.duckingThresholdDb == -60, "extension threshold lower bound")
require(boundedExtension.duckingAttenuationDb == 24, "extension attenuation upper bound")
require(boundedExtension.duckingAttackMs == 5, "extension attack lower bound")
require(boundedExtension.duckingHoldMs == 1_000, "extension hold upper bound")
require(boundedExtension.duckingReleaseMs == 50, "extension release lower bound")

let boundedHost = LiveCasterMicEffectsConfiguration(payload: [
    "duckingThresholdDb": -100,
    "duckingAttenuationDb": 100,
    "duckingAttackMs": 1,
    "duckingHoldMs": 2_000,
    "duckingReleaseMs": 10
])
require(boundedHost.duckingThresholdDb == -60, "host threshold lower bound")
require(boundedHost.duckingAttenuationDb == 24, "host attenuation upper bound")
require(boundedHost.duckingAttackMs == 5, "host attack lower bound")
require(boundedHost.duckingHoldMs == 1_000, "host hold upper bound")
require(boundedHost.duckingReleaseMs == 50, "host release lower bound")

let hostileExtension = BroadcastMicEffectsConfiguration(payload: [
    "duckingThresholdDb": Float.nan,
    "duckingAttenuationDb": Float.infinity,
    "duckingAttackMs": -Float.infinity,
    "duckingHoldMs": Float.nan,
    "duckingReleaseMs": Float.infinity
])
require(hostileExtension.duckingThresholdDb == -32, "non-finite extension threshold fallback")
require(hostileExtension.duckingAttenuationDb == 12, "non-finite extension attenuation fallback")
require(hostileExtension.duckingAttackMs == 20, "non-finite extension attack fallback")
require(hostileExtension.duckingHoldMs == 180, "non-finite extension hold fallback")
require(hostileExtension.duckingReleaseMs == 350, "non-finite extension release fallback")

let customHost = LiveCasterMicEffectsConfiguration(payload: [
    "duckingEnabled": true,
    "duckingThresholdDb": -27,
    "duckingAttenuationDb": 9,
    "duckingAttackMs": 35,
    "duckingHoldMs": 240,
    "duckingReleaseMs": 410
])
let recoveredHost = LiveCasterMicEffectsConfiguration(payload: customHost.payload)
require(recoveredHost.duckingEnabled == customHost.duckingEnabled, "host enabled round trip")
require(recoveredHost.duckingThresholdDb == customHost.duckingThresholdDb, "host threshold round trip")
require(recoveredHost.duckingAttenuationDb == customHost.duckingAttenuationDb, "host attenuation round trip")
require(recoveredHost.duckingAttackMs == customHost.duckingAttackMs, "host attack round trip")
require(recoveredHost.duckingHoldMs == customHost.duckingHoldMs, "host hold round trip")
require(recoveredHost.duckingReleaseMs == customHost.duckingReleaseMs, "host release round trip")

let customExtension = extensionConfiguration([
    "duckingThresholdDb": -27,
    "duckingAttenuationDb": 9,
    "duckingAttackMs": 35,
    "duckingHoldMs": 240,
    "duckingReleaseMs": 410
])
let recoveredExtension = BroadcastMicEffectsConfiguration(payload: customExtension.asDictionary())
require(recoveredExtension == customExtension, "extension settings must round trip exactly")

let sampleRate = 48_000.0
var preFaderOnly = BroadcastAudioDucker(configuration: extensionConfiguration())
let preFaderOnlyGain = preFaderOnly.processFrame(
    microphoneSamples: [0.8, 0.0],
    frameOffset: 0,
    channelCount: 2,
    microphoneGain: 0.01,
    sampleRate: sampleRate
)
require(preFaderOnlyGain == 1, "detector must use post-fader microphone level")

var leftHot = BroadcastAudioDucker(configuration: extensionConfiguration())
var rightHot = BroadcastAudioDucker(configuration: extensionConfiguration())
let leftHotGain = leftHot.processFrame(
    microphoneSamples: [0.5, 0.001],
    frameOffset: 0,
    channelCount: 2,
    microphoneGain: 1,
    sampleRate: sampleRate
)
let rightHotGain = rightHot.processFrame(
    microphoneSamples: [0.001, 0.5],
    frameOffset: 0,
    channelCount: 2,
    microphoneGain: 1,
    sampleRate: sampleRate
)
require(leftHotGain < 1, "left channel must trigger ducking")
require(near(leftHotGain, rightHotGain), "stereo channels must share one linked detector")
require(leftHot.snapshot.duckedFrames == 1, "ducked telemetry counts interleaved frames")

let envelopeConfiguration = extensionConfiguration([
    "duckingAttackMs": 5,
    "duckingHoldMs": 10,
    "duckingReleaseMs": 50
])
var envelope = BroadcastAudioDucker(configuration: envelopeConfiguration)
var previousGain: Float = 1
for _ in 0..<2_000 {
    let gain = envelope.processFrame(
        microphoneSamples: [0.5, 0.5],
        frameOffset: 0,
        channelCount: 2,
        microphoneGain: 1,
        sampleRate: sampleRate
    )
    require(gain <= previousGain + 0.000_001, "attack must be monotonic")
    previousGain = gain
}
let attackedGain = envelope.currentGain
require(attackedGain < 0.3 && attackedGain > 0.24, "attack must converge exponentially")

for _ in 0..<480 {
    let gain = envelope.processFrame(
        microphoneSamples: [0, 0],
        frameOffset: 0,
        channelCount: 2,
        microphoneGain: 1,
        sampleRate: sampleRate
    )
    require(gain <= attackedGain + 0.000_1, "hold must retain attenuation")
}
let heldGain = envelope.currentGain
let firstReleaseGain = envelope.processFrame(
    microphoneSamples: [0, 0],
    frameOffset: 0,
    channelCount: 2,
    microphoneGain: 1,
    sampleRate: sampleRate
)
require(firstReleaseGain > heldGain, "release must begin after the exact hold window")
previousGain = firstReleaseGain
for _ in 0..<12_000 {
    let gain = envelope.processFrame(
        microphoneSamples: [0, 0],
        frameOffset: 0,
        channelCount: 2,
        microphoneGain: 1,
        sampleRate: sampleRate
    )
    require(gain + 0.000_001 >= previousGain, "release must be monotonic")
    previousGain = gain
}
require(envelope.currentGain > 0.99, "release must return toward unity")
require(envelope.snapshot.maximumReductionDb > 10, "maximum reduction telemetry")

var resetDucker = BroadcastAudioDucker(configuration: envelopeConfiguration)
for _ in 0..<100 {
    _ = resetDucker.processFrame(
        microphoneSamples: [0.5, 0.5],
        frameOffset: 0,
        channelCount: 2,
        microphoneGain: 1,
        sampleRate: sampleRate
    )
}
require(resetDucker.currentGain < 1, "reset precondition")
let mutedGain = resetDucker.processFrame(
    microphoneSamples: [0.5, 0.5],
    frameOffset: 0,
    channelCount: 2,
    microphoneGain: 0,
    sampleRate: sampleRate
)
require(mutedGain == 1 && !resetDucker.snapshot.active, "microphone mute must reset immediately")
resetDucker.updateConfiguration(extensionConfiguration(["duckingEnabled": false]))
require(resetDucker.currentGain == 1, "disabled ducking must stay at unity")
require(!resetDucker.snapshot.active, "disabled ducking must be inactive")

var nonFinite = BroadcastAudioDucker(configuration: extensionConfiguration())
let hostileGain = nonFinite.processFrame(
    microphoneSamples: [Float.nan, Float.infinity],
    frameOffset: 0,
    channelCount: 2,
    microphoneGain: 1,
    sampleRate: Double.nan
)
require(hostileGain.isFinite && hostileGain == 1, "non-finite samples must not poison gain")
_ = nonFinite.processFrame(
    microphoneSamples: [0.5, 0.5],
    frameOffset: 0,
    channelCount: 2,
    microphoneGain: 1,
    sampleRate: sampleRate
)
let nonFiniteFaderGain = nonFinite.processFrame(
    microphoneSamples: [0.5, 0.5],
    frameOffset: 0,
    channelCount: 2,
    microphoneGain: Float.nan,
    sampleRate: sampleRate
)
require(nonFiniteFaderGain.isFinite && nonFiniteFaderGain == 1, "non-finite fader must reset")

var completePayload = customExtension.asDictionary()
completePayload["settingsReported"] = true
require(completePayload.hasCompleteMicEffectsSettingsPayload(), "complete settings proof")
var legacyPayload = completePayload
legacyPayload.removeValue(forKey: "duckingEnabled")
require(!legacyPayload.hasCompleteMicEffectsSettingsPayload(), "legacy payload must fail closed")
var partialPayload = completePayload
partialPayload.removeValue(forKey: "duckingHoldMs")
require(!partialPayload.hasCompleteMicEffectsSettingsPayload(), "partial payload must fail closed")
var typeConfusedPayload = completePayload
typeConfusedPayload["duckingEnabled"] = "true"
require(!typeConfusedPayload.hasCompleteMicEffectsSettingsPayload(), "ducking bool must be strict")
var nonFinitePayload = completePayload
nonFinitePayload["duckingReleaseMs"] = Double.nan
require(!nonFinitePayload.hasCompleteMicEffectsSettingsPayload(), "ducking numbers must be finite")

print("iOS microphone ducking behavioral tests passed")
`;

function declarationBlock(source, signature) {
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
}
