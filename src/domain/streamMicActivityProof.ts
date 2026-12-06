export type BroadcastMicActivityProofStatus = "pass" | "warn" | "info" | "not-required";
export type BroadcastMicActivityProofSource = "native-pcm" | "simulated" | "none";

export interface BroadcastMicActivityProof {
  micExpected: boolean;
  activityStatus: BroadcastMicActivityProofStatus;
  activitySource: BroadcastMicActivityProofSource;
  observationCount: number;
  peakLevel: number;
  activePercent: number;
}

export interface RetainedBroadcastMicActivityProof extends BroadcastMicActivityProof {
  observedAt: string | null;
  freshAtEnd: boolean;
}

export interface BroadcastMicActivityProofInput {
  micExpected: boolean;
  status: Exclude<BroadcastMicActivityProofStatus, "not-required">;
  evidenceSource: BroadcastMicActivityProofSource;
  sampleCount: number;
  peakLevel: number;
  activePercent: number;
}

export const broadcastMicActivityWindowMs = 5_000;
export const broadcastMicActivityFreshnessMs = 3_000;
export const minimumBroadcastMicActivityObservationCount = 3;
export const minimumBroadcastMicActivityPeakLevel = 0.08;
export const minimumBroadcastMicActivityActivePercent = 15;

export const createBroadcastMicActivityProof = (
  diagnostics: BroadcastMicActivityProofInput
): BroadcastMicActivityProof =>
  diagnostics.micExpected
    ? {
        micExpected: true,
        activityStatus: diagnostics.status,
        activitySource: diagnostics.evidenceSource,
        observationCount: diagnostics.sampleCount,
        peakLevel: diagnostics.peakLevel,
        activePercent: diagnostics.activePercent
      }
    : {
        micExpected: false,
        activityStatus: "not-required",
        activitySource: "none",
        observationCount: 0,
        peakLevel: 0,
        activePercent: 0
      };

export const isBroadcastMicActivityProofPass = (proof: BroadcastMicActivityProof): boolean =>
  proof.micExpected
    ? proof.activityStatus === "pass" &&
      proof.activitySource === "native-pcm" &&
      Number.isSafeInteger(proof.observationCount) &&
      proof.observationCount >= minimumBroadcastMicActivityObservationCount &&
      Number.isFinite(proof.peakLevel) &&
      proof.peakLevel >= minimumBroadcastMicActivityPeakLevel &&
      proof.peakLevel <= 1 &&
      Number.isSafeInteger(proof.activePercent) &&
      proof.activePercent >= minimumBroadcastMicActivityActivePercent &&
      proof.activePercent <= 100
    : proof.activityStatus === "not-required" &&
      proof.activitySource === "none" &&
      proof.observationCount === 0 &&
      proof.peakLevel === 0 &&
      proof.activePercent === 0;
