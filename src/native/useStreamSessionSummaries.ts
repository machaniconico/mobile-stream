import { useCallback, useEffect, useRef, useState } from "react";
import type { QualityProfile } from "../domain/profiles";
import type { StreamHealthSample } from "../domain/streamHealthHistory";
import type { StreamSessionEvent } from "../domain/streamSessionLog";
import {
  appendStreamSessionSummary,
  createStreamSessionSummary,
  mergeStreamSessionSummaries,
  normalizeStreamSessionSummaries,
  type StreamAudioLevelSample,
  type StreamSessionEndReason,
  type StreamSessionSummary
} from "../domain/streamSessionSummary";
import type { StreamStatus } from "../domain/streamState";
import type { NativeEngineSnapshot } from "./LiveCasterNative";

export interface StreamSessionSummaries {
  summaries: StreamSessionSummary[];
  lastSummary: StreamSessionSummary | null;
  summaryPending: boolean;
  sessionMicExpected: boolean;
  clearSummaries(): void;
}

export const shouldCaptureSessionMicExpectation = (status: StreamStatus): boolean =>
  status === "preparing" || status === "live" || status === "reconnecting";

export const resolveSessionMicExpectation = ({
  previousStatus,
  nextStatus,
  sessionMicExpected,
  micExpected
}: {
  previousStatus: StreamStatus;
  nextStatus: StreamStatus;
  sessionMicExpected: boolean;
  micExpected: boolean;
}): boolean => {
  if (nextStatus === "preparing" && previousStatus !== "preparing") {
    return micExpected;
  }
  return shouldCaptureSessionMicExpectation(nextStatus)
    ? sessionMicExpected || micExpected
    : sessionMicExpected;
};

export const isStreamSessionSummaryPending = ({
  status,
  previousStatus,
  pendingEndReason,
  summaryRequestedForSession
}: {
  status: StreamStatus;
  previousStatus: StreamStatus;
  pendingEndReason: StreamSessionEndReason | null;
  summaryRequestedForSession: boolean;
}): boolean =>
  pendingEndReason !== null ||
  (!summaryRequestedForSession &&
    ((status === "idle" && previousStatus !== "idle" && previousStatus !== "preparing") ||
      (status === "failed" && previousStatus !== "failed")));

export const canEmitPersistedStreamSessionSummaries = ({
  initialSummariesReady,
  summariesHydrated,
  summaries,
  initialSummaries
}: {
  initialSummariesReady: boolean;
  summariesHydrated: boolean;
  summaries: readonly Pick<StreamSessionSummary, "id">[];
  initialSummaries: readonly Pick<StreamSessionSummary, "id">[];
}): boolean => {
  if (!initialSummariesReady || !summariesHydrated) {
    return false;
  }
  const currentSummaryIds = new Set(summaries.map((summary) => summary.id));
  return initialSummaries.every((summary) => currentSummaryIds.has(summary.id));
};

export const createStreamSessionSummaryEmissionDecision = ({
  initialSummariesReady,
  summariesHydrated,
  summaries,
  initialSummaries,
  persistenceRevision,
  lastEmittedSummariesKey
}: {
  initialSummariesReady: boolean;
  summariesHydrated: boolean;
  summaries: readonly Pick<StreamSessionSummary, "id">[];
  initialSummaries: readonly Pick<StreamSessionSummary, "id">[];
  persistenceRevision: number;
  lastEmittedSummariesKey: string | null;
}): { shouldEmit: boolean; nextEmittedSummariesKey: string | null } => {
  if (!initialSummariesReady) {
    return { shouldEmit: false, nextEmittedSummariesKey: null };
  }
  if (!canEmitPersistedStreamSessionSummaries({
    initialSummariesReady,
    summariesHydrated,
    summaries,
    initialSummaries
  })) {
    return { shouldEmit: false, nextEmittedSummariesKey: lastEmittedSummariesKey };
  }

  const normalizedPersistenceRevision = Number.isSafeInteger(persistenceRevision)
    ? Math.max(0, persistenceRevision)
    : 0;
  const summariesKey = `${normalizedPersistenceRevision}:${summaries.map((summary) => summary.id).join("|")}`;
  return {
    shouldEmit: summariesKey !== lastEmittedSummariesKey,
    nextEmittedSummariesKey: summariesKey
  };
};

export const shouldMergeInitialStreamSessionSummaries = ({
  initialSummariesReady,
  summariesHydrated,
  summaries,
  initialSummaries,
  lastMergedInitialSummariesKey
}: {
  initialSummariesReady: boolean;
  summariesHydrated: boolean;
  summaries: readonly Pick<StreamSessionSummary, "id">[];
  initialSummaries: readonly Pick<StreamSessionSummary, "id">[];
  lastMergedInitialSummariesKey: string | null;
}): boolean => {
  if (!initialSummariesReady) {
    return false;
  }
  if (!summariesHydrated) {
    return true;
  }

  const initialSummariesKey = initialSummaries.map((summary) => summary.id).join("|");
  if (initialSummariesKey !== lastMergedInitialSummariesKey) {
    return true;
  }

  const currentSummaryIds = new Set(summaries.map((summary) => summary.id));
  return initialSummaries.some((summary) => !currentSummaryIds.has(summary.id));
};

