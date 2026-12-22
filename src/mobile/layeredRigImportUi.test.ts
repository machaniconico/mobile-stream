import { createAnchorEditor, startRegeneration } from "./layeredRigAnchorEditorModel";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { normalizeNativeLayeredRigComposition, type NativeLayeredRigComposition } from "../domain/layeredRigRuntime";
import { createSource, type LayeredRigSource, type SourceKind } from "../domain/scene";
import { createLayeredRigImportError, describeLayeredRigGenerationError, type LayeredRigImportErrorKind } from "./layeredRigAssetWorkflow";
import {
  LAYERED_RIG_PANEL_MIN_TOUCH_SIZE,
  createLayeredRigImportPanelModel,
  createLayeredRigRuntimeBadge,
  formatLayeredRigPackageLabel,
  getAddableSourceKinds,
  type LayeredRigImportOperation,
  type LayeredRigImportPanelInput,
  type LayeredRigImportPanelModel
} from "./layeredRigImportUi";

// PR 6 acceptance tests (SPEC section 8.10, UI-1 .. UI-24): add menu, five-state panel model, runtime badge, source wiring.
// The design contract (SPEC sections 6.2 and 6.3) follows ui-ux-pro-max (touch size, tokens, accessibility, no emoji)
// and genom (empty / importing / ready / error / unavailable, Japanese copy, recovery path on every error).

const SOURCE_ID = "rig-src";
const CONTENT_HASH = "0123456789abcdef".repeat(4);
const CONTENT_ID = `rig-${CONTENT_HASH}`;
const SOURCE_KINDS: SourceKind[] = ["pngtuber", "live2d", "vrm", "chat", "text", "image", "solid"];

const makeRig = (overrides: Partial<LayeredRigSource> = {}): LayeredRigSource => {
  const source = createSource("layered-rig");
  if (source.kind !== "layered-rig") {
    throw new Error(`createSource("layered-rig") returned kind ${source.kind}`);
  }
  return { ...source, id: SOURCE_ID, ...overrides };
};

const withPackage = (overrides: Partial<LayeredRigSource> = {}) => makeRig({ packageId: CONTENT_ID, packageHash: CONTENT_HASH, ...overrides });

const panelInput = (overrides: Partial<LayeredRigImportPanelInput> = {}): LayeredRigImportPanelInput => ({
  source: makeRig(),
  featureEnabled: true,
  importSupported: true,
  setupLocked: false,
  assetOperationPending: false,
  operation: null,
  streamStatus: "idle",
  runtime: undefined,
  ...overrides
});

const model = (overrides: Partial<LayeredRigImportPanelInput> = {}): LayeredRigImportPanelModel =>
  createLayeredRigImportPanelModel(panelInput(overrides));

const failed = (kind: LayeredRigImportErrorKind, code = "E_RIG_UNKNOWN"): LayeredRigImportOperation => ({
  phase: "failed",
  sourceId: SOURCE_ID,
  error: createLayeredRigImportError(kind, code)
});

const importing: LayeredRigImportOperation = { phase: "importing", sourceId: SOURCE_ID };
const succeeded: LayeredRigImportOperation = { phase: "succeeded", sourceId: SOURCE_ID };

const action = (id: "import" | "replace" | "retry" | "remove", label: string, hint: string, variant: "default" | "primary" | "danger") => ({
  id,
  label,
  accessibilityRole: "button",
  accessibilityLabel: label,
  accessibilityHint: hint,
  accessibilityState: { disabled: false, busy: false },
  disabled: false,
  variant
});

const IMPORT_ACTION = action("import", "パッケージを取り込む", "フォルダ選択画面を開き、Layered Rig パッケージのフォルダを選びます。", "primary");
const REPLACE_ACTION = action("replace", "パッケージを差し替える", "別のパッケージフォルダを選び、現在のパッケージと入れ替えます。", "default");
const REMOVE_ACTION = action("remove", "パッケージを削除", "このソースからパッケージを外します。ソース自体は残ります。", "danger");
const RETRY_HINT = "フォルダ選択画面を開きます。";

const runtimeOf = (overrides: Partial<NativeLayeredRigComposition> = {}): NativeLayeredRigComposition => ({
  status: "ready",
  failureCode: "none",
  memoryTier: "normal",
  sourceCount: 1,
  ignoredSourceCount: 0,
  renderedSourceCount: 1,
  outputEdge: 768,
  poseStale: false,
  ...overrides
});

const readSource = (relative: string): string => readFileSync(new URL(relative, import.meta.url), "utf8");

