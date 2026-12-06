import { describe, expect, it } from "vitest";
import { createDefaultStudioProfile } from "./profiles";
import {
  canAutomateStreamRecovery,
  createInitialStreamRecoveryAutomationState,
  createStreamRecoveryAutomationDecision,
  createStreamRecoveryStatus,
  formatDelay,
  formatRecoveryBackoff,
  getReconnectDelayMs,
  isScheduledRecoveryStillRequired,
  type StreamRecoveryAutomationState,
  type StreamRecoverySnapshot
} from "./streamRecovery";
import { initialStreamState, type StreamHealth } from "./streamState";

const quality = createDefaultStudioProfile().quality;

const health = (update: Partial<StreamHealth> = {}): StreamHealth => ({
  ...initialStreamState.health,
  ...update
});

const snapshot = (status: StreamRecoverySnapshot["state"]["status"], update: Partial<StreamHealth> = {}): StreamRecoverySnapshot => ({
  state: { status },
  health: health(update)
});

describe("stream recovery policy", () => {
  it.each(["android", "ios"] as const)("leaves %s recovery and retry exhaustion to the native publisher", (platform) => {
    const waiting = { ...snapshot("reconnecting", { reconnectAttempts: 5 }), platform };
    const failing = { ...snapshot("failed", { reconnectAttempts: 2 }), platform };
    const degraded = { ...snapshot("live", { bitrateKbps: 100, fps: 4, elapsedSeconds: 30 }), platform };
    const policyState = { scheduledKey: "previous-action", criticalSince: 1_000 };

    expect(createStreamRecoveryStatus(waiting, quality).recommendedAction).toBe("monitor");
    expect(createStreamRecoveryStatus(failing, quality).recommendedAction).toBe("none");
    for (const currentSnapshot of [waiting, failing, degraded]) {
      const decision = createStreamRecoveryAutomationDecision({
        snapshot: currentSnapshot,
        quality,
        canStart: true,
        operationInFlight: false,
        now: 10_000,
        state: policyState
      });
      expect(decision.command).toBe("cancel");
      expect(decision.state.scheduledKey).toBeNull();
    }
  });
  it("allows active stream recovery even when public launch checks are currently blocking start", () => {
    expect(
      canAutomateStreamRecovery({
        streamStatus: "live",
        elapsedSeconds: 30,
        reconnectAttempts: 0,
        publicLaunchCanStart: false
      })
    ).toBe(true);

    expect(
      canAutomateStreamRecovery({
        streamStatus: "reconnecting",
        elapsedSeconds: 30,
        reconnectAttempts: 2,
        publicLaunchCanStart: false
      })
    ).toBe(true);
  });

  it("blocks unstarted failed-stream automation when public launch checks are blocking start", () => {
    expect(
      canAutomateStreamRecovery({
        streamStatus: "failed",
        elapsedSeconds: 0,
        reconnectAttempts: 0,
        publicLaunchCanStart: false
      })
    ).toBe(false);
  });

  it("allows failed-stream automation after an active attempt or when public launch checks pass", () => {
    expect(
      canAutomateStreamRecovery({
        streamStatus: "failed",
        elapsedSeconds: 20,
        reconnectAttempts: 0,
        publicLaunchCanStart: false
      })
    ).toBe(true);

    expect(
      canAutomateStreamRecovery({
        streamStatus: "failed",
        elapsedSeconds: 0,
        reconnectAttempts: 0,
        publicLaunchCanStart: true
      })
    ).toBe(true);
  });

  it("arms recovery while live telemetry is healthy", () => {
    const recovery = createStreamRecoveryStatus(
      snapshot("live", {
        bitrateKbps: quality.videoBitrateKbps,
        fps: quality.fps,
        elapsedSeconds: 30
      }),
      quality
    );

    expect(recovery.mode).toBe("healthy");
    expect(recovery.severity).toBe("pass");
    expect(recovery.recommendedAction).toBe("none");
    expect(recovery.attemptsRemaining).toBe(5);
  });

  it("monitors degraded telemetry before recommending a reconnect", () => {
    const recovery = createStreamRecoveryStatus(
      snapshot("live", {
        bitrateKbps: Math.round(quality.videoBitrateKbps * 0.6),
        fps: quality.fps - 3,
        droppedFrames: 1,
        elapsedSeconds: 30
      }),
      quality
    );

    expect(recovery.mode).toBe("watching");
    expect(recovery.severity).toBe("warn");
    expect(recovery.recommendedAction).toBe("monitor");
    expect(recovery.triggers).toEqual(expect.arrayContaining(["bitrate-degraded", "dropped-frames"]));
  });

  it("recommends reconnect when live telemetry falls below the recovery threshold", () => {
    const recovery = createStreamRecoveryStatus(
      snapshot("live", {
        bitrateKbps: Math.round(quality.videoBitrateKbps * 0.2),
        fps: quality.fps - 15,
        elapsedSeconds: 30
      }),
      quality
    );

    expect(recovery.mode).toBe("watching");
    expect(recovery.severity).toBe("warn");
    expect(recovery.recommendedAction).toBe("reconnect");
    expect(recovery.nextRetryDelayMs).toBe(1000);
    expect(recovery.triggers).toEqual(expect.arrayContaining(["bitrate-critical", "fps-critical"]));
  });

  it("treats missing live telemetry as recoverable after startup grace", () => {
    const recovery = createStreamRecoveryStatus(
      snapshot("live", {
        bitrateKbps: 0,
        fps: 0,
        elapsedSeconds: 8
      }),
      quality
    );

    expect(recovery.recommendedAction).toBe("reconnect");
    expect(recovery.triggers).toEqual(expect.arrayContaining(["bitrate-missing", "fps-missing"]));
  });

  it("plans bounded exponential retry delays for failed streams", () => {
    const recovery = createStreamRecoveryStatus(snapshot("failed", { reconnectAttempts: 2 }), quality);

    expect(recovery.mode).toBe("failed");
    expect(recovery.recommendedAction).toBe("reconnect");
    expect(recovery.attemptsRemaining).toBe(3);
    expect(recovery.nextRetryDelayMs).toBe(4000);
  });

  it("marks recovery as exhausted when the retry budget is consumed", () => {
    const recovery = createStreamRecoveryStatus(snapshot("reconnecting", { reconnectAttempts: 5 }), quality);

    expect(recovery.mode).toBe("exhausted");
    expect(recovery.severity).toBe("fail");
    expect(recovery.recommendedAction).toBe("stop");
    expect(recovery.nextRetryDelayMs).toBeNull();
  });

  it("does not recommend reconnect when critical live telemetry has no retry budget left", () => {
    const recovery = createStreamRecoveryStatus(
      snapshot("live", {
        bitrateKbps: Math.round(quality.videoBitrateKbps * 0.2),
        fps: quality.fps - 15,
        elapsedSeconds: 30,
        reconnectAttempts: 5
      }),
      quality
    );

    expect(recovery.mode).toBe("exhausted");
    expect(recovery.severity).toBe("fail");
    expect(recovery.recommendedAction).toBe("stop");
    expect(recovery.triggers).toEqual(expect.arrayContaining(["bitrate-critical", "fps-critical", "retry-limit"]));
  });

  it("displays reconnecting as the first attempt when native telemetry has not counted yet", () => {
    const recovery = createStreamRecoveryStatus(snapshot("reconnecting", { reconnectAttempts: 0 }), quality);

    expect(recovery.mode).toBe("reconnecting");
    expect(recovery.message).toContain("1/5");
    expect(recovery.nextRetryDelayMs).toBe(1000);
  });

  it("formats retry timing for diagnostics", () => {
    expect(getReconnectDelayMs(6)).toBe(30000);
    expect(formatDelay(1500)).toBe("1.5s");
    expect(formatRecoveryBackoff()).toBe("1s-30s");
  });

  it("does not automate reconnect when readiness is blocking start", () => {
    const decision = createStreamRecoveryAutomationDecision({
      snapshot: snapshot("failed", { reconnectAttempts: 1 }),
      quality,
      canStart: false,
      operationInFlight: false,
      now: 1000
    });

    expect(decision.command).toBe("cancel");
    expect(decision.state.scheduledKey).toBeNull();
  });

  it("schedules failed-engine reconnect with bounded backoff", () => {
    const decision = createStreamRecoveryAutomationDecision({
      snapshot: snapshot("failed", { reconnectAttempts: 2 }),
      quality,
      canStart: true,
      operationInFlight: false,
      now: 1000
    });

    expect(decision.command).toBe("schedule-reconnect");
    expect(decision.delayMs).toBe(4000);
    expect(decision.key).toContain("reconnect:failed");
  });

  it("waits for critical live telemetry to persist before scheduling reconnect", () => {
    const first = createStreamRecoveryAutomationDecision({
      snapshot: snapshot("live", {
        bitrateKbps: Math.round(quality.videoBitrateKbps * 0.2),
        fps: quality.fps - 15,
        elapsedSeconds: 30
      }),
      quality,
      canStart: true,
      operationInFlight: false,
      now: 1000
    });

    const second = createStreamRecoveryAutomationDecision({
      snapshot: snapshot("live", {
        bitrateKbps: Math.round(quality.videoBitrateKbps * 0.2),
        fps: quality.fps - 15,
        elapsedSeconds: 30
      }),
      quality,
      canStart: true,
      operationInFlight: false,
      now: 6999,
      state: first.state
    });

    expect(first.command).toBe("cancel");
    expect(first.state.criticalSince).toBe(1000);
    expect(second.command).toBe("schedule-reconnect");
    expect(second.delayMs).toBe(1000);
  });

  it("does not duplicate an already scheduled recovery action", () => {
    const existingState: StreamRecoveryAutomationState = {
      scheduledKey: "reconnect:failed:2:3:reconnect:engine-failed",
      criticalSince: null
    };
    const decision = createStreamRecoveryAutomationDecision({
      snapshot: snapshot("failed", { reconnectAttempts: 2 }),
      quality,
      canStart: true,
      operationInFlight: false,
      now: 1000,
      state: existingState
    });

    expect(decision.command).toBe("none");
    expect(decision.key).toBe(existingState.scheduledKey);
  });

  it("rechecks the scheduled action against live telemetry even before the UI observes a recovery", () => {
    const failing = snapshot("live", {
      bitrateKbps: Math.round(quality.videoBitrateKbps * 0.2),
      fps: quality.fps,
      elapsedSeconds: 30
    });
    const input = {
      snapshot: failing,
      quality,
      canStart: true,
      operationInFlight: false,
      now: 7000,
      state: { scheduledKey: null, criticalSince: 1000 }
    };
    const scheduled = createStreamRecoveryAutomationDecision(input);
    expect(scheduled.command).toBe("schedule-reconnect");
    const key = scheduled.key!;
    expect(isScheduledRecoveryStillRequired(key, { ...input, state: scheduled.state })).toBe(true);
    expect(isScheduledRecoveryStillRequired(key, {
      ...input,
      state: scheduled.state,
      snapshot: { ...failing, health: { ...failing.health, bitrateKbps: quality.videoBitrateKbps } }
    })).toBe(false);
    expect(isScheduledRecoveryStillRequired(key, {
      ...input,
      state: scheduled.state,
      operationInFlight: true
    })).toBe(false);
  });

  it("cancels a scheduled recovery action after telemetry becomes healthy", () => {
    const decision = createStreamRecoveryAutomationDecision({
      snapshot: snapshot("live", {
        bitrateKbps: quality.videoBitrateKbps,
        fps: quality.fps,
        elapsedSeconds: 30
      }),
      quality,
      canStart: true,
      operationInFlight: false,
      now: 2000,
      state: {
        ...createInitialStreamRecoveryAutomationState(),
        scheduledKey: "reconnect:watching:0:5:reconnect:bitrate-critical"
      }
    });

    expect(decision.command).toBe("cancel");
    expect(decision.state.scheduledKey).toBeNull();
    expect(decision.state.criticalSince).toBeNull();
  });

  it("requests stop when retry budget is exhausted during critical live telemetry", () => {
    const decision = createStreamRecoveryAutomationDecision({
      snapshot: snapshot("live", {
        bitrateKbps: Math.round(quality.videoBitrateKbps * 0.2),
        fps: quality.fps - 15,
        elapsedSeconds: 30,
        reconnectAttempts: 5
      }),
      quality,
      canStart: true,
      operationInFlight: false,
      now: 1000
    });

    expect(decision.command).toBe("stop");
    expect(decision.key).toContain("stop:exhausted");
  });
});
