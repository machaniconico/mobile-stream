import { projectAnchor, sourceAnchor, validateManualAnchors, type SingleImageManualAnchors } from "./singleImageManualAnchors";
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

describe("single illustration mouth interiors", () => {
  it("labels the teeth and tongue as mouth with accurate, repeatable masks", () => {
    const input = portrait({ openSmile: true });
    const first = checkMasks(input);
    const second = segment(input.image);
    if (!second.ok) throw new Error(second.reasonCodes.join());
    const mouth = code("mouth");
    for (const i of [364 * 768 + 387, 376 * 768 + 390]) {
      expect(input.truth[i]).toBe(mouth);
      expect(first.ownerMap[i]).toBe(mouth);
    }
    let intersection = 0, union = 0;
    for (let i = 0; i < input.truth.length; i++) {
      const expected = input.truth[i] === mouth, actual = first.ownerMap[i] === mouth;
      if (expected || actual) union++;
      if (expected && actual) intersection++;
    }
    expect(intersection).toBe(input.truth.reduce((count, owner) => count + Number(owner === mouth), 0));
    expect(intersection / union).toBeGreaterThanOrEqual(0.98);
    expect(first.ownerMap.every((value, i) => value === second.ownerMap[i])).toBe(true);
    expect(first.partMasks).toEqual(second.partMasks);
  });

  it("leaves a tongue connected to the exterior by a gap in the contour", () => {
    const { image } = portrait({ openSmile: true });
    for (let y = 350; y <= 376; y++) {
      for (let x = 258; x <= 260; x++) {
        image.data.set([255, 215, 190, 255], (y * image.width + x) * 4);
      }
    }
    const result = segment(image);
    if (!result.ok) throw new Error(result.reasonCodes.join());
    expect(result.ownerMap[376 * 768 + 390]).toBe(code("face"));
    expect(result.ownerMap[369 * 768 + 420]).toBe(code("mouth"));
  });

  it("fills a tongue whose only passage to the exterior is diagonal", () => {
    const { image } = portrait({ openSmile: true });
    for (let y = 350; y <= 374; y++) {
      const x = 252 + y - 350;
      image.data.set([255, 215, 190, 255], (y * image.width + x) * 4);
    }
    const result = segment(image);
    if (!result.ok) throw new Error(result.reasonCodes.join());
    expect(result.ownerMap[350 * 768 + 380]).toBe(code("face"));
    expect(result.ownerMap[376 * 768 + 390]).toBe(code("mouth"));
  });

  it("leaves mouth interior open at the clipped canvas edge", () => {
    const { image } = portrait({ missingMouth: true });
    const data = new Uint8ClampedArray(768 * 768 * 4);
    const offset = 403;
    for (let y = 0; y < 768; y++) {
      const from = y * image.width * 4;
      data.set(image.data.subarray(from, from + (768 - offset) * 4), (y * 768 + offset) * 4);
    }
    for (let y = 353; y <= 385; y++) {
      for (let x = 524; x < 768; x++) {
        const radiusSquared = ((x + 0.5 - 659) / 135) ** 2 + ((y + 0.5 - 369) / 16) ** 2;
        if (radiusSquared <= 1 && radiusSquared >= 0.78) {
          data.set([101, 33, 61, 255], (y * 768 + x) * 4);
        }
      }
    }
    const result = segment({ width: 768, height: 768, data });
    if (!result.ok) throw new Error(result.reasonCodes.join());
    const bounds = result.partMasks.mouth.bounds!;
    expect(bounds.x + bounds.width).toBe(768);
    expect(result.ownerMap[369 * 768 + 767]).toBe(code("face"));
    expect(result.ownerMap[369 * 768 + 659]).toBe(code("face"));
    expect(result.ownerMap[354 * 768 + 659]).toBe(code("mouth"));
  });

  it("blocks a portrait without a mouth even when the smile option is set", () => {
    const { image, detectorAnalysis } = portrait({ openSmile: true, missingMouth: true });
    expect(segment({ ...image, detectorAnalysis })).toMatchObject({
      ok: false, grade: "blocked", reasonCodes: ["E_PART_EVIDENCE"]
    });
  });
});

describe("part priors", () => {
  function labeled(options = {}) {
    const input = portrait(options);
    const maskPrior = { coordinateSpace: "canvas" as const, width: 768, height: 768,
      foregroundProb: input.truth.map(id => id ? 255 : 0), partLabels: input.truth.slice() };
    return { input, maskPrior };
  }

  it("uses all 20 parts even without bright sclera and fills undecided foreground only", () => {
    const { input, maskPrior } = labeled({ extras: true, angle: 0.16 });
    input.image.data.forEach((_, i, data) => { if (i % 4 !== 3) data[i] = 90; });
    const face = 307 * 768 + 411;
    maskPrior.partLabels[face] = 255;
    maskPrior.foregroundProb[128] = 255;
    maskPrior.partLabels[128] = code("face");
    const result = checkMasks(input, segment(input.image, { maskPrior }));
    expect(ids.every(id => result.partMasks[id].observedPixels > 0)).toBe(true);
    expect(result.ownerMap[face]).toBe(code("face"));
    expect(result.ownerMap[128]).toBe(0);
    expect(maskPrior.partLabels[face]).toBe(255);
    expect(result.diagnostics.ambiguityRatio).toBeGreaterThan(0);
  });

  it.each([{ missingEye: true }, { missingMouth: true }])("blocks missing evidence %j", options => {
    const { input, maskPrior } = labeled(options);
    expect(segment(input.image, { maskPrior }).grade).toBe("blocked");
  });

  it("blocks swapped irises, excessive uncertainty and low margins", () => {
    const { input, maskPrior } = labeled();
    const a = code("irides-L"), b = code("irides-R");
    for (const patch of [
      { partLabels: input.truth.map(id => id === a ? b : id === b ? a : id) },
      { partLabels: input.truth.map(() => 255) },
      { partMargin: new Uint8Array(input.truth.length) },
      { foregroundProb: input.truth.map(id => id ? 128 : 0) }
    ]) expect(segment(input.image, { maskPrior: { ...maskPrior, ...patch } }).grade).toBe("blocked");
  });

  it("keeps the single-subject gate for predicted foreground", () => {
    const { input, maskPrior } = labeled({ opaque: true });
    for (let y = 0; y < 768; y++) maskPrior.foregroundProb.fill(0, y * 768 + 382, y * 768 + 385);
    expect(segment(input.image, { maskPrior }).reasonCodes).toEqual(["E_FOREGROUND_AMBIGUOUS"]);
  });
});


