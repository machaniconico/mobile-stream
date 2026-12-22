import { validateManualAnchors, type AnchorOptions } from "./singleImageManualAnchors";
import { LAYERED_RIG_ERROR_CODES, LAYERED_RIG_LAYER_IDS as ids } from "./layeredRigPackageContract";
import {
  buildLayeredRigPackage, computeLayeredRigPackageHash, createLayeredRigPackageZip,
  LAYERED_RIG_DEFAULT_MOTION, type LayeredRigAnchors, type LayeredRigBuiltPackage,
  type LayeredRigPreparedPart, type LayeredRigRect, type LayeredRigSha256
} from "./layeredRigPackageWriter";
import {
  segmentSingleImageLayeredRig, singleImageInputError, SINGLE_IMAGE_RIG_CANVAS_SIZE as N,
  type SingleImageLayeredPartId as Part, type SingleImageRigInput,
  type SingleImageRigReasonCode, type SingleImageSemanticSegmentationResult as Segmentation
} from "./singleImageLayeredRigSegmentation";
import type { SingleImageMaskPrior, SingleImageSegmentationBackend } from "./singleImageLayeredRigMaskPrior";

type Masks = Extract<Segmentation, { ok: true }>;
type WriterCode = typeof LAYERED_RIG_ERROR_CODES[number] | "E_PACKAGE_DIGEST";
export type SingleImageLayeredRigGenerationReasonCode = SingleImageRigReasonCode | WriterCode
  | "E_OCCLUSION_UNSUPPORTED" | "E_RIG_BUDGET" | "E_SOURCE_FIDELITY";
type Reconstruction = {
  reconstructionMeasured: boolean;
  reconstructedPixels: Record<Part, number>;
  maxDonorDistance: number;
  exposedHoleCount: number;
  downfitAttempts: number;
};
type Fidelity = { medianRgbError: number; p95RgbError: number };
export type SingleImageLayeredRigGenerationResult = (LayeredRigBuiltPackage & {
  ok: true; grade: "ready"; packageId: string; partCount: 20;
  segmentation: Masks; reconstruction: Reconstruction; fidelity: Fidelity;
  createZip: () => Promise<Uint8Array<ArrayBuffer>>;
}) | {
  ok: false; grade: "blocked" | "review"; reasonCodes: SingleImageLayeredRigGenerationReasonCode[];
  underlyingCode?: WriterCode; segmentation: Segmentation;
  diagnostics: Segmentation["diagnostics"] & { reconstruction?: Reconstruction; fidelity?: Fidelity };
};

const label = (id: Part) => ids.indexOf(id) + 1;
const area = N * N;
const offsets = [-N, -1, 1, N];
const budget = new Set<WriterCode>(["E_RECT_SIZE", "E_TEXELS_TOTAL", "E_VERTEX_COUNT", "E_VERTEX_TOTAL",
  "E_TRIANGLE_COUNT", "E_TRIANGLE_TOTAL", "E_JSON_TOO_LARGE", "E_PNG_TOO_LARGE", "E_PNG_TOTAL_TOO_LARGE"]);

function measureAnchors({ ownerMap, partMasks }: Masks): LayeredRigAnchors | null {
  const bounds = (id: Part) => partMasks[id].bounds!;
  const face = bounds("face"), mouth = bounds("mouth");
  const faceY = face.y + face.height / 2;
  let x = 0, y = 0, count = 0;
  for (let i = 0; i < area; i++) {
    if (ownerMap[i] !== label("neck") || Math.floor(i / N) < mouth.y + mouth.height) continue;
    x += i % N + 0.5;
    y += Math.floor(i / N) + 0.5;
    count++;
  }
  if (!count || y / count < faceY + 16) return null;
  function eye(side: "L" | "R") {
    const white = bounds(`eyewhite-${side}`), lash = bounds(`eyelash-${side}`);
    const lashY = white.y + white.height * 0.66;
    return { lashLine: [white.x + white.width / 2, lashY] as const,
      lashDrop: Math.max(0, lashY - lash.y - lash.height * 0.38) };
  }
  return {
    face: [face.x + face.width / 2, faceY], neck: [x / count, y / count],
    mouth: [mouth.x + mouth.width / 2, mouth.y + mouth.height * 0.32],
    eyes: { L: eye("L"), R: eye("R") }
  };
}

