import {
  anchorKeys, projectAnchor, sourceAnchor, validateManualAnchors, type AnchorEditorDiagnostics,
  type AnchorOptions, type SingleImageManualAnchorKey as Key, type SingleImageManualAnchors as Pins
} from "./singleImageManualAnchors";
export type { SingleImageManualAnchors, SingleImageManualAnchorKey, SingleImageSourcePoint,
  AnchorDiagnostic, AnchorEditorDiagnostics } from "./singleImageManualAnchors";
import { refineStillImageAutoRigAnchors } from "../app/stillImageAutoRigFallback";
import { LAYERED_RIG_LAYER_IDS as ids } from "./layeredRigPackageContract";
import {
  createAvatarIllustrationLandmarkAnalysisFromPixelFeatures,
  selectAvatarIllustrationLandmarkAnalysis,
  type AvatarIllustrationLandmarkAnalysis as Analysis
} from "./scene";
import {
  fullFitScale, projectMaskPriorToCanvas, SINGLE_IMAGE_RIG_CANVAS_SIZE, validateSingleImageMaskPrior,
  type SingleImageMaskPrior
} from "./singleImageLayeredRigMaskPrior";

export { SINGLE_IMAGE_RIG_CANVAS_SIZE };
export const SINGLE_IMAGE_RIG_MAX_DIMENSION = 4096;
export const SINGLE_IMAGE_RIG_MAX_DECODED_PIXELS = 8_388_608;
export type SingleImageRigReasonCode =
  | "E_ILLUSTRATION_INPUT_INVALID" | "E_ILLUSTRATION_DIMENSIONS" | "E_ILLUSTRATION_EMPTY"
  | "E_MANUAL_ANCHORS_INVALID" | "E_FOREGROUND_AMBIGUOUS" | "E_LANDMARKS_UNSUPPORTED" | "E_PART_EVIDENCE";
export type SingleImageRigGrade = "ready" | "review" | "blocked";
export type SingleImageLayeredPartId = (typeof ids)[number];
type Part = SingleImageLayeredPartId;
type Point = { x: number; y: number };
type Rect = Point & { width: number; height: number };
export interface SingleImageFitTransform {
  sourceWidth: number;
  sourceHeight: number;
  scale: number;
  offsetX: number;
  offsetY: number;
  fittedWidth: number;
  fittedHeight: number;
}
export interface SingleImagePartMaskSummary {
  id: Part;
  observedPixels: number;
  bounds: Rect | null;
  confidence: number;
  absentOptional: boolean;
}
export interface SingleImageRigInput {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
  detectorAnalysis?: Analysis | null;
  pixelAnalysis?: Analysis | null;
}
interface Diagnostics {
  foregroundConfidence: number;
  landmarkCorroboration: number;
  colorModelSeparability: number;
  perPartConfidence: Record<Part, number>;
  weakestPartScore: number;
  ambiguityRatio: number;
  warnings: string[];
}
export type SingleImageSemanticSegmentationResult = {
  reasonCodes: SingleImageRigReasonCode[];
  diagnostics: Diagnostics;
} & ({ ok: false; grade: "blocked" } | {
  ok: true;
  grade: "ready" | "review";
  fit: SingleImageFitTransform;
  canvasRgba: Uint8ClampedArray;
  foregroundMask: Uint8Array;
  ownerMap: Uint8Array;
  partMasks: Record<Part, SingleImagePartMaskSummary>;
  landmarkProvenance: "semantic-detector" | "pixel-features";
  /** Points and lengths are fractions of the fitted square. Tilt is in radians. */
  normalizedAnchors: {
    face: Point; neck: Point; mouth: Point; eyeL: Point; eyeR: Point;
    faceFrame: { midpoint: Point; tilt: number; d: number; eyeToMouthGap: number };
  };
});

const N = SINGLE_IMAGE_RIG_CANVAS_SIZE;
const area = N * N;
const optional = new Set<Part>(["legwear", "bottomwear", "objects", "handwear"]);
function byPart<T>(make: (id: Part) => T) {
  const record = {} as Record<Part, T>;
  for (const id of ids) record[id] = make(id);
  return record;
}
const label = byPart(id => ids.indexOf(id) + 1);
const unit = (value: number) => Math.min(1, Math.max(0, value));
const center = (b: Rect) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function normalize({ width, height, data }: SingleImageRigInput, fitScale: number) {
  const scale = fullFitScale(width, height) * fitScale;
  const fittedWidth = width * scale, fittedHeight = height * scale;
  const offsetX = (N - fittedWidth) / 2, offsetY = (N - fittedHeight) / 2;
  const fit = { sourceWidth: width, sourceHeight: height, scale, fittedWidth, fittedHeight, offsetX, offsetY };
  const rgba = new Uint8ClampedArray(area * 4);
  // Inverse map pixel centers. Fixed-point weights sum to 65536.
  function axis(offset: number, length: number) {
    const samples = [];
    for (let i = Math.max(0, Math.ceil(offset - 0.5)); i < Math.min(N, N - offset - 0.5); i++) {
      const p = Math.min(length - 1, Math.max(0, (i + 0.5 - offset) / scale - 0.5));
      const lo = Math.floor(p);
      samples.push({ i, lo, hi: Math.min(length - 1, lo + 1), t: Math.round((p - lo) * 256) });
    }
    return samples;
  }
  const xs = axis(offsetX, width), ys = axis(offsetY, height);
  const offsets = new Int32Array(4), weights = new Int32Array(4);
  for (const y of ys) for (const x of xs) {
    const target = (y.i * N + x.i) * 4;
    offsets[0] = (y.lo * width + x.lo) * 4;
    offsets[1] = (y.lo * width + x.hi) * 4;
    offsets[2] = (y.hi * width + x.lo) * 4;
    offsets[3] = (y.hi * width + x.hi) * 4;
    let alpha = 0;
    for (let k = 0; k < 4; k++) {
      weights[k] = (k & 1 ? x.t : 256 - x.t) * (k & 2 ? y.t : 256 - y.t) * data[offsets[k] + 3];
      alpha += weights[k];
    }
    rgba[target + 3] = Math.round(alpha / 65536);
    if (!rgba[target + 3]) continue;
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += weights[k] * data[offsets[k] + c];
      rgba[target + c] = Math.round(sum / alpha);
    }
  }
  return { fit, rgba, xs, ys };
}

