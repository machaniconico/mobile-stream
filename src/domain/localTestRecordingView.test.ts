// S7 independent acceptance tests (SPEC §5.1, §7.1 TR-VM). Locked before implementation.
// Fixed here where SPEC is silent:
//   named export createLocalTestRecordingViewModel(state, { durationMs, includeMic, micMuted,
//   setupLocked, streamStatus, hasPlaybackSource }). View model field names follow §5.1:
//   title, statusText, startDisabledReason, startDisabled, stopVisible, cancelVisible,
//   discardVisible, exportVisible, visible, durationOptions, durationDisabled,
//   mic { visible, checked, disabled, reason }, elapsedLabel, remainingLabel, progress, clip
//   (null unless ready), notice, stopReasonText, audioNoticeText, privacyNote, fidelityNote,
//   audioScopeNote, playbackUnavailableText, errorText, announcement. Absent texts are null.
// SPEC conflict resolved here: §5.1 defines elapsedLabel with a "/" separator while TR-VM-14 bans "/"
//   in returned strings. elapsedLabel is therefore checked against its exact clock format instead.
import { describe, expect, it } from "vitest";
import type { LocalTestRecordingClip, LocalTestRecordingState } from "./localTestRecording";
import { createLocalTestRecordingViewModel } from "./localTestRecordingView";

type Options = Parameters<typeof createLocalTestRecordingViewModel>[1];
type Status = LocalTestRecordingState["status"];

const STATUSES: Status[] = ["idle", "preparing", "recording", "stopping", "ready", "error"];
const UNSUPPORTED_TEXT = "この環境ではテスト録画を利用できません。";
const LIVE_TEXT = "配信中はテスト録画できません。";
const LOCKED_TEXT = "配信操作の処理中はテスト録画を開始できません。";
const BUSY_TEXT = "テスト録画の処理中です。";

const clip = (overrides: Partial<LocalTestRecordingClip> = {}): LocalTestRecordingClip => ({
  clipId: "tr-a-1", durationMs: 30000, width: 1280, height: 720, fps: 30, videoBitrateKbps: 4000,
  audioBitrateKbps: 160, mimeType: "video/webm", audioIncluded: true, byteLength: 12_582_912,
  createdAt: 0, ...overrides
});

const state = (
  overrides: Partial<LocalTestRecordingState> = {},
  capability: Partial<LocalTestRecordingState["capability"]> = {}
): LocalTestRecordingState => ({
  schemaVersion: 1,
  backend: "mock",
  capability: {
    supported: true, reason: null, audio: "broadcast-mix", playback: "none", export: false, ...capability
  },
  status: "idle",
  requestedDurationMs: 30000,
  elapsedMs: 0,
  recordedBytes: 0,
  maxBytes: 209_715_200,
  clip: overrides.status === "ready" ? clip() : null,
  stopReason: null,
  lastAbortReason: null,
  audioNotice: null,
  lastError: null,
  epoch: 0,
  ...overrides
});

const view = (input: LocalTestRecordingState = state(), options: Partial<Options> = {}) =>
  createLocalTestRecordingViewModel(input, {
    durationMs: 30000,
    includeMic: false,
    micMuted: false,
    setupLocked: false,
    streamStatus: "idle",
    hasPlaybackSource: false,
    ...options
  });

const strings = (value: unknown): string[] => {
  if (typeof value === "string") return [value];
  if (value && typeof value === "object") return Object.values(value).flatMap(strings);
  return [];
};