function percentile(hist: Uint32Array, count: number, fraction: number) {
  let rank = Math.ceil(count * fraction);
  for (let i = 0; i < hist.length; i++) if ((rank -= hist[i]) <= 0) return i;
  return 255;
}

function fidelity(source: Uint8ClampedArray, preview: Uint8ClampedArray): Fidelity {
  const channels = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  let count = 0;
  for (let i = 0; i < source.length; i += 4) {
    if (source[i + 3] < 240) continue;
    count++;
    for (let c = 0; c < 3; c++) channels[c][Math.abs(source[i + c] - preview[i + c])]++;
  }
  const worst = (p: number) => count ? Math.max(...channels.map(h => percentile(h, count, p))) : 255;
  return { medianRgbError: worst(0.5), p95RgbError: worst(0.95) };
}

// Full feature interiors can be exposed during a blink or mouth contraction.
// Other interfaces need only relative roll (5 degrees around the neck), yaw,
// pitch and two pixels of sampling support. Never grow across a third material.
function interfaceFor(id: Part, anchors: LayeredRigAnchors) {
  const face = label("face"), neck = label("neck"), fringe = label("front-hair");
  const radius = Math.max(...[0, N].flatMap(x => [0, N].map(y =>
    Math.hypot(x - anchors.neck[0], y - anchors.neck[1]))));
  const strip = (weight: number) => Math.ceil(radius * Math.PI / 36 * weight) + 12;
  switch (id) {
    case "face": return { required: (o: number) => o > face && o < fringe,
      strip: (o: number) => o === fringe, margin: 10 };
    case "eyewhite-L": case "eyewhite-R": {
      // A1 clips pigment and enclosed highlights to the corresponding opening.
      const iris = label(id === "eyewhite-L" ? "irides-L" : "irides-R");
      return { required: (o: number) => o === iris, strip: () => false, margin: 0 };
    }
    case "back-hair": return { required: () => false,
      strip: (o: number) => o === face || o === neck, margin: strip(0.62) };
    case "neck": return { required: () => false, strip: (o: number) => o === face, margin: strip(0.72) };
    case "topwear": return { required: () => false,
      strip: (o: number) => o === neck || o === face, margin: strip(0.28) };
    default: return null;
  }
}

const directionWeight = (id: Part, step: number) => id === "back-hair" && Math.abs(step) === N ? 2 : 1;
const adjacent = (i: number, j: number) => j >= 0 && j < area && Math.abs(i % N - j % N) <= 1;
const channels = [0, 1, 2];
const attenuation = (d: number) => Math.max(0, Math.min(1, (16 - d) / 12));
const clampDelta = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v));

// A zero distance already certifies ownership, opacity and the median filter.
// Require two consistent intervals in both lanes before propagating a slope.
function startsGradient(p: number, step: number, distance: Int16Array, rgba: Uint8ClampedArray) {
  function slope(i: number) {
    const j = i + step, k = j + step;
    if (!adjacent(i, j) || !adjacent(j, k) || distance[i] !== 0 || distance[j] !== 0 || distance[k] !== 0) return false;
    let peak = 0;
    for (const c of channels) {
      const a = rgba[4 * i + c] - rgba[4 * j + c], b = rgba[4 * j + c] - rgba[4 * k + c];
      const other = rgba[4 * p + c] - rgba[4 * (p + step) + c];
      if (a * b < 0 || a * other < 0 || Math.abs(a - b) > 3 || Math.abs(a - other) > 3 ||
          Math.abs(b) > 8 || Math.abs(rgba[4 * i + c] - rgba[4 * p + c]) > 12) return false;
      peak = Math.max(peak, Math.min(Math.abs(a), Math.abs(b)));
      if (Math.abs(a) > 8) return false;
    }
    return peak >= 2;
  }
  const lane = Math.abs(step) === N ? 1 : N;
  return slope(p) && ((adjacent(p, p - lane) && slope(p - lane)) ||
    (adjacent(p, p + lane) && slope(p + lane)));
}

