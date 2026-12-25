// S7 independent acceptance tests (Feature 5 SPEC §6.3, Web UI). Locked before implementation.
import { readFileSync } from "node:fs";
import { createElement, isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createDefaultAudioRouteState } from "../domain/audioRoute";
import { createAvatarRuntimeState } from "../domain/avatar";
import { createDefaultChatReaderState } from "../domain/chatReader";
import { createUncheckedEncoderCompatibility } from "../domain/encoderCompatibility";
import { createUnavailableEvidencePersistenceSnapshot } from "../domain/evidencePersistence";
import { createFaceTrackingRuntimeState } from "../domain/faceTracking";
import { createDefaultLiveCaptionState } from "../domain/liveCaption";
import { createDefaultPlatformChatSettings } from "../domain/platformChat";
import { createDefaultPlatformChatAuthSession, createPlatformChatConnectionState } from "../domain/platformChatConnection";
import { createDefaultPlatformChatOAuthSettings, createEmptyPlatformChatOAuthCredentialStore } from "../domain/platformChatOAuth";
import { createDefaultStudioProfile } from "../domain/profiles";
import { createReadinessReport } from "../domain/readiness";
import { createDefaultScene, defaultSceneTransitionSettings } from "../domain/scene";
import { initialStreamState } from "../domain/streamState";
import { StudioBackupPanel } from "./StudioBackupPanel";
import { StudioScreen } from "./StudioScreen";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const TITLE = "スタジオ設定バックアップ";
const DESCRIPTION = "シーンと配信プロファイルを JSON に書き出し、別の端末や再インストール後に復元できます。";
const PRIVACY_NOTE = "ストリームキー・Discord Webhook URL・OAuth 認証情報・端末内のファイルパスはバックアップに含まれません。";
const ASSET_NOTE = "画像・モデル・カスタム音声などのファイル本体は含まれません。";
const UNDO_HINT = "復元前のシーンと設定に戻します。復元後に行った変更は失われます。";
const STREAM_ACTIVE = "配信中・準備中は使用できません。配信を停止してから操作してください。";
const RESTORED = "バックアップを復元しました。問題があれば「直前の状態に戻す」で元に戻せます。";
const CHECKSUM_MESSAGE = "バックアップが破損しているか編集されています（チェックサム不一致）。";
const WARNINGS = [
  "配信先が現在の設定から変わります。",
  "配信先が変わるため、入力済みのストリームキーは引き継がれません。復元後に再入力してください。",
  "告知テンプレートが変わるため、Discord 自動投稿をオフにします。",
  "ローカルアセット 2 件は復元後に再設定が必要です。"
];
const KEEP_NOTE = "現在の Discord Webhook URL は保持されます。";

const preview = {
  exportedAt: "2026-12-25T03:04:05.678Z", sceneCount: 4, sourceCount: 11, activeSceneName: "Main",
  destinationName: "YouTube Live", destinationServerHost: "", qualityName: "Sample Quality",
  qualityResolution: "1280x720", qualityFps: 30, strippedLocalAssetCount: 2, relinkedLocalAssetCount: 0,
  unresolvedLocalAssetCount: 2, streamKeyPreserved: false,
  warnings: ["destination-changed", "stream-key-cleared", "auto-post-disabled", "local-assets-unresolved"]
};
const SUMMARY: Array<[string, string]> = [
  ["書き出し日時", "2026-12-25 03:04:05 UTC"],
  ["シーン数", "4"],
  ["ソース数（合計）", "11"],
  ["配信先", "YouTube Live"],
  ["画質", "Sample Quality（1280x720 / 30fps）"],
  ["再設定が必要なローカルアセット", "2 件"]
];

const binding = (patch: Record<string, unknown> = {}, lockReason: string | null = null): any => ({
  state: {
    draftText: "", phase: "idle", preview: null, error: null, notice: null,
    exportedStrippedLocalAssetCount: null, canUndo: false, ...patch
  },
  lockReason,
  onDraftTextChange: vi.fn(),
  onExport: vi.fn(() => ({ ok: true, json: "J", fileName: "f.json", envelope: {}, strippedLocalAssetCount: 0 })),
  onPreview: vi.fn(), onApply: vi.fn(), onUndo: vi.fn(), onCancelPreview: vi.fn(),
  onTransferReport: vi.fn(), onRejectFile: vi.fn()
});
const previewed = (patch: Record<string, unknown> = {}, lockReason: string | null = null) =>
  binding({ phase: "previewed", preview, draftText: "x", ...patch }, lockReason);
