import { useLayoutEffect, useRef, useState } from "react";
import type { StreamStatus } from "../domain/streamState";
import {
  applyStudioBackupImport, createStudioBackup, createStudioBackupImportPreview, parseStudioBackup,
  studioBackupErrorMessages, studioBackupLimits, type ParsedStudioBackup, type StudioBackupErrorCode,
  type StudioBackupImportPreview, type StudioBackupState
} from "../domain/studioBackup";

export interface StudioBackupEnvironment {
  streamStatus: StreamStatus;
  operationPending: boolean;
  privacyShieldSceneActive: boolean;
  ready: boolean;
}
export type StudioBackupLockReason = "not-ready" | "stream-active" | "privacy-shield" | "operation-pending";
export type StudioBackupNotice =
  | "downloaded" | "download-failed" | "copied" | "copy-failed"
  | "shared" | "share-dismissed" | "share-failed"
  | "restored" | "undone" | "undo-expired";

export interface StudioBackupUiState {
  draftText: string;
  phase: "idle" | "previewed" | "applied";
  preview: StudioBackupImportPreview | null;
  error: { code: StudioBackupErrorCode | StudioBackupLockReason | "file-read-failed"; message: string } | null;
  notice: StudioBackupNotice | null;
  exportedStrippedLocalAssetCount: number | null;
  canUndo: boolean;
}

export interface StudioBackupControllerOptions {
  getCurrent(): StudioBackupState;
  getEnvironment(): StudioBackupEnvironment;
  isMutationAllowed?(): boolean;
  commit(next: StudioBackupState, reason: "import" | "undo"): void;
  now(): number;
  onStateChange(state: StudioBackupUiState): void;
  initialState?: StudioBackupUiState;
}

export interface StudioBackupPanelBinding {
  state: StudioBackupUiState;
  lockReason: StudioBackupLockReason | null;
  onDraftTextChange(text: string): void;
  onExport(): ReturnType<ReturnType<typeof createStudioBackupController>["exportBackup"]>;
  onPreview(): void;
  onApply(): void;
  onUndo(): void;
  onCancelPreview(): void;
  onTransferReport(notice: Parameters<ReturnType<typeof createStudioBackupController>["reportTransfer"]>[0]): void;
  onRejectFile(code: "too-large" | "file-read-failed"): void;
}
export interface StudioBackupPanelProps { studioBackup: StudioBackupPanelBinding; }
export const studioBackupCopy = {
  "title": "スタジオ設定バックアップ",
  "description": "シーンと配信プロファイルを JSON に書き出し、別の端末や再インストール後に復元できます。",
  "privacyNote": "ストリームキー・Discord Webhook URL・OAuth 認証情報・端末内のファイルパスはバックアップに含まれません。",
  "assetNote": "画像・モデル・カスタム音声などのファイル本体は含まれません。",
  "download": "バックアップをダウンロード",
  "copy": "バックアップをコピー",
  "share": "バックアップを共有",
  "inputLabel": "バックアップ JSON",
  "fileLabel": "JSON ファイルを選択",
  "preview": "内容を確認",
  "applyWeb": "このバックアップを復元",
  "applyMobile": "復元を適用",
  "cancel": "キャンセル",
  "undo": "直前の状態に戻す",
  "undoHint": "復元前のシーンと設定に戻します。復元後に行った変更は失われます。",
  "previewTitle": "復元内容の確認"
};

const notices = {
  "downloaded": "バックアップをダウンロードしました。",
  "download-failed": "ダウンロードを開始できませんでした。コピーをお試しください。",
  "copied": "バックアップをクリップボードにコピーしました。",
  "copy-failed": "コピーできませんでした。ダウンロードをお試しください。",
  "shared": "バックアップを共有しました。",
  "share-dismissed": "共有をキャンセルしました。",
  "share-failed": "共有できませんでした。もう一度お試しください。",
  "restored": "バックアップを復元しました。問題があれば「直前の状態に戻す」で元に戻せます。",
  "undone": "復元前の状態に戻しました。",
  "undo-expired": "配信の開始または Privacy Shield の作動により、元に戻す操作は無効になりました。"
};

