export type UiCrashSurface = "web" | "mobile";

export interface UiCrashIncident {
  id: string;
  surface: UiCrashSurface;
  occurredAt: string;
  attempt: number;
}

const maxDateTimestamp = 8_640_000_000_000_000;
let incidentSequence = 0;

export const createUiCrashIncident = (
  surface: UiCrashSurface,
  attempt = 1,
  now = Date.now()
): UiCrashIncident => {
  incidentSequence = incidentSequence >= Number.MAX_SAFE_INTEGER ? 1 : incidentSequence + 1;
  const timestamp = Number.isFinite(now)
    ? Math.min(maxDateTimestamp, Math.max(0, Math.round(now)))
    : 0;
  const normalizedAttempt = Number.isFinite(attempt)
    ? Math.min(999, Math.max(1, Math.round(attempt)))
    : 1;

  return {
    id: `ui-${surface}-${timestamp.toString(36)}-${incidentSequence.toString(36)}`,
    surface,
    occurredAt: new Date(timestamp).toISOString(),
    attempt: normalizedAttempt
  };
};
