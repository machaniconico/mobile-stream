import {
  toRenderGraph,
  type RenderGraphRuntime,
  type RenderNode,
  type SceneDocument,
  type SceneTransitionKind,
  type SceneTransitionSettings
} from "./scene";
import type { NativeRuntimeComposition } from "./nativeRuntime";

export const nativeSceneTransitionSchemaVersion = 1;
export const nativeSceneTransitionMaximumDurationMs = 2_000;

export interface NativeSceneTransitionRequest {
  transitionId: string;
  kind: SceneTransitionKind;
  durationMs: number;
  forceCut: boolean;
  outgoingScene: SceneDocument;
}

export interface NativeSceneTransitionEnvelope {
  schemaVersion: typeof nativeSceneTransitionSchemaVersion;
  transitionId: string;
  kind: SceneTransitionKind;
  durationMs: number;
  forceCut: boolean;
  outgoingRenderGraph: RenderNode[];
}

let nativeSceneTransitionSequence = 0;
let nativeSceneTransitionTimestamp = 0;

export const createNativeSceneTransitionId = (now = Date.now()): string => {
  const requestedTimestamp = Number.isFinite(now) ? Math.max(0, Math.round(now)) : 0;
  let timestamp = Math.max(requestedTimestamp, nativeSceneTransitionTimestamp);
  if (nativeSceneTransitionSequence >= Number.MAX_SAFE_INTEGER) {
    nativeSceneTransitionSequence = 1;
    timestamp = Math.min(Number.MAX_SAFE_INTEGER, Math.max(timestamp, nativeSceneTransitionTimestamp + 1));
  } else {
    nativeSceneTransitionSequence += 1;
  }
  nativeSceneTransitionTimestamp = timestamp;
  return `native-transition-${timestamp.toString(36)}-${nativeSceneTransitionSequence.toString(36)}`;
};

export const createNativeSceneTransitionRequest = (
  outgoingScene: SceneDocument,
  settings: SceneTransitionSettings,
  options: { forceCut?: boolean; now?: number } = {}
): NativeSceneTransitionRequest => {
  const forceCut = options.forceCut === true;
  const requestedDurationMs = normalizeDuration(settings.durationMs);
  const kind: SceneTransitionKind = forceCut || settings.kind !== "fade" || requestedDurationMs === 0 ? "cut" : "fade";

  return {
    transitionId: createNativeSceneTransitionId(options.now),
    kind,
    durationMs: kind === "fade" ? requestedDurationMs : 0,
    forceCut,
    outgoingScene
  };
};

export const createNativeSceneTransitionEnvelope = (
  request: NativeSceneTransitionRequest,
  runtime: RenderGraphRuntime = {},
  renderGraph = toRenderGraph
): NativeSceneTransitionEnvelope => ({
  schemaVersion: nativeSceneTransitionSchemaVersion,
  transitionId: normalizeTransitionId(request.transitionId),
  kind: request.forceCut || request.kind !== "fade" || normalizeDuration(request.durationMs) === 0 ? "cut" : "fade",
  durationMs:
    request.forceCut || request.kind !== "fade" ? 0 : normalizeDuration(request.durationMs),
  forceCut: request.forceCut === true,
  outgoingRenderGraph: renderGraph(request.outgoingScene, runtime)
});

export const serializeNativeSceneTransition = (
  request: NativeSceneTransitionRequest | null | undefined,
  runtime: RenderGraphRuntime = {},
  renderGraph = toRenderGraph
): string => request ? JSON.stringify(createNativeSceneTransitionEnvelope(request, runtime, renderGraph)) : "";

export const formatNativeSceneTransitionMetric = (
  composition: Pick<
    NativeRuntimeComposition,
    | "transitionStatus"
    | "transitionKind"
    | "transitionProgress"
    | "transitionCompletedCount"
    | "transitionInterruptedCount"
    | "transitionDowngradedCount"
  > | null | undefined
): string => {
  const status = composition?.transitionStatus ?? "idle";
  const kind = composition?.transitionKind ?? "cut";
  const rawProgress = composition?.transitionProgress;
  const normalizedProgress = typeof rawProgress === "number" && Number.isFinite(rawProgress) ? rawProgress : 0;
  const progress = Math.round(Math.min(1, Math.max(0, normalizedProgress)) * 100);
  return `transition ${status} ${kind} ${progress}% / done ${normalizeCount(composition?.transitionCompletedCount)} interrupted ${normalizeCount(composition?.transitionInterruptedCount)} downgraded ${normalizeCount(composition?.transitionDowngradedCount)}`;
};

const normalizeDuration = (durationMs: number): number =>
  Number.isFinite(durationMs)
    ? Math.min(nativeSceneTransitionMaximumDurationMs, Math.max(0, Math.round(durationMs)))
    : 0;

const normalizeTransitionId = (transitionId: string): string => {
  const normalized = transitionId.trim().replace(/[^A-Za-z0-9_-]/g, "").slice(0, 128);
  return /^native-transition-[A-Za-z0-9]+-[A-Za-z0-9]+$/.test(normalized)
    ? normalized
    : createNativeSceneTransitionId();
};

const normalizeCount = (value: number | undefined): number =>
  Number.isFinite(value) ? Math.max(0, Math.round(value ?? 0)) : 0;
