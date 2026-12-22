import {
  anchorKeys, clampAnchorAxis, validateManualAnchors, type AnchorIssue,
  type SingleImageManualAnchors, type SingleImageManualAnchorKey as AnchorKey, type SingleImageSourcePoint as Point
} from "../domain/singleImageManualAnchors";
import type { LayeredRigImportError, LayeredRigImportRequest } from "./layeredRigAssetWorkflow";
import type { AnchorEditorData, SingleImageOutcome } from "./singleImageLayeredRigAssetWorkflow";

type Size = AnchorEditorData["sourceSize"];
export type AnchorTarget = Omit<LayeredRigImportRequest, "generation">;
export interface AnchorEditor {
  session: AnchorTarget & { sessionId: number; sourceSize: Size; preview: NonNullable<AnchorEditorData["preview"]> };
  generation: number;
  open: boolean;
  selected: AnchorKey;
  manualDraft: SingleImageManualAnchors;
  automaticAnchors: AnchorEditorData["automaticAnchors"];
  stepPx: 1 | 5;
  pendingGeneration: number | null;
  locked: boolean;
  generationIssues: AnchorIssue[];
  error: LayeredRigImportError | null;
}

export const sameTarget = (a: AnchorTarget, b: AnchorTarget) =>
  a.sceneId === b.sceneId && a.sourceId === b.sourceId && a.expectedPackageId === b.expectedPackageId;

export function editorForTarget(editor: AnchorEditor | null, target: AnchorTarget | null, locked: boolean) {
  return editor && target && !locked && sameTarget(editor.session, target) ? editor : null;
}

export function createAnchorEditor(request: LayeredRigImportRequest, outcome: SingleImageOutcome): AnchorEditor | null {
  const { editor } = outcome;
  if (!editor?.preview || Math.min(editor.sourceSize.width, editor.sourceSize.height) < 32 ||
      (outcome.status !== "applied" && outcome.status !== "failed")) return null;
  const { generation, sceneId, sourceId, expectedPackageId } = request;
  return {
    session: { sessionId: generation, sceneId, sourceId, sourceSize: editor.sourceSize, preview: editor.preview,
      expectedPackageId: outcome.status === "applied" ? outcome.packageId : expectedPackageId },
    generation, open: outcome.status === "failed" && editor.reasonCodes.length > 0,
    selected: editor.issues[0]?.keys[0] ?? "eyeL", manualDraft: {}, automaticAnchors: editor.automaticAnchors,
    stepPx: 1, locked: false, pendingGeneration: null, generationIssues: editor.issues,
    error: outcome.status === "failed" ? outcome.error : null
  };
}

export function normalizeImageTap(location: { locationX: number; locationY: number }, layout?: Size | null): Point | null {
  if (!layout) return null;
  const { width, height } = layout;
  const { locationX: x, locationY: y } = location;
  if (![width, height, x, y].every(Number.isFinite) || width <= 0 || height <= 0 ||
      x < 0 || x > width || y < 0 || y > height) return null;
  return { x: clampAnchorAxis(x / width), y: clampAnchorAxis(y / height) };
}

const fallback = {
  eyeL: { x: 0.62, y: 0.36 }, eyeR: { x: 0.38, y: 0.36 },
  mouth: { x: 0.5, y: 0.5 }, neck: { x: 0.5, y: 0.64 }
};
export const anchorNames = { eyeL: "左目", eyeR: "右目", mouth: "口", neck: "顎と首の境界" };
export const directions = {
  left: [-1, 0, "←", "左"], right: [1, 0, "→", "右"], up: [0, -1, "↑", "上"], down: [0, 1, "↓", "下"]
} as const;
export type Direction = keyof typeof directions;
const available = (s: AnchorEditor) => !s.locked && s.pendingGeneration === null;
const editable = (s: AnchorEditor) => available(s) && s.open;

