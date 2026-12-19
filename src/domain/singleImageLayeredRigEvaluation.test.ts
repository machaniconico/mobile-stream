import { describe, expect, it } from "vitest";
import { LAYERED_RIG_LAYER_IDS } from "./layeredRigPackageContract";
import {
  computeAnchorErrorPx, computeBoundaryF1, computeClassIoUs, computeForegroundIoU,
  computeOptionalPartFalsePositiveRate, createDefaultEvaluationStrategies,
  createDefaultSingleImageEvaluationSuite, evaluatePhase0GoNoGo, evaluateSingleImageLayeredRigSuite,
  type SingleImageEvaluationSummary
} from "./singleImageLayeredRigEvaluation";
import type { SingleImageLayeredPartId } from "./singleImageLayeredRigSegmentation";

const label = (id: SingleImageLayeredPartId) => LAYERED_RIG_LAYER_IDS.indexOf(id) + 1;

describe("single-image evaluation metrics", () => {
  it("computes foreground overlap from nonzero labels", () => {
    const empty = new Uint8Array(3);
    const truth = Uint8Array.of(label("face"), label("mouth"), 0);
    expect(computeForegroundIoU(empty, empty)).toBe(1);
    expect(computeForegroundIoU(Uint8Array.of(1, 1, 0), truth)).toBe(1);
    expect(computeForegroundIoU(Uint8Array.of(0, 0, 1), truth)).toBe(0);
    expect(computeForegroundIoU(Uint8Array.of(1, 0, 1), truth)).toBeCloseTo(1 / 3);
  });

  it("allows one and two pixel shifts, with empty and disjoint boundary handling", () => {
    const width = 16, height = 10;
    const square = (left: number) => {
      const mask = new Uint8Array(width * height);
      for (let y = 3; y < 6; y++) mask.fill(1, y * width + left, y * width + left + 3);
      return mask;
    };
    const empty = new Uint8Array(width * height), truth = square(2);
    expect(computeBoundaryF1(empty, empty, width, height)).toBe(1);
    expect(computeBoundaryF1(empty, truth, width, height)).toBe(0);
    expect(computeBoundaryF1(truth, truth, width, height)).toBe(1);
    expect(computeBoundaryF1(square(3), truth, width, height)).toBe(1);
    expect(computeBoundaryF1(square(4), truth, width, height)).toBe(1);
    expect(computeBoundaryF1(square(5), truth, width, height)).toBeLessThan(1);
    expect(computeBoundaryF1(square(10), truth, width, height)).toBe(0);
  });

  it("returns null for classes absent in both masks and zero for a one-sided class", () => {
    const truth = Uint8Array.of(label("face"), label("face"), label("mouth"), 0);
    const actual = Uint8Array.of(label("face"), 0, label("mouth"), label("objects"));
    expect(computeClassIoUs(actual, truth)).toMatchObject({
      face: 0.5, mouth: 1, objects: 0, "back-hair": null
    });
  });

  it("counts absent optional slots with predictions rather than their pixel areas", () => {
    const truth = Uint8Array.of(label("legwear"), 0, 0, label("face"));
    const actual = Uint8Array.of(label("legwear"), label("objects"), label("objects"), label("face"));
    expect(computeOptionalPartFalsePositiveRate(actual, truth)).toBeCloseTo(1 / 3);
    expect(computeOptionalPartFalsePositiveRate(truth, truth)).toBe(0);
    const allPresent = Uint8Array.of(label("legwear"), label("objects"), label("handwear"), label("bottomwear"));
    expect(computeOptionalPartFalsePositiveRate(allPresent, allPresent)).toBe(0);
  });

  it("computes Euclidean anchor distances in canvas pixels", () => {
    const truth = { leftEye: { x: 0.25, y: 0.25 }, rightEye: { x: 0.75, y: 0.25 }, mouthCenter: { x: 0.5, y: 0.5 } };
    const actual = { leftEye: { x: 0.25 + 3 / 768, y: 0.25 + 4 / 768 },
      rightEye: { x: 0.75, y: 0.25 }, mouthCenter: { x: 0.5, y: 0.5 + 7 / 768 } };
    const error = computeAnchorErrorPx(actual, truth);
    expect(error?.leftEyePx).toBeCloseTo(5);
    expect(error?.rightEyePx).toBe(0);
    expect(error?.mouthPx).toBeCloseTo(7);
    expect(error?.meanPx).toBeCloseTo(4);
    expect(computeAnchorErrorPx(actual, truth, 384)?.meanPx).toBeCloseTo(2);
  });
});

