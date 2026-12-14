import { describe, expect, it } from "vitest";
import { requiredBrowserUiTextChecks } from "./browser-ui-required-text.mjs";

describe("browser UI required text checks", () => {
  it("locks release evidence text for core streaming and quick subtitle controls", () => {
    expect(requiredBrowserUiTextChecks).toEqual([
      "MobileLiveCaster",
      "ソース",
      "配信開始",
      "配信設定",
      "PNGTuber",
      "RTMPS",
      "顔トラッキング入力",
      "頭部可動域",
      "リグ品質",
      "端末リソース",
      "字幕",
      "クイック字幕",
      "字幕デッキ",
      "カスタムデッキ",
      "プリセット動作",
      "次に予約",
      "固定表示",
      "字幕を隠す"
    ]);
  });
});
