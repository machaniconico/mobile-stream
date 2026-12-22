import { describe, expect, it } from "vitest";
import { anchorKeys } from "../domain/singleImageManualAnchors";
import { describeLayeredRigGenerationError } from "./layeredRigAssetWorkflow";
import {
  anchorEditorView, canMove, createAnchorEditor, displayAnchor, editorForTarget, finishRegeneration, moveAnchor, normalizeImageTap,
  placeAnchor, resetAnchors, selectAnchor, setStep, startRegeneration, toggleEditor, type AnchorEditor
} from "./layeredRigAnchorEditorModel";
import type { AnchorEditorData, SingleImageOutcome } from "./singleImageLayeredRigAssetWorkflow";
import { createDefaultScene } from "../domain/scene";

const request = { generation: 1, sourceId: "rig", sceneId: "one", expectedPackageId: "old" };
const sourceSize = { width: 768, height: 384 };
const auto = { provenance: "pixel-features", evidence: "observed", point: { x: 0.7, y: 0.4 } } as const;
const data: AnchorEditorData = {
  sourceSize, picked: { ...sourceSize, rgbaBase64: "private" }, preview: { width: 512, height: 256, uri: "png" },
  automaticAnchors: { eyeL: auto, eyeR: { ...auto, evidence: "proposal" } },
  issues: [{ keys: ["mouth"], reason: "unsupported" }], reasonCodes: ["E_LANDMARKS_UNSUPPORTED"]
};
const failure: SingleImageOutcome = { status: "failed", editor: data,
  error: describeLayeredRigGenerationError(new Error("E_RIG_GENERATION_BLOCKED")) };
const success: SingleImageOutcome = { status: "applied", packageId: "new", packageHash: "hash",
  scene: createDefaultScene(), editor: { ...data, issues: [], reasonCodes: [] } };
const initial = createAnchorEditor(request, failure)!;
const point = { x: 0.5, y: 0.5 };
const next = { ...request, generation: 2 };

