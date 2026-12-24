// S7 independent acceptance tests (SPEC §4.4). Locked before implementation.
// Fixed here where SPEC is silent: `new WebSoundboardEngine()` reads browser globals, and the
// explicit mic opt-in is `enableMicSidechain(): Promise<SoundboardCommandResult>`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultStudioProfile } from "../domain/profiles";
import { createSoundboardEngineConfig } from "../native/SoundboardEngine";

const LOFI = "bgm-lofi-drift";
const PAD = "pad-se-applause";
const NOW = 10;

type ParamCall = { method: string; value: number; time: number };

const createFakeAudio = ({ blocked = false } = {}) => {
  const calls: ParamCall[] = [];
  const contexts: FakeContext[] = [];

  const param = (initial = 1) => {
    const record = (method: string) => (value = 0, time = 0) => {
      calls.push({ method, value, time });
      return target;
    };
    const target = {
      value: initial,
      setValueAtTime: record("setValueAtTime"),
      linearRampToValueAtTime: record("linearRampToValueAtTime"),
      exponentialRampToValueAtTime: record("exponentialRampToValueAtTime"),
      setTargetAtTime: record("setTargetAtTime"),
      cancelScheduledValues: (time = 0) => record("cancelScheduledValues")(0, time),
      cancelAndHoldAtTime: (time = 0) => record("cancelAndHoldAtTime")(0, time)
    };
    return target;
  };

  const node = (kind: string, extra: Record<string, unknown> = {}) => {
    const connections: { kind: string }[] = [];
    return {
      kind,
      connections,
      connect: (to: { kind: string }) => {
        connections.push(to);
        return to;
      },
      disconnect: () => undefined,
      ...extra
    };
  };

  type FakeSource = ReturnType<typeof node> & { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> };

  class FakeContext {
    currentTime = NOW;
    sampleRate = 48000;
    state = "suspended";
    destination = node("destination");
    sources: FakeSource[] = [];
    micSources: ReturnType<typeof node>[] = [];
    analysers: ReturnType<typeof node>[] = [];
    resume = vi.fn(async () => {
      if (!blocked) this.state = "running";
    });
    suspend = vi.fn(async () => undefined);
    close = vi.fn(async () => {
      this.state = "closed";
    });
    constructor() {
      contexts.push(this);
    }
    createGain() {
      return node("gain", { gain: param() });
    }
    createBufferSource(): FakeSource {
      const source = node("source", {
        buffer: null as unknown,
        loop: false,
        loopStart: 0,
        loopEnd: 0,
        onended: null as unknown,
        playbackRate: param(),
        start: vi.fn(),
        stop: vi.fn()
      }) as ReturnType<typeof node> & { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> };
      this.sources?.push(source as never);
      return source;
    }
    createBuffer(numberOfChannels: number, length: number, sampleRate: number) {
      const data = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
      return {
        numberOfChannels, length, sampleRate, duration: length / sampleRate,
        getChannelData: (channel: number) => data[channel],
        copyToChannel: (from: Float32Array, channel: number) => data[channel].set(from)
      };
    }
    createAnalyser() {
      const analyser = node("analyser", {
        fftSize: 2048,
        frequencyBinCount: 1024,
        smoothingTimeConstant: 0,
        getFloatTimeDomainData: (out: Float32Array) => out.fill(0),
        getByteTimeDomainData: (out: Uint8Array) => out.fill(128)
      });
      this.analysers.push(analyser);
      return analyser;
    }
    createMediaStreamSource() {
      const source = node("mic");
      this.micSources.push(source);
      return source;
    }
  }

  return { FakeContext, contexts, calls };
};

const install = ({ blocked = false, denyMic = false } = {}) => {
  const audio = createFakeAudio({ blocked });
  const track = { stop: vi.fn(), kind: "audio" };
  const getUserMedia = vi.fn(async (_constraints: unknown) => {
    if (denyMic) throw new Error("NotAllowedError: /private/raw detail");
    return { getTracks: () => [track], getAudioTracks: () => [track] };
  });
  vi.stubGlobal("AudioContext", audio.FakeContext);
  vi.stubGlobal("window", {
    AudioContext: audio.FakeContext,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => undefined
  });
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  return { ...audio, getUserMedia, track };
};

const createEngine = async () => {
  const { WebSoundboardEngine } = await import("./WebSoundboardEngine");
  return new WebSoundboardEngine();
};

const duckingConfig = (revision: number, epoch: number) => {
  const base = createDefaultStudioProfile();
  return createSoundboardEngineConfig(
    { ...base, micEffects: { ...base.micEffects, duckingEnabled: true } },
    revision,
    epoch
  );
};

const engines: { dispose(): void }[] = [];
const started = async () => {
  const engine = await createEngine();
  engines.push(engine);
  expect(await engine.configure(duckingConfig(1, engine.getState().panicEpoch))).toEqual({ ok: true });
  expect(await engine.prepareClip({ clipId: LOFI, kind: "builtin" })).toEqual({ ok: true });
  expect(await engine.prepareClip({ clipId: "se-applause", kind: "builtin" })).toEqual({ ok: true });
  return engine;
};

