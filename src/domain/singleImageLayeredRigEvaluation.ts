import { projectAnchor } from "./singleImageManualAnchors";
import { LAYERED_RIG_LAYER_IDS as layerIds } from "./layeredRigPackageContract";
import type { AvatarIllustrationLandmarkAnalysis } from "./scene";
import { portrait } from "./singleImageLayeredRigFixture";
import {
  generateLayeredRigFromSingleImage,
  type SingleImageLayeredRigGenerationReasonCode
} from "./singleImageLayeredRigGenerator";
import {
  fullFitScale, SINGLE_IMAGE_RIG_CANVAS_SIZE as canvasSize,
  type SingleImageMaskPrior, type SingleImageSegmentationBackend
} from "./singleImageLayeredRigMaskPrior";
import type {
  SingleImageFitTransform, SingleImageLayeredPartId, SingleImageRigGrade, SingleImageRigInput
} from "./singleImageLayeredRigSegmentation";

type Part = SingleImageLayeredPartId;
type Point = { x: number; y: number };
export interface SingleImageEvaluationAnchors {
  /** The subject's left and right, in normalized full-fit canvas coordinates. */
  leftEye: Point;
  rightEye: Point;
  mouthCenter: Point;
}

export interface SingleImageEvaluationCase {
  id: string;
  label: string;
  expectedOutcome: "accept" | "reject";
  backgroundType: "transparent" | "solid" | "gradient" | "complex";
  style: "cel" | "impasto" | "watercolor";
  tags: readonly string[];
  provenance: {
    split: "dev" | "eval";
    licenseId: string;
    authorId: string;
    assetGroupId: string;
  };
  image: SingleImageRigInput;
  truthOwnerMap?: Uint8Array;
  truthAnchors?: SingleImageEvaluationAnchors;
  detectorAnalysis?: AvatarIllustrationLandmarkAnalysis | null;
}

// Oracle presets can bind a prediction to the case's labels without identifying
// the case from its pixels or affecting caller-supplied backends.
const oraclePrior = Symbol("oraclePrior");
export interface SingleImageEvaluationStrategy {
  id: string;
  label: string;
  useDetectorAnalysis: boolean;
  segmentationBackend?: SingleImageSegmentationBackend;
  [oraclePrior]?: "foreground" | "parts";
}

type ClassIoUs = Record<Part, number | null>;
export interface SingleImageEvaluationResult {
  id: string;
  expectedOutcome: SingleImageEvaluationCase["expectedOutcome"];
  grade: SingleImageRigGrade;
  segmentationGrade: SingleImageRigGrade;
  reasonCodes: (SingleImageLayeredRigGenerationReasonCode | "E_EVALUATION_ERROR")[];
  packageGenerated: boolean;
  foregroundIoU: number | null;
  boundaryF1: number | null;
  majorFaceMeanIoU: number | null;
  classIoUs: ClassIoUs | null;
  anchorMeanErrorPx: number | null;
  optionalFalsePositiveRate: number | null;
  elapsedMs: number;
}

export interface SingleImageEvaluationGroupSummary {
  acceptCount: number;
  readyCount: number;
  reviewCount: number;
  blockedCount: number;
  packageGenerationRate: number | null;
  meanForegroundIoU: number | null;
  meanBoundaryF1: number | null;
  meanMajorFaceMeanIoU: number | null;
  meanAnchorMeanErrorPx: number | null;
  meanClassIoUs: ClassIoUs;
  maskTruthCount?: number;
}

export interface SingleImageEvaluationSummary extends SingleImageEvaluationGroupSummary {
  byBackground: Partial<Record<SingleImageEvaluationCase["backgroundType"], SingleImageEvaluationGroupSummary>>;
  byStyle: Partial<Record<SingleImageEvaluationCase["style"], SingleImageEvaluationGroupSummary>>;
  byTag: Record<string, SingleImageEvaluationGroupSummary>;
  evaluationErrorCount: number;
  rejectCount?: number;
  rejectFalseReadyCount: number;
  rejectFalsePackageCount: number;
}

