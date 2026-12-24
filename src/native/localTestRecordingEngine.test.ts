// S7 independent acceptance tests (SPEC §3.1, §3.2, §7.1 TR-ENG). Locked before implementation.
// Fixed here where SPEC is silent:
//   src/native/MockLocalTestRecordingEngine.ts named export MockLocalTestRecordingEngine with
//   advance(ms): void, failNextStart(code): void, failNextStop(code): void, holdNextStart(): () => void.
//   Mock transitions (including auto stop inside advance) are visible synchronously on return.
//   src/native/LocalTestRecordingEngine.ts named exports createLocalTestRecordingNativeProfile and the
//   types LocalTestRecordingEngine, LocalTestRecordingStartRequest, NativeLocalTestRecordingModule.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeLocalTestRecordingState, type LocalTestRecordingState } from "../domain/localTestRecording";
import { createDefaultStudioProfile, type StudioProfile } from "../domain/profiles";
import { createDefaultScene } from "../domain/scene";
import {
  createLocalTestRecordingNativeProfile,
  type LocalTestRecordingStartRequest,
  type NativeLocalTestRecordingModule
} from "./LocalTestRecordingEngine";
import { MockLiveCaster } from "./MockLiveCaster";
import { MockLocalTestRecordingEngine } from "./MockLocalTestRecordingEngine";

const request = (
  overrides: Partial<LocalTestRecordingStartRequest> = {},
  maxBytes = 209_715_200
): LocalTestRecordingStartRequest => ({
  schemaVersion: 1,
  clipId: "tr-a-1",
  durationMs: 15000,
  epoch: 0,
  spec: { width: 1280, height: 720, fps: 30, videoBitrateKbps: 3500, audioBitrateKbps: 128, maxBytes },
  includeMic: false,
  ...overrides
});

const recordingEngine = async (): Promise<MockLocalTestRecordingEngine> => {
  const engine = new MockLocalTestRecordingEngine();
  await expect(engine.start(request())).resolves.toEqual({ ok: true });
  return engine;
};

const readyEngine = async (): Promise<MockLocalTestRecordingEngine> => {
  const engine = await recordingEngine();
  engine.advance(15000);
  expect(engine.getState().status).toBe("ready");
  return engine;
};

