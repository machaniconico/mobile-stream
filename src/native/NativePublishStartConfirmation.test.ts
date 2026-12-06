import { afterEach, describe, expect, it, vi } from "vitest";
import type { NativeEngineSnapshot } from "./LiveCasterNative";
import { NativeStreamStopConfirmationError } from "./NativeStreamStopConfirmation";
import {
  NativePublishStartCancelledError,
  NativePublishStartConfirmationError,
  startNativeStreamWithPublishConfirmation
} from "./NativePublishStartConfirmation";

describe("native publish start confirmation", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits for published video and audio evidence from the current generation", async () => {
    const engine = new FakeLiveCaster(nativeSnapshot({ publisherState: "connecting" }));
    const pending = startNativeStreamWithPublishConfirmation(engine.asEngine(), { timeoutMs: 5_000 });

    engine.emit(nativeSnapshot({
      status: "live",
      publisherState: "published",
      publishGeneration: 1,
      currentPublishVideoFrames: 1,
      currentPublishAudioFrames: 0
    }));
    await Promise.resolve();
    await Promise.resolve();
    expect(engine.stopCount).toBe(0);
    expect(engine.listenerCount).toBe(1);

    const confirmed = nativeSnapshot({
      status: "live",
      publisherState: "published",
      publishGeneration: 1,
      currentPublishVideoFrames: 2,
      currentPublishAudioFrames: 1
    });
    engine.emit(confirmed);

    await expect(pending).resolves.toBe(confirmed);
    expect(engine.stopCount).toBe(0);
    expect(engine.listenerCount).toBe(0);
  });

  it("does not accept evidence retained from the generation that existed before start", async () => {
    const retained = nativeSnapshot({
      status: "live",
      publisherState: "published",
      publishGeneration: 7,
      currentPublishVideoFrames: 120,
      currentPublishAudioFrames: 240
    });
    const engine = new FakeLiveCaster(retained, { preserveSnapshotOnStart: true });
    const pending = startNativeStreamWithPublishConfirmation(engine.asEngine(), { timeoutMs: 5_000 });
    const settled = vi.fn();
    void pending.then(settled);

    engine.emit(nativeSnapshot({
      status: "live",
      publisherState: "published",
      publishGeneration: 7,
      currentPublishVideoFrames: 121,
      currentPublishAudioFrames: 241
    }));
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();

    engine.emit(nativeSnapshot({
      status: "live",
      publisherState: "published",
      publishGeneration: 6,
      currentPublishVideoFrames: 1,
      currentPublishAudioFrames: 1
    }));
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();

    engine.emit(nativeSnapshot({
      status: "live",
      publisherState: "published",
      publishGeneration: 8,
      currentPublishVideoFrames: 1,
      currentPublishAudioFrames: 1,
      updatedAt: 999
    }));
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();

    const nextGeneration = nativeSnapshot({
      status: "live",
      publisherState: "published",
      publishGeneration: 8,
      currentPublishVideoFrames: 1,
      currentPublishAudioFrames: 1
    });
    engine.emit(nextGeneration);

    await expect(pending).resolves.toBe(nextGeneration);
  });

  it("requires a new generation even when the retained baseline was not yet complete", async () => {
    const retainedPreparing = nativeSnapshot({
      publisherState: "connecting",
      publishGeneration: 7
    });
    const engine = new FakeLiveCaster(retainedPreparing, { preserveSnapshotOnStart: true });
    const pending = startNativeStreamWithPublishConfirmation(engine.asEngine(), { timeoutMs: 5_000 });
    const settled = vi.fn();
    void pending.then(settled);

    engine.emit(nativeSnapshot({
      status: "live",
      publisherState: "published",
      publishGeneration: 7,
      currentPublishVideoFrames: 1,
      currentPublishAudioFrames: 1
    }));
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();

    const nextGeneration = nativeSnapshot({
      status: "live",
      publisherState: "published",
      publishGeneration: 8,
      currentPublishVideoFrames: 1,
      currentPublishAudioFrames: 1
    });
    engine.emit(nextGeneration);

    await expect(pending).resolves.toBe(nextGeneration);
  });

  it("accepts generation one of a new broadcast after a previous broadcast reconnected", async () => {
    const retained = nativeSnapshot({
      status: "idle",
      publisherState: "published",
      publishGeneration: 7,
      updatedAt: 2_000
    });
    const engine = new FakeLiveCaster(retained);
    const pending = startNativeStreamWithPublishConfirmation(engine.asEngine(), { timeoutMs: 5_000 });
    const settled = vi.fn();
    void pending.then(settled);

    const current = nativeSnapshot({
      status: "live",
      publisherState: "published",
      publishGeneration: 1,
      currentPublishVideoFrames: 1,
      currentPublishAudioFrames: 1,
      updatedAt: 3_100
    });
    engine.emit(current);
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();

    const newBroadcast = { ...current, state: { ...current.state, startedAt: 3_000 } };
    engine.emit(newBroadcast);

    await expect(pending).resolves.toBe(newBroadcast);
    expect(engine.stopCount).toBe(0);
  });

  it("keeps waiting through reconnecting state", async () => {
    const engine = new FakeLiveCaster(nativeSnapshot({ publisherState: "connecting" }));
    const pending = startNativeStreamWithPublishConfirmation(engine.asEngine(), { timeoutMs: 5_000 });
    const settled = vi.fn();
    void pending.then(settled);

    engine.emit(nativeSnapshot({
      status: "reconnecting",
      publisherState: "reconnecting"
    }));
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();

    const recovered = nativeSnapshot({
      status: "live",
      publisherState: "published",
      publishGeneration: 2,
      currentPublishVideoFrames: 1,
      currentPublishAudioFrames: 1
    });
    engine.emit(recovered);

    await expect(pending).resolves.toBe(recovered);
  });

  it("rejects stale runtime evidence until a fresh native snapshot arrives", async () => {
    const engine = new FakeLiveCaster(nativeSnapshot({ publisherState: "connecting" }));
    const pending = startNativeStreamWithPublishConfirmation(engine.asEngine(), { timeoutMs: 5_000 });
    const settled = vi.fn();
    void pending.then(settled);

    engine.emit(nativeSnapshot({
      status: "live",
      publisherState: "published",
      publishGeneration: 1,
      currentPublishVideoFrames: 1,
      currentPublishAudioFrames: 1,
      stale: true
    }));
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();

    const fresh = nativeSnapshot({
      status: "live",
      publisherState: "published",
      publishGeneration: 1,
      currentPublishVideoFrames: 2,
      currentPublishAudioFrames: 2
    });
    engine.emit(fresh);

    await expect(pending).resolves.toBe(fresh);
  });

  it("fails and stops the native session when publishing fails", async () => {
    const engine = new FakeLiveCaster(nativeSnapshot({ publisherState: "connecting" }));
    const pending = startNativeStreamWithPublishConfirmation(engine.asEngine(), { timeoutMs: 5_000 });

    engine.emit(nativeSnapshot({
      status: "failed",
      publisherState: "failed",
      error: "RTMP connection failed"
    }));

    await expect(pending).rejects.toThrow(NativePublishStartConfirmationError);
    expect(engine.stopCount).toBe(1);
    expect(engine.listenerCount).toBe(0);
  });

  it("preserves a native failure that settles before a later abort", async () => {
    const controller = new AbortController();
    const engine = new FakeLiveCaster(nativeSnapshot({ publisherState: "connecting" }));
    const pending = startNativeStreamWithPublishConfirmation(engine.asEngine(), {
      timeoutMs: 5_000,
      signal: controller.signal
    });
    await Promise.resolve();
    await Promise.resolve();

    engine.emit(nativeSnapshot({
      status: "failed",
      publisherState: "failed",
      error: "RTMP connection failed"
    }));
    controller.abort();

    await expect(pending).rejects.toThrow("RTMP connection failed");
    expect(engine.stopCount).toBe(1);
    expect(engine.listenerCount).toBe(0);
  });

  it("times out, unsubscribes, and stops a session without publish evidence", async () => {
    vi.useFakeTimers();
    const engine = new FakeLiveCaster(nativeSnapshot({ publisherState: "connecting" }));
    const pending = startNativeStreamWithPublishConfirmation(engine.asEngine(), { timeoutMs: 1_000 });
    const rejection = expect(pending).rejects.toThrow("did not confirm current video and audio delivery");

    await vi.advanceTimersByTimeAsync(1_000);

    await rejection;
    expect(engine.stopCount).toBe(1);
    expect(engine.listenerCount).toBe(0);
  });

  it("times out while start is still pending and stops with the same total deadline", async () => {
    vi.useFakeTimers();
    const engine = new FakeLiveCaster(nativeSnapshot({ publisherState: "connecting" }), {
      startMode: "pending"
    });
    const pending = startNativeStreamWithPublishConfirmation(engine.asEngine(), { timeoutMs: 1_000 });
    const rejection = expect(pending).rejects.toThrow("did not confirm current video and audio delivery");

    await vi.advanceTimersByTimeAsync(1_000);

    await rejection;
    expect(engine.stopCount).toBe(1);
    expect(engine.listenerCount).toBe(0);

    engine.rejectStart(new Error("late start rejection"));
    await vi.runAllTicks();
  });

  it("requests bounded cleanup again when an abandoned start later fulfills", async () => {
    vi.useFakeTimers();
    const onLateCleanupFailure = vi.fn();
    const engine = new FakeLiveCaster(nativeSnapshot({ publisherState: "connecting" }), {
      startMode: "pending",
      stopMode: "pending-after-first"
    });
    const pending = startNativeStreamWithPublishConfirmation(engine.asEngine(), {
      timeoutMs: 1_000,
      onLateCleanupFailure
    });
    const rejection = expect(pending).rejects.toThrow("did not confirm current video and audio delivery");

    await vi.advanceTimersByTimeAsync(1_000);
    await rejection;
    expect(engine.stopCount).toBe(1);

    engine.resolveStart();
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.stopCount).toBe(2);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(onLateCleanupFailure).toHaveBeenCalledTimes(1);
    expect(onLateCleanupFailure.mock.calls[0]?.[0]).toMatchObject({
      name: "NativeStreamStopTimeoutError"
    });
    engine.rejectStop(new Error("late second stop rejection"));
    await vi.runAllTicks();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("subtracts time spent starting from the native confirmation deadline", async () => {
    vi.useFakeTimers();
    const engine = new FakeLiveCaster(nativeSnapshot({ publisherState: "connecting" }), {
      startMode: "pending"
    });
    const pending = startNativeStreamWithPublishConfirmation(engine.asEngine(), { timeoutMs: 1_000 });
    const rejection = expect(pending).rejects.toThrow("did not confirm current video and audio delivery");

    await vi.advanceTimersByTimeAsync(600);
    engine.resolveStart();
    await vi.advanceTimersByTimeAsync(0);

    expect(engine.listenerCount).toBe(1);
    await vi.advanceTimersByTimeAsync(399);
    expect(engine.stopCount).toBe(0);

    await vi.advanceTimersByTimeAsync(1);

    await rejection;
    expect(engine.stopCount).toBe(1);
    expect(engine.listenerCount).toBe(0);
  });

  it("aborts an in-flight confirmation and stops the native session", async () => {
    const controller = new AbortController();
    const engine = new FakeLiveCaster(nativeSnapshot({ publisherState: "connecting" }));
    const pending = startNativeStreamWithPublishConfirmation(engine.asEngine(), {
      timeoutMs: 5_000,
      signal: controller.signal
    });

    controller.abort();

    await expect(pending).rejects.toThrow(NativePublishStartCancelledError);
    expect(engine.stopCount).toBe(1);
    expect(engine.listenerCount).toBe(0);
  });

  it("aborts while start is still pending and still performs bounded cleanup", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const engine = new FakeLiveCaster(nativeSnapshot({ publisherState: "connecting" }), {
      startMode: "pending"
    });
    const pending = startNativeStreamWithPublishConfirmation(engine.asEngine(), {
      timeoutMs: 5_000,
      signal: controller.signal
    });

    controller.abort();

    await expect(pending).rejects.toThrow(NativePublishStartCancelledError);
    expect(engine.stopCount).toBe(1);
    expect(engine.listenerCount).toBe(0);

    engine.resolveStart();
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.stopCount).toBe(2);
  });

  it("does not hang forever when cleanup stop never resolves", async () => {
    vi.useFakeTimers();
    const engine = new FakeLiveCaster(nativeSnapshot({ publisherState: "connecting" }), {
      startMode: "pending",
      stopMode: "pending"
    });
    const pending = startNativeStreamWithPublishConfirmation(engine.asEngine(), { timeoutMs: 1_000 });
    const rejection = pending.catch((error) => error as Error);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(engine.stopCount).toBe(1);

    await vi.advanceTimersByTimeAsync(5_000);

    const error = await rejection;
    if (!(error instanceof Error)) {
      throw new Error("Expected failed-start cleanup to reject.");
    }
    expect(error).toBeInstanceOf(NativeStreamStopConfirmationError);
    expect(error.message).toContain(
      "Native cleanup also failed: Native stream stop was not confirmed within 5 seconds."
    );
    engine.rejectStop(new Error("late stop rejection"));
    await vi.runAllTicks();
  });

  it("does not finish failed-start cleanup until native idle is confirmed", async () => {
    vi.useFakeTimers();
    const engine = new FakeLiveCaster(nativeSnapshot({ publisherState: "connecting" }), {
      startMode: "pending",
      stopMode: "resolve-without-idle"
    });
    const pending = startNativeStreamWithPublishConfirmation(engine.asEngine(), { timeoutMs: 1_000 });
    const settled = vi.fn();
    void pending.catch(settled);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(engine.stopCount).toBe(1);
    expect(settled).not.toHaveBeenCalled();

    engine.emit(nativeSnapshot({ status: "idle" }));
    await expect(pending).rejects.toThrow("did not confirm current video and audio delivery");
    expect(settled).toHaveBeenCalledTimes(1);

    engine.rejectStart(new Error("late start rejection"));
    await vi.runAllTicks();
  });

  it("accepts the browser mock after its state becomes live", async () => {
    const engine = new FakeLiveCaster(mockSnapshot("preparing"), { startSnapshot: mockSnapshot("live") });

    await expect(startNativeStreamWithPublishConfirmation(engine.asEngine(), { timeoutMs: 1_000 }))
      .resolves.toMatchObject({ platform: "mock", state: { status: "live" } });
  });

  it("still confirms publishing when native unsubscribe throws", async () => {
    const engine = new FakeLiveCaster(nativeSnapshot({ publisherState: "connecting" }), {
      unsubscribeThrows: true
    });
    const pending = startNativeStreamWithPublishConfirmation(engine.asEngine(), { timeoutMs: 1_000 });
    const confirmed = nativeSnapshot({
      status: "live",
      publisherState: "published",
      publishGeneration: 1,
      currentPublishVideoFrames: 1,
      currentPublishAudioFrames: 1
    });

    engine.emit(confirmed);

    await expect(pending).resolves.toBe(confirmed);
    expect(engine.listenerCount).toBe(0);
  });
});

