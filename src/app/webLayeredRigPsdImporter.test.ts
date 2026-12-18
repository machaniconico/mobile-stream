import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32 } from "node:zlib";
import { writePsd, type Layer, type Psd } from "ag-psd";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { LAYERED_RIG_ERROR_CODES, LAYERED_RIG_LAYER_IDS } from "../domain/layeredRigPackageContract";
import {
  createLayeredRigPackageZip,
  getLayeredRigPsdImportErrorMessage,
  importLayeredRigPsdBytes,
  importLayeredRigPsdFile,
  MAX_PSD_BYTES,
  SEE_THROUGH_PSD_LAYER_ORDER
} from "./webLayeredRigPsdImporter";

const sourceNames = [
  "back hair", "legwear", "objects", "bottomwear", "topwear", "neck", "handwear", "ears",
  "face", "nose", "mouth", "eyewhite", "irides", "eyebrow", "eyelash", "front hair"
];
const paired = new Set(["eyewhite", "irides", "eyebrow", "eyelash"]);

function pixels(width: number, height: number, colorAt = (_index: number) => [35, 90, 140, 255]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set(colorAt(i), i * 4);
  return { width, height, data };
}

function sourcePsd({ rich = false } = {}): Psd & { children: Layer[] } {
  const positions: Record<string, [number, number]> = {
    face: [370, 220], nose: [380, 240], mouth: [380, 260], neck: [370, 285]
  };
  let noise = 123456789;
  const randomPixel = () => {
    noise = (Math.imul(noise, 1664525) + 1013904223) >>> 0;
    return [noise >>> 24, (noise >>> 16) & 255, (noise >>> 8) & 255, 255];
  };
  const children = sourceNames.map((name, index): Layer => {
    if (paired.has(name)) {
      return {
        name, left: 350, top: name === "eyelash" ? 228 : 230,
        imageData: pixels(80, 6, (i) => [9 * index, 90, 140, i % 80 < 6 || i % 80 >= 74 ? 255 : 0])
      };
    }
    if (name === "objects") {
      return {
        name, left: 100, top: 100, opacity: 0.5, imageData: pixels(6, 4),
        mask: {
          left: 101, top: 101, defaultColor: 0,
          imageData: pixels(4, 2, (i) => {
            const coverage = [255, 128, 0, 255][i % 4];
            return [coverage, coverage, coverage, 255];
          })
        }
      };
    }
    if (rich && name === "back hair") {
      // Crosses several DEFLATE blocks with noisy color and an opaque alpha channel.
      return { name, left: 480, top: 400, imageData: pixels(142, 127, randomPixel) };
    }
    const [left, top] = positions[name] ?? [100 + index * 8, 350];
    return { name, left, top, imageData: pixels(14, 6) };
  });
  return { width: 768, height: 768, children };
}

const cliPath = fileURLToPath(new URL("../../scripts/import-layered-rig-psd.mjs", import.meta.url));

