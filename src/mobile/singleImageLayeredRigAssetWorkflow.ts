import { sha256 } from "@noble/hashes/sha2.js";
import { toByteArray } from "base64-js";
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

const generateZip = async (
  picked: ReturnType<typeof validateLayeredRigIllustration>,
  options: Parameters<typeof generateLayeredRigFromSingleImage>[1]
) => {
  const { width, height, rgbaBase64 } = picked;
  let data: Uint8Array;
  try {
    data = toByteArray(rgbaBase64);
  } catch {
    throw layeredRigGenerationError("E_IMAGE_DECODE_FAILED");
  }
  if (data.length !== width * height * 4) throw layeredRigGenerationError("E_IMAGE_DECODE_FAILED");

  let generated: Awaited<ReturnType<typeof generateLayeredRigFromSingleImage>>;
  try {
    generated = await generateLayeredRigFromSingleImage({ width, height, data }, options);
  } catch {
    throw layeredRigGenerationError("E_IMAGE_SYNTHESIS_FAILED");
  }
  if (generated.ok !== true || generated.grade !== "ready") {
    const { grade } = generated;
    throw layeredRigGenerationError(grade === "review" ? "E_RIG_GENERATION_REVIEW" : "E_RIG_GENERATION_BLOCKED");
  }

  let zip: Uint8Array;
  try {
    zip = await generated.createZip();
  } catch {
    throw layeredRigGenerationError("E_IMAGE_SYNTHESIS_FAILED");
  }
  validateGeneratedLayeredRigZip(zip);
  return { zip, hash: generated.packageId };
};

export const runSingleImageLayeredRigAssetWorkflow = async (
  deps: SingleImageLayeredRigDeps,
  request: LayeredRigImportRequest
): Promise<LayeredRigImportOutcome> => {
  const interruption = () => checkLayeredRigOperation(deps, request, deps.currentScene());
  try {
    const beforePick = interruption();
    if (beforePick) return beforePick;
    deps.setPhase("picking");
    const picked = await deps.pick();
    const afterPick = interruption();
    if (afterPick) return afterPick;
    if (picked === null) return { status: "cancelled" };
    const image = validateLayeredRigIllustration(picked);

    deps.setPhase("generating");
    await (deps.yieldToUi ?? yieldToUi)();
    const beforeGenerate = interruption();
    if (beforeGenerate) return beforeGenerate;
    let options: Parameters<typeof generateLayeredRigFromSingleImage>[1] = { sha256 };
    if (deps.mlSegmentation?.enabled === true) {
      const nativeImageHandle = typeof picked === "object" && picked !== null && "nativeImageHandle" in picked
        && typeof picked.nativeImageHandle === "string" && picked.nativeImageHandle.length > 0
        ? picked.nativeImageHandle : undefined;
      options = { sha256, segmentationBackend: createMobileNativeSegmentationBackend({
        ...deps.mlSegmentation,
        nativeImageHandle,
        rgbaBase64: image.rgbaBase64,
        operationGeneration: request.generation,
        isCurrent: () => deps.isCurrent(request.generation)
      }) };
    }
    const { zip, hash } = await generateZip(image, options);

    const afterGenerate = interruption();
    if (afterGenerate) return afterGenerate;
    deps.setPhase("staging");
    const scene = deps.currentScene();
    const beforeStage = checkLayeredRigOperation(deps, request, scene);
    if (beforeStage) return beforeStage;
    const retain = collectLayeredRigRetainPackageIds(deps.currentScenes(), scene);
    const staged = await deps.stage(zip, retain);
    const afterStage = interruption();
    if (afterStage) return afterStage;
    const prepared = normalizePreparedLayeredRigPackage(staged);
    if (!prepared || prepared.packageHash !== hash) throw invalidLayeredRigResult();
    return publishPreparedLayeredRigPackage(deps, request, prepared);
  } catch (error) {
    return interruption() ?? { status: "failed", error: describeLayeredRigGenerationError(error) };
  }
};
