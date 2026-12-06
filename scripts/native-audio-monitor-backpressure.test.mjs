import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const iosHandler = readFileSync(
  "ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift",
  "utf8",
);
const androidEffect = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/MicProcessingEffect.kt",
  "utf8",
);
const androidBacklog = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/MonitorPcmBacklog.kt",
  "utf8",
);
const androidPlaybackHead = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/AudioTrackPlaybackHeadTracker.kt",
  "utf8",
);

const sdkResult =
  process.platform === "darwin"
    ? spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], { encoding: "utf8" })
    : { status: 1, stdout: "" };
const swiftSdk = sdkResult.status === 0 ? sdkResult.stdout.trim() : "";

describe("native audio monitor backpressure", () => {
  it("keeps Android partial writes queued within a low-latency bound", () => {
    expect(androidBacklog).toContain("internal class MonitorPcmBacklog(");
    expect(androidBacklog).toContain("droppedBytes = discard(overflowBytes)");
    expect(androidBacklog).toContain("fun peek(destination: ByteArray): Int");
    expect(androidBacklog).toContain("fun discard(length: Int): Int");
    expect(androidEffect).toContain("MONITOR_TRACK_TARGET_BUFFER_DURATION_MS = 60");
    expect(androidEffect).toContain("MONITOR_BACKLOG_MAX_DURATION_MS = 120");
    expect(androidEffect).toContain("AudioTrack.PERFORMANCE_MODE_LOW_LATENCY");
    expect(androidEffect).toContain("monitorBacklog.enqueue(monitorEnqueueScratch, admittedBytes)");
    expect(androidEffect).toContain("monitorBacklog.peek(monitorWriteScratch)");
    expect(androidEffect).toContain("monitorBacklog.discard(writtenBytes)");
    expect(androidEffect).toContain("monitorBacklog.sizeBytes().toDouble()");
    expect(androidEffect).toContain("monitorTrackPendingFramesLocked()");
    expect(androidEffect).toContain("resetMonitorTrackQueueLocked(track)");
    expect(androidEffect).toContain('recordObservedOutputDeviceChange("route-changed-before-write")');
    expect(androidEffect).toContain("applyMonitorVolume(");
    expect(androidEffect).not.toContain("processed.copyOf()");
    expect(androidBacklog).not.toContain("MonitorPcmBacklogEnqueueResult");
    expect(androidEffect).toContain("AudioMonitorRouteLossPolicy.shouldStopImmediately(");
    expect(androidEffect).toContain("AudioMonitorRouteLossPolicy.shouldStopAfterHeadphonesOnlyEnabled(");
    expect(androidEffect).toContain("releaseMonitorTrackLocked(discardPendingAudio = true)");
    expect(androidPlaybackHead).toContain("val delta = (unsignedPosition - previousPosition) and UINT32_MASK");
    expect(androidPlaybackHead).toContain("if (previousPosition == UNSET_POSITION) return playedFrames");
    expect(androidPlaybackHead).toContain("fun currentPlayedFrames(): Long = playedFrames");
    expect(androidPlaybackHead).not.toContain("Long?");
    expect(androidEffect).toContain('"android-audiotrack-buffer+bounded-backlog"');
    expect(androidEffect).not.toContain('monitorLastError = "Monitor write was partially accepted."');
  });

  it("bounds iOS scheduling and includes live queue depth in latency evidence", () => {
    expect(iosHandler).toContain("fileprivate struct BroadcastAudioMonitorQueueState: Equatable");
    expect(iosHandler).toContain("private static let maximumScheduledDuration: Double = 0.120");
    expect(iosHandler).toContain("private let stateLock = NSRecursiveLock()");
    expect(iosHandler).toContain("BroadcastAudioMonitorRouteSafetyPolicy");
    expect(iosHandler).toContain("let inputChannelCount = min(max(channelCount, 1), 2)");
    expect(iosHandler).toContain("let resolvedSampleRate = Self.resolveSampleRate(sampleRate)");
    expect(iosHandler).toContain("completionCallbackType: .dataRendered");
    expect(iosHandler).not.toContain("completionCallbackType: .dataPlayedBack");
    expect(iosHandler).toContain("generation: scheduleGeneration");
    expect(iosHandler).toContain("player.stop()");
    expect(iosHandler).toContain("finishAudioGraph(countPendingAsDropped: true)");
    expect(iosHandler).toContain('lastError = "Headphone output was removed; monitor audio stopped immediately."');
    expect(iosHandler).toContain("queueState.snapshot.scheduledFrames");
    expect(iosHandler).toContain("expectedGeneration: UInt64");
    expect(iosHandler).toContain("recoveryState.currentGeneration == expectedRecoveryGeneration");
    expect(iosHandler).toContain("microphoneMonitor.updateConfiguration(micEffects)");
    expect(iosHandler).toContain("currentStats.updateMicEffectsConfiguration(micEffects)");
    expect(iosHandler).toContain('"ios-avaudiosession-output-buffer+bounded-queue"');
  });

  it.skipIf(!swiftSdk)("executes iOS queue overflow, stale completion, rejection, and reset semantics", () => {
    const start = iosHandler.indexOf("fileprivate struct BroadcastAudioMonitorRecoverySnapshot");
    const end = iosHandler.indexOf("private final class BroadcastMicrophoneMonitor", start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);

    const temporaryDirectory = mkdtempSync(join(tmpdir(), "mobile-live-caster-monitor-queue-"));
    const mainSource = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "monitor-queue-tests");
    const queueSource = iosHandler.slice(start, end).replaceAll("fileprivate ", "");
    const harness = String.raw`
import Foundation

func require(_ condition: @autoclosure () -> Bool, _ message: String) {
    if !condition() {
        fputs("FAILED: \(message)\n", stderr)
        exit(1)
    }
}

var queue = BroadcastAudioMonitorQueueState()
let firstGeneration: UInt64
switch queue.admit(frameCount: 40, maximumScheduledFrames: 100) {
case .schedule(let generation):
    firstGeneration = generation
default:
    fatalError("first buffer must be scheduled")
}
switch queue.admit(frameCount: 40, maximumScheduledFrames: 100) {
case .schedule(let generation):
    require(generation == firstGeneration, "in-bound buffers must share a generation")
default:
    fatalError("second buffer must remain queued")
}
require(queue.snapshot.scheduledFrames == 80, "two buffers must retain 80 scheduled frames")
require(queue.snapshot.scheduledBuffers == 2, "two buffers must retain queue depth")

let replacementGeneration: UInt64
switch queue.admit(frameCount: 30, maximumScheduledFrames: 100) {
case .replace(let generation, let droppedFrames, let droppedBuffers):
    replacementGeneration = generation
    require(droppedFrames == 80, "overflow must discard stale frames")
    require(droppedBuffers == 2, "overflow must retain discarded buffer evidence")
default:
    fatalError("overflow must replace the stale schedule")
}
require(replacementGeneration != firstGeneration, "replacement must advance generation")
require(queue.snapshot.scheduledFrames == 30, "replacement must retain only live audio")
require(queue.snapshot.scheduledBuffers == 1, "replacement must retain one live buffer")

queue.complete(frameCount: 40, generation: firstGeneration)
require(queue.snapshot.scheduledFrames == 30, "stale completion must not mutate replacement")
queue.complete(frameCount: 30, generation: replacementGeneration)
require(queue.snapshot.scheduledFrames == 0, "current completion must drain frames")
require(queue.snapshot.scheduledBuffers == 0, "current completion must drain buffer count")

switch queue.admit(frameCount: 101, maximumScheduledFrames: 100) {
case .reject(let droppedFrames, let droppedBuffers):
    require(droppedFrames == 101 && droppedBuffers == 1, "oversized input must be rejected")
default:
    fatalError("oversized input must never grow the queue")
}
require(queue.snapshot.scheduledFrames == 0, "rejection must leave queue unchanged")

let resetGeneration: UInt64
switch queue.admit(frameCount: 25, maximumScheduledFrames: 100) {
case .schedule(let generation):
    resetGeneration = generation
default:
    fatalError("reset fixture must schedule")
}
let discarded = queue.reset()
require(discarded.scheduledFrames == 25, "reset must report abandoned frames")
require(discarded.scheduledBuffers == 1, "reset must report abandoned buffers")
require(queue.snapshot.scheduledFrames == 0, "reset must empty queue")
queue.complete(frameCount: 25, generation: resetGeneration)
require(queue.snapshot.scheduledFrames == 0, "completion from a route-stopped generation must stay stale")
require(queue.snapshot.scheduledBuffers == 0, "stale route-stop completion must not restore queue depth")

require(
    BroadcastAudioMonitorRouteSafetyPolicy.shouldStopAfterConfigurationUpdate(
        wasActive: true,
        willBeActive: true,
        wasHeadphonesOnly: false,
        headphonesOnly: true,
        headphonesConnected: false
    ),
    "enabling headphones-only on an unsafe active route must stop immediately"
)
require(
    !BroadcastAudioMonitorRouteSafetyPolicy.shouldStopAfterConfigurationUpdate(
        wasActive: true,
        willBeActive: true,
        wasHeadphonesOnly: false,
        headphonesOnly: true,
        headphonesConnected: true
    ),
    "a confirmed headphone route must remain active"
)

var recovery = BroadcastAudioMonitorRecoveryState()
let initialGeneration = recovery.currentGeneration
recovery.recordRouteChange("route-device-removed")
let routeGeneration = recovery.currentGeneration
require(routeGeneration != initialGeneration, "route change must advance recovery generation")
require(
    !recovery.recordStarted(
        recoveryReason: nil,
        expectedGeneration: initialGeneration,
        nowEpochMs: 1_000
    ),
    "a route change during graph creation must reject the stale graph"
)
switch recovery.decision(nowUptime: 0) {
case .rebuild(let reason, let generation):
    require(reason == "route-device-removed", "newer route reason must survive stale completion")
    require(generation == routeGeneration, "newer route generation must survive stale completion")
default:
    fatalError("route change must remain pending")
}
require(
    recovery.recordStarted(
        recoveryReason: "route-device-removed",
        expectedGeneration: routeGeneration,
        nowEpochMs: 1_100
    ),
    "matching recovery generation must commit"
)

recovery.recordRouteChange("route-a")
let routeAGeneration = recovery.currentGeneration
recovery.recordRouteChange("route-b")
let routeBGeneration = recovery.currentGeneration
require(routeBGeneration != routeAGeneration, "newer route event must own a new generation")
require(
    !recovery.recordStarted(
        recoveryReason: "route-a",
        expectedGeneration: routeAGeneration,
        nowEpochMs: 1_200
    ),
    "stale rebuild must not clear a newer route event"
)
recovery.recordRecoveryFailure(
    reason: "route-a",
    expectedGeneration: routeAGeneration,
    nowUptime: 1,
    nowEpochMs: 1_200
)
switch recovery.decision(nowUptime: 1) {
case .rebuild(let reason, let generation):
    require(reason == "route-b", "stale failure must not overwrite newer recovery reason")
    require(generation == routeBGeneration, "stale failure must not overwrite newer generation")
default:
    fatalError("newer route recovery must remain pending")
}

print("iOS audio monitor queue behavioral tests passed")
`;
    writeFileSync(mainSource, `import Foundation\n${queueSource}\n${harness}`, "utf8");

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
        { encoding: "utf8" },
      );
      expect(compilation.status, compilation.stderr || compilation.stdout).toBe(0);
      const execution = spawnSync(executable, [], { encoding: "utf8" });
      expect(execution.status, execution.stderr || execution.stdout).toBe(0);
      expect(execution.stdout).toContain("iOS audio monitor queue behavioral tests passed");
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });
});