describe("web soundboard engine", () => {
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(() => {
    engines.splice(0).forEach((engine) => engine.dispose());
    vi.unstubAllGlobals();
  });

  it("SB-WEB-01 web engine imports without browser globals", async () => {
    vi.stubGlobal("window", undefined);
    vi.stubGlobal("navigator", undefined);
    vi.stubGlobal("AudioContext", undefined);
    const engine = await createEngine();
    expect(engine.getState().bgm.transport).toBe("stopped");
    expect(() => engine.dispose()).not.toThrow();
  });

  it("SB-WEB-02 web engine creates the audio context only on a user action", async () => {
    const fake = install();
    const engine = await createEngine();
    engines.push(engine);
    expect(fake.contexts).toHaveLength(0);
    await engine.prepareClip({ clipId: LOFI, kind: "builtin" });
    expect(await engine.playBgm(LOFI)).toEqual({ ok: true });
    expect(fake.contexts).toHaveLength(1);
    expect(fake.contexts[0].resume).toHaveBeenCalled();
  }, 30_000);

  it("SB-WEB-03 web engine schedules fades with linear ramps", async () => {
    const fake = install();
    const engine = await started();
    const rampsAt = (time: number) =>
      fake.calls.filter((call) => call.method === "linearRampToValueAtTime" && Math.abs(call.time - time) < 1e-6);
    await engine.playBgm(LOFI);
    expect(rampsAt(NOW + 0.8).some((call) => call.value > 0)).toBe(true);
    await engine.stopBgm();
    expect(rampsAt(NOW + 1.2).some((call) => call.value === 0)).toBe(true);
  }, 30_000);

  it("SB-WEB-04 web engine panic cancels ramps and stops sources", async () => {
    const fake = install();
    const engine = await started();
    await engine.playBgm(LOFI);
    await engine.triggerPad(PAD);
    const sources = fake.contexts[0].sources as unknown as { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }[];
    const playing = sources.filter((source) => source.start.mock.calls.length > 0);
    expect(playing.length).toBeGreaterThanOrEqual(2);
    fake.calls.length = 0;
    const pending = engine.panicStop("privacy-shield");
    expect(engine.getState().bgm.transport).toBe("stopped");
    expect(engine.getState().se.activeVoices).toBe(0);
    await pending;
    expect(fake.calls.some((call) => call.method === "cancelScheduledValues")).toBe(true);
    expect(fake.calls.some((call) => call.method === "setValueAtTime" && call.value === 0)).toBe(true);
    for (const source of playing) expect(source.stop).toHaveBeenCalled();
  }, 30_000);

  it("SB-WEB-05 web engine never requests the mic without an explicit call", async () => {
    const fake = install();
    const engine = await started();
    await engine.playBgm(LOFI);
    await engine.pauseBgm();
    await engine.resumeBgm();
    await engine.triggerPad(PAD);
    await engine.stopAllSe();
    await engine.stopBgm();
    await engine.configure(duckingConfig(2, engine.getState().panicEpoch));
    await engine.panicStop("privacy-shield");
    expect(fake.getUserMedia).not.toHaveBeenCalled();
  }, 30_000);

  it("SB-WEB-06 web engine never routes the mic to the destination", async () => {
    const fake = install();
    const engine = await started();
    await engine.playBgm(LOFI);
    expect(await engine.enableMicSidechain()).toEqual({ ok: true });
    expect(fake.getUserMedia).toHaveBeenCalledTimes(1);
    expect(fake.getUserMedia.mock.calls[0][0]).toEqual({ audio: true });
    const context = fake.contexts[0];
    expect(context.micSources).toHaveLength(1);
    expect(context.micSources[0].connections.map((to) => to.kind)).toEqual(["analyser"]);
    for (const analyser of context.analysers) expect(analyser.connections).toEqual([]);
  }, 30_000);

  it("SB-WEB-07 web engine keeps playing when the mic is denied", async () => {
    install({ denyMic: true });
    const engine = await started();
    await engine.playBgm(LOFI);
    await engine.enableMicSidechain();
    const state = engine.getState();
    expect(state.ducking.sidechainStatus).toBe("mic-unavailable");
    expect(state.ducking.currentGain).toBe(1);
    expect(state.bgm.transport).toBe("playing");
    expect(JSON.stringify(state)).not.toContain("raw detail");
  }, 30_000);

  it("SB-WEB-08 web engine reports a blocked audio context", async () => {
    install({ blocked: true });
    const engine = await createEngine();
    engines.push(engine);
    await engine.prepareClip({ clipId: LOFI, kind: "builtin" });
    expect(await engine.playBgm(LOFI)).toEqual({ ok: false, code: "audio-context-blocked" });
    expect(engine.getState().bgm.transport).toBe("stopped");
  }, 30_000);

  it("SB-WEB-09 web engine dispose releases the mic and context", async () => {
    const fake = install();
    const engine = await started();
    await engine.playBgm(LOFI);
    await engine.enableMicSidechain();
    engine.dispose();
    engines.splice(0);
    expect(fake.track.stop).toHaveBeenCalled();
    expect(fake.contexts[0].close).toHaveBeenCalled();
  }, 30_000);
});