function makeGroup(score: number) {
  return {
    acceptCount: 10, readyCount: Math.round(10 * score), reviewCount: 0,
    blockedCount: 10 - Math.round(10 * score), packageGenerationRate: score,
    meanForegroundIoU: score, meanBoundaryF1: score, meanMajorFaceMeanIoU: score,
    meanAnchorMeanErrorPx: 10,
    meanClassIoUs: Object.fromEntries(LAYERED_RIG_LAYER_IDS.map(id => [id, score])) as
      SingleImageEvaluationSummary["meanClassIoUs"]
  };
}

function makeSummary(score: number): SingleImageEvaluationSummary {
  const group = makeGroup(score);
  return {
    ...group, byBackground: { transparent: group, solid: group, gradient: group, complex: group },
    byStyle: {}, byTag: {}, rejectFalseReadyCount: 0, rejectFalsePackageCount: 0
  };
}

describe("Phase 0 Go/No-Go", () => {
  const baseline = makeSummary(0.5);

  it("passes improvements with clean rejects and no protected regression", () => {
    const candidate = makeSummary(0.7);
    expect(evaluatePhase0GoNoGo(baseline, candidate, "foreground-hybrid").verdict).toBe("PASS");
    expect(evaluatePhase0GoNoGo(baseline, candidate, "part-model").verdict).toBe("PASS");
  });

  it("includes exact improvement and regression thresholds", () => {
    const candidate = makeSummary(0.55);
    for (const background of ["gradient", "complex"] as const) {
      candidate.byBackground[background] = { ...makeGroup(0.55), packageGenerationRate: 0.6 };
    }
    candidate.byBackground.transparent = makeGroup(0.49);
    candidate.meanClassIoUs.mouth = 0.48;
    expect(evaluatePhase0GoNoGo(baseline, candidate, "foreground-hybrid").verdict).toBe("PASS");
    expect(evaluatePhase0GoNoGo(baseline, candidate, "part-model").verdict).toBe("PASS");
  });

  it("fails checks when the required mask evidence is missing", () => {
    const candidate = makeSummary(0.7);
    for (const background of ["gradient", "complex"] as const) {
      candidate.byBackground[background] = { ...makeGroup(0.7), meanForegroundIoU: null };
    }
    candidate.meanClassIoUs.mouth = null;
    const foreground = evaluatePhase0GoNoGo(baseline, candidate, "foreground-hybrid");
    const parts = evaluatePhase0GoNoGo(baseline, candidate, "part-model");
    expect(foreground.verdict).toBe("FAIL");
    expect(foreground.checks).toContainEqual(expect.objectContaining({
      id: "challenging-foreground-iou", passed: false, actual: null
    }));
    expect(parts.verdict).toBe("FAIL");
    expect(parts.checks).toContainEqual(expect.objectContaining({ id: "mouth-iou", passed: false, actual: null }));
  });

  it("pools gradient and complex improvements by the number of cases", () => {
    const weightedBaseline = makeSummary(0.5);
    const candidate = makeSummary(0.7);
    weightedBaseline.byBackground.gradient = { ...makeGroup(0.5), acceptCount: 9 };
    weightedBaseline.byBackground.complex = { ...makeGroup(0.5), acceptCount: 1 };
    candidate.byBackground.gradient = { ...makeGroup(0.58), acceptCount: 9, packageGenerationRate: 0.66 };
    candidate.byBackground.complex = { ...makeGroup(0.5), acceptCount: 1 };
    expect(evaluatePhase0GoNoGo(weightedBaseline, candidate, "foreground-hybrid").verdict).toBe("PASS");
  });

  it.each(["foreground-hybrid", "part-model"] as const)("fails %s with an insufficient improvement", mode => {
    const result = evaluatePhase0GoNoGo(baseline, makeSummary(0.52), mode);
    expect(result.verdict).toBe("FAIL");
    expect(result.checks.some(check => !check.passed)).toBe(true);
  });

  it.each(["foreground-hybrid", "part-model"] as const)("fails %s with a false-ready reject", mode => {
    const result = evaluatePhase0GoNoGo(baseline, { ...makeSummary(0.7), rejectFalseReadyCount: 1 }, mode);
    expect(result.verdict).toBe("FAIL");
    expect(result.checks).toContainEqual(expect.objectContaining({ id: "reject-false-ready", passed: false }));
  });

  it("fails foreground hybrid when any reject generates a package", () => {
    const result = evaluatePhase0GoNoGo(baseline,
      { ...makeSummary(0.7), rejectFalsePackageCount: 1 }, "foreground-hybrid");
    expect(result.verdict).toBe("FAIL");
    expect(result.checks).toContainEqual(expect.objectContaining({ id: "reject-false-package", passed: false }));
  });

  it("fails foreground hybrid when transparent package generation and major face IoU degrade", () => {
    const candidate = makeSummary(0.7);
    candidate.byBackground.transparent = makeGroup(0.45);
    const result = evaluatePhase0GoNoGo(baseline, candidate, "foreground-hybrid");
    expect(result.verdict).toBe("FAIL");
    for (const id of ["transparent-package-generation", "transparent-major-face-iou"]) {
      expect(result.checks).toContainEqual(expect.objectContaining({ id, passed: false }));
    }
  });

  it("fails the part-model gate when a single major face class regresses", () => {
    const candidate = makeSummary(0.7);
    candidate.meanClassIoUs.mouth = 0.45;
    const result = evaluatePhase0GoNoGo(baseline, candidate, "part-model");
    expect(result.verdict).toBe("FAIL");
    expect(result.checks).toContainEqual(expect.objectContaining({ id: "mouth-iou", passed: false }));
  });
});