export interface SingleImageEvaluationStrategyResult {
  id: string;
  label: string;
  results: SingleImageEvaluationResult[];
  summary: SingleImageEvaluationSummary;
}

const majorFaceParts = [
  "eyewhite-L", "eyewhite-R", "irides-L", "irides-R", "eyelash-L",
  "eyelash-R", "eyebrow-L", "eyebrow-R", "mouth"
] as const;
const optionalParts = ["legwear", "objects", "bottomwear", "handwear"] as const;

function classRecord(value: (part: Part, code: number) => number | null): ClassIoUs {
  return Object.fromEntries(layerIds.map((part, index) => [part, value(part, index + 1)])) as ClassIoUs;
}

function verifyMaskLengths(pred: Uint8Array, truth: Uint8Array) {
  if (pred.length !== truth.length) throw new RangeError("Prediction and truth mask lengths must match");
}

export function computeForegroundIoU(pred: Uint8Array, truth: Uint8Array): number {
  verifyMaskLengths(pred, truth);
  let intersection = 0;
  let union = 0;
  for (let i = 0; i < truth.length; i++) {
    if (pred[i] || truth[i]) union++;
    if (pred[i] && truth[i]) intersection++;
  }
  return union ? intersection / union : 1;
}

function foregroundBoundary(mask: Uint8Array, width: number, height: number) {
  const boundary = new Uint8Array(mask.length);
  const indices: number[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const x = i % width;
    const y = Math.floor(i / width);
    if (x === 0 || x === width - 1 || y === 0 || y === height - 1 ||
      !mask[i - 1] || !mask[i + 1] || !mask[i - width] || !mask[i + width]) {
      boundary[i] = 1;
      indices.push(i);
    }
  }
  return { boundary, indices };
}

export function computeBoundaryF1(
  pred: Uint8Array, truth: Uint8Array, width = canvasSize, height = canvasSize, bandPx = 2
): number {
  verifyMaskLengths(pred, truth);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
    width <= 0 || height <= 0 || width * height !== truth.length ||
    !Number.isFinite(bandPx) || bandPx < 0) {
    throw new RangeError("Boundary F1 requires matching dimensions and a nonnegative pixel tolerance");
  }
  const p = foregroundBoundary(pred, width, height);
  const t = foregroundBoundary(truth, width, height);
  if (!p.indices.length || !t.indices.length) return Number(p.indices.length === t.indices.length);

  const squared = bandPx ** 2;
  const radius = Math.floor(bandPx);
  function match(i: number, boundary: Uint8Array) {
    const x = i % width;
    const y = Math.floor(i / width);
    for (let row = Math.max(0, y - radius); row <= Math.min(height - 1, y + radius); row++) {
      const dx = Math.floor(Math.sqrt(squared - (row - y) ** 2));
      for (let col = Math.max(0, x - dx); col <= Math.min(width - 1, x + dx); col++) {
        if (boundary[row * width + col]) return true;
      }
    }
    return false;
  }
  const precision = p.indices.filter(i => match(i, t.boundary)).length / p.indices.length;
  const recall = t.indices.filter(i => match(i, p.boundary)).length / t.indices.length;
  return precision + recall ? 2 * precision * recall / (precision + recall) : 0;
}

export function computeClassIoUs(pred: Uint8Array, truth: Uint8Array): ClassIoUs {
  verifyMaskLengths(pred, truth);
  const intersections = new Uint32Array(layerIds.length + 1);
  const unions = new Uint32Array(layerIds.length + 1);
  for (let i = 0; i < truth.length; i++) {
    const p = pred[i];
    const t = truth[i];
    unions[p]++;
    if (p === t) intersections[t]++;
    else unions[t]++;
  }
  return classRecord((_, code) => unions[code] ? intersections[code] / unions[code] : null);
}

