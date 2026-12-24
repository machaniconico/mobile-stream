// S7 independent acceptance tests (SPEC §4.1, §4.2, §7.1 TR-CTL). Locked before implementation.
// Fixed here where SPEC is silent:
//   named export createLocalTestRecordingController from ./localTestRecordingController returning
//   { getState(), subscribe(listener) => unsubscribe, start(ms, { includeMic }?), stop(), discard(),
//     abort(reason), setStreamStatus(status), setOperationBusy(busy), exportClip(),
//     getPlaybackSource(), dispose() }.
//   Every controller timeout (start, watchdog, stop) is registered through options.schedule and
//   released through options.cancelSchedule.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  createLocalTestRecordingClipId,
  isLocalTestRecordingClipId,
  normalizeLocalTestRecordingState,
  reduceLocalTestRecording,
  resolveLocalTestRecordingSpec,
  type LocalTestRecordingAbortReason,
  type LocalTestRecordingState,
  type LocalTestRecordingStopReason
} from "../domain/localTestRecording";
import { createDefaultStudioProfile, type StudioProfile } from "../domain/profiles";
import type {
  LocalTestRecordingEngine,
  LocalTestRecordingResult,
  LocalTestRecordingStartRequest
} from "./LocalTestRecordingEngine";
import { createLocalTestRecordingController } from "./localTestRecordingController";
import { MockLocalTestRecordingEngine } from "./MockLocalTestRecordingEngine";

class FakeScheduler {
  private next = 0;
  readonly pending = new Map<number, { fn: () => void; ms: number }>();
  readonly registered: Array<{ handle: number; ms: number }> = [];
  readonly cancelled: number[] = [];

  readonly schedule = (fn: () => void, ms: number): number => {
    const handle = ++this.next;
    this.pending.set(handle, { fn, ms });
    this.registered.push({ handle, ms });
    return handle;
  };

  readonly cancel = (handle: unknown): void => {
    this.cancelled.push(handle as number);
    this.pending.delete(handle as number);
  };

  fire(ms: number): void {
    for (const [handle, task] of [...this.pending]) {
      if (task.ms !== ms) continue;
      this.pending.delete(handle);
      task.fn();
    }
  }
}

/** Never stops on its own and never settles `stop`. */
class StubEngine implements LocalTestRecordingEngine {
  private state: LocalTestRecordingState = normalizeLocalTestRecordingState({
    schemaVersion: 1,
    backend: "mock",
    capability: { supported: true, reason: null, audio: "broadcast-mix", playback: "none", export: false },
    status: "idle"
  });
  private readonly listeners = new Set<(state: LocalTestRecordingState) => void>();
  startRejection: Error | null = null;
  startResult: LocalTestRecordingResult | null = null;
  readonly stops: LocalTestRecordingStopReason[] = [];
  readonly aborts: LocalTestRecordingAbortReason[] = [];
  disposals = 0;

  getState(): LocalTestRecordingState { return this.state; }

