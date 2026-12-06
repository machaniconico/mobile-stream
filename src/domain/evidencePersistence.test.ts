import { describe, expect, it } from "vitest";
import {
  canPersistEvidenceHistory,
  countUnretainedEvidenceRecords,
  createEvidenceHistoryPersistence,
  createEvidencePersistenceSnapshot,
  createUnavailableEvidencePersistenceSnapshot,
  transitionEvidencePersistenceClear
} from "./evidencePersistence";

describe("evidence persistence", () => {
  it("reports ready only after both histories are available with no pending records", () => {
    const snapshot = createEvidencePersistenceSnapshot({
      validationRuns: createEvidenceHistoryPersistence({ status: "ready" }),
      sessionSummaries: createEvidenceHistoryPersistence({ status: "ready" })
    });

    expect(snapshot).toMatchObject({ status: "ready", pendingCount: 0 });
    expect(snapshot.summary).toContain("durably retained");
  });

  it("keeps available storage ready while separately exposing unverified records", () => {
    const snapshot = createEvidencePersistenceSnapshot({
      validationRuns: createEvidenceHistoryPersistence({ status: "ready", pendingCount: 2 }),
      sessionSummaries: createEvidenceHistoryPersistence({ status: "ready", pendingCount: 1 })
    });

    expect(snapshot).toMatchObject({ status: "ready", pendingCount: 3 });
    expect(snapshot.summary).toContain("3 evidence items");
  });

  it("fails closed when either encrypted history is unavailable", () => {
    const snapshot = createEvidencePersistenceSnapshot({
      validationRuns: createEvidenceHistoryPersistence({ status: "unavailable" }),
      sessionSummaries: createEvidenceHistoryPersistence({ status: "ready", pendingCount: 1 })
    });

    expect(snapshot).toMatchObject({ status: "unavailable", pendingCount: 1 });
    expect(snapshot.action).toContain("Retry secure evidence storage");
  });

  it("defaults missing support-bundle persistence proof to unavailable", () => {
    expect(createUnavailableEvidencePersistenceSnapshot()).toMatchObject({
      status: "unavailable",
      validationRuns: { status: "unavailable" },
      sessionSummaries: { status: "unavailable" }
    });
  });

  it("counts records that do not have a read-back-verified id", () => {
    expect(
      countUnretainedEvidenceRecords(
        [{ id: "retained" }, { id: "pending-a" }, { id: "pending-b" }],
        [{ id: "retained" }]
      )
    ).toBe(2);
  });

  it("never autosaves after an unavailable load", () => {
    expect(canPersistEvidenceHistory(true, "unavailable")).toBe(false);
    expect(canPersistEvidenceHistory(false, "ready")).toBe(false);
    expect(canPersistEvidenceHistory(true, "ready")).toBe(true);
  });

  it("lets a verified clear supersede an initial load and re-enable future saves", () => {
    const clearing = transitionEvidencePersistenceClear({ loaded: false, status: "loading" }, "started");
    const settled = transitionEvidencePersistenceClear(clearing, "verified");

    expect(clearing).toEqual({ loaded: false, status: "loading" });
    expect(settled).toEqual({ loaded: true, status: "ready" });
    expect(canPersistEvidenceHistory(settled.loaded, settled.status)).toBe(true);
  });

  it("settles a failed clear without enabling persistence", () => {
    const settled = transitionEvidencePersistenceClear({ loaded: false, status: "loading" }, "failed");

    expect(settled).toEqual({ loaded: true, status: "unavailable" });
    expect(canPersistEvidenceHistory(settled.loaded, settled.status)).toBe(false);
  });
});
