import {
  isProductionLive2DRendererBackend,
  normalizeNativeVrmRenderFailureCode,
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
      // Native snapshots are untrusted: a non-array statuses value is dropped instead of being spread.
      const statuses: unknown = sample.live2dRuntimeStatuses;
      if (Array.isArray(statuses)) {
        sample.live2dRuntimeStatuses = [...statuses];
      } else {
        delete sample.live2dRuntimeStatuses;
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
        ...(sample && { ...sample, live2dRuntimeStatuses: Array.isArray(sample.live2dRuntimeStatuses) ? sample.live2dRuntimeStatuses.slice() : undefined }),
        live2dEvidenceVerdict: settled ? "settled" : "unsettled",
        live2dEvidenceViolations: settled ? undefined : violations,
        live2dEvidenceSampleCount: sampleCount,
        live2dEvidenceReadySampleCount: readySampleCount
      }
    };
  }
}

type Live2DRendererStatus = NonNullable<NativeRuntimeComposition["live2dRendererStatus"]>;

const knownRendererStatuses = new Set<string>([
  "not-required",
  "unavailable",
  "sdk-bound-renderer-missing",
  "loading",
  "ready",
  "failed"
] satisfies Live2DRendererStatus[]);

// Every backend name the native bridges can emit; anything else is not echoed to operators.
const knownRendererBackends = new Set<string>([
  "none",
  "cubism-native-metal",
  "cubism-native-metal-binding",
  "cubism-native-opengles",
  "cubism-native-opengles-binding"
]);

// Every numeric Live2D field that crosses the native bridge; TypeScript types are not enforced there.
const countFields = [
  "live2dSourceCount",
  "live2dPosePayloadCount",
  "live2dActivePoseCount",
  "live2dMissingPoseCount",
  "live2dSdkCoreVersion",
  "live2dModelLoadedCount",
  "live2dRenderedSourceCount",
  "live2dRenderMissingCount",
  "live2dRenderFailureCount",
  "live2dRenderAttemptCount",
  "live2dRenderSuccessCount",
  "live2dRenderedPixelCount",
  "live2dPoseAppliedSourceCount",
  "live2dRenderCoalescedRequestCount",
  "live2dEvidenceSampleCount",
  "live2dEvidenceReadySampleCount"
] as const satisfies readonly (keyof NativeRuntimeComposition)[];

// Durations may be fractional; they are never rounded before the latency budget comparison.
const durationFields = [
  "live2dLastRenderDurationMs",
  "live2dMaxRenderDurationMs"
] as const satisfies readonly (keyof NativeRuntimeComposition)[];

const knownCountFields = new Set<string>(countFields);
const knownDurationFields = new Set<string>(durationFields);

/** A non-negative integer, or undefined when the value is omitted or is not a usable count (fractions are not truncated). */
const optionalCount = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;

const count = (value: unknown): number => optionalCount(value) ?? 0;

/** A finite non-negative duration in milliseconds, kept unrounded. */
const optionalDuration = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;

/** A present but non-string failure code is malformed telemetry, so it fails closed as a render failure (never "none"). */
const normalizeLive2DRenderFailureCode = (value: unknown) =>
  value === undefined || value === null || typeof value === "string"
    ? normalizeNativeVrmRenderFailureCode(value)
    : ("render-failure" as const);

type Live2DTelemetryFields = Partial<
  Pick<
    NativeRuntimeComposition,
    | (typeof sampleFields)[number]
    | "live2dEvidenceVerdict"
    | "live2dEvidenceSampleCount"
    | "live2dEvidenceReadySampleCount"
  >
>;

export const normalizeLive2DRenderMetrics = (fields: Live2DTelemetryFields | undefined) => ({
  live2dRenderCoalescedRequestCount: count(fields?.live2dRenderCoalescedRequestCount),
  live2dLastRenderDurationMs: optionalDuration(fields?.live2dLastRenderDurationMs) ?? 0,
  live2dMaxRenderDurationMs: optionalDuration(fields?.live2dMaxRenderDurationMs) ?? 0,
  live2dLastRenderFailureCode: normalizeLive2DRenderFailureCode(fields?.live2dLastRenderFailureCode)
});

