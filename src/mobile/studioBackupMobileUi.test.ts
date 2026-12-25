// S7 independent acceptance tests (Feature 5 SPEC §6.4, Mobile UI). Locked before implementation.
import { readFileSync } from "node:fs";
import { createElement, isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StudioBackupPanel } from "../screens/StudioBackupPanel";
import { MobileStudioBackupPanel } from "./MobileStudioBackupPanel";

const share = vi.hoisted(() => vi.fn());

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Share: { share, dismissedAction: "dismissedAction", sharedAction: "sharedAction" },
  StyleSheet: { create: <T>(styles: T) => styles, hairlineWidth: 1 },
  Text: "Text",
  TextInput: "TextInput",
  View: "View"
}));

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const TITLE = "スタジオ設定バックアップ";
const DESCRIPTION = "シーンと配信プロファイルを JSON に書き出し、別の端末や再インストール後に復元できます。";
const PRIVACY_NOTE = "ストリームキー・Discord Webhook URL・OAuth 認証情報・端末内のファイルパスはバックアップに含まれません。";
const ASSET_NOTE = "画像・モデル・カスタム音声などのファイル本体は含まれません。";
const PRIVACY_SHIELD_LOCK = "Privacy Shield シーンの表示中は使用できません。";
const RESTORED = "バックアップを復元しました。問題があれば「直前の状態に戻す」で元に戻せます。";
const TOO_LARGE = "バックアップが大きすぎます（上限 512 KiB）。";
const UNDO = "直前の状態に戻す";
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

interface Host {
  type: string;
  props: Record<string, any>;
  children: Array<Host | string>;
}
const resolve = (node: unknown): Array<Host | string> => {
  if (typeof node === "string" || typeof node === "number") return [String(node)];
  if (Array.isArray(node)) return node.flatMap(resolve);
  if (!isValidElement<Record<string, any>>(node)) return [];
  const type = node.type as any;
  const props = node.props as Record<string, any>;
  if (typeof type === "string") return [{ type, props, children: resolve(props.children) }];
  if (typeof type === "function") return resolve(type(props));
  return resolve(props.children);
};
const hosts = (nodes: Array<Host | string>): Host[] =>
  nodes.flatMap((node) => typeof node === "string" ? [] : [node, ...hosts(node.children)]);
const textOf = (node: Host | string): string =>
  typeof node === "string" ? node : node.children.map(textOf).join("");

const render = (studioBackup: any) => hosts(resolve((MobileStudioBackupPanel as any)({ studioBackup })));
const texts = (all: Host[]) => all.filter((host) => host.type === "Text").map(textOf);
const pressables = (all: Host[]) => all.filter((host) => host.type === "Pressable");
const allById = (all: Host[], id: string) => all.filter((host) => host.props.testID === `studio-backup-${id}`);
const byId = (all: Host[], id: string) => {
  const found = allById(all, id);
  expect(found, id).toHaveLength(1);
  return found[0];
};
const flush = () => new Promise((done) => setTimeout(done, 0));
const press = async (all: Host[], id: string) => {
  await byId(all, id).props.onPress?.();
  await flush();
};
const flattenStyle = (style: unknown): Record<string, any> => {
  if (typeof style === "function") return flattenStyle(style({ pressed: false }));
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flattenStyle));
  return (style ?? {}) as Record<string, any>;
};
const importClauses = (source: string, module: string) =>
  [...source.matchAll(new RegExp(`^import\\s+([^;]*?)\\s+from\\s+["']${module}["']`, "gm"))]
    .map((match) => match[1])
    .filter((clause) => !clause.startsWith("type "));
const namedValues = (clause: string) =>
  clause.slice(1, clause.lastIndexOf("}")).split(",")
    .map((name) => name.trim())
    .filter((name) => name && !name.startsWith("type "));

beforeEach(() => {
  share.mockReset();
  share.mockResolvedValue({ action: "sharedAction" });
});

