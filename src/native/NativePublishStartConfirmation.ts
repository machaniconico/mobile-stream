import { errorToSafeMessage } from "../domain/sensitiveText";
import type { LiveCasterNative, NativeEngineSnapshot } from "./LiveCasterNative";
import {
  NativeStreamStopConfirmationError,
  stopNativeStreamWithConfirmation
} from "./NativeStreamStopConfirmation";

export const nativePublishStartConfirmationTimeoutMs = 60_000;
const maxNativePublishStartConfirmationTimeoutMs = 300_000;
const nativePublishStartCleanupTimeoutMs = 5_000;

export interface NativePublishStartConfirmationOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  onCleanupConfirmed?: () => void;
  onLateCleanupFailure?: (error: unknown) => void;
}

export class NativePublishStartConfirmationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NativePublishStartConfirmationError";
  }
}

export class NativePublishStartCancelledError extends NativePublishStartConfirmationError {
  constructor(message = "Stream start was cancelled before native publishing was confirmed.") {
    super(message);
    this.name = "NativePublishStartCancelledError";
  }
}

export class NativePublishStartCleanupError extends NativeStreamStopConfirmationError {
  constructor(message: string) {
    super(message);
    this.name = "NativePublishStartCleanupError";
  }
}

interface NativePublishStartBaseline {
  platform: NativeEngineSnapshot["platform"];
  mockLive: boolean;
  publishGeneration: number;
  runtimeUpdatedAt: number;
  startedAt: number | null;
}

class NativePublishStartTimeoutError extends NativePublishStartConfirmationError {
  constructor(timeoutMs: number) {
    super(
      `Native publisher did not confirm current video and audio delivery within ${Math.ceil(timeoutMs / 1_000)} seconds.`
    );
  }
}

export const startNativeStreamWithPublishConfirmation = async (
  engine: LiveCasterNative,
  options: NativePublishStartConfirmationOptions = {}
): Promise<NativeEngineSnapshot> => {
  throwIfAborted(options.signal);
  const baseline = createBaseline(engine.getSnapshot());
  const timeoutMs = normalizeTimeout(options.timeoutMs);
  const deadlineAt = Date.now() + timeoutMs;
  const startPromise = observeLateRejection(engine.start());
  let startResolved = false;
  let startWasAbandoned = false;
  let startFulfilled = false;
  let abandonmentCleanupFinished = false;
  let lateStartCleanupRequested = false;

  const requestLateStartCleanup = () => {
    if (
      !startWasAbandoned ||
      !startFulfilled ||
      !abandonmentCleanupFinished ||
      lateStartCleanupRequested
    ) {
      return;
    }
    lateStartCleanupRequested = true;
    void stopWithBoundedCleanup(engine).then(
      () => notifyCleanupConfirmed(options.onCleanupConfirmed),
      (error) => {
        try {
          options.onLateCleanupFailure?.(error);
        } catch {
          // Audit callback failures must not create an unhandled rejection.
        }
      }
    );
  };
  void startPromise.then(
    () => {
      startFulfilled = true;
      requestLateStartCleanup();
    },
    () => undefined
  );

  try {
    await waitForStart(startPromise, deadlineAt, options.signal, timeoutMs);
    startResolved = true;
    throwIfAborted(options.signal);
    return await waitForNativePublishStart(engine, baseline, deadlineAt, options.signal, timeoutMs);
  } catch (error) {
    if (!startResolved && !requiresCleanupAfterStartFailure(error)) {
      throw error;
    }
    const abandonedPendingStart = !startResolved && !startFulfilled;
    if (abandonedPendingStart) {
      startWasAbandoned = true;
    }

    try {
      await stopWithBoundedCleanup(engine);
      notifyCleanupConfirmed(options.onCleanupConfirmed);
    } catch (stopError) {
      const startMessage = errorToSafeMessage(error, "Native publishing was not confirmed.");
      const stopMessage = errorToSafeMessage(stopError, "Native stop confirmation failed.");
      throw new NativePublishStartCleanupError(`${startMessage} Native cleanup also failed: ${stopMessage}`);
    } finally {
      if (abandonedPendingStart) {
        abandonmentCleanupFinished = true;
        requestLateStartCleanup();
      }
    }
    throw error;
  }
};

