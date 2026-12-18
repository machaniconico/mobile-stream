// @ts-expect-error ag-psd pins pako 2.1.0, which ships without declarations.
import { deflate as pakoDeflate } from "pako";
import { LAYERED_RIG_LAYER_IDS, validateLayeredRigPackage } from "./layeredRigPackageContract";

export type LayeredRigRect = { x: number; y: number; width: number; height: number };
export type LayeredRigRgbaBuffer = { width: number; height: number; data: Uint8Array | Uint8ClampedArray };
export type LayeredRigPreviewImage = { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> };
export type LayeredRigPackageFile = { name: string; bytes: Uint8Array<ArrayBuffer> };
export type LayeredRigEyeAnchor = { lashLine: readonly [number, number]; lashDrop: number };
export type LayeredRigAnchors = {
  face: readonly [number, number];
  neck: readonly [number, number];
  mouth: readonly [number, number];
  eyes: Readonly<Record<"L" | "R", LayeredRigEyeAnchor>>;
};
export type LayeredRigPreparedPart = {
  id: string;
  source: string;
  side: "L" | "R" | null;
  rect: LayeredRigRect;
  image: LayeredRigRgbaBuffer;
  headWeight: number;
  depth: number;
  meshStep: number;
  allowEmptySlotQuad?: boolean;
};
export type LayeredRigBuiltPackage = {
  files: LayeredRigPackageFile[];
  preview: LayeredRigPreviewImage;
  partCount: number;
};

export const LAYERED_RIG_CANVAS_SIZE = 768;
export const LAYERED_RIG_PACKAGE_FILE_NAMES = Object.freeze([
  "rig.json", ...LAYERED_RIG_LAYER_IDS.map((id) => `${id}.png`)
]);
export const LAYERED_RIG_DEFAULT_MOTION: Readonly<Partial<Record<string, readonly [number, number]>>> = Object.freeze({
  "back hair": [0.38, 0.08],
  neck: [0.28, 0],
  ears: [1, 0.1],
  face: [1, 0.28],
  nose: [1, 0.72],
  mouth: [1, 0.68],
  eyewhite: [1, 0.67],
  irides: [1, 0.67],
  eyebrow: [1, 0.68],
  eyelash: [1, 0.67],
  "front hair": [1, 1]
});

type ErrorCode = Extract<ReturnType<typeof validateLayeredRigPackage>, { ok: false }>["code"] | "E_PACKAGE_DIGEST";

// Preserve the public PSD ZIP helper's error messages at its shared implementation.
const fileOrderMessage = "PSDからv1パッケージを作成できませんでした。レイヤー構成を確認してください。";
const digestMessage = "パッケージを検証できませんでした。HTTPSまたはlocalhostでStudioを開いてください。";

function fail(code: ErrorCode, message: string = code, cause?: unknown): never {
  const error = Object.assign(new Error(message), { code });
  if (cause !== undefined) Object.defineProperty(error, "cause", { value: cause, configurable: true, writable: true });
  throw error;
}

// React Native does not require a TextEncoder global to build package bytes.
function encodeUtf8(value: string) {
  const bytes = new Uint8Array(value.length * 3);
  let offset = 0;
  for (const character of value) {
    let point = character.codePointAt(0)!;
    if (point >= 0xd800 && point <= 0xdfff) point = 0xfffd;
    if (point < 0x80) {
      bytes[offset++] = point;
    } else if (point < 0x800) {
      bytes[offset++] = 0xc0 | (point >> 6);
      bytes[offset++] = 0x80 | (point & 0x3f);
    } else if (point < 0x10000) {
      bytes[offset++] = 0xe0 | (point >> 12);
      bytes[offset++] = 0x80 | ((point >> 6) & 0x3f);
      bytes[offset++] = 0x80 | (point & 0x3f);
    } else {
      bytes[offset++] = 0xf0 | (point >> 18);
      bytes[offset++] = 0x80 | ((point >> 12) & 0x3f);
      bytes[offset++] = 0x80 | ((point >> 6) & 0x3f);
      bytes[offset++] = 0x80 | (point & 0x3f);
    }
  }
  return bytes.subarray(0, offset);
}

