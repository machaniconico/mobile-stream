import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createVoicePitchEnginePanelModel,
  type VoicePitchEnginePanelInput,
  type VoicePitchEnginePanelModel
} from "./voicePitchEngineUi";

// PR B acceptance tests (SPEC section 7.8, U1 .. U18): the flag-gated developer panel for the voice pitch engine.
// The design contract (SPEC sections 5.3 and 5.4) follows ui-ux-pro-max (touch size, tokens, accessibility, no emoji)
// and genom (Japanese copy, every state explained in text, never colour alone).

const readSource = (relative: string): string => readFileSync(new URL(relative, import.meta.url), "utf8");

type Runtime = NonNullable<VoicePitchEnginePanelInput["runtime"]>;

const baseInput = (overrides: Partial<VoicePitchEnginePanelInput> = {}): VoicePitchEnginePanelInput => ({
  featureEnabled: true,
  selectedEngine: "legacy",
  setupLocked: false,
  isLive: false,
  androidPublisherMode: "mediacodec",
  runtime: null,
  ...overrides
});

const modelFor = (overrides: Partial<VoicePitchEnginePanelInput> = {}): VoicePitchEnginePanelModel => {
  const model = createVoicePitchEnginePanelModel(baseInput(overrides));
  if (!model) {
    throw new Error("expected a panel model but got null");
  }
  return model;
};

const runtimeOf = (overrides: Partial<Runtime> = {}): Runtime => ({
  micEffectsVoicePitchEngineRequested: "legacy",
  micEffectsVoicePitchEngineActive: "legacy",
  micEffectsVoicePitchEngineFallbackReason: "",
  micEffectsVoicePitchEngineFailureCount: 0,
  ...overrides
});

const rowValue = (model: VoicePitchEnginePanelModel, id: "active" | "fallbackReason" | "failureCount"): string | undefined =>
  model.status.rows.find((row) => row.id === id)?.value;

const collectStrings = (value: unknown, found: string[] = []): string[] => {
  if (typeof value === "string") {
    found.push(value);
  } else if (Array.isArray(value)) {
    value.forEach((item) => collectStrings(item, found));
  } else if (value && typeof value === "object") {
    Object.values(value).forEach((item) => collectStrings(item, found));
  }
  return found;
};

const REASON_LABELS: Array<[string, string]> = [
  ["build-flag-disabled", "このビルドでは Signalsmith が無効です"],
  ["publisher-unsupported", "現在の配信方式では使用できません（MediaCodec が必要）"],
  ["native-library-unavailable", "ネイティブライブラリを読み込めません"],
  ["engine-create-failed", "エンジンの初期化に失敗しました"]
];

