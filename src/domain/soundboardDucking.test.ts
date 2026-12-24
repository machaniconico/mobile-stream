// S7 independent acceptance tests (SPEC §3.3). Locked before implementation.
// SPEC only names advanceDuckingEnvelopeBlock. The other names are fixed here:
//   resolveSoundboardDuckingConfig({ enabled, thresholdDb, attenuationDb, attackMs, holdMs, releaseMs }, fs)
//     -> { enabled, thresholdDb, attenuationDb, attackMs, holdMs, releaseMs,
//          threshold, duckGain, attackAlpha, releaseAlpha, holdFrames }
//   createDuckingEnvelopeState() -> { gain: 1, hold: 0 }
//   advanceDuckingEnvelope(state, config, { peak, micFrameValid, micSilent }) -> state
import { describe, expect, it } from "vitest";
import {
  advanceDuckingEnvelope,
  advanceDuckingEnvelopeBlock,
  createDuckingEnvelopeState,
  resolveSoundboardDuckingConfig
} from "./soundboardDucking";

const settings = {
  enabled: true, thresholdDb: -32, attenuationDb: 12, attackMs: 20, holdMs: 180, releaseMs: 350
};
const config = (patch: Partial<typeof settings> = {}, fs = 48000) =>
  resolveSoundboardDuckingConfig({ ...settings, ...patch }, fs);

type Config = ReturnType<typeof config>;
type State = ReturnType<typeof createDuckingEnvelopeState>;

const LOUD = 0.5;
const run = (state: State, cfg: Config, peak: number, frames: number, micSilent = false): State => {
  let next = state;
  for (let i = 0; i < frames; i++) {
    next = advanceDuckingEnvelope(next, cfg, { peak, micFrameValid: true, micSilent });
  }
  return next;
};
const D = Math.pow(10, -12 / 20);