// Packed integer Y, R-Y and B-Y. Keep signed chroma in biased 9-bit fields.
function color(data: Uint8ClampedArray, i: number) {
  const r = data[4 * i], g = data[4 * i + 1], b = data[4 * i + 2];
  const y = (77 * r + 150 * g + 29 * b + 128) >> 8;
  return (y << 18) | ((r - y + 255) << 9) | (b - y + 255);
}
function delta(a: number, b: number) {
  return Math.abs((a >> 18) - (b >> 18)) + Math.abs(((a >> 9) & 511) - ((b >> 9) & 511))
    + Math.abs((a & 511) - (b & 511));
}
function modes(samples: number[]) {
  const buckets = new Map<number, number[]>();
  for (const c of samples) {
    const key = c & ((240 << 18) | (496 << 9) | 496);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(c);
    else buckets.set(key, [c]);
  }
  return [...buckets].sort(([a, x], [b, y]) => y.length - x.length || a - b)
    .slice(0, 3).map(([, values]) => values.sort((a, b) => a - b)[values.length >> 1]);
}

// Destructive 8-connected traversal. The visitor consumes the shared queue synchronously.
function components(mask: Uint8Array, queue: Int32Array, visit: (bounds: Rect, count: number) => void, colors?: Int32Array) {
  for (let seed = 0; seed < area; seed++) {
    if (!mask[seed]) continue;
    let left = N, right = 0, top = N, bottom = 0, count = 1;
    queue[0] = seed;
    mask[seed] = 0;
    for (let j = 0; j < count; j++) {
      const i = queue[j], x = i % N, y = (i / N) | 0;
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
      for (let row = Math.max(0, y - 1); row <= Math.min(N - 1, y + 1); row++) {
        for (let col = Math.max(0, x - 1); col <= Math.min(N - 1, x + 1); col++) {
          const k = row * N + col;
          if (!mask[k] || (colors && delta(colors[k], colors[i]) > 38)) continue;
          mask[k] = 0;
          queue[count++] = k;
        }
      }
    }
    visit({ x: left, y: top, width: right - left + 1, height: bottom - top + 1 }, count);
  }
}

function matte(image: ReturnType<typeof normalize>, colors: Int32Array, queue: Int32Array,
  diagnostics: Diagnostics, seed: ReturnType<typeof proposal>) {
  const { rgba, xs, ys } = image;
  const mask = new Uint8Array(area);
  const edge: number[] = [];
  let transparent = 0, total = 0;
  for (const { i: y } of ys) for (const { i: x } of xs) {
    const i = y * N + x;
    colors[i] = color(rgba, i);
    if (rgba[i * 4 + 3] >= 16) { mask[i] = 1; total++; }
    if (x === xs[0].i || x === xs[xs.length - 1].i || y === ys[0].i || y === ys[ys.length - 1].i) {
      edge.push(i);
      if (!mask[i]) transparent++;
    }
  }
  if (total < 64) return "E_ILLUSTRATION_EMPTY";
  const opaque = transparent < edge.length * 0.08;
  if (opaque) {
    // A cropped shirt often fills the bottom edge alone.
    const background = modes(edge.filter(i => mask[i]).map(i => colors[i])).filter(c => {
      const sides = new Set<string>();
      for (const i of edge) if (mask[i] && delta(c, colors[i]) <= 24) {
        const x = i % N, y = Math.floor(i / N);
        sides.add(y === ys[0].i ? "top" : y === ys[ys.length - 1].i ? "bottom" : x === xs[0].i ? "left" : "right");
      }
      return sides.size >= 2;
    });
    const near = (i: number) => background.some(c => delta(c, colors[i]) <= 24);
    let transitions = 0;
    for (const i of edge) {
      const horizontal = Math.floor(i / N) === ys[0].i || Math.floor(i / N) === ys[ys.length - 1].i;
      const previous = horizontal ? i - 1 : i - N;
      if (mask[previous] && delta(colors[i], colors[previous]) > 36) transitions++;
    }
    if (transitions > edge.length * 0.06) return "E_FOREGROUND_AMBIGUOUS";
    let count = 0;
    for (const i of edge) if (mask[i] && near(i)) {
      mask[i] = 0;
      queue[count++] = i;
    }
    diagnostics.foregroundConfidence = count / edge.length;
    if (count < edge.length * 0.78) return "E_FOREGROUND_AMBIGUOUS";
    // Reserve small interior seed patches during flood. A patch cut off from
    // the silhouette cannot rescue a merged backdrop in the support checks.
    if (seed) {
      const dx = seed.l.x - seed.r.x, dy = seed.l.y - seed.r.y;
      const radius = Math.min(8, Math.floor(Math.hypot(dx, dy) * 0.04));
      for (const depth of [0.32, 1.9]) {
        const cx = Math.floor((seed.l.x + seed.r.x) / 2 - dy * depth);
        const cy = Math.floor((seed.l.y + seed.r.y) / 2 + dx * depth);
        for (let y = cy - radius; y <= cy + radius; y++) {
          for (let x = cx - radius; x <= cx + radius; x++) {
            if (x >= 0 && x < N && mask[y * N + x]) mask[y * N + x] = 2;
          }
        }
      }
    }
    const steps = [-1, 1, -N, N];
    for (let j = 0; j < count; j++) {
      const i = queue[j];
      for (const step of steps) {
        const k = i + step;
        if (mask[k] !== 1 || Math.abs(i % N - k % N) > 1 || !near(k) || delta(colors[i], colors[k]) > 28) continue;
        mask[k] = 0;
        queue[count++] = k;
      }
    }
  } else diagnostics.foregroundConfidence = 1;
  return selectForeground(mask, queue, rgba, opaque);
}

function selectForeground(mask: Uint8Array, queue: Int32Array, rgba: Uint8ClampedArray, opaque: boolean) {
  const foreground = new Uint8Array(area);
  let largest = 0, second = 0;
  const bounds = { x: 0, y: 0, width: 0, height: 0 };
  components(mask, queue, (box, count) => {
    if (count <= largest) { second = Math.max(second, count); return; }
    second = largest;
    largest = count;
    Object.assign(bounds, box);
    foreground.fill(0);
    for (let j = 0; j < count; j++) foreground[queue[j]] = 1;
  });
  if (largest < 64 || second > largest * 0.2) return "E_FOREGROUND_AMBIGUOUS";
  for (let i = 0; i < area; i++) if (!foreground[i]) rgba.fill(0, 4 * i, 4 * i + 4);
  return { foreground, bounds, largest, opaque };
}

