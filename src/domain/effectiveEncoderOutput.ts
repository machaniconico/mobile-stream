import type {
  NativeRuntimeEncoderProbe,
  NativeRuntimeTelemetry
} from "./nativeRuntime";
import type { QualityProfile } from "./profiles";
import type { StreamStatus } from "./streamState";

export type EffectiveEncoderOutputStatus =
  | "idle"
  | "measuring"
  | "matched"
  | "mismatch"
  | "unverified";

export interface EffectiveEncoderOutput {
  status: EffectiveEncoderOutputStatus;
  activeWidth: number;
  activeHeight: number;
  measuredFps: number | null;
  sampleCount: number;
  minimumSampleCount: number;
  resolutionMatches: boolean | null;
  fpsMatches: boolean | null;
  message: string;
}

type EffectiveEncoderOutputRuntime = Pick<NativeRuntimeTelemetry, "stale"> & {
  encoderProbe?: NativeRuntimeEncoderProbe | null;
};

const activeStreamStatuses = new Set<StreamStatus>(["live", "reconnecting"]);
export const effectiveEncoderOutputMeasurementSeconds = 2;

export const minimumEffectiveEncoderFrameSamples = (targetFps: number): number =>
  Number.isFinite(targetFps) && targetFps > 0
    ? Math.ceil(targetFps * effectiveEncoderOutputMeasurementSeconds)
    : 0;

export const isEffectiveEncoderFpsWithinTolerance = (
  targetFps: number,
  measuredFps: number
): boolean =>
  Number.isFinite(targetFps) &&
  targetFps > 0 &&
  Number.isFinite(measuredFps) &&
  measuredFps > 0 &&
  Math.abs(measuredFps - targetFps) <= Math.max(0.75, targetFps * 0.03);

export const hasSufficientEffectiveEncoderFpsEvidence = (
  targetFps: number,
  measuredFps: number,
  sampleCount: number
): boolean =>
  Number.isInteger(sampleCount) &&
  sampleCount >= minimumEffectiveEncoderFrameSamples(targetFps) &&
  isEffectiveEncoderFpsWithinTolerance(targetFps, measuredFps);

export const selectEffectiveEncoderOutput = (
  quality: Pick<QualityProfile, "width" | "height" | "fps">,
  streamStatus: StreamStatus,
  runtime: EffectiveEncoderOutputRuntime | null | undefined
): EffectiveEncoderOutput => {
  const minimumSampleCount = minimumEffectiveEncoderFrameSamples(quality.fps);
  if (!activeStreamStatuses.has(streamStatus)) {
    return emptyOutput(
      "idle",
      minimumSampleCount,
      "Active output becomes available after the stream starts."
    );
  }

  if (!runtime) {
    return emptyOutput(
      "unverified",
      minimumSampleCount,
      "Native encoder output evidence is unavailable."
    );
  }
  if (runtime.stale) {
    return emptyOutput(
      "unverified",
      minimumSampleCount,
      "Native encoder output evidence is stale."
    );
  }

  const probe = runtime.encoderProbe;
  if (!probe) {
    return emptyOutput(
      "unverified",
      minimumSampleCount,
      "The active native encoder has not reported an output format."
    );
  }

  const activeWidth = positiveIntegerOrZero(probe.videoWidth);
  const activeHeight = positiveIntegerOrZero(probe.videoHeight);
  const sampleCount = nonnegativeIntegerOrZero(probe.videoMeasuredFrameIntervalSampleCount);
  const encodedFrameCount = positiveIntegerOrZero(probe.videoEncodedOutputCount);
  // N measured intervals require at least N + 1 encoded frames.
  const cadenceCountersConsistent = sampleCount === 0 || sampleCount < encodedFrameCount;
  const measuredFps = cadenceCountersConsistent ? positiveFiniteOrNull(probe.videoMeasuredFps) : null;
  const hasOutputFormat = activeWidth > 0 && activeHeight > 0;
  const resolutionMatches = hasOutputFormat
    ? activeWidth === quality.width && activeHeight === quality.height
    : null;
  const hasMeasuredWindow = sampleCount >= minimumSampleCount && measuredFps !== null;
  const fpsMatches = hasMeasuredWindow
    ? isEffectiveEncoderFpsWithinTolerance(quality.fps, measuredFps)
    : null;
  const activeEncoderVerified =
    probe.status === "pass" &&
    probe.videoConfigured &&
    probe.audioConfigured &&
    probe.activeEncoderInstancesVerified === true &&
    encodedFrameCount > 0 &&
    positiveIntegerOrZero(probe.audioEncodedOutputCount) > 0;

  const output = (
    status: EffectiveEncoderOutputStatus,
    message: string
  ): EffectiveEncoderOutput => ({
    status,
    activeWidth,
    activeHeight,
    measuredFps,
    sampleCount,
    minimumSampleCount,
    resolutionMatches,
    fpsMatches,
    message
  });

  if (!hasOutputFormat) {
    return output("unverified", "The active native encoder output format is incomplete.");
  }
  if (resolutionMatches === false) {
    return output("mismatch", "Active encoder resolution does not match the selected target.");
  }
  if (fpsMatches === false) {
    return output("mismatch", "Measured output frame rate does not match the selected target.");
  }
  if (probe.status === "fail") {
    return output("unverified", "The active native encoder reported an output-proof failure.");
  }
  if (!cadenceCountersConsistent) {
    return output("unverified", `Native encoder cadence counters are inconsistent (${sampleCount} intervals from ${encodedFrameCount} encoded frames).`);
  }
  if (!activeEncoderVerified) {
    return output("measuring", "Waiting for active H.264/AAC encoder output proof.");
  }
  if (!hasMeasuredWindow) {
    return output(
      "measuring",
      `Collecting measured frame output (${sampleCount}/${minimumSampleCount}).`
    );
  }
  return output("matched", "Active encoder output matches the selected resolution and frame rate.");
};

const emptyOutput = (
  status: EffectiveEncoderOutputStatus,
  minimumSampleCount: number,
  message: string
): EffectiveEncoderOutput => ({
  status,
  activeWidth: 0,
  activeHeight: 0,
  measuredFps: null,
  sampleCount: 0,
  minimumSampleCount,
  resolutionMatches: null,
  fpsMatches: null,
  message
});

const positiveIntegerOrZero = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) && value > 0
    ? value
    : 0;

const nonnegativeIntegerOrZero = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) && value >= 0
    ? value
    : 0;

const positiveFiniteOrNull = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
