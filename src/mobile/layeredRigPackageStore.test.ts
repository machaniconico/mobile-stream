import { beforeEach, describe, expect, it, vi } from "vitest";

// PR 6 acceptance tests (SPEC section 8.7, PS-1 .. PS-9): the thin native wrapper around LiveCasterSceneStore.
// The react-native mock keeps one mutable NativeModules object; every test sets it up and loads a fresh module copy.

const native = vi.hoisted(() => ({ modules: {} as Record<string, unknown> }));

vi.mock("react-native", () => ({
  NativeModules: native.modules,
  Platform: { OS: "ios", select: (options: Record<string, unknown>) => options.ios ?? options.default }
}));

const PACKAGE_HASH = "a".repeat(64);
const PREPARED = { packageId: `rig-${PACKAGE_HASH}`, packageHash: PACKAGE_HASH };

const loadStore = async () => {
  vi.resetModules();
  return import("./layeredRigPackageStore");
};

const installNative = (options: { enabled?: unknown; sceneStore?: Record<string, unknown> | null; noNative?: boolean } = {}) => {
  for (const key of Object.keys(native.modules)) {
    delete native.modules[key];
  }
  if (!options.noNative) {
    native.modules.LiveCasterNative = options.enabled === undefined ? {} : { layeredRigEnabled: options.enabled };
  }
  if (options.sceneStore) {
    native.modules.LiveCasterSceneStore = options.sceneStore;
  }
};

