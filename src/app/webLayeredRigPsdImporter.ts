import type { Layer, PixelData } from "ag-psd";
// @ts-expect-error ag-psd pins pako 2.1.0, which ships without declarations.
import { deflate as pakoDeflate } from "pako";
import { LAYERED_RIG_LAYER_IDS, validateLayeredRigPackage } from "../domain/layeredRigPackageContract";

export const MAX_PSD_BYTES = 64 * 1024 * 1024;

export const SEE_THROUGH_PSD_LAYER_ORDER = Object.freeze([
  "back hair", "legwear", "objects", "bottomwear", "topwear", "neck",
  "handwear", "ears", "face", "nose", "mouth", "eyewhite", "irides",
  "eyebrow", "eyelash", "front hair"
] as const);

type LayerName = (typeof SEE_THROUGH_PSD_LAYER_ORDER)[number];
type PixelLayer = Layer & { imageData: PixelData };
type Rect = { x: number; y: number; width: number; height: number };
type RgbaImage = { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> };
type PackageValidation = ReturnType<typeof validateLayeredRigPackage>;
type ErrorCode = Extract<PackageValidation, { ok: false }>["code"] |
  "E_PSD_TOO_LARGE" | "E_PSD_PARSE_FAILED" | "E_PSD_DIMENSIONS" |
  "E_PSD_INPUT_INVALID" | "E_PSD_LAYERS_INVALID" | "E_PACKAGE_DIGEST";

const messages: Partial<Record<ErrorCode, string>> = {
  E_PSD_TOO_LARGE: "PSDは64 MiB以下にしてください。",
  E_PSD_PARSE_FAILED: "PSDを読み込めませんでした。ファイルの形式を確認してください。",
  E_PSD_DIMENSIONS: "PSDのカンバスは768 × 768 pxにしてください。",
  E_PSD_INPUT_INVALID: "ファイルを開けませんでした。PSDを選び直してください。",
  E_PSD_LAYERS_INVALID: "指定の16レイヤーを重複なく用意し、各パーツに不透明な部分を残してください。",
  E_ANCHOR_NECK_FACE: "首のレイヤーを顔より下に配置してください。",
  E_RECT_SIZE: "分割後の各パーツを512 × 512 px以内にしてください。",
  E_RECT_BOUNDS: "各パーツをカンバス内に配置してください。",
  E_TEXELS_TOTAL: "パーツの総面積が上限を超えています。各レイヤーの範囲を縮めてください。",
  E_JSON_TOO_LARGE: "パーツの形状データが大きすぎます。",
  E_PNG_TOO_LARGE: "パーツの画像が大きすぎます。",
  E_PNG_TOTAL_TOO_LARGE: "パーツの画像の合計サイズが上限を超えています。",
  E_VERTEX_COUNT: "パーツの形状が複雑すぎます。",
  E_VERTEX_TOTAL: "パーツ全体の形状が複雑すぎます。",
  E_TRIANGLE_COUNT: "パーツの形状が複雑すぎます。",
  E_TRIANGLE_TOTAL: "パーツ全体の形状が複雑すぎます。",
  E_PACKAGE_DIGEST: "パッケージを検証できませんでした。HTTPSまたはlocalhostでStudioを開いてください。"
};
const packageErrorMessage = "PSDからv1パッケージを作成できませんでした。レイヤー構成を確認してください。";

function fail(code: ErrorCode, cause?: unknown): never {
  throw Object.assign(new Error(messages[code] ?? packageErrorMessage, { cause }), { code });
}

export function getLayeredRigPsdImportErrorMessage(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error &&
      typeof error.code === "string" && Object.hasOwn(messages, error.code)) {
    return messages[error.code as ErrorCode] ?? packageErrorMessage;
  }
  return packageErrorMessage;
}

const canvasSize = 768;
const paired = new Set<LayerName>(["eyewhite", "irides", "eyebrow", "eyelash"]);
const motion: Partial<Record<LayerName, [number, number]>> = {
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
};

export type LayeredRigPackageFile = { name: string; bytes: Uint8Array<ArrayBuffer> };
const packageNames = ["rig.json", ...LAYERED_RIG_LAYER_IDS.map((id) => `${id}.png`)];
const textEncoder = new TextEncoder();
const domainTag = textEncoder.encode("mlc-layered-rig-package-v1\n");

function isPixelLayer(layer: Layer | undefined): layer is PixelLayer {
  return !!layer?.imageData && !layer.children;
}

function getSourceLayers(children: Layer[] = []): Map<LayerName, PixelLayer> {
  const layersByName = new Map(children.map((layer) => [layer.name, layer]));
  if (children.length !== SEE_THROUGH_PSD_LAYER_ORDER.length || layersByName.size !== children.length) {
    fail("E_PSD_LAYERS_INVALID");
  }
  return new Map(SEE_THROUGH_PSD_LAYER_ORDER.map((name) => {
    const layer = layersByName.get(name);
    if (!isPixelLayer(layer)) fail("E_PSD_LAYERS_INVALID");
    return [name, layer];
  }));
}