type Matte = Exclude<ReturnType<typeof matte>, string>;
function proposal(analysis: Analysis | null | undefined, fit: SingleImageFitTransform) {
  const a = analysis?.leftEye, b = analysis?.rightEye, m = analysis?.mouthCenter;
  const valid = (n: number) => Number.isFinite(n) && n >= 0 && n <= 1;
  if (!analysis || !a || !b || !m || !valid(analysis.confidence)
    || ![a, b, m, analysis.faceCenter].every(p => !p || (valid(p.x) && valid(p.y)))) return null;
  const map = (p: Point) => projectAnchor(p, fit);
  const [r, l] = [map(a), map(b)].sort((x, y) => x.x - y.x);
  const mouth = map(m), d = distance(l, r);
  if (l.x - r.x < 0.85 * d || mouth.x <= r.x || mouth.x >= l.x || mouth.y <= Math.max(l.y, r.y)) return null;
  return { analysis, l, r, mouth };
}

type Opening = Point & { count: number; width: number };
type EyePair = { l: Point; r: Point; d: number; seed: ReturnType<typeof proposal>; dim?: Uint8Array };

// Sample along the tilted eye axis. A pale run on each side of dark pigment
// and a separate upper rim must be visible within the opening.
function dimOpening(frame: ReturnType<typeof faceAxes>, side: number, matte: Matte, colors: Int32Array, rgba: Uint8ClampedArray) {
  const { d, index } = frame;
  const pixels = new Set<number>();
  let supported = 0, rim = false;
  for (let row = -Math.floor(d * 0.3); row <= d * 0.3; row++) {
    const pale: number[] = [], scan: number[] = [];
    let dark = 0;
    for (let col = -Math.floor(d * 0.45); col <= d * 0.45; col++) {
      const i = index(side + col / d, row / d);
      scan.push(i);
      if (!matte.foreground[i]) continue;
      const luma = colors[i] >> 18;
      if (luma < 120) dark++;
      const k = 4 * i, r = rgba[k], g = rgba[k + 1], b = rgba[k + 2];
      if (luma >= 170 && Math.max(r, g, b) - Math.min(r, g, b) < 60) pale.push(i);
    }
    if (row < 0 && dark > 0.35 * d) rim = true;
    if (pale.length < 4) continue;
    const first = scan.indexOf(pale[0]), last = scan.lastIndexOf(pale[pale.length - 1]);
    if (last - first < d * 0.15) continue;
    // Count only continuous pigment bracketed by observed low-chroma pixels.
    let run = 0;
    const threshold = Math.min(colors[scan[first]] >> 18, colors[scan[last]] >> 18) - 24;
    for (let j = first + 1; j < last; j++) {
      const i = scan[j];
      run = matte.foreground[i] && (colors[i] >> 18) <= threshold ? run + 1 : 0;
      if (run >= d * 0.05) { supported++; break; }
    }
    for (const i of pale) pixels.add(i);
  }
  return rim && supported >= 0.05 * d && pixels.size >= 0.023 * d * d ? pixels : undefined;
}

function resolveEyes(input: SingleImageRigInput, fit: SingleImageFitTransform, matte: Matte,
  rgba: Uint8ClampedArray, colors: Int32Array, queue: Int32Array, pins: Pins,
  propose: (seed: ReturnType<typeof proposal>) => void, labels?: Uint8Array): EyePair | undefined {
  const detector = proposal(input.detectorAnalysis, fit);
  const pixel = proposal(input.pixelAnalysis, fit) ?? proposal(refineStillImageAutoRigAnchors(input,
    createAvatarIllustrationLandmarkAnalysisFromPixelFeatures(input)), fit);
  const preferred = selectAvatarIllustrationLandmarkAnalysis(detector?.analysis, pixel?.analysis);
  const candidates = preferred === detector?.analysis ? [detector, pixel] : [pixel, detector];
  propose(candidates.find(Boolean) ?? null);
  // Independent sclera support prevents a mirrored detector point from passing a wink.
  const light = new Uint8Array(area);
  for (let i = 0; i < area; i++) {
    if (labels) {
      const id = labels[i];
      if (id === label["eyewhite-L"] || id === label["eyewhite-R"] ||
        id === label["irides-L"] || id === label["irides-R"]) light[i] = 1;
    } else if (matte.foreground[i] && (colors[i] >> 18) >= 218 &&
      Math.max(rgba[4 * i], rgba[4 * i + 1], rgba[4 * i + 2]) - Math.min(rgba[4 * i], rgba[4 * i + 1], rgba[4 * i + 2]) < 34) light[i] = 1;
  }
  const openings: Opening[] = [];
  const { bounds } = matte;
  components(light, queue, (box, count) => {
    if (count >= 12 && box.width >= 5 * fit.scale && box.height >= 3 * fit.scale &&
      box.width < bounds.width * 0.4 && box.y < bounds.y + bounds.height * 0.65) {
      openings.push({ ...center(box), count, width: box.width });
    }
  });
  if (pins.eyeL || pins.eyeR) {
    const automatic = [...openings].sort((a, b) => b.count - a.count).slice(0, 32);
    const choices = (pin?: Point) => pin ? [pin] : automatic;
    const pairs: { pair: EyePair; a?: Opening; b?: Opening; error: number; score: number }[] = [];
    for (const l of choices(pins.eyeL)) for (const r of choices(pins.eyeR)) {
      const d = distance(l, r);
      if (l.x <= r.x || l.x - r.x < d * 0.88 || d < 18 * fit.scale || d > bounds.width * 0.68) continue;
      const nearest = (p: Point) => openings.filter(o => o.width >= d * 0.15 && o.width <= d * 0.89 &&
        distance(o, p) <= d * 0.25).sort((a, b) => distance(a, p) - distance(b, p) || b.count - a.count)[0];
      const a = nearest(l), b = nearest(r);
      if ((!a && (!pins.eyeL || labels)) || (!b && (!pins.eyeR || labels))) continue;
      if (a && b && Math.min(a.count, b.count) < Math.max(a.count, b.count) * 0.22) continue;
      const seed = candidates.find(p => p && Math.max(distance(l, p.l), distance(r, p.r)) < d * 0.3) ?? null;
      const support = a && b ? Math.min(a.count, b.count) : a?.count ?? b?.count ?? 0;
      pairs.push({ pair: { l, r, d, seed }, a, b, error: (a ? distance(a, l) : N) + (b ? distance(b, r) : N),
        score: support * (seed ? 2 : 1) * (1 - Math.abs(l.y - r.y) / d) });
    }
    for (const { pair, a, b } of pairs.sort((x, y) => x.error - y.error || y.score - x.score)) {
      if (a && b) return pair;
      const frame = faceAxes(pair);
      const left = !a && dimOpening(frame, 0.5, matte, colors, rgba);
      const right = !b && dimOpening(frame, -0.5, matte, colors, rgba);
      if ((!a && !left) || (!b && !right)) continue;
      const dim = new Uint8Array(area);
      for (const set of [left, right]) if (set) for (const i of set) dim[i] = 1;
      return { ...pair, dim };
    }
    return;
  }
  openings.sort((a, b) => b.count - a.count);
  let best = 0, pair: { l: Point; r: Point; d: number; seed: ReturnType<typeof proposal> } | undefined;
  for (const l of openings.slice(0, 32)) for (const r of openings.slice(0, 32)) {
    const d = distance(l, r);
    if (l.x <= r.x || l.x - r.x < d * 0.88 || d < 18 * fit.scale || d > bounds.width * 0.68 ||
      Math.min(l.width, r.width) < d * 0.15 || Math.max(l.width, r.width) > d * 0.89 ||
      Math.min(l.count, r.count) < Math.max(l.count, r.count) * 0.22) continue;
    const seed = candidates.find(p => p && Math.max(distance(l, p.l), distance(r, p.r)) < d * 0.3) ?? null;
    const score = Math.min(l.count, r.count) * (seed ? 2 : 1) * (1 - Math.abs(l.y - r.y) / d);
    if (score > best) { best = score; pair = { l, r, d, seed }; }
  }
  return pair;
}