export function createLayeredRigMesh(
  image: LayeredRigRgbaBuffer,
  rect: LayeredRigRect,
  step: number,
  { allowEmptySlotQuad = false }: { allowEmptySlotQuad?: boolean } = {}
) {
  if (!Number.isInteger(step) || step < 1) fail("E_VERTEX_COUNT");
  const { width, height, data } = image;
  const vertices: number[] = [];
  const triangles: number[] = [];
  const points = new Map<number, number>();

  function vertex(x: number, y: number): number {
    const key = y * (width + 1) + x;
    const existing = points.get(key);
    if (existing !== undefined) return existing;
    const index = vertices.length / 2;
    points.set(key, index);
    vertices.push(rect.x + x, rect.y + y);
    return index;
  }

  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const right = Math.min(x + step, width);
      const bottom = Math.min(y + step, height);
      let occupied = false;
      for (let py = y; py < bottom && !occupied; py++) {
        for (let px = x; px < right; px++) {
          if (data[(py * width + px) * 4 + 3]) {
            occupied = true;
            break;
          }
        }
      }
      if (!occupied) continue;
      const a = vertex(x, y), b = vertex(right, y);
      const c = vertex(x, bottom), d = vertex(right, bottom);
      triangles.push(a, b, c, b, d, c);
    }
  }
  if (allowEmptySlotQuad && triangles.length === 0 && rect.width > 0 && rect.height > 0) {
    const right = rect.x + rect.width;
    const bottom = rect.y + rect.height;
    if (Number.isFinite(right) && Number.isFinite(bottom) && right > rect.x && bottom > rect.y) {
      vertices.push(rect.x, rect.y, right, rect.y, rect.x, bottom, right, bottom);
      triangles.push(0, 1, 2, 1, 3, 2);
    }
  }
  return { vertices, triangles };
}

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  return crc;
});

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}

function concatenate(parts: Uint8Array[]) {
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

function paeth(left: number, up: number, upperLeft: number): number {
  const estimate = left + up - upperLeft;
  const leftDistance = Math.abs(estimate - left);
  const upDistance = Math.abs(estimate - up);
  const diagonalDistance = Math.abs(estimate - upperLeft);
  if (leftDistance <= upDistance && leftDistance <= diagonalDistance) return left;
  return upDistance <= diagonalDistance ? up : upperLeft;
}

// Match the CLI's adaptive filter scoring before byte wrapping, including first-filter tie breaks.
function filterScanlines({ width, height, data }: LayeredRigRgbaBuffer) {
  const stride = width * 4;
  const lines = new Uint8Array((stride + 1) * height);
  const candidates = Array.from({ length: 5 }, () => new Uint8Array(stride));
  const scores = new Float64Array(5);
  for (let y = 0; y < height; y++) {
    scores.fill(0);
    const row = y * stride;
    for (let x = 0; x < stride; x++) {
      const value = data[row + x];
      const left = x >= 4 ? data[row + x - 4] : 0;
      const up = y > 0 ? data[row + x - stride] : 0;
      const upperLeft = y > 0 && x >= 4 ? data[row + x - stride - 4] : 0;
      const predictors = [0, left, up, (left + up) >> 1, paeth(left, up, upperLeft)];
      for (let filter = 0; filter < candidates.length; filter++) {
        const residual = value - predictors[filter];
        scores[filter] += Math.abs(residual);
        candidates[filter][x] = residual;
      }
    }
    const best = scores.indexOf(Math.min(...scores));
    const offset = y * (stride + 1);
    lines[offset] = best;
    lines.set(candidates[best], offset + 1);
  }
  return lines;
}

function pngChunk(type: string, data = new Uint8Array()) {
  const chunk = new Uint8Array(data.length + 12);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  chunk.set(encodeUtf8(type), 4);
  chunk.set(data, 8);
  view.setUint32(8 + data.length, crc32(chunk.subarray(4, 8 + data.length)));
  return chunk;
}

export function encodeCanonicalLayeredRigPng(image: LayeredRigRgbaBuffer) {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, image.width);
  view.setUint32(4, image.height);
  header.set([8, 6], 8); // 8-bit RGBA
  // The CLI writes one IDAT with zlib level 9 and Z_RLE. A stored PNG would
  // decode to the same pixels but produce a different package ID.
  const compressed: Uint8Array<ArrayBuffer> = pakoDeflate(filterScanlines(image), { level: 9, strategy: 3 });
  return concatenate([
    Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
    pngChunk("IHDR", header),
    pngChunk("IDAT", compressed),
    pngChunk("IEND")
  ]);
}

