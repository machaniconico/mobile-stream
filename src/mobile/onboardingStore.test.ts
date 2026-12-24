// S7 independent acceptance tests (SPEC §7.2, Mobile persistence). Locked before implementation.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearOnboardingState, loadOnboardingState, saveOnboardingState } from "./onboardingStore";

const rn = vi.hoisted(() => ({ NativeModules: {} as Record<string, any>, Platform: { OS: "android" } }));
vi.mock("react-native", () => rn);

const S0 = { version: 1 as const, status: "pending" as const, lastStepIndex: 0 as const };
const S0_JSON = '{"version":1,"status":"pending","lastStepIndex":0}';
const install = (native: unknown) => { rn.NativeModules.LiveCasterNative = native; };

describe("OB-STORE mobile persistence", () => {
  beforeEach(() => install(undefined));

  it("OB-STORE-10 mobile load is unavailable without the module or method", async () => {
    await expect(loadOnboardingState()).resolves.toEqual({ status: "unavailable" });
    install({});
    await expect(loadOnboardingState()).resolves.toEqual({ status: "unavailable" });
  });

  it("OB-STORE-11 mobile load is unavailable when native throws or rejects", async () => {
    install({ loadOnboardingState: vi.fn(() => { throw new Error("sync"); }) });
    await expect(loadOnboardingState()).resolves.toEqual({ status: "unavailable" });
    install({ loadOnboardingState: vi.fn(() => Promise.reject(new Error("async"))) });
    await expect(loadOnboardingState()).resolves.toEqual({ status: "unavailable" });
  });

  it("OB-STORE-12 mobile load maps native values", async () => {
    const cases: Array<[unknown, unknown]> = [
      [null, { status: "absent" }],
      [undefined, { status: "absent" }],
      ["", { status: "absent" }],
      [42, { status: "unavailable" }],
      [{}, { status: "unavailable" }],
      [S0_JSON, { status: "loaded", state: S0 }],
      ["{", { status: "corrupt" }]
    ];
    for (const [value, expected] of cases) {
      install({ loadOnboardingState: vi.fn(() => Promise.resolve(value)) });
      await expect(loadOnboardingState()).resolves.toEqual(expected);
    }
  });

  it("OB-STORE-13 mobile save sends canonical JSON and accepts only literal true", async () => {
    const results: boolean[] = [];
    for (const value of [true, false, "true", 1, null]) {
      const save = vi.fn((_json: string) => Promise.resolve(value));
      install({ saveOnboardingState: save });
      results.push(await saveOnboardingState(S0));
      expect(save).toHaveBeenCalledTimes(1);
      expect(save).toHaveBeenCalledWith(S0_JSON);
    }
    expect(results).toEqual([true, false, false, false, false]);
  });

  it("OB-STORE-14 mobile save fails closed without calling native for invalid states", async () => {
    const save = vi.fn(() => Promise.resolve(true));
    install({ saveOnboardingState: save });
    await expect(saveOnboardingState({ version: 2 } as any)).resolves.toBe(false);
    expect(save).not.toHaveBeenCalled();
    install({});
    await expect(saveOnboardingState(S0)).resolves.toBe(false);
    install({ saveOnboardingState: vi.fn(() => Promise.reject(new Error("async"))) });
    await expect(saveOnboardingState(S0)).resolves.toBe(false);
  });

  it("OB-STORE-15 mobile clear sends an empty string", async () => {
    const save = vi.fn((_json: string) => Promise.resolve(true));
    install({ saveOnboardingState: save });
    await expect(clearOnboardingState()).resolves.toBe(true);
    expect(save).toHaveBeenCalledWith("");
    install({ saveOnboardingState: vi.fn(() => Promise.reject(new Error("async"))) });
    await expect(clearOnboardingState()).resolves.toBe(false);
  });
});
