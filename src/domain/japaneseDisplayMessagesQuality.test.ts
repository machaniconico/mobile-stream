import { describe, expect, it } from "vitest";
import { localizePlatformQualityRecommendation, localizeReadinessIssueMessage } from "./japaneseDisplayMessages";
import { createPlatformQualityRecommendation } from "./platformQualityRecommendation";
import { applyDestinationPreset, createDefaultStudioProfile } from "./profiles";

const cases: Array<[string, string, string]> = [
  [
    "quality-encoder-settings-not-applied",
    "Advanced encoder settings are saved but not applied by this build. The stream uses 2 second keyframes, Baseline profile, CBR, and 44.1 kHz stereo audio.",
    "エンコーダーの詳細設定は保存されますが、このビルドの配信には反映されません。配信はキーフレーム間隔 2 秒、Baseline、CBR、44.1 kHz ステレオで行われます。"
  ],
  [
    "quality-twitch-keyframe-interval",
    "Twitch guidance expects a 2 second keyframe interval.",
    "Twitch の目安ではキーフレーム間隔は 2 秒です。"
  ],
  ["quality-twitch-bitrate-mode", "Twitch guidance expects CBR rate control.", "Twitch の目安ではレート制御は CBR です。"],
  [
    "quality-youtube-keyframe-interval",
    "YouTube guidance recommends a 2 second keyframe interval.",
    "YouTube の目安ではキーフレーム間隔は 2 秒が推奨です。"
  ],
  [
    "quality-youtube-bitrate-mode",
    "YouTube guidance recommends CBR rate control.",
    "YouTube の目安ではレート制御は CBR が推奨です。"
  ]
];

const localizedIssues = () =>
  cases.map(([code, message]) =>
    localizeReadinessIssueMessage({ code, message, severity: "warning", field: "quality" })
  );

const localizedChanges = () => {
  const profile = applyDestinationPreset(createDefaultStudioProfile(), "youtube-live-rtmps");
  return localizePlatformQualityRecommendation(
    createPlatformQualityRecommendation({
      ...profile,
      quality: {
        id: "quality-test",
        name: "Test quality",
        width: 1600,
        height: 900,
        fps: 30,
        videoBitrateKbps: 7000,
        audioBitrateKbps: 192,
        keyframeIntervalSec: 1,
        bitrateMode: "vbr"
      }
    })
  ).changes;
};

describe("japanese quality messages", () => {
  it("JA-01 localizes every new readiness code", () => {
    expect(localizedIssues()).toEqual(cases.map(([, , japanese]) => japanese));
  });

  it("JA-02 localizes the new platform change lines", () => {
    expect(localizedChanges().slice(-2)).toEqual(["キーフレーム間隔: 1 s から 2 s", "レート制御: VBR から CBR"]);
  });

  it("JA-03 keeps existing change lines localized", () => {
    expect(localizedChanges().slice(0, 3)).toEqual([
      "解像度: 1600x900 から 1920x1080",
      "映像ビットレート: 7000 kbps から 10000 kbps",
      "音声ビットレート: 192 kbps から 128 kbps"
    ]);
  });

  it("JA-04 uses no em-dash in the new localized strings", () => {
    for (const value of [...localizedIssues(), ...localizedChanges()]) {
      expect(value).not.toContain("\u2014");
    }
  });
});
