import * as segmentation from "./singleImageLayeredRigSegmentation";
import type { AnchorEditorDiagnostics, SingleImageManualAnchors } from "./singleImageManualAnchors";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import { validateLayeredRigPackage, LAYERED_RIG_LAYER_IDS as ids } from "./layeredRigPackageContract";
import * as writer from "./layeredRigPackageWriter";
import { portrait } from "./singleImageLayeredRigFixture";
import { generateLayeredRigFromSingleImage as generate } from "./singleImageLayeredRigGenerator";

const { PNG } = createRequire(import.meta.url)("pngjs");
type Texture = { rect: writer.LayeredRigRect; data: Buffer };
function pixel({ rect, data }: Texture, x: number, y: number) {
  const i = ((y - rect.y) * rect.width + x - rect.x) * 4;
  return [...data.subarray(i, i + 4)];
}

describe("single image layered rig generation", () => {
  it.each([{}, { opaque: true }, { unusual: true, angle: 0.16 }, { extras: true }])(
    "preserves visible art and reconstructs hidden materials %j", async options => {
      const { image } = portrait(options);
      const result = await generate(image);
      if (!result.ok) throw new Error(result.reasonCodes.join());
      expect(result.grade).toBe("ready");
      expect(result.partCount).toBe(20);
      expect(result.packageId).toMatch(/^[a-f0-9]{64}$/);
      expect(result.fidelity.medianRgbError).toBeLessThanOrEqual(3);
      expect(result.fidelity.p95RgbError).toBeLessThanOrEqual(16);
      expect(result.reconstruction.exposedHoleCount).toBe(0);
      for (const id of ["face", "eyewhite-L", "eyewhite-R", "neck", "topwear", "back-hair"] as const) {
        expect(result.reconstruction.reconstructedPixels[id]).toBeGreaterThan(0);
      }
      const { files, segmentation } = result;
      expect(files.map(f => f.name)).toEqual(writer.LAYERED_RIG_PACKAGE_FILE_NAMES);
      const entries = files.map(({ name, bytes }) => ({
        name, kind: "file" as const, byteLength: bytes.length, head: bytes.subarray(0, 33)
      }));
      expect(validateLayeredRigPackage({ entries, rigJson: files[0].bytes })).toEqual({ ok: true });
      const { layers, anchors } = JSON.parse(Buffer.from(files[0].bytes).toString());
      expect(anchors.eyes.L.lashLine[0]).toBeGreaterThan(anchors.eyes.R.lashLine[0]);
      expect(anchors.neck[1] - anchors.face[1]).toBeGreaterThanOrEqual(16);
      const textures = new Map<string, Texture>();
      const composite = { width: 768, height: 768, data: new Uint8ClampedArray(768 * 768 * 4) };
      for (const [index, id] of ids.entries()) {
        const { rect, triangles } = layers[index];
        const png = PNG.sync.read(Buffer.from(files[index + 1].bytes));
        expect([png.width, png.height]).toEqual([rect.width, rect.height]);
        if (segmentation.partMasks[id].absentOptional) {
          expect([png.width, png.height, ...png.data]).toEqual([1, 1, 0, 0, 0, 0]);
          expect(triangles).toHaveLength(6);
        } else {
          expect(png.data.some((v: number, k: number) => k % 4 === 3 && v)).toBe(true);
        }
        textures.set(id, { rect, data: png.data });
        writer.compositeLayeredRigPreview(composite, rect, png);
      }
      expect(Buffer.from(composite.data).equals(Buffer.from(segmentation.canvasRgba))).toBe(true);
      if (!("angle" in options)) {
        for (const [x, y] of [[312, 270], [456, 270], [384, 321], [387, 369], [456, 217]]) {
          expect(pixel(textures.get("face")!, x, y)).toEqual([255, 215, 190, 255]);
        }
        for (const [side, x] of [["L", 456], ["R", 312]] as const) {
          expect(pixel(textures.get("eyewhite-" + side)!, x, 270)).toEqual([255, 254, 253, 255]);
          expect(pixel(textures.get("irides-" + side)!, x - 4, 264)).toEqual([255, 255, 255, 255]);
        }
      }
    });

  it("preserves tinted eye edges without using them as sclera donors", async () => {
    const { image } = portrait();
    const edge = [195, 236, 249, 255];
    for (const x of [184, 328]) image.data.set(edge, (270 * image.width + x + 16) * 4);
    const result = await generate(image);
    if (!result.ok) throw new Error(result.reasonCodes.join());
    const { layers } = JSON.parse(Buffer.from(result.files[0].bytes).toString());
    for (const [id, x] of [["eyewhite-L", 456], ["eyewhite-R", 312]] as const) {
      const index = ids.indexOf(id);
      const { data } = PNG.sync.read(Buffer.from(result.files[index + 1].bytes));
      const texture = { rect: layers[index].rect, data };
      expect(pixel(texture, x + 16, 270)).toEqual(edge);
      expect(pixel(texture, x + 15, 270)).toEqual([255, 254, 253, 255]);
    }
  });

  it("produces identical files and canonical stored ZIPs", async () => {
    const { image } = portrait();
    const a = await generate(image), b = await generate(image);
    if (!a.ok || !b.ok) throw new Error("Fixture blocked");
    expect(a.packageId).toBe(await writer.computeLayeredRigPackageHash(b.files));
    for (const [i, file] of a.files.entries()) expect(Buffer.from(file.bytes).equals(b.files[i].bytes)).toBe(true);
    const zip = Buffer.from(await a.createZip());
    expect(zip.equals(await b.createZip())).toBe(true);
    expect(zip.readUInt32LE(0)).toBe(0x04034b50);
    expect(zip.readUInt16LE(8)).toBe(0);
    expect(zip.toString("ascii", 30, 30 + zip.readUInt16LE(26))).toBe(`rig-${a.packageId}/rig.json`);
    expect(zip.readUInt32LE(zip.length - 22)).toBe(0x06054b50);
    expect(zip.readUInt16LE(zip.length - 12)).toBe(21);
  });

  it("resamples from the original art after exhausting broad mesh steps", async () => {
    const original = writer.buildLayeredRigPackage;
    let calls = 0;
    const build = vi.spyOn(writer, "buildLayeredRigPackage").mockImplementation(input => {
      if (++calls <= 3) throw Object.assign(new Error("Size"), { code: "E_RECT_SIZE" });
      return original(input);
    });
    try {
      const result = await generate(portrait().image);
      if (!result.ok) throw new Error(result.reasonCodes.join());
      expect(result.reconstruction.downfitAttempts).toBe(1);
      expect(result.segmentation.fit.scale).toBe(0.8);
      expect(result.reconstruction.exposedHoleCount).toBe(0);
    } finally {
      build.mockRestore();
    }
  });

  it("preserves the PNG budget failure when downfitting cannot reconstruct the portrait", async () => {
    const original = writer.buildLayeredRigPackage;
    let calls = 0;
    const build = vi.spyOn(writer, "buildLayeredRigPackage").mockImplementation(input => {
      if (++calls <= 3) throw Object.assign(new Error("Size"), { code: "E_PNG_TOO_LARGE" });
      return original(input);
    });
    try {
      const result = await generate(portrait({ unusual: true, angle: 0.16 }).image);
      expect(build).toHaveBeenCalledTimes(3);
      expect(result).toMatchObject({ ok: false, reasonCodes: ["E_RIG_BUDGET"], underlyingCode: "E_PNG_TOO_LARGE" });
    } finally {
      build.mockRestore();
    }
  });

  it("refuses a damaged source-over preview", async () => {
    const original = writer.buildLayeredRigPackage;
    const build = vi.spyOn(writer, "buildLayeredRigPackage").mockImplementationOnce(input => {
      const result = original(input);
      result.preview.data.fill(0);
      return result;
    });
    try {
      const result = await generate(portrait().image);
      expect(result).toMatchObject({ ok: false, reasonCodes: ["E_SOURCE_FIDELITY"] });
      expect(result).not.toHaveProperty("createZip");
    } finally {
      build.mockRestore();
    }
  });

  it("limits geometry retries and preserves the final contract error", async () => {
    const steps: number[] = [];
    const build = vi.spyOn(writer, "buildLayeredRigPackage").mockImplementation(({ parts }) => {
      steps.push(parts[0].meshStep);
      throw Object.assign(new Error("Budget"), { code: "E_RECT_SIZE" });
    });
    try {
      const result = await generate(portrait().image);
      expect(steps).toEqual([12, 18, 24, 12, 18, 24, 12, 18, 24]);
      expect(result).toMatchObject({ ok: false, reasonCodes: ["E_RIG_BUDGET"], underlyingCode: "E_RECT_SIZE",
        diagnostics: { reconstruction: { downfitAttempts: 2 } } });
    } finally {
      build.mockRestore();
    }
  });

  it("never exports blank, busy, incomplete or invalid art", async () => {
    const blank = { width: 128, height: 128, data: new Uint8Array(128 ** 2 * 4) };
    const busy = { ...blank, data: blank.data.map((_, i) => i % 4 === 3 ? 255 : (i * 73 + (i >> 6)) % 256) };
    for (const input of [blank, busy, portrait({ missingEye: true }).image, { ...blank, width: 4097 }]) {
      const result = await generate(input);
      expect(result.ok).toBe(false);
      expect(result).not.toHaveProperty("files");
      expect(result).not.toHaveProperty("createZip");
      if (!result.ok) expect(result.reasonCodes).toEqual(result.segmentation.reasonCodes);
    }
  });

  it("exports a ready v1 package with the visible teeth and tongue in its mouth texture", async () => {
    const result = await generate(portrait({ openSmile: true }).image);
    if (!result.ok) throw new Error(result.reasonCodes.join());
    expect(result.grade).toBe("ready");
    const { files } = result;
    const entries = files.map(({ name, bytes }) => ({
      name, kind: "file" as const, byteLength: bytes.length, head: bytes.subarray(0, 33)
    }));
    expect(validateLayeredRigPackage({ entries, rigJson: files[0].bytes })).toEqual({ ok: true });
    const { schemaVersion, layers } = JSON.parse(Buffer.from(files[0].bytes).toString());
    expect(schemaVersion).toBe(1);
    const index = ids.indexOf("mouth");
    const { data } = PNG.sync.read(Buffer.from(files[index + 1].bytes));
    const texture = { rect: layers[index].rect, data };
    expect(pixel(texture, 387, 364)).toEqual([255, 249, 243, 255]);
    expect(pixel(texture, 390, 376)).toEqual([252, 208, 181, 255]);
  });
});

