// S7 independent acceptance tests (SPEC §3.4). Locked before implementation.
// SPEC only names renderSoundboardMix. The other names are fixed here:
//   createSoundboardMixerState()
//   reduceSoundboardMixer(state, config, command) -> { state, result }
//     command: { type: "play-bgm", trackId, clip } | { type: "pause-bgm" | "resume-bgm" | "stop-bgm" }
//            | { type: "trigger-pad", padId, clip } | { type: "stop-all-se" }
//            | { type: "panic-stop", reason }
//     clip: { pcm: Int16Array, sampleRate, channels }
//   state.bgm: { transport, position (source frames), lastStopReason }
//   state.se: { voices: unknown[], stolenVoices }
//   config: SoundboardEngineConfig (SPEC §4.1); duckGains: per-frame Float32Array
import { describe, expect, it } from "vitest";
import {
  createSoundboardMixerState,
  reduceSoundboardMixer,
  renderSoundboardMix
} from "./soundboardMixer";

type State = ReturnType<typeof createSoundboardMixerState>;
type Command = Parameters<typeof reduceSoundboardMixer>[2];
type Config = Parameters<typeof renderSoundboardMix>[1];
interface Clip { pcm: Int16Array; sampleRate: number; channels: 1 | 2 }

const PADS = [
  "pad-se-applause", "pad-se-chime", "pad-se-confirm", "pad-se-drumroll", "pad-se-fanfare",
  "pad-se-buzzer", "pad-se-correct", "pad-se-whoosh", "pad-user-nine"
];

interface Options {
  bgm?: Partial<Config["bgm"]>;
  se?: Partial<Config["se"]>;
  duckBgm?: boolean;
  duckingEnabled?: boolean;
}

const config = ({ bgm = {}, se = {}, duckBgm = true, duckingEnabled = false }: Options = {}): Config => ({
  schemaVersion: 1,
  revision: 1,
  panicEpoch: 0,
  bgm: { volume: 0.5, muted: false, loop: true, fadeInMs: 0, fadeOutMs: 0, ...bgm },
  se: { volume: 1, muted: false, padVolumes: Object.fromEntries(PADS.map((id) => [id, 1])), ...se },
  ducking: {
    enabled: duckingEnabled, duckBgm, thresholdDb: -32, attenuationDb: 12, attackMs: 20, holdMs: 180, releaseMs: 350
  }
});

const constant = (value: number, frames = 96000): Clip => ({
  pcm: new Int16Array(frames).fill(value), sampleRate: 48000, channels: 1
});

const createRig = (cfg: Config = config(), rate = 48000) => {
  let state: State = createSoundboardMixerState();
  let current = cfg;
  return {
    get state() { return state; },
    set config(next: Config) { current = next; },
    send(command: Command) {
      const next = reduceSoundboardMixer(state, current, command);
      state = next.state;
      return next.result;
    },
    render(frames: number, duck?: number) {
      const out = renderSoundboardMix(
        state, current, frames, rate, duck === undefined ? undefined : new Float32Array(frames).fill(duck)
      );
      state = out.state;
      expect(out.bgm).toBeInstanceOf(Float32Array);
      expect(out.bgm.length).toBe(frames * 2);
      expect(out.se.length).toBe(frames * 2);
      return {
        bgm: (n: number) => out.bgm[n * 2],
        bgmRight: (n: number) => out.bgm[n * 2 + 1],
        se: (n: number) => out.se[n * 2],
        seRight: (n: number) => out.se[n * 2 + 1],
        silent: () => out.bgm.every((v) => v === 0) && out.se.every((v) => v === 0)
      };
    }
  };
};

const play = (clip: Clip, trackId = "sb-bgm-test") => ({ type: "play-bgm" as const, trackId, clip });
const trigger = (padId: string, clip: Clip) => ({ type: "trigger-pad" as const, padId, clip });
const near = (actual: number, expected: number, tolerance = 1e-6) =>
  expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(tolerance);