export function compositeLayeredRigPreview(preview: LayeredRigPreviewImage, rect: LayeredRigRect, { data }: LayeredRigRgbaBuffer) {
  for (let y = 0; y < rect.height; y++) {
    for (let x = 0; x < rect.width; x++) {
      const src = (y * rect.width + x) * 4;
      const srcAlpha = data[src + 3] / 255;
      if (srcAlpha === 0) continue;
      const dst = ((y + rect.y) * preview.width + x + rect.x) * 4;
      const dstAlpha = (preview.data[dst + 3] / 255) * (1 - srcAlpha);
      const alpha = srcAlpha + dstAlpha;
      for (let channel = 0; channel < 3; channel++) {
        preview.data[dst + channel] = (data[src + channel] * srcAlpha + preview.data[dst + channel] * dstAlpha) / alpha;
      }
      preview.data[dst + 3] = alpha * 255;
    }
  }
}

export function buildLayeredRigPackage({ anchors, parts, drawOrder = LAYERED_RIG_LAYER_IDS }: {
  anchors: LayeredRigAnchors;
  parts: readonly LayeredRigPreparedPart[];
  drawOrder?: readonly string[];
}): LayeredRigBuiltPackage {
  const partsById = new Map(parts.map((part) => [part.id, part]));
  if (parts.length !== LAYERED_RIG_LAYER_IDS.length || LAYERED_RIG_LAYER_IDS.some((id) => !partsById.has(id))) {
    fail("E_LAYER_SET");
  }

  const width = LAYERED_RIG_CANVAS_SIZE;
  const height = LAYERED_RIG_CANVAS_SIZE;
  const textures: LayeredRigPackageFile[] = [];
  const layers = LAYERED_RIG_LAYER_IDS.map((id) => {
    const { source, side, rect, image, headWeight, depth, meshStep, allowEmptySlotQuad } = partsById.get(id)!;
    const texture = `${id}.png`;
    textures.push({ name: texture, bytes: encodeCanonicalLayeredRigPng(image) });
    return {
      id, source, side, texture, rect, headWeight, depth,
      ...createLayeredRigMesh(image, rect, meshStep, { allowEmptySlotQuad })
    };
  });

  const rig = { schemaVersion: 1, width, height, anchors, drawOrder, layers };
  const rigJson = encodeUtf8(JSON.stringify(rig));
  const files = [{ name: "rig.json", bytes: rigJson }, ...textures];
  const entries = files.map(({ name, bytes }) => ({ name, kind: "file" as const, byteLength: bytes.length, head: bytes.subarray(0, 33) }));
  const result = validateLayeredRigPackage({ entries, rigJson });
  if (!result.ok) fail(result.code);

  const preview = { width, height, data: new Uint8ClampedArray(width * height * 4) };
  for (const id of drawOrder) {
    const { rect, image } = partsById.get(id)!;
    compositeLayeredRigPreview(preview, rect, image);
  }
  return { files, preview, partCount: layers.length };
}