describe("SB-UI mobile", () => {
  it("SB-UI-30 MobileStudioScreen の react import 行は不変", () => {
    expect(read("./MobileStudioScreen.tsx")).toContain(
      'import { useEffect, useLayoutEffect, useRef, useState, type ComponentRef, type ReactNode, type Ref } from "react";'
    );
  });

  it("SB-UI-31 MobileStudioScreen にフックを追加していない", () => {
    const source = read("./MobileStudioScreen.tsx");
    const start = source.indexOf("export const MobileStudioScreen");
    const end = source.indexOf("const MobileAvatarRigQualityPanel");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const hookCalls = (text: string) => text.match(/use(?:State|Ref|Effect|LayoutEffect)\(/g)?.length ?? 0;
    expect(hookCalls(source.slice(start, end))).toBe(32);
    expect(hookCalls(source)).toBe(47);
  });

  it("SB-UI-32 MobileStudioScreen はパネルを条件付きで 1 箇所描画する", () => {
    const source = read("./MobileStudioScreen.tsx");
    expect(source).toContain('import { MobileStudioBackupPanel } from "./MobileStudioBackupPanel";');
    expect(source.match(/<MobileStudioBackupPanel\b/g)).toHaveLength(1);
    expect(source).toMatch(/studioBackup\s*&&\s*\(?\s*<MobileStudioBackupPanel\b/);
  });

  it("SB-UI-33 Mobile パネルの import は許可リスト内", () => {
    const source = read("./MobileStudioBackupPanel.tsx");
    const allowed = ["Pressable", "Share", "StyleSheet", "Text", "TextInput", "View"];
    const native = importClauses(source, "react-native");
    expect(native.length).toBeGreaterThan(0);
    for (const clause of native) {
      expect(clause.startsWith("{"), clause).toBe(true);
      for (const name of namedValues(clause)) expect(allowed).toContain(name);
    }
    const reactValues = importClauses(source, "react")
      .flatMap((clause) => clause.startsWith("{") ? namedValues(clause) : [clause]);
    expect(reactValues).toEqual([]);
    expect(source).not.toContain("Modal");
    expect(source).not.toContain("Alert");
    expect(source).not.toMatch(/\buse[A-Z]\w*\(/);
  });

  it("SB-UI-34 既定表示に見出し・説明・安心メッセージがある", () => {
    const all = render(binding());
    const heading = all.filter((host) => host.type === "Text" && textOf(host) === TITLE);
    expect(heading).toHaveLength(1);
    expect(heading[0].props.accessibilityRole).toBe("header");
    for (const text of [DESCRIPTION, PRIVACY_NOTE, ASSET_NOTE]) expect(texts(all)).toContain(text);
    for (const id of ["share", "input", "preview"]) expect(allById(all, id), id).toHaveLength(1);
    for (const id of ["apply", "cancel", "undo"]) expect(allById(all, id), id).toHaveLength(0);
  });

  it("SB-UI-35 共有は書き出した JSON を Share.share に渡す", async () => {
    const studioBackup = binding();
    await press(render(studioBackup), "share");
    expect(share).toHaveBeenCalledTimes(1);
    expect(share.mock.calls[0][0].message).toBe("J");
    expect(studioBackup.onTransferReport).toHaveBeenCalledWith("shared");
  });

  it("SB-UI-36 共有のキャンセルと失敗を通知する", async () => {
    const dismissed = binding();
    share.mockResolvedValueOnce({ action: "dismissedAction" });
    await press(render(dismissed), "share");
    expect(dismissed.onTransferReport).toHaveBeenCalledWith("share-dismissed");

    const failed = binding();
    share.mockRejectedValueOnce(new Error("share"));
    await press(render(failed), "share");
    expect(failed.onTransferReport).toHaveBeenCalledWith("share-failed");
  });

  it("SB-UI-37 書き出し失敗時は共有しない", async () => {
    const studioBackup = binding();
    studioBackup.onExport = vi.fn(() => ({ ok: false, code: "export-too-large", message: "x" }));
    await press(render(studioBackup), "share");
    expect(share).not.toHaveBeenCalled();
  });

  it("SB-UI-38 入力欄の設定", () => {
    const studioBackup = binding({ draftText: "draft" });
    const input = byId(render(studioBackup), "input");
    expect(input.type).toBe("TextInput");
    expect(input.props).toMatchObject({
      multiline: true, autoCapitalize: "none", autoCorrect: false, value: "draft",
      maxLength: 524_289, accessibilityLabel: "バックアップ JSON"
    });
    input.props.onChangeText("abc");
    expect(studioBackup.onDraftTextChange).toHaveBeenCalledWith("abc");
  });

  it("SB-UI-39 プレビューと復元の流れ", async () => {
    const studioBackup = previewed();
    const all = render(studioBackup);
    for (const [label, value] of SUMMARY) expect(texts(all)).toContain(`${label}: ${value}`);
    for (const warning of WARNINGS) expect(texts(all)).toContain(warning);
    expect(texts(all)).toContain(KEEP_NOTE);
    const apply = byId(all, "apply");
    expect(textOf(apply)).toBe("復元を適用");
    expect(apply.props.accessibilityLabel).toBe("復元を適用");
    await press(all, "apply");
    await press(all, "cancel");
    expect(studioBackup.onApply).toHaveBeenCalledTimes(1);
    expect(studioBackup.onCancelPreview).toHaveBeenCalledTimes(1);
  });

  it("SB-UI-40 復元後の Undo", async () => {
    const studioBackup = binding({ canUndo: true, notice: "restored" });
    const all = render(studioBackup);
    const undo = byId(all, "undo");
    expect(textOf(undo)).toBe(UNDO);
    expect(undo.props.accessibilityLabel).toBe(UNDO);
    expect(all.filter((host) => host.type === "Text" && host.props.accessibilityLiveRegion === "polite").map(textOf))
      .toContain(RESTORED);
    await press(all, "undo");
    expect(studioBackup.onUndo).toHaveBeenCalledTimes(1);
  });

  it("SB-UI-41 すべての Pressable が 44 以上の高さとボタン属性を持つ", () => {
    for (const studioBackup of [binding(), previewed(), applied(), previewed({ canUndo: true }, "privacy-shield")]) {
      const found = pressables(render(studioBackup));
      expect(found.length).toBeGreaterThan(0);
      for (const pressable of found) {
        expect(Number(flattenStyle(pressable.props.style).minHeight), textOf(pressable)).toBeGreaterThanOrEqual(44);
        expect(pressable.props.accessibilityRole, textOf(pressable)).toBe("button");
        expect(typeof pressable.props.accessibilityLabel).toBe("string");
        expect(pressable.props.accessibilityLabel.length).toBeGreaterThan(0);
      }
    }
  });

  it("SB-UI-42 ロック中は全操作を無効にして理由を表示する", () => {
    const all = render(previewed({ canUndo: true }, "privacy-shield"));
    const found = pressables(all);
    for (const id of ["share", "preview", "apply", "cancel", "undo"]) expect(allById(all, id), id).toHaveLength(1);
    for (const pressable of found) {
      expect(pressable.props.disabled, textOf(pressable)).toBe(true);
      expect(pressable.props.accessibilityState?.disabled, textOf(pressable)).toBe(true);
    }
    expect(byId(all, "input").props.editable).toBe(false);
    expect(texts(all)).toContain(PRIVACY_SHIELD_LOCK);
  });

  it("SB-UI-43 エラーは alert として表示する", () => {
    const all = render(binding({ error: { code: "too-large", message: TOO_LARGE } }));
    expect(all.filter((host) => host.type === "Text" && host.props.accessibilityRole === "alert").map(textOf))
      .toContain(TOO_LARGE);
  });

  it("SB-UI-44 Web と Mobile は同じ文言を表示する", () => {
    const studioBackup = previewed({ canUndo: true });
    const web = renderToStaticMarkup(createElement(StudioBackupPanel as any, { studioBackup }));
    const mobile = texts(render(studioBackup)).join("\n");
    for (const text of [...SUMMARY.map(([, value]) => value), ...WARNINGS, KEEP_NOTE, PRIVACY_NOTE, UNDO]) {
      expect(web).toContain(text);
      expect(mobile).toContain(text);
    }
  });
});
