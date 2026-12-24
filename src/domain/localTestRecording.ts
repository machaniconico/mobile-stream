import type { QualityProfile } from "./profiles";
export type LocalTestRecordingStatus = "idle" | "preparing" | "recording" | "stopping" | "ready" | "error";
export type LocalTestRecordingBackend =
  "unavailable" | "mock" | "web-media-recorder" | "android-mediamuxer" | "ios-assetwriter";
export type LocalTestRecordingStopReason = "user" | "max-duration" | "byte-limit";
export type LocalTestRecordingAbortReason =
  "user" | "stream-start" | "stream-active" | "privacy-shield" | "timeout" | "dispose";

export interface LocalTestRecordingSpec {
  width: number;
  height: number;
  fps: number;
  videoBitrateKbps: number;
  audioBitrateKbps: number;
  maxBytes: number;
}
export interface LocalTestRecordingClip {
  clipId: string;
  durationMs: number;
  width: number;
  height: number;
  fps: number;
  videoBitrateKbps: number;
  audioBitrateKbps: number;
  mimeType: "video/webm" | "video/mp4";
  audioIncluded: boolean;
  byteLength: number;
  createdAt: number;
}
export interface LocalTestRecordingState {
  schemaVersion: 1;
  backend: LocalTestRecordingBackend;
  capability: {
    supported: boolean;
    reason: null | "native-not-linked" | "backend-unsupported" | "media-recorder-unavailable" | "capture-unavailable";
    audio: "none" | "mic-opt-in" | "broadcast-mix";
    playback: "none" | "object-url" | "native-player";
    export: boolean;
  };
  status: LocalTestRecordingStatus;
  requestedDurationMs: number;
  elapsedMs: number;
  recordedBytes: number;
  maxBytes: number;
  clip: LocalTestRecordingClip | null;
  stopReason: LocalTestRecordingStopReason | null;
  lastAbortReason: LocalTestRecordingAbortReason | null;
  audioNotice: null | "mic-unavailable";
  lastError: LocalTestRecordingErrorCode | null;
  epoch: number;
}

export const LOCAL_TEST_RECORDING_SCHEMA_VERSION = 1;
export const localTestRecordingLimits = {
  presetDurationsMs: [15000, 30000, 60000],
  defaultDurationMs: 30000,
  minDurationMs: 5000,
  maxDurationMs: 120000,
  webMaxBytes: 67_108_864,
  nativeMaxBytes: 209_715_200,
  storageMarginBytes: 67_108_864,
  stopGraceMs: 3000,
  stopTimeoutMs: 10000,
  webMaxLongEdge: 1280,
  webMaxFps: 30,
  webMaxVideoBitrateKbps: 4000
} as const;
const limits = localTestRecordingLimits;
const maxElapsed = limits.maxDurationMs + limits.stopGraceMs;
export const localTestRecordingErrorCodes = [
  "not-supported",
  "stream-active",
  "operation-busy",
  "recording-busy",
  "invalid-request",
  "invalid-duration",
  "not-recording",
  "clip-missing",
  "capture-unavailable",
  "permission-denied",
  "storage-full",
  "encoder-failed",
  "muxer-failed",
  "empty-recording",
  "invalid-clip",
  "export-failed",
  "timeout",
  "engine-failed",
  "cancelled",
  "stale-request",
  "unknown"
] as const;
export type LocalTestRecordingErrorCode = (typeof localTestRecordingErrorCodes)[number];
export const localTestRecordingStartTimeoutMs = (backend: LocalTestRecordingBackend) =>
  backend === "android-mediamuxer" || backend === "ios-assetwriter" ? 60000 : 10000;
export const isRecordingBusy = (status: LocalTestRecordingStatus) =>
  status === "preparing" || status === "recording" || status === "stopping";
export const isCommandOnlyError = (code: unknown) => code === "cancelled" || code === "stale-request";
function choice<const T extends string>(v: unknown, values: readonly T[]): T | null {
  return values.find((value) => value === v) ?? null;
}
export const safeLocalTestRecordingErrorCode = (v: unknown) => choice(v, localTestRecordingErrorCodes) ?? "unknown";
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const count = (v: unknown, max = Number.MAX_VALUE) => (finite(v) ? clamp(Math.floor(v), 0, max) : 0);
const integer = (v: unknown, min: number, max: number): v is number =>
  finite(v) && Number.isInteger(v) && v >= min && v <= max;
