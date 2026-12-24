// S7 independent acceptance tests (SPEC §4.1-4.3). Locked before implementation.
// Fixed here where SPEC is silent:
//   MockSoundboardEngine lives in ./MockSoundboardEngine
//   createSoundboardEngineConfig / normalizeSoundboardRuntimeState live in ./SoundboardEngine
//   SoundboardClipRef = { clipId: string; kind: "builtin" | "user" }
//   SB-ENG-11 controller: createSoundboardController(...).getState() and the command methods.
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyEmergencyBroadcastMute, createDefaultStudioProfile, type StudioProfile } from "../domain/profiles";
import { createSceneFromTemplate } from "../domain/scene";
import type { LiveCasterNative } from "./LiveCasterNative";
import { MockLiveCaster } from "./MockLiveCaster";
import { MockSoundboardEngine } from "./MockSoundboardEngine";
import { createSoundboardEngineConfig, normalizeSoundboardRuntimeState } from "./SoundboardEngine";
import { createSoundboardController } from "./soundboardController";

const LOFI = "bgm-lofi-drift";
const PAD = "pad-se-applause";

const prepared = async (engine = new MockSoundboardEngine()) => {
  expect(await engine.prepareClip({ clipId: LOFI, kind: "builtin" })).toEqual({ ok: true });
  expect(await engine.prepareClip({ clipId: "se-applause", kind: "builtin" })).toEqual({ ok: true });
  return engine;
};

const muted = () => applyEmergencyBroadcastMute(createDefaultStudioProfile());
const configFor = (profile: StudioProfile, revision: number, epoch: number) =>
  createSoundboardEngineConfig(profile, revision, epoch);

