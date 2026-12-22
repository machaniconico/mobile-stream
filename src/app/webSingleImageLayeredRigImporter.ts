import { inspectLayeredRigPackage, type LayeredRigPreviewAsset } from "./webLayeredRigPreviewAsset";
import { createLayeredRigPackageZip, type LayeredRigPackageFile, type LayeredRigPreviewImage } from "../domain/layeredRigPackageWriter";
import type { SingleImageLayeredRigGenerationReasonCode } from "../domain/singleImageLayeredRigGenerator";
import {
  SINGLE_IMAGE_RIG_MAX_DECODED_PIXELS as maxPixels,
  SINGLE_IMAGE_RIG_MAX_DIMENSION as maxDimension,
  type SingleImageRigReasonCode
} from "../domain/singleImageLayeredRigSegmentation";
import type { AvatarIllustrationLandmarkAnalysis } from "../domain/scene";
import { layeredRigPreviewDataUrl } from "./webLayeredRigPsdImporter";
import type {
  SingleImageLayeredRigDiagnostics,
  SingleImageLayeredRigSynthesis,
  SingleImageLayeredRigSynthesisRequest
} from "./webSingleImageLayeredRigWorker";

export type { SingleImageLayeredRigDiagnostics } from "./webSingleImageLayeredRigWorker";

export const MAX_SINGLE_IMAGE_BYTES = 16 * 1024 * 1024;

type AdapterReasonCode =
  | "E_IMAGE_TOO_LARGE" | "E_IMAGE_FORMAT" | "E_IMAGE_DECODE_FAILED" | "E_IMAGE_SYNTHESIS_FAILED";
export type SingleImageLayeredRigImportReasonCode = SingleImageLayeredRigGenerationReasonCode | AdapterReasonCode;

type SourcePreview = { blob: Blob; width: number; height: number };
export type SingleImageLayeredRigImportResult = { sourcePreview?: SourcePreview } & (
  | (LayeredRigPreviewAsset & {
      ok: true;
      packageId: string;
      packageHash: string;
      files: LayeredRigPackageFile[];
      preview: LayeredRigPreviewImage;
      previewUri?: string;
      zip: Uint8Array<ArrayBuffer>;
      diagnostics: SingleImageLayeredRigDiagnostics;
    })
  | {
      ok: false;
      grade: "review" | "blocked";
      message: string;
      reasonCodes: SingleImageLayeredRigImportReasonCode[];
      previewUri?: string;
      diagnostics: SingleImageLayeredRigDiagnostics;
    });

export type SingleImageLayeredRigImportOptions = Pick<SingleImageLayeredRigSynthesisRequest,
  "manualAnchors" | "includeAnchorEditorData"> & {
  signal?: AbortSignal;
  mlForegroundMatting?: SingleImageLayeredRigSynthesisRequest["mlForegroundMatting"];
  /** Optional semantic face detector. Returned points are fractions of the decoded image. */
  detectLandmarks?(
    canvas: HTMLCanvasElement,
    width: number,
    height: number
  ): Promise<AvatarIllustrationLandmarkAnalysis | null | undefined>;
};

const budgetMessage = "パーツの大きさや複雑さが上限を超えました。余白を詰めるか、描き込みの少ない画像でお試しください。";
const writerMessage = "この画像からパッケージを作成できませんでした。別の画像でお試しください。";

const messages: Record<SingleImageRigReasonCode | AdapterReasonCode, string> &
  Partial<Record<SingleImageLayeredRigGenerationReasonCode, string>> = {
  E_MANUAL_ANCHORS_INVALID: "目・口・首の位置と並び順を確認してください。",
  E_IMAGE_TOO_LARGE: "画像ファイルは16 MiB以下にしてください。",
  E_IMAGE_FORMAT: "PNG・WebP・JPEGの画像を選んでください。",
  E_IMAGE_DECODE_FAILED: "画像を読み込めませんでした。ファイルが壊れていないか確認してください。",
  E_IMAGE_SYNTHESIS_FAILED: "生成の途中で停止しました。もう一度お試しください。",
  E_ILLUSTRATION_DIMENSIONS: "画像は一辺4096 px以内、全体で約838万画素（2896 × 2896 px程度）以内にしてください。",
  E_ILLUSTRATION_INPUT_INVALID: "画像のデータを読み取れませんでした。別の形式で保存し直してください。",
  E_ILLUSTRATION_EMPTY: "キャラクターが見つかりませんでした。人物がはっきり描かれた画像を選んでください。",
  E_FOREGROUND_AMBIGUOUS: "背景とキャラクターを区別できませんでした。背景を透過するか、単色にしてください。",
  E_LANDMARKS_UNSUPPORTED: "両目と口の位置を特定できませんでした。正面向きで両目が開いた、1人の立ち絵を選んでください。",
  E_PART_EVIDENCE: "髪・顔・首などの境目を判別できませんでした。輪郭と配色の違いがはっきりしたイラストを選んでください。",
  E_OCCLUSION_UNSUPPORTED: "前髪や顔パーツの裏側を補完できませんでした。首元が見え、顔が隠れすぎていない画像を選んでください。",
  E_SOURCE_FIDELITY: "分割したパーツで元の絵を十分に再現できませんでした。線と塗りがはっきりした画像を選んでください。",
  E_ANCHOR_NECK_FACE: "首の位置を顔より下に特定できませんでした。首元が見える画像を選んでください。",
  E_PACKAGE_DIGEST: "パッケージを検証できませんでした。HTTPSまたはlocalhostでStudioを開いてください。",
  E_RIG_BUDGET: budgetMessage,
  E_RECT_SIZE: budgetMessage,
  E_TEXELS_TOTAL: budgetMessage,
  E_JSON_TOO_LARGE: budgetMessage,
  E_PNG_TOO_LARGE: budgetMessage,
  E_PNG_TOTAL_TOO_LARGE: budgetMessage,
  E_VERTEX_COUNT: budgetMessage,
  E_VERTEX_TOTAL: budgetMessage,
  E_TRIANGLE_COUNT: budgetMessage,
  E_TRIANGLE_TOTAL: budgetMessage
};

