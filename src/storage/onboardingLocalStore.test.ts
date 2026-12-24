// S7 independent acceptance tests (SPEC §7.2, Web persistence). Locked before implementation.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearOnboardingState,
  isOnboardingStorageAvailable,
  loadOnboardingState,
  saveOnboardingState
} from "./localStore";

const KEY_NAME = "mobile-live-caster.onboarding-state";
const PROBE_NAME = "mobile-live-caster.onboarding-state.probe";
const S0 = { version: 1 as const, status: "pending" as const, lastStepIndex: 0 as const };
const S0_JSON = '{"version":1,"status":"pending","lastStepIndex":0}';
const SECRET = ["sk", "live", "fixture", "123456"].join("-");

const memoryStorage = (overrides: Record<string, unknown> = {}) => {
  const data = new Map<string, string>();
  const storage = {
    data,
    getItem: vi.fn((key: string) => data.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { data.set(key, String(value)); }),
    removeItem: vi.fn((key: string) => { data.delete(key); }),
    ...overrides
  };
  vi.stubGlobal("localStorage", storage);
  return storage;
};
const throwing = () => vi.fn(() => { throw new Error("blocked"); });

describe("OB-STORE web persistence", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("OB-STORE-01 web load reports unavailable without localStorage", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(loadOnboardingState()).toEqual({ status: "unavailable" });
    memoryStorage({ getItem: throwing() });
    expect(loadOnboardingState()).toEqual({ status: "unavailable" });
  });

  it("OB-STORE-02 web load classifies stored values", () => {
    const storage = memoryStorage();
    expect(loadOnboardingState()).toEqual({ status: "absent" });
    storage.data.set(KEY_NAME, S0_JSON);
    expect(loadOnboardingState()).toEqual({ status: "loaded", state: S0 });
    storage.data.set(KEY_NAME, "{");
    expect(loadOnboardingState()).toEqual({ status: "corrupt" });
    storage.data.set(KEY_NAME, '{"version":2,"status":"pending","lastStepIndex":0}');
    expect(loadOnboardingState()).toEqual({ status: "corrupt" });
  });

  it("OB-STORE-03 web save writes canonical JSON under the fixed key and reads it back", () => {
    const storage = memoryStorage();
    expect(saveOnboardingState(S0)).toBe(true);
    expect(storage.getItem(KEY_NAME)).toBe(S0_JSON);
    expect([...storage.data.keys()]).toEqual([KEY_NAME]);
  });

  it("OB-STORE-04 web save fails closed", () => {
    const storage = memoryStorage();
    expect(saveOnboardingState({ version: 2 } as any)).toBe(false);
    expect(storage.setItem).not.toHaveBeenCalled();
    memoryStorage({ setItem: throwing() });
    expect(saveOnboardingState(S0)).toBe(false);
    memoryStorage({ getItem: vi.fn(() => "other") });
    expect(saveOnboardingState(S0)).toBe(false);
    vi.stubGlobal("localStorage", undefined);
    expect(saveOnboardingState(S0)).toBe(false);
  });

  it("OB-STORE-05 web clear removes only the onboarding key", () => {
    const storage = memoryStorage();
    storage.data.set("mobile-live-caster.profile", "profile-value");
    storage.data.set("mobile-live-caster.scene", "scene-value");
    saveOnboardingState(S0);
    expect(clearOnboardingState()).toBe(true);
    expect(storage.getItem(KEY_NAME)).toBeNull();
    expect(storage.data.get("mobile-live-caster.profile")).toBe("profile-value");
    expect(storage.data.get("mobile-live-caster.scene")).toBe("scene-value");
    const sticky = memoryStorage({ removeItem: vi.fn() });
    sticky.data.set(KEY_NAME, S0_JSON);
    expect(clearOnboardingState()).toBe(false);
  });

  it("OB-STORE-06 storage probe detects writable storage without touching the state key", () => {
    const storage = memoryStorage();
    expect(isOnboardingStorageAvailable()).toBe(true);
    expect(storage.data.has(PROBE_NAME)).toBe(false);
    expect(storage.setItem.mock.calls.filter(([key]) => key === KEY_NAME)).toHaveLength(0);
    expect(storage.removeItem.mock.calls.filter(([key]) => key === KEY_NAME)).toHaveLength(0);
    memoryStorage({ setItem: throwing() });
    expect(isOnboardingStorageAvailable()).toBe(false);
    memoryStorage({ getItem: vi.fn(() => "0") });
    expect(isOnboardingStorageAvailable()).toBe(false);
    vi.stubGlobal("localStorage", undefined);
    expect(isOnboardingStorageAvailable()).toBe(false);
  });

  it("OB-STORE-07 web persistence never includes profile secrets", () => {
    const storage = memoryStorage();
    saveOnboardingState({ ...S0, streamKey: SECRET } as any);
    expect(storage.data.get(KEY_NAME)).toBeDefined();
    expect([...storage.data.values()].join("")).not.toContain(SECRET);
  });

  it("OB-STORE-08 existing local store contracts are unchanged", () => {
    const source = readFileSync(new URL("./localStore.ts", import.meta.url), "utf8");
    for (const name of ["PROFILE_KEY", "SCENE_KEY", "INITIAL_QUALITY_DIAGNOSIS_KEY"]) {
      expect(source).toMatch(new RegExp(`const ${name}\\s*=\\s*["'][^"']+["']`));
    }
    expect(source).toContain("stripSensitiveProfileData(profile)");
  });
});
