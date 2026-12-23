import { describe, expect, it } from "vitest";
import {
  applyCustomQualityPreset,
  applyCustomQualitySettings,
  createDefaultStudioProfile,
  qualityAudioChannelOptions,
  qualityAudioSampleRateOptions,
  qualityBitrateModeOptions,
  qualityKeyframeIntervalOptions,
  qualityVideoProfileOptions,
  resolveQualityEncoderSettings,
  saveCustomQualityPreset,
  type StudioProfile
} from "./profiles";
import {
  QUALITY_EDITOR_MIN_TOUCH_SIZE,
  canChangeVideoBitrateLive,
  createLiveVideoBitrateProfile,
  createQualityEditorModel,
  customQualityPresetErrorMessage,
  parseVideoBitrateInput,
  stepVideoBitrateKbps,
  type LiveVideoBitrateReason,
  type QualityEditorInput
} from "./qualitySettingsEditor";

const CLAMPED = "映像ビットレートは 900〜12000 kbps の範囲に収めました。";
const ROUNDED = "小数は整数の kbps に丸めました。";
const INVALID = "900〜12000 の整数を入力してください。";
const NOT_APPLIED_JA =
  "エンコーダーの詳細設定は保存されますが、このビルドの配信には反映されません。配信はキーフレーム間隔 2 秒、Baseline、CBR、44.1 kHz ステレオで行われます。";
const LIVE_NOTE =
  "配信中は映像ビットレートのみ変更できます。その他の設定は配信を停止してから変更すると、次回の配信から有効になります。";

const ALL_NON_DEFAULT = {
  keyframeIntervalSec: 4,
  videoProfile: "high",
  bitrateMode: "vbr",
  audioSampleRateHz: 48000,
  audioChannels: 1
} as const;

const advancedProfile = () => applyCustomQualitySettings(createDefaultStudioProfile(), ALL_NON_DEFAULT);

const model = (
  profile: StudioProfile = createDefaultStudioProfile(),
  overrides: Partial<QualityEditorInput> = {}
) =>
  createQualityEditorModel({
    profile,
    setupLocked: false,
    isLive: false,
    liveVideoBitrate: { allowed: false, reason: "not-live" },
    ...overrides
  });

const liveInput = (reason: LiveVideoBitrateReason, setupLocked = true): Partial<QualityEditorInput> => ({
  isLive: true,
  setupLocked,
  liveVideoBitrate: { allowed: reason === "ok", reason }
});

const save = (profile: StudioProfile, name: string) => {
  const result = saveCustomQualityPreset(profile, { name });
  if (!result.ok) {
    throw new Error(`Expected preset "${name}" to be saved`);
  }
  return result;
};

const eightPresets = () =>
  Array.from({ length: 8 }, (_, index) => `Preset ${index + 1}`).reduce(
    (profile, name) => save(profile, name).profile,
    createDefaultStudioProfile()
  );

const groups = (profile?: StudioProfile, overrides?: Partial<QualityEditorInput>) => {
  const { advanced } = model(profile, overrides);
  return [
    advanced.keyframeInterval,
    advanced.videoProfile,
    advanced.bitrateMode,
    advanced.audioSampleRate,
    advanced.audioChannels
  ] as Array<Array<{ value: number | string; label: string; selected: boolean; disabled: boolean }>>;
};

const collectStrings = (value: unknown): string[] => {
  if (typeof value === "string") {
    return [value];
  }
  if (value && typeof value === "object") {
    return Object.values(value).flatMap(collectStrings);
  }
  return [];
};

