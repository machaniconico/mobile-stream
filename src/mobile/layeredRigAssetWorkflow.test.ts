import { describe, expect, it, vi } from "vitest";
import fixtureJson from "../domain/__fixtures__/layered-rig-package-contract.json";
import { createDefaultScene, createSource, type LayeredRigSource, type SceneDocument, type SceneSource } from "../domain/scene";
import {
  applyPreparedLayeredRigPackageIfCurrent,
  clearLayeredRigPackageIfCurrent,
  collectLayeredRigRetainPackageIds,
  createLayeredRigImportError,
  describeLayeredRigImportError,
  isLayeredRigPackageReferenced,
  normalizePreparedLayeredRigPackage,
  runLayeredRigImport,
  runLayeredRigPackageRemoval,
  type LayeredRigImportDeps,
  type LayeredRigImportErrorKind,
  type LayeredRigImportRecovery,
  type LayeredRigImportRequest
} from "./layeredRigAssetWorkflow";

// PR 6 acceptance tests (SPEC section 8.8, WF-1 .. WF-27): the pure import workflow behind the layered-rig panel.

const hex = (digit: string): string => digit.repeat(64);
const idOf = (digit: string): string => `rig-${hex(digit)}`;
const prepared = (digit: string) => ({ packageId: idOf(digit), packageHash: hex(digit) });

const makeRig = (id: string, overrides: Partial<LayeredRigSource> = {}): LayeredRigSource => {
  const source = createSource("layered-rig");
  if (source.kind !== "layered-rig") {
    throw new Error(`createSource("layered-rig") returned kind ${source.kind}`);
  }
  return { ...source, id, ...overrides };
};

const makeScene = (id: string, sources: SceneSource[]): SceneDocument => ({ ...createDefaultScene(), id, sources });

const rigIn = (scene: SceneDocument, sourceId: string): LayeredRigSource => {
  const source = scene.sources.find((entry) => entry.id === sourceId);
  if (!source || source.kind !== "layered-rig") {
    throw new Error(`scene ${scene.id} has no layered-rig source ${sourceId}`);
  }
  return source;
};

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
};

const MESSAGES: Record<LayeredRigImportErrorKind, { message: string; recovery: LayeredRigImportRecovery }> = {
  "feature-disabled": {
    message: "このビルドでは Layered Rig を利用できません。Layered Rig を有効にしたビルドで開いてください。",
    recovery: "none"
  },
  unavailable: {
    message: "このアプリには Layered Rig の取り込み機能がありません。アプリを最新版に更新してください。",
    recovery: "none"
  },
  "picker-busy": {
    message: "別のファイル選択画面が開いています。それを閉じてから、もう一度取り込んでください。",
    recovery: "retry"
  },
  "picker-unavailable": {
    message: "フォルダ選択画面を開けませんでした。アプリを前面に表示してから、もう一度取り込んでください。",
    recovery: "retry"
  },
  "source-untrusted": {
    message: "このフォルダはアプリから読み取れません。フォルダ選択画面からパッケージのフォルダを選び直してください。",
    recovery: "pick-another"
  },
  "package-structure": {
    message:
      "フォルダの中身が Layered Rig パッケージの形式と一致しません。rig.json と 20 枚の PNG だけが入ったフォルダを選んでください。",
    recovery: "pick-another"
  },
  "package-too-large": {
    message:
      "パッケージのファイルサイズが上限を超えています。rig.json は 256 KiB、PNG は 1 枚 512 KiB・合計 2 MiB 以内で書き出し直してください。",
    recovery: "pick-another"
  },
  "package-content": {
    message:
      "rig.json または PNG の内容が Layered Rig v1 の仕様に合っていません。変換ツールで書き出し直してから取り込んでください。",
    recovery: "pick-another"
  },
  "source-changed": {
    message: "取り込み中にフォルダの内容が変わりました。書き込みや同期が終わってから、もう一度取り込んでください。",
    recovery: "retry"
  },
  "source-inside-storage": {
    message: "アプリの保存領域内のフォルダは取り込み元に指定できません。元のパッケージフォルダを選んでください。",
    recovery: "pick-another"
  },
  "storage-unavailable": {
    message: "アプリの保存領域を利用できません。アプリを再起動してから、もう一度取り込んでください。",
    recovery: "retry"
  },
  "storage-quota": {
    message: "保存できるパッケージは 16 個までです。使っていない Layered Rig ソースを削除してから、もう一度取り込んでください。",
    recovery: "free-slots"
  },
  cancelled: {
    message: "取り込みを中断しました。必要であれば、もう一度取り込んでください。",
    recovery: "retry"
  },
  io: {
    message: "パッケージを保存できませんでした。端末の空き容量を確認してから、もう一度取り込んでください。",
    recovery: "retry"
  },
  "invalid-result": {
    message: "取り込み結果を確認できませんでした。もう一度取り込んでください。繰り返す場合はアプリを再起動してください。",
    recovery: "retry"
  },
  stale: {
    message: "取り込み中にシーンまたはソースが変更されたため、結果を反映しませんでした。対象のソースを選び直して、もう一度取り込んでください。",
    recovery: "retry"
  },
  unknown: {
    message: "取り込みに失敗しました。もう一度取り込んでください。繰り返す場合は表示されたコードを控えてください。",
    recovery: "retry"
  }
};