function assertCanonicalFileOrder(files: readonly LayeredRigPackageFile[]): void {
  if (files.length !== LAYERED_RIG_PACKAGE_FILE_NAMES.length ||
      LAYERED_RIG_PACKAGE_FILE_NAMES.some((name, index) => files[index]?.name !== name)) {
    fail("E_FS_UNEXPECTED_ENTRY", fileOrderMessage);
  }
}

const domainTag = encodeUtf8("mlc-layered-rig-package-v1\n");

export function createLayeredRigPackageDigestPreimage(files: readonly LayeredRigPackageFile[]) {
  assertCanonicalFileOrder(files);
  return concatenate([domainTag, ...files.flatMap(({ name, bytes }) => {
    const length = new Uint8Array(8);
    const view = new DataView(length.buffer);
    view.setUint32(0, Math.floor(bytes.length / 0x100000000));
    view.setUint32(4, bytes.length);
    return [encodeUtf8(name + "\0"), length, bytes];
  })]);
}

type DigestGlobal = typeof globalThis & {
  crypto?: { subtle?: { digest(algorithm: string, data: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> } };
};

export type LayeredRigSha256 = (bytes: Uint8Array<ArrayBuffer>) => Uint8Array | Promise<Uint8Array>;

const webCryptoSha256: LayeredRigSha256 = async (bytes) => {
  const subtle = (globalThis as DigestGlobal).crypto?.subtle;
  if (!subtle) throw new Error("WebCrypto SHA-256 is unavailable.");
  return new Uint8Array(await subtle.digest("SHA-256", bytes));
};

export async function computeLayeredRigPackageHash(
  files: readonly LayeredRigPackageFile[],
  sha256: LayeredRigSha256 = webCryptoSha256
) {
  const preimage = createLayeredRigPackageDigestPreimage(files);
  try {
    const digest = await sha256(preimage);
    if (digest.length !== 32) throw new Error("Invalid SHA-256 digest length.");
    return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch (error) {
    fail("E_PACKAGE_DIGEST", digestMessage, error);
  }
}

export async function createLayeredRigPackageZip(files: readonly LayeredRigPackageFile[], sha256?: LayeredRigSha256) {
  // Hash and write the same private copy even if the caller edits the input during the digest.
  assertCanonicalFileOrder(files);
  const snapshot = LAYERED_RIG_PACKAGE_FILE_NAMES.map((name, index) => ({
    name, bytes: new Uint8Array(files[index].bytes)
  }));
  const packageId = `rig-${await computeLayeredRigPackageHash(snapshot, sha256)}`;
  const records: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  let directoryLength = 0;

  for (const { name, bytes } of snapshot) {
    const path = encodeUtf8(`${packageId}/${name}`);
    const crc = crc32(bytes);
    // Zero-initialized flags and compression method specify Store without a data descriptor.
    const local = new Uint8Array(30 + path.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(12, 0x21, true); // DOS date 1980-01-01
    localView.setUint32(14, crc, true);
    localView.setUint32(18, bytes.length, true);
    localView.setUint32(22, bytes.length, true);
    localView.setUint16(26, path.length, true);
    local.set(path, 30);
    records.push(local, bytes);

    const entry = new Uint8Array(46 + path.length);
    const entryView = new DataView(entry.buffer);
    entryView.setUint32(0, 0x02014b50, true);
    entryView.setUint16(4, 20, true);
    entryView.setUint16(6, 20, true);
    entryView.setUint16(14, 0x21, true);
    entryView.setUint32(16, crc, true);
    entryView.setUint32(20, bytes.length, true);
    entryView.setUint32(24, bytes.length, true);
    entryView.setUint16(28, path.length, true);
    entryView.setUint32(42, offset, true);
    entry.set(path, 46);
    directory.push(entry);
    directoryLength += entry.length;
    offset += local.length + bytes.length;
  }

  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, snapshot.length, true);
  endView.setUint16(10, snapshot.length, true);
  endView.setUint32(12, directoryLength, true);
  endView.setUint32(16, offset, true);
  return concatenate([...records, ...directory, end]);
}
