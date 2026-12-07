import { afterEach, describe, expect, it, vi } from "vitest";
import { scheduleStreamOperationWhenGateAvailable } from "./StreamOperationGateScheduler";

describe("stream operation gate scheduler", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs once after the requested delay when the gate is free", async () => {
    vi.useFakeTimers();
    const onReady = vi.fn();
    scheduleStreamOperationWhenGateAvailable({
      operationInFlight: { current: false },
      delayMs: 1_000,
      onReady
    });

    await vi.advanceTimersByTimeAsync(999);
    expect(onReady).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it("keeps the action pending until a busy operation gate is released", async () => {
    vi.useFakeTimers();
    const operationInFlight = { current: true };
    const onReady = vi.fn();
    scheduleStreamOperationWhenGateAvailable({
      operationInFlight,
      delayMs: 1_000,
      retryDelayMs: 250,
      onReady
    });

    await vi.advanceTimersByTimeAsync(1_000);
    expect(onReady).not.toHaveBeenCalled();
    operationInFlight.current = false;
    await vi.advanceTimersByTimeAsync(249);
    expect(onReady).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(onReady).toHaveBeenCalledTimes(1);
    await vi.runAllTimersAsync();
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it("cancels both the initial deadline and gate retries", async () => {
    vi.useFakeTimers();
    const operationInFlight = { current: true };
    const onReady = vi.fn();
    const schedule = scheduleStreamOperationWhenGateAvailable({
      operationInFlight,
      delayMs: 0,
      onReady
    });

    await vi.advanceTimersByTimeAsync(0);
    schedule.cancel();
    operationInFlight.current = false;
    await vi.runAllTimersAsync();

    expect(onReady).not.toHaveBeenCalled();
  });
});