describe("layered-rig import ui", () => {
  // ---- add menu -----------------------------------------------------------------------------

  it("keeps the add menu unchanged while the flag is off", () => {
    const result = getAddableSourceKinds(SOURCE_KINDS, false);

    expect(result).toEqual(SOURCE_KINDS);
    expect(result).not.toBe(SOURCE_KINDS);
  });

  it("adds layered-rig after vrm when the flag is on", () => {
    expect(getAddableSourceKinds(SOURCE_KINDS, true)).toEqual(["pngtuber", "live2d", "vrm", "layered-rig", "chat", "text", "image", "solid"]);

    const withoutVrm: SourceKind[] = ["pngtuber", "live2d", "chat"];
    expect(getAddableSourceKinds(withoutVrm, true)).toEqual(["pngtuber", "live2d", "chat", "layered-rig"]);

    const alreadyIncluded: SourceKind[] = ["pngtuber", "vrm", "layered-rig", "chat"];
    const result = getAddableSourceKinds(alreadyIncluded, true);
    expect(result.filter((kind) => kind === "layered-rig")).toHaveLength(1);
    expect(result).toHaveLength(alreadyIncluded.length);
  });

  // ---- package label ------------------------------------------------------------------------

  it("shortens a content id and keeps short ids", () => {
    expect(formatLayeredRigPackageLabel(CONTENT_ID)).toBe("rig-01234567…cdef");
    expect(formatLayeredRigPackageLabel("rig-test")).toBe("rig-test");
    expect(formatLayeredRigPackageLabel("abcdefghij".repeat(4))).toBe("abcdefghijab…ghij");
    expect(formatLayeredRigPackageLabel("a".repeat(20))).toBe("a".repeat(20));
    expect(formatLayeredRigPackageLabel("a".repeat(21))).toBe(`${"a".repeat(12)}…${"a".repeat(4)}`);
    expect(formatLayeredRigPackageLabel("")).toBeNull();
  });

  // ---- panel states -------------------------------------------------------------------------

  it("shows the unavailable state without actions", () => {
    for (const overrides of [{ featureEnabled: false }, { importSupported: false }]) {
      const result = model(overrides);

      expect(result.state).toBe("unavailable");
      expect(result.actions).toEqual([]);
      expect(result.breathing.visible).toBe(false);
      expect(result.statusText).toBe("このビルドでは Layered Rig を利用できません。");
      expect(result.statusTone).toBe("neutral");
      expect(result.statusRole).toBe("text");
    }
  });

  it("shows the empty state with a single primary import action", () => {
    const result = model();

    expect(result.state).toBe("empty");
    expect(result.actions).toEqual([IMPORT_ACTION]);
    expect(result.statusText).toBe("パッケージが未設定です。rig.json と 20 枚の PNG が入ったフォルダを取り込んでください。");
    expect(result.statusTone).toBe("neutral");
    expect(result.statusRole).toBe("text");
    expect(result.packageLabel).toBeNull();
    expect(result.packageAccessibilityLabel).toBeNull();
    expect(result.errorCode).toBeNull();
    expect(result.lockedReason).toBeNull();
    expect(result.breathing.visible).toBe(true);
  });

  it("shows the importing state as busy and blocks every action", () => {
    const empty = model({ operation: importing, assetOperationPending: true });
    expect(empty.state).toBe("importing");
    expect(empty.statusText).toBe("パッケージを取り込んでいます…");
    expect(empty.statusTone).toBe("pending");
    expect(empty.statusRole).toBe("text");
    expect(empty.actions.map((entry) => entry.id)).toEqual(["import"]);

    const replacing = model({ source: withPackage(), operation: importing, assetOperationPending: true });
    expect(replacing.state).toBe("importing");
    expect(replacing.actions.map((entry) => entry.id)).toEqual(["replace", "remove"]);

    for (const result of [empty, replacing]) {
      expect(result.actions.every((entry) => entry.disabled)).toBe(true);
      expect(result.actions.every((entry) => entry.accessibilityState.disabled)).toBe(true);
      expect(result.actions.map((entry) => entry.accessibilityState.busy)).toEqual(result.actions.map((_, index) => index === 0));
    }
  });

  it("falls back when an importing operation is no longer pending", () => {
    expect(model({ source: withPackage(), operation: importing, assetOperationPending: false }).state).toBe("ready");
    expect(model({ source: makeRig(), operation: importing, assetOperationPending: false }).state).toBe("empty");
  });

  it("shows the ready state with replace and remove", () => {
    const result = model({ source: withPackage() });

    expect(result.state).toBe("ready");
    expect(result.actions).toEqual([REPLACE_ACTION, REMOVE_ACTION]);
    expect(result.actions[1]?.variant).toBe("danger");
    expect(result.statusText).toBe("準備完了。配信に使用できます。");
    expect(result.statusTone).toBe("success");
    expect(result.statusRole).toBe("text");
    expect(result.packageLabel).toBe("rig-01234567…cdef");
    expect(result.packageAccessibilityLabel).toBe("パッケージ ID rig-01234567、末尾 cdef");
    expect(result.errorCode).toBeNull();

    const short = model({ source: makeRig({ packageId: "rig-test", packageHash: "" }) });
    expect(short.packageLabel).toBe("rig-test");
    expect(short.packageAccessibilityLabel).toBe("パッケージ ID rig-test");

    const long = model({ source: makeRig({ packageId: "abcdefghij".repeat(4), packageHash: "" }) });
    expect(long.packageLabel).toBe("abcdefghijab…ghij");
    expect(long.packageAccessibilityLabel).toBe("パッケージ ID abcdefghijab、末尾 ghij");
  });

  it("confirms a fresh import in the ready state", () => {
    const result = model({ source: withPackage(), operation: succeeded });

    expect(result.state).toBe("ready");
    expect(result.statusText).toBe("パッケージを取り込みました。配信に使用できます。");
    expect(result.statusTone).toBe("success");
  });

  it("shows the error state with code, message and recovery", () => {
    const quota = failed("storage-quota", "E_RIG_STAGE_QUOTA");
    const structure = failed("package-structure", "E_FS_UNEXPECTED_ENTRY");
    const disabled = failed("feature-disabled", "layered_rig_feature_disabled");

    const quotaModel = model({ operation: quota });
    expect(quotaModel.state).toBe("error");
    expect(quotaModel.statusRole).toBe("alert");
    expect(quotaModel.statusTone).toBe("error");
    expect(quotaModel.errorCode).toBe("E_RIG_STAGE_QUOTA");
    expect(quotaModel.statusText).toBe(createLayeredRigImportError("storage-quota", "E_RIG_STAGE_QUOTA").message);
    expect(quotaModel.actions).toEqual([action("retry", "もう一度取り込む", RETRY_HINT, "primary")]);

    const structureModel = model({ operation: structure });
    expect(structureModel.state).toBe("error");
    expect(structureModel.statusRole).toBe("alert");
    expect(structureModel.errorCode).toBe("E_FS_UNEXPECTED_ENTRY");
    expect(structureModel.actions).toEqual([action("retry", "別のフォルダを選ぶ", RETRY_HINT, "primary")]);

    const disabledModel = model({ operation: disabled });
    expect(disabledModel.state).toBe("error");
    expect(disabledModel.statusRole).toBe("alert");
    expect(disabledModel.errorCode).toBe("layered_rig_feature_disabled");
    expect(disabledModel.actions.map((entry) => entry.id)).not.toContain("retry");
    expect(disabledModel.actions).toEqual([]);
  });

  it("keeps the current package usable after a failed replace", () => {
    const result = model({ source: withPackage(), operation: failed("io", "E_RIG_STAGE_IO") });

    expect(result.state).toBe("error");
    expect(result.statusText.endsWith("現在のパッケージは引き続き使用されます。")).toBe(true);
    expect(result.statusText).toContain(createLayeredRigImportError("io", "E_RIG_STAGE_IO").message);
    expect(result.actions.map((entry) => entry.id)).toEqual(["retry", "remove"]);
    expect(result.actions[1]).toEqual(REMOVE_ACTION);

    const withoutPackage = model({ operation: failed("io", "E_RIG_STAGE_IO") });
    expect(withoutPackage.statusText.endsWith("現在のパッケージは引き続き使用されます。")).toBe(false);
  });

  it("ignores operations that belong to another source", () => {
    const foreignError = failed("storage-quota", "E_RIG_STAGE_QUOTA");
    const foreign = (operation: LayeredRigImportOperation): LayeredRigImportOperation => ({ ...operation, sourceId: "another-source" });

    for (const overrides of [{}, { source: withPackage() }, { source: withPackage(), assetOperationPending: true }]) {
      const baseline = model({ ...overrides, operation: null });
      expect(model({ ...overrides, operation: foreign(foreignError) })).toEqual(baseline);
      expect(model({ ...overrides, operation: foreign(importing) })).toEqual(baseline);
      expect(model({ ...overrides, operation: foreign(succeeded) })).toEqual(baseline);
    }
  });

  it("locks every action while setup is locked", () => {
    const states: Array<[string, Partial<LayeredRigImportPanelInput>]> = [
      ["empty", {}],
      ["ready", { source: withPackage() }],
      ["error", { source: withPackage(), operation: failed("io", "E_RIG_STAGE_IO") }]
    ];
    for (const [label, overrides] of states) {
      const locked = model({ ...overrides, setupLocked: true });
      expect(locked.state, label).toBe(label);
      expect(locked.actions.length, label).toBeGreaterThan(0);
      for (const entry of locked.actions) {
        expect(entry.disabled, `${label}/${entry.id}`).toBe(true);
        expect(entry.accessibilityState.disabled, `${label}/${entry.id}`).toBe(true);
      }
      expect(locked.lockedReason, label).toBe("配信の準備中・配信中は変更できません。");
      expect(locked.breathing.disabled, label).toBe(true);

      const open = model(overrides);
      expect(open.lockedReason, label).toBeNull();
      expect(open.breathing.disabled, label).toBe(false);
      expect(open.actions.every((entry) => !entry.disabled), label).toBe(true);
    }

    const pending = model({ source: withPackage(), assetOperationPending: true });
    expect(pending.actions.every((entry) => entry.disabled)).toBe(true);
    expect(pending.lockedReason).toBeNull();
  });

  it("gives every action a role, label, hint and matching state", () => {
    const states: Array<[string, LayeredRigImportPanelModel]> = [
      ["unavailable", model({ featureEnabled: false })],
      ["empty", model()],
      ["importing", model({ operation: importing, assetOperationPending: true })],
      ["ready", model({ source: withPackage() })],
      ["error", model({ source: withPackage(), operation: failed("package-structure", "E_FS_MISSING_TEXTURE") })]
    ];
    let inspected = 0;
    for (const [label, result] of states) {
      expect(result.state, label).toBe(label);
      for (const entry of result.actions) {
        inspected += 1;
        expect(entry.accessibilityRole, `${label}/${entry.id}`).toBe("button");
        expect(entry.label.length, `${label}/${entry.id}`).toBeGreaterThan(0);
        expect(entry.accessibilityLabel, `${label}/${entry.id}`).toBe(entry.label);
        expect(entry.accessibilityHint.length, `${label}/${entry.id}`).toBeGreaterThan(0);
        expect(entry.accessibilityState.disabled, `${label}/${entry.id}`).toBe(entry.disabled);
        expect(typeof entry.accessibilityState.busy, `${label}/${entry.id}`).toBe("boolean");
      }
    }
    // empty 1 + importing 1 + ready 2 + error 2 (retry, remove); the unavailable state has no actions.
    expect(inspected).toBe(6);
  });

  it("describes the breathing control", () => {
    for (const [amplitude, valueText] of [
      [0, "0%"],
      [0.35, "35%"],
      [1, "100%"]
    ] as const) {
      const { breathing } = model({ source: makeRig({ breathingAmplitude: amplitude }) });

      expect(breathing.value).toBe(amplitude);
      expect(breathing.valueText).toBe(valueText);
      expect(breathing.label).toBe("呼吸の大きさ");
      expect(breathing.decreaseLabel).toBe("呼吸の大きさを 5 下げる");
      expect(breathing.increaseLabel).toBe("呼吸の大きさを 5 上げる");
      expect(breathing.visible).toBe(true);
    }
  });

  it("exposes the minimum touch size", () => {
    expect(LAYERED_RIG_PANEL_MIN_TOUCH_SIZE).toBe(44);
  });

  // ---- runtime badge ------------------------------------------------------------------------

  it("hides the runtime badge when not streaming or not required", () => {
    expect(createLayeredRigRuntimeBadge("idle", runtimeOf())).toBeNull();
    expect(createLayeredRigRuntimeBadge("live", undefined)).toBeNull();
    expect(createLayeredRigRuntimeBadge("live", runtimeOf({ status: "not-required" }))).toBeNull();
    expect(createLayeredRigRuntimeBadge("preparing", runtimeOf({ status: "not-required" }))).toBeNull();
    expect(createLayeredRigRuntimeBadge("reconnecting", runtimeOf({ status: "not-required" }))).toBeNull();
  });

  it("maps native runtime states to the badge", () => {
    const rows: Array<[NativeLayeredRigComposition, string, string, string]> = [
      [runtimeOf({ memoryTier: "stopped" }), "live", "error", "配信側: メモリ不足のため表示を停止しています"],
      [runtimeOf({ status: "failed", failureCode: "E_PNG_HEADER" }), "live", "error", "配信側: 表示できません（E_PNG_HEADER）"],
      [runtimeOf({ status: "loading" }), "preparing", "pending", "配信側: 読み込み中"],
      [runtimeOf({ status: "ready", memoryTier: "reduced" }), "live", "warning", "配信側: 表示中（メモリ節約のため低解像度）"],
      [runtimeOf({ status: "ready", memoryTier: "loads-suspended" }), "reconnecting", "warning", "配信側: 表示中（メモリ逼迫のため新規読み込みを停止中）"],
      [runtimeOf({ status: "ready", memoryTier: "normal" }), "live", "success", "配信側: 表示中"]
    ];
    for (const [runtime, streamStatus, tone, text] of rows) {
      const badge = createLayeredRigRuntimeBadge(streamStatus, runtime);

      expect(badge, text).not.toBeNull();
      expect(badge?.tone, text).toBe(tone);
      expect(badge?.text, text).toBe(text);
      expect(badge?.accessibilityLabel, text).toBe(text);
    }

    const ignored = createLayeredRigRuntimeBadge("live", runtimeOf({ ignoredSourceCount: 1 }));
    expect(ignored?.tone).toBe("success");
    expect(ignored?.text).toBe("配信側: 表示中 / 同時に表示できるリグは 1 つです");
    expect(ignored?.accessibilityLabel).toBe(ignored?.text);
  });

  it("never shows an untrusted failure code", () => {
    const runtime = normalizeNativeLayeredRigComposition({
      layeredRigStatus: "failed",
      layeredRigFailureCode: "/var/x",
      layeredRigMemoryTier: "normal"
    });
    expect(runtime).toBeDefined();

    const badge = createLayeredRigRuntimeBadge("live", runtime);

    expect(badge).not.toBeNull();
    expect(badge?.text).not.toContain("/var");
    expect(badge?.text).toContain("E_RIG_UNKNOWN");
    expect(badge?.accessibilityLabel).not.toContain("/var");
  });

  // ---- sources ------------------------------------------------------------------------------

  it("uses no emoji in the panel or its copy", () => {
    for (const file of ["./layeredRigImportUi.ts", "./layeredRigAssetWorkflow.ts", "./LayeredRigImportPanel.tsx"]) {
      expect(readSource(file), file).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });

  it("panel renders accessible controls with the existing tokens", () => {
    const source = readSource("./LayeredRigImportPanel.tsx");

    for (const expected of [
      "accessibilityRole=",
      "accessibilityLabel=",
      "accessibilityHint=",
      "accessibilityState=",
      'accessibilityLiveRegion="polite"',
      "minHeight: 46",
      "minWidth: 44",
      "#343442",
      "#20202a",
      "#f8fafc",
      "#a1a1aa",
      "opacity: 0.48",
      "#bbf7d0",
      "#fecdd3",
      "#22c55e",
      "#062d18",
      "rgba(251, 113, 133, 0.16)",
      "borderRadius: 8",
      "ActivityIndicator"
    ]) {
      expect(source, expected).toContain(expected);
    }
    expect(source).not.toContain("Animated");
  });

  it("screen wires the flag, the panel and the workflow", () => {
    const source = readSource("./MobileStudioScreen.tsx");

    for (const expected of [
      "getAddableSourceKinds(sourceKinds, layeredRigEnabled)",
      "isMobileLayeredRigEnabled()",
      'selectedSource.kind === "layered-rig"',
      "<LayeredRigImportPanel",
      "createLayeredRigImportPanelModel(",
      "runLayeredRigImport(",
      "runLayeredRigPackageRemoval("
    ]) {
      expect(source, expected).toContain(expected);
    }
  });

  it("screen keeps the existing source list and error hygiene", () => {
    const source = readSource("./MobileStudioScreen.tsx");

    expect(source).toContain('const sourceKinds: SourceKind[] = ["pngtuber", "live2d", "vrm", "chat", "text", "image", "solid"];');
    expect(source).not.toContain("error instanceof Error ? error.message");
  });

  it("web studio exposes layered-rig PSD import independently of mobile feature gating", () => {
    const source = readSource("../screens/StudioScreen.tsx");

    expect(source).not.toContain("getAddableSourceKinds");
    expect(source).toContain('const sourceKinds: SourceKind[] = ["pngtuber", "live2d", "vrm", "layered-rig", "chat", "text", "image", "solid"];');
    expect(source).toContain("webLayeredRigPsdImporter");
  });

  // ---- zip import ---------------------------------------------------------------------------

  const zipModel = (overrides: Partial<LayeredRigImportPanelInput> = {}) => model({ zipImportSupported: true, ...overrides });
  const ids = (result: LayeredRigImportPanelModel) => result.actions.map((entry) => entry.id);
  const busyIds = (result: LayeredRigImportPanelModel) =>
    result.actions.filter((entry) => entry.accessibilityState.busy).map((entry) => entry.id);
  const zipFailed = (kind: LayeredRigImportErrorKind): LayeredRigImportOperation => ({ ...failed(kind), method: "zip" });
  const folderFailed = (kind: LayeredRigImportErrorKind): LayeredRigImportOperation => ({ ...failed(kind), method: "folder" });

  const ZIP_IMPORT_ACTION = {
    ...action("import", "ZIP から取り込む", "ZIP ファイル選択画面を開き、Web Studio などで作成した Layered Rig v1 ZIP を選びます。", "primary"),
    id: "import-zip"
  };
  const ZIP_REPLACE_ACTION = {
    ...action("replace", "ZIP で差し替える", "別の Layered Rig v1 ZIP を選び、現在のパッケージと入れ替えます。", "default"),
    id: "replace-zip"
  };
  const FOLDER_IMPORT_ACTION = action("import", "フォルダから取り込む", IMPORT_ACTION.accessibilityHint, "default");
  const FOLDER_REPLACE_ACTION = action("replace", "フォルダで差し替える", REPLACE_ACTION.accessibilityHint, "default");

  it("treats an omitted zip flag the same as false", () => {
    for (const overrides of [
      {},
      { source: withPackage() },
      { operation: importing, assetOperationPending: true },
      { source: withPackage(), operation: zipFailed("package-structure") }
    ]) {
      expect(model({ ...overrides, zipImportSupported: false })).toEqual(model(overrides));
    }
  });

  it("is unavailable only when the flag is off or neither picker exists", () => {
    expect(zipModel({ featureEnabled: false }).state).toBe("unavailable");
    expect(model({ importSupported: false, zipImportSupported: false }).state).toBe("unavailable");
    expect(zipModel({ featureEnabled: false }).actions).toEqual([]);
    expect(zipModel({ importSupported: false }).state).toBe("empty");
  });

  it("offers zip first and folder second in the empty and ready states", () => {
    const empty = zipModel();
    expect(empty.state).toBe("empty");
    expect(empty.statusText).toBe("パッケージが未設定です。v1 ZIP または rig.json と 20 枚の PNG が入ったフォルダを取り込んでください。");
    expect(empty.actions).toEqual([ZIP_IMPORT_ACTION, FOLDER_IMPORT_ACTION]);

    const ready = zipModel({ source: withPackage() });
    expect(ready.state).toBe("ready");
    expect(ready.actions).toEqual([ZIP_REPLACE_ACTION, FOLDER_REPLACE_ACTION, REMOVE_ACTION]);

    expect(ids(zipModel({ importSupported: false }))).toEqual(["import-zip"]);
    expect(ids(zipModel({ source: withPackage(), importSupported: false }))).toEqual(["replace-zip", "remove"]);
  });

  it("marks only the running method busy and disables everything while importing", () => {
    const rows: Array<[Partial<LayeredRigImportPanelInput>, "folder" | "zip" | undefined, string[], string]> = [
      [{}, "zip", ["import-zip", "import"], "import-zip"],
      [{ source: withPackage() }, "zip", ["replace-zip", "replace", "remove"], "replace-zip"],
      [{}, "folder", ["import-zip", "import"], "import"],
      [{ source: withPackage() }, "folder", ["replace-zip", "replace", "remove"], "replace"],
      [{}, undefined, ["import-zip", "import"], "import"],
      [{ importSupported: false }, "zip", ["import-zip"], "import-zip"]
    ];
    for (const [overrides, method, expectedIds, busy] of rows) {
      const result = zipModel({ ...overrides, operation: { ...importing, method } as LayeredRigImportOperation, assetOperationPending: true });

      expect(result.state).toBe("importing");
      expect(ids(result)).toEqual(expectedIds);
      expect(busyIds(result)).toEqual([busy]);
      expect(result.actions.every((entry) => entry.disabled && entry.accessibilityState.disabled)).toBe(true);
    }
  });

  it("retries a failed zip import with zip and keeps the folder route secondary", () => {
    const empty = zipModel({ operation: zipFailed("package-structure") });
    expect(empty.state).toBe("error");
    expect(empty.statusRole).toBe("alert");
    expect(empty.actions.map((entry) => [entry.id, entry.label, entry.variant])).toEqual([
      ["retry-zip", "別の ZIP を選ぶ", "primary"],
      ["import", "フォルダから取り込む", "default"]
    ]);
    expect(empty.actions[0]?.accessibilityHint).toBe("ZIP ファイル選択画面を開きます。");

    const replacing = zipModel({ source: withPackage(), operation: zipFailed("io") });
    expect(ids(replacing)).toEqual(["retry-zip", "replace", "remove"]);
    expect(replacing.actions[0]?.label).toBe("ZIP をもう一度取り込む");
    expect(replacing.statusText.endsWith("現在のパッケージは引き続き使用されます。")).toBe(true);
  });

  it("retries a failed folder import with the folder and keeps the zip route secondary", () => {
    const empty = zipModel({ operation: folderFailed("package-structure") });
    expect(empty.statusText).toBe(createLayeredRigImportError("package-structure").message);
    expect(empty.actions.map((entry) => [entry.id, entry.label, entry.variant])).toEqual([
      ["retry", "別のフォルダを選ぶ", "primary"],
      ["import-zip", "ZIP から取り込む", "default"]
    ]);

    expect(ids(zipModel({ source: withPackage(), operation: folderFailed("io") }))).toEqual(["retry", "replace-zip", "remove"]);
    expect(ids(zipModel({ importSupported: false, operation: failed("io") }))).toEqual(["retry-zip"]);
  });

  it("offers no retry route when recovery is impossible", () => {
    for (const operation of [zipFailed("feature-disabled"), folderFailed("feature-disabled")]) {
      expect(ids(zipModel({ operation }))).toEqual([]);
      expect(ids(zipModel({ source: withPackage(), operation }))).toEqual(["remove"]);
    }
  });

  it("never tells a zip user to pick a folder", () => {
    const kinds: LayeredRigImportErrorKind[] = [
      "picker-unavailable",
      "source-untrusted",
      "package-structure",
      "source-changed",
      "source-inside-storage"
    ];
    for (const kind of kinds) {
      const result = zipModel({ operation: zipFailed(kind) });
      expect(result.statusText, kind).toContain("ZIP");
      expect(result.statusText, kind).not.toContain("フォルダ");
    }
  });

  it("keeps the accessibility contract and setup lock for every zip state", () => {
    const states: Array<Partial<LayeredRigImportPanelInput>> = [
      {},
      { source: withPackage() },
      { operation: importing, assetOperationPending: true },
      { source: withPackage(), operation: zipFailed("io") },
      { source: withPackage(), operation: folderFailed("io") }
    ];
    for (const overrides of states) {
      for (const entry of zipModel(overrides).actions) {
        expect(entry.accessibilityRole).toBe("button");
        expect(entry.accessibilityLabel).toBe(entry.label);
        expect(entry.accessibilityHint.length).toBeGreaterThan(0);
        expect(entry.accessibilityState.disabled).toBe(entry.disabled);
      }
      expect(zipModel({ ...overrides, setupLocked: true }).actions.every((entry) => entry.disabled)).toBe(true);
    }
  });

  it("uses no dashes in the copy, keeps 44dp targets and wraps the action row", () => {
    for (const file of ["./layeredRigImportUi.ts", "./LayeredRigImportPanel.tsx"]) {
      expect(readSource(file), file).not.toMatch(/[\u2013\u2014]/);
    }
    const panel = readSource("./LayeredRigImportPanel.tsx");
    for (const match of panel.matchAll(/min(?:Height|Width): (\d+)/g)) {
      expect(Number(match[1])).toBeGreaterThanOrEqual(LAYERED_RIG_PANEL_MIN_TOUCH_SIZE);
    }
    for (const expected of ['flexWrap: "wrap"', 'maxWidth: "100%"', "flexShrink: 1"]) {
      expect(panel, expected).toContain(expected);
    }
  });

  it("wires the zip picker through the panel and the screen", () => {
    const panel = readSource("./LayeredRigImportPanel.tsx");
    expect(panel).toContain("onImportZip?.()");

    const screen = readSource("./MobileStudioScreen.tsx");
    for (const expected of [
      "isLayeredRigZipImportSupported()",
      "zipImportSupported: layeredRigZipImportSupported",
      'method === "zip" ? pickLayeredRigZipPackage : pickLayeredRigPackage',
      'onImport={() => void importSelectedLayeredRigPackage("folder")}',
      'onImportZip={() => void importSelectedLayeredRigPackage("zip")}'
    ]) {
      expect(screen, expected).toContain(expected);
    }
  });

  // ---- zip-only builds ----------------------------------------------------------------------

  const zipOnlyModel = (overrides: Partial<LayeredRigImportPanelInput> = {}) => zipModel({ importSupported: false, ...overrides });

  it("asks only for a zip in the empty state of a zip-only build", () => {
    const result = zipOnlyModel({ source: makeRig({ packageId: "" }) });

    expect(result.state).toBe("empty");
    expect(result.statusText).toBe("パッケージが未設定です。Layered Rig v1 ZIP ファイルを取り込んでください。");
    expect(result.statusText).toContain("ZIP");
    expect(result.statusText).not.toContain("フォルダ");
    expect(ids(result)).toEqual(["import-zip"]);
  });

  it("marks the sole zip action busy when a zip-only import omits the method", () => {
    const result = zipOnlyModel({ operation: importing, assetOperationPending: true });

    expect(result.state).toBe("importing");
    expect(ids(result)).toEqual(["import-zip"]);
    expect(result.actions[0]?.accessibilityState.busy).toBe(true);
  });

  it("keeps the error copy and retry action on zip for a zip-only build", () => {
    for (const operation of [folderFailed("package-structure"), failed("package-structure")]) {
      const result = zipOnlyModel({ operation });

      expect(result.statusText).toContain("ZIP");
      expect(result.statusText).not.toContain("フォルダ");
      expect(ids(result)).toEqual(["retry-zip"]);
    }
  });

  it("never routes a zip action to the folder picker", async () => {
    vi.doMock("react-native", () => ({
      ActivityIndicator: "ActivityIndicator",
      Pressable: "Pressable",
      StyleSheet: { create: <T>(styles: T) => styles },
      Text: "Text",
      View: "View"
    }));
    try {
      const { LayeredRigImportPanel } = await import("./LayeredRigImportPanel");
      type Node = { props?: { action?: { id: string }; onPress?: () => void; children?: unknown } } | null | undefined;
      const collectHandlers = (node: unknown, found: Map<string, () => void>): Map<string, () => void> => {
        if (Array.isArray(node)) {
          node.forEach((child) => collectHandlers(child, found));
          return found;
        }
        const props = (node as Node)?.props;
        if (props?.action && props.onPress) {
          found.set(props.action.id, props.onPress);
        }
        if (props?.children) {
          collectHandlers(props.children, found);
        }
        return found;
      };

      const zipModels = [
        zipModel(),
        zipModel({ source: withPackage() }),
        zipModel({ operation: zipFailed("io") })
      ];
      for (const onImportZip of [vi.fn(), undefined]) {
        const onImport = vi.fn();
        const pressed: string[] = [];
        for (const panelModel of zipModels) {
          const tree = LayeredRigImportPanel({
            model: panelModel,
            onImport,
            onImportZip,
            onRemove: vi.fn(),
            onBreathingChange: vi.fn()
          });
          for (const [id, press] of collectHandlers(tree, new Map())) {
            if (id.endsWith("-zip")) {
              press();
              pressed.push(id);
            }
          }
        }

        expect(pressed).toEqual(["import-zip", "replace-zip", "retry-zip"]);
        expect(onImport).not.toHaveBeenCalled();
        if (onImportZip) {
          expect(onImportZip).toHaveBeenCalledTimes(3);
        }
      }
    } finally {
      vi.doUnmock("react-native");
    }
  });
});

describe("single-illustration import panel", () => {
  it("routes illustration creation, replacement and retry only to the illustration picker", async () => {
    vi.doMock("react-native", () => ({
      ActivityIndicator: "ActivityIndicator",
      Pressable: "Pressable",
      StyleSheet: { create: <T>(styles: T) => styles },
      Text: "Text",
      View: "View"
    }));
    try {
      const { LayeredRigImportPanel } = await import("./LayeredRigImportPanel");
      const { Children, isValidElement } = await import("react");
      const options = { zipImportSupported: true, generationSupported: true };
      const pickerModels = [
        [model(options), "import-illustration"],
        [model({ ...options, source: withPackage() }), "replace-illustration"],
        [
          model({
            ...options,
            operation: {
              phase: "failed",
              sourceId: SOURCE_ID,
              method: "illustration",
              error: createLayeredRigImportError("io")
            }
          }),
          "retry-illustration"
        ]
      ] as const;

      type ButtonProps = { action?: { id: string }; onPress?: () => void; children?: Parameters<typeof Children.toArray>[0] };
      const findPressHandler = (node: unknown, id: string): (() => void) | undefined => {
        if (!isValidElement<ButtonProps>(node)) return undefined;
        if (node.props.action?.id === id) return node.props.onPress;
        for (const child of Children.toArray(node.props.children)) {
          const handler = findPressHandler(child, id);
          if (handler) return handler;
        }
        return undefined;
      };

      for (const onImportIllustration of [vi.fn(), undefined]) {
        const onImport = vi.fn();
        const onImportZip = vi.fn();
        for (const [panelModel, id] of pickerModels) {
          const press = findPressHandler(
            LayeredRigImportPanel({ model: panelModel, onImport, onImportZip, onImportIllustration, onRemove: vi.fn(), onBreathingChange: vi.fn() }),
            id
          );
          expect(press).toBeTypeOf("function");
          press?.();
        }
        expect(onImport).not.toHaveBeenCalled();
        expect(onImportZip).not.toHaveBeenCalled();
        if (onImportIllustration) expect(onImportIllustration).toHaveBeenCalledTimes(3);
      }
    } finally {
      vi.doUnmock("react-native");
    }
  });

  it("offers creation and replacement with an accessible format hint when generation is supported", () => {
    const illustrationOnly = { importSupported: false, generationSupported: true };
    expect(model({ ...illustrationOnly, featureEnabled: false }).actions).toEqual([]);
    expect(model({ ...illustrationOnly, generationSupported: false }).state).toBe("unavailable");
    const empty = model(illustrationOnly);
    expect(empty.state).toBe("empty");
    expect(empty.actions).toEqual([{
      id: "import-illustration",
      label: "イラストから作成",
      accessibilityRole: "button",
      accessibilityLabel: "イラストから作成",
      accessibilityHint: "画像選択画面を開き、PNG または JPEG のイラストを選びます。",
      accessibilityState: { disabled: false, busy: false },
      disabled: false,
      variant: "primary"
    }]);
    const ready = model({ source: withPackage(), zipImportSupported: true, generationSupported: true });
    expect(ready.actions.map(({ id }) => id)).toEqual(["replace-illustration", "replace-zip", "replace", "remove"]);
    expect(ready.actions[0]?.label).toBe("イラストで差し替える");
  });

  it.each([
    ["picking", "イラストを選択しています…"],
    ["generating", "イラストからパッケージを作成しています…"],
    ["staging", "作成したパッケージを保存しています…"]
  ] as const)("shows %s live status and marks only illustration replacement busy", (phase, statusText) => {
    const options = { source: withPackage(), zipImportSupported: true, generationSupported: true };
    const operation = { phase, sourceId: SOURCE_ID, method: "illustration" } as const;
    const pending = model({ ...options, operation, assetOperationPending: true });
    expect(pending).toMatchObject({ state: "importing", statusText, statusTone: "pending" });
    expect(pending.actions.every(({ disabled, accessibilityState }) => disabled && accessibilityState.disabled)).toBe(true);
    expect(pending.actions.filter(({ accessibilityState }) => accessibilityState.busy).map(({ id }) => id)).toEqual(["replace-illustration"]);
    expect(model({ ...options, operation, setupLocked: true }).actions.every(({ disabled }) => disabled)).toBe(true);
    expect(model({ ...options, operation }).state).toBe("ready");
  });

  it.each([
    ["E_RIG_GENERATION_REVIEW", "イラストの一部を確認できませんでした。"],
    ["E_RIG_GENERATION_BLOCKED", "このイラストから Layered Rig を作成できません。"]
  ])("offers another illustration while retaining the current package after %s", (code, message) => {
    const operation: LayeredRigImportOperation = {
      phase: "failed",
      sourceId: SOURCE_ID,
      method: "illustration",
      error: describeLayeredRigGenerationError(new Error(code))
    };
    const result = model({ source: withPackage(), generationSupported: true, operation });
    expect(result).toMatchObject({ statusRole: "alert", statusTone: "error", errorCode: code });
    expect(result.statusText).toContain(message);
    expect(result.statusText).toContain("現在のパッケージは引き続き使用されます。");
    expect(result.packageLabel).toBe(formatLayeredRigPackageLabel(CONTENT_ID));
    expect(result.actions[0]).toMatchObject({ id: "retry-illustration", label: "別のイラストを選ぶ" });
  });

  it("wires the generation capability and picker through the studio asset workflow", () => {
    const screen = readSource("./MobileStudioScreen.tsx");
    for (const expected of [
      "isLayeredRigGenerationSupported()",
      "generationSupported: layeredRigGenerationSupported",
      "runSingleImageLayeredRigAssetWorkflow(",
      "pick: pickLayeredRigIllustration",
      "stage: stageGeneratedLayeredRigZip",
      'onImportIllustration={() => void importSelectedLayeredRigPackage("illustration")}'
    ]) {
      expect(screen, expected).toContain(expected);
    }
    const importHandler = screen.slice(
      screen.indexOf("const importSelectedLayeredRigPackage"),
      screen.indexOf("const removeSelectedLayeredRigPackage")
    );
    const synchronousGuard = importHandler.indexOf('if (setupLockedRef.current || assetOperationActiveRef.current || selectedSource.kind !== "layered-rig")');
    const beginOperation = importHandler.indexOf("beginAssetOperation(");
    expect(synchronousGuard).toBeGreaterThanOrEqual(0);
    expect(beginOperation).toBeGreaterThan(synchronousGuard);
    expect(importHandler.indexOf("runSingleImageLayeredRigAssetWorkflow(")).toBeGreaterThan(beginOperation);
    const lockInitializer = screen.slice(screen.indexOf("const beginAssetOperation"), screen.indexOf("const isAssetOperationCurrent"));
    expect(lockInitializer).toContain("assetOperationActiveRef.current = true;");
  });
});


describe("illustration anchor panel", () => {
  const request = { sceneId: "main", sourceId: SOURCE_ID, generation: 4, expectedPackageId: "" };
  const error = describeLayeredRigGenerationError(new Error("E_RIG_GENERATION_BLOCKED"));
  const size = { width: 100, height: 150 };
  const data = { sourceSize: size, preview: { ...size, uri: "png" }, picked: { ...size, rgbaBase64: "private" },
    issues: [], automaticAnchors: {}, reasonCodes: ["E_PART_EVIDENCE" as const] };
  const editor = createAnchorEditor(request, { status: "failed", editor: data, error })!;
  const input = { sceneId: "main", generationSupported: true, editor,
    operation: { ...request, phase: "failed", method: "illustration", error } } as const;
  it("opens on part failure and gives regeneration priority over picking", () => {
    const panel = model(input);
    expect(panel.editor?.toggleState).toEqual({ expanded: true, disabled: false, busy: false });
    expect(panel.editor?.pins[0].selected).toBe(true);
    expect(panel.editor?.canRegenerate).toBe(true);
    expect(panel.actions[0]).toMatchObject({ label: "別のイラストを選ぶ", variant: "default" });
    expect(panel.statusRole).toBe("alert");
    expect(JSON.stringify(panel)).not.toContain("private");
    const panelSource = readSource("./LayeredRigImportPanel.tsx");
    expect(panelSource).toContain("コード：{model.errorCode}");
    expect(panelSource).toContain("コード：${model.errorCode}");
    const mobile = readSource("./LayeredRigAnchorEditorMobile.tsx");
    expect(mobile).toContain('accessibilityRole="alert"');
    expect(mobile).toContain('primary label="この位置で再生成"');
    expect(mobile).toContain("onPress={onRegenerate}");
    expect(mobile).toContain("hitSlop={8}");
    expect(readSource("./MobileStudioScreen.tsx")).toContain('onRegenerate: () => void importSelectedLayeredRigPackage("illustration", true)');
  });
  it("routes regeneration and replacement to separate handlers", async () => {
    vi.doMock("react-native", () => ({
      ActivityIndicator: "ActivityIndicator", Pressable: "Pressable", Text: "Text", View: "View",
      StyleSheet: { create: <T>(styles: T) => styles }
    }));
    try {
      const { LayeredRigImportPanel } = await import("./LayeredRigImportPanel");
      const { Children, isValidElement } = await import("react");
      const onRegenerate = vi.fn(), onImportIllustration = vi.fn(), onImport = vi.fn();
      const tree = LayeredRigImportPanel({ model: model(input), onImportIllustration, onImport,
        onRemove: vi.fn(), onBreathingChange: vi.fn(),
        editorHandlers: { onRegenerate, onEdit: vi.fn(), onCancel: vi.fn() } });
      type Props = { children?: Parameters<typeof Children.toArray>[0]; action?: { id: string };
        onPress?: () => void; onRegenerate?: () => void };
      function invoke(node: unknown, regenerate: boolean) {
        if (!isValidElement<Props>(node)) return;
        if (regenerate) node.props.onRegenerate?.();
        else if (node.props.action?.id === "retry-illustration") node.props.onPress?.();
        Children.forEach(node.props.children, child => invoke(child, regenerate));
      }
      invoke(tree, true);
      expect(onRegenerate).toHaveBeenCalledOnce();
      expect(onImportIllustration).not.toHaveBeenCalled();
      invoke(tree, false);
      expect(onImportIllustration).toHaveBeenCalledOnce();
      expect(onRegenerate).toHaveBeenCalledOnce();
      expect(onImport).not.toHaveBeenCalled();
    } finally {
      vi.doUnmock("react-native");
      vi.resetModules();
    }
  });
  it("requires a supported, editable image for this scene and matching operation", () => {
    for (const change of [{ featureEnabled: false }, { generationSupported: false }, { setupLocked: true },
      { source: makeRig({ locked: true }) }, { source: withPackage() }, { sceneId: "other" },
      { operation: { ...input.operation, method: "zip" as const } }, { operation: { ...input.operation, generation: 3 } }]) {
      expect(model({ ...input, ...change }).editor).toBeNull();
    }
    expect(model({ ...input, sceneId: "other" }).state).toBe("empty");
    for (const change of [{ preview: null }, { sourceSize: { ...size, width: 31 } }]) {
      expect(createAnchorEditor(request, { status: "failed", error, editor: { ...data, ...change } })).toBeNull();
    }
  });
  it("blocks duplicate regeneration and shows the saving and busy phases", () => {
    const pending = startRegeneration(editor, 5);
    for (const phase of ["generating","staging"] as const) {
      const panel = model({ ...input, editor: pending, assetOperationPending: true,
        operation: { ...request, phase, method: "illustration", generation: 5 } });
      expect(panel.editor?.toggleState).toEqual({ expanded: true, disabled: true, busy: true });
      expect(panel.editor?.canRegenerate).toBe(false);
      expect(panel.statusText).toContain(phase === "generating" ? "再生成中" : "保存");
      expect(panel.actions.every(action => action.disabled)).toBe(true);
    }
  });
});