export function computeOptionalPartFalsePositiveRate(pred: Uint8Array, truth: Uint8Array): number {
  verifyMaskLengths(pred, truth);
  const present = (mask: Uint8Array) => {
    const codes = new Uint8Array(256);
    for (const code of mask) codes[code] = 1;
    return codes;
  };
  const predicted = present(pred);
  const actual = present(truth);
  const absent = optionalParts.map(part => layerIds.indexOf(part) + 1).filter(code => !actual[code]);
  return absent.length ? absent.reduce((total, code) => total + predicted[code], 0) / absent.length : 0;
}

export function computeAnchorErrorPx(
  pred: Partial<SingleImageEvaluationAnchors> | null | undefined,
  truth: Partial<SingleImageEvaluationAnchors> | null | undefined,
  size = canvasSize
): { leftEyePx: number; rightEyePx: number; mouthPx: number; meanPx: number } | null {
  if (!pred?.leftEye || !pred.rightEye || !pred.mouthCenter ||
    !truth?.leftEye || !truth.rightEye || !truth.mouthCenter) return null;
  const distance = (a: Point, b: Point) => size * Math.hypot(a.x - b.x, a.y - b.y);
  const leftEyePx = distance(pred.leftEye, truth.leftEye);
  const rightEyePx = distance(pred.rightEye, truth.rightEye);
  const mouthPx = distance(pred.mouthCenter, truth.mouthCenter);
  return { leftEyePx, rightEyePx, mouthPx, meanPx: (leftEyePx + rightEyePx + mouthPx) / 3 };
}

function mean(values: readonly (number | null | undefined)[]): number | null {
  let sum = 0;
  let count = 0;
  for (const value of values) {
    if (value == null || !Number.isFinite(value)) continue;
    sum += value;
    count++;
  }
  return count ? sum / count : null;
}

function fullFitRatio(fit: SingleImageFitTransform) {
  return fit.scale / fullFitScale(fit.sourceWidth, fit.sourceHeight);
}

function alignPrediction(owner: Uint8Array, ratio: number) {
  if (ratio === 1) return owner;
  const projected = new Uint8Array(owner.length);
  if (!Number.isFinite(ratio) || ratio <= 0) return projected;
  const offset = canvasSize * (1 - ratio) / 2;
  for (let y = 0; y < canvasSize; y++) {
    const sourceY = Math.floor((y + 0.5) * ratio + offset);
    if (sourceY < 0 || sourceY >= canvasSize) continue;
    const sourceRow = sourceY * canvasSize;
    const row = y * canvasSize;
    for (let x = 0; x < canvasSize; x++) {
      const sourceX = Math.floor((x + 0.5) * ratio + offset);
      if (sourceX < 0 || sourceX >= canvasSize) continue;
      projected[row + x] = owner[sourceRow + sourceX];
    }
  }
  return projected;
}

function backendFor(testCase: SingleImageEvaluationCase, strategy: SingleImageEvaluationStrategy) {
  const oracle = strategy[oraclePrior];
  if (!oracle) return strategy.segmentationBackend;
  return {
    id: strategy.id,
    async predict(): Promise<SingleImageMaskPrior | null> {
      const truth = testCase.truthOwnerMap;
      if (!truth) return null;
      return {
        coordinateSpace: "canvas",
        width: canvasSize,
        height: canvasSize,
        foregroundProb: truth.map(code => code ? 255 : 0),
        partLabels: oracle === "parts" ? truth : undefined
      };
    }
  };
}

