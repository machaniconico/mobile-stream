import { afterEach, describe, expect, it, vi } from "vitest";
import { initialStreamState, type StreamStatus } from "../domain/streamState";
import type { LiveCasterNative, NativeEngineSnapshot } from "./LiveCasterNative";
import {
  NativeReconnectCancelledError,
  NativeReconnectConfirmationError,
  NativeReconnectTimeoutError,
  reconnectNativeStreamFailClosed,
  reconnectNativeStreamWithPublishConfirmation
} from "./NativeReconnectConfirmation";
import { NativeStreamStopConfirmationError } from "./NativeStreamStopConfirmation";

describe("native reconnect publish confirmation", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits for a new publish generation with both video and audio evidence", async () => {
    const harness = createReconnectHarness(nativeSnapshot({
      status: "live",
      publishGeneration: 7,
      videoFrames: 120,
      audioFrames: 240
    }));
    const pending = reconnectNativeStreamWithPublishConfirmation(harness.engine, { timeoutMs: 5_000 });
    const settled = vi.fn();
    void pending.then(settled);

    harness.emit(nativeSnapshot({
      status: "live",
      publishGeneration: 7,
      videoFrames: 121,
      audioFrames: 241
    }));
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();

    harness.emit(nativeSnapshot({
      status: "live",
      publishGeneration: 6,
      videoFrames: 1,
      audioFrames: 1
    }));
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();

    harness.emit(nativeSnapshot({
      status: "live",
      publishGeneration: 8,
      videoFrames: 1,
      audioFrames: 1,
      updatedAt: 999
    }));
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();

    const recovered = nativeSnapshot({
      status: "live",
      publishGeneration: 8,
      videoFrames: 1,
      audioFrames: 1
    });
    harness.emit(recovered);

    await expect(pending).resolves.toBe(recovered);
    expect(harness.listenerCount()).toBe(0);
  });

  it("accepts generation one from a new iOS publish session", async () => {
    const harness = createReconnectHarness(nativeSnapshot({
      platform: "ios",
      status: "live",
      publishSessionId: "pub-1",
      publishGeneration: 7,
      videoFrames: 120,
      audioFrames: 240,
      updatedAt: 1_000.25
    }));
    const pending = reconnectNativeStreamWithPublishConfirmation(harness.engine, { timeoutMs: 5_000 });
    const recovered = nativeSnapshot({
      platform: "ios",
      status: "live",
      publishSessionId: "pub-2",
      publishGeneration: 1,
      videoFrames: 1,
      audioFrames: 1,
      updatedAt: 1_000.75
    });

    harness.emit(recovered);

    await expect(pending).resolves.toBe(recovered);
    expect(harness.listenerCount()).toBe(0);
  });

  it("rejects a fractional runtime timestamp that regresses across iOS publish sessions", async () => {
    const harness = createReconnectHarness(nativeSnapshot({
      platform: "ios",
      status: "live",
      publishSessionId: "pub-1",
      publishGeneration: 7,
      updatedAt: 1_000.75
    }));
    const pending = reconnectNativeStreamWithPublishConfirmation(harness.engine, { timeoutMs: 5_000 });
    const settled = vi.fn();
    void pending.then(settled);

    harness.emit(nativeSnapshot({
      platform: "ios",
      status: "live",
      publishSessionId: "pub-2",
      publishGeneration: 1,
      videoFrames: 1,
      audioFrames: 1,
      updatedAt: 1_000.5
    }));
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();

    const recovered = nativeSnapshot({
      platform: "ios",
      status: "live",
      publishSessionId: "pub-2",
      publishGeneration: 1,
      videoFrames: 1,
      audioFrames: 1,
      updatedAt: 1_000.75
    });
    harness.emit(recovered);
    await expect(pending).resolves.toBe(recovered);
  });

  it("rejects a generation reset within the same iOS publish session", async () => {
    const harness = createReconnectHarness(nativeSnapshot({
      platform: "ios",
      status: "live",
      publishSessionId: "pub-1",
      publishGeneration: 7
    }));
    const pending = reconnectNativeStreamWithPublishConfirmation(harness.engine, { timeoutMs: 5_000 });
    const settled = vi.fn();
    void pending.then(settled);

    harness.emit(nativeSnapshot({
      platform: "ios",
      status: "live",
      publishSessionId: "pub-1",
      publishGeneration: 1,
      videoFrames: 1,
      audioFrames: 1,
      updatedAt: 1_001
    }));
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();

    const recovered = nativeSnapshot({
      platform: "ios",
      status: "live",
      publishSessionId: "pub-1",
      publishGeneration: 8,
      videoFrames: 1,
      audioFrames: 1,
      updatedAt: 1_001
    });
    harness.emit(recovered);
    await expect(pending).resolves.toBe(recovered);
  });

  it("does not let a new current ID bypass monotonic generation without a baseline ID", async () => {
    const harness = createReconnectHarness(nativeSnapshot({
      platform: "ios",
      status: "live",
      publishGeneration: 7
    }));
    const pending = reconnectNativeStreamWithPublishConfirmation(harness.engine, { timeoutMs: 5_000 });
    const settled = vi.fn();
    void pending.then(settled);

    harness.emit(nativeSnapshot({
      platform: "ios",
      status: "live",
      publishSessionId: "pub-2",
      publishGeneration: 1,
      videoFrames: 1,
      audioFrames: 1,
      updatedAt: 1_001
    }));
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();

    const recovered = nativeSnapshot({
      platform: "ios",
      status: "live",
      publishSessionId: "pub-2",
      publishGeneration: 8,
      videoFrames: 1,
      audioFrames: 1,
      updatedAt: 1_001
    });
    harness.emit(recovered);
    await expect(pending).resolves.toBe(recovered);
  });

  it("does not accept video-only or audio-only recovery", async () => {
    const harness = createReconnectHarness(nativeSnapshot({ status: "live", publishGeneration: 2 }));
    const pending = reconnectNativeStreamWithPublishConfirmation(harness.engine, { timeoutMs: 5_000 });
    const settled = vi.fn();
    void pending.then(settled);

    harness.emit(nativeSnapshot({ status: "live", publishGeneration: 3, videoFrames: 1 }));
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();

    harness.emit(nativeSnapshot({ status: "live", publishGeneration: 3, audioFrames: 1 }));
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();

    const recovered = nativeSnapshot({ status: "live", publishGeneration: 3, videoFrames: 2, audioFrames: 2 });
    harness.emit(recovered);
    await expect(pending).resolves.toBe(recovered);
  });

  it("waits for reconnect command completion even when evidence arrives first", async () => {
    const harness = createReconnectHarness(
      nativeSnapshot({ status: "live", publishGeneration: 4 }),
      { reconnectMode: "pending" }
    );
    const pending = reconnectNativeStreamWithPublishConfirmation(harness.engine, { timeoutMs: 5_000 });
    const recovered = nativeSnapshot({ status: "live", publishGeneration: 5, videoFrames: 1, audioFrames: 1 });
    const settled = vi.fn();
    void pending.then(settled);

    harness.emit(recovered);
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();

    harness.resolveReconnect();
    await expect(pending).resolves.toBe(recovered);
  });

  it("waits for fresh media if recovery was lost before the reconnect command completed", async () => {
    const harness = createReconnectHarness(
      nativeSnapshot({ status: "live", publishGeneration: 4 }),
      { reconnectMode: "pending" }
    );
    const pending = reconnectNativeStreamWithPublishConfirmation(harness.engine, { timeoutMs: 5_000 });
    const transient = nativeSnapshot({ status: "live", publishGeneration: 5, videoFrames: 1, audioFrames: 1 });
    harness.emit(transient);
    harness.emit(nativeSnapshot({ status: "reconnecting", publishGeneration: 5 }));
    harness.resolveReconnect();
    await Promise.resolve();
    await Promise.resolve();
    expect(harness.listenerCount()).toBe(1);

    const recovered = nativeSnapshot({ status: "live", publishGeneration: 6, videoFrames: 1, audioFrames: 1 });
    harness.emit(recovered);
    await expect(pending).resolves.toBe(recovered);
    expect(harness.listenerCount()).toBe(0);
  });

  it("rejects terminal native failure and releases its subscription", async () => {
    const harness = createReconnectHarness(nativeSnapshot({ status: "live", publishGeneration: 4 }));
    const pending = reconnectNativeStreamWithPublishConfirmation(harness.engine, { timeoutMs: 5_000 });

    harness.emit(nativeSnapshot({ status: "failed", publisherState: "failed", error: "RTMP reconnect failed" }));

    await expect(pending).rejects.toThrow(NativeReconnectConfirmationError);
    await expect(pending).rejects.toThrow("RTMP reconnect failed");
    expect(harness.listenerCount()).toBe(0);
  });

  it("allows automatic recovery to leave an existing failed baseline", async () => {
    const harness = createReconnectHarness(
      nativeSnapshot({ status: "failed", publisherState: "failed", error: "prior failure" }),
      { reconnectMode: "pending" }
    );
    const pending = reconnectNativeStreamWithPublishConfirmation(harness.engine, { timeoutMs: 5_000 });

    expect(harness.reconnect).toHaveBeenCalledTimes(1);
    harness.emit(nativeSnapshot({ status: "reconnecting", publisherState: "reconnecting" }));
    harness.resolveReconnect();
    const recovered = nativeSnapshot({ status: "live", publishGeneration: 1, videoFrames: 1, audioFrames: 1 });
    harness.emit(recovered);

    await expect(pending).resolves.toBe(recovered);
  });

  it("times out command acceptance or publish evidence with one deadline", async () => {
    vi.useFakeTimers();
    const harness = createReconnectHarness(
      nativeSnapshot({ status: "live", publishGeneration: 4 }),
      { reconnectMode: "pending" }
    );
    const pending = reconnectNativeStreamWithPublishConfirmation(harness.engine, { timeoutMs: 1_000 });
    const rejection = expect(pending).rejects.toThrow(NativeReconnectTimeoutError);

    await vi.advanceTimersByTimeAsync(1_000);

    await rejection;
    expect(harness.listenerCount()).toBe(0);
    harness.rejectReconnect(new Error("late reconnect rejection"));
    await vi.runAllTicks();
  });

  it("can be aborted so an operator Stop can preempt reconnect", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const harness = createReconnectHarness(
      nativeSnapshot({ status: "live", publishGeneration: 4 }),
      { reconnectMode: "pending" }
    );
    const pending = reconnectNativeStreamWithPublishConfirmation(harness.engine, {
      timeoutMs: 30_000,
      signal: controller.signal
    });

    controller.abort();

    await expect(pending).rejects.toThrow(NativeReconnectCancelledError);
    expect(harness.listenerCount()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    harness.rejectReconnect(new Error("late reconnect rejection"));
    await vi.runAllTicks();
  });

  it("fails closed to confirmed idle when reconnect recovery fails", async () => {
    const onCleanupConfirmed = vi.fn();
    const harness = createReconnectHarness(nativeSnapshot({ status: "live", publishGeneration: 4 }));
    const pending = reconnectNativeStreamFailClosed(harness.engine, {
      timeoutMs: 5_000,
      onCleanupConfirmed
    });

    harness.emit(nativeSnapshot({ status: "failed", publisherState: "failed", error: "reconnect failed" }));

    await expect(pending).rejects.toThrow("reconnect failed");
    expect(harness.stop).toHaveBeenCalledTimes(1);
    expect(onCleanupConfirmed).toHaveBeenCalledTimes(1);
    expect(harness.engine.getSnapshot().state.status).toBe("idle");
  });

  it("surfaces failed reconnect cleanup as a Stop confirmation failure", async () => {
    const harness = createReconnectHarness(
      nativeSnapshot({ status: "live", publishGeneration: 4 }),
      { stopMode: "reject" }
    );
    const pending = reconnectNativeStreamFailClosed(harness.engine, { timeoutMs: 5_000 });

    harness.emit(nativeSnapshot({ status: "failed", publisherState: "failed", error: "reconnect failed" }));

    await expect(pending).rejects.toThrow(NativeStreamStopConfirmationError);
    expect(harness.stop).toHaveBeenCalledTimes(1);
  });

  it("does not duplicate Stop when operator cancellation will perform it", async () => {
    const controller = new AbortController();
    const harness = createReconnectHarness(
      nativeSnapshot({ status: "live", publishGeneration: 4 }),
      { reconnectMode: "pending" }
    );
    const pending = reconnectNativeStreamFailClosed(harness.engine, {
      timeoutMs: 5_000,
      signal: controller.signal
    });

    controller.abort();

    await expect(pending).rejects.toThrow(NativeReconnectCancelledError);
    expect(harness.stop).not.toHaveBeenCalled();
    harness.rejectReconnect(new Error("late reconnect rejection"));
  });

  it("requires a reconnecting-to-live transition for the mock engine", async () => {
    const harness = createReconnectHarness(mockSnapshot("live"));
    const pending = reconnectNativeStreamWithPublishConfirmation(harness.engine, { timeoutMs: 5_000 });
    const settled = vi.fn();
    void pending.then(settled);

    harness.emit(mockSnapshot("live"));
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();

    harness.emit(mockSnapshot("reconnecting"));
    const recovered = mockSnapshot("live");
    harness.emit(recovered);
    await expect(pending).resolves.toBe(recovered);
  });

  it("still settles when native unsubscribe throws", async () => {
    const harness = createReconnectHarness(nativeSnapshot({ status: "live", publishGeneration: 1 }), {
      unsubscribeThrows: true
    });
    const pending = reconnectNativeStreamWithPublishConfirmation(harness.engine, { timeoutMs: 5_000 });
    const recovered = nativeSnapshot({ status: "live", publishGeneration: 2, videoFrames: 1, audioFrames: 1 });

    harness.emit(recovered);

    await expect(pending).resolves.toBe(recovered);
    expect(harness.listenerCount()).toBe(0);
  });
});

