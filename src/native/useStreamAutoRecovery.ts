import { useEffect, useRef } from "react";
import type { QualityProfile } from "../domain/profiles";
import {
  createInitialStreamRecoveryAutomationState,
  createStreamRecoveryAutomationDecision,
  isScheduledRecoveryStillRequired,
  type StreamRecoveryAutomationDecision
} from "../domain/streamRecovery";
import type { StreamControlAction } from "../domain/streamOperation";
import type { LiveCasterNative, NativeEngineSnapshot } from "./LiveCasterNative";
import { stopNativeStreamWithConfirmation } from "./NativeStreamStopConfirmation";
import {
  scheduleStreamOperationWhenGateAvailable,
  type StreamOperationGateSchedule
} from "./StreamOperationGateScheduler";

interface StreamAutoRecoveryOptions {
  engine: LiveCasterNative;
  snapshot: NativeEngineSnapshot;
  quality: Pick<QualityProfile, "fps" | "videoBitrateKbps">;
  canStart: boolean;
  operationInFlight: { current: boolean };
  runStreamOperation(action: StreamControlAction, operation: () => Promise<void>): Promise<void>;
  reconnectStream(): Promise<void>;
  onRecoveryDecision?(decision: StreamRecoveryAutomationDecision): void;
}

export const useStreamAutoRecovery = ({
  engine,
  snapshot,
  quality,
  canStart,
  operationInFlight,
  runStreamOperation,
  reconnectStream,
  onRecoveryDecision
}: StreamAutoRecoveryOptions): void => {
  const recoveryState = useRef(createInitialStreamRecoveryAutomationState());
  const recoverySession = useRef({ engine, startedAt: snapshot.state.startedAt });
  const reconnectStreamRef = useRef(reconnectStream);
  const latestRecoveryInputs = useRef({ quality, canStart });
  const scheduledAction = useRef<StreamOperationGateSchedule | null>(null);
  const timerKey = useRef<string | null>(null);
  reconnectStreamRef.current = reconnectStream;
  latestRecoveryInputs.current = { quality, canStart };

  const clearTimer = () => {
    scheduledAction.current?.cancel();
    scheduledAction.current = null;
    timerKey.current = null;
  };

  const scheduleAction = (key: string, delayMs: number, action: () => void) => {
    const scheduledStartedAt = snapshot.state.startedAt;
    timerKey.current = key;
    scheduledAction.current = scheduleStreamOperationWhenGateAvailable({
      operationInFlight,
      delayMs,
      onReady: () => {
        scheduledAction.current = null;
        timerKey.current = null;
        recoveryState.current = {
          ...recoveryState.current,
          scheduledKey: null
        };
        const currentSnapshot = engine.getSnapshot();
        if (
          currentSnapshot.state.startedAt !== scheduledStartedAt ||
          !isScheduledRecoveryStillRequired(key, {
            ...latestRecoveryInputs.current,
            snapshot: currentSnapshot,
            operationInFlight: operationInFlight.current,
            now: Date.now(),
            state: recoveryState.current
          })
        ) {
          return;
        }
        action();
      }
    });
  };

  useEffect(() => () => clearTimer(), [engine]);

  useEffect(() => {
    const startedAt = snapshot.state.startedAt;
    if (recoverySession.current.engine !== engine || recoverySession.current.startedAt !== startedAt) {
      clearTimer();
      recoveryState.current = createInitialStreamRecoveryAutomationState();
      recoverySession.current = { engine, startedAt };
    }
    const decision = createStreamRecoveryAutomationDecision({
      snapshot,
      quality,
      canStart,
      // The scheduler below owns gate deferral so a busy ref cannot erase the decision.
      operationInFlight: false,
      now: Date.now(),
      state: recoveryState.current
    });
    recoveryState.current = decision.state;

    if (decision.command === "cancel") {
      clearTimer();
      return;
    }

    if (decision.command === "stop") {
      if (decision.key === null || timerKey.current === decision.key) {
        return;
      }
      clearTimer();
      onRecoveryDecision?.(decision);
      scheduleAction(decision.key, 0, () => {
        void runStreamOperation("stop", async () => {
          await stopNativeStreamWithConfirmation(engine);
        });
      });
      return;
    }

    if (decision.command !== "schedule-reconnect" || decision.key === null) {
      return;
    }

    if (timerKey.current === decision.key) {
      return;
    }

    clearTimer();
    onRecoveryDecision?.(decision);
    scheduleAction(decision.key, Math.max(0, decision.delayMs ?? 0), () => {
      void reconnectStreamRef.current();
    });
  }, [
    canStart,
    engine,
    operationInFlight,
    onRecoveryDecision,
    quality.fps,
    quality.videoBitrateKbps,
    runStreamOperation,
    snapshot.health.bitrateKbps,
    snapshot.health.droppedFrames,
    snapshot.health.elapsedSeconds,
    snapshot.health.fps,
    snapshot.health.reconnectAttempts,
    snapshot.platform,
    snapshot.state.startedAt,
    snapshot.state.status
  ]);
};
