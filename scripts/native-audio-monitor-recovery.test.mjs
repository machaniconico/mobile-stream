import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const iosBroadcast = readFileSync(
  "ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift",
  "utf8"
);
const iosBridge = readFileSync("ios/MobileLiveCaster/LiveCasterBridge.swift", "utf8");
const androidEffect = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/MicProcessingEffect.kt",
  "utf8"
);
const androidRecovery = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/AudioMonitorRecoveryState.kt",
  "utf8"
);
const androidRuntime = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/LiveCasterModule.kt",
  "utf8"
);
const nativeRuntime = readFileSync("src/domain/nativeRuntime.ts", "utf8");
const sessionSummary = readFileSync("src/domain/streamSessionSummary.ts", "utf8");
const diagnostics = readFileSync("src/domain/streamDiagnostics.ts", "utf8");
const supportBundle = readFileSync("src/domain/supportBundle.ts", "utf8");
const validationEvidence = readFileSync("src/domain/streamValidationEvidence.ts", "utf8");
const commercialReleaseGate = readFileSync("src/domain/commercialReleaseGate.ts", "utf8");
const commercialBundleVerifier = readFileSync(
  "scripts/verify-commercial-release-bundle.mjs",
  "utf8"
);

const recoveryKeys = [
  "monitorLifecycleEventCount",
  "monitorRouteChangeCount",
  "monitorInterruptionCount",
  "monitorRecoveryCount",
  "monitorRecoveryFailureCount",
  "monitorLastRecoveryReason",
  "monitorLastRecoveryAt",
  "monitorSuspended"
];

