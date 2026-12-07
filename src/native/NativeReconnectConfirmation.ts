import { StreamOperationCancelledError } from "../domain/streamOperation";
import { errorToSafeMessage } from "../domain/sensitiveText";
import { normalizeNativeRuntimePublishSessionId } from "../domain/nativeRuntime";
import type { LiveCasterNative, NativeEngineSnapshot } from "./LiveCasterNative";
import { stopNativeStreamWithConfirmation } from "./NativeStreamStopConfirmation";

export const nativeReconnectConfirmationTimeoutMs = 30_000;
const maxNativeReconnectConfirmationTimeoutMs = 120_000;

export interface NativeReconnectConfirmationOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  onCleanupConfirmed?: () => void;
}

export class NativeReconnectConfirmationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NativeReconnectConfirmationError";
  }
}

export class NativeReconnectCancelledError extends StreamOperationCancelledError {
  constructor(message = "Reconnect was cancelled so the stream can be stopped safely.") {
    super(message);
    this.name = "NativeReconnectCancelledError";
  }
}

export class NativeReconnectTimeoutError extends NativeReconnectConfirmationError {
  readonly timeoutMs: number;

  constructor(timeoutMs: number) {
    super(
      `Native publisher did not confirm a new generation of video and audio delivery within ${Math.ceil(timeoutMs / 1_000)} seconds.`
    );
    this.name = "NativeReconnectTimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

interface NativeReconnectBaseline {
  platform: NativeEngineSnapshot["platform"];
  publishSessionId: string;
  publishGeneration: number;
  runtimeUpdatedAt: number;
  mockWasReconnecting: boolean;
}

export const reconnectNativeStreamWithPublishConfirmation = async (
  engine: LiveCasterNative,
  options: NativeReconnectConfirmationOptions = {}
): Promise<NativeEngineSnapshot> => {
  throwIfAborted(options.signal);
  const baseline = createBaseline(engine.getSnapshot());
  const timeoutMs = normalizeTimeout(options.timeoutMs);

  return await new Promise<NativeEngineSnapshot>((resolve, reject) => {
    let settled = false;
    let reconnectCommandIssued = false;
    let reconnectCommandCompleted = false;
    let sawMockReconnect = baseline.mockWasReconnecting;
    let unsubscribe: (() => void) | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;

    const releaseSubscription = () => {
      const current = unsubscribe;
      unsubscribe = undefined;
      try {
        current?.();
      } catch {
        // A broken native unsubscribe must not prevent a bounded result.
      }
    };
    const cleanup = () => {
      if (timeout) {
        clearTimeout(timeout);
        timeout = undefined;
      }
      options.signal?.removeEventListener("abort", handleAbort);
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
      if (!reconnectCommandIssued) {
        return;
      }
      const terminalFailure = createTerminalFailure(snapshot);
      if (terminalFailure) {
        finish({ error: terminalFailure });
        return;
      }
      if (snapshot.platform === "mock" && snapshot.state.status === "reconnecting") {
        sawMockReconnect = true;
      }
      if (!isConfirmedReconnect(snapshot, baseline, sawMockReconnect)) {
        return;
      }
      if (reconnectCommandCompleted) {
        finish({ snapshot });
      }
    };
    function handleAbort() {
      finish({ error: new NativeReconnectCancelledError() });
    }

    options.signal?.addEventListener("abort", handleAbort, { once: true });
    if (options.signal?.aborted) {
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
        error: new NativeReconnectConfirmationError(
          errorToSafeMessage(error, "Native reconnect status could not be observed.")
        )
      });
      return;
    }

    timeout = setTimeout(() => {
      finish({ error: new NativeReconnectTimeoutError(timeoutMs) });
    }, timeoutMs);

    reconnectCommandIssued = true;
    let reconnectOperation: Promise<void>;
    try {
      reconnectOperation = Promise.resolve(engine.reconnect());
    } catch (error) {
      reconnectOperation = Promise.reject(error);
    }
    observeLateRejection(reconnectOperation);
    void reconnectOperation.then(
      () => {
        if (settled) {
          return;
        }
        reconnectCommandCompleted = true;
        try {
          inspect(engine.getSnapshot());
        } catch (error) {
          finish({
            error: new NativeReconnectConfirmationError(
              errorToSafeMessage(error, "Native reconnect status could not be confirmed.")
            )
          });
        }
      },
      (error) => {
        if (settled) {
          return;
        }
        finish({
          error: new NativeReconnectConfirmationError(
            errorToSafeMessage(error, "Native reconnect command failed before publishing recovered.")
          )
        });
      }
    );
  });
};