type Eyes = NonNullable<ReturnType<typeof resolveEyes>>;
function faceAxes({ l, r, d }: Eyes) {
  const mx = (l.x + r.x) / 2, my = (l.y + r.y) / 2;
  const cos = (l.x - r.x) / d, sin = (l.y - r.y) / d;
  function local(p: Point) {
    const dx = p.x - mx, dy = p.y - my;
    return { x: (dx * cos + dy * sin) / d, y: (dy * cos - dx * sin) / d };
  }
  function canvas(x: number, y: number) {
    return { x: mx + (x * cos - y * sin) * d, y: my + (y * cos + x * sin) * d };
  }
  function index(x: number, y: number) {
    const col = Math.floor(mx + (x * cos - y * sin) * d);
    const row = Math.floor(my + (y * cos + x * sin) * d);
    return col < 0 || col >= N || row < 0 || row >= N ? -1 : row * N + col;
  }
  return { mx, my, cos, sin, index, local, canvas, midpoint: { x: mx / N, y: my / N }, tilt: Math.atan2(sin, cos), d };
}
function faceSpace(eyes: Eyes) {
  const axes = faceAxes(eyes);
  const { mx, my, cos, sin, d } = axes;
  // Local units are interocular distances. Positive u points to package L.
  const u = new Float32Array(area), v = new Float32Array(area);
  for (let i = 0; i < area; i++) {
    const dx = i % N + 0.5 - mx, dy = Math.floor(i / N) + 0.5 - my;
    u[i] = (dx * cos + dy * sin) / d;
    v[i] = (dy * cos - dx * sin) / d;
  }
  return { ...axes, u, v };
}
type Frame = ReturnType<typeof faceSpace>;

function findJaw({ d, index }: Frame, target: number | undefined,
  above: (i: number) => boolean, below: (i: number) => boolean, allowNarrowing = false) {
  let best = 0, score = 0, error = Infinity;
  for (let row = Math.ceil(0.74 * d); row < 1.65 * d; row++) {
    const y = row / d, diff = target == null ? 0 : Math.abs(y - target);
    if (diff > 0.1 || diff > error) continue;
    let support = 0;
    for (const x of [-0.18, -0.09, 0, 0.09, 0.18]) {
      if (above(index(x, (row - 1) / d)) && below(index(x, y))) support++;
    }
    const narrows = allowNarrowing && [-0.39, 0.39].every(x => above(index(x, y - 0.06)) && !above(index(x, y)));
    if (narrows && above(index(0, y - 0.06)) && above(index(0, y))) support++;
    if (support && (diff < error || support > score)) { best = y; error = diff; score = support; }
  }
  return best;
}

function materials(frame: Frame, matte: Matte, colors: Int32Array, diagnostics: Diagnostics, target?: number) {
  const { u, v, index, d } = frame;
  const cheek: number[] = [], crown: number[] = [], rear: number[] = [], torso: number[] = [];
  let cheekArea = 0, torsoArea = 0;
  for (let i = 0; i < area; i++) {
    const x = Math.abs(u[i]), y = v[i];
    const onCheek = x > 0.24 && x < 0.68 && y > 0.24 && y < 0.55;
    const onTorso = x < 0.56 && y > 1.82 && y < 2.22;
    if (onCheek) cheekArea++;
    if (onTorso) torsoArea++;
    if (!matte.foreground[i]) continue;
    if (onCheek) cheek.push(colors[i]);
    if (onTorso) torso.push(colors[i]);
    if (y < -0.76 && y > -1.24 && x < 0.55) crown.push(colors[i]);
    if (x > 1.1 && y > 0.45 && y < 1.14) rear.push(colors[i]);
  }
  if (!cheek.length || !torso.length || cheek.length < cheekArea * 0.68 || torso.length < torsoArea * 0.6)
    return matte.opaque ? "E_FOREGROUND_AMBIGUOUS" : "E_PART_EVIDENCE";
  if (!crown.length || !rear.length) return "E_PART_EVIDENCE";
  const skin = modes(cheek)[0], front = modes(crown)[0], back = modes(rear)[0], shirt = modes(torso)[0];
  diagnostics.colorModelSeparability = unit(Math.min(delta(skin, front), delta(skin, back),
    delta(skin, shirt), delta(back, shirt)) / 62);
  if (diagnostics.colorModelSeparability < 0.25) return "E_PART_EVIDENCE";
  // Find the jaw where the two cheek contours converge or skin changes to neck shading.
  let jaw = 0;
  for (let row = Math.round(0.74 * d); row < 1.65 * d; row++) {
    let support = 0;
    for (const x of [-0.39, -0.18, 0, 0.18, 0.39]) {
      const k = index(x, row / d);
      if (matte.foreground[k] && delta(colors[k], skin) < 25) support++;
    }
    if (support >= 4) jaw = row / d;
  }
  if (target != null) jaw = findJaw(frame, target,
    i => !!matte.foreground[i] && delta(colors[i], skin) < 25,
    i => !!matte.foreground[i] && delta(colors[i], skin) >= 25 && delta(colors[i], skin) < 100 &&
      Math.min(delta(colors[i], front), delta(colors[i], back), delta(colors[i], shirt)) > 30, true);
  if (!jaw) return "E_PART_EVIDENCE";
  return { skin, front, back, shirt, jaw };
}
type Materials = Exclude<ReturnType<typeof materials>, string>;

