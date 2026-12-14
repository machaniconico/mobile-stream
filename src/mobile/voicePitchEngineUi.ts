import {
  normalizeNativeVoicePitchEngineTelemetry,
  normalizeVoicePitchEngine,
  normalizeVoicePitchEngineFailureCount,
  normalizeVoicePitchEngineFallbackReason,
  type NativeVoicePitchEngineTelemetry,
  type VoicePitchEngine,
  type VoicePitchEngineFallbackReason
} from "../domain/voicePitchEngine";

// View model for the flag-gated developer panel (PR B SPEC section 5). Pure functions only: every runtime string is
// normalized to an enum before it reaches a label, so raw native text is never displayed.

export const VOICE_PITCH_ENGINE_PANEL_MIN_TOUCH_SIZE = 44;

export type VoicePitchEnginePanelTone = "info" | "pass" | "warn" | "fail";
export type VoicePitchEnginePanelLockState = "editable" | "locked-live" | "locked-busy";
export type VoicePitchEnginePanelStatusScope = "none" | "live" | "last-session";

export interface VoicePitchEnginePanelInput {
  featureEnabled: unknown;
  selectedEngine: unknown;
  setupLocked: boolean;
  isLive: boolean;
  androidPublisherMode: unknown;
  runtime:
    | {
        micEffectsVoicePitchEngineRequested?: unknown;
        micEffectsVoicePitchEngineActive?: unknown;
        micEffectsVoicePitchEngineFallbackReason?: unknown;
        micEffectsVoicePitchEngineFailureCount?: unknown;
      }
    | null
    | undefined;
}

export interface VoicePitchEnginePanelOption {
  engine: VoicePitchEngine;
  label: string;
  accessibilityLabel: string;
  accessibilityHint: string;
  selected: boolean;
  disabled: boolean;
}

export interface VoicePitchEnginePanelStatusRow {
  id: "active" | "fallbackReason" | "failureCount";
  label: string;
  value: string;
}

export interface VoicePitchEnginePanelModel {
  title: string;
  badge: string;
  description: string;
  groupAccessibilityLabel: string;
  options: [VoicePitchEnginePanelOption, VoicePitchEnginePanelOption];
  lockState: VoicePitchEnginePanelLockState;
  applyNote: string;
  preflightNotice: string | null;
  status: {
    scope: VoicePitchEnginePanelStatusScope;
    scopeLabel: string;
    tone: VoicePitchEnginePanelTone;
    headline: string;
    detail: string;
    rows: VoicePitchEnginePanelStatusRow[];
    accessibilitySummary: string;
  };
}

const TITLE = "ボイスピッチエンジン";

const OPTION_LABELS: Record<VoicePitchEngine, string> = {
  legacy: "Legacy（標準）",
  signalsmith: "Signalsmith（実験的）"
};

const ENGINE_DISPLAY: Record<NativeVoicePitchEngineTelemetry, string> = {
  legacy: "Legacy",
  signalsmith: "Signalsmith",
  unknown: "不明"
};

const REASON_DISPLAY: Record<VoicePitchEngineFallbackReason, string> = {
  "": "なし",
  "build-flag-disabled": "このビルドでは Signalsmith が無効です",
  "publisher-unsupported": "現在の配信方式では使用できません（MediaCodec が必要）",
  "native-library-unavailable": "ネイティブライブラリを読み込めません",
  "engine-create-failed": "エンジンの初期化に失敗しました",
  unknown: "不明な理由"
};

const SCOPE_LABEL: Record<VoicePitchEnginePanelStatusScope, string> = {
  none: "未取得",
  live: "配信中",
  "last-session": "直近の配信"
};

const APPLY_NOTE: Record<VoicePitchEnginePanelLockState, string> = {
  editable: "変更は次回の配信開始時に適用されます。配信中にエンジンは切り替わりません。",
  "locked-live": "配信中は変更できません。エンジンは配信開始時に確定しています。配信を停止して変更すると、次回の配信から有効になります。",
  "locked-busy": "処理中は変更できません。完了後に変更すると、次回の配信から有効になります。"
};

const OPTION_HINT: Record<VoicePitchEnginePanelLockState, string> = {
  editable: "次回の配信開始時に適用されます",
  "locked-live": "配信中は変更できません",
  "locked-busy": "処理中は変更できません"
};

const PREFLIGHT_NOTICE =
  "現在の配信方式（RootEncoder）では Legacy にフォールバックします。Signalsmith を試すには Android publisher で MediaCodec を選んでください。";

const GATE_DETAIL = "この配信の検証記録は商業リリースゲートで不合格になります。";
const PENDING_DETAIL = "選択したエンジンは次回の配信開始時に適用されます。";

