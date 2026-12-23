import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const sdkPath = (sdk) => {
  if (process.platform !== "darwin") return "";
  const result = spawnSync("xcrun", ["--sdk", sdk, "--show-sdk-path"], { encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : "";
};
const iosSimulatorSdk = sdkPath("iphonesimulator");
const iosDeviceSdk = sdkPath("iphoneos");
const macosSdk = sdkPath("macosx");

describe("iOS encoder configuration preflight", () => {
  it.skipIf(!iosSimulatorSdk || !iosDeviceSdk)("type-checks iOS 15.1 simulator and device targets", () => {
    const workspace = resolve(import.meta.dirname, "..");
    const source = resolve(workspace, "ios/MobileLiveCaster/LiveCasterEncoderPreflight.swift");
    const frameRatePolicy = resolve(workspace, "ios/MobileLiveCaster/LiveCasterFrameRatePolicy.swift");
    const simulatorArchitecture = process.arch === "arm64" ? "arm64" : "x86_64";
    const targets = [
      { sdk: "iphonesimulator", path: iosSimulatorSdk, triple: `${simulatorArchitecture}-apple-ios15.1-simulator` },
      { sdk: "iphoneos", path: iosDeviceSdk, triple: "arm64-apple-ios15.1" },
    ];

    for (const target of targets) {
      const result = spawnSync(
        "xcrun",
        [
          "--sdk",
          target.sdk,
          "swiftc",
          "-typecheck",
          "-sdk",
          target.path,
          "-target",
          target.triple,
          frameRatePolicy,
          source,
        ],
        { encoding: "utf8" },
      );
      expect(result.status, `${target.sdk}: ${result.stderr || result.stdout}`).toBe(0);
    }
  });

  it("keeps native preparation, fail-closed cleanup, and Xcode wiring together", () => {
    const source = readFileSync("ios/MobileLiveCaster/LiveCasterEncoderPreflight.swift", "utf8");
    const bridge = readFileSync("ios/MobileLiveCaster/LiveCasterBridge.swift", "utf8");
    const project = readFileSync("ios/MobileLiveCaster.xcodeproj/project.pbxproj", "utf8");

    expect(source).toContain("kVTVideoEncoderSpecification_RequireHardwareAcceleratedVideoEncoder");
    expect(source).toContain("kVTCompressionPropertyKey_UsingHardwareAcceleratedVideoEncoder");
    expect(source).toContain("if #available(iOS 17.4");
    expect(source).toContain("let hardwareVideoEncoderRequired: Bool");
    expect(source).toContain("let hardwareVideoEncoderVerified: Bool");
    expect(source).toContain("VTCompressionSessionPrepareToEncodeFrames");
    expect(source).toContain("let checkedAt = now().rounded()");
    expect(source).toContain("VTCompressionSessionEncodeFrame(");
    expect(source).toContain("VTCompressionSessionCompleteFrames(");
    expect(source).toContain("output.count > 0");
    expect(source).toContain("inspectAudioWhileVideoEncoderIsActive()");
    expect(source).toContain("AudioConverterNew");
    expect(source).toContain("AudioConverterFillComplexBuffer(");
    expect(source).toContain("kAudioConverterEncodeBitRate");
    expect(source).toContain("kAudioConverterPropertyMaximumOutputPacketSize");
    expect(source).toContain("init(profileJSON: String) throws");
    expect(source).toContain("private static func requiredInteger(");
    expect(source).toContain("LiveCasterFrameRatePolicy.supports(fps)");
    expect(source).toContain("CFGetTypeID(number) != CFBooleanGetTypeID()");
    expect(source).toContain("doubleValue.rounded(.towardZero) == doubleValue");
    expect(source).not.toContain("fallback:");
    expect(source).not.toContain("let string = value as? String");
    expect(source).toContain("func asNativeCompatibilityMap(configuration:");
    expect(source).toContain('"schemaVersion": 1');
    expect(source).toContain('"evidenceKind": "compatibility-preflight"');
    expect(source).toContain('"failureKind": failureKind');
    expect(source).toContain('"activeEncoderInstancesVerified": activeEncoderInstancesVerified');
    expect(source).toContain('"videoEncodedOutputCount": videoEncodedOutputCount');
    expect(source).toContain('"audioEncodedOutputCount": audioEncodedOutputCount');
    expect(source).toContain('"videoBitrateKbps": configuration.videoBitrateKbps');
    expect(source).toContain('"audioBitrateKbps": configuration.audioBitrateKbps');
    expect(source).toContain('"hardwareVideoEncoderRequired": hardwareVideoEncoderRequired');
    expect(source).toContain('"hardwareVideoEncoderVerified": hardwareVideoEncoderVerified');
    expect(source).toContain('"videoProfileLevels": [configuration.encoderSettings.profileLevelLabel]');
    expect(source).toContain('"failedStage": failedStage');
    expect(source).toContain("kVTVideoEncoderNotAvailableNowErr");
    expect(source).toContain("kAudioConverterErr_HardwareInUse");
    expect(bridge).toContain("func inspectEncoder(");
    expect(bridge).toContain("LiveCasterEncoderPreflightConfiguration(profileJSON: profileJSON)");
    expect(bridge).toContain("let encoderConfiguration = try? LiveCasterEncoderPreflightConfiguration(profileJSON: profileJSON)");
    expect(bridge).toContain("fps = encoderConfiguration.fps");
    expect(bridge).toContain("result.asNativeCompatibilityMap(configuration: configuration)");
    expect(bridge).toContain('reject("encoder_inspection_failed"');
    const nativeBridge = readFileSync("ios/MobileLiveCaster/LiveCasterNativeBridge.m", "utf8");
    expect(nativeBridge).toContain("RCT_EXTERN_METHOD(inspectEncoder:");
    expect(nativeBridge).toContain("RCT_EXTERN_METHOD(cancelPrepare:");
    expect(nativeBridge).toContain("preparationId:(NSString *)preparationId");
    expect(bridge).toContain("self.preparedConfiguration = nil");
    expect(bridge).toContain('return "encoder_preflight_failed"');
    expect(project).toContain("LiveCasterEncoderPreflight.swift in Sources");

    const inspectMethodIndex = bridge.indexOf("func inspectEncoder(");
    const prepareMethodIndex = bridge.indexOf("func prepare(", inspectMethodIndex);
    const cancelMethodIndex = bridge.indexOf("func cancelPrepare(", prepareMethodIndex);
    const startMethodIndex = bridge.indexOf("func start(", cancelMethodIndex);
    const inspectBody = bridge.slice(inspectMethodIndex, prepareMethodIndex);
    const prepareBody = bridge.slice(prepareMethodIndex, cancelMethodIndex);
    const cancelBody = bridge.slice(cancelMethodIndex, startMethodIndex);
    const cacheGateIndex = prepareBody.indexOf(
      "self.cachedEncoderPreflightConfiguration == encoderConfiguration"
    );
    const assignmentIndex = prepareBody.indexOf("self.preparedConfiguration = configuration");

    expect(inspectMethodIndex).toBeGreaterThan(-1);
    expect(prepareMethodIndex).toBeGreaterThan(inspectMethodIndex);
    expect(cancelMethodIndex).toBeGreaterThan(prepareMethodIndex);
    expect(inspectBody).toContain("let result = LiveCasterEncoderPreflight.inspect(configuration)");
    expect(inspectBody).toContain("self.cachedEncoderPreflightConfiguration = configuration");
    expect(inspectBody).toContain("self.cachedEncoderPreflightResult = result");
    expect(inspectBody).toContain("self.cachedEncoderPreflightConfiguration = nil");
    expect(prepareBody).not.toContain("LiveCasterEncoderPreflight.inspect(");
    expect(prepareBody).toContain("encoderPreflight.checkedAt <= now + 60_000");
    expect(prepareBody).toContain("now - encoderPreflight.checkedAt <= encoderPreflightEvidenceLifetimeMillis");
    expect(prepareBody).toContain("self.beginPreparationCommit(normalizedPreparationID)");
    expect(prepareBody).toContain("self.isPreparationCancellationRequested(normalizedPreparationID)");
    expect(cacheGateIndex).toBeGreaterThan(-1);
    expect(assignmentIndex).toBeGreaterThan(cacheGateIndex);
    expect(cancelBody).toContain("self.broadcastHandoffID == nil");
    expect(cancelBody).toContain("self.currentPreparationID == normalizedPreparationID");
    expect(cancelBody).toContain("self.requestPreparationCancellation(normalizedPreparationID)");
    expect(cancelBody).toContain("self.preparedConfiguration = nil");
    expect(cancelBody).toContain('self.renderGraphJSON = "[]"');
    expect(cancelBody).toContain("self.status = .idle");
    expect(bridge).toContain("private let preparationCancellationLock = NSLock()");
    expect(bridge).toContain("private func beginPreparationCommit(_ preparationID: String) -> Bool");
  });

  it("keeps ReplayKit cadence and GOP configuration on the operator frame-rate contract", () => {
    const extension = readFileSync("ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift", "utf8");
    const project = readFileSync("ios/MobileLiveCaster.xcodeproj/project.pbxproj", "utf8");

    expect(extension).toContain("guard let resolvedFPS = Self.resolvedFrameRate(in: setupInfo) else");
    expect(extension).toContain("LiveCasterFrameRatePolicy.resolveStoredValue(");
    expect(extension).toContain("throw BroadcastUploadError.invalidFrameRate");
    expect(extension).toMatch(
      /kVTCompressionPropertyKey_ExpectedFrameRate,\s+NSNumber\(value: configuration\.fps\)/
    );
    expect(extension).toMatch(
      /kVTCompressionPropertyKey_MaxKeyFrameInterval,\s+NSNumber\(value: configuration\.encoderSettings\.maxKeyFrameInterval\(fps: configuration\.fps\)\)/
    );
    expect(extension).toMatch(
      /kVTCompressionPropertyKey_MaxKeyFrameIntervalDuration,\s+NSNumber\(value: configuration\.encoderSettings\.maxKeyFrameIntervalDuration\)/
    );
    expect(readFileSync("ios/MobileLiveCaster/LiveCasterEncoderPreflight.swift", "utf8")).toMatch(
      /kVTCompressionPropertyKey_MaxKeyFrameIntervalDuration,\s+NSNumber\(value: configuration\.encoderSettings\.maxKeyFrameIntervalDuration\)/
    );
    expect(extension).toContain("CMTime(value: 1, timescale: CMTimeScale(max(configuration.fps, 1)))");
    expect(project.match(/LiveCasterFrameRatePolicy\.swift in Sources/g)).toHaveLength(4);
  });

  it("requires and verifies hardware H.264 before committing the production ReplayKit encoder", () => {
    const extension = readFileSync("ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift", "utf8");
    const configure = swiftFunctionBlock(extension, "private func configureSession() throws");
    const prepareIndex = configure.indexOf(
      "let prepareStatus = VTCompressionSessionPrepareToEncodeFrames(nextSession)"
    );
    const hardwareQueryIndex = configure.indexOf(
      "kVTCompressionPropertyKey_UsingHardwareAcceleratedVideoEncoder"
    );
    const sessionCommitIndex = configure.indexOf("session = nextSession");

    expect(configure).toContain("if #available(iOS 17.4, *)");
    expect(configure).toContain(
      "kVTVideoEncoderSpecification_RequireHardwareAcceleratedVideoEncoder: kCFBooleanTrue"
    );
    expect(configure).toContain("encoderSpecification: encoderSpecification");
    expect(configure).toContain("guard prepareStatus == noErr else");
    expect(configure).toContain(
      "throw BroadcastVideoEncoderError.sessionPrepareFailed(prepareStatus)"
    );
    expect(configure).toContain("guard hardwareAcceleration.status == noErr, hardwareAcceleration.value else");
    expect(configure).toContain("BroadcastVideoEncoderError.hardwareEncoderUnavailable(");
    expect(configure).toContain("var configurationCommitted = false");
    expect(configure).toContain("if !configurationCommitted {");
    expect(configure).toContain("VTCompressionSessionInvalidate(nextSession)");
    expect(configure).toContain("session = nil");
    expect(configure).toContain("configurationCommitted = true");
    expect(prepareIndex).toBeGreaterThan(-1);
    expect(hardwareQueryIndex).toBeGreaterThan(prepareIndex);
    expect(sessionCommitIndex).toBeGreaterThan(hardwareQueryIndex);
    expect(configure.indexOf("configurationCommitted = true")).toBeGreaterThan(sessionCommitIndex);
    expect(extension).toContain('"hardwareVideoEncoderRequired": hardwareVideoEncoderRequired');
    expect(extension).toContain('"hardwareVideoEncoderVerified": hardwareVideoEncoderVerified');
  });

  it.skipIf(!macosSdk)("executes the shared iOS frame-rate allowlist against valid and invalid values", () => {
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "mobile-live-caster-fps-"));
    const harness = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "frame-rate-policy-test");
    const policy = resolve("ios/MobileLiveCaster/LiveCasterFrameRatePolicy.swift");

    try {
      writeFileSync(
        harness,
        `
let supported = [24, 25, 30, 50, 60]
precondition(LiveCasterFrameRatePolicy.supportedValues == Set(supported))
precondition(LiveCasterFrameRatePolicy.resolveStoredValue(nil) == 30)
precondition(LiveCasterFrameRatePolicy.maximumKeyFrameIntervalSeconds == 2.0)
for fps in supported {
    precondition(LiveCasterFrameRatePolicy.resolveStoredValue(String(fps)) == fps)
}
for fps in [15, 17, 23, 26, 48, 59, 61, 100] {
    precondition(LiveCasterFrameRatePolicy.resolveStoredValue(String(fps)) == nil)
}
for malformed in ["", "24.0", "24.5", "true", " 30 "] {
    precondition(LiveCasterFrameRatePolicy.resolveStoredValue(malformed) == nil)
}
`,
        "utf8"
      );
      const compile = spawnSync(
        "xcrun",
        ["--sdk", "macosx", "swiftc", "-sdk", macosSdk, policy, harness, "-o", executable],
        { encoding: "utf8" }
      );
      expect(compile.status, compile.stderr || compile.stdout).toBe(0);
      const execute = spawnSync(executable, [], { encoding: "utf8" });
      expect(execute.status, execute.stderr || execute.stdout).toBe(0);
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });
});

function swiftFunctionBlock(swiftText, signature) {
  const signatureIndex = swiftText.indexOf(signature);
  expect(signatureIndex).toBeGreaterThanOrEqual(0);
  const openingBraceIndex = swiftText.indexOf("{", signatureIndex + signature.length);
  expect(openingBraceIndex).toBeGreaterThanOrEqual(0);

  let depth = 0;
  for (let index = openingBraceIndex; index < swiftText.length; index += 1) {
    if (swiftText[index] === "{") {
      depth += 1;
    } else if (swiftText[index] === "}") {
      depth -= 1;
      if (depth === 0) {
        return swiftText.slice(signatureIndex, index + 1);
      }
    }
  }
  throw new Error(`unterminated Swift function ${signature}`);
}
