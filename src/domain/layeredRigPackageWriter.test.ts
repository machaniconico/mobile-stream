import { createHash } from "node:crypto";
import { crc32, deflateSync, inflateSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { LAYERED_RIG_LAYER_IDS, validateLayeredRigPackage } from "./layeredRigPackageContract";
import {
  buildLayeredRigPackage,
  computeLayeredRigPackageHash,
  createLayeredRigMesh,
  createLayeredRigPackageDigestPreimage,
  createLayeredRigPackageZip,
  encodeCanonicalLayeredRigPng,
  LAYERED_RIG_PACKAGE_FILE_NAMES,
  type LayeredRigAnchors,
  type LayeredRigPreparedPart
} from "./layeredRigPackageWriter";

const anchors: LayeredRigAnchors = {
  face: [384, 250], neck: [384, 300], mouth: [384, 265],
  eyes: { L: { lashLine: [405, 240], lashDrop: 3 }, R: { lashLine: [363, 240], lashDrop: 3 } }
};
const slotRect = { x: 15, y: 20, width: 1, height: 1 };
const emptyImage = { width: 1, height: 1, data: new Uint8Array(4) };
const slotQuad = { vertices: [15, 20, 16, 20, 15, 21, 16, 21], triangles: [0, 1, 2, 1, 3, 2] };

function preparedParts(): LayeredRigPreparedPart[] {
  return LAYERED_RIG_LAYER_IDS.map((id) => {
    const optional = id === "objects";
    return {
      id,
      source: id === "face" ? "顔é😀" : id,
      side: id.endsWith("-L") ? "L" : id.endsWith("-R") ? "R" : null,
      rect: optional ? slotRect : { x: 0, y: 0, width: 1, height: 1 },
      image: optional ? emptyImage : { width: 1, height: 1, data: Uint8Array.of(255, 0, 0, 255) },
      headWeight: 0,
      depth: 0,
      meshStep: 4,
      allowEmptySlotQuad: optional
    };
  });
}

function digestFiles() {
  return LAYERED_RIG_PACKAGE_FILE_NAMES.map((name, index) => ({
    name, bytes: Buffer.from([index, 255 - index])
  }));
}

describe("LayeredRig v1 package writer", () => {
  it("preserves row-major mesh traversal, shared indices, clipping and winding", () => {
    const rect = { x: 10, y: 20, width: 5, height: 3 };
    const data = new Uint8ClampedArray(5 * 3 * 4);
    // Two adjacent cells across the first row, then the clipped cell at the lower right.
    for (const pixel of [6, 8, 14]) data[pixel * 4 + 3] = 1;
    const image = { width: 5, height: 3, data };
    const expected = {
      vertices: [10, 20, 12, 20, 10, 22, 12, 22, 14, 20, 14, 22, 15, 22, 14, 23, 15, 23],
      triangles: [0, 1, 2, 1, 3, 2, 1, 4, 3, 4, 5, 3, 5, 6, 7, 6, 8, 7]
    };
    expect(createLayeredRigMesh(image, rect, 2)).toEqual(expected);
    expect(createLayeredRigMesh(image, rect, 2, { allowEmptySlotQuad: true })).toEqual(expected);
  });

  it("accepts an opt-in 1×1 transparent quad in a complete 20-layer package", () => {
    expect(createLayeredRigMesh(emptyImage, slotRect, 4)).toEqual({ vertices: [], triangles: [] });
    expect(createLayeredRigMesh(emptyImage, slotRect, 4, { allowEmptySlotQuad: true })).toEqual(slotQuad);
    const { files, partCount, preview } = buildLayeredRigPackage({ anchors, parts: preparedParts().reverse() });
    expect(partCount).toBe(20);
    expect(files.map(({ name }) => name)).toEqual(LAYERED_RIG_PACKAGE_FILE_NAMES);
    const rigJson = files[0].bytes;
    const entries = files.map(({ name, bytes }) => ({
      name, kind: "file" as const, byteLength: bytes.length, head: bytes.subarray(0, 33)
    }));
    expect(validateLayeredRigPackage({ entries, rigJson })).toEqual({ ok: true });
    const rig = JSON.parse(new TextDecoder().decode(rigJson));
    expect(rig.layers.map(({ id }: { id: string }) => id)).toEqual(LAYERED_RIG_LAYER_IDS);
    expect(rig.layers.find(({ id }: { id: string }) => id === "face")).toMatchObject({ source: "顔é😀" });
    expect(rig.layers.find(({ id }: { id: string }) => id === "objects")).toMatchObject(slotQuad);
    expect([preview.width, preview.height]).toEqual([768, 768]);
    const offset = (slotRect.y * preview.width + slotRect.x) * 4;
    expect([...preview.data.subarray(offset, offset + 4)]).toEqual([0, 0, 0, 0]);
  });

  it("uses manifest draw order for source-over compositing and keeps file order canonical", () => {
    const parts = preparedParts();
    parts.at(-1)!.image = { width: 1, height: 1, data: Uint8Array.of(0, 0, 255, 128) };
    const canonical = buildLayeredRigPackage({ anchors, parts });
    const drawOrder = [...LAYERED_RIG_LAYER_IDS].reverse();
    const reversed = buildLayeredRigPackage({ anchors, parts, drawOrder });
    expect([...canonical.preview.data.subarray(0, 4)]).toEqual([127, 0, 128, 255]);
    expect([...reversed.preview.data.subarray(0, 4)]).toEqual([255, 0, 0, 255]);
    expect(JSON.parse(new TextDecoder().decode(reversed.files[0].bytes)).drawOrder).toEqual(drawOrder);
    expect(reversed.files.slice(1)).toEqual(canonical.files.slice(1));
  });

  it("encodes a single RGBA IDAT with canonical filter scores and valid chunk CRCs", () => {
    const png = Buffer.from(encodeCanonicalLayeredRigPng({
      width: 1, height: 2,
      data: Uint8ClampedArray.of(255, 255, 255, 255, 240, 240, 240, 240)
    }));
    expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const chunks = [];
    for (let offset = 8; offset < png.length;) {
      const dataEnd = offset + 8 + png.readUInt32BE(offset);
      const type = png.toString("ascii", offset + 4, offset + 8);
      expect(png.readUInt32BE(dataEnd)).toBe(crc32(png.subarray(offset + 4, dataEnd)));
      chunks.push({ type, data: png.subarray(offset + 8, dataEnd) });
      offset = dataEnd + 4;
    }
    expect(chunks.map(({ type }) => type)).toEqual(["IHDR", "IDAT", "IEND"]);
    expect([...chunks[0].data]).toEqual([0, 0, 0, 1, 0, 0, 0, 2, 8, 6, 0, 0, 0]);
    expect(chunks[2].data).toHaveLength(0);
    // Row one breaks a tie in favor of None. Row two scores Up using -15 before storing 241.
    const filtered = Buffer.from([0, 255, 255, 255, 255, 2, 241, 241, 241, 241]);
    expect(inflateSync(chunks[1].data)).toEqual(filtered);
    expect(chunks[1].data).toEqual(deflateSync(filtered, { level: 9, strategy: 3 }));
  });

  it("frames the canonical digest and writes the same ZIP after caller mutation", async () => {
    const files = digestFiles();
    const expected = Buffer.concat([
      Buffer.from("mlc-layered-rig-package-v1\n"),
      ...files.flatMap(({ name, bytes }) => [
        Buffer.from(name + "\0"), Buffer.from([0, 0, 0, 0, 0, 0, 0, 2]), bytes
      ])
    ]);
    const hash = createHash("sha256").update(expected).digest("hex");
    expect(Buffer.from(createLayeredRigPackageDigestPreimage(files))).toEqual(expected);
    expect(await computeLayeredRigPackageHash(files)).toBe(hash);

    const expectedZip = await createLayeredRigPackageZip(files);
    const pendingZip = createLayeredRigPackageZip(files);
    files[0].bytes.fill(0);
    files[0].name = "changed";
    files.reverse();
    files.pop();
    const zip = Buffer.from(await pendingZip);
    expect(zip).toEqual(Buffer.from(expectedZip));
    expect(zip.readUInt16LE(8)).toBe(0);
    expect(zip.readUInt32LE(10)).toBe(0x00210000);
    const nameEnd = 30 + zip.readUInt16LE(26);
    expect(zip.toString("ascii", 30, nameEnd)).toBe(`rig-${hash}/rig.json`);
    expect([...zip.subarray(nameEnd, nameEnd + 2)]).toEqual([0, 255]);
  });

  it("reports a WebCrypto failure with the digest error code", async () => {
    const cause = new Error("SHA-256 unavailable");
    const digest = vi.spyOn(globalThis.crypto.subtle, "digest").mockRejectedValueOnce(cause);
    try {
      await expect(computeLayeredRigPackageHash(digestFiles())).rejects.toMatchObject({ code: "E_PACKAGE_DIGEST", cause });
    } finally {
      digest.mockRestore();
    }
  });

  it("propagates v1 validation codes and rejects missing or duplicate parts", () => {
    const parts = preparedParts();
    expect(() => buildLayeredRigPackage({ anchors: { ...anchors, neck: [384, 253] }, parts }))
      .toThrow(expect.objectContaining({ code: "E_ANCHOR_NECK_FACE" }));
    expect(() => buildLayeredRigPackage({ anchors, parts: parts.slice(1) }))
      .toThrow(expect.objectContaining({ code: "E_LAYER_SET" }));
    expect(() => buildLayeredRigPackage({ anchors, parts: [parts[1], ...parts.slice(1)] }))
      .toThrow(expect.objectContaining({ code: "E_LAYER_SET" }));
    parts[0].rect.width = 513;
    expect(() => buildLayeredRigPackage({ anchors, parts }))
      .toThrow(expect.objectContaining({ code: "E_RECT_SIZE" }));
  });

  it("rejects reordered or incomplete file sets before digesting or archiving", async () => {
    for (const files of [digestFiles().reverse(), digestFiles().slice(1)]) {
      const error = { code: "E_FS_UNEXPECTED_ENTRY" };
      expect(() => createLayeredRigPackageDigestPreimage(files)).toThrow(expect.objectContaining(error));
      await expect(computeLayeredRigPackageHash(files)).rejects.toMatchObject(error);
      await expect(createLayeredRigPackageZip(files)).rejects.toMatchObject(error);
    }
  });
});
