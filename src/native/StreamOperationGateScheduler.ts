export interface StreamOperationGateSchedulerOptions {
  operationInFlight: { current: boolean };
  delayMs: number;
  retryDelayMs?: number;
  onReady(): void;
}

export interface StreamOperationGateSchedule {
  cancel(): void;
}

const defaultOperationGateRetryDelayMs = 250;
const maxOperationGateDelayMs = 120_000;

export const scheduleStreamOperationWhenGateAvailable = ({
  operationInFlight,
  delayMs,
  retryDelayMs = defaultOperationGateRetryDelayMs,
  onReady
}: StreamOperationGateSchedulerOptions): StreamOperationGateSchedule => {
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const retryMs = Math.max(1, normalizeDelay(retryDelayMs, defaultOperationGateRetryDelayMs));

  const attempt = () => {
    timer = null;
    if (cancelled) {
      return;
    }
    if (operationInFlight.current) {
      timer = setTimeout(attempt, retryMs);
      return;
    }
    cancelled = true;
    onReady();
  };

  timer = setTimeout(attempt, normalizeDelay(delayMs, 0));
  return {
    cancel: () => {
      cancelled = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    }
  };
};

const normalizeDelay = (value: number, fallback: number): number =>
  Number.isFinite(value)
    ? Math.min(maxOperationGateDelayMs, Math.max(0, Math.ceil(value)))
    : fallback;