export const reconnectNativeStreamFailClosed = async (
  engine: LiveCasterNative,
  options: NativeReconnectConfirmationOptions = {}
): Promise<NativeEngineSnapshot> => {
  try {
    return await reconnectNativeStreamWithPublishConfirmation(engine, options);
  } catch (error) {
    if (error instanceof NativeReconnectCancelledError) {
      throw error;
    }
    await stopNativeStreamWithConfirmation(engine, { forceCommand: true });
    try {
      options.onCleanupConfirmed?.();
    } catch {
      // Native idle confirmation remains valid if a UI observer fails.
    }
    throw error;
  }
};

const createBaseline = (snapshot: NativeEngineSnapshot): NativeReconnectBaseline => ({
  platform: snapshot.platform,
  publishSessionId: normalizeNativeRuntimePublishSessionId(snapshot.nativeRuntime?.publisher.publishSessionId),
  publishGeneration: positiveInteger(snapshot.nativeRuntime?.publisher.publishGeneration),
  runtimeUpdatedAt: positiveFiniteNumber(snapshot.nativeRuntime?.updatedAt),
  mockWasReconnecting: snapshot.platform === "mock" && snapshot.state.status === "reconnecting"
});

const isConfirmedReconnect = (
  snapshot: NativeEngineSnapshot,
  baseline: NativeReconnectBaseline,
  sawMockReconnect: boolean
): boolean => {
  if (snapshot.platform !== baseline.platform || snapshot.state.status !== "live") {
    return false;
  }
  if (snapshot.platform === "mock") {
    return sawMockReconnect;
  }

  const runtime = snapshot.nativeRuntime;
  const publisher = runtime?.publisher;
  const publishSessionId = normalizeNativeRuntimePublishSessionId(publisher?.publishSessionId);
  const publishGeneration = positiveInteger(publisher?.publishGeneration);
  const runtimeUpdatedAt = positiveFiniteNumber(runtime?.updatedAt);
  const publishSessionChanged = Boolean(
    baseline.publishSessionId &&
      publishSessionId &&
      publishSessionId !== baseline.publishSessionId
  );
  return Boolean(
    runtime &&
      runtime.platform === snapshot.platform &&
      runtime.stale === false &&
      runtimeUpdatedAt > 0 &&
      finiteStartedAt(snapshot.state.startedAt) !== null &&
      publisher?.state === "published" &&
      publishGeneration > 0 &&
      (publishSessionChanged || publishGeneration > baseline.publishGeneration) &&
      runtimeUpdatedAt >= baseline.runtimeUpdatedAt &&
      positiveInteger(publisher.currentPublishVideoFrames) > 0 &&
      positiveInteger(publisher.currentPublishAudioFrames) > 0
  );
};

const createTerminalFailure = (snapshot: NativeEngineSnapshot): NativeReconnectConfirmationError | null => {
  const publisher = snapshot.nativeRuntime?.publisher;
  if (snapshot.state.status === "failed" || publisher?.state === "failed") {
    return new NativeReconnectConfirmationError(
      errorToSafeMessage(
        snapshot.state.error || publisher?.lastError,
        "Native publisher failed before reconnect video and audio delivery was confirmed."
      )
    );
  }
  if (snapshot.state.status === "idle" || snapshot.state.status === "stopping") {
    return new NativeReconnectConfirmationError(
      "Native stream stopped before reconnect video and audio delivery was confirmed."
    );
  }
  return null;
};

const normalizeTimeout = (value: number | undefined): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.min(maxNativeReconnectConfirmationTimeoutMs, Math.ceil(value))
    : nativeReconnectConfirmationTimeoutMs;

const positiveInteger = (value: unknown): number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;

const positiveFiniteNumber = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;

const finiteStartedAt = (value: number | null): number | null =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;

const throwIfAborted = (signal: AbortSignal | undefined): void => {
  if (signal?.aborted) {
    throw new NativeReconnectCancelledError();
  }
};

const observeLateRejection = <T>(promise: Promise<T>): void => {
  void promise.catch(() => undefined);
};
