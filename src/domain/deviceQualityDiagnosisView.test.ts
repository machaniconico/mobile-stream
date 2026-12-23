import { describe, expect, it } from "vitest";
import type {
  DeviceQualityDiagnosisFailureCode,
  DeviceQualityDiagnosisResult,
  DeviceQualityDiagnosisState,
  DeviceQualityReasonCode,
  DeviceTier
} from "./deviceQualityDiagnosis";
import { createDeviceQualityDiagnosisViewModel } from "./deviceQualityDiagnosisView";
import { defaultQualityEncoderSettings, qualityProfiles } from "./profiles";

const BUTTON = "端末スペックを診断して最適設定を適用";
const BUSY_BUTTON = "端末スペックを診断中...";

const preset = (id: string) => {
  const found = qualityProfiles.find((quality) => quality.id === id);
  if (!found) throw new Error(`missing preset ${id}`);
  return found;
};

const result = (extra: Partial<DeviceQualityDiagnosisResult> = {}): DeviceQualityDiagnosisResult => ({
  schemaVersion: 1,
  trigger: "manual",
  completedAt: 1_720_000_000_000,
  capabilities: {
    source: "android",
    sampledAt: 1_720_000_000_000,
    memoryGb: 7.5,
    cpuCores: 8,
    lowRamDevice: false,
    apiLevel: 34,
    osMajorVersion: null,
    webgl2: null,
    lowPowerMode: false,
    thermalState: "nominal"
  },
  hardwareTier: "ultra",
  tier: "ultra",
  presetId: "quality-ultra",
  quality: preset("quality-ultra"),
  encoderSettings: defaultQualityEncoderSettings,
  encoderSettingsPolicy: "defaults-recommended",
  videoProfileHint: null,
  probes: [{ presetId: "quality-ultra", outcome: "supported" }],
  reasons: ["memory-ultra", "encoder-verified"],
  ...extra
});

const completed = (
  extra: { applied?: boolean; undone?: boolean; result?: DeviceQualityDiagnosisResult } = {}
): DeviceQualityDiagnosisState => ({
  phase: "completed",
  result: extra.result ?? result(),
  applied: extra.applied ?? true,
  undone: extra.undone ?? false,
  previousQuality: preset("quality-balanced")
});

const view = (
  state: DeviceQualityDiagnosisState,
  input: { setupLocked?: boolean; isLive?: boolean; canRun?: boolean } = {}
) =>
  createDeviceQualityDiagnosisViewModel({
    state,
    setupLocked: input.setupLocked ?? false,
    isLive: input.isLive ?? false,
    canRun: input.canRun ?? true
  });