describe("soundboard engine", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("SB-ENG-01 mock engine reports its capabilities", () => {
    const state = new MockSoundboardEngine().getState();
    expect(state.backend).toBe("mock");
    expect(state.capability).toMatchObject({
      supported: true, auditionWhenIdle: true, userImport: true, sidechain: "simulated"
    });
    expect(state.bgm.transport).toBe("stopped");
    expect(state.se.activeVoices).toBe(0);
    expect(state.panicEpoch).toBe(0);

    const config = createSoundboardEngineConfig(createDefaultStudioProfile(), 3, 2);
    expect(config).toMatchObject({
      schemaVersion: 1,
      revision: 3,
      panicEpoch: 2,
      bgm: { volume: 0.3, muted: false, loop: true, fadeInMs: 800, fadeOutMs: 1200 },
      se: { volume: 0.8, muted: false },
      ducking: {
        enabled: false, duckBgm: true, thresholdDb: -32, attenuationDb: 12, attackMs: 20, holdMs: 180, releaseMs: 350
      }
    });
    expect(config.se.padVolumes[PAD]).toBe(1);
  });

  it("SB-ENG-02 mock engine prepares built-in clips", async () => {
    const engine = new MockSoundboardEngine();
    const seen: (string | undefined)[] = [];
    engine.subscribe((state) => seen.push(state.clips[LOFI]));
    expect(await engine.prepareClip({ clipId: LOFI, kind: "builtin" })).toEqual({ ok: true });
    const statuses = seen.filter((status, i) => status !== undefined && status !== seen[i - 1]);
    expect(statuses).toEqual(["loading", "ready"]);
    expect(engine.getState().clips[LOFI]).toBe("ready");
  }, 30_000);

  it("SB-ENG-03 mock engine plays, pauses, resumes and stops", async () => {
    const engine = await prepared();
    expect(await engine.playBgm(LOFI)).toEqual({ ok: true });
    engine.advance(1000);
    expect(engine.getState().bgm).toMatchObject({ transport: "playing", trackId: LOFI, durationMs: 24000 });
    expect(Math.abs(engine.getState().bgm.positionMs - 1000)).toBeLessThanOrEqual(1);

    expect(await engine.pauseBgm()).toEqual({ ok: true });
    engine.advance(10);
    expect(engine.getState().bgm.transport).toBe("paused");
    const pausedAt = engine.getState().bgm.positionMs;
    expect(Math.abs(pausedAt - 1005)).toBeLessThanOrEqual(1);
    engine.advance(500);
    expect(engine.getState().bgm.positionMs).toBe(pausedAt);

    expect(await engine.resumeBgm()).toEqual({ ok: true });
    engine.advance(100);
    expect(engine.getState().bgm.transport).toBe("playing");
    expect(Math.abs(engine.getState().bgm.positionMs - (pausedAt + 100))).toBeLessThanOrEqual(1);

    expect(await engine.stopBgm()).toEqual({ ok: true });
    expect(engine.getState().bgm.transport).toBe("stopping");
    engine.advance(1210);
    expect(engine.getState().bgm).toMatchObject({ transport: "stopped", positionMs: 0 });
  }, 30_000);

  it("SB-ENG-04 playing an unprepared or missing clip fails with a fixed code", async () => {
    const engine = new MockSoundboardEngine();
    const before = engine.getState().bgm;
    expect(await engine.playBgm("sb-bgm-missing")).toEqual({ ok: false, code: "clip-missing" });
    expect(await engine.playBgm(LOFI)).toEqual({ ok: false, code: "clip-missing" });
    expect(engine.getState().bgm).toEqual(before);
    expect(engine.getState().se.activeVoices).toBe(0);
  });

  it("SB-ENG-05 panic updates state synchronously", async () => {
    const engine = await prepared();
    await engine.playBgm(LOFI);
    await engine.triggerPad(PAD);
    engine.advance(100);
    const epoch = engine.getState().panicEpoch;
    const notified: string[] = [];
    engine.subscribe((state) => notified.push(state.bgm.transport));
    const pending = engine.panicStop("privacy-shield");
    const state = engine.getState();
    expect(state.bgm.transport).toBe("stopped");
    expect(state.se.activeVoices).toBe(0);
    expect(state.panicEpoch).toBe(epoch + 1);
    expect(notified.at(-1)).toBe("stopped");
    expect(await pending).toEqual({ ok: true });
  }, 30_000);

  it("SB-ENG-06 drops stale configs after a panic", async () => {
    const engine = await prepared();
    const epoch = engine.getState().panicEpoch;
    expect(await engine.configure(configFor(muted(), 1, epoch))).toEqual({ ok: true });
    await engine.panicStop("privacy-shield");
    expect(await engine.configure(configFor(createDefaultStudioProfile(), 2, epoch))).toEqual({
      ok: false, code: "stale-config"
    });
    expect(await engine.triggerPad(PAD)).toEqual({ ok: false, code: "bus-muted" });
    expect(engine.getState().se.activeVoices).toBe(0);
  }, 30_000);

  it("SB-ENG-07 keeps the newest revision", async () => {
    const engine = await prepared();
    const epoch = engine.getState().panicEpoch;
    expect(await engine.configure(configFor(muted(), 5, epoch))).toEqual({ ok: true });
    await engine.configure(configFor(createDefaultStudioProfile(), 4, epoch));
    expect(await engine.triggerPad(PAD)).toEqual({ ok: false, code: "bus-muted" });
    expect(await engine.configure(configFor(createDefaultStudioProfile(), 6, epoch))).toEqual({ ok: true });
    expect(await engine.triggerPad(PAD)).toEqual({ ok: true });
  }, 30_000);

  it("SB-ENG-08 notifies subscribers and unsubscribes cleanly", async () => {
    const engine = await prepared();
    const listener = vi.fn();
    const unsubscribe = engine.subscribe(listener);
    listener.mockClear();
    await engine.playBgm(LOFI);
    expect(listener).toHaveBeenCalled();
    unsubscribe();
    listener.mockClear();
    await engine.stopBgm();
    await engine.panicStop("user");
    expect(listener).not.toHaveBeenCalled();
    engine.dispose();
  }, 30_000);

  it("SB-ENG-09 MockLiveCaster exposes a soundboard engine", () => {
    expect(new MockLiveCaster().soundboard).toBeInstanceOf(MockSoundboardEngine);
    const injected = new MockSoundboardEngine();
    expect(new MockLiveCaster({ soundboard: injected }).soundboard).toBe(injected);
  });

  it("SB-ENG-10 MockLiveCaster stop halts soundboard playback", async () => {
    vi.useFakeTimers();
    const engine = await prepared();
    const caster = new MockLiveCaster({ soundboard: engine });
    const base = createDefaultStudioProfile();
    const profile: StudioProfile = {
      ...base,
      destination: { ...base.destination, streamKey: "mock-only-0123456789" }
    };
    await caster.prepare(createSceneFromTemplate("main"), profile, "soundboard-test");
    await caster.start();
    expect(caster.getSnapshot().state.status).toBe("live");
    await engine.playBgm(LOFI);
    engine.advance(100);
    await caster.stop();
    expect(engine.getState().bgm).toMatchObject({ transport: "stopped", lastStopReason: "stream-stop" });
    expect(caster.getSnapshot().state.status).toBe("stopping");
    await vi.advanceTimersByTimeAsync(450);
    expect(caster.getSnapshot().state.status).toBe("idle");
    expect(Object.keys(caster.getSnapshot()).sort()).toEqual(["health", "platform", "state"]);
  }, 30_000);

  it("SB-ENG-11 engines without a soundboard are reported as unavailable", async () => {
    const native = { getSnapshot: vi.fn() } as unknown as LiveCasterNative;
    expect(native.soundboard).toBeUndefined();
    const controller = createSoundboardController({
      engine: native.soundboard,
      getProfile: () => createDefaultStudioProfile(),
      onProfileChange: vi.fn(),
      now: () => 0
    });
    expect(controller.getState()).toMatchObject({ backend: "unavailable", capability: { supported: false } });
    const unsupported = { ok: false, code: "not-supported" };
    expect(await controller.playBgm(LOFI)).toEqual(unsupported);
    expect(await controller.pauseBgm()).toEqual(unsupported);
    expect(await controller.resumeBgm()).toEqual(unsupported);
    expect(await controller.stopBgm()).toEqual(unsupported);
    expect(await controller.triggerPad(PAD)).toEqual(unsupported);
    expect(await controller.stopAllSe()).toEqual(unsupported);
    expect(await controller.panicStop("privacy-shield")).toEqual(unsupported);
  });

  it("SB-ENG-12 runtime state normaliser repairs hostile payloads", () => {
    for (const input of [null, undefined, 0, "x", [], {}, { backend: "evil", capability: "yes" }]) {
      const state = normalizeSoundboardRuntimeState(input);
      expect(state.backend).toBe("unavailable");
      expect(state.capability.supported).toBe(false);
      expect(state.bgm.transport).toBe("stopped");
      expect(state.se).toMatchObject({ activeVoices: 0, activePadIds: [] });
      expect(state.ducking.currentGain).toBe(1);
      expect(state.clips).toEqual({});
    }
    const hostile = normalizeSoundboardRuntimeState({
      backend: "mock",
      capability: { supported: "true", sidechain: 5 },
      bgm: { transport: "exploding", positionMs: -5, durationMs: NaN, trackId: 7 },
      se: { activeVoices: -3, activePadIds: "no", stolenVoices: Infinity },
      ducking: { currentGain: 9, sidechainStatus: "??", active: "yes" },
      clips: { a: "ready", b: "weird" },
      panicEpoch: "4"
    });
    expect(hostile.capability.supported).toBe(false);
    expect(hostile.bgm.transport).toBe("stopped");
    expect(hostile.bgm.positionMs).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(hostile.bgm.durationMs)).toBe(true);
    expect(hostile.se.activeVoices).toBe(0);
    expect(hostile.se.activePadIds).toEqual([]);
    expect(Number.isFinite(hostile.se.stolenVoices)).toBe(true);
    expect(hostile.ducking.currentGain).toBeGreaterThanOrEqual(0);
    expect(hostile.ducking.currentGain).toBeLessThanOrEqual(1);
    expect(["ok", "mic-unavailable", "mic-muted", "unsupported"]).toContain(hostile.ducking.sidechainStatus);
    expect(hostile.clips.b).not.toBe("weird");
    expect(Number.isFinite(hostile.panicEpoch)).toBe(true);
  });
});