interface NativeSnapshotOptions {
  status?: "idle" | "preparing" | "live" | "reconnecting" | "stopping" | "failed";
  publisherState?: string;
  publishGeneration?: number;
  currentPublishVideoFrames?: number;
  currentPublishAudioFrames?: number;
  error?: string;
  stale?: boolean;
  updatedAt?: number;
}

const nativeSnapshot = ({
  status = "preparing",
  publisherState = "",
  publishGeneration = 0,
  currentPublishVideoFrames = 0,
  currentPublishAudioFrames = 0,
  error,
  stale = false,
  updatedAt = 1_000
}: NativeSnapshotOptions): NativeEngineSnapshot => ({
  platform: "android",
  state: {
    status,
    startedAt: status === "live" ? 1_000 : null,
    error,
    health: health(status)
  },
  health: health(status),
  nativeRuntime: {
    platform: "android",
    runtimeStatus: status,
    updatedAt,
    stale,
    publisher: {
      state: publisherState,
      publishGeneration,
      currentPublishVideoFrames,
      currentPublishAudioFrames,
      lastError: error ?? ""
    }
  } as NativeEngineSnapshot["nativeRuntime"]
});

const mockSnapshot = (status: "preparing" | "live"): NativeEngineSnapshot => ({
  platform: "mock",
  state: {
    status,
    startedAt: status === "live" ? 1_000 : null,
    health: health(status)
  },
  health: health(status)
});

