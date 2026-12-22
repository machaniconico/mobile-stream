import type { AnchorEditorDiagnostics, SingleImageManualAnchors } from "../domain/singleImageManualAnchors";
import { LAYERED_RIG_LAYER_IDS } from "../domain/layeredRigPackageContract";
import {
  generateLayeredRigFromSingleImage,
  type SingleImageLayeredRigGenerationReasonCode
} from "../domain/singleImageLayeredRigGenerator";
import type { LayeredRigPackageFile, LayeredRigPreviewImage } from "../domain/layeredRigPackageWriter";
import type { AvatarIllustrationLandmarkAnalysis } from "../domain/scene";
import { SINGLE_IMAGE_RIG_CANVAS_SIZE as canvasSize } from "../domain/singleImageLayeredRigSegmentation";
import type { WebOrtForegroundModelManifest } from "./webLayeredRigOrtMattingBackend";

export type SingleImageLayeredRigSynthesisRequest = {
  width: number;
  height: number;
  data: Uint8ClampedArray<ArrayBuffer>;
  manualAnchors?: SingleImageManualAnchors | null;
  includeAnchorEditorData?: boolean;
  detectorAnalysis?: AvatarIllustrationLandmarkAnalysis | null;
  mlForegroundMatting?: {
    enabled: true;
    manifest: WebOrtForegroundModelManifest;
    preferWebGpu?: boolean;
    downloadTimeoutMs?: number;
    timeoutMs?: number;
  } | null;
};

export type SingleImageLayeredRigDiagnostics = {
  grade: "ready" | "review" | "blocked";
  anchorEditor?: AnchorEditorDiagnostics;
  partCount: number;
  parts?: {
    id: typeof LAYERED_RIG_LAYER_IDS[number];
    observedPixels: number;
    absentOptional: boolean;
    confidence: number;
    reconstructedPixels?: number;
  }[];
  reconstructedPixelsTotal?: number;
  medianRgbError?: number;
  p95RgbError?: number;
  downfitAttempts?: number;
  segmentationBackend?: "rules" | "ort-webgpu" | "ort-wasm" | "ort-fallback-rules";
  mlFallbackReason?: string;
  warnings: string[];
};

/** The structured-cloneable part of the generator result. */
export type SingleImageLayeredRigSynthesis =
  | {
      ok: true;
      packageHash: string;
      files: LayeredRigPackageFile[];
      preview: LayeredRigPreviewImage;
      diagnostics: SingleImageLayeredRigDiagnostics;
    }
  | {
      ok: false;
      grade: "review" | "blocked";
      reasonCodes: SingleImageLayeredRigGenerationReasonCode[];
      preview?: LayeredRigPreviewImage;
      diagnostics: SingleImageLayeredRigDiagnostics;
    };

export async function synthesizeSingleImageLayeredRig(
  { width, height, data, detectorAnalysis, mlForegroundMatting, manualAnchors, includeAnchorEditorData }: SingleImageLayeredRigSynthesisRequest,
  signal?: AbortSignal
): Promise<SingleImageLayeredRigSynthesis> {
  signal?.throwIfAborted();
  let backend: ReturnType<typeof import("./webLayeredRigOrtMattingBackend").createWebOrtForegroundMattingBackend> | undefined;
  let mlFallbackReason: string | undefined;
  const useMl = mlForegroundMatting?.enabled === true;
  if (useMl) {
    try {
      const { createWebOrtForegroundMattingBackend } = await import("./webLayeredRigOrtMattingBackend");
      signal?.throwIfAborted();
      const { manifest, preferWebGpu, downloadTimeoutMs, timeoutMs } = mlForegroundMatting;
      backend = createWebOrtForegroundMattingBackend({ enabled: true, manifest, preferWebGpu, downloadTimeoutMs, timeoutMs });
    } catch {
      signal?.throwIfAborted();
      mlFallbackReason = "backend-load-failed";
    }
  }
  let anchorEditor: AnchorEditorDiagnostics | undefined;
  const result = await generateLayeredRigFromSingleImage({ width, height, data }, {
    manualAnchors, onAnchorDiagnostics: includeAnchorEditorData ? data => { anchorEditor = data; } : undefined,
    detectorAnalysis, segmentationBackend: backend, signal
  });
  signal?.throwIfAborted();
  const provider = backend?.lastProvider;
  const segmentationBackend = provider ? `ort-${provider}` as const : useMl ? "ort-fallback-rules" : "rules";
  const fallbackReason = mlFallbackReason ?? backend?.lastFallbackReason;
  const reconstruction = result.ok ? result.reconstruction : result.diagnostics.reconstruction;
  const fidelity = result.ok ? result.fidelity : result.diagnostics.fidelity;
  const { segmentation } = result;
  const diagnostics: SingleImageLayeredRigDiagnostics = {
    ...(anchorEditor && { anchorEditor }),
    grade: result.grade,
    partCount: result.ok ? result.partCount : 0,
    parts: segmentation.ok ? LAYERED_RIG_LAYER_IDS.map(id => {
      const { observedPixels, absentOptional, confidence } = segmentation.partMasks[id];
      return { id, observedPixels, absentOptional, confidence,
        reconstructedPixels: reconstruction?.reconstructionMeasured ? reconstruction.reconstructedPixels[id] : undefined };
    }) : undefined,
    reconstructedPixelsTotal: reconstruction?.reconstructionMeasured
      ? Object.values(reconstruction.reconstructedPixels).reduce((sum, count) => sum + count, 0)
      : undefined,
    medianRgbError: fidelity?.medianRgbError,
    p95RgbError: fidelity?.p95RgbError,
    downfitAttempts: reconstruction?.downfitAttempts,
    segmentationBackend,
    ...(fallbackReason === undefined ? {} : { mlFallbackReason: fallbackReason }),
    warnings: [...result.segmentation.diagnostics.warnings]
  };
  if (result.ok) {
    return { ok: true, packageHash: result.packageId, files: result.files, preview: result.preview, diagnostics };
  }
  // A rejected image still shows what the analysis saw, when segmentation got that far.
  const preview = result.segmentation.ok
    ? {
        width: canvasSize,
        height: canvasSize,
        data: result.segmentation.canvasRgba as Uint8ClampedArray<ArrayBuffer>
      }
    : undefined;
  return { ok: false, grade: result.grade, reasonCodes: result.reasonCodes, preview, diagnostics };
}

type WorkerScope = {
  onmessage: ((event: MessageEvent<SingleImageLayeredRigSynthesisRequest>) => void) | null;
  postMessage(message: unknown, options?: { transfer: ArrayBuffer[] }): void;
};

// The main thread also imports this module (fallback without Worker), so only a real worker listens.
if (typeof document === "undefined" && "WorkerGlobalScope" in globalThis) {
  const scope = globalThis as unknown as WorkerScope;
  scope.onmessage = ({ data }) => {
    void synthesizeSingleImageLayeredRig(data)
      .then((result) => {
        const views = [result.preview?.data, ...(result.ok ? result.files.map((file) => file.bytes) : [])];
        const transfer = [...new Set(views.flatMap((view) => (view ? [view.buffer] : [])))];
        scope.postMessage(result, { transfer });
      })
      // An async failure never reaches worker.onerror; null tells the importer to report it.
      .catch(() => scope.postMessage(null));
  };
}