const waitForNativePublishStart = (
  engine: LiveCasterNative,
  baseline: NativePublishStartBaseline,
  deadlineAt: number,
  signal: AbortSignal | undefined,
  timeoutMs: number
): Promise<NativeEngineSnapshot> => {
  const remainingMs = remainingUntil(deadlineAt);
  if (remainingMs <= 0) {
    return Promise.reject(createTimeoutError(timeoutMs));
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let unsubscribe: (() => void) | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;

    const releaseSubscription = () => {
      const current = unsubscribe;
      unsubscribe = undefined;
      try {
        current?.();
      } catch {
        // A broken native unsubscribe must not prevent confirmation from settling.
      }
    };
    const cleanup = () => {
      if (timeout) {
        clearTimeout(timeout);
        timeout = undefined;
      }
      signal?.removeEventListener("abort", handleAbort);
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
      const failure = createTerminalFailure(snapshot);
      if (failure) {
        finish({ error: failure });
        return;
      }
      if (isConfirmedPublishStart(snapshot, baseline)) {
        finish({ snapshot });
      }
    };
    function handleAbort() {
      finish({ error: new NativePublishStartCancelledError() });
    }

    signal?.addEventListener("abort", handleAbort, { once: true });
    if (signal?.aborted) {
      handleAbort();
      return;
    }

    try {
      unsubscribe = engine.subscribe(inspect);
      if (settled) {
        releaseSubscription();
        return;
      }
    } catch (error) {
      finish({
        error: new NativePublishStartConfirmationError(
          errorToSafeMessage(error, "Native publish status could not be observed.")
        )
      });
      return;
    }

    timeout = setTimeout(() => {
      finish({
        error: createTimeoutError(timeoutMs)
      });
    }, remainingMs);
  });
};

const waitForStart = (
  startPromise: Promise<void>,
  deadlineAt: number,
  signal: AbortSignal | undefined,
  timeoutMs: number
): Promise<void> => {
  const remainingMs = remainingUntil(deadlineAt);
  if (remainingMs <= 0) {
    return Promise.reject(createTimeoutError(timeoutMs));
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (timeout) {
        clearTimeout(timeout);
      }
      signal?.removeEventListener("abort", handleAbort);
    };
    const finish = (result: { ok: true } | { error: Error }) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      if ("ok" in result) {
        resolve();
      } else {
        reject(result.error);
      }
    };
    function handleAbort() {
      finish({ error: new NativePublishStartCancelledError() });
    }

    signal?.addEventListener("abort", handleAbort, { once: true });
    if (signal?.aborted) {
      handleAbort();
      return;
    }

    timeout = setTimeout(() => {
      finish({ error: createTimeoutError(timeoutMs) });
    }, remainingMs);

    void startPromise.then(
      () => finish({ ok: true }),
      (error) => finish({ error: normalizeStartError(signal, error) })
    );
  });
};

const stopWithBoundedCleanup = async (engine: LiveCasterNative): Promise<void> => {
  await stopNativeStreamWithConfirmation(engine, {
    timeoutMs: nativePublishStartCleanupTimeoutMs,
    forceCommand: true
  });
};

const observeLateRejection = <T>(promise: Promise<T>): Promise<T> => {
  void promise.catch(() => undefined);
  return promise;
};

const notifyCleanupConfirmed = (callback: (() => void) | undefined): void => {
  try {
    callback?.();
  } catch {
    // Cleanup confirmation remains valid even if a UI observer fails.
  }
};

const requiresCleanupAfterStartFailure = (error: unknown): boolean =>
  error instanceof NativePublishStartCancelledError || error instanceof NativePublishStartTimeoutError;

const normalizeStartError = (signal: AbortSignal | undefined, error: unknown): Error => {
  if (signal?.aborted) {
    return new NativePublishStartCancelledError();
  }
  return error instanceof Error ? error : new Error(String(error));
};

