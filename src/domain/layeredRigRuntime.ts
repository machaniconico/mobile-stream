// Native layered-rig runtime status normalization (PR 5 SPEC §2.7). Input is the flat
// `sceneComposition` record reported by the native side (SPEC §5.6 keys).

export type NativeLayeredRigStatus = "not-required" | "loading" | "ready" | "failed";
export type NativeLayeredRigMemoryTier = "normal" | "loads-suspended" | "reduced" | "stopped" | "unknown";

export interface NativeLayeredRigComposition {
  status: NativeLayeredRigStatus;
  failureCode: string;
  memoryTier: NativeLayeredRigMemoryTier;
  sourceCount: number;
  ignoredSourceCount: number;
  renderedSourceCount: number;
  outputEdge: number;
  poseStale: boolean;
}

const statuses: readonly NativeLayeredRigStatus[] = ["not-required", "loading", "ready", "failed"];
const memoryTiers: readonly Exclude<NativeLayeredRigMemoryTier, "unknown">[] = [
  "normal",
  "loads-suspended",
  "reduced",
  "stopped"
];
const failureCodePattern = /^E_[A-Z0-9_]{1,60}$/;
const unknownFailureCode = "E_RIG_UNKNOWN";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const nonNegativeInteger = (value: unknown): number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;

export const normalizeNativeLayeredRigComposition = (rawComposition: unknown): NativeLayeredRigComposition | undefined => {
  if (!isRecord(rawComposition) || typeof rawComposition.layeredRigStatus !== "string") {
    return undefined;
  }
  const rawStatus = rawComposition.layeredRigStatus;
  const knownStatus = statuses.includes(rawStatus as NativeLayeredRigStatus);
  const rawFailureCode = rawComposition.layeredRigFailureCode;
  const failureCode = !knownStatus
    ? unknownFailureCode
    : typeof rawFailureCode === "string" && (rawFailureCode === "none" || failureCodePattern.test(rawFailureCode))
      ? rawFailureCode
      : unknownFailureCode;
  const rawTier = rawComposition.layeredRigMemoryTier;
  return {
    status: knownStatus ? (rawStatus as NativeLayeredRigStatus) : "failed",
    failureCode,
    memoryTier: memoryTiers.includes(rawTier as Exclude<NativeLayeredRigMemoryTier, "unknown">)
      ? (rawTier as NativeLayeredRigMemoryTier)
      : "unknown",
    sourceCount: nonNegativeInteger(rawComposition.layeredRigSourceCount),
    ignoredSourceCount: nonNegativeInteger(rawComposition.layeredRigIgnoredSourceCount),
    renderedSourceCount: nonNegativeInteger(rawComposition.layeredRigRenderedSourceCount),
    outputEdge: nonNegativeInteger(rawComposition.layeredRigOutputEdge),
    poseStale: rawComposition.layeredRigPoseStale === true
  };
};
