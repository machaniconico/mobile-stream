import {
  applyCustomQualitySettings, qualitySettingsLimits, matchesCustomQualityPreset, customQualityPresetLimit,
  qualityKeyframeIntervalOptions, qualityVideoProfileOptions, qualityBitrateModeOptions,
  qualityAudioSampleRateOptions, qualityAudioChannelOptions, defaultQualityEncoderSettings,
  resolveQualityEncoderSettings, getUnappliedQualityEncoderSettings,
  type QualityKeyframeIntervalSec, type QualityVideoProfile, type QualityBitrateMode,
  type QualityAudioSampleRateHz, type QualityAudioChannels, type StudioProfile, type SaveCustomQualityPresetFailure
} from "./profiles";

export const QUALITY_EDITOR_MIN_TOUCH_SIZE = 44;

export type VideoBitrateInputStatus = "ok" | "rounded" | "clamped" | "invalid" | "empty";
export type LiveVideoBitrateReason =
  "ok" | "not-live" | "operation-in-flight" | "native-owned" | "update-pending";
export type QualityControlLockState = "editable" | "locked-live" | "locked-busy";
export type VideoBitrateControlState =
  "editable" | "live-adjustable" | "live-pending" | "locked-live" | "locked-busy";

export interface QualityEditorInput {
  profile: StudioProfile; setupLocked: boolean; isLive: boolean;
  liveVideoBitrate: { allowed: boolean; reason: LiveVideoBitrateReason };
}
export interface QualityEditorModel {
  lock: { settings: QualityControlLockState; videoBitrate: VideoBitrateControlState };
  lockNote: string | null;
  videoBitrate: { value: number; min: number; max: number; step: number; liveNote: string | null };
  advanced: {
    expandedByDefault: false; summary: string; customized: boolean; customizedCount: number;
    pendingNativeNotice: string | null;
    keyframeInterval: Array<{ value: QualityKeyframeIntervalSec; label: string; selected: boolean; disabled: boolean }>;
    videoProfile: Array<{ value: QualityVideoProfile; label: string; selected: boolean; disabled: boolean }>;
    bitrateMode: Array<{ value: QualityBitrateMode; label: string; selected: boolean; disabled: boolean }>;
    audioSampleRate: Array<{ value: QualityAudioSampleRateHz; label: string; selected: boolean; disabled: boolean }>;
    audioChannels: Array<{ value: QualityAudioChannels; label: string; selected: boolean; disabled: boolean }>;
  };
  customPresets: {
    items: Array<{ id: string; name: string; summary: string; selected: boolean; accessibilityLabel: string }>;
    count: number; limit: number; canSave: boolean;
    saveBlockedReason: null | "limit-reached" | "locked";
  };
}

const { min, max, step } = qualitySettingsLimits.videoBitrateKbps;
const clamp = (value: number) => Math.max(min, Math.min(max, value));

export function parseVideoBitrateInput(raw: string, current: number): {
  status: VideoBitrateInputStatus; value: number; message: string | null
} {
  const text = raw.normalize("NFKC").replace(/[\s,]/g, "");
  if (!text) return { status: "empty", value: current, message: null };
  if (!/^-?\d+(\.\d+)?$/.test(text)) {
    return { status: "invalid", value: current, message: "900〜12000 の整数を入力してください。" };
  }
  const number = Number(text);
  const rounded = Math.round(number);
  const value = clamp(rounded);
  if (value !== rounded) return { status: "clamped", value, message: "映像ビットレートは 900〜12000 kbps の範囲に収めました。" };
  if (rounded !== number) return { status: "rounded", value, message: "小数は整数の kbps に丸めました。" };
  return { status: "ok", value, message: null };
}

export function stepVideoBitrateKbps(value: number, direction: 1 | -1): number {
  if (!Number.isFinite(value)) return min;
  const grid = direction === 1 ? Math.floor(value / step) : Math.ceil(value / step);
  return clamp((grid + direction) * step);
}

export function canChangeVideoBitrateLive(input: {
  streamStatus: string; operationInFlight: boolean;
  bitrateControlOwner: string | null | undefined; updatePending: boolean;
}): QualityEditorInput["liveVideoBitrate"] {
  const reason = input.streamStatus !== "live" ? "not-live"
    : input.operationInFlight ? "operation-in-flight"
    : input.bitrateControlOwner === "native" ? "native-owned"
    : input.updatePending ? "update-pending" : "ok";
  return { allowed: reason === "ok", reason };
}

export function createLiveVideoBitrateProfile(profile: StudioProfile, requestedKbps: number) {
  const next = applyCustomQualitySettings(profile, { videoBitrateKbps: requestedKbps });
  return next.quality.videoBitrateKbps === profile.quality.videoBitrateKbps ? profile : next;
}

