// R3 acceptance tests for the iOS voice pitch extension code, executed on macOS (SPEC section 6.2: T1-T6, L1-L2, K1-K12,
// S1-S9, R1-R6, H1-H3). Written before the implementation; do not edit after the criteria are locked.
// A failing R2 / R6 must be sent back with the measured values, never relaxed.
//
// Three executables are built per run, as the SPEC describes:
//   OFF  = declaration blocks cut out of SampleHandler.swift + harness, no -D.
//   ON   = the same blocks + BroadcastVoicePitchEngine.swift + harness, -D LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED,
//          -import-objc-header MlcVoicePitchBridge.h, linked with the flag-on bridge object.
//   HOST = LiveCasterVoicePitchFeature.swift + harness.
// Every test case is one run of an executable with the case id as its only argument.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const sdkResult =
  process.platform === "darwin" ? spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], { encoding: "utf8" }) : { status: 1, stdout: "" };
const swiftSdk = sdkResult.status === 0 ? sdkResult.stdout.trim() : "";

const workspace = resolve(import.meta.dirname, "..");
const extensionDir = join(workspace, "ios/MobileLiveCasterBroadcastUpload");
const handlerPath = join(extensionDir, "SampleHandler.swift");
const recoveryTrackerPath = join(extensionDir, "AudioEncoderRecoveryTracker.swift");
const enginePath = join(extensionDir, "BroadcastVoicePitchEngine.swift");
const bridgeHeaderPath = join(extensionDir, "MlcVoicePitchBridge.h");
const bridgeSourcePath = join(extensionDir, "MlcVoicePitchBridge.cpp");
const hostFeaturePath = join(workspace, "ios/MobileLiveCaster/LiveCasterVoicePitchFeature.swift");
const wrapperDir = join(workspace, "shared/cpp/voice-pitch");
const vendorRoot = join(workspace, "third_party/signalsmith");
const FLAG = "LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED";

// The keys of the "micEffects" telemetry dictionary exactly as `BroadcastAudioEncoderStats.asDictionary()` emitted them
// before this PR (top level only; "monitor" is a nested dictionary).
const BASE_MIC_EFFECTS_KEYS = [
  "settingsReported", "enabled", "presetId", "inputGainDb", "noiseGateDb", "compression", "duckingEnabled",
  "duckingThresholdDb", "duckingAttenuationDb", "duckingAttackMs", "duckingHoldMs", "duckingReleaseMs",
  "duckingSupported", "duckingActive", "duckedFrames", "duckingCurrentGain", "maximumDuckingReductionDb",
  "duckingBackend", "compressorAdvancedEnabled", "compressorThresholdDb", "compressorRatio", "compressorKneeDb",
  "compressorAttackMs", "compressorReleaseMs", "compressorMakeupGainDb", "eqLowDb", "eqMidDb", "eqHighDb",
  "voicePitchSemitones", "reverbMix", "processedFrames", "processedSamples", "gatedSamples", "compressedSamples",
  "maximumCompressorGainReductionDb", "limitedSamples", "algorithmicLatencyFrames", "algorithmicLatencyMs",
  "alignmentWarmupFrames", "appAudioAligned", "timestampAdjusted", "monitor"
];

const architecture = process.arch === "arm64" ? "arm64" : "x86_64";
const target = `${architecture}-apple-macosx15.0`;

let fixtureDirectory;
const builds = new Map();

afterAll(() => {
  if (fixtureDirectory) rmSync(fixtureDirectory, { recursive: true, force: true });
});

function fixture() {
  if (fixtureDirectory === undefined) fixtureDirectory = mkdtempSync(join(tmpdir(), "ios-voice-pitch-extension-test-"));
  return fixtureDirectory;
}

function declarationBlock(source, signature) {
  const start = source.indexOf(signature);
  expect(start, `declaration ${signature} must exist`).toBeGreaterThanOrEqual(0);
  const bodyStart = source.indexOf("{", start);
  let depth = 0;
  for (let index = bodyStart; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}") depth -= 1;
    if (depth === 0) return source.slice(start, index + 1);
  }
  throw new Error(`Unterminated declaration: ${signature}`);
}

// The declaration blocks of the existing microphone effects harness (native-microphone-effects.test.mjs), unchanged.
function extensionDeclarations() {
  const handler = readFileSync(handlerPath, "utf8");
  const recoveryTracker = readFileSync(recoveryTrackerPath, "utf8");
  const processor = declarationBlock(handler, "private final class BroadcastMicrophoneProcessor").replace(
    "private final class BroadcastMicrophoneProcessor",
    "final class BroadcastMicrophoneProcessor"
  );
  return [
    declarationBlock(handler, "struct BroadcastMicEffectsConfiguration"),
    declarationBlock(handler, "enum BroadcastAudioSource"),
    declarationBlock(handler, "struct BroadcastEncodedAudioFrame"),
    declarationBlock(handler, "fileprivate struct BroadcastMicrophoneProcessingResult").replace("fileprivate struct", "struct"),
    declarationBlock(handler, "fileprivate struct BroadcastMicrophoneMonitorSnapshot"),
    declarationBlock(handler, "fileprivate struct BroadcastAudioLevelMeasurement"),
    declarationBlock(handler, "fileprivate struct BroadcastAudioLevelWindow"),
    declarationBlock(recoveryTracker, "struct BroadcastAudioEncoderRecoverySnapshot"),
    declarationBlock(handler, "fileprivate enum BroadcastAudioSoftLimiter").replace("fileprivate enum", "enum"),
    declarationBlock(handler, "fileprivate final class BroadcastInterleavedFrameDelay").replace("fileprivate final class", "final class"),
    declarationBlock(handler, "fileprivate struct BroadcastAudioTimestampScheduler").replace("fileprivate struct", "struct"),
    processor,
    declarationBlock(handler, "struct BroadcastAudioEncoderStats")
  ].join("\n\n");
}

function run(command, args, label, options = {}) {
  const result = spawnSync(command, args, { cwd: workspace, encoding: "utf8", timeout: 280_000, ...options });
  expect(result.status, `${label} failed:\n${(result.stderr || result.stdout || String(result.error)).slice(-6_000)}`).toBe(0);
  return result;
}

function compileSwift(label, sources, extraArguments) {
  const executable = join(fixture(), `${label}-tests`);
  run(
    "xcrun",
    ["--sdk", "macosx", "swiftc", "-sdk", swiftSdk, "-target", target, ...extraArguments, ...sources, "-o", executable],
    `${label} swift build`
  );
  return executable;
}

function buildOff() {
  if (!builds.has("off")) {
    const main = join(fixture(), "off", "main.swift");
    mkdirp(join(fixture(), "off"));
    writeFileSync(
      main,
      ["import Foundation\nimport AudioToolbox\nimport CryptoKit", extensionDeclarations(), swiftHarness(BASE_MIC_EFFECTS_KEYS)].join("\n\n"),
      "utf8"
    );
    builds.set("off", compileSwift("off", [main], []));
  }
  return builds.get("off");
}

function buildBridgeObject() {
  const object = join(fixture(), "bridge-on.o");
  expect(existsSync(bridgeSourcePath), "MlcVoicePitchBridge.cpp must exist").toBe(true);
  expect(existsSync(bridgeHeaderPath), "MlcVoicePitchBridge.h must exist").toBe(true);
  run(
    "xcrun",
    [
      "--sdk", "macosx", "clang++", "-isysroot", swiftSdk, "-target", target, "-std=c++17", "-O2",
      "-DMLC_VOICE_PITCH_SIGNALSMITH_ENABLED=1",
      "-I", wrapperDir,
      "-isystem", join(vendorRoot, "signalsmith-stretch/include"),
      "-isystem", join(vendorRoot, "signalsmith-linear/include"),
      "-isystem", join(vendorRoot, "signalsmith-stretch"),
      "-isystem", join(vendorRoot, "signalsmith-linear"),
      "-c", bridgeSourcePath, "-o", object
    ],
    "flag-on bridge object build"
  );
  return object;
}

function buildOn() {
  if (!builds.has("on")) {
    expect(existsSync(enginePath), "BroadcastVoicePitchEngine.swift must exist").toBe(true);
    const bridgeObject = buildBridgeObject();
    const main = join(fixture(), "on", "main.swift");
    mkdirp(join(fixture(), "on"));
    const engine = readFileSync(enginePath, "utf8").replace(/^import Foundation\s*$/m, "");
    writeFileSync(
      main,
      ["import Foundation\nimport AudioToolbox\nimport CryptoKit", extensionDeclarations(), engine, swiftHarness(BASE_MIC_EFFECTS_KEYS)].join("\n\n"),
      "utf8"
    );
    builds.set(
      "on",
      compileSwift("on", [main], ["-D", FLAG, "-import-objc-header", bridgeHeaderPath, bridgeObject, "-Xlinker", "-lc++"])
    );
  }
  return builds.get("on");
}

function buildHost() {
  if (!builds.has("host")) {
    expect(existsSync(hostFeaturePath), "LiveCasterVoicePitchFeature.swift must exist").toBe(true);
    mkdirp(join(fixture(), "host"));
    const main = join(fixture(), "host", "main.swift");
    writeFileSync(main, ["import Foundation", hostHarness].join("\n\n"), "utf8");
    builds.set("host", compileSwift("host", [hostFeaturePath, main], []));
  }
  return builds.get("host");
}

function mkdirp(path) {
  mkdirSync(path, { recursive: true });
}

function runCase(executable, id) {
  const result = spawnSync(executable, [id], { cwd: workspace, encoding: "utf8", timeout: 120_000 });
  expect(result.status, `${id} failed (status ${result.status}):\n${result.stderr}${result.stdout}`).toBe(0);
  expect(result.stdout).toContain(`PASS ${id}`);
  return result.stdout;
}

const swiftHarness = (baseKeys) =>
  swiftHarnessSource.replace("__BASE_MIC_EFFECTS_KEYS__", JSON.stringify(baseKeys));

