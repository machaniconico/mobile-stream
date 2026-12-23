import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultStudioProfile } from "../domain/profiles";
import { claimInitialQualityDiagnosis, loadProfile, readStoredProfileState, saveProfile } from "./localStore";

const profileStorageKey = "mobile-live-caster.profile";
const latchStorageKey = "mobile-live-caster.initial-quality-diagnosis";

const createMemoryStorage = (overrides: Partial<Storage> = {}): Storage => {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => Array.from(values.keys())[index] ?? null,
    removeItem: (key: string) => {
      values.delete(key);
    },
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    ...overrides
  };
};

const stubStorage = (overrides: Partial<Storage> = {}): Storage => {
  const storage = createMemoryStorage(overrides);
  vi.stubGlobal("localStorage", storage);
  return storage;
};

describe("web store initial diagnosis", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("LS-01 reports absent, present and unavailable profile states", () => {
    const storage = stubStorage();
    expect(readStoredProfileState()).toBe("absent");

    storage.setItem(profileStorageKey, JSON.stringify(createDefaultStudioProfile()));
    expect(readStoredProfileState()).toBe("present");

    storage.setItem(profileStorageKey, "{not json");
    expect(readStoredProfileState()).toBe("present");
    expect(storage.getItem(profileStorageKey)).toBe("{not json");

    vi.stubGlobal("localStorage", undefined);
    expect(readStoredProfileState()).toBe("unavailable");

    stubStorage({
      getItem: () => {
        throw new Error("blocked");
      }
    });
    expect(readStoredProfileState()).toBe("unavailable");
  });

  it("LS-02 claims the latch exactly once", async () => {
    const storage = stubStorage();

    expect(await claimInitialQualityDiagnosis()).toBe(true);
    expect(storage.getItem(latchStorageKey)).toBe("1");
    expect(await claimInitialQualityDiagnosis()).toBe(false);
  });

  it("LS-02 refuses the claim when the write throws or does not read back", async () => {
    stubStorage({
      setItem: () => {
        throw new Error("quota");
      }
    });
    expect(await claimInitialQualityDiagnosis()).toBe(false);

    stubStorage({ setItem: () => undefined });
    expect(await claimInitialQualityDiagnosis()).toBe(false);
  });

  it("LS-03 keeps loadProfile and saveProfile unchanged", async () => {
    const storage = stubStorage();
    expect(loadProfile()).toBeNull();

    const base = createDefaultStudioProfile();
    await claimInitialQualityDiagnosis();
    expect(storage.getItem(profileStorageKey)).toBeNull();
    saveProfile({ ...base, destination: { ...base.destination, streamKey: "browser-profile-secret" } });

    const stored = storage.getItem(profileStorageKey) ?? "";
    expect(stored).not.toBe("");
    expect(stored).not.toContain("browser-profile-secret");
    expect(stored).not.toMatch(/diagnos/i);
    const loaded = loadProfile();
    expect(loaded?.quality).toEqual(base.quality);
    expect(loaded?.androidPublisherMode).toBe(base.androidPublisherMode);
    expect(loaded?.destination.streamKey).toBe("");

    storage.setItem(profileStorageKey, "{not json");
    expect(loadProfile()).toBeNull();
  });
});
