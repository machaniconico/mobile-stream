import {
  isRecordingBusy,
  localTestRecordingLimits,
  safeLocalTestRecordingErrorCode,
  type LocalTestRecordingErrorCode,
  type LocalTestRecordingState
} from "./localTestRecording";
import type { StreamStatus } from "./streamState";

const statuses = {
  idle: "テスト録画は待機中です。",
  preparing: "テスト録画を準備しています…",
  recording: "テスト録画中です。",
  stopping: "テスト録画を保存しています…",
  ready: "テスト録画を確認できます。",
  error: "テスト録画に失敗しました。"
};
const errors: Record<LocalTestRecordingErrorCode, string | null> = {
  "not-supported": "この環境ではテスト録画を利用できません。",
  "stream-active": "配信中はテスト録画できません。",
  "operation-busy": "配信操作の処理中はテスト録画を開始できません。",
  "recording-busy": "テスト録画の処理中です。",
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
const clock = (ms: number) => Math.floor(ms / 60000) + ":" + String(Math.floor(ms / 1000) % 60).padStart(2, "0");
interface Options {
  durationMs: number;
  includeMic: boolean;
  micMuted: boolean;
  setupLocked: boolean;
  streamStatus: StreamStatus;
  hasPlaybackSource: boolean;
}
export function createLocalTestRecordingViewModel(state: LocalTestRecordingState, options: Options) {
  const { status, capability, lastAbortReason, elapsedMs, requestedDurationMs, stopReason, lastError } = state;
  const { streamStatus, micMuted } = options;
  const statusText = statuses[status];
  const durationDisabled = isRecordingBusy(status);
  const startDisabledReason = !capability.supported
    ? errors["not-supported"]
    : streamStatus !== "idle" && streamStatus !== "failed"
      ? errors["stream-active"]
      : options.setupLocked
        ? errors["operation-busy"]
        : durationDisabled
          ? errors["recording-busy"]
          : null;
  const ready = status === "ready";
  const clip = ready ? state.clip : null;
  const notice =
    lastAbortReason === "privacy-shield"
      ? "プライバシーシールドによりテスト録画を破棄しました。"
      : lastAbortReason === "stream-start" || lastAbortReason === "stream-active"
        ? "配信を開始するためテスト録画を破棄しました。"
        : null;
  const stopReasonText = !ready
    ? null
    : stopReason === "max-duration"
      ? "指定した時間に達したため自動で停止しました。"
      : stopReason === "byte-limit"
        ? "サイズ上限に達したため自動で停止しました。"
        : null;
  return {
    title: "テスト録画",
    statusText,
    visible: capability.supported,
    startDisabledReason,
    startDisabled: startDisabledReason !== null,
    stopVisible: status === "recording",
    cancelVisible: status === "preparing" || status === "recording",
    discardVisible: ready,
    exportVisible: ready && capability.export,
    durationDisabled,
    durationOptions: localTestRecordingLimits.presetDurationsMs.map((ms) => ({
      ms,
      label: ms / 1000 + "秒",
      selected: ms === options.durationMs
    })),
    mic: {
      visible: capability.audio === "mic-opt-in",
      checked: options.includeMic && !micMuted,
      disabled: micMuted || durationDisabled,
      reason: micMuted ? "配信ミックスでマイクがミュート中です。" : null
    },
    notice,
    stopReasonText,
    announcement: notice ?? stopReasonText ?? statusText,
    errorText: lastError ? errors[safeLocalTestRecordingErrorCode(lastError)] : null,
    audioNoticeText:
      ready && state.audioNotice === "mic-unavailable"
        ? "マイクを取得できなかったため、音声なしで録画しました。"
        : null,
    privacyNote: "録画はこの端末内にのみ保存され、配信・送信されません。",
    fidelityNote:
      state.backend === "web-media-recorder" ? "Web 版の録画は簡易合成です。実機の配信映像とは異なります。" : null,
    audioScopeNote:
      capability.audio === "mic-opt-in"
        ? "BGM・効果音はこの録画に含まれません。"
        : capability.audio === "none"
          ? "この環境では音声を録画できません。"
          : null,
    playbackUnavailableText:
      ready && !options.hasPlaybackSource ? "この環境では再生プレビューを表示できません。" : null,
    elapsedLabel: clock(elapsedMs) + " / " + clock(requestedDurationMs),
    remainingLabel: "残り " + Math.max(0, Math.ceil((requestedDurationMs - elapsedMs) / 1000)) + " 秒",
    progress: Math.max(0, Math.min(1, elapsedMs / requestedDurationMs)),
    progressValue: { min: 0, max: requestedDurationMs / 1000, now: Math.floor(elapsedMs / 1000) },
    clip: clip
      ? {
          durationLabel: clock(clip.durationMs),
          resolutionLabel: clip.width + "×" + clip.height,
          fpsLabel: clip.fps + "fps",
          bitrateLabel: (clip.videoBitrateKbps / 1000).toFixed(1) + " Mbps",
          sizeLabel: (clip.byteLength / 1048576).toFixed(1) + " MB",
          audioBadge: clip.audioIncluded ? "音声あり" : "音声なし"
        }
      : null
  };
}