const warnings = {
  "destination-changed": "配信先が現在の設定から変わります。",
  "stream-key-cleared": "配信先が変わるため、入力済みのストリームキーは引き継がれません。復元後に再入力してください。",
  "auto-post-disabled": "告知テンプレートが変わるため、Discord 自動投稿をオフにします。",
  "local-assets-unresolved": "ローカルアセット {n} 件は復元後に再設定が必要です。"
};

const locks = {
  "not-ready": "設定の読み込みが完了するまでお待ちください。",
  "stream-active": "配信中・準備中は使用できません。配信を停止してから操作してください。",
  "privacy-shield": "Privacy Shield シーンの表示中は使用できません。",
  "operation-pending": "別の操作が完了するまでお待ちください。"
};

export function resolveStudioBackupLock(env: StudioBackupEnvironment): StudioBackupLockReason | null {
  if (!env.ready) return "not-ready";
  if (env.streamStatus !== "idle") return "stream-active";
  if (env.privacyShieldSceneActive) return "privacy-shield";
  return env.operationPending ? "operation-pending" : null;
}

const initial: StudioBackupUiState = {
  draftText: "", phase: "idle", preview: null, error: null, notice: null,
  exportedStrippedLocalAssetCount: null, canUndo: false
};

export function createStudioBackupController(options: StudioBackupControllerOptions) {
  let state = options.initialState ?? { ...initial };
  let parsed: ParsedStudioBackup | null = null;
  let snapshot: StudioBackupState | null = null;

  function update(patch: Partial<StudioBackupUiState>) {
    const keys = Object.keys(patch) as (keyof StudioBackupUiState)[];
    if (keys.every(k => state[k] === patch[k] ||
      ((k === "preview" || k === "error") && JSON.stringify(state[k]) === JSON.stringify(patch[k])))) return;
    state = { ...state, ...patch };
    options.onStateChange(state);
  }

  function blocked() {
    const code = resolveStudioBackupLock(options.getEnvironment()) ??
      (options.isMutationAllowed?.() === false ? "operation-pending" : null);
    if (!code) return null;
    const error = { code, message: locks[code] };
    update({ error });
    return error;
  }

  function commit(next: StudioBackupState, reason: "import" | "undo") {
    try {
      options.commit(next, reason);
      return true;
    } catch {
      update({ error: { code: "invalid-structure", message: studioBackupErrorMessages["invalid-structure"] } });
      return false;
    }
  }

  return {
    getState: () => state,
    setDraftText(text: string) {
      parsed = null;
      update({ draftText: text.slice(0, studioBackupLimits.maxChars + 1), phase: "idle", preview: null,
        error: null, notice: null });
    },
    exportBackup() {
      const lock = blocked();
      if (lock) return { ok: false, ...lock } as const;
      const result = createStudioBackup({ ...options.getCurrent(), now: options.now() });
      if (result.ok) update({ error: null, exportedStrippedLocalAssetCount: result.strippedLocalAssetCount });
      else update({ error: { code: result.code, message: result.message } });
      return result;
    },
    previewImport() {
      if (blocked()) return;
      const current = options.getCurrent();
      const { destination, streamAnnouncement } = current.profile;
      const result = parseStudioBackup(state.draftText, {
        secrets: [destination.streamKey, streamAnnouncement.discordWebhookUrl]
      });
      if (!result.ok) {
        parsed = null;
        update({ phase: "idle", preview: null, error: { code: result.code, message: result.message } });
        return;
      }
      parsed = result.backup;
      update({ phase: "previewed", preview: createStudioBackupImportPreview(parsed, current), error: null });
    },
    applyImport() {
      if (state.phase !== "previewed" || !parsed || blocked()) return false;
      const { sceneCollection, profile, undoSnapshot, preview } = applyStudioBackupImport(parsed, options.getCurrent());
      if (!commit({ sceneCollection, profile }, "import")) return false;
      snapshot = undoSnapshot;
      parsed = null;
      update({ phase: "applied", preview, draftText: "", canUndo: true, notice: "restored", error: null });
      return true;
    },
    undo() {
      if (!snapshot || blocked() || !commit(snapshot, "undo")) return false;
      snapshot = null;
      parsed = null;
      update({ canUndo: false, phase: "idle", preview: null, notice: "undone", error: null });
      return true;
    },
    cancelPreview() {
      if (state.phase !== "previewed") return;
      parsed = null;
      update({ phase: "idle", preview: null });
    },
    reportTransfer(notice: Exclude<StudioBackupNotice, "restored" | "undone" | "undo-expired">) {
      update({ notice });
    },
    rejectFile(code: "too-large" | "file-read-failed") {
      parsed = null;
      const message = code === "too-large" ? studioBackupErrorMessages[code] : "ファイルを読み込めませんでした。";
      update({ phase: "idle", preview: null, error: { code, message } });
    },
    syncEnvironment() {
      const env = options.getEnvironment();
      if (snapshot && (env.streamStatus !== "idle" || env.privacyShieldSceneActive)) {
        snapshot = null;
        update({ canUndo: false, notice: "undo-expired" });
      }
    }
  };
}