describe("soundboard ducking envelope", () => {
  it("SB-DUK-01 derives configuration with clamps and fallbacks", () => {
    const fallback = config({ thresholdDb: NaN, attenuationDb: NaN, attackMs: Infinity, holdMs: NaN, releaseMs: -Infinity });
    expect(fallback).toMatchObject({ thresholdDb: -32, attenuationDb: 12, attackMs: 20, holdMs: 180, releaseMs: 350 });
    expect(config({ thresholdDb: -99, attenuationDb: -1, attackMs: 0, holdMs: -5, releaseMs: 1 })).toMatchObject({
      thresholdDb: -60, attenuationDb: 0, attackMs: 5, holdMs: 0, releaseMs: 50
    });
    expect(config({ thresholdDb: 0, attenuationDb: 99, attackMs: 999, holdMs: 9999, releaseMs: 99999 })).toMatchObject({
      thresholdDb: -10, attenuationDb: 24, attackMs: 250, holdMs: 1000, releaseMs: 2000
    });
    const boundary = { thresholdDb: -60, attenuationDb: 24, attackMs: 250, holdMs: 1000, releaseMs: 50 };
    expect(config(boundary)).toMatchObject(boundary);
    const standard = config();
    expect(standard.threshold).toBeCloseTo(0.0251189, 6);
    expect(standard.duckGain).toBeCloseTo(0.2511886, 6);
    expect(standard.holdFrames).toBe(8640);
    expect(standard.attackAlpha).toBeCloseTo(1 - Math.exp(-1 / 960), 12);
    expect(standard.releaseAlpha).toBeCloseTo(1 - Math.exp(-1 / 16800), 12);
  });

  it("SB-DUK-02 follows the attack curve", () => {
    const cfg = config();
    const attack = run(createDuckingEnvelopeState(), cfg, LOUD, 960);
    expect(Math.abs(attack.gain - 0.526661)).toBeLessThanOrEqual(1e-5);
    const settled = run(createDuckingEnvelopeState(), cfg, LOUD, 20000);
    expect(Math.abs(settled.gain - 0.2511886)).toBeLessThanOrEqual(1e-6);
  });

  it("SB-DUK-03 holds before release", () => {
    const cfg = config();
    const held = run(run(createDuckingEnvelopeState(), cfg, LOUD, 20000), cfg, 0, 8640);
    expect(Math.abs(held.gain - 0.2511886)).toBeLessThanOrEqual(1e-6);
    expect(held.hold).toBe(0);
    const released = run(held, cfg, 0, 1);
    expect(Math.abs(released.gain - 0.2512332)).toBeLessThanOrEqual(1e-6);
  });

  it("SB-DUK-04 follows the release curve and snaps to unity", () => {
    const cfg = config();
    const held = run(run(createDuckingEnvelopeState(), cfg, LOUD, 20000), cfg, 0, 8640);
    const released = run(held, cfg, 0, 16800);
    expect(Math.abs(released.gain - 0.724528)).toBeLessThanOrEqual(1e-5);
    const recovered = run(released, cfg, 0, 400_000);
    expect(recovered.gain).toBe(1);
  });

  it("SB-DUK-05 uses a strict threshold comparison", () => {
    const cfg = config();
    expect(run(createDuckingEnvelopeState(), cfg, 823 / 32768, 480).gain).toBe(1);
    expect(run(createDuckingEnvelopeState(), cfg, 824 / 32768, 480).gain).toBeLessThan(1);
    expect(run(createDuckingEnvelopeState(), cfg, cfg.threshold, 480).gain).toBe(1);
  });

  it("SB-DUK-06 releases immediately when hold is zero", () => {
    const cfg = config({ holdMs: 0 });
    const ducked = run(createDuckingEnvelopeState(), cfg, LOUD, 20000);
    const next = run(ducked, cfg, 0, 1);
    expect(next.gain).toBeGreaterThan(ducked.gain);
    expect(next.gain).toBeCloseTo(ducked.gain + (1 - ducked.gain) * cfg.releaseAlpha, 12);
  });

  it("SB-DUK-07 resets instantly when disabled or mic silent", () => {
    const cfg = config();
    const ducked = run(createDuckingEnvelopeState(), cfg, LOUD, 2000);
    expect(ducked.gain).toBeLessThan(1);
    expect(run(ducked, config({ enabled: false }), LOUD, 1)).toMatchObject({ gain: 1, hold: 0 });
    const again = run(createDuckingEnvelopeState(), cfg, LOUD, 2000);
    expect(run(again, cfg, LOUD, 1, true)).toMatchObject({ gain: 1, hold: 0 });
  });

  it("SB-DUK-08 zero attenuation never ducks", () => {
    const cfg = config({ attenuationDb: 0 });
    expect(cfg.duckGain).toBe(1);
    expect(run(createDuckingEnvelopeState(), cfg, LOUD, 5000).gain).toBe(1);
  });

  it("SB-DUK-09 never leaves the gain range", () => {
    const cfg = config({ holdMs: 2 });
    let seed = 0x2f6e2b1;
    let state = createDuckingEnvelopeState();
    let lowest = 1;
    let highest = 0;
    let invalid = 0;
    for (let i = 0; i < 100_000; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
      const r = seed >>> 0;
      const peak = r % 97 === 0 ? NaN : r % 89 === 0 ? Infinity : (r >>> 8) % 1000 / 999;
      state = advanceDuckingEnvelope(state, cfg, {
        peak, micFrameValid: (r & 6) !== 0, micSilent: r % 4001 === 0
      });
      if (!Number.isFinite(state.gain) || !Number.isFinite(state.hold)) invalid++;
      lowest = Math.min(lowest, state.gain);
      highest = Math.max(highest, state.gain);
    }
    expect(invalid).toBe(0);
    expect(lowest).toBeGreaterThanOrEqual(cfg.duckGain);
    expect(highest).toBeLessThanOrEqual(1);
    expect(lowest).toBeLessThan(1);
  });

  it("SB-DUK-10 block form matches per-frame form", () => {
    const cfg = config();
    const pattern = [true, true, false, false, false, true, false, false, false, false];
    for (const frames of [1, 128, 480, 4800]) {
      let perFrame = createDuckingEnvelopeState();
      let block = createDuckingEnvelopeState();
      const repeats = frames === 1 ? 3000 : 1;
      for (let r = 0; r < repeats; r++) {
        for (const exceed of pattern) {
          perFrame = run(perFrame, cfg, exceed ? LOUD : 0, frames);
          block = advanceDuckingEnvelopeBlock(block, cfg, { exceed, frames });
          expect(Math.abs(block.gain - perFrame.gain)).toBeLessThanOrEqual(1e-9);
          expect(block.hold).toBe(perFrame.hold);
        }
      }
    }
  });

  it("SB-DUK-11 works at 44.1 kHz", () => {
    const cfg = config({ attackMs: 5 }, 44100);
    expect(cfg.attackAlpha).toBeCloseTo(1 - Math.exp(-1 / 220.5), 12);
    expect(cfg.releaseAlpha).toBeCloseTo(1 - Math.exp(-1 / 15435), 12);
    expect(cfg.holdFrames).toBe(Math.round(180 * 44.1));
    const one = run(createDuckingEnvelopeState(), cfg, LOUD, 1);
    expect(one.gain).toBeCloseTo(1 + (D - 1) * (1 - Math.exp(-1 / 220.5)), 9);
  });
});
