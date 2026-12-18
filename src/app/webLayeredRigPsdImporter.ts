import { inspectLayeredRigPackage } from "./webLayeredRigPreviewAsset";
import type { Layer, PixelData } from "ag-psd";
import { LAYERED_RIG_ERROR_CODES } from "../domain/layeredRigPackageContract";
import {
  buildLayeredRigPackage,
  computeLayeredRigPackageHash,
  LAYERED_RIG_CANVAS_SIZE as canvasSize,
  LAYERED_RIG_DEFAULT_MOTION,
  type LayeredRigAnchors,
  type LayeredRigPreparedPart,
  type LayeredRigPreviewImage,
  type LayeredRigRect
} from "../domain/layeredRigPackageWriter";

export { createLayeredRigPackageZip, type LayeredRigPackageFile } from "../domain/layeredRigPackageWriter";

export const MAX_PSD_BYTES = 64 * 1024 * 1024;

export const SEE_THROUGH_PSD_LAYER_ORDER = Object.freeze([
  "back hair", "legwear", "objects", "bottomwear", "topwear", "neck",
  "handwear", "ears", "face", "nose", "mouth", "eyewhite", "irides",
  "eyebrow", "eyelash", "front hair"
] as const);

type LayerName = (typeof SEE_THROUGH_PSD_LAYER_ORDER)[number];
type PixelLayer = Layer & { imageData: PixelData };
type PackageErrorCode = (typeof LAYERED_RIG_ERROR_CODES)[number];
type ErrorCode = PackageErrorCode |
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

const paired = new Set<LayerName>(["eyewhite", "irides", "eyebrow", "eyelash"]);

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

// Match the PSD-specific alpha baking and part geometry in scripts/import-layered-rig-psd.mjs.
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

function bounds(layer: PixelLayer, minX: number, maxX: number, alpha = 1): LayeredRigRect {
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

function crop(layer: PixelLayer, rect: LayeredRigRect) {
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

function preparePackage(sourceLayers: Map<LayerName, PixelLayer>) {
  const layer = (name: LayerName) => sourceLayers.get(name)!;
  const whole = (name: LayerName) => bounds(layer(name), 0, canvasSize, 96);
  const face = whole("face");
  const neck = whole("neck");
  const mouth = whole("mouth");
  const nose = whole("nose");
  const faceX = face.x + face.width / 2;
  const splitX = Math.round((faceX + nose.x + nose.width / 2) / 2);
  // Anatomical left is on screen right.
  const halves = [["L", splitX, canvasSize], ["R", 0, splitX]] as const;
  const eye = ([, min, max]: (typeof halves)[number]) => {
    const white = bounds(layer("eyewhite"), min, max, 96);
    const lash = bounds(layer("eyelash"), min, max, 96);
    const lashY = white.y + white.height * 0.66;
    return {
      lashLine: [white.x + white.width / 2, lashY] as const,
      lashDrop: Math.max(0, lashY - (lash.y + lash.height * 0.38))
    };
  };
  const anchors: LayeredRigAnchors = {
    face: [faceX, face.y + face.height * 0.52],
    neck: [neck.x + neck.width / 2, neck.y + neck.height * 0.72],
    mouth: [mouth.x + mouth.width / 2, mouth.y + mouth.height * 0.32],
    eyes: { L: eye(halves[0]), R: eye(halves[1]) }
  };

  const parts = SEE_THROUGH_PSD_LAYER_ORDER.flatMap((name): LayeredRigPreparedPart[] => {
    const isPaired = paired.has(name);
    const ranges = isPaired ? halves : [[null, 0, canvasSize]] as const;
    return ranges.map(([side, min, max]) => {
      const id = name.replaceAll(" ", "-") + (side ? `-${side}` : "");
      const rect = bounds(layer(name), min, max);
      const image = crop(layer(name), rect);
      const [headWeight, depth] = LAYERED_RIG_DEFAULT_MOTION[name] ?? [0, 0];
      return { id, source: name, side, rect, image, headWeight, depth, meshStep: isPaired || name === "mouth" ? 4 : 12 };
    });
  });
  return { anchors, parts };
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
  const prepared = preparePackage(layers);
  try {
    const result = buildLayeredRigPackage(prepared);
    const packageHash = await computeLayeredRigPackageHash(result.files);
    return { ...result, ...inspectLayeredRigPackage(result.files), packageId: `rig-${packageHash}`, packageHash };
  } catch (error) {
    if (error instanceof Error && "code" in error && LAYERED_RIG_ERROR_CODES.includes(error.code as PackageErrorCode)) {
      fail(error.code as PackageErrorCode);
    }
    throw error;
  }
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

export function layeredRigPreviewDataUrl(preview: LayeredRigPreviewImage): string | undefined {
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
