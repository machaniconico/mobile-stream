import { updateSource, type SceneDocument } from "../domain/scene";

export type Live2DAssetWorkflowStatus = "applied" | "invalid-uri" | "stale";

export interface Live2DAssetWorkflowResult {
  scene: SceneDocument;
  status: Live2DAssetWorkflowStatus;
}

export const applyPreparedLive2DAssetIfCurrent = (
  scene: SceneDocument,
  sourceId: string,
  expectedSceneId: string,
  expectedUri: string,
  preparedUri: string
): Live2DAssetWorkflowResult => {
  const nextUri = preparedUri.trim();
  if (!nextUri) {
    return { scene, status: "invalid-uri" };
  }

  const source = scene.sources.find((candidate) => candidate.id === sourceId);
  if (scene.id !== expectedSceneId || source?.kind !== "live2d" || source.modelJsonUri !== expectedUri) {
    return { scene, status: "stale" };
  }

  return {
    scene: updateSource(scene, sourceId, (candidate) =>
      candidate.kind === "live2d" ? { ...candidate, modelJsonUri: nextUri } : candidate
    ),
    status: "applied"
  };
};

export const isLive2DModelAssetReferenced = (
  scenes: readonly SceneDocument[],
  modelJsonUri: string,
  replacementScene?: SceneDocument
): boolean => {
  const normalizedUri = modelJsonUri.trim();
  if (!normalizedUri) {
    return false;
  }
  return scenes.some((scene) => {
    const inspectedScene = replacementScene?.id === scene.id ? replacementScene : scene;
    return inspectedScene.sources.some(
      (source) => source.kind === "live2d" && source.modelJsonUri.trim() === normalizedUri
    );
  });
};
