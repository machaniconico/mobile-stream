import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const swiftSdkLookup =
  process.platform === "darwin"
    ? spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], { encoding: "utf8" })
    : { status: 1, stdout: "" };
const swiftSdk = swiftSdkLookup.status === 0 ? swiftSdkLookup.stdout.trim() : "";

describe("iOS media continuity state machine", () => {
  it.skipIf(!swiftSdk)("executes tracker and heartbeat-generation transitions with an injected clock", () => {
    const workspace = resolve(import.meta.dirname, "..");
    const trackerSource = join(
      workspace,
      "ios/MobileLiveCasterBroadcastUpload/MediaContinuityTracker.swift",
    );
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "mobile-live-caster-continuity-"));
    const mainSource = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "continuity-tests");

    writeFileSync(
      mainSource,
      `import Foundation

func require(_ condition: @autoclosure () -> Bool, _ message: String) {
    if !condition() {
        fputs("FAILED: \\(message)\\n", stderr)
        exit(1)
    }
}

final class TestClock {
    var uptime = 0.0
    var wallMs = 1_780_000_000_000.0

    func advance(milliseconds: Int) {
        uptime += Double(milliseconds) / 1000
        wallMs += Double(milliseconds)
    }
}

func makeTracker(_ clock: TestClock) -> BroadcastMediaContinuityTracker {
    BroadcastMediaContinuityTracker(
        stallThresholdMs: 5_000,
        uptime: { clock.uptime },
        wallClockMs: { clock.wallMs }
    )
}

func continuity(
    status: String,
    videoStalled: Bool = false,
    audioStalled: Bool = false,
    videoDurationMs: Int = 0,
    audioDurationMs: Int = 0
) -> BroadcastMediaContinuitySnapshot {
    BroadcastMediaContinuitySnapshot(
        status: status,
        videoStalled: videoStalled,
        audioStalled: audioStalled,
        videoLastAdvancedAt: 0,
        audioLastAdvancedAt: 0,
        videoStallDurationMs: videoDurationMs,
        audioStallDurationMs: audioDurationMs,
        videoStallCount: videoStalled ? 1 : 0,
        audioStallCount: audioStalled ? 1 : 0,
        maxVideoStallDurationMs: videoDurationMs,
        maxAudioStallDurationMs: audioDurationMs,
        stallThresholdMs: 5_000
    )
}

do {
    let clock = TestClock()
    var tracker = makeTracker(clock)
    tracker.reset()
    require(tracker.record(videoMessages: 1, audioMessages: 1, active: true).status == "warming-up", "publish must warm up")
    clock.advance(milliseconds: 5_000)
    let stalled = tracker.record(videoMessages: 1, audioMessages: 1, active: true)
    require(stalled.status == "both-stalled", "total wedge must stall both channels")
    require(stalled.videoStallCount == 1 && stalled.audioStallCount == 1, "stall transitions must count once")
    clock.advance(milliseconds: 2_000)
    let videoRecovered = tracker.record(videoMessages: 2, audioMessages: 1, active: true)
    require(videoRecovered.status == "audio-stalled", "video recovery must retain the audio stall")
    require(videoRecovered.maxAudioStallDurationMs == 7_000, "maximum audio stall must keep growing")
}

do {
    let clock = TestClock()
    var tracker = makeTracker(clock)
    tracker.reset()
    tracker.record(videoMessages: 100, audioMessages: 100, active: true)
    clock.advance(milliseconds: 12_000)
    let paused = tracker.record(videoMessages: 100, audioMessages: 100, active: false)
    require(paused.status == "inactive", "pause/reconnect must disable current stalls")
    require(paused.videoStallCount == 0 && paused.audioStallCount == 0, "pause must not invent incidents")
    clock.advance(milliseconds: 8_000)
    let resumed = tracker.record(videoMessages: 1, audioMessages: 1, active: true)
    require(resumed.status == "warming-up", "resume and counter reset must create a new baseline")
    require(resumed.videoStallCount == 0 && resumed.audioStallCount == 0, "counter reset must not create incidents")
}

do {
    let clock = TestClock()
    var tracker = makeTracker(clock)
    tracker.reset()
    tracker.record(videoMessages: 5, audioMessages: 5, active: true)
    clock.advance(milliseconds: 6_000)
    tracker.record(videoMessages: 5, audioMessages: 5, active: true)
    clock.advance(milliseconds: 14_000)
    let finalSample = tracker.record(videoMessages: 5, audioMessages: 5, active: true)
    require(finalSample.maxVideoStallDurationMs == 20_000, "final sample must extend video maximum")
    require(finalSample.maxAudioStallDurationMs == 20_000, "final sample must extend audio maximum")

    tracker.reset()
    let newSession = tracker.record(videoMessages: nil, audioMessages: nil, active: false)
    require(newSession.videoStallCount == 0 && newSession.audioStallCount == 0, "new session must clear incidents")
}

do {
    let clock = TestClock()
    var tracker = makeTracker(clock)
    tracker.reset()
    _ = tracker.record(videoMessages: 1, audioMessages: 0, active: true)
    clock.advance(milliseconds: 4_999)
    let warming = tracker.record(videoMessages: 2, audioMessages: 0, active: true)
    require(warming.status == "warming-up", "a missing audio track must retain 4,999ms of warm-up")
    require(!warming.audioStalled && warming.audioStallDurationMs == 4_999, "audio must not stall before the threshold")
    require(warming.audioStallCount == 0, "warm-up must not create an incident")

    clock.advance(milliseconds: 1)
    let stalled = tracker.record(videoMessages: 3, audioMessages: 0, active: true)
    require(stalled.status == "audio-stalled" && stalled.audioStalled, "video-only output must fail closed on missing audio at 5,000ms")
    require(stalled.audioStallCount == 1 && stalled.maxAudioStallDurationMs == 5_000, "startup timeout must retain one audio incident")

    clock.advance(milliseconds: 2_000)
    let stillStalled = tracker.record(videoMessages: 4, audioMessages: 0, active: true)
    require(stillStalled.audioStallCount == 1, "one missing-track outage must count once")
    require(stillStalled.maxAudioStallDurationMs == 7_000, "missing-track maximum duration must keep growing")

    let recovered = tracker.record(videoMessages: 5, audioMessages: 1, active: true)
    require(recovered.status == "healthy" && !recovered.audioStalled, "late audio output must clear the current stall")
    require(recovered.audioStallCount == 1 && recovered.maxAudioStallDurationMs == 7_000, "late recovery must retain audio outage evidence")
}

do {
    let clock = TestClock()
    var tracker = makeTracker(clock)
    tracker.reset()
    _ = tracker.record(videoMessages: 0, audioMessages: 1, active: true)
    clock.advance(milliseconds: 5_000)
    let audioOnly = tracker.record(videoMessages: 0, audioMessages: 2, active: true)
    require(audioOnly.status == "video-stalled" && audioOnly.videoStalled, "audio-only output must fail closed on missing video")
    require(!audioOnly.audioStalled && audioOnly.videoStallCount == 1, "missing video must remain channel-specific")
}

do {
    let clock = TestClock()
    var tracker = makeTracker(clock)
    tracker.reset()
    _ = tracker.record(videoMessages: 0, audioMessages: 0, active: true)
    clock.advance(milliseconds: 4_999)
    let warming = tracker.record(videoMessages: 0, audioMessages: 0, active: true)
    require(warming.status == "warming-up", "0 -> 0 tracks must remain warming at 4,999ms")
    require(warming.videoStallCount == 0 && warming.audioStallCount == 0, "0 -> 0 must not reset warm-up or create incidents")

    clock.advance(milliseconds: 1)
    let stalled = tracker.record(videoMessages: 0, audioMessages: 0, active: true)
    require(stalled.status == "both-stalled", "both never-started tracks must stall at exactly 5,000ms")
    require(stalled.videoStallCount == 1 && stalled.audioStallCount == 1, "both startup timeouts must count once")

    clock.advance(milliseconds: 1_000)
    let stillStalled = tracker.record(videoMessages: 0, audioMessages: 0, active: true)
    require(stillStalled.videoStallCount == 1 && stillStalled.audioStallCount == 1, "repeated samples must not repeat incidents")
    require(stillStalled.maxVideoStallDurationMs == 6_000 && stillStalled.maxAudioStallDurationMs == 6_000, "both startup maxima must grow")
}

do {
    let clock = TestClock()
    var tracker = makeTracker(clock)
    tracker.reset()
    _ = tracker.record(videoMessages: 1, audioMessages: 0, active: true)
    clock.advance(milliseconds: 4_999)
    require(tracker.record(videoMessages: 2, audioMessages: 0, active: true).status == "warming-up", "late-start setup must remain in grace")
    clock.advance(milliseconds: 1_001)
    let recovered = tracker.record(videoMessages: 3, audioMessages: 1, active: true)
    require(recovered.status == "healthy" && !recovered.audioStalled, "first audio output at 6s must return recovered current state")
    require(recovered.audioStallDurationMs == 0, "late first output must reset current duration")
    require(recovered.audioStallCount == 1 && recovered.maxAudioStallDurationMs == 6_000, "unsampled startup timeout evidence must survive late first output")
}

do {
    let clock = TestClock()
    var tracker = makeTracker(clock)
    tracker.reset()
    _ = tracker.record(videoMessages: 100, audioMessages: 100, active: true)
    clock.advance(milliseconds: 4_999)
    let rolledBack = tracker.record(videoMessages: 0, audioMessages: 0, active: true)
    require(rolledBack.videoStallDurationMs == 4_999 && rolledBack.audioStallDurationMs == 4_999, "counter rollback must not count as progress")

    clock.advance(milliseconds: 1)
    let belowHighWater = tracker.record(videoMessages: 1, audioMessages: 1, active: true)
    require(belowHighWater.status == "both-stalled", "below-generation high-water counters must not reset timeout")
    require(belowHighWater.videoStallCount == 1 && belowHighWater.audioStallCount == 1, "rollback timeout must count once")

    require(tracker.record(videoMessages: 1, audioMessages: 1, active: false).status == "inactive", "inactive must clear current stalls")
    let republished = tracker.record(videoMessages: 1, audioMessages: 1, active: true)
    require(republished.status == "warming-up", "false -> true must accept the reset counter baseline")
    require(republished.videoStallCount == 1 && republished.audioStallCount == 1, "republish baseline must not invent incidents")
    clock.advance(milliseconds: 1_000)
    let advancing = tracker.record(videoMessages: 2, audioMessages: 2, active: true)
    require(advancing.status == "healthy", "strictly increasing counters after republish must be progress")
}

do {
    var gate = BroadcastMediaContinuityHeartbeatGate()
    let firstGeneration = gate.start()
    require(gate.enabled && gate.isCurrent(firstGeneration), "started heartbeat must be current")
    gate.setEnabled(false)
    require(!gate.enabled && gate.isCurrent(firstGeneration), "pause must retain generation while disabling sampling")
    gate.setEnabled(true)
    gate.stop()
    require(!gate.enabled && !gate.isCurrent(firstGeneration), "queued heartbeat must be rejected after stop")
    let nextGeneration = gate.start()
    require(nextGeneration != firstGeneration && gate.isCurrent(nextGeneration), "new session must use a new generation")
}

do {
    let clock = TestClock()
    var tracker = makeTracker(clock)
    var policy = BroadcastMediaStallRecoveryPolicy(uptime: { clock.uptime })
    tracker.reset()

    for generation in 0..<4 {
        let baseline = tracker.record(videoMessages: 1, audioMessages: 0, active: true)
        require(baseline.status == "warming-up", "each publish generation must receive a fresh startup baseline")

        if generation == 0 {
            clock.advance(milliseconds: 9_999)
            let shortStall = tracker.record(videoMessages: 2, audioMessages: 0, active: true)
            require(policy.evaluate(continuity: shortStall, active: true).action == .none, "missing audio before 10s must not reconnect")
            clock.advance(milliseconds: 1)
        } else {
            clock.advance(milliseconds: 10_000)
        }

        let missingAudio = tracker.record(videoMessages: 3, audioMessages: 0, active: true)
        require(missingAudio.status == "audio-stalled" && missingAudio.audioStallDurationMs == 10_000, "never-started audio must feed the 10s policy")
        require(missingAudio.audioStallCount == generation + 1, "each publish startup timeout must add one retained incident")

        let decision = policy.evaluate(continuity: missingAudio, active: true)
        if generation < 3 {
            require(decision.action == .reconnect && decision.attempt == generation + 1, "startup timeout must consume one recovery attempt")
        } else {
            require(decision.action == .fail && decision.attempt == 3, "fourth startup timeout must fail after three recoveries")
        }
        require(policy.evaluate(continuity: missingAudio, active: true).action == .none, "one startup incident must not consume the policy twice")

        let inactive = tracker.record(videoMessages: 3, audioMessages: 0, active: false)
        require(inactive.status == "inactive", "reconnect must disable current startup stalls")
        require(policy.evaluate(continuity: inactive, active: false).action == .none, "inactive policy baseline must not recover")
    }
}

do {
    let clock = TestClock()
    var policy = BroadcastMediaStallRecoveryPolicy(uptime: { clock.uptime })
    let sustainedStall = continuity(status: "video-stalled", videoStalled: true, videoDurationMs: 10_000)
    require(policy.evaluate(continuity: sustainedStall, active: true).attempt == 1, "first recovery must be counted")
    _ = policy.evaluate(continuity: continuity(status: "inactive"), active: false)
    _ = policy.evaluate(continuity: continuity(status: "healthy"), active: true)
    clock.advance(milliseconds: 30_000)
    _ = policy.evaluate(continuity: continuity(status: "healthy"), active: true)
    _ = policy.evaluate(continuity: continuity(status: "inactive"), active: false)
    require(policy.evaluate(continuity: sustainedStall, active: true).attempt == 1, "thirty healthy seconds must restore recovery budget")
}

do {
    let clock = TestClock()
    var policy = BroadcastMediaStallRecoveryPolicy(uptime: { clock.uptime })
    let audioOnly = continuity(status: "audio-stalled", audioStalled: true, audioDurationMs: 60_000)
    let audioRecovery = policy.evaluate(continuity: audioOnly, active: true)
    require(audioRecovery.action == .reconnect && audioRecovery.attempt == 1, "audio-only stalls must reconnect")
    require(audioRecovery.message.contains("audio"), "audio recovery must identify the stalled output")
    require(policy.evaluate(continuity: audioOnly, active: true).action == .none, "one audio incident must consume one recovery")

    _ = policy.evaluate(continuity: continuity(status: "inactive"), active: false)
    let bothStalled = continuity(
        status: "both-stalled",
        videoStalled: true,
        audioStalled: true,
        videoDurationMs: 10_000,
        audioDurationMs: 12_000
    )
    let combinedRecovery = policy.evaluate(continuity: bothStalled, active: true)
    require(combinedRecovery.action == .reconnect && combinedRecovery.attempt == 2, "combined stalls must share the recovery budget")
    require(combinedRecovery.message.contains("video/audio") && combinedRecovery.message.contains("12s"), "combined recovery must retain media and duration evidence")
}

print("iOS media continuity behavioral tests passed")
`,
      "utf8",
    );

    try {
      const targetArchitecture = process.arch === "arm64" ? "arm64" : "x86_64";
      const compilation = spawnSync(
        "xcrun",
        [
          "--sdk",
          "macosx",
          "swiftc",
          "-sdk",
          swiftSdk,
          "-target",
          `${targetArchitecture}-apple-macosx15.0`,
          trackerSource,
          mainSource,
          "-o",
          executable,
        ],
        { cwd: workspace, encoding: "utf8" },
      );
      expect(compilation.status, compilation.stderr || compilation.stdout).toBe(0);

      const execution = spawnSync(executable, [], { cwd: workspace, encoding: "utf8" });
      expect(execution.status, execution.stderr || execution.stdout).toBe(0);
      expect(execution.stdout).toContain("iOS media continuity behavioral tests passed");
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });
});
