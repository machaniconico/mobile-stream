import { updateSource, type SceneDocument } from "../domain/scene";

export type VrmAssetWorkflowStatus = "applied" | "invalid-uri" | "stale";

export interface VrmAssetWorkflowResult {
  scene: SceneDocument;
  status: VrmAssetWorkflowStatus;
}

export const applyPreparedVrmAssetIfCurrent = (
  scene: SceneDocument,
  sourceId: string,
  expectedSceneId: string,
  expectedUri: string,
  preparedUri: string
): VrmAssetWorkflowResult => {
  const nextUri = preparedUri.trim();
  if (!nextUri) {
    return { scene, status: "invalid-uri" };
  }

  const source = scene.sources.find((candidate) => candidate.id === sourceId);
  if (scene.id !== expectedSceneId || source?.kind !== "vrm" || source.modelUri !== expectedUri) {
    return { scene, status: "stale" };
  }

  return {
    scene: updateSource(scene, sourceId, (candidate) =>
      candidate.kind === "vrm" ? { ...candidate, modelUri: nextUri } : candidate
    ),
    status: "applied"
  };
};
