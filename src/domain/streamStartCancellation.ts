import { StreamOperationCancelledError } from "./streamOperation";

export const streamStartCancellationMessage = "Stream start cancelled by the operator.";

export const throwIfStreamStartCancelled = (signal?: AbortSignal | null): void => {
  if (signal?.aborted) {
    throw new StreamOperationCancelledError(streamStartCancellationMessage);
  }
};

export const withStreamStartCancellation = <T>(
  operation: Promise<T>,
  signal?: AbortSignal | null
): Promise<T> => {
  if (!signal) {
    return operation;
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false;

    const settle = (handler: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      signal.removeEventListener("abort", onAbort);
      handler();
    };
    const onAbort = () => {
      settle(() => reject(new StreamOperationCancelledError(streamStartCancellationMessage)));
    };

    signal.addEventListener("abort", onAbort, { once: true });
    operation.then(
      (value) => settle(() => resolve(value)),
      (error) => settle(() => reject(error))
    );

    if (signal.aborted) {
      onAbort();
    }
  });
};
