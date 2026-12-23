import {
  defaultQualityEncoderSettings,
  resolveQualityEncoderSettings,
  type QualityEncoderSettings,
  type QualityProfile,
  type StudioProfile
} from "./profiles";
import { isStreamOperationCancelledError } from "./streamOperation";
import { withStreamStartCancellation } from "./streamStartCancellation";

export type EncoderCompatibilityStatus =
  | "unchecked"
  | "checking"
  | "supported"
  | "warning"
  | "unsupported"
  | "error";

export interface EncoderCompatibilityState {
  status: EncoderCompatibilityStatus;
  profileKey: string;
  checkedAt: number;
  message: string;
  report: NativeEncoderCompatibilityReport | null;
}

type QualityProfileInput = Pick<
  QualityProfile,
  "width" | "height" | "fps" | "videoBitrateKbps" | "audioBitrateKbps"
> & Partial<QualityEncoderSettings>;

type EncoderCompatibilityProfileInput =
  | (Pick<StudioProfile, "quality"> & Partial<Pick<StudioProfile, "androidPublisherMode">>)
  | QualityProfileInput;

export type NativeEncoderCompatibilityStatus = "supported" | "warning" | "unsupported" | "unknown";
export type NativeEncoderCompatibilityFailureKind =
  | "none"
  | "unsupported"
  | "temporarily-unavailable"
  | "internal-error";

export interface NativeEncoderCompatibilityPayload {
  schemaVersion: 1;
  appliedEncoderSettings?: QualityEncoderSettings;
  evidenceKind: "compatibility-preflight";
  status: "pass" | "warn" | "fail";
  failureKind: NativeEncoderCompatibilityFailureKind;
  checkedAt: number;
  activeEncoderInstancesVerified: boolean;
  videoEncodedOutputCount: number;
  audioEncodedOutputCount: number;
  videoBackend: string;
  audioBackend: string;
  videoCodecName: string;
  audioCodecName: string;
  videoMime: string;
  audioMime: string;
  videoConfigured: boolean;
  audioConfigured: boolean;
  videoColorFormat: string;
  videoBitrateMode: string;
  videoWidth: number;
  videoHeight: number;
  videoFps: number;
  videoBitrateKbps: number;
  audioBitrateKbps: number;
  audioSampleRate: number;
  audioChannelCount: number;
  hardwareVideoEncoderRequired: boolean;
  hardwareVideoEncoderVerified: boolean;
  videoHardwareAccelerated: boolean | null;
  videoSoftwareOnly: boolean | null;
  videoProfileLevels: string[];
  failedStage: string;
  nativeStatusCode: number;
  message: string;
}

export interface NativeEncoderCompatibilityReport {
  status: NativeEncoderCompatibilityStatus;
  checkedAt: number;
  requested: QualityProfileInput;
  observed: {
    videoWidth: number;
    videoHeight: number;
    videoFps: number;
    videoBitrateKbps: number;
    audioBitrateKbps: number;
    audioSampleRate: number;
    audioChannelCount: number;
  };
  video: {
    configured: boolean;
    backend: string;
    codecName: string;
    mime: string;
    colorFormat: string;
    bitrateMode: string;
    hardwareAccelerationRequired: boolean;
    hardwareAccelerationVerified: boolean;
    hardwareAccelerated: boolean | null;
    softwareOnly: boolean | null;
    profileLevels: string[];
  };
  audio: {
    configured: boolean;
    backend: string;
    codecName: string;
    mime: string;
  };
  failedStage: string;
  nativeStatusCode: number;
  failureKind: NativeEncoderCompatibilityFailureKind;
  activeEncoderInstancesVerified: boolean;
  videoEncodedOutputCount: number;
  audioEncodedOutputCount: number;
  message: string;
}

export const maxEncoderCompatibilityAgeMs = 10 * 60 * 1_000;
export const maxEncoderCompatibilityFutureSkewMs = 60 * 1_000;
export const encoderCompatibilityTimeoutMs = 15_000;
export const encoderPreparationTimeoutMs = 20_000;