describe("soundboard reference mixer", () => {
  it("SB-MIX-01 fades in with the declick floor", () => {
    const rig = createRig();
    rig.send(play(constant(16384)));
    const out = rig.render(480);
    for (let n = 0; n < 480; n++) {
      const expected = 0.25 * Math.min(1, (n + 1) / 240);
      near(out.bgm(n), expected);
      near(out.bgmRight(n), expected);
    }
  });

  it("SB-MIX-02 honours configured fade times", () => {
    const rig = createRig(config({ bgm: { fadeInMs: 1000, fadeOutMs: 500 } }));
    rig.send(play(constant(16384, 480_000)));
    const up = rig.render(48_000);
    for (const n of [0, 11_999, 23_999, 47_998, 47_999]) near(up.bgm(n), 0.25 * ((n + 1) / 48_000));
    expect(up.bgm(47_998)).toBeLessThan(0.25);
    near(rig.render(100).bgm(99), 0.25);
    rig.send({ type: "stop-bgm" });
    expect(rig.state.bgm.transport).toBe("stopping");
    const down = rig.render(24_000);
    for (const n of [0, 11_999, 23_998]) near(down.bgm(n), 0.25 * (1 - (n + 1) / 24_000));
    rig.render(2);
    expect(rig.state.bgm.transport).toBe("stopped");
    expect(rig.state.bgm.position).toBe(0);
  });

  it("SB-MIX-03 resamples by linear interpolation", () => {
    const clip: Clip = { pcm: Int16Array.from({ length: 1000 }, (_, i) => i), sampleRate: 44100, channels: 1 };
    const rig = createRig(config({ bgm: { volume: 1, loop: false } }));
    rig.send(play(clip));
    const out = rig.render(1000);
    for (let n = 301; n < 1000; n++) near(out.bgm(n) - out.bgm(n - 1), 0.91875 / 32768, 1e-7);
  });

  it("SB-MIX-04 loops and ends", () => {
    const values = [4096, 8192, -4096, -8192];
    const clip: Clip = { pcm: Int16Array.from(values), sampleRate: 48000, channels: 1 };
    const looping = createRig(config({ bgm: { volume: 1 } }));
    looping.send(play(clip));
    looping.render(240);
    const loop = looping.render(8);
    for (let n = 0; n < 8; n++) near(loop.bgm(n), values[n % 4] / 32768);

    const once = createRig(config({ bgm: { volume: 1, loop: false } }));
    once.send(play(clip));
    const out = once.render(16);
    for (let n = 0; n < 4; n++) near(out.bgm(n), (values[n] / 32768) * ((n + 1) / 240));
    for (let n = 4; n < 16; n++) expect(out.bgm(n)).toBe(0);
    expect(once.state.bgm).toMatchObject({ transport: "stopped", lastStopReason: "ended", position: 0 });
  });

  it("SB-MIX-05 pauses and resumes in place", () => {
    const rig = createRig(config({ bgm: { fadeInMs: 0, fadeOutMs: 2000 } }));
    rig.send(play(constant(16384)));
    rig.render(1000);
    rig.send({ type: "pause-bgm" });
    const down = rig.render(240);
    for (const n of [0, 119, 238]) near(down.bgm(n), 0.25 * (1 - (n + 1) / 240));
    rig.render(2);
    expect(rig.state.bgm.transport).toBe("paused");
    const position = rig.state.bgm.position;
    expect(Math.abs(position - 1240)).toBeLessThanOrEqual(1);
    expect(rig.render(500).silent()).toBe(true);
    expect(rig.state.bgm.position).toBe(position);
    rig.send({ type: "resume-bgm" });
    const up = rig.render(240);
    for (const n of [0, 119, 239]) near(up.bgm(n), 0.25 * ((n + 1) / 240));
    expect(rig.state.bgm.transport).toBe("playing");
    near(rig.state.bgm.position, position + 240, 1);
  });

  it("SB-MIX-06 reverses a fade-out when play is pressed again", () => {
    const clip = constant(16384);
    const rig = createRig(config({ bgm: { fadeOutMs: 500 } }));
    rig.send(play(clip));
    rig.render(1000);
    rig.send({ type: "stop-bgm" });
    rig.render(12_000);
    rig.send(play(clip));
    expect(rig.state.bgm.transport).toBe("playing");
    near(rig.state.bgm.position, 13_000, 1);
    const out = rig.render(240);
    near(out.bgm(0), 0.25 * (0.5 + 1 / 240), 1e-4);
    for (let n = 1; n < 240; n++) expect(out.bgm(n)).toBeGreaterThanOrEqual(out.bgm(n - 1) - 1e-7);
    near(out.bgm(239), 0.25);
    near(rig.state.bgm.position, 13_240, 1);
  });

  it("SB-MIX-07 applies duck gain only to BGM", () => {
    for (const [duckBgm, expected] of [[true, 0.125], [false, 0.25]] as const) {
      const rig = createRig(config({ duckBgm, duckingEnabled: true }));
      rig.send(play(constant(16384)));
      rig.render(480);
      rig.send(trigger("pad-se-applause", constant(8192)));
      const out = rig.render(100, 0.5);
      for (const n of [0, 50, 99]) {
        near(out.bgm(n), expected);
        near(out.se(n), 0.25);
      }
    }
  });

  it("SB-MIX-08 smooths bus volume changes", () => {
    const rig = createRig();
    rig.send(play(constant(16384)));
    near(rig.render(480).bgm(479), 0.25);
    rig.config = config({ bgm: { volume: 1 } });
    const out = rig.render(480);
    let previous = 0.25;
    for (let n = 0; n < 480; n++) {
      const step = out.bgm(n) - previous;
      expect(step).toBeGreaterThanOrEqual(-1e-7);
      expect(step).toBeLessThanOrEqual(0.5 / 240 + 1e-7);
      previous = out.bgm(n);
    }
    expect(out.bgm(0)).toBeLessThan(0.26);
    near(out.bgm(240), 0.5);
  });

  it("SB-MIX-09 limits polyphony to eight voices", () => {
    const rig = createRig();
    // The oldest voice is the only loud one, so stealing it is observable.
    PADS.slice(0, 8).forEach((padId, i) => {
      expect(rig.send(trigger(padId, constant(i === 0 ? 8192 : 328)))).toEqual({ ok: true });
    });
    rig.render(10);
    expect(rig.send(trigger(PADS[8], constant(328)))).toEqual({ ok: true });
    expect(rig.state.se.stolenVoices).toBe(1);
    const out = rig.render(300);
    near(out.se(299), (8 * 328) / 32768);
    expect(rig.state.se.voices).toHaveLength(8);
  });

  it("SB-MIX-10 restarts a retriggered pad", () => {
    const clip = constant(8192);
    clip.pcm.fill(4096, 0, 100);
    const rig = createRig();
    rig.send(trigger("pad-se-chime", clip));
    rig.render(1000);
    rig.send(trigger("pad-se-chime", clip));
    const out = rig.render(400);
    near(out.se(0), 0.25 + 0.125, 0.25 / 240 + 1e-6);
    near(out.se(50), 0.125 + 0.25 * (1 - 51 / 240), 0.25 / 240 + 1e-6);
    near(out.se(99), 0.125 + 0.25 * (1 - 100 / 240), 0.25 / 240 + 1e-6);
    near(out.se(241), 0.25);
    expect(rig.state.se.voices).toHaveLength(1);
  });

  it("SB-MIX-11 rejects triggers while the SE bus is muted", () => {
    for (const se of [{ muted: true }, { volume: 0 }]) {
      const rig = createRig(config({ se }));
      expect(rig.send(trigger("pad-se-applause", constant(8192)))).toEqual({ ok: false, code: "bus-muted" });
      expect(rig.state.se.voices).toHaveLength(0);
      expect(rig.render(100).silent()).toBe(true);
    }
  });

  it("SB-MIX-12 stop-all releases every SE voice", () => {
    const rig = createRig();
    rig.send(play(constant(16384)));
    for (const padId of PADS.slice(0, 3)) rig.send(trigger(padId, constant(3277)));
    rig.render(480);
    rig.send({ type: "stop-all-se" });
    const out = rig.render(242);
    near(out.se(119), 3 * (3277 / 32768) * 0.5, 3 / 240);
    expect(out.se(241)).toBe(0);
    expect(rig.state.se.voices).toHaveLength(0);
    near(out.bgm(241), 0.25);
    expect(rig.state.bgm.transport).toBe("playing");
  });

  it("SB-MIX-13 panic hard-cuts everything", () => {
    const rig = createRig(config({ bgm: { fadeOutMs: 5000 } }));
    rig.send(play(constant(16384)));
    rig.send(trigger("pad-se-applause", constant(8192)));
    expect(rig.render(480).silent()).toBe(false);
    rig.send({ type: "panic-stop", reason: "privacy-shield" });
    expect(rig.state.bgm).toMatchObject({ transport: "stopped", position: 0 });
    expect(rig.state.se.voices).toHaveLength(0);
    expect(rig.render(480).silent()).toBe(true);
    expect(rig.render(480).silent()).toBe(true);
  });

  it("SB-MIX-14 plays mono to both channels and keeps stereo separate", () => {
    const stereo: Clip = {
      pcm: Int16Array.from({ length: 4000 }, (_, i) => (i % 2 ? -4096 : 8192)), sampleRate: 48000, channels: 2
    };
    const rig = createRig(config({ bgm: { volume: 1 } }));
    rig.send(play(constant(8192)));
    rig.send(trigger("pad-se-applause", stereo));
    const out = rig.render(480);
    near(out.bgm(400), 0.25);
    near(out.bgmRight(400), 0.25);
    near(out.se(400), 0.25);
    near(out.seRight(400), -0.125);
  });
});
