import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const bridge = readFileSync("ios/MobileLiveCaster/LiveCasterBridge.swift", "utf8");
const broadcastExtension = readFileSync(
  "ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift",
  "utf8"
);
const iosLiveCaster = readFileSync("src/mobile/IOSLiveCaster.ts", "utf8");
const androidLiveCaster = readFileSync("src/mobile/AndroidLiveCaster.ts", "utf8");
const swiftSdkLookup = process.platform === "darwin"
  ? spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], { encoding: "utf8" })
  : null;
const swiftSdk = swiftSdkLookup?.status === 0 ? swiftSdkLookup.stdout.trim() : "";

describe("iOS host runtime-state contract", () => {
  it("forwards the complete microphone DSP profile to ReplayKit", () => {
    const micEffects = swiftFunctionBlock(bridge, "struct LiveCasterMicEffectsConfiguration");

    for (const field of [
      "eqLowDb",
      "eqMidDb",
      "eqHighDb",
      "voicePitchSemitones",
      "reverbMix"
    ]) {
      expect(micEffects).toContain(`let ${field}: Double`);
      expect(micEffects).toContain(`payload?["${field}"]`);
      expect(micEffects).toContain(`"${field}": ${field}`);
    }
    expect(micEffects).toContain('range: -12...12');
    expect(micEffects).toContain('range: 0...0.5');
    expect(micEffects).toContain('guard let parsed, parsed.isFinite else');
    expect(bridge).toContain('"micEffectsEqLowDb": micEffects.doubleValue("eqLowDb")');
    expect(bridge).toContain('"micEffectsEqMidDb": micEffects.doubleValue("eqMidDb")');
    expect(bridge).toContain('"micEffectsEqHighDb": micEffects.doubleValue("eqHighDb")');
    expect(bridge).toContain(
      '"micEffectsVoicePitchSemitones": micEffects.doubleValue("voicePitchSemitones")'
    );
    expect(bridge).toContain('"micEffectsReverbMix": micEffects.doubleValue("reverbMix")');
    expect(bridge).toContain(
      '"micEffectsAlgorithmicLatencyFrames": micEffects.intValue("algorithmicLatencyFrames")'
    );
    expect(bridge).toContain(
      '"micEffectsAlgorithmicLatencyMs": micEffects.intValue("algorithmicLatencyMs")'
    );
    expect(bridge).toContain(
      '"micEffectsAlignmentWarmupFrames": micEffects.intValue("alignmentWarmupFrames")'
    );
    expect(bridge).toContain(
      '"micEffectsAppAudioAligned": micEffects.boolValue("appAudioAligned")'
    );
    expect(bridge).toContain(
      '"micEffectsTimestampAdjusted": micEffects.boolValue("timestampAdjusted")'
    );
  });

  it("fails closed when live lacks current publish-generation media evidence", () => {
    const effectiveStatus = swiftFunctionBlock(
      bridge,
      "private static func effectiveRuntimeStatus("
    );

    expect(effectiveStatus).toContain("guard reportedStatus == .live else");
    expect(effectiveStatus).toContain("return reportedStatus");
    expect(effectiveStatus).toContain('let publisherState = publisher.stringValue("state")');
    expect(effectiveStatus).toContain('case "failed":\n            return .failed');
    expect(effectiveStatus).toContain('case "reconnecting":\n            return .reconnecting');
    expect(effectiveStatus.indexOf('case "failed":')).toBeLessThan(
      effectiveStatus.indexOf("let hasCurrentPublishEvidence =")
    );
    expect(effectiveStatus.indexOf('case "reconnecting":')).toBeLessThan(
      effectiveStatus.indexOf("let hasCurrentPublishEvidence =")
    );
    expect(effectiveStatus).toContain('publisherState == "published"');
    expect(effectiveStatus).toContain('publisher.intValue("publishGeneration") > 0');
    expect(effectiveStatus).toContain(
      'publisher.intValue("currentPublishVideoMessagesSent") > 0'
    );
    expect(effectiveStatus).toContain(
      'publisher.intValue("currentPublishAudioMessagesSent") > 0'
    );
    expect(effectiveStatus).toContain("hasCurrentPublishEvidence ? .live : .preparing");
    expect(effectiveStatus).not.toContain('publisher.intValue("videoMessagesSent")');
    expect(effectiveStatus).not.toContain('publisher.intValue("audioMessagesSent")');
  });

  it("guards both persisted restoration and runtime polling without replacing other states", () => {
    const restore = swiftFunctionBlock(
      bridge,
      "private func restorePersistedBroadcastStateLocked()"
    );
    const apply = swiftFunctionBlock(bridge, "private func applyRuntimeStateLocked(");

    expect(restore).toContain("Self.effectiveRuntimeStatus(");
    expect(restore).toContain("runtimeState: matchingRuntimeState");
    expect(apply).toContain("Self.effectiveRuntimeStatus(");
    expect(apply).toContain("runtimeState: runtimeState");
    expect(apply).toContain("if reportedStatus == .idle && stopAcknowledged");
    expect(apply).toContain("reportedStatus == .failed || stopAcknowledgementTimedOut");
    expect(apply).toContain("status == .reconnecting && reportedStatus == .preparing");
  });

  it("restores host configuration only from secure credentials and matching active handoff evidence", () => {
    const payload = swiftFunctionBlock(bridge, "func payload(");
    const recoveryCredentialStore = swiftFunctionBlock(
      bridge,
      "private enum LiveCasterHostRecoveryCredentialStore"
    );
    const saveConfiguration = swiftFunctionBlock(bridge, "func saveConfiguration(");
    const clearConfiguration = swiftFunctionBlock(bridge, "func clearConfiguration(");
    const loadPersistedHandoff = swiftFunctionBlock(
      bridge,
      "fileprivate func loadPersistedBroadcastHandoff()"
    );
    const loadRecoveredConfiguration = swiftFunctionBlock(
      bridge,
      "fileprivate func loadRecoveredConfiguration("
    );
    const restoreState = swiftFunctionBlock(
      bridge,
      "private func restorePersistedBroadcastStateLocked()"
    );
    const restoreConfiguration = swiftFunctionBlock(
      bridge,
      "private func restorePreparedConfigurationLocked("
    );
    const applyRuntime = swiftFunctionBlock(bridge, "private func applyRuntimeStateLocked(");
    const reconnect = swiftFunctionBlock(bridge, "func reconnect(");
    const updateQuality = swiftFunctionBlock(bridge, "func updateQuality(");

    expect(payload).not.toContain('"publishUrl"');
    expect(payload).not.toContain('"publishURL"');
    expect(payload).not.toContain('"streamKey"');
    expect(payload).not.toContain('"serverUrl"');
    expect(recoveryCredentialStore).toContain("kSecClassGenericPassword");
    expect(recoveryCredentialStore).toContain(
      "kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly"
    );
    expect(recoveryCredentialStore).toContain(
      "kSecAttrAccessGroup as String: try hostPrivateAccessGroup()"
    );
    expect(recoveryCredentialStore).toContain("kSecReturnAttributes as String");
    expect(recoveryCredentialStore).not.toContain("liveCasterAppGroup");
    expect(recoveryCredentialStore).not.toContain("UserDefaults");
    expect(saveConfiguration).toContain(
      "LiveCasterHostRecoveryCredentialStore.savePublishURL("
    );
    expect(clearConfiguration).toContain(
      "LiveCasterHostRecoveryCredentialStore.clear(handoffID: handoffID)"
    );
    expect(loadPersistedHandoff).toContain('payload["qualityUpdateRequestId"]');
    expect(loadPersistedHandoff).toContain('payload["qualityUpdateBaseline"]');
    expect(loadPersistedHandoff).toContain("UUID(uuidString: rawRequestID)");
    expect(loadRecoveredConfiguration).toContain(
      "LiveCasterHostRecoveryCredentialStore.loadPublishURL("
    );
    expect(restoreConfiguration).toContain(
      "LiveCasterPersistedConfigurationRecoveryPolicy.permitsRecovery("
    );
    expect(restoreState).toContain("LiveCasterPersistedHandoffRecoveryPolicy.decision(");
    expect(restoreState).toContain("if recoveryDecision == .discardOrphan");
    expect(restoreState.indexOf("if recoveryDecision == .discardOrphan"))
      .toBeLessThan(restoreState.indexOf("broadcastHandoffID = persistedHandoff.handoffID"));
    expect(restoreConfiguration).toContain("extensionLeaseActive: extensionLeaseActive");
    expect(restoreConfiguration).toContain("hasPendingControlAction: hasPendingControlAction");
    expect(restoreConfiguration).toContain("sharedStore.loadRecoveredConfiguration(");
    expect(restoreConfiguration).toContain("source: configurationSource");
    expect(restoreConfiguration).toContain("preparedConfiguration = recoveredConfiguration");
    expect(restoreConfiguration).toContain("renderGraphJSON = persistedHandoff.renderGraphJSON");
    expect(restoreConfiguration).toContain("transitionJSON = persistedHandoff.transitionJSON");
    expect(restoreState.match(/restorePreparedConfigurationLocked\(/g)).toHaveLength(2);
    expect(applyRuntime).toContain("restorePreparedConfigurationLocked(");
    expect(reconnect.indexOf("restorePersistedBroadcastStateLocked()"))
      .toBeLessThan(reconnect.indexOf("guard let preparedConfiguration"));
    expect(updateQuality.indexOf("restorePersistedBroadcastStateLocked()"))
      .toBeLessThan(updateQuality.indexOf("let nextConfiguration"));
  });

  it.skipIf(!swiftSdk)("executes outer host-relaunch ownership decisions", () => {
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "mlc-host-owner-policy-"));
    const mainSource = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "host-owner-policy-test");
    const policy = swiftFunctionBlock(
      bridge,
      "struct LiveCasterPersistedHandoffRecoveryPolicy"
    );

    try {
      writeFileSync(
        mainSource,
        `import Foundation

${policy}

let now = 2_000_000.0
let handoffID = "11111111-1111-4111-8111-111111111111"
let otherHandoffID = "22222222-2222-4222-8222-222222222222"

func decision(
    runtimeHandoffID: String = handoffID,
    runtimeStatus: String = "live",
    runtimeUpdatedAt: Double = now - 100,
    extensionFinishedAt: Double = 0,
    publisherShutdownConfirmed: Bool? = nil,
    extensionLeaseActive: Bool = true,
    hasPendingControlAction: Bool = false
) -> LiveCasterPersistedHandoffRecoveryPolicy.Decision {
    LiveCasterPersistedHandoffRecoveryPolicy.decision(
        configurationHandoffID: handoffID,
        runtimeHandoffID: runtimeHandoffID,
        runtimeStatus: runtimeStatus,
        runtimeUpdatedAt: runtimeUpdatedAt,
        extensionFinishedAt: extensionFinishedAt,
        publisherShutdownConfirmed: publisherShutdownConfirmed,
        extensionLeaseActive: extensionLeaseActive,
        hasPendingControlAction: hasPendingControlAction,
        nowMillis: now
    )
}

precondition(decision() == .adoptActiveRuntime)
precondition(decision(runtimeStatus: "preparing") == .adoptActiveRuntime)
precondition(decision(extensionLeaseActive: false) == .discardOrphan)
precondition(decision(runtimeHandoffID: "", extensionLeaseActive: false) == .discardOrphan)
precondition(decision(runtimeUpdatedAt: now - 10_001, extensionLeaseActive: false) == .discardOrphan)
precondition(decision(runtimeHandoffID: otherHandoffID, extensionLeaseActive: false) == .discardOrphan)
precondition(decision(runtimeStatus: "idle", extensionLeaseActive: false) == .discardOrphan)
precondition(decision(runtimeStatus: "failed", extensionLeaseActive: false) == .discardOrphan)
precondition(decision(runtimeStatus: "idle") == .retainActiveOwnerGuard)
precondition(decision(runtimeStatus: "failed") == .retainActiveOwnerGuard)
precondition(decision(runtimeUpdatedAt: now - 10_001) == .retainActiveOwnerGuard)
precondition(decision(runtimeHandoffID: otherHandoffID) == .retainActiveOwnerGuard)
precondition(decision(hasPendingControlAction: true) == .retainActiveOwnerGuard)
precondition(decision(publisherShutdownConfirmed: false) == .retainActiveOwnerGuard)
print("ok")
`,
        "utf8"
      );
      const compile = spawnSync(
        "xcrun",
        ["--sdk", "macosx", "swiftc", "-sdk", swiftSdk, mainSource, "-o", executable],
        { encoding: "utf8" }
      );
      expect(compile.status, compile.stderr || compile.stdout).toBe(0);
      const execute = spawnSync(executable, [], { encoding: "utf8" });
      expect(execute.status, execute.stderr || execute.stdout).toBe(0);
      expect(execute.stdout.trim()).toBe("ok");
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it.skipIf(!swiftSdk)("executes host restart recovery timeline and rejects stale handoffs", () => {
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "mlc-host-recovery-policy-"));
    const mainSource = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "host-recovery-policy-test");
    const policy = swiftFunctionBlock(
      bridge,
      "struct LiveCasterPersistedConfigurationRecoveryPolicy"
    );
    const outerPolicy = swiftFunctionBlock(
      bridge,
      "struct LiveCasterPersistedHandoffRecoveryPolicy"
    );

    try {
      writeFileSync(
        mainSource,
        `import Foundation

${outerPolicy}

${policy}

let now = 2_000_000.0
let handoffID = "11111111-1111-4111-8111-111111111111"
let otherHandoffID = "22222222-2222-4222-8222-222222222222"
let qualityRequestID = "33333333-3333-4333-8333-333333333333"

func permits(
    configurationHandoffID: String = handoffID,
    configurationCreatedAt: Double = now - 1_000,
    configurationExpiresAt: Double = now - 500_000,
    configurationQualityUpdateRequestID: String? = nil,
    hasQualityUpdateBaseline: Bool = false,
    runtimeHandoffID: String = handoffID,
    runtimeStatus: String = "live",
    runtimeUpdatedAt: Double = now - 100,
    runtimeQualityUpdateRequestID: String? = nil,
    runtimeQualityUpdateStatus: String = "",
    extensionFinishedAt: Double = 0,
    publisherShutdownConfirmed: Bool? = nil,
    extensionLeaseActive: Bool = true,
    hasPendingControlAction: Bool = false
) -> Bool {
    LiveCasterPersistedConfigurationRecoveryPolicy.permitsRecovery(
        configurationHandoffID: configurationHandoffID,
        configurationCreatedAt: configurationCreatedAt,
        configurationExpiresAt: configurationExpiresAt,
        configurationQualityUpdateRequestID: configurationQualityUpdateRequestID,
        hasQualityUpdateBaseline: hasQualityUpdateBaseline,
        runtimeHandoffID: runtimeHandoffID,
        runtimeStatus: runtimeStatus,
        runtimeUpdatedAt: runtimeUpdatedAt,
        runtimeQualityUpdateRequestID: runtimeQualityUpdateRequestID,
        runtimeQualityUpdateStatus: runtimeQualityUpdateStatus,
        extensionFinishedAt: extensionFinishedAt,
        publisherShutdownConfirmed: publisherShutdownConfirmed,
        extensionLeaseActive: extensionLeaseActive,
        hasPendingControlAction: hasPendingControlAction,
        nowMillis: now
    )
}

// The setup credential may be expired during a long stream; fresh extension ownership is authoritative.
precondition(permits())
precondition(permits(runtimeStatus: "reconnecting"))
precondition(!permits(runtimeHandoffID: otherHandoffID))
precondition(!permits(runtimeUpdatedAt: now - 10_001))
precondition(!permits(runtimeUpdatedAt: now + 5_001))
precondition(!permits(runtimeStatus: "idle"))
precondition(!permits(runtimeStatus: "failed"))
precondition(!permits(runtimeStatus: "stopping"))
precondition(!permits(extensionLeaseActive: false))
precondition(!permits(hasPendingControlAction: true))
precondition(!permits(extensionFinishedAt: now - 1))
precondition(!permits(publisherShutdownConfirmed: true))
precondition(!permits(publisherShutdownConfirmed: false))
precondition(!permits(configurationCreatedAt: now + 5_001))
precondition(!permits(configurationQualityUpdateRequestID: qualityRequestID))
precondition(permits(
    configurationQualityUpdateRequestID: qualityRequestID,
    hasQualityUpdateBaseline: true,
    runtimeQualityUpdateRequestID: otherHandoffID,
    runtimeQualityUpdateStatus: "applied"
))
precondition(permits(
    configurationQualityUpdateRequestID: qualityRequestID,
    hasQualityUpdateBaseline: true,
    runtimeQualityUpdateRequestID: qualityRequestID,
    runtimeQualityUpdateStatus: "failed"
))
precondition(permits(
    configurationQualityUpdateRequestID: qualityRequestID,
    hasQualityUpdateBaseline: true,
    runtimeQualityUpdateRequestID: qualityRequestID,
    runtimeQualityUpdateStatus: "applied"
))
precondition(LiveCasterPersistedConfigurationRecoveryPolicy.configurationSource(
    configurationQualityUpdateRequestID: qualityRequestID,
    hasQualityUpdateBaseline: true,
    runtimeQualityUpdateRequestID: qualityRequestID,
    runtimeQualityUpdateStatus: "applied"
) == .proposed)
precondition(LiveCasterPersistedConfigurationRecoveryPolicy.configurationSource(
    configurationQualityUpdateRequestID: qualityRequestID,
    hasQualityUpdateBaseline: true,
    runtimeQualityUpdateRequestID: qualityRequestID,
    runtimeQualityUpdateStatus: "failed"
) == .baseline)
precondition(LiveCasterPersistedConfigurationRecoveryPolicy.configurationSource(
    configurationQualityUpdateRequestID: qualityRequestID,
    hasQualityUpdateBaseline: true,
    runtimeQualityUpdateRequestID: otherHandoffID,
    runtimeQualityUpdateStatus: "applied"
) == .baseline)
print("ok")
`,
        "utf8"
      );
      const compile = spawnSync(
        "xcrun",
        ["--sdk", "macosx", "swiftc", "-sdk", swiftSdk, mainSource, "-o", executable],
        { encoding: "utf8" }
      );
      expect(compile.status, compile.stderr || compile.stdout).toBe(0);
      const execute = spawnSync(executable, [], { encoding: "utf8" });
      expect(execute.status, execute.stderr || execute.stdout).toBe(0);
      expect(execute.stdout.trim()).toBe("ok");
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it.skipIf(!swiftSdk)("recovers root RTMPS endpoints without accepting malformed publish URLs", () => {
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "mlc-recovery-publish-url-"));
    const mainSource = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "recovery-publish-url-test");
    const buildPublishURL = swiftFunctionBlock(
      bridge,
      "private static func buildPublishURL("
    ).replace("private static func", "static func");
    const splitPublishURL = swiftFunctionBlock(
      bridge,
      "private static func splitPublishURL("
    ).replace("private static func", "static func");

    try {
      writeFileSync(
        mainSource,
        `import Foundation

private extension String {
    func trimmingTrailingSlashes() -> String {
        var value = self
        while value.hasSuffix("/") {
            value.removeLast()
        }
        return value
    }
}

enum PublishURLParser {
${buildPublishURL}

${splitPublishURL}
}

let rootEndpoint = PublishURLParser.splitPublishURL("rtmps://stream.example.com/key")
precondition(rootEndpoint?.serverURL == "rtmps://stream.example.com")
precondition(rootEndpoint?.streamKey == "key")

let nestedEndpoint = PublishURLParser.splitPublishURL("rtmp://stream.example.com:1935/live/key?token=abc")
precondition(nestedEndpoint?.serverURL == "rtmp://stream.example.com:1935/live")
precondition(nestedEndpoint?.streamKey == "key?token=abc")

let malformed = [
    "rtmps://stream.example.com",
    "rtmps://stream.example.com/",
    "https://stream.example.com/key",
    "rtmps:///key",
    "rtmps://user@stream.example.com/key",
    "rtmps://stream.example.com//key",
    "rtmps://stream.example.com/key/",
    "rtmps://stream.example.com/key#fragment"
]
for value in malformed {
    precondition(PublishURLParser.splitPublishURL(value) == nil, "accepted malformed URL: \(value)")
}
print("ok")
`,
        "utf8"
      );
      const compile = spawnSync(
        "xcrun",
        ["--sdk", "macosx", "swiftc", "-sdk", swiftSdk, mainSource, "-o", executable],
        { encoding: "utf8" }
      );
      expect(compile.status, compile.stderr || compile.stdout).toBe(0);
      const execute = spawnSync(executable, [], { encoding: "utf8" });
      expect(execute.status, execute.stderr || execute.stdout).toBe(0);
      expect(execute.stdout.trim()).toBe("ok");
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it("exports fail-closed active encoder output-format proof", () => {
    const nativeRuntimeMap = swiftFunctionBlock(
      bridge,
      "private static func nativeRuntimeMap("
    );
    const encoderProbe = swiftFunctionBlock(
      bridge,
      "private static func nativeEncoderProbeMap("
    );
    const videoStatsRecord = swiftFunctionBlock(
      broadcastExtension,
      "mutating func record(\n        _ frame: BroadcastEncodedVideoFrame,"
    );
    const videoStatsConfigure = swiftFunctionBlock(
      broadcastExtension,
      "mutating func configureActiveEncoder(\n        instanceID: String,"
    );
    const measuredFrameRateRecord = swiftFunctionBlock(
      broadcastExtension,
      "private mutating func recordMeasuredFrameArrivalTime(_ outputArrivalTimeSeconds: Double)"
    );
    const measuredFrameRateReset = swiftFunctionBlock(
      broadcastExtension,
      "private mutating func resetMeasuredFrameRateWindow(startingAt outputArrivalTimeSeconds: Double? = nil)"
    );
    const audioStatsRecord = swiftFunctionBlock(
      broadcastExtension,
      "mutating func record(_ frame: BroadcastEncodedAudioFrame)"
    );
    const videoOutput = swiftFunctionBlock(
      broadcastExtension,
      "fileprivate func handleOutput(\n        status: OSStatus,"
    );
    const audioOutput = swiftFunctionBlock(
      broadcastExtension,
      "private func encodeInputData("
    );
    const videoFrameParser = swiftFunctionBlock(
      broadcastExtension,
      "private static func makeEncodedFrame("
    );
    const annexBParser = swiftFunctionBlock(
      broadcastExtension,
      "private static func annexBNALUnits("
    );

    expect(nativeRuntimeMap).toContain("let encoderProbe = nativeEncoderProbeMap(");
    expect(nativeRuntimeMap).toContain('"encoderProbe": encoderProbe');
    expect(encoderProbe).toContain('videoBackend == "videotoolbox-h264"');
    expect(encoderProbe).toContain('audioBackend == "audiotoolbox-aac"');
    expect(encoderProbe).toContain('let videoEncodedOutputCount = videoEncoder.intValue("encodedFrames")');
    expect(encoderProbe).toContain('let audioEncodedOutputCount = audioEncoder.intValue("encodedFrames")');
    expect(encoderProbe).toContain("videoEncodedOutputCount > 0");
    expect(encoderProbe).toContain("audioEncodedOutputCount > 0");
    expect(encoderProbe).toContain('let videoFailureCount = videoEncoder.intValue("failureCount")');
    expect(encoderProbe).toContain('let audioFailureCount = audioEncoder.intValue("failureCount")');
    expect(encoderProbe).toContain("videoFailureCount == 0");
    expect(encoderProbe).toContain("audioFailureCount == 0");
    expect(encoderProbe).toContain("videoFailureCount > 0 ||");
    expect(encoderProbe).toContain("audioFailureCount > 0 ||");
    expect(encoderProbe).toContain('let videoWidth = videoEncoder.intValue("outputWidth")');
    expect(encoderProbe).toContain('let videoHeight = videoEncoder.intValue("outputHeight")');
    expect(encoderProbe).toContain('let videoFpsValue = videoEncoder.doubleValue("outputNominalFrameRate")');
    expect(encoderProbe).toContain(
      'let sessionExpectedFrameRate = videoEncoder.doubleValue("sessionExpectedFrameRate")'
    );
    expect(encoderProbe).toContain(
      'let videoMeasuredFpsValue = videoEncoder.doubleValue("outputMeasuredFrameRate")'
    );
    expect(encoderProbe).toContain(
      'videoEncoder.intValue("outputMeasuredFrameIntervalSampleCount")'
    );
    expect(encoderProbe).not.toContain('runtimeState.intValue("width")');
    expect(encoderProbe).not.toContain('runtimeState.intValue("height")');
    expect(encoderProbe).not.toContain('runtimeState.intValue("fps")');
    expect(encoderProbe).toContain(
      'let videoEncoderInstanceVerified = videoEncoder.boolValue("activeEncoderInstanceVerified")'
    );
    expect(encoderProbe).toContain(
      'let audioEncoderInstanceVerified = audioEncoder.boolValue("activeEncoderInstanceVerified")'
    );
    expect(encoderProbe).toContain(
      'let hardwareVideoEncoderRequired = videoEncoder.boolValue("hardwareVideoEncoderRequired")'
    );
    expect(encoderProbe).toContain(
      'let hardwareVideoEncoderVerified = videoEncoder.boolValue("hardwareVideoEncoderVerified")'
    );
    expect(encoderProbe).toContain("if #available(iOS 17.4, *)");
    expect(encoderProbe).toContain(
      "hardwareVideoEncoderEvidenceVerified = hardwareVideoEncoderRequired &&"
    );
    expect(encoderProbe).toContain("hardwareVideoEncoderEvidenceVerified &&");
    expect(encoderProbe).toContain('videoEncoder.boolValue("outputFormatIsH264")');
    expect(encoderProbe).toContain("sessionExpectedFrameRate == videoFpsValue");
    expect(encoderProbe).toContain(
      'videoEncoder.intValue("consecutiveOutputCadenceMatchCount") >= 2'
    );
    const videoConfiguredContract = encoderProbe.slice(
      encoderProbe.indexOf("let videoConfigured ="),
      encoderProbe.indexOf("let audioConfigured =")
    );
    expect(videoConfiguredContract).not.toContain("videoMeasured");
    expect(encoderProbe).toContain('let probeStatus = failed ? "fail" : (videoConfigured && audioConfigured ? "pass" : "unknown")');
    expect(encoderProbe).toContain("let activeEncoderInstancesVerified = videoEncoderInstanceVerified &&");
    expect(encoderProbe).toContain('"activeEncoderInstancesVerified": activeEncoderInstancesVerified');
    expect(encoderProbe).toContain('"videoEncodedOutputCount": videoEncodedOutputCount');
    expect(encoderProbe).toContain('"audioEncodedOutputCount": audioEncodedOutputCount');
    expect(encoderProbe).toContain('"videoConfigured": videoConfigured');
    expect(encoderProbe).toContain('"audioConfigured": audioConfigured');
    expect(encoderProbe).toContain(
      '"hardwareVideoEncoderRequired": hardwareVideoEncoderRequired'
    );
    expect(encoderProbe).toContain(
      '"hardwareVideoEncoderVerified": hardwareVideoEncoderVerified'
    );
    expect(encoderProbe).toContain('"videoWidth": videoWidth');
    expect(encoderProbe).toContain('"videoHeight": videoHeight');
    expect(encoderProbe).toContain('"videoFps": videoFps');
    expect(encoderProbe).toContain('"videoMeasuredFps": videoMeasuredFps');
    expect(encoderProbe).toContain(
      '"videoMeasuredFrameIntervalSampleCount": videoMeasuredFrameIntervalSampleCount'
    );
    expect(encoderProbe).toContain('"audioSampleRate": audioSampleRate');
    expect(encoderProbe).toContain('"audioChannelCount": audioChannelCount');

    expect(broadcastExtension).toContain("CMVideoFormatDescriptionGetDimensions(formatDescription)");
    expect(broadcastExtension).toContain("CMFormatDescriptionGetMediaSubType(formatDescription)");
    expect(broadcastExtension).toContain("VTSessionCopyProperty(");
    expect(broadcastExtension).toContain("guard let presentationTime = scheduledPresentationTime(");
    expect(broadcastExtension).toContain("let duration = targetFrameDuration");
    expect(broadcastExtension).toContain("outputNominalFrameRate == sessionExpectedFrameRate");
    expect(broadcastExtension).toContain("consecutiveOutputCadenceMatchCount >= 2");
    expect(broadcastExtension).toContain("outputEncoderInstanceID == encoderInstanceID");
    expect(broadcastExtension).toContain(
      "outputArrivalTimeSeconds: ProcessInfo.processInfo.systemUptime"
    );
    expect(videoOutput).toContain("outputArrivalTimeSeconds: outputArrivalTimeSeconds");
    expect(broadcastExtension).toContain(
      "currentStats.configureActiveEncoder(instanceID: converterInstanceID)"
    );
    expect(broadcastExtension).toContain("encoderInstanceID: activeConverterInstanceID");
    expect(broadcastExtension).toContain("failureCount == 0");
    expect(broadcastExtension).toContain("failureCount += 1");
    expect(videoStatsRecord).not.toContain("lastStatus = 0");
    expect(videoStatsRecord).toContain(
      "recordMeasuredFrameArrivalTime(outputArrivalTimeSeconds)"
    );
    expect(videoStatsRecord).toContain(
      "let outputInterval = frame.presentationTimeSeconds - lastPresentationTimeSeconds"
    );
    expect(videoStatsRecord).not.toContain(
      "recordMeasuredFrameArrivalTime(frame.presentationTimeSeconds)"
    );
    expect(videoStatsConfigure).toContain("resetMeasuredFrameRateWindow()");
    expect(videoStatsConfigure).toContain(
      "self.hardwareVideoEncoderRequired = hardwareVideoEncoderRequired"
    );
    expect(videoStatsConfigure).toContain(
      "self.hardwareVideoEncoderVerified = hardwareVideoEncoderVerified"
    );
    expect(measuredFrameRateRecord).toContain("outputArrivalTimeSeconds.isFinite");
    expect(measuredFrameRateRecord).toContain(
      "outputArrivalTimeSeconds.magnitude <= Self.maximumMeasuredArrivalTimeMagnitudeSeconds"
    );
    expect(measuredFrameRateRecord).toContain("latestIntervalSeconds > 0");
    expect(measuredFrameRateRecord).toContain(
      "latestIntervalSeconds <= Self.measuredFrameRateWindowSeconds"
    );
    expect(measuredFrameRateRecord).toContain(
      "let measuredFrameRate = Double(intervalSampleCount) / elapsedSeconds"
    );
    expect(measuredFrameRateRecord).toContain(
      "measuredFrameRate <= Self.maximumMeasuredFrameRate"
    );
    expect(measuredFrameRateReset).toContain("measuredFrameArrivalTimes.removeAll");
    expect(measuredFrameRateReset).toContain("outputMeasuredFrameRate = 0");
    expect(measuredFrameRateReset).toContain(
      "outputMeasuredFrameIntervalSampleCount = 0"
    );
    expect(broadcastExtension).toContain('"outputMeasuredFrameRate": outputMeasuredFrameRate');
    expect(broadcastExtension).toContain(
      '"outputMeasuredFrameIntervalSampleCount": outputMeasuredFrameIntervalSampleCount'
    );
    expect(broadcastExtension).not.toContain("recordMeasuredFramePresentationTime(");
    expect(audioStatsRecord).not.toContain("lastStatus = 0");
    expect(videoOutput).toContain("currentStats.recordStatus(-1)");
    expect(audioOutput).toContain("throw BroadcastAudioEncoderError.encodeFailed(kAudio_ParamError)");
    expect(audioOutput).not.toContain("return []");
    expect(broadcastExtension).toContain("kAudioConverterPrimeMethod");
    expect(broadcastExtension).toContain("UInt32(kConverterPrimeMethod_None)");
    expect(videoFrameParser).toContain("!sampleData.isEmpty");
    expect(videoFrameParser).toContain("CMFormatDescriptionGetMediaSubType(formatDescription) == kCMVideoCodecType_H264");
    expect(videoFrameParser).toContain("duration.value > 0");
    expect(annexBParser).toContain("return nil");
    expect(annexBParser).toContain("offset == avccData.count, !units.isEmpty");
  });

  it("rejects stopping and active immutable encoder changes before persistence", () => {
    const policy = swiftFunctionBlock(
      bridge,
      "struct LiveCasterLiveQualityUpdatePolicy"
    );
    const statePolicy = swiftFunctionBlock(
      bridge,
      "struct LiveCasterQualityUpdateStatePolicy"
    );
    const updateQuality = swiftFunctionBlock(bridge, "func updateQuality(");
    const stateDecisionIndex = updateQuality.indexOf(
      "LiveCasterQualityUpdateStatePolicy.decision("
    );
    const configurationParseIndex = updateQuality.indexOf(
      "let nextConfiguration = try LiveCasterPreparedConfiguration"
    );
    const policyIndex = updateQuality.indexOf(
      "LiveCasterLiveQualityUpdatePolicy.apply("
    );
    const persistenceIndex = updateQuality.indexOf(
      "try self.sharedStore.saveConfigurationMetadata("
    );
    const transactionIndex = updateQuality.indexOf(
      "self.qualityUpdateTransactions.begin("
    );
    const activeReturnIndex = updateQuality.indexOf(
      "self.emitSnapshot(self.snapshotLocked())\n                    return"
    );
    const immediateCommitIndex = updateQuality.indexOf(
      "self.preparedConfiguration = candidateConfiguration"
    );

    expect(policy).toContain("let width: Int");
    expect(policy).toContain("let height: Int");
    expect(policy).toContain("let fps: Int");
    expect(policy).toContain("let audioBitrateKbps: Int");
    expect(policy).not.toContain("videoBitrateKbps");
    expect(policy).not.toContain("micEffects");
    expect(policy).not.toContain("broadcastMixer");
    expect(policy).toContain("isActive && current != next");
    expect(policy).toContain("static func apply<Configuration>(");
    expect(policy).toContain("current = next");
    expect(policy).toContain("return false");
    expect(statePolicy).toContain('"preparing"');
    expect(statePolicy).toContain('status == "stopping"');
    expect(updateQuality).toContain("stopPending: self.pendingStopHandoffID != nil");
    expect(updateQuality).toContain("throw LiveCasterNativeError.broadcastStopPending");
    expect(updateQuality).toContain("isActive: stateDecision.locksImmutableEncoderSettings");
    expect(updateQuality).toContain("if stateDecision.requiresRuntimeAcknowledgement");
    expect(updateQuality).toContain("throw LiveCasterNativeError.qualityRestartRequired");
    expect(updateQuality).toContain("current: &candidateConfiguration");
    expect(updateQuality).toContain("let requestID = UUID().uuidString.lowercased()");
    expect(updateQuality).toContain("qualityUpdateRequestID: requestID");
    expect(updateQuality).toContain("qualityUpdateBaseline: previousConfiguration");
    expect(updateQuality).toContain("self.scheduleQualityUpdateTimeoutLocked(requestID: requestID)");
    expect(updateQuality).not.toContain("self.preparedConfiguration = nextConfiguration");
    expect(stateDecisionIndex).toBeGreaterThan(-1);
    expect(stateDecisionIndex).toBeLessThan(configurationParseIndex);
    expect(policyIndex).toBeGreaterThan(-1);
    expect(persistenceIndex).toBeGreaterThan(policyIndex);
    expect(transactionIndex).toBeGreaterThan(persistenceIndex);
    expect(activeReturnIndex).toBeGreaterThan(transactionIndex);
    expect(immediateCommitIndex).toBeGreaterThan(activeReturnIndex);
    expect(bridge).toContain('return "quality_restart_required"');
    expect(bridge).toContain(
      'return "Stop and restart the iOS broadcast to change width, height, frame rate, or audio bitrate"'
    );
  });

  it("persists stop control before cancelling an in-flight quality transaction", () => {
    const stop = swiftFunctionBlock(bridge, "func stop(");
    const saveControlIndex = stop.indexOf(
      "try self.sharedStore.saveControlAction(.stop, handoffID: handoffID)"
    );
    const persistenceCatchIndex = stop.indexOf("} catch {", saveControlIndex);
    const failureReturnIndex = stop.indexOf("return", persistenceCatchIndex);
    const cancellationIndex = stop.indexOf("self.cancelPendingQualityUpdateLocked(");

    expect(saveControlIndex).toBeGreaterThan(-1);
    expect(persistenceCatchIndex).toBeGreaterThan(saveControlIndex);
    expect(failureReturnIndex).toBeGreaterThan(persistenceCatchIndex);
    expect(cancellationIndex).toBeGreaterThan(failureReturnIndex);
    expect(stop.indexOf("self.pendingStopRequestID = command.requestID"))
      .toBeLessThan(cancellationIndex);
    expect(stop.match(/cancelPendingQualityUpdateLocked\(/g)).toHaveLength(1);
  });

  it.skipIf(!swiftSdk)("executes quality update stop and prepare race decisions", () => {
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "mlc-quality-state-policy-"));
    const mainSource = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "quality-state-policy-test");
    const policy = swiftFunctionBlock(bridge, "struct LiveCasterQualityUpdateStatePolicy");

    try {
      writeFileSync(
        mainSource,
        `${policy}

typealias Policy = LiveCasterQualityUpdateStatePolicy
let idle = Policy.decision(status: "idle", hasBroadcastHandoff: false, stopPending: false)
precondition(idle.rejection == nil)
precondition(!idle.locksImmutableEncoderSettings)
precondition(!idle.requiresRuntimeAcknowledgement)

let prepared = Policy.decision(status: "preparing", hasBroadcastHandoff: false, stopPending: false)
precondition(prepared.rejection == nil)
precondition(prepared.locksImmutableEncoderSettings)
precondition(!prepared.requiresRuntimeAcknowledgement)

let pickerOwned = Policy.decision(status: "preparing", hasBroadcastHandoff: true, stopPending: false)
precondition(pickerOwned.rejection == nil)
precondition(pickerOwned.locksImmutableEncoderSettings)
precondition(pickerOwned.requiresRuntimeAcknowledgement)

for status in ["live", "reconnecting"] {
    let active = Policy.decision(status: status, hasBroadcastHandoff: true, stopPending: false)
    precondition(active.rejection == nil)
    precondition(active.locksImmutableEncoderSettings)
    precondition(active.requiresRuntimeAcknowledgement)
}

precondition(Policy.decision(
    status: "live",
    hasBroadcastHandoff: false,
    stopPending: false
).rejection == .missingHandoff)
precondition(Policy.decision(
    status: "stopping",
    hasBroadcastHandoff: true,
    stopPending: false
).rejection == .stopping)
precondition(Policy.decision(
    status: "preparing",
    hasBroadcastHandoff: true,
    stopPending: true
).rejection == .stopping)
precondition(Policy.decision(
    status: "live",
    hasBroadcastHandoff: true,
    stopPending: true
).rejection == .stopping)
print("ok")
`,
        "utf8"
      );
      const compile = spawnSync(
        "xcrun",
        ["--sdk", "macosx", "swiftc", "-sdk", swiftSdk, mainSource, "-o", executable],
        { encoding: "utf8" }
      );
      expect(compile.status, compile.stderr || compile.stdout).toBe(0);
      const execute = spawnSync(executable, [], { encoding: "utf8" });
      expect(execute.status, execute.stderr || execute.stdout).toBe(0);
      expect(execute.stdout.trim()).toBe("ok");
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it.skipIf(!swiftSdk)("executes the live immutable encoder policy", () => {
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "mlc-live-quality-policy-"));
    const mainSource = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "live-quality-policy-test");
    const policy = swiftFunctionBlock(bridge, "struct LiveCasterLiveQualityUpdatePolicy");

    try {
      writeFileSync(
        mainSource,
        `import Foundation

${policy}

typealias Settings = LiveCasterLiveQualityUpdatePolicy.EncoderSettings
let current = Settings(width: 1280, height: 720, fps: 30, audioBitrateKbps: 128)
precondition(!LiveCasterLiveQualityUpdatePolicy.requiresRestart(current: current, next: current, isActive: true))
precondition(!LiveCasterLiveQualityUpdatePolicy.requiresRestart(
    current: current,
    next: Settings(width: 1920, height: 1080, fps: 60, audioBitrateKbps: 192),
    isActive: false
))
let restartRequiredSettings = [
    Settings(width: 1920, height: 720, fps: 30, audioBitrateKbps: 128),
    Settings(width: 1280, height: 1080, fps: 30, audioBitrateKbps: 128),
    Settings(width: 1280, height: 720, fps: 60, audioBitrateKbps: 128),
    Settings(width: 1280, height: 720, fps: 30, audioBitrateKbps: 192)
]
for next in restartRequiredSettings {
    precondition(LiveCasterLiveQualityUpdatePolicy.requiresRestart(current: current, next: next, isActive: true))
    var retainedConfiguration = "current"
    precondition(!LiveCasterLiveQualityUpdatePolicy.apply(
        current: &retainedConfiguration,
        next: "rejected",
        currentSettings: current,
        nextSettings: next,
        isActive: true
    ))
    precondition(retainedConfiguration == "current")
}

var liveConfiguration = "current"
precondition(LiveCasterLiveQualityUpdatePolicy.apply(
    current: &liveConfiguration,
    next: "video-bitrate-updated",
    currentSettings: current,
    nextSettings: current,
    isActive: true
))
precondition(liveConfiguration == "video-bitrate-updated")

var inactiveConfiguration = "current"
precondition(LiveCasterLiveQualityUpdatePolicy.apply(
    current: &inactiveConfiguration,
    next: "all-quality-fields-updated",
    currentSettings: current,
    nextSettings: restartRequiredSettings[0],
    isActive: false
))
precondition(inactiveConfiguration == "all-quality-fields-updated")
print("ok")
`,
        "utf8"
      );
      const compile = spawnSync(
        "xcrun",
        ["--sdk", "macosx", "swiftc", "-sdk", swiftSdk, mainSource, "-o", executable],
        { encoding: "utf8" }
      );
      expect(compile.status, compile.stderr || compile.stdout).toBe(0);
      const execute = spawnSync(executable, [], { encoding: "utf8" });
      expect(execute.status, execute.stderr || execute.stdout).toBe(0);
      expect(execute.stdout.trim()).toBe("ok");
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it("persists and reconciles a non-secret quality baseline across host death", () => {
    const payload = swiftFunctionBlock(bridge, "func payload(");
    const persistedMetadata = swiftFunctionBlock(
      bridge,
      "private var persistedRecoveryMetadataPayload"
    );
    const loadPersistedHandoff = swiftFunctionBlock(
      bridge,
      "fileprivate func loadPersistedBroadcastHandoff()"
    );
    const loadRecoveredConfiguration = swiftFunctionBlock(
      bridge,
      "fileprivate func loadRecoveredConfiguration("
    );
    const updateScene = swiftFunctionBlock(bridge, "func updateScene(");
    const sceneMetadataWriter = swiftFunctionBlock(
      bridge,
      "func saveSceneMetadataPreservingPendingQualityUpdate("
    );
    const updateQuality = swiftFunctionBlock(bridge, "func updateQuality(");
    const restoreConfiguration = swiftFunctionBlock(
      bridge,
      "private func restorePreparedConfigurationLocked("
    );
    const applyRuntime = swiftFunctionBlock(bridge, "private func applyRuntimeStateLocked(");

    expect(payload).toContain('payload["qualityUpdateBaseline"]');
    expect(persistedMetadata).not.toContain('"serverUrl"');
    expect(persistedMetadata).not.toContain('"streamKey"');
    expect(persistedMetadata).not.toContain('"publishUrl"');
    expect(loadPersistedHandoff).toContain("qualityUpdateBaselinePayload = baselinePayload");
    expect(loadPersistedHandoff).toContain("qualityUpdateBaselinePayload = nil");
    expect(loadRecoveredConfiguration).toContain("case .proposed:");
    expect(loadRecoveredConfiguration).toContain("case .baseline:");
    expect(updateQuality).toContain("qualityUpdateBaseline: previousConfiguration");
    expect(updateScene).toContain("restorePersistedBroadcastStateLocked()");
    expect(updateScene).toContain("refreshRuntimeStateFromStoreLocked(");
    expect(updateScene).toContain("saveSceneMetadataPreservingPendingQualityUpdate(");
    expect(sceneMetadataWriter).toContain("LiveCasterPendingQualityMetadataPolicy.sceneUpdatedPayload(");
    expect(sceneMetadataWriter).toContain("configuration.payload(");
    expect(restoreConfiguration).toContain("configurationSource(");
    expect(restoreConfiguration).toContain("shouldFinalizeQualityUpdate(");
    expect(applyRuntime).toContain(
      "preparedConfiguration == nil || persistedHandoff.qualityUpdateRequestID != nil"
    );
  });

  it.skipIf(!swiftSdk)("preserves unresolved quality metadata during relaunched scene updates", () => {
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "mlc-pending-quality-scene-"));
    const mainSource = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "pending-quality-scene-test");
    const policy = swiftFunctionBlock(bridge, "struct LiveCasterPendingQualityMetadataPolicy");

    try {
      writeFileSync(
        mainSource,
        `import Foundation

${policy}

let handoffID = "11111111-1111-4111-8111-111111111111"
let otherHandoffID = "22222222-2222-4222-8222-222222222222"
let requestID = "33333333-3333-4333-8333-333333333333"
let baseline: [String: Any] = [
    "schemaVersion": NSNumber(value: 1),
    "videoBitrateKbps": NSNumber(value: 3_500)
]
let proposal: [String: Any] = [
    "schemaVersion": NSNumber(value: 1),
    "handoffId": handoffID,
    "qualityUpdateRequestId": requestID,
    "qualityUpdateBaseline": baseline,
    "videoBitrateKbps": NSNumber(value: 5_500),
    "renderGraph": "old-scene"
]

let updated = LiveCasterPendingQualityMetadataPolicy.sceneUpdatedPayload(
    persistedPayload: proposal,
    handoffID: handoffID,
    renderGraphJSON: "new-scene",
    transitionJSON: "crossfade",
    updatedAt: 2_000_000
)
precondition(updated?["qualityUpdateRequestId"] as? String == requestID)
precondition(((updated?["qualityUpdateBaseline"] as? [String: Any])?["videoBitrateKbps"] as? NSNumber)?.intValue == 3_500)
precondition((updated?["videoBitrateKbps"] as? NSNumber)?.intValue == 5_500)
precondition(updated?["renderGraph"] as? String == "new-scene")
precondition(updated?["transitionJson"] as? String == "crossfade")
precondition(LiveCasterPendingQualityMetadataPolicy.sceneUpdatedPayload(
    persistedPayload: proposal,
    handoffID: otherHandoffID,
    renderGraphJSON: "new-scene",
    transitionJSON: "",
    updatedAt: 2_000_000
) == nil)
var malformed = proposal
malformed["qualityUpdateRequestId"] = "not-a-uuid"
precondition(LiveCasterPendingQualityMetadataPolicy.sceneUpdatedPayload(
    persistedPayload: malformed,
    handoffID: handoffID,
    renderGraphJSON: "new-scene",
    transitionJSON: "",
    updatedAt: 2_000_000
) == nil)
malformed = proposal
malformed.removeValue(forKey: "qualityUpdateBaseline")
precondition(LiveCasterPendingQualityMetadataPolicy.sceneUpdatedPayload(
    persistedPayload: malformed,
    handoffID: handoffID,
    renderGraphJSON: "new-scene",
    transitionJSON: "",
    updatedAt: 2_000_000
) == nil)
print("ok")
`,
        "utf8"
      );
      const compile = spawnSync(
        "xcrun",
        ["--sdk", "macosx", "swiftc", "-sdk", swiftSdk, mainSource, "-o", executable],
        { encoding: "utf8" }
      );
      expect(compile.status, compile.stderr || compile.stdout).toBe(0);
      const execute = spawnSync(executable, [], { encoding: "utf8" });
      expect(execute.status, execute.stderr || execute.stdout).toBe(0);
      expect(execute.stdout.trim()).toBe("ok");
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it("wires correlated live quality ACK evidence without committing on metadata write", () => {
    const updateQuality = swiftFunctionBlock(bridge, "func updateQuality(");
    const applyRuntime = swiftFunctionBlock(bridge, "private func applyRuntimeStateLocked(");
    const complete = swiftFunctionBlock(
      bridge,
      "private func completeQualityUpdateSettlementLocked("
    );
    const uploadConfiguration = swiftFunctionBlock(
      broadcastExtension,
      "struct BroadcastUploadConfiguration"
    );
    const saveRuntimeState = swiftFunctionBlock(
      broadcastExtension,
      "static func saveRuntimeState("
    );
    const refreshLiveConfiguration = swiftFunctionBlock(
      broadcastExtension,
      "private func refreshSceneCompositorIfNeeded()"
    );
    const rejectLiveConfiguration = swiftFunctionBlock(
      broadcastExtension,
      "private func recordRejectedLiveConfigurationUpdate("
    );
    const updateLiveProcessing = swiftFunctionBlock(
      broadcastExtension,
      "func updateLiveProcessing("
    );

    expect(updateQuality).toContain("qualityUpdateRequestID: requestID");
    expect(updateQuality).toContain("self.qualityUpdateTransactions.begin(");
    expect(updateQuality).toContain("self.scheduleQualityUpdateTimeoutLocked(requestID: requestID)");
    expect(applyRuntime).toContain('requestID: runtimeState.stringValue("qualityUpdateRequestId")');
    expect(applyRuntime).toContain(
      "let runtimeStateFresh = Self.isRuntimeStateFresh(runtimeState)"
    );
    expect(
      applyRuntime.slice(
        applyRuntime.indexOf("qualityUpdateTransactions.acknowledge("),
        applyRuntime.indexOf("sceneUpdateTransactions.acknowledge(")
      )
    ).toContain("isFresh: runtimeStateFresh");
    expect(complete).toContain("replaceQualityUpdateMetadataIfCurrent(");
    expect(complete).toContain("switch settlement.outcome.persistedMetadataAction");
    expect(complete).toContain("case .preservePending:");
    expect(complete).toContain("metadataConfiguration = nil");
    expect(complete).toContain("preparedConfiguration = context.proposedConfiguration");
    expect(complete).toContain('context.reject("quality_update_superseded"');
    expect(complete).toContain('context.reject("quality_update_timeout"');
    expect(bridge).toContain("broadcastQualityUpdateTimeoutMillis: Double = 8_000");
    expect(bridge).toContain("deadline: .now() + .milliseconds(Int(broadcastQualityUpdateTimeoutMillis))");

    expect(uploadConfiguration).toContain("let qualityUpdateRequestID: String?");
    expect(uploadConfiguration).toContain('["qualityUpdateRequestId"]');
    expect(saveRuntimeState).toContain('payload["qualityUpdateRequestId"]');
    expect(saveRuntimeState).toContain('payload["qualityUpdateStatus"]');
    expect(saveRuntimeState).toContain('payload["qualityUpdateAppliedTargetKbps"]');
    expect(saveRuntimeState).toContain('payload["qualityUpdateFailure"]');
    expect(broadcastExtension).toContain("private var qualityUpdateEvidence: BroadcastQualityUpdateEvidence?");
    expect(broadcastExtension).toContain("qualityUpdateEvidence: qualityUpdateEvidence");
    expect(refreshLiveConfiguration).toContain("micEffectsChanged");
    expect(refreshLiveConfiguration).toContain("broadcastMixerChanged");
    expect(refreshLiveConfiguration).toContain("liveProcessingAudioEncoder?.updateLiveProcessing(");
    expect(refreshLiveConfiguration.indexOf("liveProcessingAudioEncoder == nil")).toBeLessThan(
      refreshLiveConfiguration.indexOf("applyManualVideoBitrateUpdate(")
    );
    expect(refreshLiveConfiguration).toContain("qualityUpdateEvidence = .applied(");
    expect(rejectLiveConfiguration).toContain("qualityUpdateEvidence = .failed(");
    expect(refreshLiveConfiguration).toContain("sanitizeError(error.localizedDescription)");
    expect(updateLiveProcessing).toContain("microphoneProcessor = BroadcastMicrophoneProcessor");
    expect(updateLiveProcessing).toContain("microphoneMonitor.updateConfiguration(micEffects)");
    expect(updateLiveProcessing).toContain("currentStats.updateMicEffectsConfiguration(micEffects)");
    expect(updateLiveProcessing).not.toContain("microphoneMonitor = BroadcastMicrophoneMonitor");
    expect(updateLiveProcessing).toContain("appGain = broadcastMixer.appAudio.effectiveVolume");
    expect(updateLiveProcessing).toContain("microphoneGain = broadcastMixer.mic.effectiveVolume");
  });

  it.skipIf(!swiftSdk)("executes correlated quality transaction settlement exactly once", () => {
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "mlc-quality-transaction-"));
    const mainSource = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "quality-transaction-test");
    const coordinator = swiftFunctionBlock(
      bridge,
      "struct LiveCasterQualityUpdateTransactionCoordinator"
    );
    const outerRecoveryPolicy = swiftFunctionBlock(
      bridge,
      "struct LiveCasterPersistedHandoffRecoveryPolicy"
    );
    const configurationRecoveryPolicy = swiftFunctionBlock(
      bridge,
      "struct LiveCasterPersistedConfigurationRecoveryPolicy"
    );

    try {
      writeFileSync(
        mainSource,
        `import Foundation

${outerRecoveryPolicy}

${configurationRecoveryPolicy}

${coordinator}

typealias Coordinator = LiveCasterQualityUpdateTransactionCoordinator<String>
var coordinator = Coordinator()
var settlementCount = 0
precondition(Coordinator.Outcome.applied(appliedTargetKbps: 4_500).persistedMetadataAction == .commitProposal)
precondition(Coordinator.Outcome.failed(
    message: "failed",
    appliedTargetKbps: 4_500
).persistedMetadataAction == .rollbackBaseline)
precondition(Coordinator.Outcome.timedOut.persistedMetadataAction == .preservePending)
precondition(Coordinator.Outcome.superseded.persistedMetadataAction == .preservePending)

@discardableResult
func record(
    _ settlement: Coordinator.Settlement?,
    expected: Coordinator.Outcome
) -> Coordinator.Settlement {
    guard let settlement else { preconditionFailure("missing settlement") }
    precondition(settlement.outcome == expected)
    settlementCount += 1
    return settlement
}

var committed = "baseline"
precondition(coordinator.begin(requestID: "success", handoffID: "handoff", value: "success-value") == nil)
precondition(coordinator.acknowledge(
    requestID: "success",
    handoffID: "handoff",
    status: "applied",
    appliedTargetKbps: 4_500,
    failure: "",
    isFresh: false
) == nil)
precondition(committed == "baseline")
precondition(coordinator.acknowledge(
    requestID: "success",
    handoffID: "stale-handoff",
    status: "applied",
    appliedTargetKbps: 4_500,
    failure: "",
    isFresh: true
) == nil)
let success = record(coordinator.acknowledge(
    requestID: "success",
    handoffID: "handoff",
    status: "applied",
    appliedTargetKbps: 4_500,
    failure: "",
    isFresh: true
), expected: .applied(appliedTargetKbps: 4_500))
committed = success.transaction.value
precondition(committed == "success-value")
precondition(coordinator.timeout(requestID: "success") == nil)

precondition(coordinator.begin(requestID: "failure", handoffID: "handoff", value: "must-not-commit") == nil)
_ = record(coordinator.acknowledge(
    requestID: "failure",
    handoffID: "handoff",
    status: "failed",
    appliedTargetKbps: 4_500,
    failure: "encoder rejected target",
    isFresh: true
), expected: .failed(message: "encoder rejected target", appliedTargetKbps: 4_500))
precondition(committed == "success-value")

precondition(coordinator.begin(requestID: "older", handoffID: "handoff", value: "older-value") == nil)
let superseded = record(
    coordinator.begin(requestID: "newer", handoffID: "handoff", value: "newer-value"),
    expected: .superseded
)
precondition(superseded.transaction.requestID == "older")
precondition(coordinator.acknowledge(
    requestID: "older",
    handoffID: "handoff",
    status: "applied",
    appliedTargetKbps: 4_000,
    failure: "",
    isFresh: true
) == nil)
let newer = record(coordinator.acknowledge(
    requestID: "newer",
    handoffID: "handoff",
    status: "applied",
    appliedTargetKbps: 5_000,
    failure: "",
    isFresh: true
), expected: .applied(appliedTargetKbps: 5_000))
committed = newer.transaction.value
precondition(committed == "newer-value")

let timeoutRequestID = "44444444-4444-4444-8444-444444444444"
let mismatchedRequestID = "55555555-5555-4555-8555-555555555555"
precondition(coordinator.begin(requestID: timeoutRequestID, handoffID: "handoff", value: "late-value") == nil)
var persistedProposal = "late-value"
let timedOut = record(coordinator.timeout(requestID: timeoutRequestID), expected: .timedOut)
if timedOut.outcome.persistedMetadataAction != .preservePending {
    persistedProposal = "baseline"
}
precondition(persistedProposal == "late-value")
precondition(coordinator.acknowledge(
    requestID: timeoutRequestID,
    handoffID: "handoff",
    status: "applied",
    appliedTargetKbps: 6_000,
    failure: "",
    isFresh: true
) == nil)
precondition(committed == "newer-value")
precondition(LiveCasterPersistedConfigurationRecoveryPolicy.configurationSource(
    configurationQualityUpdateRequestID: timeoutRequestID,
    hasQualityUpdateBaseline: true,
    runtimeQualityUpdateRequestID: timeoutRequestID,
    runtimeQualityUpdateStatus: "applied"
) == .proposed)
precondition(LiveCasterPersistedConfigurationRecoveryPolicy.configurationSource(
    configurationQualityUpdateRequestID: timeoutRequestID,
    hasQualityUpdateBaseline: true,
    runtimeQualityUpdateRequestID: timeoutRequestID,
    runtimeQualityUpdateStatus: "failed"
) == .baseline)
precondition(LiveCasterPersistedConfigurationRecoveryPolicy.configurationSource(
    configurationQualityUpdateRequestID: timeoutRequestID,
    hasQualityUpdateBaseline: true,
    runtimeQualityUpdateRequestID: mismatchedRequestID,
    runtimeQualityUpdateStatus: "applied"
) == .baseline)
precondition(LiveCasterPersistedConfigurationRecoveryPolicy.shouldFinalizeQualityUpdate(
    configurationQualityUpdateRequestID: timeoutRequestID,
    runtimeQualityUpdateRequestID: timeoutRequestID,
    runtimeQualityUpdateStatus: "applied"
))
precondition(!LiveCasterPersistedConfigurationRecoveryPolicy.shouldFinalizeQualityUpdate(
    configurationQualityUpdateRequestID: timeoutRequestID,
    runtimeQualityUpdateRequestID: mismatchedRequestID,
    runtimeQualityUpdateStatus: "applied"
))

let cancelled = Coordinator.Outcome.cancelled(code: "quality_update_cancelled", message: "teardown")
precondition(coordinator.begin(requestID: "teardown", handoffID: "handoff", value: "cancelled-value") == nil)
_ = record(coordinator.cancel(outcome: cancelled), expected: cancelled)
precondition(coordinator.cancel(outcome: cancelled) == nil)

enum StopPersistenceFailure: Error { case failed }
func persistStopControl(_ succeeds: Bool) throws {
    if !succeeds { throw StopPersistenceFailure.failed }
}
precondition(coordinator.begin(requestID: "stop-order", handoffID: "handoff", value: "pending-stop-value") == nil)
do {
    try persistStopControl(false)
    _ = coordinator.cancel(outcome: cancelled)
} catch {
    // A failed control write must leave the quality transaction untouched.
}
precondition(coordinator.hasPending)
_ = coordinator.cancel(outcome: cancelled)
precondition(settlementCount == 6)
print("ok")
`,
        "utf8"
      );
      const compile = spawnSync(
        "xcrun",
        ["--sdk", "macosx", "swiftc", "-sdk", swiftSdk, mainSource, "-o", executable],
        { encoding: "utf8" }
      );
      expect(compile.status, compile.stderr || compile.stdout).toBe(0);
      const execute = spawnSync(executable, [], { encoding: "utf8" });
      expect(execute.status, execute.stderr || execute.stdout).toBe(0);
      expect(execute.stdout.trim()).toBe("ok");
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it.skipIf(!swiftSdk)("executes the monotonic output-arrival frame-rate window arithmetic", () => {
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "mlc-video-encoder-stats-"));
    const mainSource = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "video-encoder-stats-test");
    const encodedFrame = swiftFunctionBlock(
      broadcastExtension,
      "struct BroadcastEncodedVideoFrame"
    );
    const encoderStats = swiftFunctionBlock(
      broadcastExtension,
      "struct BroadcastVideoEncoderStats"
    );

    writeFileSync(
      mainSource,
      `import Foundation

typealias CMTimeValue = Int64
typealias CMTimeScale = Int32
let kCMVideoCodecType_H264: FourCharCode = 0x61766331

${encodedFrame}

${encoderStats}

func frame(presentationTimeSeconds: Double, nominalFps: Double) -> BroadcastEncodedVideoFrame {
    let durationTimescale: CMTimeScale = 60_000
    let durationValue = CMTimeValue((Double(durationTimescale) / nominalFps).rounded())
    return BroadcastEncodedVideoFrame(
        presentationTimeSeconds: presentationTimeSeconds,
        durationSeconds: 1.0 / nominalFps,
        durationValue: durationValue,
        durationTimescale: durationTimescale,
        outputWidth: 1280,
        outputHeight: 720,
        outputCodecType: kCMVideoCodecType_H264,
        isKeyframe: false,
        byteCount: 1,
        parameterSets: [],
        avccPayload: Data([0x01]),
        annexBNALUnits: [Data([0x01])]
    )
}

func measuredStats(
    outputArrivalFps: Double,
    presentationFps: Double,
    nominalFps: Double,
    intervalCount: Int,
    arrivalStart: Double = 10_000
) -> BroadcastVideoEncoderStats {
    var stats = BroadcastVideoEncoderStats()
    stats.configureActiveEncoder(
        instanceID: "encoder",
        expectedFrameRate: nominalFps,
        hardwareVideoEncoderRequired: false,
        hardwareVideoEncoderVerified: false
    )
    for index in 0...intervalCount {
        stats.record(
            frame(
                presentationTimeSeconds: Double(index) / presentationFps,
                nominalFps: nominalFps
            ),
            encoderInstanceID: "encoder",
            outputArrivalTimeSeconds: arrivalStart + Double(index) / outputArrivalFps
        )
    }
    return stats
}

func measuredFps(_ stats: BroadcastVideoEncoderStats) -> Double {
    stats.asDictionary()["outputMeasuredFrameRate"] as? Double ?? 0
}

func measuredSampleCount(_ stats: BroadcastVideoEncoderStats) -> Int {
    stats.asDictionary()["outputMeasuredFrameIntervalSampleCount"] as? Int ?? 0
}

func cadenceMatchCount(_ stats: BroadcastVideoEncoderStats) -> Int {
    stats.asDictionary()["consecutiveOutputCadenceMatchCount"] as? Int ?? 0
}

let thirty = measuredStats(
    outputArrivalFps: 30,
    presentationFps: 30,
    nominalFps: 30,
    intervalCount: 90
)
precondition(abs(measuredFps(thirty) - 30) < 0.01)
precondition(measuredSampleCount(thirty) == 90)

let sixty = measuredStats(
    outputArrivalFps: 60,
    presentationFps: 60,
    nominalFps: 60,
    intervalCount: 180
)
precondition(abs(measuredFps(sixty) - 60) < 0.01)
precondition(measuredSampleCount(sixty) == 180)

let delayedCallbacks = measuredStats(
    outputArrivalFps: 24,
    presentationFps: 30,
    nominalFps: 30,
    intervalCount: 72
)
precondition(abs(measuredFps(delayedCallbacks) - 24) < 0.01)
precondition(measuredSampleCount(delayedCallbacks) == 72)
precondition(cadenceMatchCount(delayedCallbacks) == 72)

var reset = thirty
reset.configureActiveEncoder(
    instanceID: "replacement",
    expectedFrameRate: 30,
    hardwareVideoEncoderRequired: false,
    hardwareVideoEncoderVerified: false
)
precondition(measuredFps(reset) == 0)
precondition(measuredSampleCount(reset) == 0)

var nonMonotonic = BroadcastVideoEncoderStats()
nonMonotonic.configureActiveEncoder(
    instanceID: "encoder",
    expectedFrameRate: 30,
    hardwareVideoEncoderRequired: false,
    hardwareVideoEncoderVerified: false
)
nonMonotonic.record(
    frame(presentationTimeSeconds: 0, nominalFps: 30),
    encoderInstanceID: "encoder",
    outputArrivalTimeSeconds: 100
)
nonMonotonic.record(
    frame(presentationTimeSeconds: 1.0 / 30, nominalFps: 30),
    encoderInstanceID: "encoder",
    outputArrivalTimeSeconds: 100 + 1.0 / 30
)
nonMonotonic.record(
    frame(presentationTimeSeconds: 2.0 / 30, nominalFps: 30),
    encoderInstanceID: "encoder",
    outputArrivalTimeSeconds: 100 + 1.0 / 30
)
precondition(measuredFps(nonMonotonic) == 0)
precondition(measuredSampleCount(nonMonotonic) == 0)
precondition(cadenceMatchCount(nonMonotonic) == 2)

var presentationDiscontinuity = BroadcastVideoEncoderStats()
presentationDiscontinuity.configureActiveEncoder(
    instanceID: "encoder",
    expectedFrameRate: 30,
    hardwareVideoEncoderRequired: false,
    hardwareVideoEncoderVerified: false
)
presentationDiscontinuity.record(
    frame(presentationTimeSeconds: 0, nominalFps: 30),
    encoderInstanceID: "encoder",
    outputArrivalTimeSeconds: 200
)
presentationDiscontinuity.record(
    frame(presentationTimeSeconds: 1.0 / 30, nominalFps: 30),
    encoderInstanceID: "encoder",
    outputArrivalTimeSeconds: 200 + 1.0 / 30
)
presentationDiscontinuity.record(
    frame(presentationTimeSeconds: 1.0 / 30, nominalFps: 30),
    encoderInstanceID: "encoder",
    outputArrivalTimeSeconds: 200 + 2.0 / 30
)
precondition(abs(measuredFps(presentationDiscontinuity) - 30) < 0.01)
precondition(measuredSampleCount(presentationDiscontinuity) == 2)
precondition(cadenceMatchCount(presentationDiscontinuity) == 0)

var nonFinite = thirty
nonFinite.record(
    frame(presentationTimeSeconds: 91.0 / 30, nominalFps: 30),
    encoderInstanceID: "encoder",
    outputArrivalTimeSeconds: .infinity
)
precondition(measuredFps(nonFinite) == 0)
precondition(measuredSampleCount(nonFinite) == 0)

let pruned = measuredStats(
    outputArrivalFps: 30,
    presentationFps: 30,
    nominalFps: 30,
    intervalCount: 300
)
precondition(abs(measuredFps(pruned) - 30) < 0.01)
precondition((149...151).contains(measuredSampleCount(pruned)))

func hardwareEvidenceStats(verified: Bool) -> BroadcastVideoEncoderStats {
    var stats = BroadcastVideoEncoderStats()
    stats.configureActiveEncoder(
        instanceID: "hardware",
        expectedFrameRate: 30,
        hardwareVideoEncoderRequired: true,
        hardwareVideoEncoderVerified: verified
    )
    for index in 0...2 {
        stats.record(
            frame(presentationTimeSeconds: Double(index) / 30, nominalFps: 30),
            encoderInstanceID: "hardware",
            outputArrivalTimeSeconds: 300 + Double(index) / 30
        )
    }
    return stats
}
precondition(!hardwareEvidenceStats(verified: false).activeEncoderInstanceVerified)
precondition(hardwareEvidenceStats(verified: true).activeEncoderInstanceVerified)
print("ok")
`
    );

    try {
      const compile = spawnSync(
        "xcrun",
        [
          "swiftc",
          "-sdk",
          swiftSdk,
          "ios/MobileLiveCasterBroadcastUpload/LiveVideoBitrateTracker.swift",
          mainSource,
          "-o",
          executable
        ],
        { encoding: "utf8" }
      );
      expect(compile.status, compile.stderr || compile.stdout).toBe(0);

      const run = spawnSync(executable, [], { encoding: "utf8" });
      expect(run.status, run.stderr || run.stdout).toBe(0);
      expect(run.stdout.trim()).toBe("ok");
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });
  it("waits for exact ReplayKit scene-apply evidence before resolving live updates", () => {
    const updateScene = swiftFunctionBlock(bridge, "func updateScene(");
    const applyRuntime = swiftFunctionBlock(bridge, "private func applyRuntimeStateLocked(");
    const saveConfigurationMetadata = swiftFunctionBlock(
      bridge,
      "func saveConfigurationMetadata("
    );
    const refreshLiveConfiguration = swiftFunctionBlock(
      broadcastExtension,
      "private func refreshSceneCompositorIfNeeded()"
    );
    const sceneSummary = swiftFunctionBlock(
      broadcastExtension,
      "struct BroadcastSceneCompositionSummary"
    );

    expect(updateScene).toContain("saveSceneMetadataPreservingPendingQualityUpdate(");
    expect(updateScene).toContain("sceneUpdateTransactions.begin(");
    expect(updateScene).toContain("scheduleSceneUpdateTimeoutLocked(");
    expect(updateScene).toContain("return");
    expect(saveConfigurationMetadata).toContain("preservedRenderGraphUpdatedAt");
    expect(saveConfigurationMetadata).toContain(
      "renderGraphUpdatedAt: preservedRenderGraphUpdatedAt"
    );
    expect(applyRuntime).toContain("sceneUpdateTransactions.acknowledge(");
    expect(applyRuntime).toContain('sceneComposition.doubleValue("activeRenderGraphUpdatedAt")');
    expect(applyRuntime).toContain('sceneComposition.doubleValue("rejectedRenderGraphUpdatedAt")');
    expect(refreshLiveConfiguration).toContain("guard !candidate.summary.parseFailed else");
    expect(refreshLiveConfiguration).toContain("recordRejectedLiveConfigurationUpdate(");
    expect(sceneSummary).toContain('"activeRenderGraphUpdatedAt": activeRenderGraphUpdatedAt');
    expect(sceneSummary).toContain('"rejectedRenderGraphUpdatedAt": rejectedRenderGraphUpdatedAt');
    expect(sceneSummary).toContain('"liveRenderGraphUpdateFailure": liveRenderGraphUpdateFailure');
    for (const liveCaster of [iosLiveCaster, androidLiveCaster]) {
      expect(liveCaster).toContain(
        "liveRenderGraphReloadCount: runtime.composition?.liveRenderGraphReloadCount ?? 0"
      );
      expect(liveCaster).toContain(
        "activeRenderGraphUpdatedAt: runtime.composition?.activeRenderGraphUpdatedAt ?? 0"
      );
    }
  });

  it.skipIf(!swiftSdk)("correlates scene acknowledgements by handoff and exact update time", () => {
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "mlc-scene-transaction-"));
    const mainSource = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "scene-transaction-test");
    const coordinator = swiftFunctionBlock(
      bridge,
      "struct LiveCasterSceneUpdateTransactionCoordinator"
    );

    try {
      writeFileSync(
        mainSource,
        `import Foundation

${coordinator}

var applied = LiveCasterSceneUpdateTransactionCoordinator<String>()
precondition(applied.begin(renderGraphUpdatedAt: 101, handoffID: "handoff-a", value: "first") == nil)
precondition(applied.acknowledge(
    activeRenderGraphUpdatedAt: 101,
    rejectedRenderGraphUpdatedAt: 0,
    handoffID: "handoff-b",
    failure: "",
    isFresh: true
) == nil)
precondition(applied.acknowledge(
    activeRenderGraphUpdatedAt: 101,
    rejectedRenderGraphUpdatedAt: 0,
    handoffID: "handoff-a",
    failure: "",
    isFresh: false
) == nil)
let appliedSettlement = applied.acknowledge(
    activeRenderGraphUpdatedAt: 101,
    rejectedRenderGraphUpdatedAt: 0,
    handoffID: "handoff-a",
    failure: "",
    isFresh: true
)
precondition(appliedSettlement?.outcome == .applied)
precondition(appliedSettlement?.transaction.value == "first")

var rejected = LiveCasterSceneUpdateTransactionCoordinator<String>()
_ = rejected.begin(renderGraphUpdatedAt: 202, handoffID: "handoff-a", value: "second")
let rejectedSettlement = rejected.acknowledge(
    activeRenderGraphUpdatedAt: 101,
    rejectedRenderGraphUpdatedAt: 202,
    handoffID: "handoff-a",
    failure: "invalid graph",
    isFresh: true
)
guard case .failed(let failure)? = rejectedSettlement?.outcome else { fatalError("missing failure") }
precondition(failure == "invalid graph")

var superseded = LiveCasterSceneUpdateTransactionCoordinator<String>()
_ = superseded.begin(renderGraphUpdatedAt: 301, handoffID: "handoff-a", value: "old")
let oldSettlement = superseded.begin(renderGraphUpdatedAt: 302, handoffID: "handoff-a", value: "new")
precondition(oldSettlement?.outcome == .superseded)
precondition(superseded.timeout(renderGraphUpdatedAt: 301) == nil)
precondition(superseded.timeout(renderGraphUpdatedAt: 302)?.outcome == .timedOut)
print("ok")
`,
        "utf8"
      );
      const compile = spawnSync(
        "xcrun",
        ["--sdk", "macosx", "swiftc", "-sdk", swiftSdk, mainSource, "-o", executable],
        { encoding: "utf8" }
      );
      expect(compile.status, compile.stderr || compile.stdout).toBe(0);
      const execute = spawnSync(executable, [], { encoding: "utf8" });
      expect(execute.status, execute.stderr || execute.stdout).toBe(0);
      expect(execute.stdout.trim()).toBe("ok");
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it("propagates one freshness evaluation to ACK gating and the native runtime map", () => {
    const applyRuntime = swiftFunctionBlock(bridge, "private func applyRuntimeStateLocked(");
    const runtimeMapCall = applyRuntime.slice(
      applyRuntime.indexOf("nativeRuntime = Self.nativeRuntimeMap("),
      applyRuntime.indexOf("publishSessionID: publishSessionIDLocked(for: runtimeState)")
    );

    expect(runtimeMapCall).toContain("stale: !runtimeStateFresh,");
    expect(applyRuntime).not.toMatch(/\bstale:\s*(?:false|true)\b/u);
    // ACK と stale 表示が境界時刻で食い違わないよう、判定は 1 回だけ行う
    expect(applyRuntime.match(/Self\.isRuntimeStateFresh\(/gu)).toHaveLength(1);
    expect(applyRuntime.match(/isFresh: runtimeStateFresh\b/gu)).toHaveLength(2);
    expect(bridge).not.toMatch(/\bstale:\s*false\b/u);
  });

  it.skipIf(!swiftSdk)("fails closed on stale, non-finite, and future runtime telemetry", () => {
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "mlc-runtime-freshness-"));
    const mainSource = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "runtime-freshness-test");
    const constants = [
      "broadcastRuntimeStateStaleMillis",
      "broadcastRuntimeStateFutureSkewMillis"
    ].map((name) => {
      const declaration = bridge.match(new RegExp(`^private let ${name}: Double = [\\d_]+$`, "mu"));
      expect(declaration, `missing constant: ${name}`).not.toBeNull();
      return declaration[0];
    });
    const accessors = [
      "func dictionaryValue(_ key: String)",
      "func stringValue(_ key: String",
      "func intValue(_ key: String",
      "func boolValue(_ key: String",
      "func doubleValue(_ key: String"
    ].map((signature) => swiftFunctionBlock(bridge, signature));
    const hostFunctions = [
      "private static func isRuntimeStateFresh(",
      "private static func nativeEncoderProbeMap("
    ].map((signature) => swiftFunctionBlock(bridge, signature).replace("private static", "static"));

    try {
      writeFileSync(
        mainSource,
        `import Foundation

${constants.join("\n")}

${swiftFunctionBlock(bridge, "enum LiveCasterStatus: String")}

extension Dictionary where Key == String, Value == Any {
${accessors.join("\n\n")}
}

enum Host {
${hostFunctions.join("\n\n")}
}

let now: Double = 1_800_000_000_000

func fresh(_ updatedAt: Any?) -> Bool {
    var runtimeState: [String: Any] = [:]
    if let updatedAt {
        runtimeState["updatedAt"] = updatedAt
    }
    return Host.isRuntimeStateFresh(runtimeState, nowMillis: now)
}

precondition(fresh(now), "current sample")
precondition(fresh(now - 10_000), "stale boundary is inclusive")
precondition(!fresh(now - 10_001), "older than the stale window")
precondition(fresh(now + 5_000), "future skew boundary is inclusive")
precondition(!fresh(now + 5_001), "beyond the future skew")
precondition(!fresh(now + 86_400_000), "far future")
precondition(!fresh(nil), "missing updatedAt")
precondition(!fresh(0), "zero updatedAt")
precondition(!fresh(-1), "negative updatedAt")
precondition(!fresh(Double.nan), "NaN")
precondition(!fresh(Double.infinity), "+Infinity")
precondition(!fresh(-Double.infinity), "-Infinity")
precondition(!fresh("nan"), "NaN string")
precondition(!fresh("inf"), "Infinity string")
precondition(!fresh("not-a-number"), "unparseable string")
precondition(fresh(String(Int(now))), "numeric string")

// 既定の nowMillis は壁時計を使う
precondition(Host.isRuntimeStateFresh(["updatedAt": Date().timeIntervalSince1970 * 1_000]))
precondition(!Host.isRuntimeStateFresh(["updatedAt": Date().timeIntervalSince1970 * 1_000 - 60_000]))

let videoEncoder: [String: Any] = [
    "backend": "videotoolbox-h264",
    "activeEncoderInstanceVerified": true,
    "hardwareVideoEncoderRequired": true,
    "hardwareVideoEncoderVerified": true,
    "outputFormatIsH264": true,
    "outputNominalFrameRate": 30,
    "sessionExpectedFrameRate": 30,
    "consecutiveOutputCadenceMatchCount": 2,
    "encodedFrames": 90,
    "outputWidth": 1280,
    "outputHeight": 720
]
let audioEncoder: [String: Any] = [
    "backend": "audiotoolbox-aac",
    "activeEncoderInstanceVerified": true,
    "encodedFrames": 140,
    "sampleRate": 48_000,
    "channelCount": 2
]
let sceneComposition: [String: Any] = [
    "live2dRendererStatus": "ready",
    "live2dSdkAvailable": true,
    "live2dRenderedSourceCount": 1,
    "live2dRenderMissingCount": 0
]

func downstream(updatedAt: Double) -> (probe: [String: Any], live2d: [String: Any]) {
    let runtimeState: [String: Any] = ["status": "live", "updatedAt": updatedAt]
    let stale = !Host.isRuntimeStateFresh(runtimeState, nowMillis: now)
    return (
        Host.nativeEncoderProbeMap(
            runtimeState,
            videoEncoder: videoEncoder,
            audioEncoder: audioEncoder,
            stale: stale
        ),
        LiveCasterLive2DRendererEvidencePolicy.compositionFields(
            sceneComposition: sceneComposition,
            sourceCount: 1,
            stale: stale
        )
    )
}

let current = downstream(updatedAt: now - 1_000)
precondition(current.probe["status"] as? String == "pass")
precondition(current.probe["activeEncoderInstancesVerified"] as? Bool == true)
precondition(current.live2d["live2dRendererStatus"] as? String == "ready")
precondition(current.live2d["live2dRenderedSourceCount"] as? Int == 1)

for updatedAt in [now - 60_000, now + 60_000, Double.infinity] {
    let rejected = downstream(updatedAt: updatedAt)
    precondition(rejected.probe["status"] as? String == "unknown")
    precondition(rejected.probe["activeEncoderInstancesVerified"] as? Bool == false)
    precondition(rejected.probe["message"] as? String == "The iOS encoder output-format evidence is stale.")
    precondition(rejected.live2d["live2dRendererStatus"] as? String == "unavailable")
    precondition(rejected.live2d["live2dSdkAvailable"] as? Bool == false)
    precondition(rejected.live2d["live2dRenderedSourceCount"] as? Int == 0)
    precondition(rejected.live2d["live2dRenderMissingCount"] as? Int == 1)
}
print("ok")
`,
        "utf8"
      );
      const compile = spawnSync(
        "xcrun",
        [
          "--sdk",
          "macosx",
          "swiftc",
          "-sdk",
          swiftSdk,
          "ios/MobileLiveCaster/LiveCasterLive2DRendererEvidencePolicy.swift",
          mainSource,
          "-o",
          executable
        ],
        { encoding: "utf8" }
      );
      expect(compile.status, compile.stderr || compile.stdout).toBe(0);
      const execute = spawnSync(executable, [], { encoding: "utf8" });
      expect(execute.status, execute.stderr || execute.stdout).toBe(0);
      expect(execute.stdout.trim()).toBe("ok");
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  }, 60_000);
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