/** Operator-facing view of Live2D renderer telemetry with every value bounded to a known string or a safe number. */
export const describeLive2DRendererTelemetry = (fields: Live2DTelemetryFields) => {
  const sourceCount = count(fields.live2dSourceCount);
  const status: Live2DRendererStatus = knownRendererStatuses.has(fields.live2dRendererStatus ?? "")
    ? (fields.live2dRendererStatus as Live2DRendererStatus)
    : sourceCount > 0
      ? "unavailable"
      : "not-required";
  const backend = fields.live2dRendererBackend || "none";

  return {
    // A present but unusable number means the telemetry cannot be trusted, even though it reads as zero below.
    malformedTelemetry:
      countFields.some((key) => fields[key] !== undefined && optionalCount(fields[key]) === undefined) ||
      durationFields.some((key) => fields[key] !== undefined && optionalDuration(fields[key]) === undefined),
    evidenceUnsettled: fields.live2dEvidenceVerdict !== undefined && fields.live2dEvidenceVerdict !== "settled",
    sourceCount,
    posePayloadCount: count(fields.live2dPosePayloadCount),
    activePoseCount: count(fields.live2dActivePoseCount),
    missingPoseCount: count(fields.live2dMissingPoseCount),
    // An omitted or unusable missing-pose count is not evidence of no missing poses.
    missingPoseCountReported: optionalCount(fields.live2dMissingPoseCount) !== undefined,
    status,
    backend: knownRendererBackends.has(backend) ? backend : "unrecognized",
    sdkAvailable: fields.live2dSdkAvailable === true,
    sdkCoreVersion: count(fields.live2dSdkCoreVersion),
    sdkTrustLevel:
      fields.live2dSdkMode === "release"
        ? fields.live2dSdkReleaseTrustVerified === true && fields.live2dSdkFingerprintVerified === true
          ? "release-trusted"
          : "release-unverified"
        : fields.live2dSdkMode === "development"
          ? "development"
          : "none",
    modelLoadedCount: count(fields.live2dModelLoadedCount),
    renderedSourceCount: count(fields.live2dRenderedSourceCount),
    renderedPixelCount: count(fields.live2dRenderedPixelCount),
    // Same fallback as the support bundle: without a reported count every source is treated as missing.
    missingCount: optionalCount(fields.live2dRenderMissingCount) ?? sourceCount,
    failureCount: count(fields.live2dRenderFailureCount),
    // Release proof requires an explicit zero; an omitted failure count is not evidence of no failures.
    failureCountReported: optionalCount(fields.live2dRenderFailureCount) !== undefined,
    poseAppliedSourceCount: count(fields.live2dPoseAppliedSourceCount),
    // Attempts minus successes is not a failure count: iOS cancels in-flight renders on model swap.
    attemptCount: count(fields.live2dRenderAttemptCount),
    successCount: count(fields.live2dRenderSuccessCount),
    coalescedRequestCount: count(fields.live2dRenderCoalescedRequestCount),
    lastRenderDurationMs: optionalDuration(fields.live2dLastRenderDurationMs) ?? 0,
    maxRenderDurationMs: optionalDuration(fields.live2dMaxRenderDurationMs) ?? 0,
    lastFailureCode: normalizeLive2DRenderFailureCode(fields.live2dLastRenderFailureCode)
  };
};

// "idle"/"active" come from the JS pose contract; native compositors add "missing" (no pose payload) and
// "invalid" (unparseable pose JSON) in SampleHandler.summarizeLive2DPosePayloads and AndroidSceneCompositor.
const knownRuntimeStatuses = new Set<string>(["idle", "active", "missing", "invalid"]);

const knownEvidenceViolations = new Set<string>([
  "no-ready-sample",
  "invalid-status",
  "render-failure",
  "pending-renders",
  "sdk-changed"
]);

const boundedList = (value: unknown, known: Set<string>): string[] | undefined =>
  Array.isArray(value)
    ? Array.from(value, (item) => (typeof item === "string" && known.has(item) ? item : "unrecognized"))
    : undefined;

