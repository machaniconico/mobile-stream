import { afterEach, describe, expect, it, vi } from "vitest";
import { createSceneFromTemplate } from "../domain/scene";
import { createNativeSceneTransitionRequest } from "../domain/nativeSceneTransition";
import { NativeSceneUpdateQueue, type NativeSceneUpdateRequest } from "./NativeSceneUpdateQueue";

const scene = createSceneFromTemplate("main");
const update = (id: string): NativeSceneUpdateRequest => ({
  scene: { ...scene, id },
  runtime: {},
  transition: createNativeSceneTransitionRequest(scene, { kind: "fade", durationMs: 300 })
});

describe("NativeSceneUpdateQueue", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("serializes delivery and coalesces queued updates to the latest request", async () => {
    let releaseFirst: (() => void) | undefined;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const delivered: string[] = [];
    const target = {
      updateScene: vi.fn(async (nextScene: typeof scene) => {
        delivered.push(nextScene.id);
        if (delivered.length === 1) {
          await firstGate;
        }
      })
    };
    const queue = new NativeSceneUpdateQueue(target);

    queue.enqueue(update("scene-a"));
    await waitUntil(() => delivered.length === 1);
    queue.enqueue(update("scene-b"));
    queue.enqueue(update("scene-c"));
    releaseFirst?.();
    await waitUntil(() => delivered.length === 2);

    expect(delivered).toEqual(["scene-a", "scene-c"]);
  });

  it("retains a rejected latest request and retries it after the next enqueue", async () => {
    const errors: string[] = [];
    let shouldFail = true;
    const target = {
      updateScene: vi.fn(async (nextScene: typeof scene) => {
        if (shouldFail) {
          shouldFail = false;
          throw new Error(`failed ${nextScene.id}`);
        }
      })
    };
    const queue = new NativeSceneUpdateQueue(target, {
      onError: (error) => errors.push((error as Error).message)
    });
    const request = update("scene-retry");

    queue.enqueue(request);
    await waitUntil(() => errors.length === 1);
    queue.enqueue(request);
    await waitUntil(() => target.updateScene.mock.calls.length === 2);

    expect(errors).toEqual(["failed scene-retry"]);
  });

  it("invalidates in-flight callbacks and pending work when cleared", async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const success = vi.fn();
    const target = { updateScene: vi.fn(async () => gate) };
    const queue = new NativeSceneUpdateQueue(target, { onSuccess: success });

    queue.enqueue(update("scene-a"));
    await waitUntil(() => target.updateScene.mock.calls.length === 1);
    queue.enqueue(update("scene-b"));
    queue.clear();
    release?.();
    await Promise.resolve();
    await Promise.resolve();

    expect(target.updateScene).toHaveBeenCalledTimes(1);
    expect(success).not.toHaveBeenCalled();
  });

  it("quarantines a stalled update instead of applying a newer request concurrently", async () => {
    vi.useFakeTimers();
    let rejectFirst!: (error: Error) => void;
    const errors = vi.fn();
    const timeouts = vi.fn();
    const success = vi.fn();
    const target = {
      updateScene: vi.fn((nextScene: typeof scene) => {
        if (nextScene.id === "scene-a") {
          return new Promise<void>((_resolve, reject) => {
            rejectFirst = reject;
          });
        }
        return Promise.resolve();
      })
    };
    const queue = new NativeSceneUpdateQueue(
      target,
      { onError: errors, onSuccess: success, onTimeout: timeouts },
      { timeoutMs: 1_000 }
    );

    queue.enqueue(update("scene-a"));
    queue.enqueue(update("scene-b"));
    queue.enqueue(update("scene-c"));
    expect(target.updateScene).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1_000);

    expect(errors).toHaveBeenCalledTimes(1);
    expect(timeouts).toHaveBeenCalledTimes(1);
    expect(target.updateScene.mock.calls.map(([nextScene]) => nextScene.id)).toEqual(["scene-a"]);
    expect(success).not.toHaveBeenCalled();

    queue.enqueue(update("scene-d"));
    await vi.advanceTimersByTimeAsync(0);
    expect(target.updateScene).toHaveBeenCalledTimes(1);

    rejectFirst(new Error("late scene rejection"));
    await vi.runAllTicks();

    queue.resetAfterNativeIdleConfirmation();
    queue.enqueue(update("scene-after-stop"));
    await vi.advanceTimersByTimeAsync(0);
    expect(target.updateScene.mock.calls.map(([nextScene]) => nextScene.id)).toEqual([
      "scene-a",
      "scene-after-stop"
    ]);
    expect(success).toHaveBeenCalledTimes(1);
  });

  it("isolates a new session from the previous session's pending timeout", async () => {
    vi.useFakeTimers();
    let finishCurrent!: () => void;
    const onTimeout = vi.fn();
    const onSuccess = vi.fn();
    const target = {
      updateScene: vi.fn((nextScene: typeof scene) => {
        if (nextScene.id === "old-session") return new Promise<void>(() => undefined);
        if (nextScene.id === "new-session") return new Promise<void>((resolve) => { finishCurrent = resolve; });
        return Promise.resolve();
      })
    };
    const queue = new NativeSceneUpdateQueue(target, { onTimeout, onSuccess }, { timeoutMs: 1_000 });

    queue.enqueue(update("old-session"));
    await vi.advanceTimersByTimeAsync(500);
    queue.resetAfterNativeIdleConfirmation();
    queue.enqueue(update("new-session"));
    queue.enqueue(update("next-scene"));
    await vi.advanceTimersByTimeAsync(500);

    expect(onTimeout).not.toHaveBeenCalled();
    expect(target.updateScene.mock.calls.map(([nextScene]) => nextScene.id)).toEqual(["old-session", "new-session"]);
    finishCurrent();
    await vi.advanceTimersByTimeAsync(0);
    expect(onSuccess.mock.calls.map(([request]) => request.scene.id)).toEqual(["new-session", "next-scene"]);
  });

  it("requires confirmed native Stop before a timed-out request can be retried", async () => {
    vi.useFakeTimers();
    let attempt = 0;
    const errors = vi.fn();
    const target = {
      updateScene: vi.fn(() => {
        attempt += 1;
        return attempt === 1 ? new Promise<void>(() => undefined) : Promise.resolve();
      })
    };
    const queue = new NativeSceneUpdateQueue(target, { onError: errors }, { timeoutMs: 1_000 });
    const request = update("scene-retry-after-timeout");

    queue.enqueue(request);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(errors).toHaveBeenCalledTimes(1);

    queue.enqueue(request);
    await vi.advanceTimersByTimeAsync(0);

    expect(target.updateScene).toHaveBeenCalledTimes(1);

    queue.resetAfterNativeIdleConfirmation();
    queue.enqueue(request);
    await vi.advanceTimersByTimeAsync(0);

    expect(target.updateScene).toHaveBeenCalledTimes(2);
  });

  it("does not dispatch a newer request when the timed-out native call fulfills late", async () => {
    vi.useFakeTimers();
    let resolveFirst!: () => void;
    const target = {
      updateScene: vi.fn((nextScene: typeof scene) =>
        nextScene.id === "scene-late"
          ? new Promise<void>((resolve) => {
              resolveFirst = resolve;
            })
          : Promise.resolve()
      )
    };
    const queue = new NativeSceneUpdateQueue(target, {}, { timeoutMs: 1_000 });

    queue.enqueue(update("scene-late"));
    queue.enqueue(update("scene-newer"));
    await vi.advanceTimersByTimeAsync(1_000);
    resolveFirst();
    await vi.runAllTicks();
    queue.enqueue(update("scene-newest"));
    await vi.advanceTimersByTimeAsync(0);

    expect(target.updateScene.mock.calls.map(([nextScene]) => nextScene.id)).toEqual(["scene-late"]);
  });

  it("keeps clear quarantined after an in-flight timeout until native Stop is confirmed", async () => {
    vi.useFakeTimers();
    const success = vi.fn();
    const timeout = vi.fn();
    const target = {
      updateScene: vi.fn((nextScene: typeof scene) =>
        nextScene.id === "scene-old" ? new Promise<void>(() => undefined) : Promise.resolve()
      )
    };
    const queue = new NativeSceneUpdateQueue(
      target,
      { onSuccess: success, onTimeout: timeout },
      { timeoutMs: 1_000 }
    );

    queue.enqueue(update("scene-old"));
    queue.clear();
    queue.enqueue(update("scene-new"));
    await vi.advanceTimersByTimeAsync(1_000);

    expect(target.updateScene.mock.calls.map(([nextScene]) => nextScene.id)).toEqual(["scene-old"]);
    expect(success).not.toHaveBeenCalled();
    expect(timeout).toHaveBeenCalledTimes(1);

    queue.resetAfterNativeIdleConfirmation();
    queue.enqueue(update("scene-after-stop"));
    await vi.advanceTimersByTimeAsync(0);

    expect(target.updateScene.mock.calls.map(([nextScene]) => nextScene.id)).toEqual([
      "scene-old",
      "scene-after-stop"
    ]);
    expect(success).toHaveBeenCalledTimes(1);
    expect(success.mock.calls[0]?.[0].scene.id).toBe("scene-after-stop");
  });
});

const waitUntil = async (predicate: () => boolean): Promise<void> => {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error("Timed out waiting for native scene queue state.");
};