interface NativeSnapshotOptions {
  platform?: "ios" | "android";
  status: StreamStatus;
  publisherState?: string;
  publishSessionId?: string;
  publishGeneration?: number;
  videoFrames?: number;
  audioFrames?: number;
  error?: string;
  stale?: boolean;
  updatedAt?: number;
}

const nativeSnapshot = ({
  platform = "android",
  status,
  publisherState = status === "live" ? "published" : status,
  publishSessionId,
  publishGeneration = 0,
  videoFrames = 0,
  audioFrames = 0,
  error,
  stale = false,
  updatedAt = 1_000
}: NativeSnapshotOptions): NativeEngineSnapshot => ({
  platform,
  state: {
    ...initialStreamState,
    status,
    startedAt: status === "idle" ? null : 1_000,
    error
  },
  health: initialStreamState.health,
  nativeRuntime: {
    platform,
    runtimeStatus: status,
    updatedAt,
    stale,
    publisher: {
      state: publisherState,
      publishSessionId,
      publishGeneration,
      currentPublishVideoFrames: videoFrames,
      currentPublishAudioFrames: audioFrames,
      lastError: error ?? ""
    }
  } as NativeEngineSnapshot["nativeRuntime"]
});

const mockSnapshot = (status: StreamStatus): NativeEngineSnapshot => ({
  platform: "mock",
  state: {
    ...initialStreamState,
    status,
    startedAt: status === "idle" ? null : 1_000
  },
  health: initialStreamState.health,
  nativeRuntime: null
});