// Mirrors the commercial release gate's Live2D renderer proof (explicit zero failures, every source pose-applied).
export const assessLive2DRendering = (runtime: NativeRuntimeTelemetry) => {
  const renderer = describeLive2DRendererTelemetry(runtime.composition);
  const sourceCount = renderer.sourceCount;
  const rawSourceCount: unknown = runtime.composition.live2dSourceCount;
  // A valid zero (or omitted) source count means no Live2D stream: renderer field types are not evidence then.
  const invalidSourceCount =
    rawSourceCount !== undefined &&
    !(typeof rawSourceCount === "number" && Number.isSafeInteger(rawSourceCount) && rawSourceCount >= 0);
  const malformedTelemetry = renderer.malformedTelemetry && (invalidSourceCount || sourceCount > 0);
  const untrustedSdk = sourceCount > 0 && renderer.sdkTrustLevel !== "release-trusted";
  const inactivePoses = sourceCount > 0 && renderer.activePoseCount < sourceCount;
  const invalidProductionBackend =
    sourceCount > 0 &&
    renderer.status === "ready" &&
    !isProductionLive2DRendererBackend(runtime.platform, runtime.composition.live2dRendererBackend);
  // Release proof requires an explicit zero missing-pose count; an omitted count is not evidence of no missing poses.
  const missingPoseCountReported = renderer.missingPoseCountReported;
  const missingPoses = sourceCount > 0 && (!missingPoseCountReported || renderer.missingPoseCount > 0);
  const incomplete =
    malformedTelemetry ||
    untrustedSdk ||
    inactivePoses ||
    missingPoses ||
    (sourceCount > 0 &&
      (renderer.status !== "ready" ||
        renderer.sdkCoreVersion <= 0 ||
        renderer.posePayloadCount < sourceCount ||
        invalidProductionBackend ||
        !renderer.sdkAvailable ||
        renderer.modelLoadedCount < sourceCount ||
        renderer.renderedSourceCount < sourceCount ||
        renderer.renderedPixelCount <= 0 ||
        renderer.missingCount > 0 ||
        !renderer.failureCountReported ||
        renderer.failureCount > 0 ||
        renderer.poseAppliedSourceCount < sourceCount ||
        renderer.attemptCount <= 0 ||
        renderer.successCount <= 0 ||
        renderer.evidenceUnsettled));
  // Any reported failure code withholds free-form native text, whatever the composition status.
  const hasFailureCode = renderer.lastFailureCode !== "none";
  const withholdMessage = incomplete || hasFailureCode;
  return {
    renderer,
    invalidProductionBackend,
    incomplete,
    malformedTelemetry,
    untrustedSdk,
    inactivePoses,
    missingPoseCountReported,
    withholdMessage,
    recoveredFailure: sourceCount > 0 && hasFailureCode,
    excessiveLatency: sourceCount > 0 && renderer.attemptCount > 0 && renderer.maxRenderDurationMs > 1_000
  };
};

export const withheldLive2DCompositionMessage = "Native Live2D renderer reported a failure; native message withheld.";

/** Composition message that is safe to show: free-form native text is withheld while Live2D telemetry is failing or incomplete. */
export const safeCompositionMessage = (runtime: NativeRuntimeTelemetry): string => {
  return assessLive2DRendering(runtime).withholdMessage
    ? withheldLive2DCompositionMessage
    : runtime.composition.message;
};

export const safeNativeRuntimeMessage = (runtime: NativeRuntimeTelemetry): string =>
  assessLive2DRendering(runtime).withholdMessage ? withheldLive2DCompositionMessage : runtime.message;

/** The exportable form of one Live2D field; undefined drops it. */
const exportLive2DValue = (
  key: string,
  value: unknown,
  renderer: ReturnType<typeof describeLive2DRendererTelemetry>
): unknown => {
  if (knownCountFields.has(key)) {
    return optionalCount(value);
  }
  if (knownDurationFields.has(key)) {
    return optionalDuration(value);
  }
  switch (key) {
    case "live2dSdkAvailable":
    case "live2dSdkFingerprintVerified":
    case "live2dSdkReleaseTrustVerified":
      return value === true;
    case "live2dRendererStatus":
      return renderer.status;
    case "live2dRendererBackend":
      return renderer.backend;
    case "live2dSdkMode":
      return value === "release" || value === "development" ? value : "none";
    case "live2dSdkTrustLevel":
      return renderer.sdkTrustLevel;
    case "live2dLastRenderFailureCode":
      return renderer.lastFailureCode;
    case "live2dEvidenceVerdict":
      return value === "settled" ? "settled" : "unsettled";
    case "live2dEvidenceViolations":
      return boundedList(value, knownEvidenceViolations);
    case "live2dRuntimeStatuses":
      return boundedList(value, knownRuntimeStatuses);
    default:
      // Unknown Live2D keys are never exported.
      return undefined;
  }
};