  subscribe(listener: (state: LocalTestRecordingState) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  async start(request: LocalTestRecordingStartRequest): Promise<LocalTestRecordingResult> {
    if (this.startRejection) throw this.startRejection;
    if (this.startResult) return this.startResult;
    this.state = reduceLocalTestRecording(this.state, {
      type: "start", durationMs: request.durationMs, maxBytes: request.spec.maxBytes
    });
    this.state = reduceLocalTestRecording(this.state, { type: "started" });
    this.emit();
    return { ok: true };
  }

  stop(reason: LocalTestRecordingStopReason): Promise<LocalTestRecordingResult> {
    this.stops.push(reason);
    return new Promise<LocalTestRecordingResult>(() => {});
  }

  async abort(reason: LocalTestRecordingAbortReason): Promise<LocalTestRecordingResult> {
    this.aborts.push(reason);
    this.state = reduceLocalTestRecording(this.state, { type: "abort", reason });
    this.emit();
    return { ok: true };
  }

  async discard(): Promise<LocalTestRecordingResult> { return { ok: true }; }

  dispose(): void { this.disposals++; }

  emit(): void { this.listeners.forEach((listener) => listener(this.state)); }
}

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

const setup = <E extends LocalTestRecordingEngine>(
  engine: E,
  profile: StudioProfile = createDefaultStudioProfile()
) => {
  const scheduler = new FakeScheduler();
  const controller = createLocalTestRecordingController({
    engine,
    getProfile: () => profile,
    now: () => 1000,
    schedule: scheduler.schedule,
    cancelSchedule: scheduler.cancel
  });
  return { engine, controller, scheduler };
};

const mock = (profile?: StudioProfile) => {
  const context = setup(new MockLocalTestRecordingEngine(), profile);
  return { ...context, startSpy: vi.spyOn(context.engine, "start") };
};

const ok = { ok: true } as const;
const fail = (code: string) => ({ ok: false, code });

describe("local test recording controller", () => {
  it("TR-CTL-01 sends a complete start request", async () => {
    const { engine, controller, startSpy } = mock();
    await engine.abort("user");
    await expect(controller.start(30000)).resolves.toEqual(ok);
    expect(controller.getState().status).toBe("recording");
    const request = startSpy.mock.calls[0][0];
    expect(request.schemaVersion).toBe(1);
    expect(isLocalTestRecordingClipId(request.clipId)).toBe(true);
    expect(request.clipId).toBe(createLocalTestRecordingClipId(1000, 1));
    expect(request.durationMs).toBe(30000);
    expect(request.epoch).toBe(1);
    expect(request.spec).toEqual(resolveLocalTestRecordingSpec(createDefaultStudioProfile().quality, "mock"));
    expect(request.includeMic).toBe(false);
  });

  it("TR-CTL-02 refuses to start while a stream is active", async () => {
    for (const status of ["preparing", "live", "reconnecting", "stopping"] as const) {
      const { controller, startSpy } = mock();
      controller.setStreamStatus(status);
      await expect(controller.start(15000), status).resolves.toEqual(fail("stream-active"));
      expect(startSpy).not.toHaveBeenCalled();
    }
    for (const status of ["idle", "failed"] as const) {
      const { controller } = mock();
      controller.setStreamStatus(status);
      await expect(controller.start(15000), status).resolves.toEqual(ok);
    }
  });

  it("TR-CTL-03 refuses to start while another operation is busy", async () => {
    const { controller, startSpy } = mock();
    controller.setOperationBusy(true);
    await expect(controller.start(15000)).resolves.toEqual(fail("operation-busy"));
    expect(startSpy).not.toHaveBeenCalled();
    controller.setOperationBusy(false);
    await expect(controller.start(15000)).resolves.toEqual(ok);
  });

  it("TR-CTL-04 refuses a second start while recording or pending", async () => {
    const recording = mock();
    await recording.controller.start(15000);
    await expect(recording.controller.start(15000)).resolves.toEqual(fail("recording-busy"));
    expect(recording.startSpy).toHaveBeenCalledTimes(1);

    const pending = mock();
    const release = pending.engine.holdNextStart();
    const first = pending.controller.start(15000);
    await flush();
    await expect(pending.controller.start(15000)).resolves.toEqual(fail("recording-busy"));
    release();
    await expect(first).resolves.toEqual(ok);
    expect(pending.startSpy).toHaveBeenCalledTimes(1);
  });

  it("TR-CTL-05 clamps the requested duration instead of rejecting it", async () => {
    for (const [input, expected] of [[1, 5000], [999999, 120000], [Number.NaN, 30000]]) {
      const { controller, startSpy } = mock();
      await expect(controller.start(input)).resolves.toEqual(ok);
      expect(startSpy.mock.calls[0][0].durationMs).toBe(expected);
    }
  });

  it("TR-CTL-06 lets the engine stop at max duration and releases the watchdog", async () => {
    const { engine, controller, scheduler } = mock();
    await controller.start(15000);
    engine.advance(14999);
    expect(controller.getState().status).toBe("recording");
    engine.advance(1);
    await flush();
    const state = controller.getState();
    expect(state.status).toBe("ready");
    expect(state.stopReason).toBe("max-duration");
    expect(state.clip?.durationMs).toBe(15000);
    const watchdog = scheduler.registered.filter((task) => task.ms === 18000);
    expect(watchdog).toHaveLength(1);
    expect(scheduler.cancelled).toContain(watchdog[0].handle);
  });

  it("TR-CTL-07 forces a stop and then an abort when the engine hangs", async () => {
    const { engine, controller, scheduler } = setup(new StubEngine());
    await expect(controller.start(15000)).resolves.toEqual(ok);
    expect(scheduler.registered.map((task) => task.ms)).toContain(18000);
    scheduler.fire(18000);
    await flush();
    expect(engine.stops).toEqual(["max-duration"]);
    expect(engine.aborts).toEqual([]);
    scheduler.fire(10000);
    await flush();
    expect(engine.aborts).toEqual(["timeout"]);
    expect(controller.getState().status).toBe("idle");
    expect(controller.getState().lastError).toBe("timeout");
  });

  it("TR-CTL-08 aborts synchronously when a stream begins", async () => {
    const recording = mock();
    await recording.controller.start(15000);
    const epoch = recording.controller.getState().epoch;
    recording.controller.setStreamStatus("preparing");
    const state = recording.controller.getState();
    expect(state.status).toBe("idle");
    expect(state.clip).toBeNull();
    expect(state.lastAbortReason).toBe("stream-active");
    expect(state.epoch).toBe(epoch + 1);

    const ready = mock();
    await ready.controller.start(15000);
    ready.engine.advance(15000);
    expect(ready.controller.getState().clip).not.toBeNull();
    ready.controller.setStreamStatus("live");
    expect(ready.controller.getState().status).toBe("idle");
    expect(ready.controller.getState().clip).toBeNull();
  });

  it("TR-CTL-09 commits abort before returning the promise", async () => {
    const { controller } = mock();
    await controller.start(15000);
    const pending = controller.abort("privacy-shield");
    expect(controller.getState().status).toBe("idle");
    await expect(pending).resolves.toEqual(ok);
    expect(controller.getState().lastError).toBeNull();
    expect(controller.getState().lastAbortReason).toBe("privacy-shield");
  });

  it("TR-CTL-10 cancels a pending start on abort", async () => {
    const { engine, controller } = mock();
    const release = engine.holdNextStart();
    const pending = controller.start(15000);
    await flush();
    await controller.abort("privacy-shield");
    release();
    await expect(pending).resolves.toEqual(fail("cancelled"));
    expect(controller.getState().status).toBe("idle");
    expect(controller.getState().clip).toBeNull();
    expect(controller.getState().lastError).toBeNull();
  });

  it("TR-CTL-11 discards a clip and treats discard while recording as a user abort", async () => {
    const ready = mock();
    await ready.controller.start(15000);
    ready.engine.advance(15000);
    await expect(ready.controller.discard()).resolves.toEqual(ok);
    expect(ready.controller.getState().status).toBe("idle");
    expect(ready.controller.getState().clip).toBeNull();
    await expect(ready.controller.discard()).resolves.toEqual(ok);

    const recording = mock();
    await recording.controller.start(15000);
    await expect(recording.controller.discard()).resolves.toEqual(ok);
    expect(recording.controller.getState().status).toBe("idle");
    expect(recording.controller.getState().lastAbortReason).toBe("user");
  });

  it("TR-CTL-12 discards the previous clip before the next start", async () => {
    const { engine, controller, startSpy } = mock();
    await controller.start(15000);
    engine.advance(15000);
    const discardSpy = vi.spyOn(engine, "discard");
    await expect(controller.start(15000)).resolves.toEqual(ok);
    // The engine may also discard internally (E-1), so only presence and order are fixed.
    expect(discardSpy).toHaveBeenCalled();
    expect(discardSpy.mock.invocationCallOrder[0]).toBeLessThan(startSpy.mock.invocationCallOrder[1]);
    expect(startSpy.mock.calls[1][0].clipId).not.toBe(startSpy.mock.calls[0][0].clipId);
  });

  it("TR-CTL-13 maps engine failures to safe codes", async () => {
    const rejecting = setup(new StubEngine());
    rejecting.engine.startRejection = new Error("/data/user/0/secret/x.mp4");
    await expect(rejecting.controller.start(15000)).resolves.toEqual(fail("engine-failed"));

    const unsafe = setup(new StubEngine());
    unsafe.engine.startResult = { ok: false, code: "/private/x" } as unknown as LocalTestRecordingResult;
    await expect(unsafe.controller.start(15000)).resolves.toEqual(fail("unknown"));

    for (const { controller } of [rejecting, unsafe]) {
      const json = JSON.stringify(controller.getState());
      for (const needle of ["secret", "/data", "/private"]) expect(json).not.toContain(needle);
    }
    expect(rejecting.controller.getState().lastError).toBe("engine-failed");
    expect(unsafe.controller.getState().lastError).toBe("unknown");
  });

  it("TR-CTL-14 stays harmless without an engine", async () => {
    const controller = createLocalTestRecordingController({
      engine: undefined,
      getProfile: () => createDefaultStudioProfile(),
      now: () => 1000
    });
    expect(controller.getState().capability.supported).toBe(false);
    await expect(controller.start(15000)).resolves.toEqual(fail("not-supported"));
    await expect(controller.stop()).resolves.toEqual(fail("not-supported"));
    await expect(controller.exportClip()).resolves.toEqual(fail("not-supported"));
    await expect(controller.abort("privacy-shield")).resolves.toEqual(ok);
    await expect(controller.discard()).resolves.toEqual(ok);
    expect(controller.getPlaybackSource()).toBeNull();
  });

  it("TR-CTL-15 honors the broadcast mixer mic state", async () => {
    const includeMic = async (muted: boolean, volume: number) => {
      const base = createDefaultStudioProfile();
      const { controller, startSpy } = mock({
        ...base,
        broadcastMixer: { ...base.broadcastMixer, mic: { muted, volume } }
      });
      await controller.start(15000, { includeMic: true });
      return startSpy.mock.calls[0][0].includeMic;
    };
    expect(await includeMic(true, 1)).toBe(false);
    expect(await includeMic(false, 0)).toBe(false);
    expect(await includeMic(false, 0.5)).toBe(true);
  });

  it("TR-CTL-16 stops on user request", async () => {
    const { engine, controller } = mock();
    await expect(controller.stop()).resolves.toEqual(fail("not-recording"));
    await controller.start(15000);
    engine.advance(7000);
    await expect(controller.stop()).resolves.toEqual(ok);
    const state = controller.getState();
    expect(state.status).toBe("ready");
    expect(state.stopReason).toBe("user");
    expect(state.clip?.durationMs).toBe(7000);
  });

  it("TR-CTL-17 times out a start that never settles", async () => {
    const { engine, controller, scheduler } = mock();
    const abortSpy = vi.spyOn(engine, "abort");
    engine.holdNextStart();
    const pending = controller.start(15000);
    await flush();
    expect(scheduler.registered.map((task) => task.ms)).toContain(10000);
    scheduler.fire(10000);
    await expect(pending).resolves.toEqual(fail("timeout"));
    expect(abortSpy).toHaveBeenCalledWith("timeout");
    expect(controller.getState().status).toBe("idle");
  });

  it("TR-CTL-18 aborts, unsubscribes and disposes on dispose", async () => {
    const { engine, controller } = setup(new StubEngine());
    const disposeSpy = vi.spyOn(engine, "dispose");
    const listener = vi.fn();
    controller.subscribe(listener);
    await controller.start(15000);
    expect(listener).toHaveBeenCalled();
    controller.dispose();
    await flush();
    expect(engine.aborts).toEqual(["dispose"]);
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    const calls = listener.mock.calls.length;
    engine.emit();
    expect(listener).toHaveBeenCalledTimes(calls);
  });

  it("TR-CTL-19 clears errors on success and never stores cancellation codes", async () => {
    const { engine, controller } = setup(new StubEngine());
    engine.startResult = { ok: false, code: "encoder-failed" };
    await controller.start(15000);
    expect(controller.getState().lastError).toBe("encoder-failed");
    engine.startResult = null;
    await expect(controller.start(15000)).resolves.toEqual(ok);
    expect(controller.getState().lastError).toBeNull();

    for (const code of ["cancelled", "stale-request"] as const) {
      const context = setup(new StubEngine());
      context.engine.startResult = { ok: false, code };
      await expect(context.controller.start(15000)).resolves.toEqual(fail(code));
      expect(context.controller.getState().lastError).toBeNull();
    }
  });

  it("TR-CTL-20 keeps the controller and hook free of logging and network", () => {
    for (const file of ["./localTestRecordingController.ts", "./useLocalTestRecordingController.ts"]) {
      const source = readFileSync(new URL(file, import.meta.url), "utf8");
      for (const banned of ["console.", "streamSessionLog", "supportBundle", "fetch("]) {
        expect(source, `${file} ${banned}`).not.toContain(banned);
      }
    }
  });
});
