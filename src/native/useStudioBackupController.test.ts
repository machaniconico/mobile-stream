// S7 independent acceptance tests (Feature 5 SPEC §6.2). Locked before implementation.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createDefaultStudioProfile } from "../domain/profiles";
import { createStudioBackup, createStudioBackupImportPreview, parseStudioBackup } from "../domain/studioBackup";
import {
  createStudioBackupController,
  createStudioBackupViewModel,
  resolveStudioBackupLock,
  studioBackupCopy
} from "./useStudioBackupController";

// @ts-ignore -- 既存 domain export を定義ファイルに依存せず名前で解決する (Vite の import.meta.glob)
const domainModules = import.meta.glob(["../domain/*.ts", "!../domain/*.test.ts"], { eager: true }) as Record<string, Record<string, unknown>>;
const pick = <T = any>(name: string): T => {
  for (const module of Object.values(domainModules)) {
    if (name in module) return module[name] as T;
  }
  throw new Error(`domain export not found: ${name}`);
};
const createDefaultSceneCollection = pick("createDefaultSceneCollection");
const createSource = pick("createSource");
const createDestinationFromPreset = pick("createDestinationFromPreset");

const STREAM_KEY = ["abcd", "efgh", "ijkl", "mnop", "qrst"].join("-");
const WEBHOOK_TOKEN = ["abcdefghij", "klmnopqrst", "uvwxyzABCD", "EFGHIJ", "0123456789"].join("");
const WEBHOOK = "https://discord.com/api/webhooks/" + "123456789" + "012345678" + "/" + WEBHOOK_TOKEN;
const NOW = Date.UTC(2026, 11, 25, 3, 4, 5, 678);

const lockMessages: Record<string, string> = {
  "not-ready": "設定の読み込みが完了するまでお待ちください。",
  "stream-active": "配信中・準備中は使用できません。配信を停止してから操作してください。",
  "privacy-shield": "Privacy Shield シーンの表示中は使用できません。",
  "operation-pending": "別の操作が完了するまでお待ちください。"
};
const lockedEnvironments: Array<[Record<string, unknown>, string]> = [
  [{ ready: false, streamStatus: "live" }, "not-ready"],
  [{ streamStatus: "live", privacyShieldSceneActive: true }, "stream-active"],
  [{ privacyShieldSceneActive: true, operationPending: true }, "privacy-shield"],
  [{ operationPending: true }, "operation-pending"]
];

const defaults = (): any => ({
  sceneCollection: createDefaultSceneCollection(),
  profile: createDefaultStudioProfile()
});
const withSecrets = (profile: any): any => ({
  ...profile,
  destination: { ...profile.destination, streamKey: STREAM_KEY },
  streamAnnouncement: { ...profile.streamAnnouncement, discordWebhookUrl: WEBHOOK, autoPostEnabled: true }
});
const defaultEnvironment = (): any => ({
  streamStatus: "idle", operationPending: false, privacyShieldSceneActive: false, ready: true
});
const jsonOf = (state: any): string => {
  const result = createStudioBackup({ ...state, now: NOW }) as any;
  expect(result.ok).toBe(true);
  return result.json;
};
const validJson = () => jsonOf(defaults());

const harness = (options: { isMutationAllowed?: () => boolean; current?: any; commit?: any } = {}) => {
  const world = { current: options.current ?? defaults(), env: defaultEnvironment() };
  const commit = options.commit ?? vi.fn((next: any) => { world.current = next; });
  const onStateChange = vi.fn();
  const controller = createStudioBackupController({
    getCurrent: () => world.current,
    getEnvironment: () => world.env,
    ...(options.isMutationAllowed ? { isMutationAllowed: options.isMutationAllowed } : {}),
    commit,
    now: () => NOW,
    onStateChange
  } as any) as any;
  const lock = (patch: Record<string, unknown>) => { world.env = { ...defaultEnvironment(), ...patch }; };
  const previewValid = () => {
    controller.setDraftText(validJson());
    controller.previewImport();
  };
  const applyValid = () => {
    previewValid();
    expect(controller.applyImport()).toBe(true);
  };
  return { world, commit, onStateChange, controller, lock, previewValid, applyValid };
};

