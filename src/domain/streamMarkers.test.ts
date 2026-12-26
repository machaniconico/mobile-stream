import { afterEach, expect, it, vi } from "vitest";
import {
  appendStreamMarker,
  createMarkerChapters,
  formatMarkerTimestamp,
  getMarkerSecond,
  MAX_STREAM_MARKERS,
  sanitizeMarkerLabel
} from "./streamMarkers";

afterEach(() => vi.unstubAllGlobals());

it.each([
  [0, "00:00"], [59, "00:59"], [60, "01:00"], [3599, "59:59"],
  [3600, "01:00:00"], [3661, "01:01:01"], [360000, "100:00:00"]
])("formats second %i as %s", (second, expected) => {
  expect(formatMarkerTimestamp(second)).toBe(expected);
});

it("accepts only elapsed values that can be floored to nonnegative safe integers", () => {
  for (const invalid of [NaN, Infinity, -Infinity, -0.1, Number.MAX_SAFE_INTEGER + 1]) {
    expect(getMarkerSecond(invalid)).toBeNull();
  }
  expect(getMarkerSecond(-0)).toBe(0);
  expect(getMarkerSecond(12.99)).toBe(12);
  expect(getMarkerSecond(Number.MAX_SAFE_INTEGER)).toBe(Number.MAX_SAFE_INTEGER);
  expect(getMarkerSecond(null as unknown as number)).toBeNull();
  expect(getMarkerSecond("12.99" as unknown as number)).toBeNull();
});

it("returns duplicate status before full status and leaves the original array in place", () => {
  const first = { elapsedSeconds: 0, category: "見どころ", label: "最初" } as const;
  expect(appendStreamMarker([], first)).toEqual({ markers: [first], status: "added" });
  const full = Array.from({ length: MAX_STREAM_MARKERS }, (_, elapsedSeconds) => ({ ...first, elapsedSeconds }));
  const duplicate = appendStreamMarker(full, { ...first, label: "二回目" });
  expect(duplicate.status).toBe("duplicate");
  expect(duplicate.markers).toBe(full);
  expect(duplicate.markers[0]).toEqual(first);
  const overflow = appendStreamMarker(full, { ...first, elapsedSeconds: MAX_STREAM_MARKERS });
  expect(overflow.status).toBe("full");
  expect(overflow.markers).toBe(full);
});

it("collapses whitespace to a single line and uses the category for blank labels", () => {
  expect(sanitizeMarkerLabel("\t最初\r\n　次\u0085最後\u2028 ", "見どころ")).toBe("最初 次 最後");
  expect(sanitizeMarkerLabel("\t　\n", "切り抜き")).toBe("切り抜き");
});

it.each(["\u200b", "\u202e", "\u0000"])("uses the preset category for an invisible label (%j)", label => {
  expect(sanitizeMarkerLabel(label, "話題切替")).toBe("話題切替");
});

it("redacts a complete credential before the label cap can leave a partial value", () => {
  const prefix = "あ".repeat(59);
  const fixtureKey = ["sk", "-", "abc".repeat(14)].join("");
  expect(sanitizeMarkerLabel(`${prefix} ${fixtureKey}`, "トラブル")).toBe(`${prefix} [redacted]`);
  expect(sanitizeMarkerLabel("Bearer\u0085sampletokenabcdefgh", "トラブル")).toBe("Bearer [redacted]");
});

it.each([false, true])("caps labels at 80 UTF-16 units on a grapheme boundary (without Intl=%s)", withoutIntl => {
  if (withoutIntl) vi.stubGlobal("Intl", undefined);

  for (const grapheme of ["😀", "e\u0301", "👩‍👩‍👦"]) {
    const fits = "あ".repeat(80 - grapheme.length) + grapheme;
    const spills = "あ".repeat(81 - grapheme.length);
    const capped = sanitizeMarkerLabel(`${fits}続き`, "見どころ");
    expect(capped).toHaveLength(80);
    expect(capped).toBe(fits);
    expect(sanitizeMarkerLabel(`${spills}${grapheme}続き`, "見どころ")).toBe(spills);
  }
});

it("leaves the draft empty with no markers", () => {
  expect(createMarkerChapters([])).toEqual({ chapters: "", warnings: [] });
});

it("exports sorted chapters with a real zero marker and redacts each label again", () => {
  const markers = [
    { elapsedSeconds: 3600, category: "切り抜き", label: "stream_key=sample-private-value\n最後" },
    { elapsedSeconds: 0, category: "見どころ", label: "開始" },
    { elapsedSeconds: 10, category: "トラブル", label: " \u200b\u202e\u0000 " }
  ] as const;
  expect(createMarkerChapters(markers)).toEqual({
    chapters: "00:00 開始\n00:10 トラブル\n01:00:00 stream_key=[redacted] 最後",
    warnings: ["最後のチャプターの開始時刻をアップロード後の動画の長さと照合してください。"]
  });
  expect(markers.map(marker => marker.elapsedSeconds)).toEqual([3600, 0, 10]);
});

it("counts a synthetic intro toward the minimum and checks the intro gap", () => {
  const first = { elapsedSeconds: 9, category: "話題切替", label: "次の話題" } as const;
  const short = createMarkerChapters([first]);
  expect(short.chapters).toBe("00:00 イントロ\n00:09 次の話題");
  expect(short.warnings).toEqual([
    "YouTube のチャプターには3行以上必要です。",
    "チャプターの間隔は10秒以上にしてください。",
    "最後のチャプターの開始時刻をアップロード後の動画の長さと照合してください。"
  ]);

  const next = { ...first, elapsedSeconds: 19 };
  expect(createMarkerChapters([first, next]).warnings).toEqual(short.warnings.slice(1));
  expect(createMarkerChapters([{ ...first, elapsedSeconds: 10 }, next]).warnings).toEqual(short.warnings.slice(1));
  expect(createMarkerChapters([{ ...first, elapsedSeconds: 10 }, { ...next, elapsedSeconds: 20 }]).warnings)
    .toEqual(short.warnings.slice(2));
});