describe("mock local test recording engine", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("TR-ENG-01 starts idle with the mock capability", () => {
    const state = new MockLocalTestRecordingEngine().getState();
    expect(state.backend).toBe("mock");
    expect(state.capability).toEqual({
      supported: true, reason: null, audio: "broadcast-mix", playback: "none", export: false
    });
    expect(state.status).toBe("idle");
    expect(state.epoch).toBe(0);
    expect(state.clip).toBeNull();
    expect(normalizeLocalTestRecordingState(state)).toEqual(state);
  });

  it("TR-ENG-02 records and advances virtual progress", async () => {
    const engine = await recordingEngine();
    expect(engine.getState().status).toBe("recording");
    engine.advance(7000);
    expect(engine.getState().elapsedMs).toBe(7000);
    expect(engine.getState().recordedBytes).toBe(3_174_500);
  });

  it("TR-ENG-03 stops at the requested duration with a deterministic clip", async () => {
    const run = async () => {
      const engine = new MockLocalTestRecordingEngine({ now: () => 1234.9 });
      await engine.start(request());
      engine.advance(7000);
      engine.advance(8000);
      return engine.getState();
    };
    const state = await run();
    expect(state.status).toBe("ready");
    expect(state.stopReason).toBe("max-duration");
    expect(state.clip).toEqual({
      clipId: "tr-a-1", durationMs: 15000, width: 1280, height: 720, fps: 30, videoBitrateKbps: 3500,
      audioBitrateKbps: 128, mimeType: "video/mp4", audioIncluded: true, byteLength: 6_802_500,
      createdAt: 1234
    });
    expect((await run()).clip).toEqual(state.clip);
  });

  it("TR-ENG-04 stops at the byte limit", async () => {
    const engine = new MockLocalTestRecordingEngine();
    await engine.start(request({}, 1_000_000));
    engine.advance(3000);
    const state = engine.getState();
    expect(state.status).toBe("ready");
    expect(state.stopReason).toBe("byte-limit");
    expect(state.clip?.durationMs).toBe(2206);
    expect(state.clip?.byteLength).toBe(1_000_000);
  });

  it("TR-ENG-05 commits abort synchronously", async () => {
    const engine = await recordingEngine();
    const pending = engine.abort("privacy-shield");
    const state = engine.getState();
    expect(state.status).toBe("idle");
    expect(state.clip).toBeNull();
    expect(state.epoch).toBe(1);
    expect(state.lastAbortReason).toBe("privacy-shield");
    await expect(pending).resolves.toEqual({ ok: true });

    const fresh = new MockLocalTestRecordingEngine();
    await fresh.abort("user");
    expect(fresh.getState().epoch).toBe(1);
    expect(fresh.getState().lastAbortReason).toBeNull();
  });

  it("TR-ENG-06 rejects a stale epoch without changing state", async () => {
    const engine = new MockLocalTestRecordingEngine();
    const before = engine.getState();
    await expect(engine.start(request({ epoch: 5 }))).resolves.toEqual({ ok: false, code: "stale-request" });
    expect(engine.getState()).toEqual(before);
  });

  it("TR-ENG-07 validates the start request", async () => {
    const start = async (overrides: Record<string, unknown>) =>
      new MockLocalTestRecordingEngine().start({ ...request(), ...overrides } as LocalTestRecordingStartRequest);
    for (const durationMs of [4999, 120001, 15000.5]) {
      await expect(start({ durationMs })).resolves.toEqual({ ok: false, code: "invalid-duration" });
    }
    for (const override of [{ clipId: "../x" }, { schemaVersion: 2 }, { spec: undefined }]) {
      await expect(start(override)).resolves.toEqual({ ok: false, code: "invalid-request" });
    }
    const busy = await recordingEngine();
    await expect(busy.start(request({ clipId: "tr-a-2" }))).resolves.toEqual({ ok: false, code: "recording-busy" });
  });

  it("TR-ENG-08 handles stop and discard when nothing is recording", async () => {
    const idle = new MockLocalTestRecordingEngine();
    await expect(idle.stop("user")).resolves.toEqual({ ok: false, code: "not-recording" });
    await expect(idle.discard()).resolves.toEqual({ ok: true });
    const ready = await readyEngine();
    await expect(ready.discard()).resolves.toEqual({ ok: true });
    expect(ready.getState().status).toBe("idle");
    expect(ready.getState().clip).toBeNull();
  });

  it("TR-ENG-09 finalizes a user stop", async () => {
    const engine = await recordingEngine();
    engine.advance(7000);
    await expect(engine.stop("user")).resolves.toEqual({ ok: true });
    const state = engine.getState();
    expect(state.status).toBe("ready");
    expect(state.stopReason).toBe("user");
    expect(state.clip?.durationMs).toBe(7000);
  });

  it("TR-ENG-10 replaces the old clip on restart and cancels a held start", async () => {
    const engine = await readyEngine();
    await expect(engine.start(request({ clipId: "tr-a-2", epoch: engine.getState().epoch }))).resolves.toEqual({
      ok: true
    });
    expect(engine.getState().status).toBe("recording");
    expect(engine.getState().clip).toBeNull();

    const held = new MockLocalTestRecordingEngine();
    const release = held.holdNextStart();
    const pending = held.start(request());
    await held.abort("user");
    release();
    await expect(pending).resolves.toEqual({ ok: false, code: "cancelled" });
    expect(held.getState().status).toBe("idle");
  });

  it("TR-ENG-11 notifies subscribers and isolates listener errors", async () => {
    const engine = new MockLocalTestRecordingEngine();
    let armed = false;
    const seen: LocalTestRecordingState["status"][] = [];
    const removed = vi.fn();
    engine.subscribe(() => {
      if (armed) throw new Error("listener");
    });
    engine.subscribe((state) => { seen.push(state.status); });
    const unsubscribe = engine.subscribe(removed);
    armed = true;

    await expect(engine.start(request())).resolves.toEqual({ ok: true });
    expect(seen).toContain("recording");
    const calls = removed.mock.calls.length;
    expect(calls).toBeGreaterThan(0);
    unsubscribe();
    engine.advance(15000);
    expect(seen.at(-1)).toBe("ready");
    expect(engine.getState().status).toBe("ready");
    expect(removed).toHaveBeenCalledTimes(calls);
  });

  it("TR-ENG-12 uses no timers, wall clock or randomness", async () => {
    vi.useFakeTimers();
    const engine = new MockLocalTestRecordingEngine();
    await engine.start(request());
    engine.advance(15000);
    await engine.discard();
    await engine.start(request({ epoch: engine.getState().epoch }));
    engine.advance(1000);
    await engine.stop("user");
    await engine.abort("user");
    engine.dispose();
    expect(vi.getTimerCount()).toBe(0);
    const source = readFileSync(new URL("./MockLocalTestRecordingEngine.ts", import.meta.url), "utf8");
    for (const banned of [
      "setTimeout", "setInterval", "requestAnimationFrame", "Date.now", "performance.now", "Math.random"
    ]) {
      expect(source).not.toContain(banned);
    }
  });

  it("TR-ENG-13 is aborted synchronously by MockLiveCaster prepare", async () => {
    expect(new MockLiveCaster().localTestRecorder).toBeDefined();
    const injected = new MockLocalTestRecordingEngine();
    expect(new MockLiveCaster({ localTestRecorder: injected }).localTestRecorder).toBe(injected);

    for (const make of [recordingEngine, readyEngine]) {
      const recorder = await make();
      const caster = new MockLiveCaster({ localTestRecorder: recorder });
      const pending = caster.prepare(createDefaultScene(), createDefaultStudioProfile(), "prepare-1");
      expect(recorder.getState().status).toBe("idle");
      expect(recorder.getState().clip).toBeNull();
      expect(recorder.getState().lastAbortReason).toBe("stream-start");
      await pending;
    }
  });

  it("TR-ENG-14 surfaces injected start and stop failures", async () => {
    const starting = new MockLocalTestRecordingEngine();
    starting.failNextStart("storage-full");
    await expect(starting.start(request())).resolves.toEqual({ ok: false, code: "storage-full" });
    expect(starting.getState().status).toBe("error");
    expect(starting.getState().lastError).toBe("storage-full");

    const stopping = await recordingEngine();
    stopping.advance(1000);
    stopping.failNextStop("muxer-failed");
    await expect(stopping.stop("user")).resolves.toEqual({ ok: false, code: "muxer-failed" });
    expect(stopping.getState().status).toBe("error");
    expect(stopping.getState().clip).toBeNull();
  });

  it("TR-ENG-15 freezes the native contract", () => {
    const base = createDefaultStudioProfile();
    const profile: StudioProfile = {
      ...base,
      destination: {
        ...base.destination,
        streamKey: "SECRET-KEY-123",
        serverUrl: "rtmps://secret.example/app"
      }
    };
    const payload = createLocalTestRecordingNativeProfile(profile);
    expect(Object.keys(payload).sort()).toEqual([
      "androidPublisherMode", "avatar", "broadcastMixer", "faceTracking", "micEffects", "quality", "soundboard"
    ]);
    const json = JSON.stringify(payload);
    expect(json).not.toContain("SECRET-KEY-123");
    expect(json).not.toContain("secret.example");

    // Type-level contract: missing or extra members fail `tsc`.
    const members: Record<keyof NativeLocalTestRecordingModule, true> = {
      testRecordingEnabled: true,
      testRecordingStart: true,
      testRecordingStop: true,
      testRecordingAbort: true,
      testRecordingDiscard: true,
      testRecordingGetState: true
    };
    expect(Object.keys(members)).toHaveLength(6);
  });

  it("TR-ENG-16 can be reused after dispose", async () => {
    const fresh = new MockLocalTestRecordingEngine();
    fresh.dispose();
    await expect(fresh.start(request({ epoch: fresh.getState().epoch }))).resolves.toEqual({ ok: true });

    const used = await readyEngine();
    used.dispose();
    await expect(used.start(request({ clipId: "tr-a-2", epoch: used.getState().epoch }))).resolves.toEqual({
      ok: true
    });
  });
});