const errors: Record<SaveCustomQualityPresetFailure, string> = {
  "name-empty": "プリセット名を入力してください。",
  "name-sensitive": "プリセット名にストリームキーを含めることはできません。",
  "name-duplicate": "同じ名前のプリセットがあります。上書きするか、別の名前を入力してください。",
  "limit-reached": "カスタムプリセットは 8 件まで保存できます。不要なプリセットを削除してください。",
};
export const customQualityPresetErrorMessage = (reason: SaveCustomQualityPresetFailure) => errors[reason];

const liveNotes: Record<LiveVideoBitrateReason, string> = {
  "ok": "変更は「適用」を押すと配信中のエンコーダーに反映されます。",
  "update-pending": "映像ビットレートを適用中です。",
  "native-owned": "自動ビットレート制御が有効なため、配信中は手動で変更できません。",
  "operation-in-flight": "処理中は変更できません。",
  "not-live": "配信が安定してから変更できます。",
};

export function createQualityEditorModel({ profile, setupLocked, isLive, liveVideoBitrate }: QualityEditorInput): QualityEditorModel {
  const settings = isLive ? "locked-live" : setupLocked ? "locked-busy" : "editable";
  const disabled = settings !== "editable";
  const { reason } = liveVideoBitrate;
  const videoBitrate = !isLive ? settings : reason === "ok" ? "live-adjustable"
    : reason === "update-pending" ? "live-pending" : "locked-live";
  const options = <T,>(values: readonly T[], selected: T, label: (v: T) => string) =>
    values.map(value => ({ value, selected: value === selected, label: label(value), disabled }));
  const e = resolveQualityEncoderSettings(profile.quality);
  const customizedCount = (Object.keys(e) as (keyof typeof e)[]).filter(k => e[k] !== defaultQualityEncoderSettings[k]).length;
  const video = (v: string) => v[0].toUpperCase() + v.slice(1);
  const rate = (v: number) => `${v / 1000} kHz`;
  const channels = (v: number) => v === 1 ? "モノラル" : "ステレオ";
  const items = profile.customQualityPresets.map(p => {
    const summary = `${p.width}x${p.height} / ${p.fps} fps / 映像 ${p.videoBitrateKbps} kbps / 音声 ${p.audioBitrateKbps} kbps`;
    const name = p.name.replace(/[\u2014\u2015]/g, "-");
    return { id: p.id, name, summary, selected: matchesCustomQualityPreset(profile.quality, p),
      accessibilityLabel: `カスタムプリセット ${name}、${summary}` };
  });
  const saveBlockedReason = disabled ? "locked" : items.length >= customQualityPresetLimit ? "limit-reached" : null;
  return {
    lock: { settings, videoBitrate },
    lockNote: isLive ? "配信中は映像ビットレートのみ変更できます。その他の設定は配信を停止してから変更すると、次回の配信から有効になります。" : disabled ? "処理中は変更できません。完了後に変更できます。" : null,
    videoBitrate: { value: profile.quality.videoBitrateKbps, min, max, step, liveNote: isLive ? liveNotes[reason] : null },
    advanced: {
      expandedByDefault: false, customized: customizedCount > 0, customizedCount,
      summary: `キーフレーム ${e.keyframeIntervalSec} 秒 / ${video(e.videoProfile)} / ${e.bitrateMode.toUpperCase()} / ${rate(e.audioSampleRateHz)} / ${channels(e.audioChannels)}`,
      pendingNativeNotice: getUnappliedQualityEncoderSettings(e).length ? "エンコーダーの詳細設定は保存されますが、このビルドの配信には反映されません。配信はキーフレーム間隔 2 秒、Baseline、CBR、44.1 kHz ステレオで行われます。" : null,
      keyframeInterval: options(qualityKeyframeIntervalOptions, e.keyframeIntervalSec, v => `${v} 秒`),
      videoProfile: options(qualityVideoProfileOptions, e.videoProfile, video),
      bitrateMode: options(qualityBitrateModeOptions, e.bitrateMode, v => v === "cbr" ? "CBR（固定）" : "VBR（可変）"),
      audioSampleRate: options(qualityAudioSampleRateOptions, e.audioSampleRateHz, rate),
      audioChannels: options(qualityAudioChannelOptions, e.audioChannels, channels)
    },
    customPresets: { items, count: items.length, limit: customQualityPresetLimit, canSave: !saveBlockedReason, saveBlockedReason }
  };
}

export interface LiveBitrateProps {
  liveVideoBitrate: QualityEditorInput["liveVideoBitrate"];
  liveBitrateError: string | null;
  onLiveVideoBitrateApply(kbps: number): void;
}
