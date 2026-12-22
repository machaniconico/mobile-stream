import { portrait } from "./singleImageLayeredRigFixture";
import { describe, expect, it, vi } from "vitest";
import { LAYERED_RIG_LAYER_IDS } from "./layeredRigPackageContract";
import {
  computeAnchorErrorPx, computeBoundaryF1, computeClassIoUs, computeForegroundIoU,
  computeOptionalPartFalsePositiveRate, createDefaultEvaluationStrategies,
  createDefaultSingleImageEvaluationSuite, evaluatePhase0GoNoGo, evaluateSingleImageLayeredRigSuite,
  type SingleImageEvaluationSummary
} from "./singleImageLayeredRigEvaluation";
import type { SingleImageLayeredPartId } from "./singleImageLayeredRigSegmentation";
import * as generator from "./singleImageLayeredRigGenerator";
import { fullFitScale, SINGLE_IMAGE_RIG_CANVAS_SIZE as canvasSize } from "./singleImageLayeredRigMaskPrior";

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

function makeSummary(score: number, evaluationErrorCount = 0): SingleImageEvaluationSummary {
  const group = makeGroup(score);
  return {
    ...group, byBackground: { transparent: group, solid: group, gradient: group, complex: group },
    byStyle: {}, byTag: {}, evaluationErrorCount, rejectCount: 2, rejectFalseReadyCount: 0, rejectFalsePackageCount: 0
  };
}

