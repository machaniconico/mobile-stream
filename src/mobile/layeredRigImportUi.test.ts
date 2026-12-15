import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { normalizeNativeLayeredRigComposition, type NativeLayeredRigComposition } from "../domain/layeredRigRuntime";
import { createSource, type LayeredRigSource, type SourceKind } from "../domain/scene";
import { createLayeredRigImportError, type LayeredRigImportErrorKind } from "./layeredRigAssetWorkflow";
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
});
