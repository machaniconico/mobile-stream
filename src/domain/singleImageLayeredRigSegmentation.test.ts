import { portrait } from "./singleImageLayeredRigFixture";
import { describe, expect, it } from "vitest";
import { LAYERED_RIG_LAYER_IDS as ids } from "./layeredRigPackageContract";
import { segmentSingleImageLayeredRig as segment, type SingleImageLayeredPartId as Part } from "./singleImageLayeredRigSegmentation";

const code = (id: Part) => ids.indexOf(id) + 1;
const optional = ["bottomwear", "legwear", "objects", "handwear"] as const;

function checkMasks(input: ReturnType<typeof portrait>, analysis = segment(input.image)) {
  expect(analysis.reasonCodes).toEqual([]);
  expect(analysis.grade).toBe("ready");
  if (!analysis.ok) throw new Error("No masks");
  const { ownerMap, foregroundMask, normalizedAnchors, partMasks } = analysis;
  const hits = new Uint32Array(21), union = new Uint32Array(21);
  let inconsistent = 0;
  for (let i = 0; i < input.truth.length; i++) {
    const a = input.truth[i], b = ownerMap[i];
    if (b > 20 || foregroundMask[i] !== Number(b !== 0)) inconsistent++;
    if (a || b) union[0]++;
    if (a && b) hits[0]++;
    if (a) union[a]++;
    if (b && a !== b) union[b]++;
    if (a && a === b) hits[a]++;
  }
  expect(inconsistent).toBe(0);
  expect(hits[0] / union[0]).toBeGreaterThanOrEqual(0.95);
  for (const id of ids) {
    const n = code(id);
    if (optional.some(name => id === name) && !union[n]) {
      expect(partMasks[id]).toMatchObject({ absentOptional: true, observedPixels: 0, bounds: null });
    } else {
      expect(hits[n] / union[n], id).toBeGreaterThanOrEqual(/eye|irides|mouth|nose/.test(id) ? 0.7 : 0.85);
      expect(partMasks[id].absentOptional).toBe(false);
    }
  }
  expect(normalizedAnchors.eyeL.x).toBeGreaterThan(normalizedAnchors.eyeR.x);
  return analysis;
}