// Keep alpha baking, part geometry and manifest field order in sync with
// scripts/import-layered-rig-psd.mjs. The package digest covers the exact bytes.
function bakeAlpha(layers: Iterable<PixelLayer>) {
  for (const { imageData, mask, left = 0, top = 0, opacity = 1 } of layers) {
    for (let y = 0; y < imageData.height; y++) {
      for (let x = 0; x < imageData.width; x++) {
        let coverage = 255;
        if (mask?.imageData && !mask.disabled) {
          const mx = x + left - (mask.left ?? 0);
          const my = y + top - (mask.top ?? 0);
          const pixels = mask.imageData;
          coverage = mx >= 0 && mx < pixels.width && my >= 0 && my < pixels.height
            ? pixels.data[(my * pixels.width + mx) * 4]
            : mask.defaultColor ?? 0;
        }
        const alpha = (y * imageData.width + x) * 4 + 3;
        imageData.data[alpha] *= opacity * coverage / 255;
      }
    }
  }
}

function bounds(layer: PixelLayer, minX: number, maxX: number, alpha = 1): Rect {
  const { width, height, data } = layer.imageData;
  const { left = 0, top = 0 } = layer;
  let x0 = width, y0 = height, x1 = 0, y1 = 0;
  for (let y = 0; y < height; y++) {
    for (let x = Math.max(0, minX - left); x < Math.min(width, maxX - left); x++) {
      if (data[(y * width + x) * 4 + 3] < alpha) continue;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x + 1);
      y1 = Math.max(y1, y + 1);
    }
  }
  if (x0 >= x1 || y0 >= y1) fail("E_PSD_LAYERS_INVALID");
  return { x: x0 + left, y: y0 + top, width: x1 - x0, height: y1 - y0 };
}

function crop(layer: PixelLayer, rect: Rect) {
  if (rect.width > 512 || rect.height > 512) fail("E_RECT_SIZE");
  if (rect.y < 0 || rect.y + rect.height > canvasSize) fail("E_RECT_BOUNDS");
  const { width, data } = layer.imageData;
  const x = rect.x - (layer.left ?? 0);
  const y = rect.y - (layer.top ?? 0);
  const pixels = new Uint8Array(rect.width * rect.height * 4);
  for (let row = 0; row < rect.height; row++) {
    const start = ((row + y) * width + x) * 4;
    pixels.set(data.subarray(start, start + rect.width * 4), row * rect.width * 4);
  }
  return { width: rect.width, height: rect.height, data: pixels };
}

function mesh(image: ReturnType<typeof crop>, rect: Rect, step: number) {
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
  return { vertices, triangles };
}

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  return crc;
});