describe("voice pitch engine panel", () => {
  it("returns no panel model unless the feature flag is strictly true", () => {
    for (const featureEnabled of [false, "true", 1, undefined, null, {}, "", 0]) {
      expect(createVoicePitchEnginePanelModel(baseInput({ featureEnabled })), `featureEnabled=${String(featureEnabled)}`).toBeNull();
    }
    expect(createVoicePitchEnginePanelModel(baseInput({ featureEnabled: true }))).not.toBeNull();
  });

  it("lists legacy first and marks exactly one option selected", () => {
    const legacySelected = modelFor({ selectedEngine: "legacy" });
    expect(legacySelected.options.map((option) => option.engine)).toEqual(["legacy", "signalsmith"]);
    expect(legacySelected.options.map((option) => option.selected)).toEqual([true, false]);

    const signalsmithSelected = modelFor({ selectedEngine: "signalsmith" });
    expect(signalsmithSelected.options.map((option) => option.engine)).toEqual(["legacy", "signalsmith"]);
    expect(signalsmithSelected.options.map((option) => option.selected)).toEqual([false, true]);

    for (const selectedEngine of ["Signalsmith", " signalsmith", "", undefined, null, 1, {}]) {
      const model = modelFor({ selectedEngine });
      expect(model.options.map((option) => option.selected), `selectedEngine=${String(selectedEngine)}`).toEqual([true, false]);
      expect(model.options.filter((option) => option.selected)).toHaveLength(1);
    }
  });

  it("uses the fixed japanese labels", () => {
    const model = modelFor();
    expect(model.title).toBe("ボイスピッチエンジン");
    expect(model.badge).toBe("開発者向け・実験的");
    expect(model.description).toContain("商業リリース");
    expect(model.description).toContain("不合格");
    expect(model.groupAccessibilityLabel.length).toBeGreaterThan(0);

    expect(model.options.map((option) => option.label)).toEqual(["Legacy（標準）", "Signalsmith（実験的）"]);
    expect(model.options.map((option) => option.accessibilityLabel)).toEqual([
      "ボイスピッチエンジン: Legacy（標準）",
      "ボイスピッチエンジン: Signalsmith（実験的）"
    ]);

    expect(modelFor({ isLive: true, setupLocked: true }).options.map((option) => option.accessibilityHint)).toEqual([
      "配信中は変更できません",
      "配信中は変更できません"
    ]);
    expect(modelFor({ isLive: false, setupLocked: true }).options.map((option) => option.accessibilityHint)).toEqual([
      "処理中は変更できません",
      "処理中は変更できません"
    ]);

    expect(modelFor({ runtime: null }).status.scopeLabel).toBe("未取得");
    expect(modelFor({ runtime: runtimeOf(), isLive: true }).status.scopeLabel).toBe("配信中");
    expect(modelFor({ runtime: runtimeOf(), isLive: false }).status.scopeLabel).toBe("直近の配信");
    expect(modelFor({ runtime: null }).status.headline).toBe("まだ配信していません");

    const rows = modelFor({ runtime: runtimeOf({ micEffectsVoicePitchEngineFailureCount: 4 }) }).status.rows;
    expect(rows.map((row) => [row.id, row.label])).toEqual([
      ["active", "稼働エンジン"],
      ["fallbackReason", "フォールバック理由"],
      ["failureCount", "処理失敗"]
    ]);
    expect(rowValue(modelFor({ runtime: runtimeOf() }), "active")).toBe("Legacy");
    expect(rowValue(modelFor({ runtime: runtimeOf({ micEffectsVoicePitchEngineActive: "signalsmith" }) }), "active")).toBe("Signalsmith");
    expect(rowValue(modelFor({ runtime: runtimeOf({ micEffectsVoicePitchEngineActive: "garbage" }) }), "active")).toBe("不明");
    expect(rowValue(modelFor({ runtime: runtimeOf({ micEffectsVoicePitchEngineFailureCount: 4 }) }), "failureCount")).toBe("4 回");
    expect(rowValue(modelFor({ runtime: runtimeOf({ micEffectsVoicePitchEngineFailureCount: 0 }) }), "failureCount")).toBe("0 回");
  });

  it("explains that changes apply from the next stream when editable", () => {
    const model = modelFor({ isLive: false, setupLocked: false });
    expect(model.lockState).toBe("editable");
    expect(model.options.every((option) => option.disabled === false)).toBe(true);
    expect(model.applyNote).toContain("次回の配信");
    for (const option of model.options) {
      expect(option.accessibilityHint).toContain("次回");
      expect(option.accessibilityHint).toContain("配信");
    }
  });

  it("locks both options while live and explains why", () => {
    for (const setupLocked of [true, false]) {
      const model = modelFor({ isLive: true, setupLocked });
      expect(model.lockState, `setupLocked=${setupLocked}`).toBe("locked-live");
      expect(model.options.map((option) => option.disabled)).toEqual([true, true]);
      expect(model.applyNote).toContain("配信中は変更できません");
      expect(model.applyNote).toContain("次回の配信");
    }
    // Locking never changes which engine is shown as selected.
    expect(modelFor({ isLive: true, setupLocked: true, selectedEngine: "signalsmith" }).options.map((option) => option.selected)).toEqual([
      false,
      true
    ]);
  });

  it("locks both options while busy and explains why", () => {
    const model = modelFor({ isLive: false, setupLocked: true });
    expect(model.lockState).toBe("locked-busy");
    expect(model.options.map((option) => option.disabled)).toEqual([true, true]);
    expect(model.applyNote).toContain("処理中");
    expect(model.applyNote).toContain("次回の配信");
    expect(model.applyNote).not.toContain("配信中は変更できません");
  });

  it("warns before streaming when the publisher cannot run signalsmith", () => {
    for (const androidPublisherMode of ["rootencoder", undefined, "", "unknown-mode", null]) {
      const notice = modelFor({ selectedEngine: "signalsmith", androidPublisherMode }).preflightNotice;
      expect(notice, `publisher=${String(androidPublisherMode)}`).not.toBeNull();
      expect(notice).toContain("MediaCodec");
      expect(notice).toContain("フォールバック");
    }
    expect(modelFor({ selectedEngine: "signalsmith", androidPublisherMode: "mediacodec" }).preflightNotice).toBeNull();
    expect(modelFor({ selectedEngine: "legacy", androidPublisherMode: "rootencoder" }).preflightNotice).toBeNull();
    expect(modelFor({ selectedEngine: "legacy", androidPublisherMode: "mediacodec" }).preflightNotice).toBeNull();
    expect(modelFor({ selectedEngine: "Signalsmith", androidPublisherMode: "rootencoder" }).preflightNotice).toBeNull();
  });

  it("shows an idle status without runtime telemetry", () => {
    for (const runtime of [null, undefined]) {
      const model = modelFor({ runtime });
      expect(model.status.scope).toBe("none");
      expect(model.status.rows).toEqual([]);
      expect(model.status.headline).toBe("まだ配信していません");
      expect(model.status.scopeLabel).toBe("未取得");
    }
    // Idle wording is about the missing telemetry, not about the lock state.
    expect(modelFor({ runtime: null, isLive: true, setupLocked: true }).status.scope).toBe("none");
  });

  it("reports a running signalsmith engine", () => {
    const running = modelFor({
      isLive: true,
      setupLocked: true,
      selectedEngine: "signalsmith",
      runtime: runtimeOf({ micEffectsVoicePitchEngineRequested: "signalsmith", micEffectsVoicePitchEngineActive: "signalsmith" })
    });
    expect(running.status.scope).toBe("live");
    expect(running.status.tone).toBe("pass");
    expect(running.status.headline).toBe("Signalsmith で稼働");
    expect(running.status.rows.map((row) => row.id)).toEqual(["active", "fallbackReason", "failureCount"]);
    expect(running.status.detail).toContain("商業リリース");
    expect(running.status.detail).toContain("不合格");
    expect(rowValue(running, "failureCount")).toBe("0 回");
    expect(rowValue(running, "fallbackReason")).toBe("なし");

    const failing = modelFor({
      isLive: true,
      setupLocked: true,
      selectedEngine: "signalsmith",
      runtime: runtimeOf({
        micEffectsVoicePitchEngineRequested: "signalsmith",
        micEffectsVoicePitchEngineActive: "signalsmith",
        micEffectsVoicePitchEngineFailureCount: 2
      })
    });
    expect(failing.status.tone).toBe("warn");
    expect(failing.status.headline).toBe("Signalsmith で稼働");
    expect(failing.status.rows).toHaveLength(3);
    expect(rowValue(failing, "failureCount")).toBe("2 回");
    expect(failing.status.detail).toContain("商業リリース");
  });

  it("reports a legacy fallback with a japanese reason", () => {
    for (const [reason, display] of REASON_LABELS) {
      for (const isLive of [true, false]) {
        const model = modelFor({
          isLive,
          selectedEngine: "signalsmith",
          runtime: runtimeOf({
            micEffectsVoicePitchEngineRequested: "signalsmith",
            micEffectsVoicePitchEngineActive: "legacy",
            micEffectsVoicePitchEngineFallbackReason: reason
          })
        });
        expect(model.status.tone, `${reason} isLive=${isLive}`).toBe("warn");
        expect(model.status.headline).toBe("Legacy にフォールバック");
        expect(rowValue(model, "active")).toBe("Legacy");
        expect(rowValue(model, "fallbackReason")).toBe(display);
      }
    }

    const unknownReason = modelFor({
      runtime: runtimeOf({
        micEffectsVoicePitchEngineRequested: "signalsmith",
        micEffectsVoicePitchEngineActive: "legacy",
        micEffectsVoicePitchEngineFallbackReason: "unknown"
      })
    });
    expect(unknownReason.status.tone).toBe("warn");
    expect(rowValue(unknownReason, "fallbackReason")).toBe("不明な理由");
  });

  it("reports a legacy session", () => {
    const model = modelFor({ runtime: runtimeOf(), isLive: true });
    expect(model.status.tone).toBe("info");
    expect(model.status.headline).toBe("Legacy で稼働");
    expect(rowValue(model, "fallbackReason")).toBe("なし");
    expect(rowValue(model, "failureCount")).toBe("0 回");

    // A requested/active mismatch without a fallback reason means the change applies at the next stream start.
    const pending = modelFor({
      isLive: true,
      runtime: runtimeOf({ micEffectsVoicePitchEngineRequested: "signalsmith", micEffectsVoicePitchEngineActive: "legacy" })
    });
    expect(pending.status.tone).toBe("info");
    expect(pending.status.headline).toBe("Legacy で稼働");
    expect(pending.status.detail).toContain("次回の配信");
  });

  it("reports an unknown active engine as a failure", () => {
    for (const active of ["unknown", "Signalsmith", "", null, 7, "evil"]) {
      const model = modelFor({ runtime: runtimeOf({ micEffectsVoicePitchEngineActive: active }) });
      expect(model.status.tone, `active=${String(active)}`).toBe("fail");
      expect(model.status.headline).toBe("稼働エンジンを確認できません");
      expect(rowValue(model, "active")).toBe("不明");
      expect(model.status.rows).toHaveLength(3);
    }
  });

  it("labels telemetry kept after stop as the last session", () => {
    const stopped = modelFor({ isLive: false, runtime: runtimeOf({ micEffectsVoicePitchEngineActive: "signalsmith" }) });
    expect(stopped.status.scope).toBe("last-session");
    expect(stopped.status.scopeLabel).toBe("直近の配信");

    const live = modelFor({ isLive: true, runtime: runtimeOf({ micEffectsVoicePitchEngineActive: "signalsmith" }) });
    expect(live.status.scope).toBe("live");
    expect(live.status.scopeLabel).toBe("配信中");
  });

  it("never echoes raw runtime strings", () => {
    const model = modelFor({
      selectedEngine: "signalsmith",
      runtime: {
        micEffectsVoicePitchEngineRequested: "evil",
        micEffectsVoicePitchEngineActive: "evil",
        micEffectsVoicePitchEngineFallbackReason: "<b>secret-token</b>",
        micEffectsVoicePitchEngineFailureCount: "<script>evil</script>"
      }
    });
    const serialized = JSON.stringify(model);
    expect(serialized).not.toContain("secret-token");
    expect(serialized).not.toContain("evil");
    expect(serialized).not.toContain("<b>");
    expect(serialized).not.toContain("<script>");

    const reasonOnly = modelFor({
      runtime: runtimeOf({
        micEffectsVoicePitchEngineRequested: "signalsmith",
        micEffectsVoicePitchEngineActive: "legacy",
        micEffectsVoicePitchEngineFallbackReason: "<b>secret-token</b>"
      })
    });
    expect(JSON.stringify(reasonOnly)).not.toContain("secret-token");
    expect(rowValue(reasonOnly, "fallbackReason")).toBe("不明な理由");
  });

  it("summarizes the status for screen readers without emoji", () => {
    const fallback = modelFor({
      isLive: false,
      selectedEngine: "signalsmith",
      androidPublisherMode: "rootencoder",
      runtime: runtimeOf({
        micEffectsVoicePitchEngineRequested: "signalsmith",
        micEffectsVoicePitchEngineActive: "legacy",
        micEffectsVoicePitchEngineFallbackReason: "publisher-unsupported",
        micEffectsVoicePitchEngineFailureCount: 3
      })
    });
    const summary = fallback.status.accessibilitySummary;
    expect(summary).toContain(fallback.status.headline);
    expect(summary).toContain("現在の配信方式では使用できません（MediaCodec が必要）");
    expect(summary).toContain("3");

    const running = modelFor({
      isLive: true,
      setupLocked: true,
      selectedEngine: "signalsmith",
      runtime: runtimeOf({
        micEffectsVoicePitchEngineRequested: "signalsmith",
        micEffectsVoicePitchEngineActive: "signalsmith",
        micEffectsVoicePitchEngineFailureCount: 2
      })
    });
    expect(running.status.accessibilitySummary).toContain("Signalsmith で稼働");
    expect(running.status.accessibilitySummary).toContain("2");

    const states = [
      modelFor(),
      modelFor({ isLive: true, setupLocked: true }),
      modelFor({ isLive: false, setupLocked: true, selectedEngine: "signalsmith", androidPublisherMode: "rootencoder" }),
      fallback,
      running,
      modelFor({ runtime: runtimeOf({ micEffectsVoicePitchEngineActive: "evil" }) }),
      modelFor({ runtime: runtimeOf() })
    ];
    for (const model of states) {
      const strings = collectStrings(model);
      expect(strings.length).toBeGreaterThan(0);
      for (const text of strings) {
        expect(text, text).not.toMatch(/\p{Extended_Pictographic}/u);
      }
    }
  });

  it("panel renders accessible radio controls with the existing tokens", () => {
    const source = readSource("./VoicePitchEnginePanel.tsx");

    for (const expected of [
      'accessibilityRole="radiogroup"',
      'accessibilityRole="radio"',
      "checked:",
      'accessibilityLiveRegion="polite"',
      "VOICE_PITCH_ENGINE_PANEL_MIN_TOUCH_SIZE",
      "opacity: 0.48",
      "borderRadius: 8"
    ]) {
      expect(source, expected).toContain(expected);
    }
    expect(source).not.toContain("Animated");
  });

  it("screen wires the flag, the model and the panel after the voice pitch control", () => {
    const source = readSource("./MobileStudioScreen.tsx");

    for (const expected of [
      "isMobileVoicePitchSignalsmithEnabled()",
      "createVoicePitchEnginePanelModel(",
      "<VoicePitchEnginePanel",
      "updateMicEffects({ voicePitchEngine })"
    ]) {
      expect(source, expected).toContain(expected);
    }

    const voicePitchControl = source.indexOf('label="Voice pitch"');
    const panel = source.indexOf("<VoicePitchEnginePanel");
    expect(voicePitchControl).toBeGreaterThanOrEqual(0);
    expect(panel).toBeGreaterThan(voicePitchControl);
    // The panel sits directly after the Voice pitch stepper, before the next mixer control.
    const reverbControl = source.indexOf('label="Reverb"');
    expect(reverbControl).toBeGreaterThan(voicePitchControl);
    expect(panel).toBeLessThan(reverbControl);
  });

  it("web studio does not expose the voice pitch engine selector", () => {
    const source = readSource("../screens/StudioScreen.tsx");
    expect(source).not.toContain("VoicePitchEnginePanel");
    expect(source).not.toContain("voicePitchEngine");
  });
});
