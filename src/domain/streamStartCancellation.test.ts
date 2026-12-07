import { describe, expect, it, vi } from "vitest";
import { StreamOperationCancelledError } from "./streamOperation";
import {
  streamStartCancellationMessage,
  throwIfStreamStartCancelled,
  withStreamStartCancellation
} from "./streamStartCancellation";

describe("stream start cancellation", () => {
  it("rejects a pending stage as soon as the operator aborts it", async () => {
    const controller = new AbortController();
    const pending = withStreamStartCancellation(new Promise<never>(() => undefined), controller.signal);
    const rejection = expect(pending).rejects.toEqual(
      new StreamOperationCancelledError(streamStartCancellationMessage)
    );

    controller.abort();

    await rejection;
  });

  it("does not let a late operation result replace cancellation", async () => {
    const controller = new AbortController();
    let resolveOperation: ((value: string) => void) | undefined;
    const operation = new Promise<string>((resolve) => {
      resolveOperation = resolve;
    });
    const pending = withStreamStartCancellation(operation, controller.signal);
    const rejection = expect(pending).rejects.toThrow(streamStartCancellationMessage);

    controller.abort();
    resolveOperation?.("late-success");

    await rejection;
  });

  it("passes through completion and removes the abort listener", async () => {
    const controller = new AbortController();
    const addEventListener = vi.spyOn(controller.signal, "addEventListener");
    const removeEventListener = vi.spyOn(controller.signal, "removeEventListener");

    await expect(withStreamStartCancellation(Promise.resolve("ready"), controller.signal)).resolves.toBe("ready");

    expect(addEventListener).toHaveBeenCalledWith("abort", expect.any(Function), { once: true });
    expect(removeEventListener).toHaveBeenCalledWith("abort", expect.any(Function));
  });

  it("fails before starting another stage when the signal is already aborted", () => {
    const controller = new AbortController();
    controller.abort();

    expect(() => throwIfStreamStartCancelled(controller.signal)).toThrow(streamStartCancellationMessage);
  });
});