export function normalizeLocalTestRecordingDurationMs(v: unknown) {
  return finite(v) ? clamp(Math.round(v), limits.minDurationMs, limits.maxDurationMs) : limits.defaultDurationMs;
}
export function resolveLocalTestRecordingSpec(
  { width, height, fps, videoBitrateKbps, audioBitrateKbps }: QualityProfile,
  backend: LocalTestRecordingBackend
): LocalTestRecordingSpec {
  if (backend !== "web-media-recorder")
    return { width, height, fps, videoBitrateKbps, audioBitrateKbps, maxBytes: limits.nativeMaxBytes };
  const scale = Math.min(1, limits.webMaxLongEdge / Math.max(width, height));
  const even = (n: number) => Math.max(2, Math.floor((n * scale) / 2) * 2);
  return {
    width: even(width),
    height: even(height),
    fps: Math.min(fps, limits.webMaxFps),
    videoBitrateKbps: Math.min(videoBitrateKbps, limits.webMaxVideoBitrateKbps),
    audioBitrateKbps,
    maxBytes: limits.webMaxBytes
  };
}
export const isLocalTestRecordingClipId = (id: unknown): id is string =>
  typeof id === "string" && /^tr-[a-z0-9]{1,16}-[a-z0-9]{1,8}$/.test(id);
export const createLocalTestRecordingClipId = (now: number, serial: number) =>
  "tr-" + count(Math.abs(now)).toString(36) + "-" + serial.toString(36);
export function recordingMimeType(value: unknown) {
  return typeof value === "string"
    ? choice(value.split(";")[0].trim().toLowerCase(), ["video/mp4", "video/webm"])
    : null;
}
function record(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
}
export function normalizeLocalTestRecordingClip(input: unknown): LocalTestRecordingClip | null {
  try {
    const {
      clipId,
      width,
      height,
      fps,
      byteLength,
      durationMs,
      mimeType,
      audioIncluded,
      createdAt,
      videoBitrateKbps,
      audioBitrateKbps
    } = record(input);
    const mime = recordingMimeType(mimeType);
    if (
      !mime ||
      !isLocalTestRecordingClipId(clipId) ||
      !integer(width, 2, 7680) ||
      !integer(height, 2, 7680) ||
      !finite(fps) ||
      fps < 1 ||
      fps > 120 ||
      !integer(byteLength, 1, limits.nativeMaxBytes) ||
      !count(durationMs)
    )
      return null;
    const bitrate = (v: unknown) => (finite(v) ? clamp(v, 0, 100000) : 0);
    return {
      clipId,
      width,
      height,
      fps,
      byteLength,
      durationMs: count(durationMs, maxElapsed),
      mimeType: mime,
      audioIncluded: audioIncluded === true,
      createdAt: count(createdAt),
      videoBitrateKbps: bitrate(videoBitrateKbps),
      audioBitrateKbps: bitrate(audioBitrateKbps)
    };
  } catch {
    return null;
  }
}
export function normalizeLocalTestRecordingState(input: unknown): LocalTestRecordingState {
  try {
    const s = record(input),
      c = record(s.capability);
    const backend =
      choice(s.backend, ["mock", "web-media-recorder", "android-mediamuxer", "ios-assetwriter"]) ?? "unavailable";
    const supported = backend !== "unavailable" && c.supported === true;
    let status: LocalTestRecordingStatus = supported
      ? (choice(s.status, ["preparing", "recording", "stopping", "ready", "error"]) ?? "idle")
      : "idle";
    const clip = status === "ready" ? normalizeLocalTestRecordingClip(s.clip) : null;
    let lastError =
      s.lastError == null || isCommandOnlyError(s.lastError) ? null : safeLocalTestRecordingErrorCode(s.lastError);
    if (status === "ready" && !clip) {
      status = "error";
      lastError = "invalid-clip";
    }
    if (status === "error") lastError ??= "unknown";
    return {
      schemaVersion: 1,
      backend,
      status,
      clip,
      lastError,
      capability: {
        supported,
        reason: supported
          ? null
          : (choice(c.reason, ["backend-unsupported", "media-recorder-unavailable", "capture-unavailable"]) ??
            "native-not-linked"),
        audio: choice(c.audio, ["broadcast-mix", "mic-opt-in"]) ?? "none",
        playback: choice(c.playback, ["object-url", "native-player"]) ?? "none",
        export: c.export === true
      },
      requestedDurationMs: normalizeLocalTestRecordingDurationMs(s.requestedDurationMs),
      elapsedMs: status === "idle" ? 0 : count(s.elapsedMs, maxElapsed),
      recordedBytes: status === "idle" ? 0 : count(s.recordedBytes, limits.nativeMaxBytes),
      maxBytes: finite(s.maxBytes) ? clamp(Math.floor(s.maxBytes), 1, limits.nativeMaxBytes) : limits.nativeMaxBytes,
      stopReason:
        status === "ready" || status === "stopping"
          ? choice(s.stopReason, ["user", "max-duration", "byte-limit"])
          : null,
      lastAbortReason: choice(s.lastAbortReason, [
        "user",
        "stream-start",
        "stream-active",
        "privacy-shield",
        "timeout",
        "dispose"
      ]),
      audioNotice: status === "ready" && s.audioNotice === "mic-unavailable" ? s.audioNotice : null,
      epoch: count(s.epoch)
    };
  } catch {
    return normalizeLocalTestRecordingState(null);
  }
}
type Event =
  | { type: "start"; durationMs: number; maxBytes: number }
  | { type: "started" | "discard" }
  | { type: "progress"; elapsedMs: number; recordedBytes: number }
  | { type: "stop"; reason: LocalTestRecordingStopReason }
  | { type: "finalized"; clip: unknown; audioNotice: LocalTestRecordingState["audioNotice"] }
  | { type: "fail"; code: LocalTestRecordingErrorCode }
  | { type: "abort"; reason: LocalTestRecordingAbortReason };