async function evaluateCase(
  testCase: SingleImageEvaluationCase, strategy: SingleImageEvaluationStrategy, start: number
) {
  const generated = await generateLayeredRigFromSingleImage(testCase.image, {
    detectorAnalysis: strategy.useDetectorAnalysis
      ? testCase.detectorAnalysis === undefined ? testCase.image.detectorAnalysis : testCase.detectorAnalysis
      : null,
    segmentationBackend: backendFor(testCase, strategy)
  });
  const elapsedMs = Date.now() - start;
  const { segmentation } = generated;
  const measured = segmentation.ok ? segmentation : null;
  const ratio = measured ? fullFitRatio(measured.fit) : 1;
  const truth = testCase.truthOwnerMap;
  const pred = measured
    ? alignPrediction(measured.ownerMap, ratio)
    : truth && new Uint8Array(canvasSize ** 2);
  const classIoUs = truth && pred ? computeClassIoUs(pred, truth) : null;
  const fullFitPoint = (point: Point) => ({
    x: 0.5 + (point.x - 0.5) / ratio,
    y: 0.5 + (point.y - 0.5) / ratio
  });
  const anchors = measured?.normalizedAnchors;
  const predAnchors = anchors && {
    leftEye: fullFitPoint(anchors.eyeL),
    rightEye: fullFitPoint(anchors.eyeR),
    mouthCenter: fullFitPoint(anchors.mouth)
  };
  const result: SingleImageEvaluationResult = {
    id: testCase.id,
    expectedOutcome: testCase.expectedOutcome,
    grade: generated.grade,
    segmentationGrade: segmentation.grade,
    reasonCodes: generated.ok ? [] : generated.reasonCodes,
    packageGenerated: generated.ok,
    foregroundIoU: truth && pred ? computeForegroundIoU(pred, truth) : null,
    boundaryF1: truth && pred ? computeBoundaryF1(pred, truth) : null,
    majorFaceMeanIoU: classIoUs ? mean(majorFaceParts.map(part => classIoUs[part])) : null,
    classIoUs,
    anchorMeanErrorPx: computeAnchorErrorPx(predAnchors, testCase.truthAnchors)?.meanPx ?? null,
    optionalFalsePositiveRate: truth && pred ? computeOptionalPartFalsePositiveRate(pred, truth) : null,
    elapsedMs
  };
  return { testCase, result };
}

type Evaluation = Awaited<ReturnType<typeof evaluateCase>>;

function summarize(results: readonly SingleImageEvaluationResult[]): SingleImageEvaluationGroupSummary {
  const fieldMean = (field: "foregroundIoU" | "boundaryF1" | "majorFaceMeanIoU" | "anchorMeanErrorPx") =>
    mean(results.map(result => result[field]));
  return {
    acceptCount: results.length,
    readyCount: results.filter(result => result.grade === "ready").length,
    reviewCount: results.filter(result => result.grade === "review").length,
    blockedCount: results.filter(result => result.grade === "blocked").length,
    packageGenerationRate: mean(results.map(result => Number(result.packageGenerated))),
    meanForegroundIoU: fieldMean("foregroundIoU"),
    meanBoundaryF1: fieldMean("boundaryF1"),
    meanMajorFaceMeanIoU: fieldMean("majorFaceMeanIoU"),
    meanAnchorMeanErrorPx: fieldMean("anchorMeanErrorPx"),
    meanClassIoUs: classRecord(part => mean(results.map(result => result.classIoUs?.[part]))),
    maskTruthCount: results.filter(result => result.foregroundIoU != null).length
  };
}

function grouped(accepts: readonly Evaluation[], keys: (testCase: SingleImageEvaluationCase) => readonly string[]) {
  const groups = new Map<string, SingleImageEvaluationResult[]>();
  for (const { testCase, result } of accepts) {
    for (const key of new Set(keys(testCase))) {
      const group = groups.get(key);
      if (group) group.push(result);
      else groups.set(key, [result]);
    }
  }
  return Object.fromEntries(Array.from(groups, ([key, results]) => [key, summarize(results)]));
}

