import { describe, expect, it } from "vitest";
import {
  canEmitPersistedStreamSessionSummaries,
  createStreamSessionSummaryEmissionDecision,
  isStreamSessionSummaryPending,
  resolveSessionMicExpectation,
  shouldCaptureSessionMicExpectation,
  shouldMergeInitialStreamSessionSummaries
} from "./useStreamSessionSummaries";

describe("stream session summary persistence emission", () => {
  it("does not emit a pending-only history before recovered retained summaries are merged", () => {
    expect(
      canEmitPersistedStreamSessionSummaries({
        initialSummariesReady: true,
        summariesHydrated: true,
        summaries: [{ id: "pending-summary" }],
        initialSummaries: [{ id: "retained-summary" }]
      })
    ).toBe(false);
  });

  it("emits after recovered and pending summaries are both present", () => {
    expect(
      canEmitPersistedStreamSessionSummaries({
        initialSummariesReady: true,
        summariesHydrated: true,
        summaries: [{ id: "pending-summary" }, { id: "retained-summary" }],
        initialSummaries: [{ id: "retained-summary" }]
      })
    ).toBe(true);
  });

  it("does not emit before initial hydration settles", () => {
    expect(
      canEmitPersistedStreamSessionSummaries({
        initialSummariesReady: false,
        summariesHydrated: false,
        summaries: [],
        initialSummaries: []
      })
    ).toBe(false);
  });
});

describe("stream session microphone expectation", () => {
  it.each([
    ["preparing", true],
    ["live", true],
    ["reconnecting", true],
    ["stopping", false],
    ["idle", false],
    ["failed", false]
  ] as const)("captures changes while %s", (status, expected) => {
    expect(shouldCaptureSessionMicExpectation(status)).toBe(expected);
  });

  it("keeps mic proof required after a late intentional mute", () => {
    expect(
      resolveSessionMicExpectation({
        previousStatus: "live",
        nextStatus: "live",
        sessionMicExpected: true,
        micExpected: false
      })
    ).toBe(true);
  });

  it("requires mic proof after a muted session enables the mic", () => {
    expect(
      resolveSessionMicExpectation({
        previousStatus: "live",
        nextStatus: "reconnecting",
        sessionMicExpected: false,
        micExpected: true
      })
    ).toBe(true);
  });

  it("resets the accumulated expectation for a new intentionally muted session", () => {
    expect(
      resolveSessionMicExpectation({
        previousStatus: "idle",
        nextStatus: "preparing",
        sessionMicExpected: true,
        micExpected: false
      })
    ).toBe(false);
  });
});

describe("stream session summary handoff", () => {
  it("reports pending synchronously on the first idle render after a session", () => {
    expect(
      isStreamSessionSummaryPending({
        status: "idle",
        previousStatus: "stopping",
        pendingEndReason: null,
        summaryRequestedForSession: false
      })
    ).toBe(true);
  });

  it("stays pending while the summary creation effect is queued", () => {
    expect(
      isStreamSessionSummaryPending({
        status: "idle",
        previousStatus: "idle",
        pendingEndReason: "stopped",
        summaryRequestedForSession: true
      })
    ).toBe(true);
  });

  it("clears after the current summary has been appended", () => {
    expect(
      isStreamSessionSummaryPending({
        status: "idle",
        previousStatus: "idle",
        pendingEndReason: null,
        summaryRequestedForSession: true
      })
    ).toBe(false);
  });
});

describe("stream session summary persistence recovery", () => {
  it("re-merges retained summaries missing after a failed clear even when their ids are unchanged", () => {
    expect(
      shouldMergeInitialStreamSessionSummaries({
        initialSummariesReady: true,
        summariesHydrated: true,
        summaries: [],
        initialSummaries: [{ id: "retained-summary" }],
        lastMergedInitialSummariesKey: "retained-summary"
      })
    ).toBe(true);
  });

  it("does not repeatedly merge an already hydrated retained history", () => {
    expect(
      shouldMergeInitialStreamSessionSummaries({
        initialSummariesReady: true,
        summariesHydrated: true,
        summaries: [{ id: "retained-summary" }, { id: "pending-summary" }],
        initialSummaries: [{ id: "retained-summary" }],
        lastMergedInitialSummariesKey: "retained-summary"
      })
    ).toBe(false);
  });

  it("waits while encrypted storage is loading or unavailable", () => {
    expect(
      shouldMergeInitialStreamSessionSummaries({
        initialSummariesReady: false,
        summariesHydrated: true,
        summaries: [],
        initialSummaries: [{ id: "retained-summary" }],
        lastMergedInitialSummariesKey: null
      })
    ).toBe(false);
  });

  it("invalidates the emitted key while encrypted persistence is not ready", () => {
    expect(
      createStreamSessionSummaryEmissionDecision({
        initialSummariesReady: false,
        summariesHydrated: true,
        summaries: [{ id: "pending-summary" }, { id: "retained-summary" }],
        initialSummaries: [{ id: "retained-summary" }],
        persistenceRevision: 0,
        lastEmittedSummariesKey: "pending-summary|retained-summary"
      })
    ).toEqual({ shouldEmit: false, nextEmittedSummariesKey: null });
  });

  it("re-emits the same id set after encrypted persistence recovers", () => {
    expect(
      createStreamSessionSummaryEmissionDecision({
        initialSummariesReady: true,
        summariesHydrated: true,
        summaries: [{ id: "pending-summary" }, { id: "retained-summary" }],
        initialSummaries: [{ id: "retained-summary" }],
        persistenceRevision: 0,
        lastEmittedSummariesKey: null
      })
    ).toEqual({
      shouldEmit: true,
      nextEmittedSummariesKey: "0:pending-summary|retained-summary"
    });
  });

  it("does not resend an already verified id set while storage remains ready", () => {
    expect(
      createStreamSessionSummaryEmissionDecision({
        initialSummariesReady: true,
        summariesHydrated: true,
        summaries: [{ id: "pending-summary" }, { id: "retained-summary" }],
        initialSummaries: [{ id: "retained-summary" }],
        persistenceRevision: 0,
        lastEmittedSummariesKey: "0:pending-summary|retained-summary"
      })
    ).toEqual({
      shouldEmit: false,
      nextEmittedSummariesKey: "0:pending-summary|retained-summary"
    });
  });

  it("re-emits the same summaries when the diagnostic secret generation changes", () => {
    expect(
      createStreamSessionSummaryEmissionDecision({
        initialSummariesReady: true,
        summariesHydrated: true,
        summaries: [{ id: "retained-summary" }],
        initialSummaries: [{ id: "retained-summary" }],
        persistenceRevision: 1,
        lastEmittedSummariesKey: "0:retained-summary"
      })
    ).toEqual({
      shouldEmit: true,
      nextEmittedSummariesKey: "1:retained-summary"
    });
  });
});