const warningMessages: Record<string, string> = {
  "Low visible mask confidence": "一部パーツの判別の確度が低めです。"
};
const localize = (diagnostics: SingleImageLayeredRigDiagnostics): SingleImageLayeredRigDiagnostics => ({
  ...diagnostics,
  warnings: diagnostics.warnings.map((warning) => warningMessages[warning] ?? "生成結果に確認が必要な点があります。")
});

export function getSingleImageLayeredRigErrorMessage(code: SingleImageLayeredRigImportReasonCode | undefined): string {
  if (!code) {
    return "パーツを十分な確度で判別できなかったため、適用を見送りました。輪郭と配色がはっきりした正面向きの立ち絵をお試しください。";
  }
  return messages[code] ?? writerMessage;
}

function rejected(code: SingleImageLayeredRigImportReasonCode): SingleImageLayeredRigImportResult {
  return {
    ok: false,
    grade: "blocked",
    message: getSingleImageLayeredRigErrorMessage(code),
    reasonCodes: [code],
    diagnostics: { grade: "blocked", partCount: 0, warnings: [] }
  };
}

const abortError = () => new DOMException("Single image layered rig generation was cancelled.", "AbortError");

function throwIfAborted(signal: AbortSignal | undefined) {
  if (signal?.aborted) throw abortError();
}

/** Reads the encoded size so an oversized image is refused before the browser allocates its pixels. */
export function readSingleImageSize(bytes: Uint8Array): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (offset: number, value: string) =>
    offset + value.length <= bytes.length && [...value].every((char, i) => bytes[offset + i] === char.charCodeAt(0));

  if (bytes.length >= 24 && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a && text(12, "IHDR")) {
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (bytes.length >= 30 && text(0, "RIFF") && text(8, "WEBP")) {
    const uint24 = (offset: number) => view.getUint16(offset, true) | (bytes[offset + 2] << 16);
    if (text(12, "VP8X")) return { width: uint24(24) + 1, height: uint24(27) + 1 };
    if (text(12, "VP8 ")) {
      return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    }
    if (text(12, "VP8L") && bytes[20] === 0x2f) {
      const bits = view.getUint32(21, true);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    return null;
  }
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  for (let offset = 2; offset + 9 <= bytes.length;) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1];
    if (marker === 0xff) offset++;
    else if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) offset += 2;
    else if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { width: view.getUint16(offset + 7), height: view.getUint16(offset + 5) };
    } else offset += 2 + view.getUint16(offset + 2);
  }
  return null;
}

const oversized = ({ width, height }: { width: number; height: number }) =>
  width > maxDimension || height > maxDimension || width * height > maxPixels;

async function decodeImage(file: File, signal?: AbortSignal) {
  // "from-image" applies EXIF orientation once; the detector and the generator then share these pixels.
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    throwIfAborted(signal);
    const { width, height } = bitmap;
    if (oversized(bitmap)) return "E_ILLUSTRATION_DIMENSIONS" as const;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return "E_IMAGE_DECODE_FAILED" as const;
    context.drawImage(bitmap, 0, 0);
    return { canvas, width, height, data: context.getImageData(0, 0, width, height).data };
  } finally {
    bitmap.close();
  }
}

/** Settles as soon as the signal aborts, even if the wrapped work cannot be interrupted. */
function abortable<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return work;
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortError());
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
    void work.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

async function sourcePreviewFor(canvas: HTMLCanvasElement): Promise<SourcePreview | undefined> {
  const { width, height } = canvas;
  const scale = Math.min(1, 1024 / Math.max(width, height));
  const preview = document.createElement("canvas");
  preview.width = Math.max(1, Math.round(width * scale));
  preview.height = Math.max(1, Math.round(height * scale));
  const context = preview.getContext("2d");
  if (!context || !preview.toBlob) return;
  context.drawImage(canvas, 0, 0, preview.width, preview.height);
  const blob = await new Promise<Blob | null>(resolve => preview.toBlob(resolve));
  if (blob) return { blob, width, height };
}

