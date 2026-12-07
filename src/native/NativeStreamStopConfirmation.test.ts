import { describe, expect, it, vi } from "vitest";
import { initialStreamState, type StreamStatus } from "../domain/streamState";
import type { LiveCasterNative, NativeEngineSnapshot } from "./LiveCasterNative";
import {
  NativeStreamStopTimeoutError,
  stopNativeStreamWithConfirmation
} from "./NativeStreamStopConfirmation";

describe("native stream stop confirmation", () => {
  it("waits until the native snapshot confirms idle", async () => {
    const harness = createStopHarness("live", async () => undefined);
    const pending = stopNativeStreamWithConfirmation(harness.engine, { timeoutMs: 1_000 });

    await Promise.resolve();
    expect(harness.stop).toHaveBeenCalledTimes(1);
    expect(harness.listenerCount()).toBe(1);

    harness.emit("stopping");
    harness.emit("idle");

    await expect(pending).resolves.toMatchObject({ state: { status: "idle" } });
    expect(harness.listenerCount()).toBe(0);
  });

  it("waits for idle again if the earlier idle notification was superseded before stop completed", async () => {
    let completeStop!: () => void;
    const harness = createStopHarness("live", () => new Promise<void>((resolve) => {
      completeStop = resolve;
    }));
    const pending = stopNativeStreamWithConfirmation(harness.engine, { timeoutMs: 1_000 });
    const settled = vi.fn();
    void pending.then(settled);

    harness.emit("idle");
    harness.emit("stopping");
    completeStop();
    await Promise.resolve();
    expect(harness.listenerCount()).toBe(1);
    expect(settled).not.toHaveBeenCalled();

    harness.emit("idle");
    await expect(pending).resolves.toBe(harness.engine.getSnapshot());
    expect(harness.listenerCount()).toBe(0);
  });

  it("bounds a stalled stop and leaves a fresh retry path", async () => {
    vi.useFakeTimers();
    try {
      const harness = createStopHarness("live", () => new Promise<void>(() => undefined));
      const first = stopNativeStreamWithConfirmation(harness.engine, { timeoutMs: 1_000 });
      const rejection = expect(first).rejects.toThrow(NativeStreamStopTimeoutError);

      await vi.advanceTimersByTimeAsync(1_000);
      await rejection;
      expect(harness.listenerCount()).toBe(0);

      harness.setStopImplementation(async () => {
        harness.emit("idle");
      });
      await expect(stopNativeStreamWithConfirmation(harness.engine, { timeoutMs: 1_000 })).resolves.toMatchObject({
        state: { status: "idle" }
      });
      expect(harness.stop).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("observes a late stop rejection after timeout", async () => {
    vi.useFakeTimers();
    try {
      let rejectStop!: (error: Error) => void;
      const harness = createStopHarness(
        "live",
        () => new Promise<void>((_resolve, reject) => {
          rejectStop = reject;
        })
      );
      const pending = stopNativeStreamWithConfirmation(harness.engine, { timeoutMs: 1_000 });
      const rejection = expect(pending).rejects.toThrow(NativeStreamStopTimeoutError);

      await vi.advanceTimersByTimeAsync(1_000);
      await rejection;
      rejectStop(new Error("late native rejection"));
      await vi.runAllTicks();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not send another stop command when already idle", async () => {
    const harness = createStopHarness("idle", async () => undefined);

    await expect(stopNativeStreamWithConfirmation(harness.engine)).resolves.toMatchObject({ state: { status: "idle" } });
    expect(harness.stop).not.toHaveBeenCalled();
  });

  it("can force a stop command for unconfirmed preparation cleanup even when the snapshot is idle", async () => {
    const harness = createStopHarness("idle", async () => undefined);

    await expect(
      stopNativeStreamWithConfirmation(harness.engine, { forceCommand: true, timeoutMs: 1_000 })
    ).resolves.toMatchObject({ state: { status: "idle" } });
    expect(harness.stop).toHaveBeenCalledTimes(1);
  });

  it("still settles and clears its timer when native unsubscribe throws", async () => {
    vi.useFakeTimers();
    try {
      const harness = createStopHarness("live", async () => undefined, { unsubscribeThrows: true });
      const pending = stopNativeStreamWithConfirmation(harness.engine, { timeoutMs: 1_000 });

      await Promise.resolve();
      harness.emit("idle");

      await expect(pending).resolves.toMatchObject({ state: { status: "idle" } });
      expect(harness.listenerCount()).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

const createStopHarness = (
  initialStatus: StreamStatus,
  initialStop: () => Promise<void>,
  options: { unsubscribeThrows?: boolean } = {}
) => {
  let snapshot = createSnapshot(initialStatus);
  let stopImplementation = initialStop;
  const listeners = new Set<(next: NativeEngineSnapshot) => void>();
  const stop = vi.fn(() => stopImplementation());
  const engine = {
    getSnapshot: () => snapshot,
    subscribe: (listener: (next: NativeEngineSnapshot) => void) => {
      listeners.add(listener);
      listener(snapshot);
      return () => {
        listeners.delete(listener);
        if (options.unsubscribeThrows) {
          throw new Error("native unsubscribe failed");
        }
      };
    },
    stop
  } as unknown as LiveCasterNative;

  return {
    engine,
    stop,
    listenerCount: () => listeners.size,
    setStopImplementation: (implementation: () => Promise<void>) => {
      stopImplementation = implementation;
    },
    emit: (status: StreamStatus) => {
      snapshot = createSnapshot(status);
      listeners.forEach((listener) => listener(snapshot));
    }
  };
};

const createSnapshot = (status: StreamStatus): NativeEngineSnapshot => ({
  platform: "android",
  state: {
    ...initialStreamState,
    status
  },
  health: initialStreamState.health,
  nativeRuntime: null
});