export async function evaluateSingleImageLayeredRigSuite(
  cases: readonly SingleImageEvaluationCase[], strategies: readonly SingleImageEvaluationStrategy[]
): Promise<SingleImageEvaluationStrategyResult[]> {
  const suites: SingleImageEvaluationStrategyResult[] = [];
  for (const strategy of strategies) {
    const evaluations: Evaluation[] = [];
    for (const testCase of cases) {
      const start = Date.now();
      try {
        evaluations.push(await evaluateCase(testCase, strategy, start));
      } catch (error) {
        if (typeof error === "object" && error !== null && "name" in error && error.name === "AbortError") throw error;
        evaluations.push({ testCase, result: {
          id: testCase.id,
          expectedOutcome: testCase.expectedOutcome,
          grade: "blocked",
          segmentationGrade: "blocked",
          reasonCodes: ["E_EVALUATION_ERROR"],
          packageGenerated: false,
          foregroundIoU: null,
          boundaryF1: null,
          majorFaceMeanIoU: null,
          classIoUs: null,
          anchorMeanErrorPx: null,
          optionalFalsePositiveRate: null,
          elapsedMs: Date.now() - start
        } });
      }
    }
    const accepts = evaluations.filter(({ testCase }) => testCase.expectedOutcome === "accept");
    const rejects = evaluations.filter(({ testCase }) => testCase.expectedOutcome === "reject");
    suites.push({
      id: strategy.id,
      label: strategy.label,
      results: evaluations.map(({ result }) => result),
      summary: {
        ...summarize(accepts.map(({ result }) => result)),
        byBackground: grouped(accepts, testCase => [testCase.backgroundType]),
        byStyle: grouped(accepts, testCase => [testCase.style]),
        byTag: grouped(accepts, testCase => testCase.tags),
        evaluationErrorCount: evaluations.filter(({ result }) => result.reasonCodes.includes("E_EVALUATION_ERROR")).length,
        rejectCount: rejects.length,
        rejectFalseReadyCount: rejects.filter(({ result }) => result.segmentationGrade === "ready").length,
        rejectFalsePackageCount: rejects.filter(({ result }) => result.packageGenerated).length
      }
    });
  }
  return suites;
}

type GateMode = "foreground-hybrid" | "part-model";
type GateCheck = { id: string; passed: boolean; actual: number | null; threshold: number };

function challengingMean(
  summary: SingleImageEvaluationSummary,
  field: "meanForegroundIoU" | "meanBoundaryF1" | "packageGenerationRate"
) {
  let total = 0;
  let count = 0;
  for (const background of ["gradient", "complex"] as const) {
    const group = summary.byBackground[background];
    const value = group?.[field];
    if (!group || value == null || !Number.isFinite(value)) continue;
    const weight = field === "packageGenerationRate" ? group.acceptCount : group.maskTruthCount ?? group.acceptCount;
    total += value * weight;
    count += weight;
  }
  return count ? total / count : null;
}

