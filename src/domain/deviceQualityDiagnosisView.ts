import type {
  DeviceQualityDiagnosisFailureCode, DeviceQualityDiagnosisState, DeviceQualityReasonCode, DeviceTier
} from "./deviceQualityDiagnosis";
import { qualityProfiles } from "./profiles";

const reasonText: Record<DeviceQualityReasonCode, string> = {
  "memory-entry": "搭載メモリが少ないため、軽量な設定を選びました。",
  "memory-standard": "搭載メモリは標準クラスです。",
  "memory-high": "搭載メモリは高性能クラスです。",
  "memory-ultra": "搭載メモリは最上位クラスです。",
  "memory-unknown": "搭載メモリを取得できないため、控えめに判定しました。",
  "low-ram-device": "低メモリ端末として検出されました。",
  "cpu-limited": "CPU コア数が少ないため、上限を下げました。",
  "cpu-unknown": "CPU コア数を取得できないため、控えめに判定しました。",
  "os-legacy": "OS バージョンが古いため、最上位設定は選びません。",
  "webgl2-unavailable": "WebGL2 を利用できないため、上限を下げました。",
  "low-power-mode": "省電力モードが有効なため、上限を下げました。解除後に再診断できます。",
  "thermal-elevated": "端末が高温のため、上限を下げました。冷めてから再診断できます。",
  "encoder-verified": "この端末のエンコーダーで推奨設定の動作を確認しました。",
  "encoder-stepped-down": "上位の設定はエンコーダーが対応していなかったため、設定を下げました。",
  "encoder-warning": "エンコーダーは動作しましたが、ハードウェア支援を確認できませんでした。"
};

const failureText: Record<DeviceQualityDiagnosisFailureCode, string> = {
  "capabilities-unavailable": "端末情報を取得できなかったため、設定は変更していません。",
  "insufficient-signals": "端末性能を判定できる情報が不足しているため、設定は変更していません。",
  "probe-error": "エンコーダーの確認に失敗したため、設定は変更していません。",
  "timeout": "診断が時間内に完了しなかったため、設定は変更していません。",
  "no-supported-preset": "この端末で確認できた対応プリセットがないため、設定は変更していません。",
  "superseded": "診断中に設定または配信状態が変わったため、結果を適用しませんでした。"
};

const tierNames: Record<DeviceTier, string> = {
  entry: "エントリー（Entry）",
  standard: "スタンダード（Standard）",
  high: "ハイ（High）",
  ultra: "ウルトラ（Ultra）"
};

const statusText = (state: DeviceQualityDiagnosisState) => {
  switch (state.phase) {
    case "idle": return "まだ診断していません。端末の性能に合わせた画質プリセットを自動で選びます。";
    case "running": return "端末の性能とエンコーダーを確認しています...";
    case "failed": return failureText[state.failure] +
      (state.trigger === "initial" ? " 既定の Balanced 720p のまま利用できます。" : "");
    case "completed":
      if (state.undone) return "推奨設定の適用を取り消し、元の設定に戻しました。";
      if (!state.applied) return "診断が完了しました。現在の設定は推奨と一致しています。";
      return state.result.trigger === "initial"
        ? "初回起動時の自動診断で推奨設定を適用しました。"
        : "診断が完了し、推奨設定を適用しました。";
  }
};

const tones = { idle: "neutral", running: "pending", completed: "success", failed: "error" } as const;

export const createDeviceQualityDiagnosisViewModel = ({ state, setupLocked, isLive, canRun }: {
  state: DeviceQualityDiagnosisState;
  setupLocked: boolean;
  isLive: boolean;
  canRun: boolean;
}) => {
  const busy = state.phase === "running";
  const result = state.phase === "completed" ? state.result : null;
  const preset = result && qualityProfiles.find(item => item.id === result.presetId);
  const q = result?.quality;
  return {
    title: "端末スペック診断",
    buttonLabel: busy ? "端末スペックを診断中..." : "端末スペックを診断して最適設定を適用",
    buttonDisabled: setupLocked || !canRun || busy,
    busy,
    lockNote: !setupLocked ? null : isLive
      ? "配信中は診断できません。配信を停止してから実行してください。"
      : "処理中は診断できません。完了後に実行してください。",
    statusText: statusText(state),
    statusTone: tones[state.phase],
    tierText: result ? `判定: ${tierNames[result.tier]}` : null,
    capabilityText: result
      ? `メモリ 約 ${result.capabilities.memoryGb ?? "不明"} GB / CPU ${result.capabilities.cpuCores ?? "不明"} コア` : null,
    recommendationText: preset && q
      ? `${preset.name}（${q.width}x${q.height} / ${q.fps}fps / 映像 ${q.videoBitrateKbps} kbps / 音声 ${q.audioBitrateKbps} kbps）` : null,
    encoderText: result ? "エンコーダー詳細設定: 既定（Baseline / CBR / キーフレーム 2 秒 / 44.1 kHz / ステレオ）" : null,
    policyNote: result?.encoderSettingsPolicy === "defaults-required"
      ? "RootEncoder 互換モードでは詳細設定を既定のまま使用します。" : null,
    hintText: result?.videoProfileHint === "high"
      ? "詳細設定で H.264 High を選ぶと、同じビットレートで画質が向上する場合があります（任意）。" : null,
    reasons: result?.reasons.map(reason => reasonText[reason]) ?? [],
    canUndo: state.phase === "completed" && state.applied && !state.undone && !setupLocked,
    undoLabel: "元の設定に戻す"
  };
};