describe("video bitrate input", () => {
  it("VB-01 accepts integer input including full-width digits and separators", () => {
    for (const [raw, value] of [["6000", 6000], [" 6000 ", 6000], ["６０００", 6000], ["6,000", 6000], ["925", 925]] as const) {
      expect(parseVideoBitrateInput(raw, 3500), raw).toEqual({ status: "ok", value, message: null });
    }
  });

  it("VB-02 rounds decimals to the nearest integer", () => {
    for (const [raw, value] of [["6000.4", 6000], ["6000.5", 6001], ["899.5", 900]] as const) {
      expect(parseVideoBitrateInput(raw, 3500), raw).toEqual({ status: "rounded", value, message: ROUNDED });
    }
  });

  it("VB-03 clamps out-of-range values", () => {
    const cases = [
      ["899", 900],
      ["0", 900],
      ["-50", 900],
      ["899.4", 900],
      ["12001", 12000],
      ["99999999", 12000],
      ["9".repeat(30), 12000]
    ] as const;
    for (const [raw, value] of cases) {
      expect(parseVideoBitrateInput(raw, 3500), raw).toEqual({ status: "clamped", value, message: CLAMPED });
    }
  });

  it("VB-04 keeps the current value for empty input", () => {
    for (const raw of ["", "   "]) {
      expect(parseVideoBitrateInput(raw, 3500)).toEqual({ status: "empty", value: 3500, message: null });
    }
  });

  it("VB-05 rejects non-numeric input and keeps the current value", () => {
    for (const raw of ["abc", "6e3", "0x10", "12k", "6000kbps", "NaN", "Infinity", "6000.5.1", "--5", "+6000", "."]) {
      expect(parseVideoBitrateInput(raw, 3500), raw).toEqual({ status: "invalid", value: 3500, message: INVALID });
    }
  });

  it("VB-06 steps on the 50 kbps grid and clamps", () => {
    const cases: Array<[number, 1 | -1, number]> = [
      [6000, 1, 6050],
      [6000, -1, 5950],
      [6001, 1, 6050],
      [6001, -1, 6000],
      [6049, -1, 6000],
      [12000, 1, 12000],
      [11980, 1, 12000],
      [900, -1, 900],
      [920, -1, 900],
      [Number.NaN, 1, 900]
    ];
    for (const [value, direction, expected] of cases) {
      expect(stepVideoBitrateKbps(value, direction), `${value} ${direction}`).toBe(expected);
    }
  });
});

describe("live video bitrate", () => {
  const stable = { streamStatus: "live", operationInFlight: false, bitrateControlOwner: null, updatePending: false };

  it("LV-01 allows a live bitrate change only on a stable live stream", () => {
    expect(canChangeVideoBitrateLive(stable)).toEqual({ allowed: true, reason: "ok" });
  });

  it("LV-02 reports the blocking reason in a fixed precedence", () => {
    const blocked = { ...stable, operationInFlight: true, bitrateControlOwner: "native", updatePending: true };
    expect(canChangeVideoBitrateLive({ ...blocked, streamStatus: "reconnecting" })).toEqual({
      allowed: false,
      reason: "not-live"
    });
    expect(canChangeVideoBitrateLive(blocked)).toEqual({ allowed: false, reason: "operation-in-flight" });
    expect(canChangeVideoBitrateLive({ ...blocked, operationInFlight: false })).toEqual({
      allowed: false,
      reason: "native-owned"
    });
    expect(canChangeVideoBitrateLive({ ...stable, updatePending: true })).toEqual({
      allowed: false,
      reason: "update-pending"
    });
  });

  it("LV-03 treats a missing control owner as app-owned", () => {
    for (const bitrateControlOwner of [undefined, "app"]) {
      expect(canChangeVideoBitrateLive({ ...stable, bitrateControlOwner }).allowed).toBe(true);
    }
  });

  it("LV-04 builds a live profile that changes only the video bitrate", () => {
    const profile = createDefaultStudioProfile();
    const next = createLiveVideoBitrateProfile(profile, 2500);
    const { width, height, fps, audioBitrateKbps } = profile.quality;
    expect(next.quality).toMatchObject({ videoBitrateKbps: 2500, width, height, fps, audioBitrateKbps });
    expect(resolveQualityEncoderSettings(next.quality)).toEqual(resolveQualityEncoderSettings(profile.quality));
    expect(next.customQualityPresets).toBe(profile.customQualityPresets);
    expect(next.destination).toBe(profile.destination);
  });

  it("LV-05 returns the same profile when the bitrate is unchanged", () => {
    const profile = createDefaultStudioProfile();
    expect(createLiveVideoBitrateProfile(profile, 3500)).toBe(profile);
    expect(createLiveVideoBitrateProfile(profile, 3500.2)).toBe(profile);
  });

  it("LV-06 clamps the requested live bitrate", () => {
    const profile = createDefaultStudioProfile();
    expect(createLiveVideoBitrateProfile(profile, 50).quality.videoBitrateKbps).toBe(900);
    expect(createLiveVideoBitrateProfile(profile, 99999).quality.videoBitrateKbps).toBe(12000);
  });
});

