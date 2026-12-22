import { anchorEditorView, editorForTarget, type AnchorEditor } from "./layeredRigAnchorEditorModel";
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

export type LayeredRigImportMethod = "folder" | "zip" | "illustration";

export type LayeredRigImportPhase = "importing" | "picking" | "generating" | "staging";
type OperationIdentity = { sourceId: string; sceneId?: string; generation?: number; method?: LayeredRigImportMethod };
type PendingLayeredRigImport = OperationIdentity & { phase: LayeredRigImportPhase };
export type LayeredRigImportOperation =
  | PendingLayeredRigImport
  | (OperationIdentity & { phase: "succeeded" })
  | (OperationIdentity & { phase: "failed"; error: LayeredRigImportError });

export const isLayeredRigImportPending = (operation: LayeredRigImportOperation | null): operation is PendingLayeredRigImport =>
  operation !== null && operation.phase !== "succeeded" && operation.phase !== "failed";

export interface LayeredRigImportPanelInput {
  sceneId?: string;
  editor?: AnchorEditor | null;
  source: LayeredRigSource;
  featureEnabled: boolean;
  importSupported: boolean;
  zipImportSupported?: boolean;
  generationSupported?: boolean;
  setupLocked: boolean;
  assetOperationPending: boolean;
  interruptionMessage?: string;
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
  | "retry-zip"
  | "import-illustration"
  | "replace-illustration"
  | "retry-illustration";

type RetryActionId = Extract<LayeredRigImportPanelActionId, `retry${string}`>;
type ImportActionId = Exclude<LayeredRigImportPanelActionId, RetryActionId | "remove">;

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
  editor: ReturnType<typeof anchorEditorView> | null;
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
  keepsCurrent: "現在のパッケージは引き続き使用されます。",
  imported: "パッケージを取り込みました。配信に使用できます。",
  ready: "準備完了。配信に使用できます。",
  empty: "パッケージが未設定です。rig.json と 20 枚の PNG が入ったフォルダを取り込んでください。",
  emptyWithZip: "パッケージが未設定です。v1 ZIP または rig.json と 20 枚の PNG が入ったフォルダを取り込んでください。",
  emptyZipOnly: "パッケージが未設定です。Layered Rig v1 ZIP ファイルを取り込んでください。",
  emptyWithIllustration: "パッケージが未設定です。PNG または JPEG のイラストから作成できます。",
  locked: "配信の準備中・配信中は変更できません。"
} as const;

export const LAYERED_RIG_IMPORT_PHASE_TEXT: Record<LayeredRigImportPhase, string> = {
  importing: "パッケージを取り込んでいます…",
  picking: "イラストを選択しています…",
  generating: "イラストからパッケージを作成しています…",
  staging: "作成したパッケージを保存しています…"
};

const ILLUSTRATION_PICK_HINT = "画像選択画面を開き、PNG または JPEG のイラストを選びます。";

interface ActionCopy {
  label: string;
  hint: string;
}

const ACTION_COPY: Record<ImportActionId | "remove", ActionCopy> = {
  import: {
    label: "パッケージを取り込む",
    hint: "フォルダ選択画面を開き、Layered Rig パッケージのフォルダを選びます。"
  },
  replace: {
    label: "パッケージを差し替える",
    hint: "別のパッケージフォルダを選び、現在のパッケージと入れ替えます。"
  },
  remove: {
    label: "パッケージを削除",
    hint: "このソースからパッケージを外します。ソース自体は残ります。"
  },
  "import-zip": {
    label: "ZIP から取り込む",
    hint: "ZIP ファイル選択画面を開き、Web Studio などで作成した Layered Rig v1 ZIP を選びます。"
  },
  "replace-zip": {
    label: "ZIP で差し替える",
    hint: "別の Layered Rig v1 ZIP を選び、現在のパッケージと入れ替えます。"
  },
  "import-illustration": {
    label: "イラストから作成",
    hint: ILLUSTRATION_PICK_HINT
  },
  "replace-illustration": {
    label: "イラストで差し替える",
    hint: "PNG または JPEG のイラストを選び、作成したパッケージに差し替えます。"
  }
};

