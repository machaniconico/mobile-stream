import type { NativeLayeredRigComposition } from "../domain/layeredRigRuntime";
import type { LayeredRigSource, SourceKind } from "../domain/scene";
import type { LayeredRigImportError, LayeredRigImportErrorKind } from "./layeredRigAssetWorkflow";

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

export type LayeredRigImportMethod = "folder" | "zip";

export type LayeredRigImportOperation =
  | { phase: "importing"; sourceId: string; method?: LayeredRigImportMethod }
  | { phase: "succeeded"; sourceId: string }
  | { phase: "failed"; sourceId: string; error: LayeredRigImportError; method?: LayeredRigImportMethod };

export interface LayeredRigImportPanelInput {
  source: LayeredRigSource;
  featureEnabled: boolean;
  importSupported: boolean;
  zipImportSupported?: boolean;
  setupLocked: boolean;
  assetOperationPending: boolean;
  operation: LayeredRigImportOperation | null;
  streamStatus: string;
  runtime: NativeLayeredRigComposition | undefined;
}

export type LayeredRigImportPanelActionId =
  | "import"
  | "replace"
  | "retry"
  | "remove"
  | "import-zip"
  | "replace-zip"
  | "retry-zip";

type FixedActionId = Exclude<LayeredRigImportPanelActionId, "retry" | "retry-zip">;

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
  emptyWithZip: "パッケージが未設定です。v1 ZIP または rig.json と 20 枚の PNG が入ったフォルダを取り込んでください。",
  emptyZipOnly: "パッケージが未設定です。Layered Rig v1 ZIP ファイルを取り込んでください。",
  locked: "配信の準備中・配信中は変更できません。"
} as const;

interface ActionCopy {
  label: string;
  hint: string;
  variant: LayeredRigImportPanelAction["variant"];
}

const ACTION_COPY: Record<FixedActionId, ActionCopy> = {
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
  },
  "import-zip": {
    label: "ZIP から取り込む",
    hint: "ZIP ファイル選択画面を開き、Web Studio などで作成した Layered Rig v1 ZIP を選びます。",
    variant: "primary"
  },
  "replace-zip": {
    label: "ZIP で差し替える",
    hint: "別の Layered Rig v1 ZIP を選び、現在のパッケージと入れ替えます。",
    variant: "default"
  }
};

// Folder actions are relabelled when they sit next to the ZIP actions, so the two sources stay distinguishable.
const FOLDER_BESIDE_ZIP_COPY: Record<"import" | "replace", ActionCopy> = {
  import: { label: "フォルダから取り込む", hint: ACTION_COPY.import.hint, variant: "default" },
  replace: { label: "フォルダで差し替える", hint: ACTION_COPY.replace.hint, variant: "default" }
};

const RETRY_COPY = {
  pickAnother: "別のフォルダを選ぶ",
  retry: "もう一度取り込む",
  hint: "フォルダ選択画面を開きます。"
} as const;

const ZIP_RETRY_COPY = {
  pickAnother: "別の ZIP を選ぶ",
  retry: "ZIP をもう一度取り込む",
  hint: "ZIP ファイル選択画面を開きます。"
} as const;

// The workflow's messages talk about folders for these kinds; a failed ZIP import needs its own next step.
const ZIP_ERROR_MESSAGES: Partial<Record<LayeredRigImportErrorKind, string>> = {
  "picker-unavailable": "ZIP ファイル選択画面を開けませんでした。アプリを前面に表示してから、もう一度取り込んでください。",
  "source-untrusted": "この ZIP はアプリから読み取れません。ファイル選択画面から ZIP を選び直してください。",
  "package-structure":
    "ZIP を読み取れないか、中身が Layered Rig パッケージの形式と一致しません。rig.json と 20 枚の PNG をまとめた v1 ZIP を選んでください。",
  "source-changed": "取り込み中に ZIP の内容が変わりました。ダウンロードや同期が終わってから、もう一度取り込んでください。",
  "source-inside-storage": "アプリの保存領域内の ZIP は取り込み元に指定できません。書き出した元の ZIP を選んでください。"
};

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

const fixedAction = (id: FixedActionId, disabled: boolean, busy = false): LayeredRigImportPanelAction => {
  const copy = ACTION_COPY[id];
  return createAction(id, copy.label, copy.hint, copy.variant, disabled, busy);
};