describe("createDeviceQualityDiagnosisViewModel", () => {
  it("DV-01 renders the fixed status and button texts per state", () => {
    const cases: Array<[DeviceQualityDiagnosisState, string, string]> = [
      [
        { phase: "idle" },
        "まだ診断していません。端末の性能に合わせた画質プリセットを自動で選びます。",
        BUTTON
      ],
      [{ phase: "running", trigger: "manual" }, "端末の性能とエンコーダーを確認しています...", BUSY_BUTTON],
      [completed(), "診断が完了し、推奨設定を適用しました。", BUTTON],
      [
        completed({ result: result({ trigger: "initial" }) }),
        "初回起動時の自動診断で推奨設定を適用しました。",
        BUTTON
      ],
      [completed({ applied: false }), "診断が完了しました。現在の設定は推奨と一致しています。", BUTTON],
      [completed({ undone: true }), "推奨設定の適用を取り消し、元の設定に戻しました。", BUTTON]
    ];
    for (const [state, statusText, buttonLabel] of cases) {
      expect(view(state)).toMatchObject({ title: "端末スペック診断", statusText, buttonLabel });
    }
    expect(view({ phase: "idle" })).toMatchObject({
      busy: false,
      statusTone: "neutral",
      tierText: null,
      capabilityText: null,
      recommendationText: null,
      encoderText: null,
      policyNote: null,
      hintText: null,
      reasons: []
    });
    expect(view({ phase: "running", trigger: "manual" })).toMatchObject({ busy: true, statusTone: "pending" });
    expect(view(completed())).toMatchObject({ busy: false, statusTone: "success" });
  });

  it.each([
    ["capabilities-unavailable", "端末情報を取得できなかったため、設定は変更していません。"],
    ["insufficient-signals", "端末性能を判定できる情報が不足しているため、設定は変更していません。"],
    ["probe-error", "エンコーダーの確認に失敗したため、設定は変更していません。"],
    ["timeout", "診断が時間内に完了しなかったため、設定は変更していません。"],
    ["no-supported-preset", "この端末で確認できた対応プリセットがないため、設定は変更していません。"],
    ["superseded", "診断中に設定または配信状態が変わったため、結果を適用しませんでした。"]
  ] as Array<[DeviceQualityDiagnosisFailureCode, string]>)("DV-02 words the %s failure", (failure, text) => {
    expect(view({ phase: "failed", trigger: "manual", failure })).toMatchObject({
      statusText: text,
      statusTone: "error",
      buttonLabel: BUTTON
    });
    expect(view({ phase: "failed", trigger: "initial", failure }).statusText).toBe(
      `${text} 既定の Balanced 720p のまま利用できます。`
    );
  });

  it("DV-03 disables the button while locked, running or unable to run", () => {
    expect(view({ phase: "idle" }).buttonDisabled).toBe(false);
    expect(view({ phase: "idle" }, { setupLocked: true }).buttonDisabled).toBe(true);
    expect(view({ phase: "idle" }, { canRun: false }).buttonDisabled).toBe(true);
    expect(view({ phase: "running", trigger: "manual" }).buttonDisabled).toBe(true);
  });

  it("DV-04 explains why the diagnosis is locked", () => {
    expect(view({ phase: "idle" }, { setupLocked: true, isLive: true }).lockNote).toBe(
      "配信中は診断できません。配信を停止してから実行してください。"
    );
    expect(view({ phase: "idle" }, { setupLocked: true }).lockNote).toBe(
      "処理中は診断できません。完了後に実行してください。"
    );
    expect(view({ phase: "idle" }).lockNote).toBeNull();
  });

  it("DV-05 formats tier, capability, recommendation and encoder texts", () => {
    const tiers: Array<[DeviceTier, string]> = [
      ["entry", "判定: エントリー（Entry）"],
      ["standard", "判定: スタンダード（Standard）"],
      ["high", "判定: ハイ（High）"],
      ["ultra", "判定: ウルトラ（Ultra）"]
    ];
    for (const [tier, tierText] of tiers) {
      expect(view(completed({ result: result({ tier, hardwareTier: tier }) })).tierText).toBe(tierText);
    }

    const ultra = preset("quality-ultra");
    const model = view(completed());
    expect(model.capabilityText).toBe("メモリ 約 7.5 GB / CPU 8 コア");
    expect(model.recommendationText).toBe(`${ultra.name}（1920x1080 / 60fps / 映像 9000 kbps / 音声 160 kbps）`);
    expect(model.encoderText).toBe(
      "エンコーダー詳細設定: 既定（Baseline / CBR / キーフレーム 2 秒 / 44.1 kHz / ステレオ）"
    );

    const base = result();
    const portrait = view(
      completed({
        result: result({
          capabilities: { ...base.capabilities, memoryGb: null, cpuCores: null },
          quality: { ...ultra, id: "quality-custom", name: "Custom", width: 1080, height: 1920 }
        })
      })
    );
    expect(portrait.capabilityText).toBe("メモリ 約 不明 GB / CPU 不明 コア");
    expect(portrait.recommendationText).toBe(`${ultra.name}（1080x1920 / 60fps / 映像 9000 kbps / 音声 160 kbps）`);
  });

  it("DV-06 shows the policy note and hint only when they apply", () => {
    const plain = view(completed());
    expect(plain.policyNote).toBeNull();
    expect(plain.hintText).toBeNull();
    expect(
      view(completed({ result: result({ encoderSettingsPolicy: "defaults-required" }) })).policyNote
    ).toBe("RootEncoder 互換モードでは詳細設定を既定のまま使用します。");
    expect(view(completed({ result: result({ videoProfileHint: "high" }) })).hintText).toBe(
      "詳細設定で H.264 High を選ぶと、同じビットレートで画質が向上する場合があります（任意）。"
    );
  });

  it("DV-07 words every reason code and keeps the order", () => {
    const reasons: Array<[DeviceQualityReasonCode, string]> = [
      ["memory-entry", "搭載メモリが少ないため、軽量な設定を選びました。"],
      ["memory-standard", "搭載メモリは標準クラスです。"],
      ["memory-high", "搭載メモリは高性能クラスです。"],
      ["memory-ultra", "搭載メモリは最上位クラスです。"],
      ["memory-unknown", "搭載メモリを取得できないため、控えめに判定しました。"],
      ["low-ram-device", "低メモリ端末として検出されました。"],
      ["cpu-limited", "CPU コア数が少ないため、上限を下げました。"],
      ["cpu-unknown", "CPU コア数を取得できないため、控えめに判定しました。"],
      ["os-legacy", "OS バージョンが古いため、最上位設定は選びません。"],
      ["webgl2-unavailable", "WebGL2 を利用できないため、上限を下げました。"],
      ["low-power-mode", "省電力モードが有効なため、上限を下げました。解除後に再診断できます。"],
      ["thermal-elevated", "端末が高温のため、上限を下げました。冷めてから再診断できます。"],
      ["encoder-verified", "この端末のエンコーダーで推奨設定の動作を確認しました。"],
      ["encoder-stepped-down", "上位の設定はエンコーダーが対応していなかったため、設定を下げました。"],
      ["encoder-warning", "エンコーダーは動作しましたが、ハードウェア支援を確認できませんでした。"]
    ];
    for (const ordered of [reasons, [...reasons].reverse()]) {
      expect(view(completed({ result: result({ reasons: ordered.map(([code]) => code) }) })).reasons).toEqual(
        ordered.map(([, text]) => text)
      );
    }
  });

  it("DV-08 allows undo only for an applied, not undone, unlocked result", () => {
    expect(view(completed())).toMatchObject({ canUndo: true, undoLabel: "元の設定に戻す" });
    expect(view(completed({ applied: false })).canUndo).toBe(false);
    expect(view(completed({ undone: true })).canUndo).toBe(false);
    expect(view(completed(), { setupLocked: true }).canUndo).toBe(false);
    expect(view({ phase: "idle" }).canUndo).toBe(false);
    expect(view({ phase: "failed", trigger: "manual", failure: "timeout" }).canUndo).toBe(false);
  });
});
