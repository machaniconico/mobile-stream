import {
  createLocalTestRecordingClipId,
  isCommandOnlyError,
  isRecordingBusy,
  localTestRecordingLimits as limits,
  localTestRecordingStartTimeoutMs,
  normalizeLocalTestRecordingDurationMs,
  normalizeLocalTestRecordingState,
  resolveLocalTestRecordingSpec,
  type LocalTestRecordingAbortReason,
  type LocalTestRecordingState,
  type LocalTestRecordingStopReason
} from "../domain/localTestRecording";
import type { StudioProfile } from "../domain/profiles";
import type { StreamStatus } from "../domain/streamState";
import {
  success,
  failure,
  type LocalTestRecordingEngine,
  type LocalTestRecordingResult as Result
} from "./LocalTestRecordingEngine";

interface Options {
  engine?: LocalTestRecordingEngine;
  getProfile: () => StudioProfile;
  now: () => number;
  schedule?: (fn: () => void, ms: number) => unknown;
  cancelSchedule?: (handle: unknown) => void;
}
async function invoke(command: () => Promise<Result> | Result): Promise<Result> {
  try {
    const result = await command();
    return result.ok ? success : failure(result.code);
  } catch {
    return failure("engine-failed");
  }
}
export function createLocalTestRecordingController({
  engine,
  getProfile,
  now,
  schedule = (fn, ms) => setTimeout(fn, ms),
  cancelSchedule = (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)
}: Options) {
  let lastError: LocalTestRecordingState["lastError"] = null;
  let active = false,
    busy = false,
    starting = false,
    serial = 0,
    generation = 0;
  const listeners = new Set<(state: LocalTestRecordingState) => void>();
  let unsubscribe: (() => void) | undefined;
  let cancelWatchdog: (() => void) | undefined;
  let cancelCommand: (() => void) | undefined;
  function getState() {
    const state = normalizeLocalTestRecordingState(engine?.getState());
    return { ...state, lastError: lastError ?? state.lastError };
  }
  function notify() {
    const state = getState();
    if (state.status !== "recording") cancelWatchdog?.();
    for (const listener of listeners) {
      try {
        listener(state);
      } catch {
        /* Keep other subscribers active. */
      }
    }
  }
  function connect() {
    unsubscribe ??= engine?.subscribe(notify);
  }
  function report(result: Result, token = generation) {
    if (token !== generation) return failure("cancelled");
    if (result.ok || !isCommandOnlyError(result.code)) {
      lastError = result.ok ? null : result.code;
      notify();
    }
    return result;
  }
  function invalidate() {
    generation++;
    starting = false;
    cancelCommand?.();
    cancelWatchdog?.();
    return generation;
  }
  async function abort(reason: LocalTestRecordingAbortReason) {
    const token = invalidate();
    lastError = null;
    const result = await invoke(() => engine?.abort(reason) ?? success);
    return report(result, token);
  }
  // Resolve cancellation even if permission prompts or a platform command never settle.
  function timed(command: () => Promise<Result>, ms: number, token: number) {
    return new Promise<Result>((resolve) => {
      let settled = false;
      function finish(result: Result) {
        if (settled) return;
        settled = true;
        cancelSchedule(handle);
        cancelCommand = undefined;
        resolve(result);
      }
      const handle = schedule(() => {
        if (settled || token !== generation) return;
        finish(failure("timeout"));
        invalidate();
        void invoke(() => engine?.abort("timeout") ?? success);
        report(failure("timeout"));
      }, ms);
      cancelCommand = () => finish(failure("cancelled"));
      void invoke(command).then(finish);
    });
  }
  async function stop(reason: LocalTestRecordingStopReason) {
    if (!engine) return failure("not-supported");
    if (getState().status !== "recording" || cancelCommand) return failure("not-recording");
    cancelWatchdog?.();
    const token = generation;
    const result = await timed(() => engine.stop(reason), limits.stopTimeoutMs, token);
    return token !== generation && !result.ok && result.code === "timeout" ? result : report(result, token);
  }
  async function start(ms: number, { includeMic = false } = {}): Promise<Result> {
    const state = getState();
    if (!engine || !state.capability.supported) return failure("not-supported");
    if (active) return failure("stream-active");
    if (busy) return failure("operation-busy");
    if (starting || cancelCommand || isRecordingBusy(state.status)) return failure("recording-busy");
    connect();
    starting = true;
    lastError = null;
    const token = ++generation;
    const durationMs = normalizeLocalTestRecordingDurationMs(ms);
    const result = await timed(
      async () => {
        if (state.status === "ready") {
          const discarded = await engine.discard();
          if (token !== generation || engine.getState().epoch !== state.epoch) return failure("cancelled");
          if (!discarded.ok) return discarded;
          if (busy) return failure("operation-busy");
        }
        const {
          quality,
          broadcastMixer: { mic }
        } = getProfile();
        return engine.start({
          schemaVersion: 1,
          clipId: createLocalTestRecordingClipId(now(), ++serial),
          durationMs,
          epoch: state.epoch,
          spec: resolveLocalTestRecordingSpec(quality, state.backend),
          includeMic: includeMic === true && !mic.muted && mic.volume > 0
        });
      },
      localTestRecordingStartTimeoutMs(state.backend),
      token
    );
    if (token !== generation) return !result.ok && result.code === "timeout" ? result : failure("cancelled");
    starting = false;
    if (result.ok && getState().status === "recording") {
      const handle = schedule(() => {
        if (token === generation && getState().status === "recording") void stop("max-duration");
      }, durationMs + limits.stopGraceMs);
      cancelWatchdog = () => {
        cancelSchedule(handle);
        cancelWatchdog = undefined;
      };
    }
    return report(result, token);
  }
  return {
    getState,
    start,
    abort,
    stop: () => stop("user"),
    subscribe(listener: (state: LocalTestRecordingState) => void) {
      connect();
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setStreamStatus(status: StreamStatus) {
      active = status !== "idle" && status !== "failed";
      if (active && (starting || getState().status !== "idle")) void abort("stream-active");
    },
    setOperationBusy(value: boolean) {
      busy = value;
    },
    async discard() {
      if (starting || isRecordingBusy(getState().status)) return abort("user");
      const token = invalidate();
      return report(await invoke(() => engine?.discard() ?? success), token);
    },
    async exportClip() {
      const token = generation;
      return report(await invoke(() => engine?.exportClip?.() ?? failure("not-supported")), token);
    },
    getPlaybackSource: () => engine?.getPlaybackSource?.() ?? null,
    dispose() {
      void abort("dispose");
      listeners.clear();
      unsubscribe?.();
      unsubscribe = undefined;
      engine?.dispose();
    }
  };
}