const health = (status: string) => ({
  bitrateKbps: 0,
  droppedFrames: 0,
  fps: 0,
  elapsedSeconds: 0,
  reconnectAttempts: 0,
  message: status
});

class FakeLiveCaster {
  private snapshot: NativeEngineSnapshot;
  private readonly listeners = new Set<(snapshot: NativeEngineSnapshot) => void>();
  private readonly preserveSnapshotOnStart: boolean;
  private readonly startSnapshot: NativeEngineSnapshot | null;
  private readonly startMode: "resolve" | "pending";
  private readonly stopMode: "resolve" | "resolve-without-idle" | "pending" | "pending-after-first";
  private readonly unsubscribeThrows: boolean;
  private pendingStart:
    | { resolve: () => void; reject: (error: unknown) => void }
    | null = null;
  private pendingStop:
    | { resolve: () => void; reject: (error: unknown) => void }
    | null = null;
  stopCount = 0;

  constructor(
    snapshot: NativeEngineSnapshot,
    options: {
      preserveSnapshotOnStart?: boolean;
      startSnapshot?: NativeEngineSnapshot;
      startMode?: "resolve" | "pending";
      stopMode?: "resolve" | "resolve-without-idle" | "pending" | "pending-after-first";
      unsubscribeThrows?: boolean;
    } = {}
  ) {
    this.snapshot = snapshot;
    this.preserveSnapshotOnStart = options.preserveSnapshotOnStart === true;
    this.startSnapshot = options.startSnapshot ?? null;
    this.startMode = options.startMode ?? "resolve";
    this.stopMode = options.stopMode ?? "resolve";
    this.unsubscribeThrows = options.unsubscribeThrows === true;
  }