export function displayAnchor(s: AnchorEditor, key: AnchorKey) {
  const auto = s.automaticAnchors[key];
  const manual = s.manualDraft[key];
  const point = manual ?? auto?.point ?? fallback[key];
  const kind = manual ? "手動" : !auto ? "未検出" : auto.evidence === "observed" ? "自動" : "候補";
  const coordinates = [point.x, point.y].map(n => (n * 100).toFixed(2) + "%").join(" / ");
  return { key, point, kind, coordinates, selected: key === s.selected };
}

export const toggleEditor = (s: AnchorEditor) => available(s) ? { ...s, open: !s.open } : s;
export const selectAnchor = (s: AnchorEditor, selected: AnchorKey) => editable(s) ? { ...s, selected } : s;
export const setStep = (s: AnchorEditor, stepPx: 1 | 5) => editable(s) ? { ...s, stepPx } : s;
export const resetAnchors = (s: AnchorEditor): AnchorEditor =>
  editable(s) ? { ...s, manualDraft: {}, generationIssues: [] } : s;

export function placeAnchor(s: AnchorEditor, point: Point): AnchorEditor {
  const old = s.manualDraft[s.selected];
  if (!editable(s) || (old?.x === point.x && old.y === point.y) ||
      !normalizeImageTap({ locationX: point.x, locationY: point.y }, { width: 1, height: 1 })) return s;
  return { ...s, manualDraft: { ...s.manualDraft, [s.selected]: { ...point } }, generationIssues: [] };
}

export function canMove(s: AnchorEditor, direction: Direction) {
  const { x, y } = displayAnchor(s, s.selected).point;
  return editable(s) && ({ left: x > 0, right: x < 1, up: y > 0, down: y < 1 })[direction];
}

export function moveAnchor(s: AnchorEditor, direction: Direction) {
  if (!canMove(s, direction)) return s;
  const { width, height } = s.session.sourceSize;
  const [dx, dy] = directions[direction];
  const { x, y } = displayAnchor(s, s.selected).point;
  return placeAnchor(s, { x: clampAnchorAxis(x + dx * s.stepPx / width), y: clampAnchorAxis(y + dy * s.stepPx / height) });
}

const issueMessages = {
  "eye-order": "左目を画面右、右目を画面左に置いてください。",
  "mouth-order": "口を目より下に置いてください。",
  "neck-order": "顎と首の境界を口より下に置いてください。",
  "invalid-point": "画像内に置いてください。",
  unsupported: "画像上で位置を確認してください。"
};
export function anchorEditorView(s: AnchorEditor) {
  const validationIssues = validateManualAnchors(s.manualDraft).issues;
  const issues = validationIssues.length ? validationIssues : s.generationIssues;
  return {
    state: s, validationIssues, pins: anchorKeys.map(key => displayAnchor(s, key)),
    messages: issues.map(issue => (issue.keys.map(key => anchorNames[key]).join("・") || "位置") + "：" + issueMessages[issue.reason]),
    canRegenerate: editable(s) && !validationIssues.length, disabled: !editable(s),
    toggleState: { disabled: !available(s), expanded: s.open, busy: s.pendingGeneration !== null }
  };
}

export function startRegeneration(s: AnchorEditor, generation: number) {
  if (generation <= s.generation || !anchorEditorView(s).canRegenerate) return null;
  return { ...s, generation, pendingGeneration: generation };
}

export function finishRegeneration(s: AnchorEditor | null, sessionId: number, request: LayeredRigImportRequest,
  outcome: SingleImageOutcome): AnchorEditor | null {
  if (!s || s.locked || s.session.sessionId !== sessionId || s.pendingGeneration !== request.generation ||
      !sameTarget(s.session, request)) return s;
  if (outcome.status !== "applied" && outcome.status !== "failed") return null;
  return { ...s, pendingGeneration: null, open: true,
    session: { ...s.session, expectedPackageId: outcome.status === "applied" ? outcome.packageId : request.expectedPackageId },
    automaticAnchors: { ...outcome.editor?.automaticAnchors, ...s.automaticAnchors },
    generationIssues: outcome.editor?.issues ?? [], error: outcome.status === "failed" ? outcome.error : null };
}