export function evaluatePhase0GoNoGo(
  baseline: SingleImageEvaluationSummary, candidate: SingleImageEvaluationSummary, mode: GateMode
): { verdict: "PASS" | "FAIL"; checks: GateCheck[] } {
  const checks: GateCheck[] = [];
  function delta(id: string, before: number | null | undefined, after: number | null | undefined, threshold: number) {
    const actual = before != null && after != null && Number.isFinite(before) && Number.isFinite(after)
      ? after - before : null;
    checks.push({ id, actual, threshold, passed: actual != null && actual >= threshold - 1e-12 });
  }
  const noRejects = (id: string, count: number) => {
    const actual = candidate.rejectCount === 0 || !Number.isFinite(count) ? null : count;
    checks.push({ id, actual, threshold: 0, passed: actual === 0 });
  };
  if (mode === "foreground-hybrid") {
    delta("challenging-foreground-iou", challengingMean(baseline, "meanForegroundIoU"),
      challengingMean(candidate, "meanForegroundIoU"), 0.05);
    delta("challenging-boundary-f1", challengingMean(baseline, "meanBoundaryF1"),
      challengingMean(candidate, "meanBoundaryF1"), 0.05);
    delta("challenging-package-generation", challengingMean(baseline, "packageGenerationRate"),
      challengingMean(candidate, "packageGenerationRate"), 0.10);
    const baselineTransparent = baseline.byBackground.transparent;
    const candidateTransparent = candidate.byBackground.transparent;
    delta("transparent-package-generation", baselineTransparent?.packageGenerationRate,
      candidateTransparent?.packageGenerationRate, -0.01);
    delta("transparent-major-face-iou", baselineTransparent?.meanMajorFaceMeanIoU,
      candidateTransparent?.meanMajorFaceMeanIoU, -0.01);
    noRejects("reject-false-package", candidate.rejectFalsePackageCount);
  } else {
    delta("major-face-iou", baseline.meanMajorFaceMeanIoU, candidate.meanMajorFaceMeanIoU, 0.05);
    delta("package-generation", baseline.packageGenerationRate, candidate.packageGenerationRate, 0.05);
    for (const part of majorFaceParts) {
      delta(`${part}-iou`, baseline.meanClassIoUs[part], candidate.meanClassIoUs[part], -0.02);
    }
  }
  noRejects("reject-false-ready", candidate.rejectFalseReadyCount);
  checks.push({
    id: "evaluation-errors",
    actual: baseline.evaluationErrorCount + candidate.evaluationErrorCount,
    threshold: 0,
    passed: baseline.evaluationErrorCount === 0 && candidate.evaluationErrorCount === 0
  });
  return { verdict: checks.every(check => check.passed) ? "PASS" : "FAIL", checks };
}

type PortraitOptions = NonNullable<Parameters<typeof portrait>[0]>;
type Background = SingleImageEvaluationCase["backgroundType"];

function provenance(assetGroupId: string): SingleImageEvaluationCase["provenance"] {
  return { split: "eval", licenseId: "repository-fixture", authorId: "repository", assetGroupId };
}

function portraitCase(
  id: string, label: string, options: PortraitOptions, tags: string[],
  { backgroundType = "transparent", expectedOutcome = "accept" }: {
    backgroundType?: Background; expectedOutcome?: SingleImageEvaluationCase["expectedOutcome"];
  } = {}
): SingleImageEvaluationCase {
  const { image, truth, detectorAnalysis, fit, foregroundProb } = portrait(options);
  if (backgroundType === "gradient" || backgroundType === "complex") {
    for (let i = 0; i < foregroundProb.length; i++) {
      if (foregroundProb[i]) continue;
      const x = i % image.width, y = Math.floor(i / image.width);
      const shape = backgroundType === "complex" && (x + y * 0.43 < 234 ||
        (x - image.width * 0.88) ** 2 + (y - 172) ** 2 < 117 ** 2 || x - 0.76 * y > 509);
      image.data.set(shape ? [193, 119, 83, 255] : options.pastel
        ? [225 + x / 22, 198 + y / 28, 222, 255] : [x / 2, y / 3, 140, 255], 4 * i);
    }
  }
  const canvasPoint = (point: Point) => {
    const { x, y } = projectAnchor(point, fit);
    return { x: x / canvasSize, y: y / canvasSize };
  };
  return {
    id, label, expectedOutcome, backgroundType, style: options.pastel ? "watercolor" : options.painterly ? "impasto" : "cel",
    tags: ["portrait", ...tags],
    provenance: provenance("procedural-portrait"),
    image,
    truthOwnerMap: truth,
    truthAnchors: expectedOutcome === "accept" ? {
      leftEye: canvasPoint(detectorAnalysis.rightEye),
      rightEye: canvasPoint(detectorAnalysis.leftEye),
      mouthCenter: canvasPoint(detectorAnalysis.mouthCenter)
    } : undefined,
    detectorAnalysis
  };
}

