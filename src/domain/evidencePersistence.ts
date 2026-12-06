export type EvidencePersistenceStatus = "loading" | "ready" | "unavailable";

export interface EvidenceHistoryPersistence {
  status: EvidencePersistenceStatus;
  pendingCount: number;
  message: string;
}

export interface EvidencePersistenceSnapshot {
  status: EvidencePersistenceStatus;
  pendingCount: number;
  validationRuns: EvidenceHistoryPersistence;
  sessionSummaries: EvidenceHistoryPersistence;
  summary: string;
  action: string;
}

export interface EvidencePersistenceOperationState {
  loaded: boolean;
  status: EvidencePersistenceStatus;
}

export type EvidencePersistenceClearPhase = "started" | "verified" | "failed";

const unavailableMessage = "Encrypted evidence storage is unavailable.";

export const createEvidenceHistoryPersistence = ({
  status,
  pendingCount = 0,
  message = ""
}: Partial<EvidenceHistoryPersistence> & Pick<EvidenceHistoryPersistence, "status">): EvidenceHistoryPersistence => ({
  status,
  pendingCount: normalizePendingCount(pendingCount),
  message: normalizeMessage(message, status === "unavailable" ? unavailableMessage : "")
});

export const createEvidencePersistenceSnapshot = ({
  validationRuns,
  sessionSummaries
}: {
  validationRuns: EvidenceHistoryPersistence;
  sessionSummaries: EvidenceHistoryPersistence;
}): EvidencePersistenceSnapshot => {
  const normalizedValidationRuns = createEvidenceHistoryPersistence(validationRuns);
  const normalizedSessionSummaries = createEvidenceHistoryPersistence(sessionSummaries);
  const pendingCount = normalizedValidationRuns.pendingCount + normalizedSessionSummaries.pendingCount;
  const status = aggregateStatus(normalizedValidationRuns.status, normalizedSessionSummaries.status);

  if (status === "unavailable") {
    const unavailableHistories = [
      normalizedValidationRuns.status === "unavailable" ? "validation runs" : null,
      normalizedSessionSummaries.status === "unavailable" ? "session summaries" : null
    ].filter((value): value is string => Boolean(value));
    return {
      status,
      pendingCount,
      validationRuns: normalizedValidationRuns,
      sessionSummaries: normalizedSessionSummaries,
      summary: `Encrypted evidence storage is unavailable for ${unavailableHistories.join(" and ")}.`,
      action: "Retry secure evidence storage before relying on diagnostics or exporting release evidence."
    };
  }

  if (status === "loading") {
    return {
      status,
      pendingCount,
      validationRuns: normalizedValidationRuns,
      sessionSummaries: normalizedSessionSummaries,
      summary: "Encrypted validation and session evidence is still loading.",
      action: "Wait for secure evidence storage to finish loading before release validation."
    };
  }

  if (pendingCount > 0) {
    return {
      status,
      pendingCount,
      validationRuns: normalizedValidationRuns,
      sessionSummaries: normalizedSessionSummaries,
      summary: `${pendingCount} evidence item${pendingCount === 1 ? "" : "s"} await encrypted save and read-back verification.`,
      action: "Keep the app open until every pending evidence item is durably verified."
    };
  }

  return {
    status,
    pendingCount,
    validationRuns: normalizedValidationRuns,
    sessionSummaries: normalizedSessionSummaries,
    summary: "Validation runs and session summaries are durably retained in encrypted storage.",
    action: "No evidence persistence action is required."
  };
};

export const createUnavailableEvidencePersistenceSnapshot = (): EvidencePersistenceSnapshot =>
  createEvidencePersistenceSnapshot({
    validationRuns: createEvidenceHistoryPersistence({
      status: "unavailable",
      message: "Validation-run persistence state was not supplied."
    }),
    sessionSummaries: createEvidenceHistoryPersistence({
      status: "unavailable",
      message: "Session-summary persistence state was not supplied."
    })
  });

export const countUnretainedEvidenceRecords = <RecordType extends { id: string }>(
  records: readonly RecordType[],
  retainedRecords: readonly RecordType[]
): number => {
  const retainedIds = new Set(retainedRecords.map((record) => record.id));
  return records.filter((record) => !retainedIds.has(record.id)).length;
};

export const canPersistEvidenceHistory = (
  loaded: boolean,
  status: EvidencePersistenceStatus
): boolean => loaded && status === "ready";

export const transitionEvidencePersistenceClear = (
  current: EvidencePersistenceOperationState,
  phase: EvidencePersistenceClearPhase
): EvidencePersistenceOperationState => {
  if (phase === "started") {
    return { ...current, status: "loading" };
  }
  return {
    loaded: true,
    status: phase === "verified" ? "ready" : "unavailable"
  };
};

const aggregateStatus = (
  validationStatus: EvidencePersistenceStatus,
  sessionStatus: EvidencePersistenceStatus
): EvidencePersistenceStatus => {
  if (validationStatus === "unavailable" || sessionStatus === "unavailable") {
    return "unavailable";
  }
  if (validationStatus === "loading" || sessionStatus === "loading") {
    return "loading";
  }
  return "ready";
};

const normalizePendingCount = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;

const normalizeMessage = (value: unknown, fallback: string): string => {
  if (typeof value !== "string") {
    return fallback;
  }
  const normalized = value.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
  return normalized ? normalized.slice(0, 240) : fallback;
};