const applied = () => binding({ phase: "applied", preview, canUndo: true, notice: "restored" });
const makeTransfer = (): any => ({ download: vi.fn(), copy: vi.fn(() => Promise.resolve()) });

const markupOf = (studioBackup: any, transfer = makeTransfer()) =>
  renderToStaticMarkup(createElement(StudioBackupPanel as any, { studioBackup, transfer }));

interface Host { type: string; props: Record<string, any> }
/** Expands a hook-free element tree into its host elements. */
const hosts = (node: unknown): Host[] => {
  if (Array.isArray(node)) return node.flatMap(hosts);
  if (!isValidElement<Record<string, any>>(node)) return [];
  const type = node.type as any;
  const props = node.props as Record<string, any>;
  if (typeof type === "function") return hosts(type(props));
  if (typeof type === "string") return [{ type, props }, ...hosts(props.children)];
  return hosts(props.children);
};
const tree = (studioBackup: any, transfer: any = makeTransfer()) =>
  hosts((StudioBackupPanel as any)({ studioBackup, transfer }));
const textOf = (node: unknown): string => {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return isValidElement<Record<string, any>>(node) ? textOf((node.props as any).children) : "";
};
const allById = (all: Host[], id: string) => all.filter((host) => host.props["data-testid"] === `studio-backup-${id}`);
const byId = (all: Host[], id: string) => {
  const found = allById(all, id);
  expect(found, id).toHaveLength(1);
  return found[0];
};
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const event = (target: Record<string, unknown> = {}) => ({
  target, currentTarget: target, preventDefault: () => {}, stopPropagation: () => {}
});
const click = async (all: Host[], id: string) => {
  await byId(all, id).props.onClick?.(event());
  await flush();
};
const tagById = (markup: string, id: string) => {
  const tags = [...markup.matchAll(/<[a-z][a-z0-9]*\b[^>]*>/gi)]
    .map((match) => match[0])
    .filter((tag) => tag.includes(`data-testid="studio-backup-${id}"`));
  expect(tags, id).toHaveLength(1);
  return tags[0];
};
const isDisabled = (tag: string) => /\sdisabled(?:=""|[\s/>])/.test(tag);
const count = (text: string, needle: string) => text.split(needle).length - 1;

const studioProps = () => {
  const scene = createDefaultScene();
  const profile = createDefaultStudioProfile();
  const target = { ...profile.quality, profileId: profile.quality.id, profileName: profile.quality.name };
  return {
    scene, scenes: [scene], profile, onSceneChange: vi.fn(), onProfileChange: vi.fn(),
    activeSceneId: scene.id,
    selectedSourceId: scene.sources.find((source) => source.kind === "chat")!.id,
    sceneTransitionSettings: defaultSceneTransitionSettings(),
    sceneTransitionPreview: null,
    snapshot: { platform: "web" as const, state: initialStreamState, health: initialStreamState.health, nativeRuntime: null },
    readiness: createReadinessReport(scene, profile),
    streamSessionEvents: [], streamHealthSamples: [], streamSessionSummaries: [],
    streamSessionSummaryPending: false, streamSessionMicExpected: false, audioLevelSamples: [], streamValidationRuns: [],
    evidencePersistence: createUnavailableEvidencePersistenceSnapshot(),
    operationStatus: null, encoderCompatibility: createUncheckedEncoderCompatibility(profile),
    deviceQualityDiagnosis: { phase: "idle" },
    streamAnnouncementPromptNonce: 0, streamAnnouncementAutoPostStatus: "", streamAnnouncementWebhookStorageNotice: "",
    chatReader: createDefaultChatReaderState(), chatReadoutStopStatus: "idle" as const,
    liveCaption: createDefaultLiveCaptionState(), liveCaptionCues: [],
    platformChat: createDefaultPlatformChatSettings(), platformChatAuth: createDefaultPlatformChatAuthSession(),
    platformChatOAuth: createDefaultPlatformChatOAuthSettings(),
    platformChatOAuthCredentials: createEmptyPlatformChatOAuthCredentialStore(),
    platformChatOAuthFlow: null, twitchDeviceOAuthFlow: null,
    platformChatOAuthStatus: "", platformStreamKeyStatus: "", platformPublishingStatus: "", platformApiOperationLabel: null,
    platformChatConnection: createPlatformChatConnectionState(), audioRoute: createDefaultAudioRouteState(),
    avatarRuntime: createAvatarRuntimeState(), faceTrackingRuntime: createFaceTrackingRuntimeState(),
    qualityAutomationDecision: {
      command: "none", key: null, severity: "info", title: "", summary: "", reason: "", action: "",
      currentTarget: target, suggestedTarget: null
    }
  };
};
const renderStudio = (studioBackup?: unknown) =>
  renderToStaticMarkup(createElement(StudioScreen as any, { ...studioProps(), ...(studioBackup ? { studioBackup } : {}) }));