function assignRegions(frame: Frame, matte: Matte, colors: Int32Array, models: Materials,
  queue: Int32Array, diagnostics: Diagnostics) {
  const { u, v, d } = frame;
  const { skin, front, back, shirt, jaw } = models;
  const owner = new Uint8Array(area), features = new Uint8Array(area), accessories = new Uint8Array(area);
  let uncertain = 0;
  for (let i = 0; i < area; i++) {
    if (!matte.foreground[i]) continue;
    const x = Math.abs(u[i]), y = v[i], c = colors[i];
    const face = delta(c, skin), fringe = delta(c, front), hair = delta(c, back), garment = delta(c, shirt);
    const nearHair = Math.min(fringe, hair);
    const best = Math.min(face, nearHair, garment);
    if (best > 54 || Number(face <= best + 8) + Number(nearHair <= best + 8) + Number(garment <= best + 8) > 1)
      uncertain++;
    const hairRegion = x > 0.88 || y < -0.54 || y > jaw || (fringe < 22 && y < -0.24) || (hair < 10 && y > 0.45);
    if (y > 0.75 && garment < 32 && garment === best) {
      owner[i] = label.topwear;
    } else if (nearHair < 30 && nearHair === best && hairRegion) {
      owner[i] = fringe === hair ? (y < -0.45 && x < 1.13 ? label["front-hair"] : label["back-hair"])
        : fringe < hair ? label["front-hair"] : label["back-hair"];
    } else if (y > jaw && x < 0.46 && y < jaw + 0.85 && face < 100 && (face > 23 || y > jaw + 0.06)) {
      owner[i] = label.neck;
    } else if (y > jaw + 0.1 || (x > 1 && y > 0.8)) {
      owner[i] = label.topwear;
      if (garment > 42 && y > jaw + 0.35) accessories[i] = 1;
    } else if (x > 0.86 && Math.abs(y - 0.15) < 0.38 && face > 20 && face < 116) {
      owner[i] = label.ears;
    } else {
      owner[i] = label.face;
      const browStroke = (c >> 18) < (skin >> 18) - 100 && fringe > 28;
      if ((y >= -0.2 || browStroke) && face > 24 && x < 0.95 && y > -0.57 && y < jaw - 0.05) features[i] = 1;
    }
  }
  diagnostics.ambiguityRatio = uncertain / matte.largest;
  // Split touching garments at actual color edges before measuring their shapes.
  components(accessories, queue, (box, count) => {
    if (count < d * d * 0.012) return;
    const p = center(box), k = Math.floor(p.y) * N + Math.floor(p.x);
    let id: Part;
    if (v[k] > jaw + 1.1 && box.width > d) id = "bottomwear";
    else if (v[k] > jaw + 1.5 && box.height > 0.45 * box.width) id = "legwear";
    else if (Math.abs(u[k]) > 0.84 && box.height > box.width) id = "handwear";
    else if (box.width < d * 0.7 && box.height < d * 0.7) id = "objects";
    else return;
    for (let j = 0; j < count; j++) owner[queue[j]] = label[id];
  }, colors);
  return { owner, features };
}

function featureBounds(u: Float32Array, v: Float32Array, queue: Int32Array, count: number) {
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (let j = 0; j < count; j++) {
    const i = queue[j];
    left = Math.min(left, u[i]); right = Math.max(right, u[i]);
    top = Math.min(top, v[i]); bottom = Math.max(bottom, v[i]);
  }
  const x = (left + right) / 2, y = (top + bottom) / 2, width = right - left, height = bottom - top;
  return { x, y, width, height, top };
}

function localFeatures({ u, v, d }: Frame, colors: Int32Array, queue: Int32Array,
  features: Uint8Array, owner: Uint8Array, skin: number, manualMouth: boolean, dim?: Uint8Array) {
  // Opening and rim form one component. A separate elongated stroke above it is a brow.
  components(features, queue, (_, count) => {
    if (count < Math.max(3, d * d * 0.0006)) return;
    const { x, y, width, height, top } = featureBounds(u, v, queue, count);
    const side = x > 0 ? "L" : "R";
    let id: Part;
    if (Math.abs(x) < 0.26 && y > 0.16 && y < 0.55 && width < 0.19) id = "nose";
    else if (!manualMouth && Math.abs(x) < 0.28 && y > 0.36 && width > 0.12 && width > height) id = "mouth";
    else if (Math.abs(Math.abs(x) - 0.5) < 0.22 && width > 0.14 && width < 0.9) {
      if (y < -0.2 && width > 1.6 * height) id = `eyebrow-${side}`;
      else if (Math.abs(y) < 0.16 && height > 0.08 && height < 0.7) {
        // Enclosed bright runs between pigment on the same scanline belong to the iris.
        const min = new Float32Array(N).fill(Infinity), max = new Float32Array(N).fill(-Infinity);
        const white = label[`eyewhite-${side}`], iris = label[`irides-${side}`], lash = label[`eyelash-${side}`];
        for (let j = 0; j < count; j++) {
          const i = queue[j], row = Math.floor(i / N), luma = colors[i] >> 18;
          if (!dim?.[i] && luma < (skin >> 18) - 32 && (v[i] < top + 0.23 * height || Math.abs(u[i] - x) > 0.39 * width)) {
            owner[i] = lash;
          } else if (dim?.[i] || luma >= 218) owner[i] = white;
          else {
            owner[i] = iris;
            min[row] = Math.min(min[row], i); max[row] = Math.max(max[row], i);
          }
        }
        for (let j = 0; j < count; j++) {
          const i = queue[j], row = Math.floor(i / N);
          if (owner[i] === white && min[row] < i && i < max[row]) owner[i] = iris;
        }
        return;
      } else return;
    } else return;
    for (let j = 0; j < count; j++) owner[queue[j]] = label[id];
  });
}

