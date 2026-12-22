import { sha256 } from "@noble/hashes/sha2.js";
import { encodeCanonicalLayeredRigPng } from "../domain/layeredRigPackageWriter";
import { anchorKeys, validateManualAnchors, type AnchorEditorDiagnostics, type AnchorIssue,
  type SingleImageManualAnchors } from "../domain/singleImageManualAnchors";
import { fromByteArray, toByteArray } from "base64-js";
import { generateLayeredRigFromSingleImage } from "../domain/singleImageLayeredRigGenerator";
import {
  checkLayeredRigOperation,
  collectLayeredRigRetainPackageIds,
  describeLayeredRigGenerationError,
  invalidLayeredRigResult,
  layeredRigGenerationError,
  normalizePreparedLayeredRigPackage,
  publishPreparedLayeredRigPackage,
  validateGeneratedLayeredRigZip,
  validateLayeredRigIllustration,
  type LayeredRigIllustration,
  type LayeredRigImportOutcome,
  type LayeredRigImportRequest,
  type LayeredRigPublicationDeps
} from "./layeredRigAssetWorkflow";
import {
  createMobileNativeSegmentationBackend,
  type MobileMlSegmentationModelManifest,
  type MobileNativeLayeredRigSegmentationBridge
} from "./mobileLayeredRigMlSegmentationBridge";

type GenerationPhase = "picking" | "generating" | "staging";

interface SingleImageLayeredRigDeps extends LayeredRigPublicationDeps {
  signal?: AbortSignal;
  pick(): Promise<unknown>;
  stage(zipBytes: Uint8Array, retainPackageIds: readonly string[]): Promise<unknown>;
  setPhase(phase: GenerationPhase): void;
  yieldToUi?(): Promise<void>;
  mlSegmentation?: {
    enabled: boolean;
    manifest?: MobileMlSegmentationModelManifest;
    bridge?: MobileNativeLayeredRigSegmentationBridge | null;
    timeoutMs?: number;
  };
}

const yieldToUi = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

type Preview = { width: number; height: number; uri: string };
const editableReasons = ["E_LANDMARKS_UNSUPPORTED", "E_PART_EVIDENCE", "E_MANUAL_ANCHORS_INVALID"] as const;

export interface AnchorEditorData {
  picked: LayeredRigIllustration;
  sourceSize: { width: number; height: number };
  preview: Preview | null;
  automaticAnchors: AnchorEditorDiagnostics["detectedAnchors"];
  issues: AnchorIssue[];
  reasonCodes: (typeof editableReasons[number])[];
}

export type SingleImageRequest = LayeredRigImportRequest & (
  | { mode?: "pick" }
  | { mode: "reuse"; picked: LayeredRigIllustration; manualAnchors: SingleImageManualAnchors; preview: Preview | null }
);
export type SingleImageOutcome = LayeredRigImportOutcome & { editor?: AnchorEditorData };

function createPreview(source: LayeredRigIllustration, pixels: Uint8Array): Preview | null {
  try {
    const scale = Math.min(1, 512 / Math.max(source.width, source.height));
    const width = Math.max(1, Math.round(source.width * scale));
    const height = Math.max(1, Math.round(source.height * scale));
    const size = width * height * 4;
    if (size > 1024 * 1024) return null;
    const data = scale === 1 ? pixels : new Uint8Array(size);
    if (scale < 1) {
      for (let y = 0; y < height; y++) {
        const row = Math.floor((y + 0.5) * source.height / height) * source.width;
        for (let x = 0; x < width; x++) {
          const offset = (row + Math.floor((x + 0.5) * source.width / width)) * 4;
          data.set(pixels.subarray(offset, offset + 4), (y * width + x) * 4);
        }
      }
    }
    const png = encodeCanonicalLayeredRigPng({ width, height, data });
    if (!png.length || png.length > 1.25 * 1024 * 1024) return null;
    return { width, height, uri: "data:image/png;base64," + fromByteArray(png) };
  } catch {
    return null;
  }
}

function diagnostics(value: AnchorEditorDiagnostics) {
  if (!value?.detectedAnchors || typeof value.detectedAnchors !== "object" || Array.isArray(value.detectedAnchors)) return;
  const automaticAnchors: AnchorEditorData["automaticAnchors"] = {};
  for (const key of anchorKeys) {
    const entry = value.detectedAnchors[key];
    if (!entry?.point) continue;
    const { provenance, evidence, point: { x, y } } = entry;
    if ((provenance === "semantic-detector" || provenance === "pixel-features") &&
        (evidence === "observed" || evidence === "proposal") &&
        Number.isFinite(x) && x >= 0 && x <= 1 && Number.isFinite(y) && y >= 0 && y <= 1) {
      automaticAnchors[key] = { provenance, evidence, point: { x, y } };
    }
  }
  const issues: AnchorIssue[] = [];
  for (const issue of Array.isArray(value.issues) ? value.issues : []) {
    if (!Array.isArray(issue?.keys) ||
        !["invalid-point", "eye-order", "mouth-order", "neck-order", "unsupported"].includes(issue.reason)) continue;
    const keys = anchorKeys.filter(key => issue.keys.includes(key));
    if (keys.length) issues.push({ keys, reason: issue.reason });
  }
  return { automaticAnchors, issues };
}

