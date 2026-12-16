import { describe, expect, it } from "vitest";
import {
  analyzeAvatarIllustrationAlphaMask,
  createAvatarIllustrationLandmarkAnalysisFromPixelFeatures,
  selectAvatarIllustrationLandmarkAnalysis,
  type AvatarIllustrationLandmarkAnalysis
} from "../domain/scene";
import { refineStillImageAutoRigAnchors, type StillImageRgbaPixels } from "./stillImageAutoRigFallback";

const width = 240;
const height = 320;
type Point = { x: number; y: number };
type Rgba = [number, number, number, number];
const skin: Rgba = [236, 204, 186, 255];
const ink: Rgba = [28, 22, 30, 255];
const hair: Rgba = [62, 40, 34, 255];

interface PortraitOptions {
  opaqueBackground?: boolean;
  shiftX?: number;
  bangs?: boolean;
  collar?: boolean;
  faintSpecks?: boolean;
  mouth?: boolean;
  twinStroke?: boolean;
}

const createPortrait = (options: PortraitOptions = {}) => {
  const data = new Uint8ClampedArray(width * height * 4);
  const shift = options.shiftX ?? 0;
  const fill = (x0: number, y0: number, x1: number, y1: number, color: Rgba) => {
    for (let y = Math.max(0, y0); y <= Math.min(height - 1, y1); y += 1) {
      for (let x = Math.max(0, x0); x <= Math.min(width - 1, x1); x += 1) data.set(color, (y * width + x) * 4);
    }
  };
  const ellipse = (cx: number, cy: number, rx: number, ry: number, color: Rgba) => {
    for (let y = cy - ry; y <= cy + ry; y += 1) {
      for (let x = cx - rx; x <= cx + rx; x += 1) {
        if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) data.set(color, (y * width + x) * 4);
      }
    }
  };
  if (options.opaqueBackground) fill(0, 0, width - 1, height - 1, [214, 224, 240, 255]);
  ellipse(120 + shift, 120, 72, 92, skin);
  fill(70 + shift, 200, 170 + shift, 300, skin);
  if (options.bangs) {
    fill(56 + shift, 70, 184 + shift, 100, hair);
    for (const x of [70, 120, 170]) fill(x + shift - 2, 100, x + shift + 2, 128, hair);
  }
  if (options.collar) fill(56 + shift, 204, 184 + shift, 212, ink);
  ellipse(94 + shift, 120, 8, 3, ink);
  ellipse(146 + shift, 120, 8, 3, ink);
  if (options.mouth !== false) ellipse(120 + shift, 176, 11, 2, ink);
  if (options.faintSpecks) {
    for (const [x, y] of [[106, 112], [134, 128], [132, 170]] as const) {
      fill(x + shift, y, x + shift + 2, y + 1, [178, 142, 128, 255]);
    }
  }
  if (options.twinStroke) ellipse(72 + shift, 120, 8, 3, ink);

  const truth = {
    leftEye: { x: (94.5 + shift) / width, y: 120.5 / height },
    rightEye: { x: (146.5 + shift) / width, y: 120.5 / height },
    mouthCenter: { x: (120.5 + shift) / width, y: 176.5 / height }
  };
  const pixels: StillImageRgbaPixels = { width, height, data };
  const bounds = analyzeAvatarIllustrationAlphaMask({ width, height, data })?.foregroundBounds ?? null;
  return { pixels, truth, bounds };
};

const bias = (point: Point, dx: number, dy: number) => ({ x: point.x + dx, y: point.y + dy, confidence: 0.66 });

const seeded = (truth: Record<"leftEye" | "rightEye" | "mouthCenter", Point>): AvatarIllustrationLandmarkAnalysis => ({
  confidence: 0.71,
  source: "pixel-features",
  faceCenter: { x: 0.5, y: 0.45, confidence: 0.71 },
  leftEye: bias(truth.leftEye, -0.045, 0.02),
  rightEye: bias(truth.rightEye, 0.04, -0.018),
  mouthCenter: bias(truth.mouthCenter, 0.035, 0.022),
  hairLineY: 0.22,
  shoulderLineY: 0.72
});

const anchors = ["leftEye", "rightEye", "mouthCenter"] as const;
const meanErrorPixels = (analysis: AvatarIllustrationLandmarkAnalysis, truth: Record<(typeof anchors)[number], Point>) =>
  anchors.reduce(
    (sum, key) => sum + Math.hypot((analysis[key]!.x - truth[key].x) * width, (analysis[key]!.y - truth[key].y) * height),
    0
  ) / anchors.length;

