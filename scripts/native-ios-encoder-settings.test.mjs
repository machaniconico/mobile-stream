import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const sdkPath = (sdk) => {
  if (process.platform !== "darwin") return "";
  const result = spawnSync("xcrun", ["--sdk", sdk, "--show-sdk-path"], { encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : "";
};
const iosSimulatorSdk = sdkPath("iphonesimulator");
const iosDeviceSdk = sdkPath("iphoneos");
const macosSdk = sdkPath("macosx");

const SETTINGS_PATH = "ios/MobileLiveCaster/LiveCasterEncoderSettings.swift";
const preflightSource = () => readFileSync("ios/MobileLiveCaster/LiveCasterEncoderPreflight.swift", "utf8");
const bridgeSource = () => readFileSync("ios/MobileLiveCaster/LiveCasterBridge.swift", "utf8");
const extensionSource = () => readFileSync("ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift", "utf8");
const projectSource = () => readFileSync("ios/MobileLiveCaster.xcodeproj/project.pbxproj", "utf8");

const WIRE_KEYS = ["keyframeIntervalSec", "videoProfile", "bitrateMode", "audioSampleRateHz", "audioChannels"];

const harnessSource = `
import CoreFoundation
import Foundation
import VideoToolbox

func parsed(_ dictionary: [String: Any]) -> LiveCasterEncoderSettings {
    guard let settings = LiveCasterEncoderSettings.parse(dictionary) else {
        preconditionFailure("expected settings for \\(dictionary)")
    }
    return settings
}

func rejects(_ key: String, _ values: [Any]) {
    for value in values {
        precondition(LiveCasterEncoderSettings.parse([key: value]) == nil, "\\(key)=\\(value) must be rejected")
    }
}

let advanced: [String: Any] = [
    "keyframeIntervalSec": 4,
    "videoProfile": "high",
    "bitrateMode": "vbr",
    "audioSampleRateHz": 48000,
    "audioChannels": 1
]

switch CommandLine.arguments[1] {
case "IS-01":
    for payload in [[:], ["width": 1280]] as [[String: Any]] {
        let settings = parsed(payload)
        precondition(settings == LiveCasterEncoderSettings.legacyDefault)
        precondition(settings.isLegacyDefault)
    }
    let legacy = LiveCasterEncoderSettings.legacyDefault
    precondition(legacy.keyframeIntervalSec == 2)
    precondition(legacy.videoProfile == .baseline)
    precondition(legacy.bitrateMode == .cbr)
    precondition(legacy.audioSampleRateHz == 44100)
    precondition(legacy.audioChannels == 2)

case "IS-02":
    for value in [1, 2, 3, 4] {
        precondition(parsed(["keyframeIntervalSec": value]).keyframeIntervalSec == value)
    }
    for value in ["baseline", "main", "high"] {
        precondition(parsed(["videoProfile": value]).videoProfile.rawValue == value)
    }
    for value in ["cbr", "vbr"] {
        precondition(parsed(["bitrateMode": value]).bitrateMode.rawValue == value)
    }
    for value in [44100, 48000] {
        precondition(parsed(["audioSampleRateHz": value]).audioSampleRateHz == value)
    }
    for value in [1, 2] {
        precondition(parsed(["audioChannels": value]).audioChannels == value)
    }
    precondition(!parsed(advanced).isLegacyDefault)

case "IS-03":
    rejects("keyframeIntervalSec", [0, 5, 2.5, "2", true, NSNull()])
    rejects("audioSampleRateHz", [22050, "48000", 44100.5])
    rejects("audioChannels", [0, 3, "2", false])

case "IS-04":
    rejects("videoProfile", ["High", "HIGH", " high", "", 5, NSNull()])
    rejects("bitrateMode", ["CBR", "abr", 1])

case "IS-05":
    var invalid = advanced
    invalid["audioChannels"] = 9
    precondition(LiveCasterEncoderSettings.parse(invalid) == nil)

case "IS-06":
    precondition(parsed(["keyframeIntervalSec": NSNumber(value: 2.0)]).keyframeIntervalSec == 2)
    rejects("keyframeIntervalSec", [kCFBooleanTrue!])
    rejects("audioChannels", [kCFBooleanTrue!])

case "IS-07":
    let settings = parsed(advanced)
    precondition(settings.payload.count == 5)
    precondition(LiveCasterEncoderSettings.parse(settings.payload) == settings)
    let legacy = LiveCasterEncoderSettings.legacyDefault
    precondition(legacy.payload.count == 5)
    precondition(LiveCasterEncoderSettings.parse(legacy.payload) == legacy)

case "IS-08":
    for (fps, interval, frames, duration) in [(30, 2, 60, 2.0), (60, 4, 240, 4.0), (24, 1, 24, 1.0), (50, 3, 150, 3.0)] {
        let settings = parsed(["keyframeIntervalSec": interval])
        precondition(settings.maxKeyFrameInterval(fps: fps) == frames)
        precondition(settings.maxKeyFrameIntervalDuration == duration)
    }

case "IS-09":
    let expected: [(String, String, CFString)] = [
        ("baseline", "baseline-auto", kVTProfileLevel_H264_Baseline_AutoLevel),
        ("main", "main-auto", kVTProfileLevel_H264_Main_AutoLevel),
        ("high", "high-auto", kVTProfileLevel_H264_High_AutoLevel)
    ]
    for (name, label, level) in expected {
        let settings = parsed(["videoProfile": name])
        precondition(settings.profileLevelLabel == label)
        precondition(CFEqual(settings.vtProfileLevel, level))
    }

case "IS-10":
    let names: [(UInt8, String)] = [(66, "baseline"), (77, "main"), (100, "high"), (88, "unknown"), (0, "unknown")]
    for (idc, name) in names {
        precondition(LiveCasterEncoderSettings.profileName(spsProfileIdc: idc) == name)
    }

case "IS-11":
    func config(_ rate: Double, _ channels: Int) -> Data? {
        LiveCasterAACFraming.audioSpecificConfig(sampleRate: rate, channelCount: channels)
    }
    precondition(config(44100, 2) == Data([0x12, 0x10]))
    precondition(config(48000, 2) == Data([0x11, 0x90]))
    precondition(config(44100, 1) == Data([0x12, 0x08]))
    precondition(config(48000, 1) == Data([0x11, 0x88]))
    precondition(config(12345, 2) == nil)

case "IS-12":
    precondition(LiveCasterAACFraming.flvAudioTagHeader(channelCount: 2) == 0xAF)
    precondition(LiveCasterAACFraming.flvAudioTagHeader(channelCount: 1) == 0xAE)

case "IS-13":
    let stereo: [Float] = [0.5, -0.5, 1, 1, -1, -1, 0.25, 0.75]
    let mono: [Float] = [0, 1, -1, 0.5]
    precondition(LiveCasterAACFraming.downmixStereoToMono(stereo) == mono)
    precondition(LiveCasterAACFraming.downmixStereoToMono(stereo + [0.9]) == mono)
    precondition(LiveCasterAACFraming.downmixStereoToMono([]).isEmpty)

default:
    preconditionFailure("unknown case")
}
`;

describe("iOS shared encoder settings harness", () => {
  let temporaryDirectory = "";
  let executable = "";
  let compile;

  beforeAll(() => {
    if (!macosSdk) return;
    temporaryDirectory = mkdtempSync(join(tmpdir(), "mobile-live-caster-encoder-settings-"));
    const harness = join(temporaryDirectory, "main.swift");
    executable = join(temporaryDirectory, "encoder-settings-test");
    writeFileSync(harness, harnessSource, "utf8");
    compile = spawnSync(
      "xcrun",
      ["--sdk", "macosx", "swiftc", "-sdk", macosSdk, resolve(SETTINGS_PATH), harness, "-o", executable],
      { encoding: "utf8" }
    );
  }, 180_000);

  afterAll(() => {
    if (temporaryDirectory) rmSync(temporaryDirectory, { recursive: true, force: true });
  });

  const run = (id) => {
    expect(compile.status, compile.stderr || compile.stdout).toBe(0);
    const execute = spawnSync(executable, [id], { encoding: "utf8" });
    expect(execute.status, execute.stderr || execute.stdout).toBe(0);
  };

  it.skipIf(!macosSdk)("IS-01 resolves legacy defaults for a payload without encoder keys", () => run("IS-01"));
  it.skipIf(!macosSdk)("IS-02 parses every supported value", () => run("IS-02"));
  it.skipIf(!macosSdk)("IS-03 rejects out-of-range and wrong-typed numeric values", () => run("IS-03"));
  it.skipIf(!macosSdk)("IS-04 rejects non-exact string values", () => run("IS-04"));
  it.skipIf(!macosSdk)("IS-05 rejects the whole dictionary when one key is invalid", () => run("IS-05"));
  it.skipIf(!macosSdk)("IS-06 accepts integral floating numbers and rejects booleans", () => run("IS-06"));
  it.skipIf(!macosSdk)("IS-07 round-trips through the dense payload", () => run("IS-07"));
  it.skipIf(!macosSdk)("IS-08 derives GOP values from the keyframe interval", () => run("IS-08"));
  it.skipIf(!macosSdk)("IS-09 maps profiles to labels and VideoToolbox levels", () => run("IS-09"));
  it.skipIf(!macosSdk)("IS-10 names SPS profiles", () => run("IS-10"));
  it.skipIf(!macosSdk)("IS-11 builds the AudioSpecificConfig for both rates and channel counts", () => run("IS-11"));
  it.skipIf(!macosSdk)("IS-12 keeps the FLV audio tag header contract", () => run("IS-12"));
  it.skipIf(!macosSdk)("IS-13 downmixes interleaved stereo floats", () => run("IS-13"));

  it.skipIf(!iosSimulatorSdk || !iosDeviceSdk)(
    "IS-14 type-checks the shared file for iOS 15.1 simulator and device",
    () => {
      const sources = [
        resolve("ios/MobileLiveCaster/LiveCasterFrameRatePolicy.swift"),
        resolve(SETTINGS_PATH),
        resolve("ios/MobileLiveCaster/LiveCasterEncoderPreflight.swift")
      ];
      const simulatorArchitecture = process.arch === "arm64" ? "arm64" : "x86_64";
      const targets = [
        { sdk: "iphonesimulator", path: iosSimulatorSdk, triple: `${simulatorArchitecture}-apple-ios15.1-simulator` },
        { sdk: "iphoneos", path: iosDeviceSdk, triple: "arm64-apple-ios15.1" }
      ];
      for (const target of targets) {
        const result = spawnSync(
          "xcrun",
          ["--sdk", target.sdk, "swiftc", "-typecheck", "-sdk", target.path, "-target", target.triple, ...sources],
          { encoding: "utf8" }
        );
        expect(result.status, `${target.sdk}: ${result.stderr || result.stdout}`).toBe(0);
      }
    },
    180_000
  );
});

/** Text between the first delimiter at or after `from` and its matching closer. */
function balanced(text, from, open, close) {
  const first = text.indexOf(open, from);
  expect(first).toBeGreaterThanOrEqual(0);
  let depth = 0;
  for (let index = first; index < text.length; index += 1) {
    if (text[index] === open) {
      depth += 1;
    } else if (text[index] === close) {
      depth -= 1;
      if (depth === 0) return text.slice(first, index + 1);
    }
  }
  throw new Error(`unterminated ${open} block`);
}

/** Body of the first Swift declaration matching `pattern`, parameter list skipped. */
function swiftBlock(text, pattern, from = 0) {
  const matcher = new RegExp(pattern.source, "g");
  matcher.lastIndex = from;
  const match = matcher.exec(text);
  expect(match, String(pattern)).not.toBeNull();
  let cursor = match.index + match[0].length;
  const paren = text.indexOf("(", match.index);
  const brace = text.indexOf("{", match.index);
  if (paren >= 0 && paren < brace) {
    cursor = paren + balanced(text, paren, "(", ")").length;
  }
  return balanced(text, cursor, "{", "}");
}

const occurrences = (text, needle) => text.split(needle).length - 1;

describe("iOS native encoder settings wiring", () => {
  it("IW-01 wires the shared settings file into both targets", () => {
    expect(projectSource().match(/LiveCasterEncoderSettings\.swift in Sources/g)).toHaveLength(4);
  });

  it("IW-02 binds the preflight cache to encoder settings", () => {
    const bridge = bridgeSource();
    const inspect = bridge.indexOf("func inspectEncoder(");
    const prepare = bridge.indexOf("func prepare(", inspect);
    const cancel = bridge.indexOf("func cancelPrepare(", prepare);
    expect(inspect).toBeGreaterThanOrEqual(0);
    expect(prepare).toBeGreaterThan(inspect);
    expect(cancel).toBeGreaterThan(prepare);
    const body = bridge.slice(prepare, cancel);
    const binding = body.indexOf("encoderSettings: configuration.encoderSettings");
    expect(binding).toBeGreaterThanOrEqual(0);
    expect(body.indexOf("self.cachedEncoderPreflightConfiguration == encoderConfiguration")).toBeGreaterThan(binding);
  });

  it("IW-03 applies profile and GOP in preflight and production sessions", () => {
    const production = swiftBlock(extensionSource(), /private func configureSession\(\) throws/);
    for (const block of [preflightSource(), production]) {
      expect(block).toContain("encoderSettings.vtProfileLevel");
      expect(block).toContain("encoderSettings.maxKeyFrameInterval(fps: configuration.fps)");
      expect(block).toContain("encoderSettings.maxKeyFrameIntervalDuration");
      expect(block).not.toContain("kVTProfileLevel_H264_Baseline_AutoLevel");
      expect(block).not.toContain("configuration.fps * 2");
    }
  });

  it("IW-04 keeps the rate control unchanged in Phase 2", () => {
    const preflight = preflightSource();
    for (const text of [preflight, extensionSource()]) {
      expect(text).not.toContain("kVTCompressionPropertyKey_DataRateLimits");
      expect(text).toContain("kVTCompressionPropertyKey_AverageBitRate");
      expect(text).toContain("kCFBooleanFalse");
    }
    expect(preflight).toContain('"videoBitrateMode": "average"');
  });

  it("IW-05 persists and restores the five keys", () => {
    const bridge = bridgeSource();
    expect(swiftBlock(bridge, /(?:var|func) persistedRecoveryMetadataPayload/)).toContain("encoderSettings.payload");
    expect(swiftBlock(bridge, /\binit\(persistedPayload/)).toContain("LiveCasterEncoderSettings.parse(");
  });

  it("IW-06 drives the mixer from the configured sample rate", () => {
    const extension = extensionSource();
    expect(swiftBlock(extension, /func configureMixerIfNeeded/)).toContain("encoderSettings.audioSampleRateHz");
    expect(swiftBlock(extension, /func encodeLocked/)).not.toContain(
      "configureMixerIfNeeded(sampleRate: inputFormat.mSampleRate)"
    );
    expect(extension).toContain("private let mixerChannelCount = 2");
  });

  it("IW-07 downmixes only at the encoder boundary", () => {
    const extension = extensionSource();
    expect(swiftBlock(extension, /func encodeMixedSamples/)).toContain("LiveCasterAACFraming.downmixStereoToMono(");
    expect(occurrences(extension, "LiveCasterAACFraming.downmixStereoToMono(")).toBe(1);
  });

  it("IW-08 fails closed on an output format mismatch", () => {
    const extension = extensionSource();
    expect(extension).toContain("outputFormatMismatch");
    expect(extension).toContain("invalidEncoderSettings");
  });

  it("IW-09 treats encoder settings as immutable during a live update", () => {
    expect(swiftBlock(extensionSource(), /func canRefreshSceneCompositor/)).toContain("encoderSettings ==");
    const live = swiftBlock(bridgeSource(), /(?:var|func) liveEncoderSettings/);
    for (const key of WIRE_KEYS) {
      expect(live).toMatch(new RegExp(`\\b${key}\\s*:`));
    }
  });

  it("IW-10 reports applied settings and observed audio format in the compatibility map", () => {
    const preflight = preflightSource();
    expect(preflight).toContain('"appliedEncoderSettings"');
    expect(preflight).toContain('"video-profile-mismatch"');
    expect(preflight).toContain('"audio-bitrate-range"');
    expect(preflight).toContain("kAudioConverterApplicableEncodeBitRates");
    expect(preflight).not.toContain('"audioSampleRate": 44_100');
    expect(preflight).not.toContain('"audioChannelCount": 2');
  });

  it("IW-11 reads extension encoder keys strictly", () => {
    const extension = extensionSource();
    const type = extension.search(/(?:struct|class) BroadcastUploadConfiguration\b/);
    expect(type).toBeGreaterThanOrEqual(0);
    const initializer = swiftBlock(extension, /\binit\(setupInfo/, type);
    expect(initializer).toContain("LiveCasterEncoderSettings.parse(");
    for (const call of initializer.matchAll(/clampedInt\(/g)) {
      const argumentList = balanced(initializer, call.index, "(", ")");
      for (const key of WIRE_KEYS) {
        expect(argumentList).not.toContain(key);
      }
    }
  });

  it("IW-12 delegates AAC framing to the shared helpers", () => {
    const extension = extensionSource();
    expect(swiftBlock(extension, /func makeAudioSpecificConfig/)).toContain("LiveCasterAACFraming.");
    expect(swiftBlock(extension, /(?:func|var) aacAudioHeader\b/)).toContain("LiveCasterAACFraming.");
  });
});