describe("layered-rig package store", () => {
  beforeEach(() => {
    installNative();
  });

  it("reads the feature flag from the LiveCasterNative constants", async () => {
    const expectations: Array<[string, () => void, boolean]> = [
      ["true", () => installNative({ enabled: true }), true],
      ["false", () => installNative({ enabled: false }), false],
      ['"true"', () => installNative({ enabled: "true" }), false],
      ["missing", () => installNative(), false],
      ["no native module", () => installNative({ noNative: true }), false]
    ];
    for (const [label, setup, expected] of expectations) {
      setup();
      const store = await loadStore();
      expect(store.isMobileLayeredRigEnabled(), label).toBe(expected);
    }
  });

  it("reports import support only when the flag and both methods exist", async () => {
    const pick = vi.fn();
    const discard = vi.fn();

    installNative({ enabled: true, sceneStore: { pickLayeredRigPackage: pick, discardLayeredRigPackage: discard } });
    expect((await loadStore()).isLayeredRigImportSupported()).toBe(true);

    installNative({ enabled: true, sceneStore: { discardLayeredRigPackage: discard } });
    expect((await loadStore()).isLayeredRigImportSupported()).toBe(false);

    installNative({ enabled: true, sceneStore: { pickLayeredRigPackage: pick } });
    expect((await loadStore()).isLayeredRigImportSupported()).toBe(false);

    installNative({ enabled: false, sceneStore: { pickLayeredRigPackage: pick, discardLayeredRigPackage: discard } });
    expect((await loadStore()).isLayeredRigImportSupported()).toBe(false);
  });

  it("calls LiveCasterSceneStore with sanitized retain ids", async () => {
    const pick = vi.fn().mockResolvedValue(PREPARED);
    installNative({ enabled: true, sceneStore: { pickLayeredRigPackage: pick, discardLayeredRigPackage: vi.fn() } });
    const store = await loadStore();

    await store.pickLayeredRigPackage(["rig-a", "rig-a", "../x", ""]);

    expect(pick).toHaveBeenCalledTimes(1);
    expect(pick).toHaveBeenCalledWith(["rig-a"]);
  });

  it("passes the native result through and resolves null on dismissal", async () => {
    const pick = vi.fn().mockResolvedValueOnce(PREPARED).mockResolvedValueOnce(null);
    installNative({ enabled: true, sceneStore: { pickLayeredRigPackage: pick, discardLayeredRigPackage: vi.fn() } });
    const store = await loadStore();

    await expect(store.pickLayeredRigPackage([])).resolves.toEqual(PREPARED);
    await expect(store.pickLayeredRigPackage([])).resolves.toBeNull();
  });

  it("throws a coded error when the native method is missing", async () => {
    installNative({ enabled: true, sceneStore: {} });
    const store = await loadStore();

    await expect((async () => store.pickLayeredRigPackage([]))()).rejects.toMatchObject({
      code: "layered_rig_import_unavailable"
    });
    await expect((async () => store.prepareLayeredRigPackage("file:///x", []))()).rejects.toMatchObject({
      code: "layered_rig_import_unavailable"
    });

    installNative({ enabled: true });
    const withoutStore = await loadStore();
    await expect((async () => withoutStore.pickLayeredRigPackage([]))()).rejects.toMatchObject({
      code: "layered_rig_import_unavailable"
    });
  });

  it("keeps the native rejection code and message", async () => {
    const rejection = Object.assign(new Error("E_RIG_STAGE_QUOTA"), { code: "layered_rig_storage_quota" });
    const pick = vi.fn().mockRejectedValue(rejection);
    const prepare = vi.fn().mockRejectedValue(rejection);
    installNative({
      enabled: true,
      sceneStore: { pickLayeredRigPackage: pick, prepareLayeredRigPackage: prepare, discardLayeredRigPackage: vi.fn() }
    });
    const store = await loadStore();

    await expect(store.pickLayeredRigPackage([])).rejects.toMatchObject({
      code: "layered_rig_storage_quota",
      message: "E_RIG_STAGE_QUOTA"
    });
    await expect(store.prepareLayeredRigPackage("file:///x", [])).rejects.toMatchObject({
      code: "layered_rig_storage_quota",
      message: "E_RIG_STAGE_QUOTA"
    });
  });

  it("prepare trims the uri and forwards both arguments", async () => {
    const prepare = vi.fn().mockResolvedValue(PREPARED);
    installNative({ enabled: true, sceneStore: { prepareLayeredRigPackage: prepare } });
    const store = await loadStore();

    await expect(store.prepareLayeredRigPackage("  file:///x  ", ["rig-a"])).resolves.toEqual(PREPARED);

    expect(prepare).toHaveBeenCalledTimes(1);
    expect(prepare).toHaveBeenCalledWith("file:///x", ["rig-a"]);
  });

  it("discard never calls native for ids that are not published names", async () => {
    const discard = vi.fn().mockResolvedValue(true);
    installNative({ enabled: true, sceneStore: { pickLayeredRigPackage: vi.fn(), discardLayeredRigPackage: discard } });
    const store = await loadStore();

    for (const id of ["", "../x", "live2d-package-a", ".staging-1"]) {
      await expect(store.discardLayeredRigPackage(id), `id '${id}'`).resolves.toBe(false);
    }
    expect(discard).not.toHaveBeenCalled();

    await expect(store.discardLayeredRigPackage("rig-a")).resolves.toBe(true);
    expect(discard).toHaveBeenCalledTimes(1);
    expect(discard).toHaveBeenCalledWith("rig-a");
  });

  it("discard swallows native failures", async () => {
    installNative({ enabled: true, sceneStore: {} });
    const withoutMethod = await loadStore();
    await expect(withoutMethod.discardLayeredRigPackage("rig-a")).resolves.toBe(false);

    const discard = vi.fn().mockRejectedValue(Object.assign(new Error("E_RIG_STAGE_IO"), { code: "layered_rig_import_failed" }));
    installNative({ enabled: true, sceneStore: { discardLayeredRigPackage: discard } });
    const rejecting = await loadStore();
    await expect(rejecting.discardLayeredRigPackage("rig-a")).resolves.toBe(false);
    expect(discard).toHaveBeenCalledTimes(1);
  });

  it("reports zip import support only when the flag, the zip picker and discard exist", async () => {
    const zip = vi.fn();
    const discard = vi.fn();
    const rows: Array<[string, unknown, Record<string, unknown> | null, boolean]> = [
      ["zip + discard", true, { pickLayeredRigZipPackage: zip, discardLayeredRigPackage: discard }, true],
      ["no zip picker", true, { pickLayeredRigPackage: vi.fn(), discardLayeredRigPackage: discard }, false],
      ["no discard", true, { pickLayeredRigZipPackage: zip }, false],
      ["no store", true, null, false],
      ["flag off", false, { pickLayeredRigZipPackage: zip, discardLayeredRigPackage: discard }, false]
    ];
    for (const [label, enabled, sceneStore, expected] of rows) {
      installNative({ enabled, sceneStore });
      expect((await loadStore()).isLayeredRigZipImportSupported(), label).toBe(expected);
    }
  });

  it("calls the zip picker with sanitized retain ids and passes results through", async () => {
    const zip = vi.fn().mockResolvedValueOnce(PREPARED).mockResolvedValueOnce(null);
    const folder = vi.fn();
    installNative({
      enabled: true,
      sceneStore: { pickLayeredRigPackage: folder, pickLayeredRigZipPackage: zip, discardLayeredRigPackage: vi.fn() }
    });
    const store = await loadStore();

    await expect(store.pickLayeredRigZipPackage(["rig-a", "rig-a", "../x", ""])).resolves.toEqual(PREPARED);
    await expect(store.pickLayeredRigZipPackage([])).resolves.toBeNull();

    expect(zip).toHaveBeenNthCalledWith(1, ["rig-a"]);
    expect(zip).toHaveBeenNthCalledWith(2, []);
    expect(folder).not.toHaveBeenCalled();
  });

  it("keeps the zip rejection and throws a coded error when the zip picker is missing", async () => {
    const rejection = Object.assign(new Error("E_FS_PATH_ESCAPE"), { code: "layered_rig_package_invalid" });
    installNative({
      enabled: true,
      sceneStore: { pickLayeredRigZipPackage: vi.fn().mockRejectedValue(rejection), discardLayeredRigPackage: vi.fn() }
    });
    await expect((await loadStore()).pickLayeredRigZipPackage([])).rejects.toBe(rejection);

    installNative({ enabled: true, sceneStore: { pickLayeredRigPackage: vi.fn(), discardLayeredRigPackage: vi.fn() } });
    const withoutZip = await loadStore();
    await expect(withoutZip.pickLayeredRigZipPackage([])).rejects.toMatchObject({ code: "layered_rig_import_unavailable" });
  });
});