describe.skipIf(!swiftSdk)("ios voice pitch extension", () => {
  // ---- configuration and telemetry ----
  it("missing or malformed voice pitch engine fails closed to legacy", () => {
    runCase(buildOff(), "T1");
    runCase(buildOn(), "T1");
  }, 600_000);

  it("initial resolution follows the build flag and the profile", () => {
    runCase(buildOff(), "T2");
    runCase(buildOn(), "T2");
  }, 600_000);

  it("flag-off stats report build-flag-disabled and never activate signalsmith", () => {
    runCase(buildOff(), "T3");
  }, 600_000);

  it("flag-on stats latch the active engine across live updates", () => {
    runCase(buildOn(), "T4");
  }, 600_000);

  it("demotion and failure counts surface and saturate", () => {
    runCase(buildOn(), "T5");
  }, 600_000);

  it("voice pitch telemetry adds exactly four keys to the mic effects dictionary", () => {
    runCase(buildOff(), "T6");
    runCase(buildOn(), "T6");
  }, 600_000);

  // ---- legacy invariance ----
  it("flag-on build with the legacy route matches the flag-off build bit for bit", () => {
    const off = runCase(buildOff(), "L1");
    const on = runCase(buildOn(), "L1");
    const digest = (output) => /^DIGEST ([0-9a-f]{64})$/m.exec(output)?.[1];
    expect(digest(off), `flag-off output:\n${off}`).toBeDefined();
    expect(digest(on), `flag-on output:\n${on}`).toBe(digest(off));
  }, 600_000);

  it("48 kHz legacy latency and warm-up stay at 1536 and 2496 frames", () => {
    runCase(buildOff(), "L2");
    runCase(buildOn(), "L2");
  }, 600_000);

  // ---- block path (ON, fake engine) ----
  it("block engine latency drives applied latency and warm-up", () => {
    runCase(buildOn(), "K1");
  }, 600_000);

  it("block engine warm-up zeros exactly the latency prefix across callbacks", () => {
    runCase(buildOn(), "K2");
  }, 600_000);

  it("block engine receives pre-pitch samples and reverb runs after it", () => {
    runCase(buildOn(), "K3");
  }, 600_000);

  it("zero pitch never calls the block engine and matches the legacy path bit for bit", () => {
    runCase(buildOn(), "K4");
  }, 600_000);

  it("a new processor resets the block engine and applies semitones before first use", () => {
    runCase(buildOn(), "K5");
  }, 600_000);

  it("block engine failure emits silence, counts once, and restarts warm-up", () => {
    runCase(buildOn(), "K6");
  }, 600_000);

  it("missing block engine emits silence for pitch-configured audio", () => {
    runCase(buildOn(), "K7");
  }, 600_000);

  it("format mismatch is treated as an engine failure", () => {
    runCase(buildOn(), "K8");
  }, 600_000);

  it("trailing incomplete frame is zeroed and not carried under the block engine", () => {
    runCase(buildOn(), "K9");
  }, 600_000);

  it("block path output stays finite and inside the soft limiter ceiling", () => {
    runCase(buildOn(), "K10");
  }, 600_000);

  it("block engine scratch is reused across steady-state callbacks", () => {
    runCase(buildOn(), "K11");
  }, 600_000);

  it("stereo frames share one warm-up boundary under the block engine", () => {
    runCase(buildOn(), "K12");
  }, 600_000);

  // ---- session (ON, fake engine) ----
  it("legacy session never creates an engine and adds no delay", () => {
    runCase(buildOn(), "S1");
  }, 600_000);

  it("first materialization failure demotes the session to legacy", () => {
    runCase(buildOn(), "S2");
  }, 600_000);

  it("materialization sizes the fixed budget from the engine latency", () => {
    runCase(buildOn(), "S3");
  }, 600_000);

  it("sample-rate change rematerializes and a later failure does not demote", () => {
    runCase(buildOn(), "S4");
  }, 600_000);

  it("microphone and app audio land on the same frame for every applied latency", () => {
    runCase(buildOn(), "S5");
  }, 600_000);

  it("budget stays fixed while pitch is bypassed or toggled", () => {
    runCase(buildOn(), "S6");
  }, 600_000);

  it("alignment reset clears delayed audio", () => {
    runCase(buildOn(), "S7");
  }, 600_000);

  it("unavailable engine adds no delay to either path", () => {
    runCase(buildOn(), "S8");
  }, 600_000);

  it("close is idempotent and keeps the latch", () => {
    runCase(buildOn(), "S9");
  }, 600_000);

  // ---- real engine (ON, real bridge) ----
  it("real engine latency sits inside the 35 to 50 ms window", () => {
    runCase(buildOn(), "R1");
  }, 600_000);

  it("real engine shifts a 220 Hz tone by an octave within 50 cents through the processor", () => {
    runCase(buildOn(), "R2");
  }, 600_000);

  it("real engine warm-up prefix is exactly silent", () => {
    runCase(buildOn(), "R3");
  }, 600_000);

  it("closed real engine fails closed and the processor emits silence", () => {
    runCase(buildOn(), "R4");
  }, 600_000);

  it("real engine session aligns bypassed microphone and app audio exactly on the budget", () => {
    runCase(buildOn(), "R5");
  }, 600_000);

  it("real engine session keeps pitched microphone onset on the budget within 5 ms", () => {
    runCase(buildOn(), "R6");
  }, 600_000);

  // ---- host ----
  it("only the exact YES info plist string enables the flag", () => {
    runCase(buildHost(), "H1");
  }, 600_000);

  it("constants expose exactly the signalsmith flag key", () => {
    runCase(buildHost(), "H2");
  }, 600_000);

  it("host telemetry normalization fails closed to unknown", () => {
    runCase(buildHost(), "H3");
  }, 600_000);
});