describe("single-image segmentation backend", () => {
  function gradient() {
    const { image, detectorAnalysis } = portrait();
    const foregroundProb = new Uint8Array(image.width * image.height);
    for (let i = 0; i < foregroundProb.length; i++) {
      foregroundProb[i] = image.data[4 * i + 3];
      if (!foregroundProb[i]) image.data.set([i % image.width / 2, Math.floor(i / image.width) / 3, 140, 255], 4 * i);
    }
    const prior = { coordinateSpace: "source" as const, width: image.width, height: image.height,
      foregroundProb, landmarks: detectorAnalysis };
    return { image, prior };
  }

  it("rescues an opaque gradient with a foreground-only prediction through the v1 contract", async () => {
    const { image, prior } = gradient();
    expect(await generate(image)).toMatchObject({ ok: false, reasonCodes: ["E_FOREGROUND_AMBIGUOUS"] });
    const predict = vi.fn(async () => prior);
    const result = await generate(image, { segmentationBackend: { id: "matte", predict } });
    expect(predict).toHaveBeenCalledTimes(1);
    if (!result.ok) throw new Error(result.reasonCodes.join());
    expect(result.grade).toBe("ready");
    expect(result.segmentation.landmarkProvenance).toBe("semantic-detector");
    const entries = result.files.map(({ name, bytes }) => ({
      name, kind: "file" as const, byteLength: bytes.length, head: bytes.subarray(0, 33)
    }));
    expect(validateLayeredRigPackage({ entries, rigJson: result.files[0].bytes })).toEqual({ ok: true });
  });

  it("reuses one prediction across both downfits without a rule-based rescue", async () => {
    const { image, prior } = gradient();
    const predict = vi.fn(async () => prior);
    const original = writer.buildLayeredRigPackage;
    let calls = 0;
    const build = vi.spyOn(writer, "buildLayeredRigPackage").mockImplementation(input => {
      if (++calls <= 6) throw Object.assign(new Error("Size"), { code: "E_RECT_SIZE" });
      return original(input);
    });
    try {
      const result = await generate(image, { segmentationBackend: { id: "matte", predict } });
      expect(predict).toHaveBeenCalledTimes(1);
      if (!result.ok) throw new Error(result.reasonCodes.join());
      expect(result.reconstruction.downfitAttempts).toBe(2);
    } finally {
      build.mockRestore();
    }
  });

  it.each(["null", "throw", "invalid", "empty", "fidelity"])("runs one clean fallback after %s", async failure => {
    const { image, truth } = portrait();
    const expected = await generate(image);
    if (!expected.ok) throw new Error("Fixture blocked");
    const predict = vi.fn(async ({ data }: Parameters<typeof generate>[0]) => {
      data.fill(0);
      if (failure === "throw") throw new Error("Prediction failed");
      if (failure === "null") return null;
      return { coordinateSpace: "canvas" as const, width: 768, height: 768,
        foregroundProb: failure === "invalid" ? new Uint8Array(1) : truth.map(id => id && failure !== "empty" ? 255 : 0) };
    });
    const original = writer.buildLayeredRigPackage;
    const build = vi.spyOn(writer, "buildLayeredRigPackage");
    if (failure === "fidelity") build.mockImplementationOnce(input => {
      const result = original(input);
      result.preview.data.fill(0);
      return result;
    });
    try {
      const result = await generate(image, { segmentationBackend: { id: "fallback", predict } });
      expect(predict).toHaveBeenCalledTimes(1);
      expect(build).toHaveBeenCalledTimes(failure === "fidelity" ? 2 : 1);
      expect(result.ok && result.packageId).toBe(expected.packageId);
    } finally {
      build.mockRestore();
    }
  });

  it("skips prediction for invalid dimensions, data and pre-cancelled jobs", async () => {
    const predict = vi.fn(async () => null);
    const segmentationBackend = { id: "invalid", predict };
    const { image } = portrait();
    for (const input of [{ ...image, width: 4097 }, { ...image, data: new Uint8Array(1) }]) {
      expect((await generate(input, { segmentationBackend })).grade).toBe("blocked");
    }
    const controller = new AbortController();
    controller.abort();
    await expect(generate(image, { segmentationBackend, signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(predict).not.toHaveBeenCalled();
  });

  it("never falls back after cancellation during prediction", async () => {
    const { image } = portrait();
    const controller = new AbortController();
    const predict = vi.fn(async () => { controller.abort(); return null; });
    const build = vi.spyOn(writer, "buildLayeredRigPackage");
    try {
      await expect(generate(image, { signal: controller.signal, segmentationBackend: { id: "abort", predict } }))
        .rejects.toMatchObject({ name: "AbortError" });
      expect(predict).toHaveBeenCalledWith(expect.anything(), { signal: controller.signal });
      expect(build).not.toHaveBeenCalled();
    } finally {
      build.mockRestore();
    }
  });
});

it("packages the labeled canvas with all optional slots observed", async () => {
  const { image, truth } = portrait({ extras: true });
  const predict = vi.fn(async () => ({ coordinateSpace: "canvas" as const, width: 768, height: 768,
    foregroundProb: truth.map(id => id ? 255 : 0), partLabels: truth }));
  const result = await generate(image, { segmentationBackend: { id: "parts", predict } });
  if (!result.ok) throw new Error(result.reasonCodes.join());
  expect(result.partCount).toBe(20);
  expect(result.segmentation.ownerMap.every((id, i) => id === truth[i])).toBe(true);
  expect(ids.every(id => result.segmentation.partMasks[id].observedPixels > 0)).toBe(true);
});

// Baseline 9df91c6. Hash the complete result (including raw typed arrays) and canonical ZIP separately.
describe("default generation bytes", () => {
  const hash = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
  it.each([
    [{}, "ac69fb964c084199ac8a0ccbced708aec5c490cddc99d7e46200241b639788e3",
      "1b8d5a391cc29a4ddb0c849bc0941b7b2406b8ce93bbfd7ecfcb5fa14cb06cee"],
    [{"opaque":true}, "f13830d0d7683abe9ff1a5e5c8a772916fa5122e0f93fd42eb90429bd6809ff7",
      "1b8d5a391cc29a4ddb0c849bc0941b7b2406b8ce93bbfd7ecfcb5fa14cb06cee"],
    [{"unusual":true,"angle":0.16}, "ce679e914d06886f3890aa1e4e797aa0d0c93d133c8ae6bc702b233dde6676f0",
      "51ab22091b1c5c1e0a18ed9d9d91cb835436f103a34057e2f94c7071b98f0300"],
    [{"extras":true}, "6d92d0d62e9e84c4f7e2fb48c8a7e36760f73c19ce0dc44ab723f223c6e896cb",
      "f8988c12d5734eec17a3a6f643ae22a93dbfc71c1d0afbb357ed7ac661ff9b32"],
    [{"openSmile":true}, "41a52fa0ddf80bdf1b42468fabd74a3ee20d8df39620600ebe35c924e2cb6f42",
      "4af6d4cb0b2daefb8ca7b3cab27131f2563947ae87b200d41a9821227ee3d15e"],
    [{"size":384}, "6f63f3f259ff82e6065802f35b006c13428eb3f7e8e401a91f53e9fefa9f0e96",
      "2db2a1cf5ce33604788eb7473e24412fcd8bc1e3d00a08505d8de6d935e8476b"],
    [{"size":24}, "1ca002da238cf556ce0ffe80c528395342089e41c62fcd7d33ccd5da5b5cace5",
      null],
    [{"missingEye":true}, "1ca002da238cf556ce0ffe80c528395342089e41c62fcd7d33ccd5da5b5cace5",
      null],
    [{"missingMouth":true}, "74a353f08979e0acd13f4f72a12db1251e956929683dfef3b8401ec59438c016",
      null],
    [{"openSmile":true,"missingMouth":true}, "74a353f08979e0acd13f4f72a12db1251e956929683dfef3b8401ec59438c016",
      null],
  ] as const)("matches the original fixture %j", async (options, resultHash, zipHash) => {
    const result = await generate(portrait(options).image);
    const serialized = JSON.stringify(result, (_, v) => ArrayBuffer.isView(v)
      ? hash(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)) : v);
    expect(hash(serialized)).toBe(resultHash);
    expect(result.ok ? hash(await result.createZip()) : null).toBe(zipHash);
  });
});


const pins = {
  eyeL: { x: 328 / 512, y: 270 / 768 }, eyeR: { x: 184 / 512, y: 270 / 768 },
  mouth: { x: 259 / 512, y: 369 / 768 }, neck: { x: 0.5, y: 437 / 768 }
};

it.each([undefined, null, {}])("A2-01 empty guidance preserves original result and ZIP %j", async manualAnchors => {
  const result = await generate(portrait().image, { manualAnchors });
  if (!result.ok) throw new Error(result.reasonCodes.join());
  const hash = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
  expect(hash(JSON.stringify(result, (_, v) => ArrayBuffer.isView(v)
    ? hash(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)) : v)))
    .toBe("ac69fb964c084199ac8a0ccbced708aec5c490cddc99d7e46200241b639788e3");
  expect(hash(await result.createZip())).toBe("1b8d5a391cc29a4ddb0c849bc0941b7b2406b8ce93bbfd7ecfcb5fa14cb06cee");
});

it.each(["eyes", "mouth", "neck"])("A2-03 rescues observed %s through v1 validation", async feature => {
  const { image, truth } = portrait({ missingMouth: feature === "mouth" });
  const manualAnchors: SingleImageManualAnchors = feature === "eyes" ? { eyeL: pins.eyeL, eyeR: pins.eyeR }
    : feature === "mouth" ? { mouth: { x: 310 / 512, y: 369 / 768 } } : { neck: pins.neck };
  for (let i = 0; i < image.width * image.height; i++) {
    const x = i % 512, y = Math.floor(i / 512);
    const id = ids[truth[y * 768 + 128 + x] - 1];
    if (feature === "eyes" && id?.startsWith("eyewhite")) image.data.set([200, 202, 205], i * 4);
    if (feature === "mouth" && ((x - 310) / 32) ** 2 + ((y - 369) / 8) ** 2 < 1)
      image.data.set([166, 39, 86], i * 4);
    if (feature === "neck" && y >= 499 && y < 508 && Math.abs(x - 256) < 60)
      image.data.set([255, 215, 190], i * 4);
  }
  expect((await generate(image)).ok).toBe(false);
  const result = await generate(image, { manualAnchors });
  if (!result.ok) throw new Error(result.reasonCodes.join());
  expect(result.grade).toBe("ready");
  const entries = result.files.map(({ name, bytes }) => ({
    name, kind: "file" as const, byteLength: bytes.length, head: bytes.subarray(0, 33)
  }));
  expect(validateLayeredRigPackage({ entries, rigJson: result.files[0].bytes })).toEqual({ ok: true });
  const [x, y, part] = feature === "eyes" ? [480, 270, "eyewhite-L"] as const :
    feature === "mouth" ? [438, 369, "mouth"] as const : [384, 450, "neck"] as const;
  expect(result.segmentation.ownerMap[y * 768 + x]).toBe(ids.indexOf(part) + 1);
});

it("A2-03 checks labels without rewriting mismatches and retries independently", async () => {
  const { image, truth } = portrait();
  const prior = { coordinateSpace: "canvas" as const, width: 768, height: 768,
    foregroundProb: Uint8Array.from(truth, v => v ? 255 : 0), partLabels: truth };
  const snapshots: AnchorEditorDiagnostics[] = [];
  const options = { manualAnchors: pins, segmentationBackend: { id: "labels", predict: async () => prior },
    onAnchorDiagnostics: (data: AnchorEditorDiagnostics) => snapshots.push(data) };
  expect((await generate(image, options)).ok).toBe(true);
  expect(snapshots).toHaveLength(1);
  for (let i = 0; i < truth.length; i++) if (truth[i] === ids.indexOf("mouth") + 1) truth[i] = ids.indexOf("face") + 1;
  expect((await generate(image, options)).ok).toBe(true);
  expect(snapshots).toHaveLength(3);
  expect(snapshots[1].issues?.[0].keys).toContain("mouth");
  expect(snapshots[2].detectedAnchors.mouth?.provenance).toBe("manual");
});

it("A2-04 reprojects immutable eye pins through both budget retries", async () => {
  const snapshots: AnchorEditorDiagnostics[] = [];
  const original = writer.buildLayeredRigPackage;
  let calls = 0;
  const spy = vi.spyOn(writer, "buildLayeredRigPackage").mockImplementation(input => {
    if (++calls <= 6) throw Object.assign(new Error("Size"), { code: "E_RECT_SIZE" });
    return original(input);
  });
  try {
    const manualAnchors = { eyeL: { ...pins.eyeL } };
    const result = await generate(portrait().image, { manualAnchors, onAnchorDiagnostics: data => {
      snapshots.push(data);
      manualAnchors.eyeL.x = 1;
    } });
    expect(snapshots).toHaveLength(3);
    for (const snapshot of snapshots) expect(snapshot.detectedAnchors.eyeL?.point.x).toBeCloseTo(pins.eyeL.x, 9);
    if (!result.segmentation.ok) throw new Error(result.segmentation.reasonCodes.join());
    const { fit, normalizedAnchors } = result.segmentation;
    expect(fit.scale).toBe(0.65);
    expect(snapshots[2].detectedAnchors.mouth?.point.x)
      .toBeCloseTo((normalizedAnchors.mouth.x * 768 - fit.offsetX) / fit.fittedWidth, 9);
  } finally { spy.mockRestore(); }
});

it("A2-03 never builds a package from closed eyes, absent parts, background or multiple people", async () => {
  const { createDefaultSingleImageEvaluationSuite } = await import("./singleImageLayeredRigEvaluation");
  const two = createDefaultSingleImageEvaluationSuite().find(sample => sample.id === "two-figures")!;
  const closed = portrait();
  for (let i = 0; i < closed.image.width * closed.image.height; i++) {
    const part = ids[closed.truth[Math.floor(i / 512) * 768 + 128 + i % 512] - 1];
    if (part?.startsWith("eyewhite") || part?.startsWith("irides")) closed.image.data.set([255,215,190], 4 * i);
  }
  for (const image of [closed.image, portrait({ missingEye: true }).image, portrait({ missingMouth: true }).image, two.image]) {
    const result = await generate(image, { manualAnchors: pins });
    expect(result.ok).toBe(false);
    expect(result).not.toHaveProperty("files");
  }
  for (const eyeL of [{ x: 0.9, y: 0.02 }, { x: 0.62, y: 0.15 }])
    expect((await generate(portrait().image, { manualAnchors: { ...pins, eyeL } })).ok).toBe(false);
});

describe("A3 hidden RGB reconstruction", () => {
  const N = 768, index = (x: number, y: number) => y * N + x;
  const code = (id: segmentation.SingleImageLayeredPartId) => ids.indexOf(id) + 1;
  const { image } = portrait();
  const template = segmentation.segmentSingleImageLayeredRig(image);

  // Isolate a material at the segmentation/writer boundary. The real FIFO,
  // median filter, crop and diagnostics still run for each synthetic input.
  function patch(id: "face" | "back-hair" = "face") {
    if (!template.ok) throw new Error("Missing reference anchors");
    const ownerMap = new Uint8Array(N * N), canvasRgba = new Uint8ClampedArray(N * N * 4);
    const frame = { ...template.normalizedAnchors.faceFrame, tilt: NaN };
    const partMasks = structuredClone(template.partMasks);
    for (const part of ids) partMasks[part].absentOptional = part !== id;
    partMasks[id].bounds = { x: 0, y: 0, width: N, height: N };
    ownerMap[index(384, 445)] = code("neck");
    const masks = { ...template, ownerMap, canvasRgba, partMasks,
      normalizedAnchors: { ...template.normalizedAnchors, faceFrame: frame } };
    const hidden = id === "face" ? "front-hair" : "face";
    function set(x: number, y: number, v: number, part: segmentation.SingleImageLayeredPartId = id, alpha = 255) {
      const p = index(x, y);
      ownerMap[p] = code(part);
      canvasRgba.set([v, v, v, alpha], 4 * p);
    }
    async function paint() {
      partMasks[id].observedPixels = ownerMap.reduce((n, v) => n + Number(v === code(id)), 0);
      const segment = vi.spyOn(segmentation, "segmentSingleImageLayeredRig").mockReturnValue(masks);
      const build = vi.spyOn(writer, "buildLayeredRigPackage").mockImplementation(() => {
        throw Object.assign(new Error("Captured textures"), { code: "E_PACKAGE_DIGEST" });
      });
      try {
        const result = await generate(image);
        const data = build.mock.calls[0]?.[0].parts.find(p => p.id === id)?.image.data;
        return { result, data, at: (x: number, y: number) => [...data!.subarray(4 * index(x, y), 4 * index(x, y) + 4)] };
      } finally {
        segment.mockRestore();
        build.mockRestore();
      }
    }
    return { frame, ownerMap, canvasRgba, set, paint, hidden } as const;
  }

  // Frozen pre-A3 face reference for opaque, median-eligible patches within
  // the fringe margin. Preserve wave order and in-place smoothing/rounding.
  function legacy({ ownerMap, canvasRgba }: ReturnType<typeof patch>) {
    const distance = new Int16Array(N * N).fill(-1), queue: number[] = [];
    const rgb = new Uint8ClampedArray(canvasRgba.length);
    ownerMap.forEach((v, i) => {
      if (v !== code("face")) return;
      queue.push(i);
      distance[i] = 0;
      rgb.set(canvasRgba.subarray(4 * i, 4 * i + 4), 4 * i);
    });
    const seeds = queue.length, steps = [-N, -1, 1, N];
    function blend(i: number, smooth: boolean) {
      const neighbors = steps.map(s => i + s).filter(j => distance[j] >= 0 && (smooth || distance[j] === distance[i] - 1));
      for (let c = 0; c < 3; c++) rgb[4 * i + c] = neighbors.reduce((n, j) => n + rgb[4 * j + c], 0) / neighbors.length;
      rgb[4 * i + 3] = 255;
    }
    for (const i of queue) for (const step of steps) {
      const j = i + step;
      if (distance[j] >= 0 || ownerMap[j] !== code("front-hair") || distance[i] >= 10) continue;
      distance[j] = distance[i] + 1;
      queue.push(j);
      blend(j, false);
    }
    for (const i of queue.slice(seeds)) blend(i, true);
    return rgb;
  }

  function errors(data: Uint8Array | Uint8ClampedArray, truth: Map<number, number>) {
    const values: number[] = [];
    for (const [i, v] of truth) {
      expect(data[4 * i + 3]).toBe(255);
      for (const c of [0, 1, 2]) values.push(Math.abs(data[4 * i + c] - v));
    }
    return { mae: values.reduce((a, b) => a + b) / values.length, max: Math.max(...values) };
  }

  it("recovers four waves of 4/px skin gradient without reflection", async () => {
    const p = patch(), truth = new Map<number, number>();
    for (let x = 100; x < 160; x++) for (let d = -6; d <= 4; d++) {
      const v = 140 + d * 4;
      p.set(x, 100 + d, v);
      if (d <= 0) continue;
      if (x >= 110 && x < 150) truth.set(index(x, 100 + d), v);
      p.set(x, 100 + d, 35, p.hidden);
    }
    const old = errors(legacy(p), truth), current = errors((await p.paint()).data!, truth);
    expect(old).toEqual({ mae: 10, max: 16 });
    expect(current.mae).toBeLessThanOrEqual(Math.min(1, old.mae * 0.5));
    expect(current.max).toBeLessThanOrEqual(Math.min(2, old.max * 0.5));
  });

  it.each([0, 0.25])("recovers a symmetric cheek at tilt %f", async tilt => {
    const p = patch(), truth = new Map<number, number>();
    p.frame.midpoint = { x: 384 / N, y: 270 / N };
    const u = -83.5 * Math.cos(tilt) + 54.5 * Math.sin(tilt);
    for (let y = 250; y < 385; y++) for (let x = 270; x < 500; x++) {
      const r = Math.min(Math.hypot(x - 300, y - 324),
        Math.hypot(x - 300 + 2 * Math.cos(tilt) * u, y - 324 + 2 * Math.sin(tilt) * u));
      const v = 160 + Math.round(10 * Math.max(0, 1 - (r / 4) ** 2));
      p.set(x, y, v);
      if (Math.max(Math.abs(x - 300), Math.abs(y - 324)) <= 3) {
        if (r <= 1.5) truth.set(index(x, y), v);
        p.set(x, y, 30, p.hidden);
      }
    }
    const old = errors(legacy(p), truth), alone = errors((await p.paint()).data!, truth);
    p.frame.tilt = tilt;
    const current = errors((await p.paint()).data!, truth);
    expect(current.mae).toBeLessThanOrEqual(old.mae * 0.65);
    expect(current.max).toBeLessThanOrEqual(old.max * 0.75);
    expect(current.mae).toBeLessThan(alone.mae);
  });

  it.each(["shade", "inconsistent", "other", "translucent", "filled", "outside", "sparse", "edge"])(
    "rejects %s reflections", async kind => {
      const p = patch();
      p.frame.midpoint = { x: (kind === "outside" ? 21 : 200.5) / N, y: 100 / N };
      for (let y = 88; y <= 112; y++) for (let x = 88; x <= 112; x++) {
        p.set(x, y, 130);
        if (kind !== "sparse" || Math.hypot(x - 100, y - 100) < 3)
          p.set(400 - x, y, kind === "inconsistent" ? 146 : 130);
      }
      p.set(100, 100, 30, p.hidden);
      p.set(300, 100, kind === "shade" ? 148 : 140, kind === "other" ? "ears" :
        kind === "filled" ? p.hidden : "face", kind === "translucent" ? 254 : 255);
      if (kind === "edge") p.set(301, 100, 100);
      const gradient = (await p.paint()).at(100, 100);
      p.frame.tilt = 0;
      expect((await p.paint()).at(100, 100)).toEqual(gradient);
      expect(gradient).toEqual([130, 130, 130, 255]);
    });

  it("rejects reflections supported only by pixels on the symmetry axis", async () => {
    const p = patch("face");
    p.frame.midpoint = { x: 200.5 / N, y: 100 / N };
    p.frame.tilt = 0;
    for (let y = 80; y <= 120; y++) {
      for (let x = 88; x < 200; x++) p.set(x, y, 146);
      p.set(200, y, 130);
      for (let x = 201; x <= 212; x++) p.set(x, y, 30, "front-hair");
    }
    expect((await p.paint()).at(204, 100)).toEqual([130, 130, 130, 255]);
  });

  it("stops at the row boundary, third materials, isolated pixels and fringe limit", async () => {
    const p = patch();
    p.set(767, 40, 120);
    p.set(0, 41, 60, p.hidden);
    p.set(60, 60, 60, p.hidden);
    p.set(100, 100, 120);
    for (let x = 101; x <= 111; x++) p.set(x, 100, 20, p.hidden);
    p.set(100, 101, 40, "ears");
    p.set(100, 102, 40, p.hidden);
    const { at } = await p.paint();
    expect(at(110, 100)).toEqual([120, 120, 120, 255]);
    for (const [x, y] of [[0, 41], [60, 60], [111, 100], [100, 101], [100, 102]]) expect(at(x, y)[3]).toBe(0);
    const empty = patch();
    empty.set(80, 80, 30, "mouth");
    expect((await empty.paint()).result).toMatchObject({ ok: false, reasonCodes: ["E_OCCLUSION_UNSUPPORTED"],
      diagnostics: { reconstruction: { exposedHoleCount: 1 } } });
  });

  it("limits the correction to 24 and fades to the smoothed baseline by wave 16", async () => {
    const p = patch("back-hair");
    for (let x = 90; x <= 110; x++) for (let d = -2; d <= 18; d++) {
      if (d <= 0) p.set(x, 100 + d, 120 + d * 8);
      else p.set(x, 100 + d, 25, p.hidden);
    }
    const { at } = await p.paint();
    expect([3, 4, 5, 16, 18].map(d => at(100, 100 + d)[0])).toEqual([144, 144, 142, 120, 120]);
  });

  it("blends rear hair with reduced weight above a ten-level difference", async () => {
    const p = patch("back-hair");
    p.frame.midpoint = { x: 200.5 / N, y: 100 / N };
    p.frame.tilt = 0;
    for (let y = 88; y <= 112; y++) for (let x = 88; x <= 112; x++) {
      p.set(x, y, 120);
      p.set(400 - x, y, 120);
    }
    p.set(100, 100, 30, p.hidden);
    p.set(300, 100, 134);
    expect((await p.paint()).at(100, 100)).toEqual([124, 124, 124, 255]);
  });

  it("weights vertical hair 2:1, falls back on conflict and clamps saturated predictions", async () => {
    const p = patch("back-hair");
    for (const [x, v, h] of [[100, 6, -3], [150, 8, -8], [200, 8, 8]]) {
      const base = x === 200 ? 252 : 120;
      for (let d = 0; d < 3; d++) for (const lane of [0, 1]) {
        p.set(x + lane, 99 - d, base - d * v);
        p.set(x - 1 - d, 100 + lane, base - d * h);
      }
      p.set(x, 100, 60, p.hidden);
    }
    const { at } = await p.paint();
    expect(at(100, 100)).toEqual([123, 123, 123, 255]);
    expect(at(150, 100)).toEqual([120, 120, 120, 255]);
    expect(at(200, 100)).toEqual([255, 255, 255, 255]);
  });
});

it("A3 preserves the hidden skin ramp in deterministic v1 painterly packages", async () => {
  const { image, detectorAnalysis, truth } = portrait({ painterly: true });
  const predict = async () => ({ coordinateSpace: "canvas" as const, width: 768, height: 768,
    foregroundProb: truth.map(id => id ? 255 : 0), partLabels: truth });
  const options = { detectorAnalysis, segmentationBackend: { id: "painted-parts", predict } };
  const first = await generate(image, options), second = await generate(image, options);
  if (!first.ok || !second.ok) throw new Error("Painterly package blocked");
  expect(first.reconstruction.exposedHoleCount).toBe(0);
  expect(first.fidelity.medianRgbError).toBeLessThanOrEqual(3);
  expect(first.fidelity.p95RgbError).toBeLessThanOrEqual(16);
  const entries = first.files.map(({ name, bytes }) => ({
    name, kind: "file" as const, byteLength: bytes.length, head: bytes.subarray(0, 33)
  }));
  expect(validateLayeredRigPackage({ entries, rigJson: first.files[0].bytes })).toEqual({ ok: true });
  const { layers } = JSON.parse(Buffer.from(first.files[0].bytes).toString());
  const face = ids.indexOf("face");
  const texture = { rect: layers[face].rect, data: PNG.sync.read(Buffer.from(first.files[face + 1].bytes)).data };
  for (let d = 1; d <= 4; d++) {
    expect(first.segmentation.ownerMap[(360 + d) * 768 + 387]).toBe(ids.indexOf("mouth") + 1);
    const shade = 14 + 4 * d;
    expect(pixel(texture, 387, 360 + d)).toEqual([244 - shade, 207 - shade, 182 - shade, 255]);
  }
  expect(first.packageId).toBe(second.packageId);
  expect(first.files.map(f => f.name)).toEqual(second.files.map(f => f.name));
  for (const [i, f] of first.files.entries()) expect(Buffer.from(f.bytes).equals(second.files[i].bytes)).toBe(true);
  expect(Buffer.from(await first.createZip()).equals(await second.createZip())).toBe(true);
});