export function useStudioBackupController(options: StudioBackupState & {
  environment: StudioBackupEnvironment;
  commit: StudioBackupControllerOptions["commit"];
  isMutationAllowed?(): boolean;
}): StudioBackupPanelBinding {
  const latest = useRef(options);
  useLayoutEffect(() => { latest.current = options; });
  const [state, setState] = useState(initial);
  const [controller] = useState(() => createStudioBackupController({
    getCurrent: () => ({ sceneCollection: latest.current.sceneCollection, profile: latest.current.profile }),
    getEnvironment: () => latest.current.environment,
    isMutationAllowed: () => latest.current.isMutationAllowed?.() ?? true,
    commit: (next, reason) => latest.current.commit(next, reason),
    now: () => Date.now(), onStateChange: setState
  }));
  const env = options.environment;
  useLayoutEffect(() => controller.syncEnvironment(),
    [controller, env.streamStatus, env.operationPending, env.ready, env.privacyShieldSceneActive]);
  return {
    state, lockReason: resolveStudioBackupLock(env),
    onDraftTextChange: controller.setDraftText, onExport: controller.exportBackup,
    onPreview: controller.previewImport, onApply: controller.applyImport, onUndo: controller.undo,
    onCancelPreview: controller.cancelPreview, onTransferReport: controller.reportTransfer, onRejectFile: controller.rejectFile
  };
}

export function createStudioBackupViewModel({ state, lockReason }: StudioBackupPanelBinding) {
  const locked = lockReason !== null;
  const { preview: p, exportedStrippedLocalAssetCount: count } = state;
  return {
    locked, lockText: lockReason ? locks[lockReason] : null,
    exportDisabled: locked, inputDisabled: locked, previewDisabled: locked || !state.draftText.trim(),
    previewVisible: state.phase === "previewed" && !!p, applyDisabled: locked,
    undoVisible: state.canUndo, undoDisabled: locked,
    summaryRows: p ? [
      { label: "書き出し日時", value: p.exportedAt.slice(0, 19).replace("T", " ") + " UTC" },
      { label: "シーン数", value: String(p.sceneCount) },
      { label: "ソース数（合計）", value: String(p.sourceCount) },
      { label: "配信先", value: p.destinationName + (p.destinationServerHost ? "（" + p.destinationServerHost + "）" : "") },
      { label: "画質", value: p.qualityName + "（" + p.qualityResolution + " / " + p.qualityFps + "fps）" },
      { label: "再設定が必要なローカルアセット", value: p.unresolvedLocalAssetCount + " 件" }
    ] : [],
    warningTexts: p ? p.warnings.map(key => warnings[key].replace("{n}", String(p.unresolvedLocalAssetCount))) : [],
    keepNote: !p ? null : p.streamKeyPreserved ? "現在のストリームキーと Discord Webhook URL は保持されます。"
      : "現在の Discord Webhook URL は保持されます。",
    exportNote: count ? "ローカルアセット " + count + " 件はバックアップに含まれていません。復元後に再設定が必要です。" : null,
    statusText: state.notice ? notices[state.notice] : null, errorText: state.error?.message ?? null
  };
}
