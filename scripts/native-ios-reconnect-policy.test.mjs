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

describe("iOS RTMP reconnect policy", () => {
  it.skipIf(!swiftSdk)(
    "bounds retries and preserves the intended session counters",
    () => {
      const workspace = resolve(import.meta.dirname, "..");
      const policySource = join(
        workspace,
        "ios/MobileLiveCasterBroadcastUpload/BroadcastRTMPReconnectPolicy.swift",
      );
      const temporaryDirectory = mkdtempSync(
        join(tmpdir(), "mobile-live-caster-reconnect-"),
      );
      const mainSource = join(temporaryDirectory, "main.swift");
      const executable = join(temporaryDirectory, "reconnect-policy-tests");

      writeFileSync(
        mainSource,
        `import Foundation

func require(_ condition: @autoclosure () -> Bool, _ message: String) {
    if !condition() {
        fputs("FAILED: \\(message)\\n", stderr)
        exit(1)
    }
}

func requireDecision(
    _ decision: BroadcastRTMPReconnectDecision,
    action: BroadcastRTMPReconnectAction,
    attempt: Int,
    delayMilliseconds: Int,
    cumulativeReconnectCount: Int,
    _ message: String
) {
    let expected = BroadcastRTMPReconnectDecision(
        action: action,
        attempt: attempt,
        maxAttempts: 5,
        delayMilliseconds: delayMilliseconds,
        cumulativeReconnectCount: cumulativeReconnectCount
    )
    require(decision == expected, "\\(message): expected \\(expected), got \\(decision)")
}

do {
    var policy = BroadcastRTMPReconnectPolicy()
    policy.beginSession()
    let firstPlan = policy.recordConnectionFailure()
    requireDecision(
        firstPlan,
        action: .reconnect,
        attempt: 1,
        delayMilliseconds: 1_500,
        cumulativeReconnectCount: 0,
        "first failure plan"
    )
    requireDecision(
        policy.recordReconnectTransportStarted(firstPlan.attempt),
        action: .reconnect,
        attempt: 1,
        delayMilliseconds: 0,
        cumulativeReconnectCount: 1,
        "first attempt start"
    )
    policy.recordPublishSuccess()
    let secondPlan = policy.recordConnectionFailure()
    requireDecision(
        secondPlan,
        action: .reconnect,
        attempt: 1,
        delayMilliseconds: 1_500,
        cumulativeReconnectCount: 1,
        "failure after publish success plan"
    )
    requireDecision(
        policy.recordReconnectTransportStarted(secondPlan.attempt),
        action: .reconnect,
        attempt: 1,
        delayMilliseconds: 0,
        cumulativeReconnectCount: 2,
        "attempt after publish success"
    )
}

do {
    var policy = BroadcastRTMPReconnectPolicy()
    policy.beginSession()
    let delays = [1_500, 3_000, 6_000, 12_000, 15_000]
    for (index, delay) in delays.enumerated() {
        let plan = policy.recordConnectionFailure()
        requireDecision(
            plan,
            action: .reconnect,
            attempt: index + 1,
            delayMilliseconds: delay,
            cumulativeReconnectCount: index,
            "scheduled reconnect \\(index + 1)"
        )
        requireDecision(
            policy.recordReconnectTransportStarted(plan.attempt),
            action: .reconnect,
            attempt: index + 1,
            delayMilliseconds: 0,
            cumulativeReconnectCount: index + 1,
            "started reconnect \\(index + 1)"
        )
    }
    requireDecision(
        policy.recordConnectionFailure(),
        action: .fail,
        attempt: 6,
        delayMilliseconds: 0,
        cumulativeReconnectCount: 5,
        "sixth consecutive failure"
    )
}

do {
    var policy = BroadcastRTMPReconnectPolicy()
    policy.beginSession()
    var plan = policy.recordConnectionFailure()
    _ = policy.recordReconnectTransportStarted(plan.attempt)
    policy.recordPublishSuccess()
    plan = policy.recordConnectionFailure()
    _ = policy.recordReconnectTransportStarted(plan.attempt)
    policy.recordPublishSuccess()
    plan = policy.recordConnectionFailure()
    requireDecision(
        policy.recordReconnectTransportStarted(plan.attempt),
        action: .reconnect,
        attempt: 1,
        delayMilliseconds: 0,
        cumulativeReconnectCount: 3,
        "cumulative reconnect count after multiple successes"
    )
}

do {
    var policy = BroadcastRTMPReconnectPolicy()
    policy.beginSession()
    let firstPlan = policy.recordConnectionFailure()
    _ = policy.recordReconnectTransportStarted(firstPlan.attempt)
    policy.stop()
    requireDecision(
        policy.recordConnectionFailure(),
        action: .none,
        attempt: 1,
        delayMilliseconds: 0,
        cumulativeReconnectCount: 1,
        "failure after stop"
    )
    policy.beginSession()
    requireDecision(
        policy.recordConnectionFailure(),
        action: .reconnect,
        attempt: 1,
        delayMilliseconds: 1_500,
        cumulativeReconnectCount: 0,
        "new session reset"
    )
}

do {
    var policy = BroadcastRTMPReconnectPolicy()
    policy.beginSession()
    policy.recordNetworkStatus(.unavailable)
    require(policy.isWaitingForNetwork, "unavailable path enters network wait")
    requireDecision(
        policy.recordConnectionFailure(),
        action: .waitForNetwork,
        attempt: 0,
        delayMilliseconds: 0,
        cumulativeReconnectCount: 0,
        "offline failure does not consume retry budget"
    )
    requireDecision(
        policy.recordConnectionFailure(),
        action: .waitForNetwork,
        attempt: 0,
        delayMilliseconds: 0,
        cumulativeReconnectCount: 0,
        "repeated offline failure remains coalesced"
    )
    policy.recordNetworkStatus(.available)
    let recoveryPlan = policy.recordNetworkRecovery()
    requireDecision(
        recoveryPlan,
        action: .reconnect,
        attempt: 1,
        delayMilliseconds: 0,
        cumulativeReconnectCount: 0,
        "network recovery plans one reconnect"
    )
    requireDecision(
        policy.recordReconnectTransportStarted(recoveryPlan.attempt),
        action: .reconnect,
        attempt: 1,
        delayMilliseconds: 0,
        cumulativeReconnectCount: 1,
        "network recovery consumes budget only when transport starts"
    )
}

do {
    var policy = BroadcastRTMPReconnectPolicy()
    policy.beginSession()
    let stalePlan = policy.recordConnectionFailure()
    policy.recordNetworkStatus(.unavailable)
    requireDecision(
        policy.recordReconnectTransportStarted(stalePlan.attempt),
        action: .none,
        attempt: 0,
        delayMilliseconds: 0,
        cumulativeReconnectCount: 0,
        "offline transition invalidates a scheduled attempt"
    )
    policy.recordNetworkStatus(.limited)
    let limitedRecovery = policy.recordNetworkRecovery()
    requireDecision(
        limitedRecovery,
        action: .reconnect,
        attempt: 1,
        delayMilliseconds: 1_500,
        cumulativeReconnectCount: 0,
        "limited path resumes bounded retries without indefinite waiting"
    )
}

do {
    var policy = BroadcastRTMPReconnectPolicy()
    policy.beginSession()
    for _ in 0..<5 {
        let plan = policy.recordConnectionFailure()
        _ = policy.recordReconnectTransportStarted(plan.attempt)
    }
    policy.recordNetworkStatus(.unavailable)
    requireDecision(
        policy.recordConnectionFailure(),
        action: .waitForNetwork,
        attempt: 5,
        delayMilliseconds: 0,
        cumulativeReconnectCount: 5,
        "offline failure after final attempt waits for path evidence"
    )
    policy.recordNetworkStatus(.available)
    requireDecision(
        policy.recordNetworkRecovery(),
        action: .fail,
        attempt: 6,
        delayMilliseconds: 0,
        cumulativeReconnectCount: 5,
        "recovery after exhausted budget fails deterministically"
    )
    policy.recordNetworkStatus(.unavailable)
    require(!policy.isWaitingForNetwork, "offline cannot replace a terminal failure")
    policy.recordNetworkStatus(.available)
    requireDecision(
        policy.recordNetworkRecovery(),
        action: .none,
        attempt: 5,
        delayMilliseconds: 0,
        cumulativeReconnectCount: 5,
        "online cannot restart a terminal session"
    )
    requireDecision(
        policy.recordConnectionFailure(),
        action: .none,
        attempt: 5,
        delayMilliseconds: 0,
        cumulativeReconnectCount: 5,
        "late failures cannot spend a terminal retry budget"
    )
}

print("iOS RTMP reconnect policy behavioral tests passed")
`,
        "utf8",
      );

      try {
        const compilation = spawnSync(
          "xcrun",
          [
            "--sdk",
            "macosx",
            "swiftc",
            "-sdk",
            swiftSdk,
            policySource,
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
          "iOS RTMP reconnect policy behavioral tests passed",
        );
      } finally {
        rmSync(temporaryDirectory, { recursive: true, force: true });
      }
    },
  );

  it("compiles the policy in the Broadcast Upload Extension target only", () => {
    const project = readFileSync(
      "ios/MobileLiveCaster.xcodeproj/project.pbxproj",
      "utf8",
    );
    const hostSources =
      project.match(
        /13B07F871A680F5B00A75B9A \/\* Sources \*\/ = \{[\s\S]*?\n\t\t\};/,
      )?.[0] ?? "";
    const extensionSources =
      project.match(
        /B10000000000000000000009 \/\* Sources \*\/ = \{[\s\S]*?\n\t\t\};/,
      )?.[0] ?? "";

    expect(hostSources).not.toContain("BroadcastRTMPReconnectPolicy.swift");
    expect(extensionSources).toContain(
      "BroadcastRTMPReconnectPolicy.swift in Sources",
    );
    expect(project.match(/C50000000000000000000001/g)).toHaveLength(2);
  });
});
