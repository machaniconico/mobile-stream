import { describe, expect, it } from "vitest";
import { projectMaskPriorToCanvas as project, validateSingleImageMaskPrior as validate } from "./singleImageLayeredRigMaskPrior";

const source = { coordinateSpace: "source" as const, width: 2, height: 1, foregroundProb: Float32Array.of(0, 1) };
const fit = { sourceWidth: 2, sourceHeight: 1, offsetX: 380, offsetY: 382, fittedWidth: 8, fittedHeight: 4, scale: 4 };

describe("single image prior boundary", () => {
  it("accepts only complete, typed, finite planes", () => {
    expect(validate(source, 2, 1)).toBe(source);
    for (const v of [NaN, Infinity, -Infinity, -0.01, 1.01]) {
      for (const key of ["foregroundProb", "partMargin"]) {
        expect(validate({ ...source, [key]: Float32Array.of(1, v) }, 2, 1)).toBeNull();
      }
    }
    for (const patch of [{ width: 0 }, { height: 1.5 }, { coordinateSpace: "other" }, { coordinateSpace: "canvas" },
      { foregroundProb: [0, 1] }, { foregroundProb: new Uint8Array(1) }, { partLabels: new Uint8Array(3) },
      { partMargin: new Uint8Array(0) }, { partLabels: new Float32Array(2) }, { landmarks: { confidence: NaN } },
      { landmarks: { confidence: 1, mouthCenter: { x: 0, y: Infinity } } },
      { landmarks: { confidence: 1, leftEye: { x: 0, y: 0, confidence: NaN } } }]) {
      expect(validate({ ...source, ...patch }, 2, 1)).toBeNull();
    }
    expect(validate(source, 1, 2)).toBeNull();
    expect(validate(null, 2, 1)).toBeNull();
  });

  it("reserves only 255 for undecided pixels", () => {
    for (let id = 0; id <= 255; id++) {
      const prior = { ...source, partLabels: Uint8Array.of(0, id) };
      expect(validate(prior, 2, 1)).toBe(id <= 20 || id === 255 ? prior : null);
    }
  });

  it("maps source centers, normalizes bytes and protects transparent pixels", () => {
    const prior = { ...source, foregroundProb: Uint8Array.of(128, 255), partMargin: Uint8Array.of(51, 0),
      partLabels: Uint8Array.of(20, 255) };
    expect(validate(prior, 2, 1)).toBe(prior);
    const rgba = new Uint8Array(768 ** 2 * 4).fill(255);
    const i = 382 * 768 + 383;
    rgba[4 * (i + 2) + 3] = 0;
    const p = project(prior, fit, rgba);
    expect(p.foregroundProb[i]).toBeCloseTo(128 / 255);
    expect(p.partMargin![i]).toBeCloseTo(0.2);
    expect([...p.partLabels!.slice(i, i + 3)]).toEqual([20, 255, 0]);
    expect(p.foregroundProb[i + 2]).toBe(0);
  });

  it("reprojects the initial canvas on downfit", () => {
    const prior = { coordinateSpace: "canvas" as const, width: 768, height: 768,
      foregroundProb: new Float32Array(768 ** 2), partMargin: new Float32Array(768 ** 2) };
    prior.foregroundProb[384 * 768 + 387] = 0.75;
    expect(validate(prior, 2, 1)).toBe(prior);
    const p = project(prior, { ...fit, scale: 3.2, offsetX: 380.8, offsetY: 382.4, fittedWidth: 6.4, fittedHeight: 3.2 },
      new Uint8Array(768 ** 2 * 4).fill(255));
    expect(p.foregroundProb[384 * 768 + 385]).toBe(0);
    expect(p.foregroundProb[384 * 768 + 386]).toBe(0.75);
  });
});
