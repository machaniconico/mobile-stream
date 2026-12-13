import type { NativeLayeredRigComposition } from "../domain/layeredRigRuntime";
import type { LayeredRigSource, SourceKind } from "../domain/scene";
import type { LayeredRigImportError } from "./layeredRigAssetWorkflow";

// View model for the layered-rig import panel (PR 6 SPEC §6). Five explicit states
// (unavailable / empty / importing / ready / error), every action carries its accessibility
// contract, and every message pairs the cause with the next step. The panel component only renders.

export const getAddableSourceKinds = (baseKinds: readonly SourceKind[], layeredRigEnabled: boolean): SourceKind[] => {
  const kinds = [...baseKinds];
  if (!layeredRigEnabled || kinds.includes("layered-rig")) {
    return kinds;
  }
  const vrmIndex = kinds.indexOf("vrm");
  if (vrmIndex < 0) {
    kinds.push("layered-rig");
  } else {
    kinds.splice(vrmIndex + 1, 0, "layered-rig");
  }
  return kinds;
};

export type LayeredRigImportPanelState = "unavailable" | "empty" | "importing" | "ready" | "error";

export type LayeredRigImportOperation =
  | { phase: "importing"; sourceId: string }
  | { phase: "succeeded"; sourceId: string }
  | { phase: "failed"; sourceId: string; error: LayeredRigImportError };

export interface LayeredRigImportPanelInput {
  source: LayeredRigSource;
  featureEnabled: boolean;
  importSupported: boolean;
  setupLocked: boolean;
  assetOperationPending: boolean;
  operation: LayeredRigImportOperation | null;
  streamStatus: string;
  runtime: NativeLayeredRigComposition | undefined;
}

export type LayeredRigImportPanelActionId = "import" | "replace" | "retry" | "remove";

export interface LayeredRigImportPanelAction {
  id: LayeredRigImportPanelActionId;
  label: string;
  accessibilityRole: "button";
  accessibilityLabel: string;
  accessibilityHint: string;
  accessibilityState: { disabled: boolean; busy: boolean };
  disabled: boolean;
  variant: "default" | "primary" | "danger";
}

export interface LayeredRigRuntimeBadge {
  tone: "pending" | "success" | "warning" | "error";
  text: string;
  accessibilityLabel: string;
}

export interface LayeredRigImportPanelModel {
  state: LayeredRigImportPanelState;
  statusText: string;
  statusTone: "neutral" | "pending" | "success" | "error";
  statusRole: "text" | "alert";
  packageLabel: string | null;
  packageAccessibilityLabel: string | null;
  errorCode: string | null;
  lockedReason: string | null;
  actions: LayeredRigImportPanelAction[];
  breathing: {
    visible: boolean;
    value: number;
    disabled: boolean;
    label: string;
    decreaseLabel: string;
    increaseLabel: string;
    valueText: string;
  };
  removeConfirmation: { title: string; message: string; confirmLabel: string; cancelLabel: string };
  runtime: LayeredRigRuntimeBadge | null;
}

export const LAYERED_RIG_PANEL_MIN_TOUCH_SIZE = 44;
export const LAYERED_RIG_BREATHING_STEP = 0.05;

const CONTENT_PACKAGE_ID_PATTERN = /^rig-[0-9a-f]{64}$/;
const SHORT_LABEL_MAX_LENGTH = 20;
const ELLIPSIS = "…";

const COPY = {
  unavailable: "このビルドでは Layered Rig を利用できません。",
  importing: "パッケージを取り込んでいます…",
  keepsCurrent: "現在のパッケージは引き続き使用されます。",
  imported: "パッケージを取り込みました。配信に使用できます。",
  ready: "準備完了。配信に使用できます。",
  empty: "パッケージが未設定です。rig.json と 20 枚の PNG が入ったフォルダを取り込んでください。",
  locked: "配信の準備中・配信中は変更できません。"
} as const;