const zipAction = (
  hasPackage: boolean,
  variant: LayeredRigImportPanelAction["variant"],
  disabled: boolean,
  busy = false
): LayeredRigImportPanelAction => {
  const id = hasPackage ? "replace-zip" : "import-zip";
  const copy = ACTION_COPY[id];
  return createAction(id, copy.label, copy.hint, variant, disabled, busy);
};

const folderActionBesideZip = (hasPackage: boolean, disabled: boolean, busy = false): LayeredRigImportPanelAction => {
  const id = hasPackage ? "replace" : "import";
  const copy = FOLDER_BESIDE_ZIP_COPY[id];
  return createAction(id, copy.label, copy.hint, copy.variant, disabled, busy);
};

// Action row of the empty / importing / ready states once ZIP import is available.
const zipCapableActions = (
  hasPackage: boolean,
  folderSupported: boolean,
  disabled: boolean,
  busyMethod: LayeredRigImportMethod | null = null
): LayeredRigImportPanelAction[] => {
  const actions = [zipAction(hasPackage, hasPackage ? "default" : "primary", disabled, busyMethod === "zip")];
  if (folderSupported) {
    actions.push(folderActionBesideZip(hasPackage, disabled, busyMethod === "folder"));
  }
  if (hasPackage) {
    actions.push(fixedAction("remove", disabled));
  }
  return actions;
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
  const zipSupported = input.zipImportSupported === true;
  // The method this build can actually run; busy state, error copy and retry action must all agree on it.
  const requestedMethod = operation && operation.phase !== "succeeded" ? operation.method : undefined;
  const effectiveMethod: LayeredRigImportMethod =
    !input.importSupported && zipSupported ? "zip" : !zipSupported ? "folder" : (requestedMethod ?? "folder");

  let state: LayeredRigImportPanelState;
  let statusText: string;
  let statusTone: LayeredRigImportPanelModel["statusTone"];
  let statusRole: LayeredRigImportPanelModel["statusRole"] = "text";
  let errorCode: string | null = null;
  let actions: LayeredRigImportPanelAction[];

  if (!input.featureEnabled || (!input.importSupported && !zipSupported)) {
    state = "unavailable";
    statusText = COPY.unavailable;
    statusTone = "neutral";
    actions = [];
  } else if (operation?.phase === "importing" && input.assetOperationPending) {
    state = "importing";
    statusText = COPY.importing;
    statusTone = "pending";
    if (zipSupported) {
      actions = zipCapableActions(hasPackage, input.importSupported, true, effectiveMethod);
    } else {
      actions = [fixedAction(hasPackage ? "replace" : "import", true, true)];
      if (hasPackage) {
        actions.push(fixedAction("remove", true));
      }
    }
  } else if (operation?.phase === "failed") {
    const { error } = operation;
    const retryZip = effectiveMethod === "zip";
    const message = (retryZip ? ZIP_ERROR_MESSAGES[error.kind] : undefined) ?? error.message;
    state = "error";
    statusText = hasPackage ? `${message}${COPY.keepsCurrent}` : message;
    statusTone = "error";
    statusRole = "alert";
    errorCode = error.code;
    actions = [];
    if (error.recovery !== "none") {
      const copy = retryZip ? ZIP_RETRY_COPY : RETRY_COPY;
      const label = error.recovery === "pick-another" ? copy.pickAnother : copy.retry;
      actions.push(createAction(retryZip ? "retry-zip" : "retry", label, copy.hint, "primary", locked));
      if (zipSupported) {
        if (!retryZip) {
          actions.push(zipAction(hasPackage, "default", locked));
        } else if (input.importSupported) {
          actions.push(folderActionBesideZip(hasPackage, locked));
        }
      }
    }
    if (hasPackage) {
      actions.push(fixedAction("remove", locked));
    }
  } else if (hasPackage) {
    state = "ready";
    statusText = operation?.phase === "succeeded" ? COPY.imported : COPY.ready;
    statusTone = "success";
    actions = zipSupported
      ? zipCapableActions(true, input.importSupported, locked)
      : [fixedAction("replace", locked), fixedAction("remove", locked)];
  } else {
    state = "empty";
    statusText = !zipSupported ? COPY.empty : input.importSupported ? COPY.emptyWithZip : COPY.emptyZipOnly;
    statusTone = "neutral";
    actions = zipSupported ? zipCapableActions(false, input.importSupported, locked) : [fixedAction("import", locked)];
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