function mirrorSampler({ fit, canvasRgba: rgba, normalizedAnchors: { faceFrame } }: Masks, distance: Int16Array) {
  const { midpoint, tilt } = faceFrame;
  const mx = midpoint.x * N, my = midpoint.y * N, cos = Math.cos(tilt), sin = Math.sin(tilt);
  if (!(mx >= 0 && mx < N && my >= 0 && my < N && Number.isFinite(tilt) && Number.isFinite(faceFrame.d) && faceFrame.d > 0)) return null;

  const radiusPx = Math.ceil(fit.scale);
  const axisOffset = (x: number, y: number) => (x + 0.5 - mx) * cos + (y + 0.5 - my) * sin;
  function sample(x: number, y: number, interior: boolean) {
    const u = axisOffset(x, y);
    const rx = x - 2 * cos * u, ry = y - 2 * sin * u;
    if (rx < 0 || ry < 0 || rx > N - 1 || ry > N - 1) return null;
    const rgb = [0, 0, 0];
    let variation = 0;
    for (let j = Math.floor(ry); j <= Math.ceil(ry); j++) {
      for (let i = Math.floor(rx); i <= Math.ceil(rx); i++) {
        const p = j * N + i;
        if (distance[p] !== 0) return null;
        if (interior) for (const step of offsets) {
          let q = p;
          for (let r = 0; r < radiusPx; r++) {
            if (!adjacent(q, q + step) || distance[q + step] !== 0) return null;
            q += step;
          }
          for (const c of channels) variation = Math.max(variation, Math.abs(rgba[4 * p + c] - rgba[4 * (p + step) + c]));
          if (variation > 24) return null;
        }
        const weight = (1 - Math.abs(i - rx)) * (1 - Math.abs(j - ry));
        for (const c of channels) rgb[c] += weight * rgba[4 * p + c];
      }
    }
    // On upscaled art, blending a flat patch into a resampled feature edge
    // only changes antialiasing. Require actual detail in the donor footprint.
    return interior && fit.scale > 1 && !variation ? null : rgb;
  }
  return (i: number, g: number[], fade: number) => {
    const x = i % N, y = Math.floor(i / N);
    const m = sample(x, y, true);
    if (!m) return;
    const diff = (rgb: number[], index = -1) =>
      Math.max(...channels.map(c => Math.abs(rgb[c] - (index >= 0 ? rgba[4 * index + c] : g[c]))));
    const delta = diff(m);
    if (delta >= 18 || delta === 0) return;
    const errors: number[] = [];
    for (const radius of [4, 8]) {
      for (const dx of [-radius, 0, radius]) for (const dy of [-radius, 0, radius]) {
        const a = x + dx, b = y + dy, p = b * N + a;
        if (a < 0 || a >= N || b < 0 || b >= N || distance[p] !== 0 || Math.abs(axisOffset(a, b)) < 1) continue;
        const opposite = sample(a, b, false);
        if (opposite) errors.push(diff(opposite, p));
      }
    }
    if (errors.length < 3) return;
    errors.sort((a, b) => a - b);
    const mid = errors.length >> 1;
    if ((errors[mid] + errors[(errors.length - 1) >> 1]) / 2 > 12) return;
    const weight = fade * 0.5 * Math.min(1, (18 - delta) / 8);
    for (const c of channels) g[c] += weight * (m[c] - g[c]);
  };
}