const nativeError = (code: string, message: string) => Object.assign(new Error(message), { code });

describe("layered-rig asset workflow", () => {
  // ---- scene helpers (WF-1 .. WF-9) ---------------------------------------------------------

  it("accepts only a content-addressed id with its own hash", () => {
    const valid = prepared("a");
    const results = [
      normalizePreparedLayeredRigPackage(valid),
      normalizePreparedLayeredRigPackage({ packageId: idOf("a"), packageHash: hex("b") }),
      normalizePreparedLayeredRigPackage({ packageId: `rig-${hex("A")}`, packageHash: hex("A") }),
      normalizePreparedLayeredRigPackage({ packageId: "rig-test", packageHash: hex("a") }),
      normalizePreparedLayeredRigPackage({ ...valid, extra: 1 }),
      normalizePreparedLayeredRigPackage(null),
      normalizePreparedLayeredRigPackage([])
    ];

    expect(results[0]).toEqual(valid);
    expect(results[1]).toBeNull();
    expect(results[2]).toBeNull();
    expect(results[3]).toBeNull();
    expect(results[4]).not.toBeNull();
    expect(Object.keys(results[4] as object).sort()).toEqual(["packageHash", "packageId"]);
    expect(results[4]).toEqual(valid);
    expect(results[5]).toBeNull();
    expect(results[6]).toBeNull();
  });

  it("applies a prepared package to the matching source", () => {
    const rig = makeRig("rig-src", {
      breathingAmplitude: 0.4,
      transform: { ...createSource("layered-rig").transform, x: 0.31, y: 0.22 },
      motion: { ...(createSource("layered-rig") as LayeredRigSource).motion, headYaw: 0.3 }
    });
    const other = createSource("solid");
    const scene = makeScene("scene-1", [other, rig]);

    const result = applyPreparedLayeredRigPackageIfCurrent(scene, "rig-src", "scene-1", "", prepared("a"));

    expect(result.status).toBe("applied");
    const updated = rigIn(result.scene, "rig-src");
    expect(updated).toEqual({ ...rig, packageId: idOf("a"), packageHash: hex("a") });
    expect(Object.keys(updated).sort()).toEqual(Object.keys(rig).sort());
    expect(updated.breathingAmplitude).toBe(0.4);
    expect(updated.transform).toEqual(rig.transform);
    expect(updated.motion).toEqual(rig.motion);
    expect(result.scene.sources.find((source) => source.id === other.id)).toEqual(other);
    expect(result.scene.id).toBe("scene-1");
    expect(rig.packageId).toBe("");
  });

  it("replaces an existing package", () => {
    const rig = makeRig("rig-src", { packageId: idOf("b"), packageHash: hex("b") });
    const scene = makeScene("scene-1", [rig]);

    const result = applyPreparedLayeredRigPackageIfCurrent(scene, "rig-src", "scene-1", idOf("b"), prepared("c"));

    expect(result.status).toBe("applied");
    expect(rigIn(result.scene, "rig-src").packageId).toBe(idOf("c"));
    expect(rigIn(result.scene, "rig-src").packageHash).toBe(hex("c"));
  });

  it("ignores results for a changed scene or source", () => {
    const rig = makeRig("rig-src");
    const live2d: SceneSource = { ...createSource("live2d"), id: "live2d-src" };
    const scene = makeScene("scene-1", [rig, live2d]);

    const cases: Array<[string, ReturnType<typeof applyPreparedLayeredRigPackageIfCurrent>]> = [
      ["scene id differs", applyPreparedLayeredRigPackageIfCurrent(scene, "rig-src", "scene-2", "", prepared("a"))],
      ["source is gone", applyPreparedLayeredRigPackageIfCurrent(scene, "missing-src", "scene-1", "", prepared("a"))],
      ["source is another kind", applyPreparedLayeredRigPackageIfCurrent(scene, "live2d-src", "scene-1", "", prepared("a"))],
      ["package id changed", applyPreparedLayeredRigPackageIfCurrent(scene, "rig-src", "scene-1", idOf("z"), prepared("a"))]
    ];
    for (const [label, result] of cases) {
      expect(result.status, label).toBe("stale");
      expect(result.scene, label).toBe(scene);
    }
  });

  it("rejects a malformed native result without touching the scene", () => {
    const scene = makeScene("scene-1", [makeRig("rig-src")]);

    const result = applyPreparedLayeredRigPackageIfCurrent(scene, "rig-src", "scene-1", "", { packageId: "../x" });

    expect(result.status).toBe("invalid-package");
    expect(result.scene).toBe(scene);
  });

  it("clears the package only for the matching source", () => {
    const rig = makeRig("rig-src", { packageId: idOf("a"), packageHash: hex("a") });
    const scene = makeScene("scene-1", [rig]);

    const cleared = clearLayeredRigPackageIfCurrent(scene, "rig-src", "scene-1", idOf("a"));
    expect(cleared.status).toBe("applied");
    expect(rigIn(cleared.scene, "rig-src").packageId).toBe("");
    expect(rigIn(cleared.scene, "rig-src").packageHash).toBe("");

    const mismatched = clearLayeredRigPackageIfCurrent(scene, "rig-src", "scene-1", idOf("b"));
    expect(mismatched.status).toBe("stale");
    expect(mismatched.scene).toBe(scene);
  });

  it("collects retain ids across every scene in first-seen order", () => {
    const scenes = [
      makeScene("s1", [makeRig("r1", { packageId: idOf("1") }), createSource("solid"), makeRig("r2", { packageId: idOf("2") })]),
      makeScene("s2", [
        makeRig("r3", { packageId: idOf("2") }),
        makeRig("r4", { packageId: "" }),
        makeRig("r5", { packageId: "not/a valid id" }),
        makeRig("r6", { packageId: idOf("3") })
      ]),
      makeScene("s3", [makeRig("r7", { packageId: idOf("1") }), makeRig("r8", { packageId: idOf("4") })])
    ];

    expect(collectLayeredRigRetainPackageIds(scenes)).toEqual([idOf("1"), idOf("2"), idOf("3"), idOf("4")]);
  });

  it("uses the replacement scene instead of the stored copy", () => {
    const stored = makeScene("s1", [makeRig("r1", { packageId: idOf("a") })]);
    const other = makeScene("s2", [makeRig("r2", { packageId: idOf("c") })]);
    const replacement = makeScene("s1", [makeRig("r1", { packageId: idOf("b") })]);

    const replaced = collectLayeredRigRetainPackageIds([stored, other], replacement);
    expect(replaced).not.toContain(idOf("a"));
    expect(replaced).toContain(idOf("b"));
    expect(replaced).toContain(idOf("c"));

    const unknown = makeScene("s9", [makeRig("r9", { packageId: idOf("d") })]);
    const appended = collectLayeredRigRetainPackageIds([stored, other], unknown);
    expect(appended).toEqual([idOf("a"), idOf("c"), idOf("d")]);
  });

  it("reports whether a package is still referenced", () => {
    const s1 = makeScene("s1", [makeRig("r1", { packageId: idOf("a") })]);
    const s2 = makeScene("s2", [makeRig("r2", { packageId: idOf("b") })]);
    const s2Replacement = makeScene("s2", [makeRig("r2", { packageId: idOf("c") })]);
    const s1Without = makeScene("s1", [makeRig("r1", { packageId: idOf("z") })]);

    expect(isLayeredRigPackageReferenced([s1, s2], idOf("a"), s2Replacement)).toBe(true);
    expect(isLayeredRigPackageReferenced([s1], idOf("a"), s1Without)).toBe(false);
    expect(isLayeredRigPackageReferenced([s1, s2], "")).toBe(false);
  });

  // ---- error description (WF-10 .. WF-15) ---------------------------------------------------

  it("maps every staging code to a kind and recovery", () => {
    const table: Array<[string, LayeredRigImportErrorKind]> = [
      ["E_RIG_STAGE_QUOTA", "storage-quota"],
      ["E_RIG_STAGE_CANCELLED", "cancelled"],
      ["E_RIG_STAGE_SOURCE_CHANGED", "source-changed"],
      ["E_RIG_STAGE_SOURCE_INVALID", "source-inside-storage"],
      ["E_RIG_STAGE_ROOT_INVALID", "storage-unavailable"],
      ["E_RIG_STAGE_IO", "io"]
    ];
    for (const [detail, kind] of table) {
      const described = describeLayeredRigImportError(nativeError("layered_rig_package_invalid", detail));
      expect(described.kind, detail).toBe(kind);
      expect(described.code, detail).toBe(detail);
      expect(described.message, detail).toBe(MESSAGES[kind].message);
      expect(described.recovery, detail).toBe(MESSAGES[kind].recovery);
    }
  });

  it("maps every package contract code to a package kind", () => {
    const codes = fixtureJson.codes as string[];
    expect(codes).toHaveLength(42);
    const sizeCodes = ["E_JSON_TOO_LARGE", "E_PNG_TOO_LARGE", "E_PNG_TOTAL_TOO_LARGE"];
    for (const code of codes) {
      const described = describeLayeredRigImportError(nativeError("layered_rig_package_invalid", code));
      const expected: LayeredRigImportErrorKind = sizeCodes.includes(code)
        ? "package-too-large"
        : code.startsWith("E_FS_")
          ? "package-structure"
          : "package-content";
      expect(described.kind, code).toBe(expected);
      expect(["package-structure", "package-too-large", "package-content"], code).toContain(described.kind);
      expect(described.code, code).toBe(code);
      expect(described.message, code).toBe(MESSAGES[expected].message);
      expect(described.recovery, code).toBe("pick-another");
    }
  });

  it("maps reject codes without a detail code", () => {
    const table: Array<[string, LayeredRigImportErrorKind]> = [
      ["layered_rig_feature_disabled", "feature-disabled"],
      ["layered_rig_source_untrusted", "source-untrusted"],
      ["layered_rig_storage_unavailable", "storage-unavailable"],
      ["layered_rig_storage_quota", "storage-quota"],
      ["layered_rig_package_invalid", "package-content"],
      ["layered_rig_import_failed", "io"],
      ["layered_rig_import_cancelled", "cancelled"],
      ["scene_store_invalidated", "cancelled"],
      ["scene_asset_picker_busy", "picker-busy"],
      ["scene_asset_picker_unavailable", "picker-unavailable"],
      ["layered_rig_import_unavailable", "unavailable"],
      ["layered_rig_result_invalid", "invalid-result"]
    ];
    for (const [code, kind] of table) {
      const described = describeLayeredRigImportError(nativeError(code, "native text without a detail code"));
      expect(described.kind, code).toBe(kind);
      expect(described.code, code).toBe(code);
      expect(described.message, code).toBe(MESSAGES[kind].message);
      expect(described.recovery, code).toBe(MESSAGES[kind].recovery);
    }

    const withDetail = describeLayeredRigImportError(nativeError("layered_rig_import_failed", "E_SOMETHING_ELSE"));
    expect(withDetail.kind).toBe("io");
    expect(withDetail.code).toBe("E_SOMETHING_ELSE");
  });

  it("falls back to unknown for anything else", () => {
    for (const value of [new Error("boom"), "x", null, { code: 42 }]) {
      const described = describeLayeredRigImportError(value);
      expect(described.kind).toBe("unknown");
      expect(described.code).toBe("E_RIG_UNKNOWN");
      expect(described.message).toBe(MESSAGES.unknown.message);
      expect(described.recovery).toBe("retry");
    }

    const unrecognised = describeLayeredRigImportError(nativeError("weird_code", "x"));
    expect(unrecognised.kind).toBe("unknown");
    expect(unrecognised.code).toBe("weird_code");
  });

  it("never echoes native text", () => {
    const described = describeLayeredRigImportError(nativeError("layered_rig_import_failed", "/data/user/0/secret failed"));

    expect(described.message).not.toContain("/data");
    expect(described.code).not.toContain("/data");
    expect(described.code).toBe("layered_rig_import_failed");
    expect(described.kind).toBe("io");
  });

  it("gives every kind a Japanese message with a next step", () => {
    const kinds = Object.keys(MESSAGES) as LayeredRigImportErrorKind[];
    expect(kinds).toHaveLength(17);
    for (const kind of kinds) {
      const error = createLayeredRigImportError(kind, "E_TEST_CODE");
      expect(error, kind).toEqual({ kind, code: "E_TEST_CODE", message: MESSAGES[kind].message, recovery: MESSAGES[kind].recovery });
      expect(error.message, kind).toMatch(/[぀-ヿ一-鿿]/);
      expect(typeof createLayeredRigImportError(kind).code, kind).toBe("string");
    }
  });

  // ---- the import run (WF-16 .. WF-25) ------------------------------------------------------

  const SOURCE_ID = "rig-src";
  const SCENE_ID = "scene-main";

  const createHarness = (options: { rigPackageId?: string; publishResult?: boolean; extraScenes?: SceneDocument[]; canDiscard?: boolean } = {}) => {
    const rigPackageId = options.rigPackageId ?? "";
    const rig = makeRig(SOURCE_ID, { packageId: rigPackageId, packageHash: rigPackageId === "" ? "" : rigPackageId.slice(4) });
    const scene = makeScene(SCENE_ID, [rig]);
    const state = {
      scene,
      scenes: [scene, ...(options.extraScenes ?? [])],
      current: 1,
      canDiscard: options.canDiscard ?? true
    };
    const pick = vi.fn<(retain: string[]) => Promise<unknown>>();
    const discard = vi.fn<(packageId: string) => Promise<boolean>>(async () => true);
    const publish = vi.fn((_generation: number, next: SceneDocument): boolean => {
      if (options.publishResult === false) {
        return false;
      }
      state.scene = next;
      state.scenes = state.scenes.map((entry) => (entry.id === next.id ? next : entry));
      return true;
    });
    const deps: LayeredRigImportDeps = {
      pick,
      discard,
      currentScene: () => state.scene,
      currentScenes: () => state.scenes,
      isCurrent: (generation) => generation === state.current,
      publish,
      canDiscard: () => state.canDiscard
    };
    const request = (generation = 1, expectedPackageId = rigPackageId): LayeredRigImportRequest => ({
      generation,
      sceneId: SCENE_ID,
      sourceId: SOURCE_ID,
      expectedPackageId
    });
    return { state, deps, pick, discard, publish, request };
  };

  it("passes the retain ids of the whole collection to the picker", async () => {
    const editing = makeScene("s3", [makeRig(SOURCE_ID, { packageId: idOf("c"), packageHash: hex("c") })]);
    const harness = createHarness();
    harness.state.scene = editing;
    harness.state.scenes = [
      makeScene("s1", [makeRig("r1", { packageId: idOf("a") })]),
      makeScene("s2", [makeRig("r2", { packageId: idOf("b") })])
    ];
    harness.pick.mockResolvedValue(null);

    await runLayeredRigImport(harness.deps, { generation: 1, sceneId: "s3", sourceId: SOURCE_ID, expectedPackageId: idOf("c") });

    expect(harness.pick).toHaveBeenCalledTimes(1);
    const retain = harness.pick.mock.calls[0]?.[0] ?? [];
    expect(new Set(retain)).toEqual(new Set([idOf("a"), idOf("b"), idOf("c")]));
    expect(retain).toHaveLength(3);
  });

  it("applies the picked package and reports it", async () => {
    const harness = createHarness();
    harness.pick.mockResolvedValue(prepared("a"));

    const outcome = await runLayeredRigImport(harness.deps, harness.request());

    expect(outcome.status).toBe("applied");
    if (outcome.status !== "applied") {
      throw new Error("unreachable");
    }
    expect(outcome.packageId).toBe(idOf("a"));
    expect(outcome.packageHash).toBe(hex("a"));
    expect(rigIn(outcome.scene, SOURCE_ID).packageId).toBe(idOf("a"));
    expect(harness.publish).toHaveBeenCalledTimes(1);
    const call = harness.publish.mock.calls[0];
    expect(call).toBeDefined();
    const [generation, published] = call as [number, SceneDocument];
    expect(generation).toBe(1);
    expect(rigIn(published, SOURCE_ID).packageId).toBe(idOf("a"));
    expect(rigIn(published, SOURCE_ID).packageHash).toBe(hex("a"));
  });

  it("treats a dismissed picker as cancelled", async () => {
    for (const dismissal of [null, undefined]) {
      const harness = createHarness();
      harness.pick.mockResolvedValue(dismissal);

      const outcome = await runLayeredRigImport(harness.deps, harness.request());

      expect(outcome).toEqual({ status: "cancelled" });
      expect(harness.publish).not.toHaveBeenCalled();
    }
  });

  it("drops a result that is no longer current", async () => {
    const harness = createHarness();
    const pending = deferred<unknown>();
    harness.pick.mockReturnValue(pending.promise);

    const run = runLayeredRigImport(harness.deps, harness.request(1));
    harness.state.current = 2;
    pending.resolve(prepared("a"));

    await expect(run).resolves.toEqual({ status: "superseded" });
    expect(harness.publish).not.toHaveBeenCalled();
    expect(harness.discard).not.toHaveBeenCalled();
  });

  it("lets the latest of two overlapping imports win", async () => {
    for (const order of ["1-then-2", "2-then-1"] as const) {
      const harness = createHarness();
      const first = deferred<unknown>();
      const second = deferred<unknown>();
      harness.pick.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

      const run1 = runLayeredRigImport(harness.deps, harness.request(1));
      harness.state.current = 2;
      const run2 = runLayeredRigImport(harness.deps, harness.request(2));

      if (order === "1-then-2") {
        first.resolve(prepared("a"));
        await expect(run1).resolves.toEqual({ status: "superseded" });
        second.resolve(prepared("b"));
        await expect(run2).resolves.toMatchObject({ status: "applied", packageId: idOf("b") });
      } else {
        second.resolve(prepared("b"));
        await expect(run2).resolves.toMatchObject({ status: "applied", packageId: idOf("b") });
        first.resolve(prepared("a"));
        await expect(run1).resolves.toEqual({ status: "superseded" });
      }

      expect(harness.publish, order).toHaveBeenCalledTimes(1);
      expect(harness.publish.mock.calls[0]?.[0], order).toBe(2);
      expect(rigIn(harness.state.scene, SOURCE_ID).packageId, order).toBe(idOf("b"));
    }
  });

  it("reports a rejection only while current", async () => {
    const rejection = nativeError("layered_rig_storage_quota", "E_RIG_STAGE_QUOTA");

    const current = createHarness();
    current.pick.mockRejectedValue(rejection);
    const failed = await runLayeredRigImport(current.deps, current.request(1));
    expect(failed.status).toBe("failed");
    if (failed.status !== "failed") {
      throw new Error("unreachable");
    }
    expect(failed.error).toEqual(describeLayeredRigImportError(rejection));
    expect(failed.error.kind).toBe("storage-quota");

    const outdated = createHarness();
    const pending = deferred<unknown>();
    outdated.pick.mockReturnValue(pending.promise);
    const run = runLayeredRigImport(outdated.deps, outdated.request(1));
    outdated.state.current = 2;
    pending.reject(rejection);
    await expect(run).resolves.toEqual({ status: "superseded" });
  });

  it("reports stale and malformed results without publishing", async () => {
    const stale = createHarness();
    const pending = deferred<unknown>();
    stale.pick.mockReturnValue(pending.promise);
    const staleRun = runLayeredRigImport(stale.deps, stale.request(1));
    const changedRig = makeRig(SOURCE_ID, { packageId: idOf("e"), packageHash: hex("e") });
    stale.state.scene = makeScene(SCENE_ID, [changedRig]);
    stale.state.scenes = [stale.state.scene];
    pending.resolve(prepared("a"));
    await expect(staleRun).resolves.toEqual({ status: "stale" });
    expect(stale.publish).not.toHaveBeenCalled();
    expect(stale.discard).not.toHaveBeenCalled();

    const malformed = createHarness();
    malformed.pick.mockResolvedValue({ packageId: "../x" });
    const outcome = await runLayeredRigImport(malformed.deps, malformed.request());
    expect(outcome.status).toBe("failed");
    if (outcome.status !== "failed") {
      throw new Error("unreachable");
    }
    expect(outcome.error.kind).toBe("invalid-result");
    expect(malformed.publish).not.toHaveBeenCalled();
    expect(malformed.discard).not.toHaveBeenCalled();
  });

  it("discards the replaced package only when unreferenced and idle", async () => {
    const referencingScene = makeScene("s-other", [makeRig("r-other", { packageId: idOf("a"), packageHash: hex("a") })]);
    const scenarios: Array<{
      label: string;
      options: Parameters<typeof createHarness>[0];
      newDigit: string;
      expectedDiscards: string[];
    }> = [
      { label: "(a) unreferenced and idle", options: { rigPackageId: idOf("a") }, newDigit: "b", expectedDiscards: [idOf("a")] },
      {
        label: "(b) another scene references it",
        options: { rigPackageId: idOf("a"), extraScenes: [referencingScene] },
        newDigit: "b",
        expectedDiscards: []
      },
      { label: "(c) not idle", options: { rigPackageId: idOf("a"), canDiscard: false }, newDigit: "b", expectedDiscards: [] },
      { label: "(d) same id", options: { rigPackageId: idOf("a") }, newDigit: "a", expectedDiscards: [] },
      { label: "(e) nothing was set before", options: { rigPackageId: "" }, newDigit: "b", expectedDiscards: [] }
    ];
    for (const scenario of scenarios) {
      const harness = createHarness(scenario.options);
      harness.pick.mockResolvedValue(prepared(scenario.newDigit));

      const outcome = await runLayeredRigImport(harness.deps, harness.request());

      expect(outcome.status, scenario.label).toBe("applied");
      expect(harness.discard.mock.calls.map((call) => call[0]), scenario.label).toEqual(scenario.expectedDiscards);
    }
  });

  it("never discards the newly staged package", async () => {
    const newId = idOf("a");
    const calledWithNewId = (harness: ReturnType<typeof createHarness>) => harness.discard.mock.calls.some((call) => call[0] === newId);

    const superseded = createHarness({ rigPackageId: idOf("e") });
    const pendingSuperseded = deferred<unknown>();
    superseded.pick.mockReturnValue(pendingSuperseded.promise);
    const supersededRun = runLayeredRigImport(superseded.deps, superseded.request(1));
    superseded.state.current = 2;
    pendingSuperseded.resolve(prepared("a"));
    await expect(supersededRun).resolves.toEqual({ status: "superseded" });
    expect(calledWithNewId(superseded)).toBe(false);

    const stale = createHarness({ rigPackageId: idOf("e") });
    const pendingStale = deferred<unknown>();
    stale.pick.mockReturnValue(pendingStale.promise);
    const staleRun = runLayeredRigImport(stale.deps, stale.request(1));
    stale.state.scene = makeScene(SCENE_ID, [makeRig(SOURCE_ID, { packageId: idOf("f"), packageHash: hex("f") })]);
    pendingStale.resolve(prepared("a"));
    await expect(staleRun).resolves.toEqual({ status: "stale" });
    expect(calledWithNewId(stale)).toBe(false);

    const malformed = createHarness({ rigPackageId: idOf("e") });
    malformed.pick.mockResolvedValue({ packageId: idOf("a"), packageHash: hex("b") });
    const malformedOutcome = await runLayeredRigImport(malformed.deps, malformed.request());
    expect(malformedOutcome.status).toBe("failed");
    expect(calledWithNewId(malformed)).toBe(false);

    const refused = createHarness({ rigPackageId: idOf("e"), publishResult: false });
    refused.pick.mockResolvedValue(prepared("a"));
    await expect(runLayeredRigImport(refused.deps, refused.request())).resolves.toEqual({ status: "superseded" });
    expect(calledWithNewId(refused)).toBe(false);
  });

  it("survives a failing discard", async () => {
    const unhandled: unknown[] = [];
    const listener = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", listener);
    try {
      const harness = createHarness({ rigPackageId: idOf("a") });
      harness.discard.mockRejectedValue(new Error("discard failed"));
      harness.pick.mockResolvedValue(prepared("b"));

      const outcome = await runLayeredRigImport(harness.deps, harness.request());
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(outcome.status).toBe("applied");
      expect(harness.discard).toHaveBeenCalledTimes(1);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", listener);
    }
  });

  // ---- removal (WF-26, WF-27) ---------------------------------------------------------------

  it("removes the package from the source and discards it when safe", async () => {
    const referencingScene = makeScene("s-other", [makeRig("r-other", { packageId: idOf("a"), packageHash: hex("a") })]);
    const scenarios: Array<{ label: string; options: Parameters<typeof createHarness>[0]; expectedDiscards: string[] }> = [
      { label: "(a) unreferenced and idle", options: { rigPackageId: idOf("a") }, expectedDiscards: [idOf("a")] },
      { label: "(b) another scene references it", options: { rigPackageId: idOf("a"), extraScenes: [referencingScene] }, expectedDiscards: [] },
      { label: "(c) not idle", options: { rigPackageId: idOf("a"), canDiscard: false }, expectedDiscards: [] }
    ];
    for (const scenario of scenarios) {
      const harness = createHarness(scenario.options);

      const result = runLayeredRigPackageRemoval(harness.deps, harness.request(1, idOf("a")));

      expect(result.status, scenario.label).toBe("removed");
      expect(harness.publish, scenario.label).toHaveBeenCalledTimes(1);
      expect(rigIn(harness.state.scene, SOURCE_ID).packageId, scenario.label).toBe("");
      expect(rigIn(harness.state.scene, SOURCE_ID).packageHash, scenario.label).toBe("");
      expect(harness.discard.mock.calls.map((call) => call[0]), scenario.label).toEqual(scenario.expectedDiscards);
    }
  });

  it("does not remove when the source changed or the generation is stale", () => {
    const changed = createHarness({ rigPackageId: idOf("a") });
    const staleResult = runLayeredRigPackageRemoval(changed.deps, changed.request(1, idOf("b")));
    expect(staleResult.status).toBe("stale");
    expect(changed.publish).not.toHaveBeenCalled();
    expect(changed.discard).not.toHaveBeenCalled();
    expect(rigIn(changed.state.scene, SOURCE_ID).packageId).toBe(idOf("a"));

    const refused = createHarness({ rigPackageId: idOf("a"), publishResult: false });
    const supersededResult = runLayeredRigPackageRemoval(refused.deps, refused.request(1, idOf("a")));
    expect(supersededResult.status).toBe("superseded");
    expect(refused.discard).not.toHaveBeenCalled();
  });
});
