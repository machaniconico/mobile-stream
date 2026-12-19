import { LAYERED_RIG_LAYER_IDS } from "./layeredRigPackageContract";
import type { AvatarIllustrationLandmarkAnalysis as Analysis } from "./scene";
import type { SingleImageFitTransform, SingleImageRigInput } from "./singleImageLayeredRigSegmentation";

export const SINGLE_IMAGE_RIG_CANVAS_SIZE = 768;
const N = SINGLE_IMAGE_RIG_CANVAS_SIZE;
type Probability = Float32Array | Uint8Array;

export interface SingleImageMaskPrior {
  /** Canvas coordinates refer to the initial, full-size fit. */
  coordinateSpace: "source" | "canvas";
  width: number;
  height: number;
  foregroundProb: Probability;
  /** 0 background, 1-based layer IDs, 255 undecided. */
  partLabels?: Uint8Array;
  partMargin?: Probability;
  landmarks?: Analysis | null;
}

export interface SingleImageSegmentationBackend {
  readonly id: string;
  predict(input: SingleImageRigInput, options?: { signal?: AbortSignal }): Promise<SingleImageMaskPrior | null>;
}

const unit = (n: number) => Number.isFinite(n) && n >= 0 && n <= 1;

function validLandmarks(a: Analysis) {
  return typeof a === "object" && !Array.isArray(a) && unit(a.confidence)
    && (a.source === undefined || a.source === "semantic-detector" || a.source === "pixel-features")
    && [a.hairLineY, a.shoulderLineY].every(y => y == null || unit(y))
    && [a.leftEye, a.rightEye, a.mouthCenter, a.faceCenter].every(p => p == null ||
      (typeof p === "object" && unit(p.x) && unit(p.y) && (p.confidence === undefined || unit(p.confidence))));
}

export function validateSingleImageMaskPrior(value: unknown, sourceWidth: number, sourceHeight: number): SingleImageMaskPrior | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const prior = value as SingleImageMaskPrior;
  const { coordinateSpace, width, height, foregroundProb, partLabels, partMargin, landmarks } = prior;
  if (![width, height, sourceWidth, sourceHeight].every(n => Number.isSafeInteger(n) && n > 0)) return null;
  if (coordinateSpace === "source") {
    if (width !== sourceWidth || height !== sourceHeight) return null;
  } else if (coordinateSpace !== "canvas" || width !== N || height !== N) return null;
  const length = width * height;
  const validPlane = (p: Probability) => (p instanceof Uint8Array || p instanceof Float32Array)
    && p.length === length && (p instanceof Uint8Array || p.every(unit));
  if (!validPlane(foregroundProb) || (partMargin !== undefined && !validPlane(partMargin))) return null;
  if (partLabels !== undefined && (!(partLabels instanceof Uint8Array) || partLabels.length !== length ||
    partLabels.some(id => id > LAYERED_RIG_LAYER_IDS.length && id !== 255))) return null;
  return landmarks == null || validLandmarks(landmarks) ? prior : null;
}

export function fullFitScale(width: number, height: number) {
  return Math.min(N / Math.max(width, height), 4);
}

/** Nearest pixel centers keep categorical labels and their confidence together. */
export function projectMaskPriorToCanvas(prior: SingleImageMaskPrior, fit: SingleImageFitTransform,
  canvasRgba: Uint8ClampedArray | Uint8Array) {
  const foregroundProb = new Float32Array(N * N);
  const partLabels = prior.partLabels && new Uint8Array(N * N);
  const partMargin = prior.partMargin && new Float32Array(N * N);
  const divisor = prior.foregroundProb instanceof Uint8Array ? 255 : 1;
  const marginDivisor = prior.partMargin instanceof Uint8Array ? 255 : 1;
  const source = prior.coordinateSpace === "source";
  const scale = source ? fit.scale : fit.scale / fullFitScale(fit.sourceWidth, fit.sourceHeight);
  const dx = source ? fit.offsetX : (N - N * scale) / 2;
  const dy = source ? fit.offsetY : (N - N * scale) / 2;
  for (let y = 0; y < N; y++) {
    const row = Math.floor((y + 0.5 - dy) / scale);
    if (row < 0 || row >= prior.height) continue;
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      if (!canvasRgba[4 * i + 3]) continue;
      const col = Math.floor((x + 0.5 - dx) / scale);
      if (col < 0 || col >= prior.width) continue;
      const j = row * prior.width + col;
      foregroundProb[i] = prior.foregroundProb[j] / divisor;
      if (partLabels) partLabels[i] = prior.partLabels![j];
      if (partMargin) partMargin[i] = prior.partMargin![j] / marginDivisor;
    }
  }
  return { foregroundProb, partLabels, partMargin };
}