// Keep floating-point gradient colors separate from the rounded, mirrored
// texture. Only accepted directions can seed the next FIFO wave.
function refineUnderpaint(id: Part, masks: Masks, pixels: Uint8ClampedArray, distance: Int16Array,
  queue: Int32Array, seeds: number, end: number, slots: Int32Array) {
  if (end === seeds || id === "neck" || id === "topwear") return;
  const mirror = id === "face" || id === "back-hair" ? mirrorSampler(masks, distance) : null;
  const rgba = masks.canvasRgba;
  const waves = new Float32Array((end - seeds) * 4);
  const read = (i: number, c: number) => distance[i] === 0 ? rgba[4 * i + c] : waves[slots[i] + c];
  for (let k = seeds; k < end; k++) {
    const i = queue[k], d = distance[i], fade = attenuation(d);
    if (!fade) break;
    const slot = slots[i] = (k - seeds) * 4;
    const g = [0, 0, 0], low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
    let sum = 0, directions = 0;
    for (const [axis, step] of offsets.entries()) {
      const p = i + step, prev = p + step;
      if (!adjacent(i, p) || distance[p] !== d - 1 || !adjacent(p, prev) ||
          distance[prev] !== Math.max(0, d - 2)) continue;
      if (d === 1 ? !startsGradient(p, step, distance, rgba) : !(waves[slots[p] + 3] & (1 << axis))) continue;
      directions |= 1 << axis;
      const w = directionWeight(id, step);
      sum += w;
      for (const c of channels) {
        const parent = read(p, c);
        const prediction = parent + fade * clampDelta(parent - read(prev, c), 8);
        g[c] += prediction * w;
        low[c] = Math.min(low[c], prediction);
        high[c] = Math.max(high[c], prediction);
      }
    }
    if (channels.some(c => high[c] - low[c] > 12)) sum = 0;
    waves[slot + 3] = sum ? directions : 0;
    for (const c of channels) {
      const base = pixels[4 * i + c];
      g[c] = waves[slot + c] = sum
        ? Math.max(0, Math.min(255, base + clampDelta(fade * (g[c] / sum - base), 24))) : base;
    }
    mirror?.(i, g, fade);
    for (const c of channels) {
      const base = pixels[4 * i + c];
      pixels[4 * i + c] = base + clampDelta(g[c] - base, 24);
    }
  }
}