// ---------------------------------------------------------------------------------------------------------------------
// Swift harness for the OFF and ON executables. ON-only cases live inside `#if LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED`.
// ---------------------------------------------------------------------------------------------------------------------
const swiftHarnessSource = String.raw`
// ===== harness =====
func fail(_ message: String) -> Never {
    fputs("FAILED: \(message)\n", stderr)
    exit(1)
}

func require(_ condition: @autoclosure () -> Bool, _ message: String) {
    if !condition() { fail(message) }
}

#if LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED
let flagIsOn = true
#else
let flagIsOn = false
#endif

let baseMicEffectsKeys: [String] = __BASE_MIC_EFFECTS_KEYS__
let voicePitchEngineKeys = [
    "voicePitchEngineRequested", "voicePitchEngineActive", "voicePitchEngineFallbackReason", "voicePitchEngineFailureCount"
]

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

func sine(frequency: Double, frameCount: Int, rate: Double = 48_000, amplitude: Float = 0.05) -> [Float] {
    (0..<frameCount).map { frame in
        amplitude * Float(Darwin.sin(2 * Double.pi * frequency * Double(frame) / rate))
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

func zeros(_ count: Int) -> [Float] {
    [Float](repeating: 0, count: count)
}

func rms<S: Collection>(_ samples: S) -> Double where S.Element == Float {
    guard !samples.isEmpty else { return 0 }
    let energy = samples.reduce(0.0) { sum, sample in sum + Double(sample) * Double(sample) }
    return Darwin.sqrt(energy / Double(samples.count))
}

func firstNonzeroFrame(_ samples: [Float], channels: Int) -> Int? {
    for index in 0..<samples.count where samples[index] != 0 {
        return index / channels
    }
    return nil
}

func chunkRanges(total: Int, pattern: [Int]) -> [(offset: Int, count: Int)] {
    var ranges = [(offset: Int, count: Int)]()
    var offset = 0
    var index = 0
    while offset < total {
        let count = min(pattern[index % pattern.count], total - offset)
        ranges.append((offset: offset, count: count))
        offset += count
        index += 1
    }
    return ranges
}

func dictionary(_ stats: BroadcastAudioEncoderStats) -> [String: Any] {
    stats.asDictionary()["micEffects"] as! [String: Any]
}

// ----- T1 .. T6 -----
func caseT1() {
    let cases: [(String, Any?)] = [
        ("Signalsmith", "Signalsmith"), (" signalsmith", " signalsmith"), ("signalsmith ", "signalsmith "), ("empty", ""),
        ("stretch", "stretch"), ("int", 1), ("bool", true), ("null", NSNull()), ("dictionary", [String: Any]())
    ]
    for (label, value) in cases {
        let parsed = BroadcastMicEffectsConfiguration(payload: ["voicePitchEngine": value!])
        require(parsed.voicePitchEngine == "legacy", "engine value \(label) must fail closed to legacy")
        require(parsed.asDictionary()["voicePitchEngine"] as? String == "legacy", "dictionary for \(label) must report legacy")
        require(BroadcastMicEffectsConfiguration.normalizedVoicePitchEngine(value) == "legacy", "normalizer for \(label) must return legacy")
    }
    let missing = BroadcastMicEffectsConfiguration(payload: nil)
    require(missing.voicePitchEngine == "legacy", "missing payload must be legacy")
    let withoutKey = BroadcastMicEffectsConfiguration(payload: ["enabled": true])
    require(withoutKey.voicePitchEngine == "legacy", "missing key must be legacy")
    require(BroadcastMicEffectsConfiguration.normalizedVoicePitchEngine(nil) == "legacy", "nil must normalize to legacy")
    let exact = BroadcastMicEffectsConfiguration(payload: ["voicePitchEngine": "signalsmith"])
    require(exact.voicePitchEngine == "signalsmith", "the exact token must be accepted")
    require(exact.asDictionary()["voicePitchEngine"] as? String == "signalsmith", "dictionary must report the exact token")
    let explicitLegacy = BroadcastMicEffectsConfiguration(payload: ["voicePitchEngine": "legacy"])
    require(explicitLegacy.voicePitchEngine == "legacy", "explicit legacy must stay legacy")
}

func caseT2() {
    require(
        BroadcastMicEffectsConfiguration.voicePitchSignalsmithCompiled == flagIsOn,
        "voicePitchSignalsmithCompiled must mirror the compile condition"
    )
    for requested in ["legacy", "", "Signalsmith", "stretch", " signalsmith"] {
        for compiled in [false, true] {
            let result = BroadcastMicEffectsConfiguration.initialVoicePitchEngineResolution(requested: requested, signalsmithCompiled: compiled)
            require(result.active == "legacy" && result.fallbackReason == "", "requested \(requested) compiled \(compiled) must resolve to legacy without a reason")
        }
    }
    let off = BroadcastMicEffectsConfiguration.initialVoicePitchEngineResolution(requested: "signalsmith", signalsmithCompiled: false)
    require(off.active == "legacy" && off.fallbackReason == "build-flag-disabled", "signalsmith without the build flag must fall back with build-flag-disabled")
    let on = BroadcastMicEffectsConfiguration.initialVoicePitchEngineResolution(requested: "signalsmith", signalsmithCompiled: true)
    require(on.active == "signalsmith" && on.fallbackReason == "", "signalsmith with the build flag must stay signalsmith")
}

func caseT3() {
    require(!flagIsOn, "T3 runs on the flag-off build")
    var requested = BroadcastAudioEncoderStats()
    requested.configureMicEffects(configuration(["voicePitchEngine": "signalsmith"]))
    var payload = dictionary(requested)
    require(payload["voicePitchEngineRequested"] as? String == "signalsmith", "requested must be signalsmith")
    require(payload["voicePitchEngineActive"] as? String == "legacy", "active must stay legacy without the flag")
    require(payload["voicePitchEngineFallbackReason"] as? String == "build-flag-disabled", "reason must be build-flag-disabled")
    require(payload["voicePitchEngineFailureCount"] as? Int == 0, "failure count must start at zero")

    var legacy = BroadcastAudioEncoderStats()
    legacy.configureMicEffects(configuration(["voicePitchEngine": "legacy"]))
    payload = dictionary(legacy)
    require(payload["voicePitchEngineRequested"] as? String == "legacy", "legacy request must report legacy")
    require(payload["voicePitchEngineActive"] as? String == "legacy", "legacy active must report legacy")
    require(payload["voicePitchEngineFallbackReason"] as? String == "", "legacy reason must be empty")
    require(payload["voicePitchEngineFailureCount"] as? Int == 0, "legacy failure count must be zero")

    var live = BroadcastAudioEncoderStats()
    live.configureMicEffects(configuration(["voicePitchEngine": "legacy"]))
    live.updateMicEffectsConfiguration(configuration(["voicePitchEngine": "signalsmith"]))
    payload = dictionary(live)
    require(payload["voicePitchEngineRequested"] as? String == "signalsmith", "a live update changes the request")
    require(payload["voicePitchEngineActive"] as? String == "legacy", "a live update never activates signalsmith")
    require(payload["voicePitchEngineFallbackReason"] as? String == "", "a live update never sets a fallback reason")
}

func caseT4() {
    var signalsmithFirst = BroadcastAudioEncoderStats()
    signalsmithFirst.configureMicEffects(configuration(["voicePitchEngine": "signalsmith"]))
    var payload = dictionary(signalsmithFirst)
    require(payload["voicePitchEngineRequested"] as? String == "signalsmith", "initial request")
    require(payload["voicePitchEngineActive"] as? String == "signalsmith", "initial active")
    require(payload["voicePitchEngineFallbackReason"] as? String == "", "initial reason")
    signalsmithFirst.updateMicEffectsConfiguration(configuration(["voicePitchEngine": "legacy"]))
    payload = dictionary(signalsmithFirst)
    require(payload["voicePitchEngineRequested"] as? String == "legacy", "the update changes only the request")
    require(payload["voicePitchEngineActive"] as? String == "signalsmith", "active is latched at session start")
    require(payload["voicePitchEngineFallbackReason"] as? String == "", "reason is latched")
    require(payload["voicePitchEngineFailureCount"] as? Int == 0, "failure count is untouched by updates")

    var legacyFirst = BroadcastAudioEncoderStats()
    legacyFirst.configureMicEffects(configuration(["voicePitchEngine": "legacy"]))
    legacyFirst.updateMicEffectsConfiguration(configuration(["voicePitchEngine": "signalsmith"]))
    payload = dictionary(legacyFirst)
    require(payload["voicePitchEngineRequested"] as? String == "signalsmith", "reverse order: request follows the update")
    require(payload["voicePitchEngineActive"] as? String == "legacy", "reverse order: active stays legacy")
    require(payload["voicePitchEngineFallbackReason"] as? String == "", "reverse order: reason stays empty")
}

func caseT5() {
    var stats = BroadcastAudioEncoderStats()
    stats.configureMicEffects(configuration(["voicePitchEngine": "signalsmith"]))
    stats.recordVoicePitchEngineResolution(active: "legacy", fallbackReason: "engine-create-failed")
    var payload = dictionary(stats)
    require(payload["voicePitchEngineActive"] as? String == "legacy", "demotion must surface as active legacy")
    require(payload["voicePitchEngineFallbackReason"] as? String == "engine-create-failed", "demotion reason must surface")
    require(payload["voicePitchEngineRequested"] as? String == "signalsmith", "demotion keeps the request")

    stats.recordVoicePitchEngineFailures(3)
    stats.recordVoicePitchEngineFailures(-1)
    stats.recordVoicePitchEngineFailures(0)
    payload = dictionary(stats)
    require(payload["voicePitchEngineFailureCount"] as? Int == 3, "non-positive counts are ignored")

    stats.updateMicEffectsConfiguration(configuration(["voicePitchEngine": "legacy"]))
    payload = dictionary(stats)
    require(payload["voicePitchEngineFailureCount"] as? Int == 3, "live updates keep the failure count")
    require(payload["voicePitchEngineFallbackReason"] as? String == "engine-create-failed", "live updates keep the reason")

    stats.recordVoicePitchEngineFailures(2_147_483_647)
    payload = dictionary(stats)
    require(payload["voicePitchEngineFailureCount"] as? Int == 2_147_483_647, "the count saturates at Int32.max")
    stats.recordVoicePitchEngineFailures(5)
    stats.recordVoicePitchEngineFailures(Int.max)
    payload = dictionary(stats)
    require(payload["voicePitchEngineFailureCount"] as? Int == 2_147_483_647, "the count stays saturated")
}

func caseT6() {
    var stats = BroadcastAudioEncoderStats()
    stats.configureMicEffects(configuration(["voicePitchEngine": "signalsmith"]))
    let keys = Set(dictionary(stats).keys)
    let expected = Set(baseMicEffectsKeys).union(voicePitchEngineKeys)
    require(keys == expected, "micEffects keys differ. unexpected: \(keys.subtracting(expected).sorted()) missing: \(expected.subtracting(keys).sorted())")
    require(keys.count == baseMicEffectsKeys.count + 4, "exactly four keys must be added")
    let fresh = Set(dictionary(BroadcastAudioEncoderStats()).keys)
    require(fresh == expected, "a stats value that was never configured must emit the same key set")
}

// ----- L1 / L2 -----
struct LegacyMatrixInput {
    static func signal(frames: Int, rate: Double, channels: Int, seed: UInt32) -> [Float] {
        var state = seed
        var output = [Float]()
        output.reserveCapacity(frames * channels)
        for frame in 0..<frames {
            state = state &* 1_664_525 &+ 1_013_904_223
            let noise = Float((state >> 8) & 0xFFFF) / 32_768 - 1
            var value = Float(0.3 * Darwin.sin(2 * Double.pi * 311 * Double(frame) / rate))
                + Float(0.05 * Darwin.sin(2 * Double.pi * 2_300 * Double(frame) / rate))
                + 0.02 * noise
            if frame % 997 == 13 {
                value = Float.nan
            } else if frame % 1_511 == 29 {
                value = Float.infinity
            } else if frame % 1_789 == 31 {
                value = -Float.infinity
            }
            for channel in 0..<channels {
                output.append(channel == 0 ? value : value * 0.8)
            }
        }
        return output
    }
}

func caseL1() {
    var hasher = SHA256()
    func feed(_ text: String) {
        hasher.update(data: Data(text.utf8))
    }
    func feed(floats: [Float]) {
        let bits = floats.map { $0.bitPattern }
        bits.withUnsafeBytes { hasher.update(bufferPointer: $0) }
    }
    let pattern = [1, 3, 7, 511, 2, 1_003, 5, 2_047, 9]
    var cell = 0
    for rate in [48_000.0, 44_100.0] {
        for channels in [2, 1] {
            for semitones in [Float(5), Float(-4), Float(0)] {
                for reverb in [Float(0), Float(0.3)] {
                    cell += 1
                    let config = configuration([
                        "voicePitchSemitones": semitones,
                        "reverbMix": reverb,
                        "compression": 0.5,
                        "inputGainDb": 1.0,
                        "eqLowDb": 2,
                        "eqHighDb": -1.5
                    ])
                    let input = LegacyMatrixInput.signal(frames: 14_000, rate: rate, channels: channels, seed: UInt32(cell) &* 7_919)
                    let processor = BroadcastMicrophoneProcessor(configuration: config)
                    var stats = BroadcastAudioEncoderStats()
                    stats.configureMicEffects(config)
                    feed("cell \(cell) rate \(rate) channels \(channels) semitones \(semitones) reverb \(reverb)")
                    for range in chunkRanges(total: input.count / channels, pattern: pattern) {
                        let slice = Array(input[(range.offset * channels)..<((range.offset + range.count) * channels)])
                        let result = processor.process(slice, channelCount: channels, sampleRate: rate)
                        feed(floats: result.samples)
                        feed("applied \(result.applied) gated \(result.gatedSamples) limited \(result.limitedSamples) compressed \(result.compressedSamples)")
                        feed("gain \(result.maximumCompressorGainReductionDb.bitPattern) latency \(result.algorithmicLatencyFrames) warmup \(result.alignmentWarmupFrames)")
                        feed("discard \(result.alignmentWarmupDiscardFrames) ready \(result.alignmentReady)")
                        stats.recordMicrophoneProcessing(result, sampleRate: rate)
                        stats.recordPitchTimestampAdjustment(latencyFrames: result.algorithmicLatencyFrames, alignmentReady: result.alignmentReady)
                    }
                    let payload = dictionary(stats)
                    for key in baseMicEffectsKeys.sorted() where key != "monitor" {
                        feed("\(key)=\(String(describing: payload[key]))")
                    }
                }
            }
        }
    }
    let digest = hasher.finalize().map { String(format: "%02x", $0) }.joined()
    print("DIGEST \(digest)")
}

func caseL2() {
    for channels in [1, 2] {
        let applied = configuration(["voicePitchSemitones": 5])
        let processor = BroadcastMicrophoneProcessor(configuration: applied)
        let input = channels == 1 ? [Float](repeating: 0.1, count: 1_024) : [Float](repeating: 0.1, count: 2_048)
        let evidence = processor.process(input, channelCount: channels, sampleRate: 48_000)
        require(evidence.algorithmicLatencyFrames == 1_536, "legacy latency must stay 1536 frames (channels \(channels))")
        require(evidence.alignmentWarmupFrames == 2_496, "legacy warm-up must stay 2496 frames (channels \(channels))")
        var stats = BroadcastAudioEncoderStats()
        stats.configureMicEffects(applied)
        stats.recordMicrophoneProcessing(evidence, sampleRate: 48_000)
        let payload = dictionary(stats)
        require(payload["algorithmicLatencyFrames"] as? Int == 1_536, "telemetry latency frames")
        require(payload["algorithmicLatencyMs"] as? Int == 32, "telemetry latency must be 32 ms")
        require(payload["alignmentWarmupFrames"] as? Int == 2_496, "telemetry warm-up frames")
    }
}

#if LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED
// ----- fake block engine -----
final class FakeBlockVoicePitchEngine: BroadcastBlockVoicePitchEngine {
    let sampleRate: Int
    let channelCount: Int
    let latencyFrames: Int
    private let actualDelayFrames: Int
    private var ring: [Float]
    private var ringPosition = 0
    var events: [String] = []
    var semitonesReceived: [Float] = []
    var processCallCount = 0
    var inputs: [[Float]] = []
    var pointers: [Int] = []
    var failOnProcessCalls: Set<Int> = []
    var outputOverride: ((Int, UnsafeMutablePointer<Float>, Int) -> Void)?
    var closeCount = 0
    private var closed = false

    init(sampleRate: Int = 48_000, channelCount: Int = 2, latencyFrames: Int, actualDelayFrames: Int? = nil) {
        self.sampleRate = sampleRate
        self.channelCount = channelCount
        self.latencyFrames = latencyFrames
        self.actualDelayFrames = actualDelayFrames ?? latencyFrames
        ring = [Float](repeating: 0, count: max(1, actualDelayFrames ?? latencyFrames) * channelCount)
    }

    func setSemitones(_ semitones: Float) {
        events.append("set")
        semitonesReceived.append(semitones)
    }

    func reset() {
        events.append("reset")
        ring = [Float](repeating: 0, count: ring.count)
        ringPosition = 0
    }

    func processInterleaved(_ samples: UnsafeMutablePointer<Float>, frameCount: Int) -> Bool {
        processCallCount += 1
        events.append("process:\(frameCount)")
        pointers.append(Int(bitPattern: samples))
        let sampleCount = frameCount * channelCount
        inputs.append(Array(UnsafeBufferPointer(start: samples, count: sampleCount)))
        if closed || failOnProcessCalls.contains(processCallCount) { return false }
        if actualDelayFrames > 0 {
            let capacity = ring.count
            for index in 0..<sampleCount {
                let delayed = ring[ringPosition]
                ring[ringPosition] = samples[index]
                samples[index] = delayed
                ringPosition += 1
                if ringPosition == capacity { ringPosition = 0 }
            }
        }
        outputOverride?(processCallCount, samples, sampleCount)
        return true
    }

    func close() {
        closeCount += 1
        closed = true
        events.append("close")
    }
}

func runBlock(
    _ processor: BroadcastMicrophoneProcessor,
    _ input: [Float],
    channels: Int = 2,
    rate: Double = 48_000,
    engine: BroadcastBlockVoicePitchEngine?,
    pattern: [Int]
) -> (samples: [Float], results: [BroadcastMicrophoneProcessingResult]) {
    var samples = [Float]()
    var results = [BroadcastMicrophoneProcessingResult]()
    for range in chunkRanges(total: input.count / channels, pattern: pattern) {
        let slice = Array(input[(range.offset * channels)..<((range.offset + range.count) * channels)])
        let result = processor.processWithBlockEngine(slice, channelCount: channels, sampleRate: rate, engine: engine)
        require(result.samples.count == slice.count, "block path must preserve the sample count")
        samples.append(contentsOf: result.samples)
        results.append(result)
    }
    return (samples, results)
}

func caseK1() {
    let engine = FakeBlockVoicePitchEngine(latencyFrames: 2_112)
    let processor = BroadcastMicrophoneProcessor(configuration: configuration(["voicePitchSemitones": 5]))
    let input = stereo(sine(frequency: 313, frameCount: 1_024, amplitude: 0.2))
    let result = processor.processWithBlockEngine(input, channelCount: 2, sampleRate: 48_000, engine: engine)
    require(result.algorithmicLatencyFrames == 2_112, "applied latency must follow the engine")
    require(result.alignmentWarmupFrames == 2_112, "warm-up must follow the engine")

    let idleEngine = FakeBlockVoicePitchEngine(latencyFrames: 2_112)
    let idle = BroadcastMicrophoneProcessor(configuration: configuration(["voicePitchSemitones": 0]))
    let idleResult = idle.processWithBlockEngine(input, channelCount: 2, sampleRate: 48_000, engine: idleEngine)
    require(idleResult.algorithmicLatencyFrames == 0, "pitch 0 must apply no latency")
    require(idleResult.alignmentWarmupFrames == 0, "pitch 0 must have no warm-up")
}

func caseK2() {
    let latency = 2_112
    let engine = FakeBlockVoicePitchEngine(latencyFrames: latency, actualDelayFrames: 0)
    let processor = BroadcastMicrophoneProcessor(configuration: configuration(["voicePitchSemitones": 5]))
    let input = stereo(sine(frequency: 313, frameCount: 3 * 1_024, amplitude: 0.2))
    let run = runBlock(processor, input, engine: engine, pattern: [1_024])
    require(run.results.count == 3, "three callbacks")
    require(run.results.map { $0.alignmentWarmupDiscardFrames } == [1_024, 1_024, 64], "discard counts must be 1024, 1024, 64")
    require(run.results.map { $0.alignmentReady } == [false, false, true], "alignmentReady must flip in the crossing callback")
    require(run.samples[0..<(latency * 2)].allSatisfy { $0 == 0 }, "the first 2112 frames must be exactly zero")
    require(run.samples[(latency * 2)...].contains { $0 != 0 }, "audio must follow the warm-up prefix")
    require(run.samples[(latency * 2)..<(latency * 2 + 2)].allSatisfy { $0 != 0 }, "the first frame after warm-up must carry audio")
}

func caseK3() {
    let gainDb: Float = 6
    let gain = Float(Darwin.pow(10, Double(gainDb) / 20))
    let tone = stereo(sine(frequency: 440, frameCount: 4_800, amplitude: 0.1))
    let input = tone + zeros(2 * 4_800)
    let engine = FakeBlockVoicePitchEngine(latencyFrames: 480, actualDelayFrames: 0)
    let processor = BroadcastMicrophoneProcessor(configuration: configuration([
        "inputGainDb": gainDb, "voicePitchSemitones": 5, "reverbMix": 0.3
    ]))
    let result = processor.processWithBlockEngine(input, channelCount: 2, sampleRate: 48_000, engine: engine)
    require(engine.inputs.count == 1, "one engine call per callback")
    let seen = engine.inputs[0]
    require(seen.count == input.count, "the engine receives every frame of the callback")
    // The noise gate opens over roughly the first 5 ms, exactly as in the legacy path; compare once it is fully open.
    for index in 2_000..<tone.count {
        require(abs(seen[index] - tone[index] * gain) < 0.000_1, "engine input must already carry the input gain (sample \(index))")
    }
    require(seen[tone.count...].allSatisfy { $0 == 0 }, "engine input must not contain a reverb tail")
    let tail = Array(result.samples[(tone.count + 2_000)..<(tone.count + 2 * 4_000)])
    require(rms(tail) > 0.000_1, "the reverb tail must be added after the engine")

    // The equalizer also runs before the engine.
    let eqEngine = FakeBlockVoicePitchEngine(sampleRate: 48_000, channelCount: 1, latencyFrames: 480, actualDelayFrames: 0)
    let eqProcessor = BroadcastMicrophoneProcessor(configuration: configuration(["eqHighDb": 6, "voicePitchSemitones": 5]))
    let highTone = sine(frequency: 10_000, frameCount: 48_000)
    _ = eqProcessor.processWithBlockEngine(highTone, channelCount: 1, sampleRate: 48_000, engine: eqEngine)
    require(rms(eqEngine.inputs[0].suffix(12_000)) > rms(highTone.suffix(12_000)) * 1.6, "the high shelf must be applied before the engine")
}

func caseK4() {
    let pattern = [1, 513, 1_024, 7, 2_047]
    let input = stereo(sine(frequency: 313, frameCount: 7_000, amplitude: 0.3))
    let configs: [(String, BroadcastMicEffectsConfiguration)] = [
        ("pitch 0", configuration(["voicePitchSemitones": 0, "eqLowDb": 2, "reverbMix": 0.3, "compression": 0.5])),
        ("disabled", configuration(["enabled": false, "voicePitchSemitones": 5, "reverbMix": 0.3]))
    ]
    for (label, config) in configs {
        let engine = FakeBlockVoicePitchEngine(latencyFrames: 2_112)
        let legacy = BroadcastMicrophoneProcessor(configuration: config)
        let block = BroadcastMicrophoneProcessor(configuration: config)
        for range in chunkRanges(total: input.count / 2, pattern: pattern) {
            let slice = Array(input[(range.offset * 2)..<((range.offset + range.count) * 2)])
            let expected = legacy.process(slice, channelCount: 2, sampleRate: 48_000)
            let actual = block.processWithBlockEngine(slice, channelCount: 2, sampleRate: 48_000, engine: engine)
            require(actual == expected, "\(label): the block path must equal the legacy path")
            require(actual.samples.map { $0.bitPattern } == expected.samples.map { $0.bitPattern }, "\(label): bit-identical samples")
        }
        require(engine.events.isEmpty, "\(label): the engine must never be called (events \(engine.events))")
    }
}

func caseK5() {
    let input = stereo(sine(frequency: 313, frameCount: 1_024, amplitude: 0.2))
    for (payload, expected) in [(Float(5), Float(5)), (Float(-4), Float(-4)), (Float(99), Float(12))] {
        let engine = FakeBlockVoicePitchEngine(latencyFrames: 480, actualDelayFrames: 0)
        let processor = BroadcastMicrophoneProcessor(configuration: configuration(["voicePitchSemitones": payload]))
        _ = processor.processWithBlockEngine(input, channelCount: 2, sampleRate: 48_000, engine: engine)
        require(engine.events == ["reset", "set", "process:1024"], "payload \(payload): reset, setSemitones, then process (got \(engine.events))")
        require(engine.semitonesReceived == [expected], "payload \(payload): the engine must receive \(expected) (got \(engine.semitonesReceived))")
        _ = processor.processWithBlockEngine(input, channelCount: 2, sampleRate: 48_000, engine: engine)
        require(engine.events == ["reset", "set", "process:1024", "process:1024"], "a second callback must not reset again (got \(engine.events))")
    }

    let engine = FakeBlockVoicePitchEngine(latencyFrames: 480, actualDelayFrames: 0)
    let processor = BroadcastMicrophoneProcessor(configuration: configuration(["voicePitchSemitones": 5]))
    let first = processor.processWithBlockEngine(input, channelCount: 2, sampleRate: 48_000, engine: engine)
    require(first.alignmentWarmupDiscardFrames == 480 && first.alignmentReady, "the first callback crosses the 480 frame warm-up")
    processor.reset()
    let beforeReset = engine.events.count
    let second = processor.processWithBlockEngine(input, channelCount: 2, sampleRate: 48_000, engine: engine)
    let tail = Array(engine.events[beforeReset...])
    require(tail == ["reset", "set", "process:1024"], "reset() must make the next callback reset and reconfigure the engine (got \(tail))")
    require(second.alignmentWarmupDiscardFrames == 480, "warm-up must restart after reset()")
}

func caseK6() {
    let latency = 1_500
    let engine = FakeBlockVoicePitchEngine(latencyFrames: latency, actualDelayFrames: 0)
    engine.failOnProcessCalls = [2]
    let processor = BroadcastMicrophoneProcessor(configuration: configuration(["voicePitchSemitones": 5]))
    let input = stereo(sine(frequency: 313, frameCount: 1_024, amplitude: 0.3))

    let first = processor.processWithBlockEngine(input, channelCount: 2, sampleRate: 48_000, engine: engine)
    require(first.blockPitchEngineFailures == 0, "a healthy callback reports no failure")
    require(first.alignmentWarmupDiscardFrames == 1_024 && !first.alignmentReady, "the first callback is inside the warm-up")

    let failed = processor.processWithBlockEngine(input, channelCount: 2, sampleRate: 48_000, engine: engine)
    require(failed.samples.count == input.count, "a failed callback keeps its length")
    require(failed.samples.allSatisfy { $0 == 0 }, "a failed callback must emit exact silence")
    require(failed.blockPitchEngineFailures == 1, "a failed callback counts exactly one failure")

    let before = engine.events.count
    let recovered = processor.processWithBlockEngine(input, channelCount: 2, sampleRate: 48_000, engine: engine)
    let tail = Array(engine.events[before...])
    require(tail.first == "reset", "the callback after a failure must reset the engine first (got \(tail))")
    require(tail.last == "process:1024", "the callback after a failure must process (got \(tail))")
    require(recovered.blockPitchEngineFailures == 0, "recovery reports no new failure")
    require(recovered.alignmentWarmupDiscardFrames == 1_024 && !recovered.alignmentReady, "warm-up must restart after a failure")
    require(recovered.samples.allSatisfy { $0 == 0 }, "the restarted warm-up must be silent")
}

func caseK7() {
    let input = stereo(sine(frequency: 313, frameCount: 1_024, amplitude: 0.3))
    let pitched = BroadcastMicrophoneProcessor(configuration: configuration(["voicePitchSemitones": 5]))
    let missing = pitched.processWithBlockEngine(input, channelCount: 2, sampleRate: 48_000, engine: nil)
    require(missing.samples.count == input.count, "length is preserved")
    require(missing.samples.allSatisfy { $0 == 0 }, "no engine with pitch configured must emit silence")
    require(missing.blockPitchEngineFailures == 0, "a missing engine is not an engine failure")
    require(missing.algorithmicLatencyFrames == 0 && missing.alignmentWarmupFrames == 0, "no latency and no warm-up are reported")
    require(missing.alignmentWarmupDiscardFrames == 1_024, "every frame is discarded for monitoring")
    require(!missing.alignmentReady, "alignment is never ready without an engine")

    let config = configuration(["voicePitchSemitones": 0, "eqLowDb": 2])
    let expected = BroadcastMicrophoneProcessor(configuration: config).process(input, channelCount: 2, sampleRate: 48_000)
    let bypass = BroadcastMicrophoneProcessor(configuration: config).processWithBlockEngine(input, channelCount: 2, sampleRate: 48_000, engine: nil)
    require(bypass == expected, "no engine with pitch 0 must equal the legacy path")
}

func caseK8() {
    let engine = FakeBlockVoicePitchEngine(sampleRate: 48_000, channelCount: 2, latencyFrames: 480, actualDelayFrames: 0)
    let mono = sine(frequency: 313, frameCount: 1_000, amplitude: 0.3)
    let processorA = BroadcastMicrophoneProcessor(configuration: configuration(["voicePitchSemitones": 5]))
    let monoResult = processorA.processWithBlockEngine(mono, channelCount: 1, sampleRate: 48_000, engine: engine)
    require(monoResult.samples.count == mono.count, "length is preserved")
    require(monoResult.samples.allSatisfy { $0 == 0 }, "a channel mismatch must emit silence")
    require(monoResult.blockPitchEngineFailures == 1, "a channel mismatch counts as one failure")

    let processorB = BroadcastMicrophoneProcessor(configuration: configuration(["voicePitchSemitones": 5]))
    let wrongRate = stereo(sine(frequency: 313, frameCount: 1_000, rate: 44_100, amplitude: 0.3))
    let rateResult = processorB.processWithBlockEngine(wrongRate, channelCount: 2, sampleRate: 44_100, engine: engine)
    require(rateResult.samples.allSatisfy { $0 == 0 }, "a sample-rate mismatch must emit silence")
    require(rateResult.blockPitchEngineFailures == 1, "a sample-rate mismatch counts as one failure")
    require(engine.processCallCount == 0, "the engine must never process mismatched audio")
}

func caseK9() {
    let engine = FakeBlockVoicePitchEngine(latencyFrames: 480, actualDelayFrames: 0)
    let processor = BroadcastMicrophoneProcessor(configuration: configuration(["voicePitchSemitones": 5]))
    var odd = stereo(sine(frequency: 313, frameCount: 500, amplitude: 0.4))
    odd.append(0.77)
    let first = processor.processWithBlockEngine(odd, channelCount: 2, sampleRate: 48_000, engine: engine)
    require(first.samples.count == odd.count, "length is preserved")
    require(first.samples.last == 0, "the incomplete trailing frame must be zeroed")
    require(engine.inputs[0].count == 1_000, "the engine receives complete frames only")

    let next: [Float] = [0.1, 0.2, 0.3, 0.4]
    _ = processor.processWithBlockEngine(next, channelCount: 2, sampleRate: 48_000, engine: engine)
    require(engine.inputs[1].count == 4, "the next callback starts at a fresh frame boundary")
    for (index, value) in next.enumerated() {
        require(abs(engine.inputs[1][index] - value) < 0.01, "the dangling sample must not be carried into the next callback (index \(index): \(engine.inputs[1][index]))")
    }
}

func caseK10() {
    let input = stereo(sine(frequency: 313, frameCount: 2_048, amplitude: 0.3))
    let ceiling = BroadcastAudioSoftLimiter.truePeakCeiling
    let engine = FakeBlockVoicePitchEngine(latencyFrames: 64, actualDelayFrames: 0)
    engine.outputOverride = { call, samples, count in
        for index in 0..<count {
            if call == 1 {
                samples[index] = 4.0
            } else {
                samples[index] = index % 3 == 0 ? Float.nan : -4.0
            }
        }
    }
    let processor = BroadcastMicrophoneProcessor(configuration: configuration(["voicePitchSemitones": 5]))
    for call in 1...3 {
        let result = processor.processWithBlockEngine(input, channelCount: 2, sampleRate: 48_000, engine: engine)
        require(result.samples.allSatisfy { $0.isFinite }, "call \(call): every output sample must be finite")
        require(result.samples.allSatisfy { abs($0) <= ceiling }, "call \(call): every output sample must stay inside the limiter ceiling")
    }

    let reverbEngine = FakeBlockVoicePitchEngine(latencyFrames: 64, actualDelayFrames: 0)
    reverbEngine.outputOverride = { _, samples, count in
        for index in 0..<count { samples[index] = 4.0 }
    }
    let reverbProcessor = BroadcastMicrophoneProcessor(configuration: configuration(["voicePitchSemitones": 5, "reverbMix": 0.3]))
    for call in 1...3 {
        let result = reverbProcessor.processWithBlockEngine(input, channelCount: 2, sampleRate: 48_000, engine: reverbEngine)
        require(result.samples.allSatisfy { $0.isFinite && abs($0) <= ceiling }, "reverb call \(call): output must be finite and limited")
    }
}

func caseK11() {
    let engine = FakeBlockVoicePitchEngine(latencyFrames: 480)
    let processor = BroadcastMicrophoneProcessor(configuration: configuration(["voicePitchSemitones": 5]))
    let input = stereo(sine(frequency: 313, frameCount: 1_024, amplitude: 0.2))
    for _ in 0..<5 {
        _ = processor.processWithBlockEngine(input, channelCount: 2, sampleRate: 48_000, engine: engine)
    }
    require(engine.pointers.count == 5, "five engine calls")
    require(Set(engine.pointers).count == 1, "the engine scratch must be reused across same-size callbacks (pointers \(engine.pointers))")
}

func caseK12() {
    let latency = 1_001
    let engine = FakeBlockVoicePitchEngine(latencyFrames: latency, actualDelayFrames: 0)
    let processor = BroadcastMicrophoneProcessor(configuration: configuration(["voicePitchSemitones": 5]))
    let input = stereo(sine(frequency: 313, frameCount: 3_000, amplitude: 0.3))
    let run = runBlock(processor, input, engine: engine, pattern: [700])
    for frame in 0..<(run.samples.count / 2) {
        require(run.samples[frame * 2] == run.samples[frame * 2 + 1], "left and right must match in frame \(frame)")
    }
    require(run.samples[0..<(latency * 2)].allSatisfy { $0 == 0 }, "every frame below the latency must be silent")
    require(run.samples[latency * 2] != 0 && run.samples[latency * 2 + 1] != 0, "the first frame at the latency must carry audio in both channels")
}

// ----- sessions -----
final class FactoryRecorder {
    var plans: [Int?]
    var calls: [(Int, Int, Int)] = []
    var engines: [FakeBlockVoicePitchEngine] = []

    init(plans: [Int?]) {
        self.plans = plans
    }

    func make(_ sampleRate: Int, _ channelCount: Int, _ maximumBlockFrames: Int) -> BroadcastBlockVoicePitchEngine? {
        let index = calls.count
        calls.append((sampleRate, channelCount, maximumBlockFrames))
        guard index < plans.count, let latency = plans[index] else { return nil }
        let engine = FakeBlockVoicePitchEngine(sampleRate: sampleRate, channelCount: channelCount, latencyFrames: latency)
        engines.append(engine)
        return engine
    }
}

func ramp(frames: Int, channels: Int = 2) -> [Float] {
    (0..<(frames * channels)).map { Float($0 % 997 + 1) / 1_000 }
}

func caseS1() {
    let recorder = FactoryRecorder(plans: [2_112])
    let session = BroadcastVoicePitchEngineSession(signalsmithLatched: false, factory: recorder.make)
    require(session.materialize(sampleRate: 48_000, channelCount: 2) == .notRequired, "a legacy session requires no engine")
    require(recorder.calls.isEmpty, "a legacy session must never call the factory")
    require(session.budgetFrames == 0, "a legacy session has no budget")
    require(!session.isSignalsmithActive, "a legacy session is not signalsmith")
    require(session.engine == nil, "a legacy session has no engine")
    let samples = ramp(frames: 500)
    require(session.alignAppAudio(samples, channelCount: 2) == samples, "app audio passes through")
    require(session.alignMicrophone(samples, appliedLatencyFrames: 0, channelCount: 2) == samples, "microphone passes through (applied 0)")
    require(session.alignMicrophone(samples, appliedLatencyFrames: 1_536, channelCount: 2) == samples, "microphone passes through (applied 1536)")
}

func caseS2() {
    let recorder = FactoryRecorder(plans: [nil])
    let session = BroadcastVoicePitchEngineSession(signalsmithLatched: true, factory: recorder.make)
    require(session.isSignalsmithActive, "a latched session starts active")
    require(session.materialize(sampleRate: 48_000, channelCount: 2) == .demotedToLegacy, "the first failure demotes the session")
    require(!session.isSignalsmithActive, "a demoted session is legacy")
    require(session.materialize(sampleRate: 48_000, channelCount: 2) == .notRequired, "a demoted session requires nothing")
    require(session.materialize(sampleRate: 44_100, channelCount: 2) == .notRequired, "a demoted session ignores later formats")
    require(recorder.calls.count == 1, "a demoted session must not call the factory again")
    require(session.budgetFrames == 0 && session.engine == nil, "a demoted session has no budget and no engine")
}

func caseS3() {
    let recorder = FactoryRecorder(plans: [2_112])
    let session = BroadcastVoicePitchEngineSession(signalsmithLatched: true, factory: recorder.make)
    require(session.materialize(sampleRate: 48_000, channelCount: 2) == .ready, "materialization succeeds")
    require(session.budgetFrames == 2_112, "the budget is the engine latency")
    require(session.isSignalsmithActive, "the session stays active")
    require(recorder.calls.count == 1 && recorder.calls[0] == (48_000, 2, 4_800), "factory arguments are (48000, 2, 4800)")
    require((session.engine as AnyObject?) === recorder.engines[0], "the session exposes the created engine")
    require(session.materialize(sampleRate: 48_000, channelCount: 2) == .ready, "the same format is reused")
    require(session.materialize(sampleRate: 48_000.4, channelCount: 2) == .ready, "the rate is rounded to an integer")
    require(recorder.calls.count == 1, "no second factory call for the same format")
    require(recorder.engines[0].closeCount == 0, "a reused engine is not closed")
}

func caseS4() {
    let recorder = FactoryRecorder(plans: [2_112, nil])
    let session = BroadcastVoicePitchEngineSession(signalsmithLatched: true, factory: recorder.make)
    require(session.materialize(sampleRate: 48_000, channelCount: 2) == .ready, "first materialization")
    require(session.materialize(sampleRate: 44_100, channelCount: 2) == .unavailable, "a later failure is unavailable, not a demotion")
    require(recorder.engines[0].closeCount == 1, "the old engine is closed exactly once")
    require(recorder.calls.count == 2 && recorder.calls[1] == (44_100, 2, 4_410), "factory arguments for 44.1 kHz are (44100, 2, 4410)")
    require(session.isSignalsmithActive, "a later failure must not demote the session")
    require(session.budgetFrames == 0, "without an engine the budget is zero")
    require(session.engine == nil, "without an engine there is no engine")
}

func caseS5() {
    let budget = 2_112
    for applied in [budget, 0] {
        let recorder = FactoryRecorder(plans: [budget])
        let session = BroadcastVoicePitchEngineSession(signalsmithLatched: true, factory: recorder.make)
        require(session.materialize(sampleRate: 48_000, channelCount: 2) == .ready, "materialization")
        require(session.budgetFrames == budget, "budget")
        let totalFrames = 6_000
        let input = ramp(frames: totalFrames)
        let microphoneInput = zeros(applied * 2) + input.prefix(input.count - applied * 2)
        var appOutput = [Float]()
        var microphoneOutput = [Float]()
        for range in chunkRanges(total: totalFrames, pattern: [1, 3, 7, 511, 2, 1_003, 5, 2_047, 9]) {
            let lower = range.offset * 2
            let upper = (range.offset + range.count) * 2
            appOutput.append(contentsOf: session.alignAppAudio(Array(input[lower..<upper]), channelCount: 2))
            microphoneOutput.append(contentsOf: session.alignMicrophone(Array(microphoneInput[lower..<upper]), appliedLatencyFrames: applied, channelCount: 2))
        }
        require(appOutput.count == input.count && microphoneOutput.count == input.count, "applied \(applied): lengths are preserved")
        require(appOutput == microphoneOutput, "applied \(applied): microphone and app audio must be sample-identical")
        for index in 0..<appOutput.count {
            let expected: Float = index < budget * 2 ? 0 : input[index - budget * 2]
            require(appOutput[index] == expected, "applied \(applied): output sample \(index) must be the input delayed by the budget")
        }
    }
}

func caseS6() {
    let budget = 2_112
    let recorder = FactoryRecorder(plans: [budget])
    let session = BroadcastVoicePitchEngineSession(signalsmithLatched: true, factory: recorder.make)
    require(session.materialize(sampleRate: 48_000, channelCount: 2) == .ready, "materialization")
    for applied in [budget, 0, budget] {
        session.resetAlignment()
        require(session.budgetFrames == budget, "the budget must not move (applied \(applied))")
        let frames = 2 * budget + 10
        var app = zeros(frames * 2)
        app[0] = 1
        app[1] = 1
        let appOutput = session.alignAppAudio(app, channelCount: 2)
        require(firstNonzeroFrame(appOutput, channels: 2) == budget, "applied \(applied): the app impulse must emerge exactly at the budget")
        var microphone = zeros(frames * 2)
        microphone[applied * 2] = 1
        microphone[applied * 2 + 1] = 1
        let microphoneOutput = session.alignMicrophone(microphone, appliedLatencyFrames: applied, channelCount: 2)
        require(firstNonzeroFrame(microphoneOutput, channels: 2) == budget, "applied \(applied): the microphone impulse must emerge exactly at the budget")
    }
}

func caseS7() {
    let budget = 2_112
    let recorder = FactoryRecorder(plans: [budget])
    let session = BroadcastVoicePitchEngineSession(signalsmithLatched: true, factory: recorder.make)
    require(session.materialize(sampleRate: 48_000, channelCount: 2) == .ready, "materialization")
    let tone = stereo(sine(frequency: 440, frameCount: budget / 2, amplitude: 0.5))
    _ = session.alignAppAudio(tone, channelCount: 2)
    _ = session.alignMicrophone(tone, appliedLatencyFrames: 0, channelCount: 2)
    session.resetAlignment()
    let silence = zeros(budget * 2 * 2)
    require(session.alignAppAudio(silence, channelCount: 2).allSatisfy { $0 == 0 }, "app audio must not leak across a reset")
    require(session.alignMicrophone(silence, appliedLatencyFrames: 0, channelCount: 2).allSatisfy { $0 == 0 }, "microphone audio must not leak across a reset")
    require(session.budgetFrames == budget, "a reset keeps the engine and the budget")
    require(recorder.engines[0].closeCount == 0, "a reset does not touch the engine")
}

func caseS8() {
    let recorder = FactoryRecorder(plans: [2_112, nil])
    let session = BroadcastVoicePitchEngineSession(signalsmithLatched: true, factory: recorder.make)
    _ = session.materialize(sampleRate: 48_000, channelCount: 2)
    require(session.materialize(sampleRate: 44_100, channelCount: 2) == .unavailable, "setup: unavailable")
    let samples = ramp(frames: 700)
    require(session.alignAppAudio(samples, channelCount: 2) == samples, "app audio passes through without an engine")
    require(session.alignMicrophone(samples, appliedLatencyFrames: 0, channelCount: 2) == samples, "microphone passes through without an engine")
    require(session.alignMicrophone(samples, appliedLatencyFrames: 2_112, channelCount: 2) == samples, "microphone passes through with a stale applied latency")
}

func caseS9() {
    let recorder = FactoryRecorder(plans: [2_112])
    let session = BroadcastVoicePitchEngineSession(signalsmithLatched: true, factory: recorder.make)
    require(session.materialize(sampleRate: 48_000, channelCount: 2) == .ready, "materialization")
    session.close()
    session.close()
    require(recorder.engines[0].closeCount == 1, "the engine is closed exactly once")
    require(session.engine == nil, "a closed session exposes no engine")
    require(session.budgetFrames == 0, "a closed session has no budget")
    require(session.isSignalsmithActive, "closing keeps the latch")
}

// ----- real engine -----
func estimateFrequency(_ x: [Float], sampleRate: Int) -> Double {
    let n = x.count
    let minLag = max(2, sampleRate / 2_000)
    let maxLag = min(n / 2, sampleRate / 40)
    var prefix = [Double](repeating: 0, count: n + 1)
    for index in 0..<n {
        prefix[index + 1] = prefix[index] + Double(x[index]) * Double(x[index])
    }
    var r = [Double](repeating: 0, count: maxLag + 2)
    x.withUnsafeBufferPointer { pointer in
        for lag in 1...(maxLag + 1) {
            var cross = 0.0
            let count = n - lag
            for index in 0..<count {
                cross += Double(pointer[index]) * Double(pointer[index + lag])
            }
            let head = prefix[count]
            let tail = prefix[n] - prefix[lag]
            let denominator = (head * tail).squareRoot()
            r[lag] = denominator > 0 ? cross / denominator : 0
        }
    }
    var firstNegative = -1
    for lag in minLag...maxLag where r[lag] < 0 {
        firstNegative = lag
        break
    }
    if firstNegative < 0 { fail("no periodicity found (autocorrelation never turns negative)") }
    var best = -2.0
    for lag in firstNegative...maxLag {
        best = max(best, r[lag])
    }
    for lag in (firstNegative + 1)..<maxLag {
        let value = r[lag]
        if value >= 0.9 * best && value >= r[lag - 1] && value >= r[lag + 1] {
            let a = r[lag - 1]
            let c = r[lag + 1]
            let curvature = a - 2 * value + c
            let delta = curvature != 0 ? 0.5 * (a - c) / curvature : 0
            return Double(sampleRate) / (Double(lag) + delta)
        }
    }
    fail("no autocorrelation peak found")
}

func realEngine(rate: Int = 48_000, channels: Int = 2) -> BroadcastSignalsmithVoicePitchEngine {
    guard let engine = BroadcastSignalsmithVoicePitchEngine.createOrNil(sampleRate: rate, channelCount: channels, maximumBlockFrames: max(1, rate / 10)) else {
        fail("createOrNil must succeed for \(rate) Hz / \(channels) ch")
    }
    return engine
}

func caseR1() {
    let at48 = realEngine()
    require(at48.sampleRate == 48_000 && at48.channelCount == 2, "the engine reports its format")
    require(at48.latencyFrames >= 1_680 && at48.latencyFrames <= 2_400, "48 kHz latency \(at48.latencyFrames) must sit in 35-50 ms")
    let at44 = realEngine(rate: 44_100)
    require(at44.latencyFrames >= 1_544 && at44.latencyFrames <= 2_205, "44.1 kHz latency \(at44.latencyFrames) must sit in 35-50 ms")
    require(BroadcastSignalsmithVoicePitchEngine.createOrNil(sampleRate: 192_000, channelCount: 2, maximumBlockFrames: 4_800) == nil, "192 kHz must be rejected")
    require(BroadcastSignalsmithVoicePitchEngine.createOrNil(sampleRate: 7_999, channelCount: 2, maximumBlockFrames: 4_800) == nil, "7999 Hz must be rejected")
}

func caseR2() {
    for (semitones, expectedHz) in [(Float(12), 440.0), (Float(-12), 110.0)] {
        let engine = realEngine()
        let processor = BroadcastMicrophoneProcessor(configuration: configuration([
            "voicePitchSemitones": semitones, "noiseGateDb": -70, "compression": 0, "presetId": "clean"
        ]))
        let latency = engine.latencyFrames
        let total = latency + 2 * 48_000
        let input = stereo(sine(frequency: 220, frameCount: total, amplitude: 0.1))
        let run = runBlock(processor, input, engine: engine, pattern: [1_024])
        let left = (0..<total).map { run.samples[$0 * 2] }
        let start = latency + 24_000
        let window = Array(left[start..<(start + 48_000)])
        require(rms(window) > 0.01, "the shifted tone must be audible (semitones \(semitones))")
        let measured = estimateFrequency(window, sampleRate: 48_000)
        let cents = 1_200 * Darwin.log2(measured / expectedHz)
        fputs("R2 semitones \(semitones): measured \(measured) Hz, error \(cents) cents\n", stderr)
        require(abs(cents) <= 50, "semitones \(semitones): measured \(measured) Hz is \(cents) cents from \(expectedHz) Hz (limit 50)")
    }
}

func caseR3() {
    let engine = realEngine()
    let latency = engine.latencyFrames
    let processor = BroadcastMicrophoneProcessor(configuration: configuration(["voicePitchSemitones": 4]))
    let total = latency + 4_000
    let input = stereo(sine(frequency: 330, frameCount: total, amplitude: 0.2))
    let run = runBlock(processor, input, engine: engine, pattern: [1_000])
    require(run.samples[0..<(latency * 2)].allSatisfy { $0 == 0 }, "the first \(latency) frames must be exactly silent")
    require(run.results.first?.alignmentWarmupFrames == latency, "the reported warm-up is the engine latency")

    var monitor = [Float]()
    for result in run.results {
        monitor.append(contentsOf: result.samples.dropFirst(result.alignmentWarmupDiscardFrames * 2))
    }
    require(monitor.count == (total - latency) * 2, "monitor samples must exclude exactly the warm-up prefix (got \(monitor.count))")
    require(monitor == Array(run.samples[(latency * 2)...]), "the monitor suffix must equal the output after the warm-up prefix")
    require(rms(monitor) > 0.01, "the monitor suffix must carry audio")
}

func caseR4() {
    let engine = realEngine()
    let latency = engine.latencyFrames
    engine.close()
    var probe: [Float] = [0.1, 0.2, 0.3, 0.4]
    let accepted = probe.withUnsafeMutableBufferPointer { engine.processInterleaved($0.baseAddress!, frameCount: 2) }
    require(!accepted, "a closed engine must refuse to process")
    engine.close()
    engine.reset()
    engine.setSemitones(3)
    require(engine.latencyFrames == latency, "the latency stays at its creation value")

    let processor = BroadcastMicrophoneProcessor(configuration: configuration(["voicePitchSemitones": 5]))
    let input = stereo(sine(frequency: 330, frameCount: 4_096, amplitude: 0.3))
    var failures = 0
    for range in chunkRanges(total: 4_096, pattern: [1_024]) {
        let slice = Array(input[(range.offset * 2)..<((range.offset + range.count) * 2)])
        let result = processor.processWithBlockEngine(slice, channelCount: 2, sampleRate: 48_000, engine: engine)
        require(result.samples.allSatisfy { $0 == 0 }, "a closed engine must produce silence, never the raw microphone")
        failures += result.blockPitchEngineFailures
    }
    require(failures >= 1, "a closed engine must be counted as a failure")
}

func caseR5() {
    let recorderFactory: BroadcastBlockVoicePitchEngineFactory = { rate, channels, maximum in
        BroadcastSignalsmithVoicePitchEngine.createOrNil(sampleRate: rate, channelCount: channels, maximumBlockFrames: maximum)
    }
    let session = BroadcastVoicePitchEngineSession(signalsmithLatched: true, factory: recorderFactory)
    require(session.materialize(sampleRate: 48_000, channelCount: 2) == .ready, "real materialization")
    let budget = session.budgetFrames
    require(budget > 0, "the real budget is positive")
    let impulseFrame = 100
    let totalFrames = impulseFrame + budget + 200
    var impulse = zeros(totalFrames * 2)
    impulse[impulseFrame * 2] = 0.5
    impulse[impulseFrame * 2 + 1] = 0.5

    let processor = BroadcastMicrophoneProcessor(configuration: configuration(["enabled": false]))
    let result = processor.processWithBlockEngine(impulse, channelCount: 2, sampleRate: 48_000, engine: session.engine)
    require(result.algorithmicLatencyFrames == 0, "a bypassed microphone applies no latency")
    let microphone = session.alignMicrophone(result.samples, appliedLatencyFrames: result.algorithmicLatencyFrames, channelCount: 2)
    let app = session.alignAppAudio(impulse, channelCount: 2)
    for (label, output) in [("microphone", microphone), ("app audio", app)] {
        require(firstNonzeroFrame(output, channels: 2) == impulseFrame + budget, "\(label): the impulse must land on frame \(impulseFrame + budget)")
        require(output.filter { $0 != 0 }.count == 2, "\(label): exactly one frame carries the impulse")
        require(output[(impulseFrame + budget) * 2] == 0.5, "\(label): the impulse keeps its amplitude")
    }
    session.close()
}

func caseR6() {
    let recorderFactory: BroadcastBlockVoicePitchEngineFactory = { rate, channels, maximum in
        BroadcastSignalsmithVoicePitchEngine.createOrNil(sampleRate: rate, channelCount: channels, maximumBlockFrames: maximum)
    }
    let session = BroadcastVoicePitchEngineSession(signalsmithLatched: true, factory: recorderFactory)
    require(session.materialize(sampleRate: 48_000, channelCount: 2) == .ready, "real materialization")
    let budget = session.budgetFrames
    let rate = 48_000
    let t0 = rate
    let burst = rate / 10
    let total = t0 + burst + rate
    var mono = [Float](repeating: 0, count: total)
    for frame in 0..<t0 {
        mono[frame] = Float(0.02 * Darwin.sin(2 * Double.pi * 440 * Double(frame) / Double(rate)))
    }
    for n in 0..<burst {
        let hann = 0.5 * (1 - Darwin.cos(2 * Double.pi * Double(n) / Double(burst - 1)))
        mono[t0 + n] = Float(0.5 * hann * Darwin.sin(2 * Double.pi * 440 * Double(n) / Double(rate)))
    }
    let input = stereo(mono)
    let processor = BroadcastMicrophoneProcessor(configuration: configuration(["voicePitchSemitones": 2]))
    var output = [Float]()
    for range in chunkRanges(total: total, pattern: [441]) {
        let slice = Array(input[(range.offset * 2)..<((range.offset + range.count) * 2)])
        let result = processor.processWithBlockEngine(slice, channelCount: 2, sampleRate: Double(rate), engine: session.engine)
        require(result.blockPitchEngineFailures == 0, "no engine failure during the burst test")
        output.append(contentsOf: session.alignMicrophone(result.samples, appliedLatencyFrames: result.algorithmicLatencyFrames, channelCount: 2))
    }
    var inputEnergy = 0.0, inputMoment = 0.0, outputEnergy = 0.0, outputMoment = 0.0
    for frame in 0..<total {
        let a = Double(input[frame * 2])
        let b = Double(output[frame * 2])
        inputEnergy += a * a
        inputMoment += Double(frame) * a * a
        outputEnergy += b * b
        outputMoment += Double(frame) * b * b
    }
    require(inputEnergy > 0 && outputEnergy > 0.1 * inputEnergy, "the pitched burst must be present in the output")
    let delay = outputMoment / outputEnergy - inputMoment / inputEnergy
    fputs("R6 onset delay \(delay) frames vs budget \(budget)\n", stderr)
    require(abs(delay - Double(budget)) <= 0.005 * Double(rate), "onset delay \(delay) differs from the budget \(budget) by more than 5 ms")
    session.close()
}
#endif

// ----- dispatch -----
var cases: [String: () -> Void] = [
    "T1": caseT1, "T2": caseT2, "T3": caseT3, "T6": caseT6, "L1": caseL1, "L2": caseL2
]
#if LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED
cases["T4"] = caseT4
cases["T5"] = caseT5
cases["K1"] = caseK1
cases["K2"] = caseK2
cases["K3"] = caseK3
cases["K4"] = caseK4
cases["K5"] = caseK5
cases["K6"] = caseK6
cases["K7"] = caseK7
cases["K8"] = caseK8
cases["K9"] = caseK9
cases["K10"] = caseK10
cases["K11"] = caseK11
cases["K12"] = caseK12
cases["S1"] = caseS1
cases["S2"] = caseS2
cases["S3"] = caseS3
cases["S4"] = caseS4
cases["S5"] = caseS5
cases["S6"] = caseS6
cases["S7"] = caseS7
cases["S8"] = caseS8
cases["S9"] = caseS9
cases["R1"] = caseR1
cases["R2"] = caseR2
cases["R3"] = caseR3
cases["R4"] = caseR4
cases["R5"] = caseR5
cases["R6"] = caseR6
#endif

guard CommandLine.arguments.count == 2, let selected = cases[CommandLine.arguments[1]] else {
    fputs("unknown or unavailable case: \(CommandLine.arguments.dropFirst())\n", stderr)
    exit(2)
}
selected()
print("PASS \(CommandLine.arguments[1])")
`;

