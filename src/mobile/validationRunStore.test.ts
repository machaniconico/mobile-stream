import { beforeEach, describe, expect, it, vi } from "vitest";

const nativeStore = vi.hoisted(() => ({
  runsJson: null as string | null,
  saveValidationRuns: vi.fn(async (_runsJson: string) => true),
  loadValidationRuns: vi.fn(async () => nativeStore.runsJson),
  clearValidationRuns: vi.fn(async () => true)
}));

vi.mock("react-native", () => ({
  NativeModules: {
    LiveCasterSceneStore: nativeStore
  }
}));

import type { StreamValidationRun } from "../domain/streamValidationEvidence";
import {
  canUseMobileValidationRunStore,
  clearMobileStreamValidationRuns,
  loadMobileStreamValidationRuns,
  saveMobileStreamValidationRuns
} from "./validationRunStore";

const validationRun = (
  overrides: Partial<StreamValidationRun> = {}
): StreamValidationRun =>
  ({
    id: "validation-run",
    createdAt: "2026-06-23T00:00:00.000Z",
    devicePlatform: "ios",
    result: "warn",
    ...overrides
  }) as unknown as StreamValidationRun;

describe("mobile validation run store", () => {
  beforeEach(() => {
    nativeStore.runsJson = null;
    nativeStore.loadValidationRuns.mockImplementation(async () => nativeStore.runsJson);
    nativeStore.saveValidationRuns.mockImplementation(async (runsJson: string) => {
      nativeStore.runsJson = runsJson;
      return true;
    });
    nativeStore.clearValidationRuns.mockImplementation(async () => {
      nativeStore.runsJson = null;
      return true;
    });
    nativeStore.saveValidationRuns.mockClear();
    nativeStore.loadValidationRuns.mockClear();
    nativeStore.clearValidationRuns.mockClear();
  });

  it("rejects when native validation-run storage is unavailable", async () => {
    const loadValidationRuns = nativeStore.loadValidationRuns;
    Object.assign(nativeStore, { loadValidationRuns: undefined });

    try {
      expect(canUseMobileValidationRunStore()).toBe(false);
      await expect(loadMobileStreamValidationRuns()).rejects.toMatchObject({
        message: "Validation run history storage is unavailable."
      });
    } finally {
      Object.assign(nativeStore, { loadValidationRuns });
    }
  });

  it("treats a missing native payload as an empty history", async () => {
    await expect(loadMobileStreamValidationRuns()).resolves.toEqual([]);
  });

  it("rejects native load failures with a safe error", async () => {
    nativeStore.loadValidationRuns.mockRejectedValueOnce(
      new Error("authentication tag mismatch for validation-secret")
    );

    await expect(loadMobileStreamValidationRuns()).rejects.toEqual(
      new Error("Validation run history could not be loaded.")
    );
    expect(nativeStore.clearValidationRuns).not.toHaveBeenCalled();
  });

  it("rejects malformed native validation-run JSON", async () => {
    nativeStore.runsJson = "{validation-secret";

    await expect(loadMobileStreamValidationRuns()).rejects.toEqual(
      new Error("Validation run history contains invalid data.")
    );
  });

  it("rejects arrays containing invalid validation-run records without rewriting them as an empty history", async () => {
    nativeStore.runsJson = JSON.stringify([{}, validationRun({ id: "valid-run" })]);

    await expect(loadMobileStreamValidationRuns()).rejects.toEqual(
      new Error("Validation run history contains invalid data.")
    );
    expect(nativeStore.saveValidationRuns).not.toHaveBeenCalled();
    expect(nativeStore.runsJson).toContain("valid-run");
  });

  it("migrates an oversized but fully valid validation-run history to the retention limit", async () => {
    nativeStore.runsJson = JSON.stringify(
      Array.from({ length: 60 }, (_, index) =>
        validationRun({
          id: `valid-run-${index}`,
          createdAt: new Date(Date.UTC(2026, 5, 23, 0, index)).toISOString()
        })
      )
    );

    const loaded = await loadMobileStreamValidationRuns();

    expect(loaded.length).toBeGreaterThan(0);
    expect(loaded.length).toBeLessThan(60);
    expect(nativeStore.saveValidationRuns).toHaveBeenCalledTimes(1);
  });

  it("redacts legacy unredacted validation runs on load", async () => {
    nativeStore.runsJson = JSON.stringify([
      {
        createdAt: "2026-06-23T00:00:00.000Z",
        devicePlatform: "ios",
        result: "warn",
        networkProfile: "Authorization: Bearer mobile-legacy-validation-token",
        recommendation: "Retry callback mobilelivecaster://oauth/twitch?code=mobile-legacy-code"
      }
    ]);

    const loaded = await loadMobileStreamValidationRuns();
    const json = JSON.stringify(loaded);

    expect(loaded).toHaveLength(1);
    expect(json).not.toContain("mobile-legacy-validation-token");
    expect(json).not.toContain("mobile-legacy-code");
    expect(json).not.toContain("mobilelivecaster://oauth");
    expect(json).toContain("[redacted]");
    const savedJson = nativeStore.saveValidationRuns.mock.calls[0]?.[0] as string;
    expect(savedJson).not.toContain("mobile-legacy-validation-token");
    expect(savedJson).not.toContain("mobile-legacy-code");
    expect(savedJson).not.toContain("mobilelivecaster://oauth");
  });

  it("rejects when a validation-run migration rewrite fails", async () => {
    nativeStore.runsJson = JSON.stringify([
      {
        createdAt: "2026-06-23T00:00:00.000Z",
        devicePlatform: "ios",
        result: "warn",
        recommendation: "Authorization: Bearer migration-secret"
      }
    ]);
    nativeStore.saveValidationRuns.mockResolvedValueOnce(false);

    await expect(loadMobileStreamValidationRuns()).rejects.toEqual(
      new Error("Validation run history migration could not be verified.")
    );
  });

  it("rejects a false native validation-run save result", async () => {
    nativeStore.saveValidationRuns.mockResolvedValueOnce(false);

    await expect(saveMobileStreamValidationRuns([validationRun()])).rejects.toEqual(
      new Error("Validation run history save could not be verified.")
    );
    expect(nativeStore.loadValidationRuns).not.toHaveBeenCalled();
  });

  it("rejects native validation-run save failures with a safe error", async () => {
    nativeStore.saveValidationRuns.mockRejectedValueOnce(new Error("save exposed validation-secret"));

    await expect(saveMobileStreamValidationRuns([validationRun()])).rejects.toEqual(
      new Error("Validation run history save could not be verified.")
    );
  });

  it("rejects validation-run save read-back failures with a safe error", async () => {
    nativeStore.loadValidationRuns.mockRejectedValueOnce(
      new Error("read-back exposed validation-secret")
    );

    await expect(saveMobileStreamValidationRuns([validationRun()])).rejects.toEqual(
      new Error("Validation run history save could not be verified.")
    );
  });

  it("rejects a validation-run read-back mismatch", async () => {
    nativeStore.saveValidationRuns.mockImplementationOnce(async () => {
      nativeStore.runsJson = JSON.stringify([
        validationRun({ id: "different-run", createdAt: "2026-06-23T00:01:00.000Z" })
      ]);
      return true;
    });

    await expect(saveMobileStreamValidationRuns([validationRun()])).rejects.toEqual(
      new Error("Validation run history save could not be verified.")
    );
  });

  it("returns the verified normalized validation runs after save and read-back", async () => {
    const verified = await saveMobileStreamValidationRuns([validationRun()]);
    const savedJson = nativeStore.saveValidationRuns.mock.calls[0]?.[0] as string;

    expect(verified).toEqual(JSON.parse(savedJson));
    expect(nativeStore.runsJson).toBe(savedJson);
    expect(nativeStore.loadValidationRuns).toHaveBeenCalledTimes(1);
  });

  it("continues the validation-run queue after a rejected save", async () => {
    const order: string[] = [];
    let releaseFirstSave: () => void = () => undefined;
    const firstSaveCanFinish = new Promise<void>((resolve) => {
      releaseFirstSave = resolve;
    });
    nativeStore.saveValidationRuns
      .mockImplementationOnce(async () => {
        order.push("first:start");
        await firstSaveCanFinish;
        order.push("first:end");
        return false;
      })
      .mockImplementationOnce(async (runsJson: string) => {
        order.push("second:start");
        nativeStore.runsJson = runsJson;
        return true;
      });

    const firstSave = saveMobileStreamValidationRuns([validationRun({ id: "first-run" })]);
    const firstSaveResult = expect(firstSave).rejects.toEqual(
      new Error("Validation run history save could not be verified.")
    );
    const secondSave = saveMobileStreamValidationRuns([validationRun({ id: "second-run" })]);

    await vi.waitFor(() => expect(order).toEqual(["first:start"]));
    expect(nativeStore.saveValidationRuns).toHaveBeenCalledTimes(1);
    releaseFirstSave();

    await firstSaveResult;
    await expect(secondSave).resolves.toMatchObject([{ id: "second-run" }]);
    expect(order).toEqual(["first:start", "first:end", "second:start"]);
  });

  it("serializes an initial validation-run load before a concurrent clear", async () => {
    const order: string[] = [];
    let releaseLoad: () => void = () => undefined;
    const loadCanFinish = new Promise<void>((resolve) => {
      releaseLoad = resolve;
    });
    nativeStore.loadValidationRuns.mockImplementationOnce(async () => {
      order.push("load:start");
      await loadCanFinish;
      order.push("load:end");
      return null;
    });
    nativeStore.clearValidationRuns.mockImplementationOnce(async () => {
      order.push("clear:start");
      nativeStore.runsJson = null;
      return true;
    });

    const load = loadMobileStreamValidationRuns();
    const clear = clearMobileStreamValidationRuns();
    await vi.waitFor(() => expect(order).toEqual(["load:start"]));
    expect(nativeStore.clearValidationRuns).not.toHaveBeenCalled();
    releaseLoad();

    await expect(load).resolves.toEqual([]);
    await expect(clear).resolves.toBeUndefined();
    expect(order).toEqual(["load:start", "load:end", "clear:start"]);
  });

  it("rejects a false native validation-run clear result", async () => {
    nativeStore.clearValidationRuns.mockResolvedValueOnce(false);

    await expect(clearMobileStreamValidationRuns()).rejects.toEqual(
      new Error("Validation run history could not be cleared.")
    );
    expect(nativeStore.loadValidationRuns).not.toHaveBeenCalled();
  });

  it("rejects when native validation-run clear storage is unavailable", async () => {
    const clearValidationRuns = nativeStore.clearValidationRuns;
    Object.assign(nativeStore, { clearValidationRuns: undefined });

    try {
      await expect(clearMobileStreamValidationRuns()).rejects.toEqual(
        new Error("Validation run history storage is unavailable.")
      );
    } finally {
      Object.assign(nativeStore, { clearValidationRuns });
    }
  });

  it("rejects native validation-run clear failures with a safe error", async () => {
    nativeStore.clearValidationRuns.mockRejectedValueOnce(
      new Error("clear exposed validation-secret")
    );

    await expect(clearMobileStreamValidationRuns()).rejects.toEqual(
      new Error("Validation run history could not be cleared.")
    );
  });

  it("rejects validation-run clear read-back failures with a safe error", async () => {
    nativeStore.loadValidationRuns.mockRejectedValueOnce(
      new Error("clear read-back exposed validation-secret")
    );

    await expect(clearMobileStreamValidationRuns()).rejects.toEqual(
      new Error("Validation run history clear could not be verified.")
    );
  });

  it("rejects when cleared validation runs remain in native storage", async () => {
    nativeStore.runsJson = JSON.stringify([validationRun()]);
    nativeStore.clearValidationRuns.mockResolvedValueOnce(true);

    await expect(clearMobileStreamValidationRuns()).rejects.toEqual(
      new Error("Validation run history clear could not be verified.")
    );
  });

  it("verifies null and empty-array validation-run clears", async () => {
    nativeStore.runsJson = JSON.stringify([validationRun()]);
    await expect(clearMobileStreamValidationRuns()).resolves.toBeUndefined();
    expect(nativeStore.runsJson).toBeNull();

    nativeStore.runsJson = JSON.stringify([validationRun()]);
    nativeStore.clearValidationRuns.mockImplementationOnce(async () => {
      nativeStore.runsJson = "[]";
      return true;
    });
    await expect(clearMobileStreamValidationRuns()).resolves.toBeUndefined();
  });

  it("round-trips retained native network evidence through encrypted native persistence", async () => {
    const network = {
      status: "limited",
      transport: "cellular",
      constrained: true,
      metered: true,
      expensive: true,
      downstreamKbps: 6_500,
      upstreamKbps: 1_500,
      changeCount: 4,
      changedAt: Date.parse("2026-06-23T00:00:30.000Z"),
      sampledAt: Date.parse("2026-06-23T00:00:45.000Z")
    };
    const run = {
      id: "network-validation",
      createdAt: "2026-06-23T00:01:00.000Z",
      devicePlatform: "android",
      result: "warn",
      nativeRuntime: {
        platform: "android",
        status: "warn",
        compositionStatus: "screen-only",
        network
      }
    } as unknown as StreamValidationRun;

    await saveMobileStreamValidationRuns([run]);
    const [saved] = JSON.parse(nativeStore.runsJson ?? "[]") as StreamValidationRun[];

    const loaded = await loadMobileStreamValidationRuns();

    expect(loaded[0]?.nativeRuntime?.network).toEqual(network);
    expect(loaded[0]?.fingerprint).toBe(saved?.fingerprint);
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
    const run = {
      createdAt: "2026-06-23T00:00:00.000Z",
      devicePlatform: "ios",
      result: "warn",
      networkProfile: secrets.join(" "),
      recommendation: `Retry ${secrets.join(" ")}`
    } as unknown as StreamValidationRun;

    await saveMobileStreamValidationRuns([run], secrets);

    const savedJson = nativeStore.saveValidationRuns.mock.calls[0]?.[0] as string;
    for (const secret of secrets) {
      expect(savedJson).not.toContain(secret);
    }
    expect(savedJson).toContain("[redacted]");
  });
});