function createWorker(): Worker | null {
  if (typeof Worker !== "function") return null;
  try {
    return new Worker(new URL("./webSingleImageLayeredRigWorker.ts", import.meta.url), { type: "module" });
  } catch {
    return null;
  }
}

async function synthesize(
  request: SingleImageLayeredRigSynthesisRequest,
  signal: AbortSignal | undefined
): Promise<SingleImageLayeredRigSynthesis> {
  const worker = createWorker();
  if (!worker) {
    const { synthesizeSingleImageLayeredRig } = await abortable(import("./webSingleImageLayeredRigWorker"), signal);
    throwIfAborted(signal);
    const { mlForegroundMatting: _ml, ...rules } = request;
    return abortable(synthesizeSingleImageLayeredRig(rules, signal), signal);
  }
  try {
    return await abortable(new Promise<SingleImageLayeredRigSynthesis>((resolve, reject) => {
      const fail = () => reject(new Error("Single image layered rig worker failed."));
      worker.onmessage = ({ data }: MessageEvent<SingleImageLayeredRigSynthesis | null>) => data ? resolve(data) : fail();
      worker.onerror = fail;
      worker.onmessageerror = fail;
      worker.postMessage(request, [request.data.buffer]);
    }), signal);
  } finally {
    // Terminating is also what stops the CPU work of a cancelled job.
    worker.terminate();
  }
}

/**
 * Turns one local illustration into a v1 package. Every expected failure resolves to `ok: false`
 * with an operator message; only cancellation rejects (AbortError).
 */
export async function importSingleImageLayeredRigFile(
  file: File,
  { signal, detectLandmarks, mlForegroundMatting, manualAnchors, includeAnchorEditorData }: SingleImageLayeredRigImportOptions = {}
): Promise<SingleImageLayeredRigImportResult> {
  throwIfAborted(signal);
  if (file.size > MAX_SINGLE_IMAGE_BYTES) return rejected("E_IMAGE_TOO_LARGE");

  let decoded;
  try {
    const size = readSingleImageSize(new Uint8Array(await abortable(file.arrayBuffer(), signal)));
    throwIfAborted(signal);
    if (!size) return rejected("E_IMAGE_FORMAT");
    if (oversized(size)) return rejected("E_ILLUSTRATION_DIMENSIONS");
    decoded = await abortable(decodeImage(file, signal), signal);
  } catch {
    throwIfAborted(signal);
    return rejected("E_IMAGE_DECODE_FAILED");
  }
  throwIfAborted(signal);
  if (typeof decoded === "string") return rejected(decoded);

  const { canvas, width, height, data } = decoded;
  let sourcePreview: SourcePreview | undefined;
  if (includeAnchorEditorData) {
    try { sourcePreview = await abortable(sourcePreviewFor(canvas), signal); }
    catch { throwIfAborted(signal); }
    throwIfAborted(signal);
  }
  const extra = sourcePreview ? { sourcePreview } : {};
  let detectorAnalysis: AvatarIllustrationLandmarkAnalysis | null = null;
  if (detectLandmarks) {
    try {
      detectorAnalysis = (await abortable(detectLandmarks(canvas, width, height), signal)) ?? null;
    } catch {
      // The detector is only a proposal; the generator also reads landmarks from the pixels.
      throwIfAborted(signal);
    }
  }

  try {
    throwIfAborted(signal);
    const request: SingleImageLayeredRigSynthesisRequest = { width, height, data, detectorAnalysis };
    if (manualAnchors !== undefined) request.manualAnchors = manualAnchors;
    if (includeAnchorEditorData) request.includeAnchorEditorData = true;
    if (mlForegroundMatting !== undefined) request.mlForegroundMatting = mlForegroundMatting;
    const result = await synthesize(request, signal);
    throwIfAborted(signal);
    const previewUri = result.preview ? layeredRigPreviewDataUrl(result.preview) : undefined;
    const diagnostics = localize(result.diagnostics);
    if (!result.ok) {
      const { grade, reasonCodes } = result;
      const message = getSingleImageLayeredRigErrorMessage(reasonCodes[0]);
      return { ...extra, ok: false, grade, message, reasonCodes, previewUri, diagnostics };
    }
    const { packageHash, files, preview } = result;
    const zip = await abortable(createLayeredRigPackageZip(files), signal);
    throwIfAborted(signal);
    return { ...extra, ...inspectLayeredRigPackage(files), ok: true, packageId: `rig-${packageHash}`, packageHash, files, preview, previewUri, zip, diagnostics };
  } catch (error) {
    throwIfAborted(signal);
    return { ...extra, ...rejected(
      (error as { code?: unknown })?.code === "E_PACKAGE_DIGEST" ? "E_PACKAGE_DIGEST" : "E_IMAGE_SYNTHESIS_FAILED"
    ) };
  }
}