  get listenerCount(): number {
    return this.listeners.size;
  }

  asEngine() {
    return this as unknown as import("./LiveCasterNative").LiveCasterNative;
  }

  getSnapshot(): NativeEngineSnapshot {
    return this.snapshot;
  }

  subscribe(listener: (snapshot: NativeEngineSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
      if (this.unsubscribeThrows) {
        throw new Error("native unsubscribe failed");
      }
    };
  }

  async start(): Promise<void> {
    if (this.startMode === "pending") {
      return await new Promise<void>((resolve, reject) => {
        this.pendingStart = { resolve, reject };
      });
    }
    if (this.startSnapshot) {
      this.emit(this.startSnapshot);
    } else if (!this.preserveSnapshotOnStart) {
      this.emit(nativeSnapshot({ publisherState: "connecting" }));
    }
  }

  async stop(): Promise<void> {
    this.stopCount += 1;
    if (this.stopMode === "pending" || (this.stopMode === "pending-after-first" && this.stopCount > 1)) {
      return await new Promise<void>((resolve, reject) => {
        this.pendingStop = { resolve, reject };
      });
    }
    if (this.stopMode === "resolve-without-idle") {
      return;
    }
    this.emit({
      ...mockSnapshot("preparing"),
      platform: this.snapshot.platform,
      state: {
        ...this.snapshot.state,
        status: "idle",
        startedAt: null,
        error: undefined
      },
      health: health("idle"),
      nativeRuntime: null
    });
  }

  rejectStart(error: unknown): void {
    this.pendingStart?.reject(error);
    this.pendingStart = null;
  }

  resolveStart(): void {
    this.pendingStart?.resolve();
    this.pendingStart = null;
  }

  rejectStop(error: unknown): void {
    this.pendingStop?.reject(error);
    this.pendingStop = null;
  }

  emit(snapshot: NativeEngineSnapshot): void {
    this.snapshot = snapshot;
    this.listeners.forEach((listener) => listener(snapshot));
  }
}