const initialState = () => ({
  draftText: "", phase: "idle", preview: null, error: null, notice: null,
  exportedStrippedLocalAssetCount: null, canUndo: false
});
const viewBinding = (state: Record<string, unknown> = {}, lockReason: string | null = null): any => ({
  state: { ...initialState(), ...state },
  lockReason,
  onDraftTextChange: vi.fn(), onExport: vi.fn(), onPreview: vi.fn(), onApply: vi.fn(), onUndo: vi.fn(),
  onCancelPreview: vi.fn(), onTransferReport: vi.fn(), onRejectFile: vi.fn()
});
const view = (state: Record<string, unknown> = {}, lockReason: string | null = null): any =>
  createStudioBackupViewModel(viewBinding(state, lockReason));

const previewOf = (exported: any, current: any = defaults()): any => {
  const parsed = parseStudioBackup(jsonOf(exported)) as any;
  expect(parsed.ok).toBe(true);
  return createStudioBackupImportPreview(parsed.backup, current);
};
const defaultQualityState = () => {
  const state = defaults();
  state.profile.quality = { ...pick<any[]>("qualityProfiles")[0] };
  return state;
};
const previewState = (preview: any) => ({ phase: "previewed", preview });

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const count = (text: string, needle: string) => text.split(needle).length - 1;