it("rescues the gradient with an oracle foreground prior and rejects unsupported inputs across all presets", async () => {
  const suite = createDefaultSingleImageEvaluationSuite();
  const strategies = createDefaultEvaluationStrategies();
  const results = await evaluateSingleImageLayeredRigSuite(suite, strategies);
  expect(results.map(result => result.id)).toEqual([
    "rules-only", "rules+landmarks", "oracle-fg-prior", "oracle-part-prior"
  ]);
  const [rulesOnly, , oracleForeground] = results;
  expect(rulesOnly.results.find(result => result.id === "gradient")).toMatchObject({
    grade: "blocked", reasonCodes: expect.arrayContaining(["E_FOREGROUND_AMBIGUOUS"]), packageGenerated: false
  });
  expect(oracleForeground.results.find(result => result.id === "gradient")).toMatchObject({
    grade: "ready", packageGenerated: true
  });
  for (const { summary, results: cases } of results) {
    expect(summary).toMatchObject({ rejectFalseReadyCount: 0, rejectFalsePackageCount: 0 });
    expect(summary.acceptCount).toBeGreaterThanOrEqual(6);
    expect(summary.readyCount + summary.reviewCount + summary.blockedCount).toBe(summary.acceptCount);
    expect(cases.length - summary.acceptCount).toBeGreaterThanOrEqual(4);
    for (const id of ["missing-eye", "missing-mouth", "two-figures", "empty"]) {
      const result = cases.find(item => item.id === id);
      expect(result).toMatchObject({ packageGenerated: false });
      expect(result?.grade).toMatch(/^(blocked|review)$/);
    }
  }
}, 60_000);