describe("still-image Auto Rig pixel fallback refinement", () => {
  it.each<[string, PortraitOptions]>([
    ["transparent padding", {}],
    ["opaque background", { opaqueBackground: true }],
    ["bangs", { bangs: true }],
    ["dark collar", { collar: true }],
    ["shifted framing", { shiftX: -34 }],
    ["combined distractors", { bangs: true, collar: true, faintSpecks: true, shiftX: 28 }]
  ])("lands within 2px of the labelled anchors with %s", (_name, options) => {
    const { pixels, truth, bounds } = createPortrait(options);
    const baseline = seeded(truth);
    const refined = refineStillImageAutoRigAnchors(pixels, baseline, bounds)!;

    for (const key of anchors) {
      expect(Math.abs(refined[key]!.x - truth[key].x) * width).toBeLessThanOrEqual(2);
      expect(Math.abs(refined[key]!.y - truth[key].y) * height).toBeLessThanOrEqual(2);
    }
    expect(meanErrorPixels(refined, truth)).toBeLessThanOrEqual(meanErrorPixels(baseline, truth) * 0.7);
    expect(refined).toMatchObject({
      confidence: baseline.confidence,
      source: "pixel-features",
      faceCenter: baseline.faceCenter,
      hairLineY: baseline.hairLineY,
      shoulderLineY: baseline.shoulderLineY
    });
    expect(refined.leftEye!.confidence).toBe(0.66);
  });

  it.each<[string, PortraitOptions]>([
    ["a missing mouth", { mouth: false }],
    ["two equally strong strokes", { twinStroke: true }]
  ])("keeps the baseline with %s", (_name, options) => {
    const { pixels, truth, bounds } = createPortrait(options);
    const baseline = seeded(truth);
    expect(refineStillImageAutoRigAnchors(pixels, baseline, bounds)).toBe(baseline);
  });

  it("keeps the baseline for unreadable or transparent pixels and incomplete or semantic results", () => {
    const { pixels, truth, bounds } = createPortrait();
    const baseline = seeded(truth);
    const semantic: AvatarIllustrationLandmarkAnalysis = { ...baseline, source: "semantic-detector", confidence: 0.9 };
    const oneEye = { ...baseline, rightEye: null };

    expect(refineStillImageAutoRigAnchors({ width, height, data: new Uint8ClampedArray(16) }, baseline)).toBe(baseline);
    expect(refineStillImageAutoRigAnchors({ width: Number.NaN, height, data: pixels.data }, baseline)).toBe(baseline);
    expect(
      refineStillImageAutoRigAnchors({ width, height, data: new Uint8ClampedArray(width * height * 4) }, baseline)
    ).toBe(baseline);
    expect(refineStillImageAutoRigAnchors(pixels, oneEye, bounds)).toBe(oneEye);
    expect(refineStillImageAutoRigAnchors(pixels, null, bounds)).toBeNull();
    const selected = selectAvatarIllustrationLandmarkAnalysis(semantic, baseline);
    expect(refineStillImageAutoRigAnchors(pixels, selected, bounds)).toBe(semantic);
  });

  it("rejects refined anchors whose layout is implausible", () => {
    const { pixels, truth, bounds } = createPortrait();
    const swapped = seeded({ ...truth, leftEye: truth.rightEye, rightEye: truth.leftEye });
    expect(refineStillImageAutoRigAnchors(pixels, swapped, bounds)).toBe(swapped);
  });

  it.each([
    ["leftEye", -84, -0.01],
    ["rightEye", 84, 1.01]
  ] as const)("keeps the baseline when the %s seed lies outside the image", (key, shiftX, outsideX) => {
    const { pixels, truth, bounds } = createPortrait({ shiftX });
    const inside = { ...seeded(truth), [key]: { ...truth[key], confidence: 0.66 } };
    const outside = { ...inside, [key]: { ...inside[key]!, x: outsideX } };

    // The stroke is within reach of the outside seed, so only the range check can reject it.
    expect(Math.abs(truth[key].x - outsideX)).toBeLessThan(0.1);
    expect(refineStillImageAutoRigAnchors(pixels, inside, bounds)).not.toBe(inside);
    expect(refineStillImageAutoRigAnchors(pixels, outside, bounds)).toBe(outside);
  });

  it("refines on top of the real analyzer and selector result", () => {
    const { pixels, truth, bounds } = createPortrait();
    const pixelAnalysis = createAvatarIllustrationLandmarkAnalysisFromPixelFeatures({
      width,
      height,
      data: pixels.data as Uint8ClampedArray,
      foregroundBounds: bounds
    });
    const selected = selectAvatarIllustrationLandmarkAnalysis(null, pixelAnalysis);
    const refined = refineStillImageAutoRigAnchors(pixels, selected, bounds)!;
    expect(refined).not.toBeNull();
    expect(meanErrorPixels(refined, truth)).toBeLessThanOrEqual(2);
  });
});