describe("SB-CTRL state machine", () => {
  it("SB-CTRL-01 初期状態", () => {
    expect(harness().controller.getState()).toEqual(initialState());
  });

  it("SB-CTRL-02 ロック理由の優先順位", () => {
    expect(resolveStudioBackupLock(defaultEnvironment())).toBeNull();
    for (const [patch, reason] of lockedEnvironments) {
      expect(resolveStudioBackupLock({ ...defaultEnvironment(), ...patch }), reason).toBe(reason);
    }
  });

  it("SB-CTRL-03 idle 以外の全ステータスでロックする", () => {
    for (const streamStatus of ["preparing", "live", "reconnecting", "stopping", "failed"]) {
      expect(resolveStudioBackupLock({ ...defaultEnvironment(), streamStatus }), streamStatus).toBe("stream-active");
    }
  });

  it("SB-CTRL-04 エクスポート成功", () => {
    const current = defaults();
    current.profile = withSecrets(current.profile);
    const { controller, commit } = harness({ current });
    const result = controller.exportBackup();
    expect(result.ok).toBe(true);
    expect(result.json).not.toContain(STREAM_KEY);
    expect(controller.getState().exportedStrippedLocalAssetCount).toBe(0);
    expect(controller.getState().error).toBeNull();
    expect(commit).not.toHaveBeenCalled();
  });

  it("SB-CTRL-05 エクスポートはロック中に実行しない", () => {
    for (const [patch, reason] of lockedEnvironments) {
      const { controller, lock } = harness();
      lock(patch);
      expect(controller.exportBackup()).toMatchObject({ ok: false, code: reason });
      expect(controller.getState().error).toEqual({ code: reason, message: lockMessages[reason] });
      expect(controller.getState().exportedStrippedLocalAssetCount).toBeNull();
    }
  });

  it("SB-CTRL-06 プレビュー成功", () => {
    const { controller, commit, previewValid } = harness();
    previewValid();
    expect(controller.getState().phase).toBe("previewed");
    expect(controller.getState().preview.sceneCount).toBe(4);
    expect(controller.getState().error).toBeNull();
    expect(commit).not.toHaveBeenCalled();
  });

  it("SB-CTRL-07 プレビュー失敗は状態を変えない", () => {
    const { controller, commit, world } = harness();
    const before = world.current;
    controller.setDraftText("{");
    controller.previewImport();
    expect(controller.getState().phase).toBe("idle");
    expect(controller.getState().preview).toBeNull();
    expect(controller.getState().error.code).toBe("invalid-json");
    expect(commit).not.toHaveBeenCalled();
    expect(world.current).toBe(before);
  });

  it("SB-CTRL-08 プレビューはロック中に実行しない", () => {
    for (const [patch, reason] of lockedEnvironments) {
      const { controller, lock, previewValid } = harness();
      lock(patch);
      previewValid();
      expect(controller.getState().phase, reason).toBe("idle");
      expect(controller.getState().error.code).toBe(reason);
    }
  });

  it("SB-CTRL-09 適用は commit を 1 回呼び Undo を有効にする", () => {
    const { controller, commit, previewValid } = harness();
    previewValid();
    expect(controller.applyImport()).toBe(true);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit.mock.calls[0][1]).toBe("import");
    expect(controller.getState()).toMatchObject({
      phase: "applied", canUndo: true, notice: "restored", draftText: ""
    });
  });

  it("SB-CTRL-10 プレビュー前の適用は何もしない", () => {
    const { controller, commit } = harness();
    expect(controller.applyImport()).toBe(false);
    controller.setDraftText(validJson());
    expect(controller.applyImport()).toBe(false);
    expect(commit).not.toHaveBeenCalled();
  });

  it("SB-CTRL-11 適用はロック中に commit しない", () => {
    for (const [patch, reason] of lockedEnvironments) {
      const { controller, commit, lock, previewValid } = harness();
      previewValid();
      lock(patch);
      expect(controller.applyImport(), reason).toBe(false);
      expect(commit).not.toHaveBeenCalled();
      expect(controller.getState().phase).toBe("previewed");
      expect(controller.getState().error.code).toBe(reason);
    }
  });

  it("SB-CTRL-12 isMutationAllowed が偽なら commit しない", () => {
    const blocked = harness({ isMutationAllowed: () => false });
    blocked.previewValid();
    expect(blocked.controller.applyImport()).toBe(false);
    expect(blocked.commit).not.toHaveBeenCalled();
    expect(blocked.controller.getState().error.code).toBe("operation-pending");
    expect(blocked.controller.exportBackup()).toMatchObject({ ok: false, code: "operation-pending" });

    let allowed = true;
    const later = harness({ isMutationAllowed: () => allowed });
    later.previewValid();
    allowed = false;
    expect(later.controller.applyImport()).toBe(false);
    expect(later.commit).not.toHaveBeenCalled();
    expect(later.controller.getState().error.code).toBe("operation-pending");
  });

  it("SB-CTRL-13 適用は実行時点の現在状態を使う", () => {
    const { controller, commit, world, previewValid } = harness();
    previewValid();
    world.current = {
      ...world.current,
      profile: { ...world.current.profile, destination: { ...world.current.profile.destination, streamKey: STREAM_KEY } }
    };
    expect(controller.applyImport()).toBe(true);
    expect(commit.mock.calls[0][0].profile.destination.streamKey).toBe(STREAM_KEY);
  });

  it("SB-CTRL-14 Undo は適用直前の状態を commit する", () => {
    const current = defaults();
    current.profile = withSecrets(current.profile);
    const { controller, commit, applyValid } = harness({ current });
    applyValid();
    expect(controller.undo()).toBe(true);
    expect(commit).toHaveBeenCalledTimes(2);
    expect(commit.mock.calls[1][0].sceneCollection).toBe(current.sceneCollection);
    expect(commit.mock.calls[1][0].profile).toBe(current.profile);
    expect(commit.mock.calls[1][1]).toBe("undo");
    expect(controller.getState()).toMatchObject({ canUndo: false, phase: "idle", notice: "undone" });
  });

  it("SB-CTRL-15 Undo は 1 世代だけ保持する", () => {
    const { controller, commit, world, applyValid } = harness();
    applyValid();
    const beforeSecond = world.current;
    const second = defaults();
    second.profile.platformPublishing = { ...second.profile.platformPublishing, title: "Second" };
    controller.setDraftText(jsonOf(second));
    controller.previewImport();
    expect(controller.applyImport()).toBe(true);
    expect(controller.undo()).toBe(true);
    expect(commit.mock.calls[2][0].sceneCollection).toBe(beforeSecond.sceneCollection);
    expect(commit.mock.calls[2][0].profile).toBe(beforeSecond.profile);
    expect(controller.undo()).toBe(false);
    expect(commit).toHaveBeenCalledTimes(3);
  });

  it("SB-CTRL-16 スナップショットなしの Undo は何もしない", () => {
    const { controller, commit } = harness();
    expect(controller.undo()).toBe(false);
    expect(commit).not.toHaveBeenCalled();
  });

  it("SB-CTRL-17 Undo はロック中に commit しない", () => {
    const { controller, commit, lock, applyValid } = harness();
    applyValid();
    lock({ operationPending: true });
    expect(controller.undo()).toBe(false);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(controller.getState().error.code).toBe("operation-pending");
    expect(controller.getState().canUndo).toBe(true);
  });

  it("SB-CTRL-18 配信開始で Undo を無効化する", () => {
    const { controller, commit, lock, applyValid } = harness();
    applyValid();
    lock({ streamStatus: "preparing" });
    controller.syncEnvironment();
    expect(controller.getState().canUndo).toBe(false);
    expect(controller.getState().notice).toBe("undo-expired");
    lock({});
    controller.syncEnvironment();
    expect(controller.undo()).toBe(false);
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it("SB-CTRL-19 Privacy Shield で Undo を無効化する", () => {
    const { controller, lock, applyValid } = harness();
    applyValid();
    lock({ privacyShieldSceneActive: true });
    controller.syncEnvironment();
    expect(controller.getState().canUndo).toBe(false);
    expect(controller.getState().notice).toBe("undo-expired");
  });

  it("SB-CTRL-20 操作待ちと未準備は Undo を破棄しない", () => {
    const { controller, lock, applyValid } = harness();
    applyValid();
    lock({ operationPending: true });
    controller.syncEnvironment();
    expect(controller.getState().canUndo).toBe(true);
    lock({ operationPending: true, ready: false });
    controller.syncEnvironment();
    expect(controller.getState().canUndo).toBe(true);
  });

  it("SB-CTRL-21 ドラフト変更でプレビューを破棄する", () => {
    const { controller, previewValid } = harness();
    previewValid();
    controller.setDraftText(validJson() + " ");
    expect(controller.getState().phase).toBe("idle");
    expect(controller.getState().preview).toBeNull();
    expect(controller.applyImport()).toBe(false);
  });

  it("SB-CTRL-22 ドラフト変更は Undo を保持する", () => {
    const { controller, applyValid } = harness();
    applyValid();
    controller.setDraftText("x");
    expect(controller.getState().canUndo).toBe(true);
  });

  it("SB-CTRL-23 プレビューのキャンセル", () => {
    const { controller, previewValid } = harness();
    previewValid();
    controller.cancelPreview();
    expect(controller.getState().phase).toBe("idle");
    expect(controller.getState().preview).toBeNull();
    expect(controller.getState().draftText).toBe(validJson());
  });

  it("SB-CTRL-24 状態に機密値とスナップショットを載せない", () => {
    const current = defaults();
    current.profile = withSecrets(current.profile);
    const { controller, applyValid } = harness({ current });
    applyValid();
    const json = JSON.stringify(controller.getState());
    expect(json).not.toContain(STREAM_KEY);
    expect(json).not.toContain(WEBHOOK);
    expect(Object.keys(controller.getState()).sort()).toEqual(Object.keys(initialState()).sort());
  });

  it("SB-CTRL-25 転送通知とファイル拒否", () => {
    const { controller } = harness();
    controller.reportTransfer("copied");
    expect(controller.getState().notice).toBe("copied");
    controller.rejectFile("too-large");
    expect(controller.getState().error).toEqual({
      code: "too-large", message: "バックアップが大きすぎます（上限 512 KiB）。"
    });
    controller.rejectFile("file-read-failed");
    expect(controller.getState().error).toEqual({
      code: "file-read-failed", message: "ファイルを読み込めませんでした。"
    });
  });

  it("SB-CTRL-26 commit の例外で Undo を作らない", () => {
    const commit = vi.fn(() => { throw new Error("commit failed"); });
    const { controller, previewValid } = harness({ commit });
    previewValid();
    let result: unknown;
    expect(() => { result = controller.applyImport(); }).not.toThrow();
    expect(result).toBe(false);
    expect(controller.getState().canUndo).toBe(false);
    expect(controller.getState().error).not.toBeNull();
  });

  it("SB-CTRL-27 変化があったときだけ通知する", () => {
    const { controller, onStateChange } = harness();
    controller.setDraftText("a");
    controller.setDraftText("a");
    expect(onStateChange).toHaveBeenCalledTimes(1);
  });

  it("SB-CTRL-28 長すぎるドラフトを抱え込まない", () => {
    const { controller } = harness();
    controller.setDraftText("a".repeat(600_000));
    controller.previewImport();
    expect(controller.getState().draftText.length).toBeLessThanOrEqual(524_289);
    expect(controller.getState().error.code).toBe("too-large");
  });

  it("SB-CTRL-29 一連の流れで機密値が出力に現れない", () => {
    const current = defaults();
    current.profile = withSecrets(current.profile);
    current.profile.avatar = { ...current.profile.avatar, assetPath: "/Users/alice/avatar" };
    current.sceneCollection.scenes[0].sources.push({
      ...createSource("image"), id: "source-local", uri: "file:///Users/alice/a.png"
    });
    const exported = harness({ current }).controller.exportBackup();
    expect(exported.ok).toBe(true);
    for (const needle of [STREAM_KEY, WEBHOOK, "alice"]) expect(exported.json).not.toContain(needle);

    const target = harness();
    target.controller.setDraftText(exported.json);
    target.controller.previewImport();
    expect(target.controller.applyImport()).toBe(true);
    expect(target.world.current.profile.destination.streamKey).toBe("");
    expect(exported.strippedLocalAssetCount).toBe(2);
    expect(target.controller.getState().preview.unresolvedLocalAssetCount).toBe(exported.strippedLocalAssetCount);
  });
});

describe("SB-CTRL view model", () => {
  it("SB-CTRL-30 既定状態のビューモデル", () => {
    expect(view()).toMatchObject({
      locked: false, exportDisabled: false, previewDisabled: true, previewVisible: false, undoVisible: false,
      summaryRows: [], statusText: null, errorText: null, lockText: null
    });
  });

  it("SB-CTRL-31 ロック中はすべて無効", () => {
    const state = { ...previewState(previewOf(defaults())), draftText: "x", canUndo: true };
    for (const [reason, message] of Object.entries(lockMessages)) {
      expect(view(state, reason), reason).toMatchObject({
        locked: true, exportDisabled: true, inputDisabled: true, previewDisabled: true,
        applyDisabled: true, undoDisabled: true, lockText: message
      });
    }
  });

  it("SB-CTRL-32 プレビューの要約行", () => {
    const state = defaultQualityState();
    const quality = state.profile.quality;
    const sources = state.sceneCollection.scenes.reduce((sum: number, scene: any) => sum + scene.sources.length, 0);
    expect(view(previewState(previewOf(state))).summaryRows).toEqual([
      { label: "書き出し日時", value: "2026-12-25 03:04:05 UTC" },
      { label: "シーン数", value: "4" },
      { label: "ソース数（合計）", value: String(sources) },
      { label: "配信先", value: "YouTube Live" },
      { label: "画質", value: `${quality.name}（${quality.width}x${quality.height} / ${quality.fps}fps）` },
      { label: "再設定が必要なローカルアセット", value: "0 件" }
    ]);
  });

  it("SB-CTRL-33 カスタム配信先はホストを併記する", () => {
    const custom = (serverUrl: string, streamKey = "") => {
      const state = defaults();
      state.profile.destination = { ...createDestinationFromPreset("custom-rtmps", ""), serverUrl, streamKey };
      return state;
    };
    const preview = previewOf(
      custom("rtmps://evil.example/live"), custom("rtmps://Ingest.Example.net/live/", STREAM_KEY)
    );
    const row = view(previewState(preview)).summaryRows.find((candidate: any) => candidate.label === "配信先");
    expect(row.value).toBe("Custom RTMPS（evil.example）");
  });

  it("SB-CTRL-34 警告と保持注記の文言", () => {
    const base = previewOf(defaults());
    const all = view(previewState({
      ...base,
      strippedLocalAssetCount: 2, unresolvedLocalAssetCount: 2, streamKeyPreserved: false,
      warnings: ["destination-changed", "stream-key-cleared", "auto-post-disabled", "local-assets-unresolved"]
    }));
    expect(all.warningTexts).toEqual([
      "配信先が現在の設定から変わります。",
      "配信先が変わるため、入力済みのストリームキーは引き継がれません。復元後に再入力してください。",
      "告知テンプレートが変わるため、Discord 自動投稿をオフにします。",
      "ローカルアセット 2 件は復元後に再設定が必要です。"
    ]);
    expect(all.keepNote).toBe("現在の Discord Webhook URL は保持されます。");
    expect(view(previewState({ ...base, streamKeyPreserved: true })).keepNote)
      .toBe("現在のストリームキーと Discord Webhook URL は保持されます。");
    expect(view().keepNote).toBeNull();
  });

  it("SB-CTRL-35 通知とエクスポート注記の文言", () => {
    const notices: Record<string, string> = {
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
    expect(Object.keys(notices)).toHaveLength(10);
    for (const [notice, text] of Object.entries(notices)) expect(view({ notice }).statusText, notice).toBe(text);
    expect(view({ exportedStrippedLocalAssetCount: 0 }).exportNote).toBeNull();
    expect(view({ exportedStrippedLocalAssetCount: 3 }).exportNote)
      .toBe("ローカルアセット 3 件はバックアップに含まれていません。復元後に再設定が必要です。");
  });

  it("SB-CTRL-36 常時表示の文言が verify-ui のロケータと衝突しない", () => {
    const strings = (value: unknown): string[] => {
      if (typeof value === "string") return [value];
      if (!value || typeof value !== "object") return [];
      return Object.values(value).flatMap(strings);
    };
    const values = strings(studioBackupCopy);
    expect(values).toContain("スタジオ設定バックアップ");
    const forbidden = [
      "配信設定", "ライブ字幕", "字幕を表示", "画質プリセット", "メッシュ", "従来方式", "配信開始",
      "言語を適用", "字幕OFF", "要調整", "PNGTuber"
    ];
    expect(forbidden).toHaveLength(11);
    for (const value of values) {
      for (const word of forbidden) expect(value).not.toContain(word);
    }
  });
});

describe("SB-CTRL integration guards", () => {
  const appSource = () => read("../app/App.tsx");
  const mobileSource = () => read("../mobile/MobileApp.tsx");
  const hookCall = (source: string) => {
    const start = source.indexOf("useStudioBackupController(");
    expect(start).toBeGreaterThanOrEqual(0);
    let depth = 0;
    for (let index = source.indexOf("(", start); index < source.length; index += 1) {
      if (source[index] === "(") depth += 1;
      if (source[index] === ")") depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
    throw new Error("unbalanced hook call");
  };

  it("SB-CTRL-40 Privacy Shield ハンドラはバックアップ機能から影響を受けない", () => {
    for (const source of [appSource(), mobileSource()]) {
      const start = source.indexOf("const activatePrivacyShield =");
      const end = source.indexOf("const updatePlatformChatSettings =");
      expect(start).toBeGreaterThanOrEqual(0);
      expect(end).toBeGreaterThan(start);
      expect(source.slice(start, end)).not.toMatch(/backup/i);
    }
  });

  it("SB-CTRL-41 両アプリが同じフックを 1 回ずつ使う", () => {
    for (const source of [appSource(), mobileSource()]) {
      expect(count(source, "useStudioBackupController(")).toBe(1);
      expect(source).toContain("studioBackup={");
    }
    expect(count(read("../mobile/MobileStudioScreen.tsx"), "useStudioBackupController(")).toBe(0);
  });

  it("SB-CTRL-42 環境入力が規定どおり配線されている", () => {
    const web = hookCall(appSource());
    const mobile = hookCall(mobileSource());
    for (const call of [web, mobile]) {
      for (const needle of [
        "streamStatus: snapshot.state.status", "privacyShieldSceneId", "operationPending", "isMutationAllowed"
      ]) {
        expect(call).toContain(needle);
      }
    }
    for (const needle of [
      "sceneLoaded && profileLoaded", "e2ePublishRequest !== null", "e2eProfileActive.current",
      "privacyShieldInFlight.current"
    ]) {
      expect(mobile).toContain(needle);
    }
    expect(web).toContain("ready: true");
  });

  it("SB-CTRL-43 コントローラはログ出力と永続化を行わない", () => {
    const domain = read("../domain/studioBackup.ts");
    for (const source of [domain, read("./useStudioBackupController.ts")]) {
      for (const needle of ["console.", "localStorage", "AsyncStorage", "NativeModules"]) {
        expect(source).not.toContain(needle);
      }
    }
    expect(domain).not.toContain("Date.now(");
    expect(domain).not.toContain("Math.random(");
  });
});
