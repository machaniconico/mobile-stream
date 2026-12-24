// S7 independent acceptance tests (SPEC §3.1). Locked before implementation.
import { describe, expect, it, vi } from "vitest";
import {
  SOUNDBOARD_SYNTH_SAMPLE_RATE,
  SOUNDBOARD_SYNTH_VERSION,
  synthesizeSoundboardClip
} from "./soundboardSynth";
import { soundboardChecksum } from "./soundboardWav";

const BGM = {
  "bgm-lofi-drift": 1_152_000,
  "bgm-chip-hop": 768_000,
  "bgm-ambient-calm": 1_536_000,
  "bgm-standby-groove": 921_600
} as const;
const SE = {
  "se-applause": 120_000,
  "se-chime": 57_600,
  "se-confirm": 12_000,
  "se-drumroll": 144_000,
  "se-fanfare": 96_000,
  "se-buzzer": 38_400,
  "se-correct": 28_800,
  "se-whoosh": 24_000
} as const;
const FRAMES = { ...BGM, ...SE };
type Id = keyof typeof FRAMES;
const IDS = Object.keys(FRAMES) as Id[];
const BGM_IDS = Object.keys(BGM) as Id[];
const SE_IDS = Object.keys(SE) as Id[];

const cache = new Map<Id, Int16Array>();
const clip = (id: Id): Int16Array => {
  let pcm = cache.get(id);
  if (!pcm) {
    pcm = synthesizeSoundboardClip(id);
    cache.set(id, pcm);
  }
  return pcm;
};

const TIMEOUT = 60_000;

describe("soundboard synthesis", () => {
  it("SB-SYN-01 produces exact frame counts", () => {
    expect(SOUNDBOARD_SYNTH_SAMPLE_RATE).toBe(48000);
    expect(SOUNDBOARD_SYNTH_VERSION).toBe(1);
    for (const id of IDS) {
      expect(clip(id), id).toBeInstanceOf(Int16Array);
      expect(clip(id).length, id).toBe(FRAMES[id]);
    }
  }, TIMEOUT);

  it("SB-SYN-02 is deterministic across calls", () => {
    for (const id of IDS) {
      const first = clip(id);
      const second = synthesizeSoundboardClip(id);
      expect(second, id).not.toBe(first);
      expect(Buffer.from(second.buffer, second.byteOffset, second.byteLength).equals(
        Buffer.from(first.buffer, first.byteOffset, first.byteLength)
      ), id).toBe(true);
    }
  }, TIMEOUT);

  it("SB-SYN-03 uses no forbidden math or clock APIs", () => {
    const forbidden = () => {
      throw new Error("forbidden API used during synthesis");
    };
    const spies = [
      ...(["sin", "cos", "tan", "exp", "pow", "log", "log2", "log10", "random"] as const).map((name) =>
        vi.spyOn(Math, name).mockImplementation(forbidden)
      ),
      vi.spyOn(Date, "now").mockImplementation(forbidden),
      vi.spyOn(performance, "now").mockImplementation(forbidden)
    ];
    let failure: { id: Id; error: unknown } | undefined;
    const lengths: number[] = [];
    try {
      for (const id of IDS) {
        try {
          lengths.push(synthesizeSoundboardClip(id).length);
        } catch (error) {
          failure = { id, error };
          break;
        }
      }
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
    expect(failure).toBeUndefined();
    expect(lengths).toEqual(IDS.map((id) => FRAMES[id]));
  }, TIMEOUT);

  it("SB-SYN-04 keeps peaks within the limiter ceiling", () => {
    for (const id of IDS) {
      let peak = 0;
      for (const sample of clip(id)) peak = Math.max(peak, Math.abs(sample));
      expect(peak, id).toBeGreaterThanOrEqual(8192);
      expect(peak, id).toBeLessThanOrEqual(29204);
    }
  }, TIMEOUT);

  it("SB-SYN-05 is audible and DC free", () => {
    for (const id of IDS) {
      const pcm = clip(id);
      let sum = 0;
      let squares = 0;
      for (const sample of pcm) {
        sum += sample;
        squares += sample * sample;
      }
      expect(Math.sqrt(squares / pcm.length), id).toBeGreaterThanOrEqual(328);
      expect(Math.abs(sum / pcm.length), id).toBeLessThanOrEqual(164);
    }
  }, TIMEOUT);

  it("SB-SYN-06 loops built-in BGM seamlessly", () => {
    for (const id of BGM_IDS) {
      const pcm = clip(id);
      expect(Math.abs(pcm[pcm.length - 1] - pcm[0]), id).toBeLessThanOrEqual(512);
    }
  }, TIMEOUT);

  it("SB-SYN-07 one-shots start and end silent", () => {
    for (const id of SE_IDS) {
      const pcm = clip(id);
      expect(Math.abs(pcm[0]), id).toBeLessThanOrEqual(64);
      expect(Math.max(...Array.from(pcm.subarray(pcm.length - 96), Math.abs)), id).toBeLessThanOrEqual(64);
    }
  }, TIMEOUT);

  it("SB-SYN-08 all clips are distinct", () => {
    expect(new Set(IDS.map((id) => soundboardChecksum(clip(id)))).size).toBe(12);
  }, TIMEOUT);
});