describe("mobile anchor editor", () => {
  it("opens on a failed part, keeps bytes private and preserves only touched points", () => {
    expect(createAnchorEditor(request, success)).toMatchObject({ open: false, session: { expectedPackageId: "new" } });
    expect(initial).toMatchObject({ open: true, selected: "mouth", stepPx: 1 });
    expect(JSON.stringify(initial)).not.toContain("private");
    expect(anchorEditorView(initial).pins.map(p => p.kind)).toEqual(["自動", "候補", "未検出", "未検出"]);
    expect(anchorEditorView(initial).canRegenerate).toBe(true);
    for (const key of anchorKeys) {
      const selected = selectAnchor(initial, key);
      const placed = placeAnchor(selected, point);
      expect(placed.manualDraft).toEqual({ [key]: point });
      expect(displayAnchor(placed, key).kind).toBe("手動");
      expect(placed.generationIssues).toEqual([]);
      expect(toggleEditor(toggleEditor(placed))).toEqual(placed);
      expect(resetAnchors(setStep(placed, 5))).toMatchObject({ selected: key, stepPx: 5, manualDraft: {}, generationIssues: [] });
    }
  });

  it("moves from the provisional point in source pixels with no intermediate rounding", () => {
    for (const [direction, dx, dy] of [["left",-1,0],["right",1,0],["up",0,-1],["down",0,1]] as const) {
      const moved = moveAnchor(initial, direction);
      expect(moved.manualDraft.mouth).toEqual({ x: 0.5 + dx/768, y: 0.5 + dy/384 });
      let small = initial;
      let big = setStep(initial, 5);
      for (let i = 0; i < 10; i++) small = moveAnchor(small, direction);
      for (let i = 0; i < 2; i++) big = moveAnchor(big, direction);
      for (const axis of ["x", "y"] as const) expect(small.manualDraft.mouth![axis]).toBeCloseTo(big.manualDraft.mouth![axis], 12);
    }
  });

  it("includes corners, clamps overshoot and ignores presses at an edge", () => {
    for (const x of [0, 1]) for (const y of [0, 1]) {
      expect(normalizeImageTap({ locationX: x*768, locationY: y*384 }, sourceSize)).toEqual({ x, y });
      const horizontal = x ? "right" : "left", vertical = y ? "down" : "up";
      const near = placeAnchor(setStep(initial, 5), { x: x ? 1-1/768 : 1/768, y: y ? 1-1/384 : 1/384 });
      const edge = moveAnchor(moveAnchor(near, horizontal), vertical);
      expect(edge.manualDraft.mouth).toEqual({ x, y });
      for (const d of [horizontal, vertical] as const) {
        expect(canMove(edge, d)).toBe(false);
        expect(moveAnchor(edge, d)).toBe(edge);
      }
    }
    const tap = { locationX: 1, locationY: 1 };
    expect(normalizeImageTap(tap, null)).toBeNull();
    for (const n of [0, -1, NaN, Infinity, -Infinity]) {
      expect(normalizeImageTap(tap, { width: n, height: 1 })).toBeNull();
      expect(normalizeImageTap(tap, { width: 1, height: n })).toBeNull();
    }
    for (const n of [-1, 769, NaN, Infinity, -Infinity]) {
      expect(normalizeImageTap({ ...tap, locationX: n }, sourceSize)).toBeNull();
      expect(normalizeImageTap({ ...tap, locationY: n }, sourceSize)).toBeNull();
    }
  });

  it("validates manual points only, including equal axes", () => {
    const full = { eyeL: { x: .6, y: .3 }, eyeR: { x: .4, y: .3 }, mouth: point, neck: { x: .5, y: .7 } };
    for (const manualDraft of [{}, { neck: point }, full]) expect(anchorEditorView({ ...initial, manualDraft }).canRegenerate).toBe(true);
    for (const manualDraft of [{ ...full, unknown: point }, { mouth: { x: -1, y: 1 } },
      { ...full, eyeL: full.eyeR }, { ...full, eyeL: full.eyeR, eyeR: full.eyeL },
      { ...full, mouth: full.eyeR }, { ...full, mouth: { x: .5, y: .1 } },
      { ...full, neck: point }, { ...full, neck: full.eyeR }]) {
      const state = { ...initial, manualDraft };
      expect(anchorEditorView(state).canRegenerate).toBe(false);
      expect(startRegeneration(state, 2)).toBeNull();
    }
  });

  it("rejects edits while closed, locked or waiting and drops obsolete results", () => {
    const pending = startRegeneration(initial, 2)!;
    for (const state of [toggleEditor(initial), { ...initial, locked: true }, pending]) {
      expect(selectAnchor(state, "neck")).toBe(state);
      expect(setStep(state, 5)).toBe(state);
      expect(placeAnchor(state, point)).toBe(state);
      expect(moveAnchor(state, "up")).toBe(state);
      expect(resetAnchors(state)).toBe(state);
      expect(startRegeneration(state, 3)).toBeNull();
    }
    for (const change of [{ generation: 3 }, { sourceId: "other" }, { sceneId: "other" }, { expectedPackageId: "other" }])
      expect(finishRegeneration(pending, 1, { ...next, ...change }, success)).toBe(pending);
    expect(finishRegeneration(pending, 9, next, success)).toBe(pending);
    for (const status of ["cancelled","superseded","stale"] as const) {
      const discarded = finishRegeneration(pending, 1, next, { status });
      expect(discarded).toBeNull();
      expect(finishRegeneration(discarded, 1, next, success)).toBeNull();
    }
  });

  it("cannot revive a discarded target after a switch, removal, lock or new import", () => {
    const pending = startRegeneration(initial, 2);
    expect(editorForTarget(pending, request, false)).toBe(pending);
    for (const target of [null, { ...request, sceneId: "two" }, { ...request, sourceId: "else" },
      { ...request, expectedPackageId: "" }, { ...request, expectedPackageId: "external" }]) {
      const discarded = editorForTarget(pending, target, false);
      expect(discarded).toBeNull();
      expect(finishRegeneration(discarded, 1, next, success)).toBeNull();
    }
    expect(editorForTarget(pending, request, true)).toBeNull();
    const replacement = createAnchorEditor({ ...request, generation: 3 }, success);
    expect(finishRegeneration(replacement, 1, next, failure)).toBe(replacement);
  });

  it("retains the draft after failure and only fills missing detections after success", () => {
    const edited = moveAnchor(initial, "down");
    const failed = finishRegeneration(startRegeneration(edited, 2), 1, next, failure)!;
    expect(failed.manualDraft).toEqual(edited.manualDraft);
    expect(anchorEditorView(failed).canRegenerate).toBe(true);
    const result: AnchorEditor = finishRegeneration(startRegeneration(failed, 3), 1, { ...next, generation: 3 },
      { ...success, editor: { ...data, automaticAnchors: { eyeL: { ...auto, point }, neck: auto } } })!;
    expect(result).toMatchObject({ open: true, pendingGeneration: null, session: { expectedPackageId: "new" } });
    expect(resetAnchors(result).automaticAnchors).toEqual({ ...data.automaticAnchors, neck: auto });
  });
});