/** Copy of the composition that is safe to serialize: Live2D fields are bounded or dropped, others untouched. */
export const sanitizeLive2DCompositionForExport = (
  composition: NativeRuntimeComposition
): NativeRuntimeComposition => {
  const renderer = describeLive2DRendererTelemetry(composition);
  return Object.fromEntries(
    Object.entries(composition).flatMap(([key, value]) => {
      if (!live2dKeyMarker.test(key)) {
        return [[key, value]];
      }
      const safe = value === undefined ? undefined : exportLive2DValue(key, value, renderer);
      return safe === undefined ? [] : [[key, safe]];
    })
  ) as unknown as NativeRuntimeComposition;
};

const managedLive2DFields = new Set<string>([
  ...countFields,
  ...durationFields,
  "live2dSdkAvailable",
  "live2dSdkFingerprintVerified",
  "live2dSdkReleaseTrustVerified",
  "live2dRendererStatus",
  "live2dRendererBackend",
  "live2dSdkMode",
  "live2dSdkTrustLevel",
  "live2dLastRenderFailureCode",
  "live2dEvidenceVerdict",
  "live2dEvidenceViolations",
  "live2dRuntimeStatuses"
]);

// Matches both nativeRuntime-shaped keys (live2dSourceCount) and flattened ones (nativeRuntimeLive2dSourceCount).
const live2dKeyPattern = /^(.*?)[Ll]ive2d([A-Z][A-Za-z]*)$/;

const managedLive2DKey = (key: string): { prefix: string; field: string } | undefined => {
  const match = live2dKeyPattern.exec(key);
  const field = match ? `live2d${match[2]}` : "";
  return match && managedLive2DFields.has(field) ? { prefix: match[1], field } : undefined;
};

/** Any key that names Live2D, in any case and with any prefix. */
const live2dKeyMarker = /live2d/i;

// JS-generated render nodes in scene.ts carry these strings in their payload.
const jsGeneratedLive2DStringKeys = new Set<string>(["live2dRuntimePoseJson", "live2dRuntimeStatus"]);

/**
 * Unmanaged Live2D-named fields keep only non-string primitives (JS-generated flags and counts such as
 * visibleLive2DCount or live2dParamAngleX); strings and nested values from native telemetry are dropped.
 */
const exportUnmanagedLive2DValue = (key: string, value: unknown, inScenePayload = false): unknown =>
  inScenePayload && jsGeneratedLive2DStringKeys.has(key) && typeof value === "string"
    ? value
    : value === null || typeof value === "boolean" || typeof value === "number"
      ? value
      : undefined;

/** Copy without the Live2D-named fields that are not managed telemetry and are not safe primitives. */
export const omitUnmanagedLive2DFields = <T extends object>(value: T): T =>
  Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) =>
      !live2dKeyMarker.test(key) || managedLive2DKey(key)
        ? [[key, item]]
        : exportUnmanagedLive2DValue(key, item) === undefined
          ? []
          : [[key, item]]
    )
  ) as T;

// Exported trees are a few levels deep; anything deeper is not diagnostic data.
const maxExportTreeDepth = 64;

/**
 * Apply the composition export rules to Live2D telemetry in nested runtime objects and flattened summary or manifest
 * rows. Booleans normalize via `=== true`. Renderer status, evidence verdict, and SDK mode use safe defaults.
 * Drop invalid counts and durations, and drop unknown Live2D keys except safe primitives and allowlisted scene payload strings.
 * Preserve null and undefined on managed fields.
 */
export const sanitizeLive2DExportTree = <T>(value: T): T =>
  sanitizeExportNode(value, new WeakSet<object>(), 0, "root") as T;

type ExportContext = "root" | "diagnostics" | "scene" | "renderGraph" | "nodes" | "node" | "payload" | undefined;

const childExportContext = (context: ExportContext, key: string): ExportContext => {
  if (context === "root" && key === "diagnostics") {
    return "diagnostics";
  }
  if ((context === "root" || context === "diagnostics") && key === "scene") {
    return "scene";
  }
  if ((context === "root" || context === "scene") && key === "renderGraph") {
    return "renderGraph";
  }
  if (
    (context === "root" || context === "scene" || context === "renderGraph") &&
    (key === "nodes" || key === "sources")
  ) {
    return "nodes";
  }
  return context === "node" && key === "payload" ? "payload" : undefined;
};