export function reduceLocalTestRecording(s: LocalTestRecordingState, e: Event): LocalTestRecordingState {
  const update = (patch: Partial<LocalTestRecordingState>) => normalizeLocalTestRecordingState({ ...s, ...patch });
  switch (e.type) {
    case "start":
      return isRecordingBusy(s.status)
        ? s
        : update({
            status: "preparing",
            requestedDurationMs: e.durationMs,
            maxBytes: e.maxBytes,
            elapsedMs: 0,
            recordedBytes: 0,
            lastAbortReason: null,
            lastError: null
          });
    case "started":
      return s.status === "preparing" ? update({ status: "recording" }) : s;
    case "progress":
      return s.status === "recording"
        ? update({
            elapsedMs: Math.max(s.elapsedMs, count(e.elapsedMs, s.requestedDurationMs)),
            recordedBytes: Math.max(s.recordedBytes, count(e.recordedBytes))
          })
        : s;
    case "stop":
      return s.status === "recording" ? update({ status: "stopping", stopReason: e.reason }) : s;
    case "finalized": {
      if (s.status !== "stopping") return s;
      const clip = normalizeLocalTestRecordingClip(e.clip);
      return update({
        status: "ready",
        clip,
        audioNotice: e.audioNotice,
        elapsedMs: clip?.durationMs ?? s.elapsedMs,
        recordedBytes: clip?.byteLength ?? s.recordedBytes
      });
    }
    case "fail":
      return !isRecordingBusy(s.status) || isCommandOnlyError(e.code)
        ? s
        : update({ status: "error", lastError: safeLocalTestRecordingErrorCode(e.code) });
    case "discard":
      return s.status === "ready" || s.status === "error" ? update({ status: "idle", lastError: null }) : s;
    case "abort":
      return update({
        status: "idle",
        epoch: s.epoch + 1,
        lastError: null,
        lastAbortReason: s.status === "idle" ? s.lastAbortReason : e.reason
      });
    default:
      return s;
  }
}