describe("quality editor lock states", () => {
  const busyNote = "処理中は変更できません。完了後に変更できます。";
  const liveRows: Array<[LiveVideoBitrateReason, string, string]> = [
    ["ok", "live-adjustable", "変更は「適用」を押すと配信中のエンコーダーに反映されます。"],
    ["update-pending", "live-pending", "映像ビットレートを適用中です。"],
    ["native-owned", "locked-live", "自動ビットレート制御が有効なため、配信中は手動で変更できません。"],
    ["operation-in-flight", "locked-live", "処理中は変更できません。"],
    ["not-live", "locked-live", "配信が安定してから変更できます。"]
  ];
  const rows: Array<[boolean, boolean, LiveVideoBitrateReason, string, string, string | null, string | null]> = [
    [false, false, "ok", "editable", "editable", null, null],
    [false, true, "ok", "locked-busy", "locked-busy", busyNote, null],
    ...liveRows.flatMap(([reason, videoBitrate, liveNote]) =>
      [true, false].map(
        (setupLocked) =>
          [true, setupLocked, reason, "locked-live", videoBitrate, LIVE_NOTE, liveNote] as [
            boolean, boolean, LiveVideoBitrateReason, string, string, string, string
          ]
      )
    )
  ];

  it.each(rows)(
    "LK-01 derives every lock state from the decision table (isLive=%s setupLocked=%s %s)",
    (isLive, setupLocked, reason, settings, videoBitrate, lockNote, liveNote) => {
      const result = model(createDefaultStudioProfile(), {
        isLive,
        setupLocked,
        liveVideoBitrate: { allowed: reason === "ok", reason }
      });
      expect(result.lock).toEqual({ settings, videoBitrate });
      expect(result.lockNote).toBe(lockNote);
      expect(result.videoBitrate.liveNote).toBe(liveNote);
    }
  );

  it("LK-02 disables every advanced option unless settings are editable", () => {
    const disabledFlags = (overrides?: Partial<QualityEditorInput>) =>
      groups(undefined, overrides).flat().map((option) => option.disabled);
    expect(disabledFlags(liveInput("ok")).every((disabled) => disabled)).toBe(true);
    expect(disabledFlags({ setupLocked: true }).every((disabled) => disabled)).toBe(true);
    expect(disabledFlags().every((disabled) => !disabled)).toBe(true);
    expect(disabledFlags()).toHaveLength(13);
  });

  it("LK-03 exposes the shared bitrate limits", () => {
    const profile = createDefaultStudioProfile();
    expect(model(profile).videoBitrate).toMatchObject({
      value: profile.quality.videoBitrateKbps,
      min: 900,
      max: 12000,
      step: 50
    });
  });
});

describe("quality editor advanced section", () => {
  it("AV-01 keeps advanced settings collapsed by default", () => {
    expect(model().advanced.expandedByDefault).toBe(false);
    expect(model(advancedProfile()).advanced.expandedByDefault).toBe(false);
  });

  it("AV-02 summarizes default encoder settings", () => {
    const { advanced } = model();
    expect(advanced.summary).toBe("キーフレーム 2 秒 / Baseline / CBR / 44.1 kHz / ステレオ");
    expect(advanced.customized).toBe(false);
    expect(advanced.customizedCount).toBe(0);
    expect(advanced.pendingNativeNotice).toBeNull();
  });

  it("AV-03 summarizes non-default settings and shows the not-applied notice", () => {
    const { advanced } = model(advancedProfile());
    expect(advanced.summary).toBe("キーフレーム 4 秒 / High / VBR / 48 kHz / モノラル");
    expect(advanced.customizedCount).toBe(5);
    expect(advanced.pendingNativeNotice).toBe(NOT_APPLIED_JA);
  });

  it("AV-04 marks exactly one selected option per group", () => {
    const all = groups(advancedProfile());
    const selected = all.map((group) => group.filter((option) => option.selected).map((option) => option.value));
    expect(selected).toEqual([[4], ["high"], ["vbr"], [48000], [1]]);
    expect(all.map((group) => group.map((option) => option.value))).toEqual([
      [...qualityKeyframeIntervalOptions],
      [...qualityVideoProfileOptions],
      [...qualityBitrateModeOptions],
      [...qualityAudioSampleRateOptions],
      [...qualityAudioChannelOptions]
    ]);
  });

  it("AV-05 labels every option in Japanese", () => {
    expect(groups().map((group) => group.map((option) => option.label))).toEqual([
      ["1 秒", "2 秒", "3 秒", "4 秒"],
      ["Baseline", "Main", "High"],
      ["CBR（固定）", "VBR（可変）"],
      ["44.1 kHz", "48 kHz"],
      ["モノラル", "ステレオ"]
    ]);
  });
});