describe("A2-02 manual anchor contract", () => {
  const image = portrait().image;
  const point = { x: 0.5, y: 0.5 };
  it("rejects malformed points and explicit ordering before segmentation", () => {
    for (const manualAnchors of [
      ...[NaN, Infinity, -Infinity, "0", -Number.EPSILON, 1 + Number.EPSILON].map(x => ({ eyeL: { x, y: 0 } })),
      { neck: null }, { mouth: {} }, { eyeR: { x: 1 } }, { face: point }, [], false,
      { eyeL: point, eyeR: point }, { eyeL: point, eyeR: { ...point, x: 1 } },
      { eyeL: point, mouth: point }, { eyeR: point, mouth: { ...point, y: 0 } },
      { mouth: point, neck: point }, { mouth: point, neck: { ...point, y: 0 } }
    ]) {
      expect(segment(image, { manualAnchors: manualAnchors as SingleImageManualAnchors }).reasonCodes)
        .toEqual(["E_MANUAL_ANCHORS_INVALID"]);
    }
    expect(segment({ ...image, width: 0 }, { manualAnchors: { mouth: point, neck: point } }).reasonCodes)
      .toEqual(["E_ILLUSTRATION_DIMENSIONS"]);
    expect(validateManualAnchors({ mouth: { x: 0, y: 1 } }).issues).toEqual([]);
    expect(segment(image, { manualAnchors: { mouth: { x: 0.5, y: 0.1 } } }).reasonCodes)
      .toEqual(["E_LANDMARKS_UNSUPPORTED"]);
  });

  it("pairs a pinned left eye with the right eye despite a larger white decoration", () => {
    const { image } = portrait();
    for (let y = 175; y < 215; y++) {
      image.data.fill(255, (y * image.width + 140) * 4, (y * image.width + 200) * 4);
    }
    const result = segment(image, { manualAnchors: { eyeL: { x: 328 / 512, y: 270 / 768 } } });
    expect(result.grade).toBe("ready");
    if (!result.ok) throw new Error("No eye pair");
    const { eyeL, eyeR } = result.normalizedAnchors;
    expect(eyeL).toEqual({ x: (128 + 328) / 768, y: 270 / 768 });
    expect(eyeR.x * 768).toBeCloseTo(128 + 184, 0);
    expect(Math.abs(eyeR.y * 768 - 270)).toBeLessThan(5);
  });

  it("requires real evidence even for well ordered pins", () => {
    const eyeL = { x: 328 / 512, y: 270 / 768 }, mouth = { x: 259 / 512, y: 369 / 768 };
    for (const manualAnchors of [{ eyeL }, { mouth }, { neck: { x: 0.5, y: 437 / 768 } }])
      expect(segment(image, { manualAnchors }).grade).toBe("ready");
    for (const input of [portrait({ missingEye: true }), portrait({ missingMouth: true })])
      expect(segment(input.image, { manualAnchors: { eyeL, mouth } }).ok).toBe(false);
    for (const manualAnchors of [{ eyeL: { x: 1, y: 0 } }, { mouth: { x: 0.1, y: 0.5 } },
      { neck: { x: 0.5, y: 0.51 } }, { eyeL: { x: 0.65, y: 0.17 } }])
      expect(segment(image, { manualAnchors }).ok).toBe(false);
  });
});

it("A2-04 round trips source points at all fits and omits canvas padding", () => {
  for (const [sourceWidth, sourceHeight] of [[512,768], [768,512], [768,768]]) {
    for (const scale of [1, 0.8, 0.65]) {
      const fittedWidth = sourceWidth * scale, fittedHeight = sourceHeight * scale;
      const fit = { sourceWidth, sourceHeight, scale, fittedWidth, fittedHeight,
        offsetX: (768 - fittedWidth) / 2, offsetY: (768 - fittedHeight) / 2 };
      for (const p of [{ x: 0, y: 1 }, { x: 1, y: 0 }, portrait({ angle: 0.16 }).detectorAnalysis.leftEye]) {
        const result = sourceAnchor(projectAnchor(p, fit), fit)!;
        expect(Math.hypot(result.x - p.x, result.y - p.y)).toBeLessThanOrEqual(1e-9);
      }
      expect(sourceAnchor({ x: fit.offsetX - 1, y: 384 }, fit)).toBeUndefined();
    }
  }
});