const METHOD_ACTIONS: Record<LayeredRigImportMethod, { add: ImportActionId; replace: ImportActionId; retry: RetryActionId }> = {
  folder: { add: "import", replace: "replace", retry: "retry" },
  zip: { add: "import-zip", replace: "replace-zip", retry: "retry-zip" },
  illustration: { add: "import-illustration", replace: "replace-illustration", retry: "retry-illustration" }
};

const RETRY_COPY: Record<LayeredRigImportMethod, { pickAnother: string; retry: string; hint: string }> = {
  folder: { pickAnother: "別のフォルダを選ぶ", retry: "もう一度取り込む", hint: "フォルダ選択画面を開きます。" },
  zip: { pickAnother: "別の ZIP を選ぶ", retry: "ZIP をもう一度取り込む", hint: "ZIP ファイル選択画面を開きます。" },
  illustration: { pickAnother: "別のイラストを選ぶ", retry: "イラストからもう一度作成", hint: ILLUSTRATION_PICK_HINT }
};

// The workflow's messages talk about folders for these kinds; a failed ZIP import needs its own next step.
const ZIP_ERROR_MESSAGES: Partial<Record<LayeredRigImportError["kind"], string>> = {
  "picker-unavailable": "ZIP ファイル選択画面を開けませんでした。アプリを前面に表示してから、もう一度取り込んでください。",
  "source-untrusted": "この ZIP はアプリから読み取れません。ファイル選択画面から ZIP を選び直してください。",
  "package-structure":
    "ZIP を読み取れないか、中身が Layered Rig パッケージの形式と一致しません。rig.json と 20 枚の PNG をまとめた v1 ZIP を選んでください。",
  "source-changed": "取り込み中に ZIP の内容が変わりました。ダウンロードや同期が終わってから、もう一度取り込んでください。",
  "source-inside-storage": "アプリの保存領域内の ZIP は取り込み元に指定できません。書き出した元の ZIP を選んでください。"
};