describe("quality editor custom presets", () => {
  it("PM-01 lists saved presets with summaries and selection", () => {
    const raid = applyCustomQualitySettings(createDefaultStudioProfile(), {
      width: 1600,
      height: 900,
      fps: 60,
      videoBitrateKbps: 7000,
      audioBitrateKbps: 160
    });
    const first = save(raid, "Raid night");
    const second = save({ ...first.profile, quality: createDefaultStudioProfile().quality }, "Other");
    const { customPresets } = model(applyCustomQualityPreset(second.profile, first.preset.id));
    const summary = "1600x900 / 60 fps / 映像 7000 kbps / 音声 160 kbps";

    expect(customPresets.items.map((item) => item.name)).toEqual(["Raid night", "Other"]);
    expect(customPresets.items[0].summary).toBe(summary);
    expect(customPresets.items[0].accessibilityLabel).toBe(`カスタムプリセット Raid night、${summary}`);
    expect(customPresets.items.map((item) => item.selected)).toEqual([true, false]);
  });

  it("PM-02 blocks saving at the limit", () => {
    const { customPresets } = model(eightPresets());
    expect(customPresets).toMatchObject({ count: 8, limit: 8, canSave: false, saveBlockedReason: "limit-reached" });
  });

  it("PM-03 blocks saving while locked, with lock taking precedence", () => {
    for (const result of [model(eightPresets(), liveInput("ok")), model(undefined, { setupLocked: true })]) {
      expect(result.customPresets.canSave).toBe(false);
      expect(result.customPresets.saveBlockedReason).toBe("locked");
    }
  });

  it("PM-04 allows saving when editable and under the limit", () => {
    const { customPresets } = model();
    expect(customPresets.canSave).toBe(true);
    expect(customPresets.saveBlockedReason).toBeNull();
  });

  it("PM-05 maps every save failure to its Japanese message", () => {
    expect(customQualityPresetErrorMessage("name-empty")).toBe("プリセット名を入力してください。");
    expect(customQualityPresetErrorMessage("name-sensitive")).toBe("プリセット名にストリームキーを含めることはできません。");
    expect(customQualityPresetErrorMessage("name-duplicate")).toBe(
      "同じ名前のプリセットがあります。上書きするか、別の名前を入力してください。"
    );
    expect(customQualityPresetErrorMessage("limit-reached")).toBe(
      "カスタムプリセットは 8 件まで保存できます。不要なプリセットを削除してください。"
    );
  });
});

describe("quality editor copy and sizing", () => {
  it("CY-01 never uses an em-dash in any model string", () => {
    const reasons: LiveVideoBitrateReason[] = ["ok", "not-live", "operation-in-flight", "native-owned", "update-pending"];
    const profiles = [createDefaultStudioProfile(), advancedProfile(), eightPresets()];
    const locks: Array<Partial<QualityEditorInput>> = [
      {},
      { setupLocked: true },
      ...reasons.map((reason) => liveInput(reason))
    ];
    const strings = [
      ...profiles.flatMap((profile) => locks.flatMap((lock) => collectStrings(model(profile, lock)))),
      ...(["name-empty", "name-sensitive", "name-duplicate", "limit-reached"] as const).map(
        customQualityPresetErrorMessage
      )
    ];
    expect(strings.length).toBeGreaterThan(0);
    for (const value of strings) {
      expect(value).not.toMatch(/[\u2014\u2015]/);
    }
  });

  it("CY-02 exposes a 44 point minimum touch size", () => {
    expect(QUALITY_EDITOR_MIN_TOUCH_SIZE).toBe(44);
  });
});
