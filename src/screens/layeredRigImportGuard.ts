import { updateSource, type SceneDocument, type SceneSource } from "../domain/scene";

/** What a package request saw when it started. A result only applies while all of it still holds. */
export type LayeredRigImportRequest = {
  requireSelection?: boolean;
  zipNotice?: boolean;
  sceneId: string;
  sourceId: string;
  packageId: string;
  packageHash: string;
};
export type LayeredRigImportContext = { scene: SceneDocument; setupLocked: boolean; selectedSourceId?: string };

export const sameRigTarget = (source: SceneSource, request: LayeredRigImportRequest) =>
  source.id === request.sourceId && source.kind === "layered-rig" &&
  source.packageId === request.packageId && source.packageHash === request.packageHash;

const isRequestTarget = (source: SceneSource, request: LayeredRigImportRequest) =>
  !source.locked && sameRigTarget(source, request);

export const canApplyLayeredRigImport = (
  { scene, setupLocked, selectedSourceId }: LayeredRigImportContext,
  request: LayeredRigImportRequest
): boolean =>
  !setupLocked && (!request.requireSelection || selectedSourceId === request.sourceId) &&
  scene.id === request.sceneId && scene.sources.some((source) => isRequestTarget(source, request));

export const applyLayeredRigImport = (
  scene: SceneDocument,
  request: LayeredRigImportRequest,
  { packageId, packageHash }: { packageId: string; packageHash: string }
): SceneDocument =>
  scene.id === request.sceneId
    ? updateSource(scene, request.sourceId, (source) =>
        source.kind === "layered-rig" && isRequestTarget(source, request) ? { ...source, packageId, packageHash } : source)
    : scene;

/**
 * Runs one package job. A cancelled or superseded job reports nothing; otherwise the freshness
 * check and the caller's `settle` happen in the same tick.
 */
export async function runLayeredRigImport<T>({
  isCurrent,
  context,
  request,
  produce,
  settle,
  fail
}: {
  isCurrent(): boolean;
  context(): LayeredRigImportContext;
  request: LayeredRigImportRequest;
  produce(): Promise<T>;
  settle(value: T, fresh: boolean): void;
  fail(error: unknown): void;
}): Promise<void> {
  try {
    const value = await produce();
    if (isCurrent()) settle(value, canApplyLayeredRigImport(context(), request));
  } catch (error) {
    if (isCurrent() && canApplyLayeredRigImport(context(), request)) fail(error);
  }
}
