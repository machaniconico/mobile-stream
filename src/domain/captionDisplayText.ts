import { graphemeSegments } from "unicode-segmenter/grapheme";

const isJoinerNeighbor = (unit: string | undefined): boolean =>
  unit !== undefined && unit.charCodeAt(0) > 0x7f && !/[\s\u200c\u200d]/.test(unit);

const isWhitespaceSegment = (segment: string): boolean => segment.trim().length === 0;

const trimDisplayWhitespace = (value: string): string => {
  if (!/^\s|\s$/.test(value)) {
    return value;
  }
  let start = value.length;
  let end = 0;
  for (const { index, segment } of graphemeSegments(value)) {
    if (!isWhitespaceSegment(segment)) {
      start = Math.min(start, index);
      end = index + segment.length;
    }
  }
  return value.slice(start, end);
};

export const normalizeCaptionDisplayWhitespace = (value: string): string =>
  trimDisplayWhitespace(
    value
      .replace(/[\u0000-\u001f\u007f-\u009f\u200b\u200e-\u200f\u202a-\u202e]/g, " ")
      .replace(/[\u200c\u200d]/g, (joiner: string, index: number, text: string) =>
        isJoinerNeighbor(text[index - 1]) && isJoinerNeighbor(text[index + 1]) ? joiner : " "
      )
      .replace(/\s+/g, " ")
  );

export const truncateDisplayText = (value: string, maxLength: number, suffix = ""): string => {
  if (value.length <= maxLength) {
    return value;
  }
  const budget = maxLength - suffix.length;
  let end = 0;
  for (const { index, segment } of graphemeSegments(value)) {
    const next = index + segment.length;
    if (next > budget) {
      break;
    }
    if (!isWhitespaceSegment(segment)) {
      end = next;
    }
  }
  return value.slice(0, end) + suffix;
};

export const breakDisplayToken = (value: string, maxCodePoints: number): string => {
  if (value.length <= maxCodePoints) {
    return value;
  }
  const chunks: string[] = [];
  let from = 0;
  let size = 0;
  for (const { index, segment } of graphemeSegments(value)) {
    const points = Array.from(segment).length;
    if (size > 0 && size + points > maxCodePoints) {
      chunks.push(value.slice(from, index));
      from = index;
      size = 0;
    }
    size += points;
  }
  chunks.push(value.slice(from));
  return chunks.join(" ");
};