export const useStreamSessionSummaries = ({
  snapshot,
  events,
  healthSamples,
  quality,
  micExpected,
  initialSummaries = [],
  initialSummariesReady = true,
  persistenceRevision = 0,
  getAudioLevelSamples,
  onSummariesChange,
  onSummariesClear
}: {
  snapshot: NativeEngineSnapshot;
  events: StreamSessionEvent[];
  healthSamples: StreamHealthSample[];
  quality: QualityProfile;
  micExpected: boolean;
  initialSummaries?: StreamSessionSummary[];
  initialSummariesReady?: boolean;
  persistenceRevision?: number;
  getAudioLevelSamples?(): StreamAudioLevelSample[];
  onSummariesChange?(summaries: StreamSessionSummary[]): void;
  onSummariesClear?(): void;
}): StreamSessionSummaries => {
  const [summaries, setSummaries] = useState<StreamSessionSummary[]>(() =>
    initialSummariesReady ? normalizeStreamSessionSummaries(initialSummaries) : []
  );
  const [summariesHydrated, setSummariesHydrated] = useState(initialSummariesReady);
  const [pendingEndReason, setPendingEndReason] = useState<StreamSessionEndReason | null>(null);
  const previousStatus = useRef<StreamStatus>(snapshot.state.status);
  const terminalReason = useRef<StreamSessionEndReason>("stopped");
  const summaryRequestedForSession = useRef(false);
  const sessionMicExpected = useRef(micExpected);
  const sessionEndedAt = useRef<Date | null>(null);
  const lastEmittedSummariesKey = useRef<string | null>(null);
  const lastMergedInitialSummariesKey = useRef<string | null>(
    initialSummariesReady ? initialSummaries.map((summary) => summary.id).join("|") : null
  );

  useEffect(() => {
    if (!initialSummariesReady) {
      lastMergedInitialSummariesKey.current = null;
      return;
    }

    const initialSummariesKey = initialSummaries.map((summary) => summary.id).join("|");
    if (!shouldMergeInitialStreamSessionSummaries({
      initialSummariesReady,
      summariesHydrated,
      summaries,
      initialSummaries,
      lastMergedInitialSummariesKey: lastMergedInitialSummariesKey.current
    })) {
      return;
    }
    lastMergedInitialSummariesKey.current = initialSummariesKey;
    setSummaries((current) => mergeStreamSessionSummaries(current, initialSummaries));
    if (!summariesHydrated) {
      setSummariesHydrated(true);
    }
  }, [
    initialSummaries,
    initialSummariesReady,
    summaries,
    summariesHydrated
  ]);

  useEffect(() => {
    const previous = previousStatus.current;
    const next = snapshot.state.status;

    sessionMicExpected.current = resolveSessionMicExpectation({
      previousStatus: previous,
      nextStatus: next,
      sessionMicExpected: sessionMicExpected.current,
      micExpected
    });

    if (next === "failed" && previous !== "failed" && !summaryRequestedForSession.current) {
      sessionEndedAt.current ??= new Date();
      terminalReason.current = "failed";
      summaryRequestedForSession.current = true;
      setPendingEndReason("failed");
    } else if (next === "stopping") {
      sessionEndedAt.current ??= new Date();
      terminalReason.current = previous === "failed" ? "failed" : "stopped";
    } else if (next === "idle" && previous !== "idle" && previous !== "preparing" && !summaryRequestedForSession.current) {
      sessionEndedAt.current ??= new Date();
      summaryRequestedForSession.current = true;
      setPendingEndReason(terminalReason.current);
      terminalReason.current = "stopped";
    } else if (next === "preparing" && previous !== "preparing") {
      terminalReason.current = "stopped";
      summaryRequestedForSession.current = false;
      sessionEndedAt.current = null;
      setPendingEndReason(null);
    }

    previousStatus.current = next;
  }, [micExpected, snapshot.state.status]);

  useEffect(() => {
    if (!pendingEndReason) {
      return;
    }

    const summary = createStreamSessionSummary({
      events,
      healthSamples,
      target: {
        bitrateKbps: quality.videoBitrateKbps,
        fps: quality.fps
      },
      endReason: pendingEndReason,
      endedAt: sessionEndedAt.current ?? undefined,
      nativeRuntime: snapshot.nativeRuntime,
      audioLevelSamples: getAudioLevelSamples?.() ?? [],
      micExpected: sessionMicExpected.current
    });

    setSummaries((current) => appendStreamSessionSummary(current, summary));
    sessionEndedAt.current = null;
    setPendingEndReason(null);
  }, [
    events,
    healthSamples,
    pendingEndReason,
    quality.fps,
    quality.videoBitrateKbps,
    getAudioLevelSamples,
    snapshot.nativeRuntime
  ]);

  useEffect(() => {
    if (!onSummariesChange) {
      return;
    }

    const decision = createStreamSessionSummaryEmissionDecision({
      initialSummariesReady,
      summariesHydrated,
      summaries,
      initialSummaries,
      persistenceRevision,
      lastEmittedSummariesKey: lastEmittedSummariesKey.current
    });
    lastEmittedSummariesKey.current = decision.nextEmittedSummariesKey;
    if (!decision.shouldEmit) {
      return;
    }

    onSummariesChange(summaries);
  }, [
    initialSummaries,
    initialSummariesReady,
    onSummariesChange,
    persistenceRevision,
    summaries,
    summariesHydrated
  ]);

  const clearSummaries = useCallback(() => {
    lastEmittedSummariesKey.current = "";
    setSummaries([]);
    if (onSummariesClear) {
      onSummariesClear();
      return;
    }
    onSummariesChange?.([]);
  }, [
    onSummariesChange,
    onSummariesClear
  ]);

  return {
    summaries,
    lastSummary: summaries[0] ?? null,
    summaryPending: isStreamSessionSummaryPending({
      status: snapshot.state.status,
      previousStatus: previousStatus.current,
      pendingEndReason,
      summaryRequestedForSession: summaryRequestedForSession.current
    }),
    sessionMicExpected: resolveSessionMicExpectation({
      previousStatus: previousStatus.current,
      nextStatus: snapshot.state.status,
      sessionMicExpected: sessionMicExpected.current,
      micExpected
    }),
    clearSummaries
  };
};