const createReconnectHarness = (
  initialSnapshot: NativeEngineSnapshot,
  options: {
    reconnectMode?: "resolve" | "pending";
    stopMode?: "resolve" | "reject";
    unsubscribeThrows?: boolean;
  } = {}
) => {
  let snapshot = initialSnapshot;
  let pendingReconnect: { resolve: () => void; reject: (error: unknown) => void } | null = null;
  const listeners = new Set<(next: NativeEngineSnapshot) => void>();
  const emit = (next: NativeEngineSnapshot) => {
    snapshot = next;
    listeners.forEach((listener) => listener(next));
  };
  const reconnect = vi.fn(async () => {
    if (options.reconnectMode === "pending") {
      await new Promise<void>((resolve, reject) => {
        pendingReconnect = { resolve, reject };
      });
    }
  });
  const stop = vi.fn(async () => {
    if (options.stopMode === "reject") {
      throw new Error("native stop rejected");
    }
    emit({
      ...snapshot,
      state: {
        ...snapshot.state,
        status: "idle",
        startedAt: null,
        error: undefined
      },
      health: initialStreamState.health,
      nativeRuntime: null
    });
  });
  const engine = {
    getSnapshot: () => snapshot,
    subscribe: (listener: (next: NativeEngineSnapshot) => void) => {
      listeners.add(listener);
      listener(snapshot);
      return () => {
        listeners.delete(listener);
        if (options.unsubscribeThrows) {
          throw new Error("unsubscribe failed");
        }
      };
    },
    reconnect,
    stop
  } as unknown as LiveCasterNative;

  return {
    engine,
    reconnect,
    stop,
    listenerCount: () => listeners.size,
    emit,
    resolveReconnect: () => {
      pendingReconnect?.resolve();
      pendingReconnect = null;
    },
    rejectReconnect: (error: unknown) => {
      pendingReconnect?.reject(error);
      pendingReconnect = null;
    }
  };
};
