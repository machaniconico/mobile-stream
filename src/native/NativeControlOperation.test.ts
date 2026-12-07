import { afterEach, describe, expect, it, vi } from "vitest";
import {
  NativeControlOperationTimeoutError,
  withNativeControlDeadline
} from "./NativeControlOperation";

describe("native control operation deadline", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns the native result before the deadline", async () => {
    await expect(
      withNativeControlDeadline(async () => "applied", { kind: "scene-update", timeoutMs: 1_000 })
    ).resolves.toBe("applied");
  });

  it("preserves native rejection details before the deadline", async () => {
    await expect(
      withNativeControlDeadline(async () => {
        throw new Error("native update rejected");
      }, { kind: "quality-update", timeoutMs: 1_000 })
    ).rejects.toThrow("native update rejected");
  });

  it("turns synchronous bridge failures into promise rejection", async () => {
    await expect(
      withNativeControlDeadline(() => {
        throw new Error("bridge unavailable");
      }, { kind: "scene-update", timeoutMs: 1_000 })
    ).rejects.toThrow("bridge unavailable");
  });

  it("times out a stalled native bridge and ignores late settlement", async () => {
    vi.useFakeTimers();
    let rejectNative!: (error: Error) => void;
    const pending = withNativeControlDeadline(
      () => new Promise<void>((_resolve, reject) => {
        rejectNative = reject;
      }),
      { kind: "privacy-shield-scene", timeoutMs: 1_000 }
    );
    const rejection = expect(pending).rejects.toMatchObject({
      name: "NativeControlOperationTimeoutError",
      kind: "privacy-shield-scene",
      timeoutMs: 1_000
    });

    await vi.advanceTimersByTimeAsync(1_000);
    await rejection;

    rejectNative(new Error("late native rejection"));
    await vi.runAllTicks();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("uses a bounded default for invalid timeout input", async () => {
    vi.useFakeTimers();
    const pending = withNativeControlDeadline(
      () => new Promise<void>(() => undefined),
      { kind: "quality-update", timeoutMs: Number.NaN }
    );
    const rejection = expect(pending).rejects.toThrow(NativeControlOperationTimeoutError);

    await vi.advanceTimersByTimeAsync(11_999);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);

    await rejection;
  });

  it("caps caller-supplied deadlines", async () => {
    vi.useFakeTimers();
    const pending = withNativeControlDeadline(
      () => new Promise<void>(() => undefined),
      { kind: "scene-update", timeoutMs: 900_000 }
    );
    const rejection = expect(pending).rejects.toMatchObject({ timeoutMs: 60_000 });

    await vi.advanceTimersByTimeAsync(60_000);

    await rejection;
  });
});
