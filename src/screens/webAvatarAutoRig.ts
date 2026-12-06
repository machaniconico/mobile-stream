import { flushSync } from "react-dom";
import type { AvatarIllustrationRig, AvatarIllustrationRigInferenceInput, SceneDocument } from "../domain/scene";
import { applyStillImageAutoRigIfCurrent } from "../mobile/stillImageAssetWorkflow";

export interface WebAvatarAutoRigRequest {
  sceneId: string;
  sourceId: string;
  uri: string;
  expectedRig: Readonly<AvatarIllustrationRig>;
  ticket: object;
}

export type WebAvatarAutoRigInput = Pick<AvatarIllustrationRigInferenceInput, "imageAspectRatio" | "imageAnalysis" | "landmarkAnalysis">;

export const commitWebAvatarRigSynchronously = (commit: () => void): void => {
  // Finish this explicit user action before another request can see and capture the pre-commit rig.
  flushSync(commit);
};

export const applyCurrentWebAvatarRig = (
  current: SceneDocument,
  request: WebAvatarAutoRigRequest,
  input: WebAvatarAutoRigInput,
  state: { setupLocked: boolean; latestTicket: object | undefined }
): SceneDocument => {
  if (state.setupLocked || state.latestTicket !== request.ticket || current.id !== request.sceneId) {
    return current;
  }
  if (current.sources.find((source) => source.id === request.sourceId)?.locked) {
    return current;
  }
  return applyStillImageAutoRigIfCurrent(
    current,
    request.sourceId,
    request.sceneId,
    request.uri,
    input,
    request.expectedRig
  ).scene;
};
