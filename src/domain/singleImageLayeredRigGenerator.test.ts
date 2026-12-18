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
