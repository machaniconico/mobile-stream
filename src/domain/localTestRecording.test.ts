// S7 independent acceptance tests (SPEC §2, §7.1 TR-DOM). Locked before implementation.
// Fixed here where SPEC is silent (src/domain/localTestRecording.ts named exports):
//   localTestRecordingLimits, LOCAL_TEST_RECORDING_SCHEMA_VERSION, localTestRecordingErrorCodes,
//   localTestRecordingStartTimeoutMs, safeLocalTestRecordingErrorCode,
//   normalizeLocalTestRecordingDurationMs, resolveLocalTestRecordingSpec(quality, backend),
//   isLocalTestRecordingClipId, createLocalTestRecordingClipId,
//   normalizeLocalTestRecordingClip(input: unknown), normalizeLocalTestRecordingState(input: unknown),
//   reduceLocalTestRecording(state, event)
//   types LocalTestRecordingState, LocalTestRecordingClip, LocalTestRecordingBackend,
//   LocalTestRecordingErrorCode
import { describe, expect, it } from "vitest";
import {
  LOCAL_TEST_RECORDING_SCHEMA_VERSION,
  createLocalTestRecordingClipId,
  isLocalTestRecordingClipId,
  localTestRecordingErrorCodes,
  localTestRecordingLimits,
  localTestRecordingStartTimeoutMs,
  normalizeLocalTestRecordingClip,
  normalizeLocalTestRecordingDurationMs,
  normalizeLocalTestRecordingState,
  reduceLocalTestRecording,
  resolveLocalTestRecordingSpec,
  safeLocalTestRecordingErrorCode,
  type LocalTestRecordingClip,
  type LocalTestRecordingState
} from "./localTestRecording";
import { createDefaultStudioProfile, type QualityFps, type QualityProfile } from "./profiles";

type RecordingEvent = Parameters<typeof reduceLocalTestRecording>[1];

const STATE_KEYS = [
  "audioNotice", "backend", "capability", "clip", "elapsedMs", "epoch", "lastAbortReason", "lastError",
  "maxBytes", "recordedBytes", "requestedDurationMs", "schemaVersion", "status", "stopReason"
];
const CAPABILITY_KEYS = ["audio", "export", "playback", "reason", "supported"];
const CLIP_KEYS = [
  "audioBitrateKbps", "audioIncluded", "byteLength", "clipId", "createdAt", "durationMs", "fps",
  "height", "mimeType", "videoBitrateKbps", "width"
];

const validClip = (overrides: Partial<LocalTestRecordingClip> = {}): LocalTestRecordingClip => ({
  clipId: "tr-abc-1",
  durationMs: 15000,
  width: 1280,
  height: 720,
  fps: 30,
  videoBitrateKbps: 3500,
  audioBitrateKbps: 128,
  mimeType: "video/mp4",
  audioIncluded: true,
  byteLength: 1000,
  createdAt: 1000,
  ...overrides
});

const rawState = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  schemaVersion: 1,
  backend: "mock",
  capability: { supported: true, reason: null, audio: "broadcast-mix", playback: "none", export: false },
  status: "idle",
  requestedDurationMs: 30000,
  elapsedMs: 0,
  recordedBytes: 0,
  maxBytes: 209_715_200,
  clip: null,
  stopReason: null,
  lastAbortReason: null,
  audioNotice: null,
  lastError: null,
  epoch: 0,
  ...overrides
});

const idle = (): LocalTestRecordingState => normalizeLocalTestRecordingState(rawState());

const apply = (state: LocalTestRecordingState, ...events: RecordingEvent[]): LocalTestRecordingState =>
  events.reduce<LocalTestRecordingState>((current, event) => reduceLocalTestRecording(current, event), state);

const startEvent: RecordingEvent = { type: "start", durationMs: 15000, maxBytes: 209_715_200 };
const preparing = () => apply(idle(), startEvent);
const recording = () => apply(preparing(), { type: "started" });
const stopping = () => apply(recording(), { type: "stop", reason: "user" });
const ready = () => apply(stopping(), { type: "finalized", clip: validClip(), audioNotice: null });
const failed = () => apply(recording(), { type: "fail", code: "encoder-failed" });

