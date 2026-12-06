import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StreamSessionSummary } from "../domain/streamSessionSummary";

const nativeStore = vi.hoisted(() => ({
  summariesJson: null as string | null,
  saveSessionSummaries: vi.fn(async (_summariesJson: string) => true),
  loadSessionSummaries: vi.fn(async () => nativeStore.summariesJson),
  clearSessionSummaries: vi.fn(async () => true)
}));

vi.mock("react-native", () => ({
  NativeModules: {
    LiveCasterSceneStore: nativeStore
  }
}));

import {
  canUseMobileSessionSummaryStore,
  clearMobileStreamSessionSummaries,
  loadMobileStreamSessionSummaries,
  saveMobileStreamSessionSummaries
} from "./sessionSummaryStore";

const sessionSummary = (
  overrides: Partial<StreamSessionSummary> = {}
): StreamSessionSummary =>
  ({
    id: "session-summary",
    startedAt: "2026-06-23T00:00:00.000Z",
    endedAt: "2026-06-23T00:01:00.000Z",
    endReason: "stopped",
    outcome: "clean",
    health: { stability: "stable" },
    ...overrides
  }) as unknown as StreamSessionSummary;

describe("mobile session summary store", () => {
  beforeEach(() => {
    nativeStore.summariesJson = null;
    nativeStore.loadSessionSummaries.mockImplementation(async () => nativeStore.summariesJson);
    nativeStore.saveSessionSummaries.mockImplementation(async (summariesJson: string) => {
      nativeStore.summariesJson = summariesJson;
      return true;
    });
    nativeStore.clearSessionSummaries.mockImplementation(async () => {
      nativeStore.summariesJson = null;
      return true;
    });
    nativeStore.saveSessionSummaries.mockClear();
    nativeStore.loadSessionSummaries.mockClear();
    nativeStore.clearSessionSummaries.mockClear();
  });

  it("rejects when native session-summary storage is unavailable", async () => {
    const loadSessionSummaries = nativeStore.loadSessionSummaries;
    Object.assign(nativeStore, { loadSessionSummaries: undefined });

    try {
      expect(canUseMobileSessionSummaryStore()).toBe(false);
      await expect(loadMobileStreamSessionSummaries()).rejects.toMatchObject({
        message: "Session summary history storage is unavailable."
      });
    } finally {
      Object.assign(nativeStore, { loadSessionSummaries });
    }
  });

  it("treats a missing native payload as an empty history", async () => {
    await expect(loadMobileStreamSessionSummaries()).resolves.toEqual([]);
  });

  it("rejects native load failures with a safe error", async () => {
    nativeStore.loadSessionSummaries.mockRejectedValueOnce(
      new Error("authentication tag mismatch for summary-secret")
    );

    await expect(loadMobileStreamSessionSummaries()).rejects.toEqual(
      new Error("Session summary history could not be loaded.")
    );
    expect(nativeStore.clearSessionSummaries).not.toHaveBeenCalled();
  });

  it("rejects malformed native session-summary JSON", async () => {
    nativeStore.summariesJson = "{summary-secret";

    await expect(loadMobileStreamSessionSummaries()).rejects.toEqual(
      new Error("Session summary history contains invalid data.")
    );
  });

  it("rejects arrays containing invalid session-summary records without rewriting them as an empty history", async () => {
    nativeStore.summariesJson = JSON.stringify([{}, sessionSummary({ id: "valid-summary" })]);

    await expect(loadMobileStreamSessionSummaries()).rejects.toEqual(
      new Error("Session summary history contains invalid data.")
    );
    expect(nativeStore.saveSessionSummaries).not.toHaveBeenCalled();
    expect(nativeStore.summariesJson).toContain("valid-summary");
  });

  it("migrates an oversized but fully valid session-summary history to the retention limit", async () => {
    nativeStore.summariesJson = JSON.stringify(
      Array.from({ length: 60 }, (_, index) =>
        sessionSummary({
          id: `valid-summary-${index}`,
          startedAt: new Date(Date.UTC(2026, 5, 23, 0, index)).toISOString(),
          endedAt: new Date(Date.UTC(2026, 5, 23, 0, index, 30)).toISOString()
        })
      )
    );

    const loaded = await loadMobileStreamSessionSummaries();

    expect(loaded.length).toBeGreaterThan(0);
    expect(loaded.length).toBeLessThan(60);
    expect(nativeStore.saveSessionSummaries).toHaveBeenCalledTimes(1);
  });

  it("redacts and rewrites legacy unredacted summaries after native migration", async () => {
    nativeStore.summariesJson = JSON.stringify([
      {
        id: "legacy-summary",
        startedAt: "2026-06-23T00:00:00.000Z",
        endedAt: "2026-06-23T00:01:00.000Z",
        endReason: "failed",
        outcome: "fail",
        health: {
          stability: "unstable",
          summary: "Authorization: Bearer mobile-legacy-summary-token"
        },
        summary: "Authorization: Bearer mobile-legacy-summary-token",
        recommendation: "Retry callback mobilelivecaster://oauth/twitch?code=mobile-legacy-summary-code"
      }
    ]);

    const loaded = await loadMobileStreamSessionSummaries();
    const savedJson = nativeStore.saveSessionSummaries.mock.calls[0]?.[0] as string;

    expect(loaded).toHaveLength(1);
    expect(savedJson).toContain("[redacted]");
    expect(savedJson).not.toContain("mobile-legacy-summary-token");
    expect(savedJson).not.toContain("mobile-legacy-summary-code");
    expect(savedJson).not.toContain("mobilelivecaster://oauth");
  });

  it("rejects when a session-summary migration rewrite fails", async () => {
    nativeStore.summariesJson = JSON.stringify([
      {
        id: "legacy-summary",
        startedAt: "2026-06-23T00:00:00.000Z",
        endedAt: "2026-06-23T00:01:00.000Z",
        endReason: "failed",
        outcome: "fail",
        health: { stability: "unstable" },
        recommendation: "Authorization: Bearer migration-secret"
      }
    ]);
    nativeStore.saveSessionSummaries.mockResolvedValueOnce(false);

    await expect(loadMobileStreamSessionSummaries()).rejects.toEqual(
      new Error("Session summary history migration could not be verified.")
    );
  });

  it("rejects a false native session-summary save result", async () => {
    nativeStore.saveSessionSummaries.mockResolvedValueOnce(false);

    await expect(saveMobileStreamSessionSummaries([sessionSummary()])).rejects.toEqual(
      new Error("Session summary history save could not be verified.")
    );
    expect(nativeStore.loadSessionSummaries).not.toHaveBeenCalled();
  });

  it("rejects native session-summary save failures with a safe error", async () => {
    nativeStore.saveSessionSummaries.mockRejectedValueOnce(new Error("save exposed summary-secret"));

    await expect(saveMobileStreamSessionSummaries([sessionSummary()])).rejects.toEqual(
      new Error("Session summary history save could not be verified.")
    );
  });

  it("rejects session-summary save read-back failures with a safe error", async () => {
    nativeStore.loadSessionSummaries.mockRejectedValueOnce(
      new Error("read-back exposed summary-secret")
    );

    await expect(saveMobileStreamSessionSummaries([sessionSummary()])).rejects.toEqual(
      new Error("Session summary history save could not be verified.")
    );
  });

  it("rejects a session-summary read-back mismatch", async () => {
    nativeStore.saveSessionSummaries.mockImplementationOnce(async () => {
      nativeStore.summariesJson = JSON.stringify([
        sessionSummary({
          id: "different-summary",
          startedAt: "2026-06-23T00:02:00.000Z",
          endedAt: "2026-06-23T00:03:00.000Z"
        })
      ]);
      return true;
    });

    await expect(saveMobileStreamSessionSummaries([sessionSummary()])).rejects.toEqual(
      new Error("Session summary history save could not be verified.")
    );
  });

  it("returns the verified normalized session summaries after save and read-back", async () => {
    const verified = await saveMobileStreamSessionSummaries([sessionSummary()]);
    const savedJson = nativeStore.saveSessionSummaries.mock.calls[0]?.[0] as string;

    expect(verified).toEqual(JSON.parse(savedJson));
    expect(nativeStore.summariesJson).toBe(savedJson);
    expect(nativeStore.loadSessionSummaries).toHaveBeenCalledTimes(1);
  });

  it("continues the session-summary queue after a rejected save", async () => {
    const order: string[] = [];
    let releaseFirstSave: () => void = () => undefined;
    const firstSaveCanFinish = new Promise<void>((resolve) => {
      releaseFirstSave = resolve;
    });
    nativeStore.saveSessionSummaries
      .mockImplementationOnce(async () => {
        order.push("first:start");
        await firstSaveCanFinish;
        order.push("first:end");
        return false;
      })
      .mockImplementationOnce(async (summariesJson: string) => {
        order.push("second:start");
        nativeStore.summariesJson = summariesJson;
        return true;
      });

    const firstSave = saveMobileStreamSessionSummaries([
      sessionSummary({ id: "first-summary" })
    ]);
    const firstSaveResult = expect(firstSave).rejects.toEqual(
      new Error("Session summary history save could not be verified.")
    );
    const secondSave = saveMobileStreamSessionSummaries([
      sessionSummary({ id: "second-summary" })
    ]);

    await vi.waitFor(() => expect(order).toEqual(["first:start"]));
    expect(nativeStore.saveSessionSummaries).toHaveBeenCalledTimes(1);
    releaseFirstSave();

    await firstSaveResult;
    await expect(secondSave).resolves.toMatchObject([{ id: "second-summary" }]);
    expect(order).toEqual(["first:start", "first:end", "second:start"]);
  });

  it("serializes an initial session-summary load before a concurrent clear", async () => {
    const order: string[] = [];
    let releaseLoad: () => void = () => undefined;
    const loadCanFinish = new Promise<void>((resolve) => {
      releaseLoad = resolve;
    });
    nativeStore.loadSessionSummaries.mockImplementationOnce(async () => {
      order.push("load:start");
      await loadCanFinish;
      order.push("load:end");
      return null;
    });
    nativeStore.clearSessionSummaries.mockImplementationOnce(async () => {
      order.push("clear:start");
      nativeStore.summariesJson = null;
      return true;
    });

    const load = loadMobileStreamSessionSummaries();
    const clear = clearMobileStreamSessionSummaries();
    await vi.waitFor(() => expect(order).toEqual(["load:start"]));
    expect(nativeStore.clearSessionSummaries).not.toHaveBeenCalled();
    releaseLoad();

    await expect(load).resolves.toEqual([]);
    await expect(clear).resolves.toBeUndefined();
    expect(order).toEqual(["load:start", "load:end", "clear:start"]);
  });

  it("rejects a false native session-summary clear result", async () => {
    nativeStore.clearSessionSummaries.mockResolvedValueOnce(false);

    await expect(clearMobileStreamSessionSummaries()).rejects.toEqual(
      new Error("Session summary history could not be cleared.")
    );
    expect(nativeStore.loadSessionSummaries).not.toHaveBeenCalled();
  });

  it("rejects when native session-summary clear storage is unavailable", async () => {
    const clearSessionSummaries = nativeStore.clearSessionSummaries;
    Object.assign(nativeStore, { clearSessionSummaries: undefined });

    try {
      await expect(clearMobileStreamSessionSummaries()).rejects.toEqual(
        new Error("Session summary history storage is unavailable.")
      );
    } finally {
      Object.assign(nativeStore, { clearSessionSummaries });
    }
  });

  it("rejects native session-summary clear failures with a safe error", async () => {
    nativeStore.clearSessionSummaries.mockRejectedValueOnce(
      new Error("clear exposed summary-secret")
    );

    await expect(clearMobileStreamSessionSummaries()).rejects.toEqual(
      new Error("Session summary history could not be cleared.")
    );
  });

  it("rejects session-summary clear read-back failures with a safe error", async () => {
    nativeStore.loadSessionSummaries.mockRejectedValueOnce(
      new Error("clear read-back exposed summary-secret")
    );

    await expect(clearMobileStreamSessionSummaries()).rejects.toEqual(
      new Error("Session summary history clear could not be verified.")
    );
  });

  it("rejects when cleared session summaries remain in native storage", async () => {
    nativeStore.summariesJson = JSON.stringify([sessionSummary()]);
    nativeStore.clearSessionSummaries.mockResolvedValueOnce(true);

    await expect(clearMobileStreamSessionSummaries()).rejects.toEqual(
      new Error("Session summary history clear could not be verified.")
    );
  });

  it("verifies null and empty-array session-summary clears", async () => {
    nativeStore.summariesJson = JSON.stringify([sessionSummary()]);
    await expect(clearMobileStreamSessionSummaries()).resolves.toBeUndefined();
    expect(nativeStore.summariesJson).toBeNull();

    nativeStore.summariesJson = JSON.stringify([sessionSummary()]);
    nativeStore.clearSessionSummaries.mockImplementationOnce(async () => {
      nativeStore.summariesJson = "[]";
      return true;
    });
    await expect(clearMobileStreamSessionSummaries()).resolves.toBeUndefined();
  });

  it("round-trips retained native network evidence through encrypted native persistence", async () => {
    const network = {
      status: "available",
      transport: "wifi",
      constrained: false,
      metered: false,
      expensive: false,
      downstreamKbps: 82_000,
      upstreamKbps: 24_000,
      changeCount: 1,
      changedAt: Date.parse("2026-06-23T00:00:30.000Z"),
      sampledAt: Date.parse("2026-06-23T00:00:45.000Z")
    };
    const summary = {
      id: "network-summary",
      startedAt: "2026-06-23T00:00:00.000Z",
      endedAt: "2026-06-23T00:01:00.000Z",
      endReason: "stopped",
      outcome: "clean",
      health: { stability: "stable" },
      nativeRuntime: {
        platform: "ios",
        status: "pass",
        compositionStatus: "screen-only",
        network
      }
    } as unknown as StreamSessionSummary;

    await saveMobileStreamSessionSummaries([summary]);

    const loaded = await loadMobileStreamSessionSummaries();

    expect(loaded[0]?.nativeRuntime?.network).toEqual(network);
  });

  it("removes every supplied OAuth and broadcast secret before native persistence", async () => {
    const secrets = [
      "stream-key-secret",
      "discord-webhook-secret",
      "youtube-access-secret",
      "youtube-refresh-secret",
      "twitch-access-secret",
      "twitch-refresh-secret",
      "pkce-verifier-secret",
      "oauth-state-secret",
      "device-code-secret",
      "user-code-secret"
    ];
    const summary = {
      id: "session-secret-test",
      startedAt: "2026-06-23T00:00:00.000Z",
      endedAt: "2026-06-23T00:01:00.000Z",
      endReason: "failed",
      outcome: "fail",
      health: {
        stability: "unstable",
        summary: secrets.join(" ")
      },
      summary: secrets.join(" "),
      recommendation: `Retry ${secrets.join(" ")}`
    } as unknown as StreamSessionSummary;

    await saveMobileStreamSessionSummaries([summary], secrets);

    const savedJson = nativeStore.saveSessionSummaries.mock.calls[0]?.[0] as string;
    for (const secret of secrets) {
      expect(savedJson).not.toContain(secret);
    }
    expect(savedJson).toContain("[redacted]");
  });
});