function selectMouth(frame: Frame, pin: Point, models: Materials, colors: Int32Array,
  owner: Uint8Array, features: Uint8Array, queue: Int32Array) {
  const { u, v, local } = frame;
  const target = local(pin);
  for (let i = 0; i < area; i++) {
    features[i] = Number(owner[i] === label.face && v[i] > 0 && v[i] < models.jaw &&
      Math.abs(u[i] - target.x) <= 0.35 && Math.abs(v[i] - target.y) <= 0.15 &&
      delta(colors[i], models.skin) >= 16);
  }
  let best = Infinity, selected = new Int32Array(0);
  components(features, queue, (box, count) => {
    const { width, height } = featureBounds(u, v, queue, count);
    const error = distance(center(box), pin);
    if (width > 0.12 && width > height && error < best) {
      best = error;
      selected = queue.slice(0, count);
    }
  });
  for (const i of selected) owner[i] = label.mouth;
}

function fillMouthHoles(owner: Uint8Array, queue: Int32Array) {
  let left = N, right = -1, top = N, bottom = -1;
  for (let i = 0; i < area; i++) {
    if (owner[i] !== label.mouth) continue;
    const x = i % N, y = Math.floor(i / N);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  if (right - left < 2 || bottom - top < 2) return;

  const width = right - left + 1, height = bottom - top + 1;
  const exterior = new Uint8Array(width * height);
  let count = 0;
  function visit(x: number, y: number) {
    const local = y * width + x;
    if (exterior[local] || owner[(top + y) * N + left + x] === label.mouth) return;
    exterior[local] = 1;
    queue[count++] = local;
  }
  // Every non-mouth edge pixel is an exterior seed, including clipped canvas edges.
  for (let x = 0; x < width; x++) {
    visit(x, 0);
    visit(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    visit(0, y);
    visit(width - 1, y);
  }
  for (let j = 0; j < count; j++) {
    const x = queue[j] % width, y = Math.floor(queue[j] / width);
    if (x > 0) visit(x - 1, y);
    if (x < width - 1) visit(x + 1, y);
    if (y > 0) visit(x, y - 1);
    if (y < height - 1) visit(x, y + 1);
  }
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = (top + y) * N + left + x;
      if (!exterior[y * width + x] && owner[i] === label.face) owner[i] = label.mouth;
    }
  }
}

function summarize(owner: Uint8Array, d: number, diagnostics: Diagnostics) {
  const summaries = byPart<SingleImagePartMaskSummary>(id => ({
    id, bounds: null, observedPixels: 0, confidence: 0, absentOptional: optional.has(id)
  }));
  for (let i = 0; i < area; i++) {
    if (!owner[i]) continue;
    const s = summaries[ids[owner[i] - 1]], x = i % N, y = Math.floor(i / N);
    s.observedPixels++;
    s.absentOptional = false;
    if (!s.bounds) s.bounds = { x, y, width: 1, height: 1 };
    const b = s.bounds;
    b.width = Math.max(x + 1, b.x + b.width) - Math.min(x, b.x);
    b.x = Math.min(x, b.x);
    b.height = y + 1 - b.y;
  }
  diagnostics.weakestPartScore = 1;
  for (const id of ids) {
    const s = summaries[id];
    const minimum = id === "face" || id.includes("hair") || id === "topwear" ? 0.24 :
      id === "neck" ? 0.055 : id === "ears" ? 0.025 : id === "nose" ? 0.002 :
      id.startsWith("eyewhite") ? 0.023 : 0.009;
    s.confidence = unit(s.observedPixels / (minimum * d * d));
    diagnostics.perPartConfidence[id] = s.confidence;
    if (!optional.has(id)) diagnostics.weakestPartScore = Math.min(diagnostics.weakestPartScore, s.confidence);
  }
  return summaries;
}

export function singleImageInputError(input: SingleImageRigInput): SingleImageRigReasonCode | null {
  if (!input) return "E_ILLUSTRATION_INPUT_INVALID";
  const { data, width, height } = input;
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0 && n <= SINGLE_IMAGE_RIG_MAX_DIMENSION)
    || width * height > SINGLE_IMAGE_RIG_MAX_DECODED_PIXELS) return "E_ILLUSTRATION_DIMENSIONS";
  if (!(data instanceof Uint8Array || data instanceof Uint8ClampedArray) || data.length !== width * height * 4)
    return "E_ILLUSTRATION_INPUT_INVALID";
  return null;
}

function priorMatte(projected: ReturnType<typeof projectMaskPriorToCanvas>, rgba: Uint8ClampedArray,
  colors: Int32Array, queue: Int32Array, diagnostics: Diagnostics) {
  const { foregroundProb, partLabels, partMargin } = projected;
  const mask = new Uint8Array(area);
  let ambiguous = 0;
  const nearThreshold = (p: number) => p >= 0.4 && p <= Math.fround(0.6);
  for (let i = 0; i < area; i++) {
    const p = foregroundProb[i];
    if (nearThreshold(p)) ambiguous++;
    if (p < 0.5) continue;
    mask[i] = 1;
    if (!partLabels) colors[i] = color(rgba, i);
  }
  const matte = selectForeground(mask, queue, rgba, false);
  if (typeof matte === "string") return matte;
  diagnostics.foregroundConfidence = 1 - unit(ambiguous / matte.largest);
  if (partLabels) {
    let count = 0;
    for (let i = 0; i < area; i++) {
      if (!matte.foreground[i]) { partLabels[i] = 0; continue; }
      const known = partLabels[i] !== 0 && partLabels[i] !== 255;
      if (known) queue[count++] = i;
      if (!nearThreshold(foregroundProb[i]) && (!known || (partMargin && partMargin[i] < 0.1))) ambiguous++;
    }
    if (count < matte.largest * 0.9) return "E_PART_EVIDENCE";
    // Multi-source flood uses the same eight-neighbor connectivity as components().
    for (let j = 0; j < count && count < matte.largest; j++) {
      const i = queue[j], x = i % N;
      for (let row = i - N; row <= i + N; row += N) {
        for (let k = row - 1; k <= row + 1; k++) {
          if (!matte.foreground[k] || Math.abs(x - k % N) > 1 || (partLabels[k] && partLabels[k] !== 255)) continue;
          partLabels[k] = partLabels[i];
          queue[count++] = k;
        }
      }
    }
    if (count !== matte.largest) return "E_PART_EVIDENCE";
  }
  diagnostics.ambiguityRatio = unit(ambiguous / matte.largest);
  return matte;
}

