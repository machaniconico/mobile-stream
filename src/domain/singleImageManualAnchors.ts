import type { SingleImageFitTransform } from "./singleImageLayeredRigSegmentation";

export const anchorKeys = ["eyeL", "eyeR", "mouth", "neck"] as const;
export type SingleImageManualAnchorKey = typeof anchorKeys[number];
export type SingleImageSourcePoint = Readonly<{ x: number; y: number }>;
export type SingleImageManualAnchors = Readonly<Partial<Record<SingleImageManualAnchorKey, SingleImageSourcePoint>>>;
export type AnchorDiagnostic = {
  point: SingleImageSourcePoint;
  provenance: "semantic-detector" | "pixel-features" | "manual";
  evidence: "proposal" | "observed";
};
export type AnchorIssue = {
  keys: readonly SingleImageManualAnchorKey[];
  reason: "invalid-point" | "eye-order" | "mouth-order" | "neck-order" | "unsupported";
  invalidKey?: string;
};
export type AnchorEditorDiagnostics = {
  detectedAnchors: Partial<Record<SingleImageManualAnchorKey, AnchorDiagnostic>>;
  issues?: readonly AnchorIssue[];
};
export type AnchorOptions = {
  manualAnchors?: SingleImageManualAnchors | null;
  onAnchorDiagnostics?: (diagnostics: AnchorEditorDiagnostics) => void;
};

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const axis = (n: unknown): n is number => typeof n === "number" && n >= 0 && n <= 1;

export function validateManualAnchors(input: unknown): { anchors?: SingleImageManualAnchors; issues: AnchorIssue[] } {
  const issues: AnchorIssue[] = [];
  if (input == null) return { issues };
  if (!record(input)) return { issues: [{ keys: [], reason: "invalid-point" }] };
  const copy: Partial<Record<SingleImageManualAnchorKey, SingleImageSourcePoint>> = {};
  for (const [name, p] of Object.entries(input)) {
    const key = anchorKeys.find(k => k === name);
    if (!key || !record(p) || !axis(p.x) || !axis(p.y) || Object.keys(p).length !== 2) {
      issues.push({ keys: key ? [key] : [], invalidKey: name, reason: "invalid-point" });
    } else copy[key] = Object.freeze({ x: p.x, y: p.y });
  }
  const { eyeL, eyeR, mouth, neck } = copy;
  if (eyeL && eyeR && eyeL.x <= eyeR.x) issues.push({ keys: ["eyeL", "eyeR"], reason: "eye-order" });
  for (const key of ["eyeL", "eyeR"] as const) {
    if (mouth && copy[key] && mouth.y <= copy[key].y) issues.push({ keys: ["mouth", key], reason: "mouth-order" });
  }
  if (mouth && neck && neck.y <= mouth.y) issues.push({ keys: ["neck", "mouth"], reason: "neck-order" });
  return { issues, anchors: !issues.length && Object.keys(copy).length ? Object.freeze(copy) : undefined };
}

export function projectAnchor(p: SingleImageSourcePoint, fit: SingleImageFitTransform) {
  return { x: fit.offsetX + p.x * fit.fittedWidth, y: fit.offsetY + p.y * fit.fittedHeight };
}

export const clampAnchorAxis = (n: number) => Math.max(0, Math.min(1, n));
export function sourceAnchor(p: SingleImageSourcePoint, fit: SingleImageFitTransform) {
  const x = (p.x - fit.offsetX) / fit.fittedWidth, y = (p.y - fit.offsetY) / fit.fittedHeight;
  if (![x, y].every(n => n >= -1e-9 && n <= 1 + 1e-9)) return;
  return { x: clampAnchorAxis(x), y: clampAnchorAxis(y) };
}