function separatedPortraits(): SingleImageEvaluationCase {
  const { image: source, truth } = portrait();
  const width = canvasSize;
  const height = canvasSize;
  const data = new Uint8ClampedArray(width * height * 4);
  const truthOwnerMap = new Uint8Array(width * height);
  for (const offsetX of [32, 480]) {
    for (let y = 0; y < source.height / 2; y++) {
      for (let x = 0; x < source.width / 2; x++) {
        const pixel = 2 * y * source.width + 2 * x;
        const canvasPixel = (y + 192) * width + x + offsetX;
        data.set(source.data.subarray(4 * pixel, 4 * pixel + 4), canvasPixel * 4);
        truthOwnerMap[canvasPixel] = truth[2 * y * canvasSize + 128 + 2 * x];
      }
    }
  }
  return {
    id: "two-figures", label: "Two separated portraits", expectedOutcome: "reject",
    backgroundType: "transparent", style: "cel", tags: ["multi-person"],
    provenance: provenance("procedural-portrait"), image: { width, height, data }, truthOwnerMap
  };
}

export function createDefaultSingleImageEvaluationSuite(): SingleImageEvaluationCase[] {
  const width = canvasSize;
  const height = canvasSize;
  return [
    portraitCase("transparent", "Transparent portrait", {}, []),
    portraitCase("solid", "Solid opaque background", { opaque: true }, [], { backgroundType: "solid" }),
    portraitCase("gradient", "Opaque gradient background", {}, [], { backgroundType: "gradient" }),
    portraitCase("open-smile", "Open smile", { openSmile: true }, ["open-smile"]),
    portraitCase("unusual", "Tilted portrait with an unusual palette", { unusual: true, angle: 0.16 }, ["unusual-palette"]),
    portraitCase("extras", "Portrait with optional parts", { extras: true }, ["optional-parts"]),
    portraitCase("missing-eye", "Missing eye", { missingEye: true }, ["missing-eye"], { expectedOutcome: "reject" }),
    portraitCase("missing-mouth", "Missing mouth", { missingMouth: true }, ["missing-mouth"], { expectedOutcome: "reject" }),
    separatedPortraits(),
    {
      id: "empty", label: "Empty image", expectedOutcome: "reject", backgroundType: "transparent",
      style: "cel", tags: ["empty"], provenance: provenance("empty"),
      image: { width, height, data: new Uint8Array(width * height * 4) }, truthOwnerMap: new Uint8Array(width * height)
    },
    portraitCase("painterly-gradient", "Shaded portrait with hair strands", { painterly: true },
      ["skin-gradient", "symmetric-highlight", "hair-strands"], { backgroundType: "gradient" }),
    portraitCase("pastel-low-contrast", "Low contrast pastel", { pastel: true },
      ["pastel", "low-contrast"], { backgroundType: "gradient" }),
    portraitCase("asymmetric-narrow-eyes", "Swept bangs and narrow eyes", { narrow: true },
      ["asymmetric-fringe", "narrow-eyes"]),
    portraitCase("glasses-accessories", "Opaque decorative lens", { glasses: true },
      ["glasses", "accessories", "occluded-eye"], { expectedOutcome: "reject" }),
    portraitCase("shaded-sclera", "Shaded sclera", { shaded: true }, ["shaded-sclera", "cel-shadow"]),
    portraitCase("tilted-wide-complex", "Tilted wide portrait", { wide: true, angle: 0.30, painterly: true },
      ["strong-tilt", "wide-aspect", "complex-background"], { backgroundType: "complex" })
  ];
}

export function createDefaultEvaluationStrategies(): SingleImageEvaluationStrategy[] {
  return [
    { id: "rules-only", label: "Rules only", useDetectorAnalysis: false },
    { id: "rules+landmarks", label: "Rules + landmarks", useDetectorAnalysis: true },
    { id: "oracle-fg-prior", label: "Oracle foreground prior", useDetectorAnalysis: true, [oraclePrior]: "foreground" },
    { id: "oracle-part-prior", label: "Oracle part prior", useDetectorAnalysis: true, [oraclePrior]: "parts" }
  ];
}