describe("local test recording view model", () => {
  it("TR-VM-01 gives each status its fixed text", () => {
    const expected: Record<Status, string> = {
      idle: "テスト録画は待機中です。",
      preparing: "テスト録画を準備しています…",
      recording: "テスト録画中です。",
      stopping: "テスト録画を保存しています…",
      ready: "テスト録画を確認できます。",
      error: "テスト録画に失敗しました。"
    };
    for (const status of STATUSES) expect(view(state({ status })).statusText).toBe(expected[status]);
    expect(view().title).toBe("テスト録画");
  });

  it("TR-VM-02 orders the start disabled reasons", () => {
    const unsupported = view(state({}, { supported: false, reason: "native-not-linked" }), {
      streamStatus: "live", setupLocked: true
    });
    expect(unsupported.startDisabledReason).toBe(UNSUPPORTED_TEXT);
    expect(unsupported.startDisabled).toBe(true);
    for (const streamStatus of ["preparing", "live", "reconnecting", "stopping"] as const) {
      expect(view(state(), { streamStatus, setupLocked: true }).startDisabledReason).toBe(LIVE_TEXT);
    }
    expect(view(state(), { setupLocked: true }).startDisabledReason).toBe(LOCKED_TEXT);
    for (const status of ["preparing", "recording", "stopping"] as const) {
      expect(view(state({ status })).startDisabledReason).toBe(BUSY_TEXT);
    }
    for (const streamStatus of ["idle", "failed"] as const) {
      const open = view(state(), { streamStatus });
      expect(open.startDisabledReason).toBeNull();
      expect(open.startDisabled).toBe(false);
    }
  });

  it("TR-VM-03 offers the three duration presets", () => {
    const options = view().durationOptions;
    expect(options).toEqual([
      { ms: 15000, label: "15秒", selected: false },
      { ms: 30000, label: "30秒", selected: true },
      { ms: 60000, label: "60秒", selected: false }
    ]);
    expect(view(state(), { durationMs: 45000 }).durationOptions.some((option) => option.selected)).toBe(false);
    for (const status of STATUSES) {
      expect(view(state({ status })).durationDisabled, status).toBe(
        status === "preparing" || status === "recording" || status === "stopping"
      );
    }
  });

  it("TR-VM-04 formats recording progress", () => {
    const at = (elapsedMs: number, requestedDurationMs = 30000) =>
      view(state({ status: "recording", elapsedMs, requestedDurationMs }));
    expect(at(7400).elapsedLabel).toBe("0:07 / 0:30");
    expect(at(7400).remainingLabel).toBe("残り 23 秒");
    expect(at(7400).progress).toBeCloseTo(0.2467, 4);
    expect(at(30000).remainingLabel).toBe("残り 0 秒");
    expect(at(30000).progress).toBe(1);
    expect(at(61000, 120000).elapsedLabel).toBe("1:01 / 2:00");
  });

  it("TR-VM-05 describes the ready clip", () => {
    expect(view(state({ status: "ready" })).clip).toMatchObject({
      durationLabel: "0:30", resolutionLabel: "1280×720", fpsLabel: "30fps",
      bitrateLabel: "4.0 Mbps", sizeLabel: "12.0 MB", audioBadge: "音声あり"
    });
    expect(view(state({ status: "ready", clip: clip({ audioIncluded: false }) })).clip?.audioBadge).toBe("音声なし");
    expect(view().clip).toBeNull();
  });

  it("TR-VM-06 maps all error codes to fixed text", () => {
    const expected: Record<string, string | null> = {
      "not-supported": UNSUPPORTED_TEXT,
      "stream-active": LIVE_TEXT,
      "operation-busy": LOCKED_TEXT,
      "recording-busy": BUSY_TEXT,
      "invalid-request": "テスト録画を開始できませんでした。",
      "invalid-duration": "録画時間が正しくありません。",
      "not-recording": "録画中ではありません。",
      "clip-missing": "テスト録画が見つかりません。",
      "capture-unavailable": "映像を取得できませんでした。",
      "permission-denied": "画面の取得が許可されませんでした。",
      "storage-full": "空き容量が不足しています。",
      "encoder-failed": "映像の記録に失敗しました。",
      "muxer-failed": "録画ファイルの作成に失敗しました。",
      "empty-recording": "録画データが空でした。",
      "invalid-clip": "録画データを確認できませんでした。",
      "export-failed": "ダウンロードを開始できませんでした。",
      timeout: "テスト録画が時間内に完了しませんでした。",
      "engine-failed": "テスト録画の操作に失敗しました。",
      unknown: "テスト録画で問題が発生しました。",
      cancelled: null,
      "stale-request": null
    };
    expect(Object.keys(expected)).toHaveLength(21);
    const errorText = (code: string) =>
      view(state({ lastError: code as LocalTestRecordingState["lastError"] })).errorText;
    for (const [code, text] of Object.entries(expected)) expect(errorText(code), code).toBe(text);
    expect(errorText("bogus")).toBe("テスト録画で問題が発生しました。");
    expect(view().errorText).toBeNull();
  });

  it("TR-VM-07 explains why a recording was discarded", () => {
    const notice = (lastAbortReason: LocalTestRecordingState["lastAbortReason"]) =>
      view(state({ lastAbortReason })).notice;
    expect(notice("privacy-shield")).toBe("プライバシーシールドによりテスト録画を破棄しました。");
    expect(notice("stream-start")).toBe("配信を開始するためテスト録画を破棄しました。");
    expect(notice("stream-active")).toBe("配信を開始するためテスト録画を破棄しました。");
    for (const reason of ["user", "timeout", "dispose", null] as const) expect(notice(reason)).toBeNull();
  });

  it("TR-VM-08 explains automatic stops and missing audio", () => {
    const ready = (overrides: Partial<LocalTestRecordingState>) => view(state({ status: "ready", ...overrides }));
    expect(ready({ stopReason: "max-duration" }).stopReasonText).toBe("指定した時間に達したため自動で停止しました。");
    expect(ready({ stopReason: "byte-limit" }).stopReasonText).toBe("サイズ上限に達したため自動で停止しました。");
    expect(ready({ stopReason: "user" }).stopReasonText).toBeNull();
    expect(ready({ audioNotice: "mic-unavailable" }).audioNoticeText).toBe(
      "マイクを取得できなかったため、音声なしで録画しました。"
    );
    expect(ready({}).audioNoticeText).toBeNull();
  });

  it("TR-VM-09 toggles controls by status", () => {
    const recording = view(state({ status: "recording" }));
    expect(recording.stopVisible).toBe(true);
    expect(recording.cancelVisible).toBe(true);
    expect(recording.discardVisible).toBe(false);
    const preparing = view(state({ status: "preparing" }));
    expect(preparing.cancelVisible).toBe(true);
    expect(preparing.stopVisible).toBe(false);
    const exportable = view(state({ status: "ready" }, { export: true }));
    expect(exportable.discardVisible).toBe(true);
    expect(exportable.exportVisible).toBe(true);
    expect(view(state({ status: "ready" }, { export: false })).exportVisible).toBe(false);
  });

  it("TR-VM-10 shows backend and audio notes", () => {
    expect(view(state({ backend: "web-media-recorder" })).fidelityNote).toBe(
      "Web 版の録画は簡易合成です。実機の配信映像とは異なります。"
    );
    expect(view().fidelityNote).toBeNull();
    expect(view(state({}, { audio: "mic-opt-in" })).audioScopeNote).toBe("BGM・効果音はこの録画に含まれません。");
    expect(view(state({}, { audio: "none" })).audioScopeNote).toBe("この環境では音声を録画できません。");
    expect(view(state({}, { audio: "broadcast-mix" })).audioScopeNote).toBeNull();
    for (const status of STATUSES) {
      expect(view(state({ status })).privacyNote).toBe("録画はこの端末内にのみ保存され、配信・送信されません。");
    }
  });

  it("TR-VM-11 reflects the mic opt-in and mute state", () => {
    const optIn = state({}, { audio: "mic-opt-in" });
    expect(view(optIn).mic.visible).toBe(true);
    expect(view(optIn, { includeMic: true }).mic.checked).toBe(true);
    const muted = view(optIn, { includeMic: true, micMuted: true }).mic;
    expect(muted.checked).toBe(false);
    expect(muted.disabled).toBe(true);
    expect(muted.reason).toBe("配信ミックスでマイクがミュート中です。");
    expect(view().mic.visible).toBe(false);
  });

  it("TR-VM-12 prioritizes the announcement", () => {
    const both = view(state({ status: "ready", stopReason: "max-duration", lastAbortReason: "privacy-shield" }));
    expect(both.announcement).toBe(both.notice);
    expect(both.notice).not.toBeNull();
    const auto = view(state({ status: "ready", stopReason: "max-duration" }));
    expect(auto.announcement).toBe(auto.stopReasonText);
    expect(auto.stopReasonText).not.toBeNull();
    const plain = view(state({ status: "recording" }));
    expect(plain.announcement).toBe(plain.statusText);
  });

  it("TR-VM-13 reports missing playback and visibility", () => {
    const ready = state({ status: "ready" });
    expect(view(ready, { hasPlaybackSource: false }).playbackUnavailableText).toBe(
      "この環境では再生プレビューを表示できません。"
    );
    expect(view(ready, { hasPlaybackSource: true }).playbackUnavailableText).toBeNull();
    expect(view().visible).toBe(true);
    expect(view(state({}, { supported: false, reason: "native-not-linked" })).visible).toBe(false);
  });

  it("TR-VM-14 returns no paths or URLs", () => {
    for (const status of STATUSES) {
      const model = view(
        state(
          {
            status, backend: "web-media-recorder", elapsedMs: 7000, lastError: "engine-failed",
            stopReason: "byte-limit", audioNotice: "mic-unavailable", lastAbortReason: "stream-start"
          },
          { audio: "mic-opt-in", export: true }
        ),
        { micMuted: true }
      );
      const { elapsedLabel, ...rest } = model;
      expect(elapsedLabel).toMatch(/^\d+:\d{2} \/ \d+:\d{2}$/);
      for (const text of strings(rest)) {
        for (const needle of ["/", "blob:", "file:"]) expect(text).not.toContain(needle);
      }
    }
  });
});