describe("Web PSD import", () => {
  let result: Awaited<ReturnType<typeof importLayeredRigPsdBytes>>;

  beforeAll(async () => {
    result = await importLayeredRigPsdBytes(writePsd(sourcePsd()));
  });

  it.each([false, true])("matches every CLI file and both digests (noisy texture: %s)", async (rich) => {
    expect(SEE_THROUGH_PSD_LAYER_ORDER).toEqual(sourceNames);
    const scratch = mkdtempSync(join(tmpdir(), "web-layered-rig-test-"));
    try {
      // Use a non-zero-offset typed-array view to test file reader byte boundaries.
      const bytes = new Uint8Array(writePsd(sourcePsd({ rich })));
      const input = new Uint8Array(bytes.length + 9);
      input.set(bytes, 4);
      const inputPath = join(scratch, "source.psd");
      const output = join(scratch, "package");
      writeFileSync(inputPath, bytes);
      const cli = JSON.parse(execFileSync(process.execPath, [cliPath, "--input", inputPath, "--output", output, "--json"], {
        encoding: "utf8"
      }));
      const web = await importLayeredRigPsdBytes(input.subarray(4, 4 + bytes.length));
      expect(web.packageId).toBe(cli.packageId);
      expect(web.packageHash).toBe(cli.packageHash);
      expect(web.packageId).toMatch(/^rig-[0-9a-f]{64}$/);
      expect(web.partCount).toBe(20);
      expect(web.summary.parts.map(p => p.id)).toEqual(LAYERED_RIG_LAYER_IDS);
      expect(web.summary.vertices).toBe(web.model.layers.reduce((n, layer) => n + layer.vertices.length / 2, 0));
      expect(web).not.toHaveProperty("diagnostics");
      expect(web.files.map(({ name }) => name)).toEqual(["rig.json", ...LAYERED_RIG_LAYER_IDS.map((id) => `${id}.png`)]);
      for (const { name, bytes: fileBytes } of web.files) {
        expect(readFileSync(join(output, name)).equals(fileBytes), name).toBe(true);
      }
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });

  it("creates a transparent RGBA preview with the rig draw order, baked mask and opacity", () => {
    const { data, width, height } = result.preview;
    const pixel = (x: number, y: number) => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
    expect([width, height]).toEqual([768, 768]);
    expect(pixel(0, 0)).toEqual([0, 0, 0, 0]);
    expect(pixel(101, 101)).toEqual([35, 90, 140, 128]);
    expect(pixel(102, 101)).toEqual([35, 90, 140, 64]);
    expect(pixel(103, 101)).toEqual([0, 0, 0, 0]);
    expect(pixel(424, 230)).toEqual([126, 90, 140, 255]);
  });

  it("archives exactly the canonical files in a valid Store ZIP with matching CRCs", async () => {
    const zip = await createLayeredRigPackageZip(result.files);
    const view = new DataView(zip.buffer);
    const end = zip.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint32(end + 4, true)).toBe(0); // single disk
    expect(view.getUint16(end + 8, true)).toBe(21);
    expect(view.getUint16(end + 10, true)).toBe(21);
    const directoryLength = view.getUint32(end + 12, true);
    const directoryOffset = view.getUint32(end + 16, true);
    expect(directoryOffset + directoryLength).toBe(end);
    expect(view.getUint16(end + 20, true)).toBe(0);
    const decoder = new TextDecoder();
    let central = directoryOffset;
    let local = 0;

    for (const file of result.files) {
      const entryName = `${result.packageId}/${file.name}`;
      const expectedCrc = crc32(file.bytes);
      expect(view.getUint32(central, true)).toBe(0x02014b50);
      expect(view.getUint32(central + 8, true)).toBe(0); // flags and Store method
      expect(view.getUint32(central + 16, true)).toBe(expectedCrc);
      expect(view.getUint32(central + 20, true)).toBe(file.bytes.length);
      expect(view.getUint32(central + 24, true)).toBe(file.bytes.length);
      const nameLength = view.getUint16(central + 28, true);
      expect(view.getUint32(central + 30, true)).toBe(0); // extra and comment lengths
      expect(view.getUint32(central + 42, true)).toBe(local);
      expect(decoder.decode(zip.subarray(central + 46, central + 46 + nameLength))).toBe(entryName);

      expect(view.getUint32(local, true)).toBe(0x04034b50);
      expect(view.getUint32(local + 6, true)).toBe(0);
      expect(view.getUint32(local + 14, true)).toBe(expectedCrc);
      expect(view.getUint32(local + 18, true)).toBe(file.bytes.length);
      expect(view.getUint32(local + 22, true)).toBe(file.bytes.length);
      expect(view.getUint16(local + 26, true)).toBe(nameLength);
      expect(view.getUint16(local + 28, true)).toBe(0);
      const start = local + 30 + nameLength;
      expect(decoder.decode(zip.subarray(local + 30, start))).toBe(entryName);
      const content = zip.subarray(start, start + file.bytes.length);
      expect(crc32(content)).toBe(expectedCrc);
      expect(Buffer.from(content).equals(file.bytes)).toBe(true);
      local = start + content.length;
      central += 46 + nameLength;
    }
    expect(local).toBe(directoryOffset);
    expect(central).toBe(end);
    await expect(createLayeredRigPackageZip([...result.files].reverse())).rejects.toMatchObject({ code: "E_FS_UNEXPECTED_ENTRY" });
  });

  it("snapshots ZIP names, payloads, and entry count before the digest yields", async () => {
    const files = result.files.map(({ name, bytes }) => ({ name, bytes: Buffer.from(bytes) }));
    const expected = await createLayeredRigPackageZip(result.files);

    const pending = createLayeredRigPackageZip(files);
    files[0].name = "unexpected.json";
    files[0].bytes.fill(0);
    files.pop();

    expect(await pending).toEqual(expected);
  });

  it("rejects PSDs over 64 MiB before decoding or reading a File", async () => {
    expect(MAX_PSD_BYTES).toBe(64 * 1024 * 1024);
    await expect(importLayeredRigPsdBytes(new Uint8Array(MAX_PSD_BYTES + 1))).rejects.toMatchObject({ code: "E_PSD_TOO_LARGE" });
    const arrayBuffer = vi.fn();
    await expect(importLayeredRigPsdFile({ size: MAX_PSD_BYTES + 1, arrayBuffer } as unknown as File))
      .rejects.toMatchObject({ code: "E_PSD_TOO_LARGE" });
    expect(arrayBuffer).not.toHaveBeenCalled();
  });

  it("maps file read failures to a Japanese input error", async () => {
    const cause = new Error("I/O failed");
    const file = { size: 100, arrayBuffer: vi.fn().mockRejectedValue(cause) } as unknown as File;
    await expect(importLayeredRigPsdFile(file)).rejects.toMatchObject({ code: "E_PSD_INPUT_INVALID", cause });
  });

  it.each(["width", "height"])("requires a canvas of 768 px in %s", async (dimension) => {
    await expect(importLayeredRigPsdBytes(writePsd({ ...sourcePsd(), [dimension]: 767 })))
      .rejects.toMatchObject({ code: "E_PSD_DIMENSIONS" });
  });

  it.each([
    ["missing", (layers: Layer[]) => layers.slice(1)],
    ["surplus", (layers: Layer[]) => [...layers, { ...layers[0], name: "extra" }]],
    ["duplicate", (layers: Layer[]) => [layers[1], ...layers.slice(1)]],
    ["unknown", (layers: Layer[]) => [{ ...layers[0], name: "unknown" }, ...layers.slice(1)]],
    ["group", (layers: Layer[]) => [{ name: layers[0].name, children: [layers[0]] }, ...layers.slice(1)]],
    ["fully transparent", (layers: Layer[]) => [{ ...layers[0], opacity: 0 }, ...layers.slice(1)]],
    ["missing eye half", (layers: Layer[]) => layers.map((layer) => layer.name === "eyebrow"
      ? { ...layer, imageData: pixels(6, 6) }
      : layer)]
  ] as const)("rejects %s layers", async (_, modify) => {
    const psd = sourcePsd();
    await expect(importLayeredRigPsdBytes(writePsd({ ...psd, children: modify(psd.children) })))
      .rejects.toMatchObject({ code: "E_PSD_LAYERS_INVALID" });
  });

  it("applies the shared v1 validator to the generated package", async () => {
    const psd = sourcePsd();
    const children = psd.children.map((layer) => layer.name === "neck" ? { ...layer, top: 222 } : layer);
    await expect(importLayeredRigPsdBytes(writePsd({ ...psd, children })))
      .rejects.toMatchObject({ code: "E_ANCHOR_NECK_FACE" });
  });

  it("rejects both corrupt headers and truncated PSD layer data", async () => {
    for (const input of [Uint8Array.of(1, 2, 3), writePsd(sourcePsd()).slice(0, 35)]) {
      await expect(importLayeredRigPsdBytes(input)).rejects.toMatchObject({ code: "E_PSD_PARSE_FAILED" });
    }
  });

  it("provides Japanese feedback for each error code without displaying raw diagnostics", () => {
    for (const code of [
      "E_PSD_TOO_LARGE", "E_PSD_PARSE_FAILED", "E_PSD_DIMENSIONS", "E_PSD_INPUT_INVALID", "E_PSD_LAYERS_INVALID",
      "E_PACKAGE_DIGEST", ...LAYERED_RIG_ERROR_CODES, "unknown"
    ]) {
      const message = getLayeredRigPsdImportErrorMessage({ code, message: "internal details" });
      expect(message).toMatch(/[ぁ-んァ-ン一-龯]/);
      expect(message).not.toMatch(/[\u2013\u2014]|internal details|\bE_[A-Z_]+/);
    }
    expect(getLayeredRigPsdImportErrorMessage({ code: "E_PSD_DIMENSIONS" })).toContain("768 × 768 px");
    expect(getLayeredRigPsdImportErrorMessage({ code: "E_PSD_TOO_LARGE" })).toContain("64 MiB");
  });
});