const ACTION_COPY: Record<Exclude<LayeredRigImportPanelActionId, "retry">, { label: string; hint: string; variant: LayeredRigImportPanelAction["variant"] }> = {
  import: {
    label: "パッケージを取り込む",
    hint: "フォルダ選択画面を開き、Layered Rig パッケージのフォルダを選びます。",
    variant: "primary"
  },
  replace: {
    label: "パッケージを差し替える",
    hint: "別のパッケージフォルダを選び、現在のパッケージと入れ替えます。",
    variant: "default"
  },
  remove: {
    label: "パッケージを削除",
    hint: "このソースからパッケージを外します。ソース自体は残ります。",
    variant: "danger"
  }
};

const RETRY_COPY = {
  pickAnother: "別のフォルダを選ぶ",
  retry: "もう一度取り込む",
  hint: "フォルダ選択画面を開きます。"
} as const;

const BREATHING_COPY = {
  label: "呼吸の大きさ",
  decreaseLabel: "呼吸の大きさを 5 下げる",
  increaseLabel: "呼吸の大きさを 5 上げる"
} as const;

const REMOVE_CONFIRMATION = {
  title: "パッケージを削除",
  message: "このソースからパッケージを外します。ソースは残り、あとで取り込み直せます。",
  confirmLabel: "削除",
  cancelLabel: "キャンセル"
} as const;

const createAction = (
  id: LayeredRigImportPanelActionId,
  label: string,
  hint: string,
  variant: LayeredRigImportPanelAction["variant"],
  disabled: boolean,
  busy = false
): LayeredRigImportPanelAction => ({
  id,
  label,
  accessibilityRole: "button",
  accessibilityLabel: label,
  accessibilityHint: hint,
  accessibilityState: { disabled, busy },
  disabled,
  variant
});

const fixedAction = (id: Exclude<LayeredRigImportPanelActionId, "retry">, disabled: boolean, busy = false): LayeredRigImportPanelAction => {
  const copy = ACTION_COPY[id];
  return createAction(id, copy.label, copy.hint, copy.variant, disabled, busy);
};

const splitPackageId = (packageId: string): { head: string; tail: string } | null => {
  if (CONTENT_PACKAGE_ID_PATTERN.test(packageId)) {
    return { head: packageId.slice(0, 12), tail: packageId.slice(-4) };
  }
  if (packageId.length <= SHORT_LABEL_MAX_LENGTH) {
    return null;
  }
  return { head: packageId.slice(0, 12), tail: packageId.slice(-4) };
};

export const formatLayeredRigPackageLabel = (packageId: string): string | null => {
  if (packageId === "") {
    return null;
  }
  const parts = splitPackageId(packageId);
  return parts ? `${parts.head}${ELLIPSIS}${parts.tail}` : packageId;
};

const formatPackageAccessibilityLabel = (packageId: string): string | null => {
  if (packageId === "") {
    return null;
  }
  const parts = splitPackageId(packageId);
  return parts ? `パッケージ ID ${parts.head}、末尾 ${parts.tail}` : `パッケージ ID ${packageId}`;
};

const STREAMING_STATUSES: ReadonlySet<string> = new Set(["preparing", "live", "reconnecting"]);
const FAILURE_CODE_PATTERN = /^E_[A-Z0-9_]{1,60}$/;

export const createLayeredRigRuntimeBadge = (
  streamStatus: string,
  runtime: NativeLayeredRigComposition | undefined
): LayeredRigRuntimeBadge | null => {
  if (!STREAMING_STATUSES.has(streamStatus) || runtime === undefined || runtime.status === "not-required") {
    return null;
  }
  let tone: LayeredRigRuntimeBadge["tone"];
  let text: string;
  if (runtime.memoryTier === "stopped") {
    tone = "error";
    text = "配信側: メモリ不足のため表示を停止しています";
  } else if (runtime.status === "failed") {
    const failureCode = FAILURE_CODE_PATTERN.test(runtime.failureCode) ? runtime.failureCode : "E_RIG_UNKNOWN";
    tone = "error";
    text = `配信側: 表示できません（${failureCode}）`;
  } else if (runtime.status === "loading") {
    tone = "pending";
    text = "配信側: 読み込み中";
  } else if (runtime.memoryTier === "reduced") {
    tone = "warning";
    text = "配信側: 表示中（メモリ節約のため低解像度）";
  } else if (runtime.memoryTier === "loads-suspended") {
    tone = "warning";
    text = "配信側: 表示中（メモリ逼迫のため新規読み込みを停止中）";
  } else {
    tone = "success";
    text = "配信側: 表示中";
  }
  if (runtime.ignoredSourceCount > 0) {
    text = `${text} / 同時に表示できるリグは 1 つです`;
  }
  return { tone, text, accessibilityLabel: text };
};