function prepare(masks: Masks, anchors: LayeredRigAnchors, stats: Reconstruction) {
  const { ownerMap, canvasRgba: rgba, partMasks } = masks;
  const pixels = new Uint8ClampedArray(area * 4);
  const distance = new Int16Array(area);
  const queue = new Int32Array(area);
  const slots = new Int32Array(area);

  function paint(id: Part, bounds: LayeredRigRect) {
    const rule = interfaceFor(id, anchors);
    const own = label(id);
    let left = bounds.x, right = left + bounds.width, top = bounds.y, bottom = top + bounds.height;
    // Keep antialiased feature edges visible but exclude them from underpaint donors.
    const median = id === "face" || id === "eyewhite-L" || id === "eyewhite-R"
      ? [0, 1, 2].map(c => {
        const hist = new Uint32Array(256);
        for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
          const i = y * N + x;
          if (ownerMap[i] === own) hist[rgba[i * 4 + c]]++;
        }
        return percentile(hist, partMasks[id].observedPixels, 0.5);
      }) : null;
    let end = 0, missing = 0;
    pixels.fill(0);
    distance.fill(-1);
    for (let i = 0; i < area; i++) {
      const o = ownerMap[i], p = i * 4;
      if (o !== own) {
        if (rule?.required(o) && rgba[p + 3] === 255) missing++;
        continue;
      }
      pixels.set(rgba.subarray(p, p + 4), p);
      if (!rule || rgba[p + 3] !== 255) continue;
      if (median?.some((v, c) => Math.abs(rgba[p + c] - v) > 48)) continue;
      distance[i] = 0;
      queue[end++] = i;
    }

    const seeds = end;
    // FIFO waves give Manhattan distance. Blend only from the preceding
    // wave, favouring vertical continuation along rear hair strands.
    function blend(i: number, smooth: boolean) {
      let r = 0, g = 0, b = 0, sum = 0;
      for (const delta of offsets) {
        const j = i + delta;
        if (!adjacent(i, j) || distance[j] < 0) continue;
        if (!smooth && distance[j] !== distance[i] - 1) continue;
        const w = directionWeight(id, delta);
        r += pixels[4 * j] * w;
        g += pixels[4 * j + 1] * w;
        b += pixels[4 * j + 2] * w;
        sum += w;
      }
      pixels.set([r / sum, g / sum, b / sum, 255], i * 4);
    }
    if (rule) {
      const limit = Math.ceil(masks.normalizedAnchors.faceFrame.d * N * 0.55);
      for (let k = 0; k < end; k++) {
        const i = queue[k], d = distance[i] + 1;
        for (const delta of offsets) {
          const j = i + delta, x = j % N;
          if (!adjacent(i, j) || distance[j] >= 0 || rgba[j * 4 + 3] !== 255) continue;
          const o = ownerMap[j];
          if (rule.required(o)) {
            if (d > limit) continue;
            missing--;
          } else if (!rule.strip(o) || d > rule.margin) continue;
          distance[j] = d;
          queue[end++] = j;
          blend(j, false);
          const y = Math.floor(j / N);
          left = Math.min(left, x); right = Math.max(right, x + 1);
          top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
          stats.maxDonorDistance = Math.max(stats.maxDonorDistance, d);
        }
      }
      for (let k = seeds; k < end; k++) blend(queue[k], true);
      refineUnderpaint(id, masks, pixels, distance, queue, seeds, end, slots);
    }
    stats.exposedHoleCount += missing;
    stats.reconstructedPixels[id] = end - seeds;
    const x = Math.max(0, left - 1), y = Math.max(0, top - 1);
    const width = Math.min(N, right + 1) - x, height = Math.min(N, bottom + 1) - y;
    const data = new Uint8Array(width * height * 4);
    for (let row = 0; row < height; row++) {
      const p = ((y + row) * N + x) * 4;
      data.set(pixels.subarray(p, p + width * 4), row * width * 4);
    }
    return { rect: { x, y, width, height }, image: { width, height, data } };
  }

  return ids.map((id): LayeredRigPreparedPart => {
    const side = id.endsWith("-L") ? "L" : id.endsWith("-R") ? "R" : null;
    const source = (side ? id.slice(0, -2) : id).replace("-", " ");
    const [headWeight, depth] = LAYERED_RIG_DEFAULT_MOTION[source] ?? [0, 0];
    const { absentOptional, bounds } = partMasks[id];
    const crop = absentOptional ? {
      rect: { x: 0, y: 0, width: 1, height: 1 },
      image: { width: 1, height: 1, data: new Uint8Array(4) }, allowEmptySlotQuad: true
    } : paint(id, bounds!);
    return { id, source, side, headWeight, depth, meshStep: side || id === "mouth" ? 4 : 12, ...crop };
  });
}

const abortError = () => Object.assign(new Error("Single image generation cancelled"), { name: "AbortError" });

type GenerationOptions = AnchorOptions & Pick<SingleImageRigInput, "detectorAnalysis" | "pixelAnalysis"> & {
  sha256?: LayeredRigSha256;
  segmentationBackend?: SingleImageSegmentationBackend;
  signal?: AbortSignal;
};