// ---------------------------------------------------------------------------------------------------------------------
// Swift harness for the HOST executable (compiled together with LiveCasterVoicePitchFeature.swift).
// ---------------------------------------------------------------------------------------------------------------------
const hostHarness = String.raw`
func fail(_ message: String) -> Never {
    fputs("FAILED: \(message)\n", stderr)
    exit(1)
}

func require(_ condition: @autoclosure () -> Bool, _ message: String) {
    if !condition() { fail(message) }
}

func caseH1() {
    require(LiveCasterVoicePitchFeature.infoPlistKey == "LiveCasterVoicePitchSignalsmithEnabled", "Info.plist key")
    require(LiveCasterVoicePitchFeature.resolve(infoPlistValue: "YES"), "the exact string YES enables the flag")
    let rejected: [(String, Any?)] = [
        ("NO", "NO"), ("yes", "yes"), ("Yes", "Yes"), (" YES", " YES"), ("YES ", "YES "), ("1", "1"), ("true", "true"), ("empty", ""),
        ("nil", nil), ("bool", true), ("int", 1), ("null", NSNull())
    ]
    for (label, value) in rejected {
        require(!LiveCasterVoicePitchFeature.resolve(infoPlistValue: value), "\(label) must not enable the flag")
    }
}

func caseH2() {
    require(LiveCasterVoicePitchFeature.signalsmithEnabledConstantKey == "voicePitchSignalsmithEnabled", "constant key")
    for enabled in [true, false] {
        let constants = LiveCasterVoicePitchFeature.constants(enabled: enabled)
        require(Set(constants.keys) == ["voicePitchSignalsmithEnabled"], "exactly one constant (got \(constants.keys.sorted()))")
        require(constants["voicePitchSignalsmithEnabled"] as? Bool == enabled, "the constant must be the boolean \(enabled)")
    }
    let defaults = LiveCasterVoicePitchFeature.constants()
    require(Set(defaults.keys) == ["voicePitchSignalsmithEnabled"], "the default constants expose the same key")
    require(defaults["voicePitchSignalsmithEnabled"] as? Bool == LiveCasterVoicePitchFeature.isSignalsmithEnabled, "the default value follows the bundle value")
}

func caseH3() {
    require(LiveCasterVoicePitchFeature.telemetryEngine(nil) == "legacy", "nil engine")
    require(LiveCasterVoicePitchFeature.telemetryEngine("legacy") == "legacy", "legacy engine")
    require(LiveCasterVoicePitchFeature.telemetryEngine("signalsmith") == "signalsmith", "signalsmith engine")
    let unknownEngines: [(String, Any?)] = [
        ("Signalsmith", "Signalsmith"), (" signalsmith", " signalsmith"), ("empty", ""), ("int", 1), ("bool", true), ("null", NSNull())
    ]
    for (label, value) in unknownEngines {
        require(LiveCasterVoicePitchFeature.telemetryEngine(value) == "unknown", "engine \(label) must be unknown")
    }

    require(LiveCasterVoicePitchFeature.telemetryFallbackReason(nil) == "", "nil reason")
    require(LiveCasterVoicePitchFeature.telemetryFallbackReason("") == "", "empty reason")
    for reason in ["build-flag-disabled", "publisher-unsupported", "native-library-unavailable", "engine-create-failed"] {
        require(LiveCasterVoicePitchFeature.telemetryFallbackReason(reason) == reason, "reason \(reason) passes through")
    }
    require(LiveCasterVoicePitchFeature.telemetryFallbackReason("evil") == "unknown", "unlisted reason")
    require(LiveCasterVoicePitchFeature.telemetryFallbackReason(7) == "unknown", "numeric reason")

    let counts: [(String, Any?, Int)] = [
        ("3", 3, 3), ("-1", -1, 0), ("3.6", 3.6, 4), ("2.4", 2.4, 2), ("1e12", 1e12, 2_147_483_647), ("0", 0, 0),
        ("string", "3", 0), ("bool", true, 0), ("nan", Double.nan, 0), ("infinity", Double.infinity, 0), ("nil", nil, 0),
        ("max", Int.max, 2_147_483_647)
    ]
    for (label, value, expected) in counts {
        let actual = LiveCasterVoicePitchFeature.telemetryFailureCount(value)
        require(actual == expected, "count \(label): expected \(expected), got \(actual)")
    }
}

let hostCases: [String: () -> Void] = ["H1": caseH1, "H2": caseH2, "H3": caseH3]
guard CommandLine.arguments.count == 2, let selected = hostCases[CommandLine.arguments[1]] else {
    fputs("unknown case: \(CommandLine.arguments.dropFirst())\n", stderr)
    exit(2)
}
selected()
print("PASS \(CommandLine.arguments[1])")
`;