const createTimeoutError = (timeoutMs: number): NativePublishStartTimeoutError =>
  new NativePublishStartTimeoutError(timeoutMs);

const remainingUntil = (deadlineAt: number): number => Math.max(0, deadlineAt - Date.now());

const createBaseline = (snapshot: NativeEngineSnapshot): NativePublishStartBaseline => ({
  platform: snapshot.platform,
  mockLive: snapshot.platform === "mock" && snapshot.state.status === "live",
  publishGeneration: positiveInteger(snapshot.nativeRuntime?.publisher.publishGeneration),
  runtimeUpdatedAt: positiveInteger(snapshot.nativeRuntime?.updatedAt),
  startedAt: finiteStartedAt(snapshot.state.startedAt)
});

const isConfirmedPublishStart = (
  snapshot: NativeEngineSnapshot,
  baseline: NativePublishStartBaseline
): boolean => {
  if (snapshot.platform !== baseline.platform || !hasCompletePublishEvidence(snapshot)) {
    return false;
  }
  if (snapshot.platform === "mock") {
    return !baseline.mockLive || finiteStartedAt(snapshot.state.startedAt) !== baseline.startedAt;
  }
  const publishGeneration = positiveInteger(snapshot.nativeRuntime?.publisher.publishGeneration);
  const runtimeUpdatedAt = positiveInteger(snapshot.nativeRuntime?.updatedAt);
  const startedAt = finiteStartedAt(snapshot.state.startedAt);
  // Native publish generations restart at one for each broadcast. A new start
  // after the baseline observation supersedes its retained generation counter.
  const hasNewBroadcast = startedAt !== null && startedAt > baseline.runtimeUpdatedAt &&
    (baseline.startedAt === null || startedAt > baseline.startedAt);
  return runtimeUpdatedAt >= baseline.runtimeUpdatedAt &&
    (hasNewBroadcast || publishGeneration > baseline.publishGeneration);
};

const hasCompletePublishEvidence = (snapshot: NativeEngineSnapshot): boolean => {
  if (snapshot.state.status !== "live") {
    return false;
  }
  if (snapshot.platform === "mock") {
    return true;
  }
  const runtime = snapshot.nativeRuntime;
  const publisher = runtime?.publisher;
  return Boolean(
    runtime &&
      runtime.platform === snapshot.platform &&
      runtime.stale === false &&
      positiveInteger(runtime.updatedAt) > 0 &&
      finiteStartedAt(snapshot.state.startedAt) !== null &&
      publisher?.state === "published" &&
      positiveInteger(publisher.publishGeneration) > 0 &&
      positiveInteger(publisher.currentPublishVideoFrames) > 0 &&
      positiveInteger(publisher.currentPublishAudioFrames) > 0
  );
};

const createTerminalFailure = (snapshot: NativeEngineSnapshot): NativePublishStartConfirmationError | null => {
  const publisher = snapshot.nativeRuntime?.publisher;
  if (snapshot.state.status === "failed" || publisher?.state === "failed") {
    const detail = errorToSafeMessage(
      snapshot.state.error || publisher?.lastError,
      "Native publisher failed before current video and audio delivery was confirmed."
    );
    return new NativePublishStartConfirmationError(detail);
  }
  if (snapshot.state.status === "idle" || snapshot.state.status === "stopping") {
    return new NativePublishStartConfirmationError(
      "Native stream stopped before current video and audio delivery was confirmed."
    );
  }
  return null;
};

const throwIfAborted = (signal: AbortSignal | undefined): void => {
  if (signal?.aborted) {
    throw new NativePublishStartCancelledError();
  }
};

const normalizeTimeout = (value: number | undefined): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.min(maxNativePublishStartConfirmationTimeoutMs, Math.ceil(value))
    : nativePublishStartConfirmationTimeoutMs;

const positiveInteger = (value: unknown): number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;

const finiteStartedAt = (value: number | null): number | null =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