export const runSingleImageLayeredRigAssetWorkflow = async (
  deps: SingleImageLayeredRigDeps,
  request: SingleImageRequest
): Promise<SingleImageOutcome> => {
  const interruption = () => checkLayeredRigOperation(deps, request, deps.currentScene()) ??
    (deps.signal?.aborted ? { status: "cancelled" as const } : null);
  let editor: AnchorEditorData | undefined;
  try {
    const beforePick = interruption();
    if (beforePick) return beforePick;
    const reuse = request.mode === "reuse";
    const snapshot = reuse ? validateManualAnchors(request.manualAnchors) : undefined;
    if (!reuse) deps.setPhase("picking");
    const picked = reuse ? request.picked : await deps.pick();
    const afterPick = interruption();
    if (afterPick) return afterPick;
    if (!reuse && picked === null) return { status: "cancelled" };
    const image = validateLayeredRigIllustration(picked);
    deps.setPhase("generating");
    await (deps.yieldToUi ?? yieldToUi)();
    const beforeGenerate = interruption();
    if (beforeGenerate) return beforeGenerate;
    const { width, height, rgbaBase64 } = image;
    let data: Uint8Array;
    try {
      data = toByteArray(rgbaBase64);
    } catch {
      throw layeredRigGenerationError("E_IMAGE_DECODE_FAILED");
    }
    if (data.length !== width * height * 4) throw layeredRigGenerationError("E_IMAGE_DECODE_FAILED");
    editor = { picked: image, sourceSize: { width, height }, preview: reuse ? request.preview : createPreview(image, data),
      automaticAnchors: {}, issues: [], reasonCodes: [] };
    if (snapshot?.issues.length) {
      editor.reasonCodes = ["E_MANUAL_ANCHORS_INVALID"];
      editor.issues = snapshot.issues.map(({ keys, reason }) => ({ keys, reason }));
      throw layeredRigGenerationError("E_MANUAL_ANCHORS_INVALID");
    }

    const options: NonNullable<Parameters<typeof generateLayeredRigFromSingleImage>[1]> = {
      sha256, signal: deps.signal,
      ...(snapshot ? { manualAnchors: snapshot.anchors ?? {} } : {}),
      onAnchorDiagnostics(value) {
        const safe = diagnostics(value);
        if (safe && editor) editor = { ...editor, ...safe };
      }
    };
    if (deps.mlSegmentation?.enabled === true) {
      const nativeImageHandle = !reuse && typeof picked === "object" && picked !== null && "nativeImageHandle" in picked
        && typeof picked.nativeImageHandle === "string" && picked.nativeImageHandle.length > 0
        ? picked.nativeImageHandle : undefined;
      options.segmentationBackend = createMobileNativeSegmentationBackend({
        ...deps.mlSegmentation, nativeImageHandle, rgbaBase64,
        operationGeneration: request.generation,
        isCurrent: () => !interruption()
      });
    }
    const generated = await generateLayeredRigFromSingleImage({ width, height, data }, options)
      .catch(() => { throw layeredRigGenerationError("E_IMAGE_SYNTHESIS_FAILED"); });
    const afterGenerate = interruption();
    if (afterGenerate) return afterGenerate;
    if (!generated.ok || generated.grade !== "ready") {
      editor.reasonCodes = editableReasons.filter(code => generated.reasonCodes?.includes(code));
      if (editor.reasonCodes.includes("E_MANUAL_ANCHORS_INVALID")) throw layeredRigGenerationError("E_MANUAL_ANCHORS_INVALID");
      throw layeredRigGenerationError(generated.grade === "review" ? "E_RIG_GENERATION_REVIEW" : "E_RIG_GENERATION_BLOCKED");
    }
    let zip: Uint8Array;
    try {
      zip = await generated.createZip();
    } catch {
      throw layeredRigGenerationError("E_IMAGE_SYNTHESIS_FAILED");
    }
    const afterZip = interruption();
    if (afterZip) return afterZip;
    validateGeneratedLayeredRigZip(zip);
    deps.setPhase("staging");
    const beforeStage = interruption();
    if (beforeStage) return beforeStage;
    const retain = collectLayeredRigRetainPackageIds(deps.currentScenes(), deps.currentScene());
    const staged = await deps.stage(zip, retain);
    const afterStage = interruption();
    if (afterStage) return afterStage;
    const prepared = normalizePreparedLayeredRigPackage(staged);
    if (!prepared || prepared.packageHash !== generated.packageId) throw invalidLayeredRigResult();
    const result = publishPreparedLayeredRigPackage(deps, request, prepared);
    return result.status === "applied" ? { ...result, editor } : result;
  } catch (error) {
    return interruption() ?? { status: "failed", error: describeLayeredRigGenerationError(error), ...(editor && { editor }) };
  }
};
