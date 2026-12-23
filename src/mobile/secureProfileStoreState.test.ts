import { beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => {
  const store = {
    profileJson: null as string | null,
    saveProfile: vi.fn(async (_profileJson: string) => true),
    loadProfile: vi.fn(async (): Promise<string | null | undefined> => store.profileJson),
    clearProfile: vi.fn(async () => {
      store.profileJson = null;
      return true;
    })
  };
  return { linked: true, store };
});

vi.mock("react-native", () => ({
  NativeModules: {
    get LiveCasterSecureStore() {
      return native.linked ? native.store : undefined;
    }
  }
}));

import { createDefaultStudioProfile } from "../domain/profiles";

const loadModule = () => import("./secureProfileStore");
const validJson = () => JSON.stringify(createDefaultStudioProfile());
const rejectLoad = () => native.store.loadProfile.mockRejectedValueOnce(new Error("decrypt failed"));

describe("secure profile store state", () => {
  beforeEach(() => {
    vi.resetModules();
    native.linked = true;
    native.store.profileJson = null;
    native.store.saveProfile.mockClear();
    native.store.loadProfile.mockClear();
    native.store.clearProfile.mockClear();
  });

  it("SS-01 reports absent for a missing or empty profile", async () => {
    const { loadSecureProfileState } = await loadModule();

    for (const stored of [null, ""]) {
      native.store.profileJson = stored;
      await expect(loadSecureProfileState()).resolves.toEqual({ status: "absent" });
    }
    // RN 0.85.3 New Architecture on iOS surfaces resolve(nil) as undefined.
    native.store.loadProfile.mockResolvedValueOnce(undefined);
    await expect(loadSecureProfileState()).resolves.toEqual({ status: "absent" });
    expect(native.store.clearProfile).not.toHaveBeenCalled();
  });

  it("SS-01 returns the loaded profile for valid JSON", async () => {
    const { loadSecureProfileState } = await loadModule();
    native.store.profileJson = validJson();

    await expect(loadSecureProfileState()).resolves.toMatchObject({
      status: "loaded",
      profile: { quality: createDefaultStudioProfile().quality }
    });
    expect(native.store.clearProfile).not.toHaveBeenCalled();
  });

  it("SS-01 clears a corrupt profile once", async () => {
    const { loadSecureProfileState } = await loadModule();
    native.store.profileJson = "{not json";

    await expect(loadSecureProfileState()).resolves.toEqual({ status: "corrupt" });
    expect(native.store.clearProfile).toHaveBeenCalledTimes(1);
  });

  it("SS-01 reports unavailable for a native rejection", async () => {
    const { loadSecureProfileState } = await loadModule();
    rejectLoad();

    await expect(loadSecureProfileState()).resolves.toEqual({ status: "unavailable" });
  });

  it("SS-01 reports unavailable without the native module", async () => {
    native.linked = false;
    const { loadSecureProfileState } = await loadModule();

    await expect(loadSecureProfileState()).resolves.toEqual({ status: "unavailable" });
  });

  it("SS-02 does not reject even when clearing a corrupt profile fails", async () => {
    const { loadSecureProfileState } = await loadModule();
    native.store.profileJson = "{not json";
    native.store.clearProfile.mockRejectedValueOnce(new Error("clear failed"));

    const state = await loadSecureProfileState();

    expect(["corrupt", "unavailable"]).toContain(state.status);
  });

  it("SS-03 keeps the loadSecureProfile results", async () => {
    const { loadSecureProfile } = await loadModule();

    await expect(loadSecureProfile()).resolves.toBeNull();

    native.store.profileJson = validJson();
    await expect(loadSecureProfile()).resolves.toMatchObject({
      quality: createDefaultStudioProfile().quality
    });

    native.store.profileJson = "{not json";
    await expect(loadSecureProfile()).resolves.toBeNull();
    expect(native.store.clearProfile).toHaveBeenCalledTimes(1);

    rejectLoad();
    await expect(loadSecureProfile()).rejects.toThrow("decrypt failed");
  });

  it("SS-03 returns null from loadSecureProfile without the native module", async () => {
    native.linked = false;
    const { loadSecureProfile } = await loadModule();

    await expect(loadSecureProfile()).resolves.toBeNull();
  });
});