export const normalizeNativeEncoderCompatibilityReport = (
  profile: Pick<StudioProfile, "quality"> | QualityProfileInput,
  value: unknown
): NativeEncoderCompatibilityReport => {
  const quality = "quality" in profile ? profile.quality : profile;
  const requested: QualityProfileInput = {
    width: quality.width,
    height: quality.height,
    fps: quality.fps,
    videoBitrateKbps: quality.videoBitrateKbps,
    audioBitrateKbps: quality.audioBitrateKbps
  };
  const payload = parseNativeEncoderCompatibilityPayload(value);
  if (!payload) {
    return createUnknownNativeEncoderCompatibilityReport(
      requested,
      "The native encoder check returned an invalid or unsupported evidence schema."
    );
  }
  const profileLevels = payload.videoProfileLevels
    .map((entry) => normalizeCompatibilityText(entry, 80))
    .filter(Boolean)
    .slice(0, 24);
  const outputMatches =
    payload.videoWidth === requested.width &&
    payload.videoHeight === requested.height &&
    payload.videoFps === requested.fps &&
    payload.videoBitrateKbps === requested.videoBitrateKbps &&
    payload.audioBitrateKbps === requested.audioBitrateKbps;
  const codecsConfigured = payload.videoConfigured && payload.audioConfigured;
  const codecIdentityVerified =
    payload.videoBackend.trim() !== "" &&
    payload.videoBackend !== "none" &&
    payload.audioBackend.trim() !== "" &&
    payload.audioBackend !== "none" &&
    payload.videoMime === "video/avc" &&
    payload.audioMime === "audio/mp4a-latm";
  const encodedOutputVerified =
    payload.activeEncoderInstancesVerified &&
    payload.videoEncodedOutputCount > 0 &&
    payload.audioEncodedOutputCount > 0;
  const hardwareRequiredButUnverified =
    payload.hardwareVideoEncoderRequired && !payload.hardwareVideoEncoderVerified;
  const accelerationWarning =
    payload.videoSoftwareOnly === true || payload.videoHardwareAccelerated === false;
  const status: NativeEncoderCompatibilityStatus = hardwareRequiredButUnverified
    ? payload.failureKind === "unsupported"
      ? "unsupported"
      : "unknown"
    : codecsConfigured &&
        codecIdentityVerified &&
        outputMatches &&
        (payload.status === "pass" || payload.status === "warn")
      ? payload.status === "warn" || accelerationWarning || !encodedOutputVerified
        ? "warning"
        : "supported"
      : payload.status === "fail" && payload.failureKind === "unsupported"
        ? "unsupported"
        : "unknown";

  const applied = payload.appliedEncoderSettings;
  const resolved = resolveQualityEncoderSettings(quality);
  const normalized = resolveQualityEncoderSettings(applied);
  const valid = isCompatibilityRecord(applied) &&
    encoderKeys.every(key => Object.prototype.hasOwnProperty.call(applied, key) && applied[key] === normalized[key]);
  const evidence = valid ? normalized : defaultQualityEncoderSettings;
  const unconfirmed = (status === "supported" || status === "warning") &&
    encoderKeys.some(key => evidence[key] !== resolved[key]);

  return {
    status: unconfirmed ? "unknown" : status,
    checkedAt: payload.checkedAt,
    requested,
    observed: {
      videoWidth: payload.videoWidth,
      videoHeight: payload.videoHeight,
      videoFps: payload.videoFps,
      videoBitrateKbps: payload.videoBitrateKbps,
      audioBitrateKbps: payload.audioBitrateKbps,
      audioSampleRate: payload.audioSampleRate,
      audioChannelCount: payload.audioChannelCount
    },
    video: {
      configured: payload.videoConfigured,
      backend: normalizeCompatibilityText(payload.videoBackend, 96),
      codecName: normalizeCompatibilityText(payload.videoCodecName, 128),
      mime: payload.videoMime,
      colorFormat: normalizeCompatibilityText(payload.videoColorFormat, 64),
      bitrateMode: normalizeCompatibilityText(payload.videoBitrateMode, 32),
      hardwareAccelerationRequired: payload.hardwareVideoEncoderRequired,
      hardwareAccelerationVerified: payload.hardwareVideoEncoderVerified,
      hardwareAccelerated: payload.videoHardwareAccelerated,
      softwareOnly: payload.videoSoftwareOnly,
      profileLevels
    },
    audio: {
      configured: payload.audioConfigured,
      backend: normalizeCompatibilityText(payload.audioBackend, 96),
      codecName: normalizeCompatibilityText(payload.audioCodecName, 128),
      mime: payload.audioMime
    },
    failedStage: normalizeCompatibilityText(payload.failedStage, 96),
    nativeStatusCode: payload.nativeStatusCode,
    failureKind: payload.failureKind,
    activeEncoderInstancesVerified: payload.activeEncoderInstancesVerified,
    videoEncodedOutputCount: payload.videoEncodedOutputCount,
    audioEncodedOutputCount: payload.audioEncodedOutputCount,
    message: unconfirmed
      ? "The native encoder check did not confirm the selected advanced encoder settings."
      : normalizeCompatibilityText(payload.message, 320) ||
      "The native encoder check returned no usable result."
  };
};