describe("local test recording domain", () => {
  it("TR-DOM-01 exposes the fixed limits and the 21 error codes in order", () => {
    expect(localTestRecordingLimits).toEqual({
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
    });
    expect(LOCAL_TEST_RECORDING_SCHEMA_VERSION).toBe(1);
    expect([...localTestRecordingErrorCodes]).toEqual([
      "not-supported", "stream-active", "operation-busy", "recording-busy", "invalid-request",
      "invalid-duration", "not-recording", "clip-missing", "capture-unavailable", "permission-denied",
      "storage-full", "encoder-failed", "muxer-failed", "empty-recording", "invalid-clip",
      "export-failed", "timeout", "engine-failed", "cancelled", "stale-request", "unknown"
    ]);
    for (const code of localTestRecordingErrorCodes) expect(safeLocalTestRecordingErrorCode(code)).toBe(code);
    for (const value of ["nope", "/private/x", 42, null, undefined, {}]) {
      expect(safeLocalTestRecordingErrorCode(value)).toBe("unknown");
    }
  });

  it("TR-DOM-02 normalizes durations by rounding and clamping", () => {
    const cases: Array<[unknown, number]> = [
      [15000, 15000], [15000.4, 15000], [4999, 5000], [0, 5000], [120001, 120000],
      [Number.NaN, 30000], [Number.POSITIVE_INFINITY, 30000], ["30000", 30000], [null, 30000], [undefined, 30000]
    ];
    for (const [input, expected] of cases) {
      expect(normalizeLocalTestRecordingDurationMs(input as number), String(input)).toBe(expected);
    }
  });

  const quality = (
    width: number, height: number, fps: QualityFps, videoBitrateKbps: number, audioBitrateKbps: number
  ): QualityProfile => ({
    ...createDefaultStudioProfile().quality, width, height, fps, videoBitrateKbps, audioBitrateKbps
  });

  it("TR-DOM-03 scales and caps the web recording spec", () => {
    const resolve = (input: QualityProfile) => resolveLocalTestRecordingSpec(input, "web-media-recorder");
    expect(resolve(quality(1920, 1080, 60, 9000, 160))).toEqual({
      width: 1280, height: 720, fps: 30, videoBitrateKbps: 4000, audioBitrateKbps: 160, maxBytes: 67_108_864
    });
    expect(resolve(quality(1080, 1920, 30, 3500, 128))).toMatchObject({ width: 720, height: 1280 });
    expect(resolve(quality(1280, 720, 30, 3500, 128))).toEqual({
      width: 1280, height: 720, fps: 30, videoBitrateKbps: 3500, audioBitrateKbps: 128, maxBytes: 67_108_864
    });
    expect(resolve(quality(853, 480, 30, 3500, 128))).toMatchObject({ width: 852, height: 480 });
  });

  it("TR-DOM-04 keeps the broadcast quality for mock and native backends", () => {
    for (const backend of ["mock", "android-mediamuxer", "ios-assetwriter"] as const) {
      expect(resolveLocalTestRecordingSpec(quality(1920, 1080, 60, 9000, 160), backend), backend).toEqual({
        width: 1920, height: 1080, fps: 60, videoBitrateKbps: 9000, audioBitrateKbps: 160, maxBytes: 209_715_200
      });
    }
  });

  it("TR-DOM-05 creates and validates clip ids", () => {
    expect(createLocalTestRecordingClipId(0, 1)).toBe("tr-0-1");
    expect(createLocalTestRecordingClipId(36, 35)).toBe("tr-10-z");
    expect(createLocalTestRecordingClipId(Number.NaN, 1)).toBe("tr-0-1");
    expect(isLocalTestRecordingClipId("tr-abc-1")).toBe(true);
    const rejected: unknown[] = [
      "", "tr--1", "tr-A-1", "../x", "tr-a/b-1", "tr-a-1\u0000", `tr-${"a".repeat(17)}-1`, 42, null, undefined, {}
    ];
    for (const value of rejected) {
      expect(isLocalTestRecordingClipId(value as string), JSON.stringify(value)).toBe(false);
    }
  });

  it("TR-DOM-06 normalizes a valid clip and strips extra keys", () => {
    const clip = normalizeLocalTestRecordingClip({
      ...validClip(),
      mimeType: "video/webm;codecs=vp9,opus",
      path: "/data/x.mp4",
      uri: "content://x",
      url: "blob:x",
      fileName: "x.mp4",
      label: "secret"
    });
    expect(clip?.mimeType).toBe("video/webm");
    expect(Object.keys(clip ?? {}).sort()).toEqual(CLIP_KEYS);
    expect(normalizeLocalTestRecordingClip({ ...validClip(), mimeType: "VIDEO/MP4" })?.mimeType).toBe("video/mp4");
  });

  it("TR-DOM-07 rejects or clamps invalid clip fields", () => {
    const rejected: Array<Record<string, unknown>> = [
      { clipId: "../x" },
      { mimeType: "audio/wav" },
      { durationMs: 0 },
      { width: 1 },
      { height: 7681 },
      { fps: 0 },
      { byteLength: 0 },
      { byteLength: 209_715_201 },
      { byteLength: 1.5 }
    ];
    for (const override of rejected) {
      expect(normalizeLocalTestRecordingClip({ ...validClip(), ...override }), JSON.stringify(override)).toBeNull();
    }
    for (const input of [null, "x", 42, []]) {
      expect(normalizeLocalTestRecordingClip(input), JSON.stringify(input)).toBeNull();
    }
    expect(normalizeLocalTestRecordingClip({ ...validClip(), durationMs: 999999 })?.durationMs).toBe(123000);
    expect(normalizeLocalTestRecordingClip({ ...validClip(), audioIncluded: "yes" })?.audioIncluded).toBe(false);
  });

  it("TR-DOM-08 normalizes any input into the exact key set idempotently without throwing", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    circular.capability = circular;
    circular.clip = circular;
    const throwingGetter = Object.defineProperty({}, "status", {
      enumerable: true,
      get: () => { throw new Error("hostile"); }
    });
    const hostile: unknown[] = [
      undefined, null, "garbage", 42, [], {}, circular, throwingGetter,
      JSON.parse('{"__proto__":{"status":"ready"},"constructor":{"x":1}}'),
      rawState({ status: "recording", elapsedMs: 1e308, recordedBytes: -5, maxBytes: "x", epoch: -3.5 }),
      rawState({ capability: null, clip: "x", status: 7 })
    ];
    for (const [index, input] of hostile.entries()) {
      const output = normalizeLocalTestRecordingState(input);
      expect(Object.keys(output).sort(), `input ${index}`).toEqual(STATE_KEYS);
      expect(Object.keys(output.capability).sort(), `input ${index}`).toEqual(CAPABILITY_KEYS);
      expect(normalizeLocalTestRecordingState(output), `input ${index}`).toEqual(output);
    }
  });

  it("TR-DOM-09 applies the consistency rules", () => {
    const evil = normalizeLocalTestRecordingState(rawState({ backend: "evil", status: "recording" }));
    expect(evil.backend).toBe("unavailable");
    expect(evil.capability.supported).toBe(false);
    expect(evil.capability.reason).toBe("native-not-linked");
    expect(evil.status).toBe("idle");

    const badClip = normalizeLocalTestRecordingState(rawState({ status: "ready", clip: { clipId: "nope" } }));
    expect(badClip.status).toBe("error");
    expect(badClip.lastError).toBe("invalid-clip");

    expect(normalizeLocalTestRecordingState(rawState({ status: "recording", clip: validClip() })).clip).toBeNull();
    expect(normalizeLocalTestRecordingState(rawState({ status: "error" })).lastError).toBe("unknown");
    expect(normalizeLocalTestRecordingState(rawState({ lastError: "cancelled" })).lastError).toBeNull();

    const quiet = normalizeLocalTestRecordingState(rawState({ elapsedMs: 500, recordedBytes: 900 }));
    expect(quiet.elapsedMs).toBe(0);
    expect(quiet.recordedBytes).toBe(0);
  });

  it("TR-DOM-10 never leaks paths or URLs", () => {
    const error = normalizeLocalTestRecordingState(
      rawState({ status: "error", lastError: "/data/user/0/x.mp4", path: "file:///x" })
    );
    expect(error.lastError).toBe("unknown");
    const clip = normalizeLocalTestRecordingState(
      rawState({ status: "ready", clip: { ...validClip(), clipId: "file:///x" }, url: "blob:x", uri: "content://x" })
    );
    expect(clip.clip).toBeNull();
    for (const output of [error, clip]) {
      const json = JSON.stringify(output);
      for (const needle of ["/", "file:", "content:", "blob:"]) expect(json).not.toContain(needle);
    }
  });

  it("TR-DOM-11 walks the happy path through the reducer", () => {
    const first = apply(idle(), startEvent);
    expect(first.status).toBe("preparing");
    expect(first.requestedDurationMs).toBe(15000);
    const second = apply(first, { type: "started" });
    expect(second.status).toBe("recording");
    const third = apply(second, { type: "progress", elapsedMs: 7000, recordedBytes: 1000 });
    expect(third.elapsedMs).toBe(7000);
    expect(third.recordedBytes).toBe(1000);
    const fourth = apply(third, { type: "stop", reason: "user" });
    expect(fourth.status).toBe("stopping");
    expect(fourth.stopReason).toBe("user");
    const fifth = apply(fourth, { type: "finalized", clip: validClip(), audioNotice: null });
    expect(fifth.status).toBe("ready");
    expect(fifth.stopReason).toBe("user");
    expect(fifth.elapsedMs).toBe(15000);
    expect(fifth.clip).toEqual(validClip());
    const sixth = apply(fifth, { type: "discard" });
    expect(sixth.status).toBe("idle");
    expect(sixth.clip).toBeNull();
    expect(sixth.lastError).toBeNull();
  });

  it("TR-DOM-12 returns the same reference for invalid transitions", () => {
    const events: Record<string, RecordingEvent> = {
      started: { type: "started" },
      progress: { type: "progress", elapsedMs: 1, recordedBytes: 1 },
      stop: { type: "stop", reason: "user" },
      finalized: { type: "finalized", clip: validClip(), audioNotice: null },
      fail: { type: "fail", code: "unknown" },
      discard: { type: "discard" },
      start: startEvent,
      cancelled: { type: "fail", code: "cancelled" },
      stale: { type: "fail", code: "stale-request" }
    };
    const table: Array<[string, LocalTestRecordingState, string[]]> = [
      ["idle", idle(), ["started", "progress", "stop", "finalized", "fail", "discard"]],
      ["recording", recording(), ["start", "discard", "cancelled", "stale"]],
      ["ready", ready(), ["stop"]],
      ["preparing", preparing(), ["cancelled", "stale"]],
      ["stopping", stopping(), ["cancelled", "stale"]]
    ];
    for (const [label, state, names] of table) {
      expect(state.status).toBe(label);
      for (const name of names) {
        expect(reduceLocalTestRecording(state, events[name]), `${label} + ${name}`).toBe(state);
      }
    }
  });

  it("TR-DOM-13 keeps progress monotonic and clamps elapsed to the request", () => {
    const later = apply(
      recording(),
      { type: "progress", elapsedMs: 7000, recordedBytes: 1000 },
      { type: "progress", elapsedMs: 5000, recordedBytes: 500 }
    );
    expect(later.elapsedMs).toBe(7000);
    expect(later.recordedBytes).toBe(1000);
    expect(apply(later, { type: "progress", elapsedMs: 99999, recordedBytes: 1000 }).elapsedMs).toBe(15000);
  });

  it("TR-DOM-14 aborts from any state, discards the clip and bumps the epoch", () => {
    for (const source of [recording(), ready()]) {
      const next = apply(source, { type: "abort", reason: "privacy-shield" });
      expect(next.status).toBe("idle");
      expect(next.clip).toBeNull();
      expect(next.lastError).toBeNull();
      expect(next.epoch).toBe(source.epoch + 1);
      expect(next.lastAbortReason).toBe("privacy-shield");
    }
    const fromIdle = apply(idle(), { type: "abort", reason: "privacy-shield" });
    expect(fromIdle.epoch).toBe(1);
    expect(fromIdle.lastAbortReason).toBeNull();
  });

  it("TR-DOM-15 turns an invalid clip into invalid-clip and unsafe codes into unknown", () => {
    const invalid = apply(stopping(), {
      type: "finalized", clip: validClip({ byteLength: 0 }), audioNotice: null
    });
    expect(invalid.status).toBe("error");
    expect(invalid.lastError).toBe("invalid-clip");
    const unsafe = apply(recording(), {
      type: "fail", code: "/secret" as unknown as "unknown"
    });
    expect(unsafe.status).toBe("error");
    expect(unsafe.lastError).toBe("unknown");
    expect(unsafe.clip).toBeNull();
  });

  it("TR-DOM-16 clears previous results when starting again", () => {
    const aborted = apply(recording(), { type: "abort", reason: "user" });
    expect(aborted.lastAbortReason).toBe("user");
    const noticed = apply(stopping(), { type: "finalized", clip: validClip(), audioNotice: "mic-unavailable" });
    expect(noticed.audioNotice).toBe("mic-unavailable");
    for (const source of [aborted, noticed, failed()]) {
      const next = apply(source, startEvent);
      expect(next.status).toBe("preparing");
      expect(next.elapsedMs).toBe(0);
      expect(next.recordedBytes).toBe(0);
      expect(next.lastAbortReason).toBeNull();
      expect(next.lastError).toBeNull();
      expect(next.clip).toBeNull();
      expect(next.stopReason).toBeNull();
      expect(next.audioNotice).toBeNull();
    }
  });

  it("TR-DOM-17 survives a JSON round trip for every status", () => {
    const states = [idle(), preparing(), recording(), stopping(), ready(), failed()];
    expect(states.map((state) => state.status)).toEqual([
      "idle", "preparing", "recording", "stopping", "ready", "error"
    ]);
    for (const state of states) {
      expect(normalizeLocalTestRecordingState(JSON.parse(JSON.stringify(state))), state.status).toEqual(state);
    }
  });

  it("TR-DOM-18 gives each backend its start timeout", () => {
    expect(localTestRecordingStartTimeoutMs("mock")).toBe(10000);
    expect(localTestRecordingStartTimeoutMs("web-media-recorder")).toBe(10000);
    expect(localTestRecordingStartTimeoutMs("android-mediamuxer")).toBe(60000);
    expect(localTestRecordingStartTimeoutMs("ios-assetwriter")).toBe(60000);
    expect(localTestRecordingStartTimeoutMs("unavailable")).toBe(10000);
  });
});