describe("native audio monitor recovery", () => {
  it("rebuilds the iOS monitor after interruptions, route changes, and media-service resets", () => {
    expect(iosBroadcast).toContain("AVAudioSession.interruptionNotification");
    expect(iosBroadcast).toContain("AVAudioSession.routeChangeNotification");
    expect(iosBroadcast).toContain("AVAudioSession.mediaServicesWereResetNotification");
    expect(iosBroadcast).toContain("recoveryState.recordInterruptionBegan()");
    expect(iosBroadcast).toContain("recoveryState.recordInterruptionEnded(");
    expect(iosBroadcast).toContain("recoveryState.recordRouteChange(");
    expect(iosBroadcast).toContain("recoveryState.recordMediaServicesReset()");
    expect(iosBroadcast).toContain("recoveryState.recordEngineStopped()");
    expect(iosBroadcast).toContain("case .rebuild(let reason, let generation):");
    expect(iosBroadcast).toContain("recoveryGeneration == expectedGeneration");
    expect(iosBroadcast).toContain("recoveryState.currentGeneration == expectedRecoveryGeneration");
    expect(iosBroadcast).toContain("finishAudioGraph()");
    expect(iosBroadcast).toContain("try AVAudioSession.sharedInstance().setActive(true)");
  });

  it("bounds iOS recovery retries and unregisters notification observers", () => {
    expect(iosBroadcast).toContain("retryAfterUptime = nowUptime + 0.5");
    expect(iosBroadcast).toContain("if pendingRecoveryReason != nil, nowUptime < retryAfterUptime");
    expect(iosBroadcast).toContain("notificationTokens.forEach(NotificationCenter.default.removeObserver)");
    expect(iosBroadcast).not.toContain("try? AVAudioSession.sharedInstance().setActive(true)");
  });

  it("recreates Android AudioTrack output on device and playback lifecycle changes", () => {
    const routeProbe = androidEffect.slice(
      androidEffect.indexOf("private fun resolveHeadphoneRoute("),
      androidEffect.indexOf("private fun routedDevice(")
    );
    const playbackWatchdog = androidRecovery.slice(
      androidRecovery.indexOf("internal class MonitorPlaybackProgressWatchdog("),
      androidRecovery.indexOf("internal class AudioMonitorRecoveryState(")
    );
    const queueReset = androidEffect.slice(
      androidEffect.indexOf("private fun resetMonitorTrackQueueLocked("),
      androidEffect.indexOf("private fun maximumMonitorPendingFrames(")
    );
    expect(androidEffect).toContain("object : AudioDeviceCallback()");
    expect(androidEffect).toContain("registerAudioDeviceCallback(audioDeviceCallback, null)");
    expect(androidEffect).toContain("unregisterAudioDeviceCallback(audioDeviceCallback)");
    expect(androidEffect).toContain("monitorRecoveryState.recordAudioDevicesAdded(");
    expect(androidEffect).toContain("monitorRecoveryState.recordAudioDevicesRemoved(");
    expect(androidEffect).toContain('"audio-track-stopped"');
    expect(androidEffect).toContain("monitorRecoveryState.recordObservedOutputDeviceChange()");
    expect(androidEffect).toContain("releaseMonitorTrackLocked()");
    expect(androidEffect).toContain("resolveHeadphoneRoute(track)");
    expect(routeProbe).toContain("track.write(silence, 0, silence.size, AudioTrack.WRITE_BLOCKING)");
    expect(routeProbe).toContain("track.pause()");
    expect(routeProbe).toContain("track.flush()");
    expect(routeProbe).toContain("track.play()");
    expect(routeProbe).toContain("if (!clearedProbe) {");
    expect(androidEffect).toContain("routedDevice?.isHeadphoneOutput() != true");
    expect(androidEffect).toContain('recordObservedOutputDeviceChange("unsafe-output-route")');
    expect(androidEffect).toContain("MONITOR_CREATE_RETRY_DELAY_MS = 500L");
    expect(androidEffect).toContain("monitorWriteProgressWatchdog.observeZeroWrite(playedFrames)");
    expect(androidEffect).toContain('recordInterruption("audio-track-zero-write-stall")');
    expect(androidRecovery).toContain("STALL_TIMEOUT_MS = 1_000L");
    expect(playbackWatchdog).toContain("STALL_TIMEOUT_MS = 3_000L");
    expect(playbackWatchdog).toContain(
      "acceptedFramesWithoutProgress >= minimumAcceptedFramesWithoutProgress"
    );
    expect(playbackWatchdog).toContain("newlyAcceptedFrames.coerceAtLeast(0L)");
    expect(playbackWatchdog).toContain("boundedPlayedFrames > lastObservedPlayedFrames");
    expect(playbackWatchdog).toContain("boundedPlayedFrames < lastObservedPlayedFrames");
    expect(playbackWatchdog).toContain("fun rebasePlayback(playedFrames: Long)");
    expect(androidEffect).toContain("playedFramesBeforeQueueCheck");
    expect(androidEffect).toContain("newlyAcceptedFrames = acceptedFramesThisWrite");
    expect(androidEffect).toContain('recordInterruption("audio-track-playback-head-stall")');
    expect(androidEffect).toContain("monitorPlaybackProgressWatchdog.reset()");
    expect(queueReset).toContain("playedFramesBeforeReset");
    expect(queueReset).toContain("monitorPlaybackHeadTracker.rebase(track.playbackHeadPosition)");
    expect(queueReset).toContain("monitorPlaybackProgressWatchdog.rebasePlayback(");
    expect(queueReset).not.toContain("monitorPlaybackProgressWatchdog.reset()");
    expect(androidEffect).not.toContain("requestAudioFocus");
    expect(androidRecovery).toContain("pendingRecovery?.generation != request.generation");
    expect(androidRecovery).toContain("if (pendingRecovery != null) {");
  });

  it("retains recovery telemetry through native runtime, session history, and support exports", () => {
    recoveryKeys.forEach((key) => {
      expect(iosBridge).toContain(`\"${key}\"`);
      expect(androidRuntime).toContain(`\"${key}\"`);
      expect(nativeRuntime).toContain(key);
      expect(sessionSummary).toContain(key);
    });
    expect(diagnostics).toContain("monitorLastRecoveryReason: redactStreamKeyOccurrences(");
    expect(supportBundle).toContain("Audio monitor recovery: events");
  });

  it("requires healthy native monitor recovery in commercial evidence", () => {
    expect(validationEvidence).toContain("hasHealthyNativeMonitorRecovery");
    expect(validationEvidence).toContain("audioNativeMonitorRunning");
    expect(validationEvidence).toContain("audioMonitorRecoveryFailureCount");
    expect(validationEvidence).toContain("audioMonitorSuspended");
    expect(commercialReleaseGate).toContain("hasHealthyManifestAudioMonitorRecovery(run)");
    expect(commercialReleaseGate).toContain("run?.audioNativeMonitorRunning === true");
    expect(commercialReleaseGate).toContain("run.audioMonitorSuspended === false");
    expect(commercialReleaseGate).toContain("isZeroFiniteNumber(run.audioMonitorRecoveryFailureCount)");
    expect(commercialBundleVerifier).toContain("hasHealthyManifestAudioMonitorRecovery(run)");
    expect(commercialBundleVerifier).toContain("run?.audioNativeMonitorRunning === true");
    expect(commercialBundleVerifier).toContain("run?.audioMonitorSuspended === false");
    expect(commercialBundleVerifier).toContain("isZeroNumber(run?.audioMonitorRecoveryFailureCount)");
  });
});