const encoderKeys = Object.keys(defaultQualityEncoderSettings) as (keyof QualityEncoderSettings)[];

export const createEncoderCompatibilityProfileKey = (
  profile: EncoderCompatibilityProfileInput
): string => {
  const quality = "quality" in profile ? profile.quality : profile;
  const legacy = [
    quality.width,
    quality.height,
    quality.fps,
    quality.videoBitrateKbps,
    quality.audioBitrateKbps
  ].join(":");
  const settings = resolveQualityEncoderSettings(quality);
  const base = encoderKeys.every(key => settings[key] === defaultQualityEncoderSettings[key])
    ? legacy
    : [legacy, ...encoderKeys.map(key => settings[key])].join(":");
  return "quality" in profile && profile.androidPublisherMode === "mediacodec"
    ? `${base}:mediacodec`
    : base;
};

export const createUncheckedEncoderCompatibility = (
  profile?: EncoderCompatibilityProfileInput,
  message = "Run the device encoder check before going live."
): EncoderCompatibilityState => ({
  status: "unchecked",
  profileKey: profile ? createEncoderCompatibilityProfileKey(profile) : "",
  checkedAt: 0,
  message,
  report: null
});

export const createCheckingEncoderCompatibility = (
  profile: EncoderCompatibilityProfileInput
): EncoderCompatibilityState => ({
  status: "checking",
  profileKey: createEncoderCompatibilityProfileKey(profile),
  checkedAt: 0,
  message: "Checking H.264 and AAC encoder support on this device...",
  report: null
});

export const createCompletedEncoderCompatibility = (
  profile: EncoderCompatibilityProfileInput,
  report: NativeEncoderCompatibilityReport
): EncoderCompatibilityState => {
  const quality = "quality" in profile ? profile.quality : profile;
  const outputMatches =
    report.observed.videoWidth === quality.width &&
    report.observed.videoHeight === quality.height &&
    report.observed.videoFps === quality.fps &&
    report.observed.videoBitrateKbps === quality.videoBitrateKbps &&
    report.observed.audioBitrateKbps === quality.audioBitrateKbps;
  const supported = report.status === "supported" && outputMatches;
  const warning = report.status === "warning" && outputMatches;
  const status: EncoderCompatibilityStatus = supported
    ? "supported"
    : warning
      ? "warning"
      : report.status === "unsupported"
        ? "unsupported"
        : "error";
  const nativeMessage = report.message.trim();
  const warningMessage = warning
    ? `The selected profile configured with an encoder warning. ${nativeMessage}`.trim()
    : nativeMessage;
  const mismatchMessage = outputMatches
    ? ""
    : `Encoder check returned ${report.observed.videoWidth}x${report.observed.videoHeight}@${report.observed.videoFps}fps, video ${report.observed.videoBitrateKbps} kbps, audio ${report.observed.audioBitrateKbps} kbps instead of ${quality.width}x${quality.height}@${quality.fps}fps, video ${quality.videoBitrateKbps} kbps, audio ${quality.audioBitrateKbps} kbps.`;

  return {
    status,
    profileKey: createEncoderCompatibilityProfileKey(profile),
    checkedAt: report.checkedAt > 0 ? Math.round(report.checkedAt) : 0,
    message:
      mismatchMessage ||
      warningMessage ||
      (supported
        ? "This device supports the selected H.264/AAC stream profile."
        : "The native encoder check did not return usable compatibility evidence."),
    report
  };
};

export const createFailedEncoderCompatibility = (
  profile: EncoderCompatibilityProfileInput,
  message: string
): EncoderCompatibilityState => ({
  status: "error",
  profileKey: createEncoderCompatibilityProfileKey(profile),
  checkedAt: Date.now(),
  message: message.trim() || "The device encoder check failed.",
  report: null
});

export const selectCurrentEncoderCompatibility = (
  state: EncoderCompatibilityState,
  profile: EncoderCompatibilityProfileInput,
  now = Date.now()
): EncoderCompatibilityState => {
  const profileKey = createEncoderCompatibilityProfileKey(profile);
  if (!state.profileKey || state.profileKey === profileKey) {
    if (
      state.status !== "unchecked" &&
      state.status !== "checking" &&
      (state.checkedAt <= 0 ||
        state.checkedAt > now + maxEncoderCompatibilityFutureSkewMs ||
        now - state.checkedAt > maxEncoderCompatibilityAgeMs)
    ) {
      return createUncheckedEncoderCompatibility(
        profile,
        "The previous device encoder check expired. Check this profile again."
      );
    }
    return state.profileKey ? state : { ...state, profileKey };
  }

  return createUncheckedEncoderCompatibility(
    profile,
    "Quality changed after the last check. Check this profile on the device."
  );
};

