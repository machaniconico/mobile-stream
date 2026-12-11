import {
  isProductionLive2DRendererBackend,
  type NativeRuntimeComposition,
  type NativeRuntimePlatform,
  type NativeRuntimeTelemetry
} from "./nativeRuntime";

const maxSampleAgeMs = 10_000;
const maxSampleFutureSkewMs = 60_000;

const sdkFields = [
  "live2dSdkMode",
  "live2dSdkAvailable",
  "live2dSdkCoreVersion",
  "live2dSdkFingerprintVerified",
  "live2dSdkReleaseTrustVerified",
  "live2dRendererBackend"
] as const satisfies readonly (keyof NativeRuntimeComposition)[];

const sampleFields = [
  ...sdkFields,
  "live2dSourceCount",
  "live2dPosePayloadCount",
  "live2dActivePoseCount",
  "live2dMissingPoseCount",
  "live2dRuntimeStatuses",
  "live2dRendererStatus",
  "live2dModelLoadedCount",
  "live2dRenderedSourceCount",
  "live2dRenderMissingCount",
  "live2dRenderFailureCount",
  "live2dRenderAttemptCount",
  "live2dRenderSuccessCount",
  "live2dRenderedPixelCount",
  "live2dPoseAppliedSourceCount",
  "live2dRenderCoalescedRequestCount",
  "live2dLastRenderDurationMs",
  "live2dMaxRenderDurationMs",
  "live2dLastRenderFailureCode"
] as const satisfies readonly (keyof NativeRuntimeComposition)[];

type Live2DSample = Pick<NativeRuntimeComposition, (typeof sampleFields)[number]>;

interface EvidenceWindow {
  platform: NativeRuntimePlatform;
  sourceCount: number;
  updatedAt: number;
  final: Live2DSample | null;
  lastReady: Live2DSample | null;
  sampleCount: number;
  readySampleCount: number;
  invalidStatus: boolean;
  renderFailure: boolean;
}

export class Live2DRendererEvidenceTracker {
  private window: EvidenceWindow | null = null;

  accept(runtime: NativeRuntimeTelemetry | null, nowMs: number): NativeRuntimeTelemetry | null {
    if (!runtime) {
      this.window = null;
      return null;
    }

    const { platform, composition, updatedAt } = runtime;
    const sourceCount = composition.live2dSourceCount ?? 0;
    if (sourceCount === 0) {
      this.window = null;
      return runtime;
    }

    if (!this.window || this.window.platform !== platform || this.window.sourceCount !== sourceCount) {
      this.window = {
        platform,
        sourceCount,
        updatedAt: 0,
        final: null,
        lastReady: null,
        sampleCount: 0,
        readySampleCount: 0,
        invalidStatus: false,
        renderFailure: false
      };
    }
    const window = this.window;

    if (
      !runtime.stale &&
      Number.isFinite(updatedAt) &&
      Number.isFinite(nowMs) &&
      updatedAt > window.updatedAt &&
      nowMs - updatedAt <= maxSampleAgeMs &&
      updatedAt - nowMs <= maxSampleFutureSkewMs
    ) {
      const sample: Live2DSample = Object.fromEntries(sampleFields.map((key) => [key, composition[key]]));
      if (sample.live2dRuntimeStatuses) {
        sample.live2dRuntimeStatuses = [...sample.live2dRuntimeStatuses];
      }
      window.updatedAt = updatedAt;
      window.final = sample;
      window.sampleCount += 1;
      window.renderFailure ||= sample.live2dRenderFailureCount !== 0;
      if (sample.live2dRendererStatus === "ready") {
        window.lastReady = sample;
        window.readySampleCount += 1;
      } else if (sample.live2dRendererStatus !== "loading") {
        window.invalidStatus = true;
      }
    }

    const { final, lastReady, sampleCount, readySampleCount } = window;
    const violations: string[] = [];
    if (!lastReady) violations.push("no-ready-sample");
    if (window.invalidStatus) violations.push("invalid-status");
    if (window.renderFailure) violations.push("render-failure");
    if (final) {
      const pending = (final.live2dRenderAttemptCount ?? NaN) - (final.live2dRenderSuccessCount ?? NaN);
      if (pending !== 0 && pending !== 1) violations.push("pending-renders");
      if (lastReady && sdkFields.some((key) => lastReady[key] !== final[key])) violations.push("sdk-changed");
    }

    const settled = violations.length === 0;
    const sample = settled ? lastReady : final;
    return {
      ...runtime,
      composition: {
        ...composition,
        ...(sample && { ...sample, live2dRuntimeStatuses: sample.live2dRuntimeStatuses?.slice() }),
        live2dEvidenceVerdict: settled ? "settled" : "unsettled",
        live2dEvidenceViolations: settled ? undefined : violations,
        live2dEvidenceSampleCount: sampleCount,
        live2dEvidenceReadySampleCount: readySampleCount
      }
    };
  }
}

const atLeast = (value: number | undefined, minimum: number): boolean =>
  Number.isFinite(value) && (value ?? 0) >= minimum;

const positive = (value: number | undefined): boolean => Number.isFinite(value) && (value ?? 0) > 0;

export const hasLive2DReleaseProof = (
  fields: NativeRuntimeComposition,
  platform: NativeRuntimePlatform | string | null | undefined
): boolean => {
  const sourceCount = fields.live2dSourceCount ?? 0;
  if (sourceCount === 0) {
    return true;
  }

  return (
    Number.isSafeInteger(sourceCount) &&
    sourceCount > 0 &&
    fields.live2dEvidenceVerdict !== "unsettled" &&
    fields.live2dRendererStatus === "ready" &&
    isProductionLive2DRendererBackend(platform, fields.live2dRendererBackend) &&
    fields.live2dSdkAvailable === true &&
    positive(fields.live2dSdkCoreVersion) &&
    fields.live2dSdkFingerprintVerified === true &&
    fields.live2dSdkMode === "release" &&
    fields.live2dSdkReleaseTrustVerified === true &&
    atLeast(fields.live2dModelLoadedCount, sourceCount) &&
    atLeast(fields.live2dRenderedSourceCount, sourceCount) &&
    fields.live2dRenderMissingCount === 0 &&
    fields.live2dRenderFailureCount === 0 &&
    positive(fields.live2dRenderAttemptCount) &&
    positive(fields.live2dRenderSuccessCount) &&
    positive(fields.live2dRenderedPixelCount) &&
    atLeast(fields.live2dPoseAppliedSourceCount, sourceCount) &&
    atLeast(fields.live2dPosePayloadCount, sourceCount) &&
    atLeast(fields.live2dActivePoseCount, sourceCount) &&
    fields.live2dMissingPoseCount === 0
  );
};