describe("single illustration visible masks", () => {
  it.each([{}, { opaque: true }, { unusual: true, angle: 0.16 }, { extras: true }])("recovers layered truth %j", options => {
    checkMasks(portrait(options));
  });
  it("accepts reversed eyes and recovers invalid proposals from the image", () => {
    const input = portrait();
    const { leftEye, rightEye } = input.detectorAnalysis;
    for (const eye of [rightEye, undefined, { x: NaN, y: 0 }, { x: 2, y: -1 }]) {
      const result = checkMasks(input, segment({ ...input.image, detectorAnalysis: {
        ...input.detectorAnalysis, leftEye: eye, rightEye: leftEye
      } }));
      expect(result.landmarkProvenance).toBe(eye === rightEye ? "semantic-detector" : "pixel-features");
    }
  });
  it("keeps exact bytes, including edge alpha, and ignores hidden RGB", () => {
    const { image } = portrait();
    const edge = image.data.findIndex((a, i) => i % 4 === 3 && a === 255);
    image.data[edge] = 83;
    const first = segment(image), second = segment(image);
    if (!first.ok || !second.ok) throw new Error("Expected usable image");
    expect(first.fit).toMatchObject({ offsetX: 128, offsetY: 0, scale: 1 });
    expect(first.canvasRgba[(Math.floor(edge / 4 / 512) * 768 + 128 + (edge >> 2) % 512) * 4 + 3]).toBe(83);
    expect([...first.canvasRgba.slice(512, 516)]).toEqual([0, 0, 0, 0]);
    for (const key of ["ownerMap", "foregroundMask", "canvasRgba"] as const) {
      expect(first[key].every((v, i) => v === second[key][i])).toBe(true);
    }
    expect(first.diagnostics).toEqual(second.diagnostics);
  });
  it("fits a reduced portrait without a transparent color fringe", () => {
    const { image } = portrait({ size: 384 });
    const a = segment(image);
    image.data.forEach((_, i) => { if (!image.data[i | 3]) image.data[i] = 0; });
    const b = segment(image);
    if (!a.ok || !b.ok) throw new Error(a.reasonCodes.join());
    expect(a.fit.scale).toBe(2);
    expect(a.canvasRgba.every((v, i) => v === b.canvasRgba[i])).toBe(true);
  });
  it("retains enclosed iris highlights and rejects disconnected specks", () => {
    const { image } = portrait();
    image.data[3] = 255;
    const result = segment(image);
    if (!result.ok) throw new Error(result.reasonCodes.join());
    expect(result.foregroundMask[128]).toBe(0);
    expect(result.ownerMap[264 * 768 + 452]).toBe(code("irides-L"));
    expect(result.ownerMap[264 * 768 + 308]).toBe(code("irides-R"));
  });
  it("fits wide padding and preserves the face frame", () => {
    const { image } = portrait();
    const data = new Uint8Array(1024 * 768 * 4);
    for (let row = 0; row < 768; row++) {
      data.set(image.data.subarray(row * 2048, (row + 1) * 2048), (row * 1024 + 256) * 4);
    }
    const result = segment({ width: 1024, height: 768, data });
    if (!result.ok) throw new Error(result.reasonCodes.join());
    expect(result.fit).toMatchObject({ offsetX: 0, offsetY: 96, scale: 0.75 });
    expect(result.normalizedAnchors.faceFrame.d).toBeCloseTo(144 / 1024, 2);
  });
  it.each(["checkerboard", "merged shirt"])("rejects an opaque %s backdrop", style => {
    const { image, detectorAnalysis } = portrait();
    for (let i = 0; i < image.data.length; i += 4) {
      if (image.data[i + 3]) continue;
      const rgb = style === "merged shirt" ? 0x3765ae : ((i >> 2) ^ (i >> 11)) & 1 ? 0xffffff : 0;
      image.data.set([rgb >> 16, (rgb >> 8) & 255, rgb & 255, 255], i);
    }
    expect(segment({ ...image, detectorAnalysis })).toMatchObject({
      ok: false, grade: "blocked", reasonCodes: ["E_FOREGROUND_AMBIGUOUS"]
    });
  });
  it("blocks missing visible anatomy even with supplied seeds", () => {
    for (const input of [portrait({ missingEye: true }), portrait({ missingMouth: true }), portrait({ size: 24 })]) {
      const result = segment({ ...input.image, detectorAnalysis: input.detectorAnalysis });
      expect(result).toMatchObject({ ok: false, grade: "blocked" });
      expect(["E_LANDMARKS_UNSUPPORTED", "E_PART_EVIDENCE"]).toContain(result.reasonCodes[0]);
    }
  });
  it("refuses empty, single-pixel, uniform and busy inputs", () => {
    const data = new Uint8Array(128 * 128 * 4);
    const check = (reason: string) => expect(segment({ width: 128, height: 128, data }))
      .toMatchObject({ ok: false, grade: "blocked", reasonCodes: [reason] });
    check("E_ILLUSTRATION_EMPTY");
    data[3] = 255;
    check("E_ILLUSTRATION_EMPTY");
    data.fill(255);
    check("E_FOREGROUND_AMBIGUOUS");
    for (let i = 0; i < data.length; i++) if (i % 4 !== 3) data[i] = (i * 73 + (i >> 6)) % 256;
    check("E_FOREGROUND_AMBIGUOUS");
  });
  it.each([[4097, 100], [4096, 2049], [0, 10], [1.5, 10], [NaN, 5], [512, 768]])(
    "validates before sampling %s by %s", (width, height) => {
      expect(segment({ width, height, data: new Uint8Array(1) })).toMatchObject({
        ok: false, grade: "blocked", reasonCodes: [width === 512 ? "E_ILLUSTRATION_INPUT_INVALID" : "E_ILLUSTRATION_DIMENSIONS"]
      });
    });
});