export const formatEncoderCompatibilityBlockMessage = (
  state: EncoderCompatibilityState
): string =>
  state.status === "unsupported"
    ? `Selected stream quality is not supported by this device: ${state.message}`
    : `Device encoder check failed: ${state.message}`;

const normalizeCompatibilityText = (value: unknown, maxLength: number): string =>
  typeof value === "string"
    ? value.replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, " ").trim().slice(0, maxLength)
    : "";

export class EncoderCompatibilityTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Device encoder check timed out after ${Math.round(timeoutMs / 1_000)} seconds.`);
    this.name = "EncoderCompatibilityTimeoutError";
  }
}

export const withEncoderCompatibilityTimeout = <T>(
  operation: Promise<T>,
  timeoutMs = encoderCompatibilityTimeoutMs
): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const normalizedTimeout = Math.max(1, Math.round(timeoutMs));
    const timer = setTimeout(() => reject(new EncoderCompatibilityTimeoutError(normalizedTimeout)), normalizedTimeout);
    operation.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });

export class EncoderPreparationTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Native stream preparation timed out after ${Math.round(timeoutMs / 1_000)} seconds.`);
    this.name = "EncoderPreparationTimeoutError";
  }
}

export const encoderPreparationCancellationTimeoutMs = 5_000;

export class EncoderPreparationCancellationError extends Error {
  constructor(timeoutMs: number) {
    super(
      `Native stream preparation cancellation was not confirmed within ${Math.ceil(timeoutMs / 1_000)} seconds.`
    );
    this.name = "EncoderPreparationCancellationError";
  }
}

export const withEncoderPreparationTimeout = <T>(
  operation: Promise<T>,
  timeoutMs = encoderPreparationTimeoutMs
): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const normalizedTimeout = Math.max(1, Math.round(timeoutMs));
    const timer = setTimeout(() => reject(new EncoderPreparationTimeoutError(normalizedTimeout)), normalizedTimeout);
    operation.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });

export const withEncoderPreparationCancellation = async <T>(
  operation: Promise<T>,
  cancel: () => Promise<void>,
  timeoutMs = encoderPreparationTimeoutMs,
  signal?: AbortSignal | null,
  cancellationTimeoutMs = encoderPreparationCancellationTimeoutMs,
  recoverUnconfirmedCancellation?: (() => Promise<void>) | null
): Promise<T> => {
  try {
    return await withEncoderPreparationTimeout(withStreamStartCancellation(operation, signal), timeoutMs);
  } catch (error) {
    if (error instanceof EncoderPreparationTimeoutError || isStreamOperationCancelledError(error)) {
      const cancellationConfirmed = await waitForBoundedEncoderPreparationCancellation(cancel, cancellationTimeoutMs);
      if (!cancellationConfirmed) {
        if (recoverUnconfirmedCancellation) {
          await recoverUnconfirmedCancellation();
        } else {
          throw new EncoderPreparationCancellationError(normalizeEncoderPreparationCancellationTimeout(cancellationTimeoutMs));
        }
      }
    }
    throw error;
  }
};

const waitForBoundedEncoderPreparationCancellation = async (
  cancel: () => Promise<void>,
  timeoutMs: number
): Promise<boolean> => {
  let cancellation: Promise<void>;
  try {
    cancellation = Promise.resolve(cancel());
  } catch {
    return false;
  }

  void cancellation.catch(() => undefined);
  const normalizedTimeout = normalizeEncoderPreparationCancellationTimeout(timeoutMs);
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (confirmed: boolean) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      resolve(confirmed);
    };
    const timeout = setTimeout(() => finish(false), normalizedTimeout);
    void cancellation.then(
      () => finish(true),
      () => finish(false)
    );
  });
};

const normalizeEncoderPreparationCancellationTimeout = (timeoutMs: number): number =>
  Number.isFinite(timeoutMs) ? Math.max(1, Math.round(timeoutMs)) : encoderPreparationCancellationTimeoutMs;