describe("Phase 0 Go/No-Go", () => {
  const baseline = makeSummary(0.5);

  it.each([
    [0, 0, "PASS"],
    [1, 0, "FAIL"],
    [0, 2, "FAIL"],
    [1, 2, "FAIL"]
  ] as const)("with %i baseline and %i candidate evaluation errors gives %s", (before, after, verdict) => {
    for (const mode of ["foreground-hybrid", "part-model"] as const) {
      const result = evaluatePhase0GoNoGo(makeSummary(0.5, before), makeSummary(0.7, after), mode);
      expect(result.checks.filter(check => check.id !== "evaluation-errors").every(check => check.passed)).toBe(true);
      expect(result.checks).toContainEqual({
        id: "evaluation-errors", passed: verdict === "PASS", actual: before + after, threshold: 0
      });
      expect(result.verdict).toBe(verdict);
    }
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

describe("single-image evaluation suite", () => {
  it("scores out-of-canvas samples as background when the fit exceeds full fit", async () => {
    const [testCase] = createDefaultSingleImageEvaluationSuite();
    const [strategy] = createDefaultEvaluationStrategies();
    const generated = await generator.generateLayeredRigFromSingleImage(testCase.image);
    if (!generated.segmentation.ok) throw new Error("Expected a segmented portrait fixture");
    const { fit } = generated.segmentation;
    const face = label("face");
    const ownerMap = new Uint8Array(canvasSize ** 2).fill(face);
    const truthOwnerMap = new Uint8Array(ownerMap.length);
    for (let y = canvasSize / 4; y < canvasSize * 3 / 4; y++) {
      truthOwnerMap.fill(face, y * canvasSize + canvasSize / 4, y * canvasSize + canvasSize * 3 / 4);
    }
    const generate = vi.spyOn(generator, "generateLayeredRigFromSingleImage").mockResolvedValueOnce({
      ...generated,
      segmentation: {
        ...generated.segmentation,
        fit: { ...fit, scale: 2 * fullFitScale(fit.sourceWidth, fit.sourceHeight) },
        ownerMap
      }
    });
    try {
      const [evaluation] = await evaluateSingleImageLayeredRigSuite([{ ...testCase, truthOwnerMap }], [strategy]);
      expect(evaluation.results[0]).toMatchObject({ foregroundIoU: 1, boundaryF1: 1, classIoUs: { face: 1 } });
    } finally {
      generate.mockRestore();
    }
  });

  it("records an unexpected case failure and continues with later cases", async () => {
    const [testCase, nextCase] = createDefaultSingleImageEvaluationSuite();
    const [strategy] = createDefaultEvaluationStrategies();
    const brokenCase = { ...testCase, truthOwnerMap: new Uint8Array(1) };
    const [evaluation] = await evaluateSingleImageLayeredRigSuite([brokenCase, nextCase], [strategy]);
    expect(evaluation.results[0]).toMatchObject({
      id: brokenCase.id, grade: "blocked", segmentationGrade: "blocked",
      reasonCodes: ["E_EVALUATION_ERROR"], packageGenerated: false, foregroundIoU: null
    });
    expect(evaluation.results[1].id).toBe(nextCase.id);
    expect(evaluation.results[1].reasonCodes).not.toContain("E_EVALUATION_ERROR");
    expect(evaluation.summary).toMatchObject({ acceptCount: 2, maskTruthCount: 1, evaluationErrorCount: 1 });
    const gate = evaluatePhase0GoNoGo(
      makeSummary(0.5, evaluation.summary.evaluationErrorCount), makeSummary(0.7), "part-model"
    );
    expect(gate.verdict).toBe("FAIL");
    expect(gate.checks.filter(check => !check.passed)).toEqual([
      { id: "evaluation-errors", passed: false, actual: 1, threshold: 0 }
    ]);
  });

  it("counts an exception on an expected reject as an evaluation error", async () => {
    const cases = createDefaultSingleImageEvaluationSuite().filter(testCase => testCase.expectedOutcome === "reject");
    const [strategy] = createDefaultEvaluationStrategies();
    const generate = vi.spyOn(generator, "generateLayeredRigFromSingleImage")
      .mockRejectedValueOnce(new Error("Generator failed while evaluating a reject"));
    try {
      const [evaluation] = await evaluateSingleImageLayeredRigSuite(cases.slice(0, 2), [strategy]);
      expect(evaluation.results[0]).toMatchObject({
        id: cases[0].id, expectedOutcome: "reject", reasonCodes: ["E_EVALUATION_ERROR"]
      });
      expect(evaluation.results[1].reasonCodes).not.toContain("E_EVALUATION_ERROR");
      expect(evaluation.summary).toMatchObject({
        rejectCount: 2, rejectFalseReadyCount: 0, rejectFalsePackageCount: 0, evaluationErrorCount: 1
      });
      const gate = evaluatePhase0GoNoGo(
        makeSummary(0.5), makeSummary(0.7, evaluation.summary.evaluationErrorCount), "foreground-hybrid"
      );
      expect(gate.verdict).toBe("FAIL");
      expect(gate.checks.filter(check => !check.passed)).toEqual([
        { id: "evaluation-errors", passed: false, actual: 1, threshold: 0 }
      ]);
    } finally {
      generate.mockRestore();
    }
  });

  it.each([0, -1, Number.POSITIVE_INFINITY, Number.NaN])("projects an empty mask for fit scale %s", async scale => {
    const [testCase] = createDefaultSingleImageEvaluationSuite();
    const [strategy] = createDefaultEvaluationStrategies();
    const generated = await generator.generateLayeredRigFromSingleImage(testCase.image);
    if (!generated.segmentation.ok) throw new Error("Expected a segmented portrait fixture");
    const { fit } = generated.segmentation;
    const ownerMap = new Uint8Array(canvasSize ** 2).fill(label("face"));
    const generate = vi.spyOn(generator, "generateLayeredRigFromSingleImage").mockResolvedValueOnce({
      ...generated,
      segmentation: { ...generated.segmentation, fit: { ...fit, scale }, ownerMap }
    });
    try {
      const truthOwnerMap = new Uint8Array(ownerMap.length);
      const [evaluation] = await evaluateSingleImageLayeredRigSuite([{ ...testCase, truthOwnerMap }], [strategy]);
      expect(evaluation.results[0]).toMatchObject({ foregroundIoU: 1, boundaryF1: 1, classIoUs: { face: null } });
    } finally {
      generate.mockRestore();
    }
  });

  it("propagates cancellation and stops before evaluating another case", async () => {
    const cases = createDefaultSingleImageEvaluationSuite().slice(0, 2);
    const [strategy] = createDefaultEvaluationStrategies();
    const abort = new DOMException("Evaluation cancelled", "AbortError");
    const generate = vi.spyOn(generator, "generateLayeredRigFromSingleImage").mockRejectedValueOnce(abort);
    try {
      await expect(evaluateSingleImageLayeredRigSuite(cases, [strategy])).rejects.toBe(abort);
      expect(generate).toHaveBeenCalledTimes(1);
    } finally {
      generate.mockRestore();
    }
  });
});

it("projects the wide portrait's visible labels and subject-relative landmarks at pixel centers", () => {
  const wide = createDefaultSingleImageEvaluationSuite().find(item => item.id === "tilted-wide-complex")!;
  const { partLabels, foregroundProb } = portrait({ wide: true, angle: 0.30, painterly: true });
  expect(wide.image).toMatchObject({ width: 1024, height: 640 });
  expect(wide.truthOwnerMap).toHaveLength(768 ** 2);
  expect(wide.truthOwnerMap!.every((v, i) => {
    const row = Math.floor((Math.floor(i / 768) + 0.5 - 144) / 0.75);
    const col = Math.floor((i % 768 + 0.5) / 0.75);
    const j = row * 1024 + col;
    return v === (foregroundProb[j] ? partLabels[j] : 0);
  })).toBe(true);
  const { leftEye, rightEye, mouthCenter } = wide.truthAnchors!;
  expect(leftEye.x).toBeGreaterThan(rightEye.x);
  expect(Math.atan2(leftEye.y - rightEye.y, leftEye.x - rightEye.x)).toBeCloseTo(0.30, 8);
  const at = ({ x, y }: { x: number; y: number }) => wide.truthOwnerMap![Math.floor(y * 768) * 768 + Math.floor(x * 768)];
  expect([at(leftEye), at(rightEye), at(mouthCenter)]).toEqual([label("irides-L"), label("irides-R"), label("mouth")]);
});

it("rescues the gradient with an oracle foreground prior and rejects unsupported inputs across all presets", async () => {
  const suite = createDefaultSingleImageEvaluationSuite();
  const strategies = createDefaultEvaluationStrategies();
  const results = await evaluateSingleImageLayeredRigSuite(suite, strategies);
  expect(results.map(result => result.id)).toEqual([
    "rules-only", "rules+landmarks", "oracle-fg-prior", "oracle-part-prior"
  ]);
  expect(suite.map(c => c.id)).toEqual(["transparent", "solid", "gradient", "open-smile", "unusual", "extras",
    "missing-eye", "missing-mouth", "two-figures", "empty", "painterly-gradient", "pastel-low-contrast",
    "asymmetric-narrow-eyes", "glasses-accessories", "shaded-sclera", "tilted-wide-complex"]);
  const [rulesOnly, , oracleForeground, oracleParts] = results;
  const added = suite.slice(10).filter(c => c.expectedOutcome === "accept");
  expect(added).toHaveLength(5);
  for (const { id } of added) {
    expect(oracleParts.results.find(r => r.id === id)).toMatchObject({ grade: "ready", packageGenerated: true });
  }
  const challenging = added.filter(c => ["gradient", "complex"].includes(c.backgroundType));
  expect(challenging).toHaveLength(3);
  expect(challenging.filter(c => oracleForeground.results.find(r => r.id === c.id)?.packageGenerated).length)
    .toBeGreaterThanOrEqual(2);
  expect(rulesOnly.results.find(result => result.id === "gradient")).toMatchObject({
    grade: "blocked", reasonCodes: expect.arrayContaining(["E_FOREGROUND_AMBIGUOUS"]), packageGenerated: false
  });
  expect(oracleForeground.results.find(result => result.id === "gradient")).toMatchObject({
    grade: "ready", packageGenerated: true
  });
  for (const strategy of [oracleForeground, oracleParts]) {
    expect(strategy.results.find(result => result.id === "glasses-accessories"), strategy.id).toMatchObject({
      grade: "blocked", reasonCodes: ["E_LANDMARKS_UNSUPPORTED"], packageGenerated: false
    });
  }
  for (const { summary, results: cases } of results) {
    expect(summary).toMatchObject({ rejectFalseReadyCount: 0, rejectFalsePackageCount: 0, evaluationErrorCount: 0 });
    expect(summary.acceptCount).toBeGreaterThanOrEqual(6);
    expect(summary).toMatchObject({ acceptCount: 11, rejectCount: 5,
      byStyle: { cel: { acceptCount: 8 }, impasto: { acceptCount: 2 }, watercolor: { acceptCount: 1 } },
      byBackground: { gradient: { acceptCount: 3, maskTruthCount: 3 }, complex: { acceptCount: 1, maskTruthCount: 1 } }
    });
    for (const tag of ["skin-gradient", "symmetric-highlight", "hair-strands", "pastel", "low-contrast",
      "asymmetric-fringe", "narrow-eyes", "shaded-sclera", "cel-shadow", "strong-tilt", "wide-aspect", "complex-background"]) {
      expect(summary.byTag[tag]?.acceptCount).toBe(1);
    }
    expect(summary.byTag.glasses).toBeUndefined();
    expect(summary.readyCount + summary.reviewCount + summary.blockedCount).toBe(summary.acceptCount);
    expect(cases.length - summary.acceptCount).toBeGreaterThanOrEqual(4);
    for (const id of ["missing-eye", "missing-mouth", "two-figures", "empty", "glasses-accessories"]) {
      const result = cases.find(item => item.id === id);
      expect(result).toMatchObject({ packageGenerated: false });
      expect(result?.grade).toMatch(/^(blocked|review)$/);
    }
  }
}, 60_000);
