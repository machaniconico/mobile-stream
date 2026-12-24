import { bgmPresets, padClipId, type SoundboardProfile } from "./soundboard";
import type { SoundboardRuntimeState, SoundboardErrorCode } from "../native/SoundboardEngine";
import type { StreamStatus } from "./streamState";

const messages: Partial<Record<SoundboardErrorCode, string>> = {
  "unsupported-format": "WAV 形式のファイルを選んでください。",
  "unsupported-encoding": "この WAV の圧縮形式には対応していません（PCM / 32bit float のみ）。",
  "unsupported-channel-layout": "モノラルまたはステレオの音声のみ取り込めます。",
  "unsupported-sample-rate": "このサンプルレートには対応していません。",
  "file-too-large": "ファイルが大きすぎます。",
  "duration-too-short": "音声が短すぎます。",
  "duration-too-long": "音声が長すぎます。",
  "corrupt-file": "ファイルを読み取れませんでした。",
  "empty-audio": "音声データが空です。",
  "slot-limit-reached": "これ以上追加できません。不要なものを削除してください。",
  "read-failed": "読み込みに失敗しました。",
  "storage-failed": "保存に失敗しました。",
  "import-busy": "取り込み中です。",
  "live-locked": "配信中は編集できません。",
  "clip-missing": "音声が見つかりません。取り込み直してください。",
  "bus-muted": "ミュート中のため再生しません。",
  "not-live": "配信中のみ再生できます。",
  "not-supported": "この環境では利用できません。",
  "audio-context-blocked": "ブラウザーが音声再生を止めています。もう一度押してください。"
};
function duckLabel(d: SoundboardRuntimeState["ducking"]) {
  if (!d.enabled) return "オフ";
  switch (d.sidechainStatus) {
    case "unsupported":
      return "このモードでは非対応";
    case "mic-unavailable":
      return "マイク未接続";
    case "mic-muted":
      return "マイクがミュート中";
    default:
      return d.active ? "減衰中 −" + Math.round(-20 * Math.log10(Math.max(0.001, d.currentGain))) + " dB" : "待機中";
  }
}
const clock = (ms: number) => Math.floor(ms / 60000) + ":" + String(Math.floor(ms / 1000) % 60).padStart(2, "0");
export function createSoundboardViewModel(
  profile: SoundboardProfile,
  r: SoundboardRuntimeState,
  { setupLocked, streamStatus }: { setupLocked: boolean; streamStatus: StreamStatus }
) {
  const { bgm, se } = profile;
  const transportDisabledReason = !r.capability.supported
    ? messages["not-supported"]!
    : !r.capability.auditionWhenIdle && streamStatus !== "live"
      ? "配信中のみ再生できます（端末からは聞こえません）"
      : null;
  const reason = setupLocked ? "配信中は編集できません" : null;
  const blocked = (bus: "bgm" | "se", id: string) =>
    transportDisabledReason ??
    (r.clips[id] === "missing"
      ? messages["clip-missing"]!
      : profile[bus].muted || !profile[bus].volume
        ? messages["bus-muted"]!
        : null);
  const playing = r.bgm.transport === "playing",
    paused = r.bgm.transport === "paused";
  const playReason = playing ? transportDisabledReason : blocked("bgm", bgm.selectedTrackId);
  const error = r.lastError;
  return {
    transportDisabledReason,
    bgm: {
      ...bgm,
      playing,
      paused,
      playReason,
      playDisabled: !!playReason,
      stopDisabled: !!transportDisabledReason,
      fadeDisabled: setupLocked,
      fadeDisabledReason: reason,
      playLabel: playing ? "BGM を一時停止" : paused ? "BGM を再開" : "BGM を再生",
      time: clock(r.bgm.positionMs) + " / " + clock(r.bgm.durationMs),
      status: { playing: "再生中", paused: "一時停止", stopping: "停止中", stopped: "停止" }[r.bgm.transport],
      tracks: [...Object.entries(bgmPresets).map(([id, label]) => ({ id, label })), ...bgm.userTracks]
    },
    se: { ...se, stopAll: { label: "すべての効果音を停止", disabled: !!transportDisabledReason } },
    pads: se.pads.map((p) => {
      const disabledReason = blocked("se", padClipId(p.id));
      return {
        ...p,
        accessibilityLabel: "効果音「" + p.label + "」を再生",
        active: r.se.activePadIds.includes(p.id),
        disabled: !!disabledReason,
        disabledReason
      };
    }),
    structural: {
      importDisabled: setupLocked || !r.capability.userImport,
      deleteDisabled: setupLocked,
      renameDisabled: setupLocked,
      reason
    },
    ducking: { label: duckLabel(r.ducking) },
    errorMessage:
      !error || error === "cancelled"
        ? null
        : Object.prototype.hasOwnProperty.call(messages, error)
          ? messages[error]!
          : "音声の操作に失敗しました。",
    noticeMessage:
      r.bgm.lastStopReason === "privacy-shield" && bgm.muted && se.muted
        ? "Privacy Shield により BGM と効果音を停止しました"
        : null
  };
}