const createUnknownNativeEncoderCompatibilityReport = (
  requested: QualityProfileInput,
  message: string
): NativeEncoderCompatibilityReport => ({
  status: "unknown",
  checkedAt: 0,
  requested,
  observed: {
    videoWidth: 0,
    videoHeight: 0,
    videoFps: 0,
    videoBitrateKbps: 0,
    audioBitrateKbps: 0,
    audioSampleRate: 0,
    audioChannelCount: 0
  },
  video: {
    configured: false,
    backend: "none",
    codecName: "",
    mime: "",
    colorFormat: "",
    bitrateMode: "",
    hardwareAccelerationRequired: false,
    hardwareAccelerationVerified: false,
    hardwareAccelerated: null,
    softwareOnly: null,
    profileLevels: []
  },
  audio: {
    configured: false,
    backend: "none",
    codecName: "",
    mime: ""
  },
  failedStage: "schema-validation",
  nativeStatusCode: 0,
  failureKind: "internal-error",
  activeEncoderInstancesVerified: false,
  videoEncodedOutputCount: 0,
  audioEncodedOutputCount: 0,
  message
});

const nativeCompatibilityStatuses = new Set(["pass", "warn", "fail"]);
const nativeCompatibilityFailureKinds = new Set<NativeEncoderCompatibilityFailureKind>([
  "none",
  "unsupported",
  "temporarily-unavailable",
  "internal-error"
]);

const parseNativeEncoderCompatibilityPayload = (value: unknown): NativeEncoderCompatibilityPayload | null => {
  if (!isCompatibilityRecord(value)) return null;
  const nullableBoolean = (candidate: unknown): candidate is boolean | null =>
    candidate === null || typeof candidate === "boolean";
  const requiredStrings = [
    value.videoBackend,
    value.audioBackend,
    value.videoCodecName,
    value.audioCodecName,
    value.videoMime,
    value.audioMime,
    value.videoColorFormat,
    value.videoBitrateMode,
    value.failedStage,
    value.message
  ];
  const requiredBooleans = [
    value.activeEncoderInstancesVerified,
    value.videoConfigured,
    value.audioConfigured,
    value.hardwareVideoEncoderRequired,
    value.hardwareVideoEncoderVerified
  ];
  const requiredIntegers = [
    value.checkedAt,
    value.videoEncodedOutputCount,
    value.audioEncodedOutputCount,
    value.videoWidth,
    value.videoHeight,
    value.videoFps,
    value.videoBitrateKbps,
    value.audioBitrateKbps,
    value.audioSampleRate,
    value.audioChannelCount,
    value.nativeStatusCode
  ];
  if (
    value.schemaVersion !== 1 ||
    value.evidenceKind !== "compatibility-preflight" ||
    !nativeCompatibilityStatuses.has(String(value.status)) ||
    !nativeCompatibilityFailureKinds.has(value.failureKind as NativeEncoderCompatibilityFailureKind) ||
    requiredStrings.some((candidate) => typeof candidate !== "string") ||
    requiredBooleans.some((candidate) => typeof candidate !== "boolean") ||
    requiredIntegers.some((candidate) => !isCompatibilityInteger(candidate)) ||
    !nullableBoolean(value.videoHardwareAccelerated) ||
    !nullableBoolean(value.videoSoftwareOnly) ||
    !Array.isArray(value.videoProfileLevels) ||
    value.videoProfileLevels.length > 24 ||
    value.videoProfileLevels.some((candidate) => typeof candidate !== "string")
  ) {
    return null;
  }
  const payload = value as unknown as NativeEncoderCompatibilityPayload;
  if (
    (payload.status === "fail" && payload.failureKind === "none") ||
    (payload.status !== "fail" && payload.failureKind !== "none") ||
    payload.checkedAt <= 0 ||
    payload.videoEncodedOutputCount < 0 ||
    payload.audioEncodedOutputCount < 0 ||
    payload.videoWidth < 360 || payload.videoWidth > 3_840 ||
    payload.videoHeight < 360 || payload.videoHeight > 2_160 ||
    payload.videoFps < 15 || payload.videoFps > 60 ||
    payload.videoBitrateKbps < 800 ||
    payload.videoBitrateKbps > 20_000 ||
    payload.audioBitrateKbps < 64 ||
    payload.audioBitrateKbps > 320 ||
    payload.audioSampleRate < 8_000 ||
    payload.audioSampleRate > 192_000 ||
    payload.audioChannelCount < 1 ||
    payload.audioChannelCount > 8 ||
    payload.nativeStatusCode < -2_147_483_648 ||
    payload.nativeStatusCode > 2_147_483_647
  ) {
    return null;
  }
  return payload;
};

const isCompatibilityRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isCompatibilityInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value);