export async function generateLayeredRigFromSingleImage(
  input: SingleImageRigInput,
  { sha256, segmentationBackend, signal, manualAnchors, onAnchorDiagnostics, ...options }: GenerationOptions = {}
): Promise<SingleImageLayeredRigGenerationResult> {
  const source = { ...input, ...options };
  const checked = !singleImageInputError(source) && validateManualAnchors(manualAnchors);
  const guidance = { manualAnchors: checked && !checked.issues.length ? checked.anchors : manualAnchors, onAnchorDiagnostics };
  const backend = checked && !checked.issues.length ? segmentationBackend : undefined;
  if (!signal) return generate(source, guidance, sha256, backend);
  if (signal.aborted) throw abortError();
  // A backend may ignore cancellation or still be loading when the job expires.
  return new Promise((resolve, reject) => {
    const abort = () => reject(abortError());
    signal.addEventListener("abort", abort, { once: true });
    void generate(source, guidance, sha256, backend, signal).then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
}

async function generate(input: SingleImageRigInput, guidance: AnchorOptions, sha256?: LayeredRigSha256,
  backend?: SingleImageSegmentationBackend, signal?: AbortSignal) {
  if (backend && !singleImageInputError(input)) {
    try {
      // Isolate the original pixels even if the predictor transfers its buffer.
      const data = input.data instanceof Uint8ClampedArray ? new Uint8ClampedArray(input.data) : new Uint8Array(input.data);
      const prior = await backend.predict({ ...input, data }, { signal });
      if (signal?.aborted) throw abortError();
      if (prior != null) {
        const candidate = await buildFromSource(input, guidance, sha256, prior);
        if (candidate.ok) return candidate;
      }
    } catch {
      // Prediction and candidate failures share one independent rule-based retry.
    }
    if (signal?.aborted) throw abortError();
  }
  return buildFromSource(input, guidance, sha256);
}

async function buildFromSource(input: SingleImageRigInput, guidance: AnchorOptions, sha256?: LayeredRigSha256,
  maskPrior?: SingleImageMaskPrior): Promise<SingleImageLayeredRigGenerationResult> {
  const scales = [1, 0.8, 0.65] as const;
  let lastBudgetCode: WriterCode | undefined;
  for (let attempt = 0; ; attempt++) {
    const segmentation = segmentSingleImageLayeredRig(input, scales[attempt], { maskPrior, ...guidance });
    const reconstruction: Reconstruction = {
      reconstructionMeasured: false, downfitAttempts: attempt, exposedHoleCount: 0, maxDonorDistance: 0,
      reconstructedPixels: Object.fromEntries(ids.map(id => [id, 0])) as Record<Part, number>
    };
    const diagnostics = { ...segmentation.diagnostics, reconstruction };
    const blocked = (reason: SingleImageLayeredRigGenerationReasonCode, underlyingCode?: WriterCode) =>
      ({ ok: false as const, grade: "blocked" as const, reasonCodes: [reason], segmentation, diagnostics, underlyingCode });
    if (!segmentation.ok || segmentation.grade !== "ready") {
      if (lastBudgetCode) return blocked("E_RIG_BUDGET", lastBudgetCode);
      return { ok: false, grade: segmentation.ok ? "review" : "blocked",
        reasonCodes: segmentation.reasonCodes, segmentation, diagnostics: segmentation.diagnostics };
    }
    const qualityFailure = (reason: "E_OCCLUSION_UNSUPPORTED" | "E_SOURCE_FIDELITY") =>
      lastBudgetCode ? blocked("E_RIG_BUDGET", lastBudgetCode) : blocked(reason);
    const anchors = measureAnchors(segmentation);
    if (!anchors) return qualityFailure("E_OCCLUSION_UNSUPPORTED");
    const parts = prepare(segmentation, anchors, reconstruction);
    reconstruction.reconstructionMeasured = true;
    if (reconstruction.exposedHoleCount) return qualityFailure("E_OCCLUSION_UNSUPPORTED");
    for (const step of [12, 18, 24]) {
      for (const part of parts) if (part.meshStep !== 4) part.meshStep = step;
      try {
        const built = buildLayeredRigPackage({ anchors, parts });
        const metrics = fidelity(segmentation.canvasRgba, built.preview.data);
        if (metrics.medianRgbError > 3 || metrics.p95RgbError > 16) {
          return { ...qualityFailure("E_SOURCE_FIDELITY"), diagnostics: { ...diagnostics, fidelity: metrics } };
        }
        const packageId = await computeLayeredRigPackageHash(built.files, sha256);
        const snapshot = built.files.map(({ name, bytes }) => ({ name, bytes: bytes.slice() }));
        return { ...built, ok: true, grade: "ready", partCount: 20, segmentation, reconstruction,
          fidelity: metrics, packageId, createZip: () => createLayeredRigPackageZip(snapshot, sha256) };
      } catch (error) {
        const code = (error as { code?: WriterCode })?.code;
        if (!code || !(code === "E_PACKAGE_DIGEST" || LAYERED_RIG_ERROR_CODES.includes(code))) throw error;
        if (!budget.has(code)) return blocked(code, code);
        if (step === 24) {
          lastBudgetCode = code;
          if (attempt === scales.length - 1) return blocked("E_RIG_BUDGET", code);
        }
      }
    }
  }
}