function crc32(bytes: Uint8Array): number {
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
function filterScanlines({ width, height, data }: ReturnType<typeof crop>) {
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
  chunk.set(textEncoder.encode(type), 4);
  chunk.set(data, 8);
  view.setUint32(8 + data.length, crc32(chunk.subarray(4, 8 + data.length)));
  return chunk;
}

function encodeCanonicalPng(image: ReturnType<typeof crop>) {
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

function composite(preview: RgbaImage, rect: Rect, { data }: ReturnType<typeof crop>) {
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

function buildPackage(sourceLayers: Map<LayerName, PixelLayer>) {
  const layer = (name: LayerName) => sourceLayers.get(name)!;
  const whole = (name: LayerName) => bounds(layer(name), 0, canvasSize, 96);
  const face = whole("face");
  const neck = whole("neck");
  const mouth = whole("mouth");
  const nose = whole("nose");
  const faceX = face.x + face.width / 2;
  const splitX = Math.round((faceX + nose.x + nose.width / 2) / 2);
  const eyes: Partial<Record<"L" | "R", { lashLine: number[]; lashDrop: number }>> = {};
  const anchors = {
    face: [faceX, face.y + face.height * 0.52],
    neck: [neck.x + neck.width / 2, neck.y + neck.height * 0.72],
    mouth: [mouth.x + mouth.width / 2, mouth.y + mouth.height * 0.32],
    eyes
  };
  // Anatomical left is on screen right.
  const halves = [["L", splitX, canvasSize], ["R", 0, splitX]] as const;
  for (const [side, min, max] of halves) {
    const white = bounds(layer("eyewhite"), min, max, 96);
    const lash = bounds(layer("eyelash"), min, max, 96);
    const lashY = white.y + white.height * 0.66;
    eyes[side] = {
      lashLine: [white.x + white.width / 2, lashY],
      lashDrop: Math.max(0, lashY - (lash.y + lash.height * 0.38))
    };
  }

  const preview = { width: canvasSize, height: canvasSize, data: new Uint8ClampedArray(canvasSize ** 2 * 4) };
  const textures: LayeredRigPackageFile[] = [];
  const layers = SEE_THROUGH_PSD_LAYER_ORDER.flatMap((name) => {
    const isPaired = paired.has(name);
    const ranges = isPaired ? halves : [[null, 0, canvasSize]] as const;
    return ranges.map(([side, min, max]) => {
      const id = name.replaceAll(" ", "-") + (side ? `-${side}` : "");
      const rect = bounds(layer(name), min, max);
      const image = crop(layer(name), rect);
      const [headWeight, depth] = motion[name] ?? [0, 0];
      const texture = `${id}.png`;
      textures.push({ name: texture, bytes: encodeCanonicalPng(image) });
      composite(preview, rect, image);
      return { id, source: name, side, texture, rect, headWeight, depth, ...mesh(image, rect, isPaired || name === "mouth" ? 4 : 12) };
    });
  });

  const rig = { schemaVersion: 1, width: canvasSize, height: canvasSize, anchors, drawOrder: layers.map(({ id }) => id), layers };
  const rigJson = textEncoder.encode(JSON.stringify(rig));
  const files = [{ name: "rig.json", bytes: rigJson }, ...textures];
  const entries = files.map(({ name, bytes }) => ({ name, kind: "file" as const, byteLength: bytes.length, head: bytes.subarray(0, 33) }));
  const result = validateLayeredRigPackage({ entries, rigJson });
  if (!result.ok) fail(result.code);
  return { files, preview, partCount: layers.length };
}

async function computePackageHash(files: readonly LayeredRigPackageFile[]) {
  const preimage = concatenate([domainTag, ...files.flatMap(({ name, bytes }) => {
    const length = new Uint8Array(8);
    new DataView(length.buffer).setBigUint64(0, BigInt(bytes.length));
    return [textEncoder.encode(name + "\0"), length, bytes];
  })]);
  try {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", preimage);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch (error) {
    fail("E_PACKAGE_DIGEST", error);
  }
}

export async function importLayeredRigPsdBytes(input: ArrayBuffer | Uint8Array) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength > MAX_PSD_BYTES) fail("E_PSD_TOO_LARGE");
  // Check the header before decoding potentially oversized image data.
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 26 || header.getUint32(0) !== 0x38425053 || ![1, 2].includes(header.getUint16(4))) {
    fail("E_PSD_PARSE_FAILED");
  }
  if (header.getUint32(14) !== canvasSize || header.getUint32(18) !== canvasSize) fail("E_PSD_DIMENSIONS");
  let psd;
  try {
    const { initializeCanvas, readPsd } = await import("ag-psd");
    initializeCanvas(
      () => { throw new Error("PSD import only decodes pixel data."); },
      (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4), colorSpace: "srgb" })
    );
    psd = readPsd(bytes, {
      useImageData: true, skipCompositeImageData: true, skipThumbnail: true, throwForMissingFeatures: true
    });
  } catch (error) {
    fail("E_PSD_PARSE_FAILED", error);
  }
  const layers = getSourceLayers(psd.children);
  bakeAlpha(layers.values());
  const result = buildPackage(layers);
  const packageHash = await computePackageHash(result.files);
  return { ...result, packageId: `rig-${packageHash}`, packageHash };
}

export async function importLayeredRigPsdFile(file: File) {
  if (file.size > MAX_PSD_BYTES) fail("E_PSD_TOO_LARGE");
  let bytes;
  try {
    bytes = await file.arrayBuffer();
  } catch (error) {
    fail("E_PSD_INPUT_INVALID", error);
  }
  return importLayeredRigPsdBytes(bytes);
}

export function layeredRigPreviewDataUrl(preview: RgbaImage): string | undefined {
  if (typeof document === "undefined") return undefined;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = preview.width;
    canvas.height = preview.height;
    const context = canvas.getContext("2d");
    if (!context) return undefined;
    context.putImageData(new ImageData(preview.data, preview.width, preview.height), 0, 0);
    const uri = canvas.toDataURL("image/png");
    return uri === "data:," ? undefined : uri;
  } catch {
    return undefined;
  }
}

export async function createLayeredRigPackageZip(files: readonly LayeredRigPackageFile[]) {
  // Hash and write the same private copy even if the caller edits the input during the digest.
  if (files.length !== packageNames.length) fail("E_FS_UNEXPECTED_ENTRY");
  const snapshot = packageNames.map((name, index) => {
    const file = files[index];
    if (file?.name !== name) fail("E_FS_UNEXPECTED_ENTRY");
    return { name, bytes: new Uint8Array(file.bytes) };
  });
  const packageId = `rig-${await computePackageHash(snapshot)}`;
  const records: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  let directoryLength = 0;

  for (const { name, bytes } of snapshot) {
    const path = textEncoder.encode(`${packageId}/${name}`);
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