const formatPercent = (value: number): string => `${Math.round(value * 100)}%`;

export const nextLayeredRigBreathingAmplitude = (value: number, direction: -1 | 1): number => {
  const base = Number.isFinite(value) ? value : 0;
  const next = Math.max(0, Math.min(1, base + direction * LAYERED_RIG_BREATHING_STEP));
  return Math.round(next * 100) / 100;
};

export const createLayeredRigImportPanelModel = (input: LayeredRigImportPanelInput): LayeredRigImportPanelModel => {
  const { source } = input;
  const operation = input.operation && input.operation.sourceId === source.id ? input.operation : null;
  const hasPackage = source.packageId !== "";
  const locked = input.setupLocked || input.assetOperationPending;

  let state: LayeredRigImportPanelState;
  let statusText: string;
  let statusTone: LayeredRigImportPanelModel["statusTone"];
  let statusRole: LayeredRigImportPanelModel["statusRole"] = "text";
  let errorCode: string | null = null;
  let actions: LayeredRigImportPanelAction[];

  if (!input.featureEnabled || !input.importSupported) {
    state = "unavailable";
    statusText = COPY.unavailable;
    statusTone = "neutral";
    actions = [];
  } else if (operation?.phase === "importing" && input.assetOperationPending) {
    state = "importing";
    statusText = COPY.importing;
    statusTone = "pending";
    actions = [fixedAction(hasPackage ? "replace" : "import", true, true)];
    if (hasPackage) {
      actions.push(fixedAction("remove", true));
    }
  } else if (operation?.phase === "failed") {
    const { error } = operation;
    state = "error";
    statusText = hasPackage ? `${error.message}${COPY.keepsCurrent}` : error.message;
    statusTone = "error";
    statusRole = "alert";
    errorCode = error.code;
    actions = [];
    if (error.recovery !== "none") {
      const label = error.recovery === "pick-another" ? RETRY_COPY.pickAnother : RETRY_COPY.retry;
      actions.push(createAction("retry", label, RETRY_COPY.hint, "primary", locked));
    }
    if (hasPackage) {
      actions.push(fixedAction("remove", locked));
    }
  } else if (hasPackage) {
    state = "ready";
    statusText = operation?.phase === "succeeded" ? COPY.imported : COPY.ready;
    statusTone = "success";
    actions = [fixedAction("replace", locked), fixedAction("remove", locked)];
  } else {
    state = "empty";
    statusText = COPY.empty;
    statusTone = "neutral";
    actions = [fixedAction("import", locked)];
  }

  const breathingValue = source.breathingAmplitude;
  return {
    state,
    statusText,
    statusTone,
    statusRole,
    packageLabel: formatLayeredRigPackageLabel(source.packageId),
    packageAccessibilityLabel: formatPackageAccessibilityLabel(source.packageId),
    errorCode,
    lockedReason: input.setupLocked ? COPY.locked : null,
    actions,
    breathing: {
      visible: state !== "unavailable",
      value: breathingValue,
      disabled: input.setupLocked,
      label: BREATHING_COPY.label,
      decreaseLabel: BREATHING_COPY.decreaseLabel,
      increaseLabel: BREATHING_COPY.increaseLabel,
      valueText: formatPercent(breathingValue)
    },
    removeConfirmation: { ...REMOVE_CONFIRMATION },
    runtime: createLayeredRigRuntimeBadge(input.streamStatus, input.runtime)
  };
};
