import { errorToSafeMessage } from "../domain/sensitiveText";
import type { LiveCasterNative, NativeEngineSnapshot } from "./LiveCasterNative";

export const nativeStreamStopConfirmationTimeoutMs = 10_000;
const maxNativeStreamStopConfirmationTimeoutMs = 60_000;

export interface NativeStreamStopConfirmationOptions {
  timeoutMs?: number;
  forceCommand?: boolean;
}

export class NativeStreamStopConfirmationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NativeStreamStopConfirmationError";
  }
}

export class NativeStreamStopTimeoutError extends NativeStreamStopConfirmationError {
  constructor(timeoutMs: number) {
    super(
      `Native stream stop was not confirmed within ${Math.ceil(timeoutMs / 1_000)} seconds. Retry Stop and check the platform dashboard.`
    );
    this.name = "NativeStreamStopTimeoutError";
  }
}

export const stopNativeStreamWithConfirmation = async (
  engine: LiveCasterNative,
  options: NativeStreamStopConfirmationOptions = {}
): Promise<NativeEngineSnapshot> => {
  const initialSnapshot = engine.getSnapshot();
  if (initialSnapshot.state.status === "idle" && options.forceCommand !== true) {
    return initialSnapshot;
  }

  const timeoutMs = normalizeTimeout(options.timeoutMs);
  return new Promise<NativeEngineSnapshot>((resolve, reject) => {
    let settled = false;
    let stopCommandCompleted = false;
    let unsubscribe: (() => void) | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;

    const releaseSubscription = () => {
      const current = unsubscribe;
      unsubscribe = undefined;
      try {
        current?.();
      } catch {
        // A broken native unsubscribe must not prevent the bounded result from settling.
      }
    };
    const cleanup = () => {
      if (timeout) {
        clearTimeout(timeout);
        timeout = undefined;
      }
      releaseSubscription();
    };
    const finish = (result: { snapshot: NativeEngineSnapshot } | { error: Error }) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      if ("snapshot" in result) {
        resolve(result.snapshot);
      } else {
        reject(result.error);
      }
    };
    const inspect = (snapshot: NativeEngineSnapshot) => {
      if (stopCommandCompleted && snapshot.state.status === "idle") {
        finish({ snapshot });
      }
    };

    try {
      unsubscribe = engine.subscribe(inspect);
      if (settled) {
        releaseSubscription();
        return;
      }
    } catch {
      // The stop promise and a final snapshot read still provide bounded confirmation.
    }

    timeout = setTimeout(() => {
      finish({ error: new NativeStreamStopTimeoutError(timeoutMs) });
    }, timeoutMs);

    let stopOperation: Promise<void>;
    try {
      stopOperation = Promise.resolve(engine.stop());
    } catch (error) {
      stopOperation = Promise.reject(error);
    }
    const stopPromise = observeLateRejection(stopOperation);
    void stopPromise.then(
      () => {
        if (settled) {
          return;
        }
        stopCommandCompleted = true;
        try {
          inspect(engine.getSnapshot());
        } catch {
          finish({
            error: new NativeStreamStopConfirmationError("Native stream stop status could not be confirmed.")
          });
        }
      },
      (error) => {
        if (settled) {
          return;
        }
        finish({
          error: new NativeStreamStopConfirmationError(
            errorToSafeMessage(error, "Native stream stop failed before it could be confirmed.")
          )
        });
      }
    );
  });
};

const normalizeTimeout = (timeoutMs: number | undefined): number => {
  if (!Number.isFinite(timeoutMs)) {
    return nativeStreamStopConfirmationTimeoutMs;
  }
  return Math.min(maxNativeStreamStopConfirmationTimeoutMs, Math.max(1, Math.round(timeoutMs!)));
};

const observeLateRejection = <T>(promise: Promise<T>): Promise<T> => {
  void promise.catch(() => undefined);
  return promise;
};
