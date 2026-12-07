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

describe("iOS encoder terminal failure policy", () => {
  it.skipIf(!swiftSdk)("executes independent thresholds, reset, and one-shot terminal decisions", () => {
    const workspace = resolve(import.meta.dirname, "..");
    const policySource = join(
      workspace,
      "ios/MobileLiveCasterBroadcastUpload/BroadcastEncoderFailurePolicy.swift",
    );
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "mobile-live-caster-encoder-failure-"));
    const mainSource = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "encoder-failure-tests");

    writeFileSync(
      mainSource,
      `import Foundation

func require(_ condition: @autoclosure () -> Bool, _ message: String) {
    if !condition() { fputs("FAILED: \\(message)\\n", stderr); exit(1) }
}

var policy = BroadcastEncoderFailurePolicy(consecutiveFailureLimit: 3)
let videoFirst = policy.recordFailure(.video, immediate: false, reason: "temporary-video")
let videoSecond = policy.recordFailure(.video, immediate: false, reason: "temporary-video")
require(!videoFirst.shouldStop && !videoSecond.shouldStop, "transient video failures must use the threshold")
require(policy.snapshot.videoConsecutiveFailureCount == 2, "video counter must advance independently")

_ = policy.recordFailure(.audio, immediate: false, reason: "temporary-audio")
require(policy.snapshot.audioConsecutiveFailureCount == 1, "audio counter must be independent")
policy.recordSuccess(.video)
require(policy.snapshot.videoConsecutiveFailureCount == 0, "video output must reset only video failures")
require(policy.snapshot.audioConsecutiveFailureCount == 1, "video output must not reset audio failures")

let audioSecond = policy.recordFailure(.audio, immediate: false, reason: "temporary-audio")
let audioThird = policy.recordFailure(.audio, immediate: false, reason: "temporary-audio")
require(!audioSecond.shouldStop && audioThird.shouldStop, "third consecutive audio failure must stop")
require(policy.snapshot.terminalFailureCount == 1, "terminal decision must be retained once")
let duplicateTerminal = policy.recordFailure(.video, immediate: true, reason: "duplicate")
require(!duplicateTerminal.shouldStop, "terminal decision must be one shot")

policy.reset()
let controlReason = "fatal" + String(UnicodeScalar(7)!) + "-session"
let immediate = policy.recordFailure(.video, immediate: true, reason: controlReason)
require(immediate.shouldStop && immediate.immediate, "session failures must stop immediately")
require(immediate.reason == "fatal -session", "failure reason must remove control characters")
policy.resetTransientFailures()
require(policy.snapshot.videoConsecutiveFailureCount == 0, "discontinuity reset must clear transient counts")
require(policy.snapshot.terminalFailureIssued, "transient reset must not erase a terminal decision")
print("iOS encoder terminal failure policy tests passed")
`,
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
          policySource,
          mainSource,
          "-o",
          executable,
        ],
        { encoding: "utf8" },
      );
      expect(compilation.status, compilation.stderr || compilation.stdout).toBe(0);
      const execution = spawnSync(executable, [], { encoding: "utf8" });
      expect(execution.status, execution.stderr || execution.stdout).toBe(0);
      expect(execution.stdout).toContain("iOS encoder terminal failure policy tests passed");
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it("keeps policy, asynchronous VideoToolbox failures, telemetry, and target wiring together", () => {
    const handler = readFileSync("ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift", "utf8");
    const bridge = readFileSync("ios/MobileLiveCaster/LiveCasterBridge.swift", "utf8");
    const project = readFileSync("ios/MobileLiveCaster.xcodeproj/project.pbxproj", "utf8");

    expect(project).toContain("BroadcastEncoderFailurePolicy.swift in Sources");
    expect(handler).toContain("private var encoderFailurePolicy = BroadcastEncoderFailurePolicy()");
    expect(handler).toContain("onOutputFailure(.encodeFailed(status))");
    expect(handler).toContain("self?.recordEncoderOutputSuccess(.video)");
    expect(handler).toContain("self?.recordEncoderOutputSuccess(.audio)");
    expect(handler).toContain("error.requiresImmediateFailClosed");
    expect(handler).toContain("failForTerminalPublisherFailure(terminalMessage)");
    expect(handler).toContain('"encoderFailurePolicy": encoderFailurePolicy.asDictionary()');
    expect(bridge).toContain('let encoderFailurePolicy = stats.dictionaryValue("encoderFailurePolicy")');
    expect(bridge).toContain(
      '"videoConsecutiveFailureCount": encoderFailurePolicy.intValue("videoConsecutiveFailureCount")',
    );
    expect(bridge).toContain(
      '"terminalFailureIssued": encoderFailurePolicy.boolValue("terminalFailureIssued")',
    );
    expect(bridge).toContain('encoderFailurePolicy.stringValue("lastFailureReason")');
  });
});