type FitScale = 1 | 0.8 | 0.65;
type SegmentationOptions = AnchorOptions & { maskPrior?: SingleImageMaskPrior | null };

export function segmentSingleImageLayeredRig(input: SingleImageRigInput,
  scaleOrOptions: FitScale | SegmentationOptions = 1, options: SegmentationOptions = {}): SingleImageSemanticSegmentationResult {
  const fitScale = typeof scaleOrOptions === "number" ? scaleOrOptions : 1;
  const { maskPrior, manualAnchors, onAnchorDiagnostics } = typeof scaleOrOptions === "number" ? options : scaleOrOptions;
  const diagnostics: Diagnostics = { foregroundConfidence: 0, landmarkCorroboration: 0, colorModelSeparability: 0,
    perPartConfidence: byPart(() => 0), weakestPartScore: 0, ambiguityRatio: 0, warnings: [] };
  const editor: AnchorEditorDiagnostics = { detectedAnchors: {} };
  const block = (reason: SingleImageRigReasonCode, ...keys: Key[]): SingleImageSemanticSegmentationResult => {
    if (keys.length) editor.issues = [{ keys, reason: "unsupported" }];
    onAnchorDiagnostics?.(editor);
    return { ok: false, grade: "blocked", reasonCodes: [reason], diagnostics };
  };
  const error = singleImageInputError(input);
  if (error) return block(error);
  const { anchors, issues } = validateManualAnchors(manualAnchors);
  if (issues.length) {
    editor.issues = issues;
    return block("E_MANUAL_ANCHORS_INVALID");
  }
  const { width, height } = input;
  if (maskPrior != null && !validateSingleImageMaskPrior(maskPrior, width, height)) return block("E_PART_EVIDENCE");
  if (maskPrior?.landmarks) input = { ...input, detectorAnalysis: maskPrior.landmarks };
  const image = normalize(input, fitScale);
  const { fit, rgba } = image;
  const pins: Partial<Record<Key, Point>> = {};
  for (const key of anchorKeys) if (anchors?.[key]) pins[key] = projectAnchor(anchors[key], fit);
  function observe(key: Key, p: Point, semantic = false, proposal = false) {
    const point = sourceAnchor(p, fit);
    if (point) editor.detectedAnchors[key] = { point, evidence: proposal ? "proposal" : "observed",
      provenance: !proposal && pins[key] ? "manual" : semantic ? "semantic-detector" : "pixel-features" };
  }
  const colors = new Int32Array(area), queue = new Int32Array(area);
  const projected = maskPrior && projectMaskPriorToCanvas(maskPrior, fit, rgba);
  const labels = projected?.partLabels;
  const initialSeed = proposal(input.detectorAnalysis, fit) ?? proposal(input.pixelAnalysis, fit);
  function recordProposal(seed: ReturnType<typeof proposal>) {
    if (!seed) return;
    const semantic = seed.analysis === input.detectorAnalysis;
    observe("eyeL", seed.l, semantic, true);
    observe("eyeR", seed.r, semantic, true);
    observe("mouth", seed.mouth, semantic, true);
  }
  recordProposal(initialSeed);
  const silhouette = projected ? priorMatte(projected, rgba, colors, queue, diagnostics)
    : matte(image, colors, queue, diagnostics, initialSeed);
  if (typeof silhouette === "string") return block(silhouette);
  if (Math.min(width, height) < 32) return block("E_LANDMARKS_UNSUPPORTED");
  for (const key of anchorKeys) {
    const pin = pins[key];
    if (!pin) continue;
    const x = Math.floor(pin.x), y = Math.floor(pin.y);
    if (x < 0 || y < 0 || x >= N || y >= N || !silhouette.foreground[y * N + x])
      return block(key === "neck" ? "E_PART_EVIDENCE" : "E_LANDMARKS_UNSUPPORTED", key);
  }
  const eyes = resolveEyes(input, fit, silhouette, rgba, colors, queue, pins, recordProposal, labels);
  if (!eyes) return block("E_LANDMARKS_UNSUPPORTED", "eyeL", "eyeR");
  const frame = faceSpace(eyes);
  const semantic = !!eyes.seed && eyes.seed.analysis === input.detectorAnalysis;
  observe("eyeL", eyes.l, semantic);
  observe("eyeR", eyes.r, semantic);
  const neckPin = pins.neck && frame.local(pins.neck);
  const mouthPin = pins.mouth && frame.local(pins.mouth);
  if (pins.mouth && (pins.mouth.y <= Math.max(eyes.l.y, eyes.r.y) || mouthPin!.y <= 0))
    return block("E_LANDMARKS_UNSUPPORTED", "mouth", "eyeL", "eyeR");
  if (neckPin && (Math.abs(neckPin.x) > 0.35 || neckPin.y < 0.74 || neckPin.y >= 1.65))
    return block("E_LANDMARKS_UNSUPPORTED", "neck");
  let jaw = 0;
  let owner: Uint8Array;
  if (labels) {
    owner = labels;
    jaw = findJaw(frame, neckPin?.y, i => labels[i] === label.face, i => labels[i] === label.neck);
    if (neckPin && !jaw) return block("E_PART_EVIDENCE", "neck");
    if (jaw) observe("neck", frame.canvas(0, jaw));
    fillMouthHoles(owner, queue);
  } else {
    const priorAmbiguity = diagnostics.ambiguityRatio;
    const models = materials(frame, silhouette, colors, diagnostics, neckPin?.y);
    if (typeof models === "string") return block(models, ...(neckPin ? ["neck" as const] : []));
    jaw = models.jaw;
    observe("neck", frame.canvas(0, jaw));
    const regions = assignRegions(frame, silhouette, colors, models, queue, diagnostics);
    owner = regions.owner;
    const { features } = regions;
    if (projected) diagnostics.ambiguityRatio = unit(diagnostics.ambiguityRatio + priorAmbiguity);
    localFeatures(frame, colors, queue, features, owner, models.skin, !!pins.mouth, eyes.dim);
    if (pins.mouth) selectMouth(frame, pins.mouth, models, colors, owner, features, queue);
    fillMouthHoles(owner, queue);
    // Resampling can leave disconnected pigment at the lash tips. Keep the
    // dominant iris (including its enclosed highlights) inside each opening.
    for (const side of ["L", "R"] as const) {
      const iris = label[`irides-${side}`], lash = label[`eyelash-${side}`];
      for (let i = 0; i < area; i++) features[i] = Number(owner[i] === iris);
      let largest = new Int32Array(0);
      components(features, queue, (_, count) => {
        if (count > largest.length) largest = queue.slice(0, count);
        for (let k = 0; k < count; k++) owner[queue[k]] = lash;
      });
      for (const i of largest) owner[i] = iris;
    }
  }
  const partMasks = summarize(owner, eyes.d, diagnostics);
  if (partMasks.mouth.bounds) {
    const measured = center(partMasks.mouth.bounds), local = frame.local(measured);
    if (mouthPin && (Math.abs(local.x - mouthPin.x) > 0.35 || Math.abs(local.y - mouthPin.y) > 0.15 ||
      (jaw && mouthPin.y >= jaw))) return block("E_LANDMARKS_UNSUPPORTED", "mouth");
    observe("mouth", measured, semantic && distance(eyes.seed!.mouth, measured) <= eyes.d * 0.22);
    if (anchors && (measured.y <= Math.max(eyes.l.y, eyes.r.y) ||
      (pins.neck && (pins.neck.y <= measured.y || neckPin!.y <= local.y)) || (jaw && local.y >= jaw)))
      return block("E_LANDMARKS_UNSUPPORTED", "mouth", "neck");
  } else if (anchors) return block("E_LANDMARKS_UNSUPPORTED", "mouth");
  if (diagnostics.weakestPartScore < 0.4 || diagnostics.ambiguityRatio > 0.35) {
    const weak = anchorKeys.filter(key => {
      if (key === "mouth" || key === "neck") return partMasks[key].confidence < 0.4;
      const side = key === "eyeL" ? "L" : "R";
      return Math.min(partMasks[`eyewhite-${side}`].confidence, partMasks[`irides-${side}`].confidence) < 0.4;
    });
    return block("E_PART_EVIDENCE", ...weak);
  }
  const anchor = (id: Part) => center(partMasks[id].bounds!);
  const mouth = anchor("mouth"), neck = anchor("neck"), face = anchor("face");
  const gap = (mouth.y - frame.midpoint.y * N) * Math.cos(frame.tilt)
    - (mouth.x - frame.midpoint.x * N) * Math.sin(frame.tilt);
  if (gap < 0.35 * eyes.d || gap > 1.25 * eyes.d || neck.y < face.y + 16 ||
    partMasks.mouth.bounds!.width < 4 * fit.scale) return block("E_LANDMARKS_UNSUPPORTED", "mouth", "neck");
  if (labels) {
    if (mouth.x <= eyes.r.x || mouth.x >= eyes.l.x || neck.y <= mouth.y ||
      Math.abs(neck.x - face.x) > eyes.d) return block("E_LANDMARKS_UNSUPPORTED", "mouth", "neck");
    for (const side of ["L", "R"] as const) {
      const eye = side === "L" ? eyes.l : eyes.r;
      const white = partMasks[`eyewhite-${side}`].bounds!;
      const iris = anchor(`irides-${side}`);
      if (iris.x < white.x || iris.x >= white.x + white.width || iris.y < white.y ||
        iris.y >= white.y + white.height || distance(iris, eye) > eyes.d * 0.25 ||
        distance(anchor(`eyelash-${side}`), eye) > eyes.d * 0.45 ||
        anchor(`eyebrow-${side}`).y >= eye.y) return block("E_LANDMARKS_UNSUPPORTED", side === "L" ? "eyeL" : "eyeR");
    }
  }
  const seed = eyes.seed;
  const matched = seed && distance(seed.mouth, mouth) <= eyes.d * 0.22;
  diagnostics.landmarkCorroboration = Math.min(...(["L", "R"] as const).map(side =>
    unit(1 - distance(anchor(`eyewhite-${side}`), side === "L" ? eyes.l : eyes.r) / eyes.d)));
  if (diagnostics.landmarkCorroboration < 0.74) return block("E_LANDMARKS_UNSUPPORTED", "eyeL", "eyeR");
  const normalized = (p: Point) => ({ x: p.x / N, y: p.y / N });
  const score = Math.min(diagnostics.weakestPartScore, labels ? 1 : diagnostics.colorModelSeparability,
    diagnostics.landmarkCorroboration, diagnostics.foregroundConfidence, 1 - diagnostics.ambiguityRatio);
  if (score < 0.75) diagnostics.warnings.push("Low visible mask confidence");
  onAnchorDiagnostics?.(editor);
  return {
    ok: true, grade: score >= 0.75 ? "ready" : "review", reasonCodes: [], diagnostics,
    fit, canvasRgba: rgba, foregroundMask: silhouette.foreground, ownerMap: owner, partMasks,
    landmarkProvenance: matched && seed.analysis === input.detectorAnalysis ? "semantic-detector" : "pixel-features",
    normalizedAnchors: {
      eyeL: normalized(eyes.l), eyeR: normalized(eyes.r), mouth: normalized(mouth),
      neck: normalized(neck), face: normalized(face),
      faceFrame: { midpoint: frame.midpoint, tilt: frame.tilt, d: eyes.d / N, eyeToMouthGap: gap / N }
    }
  };
}