describe("SB-UI web", () => {
  it("SB-UI-01 既定表示に見出し・説明・安心メッセージがある", () => {
    const markup = markupOf(binding());
    for (const text of [TITLE, DESCRIPTION, PRIVACY_NOTE, ASSET_NOTE]) expect(markup).toContain(text);
    const sections = [...markup.matchAll(/<section\b[^>]*>/g)]
      .filter((match) => match[0].includes(`aria-label="${TITLE}"`));
    expect(sections).toHaveLength(1);
  });

  it("SB-UI-02 必要な操作要素がそろっている", () => {
    const all = tree(binding());
    for (const id of ["download", "copy", "input", "file", "preview"]) expect(allById(all, id), id).toHaveLength(1);
    for (const id of ["apply", "cancel", "undo"]) expect(allById(all, id), id).toHaveLength(0);
    const file = byId(all, "file");
    expect(file.props.type).toBe("file");
    expect(file.props.accept).toContain(".json");
  });

  it("SB-UI-03 クラスは studio-backup- 接頭辞だけを使う", () => {
    for (const studioBackup of [binding(), previewed(), applied()]) {
      const markup = markupOf(studioBackup);
      const tokens = [...markup.matchAll(/\sclass="([^"]*)"/g)].flatMap((match) => match[1].split(/\s+/).filter(Boolean));
      expect(tokens.length).toBeGreaterThan(0);
      for (const token of tokens) expect(token.startsWith("studio-backup-"), token).toBe(true);
      expect(markup).not.toContain("<select");
      expect(markup).not.toContain('type="range"');
    }
  });

  it("SB-UI-04 ダウンロードは書き出して転送し結果を通知する", async () => {
    const studioBackup = binding();
    const transfer = makeTransfer();
    await click(tree(studioBackup, transfer), "download");
    expect(studioBackup.onExport).toHaveBeenCalledTimes(1);
    expect(transfer.download).toHaveBeenCalledTimes(1);
    expect(transfer.download).toHaveBeenCalledWith("J", "f.json");
    expect(studioBackup.onTransferReport).toHaveBeenCalledWith("downloaded");
  });

  it("SB-UI-05 ダウンロード失敗を通知する", async () => {
    const studioBackup = binding();
    const transfer = makeTransfer();
    transfer.download = vi.fn(() => { throw new Error("blocked"); });
    await click(tree(studioBackup, transfer), "download");
    expect(studioBackup.onTransferReport).toHaveBeenCalledWith("download-failed");
  });

  it("SB-UI-06 コピーは成功と失敗を通知する", async () => {
    for (const [copy, notice] of [
      [() => Promise.resolve(), "copied"],
      [() => Promise.reject(new Error("denied")), "copy-failed"]
    ] as const) {
      const studioBackup = binding();
      const transfer = { ...makeTransfer(), copy: vi.fn(copy) };
      await click(tree(studioBackup, transfer), "copy");
      expect(transfer.copy).toHaveBeenCalledTimes(1);
      expect(transfer.copy).toHaveBeenCalledWith("J");
      expect(studioBackup.onTransferReport).toHaveBeenCalledWith(notice);
    }
  });

  it("SB-UI-07 書き出し失敗時は転送しない", async () => {
    const studioBackup = binding();
    studioBackup.onExport = vi.fn(() => ({ ok: false, code: "export-too-large", message: "x" }));
    const transfer = makeTransfer();
    const all = tree(studioBackup, transfer);
    await click(all, "download");
    await click(all, "copy");
    expect(transfer.download).not.toHaveBeenCalled();
    expect(transfer.copy).not.toHaveBeenCalled();
    expect(studioBackup.onTransferReport).not.toHaveBeenCalled();
  });

  it("SB-UI-08 テキスト入力をバインディングへ渡す", () => {
    const studioBackup = binding({ draftText: "draft" });
    const input = byId(tree(studioBackup), "input");
    expect(input.props.value).toBe("draft");
    expect(input.props.spellCheck).toBe(false);
    input.props.onChange(event({ value: "abc" }));
    expect(studioBackup.onDraftTextChange).toHaveBeenCalledWith("abc");
  });

  it("SB-UI-09 ファイル選択を読み込んでドラフトにする", async () => {
    const studioBackup = binding();
    const file = { size: 10, text: () => Promise.resolve("{}") };
    await byId(tree(studioBackup), "file").props.onChange(event({ files: [file], value: "f.json" }));
    await flush();
    expect(studioBackup.onDraftTextChange).toHaveBeenCalledWith("{}");
  });

  it("SB-UI-10 大きすぎるファイルと読み込み失敗を拒否する", async () => {
    const large = binding();
    const text = vi.fn(() => Promise.resolve("{}"));
    await byId(tree(large), "file").props.onChange(
      event({ files: [{ size: 524_288 * 4 + 1, text }], value: "f.json" })
    );
    await flush();
    expect(large.onRejectFile).toHaveBeenCalledWith("too-large");
    expect(text).not.toHaveBeenCalled();

    const broken = binding();
    await byId(tree(broken), "file").props.onChange(
      event({ files: [{ size: 10, text: () => Promise.reject(new Error("read")) }], value: "f.json" })
    );
    await flush();
    expect(broken.onRejectFile).toHaveBeenCalledWith("file-read-failed");
  });

  it("SB-UI-11 内容を確認ボタン", async () => {
    const filled = binding({ draftText: "x" });
    await click(tree(filled), "preview");
    expect(filled.onPreview).toHaveBeenCalledTimes(1);
    expect(byId(tree(binding({ draftText: "" })), "preview").props.disabled).toBe(true);
  });

  it("SB-UI-12 プレビューに要約と警告を表示する", () => {
    const studioBackup = previewed();
    const markup = markupOf(studioBackup);
    expect(markup).toContain("復元内容の確認");
    for (const [label, value] of SUMMARY) {
      expect(markup).toContain(label);
      expect(markup).toContain(value);
    }
    for (const warning of WARNINGS) expect(markup).toContain(warning);
    expect(markup).toContain(KEEP_NOTE);
    const all = tree(studioBackup);
    expect(textOf(byId(all, "apply").props.children)).toBe("このバックアップを復元");
    expect(allById(all, "cancel")).toHaveLength(1);
  });

  it("SB-UI-13 復元とキャンセルのボタン", async () => {
    const studioBackup = previewed();
    const all = tree(studioBackup);
    await click(all, "apply");
    await click(all, "cancel");
    expect(studioBackup.onApply).toHaveBeenCalledTimes(1);
    expect(studioBackup.onCancelPreview).toHaveBeenCalledTimes(1);
  });

  it("SB-UI-14 復元後に Undo ボタンと説明を表示する", async () => {
    const studioBackup = binding({ canUndo: true, notice: "restored" });
    const all = tree(studioBackup);
    expect(textOf(byId(all, "undo").props.children)).toBe("直前の状態に戻す");
    expect(markupOf(studioBackup)).toContain(UNDO_HINT);
    expect(all.filter((host) => host.props.role === "status").map((host) => textOf(host.props.children)))
      .toContain(RESTORED);
    await click(all, "undo");
    expect(studioBackup.onUndo).toHaveBeenCalledTimes(1);
  });

  it("SB-UI-15 エラーは alert として表示する", () => {
    const all = tree(binding({ error: { code: "checksum-mismatch", message: CHECKSUM_MESSAGE } }));
    expect(all.filter((host) => host.props.role === "alert").map((host) => textOf(host.props.children)))
      .toContain(CHECKSUM_MESSAGE);
  });

  it("SB-UI-16 ロック中は全操作を無効にして理由を表示する", async () => {
    const studioBackup = previewed({ canUndo: true }, "stream-active");
    const transfer = makeTransfer();
    const markup = markupOf(studioBackup, transfer);
    const buttons = ["download", "copy", "preview", "apply", "undo"];
    for (const id of buttons) {
      const tag = tagById(markup, id);
      expect(isDisabled(tag), id).toBe(true);
      expect(tag, id).toContain('aria-disabled="true"');
    }
    for (const id of ["input", "file"]) expect(isDisabled(tagById(markup, id)), id).toBe(true);
    expect(markup).toContain(STREAM_ACTIVE);
    const all = tree(studioBackup, transfer);
    for (const id of buttons) await click(all, id);
    for (const name of [
      "onDraftTextChange", "onExport", "onPreview", "onApply", "onUndo", "onCancelPreview",
      "onTransferReport", "onRejectFile"
    ]) {
      expect(studioBackup[name], name).not.toHaveBeenCalled();
    }
    expect(transfer.download).not.toHaveBeenCalled();
    expect(transfer.copy).not.toHaveBeenCalled();
  });

  it("SB-UI-17 JSON の中身を画面に展開しない", async () => {
    const studioBackup = binding({ draftText: "" });
    studioBackup.onExport = vi.fn(() => ({
      ok: true, json: "JSON_NEEDLE", fileName: "f.json", envelope: {}, strippedLocalAssetCount: 0
    }));
    const transfer = makeTransfer();
    await click(tree(studioBackup, transfer), "download");
    expect(transfer.download).toHaveBeenCalledWith("JSON_NEEDLE", "f.json");
    expect(markupOf(studioBackup, transfer)).not.toContain("JSON_NEEDLE");
  });

  it("SB-UI-18 StudioScreen は prop があるときだけパネルを描画する", () => {
    expect(renderStudio()).not.toContain("studio-backup-panel");
    const markup = renderStudio(binding());
    expect(count(markup, "studio-backup-panel")).toBe(1);
    const inspector = markup.indexOf('aria-label="インスペクターと設定"');
    expect(inspector).toBeGreaterThanOrEqual(0);
    expect(markup.indexOf("studio-backup-panel")).toBeGreaterThan(inspector);
  });

  it("SB-UI-19 スタイルは接頭辞つきで横溢れを防ぐ", () => {
    const css = read("../styles.css").replace(/\/\*[\s\S]*?\*\//g, "");
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .map((match) => ({ selector: match[1].split(";").pop()!.trim(), body: match[2] }))
      .filter((rule) => rule.selector.includes("studio-backup"));
    for (const name of [".studio-backup-panel", ".studio-backup-input", ".studio-backup-summary"]) {
      expect(rules.some((rule) => rule.selector.includes(name)), name).toBe(true);
    }
    for (const rule of rules) {
      for (const selector of rule.selector.split(",")) {
        expect(selector.trim().startsWith(".studio-backup-"), selector).toBe(true);
      }
    }
    const bodies = rules.map((rule) => rule.body).join("\n");
    expect(bodies).toMatch(/overflow-wrap\s*:\s*anywhere/);
    expect(bodies).toMatch(/min-height\s*:\s*44px/);
  });

  it("SB-UI-20 Web パネルはフックを使わない", () => {
    expect(read("./StudioBackupPanel.tsx")).not.toMatch(/\buse[A-Z]\w*\(/);
  });
});
