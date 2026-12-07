import {
  applyInferredAvatarIllustrationRig,
  updateSource,
  type AvatarIllustrationRig,
  type AvatarIllustrationRigInferenceInput,
  type SceneDocument,
  type SceneSource
} from "../domain/scene";

export type StillImageRigInferenceInput = Pick<
  AvatarIllustrationRigInferenceInput,
  "imageAspectRatio" | "imageAnalysis" | "landmarkAnalysis"
>;

export type StillImageAssetWorkflowStatus = "applied" | "invalid-uri" | "no-evidence" | "stale";
export type StillImageRigApplyStatus = "applied" | "no-evidence" | "not-applicable" | "stale";

export interface StillImageAssetWorkflowResult {
  scene: SceneDocument;
  status: StillImageAssetWorkflowStatus;
  rigApplied: boolean;
  rigStatus: StillImageRigApplyStatus;
}

export const hasStillImageRigInferenceEvidence = (input: StillImageRigInferenceInput): boolean =>
  Boolean(input.imageAnalysis || input.landmarkAnalysis) ||
  (Number.isFinite(input.imageAspectRatio) && (input.imageAspectRatio ?? 0) > 0);

const stillImageUri = (source: SceneSource | undefined): string | null => {
  if (source?.kind === "pngtuber") {
    return source.imageUri;
  }
  if (source?.kind === "image") {
    return source.uri;
  }
  return null;
};

const avatarIllustrationRigKeys = [
  "deformationMode",
  "meshColumns",
  "meshRows",
  "faceCenterX",
  "faceCenterY",
  "faceRange",
  "hairLineY",
  "shoulderLineY",
  "leftEyeX",
  "rightEyeX",
  "eyeLineY",
  "mouthCenterX",
  "mouthLineY",
  "sliceCount"
] as const satisfies readonly (keyof AvatarIllustrationRig)[];

const avatarIllustrationRigMatches = (
  current: AvatarIllustrationRig,
  expected: Readonly<AvatarIllustrationRig> | undefined
): boolean => !expected || avatarIllustrationRigKeys.every((key) => Object.is(current[key], expected[key]));

export const applyPreparedStillImageAssetIfCurrent = (
  scene: SceneDocument,
  sourceId: string,
  expectedSceneId: string,
  expectedUri: string,
  preparedUri: string,
  rigInput: StillImageRigInferenceInput = {},
  expectedRig?: Readonly<AvatarIllustrationRig>
): StillImageAssetWorkflowResult => {
  const nextUri = preparedUri.trim();
  if (!nextUri) {
    return { scene, status: "invalid-uri", rigApplied: false, rigStatus: "not-applicable" };
  }

  const source = scene.sources.find((candidate) => candidate.id === sourceId);
  if (scene.id !== expectedSceneId || stillImageUri(source) !== expectedUri) {
    return { scene, status: "stale", rigApplied: false, rigStatus: "stale" };
  }

  let nextScene = updateSource(scene, sourceId, (candidate) => {
    if (candidate.kind === "pngtuber") {
      return { ...candidate, imageUri: nextUri };
    }
    if (candidate.kind === "image") {
      return { ...candidate, uri: nextUri };
    }
    return candidate;
  });
  const hasRigEvidence = source?.kind === "pngtuber" && hasStillImageRigInferenceEvidence(rigInput);
  const rigApplied = Boolean(
    hasRigEvidence && source?.kind === "pngtuber" && avatarIllustrationRigMatches(source.illustrationRig, expectedRig)
  );
  if (rigApplied) {
    nextScene = applyInferredAvatarIllustrationRig(nextScene, sourceId, {}, rigInput);
  }
  const rigStatus: StillImageRigApplyStatus =
    source?.kind !== "pngtuber"
      ? "not-applicable"
      : !hasRigEvidence
        ? "no-evidence"
        : rigApplied
          ? "applied"
          : "stale";
  return { scene: nextScene, status: "applied", rigApplied, rigStatus };
};

export const applyStillImageAutoRigIfCurrent = (
  scene: SceneDocument,
  sourceId: string,
  expectedSceneId: string,
  expectedUri: string,
  rigInput: StillImageRigInferenceInput,
  expectedRig?: Readonly<AvatarIllustrationRig>
): StillImageAssetWorkflowResult => {
  const source = scene.sources.find((candidate) => candidate.id === sourceId);
  if (
    scene.id !== expectedSceneId ||
    source?.kind !== "pngtuber" ||
    source.imageUri !== expectedUri ||
    !avatarIllustrationRigMatches(source.illustrationRig, expectedRig)
  ) {
    return { scene, status: "stale", rigApplied: false, rigStatus: "stale" };
  }
  if (!hasStillImageRigInferenceEvidence(rigInput)) {
    return { scene, status: "no-evidence", rigApplied: false, rigStatus: "no-evidence" };
  }
  return {
    scene: applyInferredAvatarIllustrationRig(scene, sourceId, {}, rigInput),
    status: "applied",
    rigApplied: true,
    rigStatus: "applied"
  };
};
