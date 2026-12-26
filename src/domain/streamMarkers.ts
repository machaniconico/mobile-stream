import { normalizeCaptionDisplayWhitespace, truncateDisplayText } from "./captionDisplayText";
import { redactSensitiveText } from "./sensitiveText";

export const MARKER_CATEGORIES = ["見どころ", "切り抜き", "話題切替", "トラブル"] as const;
export type MarkerCategory = typeof MARKER_CATEGORIES[number];

export interface StreamMarker {
  elapsedSeconds: number;
  category: MarkerCategory;
  label: string;
}

export const MAX_STREAM_MARKERS = 100;
const MAX_MARKER_LABEL_LENGTH = 80;

type MarkerAddStatus = "added" | "duplicate" | "full";

export function getMarkerSecond(elapsedSeconds: number): number | null {
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds < 0) return null;
  const second = Math.floor(elapsedSeconds);
  return Number.isSafeInteger(second) ? Math.max(0, second) : null;
}

export function sanitizeMarkerLabel(label: string, category: MarkerCategory): string {
  const safe = redactSensitiveText(normalizeCaptionDisplayWhitespace(label));
  return truncateDisplayText(safe, MAX_MARKER_LABEL_LENGTH, "") || category;
}

export function appendStreamMarker(markers: readonly StreamMarker[], marker: StreamMarker): {
  markers: readonly StreamMarker[];
  status: MarkerAddStatus;
} {
  if (markers.some(item => item.elapsedSeconds === marker.elapsedSeconds)) return { markers, status: "duplicate" };
  if (markers.length >= MAX_STREAM_MARKERS) return { markers, status: "full" };
  return { markers: [...markers, marker], status: "added" };
}

export function formatMarkerTimestamp(elapsedSeconds: number): string {
  const hours = Math.floor(elapsedSeconds / 3600);
  const minutes = Math.floor(elapsedSeconds / 60) % 60;
  const seconds = elapsedSeconds % 60;
  const parts = hours ? [hours, minutes, seconds] : [minutes, seconds];
  return parts.map(part => String(part).padStart(2, "0")).join(":");
}

export function createMarkerChapters(markers: readonly StreamMarker[]): { chapters: string; warnings: string[] } {
  if (!markers.length) return { chapters: "", warnings: [] };

  const sorted = [...markers].sort((left, right) => left.elapsedSeconds - right.elapsedSeconds);
  const rows = sorted.map(marker => ({
    elapsedSeconds: marker.elapsedSeconds,
    title: sanitizeMarkerLabel(marker.label, marker.category)
  }));
  if (rows[0].elapsedSeconds > 0) rows.unshift({ elapsedSeconds: 0, title: "イントロ" });

  const warnings: string[] = [];
  if (rows.length < 3) warnings.push("YouTube のチャプターには3行以上必要です。");
  if (rows.some((row, index) => index > 0 && row.elapsedSeconds - rows[index - 1].elapsedSeconds < 10)) {
    warnings.push("チャプターの間隔は10秒以上にしてください。");
  }
  warnings.push("最後のチャプターの開始時刻をアップロード後の動画の長さと照合してください。");

  const chapters = rows.map(row => `${formatMarkerTimestamp(row.elapsedSeconds)} ${row.title}`).join("\n");
  return { chapters, warnings };
}