const createOption = (
  engine: VoicePitchEngine,
  selectedEngine: VoicePitchEngine,
  lockState: VoicePitchEnginePanelLockState
): VoicePitchEnginePanelOption => ({
  engine,
  label: OPTION_LABELS[engine],
  accessibilityLabel: `${TITLE}: ${OPTION_LABELS[engine]}`,
  accessibilityHint: OPTION_HINT[lockState],
  selected: engine === selectedEngine,
  disabled: lockState !== "editable"
});

const createStatus = (
  runtime: NonNullable<VoicePitchEnginePanelInput["runtime"]> | null | undefined,
  isLive: boolean
): VoicePitchEnginePanelModel["status"] => {
  if (!runtime) {
    return {
      scope: "none",
      scopeLabel: SCOPE_LABEL.none,
      tone: "info",
      headline: "まだ配信していません",
      detail: "配信を開始すると、実際に使われたエンジンがここに表示されます。",
      rows: [],
      accessibilitySummary: "まだ配信していません。配信を開始すると、実際に使われたエンジンが表示されます。"
    };
  }

  const scope: VoicePitchEnginePanelStatusScope = isLive ? "live" : "last-session";
  const requested = normalizeNativeVoicePitchEngineTelemetry(runtime.micEffectsVoicePitchEngineRequested);
  const active = normalizeNativeVoicePitchEngineTelemetry(runtime.micEffectsVoicePitchEngineActive);
  const reason = normalizeVoicePitchEngineFallbackReason(runtime.micEffectsVoicePitchEngineFallbackReason);
  const failures = normalizeVoicePitchEngineFailureCount(runtime.micEffectsVoicePitchEngineFailureCount);

  let tone: VoicePitchEnginePanelTone = "info";
  let headline = "Legacy で稼働";
  let detail = "標準のボイスピッチエンジンで配信しています。";
  if (active === "unknown") {
    tone = "fail";
    headline = "稼働エンジンを確認できません";
    detail = "端末から未知のエンジン値が報告されました。商業リリースゲートでは不合格として扱われます。";
  } else if (active === "signalsmith") {
    tone = failures > 0 ? "warn" : "pass";
    headline = "Signalsmith で稼働";
    detail = GATE_DETAIL;
  } else if (requested === "signalsmith" && reason !== "") {
    tone = "warn";
    headline = "Legacy にフォールバック";
    detail = "Signalsmith を使えなかったため、Legacy で配信しています。";
  } else if (requested !== active) {
    detail = PENDING_DETAIL;
  }
  // SPEC §5.2: a requested/active mismatch without a fallback reason takes effect from the next broadcast start.
  if (requested !== active && reason === "" && detail !== PENDING_DETAIL) {
    detail = `${detail}${PENDING_DETAIL}`;
  }

  const rows: VoicePitchEnginePanelStatusRow[] = [
    { id: "active", label: "稼働エンジン", value: ENGINE_DISPLAY[active] },
    { id: "fallbackReason", label: "フォールバック理由", value: REASON_DISPLAY[reason] },
    { id: "failureCount", label: "処理失敗", value: `${failures} 回` }
  ];

  return {
    scope,
    scopeLabel: SCOPE_LABEL[scope],
    tone,
    headline,
    detail,
    rows,
    accessibilitySummary: `${SCOPE_LABEL[scope]}: ${headline}。フォールバック理由は${REASON_DISPLAY[reason]}、処理失敗は${failures} 回です。${detail}`
  };
};

export const createVoicePitchEnginePanelModel = (input: VoicePitchEnginePanelInput): VoicePitchEnginePanelModel | null => {
  if (input.featureEnabled !== true) {
    return null;
  }

  const selectedEngine = normalizeVoicePitchEngine(input.selectedEngine);
  const lockState: VoicePitchEnginePanelLockState = input.isLive ? "locked-live" : input.setupLocked ? "locked-busy" : "editable";

  return {
    title: TITLE,
    badge: "開発者向け・実験的",
    description:
      "ピッチ変換に使うエンジンを選びます。Signalsmith は検証用で、使用した配信の記録は商業リリースゲートで不合格になります。",
    groupAccessibilityLabel: TITLE,
    options: [createOption("legacy", selectedEngine, lockState), createOption("signalsmith", selectedEngine, lockState)],
    lockState,
    applyNote: APPLY_NOTE[lockState],
    preflightNotice: selectedEngine === "signalsmith" && input.androidPublisherMode !== "mediacodec" ? PREFLIGHT_NOTICE : null,
    status: createStatus(input.runtime, input.isLive)
  };
};