const ERROR_MESSAGES: Partial<Record<LayeredRigImportMethod, Partial<Record<LayeredRigImportError["kind"], string>>>> = {
  zip: ZIP_ERROR_MESSAGES,
  illustration: {
    "picker-unavailable": "画像選択画面を開けませんでした。アプリを前面に表示してから、もう一度お試しください。"
  }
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

const removeAction = (disabled: boolean) =>
  createAction("remove", ACTION_COPY.remove.label, ACTION_COPY.remove.hint, "danger", disabled);

const methodAction = (
  method: LayeredRigImportMethod,
  hasPackage: boolean,
  multipleMethods: boolean,
  primary: boolean,
  disabled: boolean,
  busy = false
): LayeredRigImportPanelAction => {
  const ids = METHOD_ACTIONS[method];
  const id = hasPackage ? ids.replace : ids.add;
  const copy = ACTION_COPY[id];
  const label = method === "folder" && multipleMethods
    ? (hasPackage ? "フォルダで差し替える" : "フォルダから取り込む")
    : copy.label;
  return createAction(id, label, copy.hint, primary ? "primary" : "default", disabled, busy);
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
  const operation = input.operation && input.operation.sourceId === source.id &&
    (!input.operation.sceneId || input.operation.sceneId === input.sceneId) ? input.operation : null;
  const hasPackage = source.packageId !== "";
  const locked = input.setupLocked || source.locked || input.assetOperationPending;
  const zipSupported = input.zipImportSupported === true;
  const generationSupported = input.generationSupported === true;
  const methods: LayeredRigImportMethod[] = [];
  if (generationSupported) methods.push("illustration");
  if (zipSupported) methods.push("zip");
  if (input.importSupported) methods.push("folder");
  // The method this build can actually run; busy state, error copy and retry action must all agree on it.
  const requestedMethod = (operation && operation.phase !== "succeeded" ? operation.method : undefined) ?? "folder";
  const effectiveMethod = methods.includes(requestedMethod) ? requestedMethod : zipSupported ? "zip" : methods[0] ?? "folder";
  const packageActions = (disabled: boolean, busyMethod?: LayeredRigImportMethod) => {
    const result = methods.map((method, index) =>
      methodAction(method, hasPackage, methods.length > 1, !hasPackage && index === 0, disabled, method === busyMethod)
    );
    if (hasPackage) result.push(removeAction(disabled));
    return result;
  };

  let state: LayeredRigImportPanelState;
  let statusText: string;
  let statusTone: LayeredRigImportPanelModel["statusTone"];
  let statusRole: LayeredRigImportPanelModel["statusRole"] = "text";
  let errorCode: string | null = null;
  let actions: LayeredRigImportPanelAction[];

  if (!input.featureEnabled || methods.length === 0) {
    state = "unavailable";
    statusText = COPY.unavailable;
    statusTone = "neutral";
    actions = [];
  } else if (isLayeredRigImportPending(operation) && input.assetOperationPending) {
    state = "importing";
    statusText = LAYERED_RIG_IMPORT_PHASE_TEXT[operation.phase];
    statusTone = "pending";
    actions = packageActions(true, effectiveMethod);
  } else if (input.interruptionMessage) {
    state = "error";
    statusText = input.interruptionMessage;
    statusTone = "error";
    statusRole = "alert";
    actions = packageActions(locked);
  } else if (operation?.phase === "failed") {
    const { error } = operation;
    const message = ERROR_MESSAGES[effectiveMethod]?.[error.kind] ?? error.message;
    state = "error";
    statusText = hasPackage ? `${message}${COPY.keepsCurrent}` : message;
    statusTone = "error";
    statusRole = "alert";
    errorCode = error.code;
    actions = [];
    if (error.recovery !== "none") {
      const copy = RETRY_COPY[effectiveMethod];
      const label = error.recovery === "pick-another" ? copy.pickAnother : copy.retry;
      actions.push(createAction(METHOD_ACTIONS[effectiveMethod].retry, label, copy.hint, "primary", locked));
      for (const method of methods) {
        if (method !== effectiveMethod) {
          actions.push(methodAction(method, hasPackage, true, false, locked));
        }
      }
    }
    if (hasPackage) {
      actions.push(removeAction(locked));
    }
  } else if (hasPackage) {
    state = "ready";
    statusText = operation?.phase === "succeeded" ? COPY.imported : COPY.ready;
    statusTone = "success";
    actions = packageActions(locked);
  } else {
    state = "empty";
    statusText = generationSupported
      ? COPY.emptyWithIllustration
      : !zipSupported ? COPY.empty : input.importSupported ? COPY.emptyWithZip : COPY.emptyZipOnly;
    statusTone = "neutral";
    actions = packageActions(locked);
  }

  const current = editorForTarget(input.editor ?? null, input.sceneId ? {
    sceneId: input.sceneId, sourceId: source.id, expectedPackageId: source.packageId
  } : null, input.setupLocked || source.locked);
  const editor = current && input.featureEnabled && generationSupported &&
    (!operation || (operation.method === "illustration" && operation.generation === current.generation))
    ? anchorEditorView(locked ? { ...current, locked: true } : current) : null;
  if (editor?.state.open) {
    if (operation?.phase === "generating") statusText = "この位置で再生成中…";
    actions = actions.map(action => action.id.endsWith("-illustration")
      ? createAction(action.id, RETRY_COPY.illustration.pickAnother, ILLUSTRATION_PICK_HINT, "default", locked)
      : action);
  }
  const breathingValue = source.breathingAmplitude;
  return {
    editor,
    state,
    statusText,
    statusTone,
    statusRole,
    packageLabel: formatLayeredRigPackageLabel(source.packageId),
    packageAccessibilityLabel: formatPackageAccessibilityLabel(source.packageId),
    errorCode,
    lockedReason: input.setupLocked ? COPY.locked : source.locked ? "ソースのロックを解除してください。" : null,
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