/** Undefined drops a cyclic reference or a node past the depth cap; ancestors are tracked so shared nodes survive. */
const sanitizeExportNode = (
  value: unknown,
  ancestors: WeakSet<object>,
  depth: number,
  context: ExportContext
): unknown => {
  if (typeof value === "function") {
    return undefined;
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (ancestors.has(value) || depth >= maxExportTreeDepth) {
    return undefined;
  }
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      const itemContext = context === "renderGraph" || context === "nodes" ? "node" : undefined;
      return Array.from(value, (item) => sanitizeExportNode(item, ancestors, depth + 1, itemContext));
    }
    return sanitizeExportRecord(value as Record<string, unknown>, ancestors, depth, context);
  } finally {
    ancestors.delete(value);
  }
};

const sanitizeExportRecord = (
  value: Record<string, unknown>,
  ancestors: WeakSet<object>,
  depth: number,
  context: ExportContext
): Record<string, unknown> => {
  const groups = new Map<string, Record<string, unknown>>();
  for (const [key, item] of Object.entries(value)) {
    const managed = managedLive2DKey(key);
    if (managed) {
      const group = groups.get(managed.prefix) ?? {};
      group[managed.field] = item;
      groups.set(managed.prefix, group);
    }
  }
  const renderers = new Map(
    [...groups].map(([prefix, fields]) => [prefix, describeLive2DRendererTelemetry(fields as Live2DTelemetryFields)])
  );
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) => {
      const managed = managedLive2DKey(key);
      const renderer = managed && renderers.get(managed.prefix);
      if (!managed || !renderer) {
        if (live2dKeyMarker.test(key) && exportUnmanagedLive2DValue(key, item, context === "payload") === undefined) {
          return [];
        }
        const safe = sanitizeExportNode(item, ancestors, depth + 1, childExportContext(context, key));
        return safe === undefined && item !== undefined ? [] : [[key, safe]];
      }
      if (item === null || item === undefined) {
        return [[key, item]];
      }
      // Unusable values are dropped rather than defaulted: an invalid failure count must not read as an explicit 0.
      const safe = exportLive2DValue(managed.field, item, renderer);
      return safe === undefined ? [] : [[key, safe]];
    })
  );
};

/** Compact Studio label; empty when the session has no Live2D renderer to report. */
export const formatLive2DRendererMetric = (
  fields: Parameters<typeof describeLive2DRendererTelemetry>[0]
): string => {
  const renderer = describeLive2DRendererTelemetry(fields);
  if (renderer.sourceCount <= 0 && renderer.status === "not-required") {
    return "";
  }
  const lastFailure = renderer.lastFailureCode === "none" ? "" : ` last failure ${renderer.lastFailureCode}`;
  return `renderer ${renderer.status} ${renderer.backend} rendered ${renderer.renderedSourceCount}/${renderer.sourceCount} failed ${renderer.failureCountReported ? renderer.failureCount : "unreported"}${lastFailure}`;
};

const formatCount = (value: unknown, omitted = "0"): string =>
  value === undefined ? omitted : (optionalCount(value)?.toString() ?? "invalid");

/** Studio pose label; never throws and never echoes native strings or malformed numbers. */
export const formatLive2DPoseMetricLabel = (
  untrustedFields: (Live2DTelemetryFields & { live2dRuntimeStatuses?: unknown }) | null | undefined
): string => {
  const fields: Live2DTelemetryFields & { live2dRuntimeStatuses?: unknown } =
    typeof untrustedFields === "object" && untrustedFields !== null ? untrustedFields : {};
  const statuses = fields.live2dRuntimeStatuses;
  const statusLabel =
    statuses === undefined || (Array.isArray(statuses) && statuses.length === 0)
      ? ""
      : ` statuses ${(boundedList(statuses, knownRuntimeStatuses) ?? ["unrecognized"]).join("/")}`;
  const renderer = formatLive2DRendererMetric(fields);
  return `live2d ${formatCount(fields.live2dActivePoseCount)}/${formatCount(fields.live2dSourceCount)} active payloads ${formatCount(fields.live2dPosePayloadCount)} missing ${formatCount(fields.live2dMissingPoseCount, optionalCount(fields.live2dSourceCount) ? "unreported" : "0")}${statusLabel}${renderer ? ` ${renderer}` : ""}`;
};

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
