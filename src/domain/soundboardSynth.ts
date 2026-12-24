import type { SoundboardBuiltInBgmId, SoundboardBuiltInSeId } from "./soundboard";
export const SOUNDBOARD_SYNTH_SAMPLE_RATE = 48000;
export const SOUNDBOARD_SYNTH_VERSION = 1;
const rate = SOUNDBOARD_SYNTH_SAMPLE_RATE;
const lengths = {
  "bgm-lofi-drift": 24,
  "bgm-chip-hop": 16,
  "bgm-ambient-calm": 32,
  "bgm-standby-groove": 19.2,
  "se-applause": 2.5,
  "se-chime": 1.2,
  "se-confirm": 0.25,
  "se-drumroll": 3,
  "se-fanfare": 2,
  "se-buzzer": 0.8,
  "se-correct": 0.6,
  "se-whoosh": 0.5
};
// Odd, continuous piecewise polynomial oscillator, phase in cycles.
function wave(phase: number) {
  const x = 2 * (phase - Math.floor(phase + 0.5));
  const y = 4 * x * (1 - Math.abs(x));
  return y * (0.775 + 0.225 * Math.abs(y));
}
export function synthesizeSoundboardClip(id: SoundboardBuiltInBgmId | SoundboardBuiltInSeId) {
  const n = lengths[id] * rate,
    audio = new Float32Array(n);
  let seed = 17491;
  function noise() {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return seed / 2147483648;
  }
  function note(
    start: number,
    duration: number,
    hz: number,
    level: number,
    decay: number,
    shape: "tone" | "pulse" | "snare" | "kick" = "tone",
    attack = 0.004
  ) {
    const offset = Math.round(start * rate),
      len = Math.min(n - offset, Math.round(duration * rate));
    const factor = 1 - 1 / (decay * rate);
    let env = level;
    for (let i = 0; i < len; i++) {
      const t = i / rate,
        p = t * hz;
      const v =
        shape === "snare"
          ? noise()
          : shape === "pulse"
            ? p - Math.floor(p) < 0.5
              ? 1
              : -1
            : shape === "kick"
              ? wave(p + (3 * t) / (t + 0.016))
              : wave(p) + 0.13 * wave(p * 2.001);
      audio[i + offset] += env * v * Math.min(1, t / attack, (len - i) / 480);
      env *= factor;
    }
  }
  if (id.startsWith("bgm-")) {
    const beat = lengths[id] / 32,
      chip = id === "bgm-chip-hop",
      calm = id === "bgm-ambient-calm",
      groove = id === "bgm-standby-groove";
    const roots = calm ? [130.81, 98, 110, 87.31] : groove ? [110, 110, 146.83, 98] : [87.31, 98, 82.41, 110];
    for (let bar = 0; bar < 8; bar++) {
      const root = roots[bar % 4],
        start = bar * 4 * beat;
      const chord = [1, root === 110 || root === 82.41 || root === 146.83 ? 1.1892 : 1.2599, 1.4983, 1.7818];
      if (!chip)
        for (const ratio of chord)
          note(start, 4 * beat, root * 2 * ratio, 0.18, calm ? 4 : 1.1, "tone", calm ? 0.55 : 0.025);
      for (let k = 0; k < 8; k++) {
        const t = start + ((k + (k % 2 && !chip ? 0.09 : 0)) * beat) / 2;
        if (k % 4 === 0 || (groove && k === 5)) note(t, beat * 1.8, root, 0.45, beat);
        if (chip || k === 1 || k === 4 || (k === 6 && !calm))
          note(
            t,
            beat * (calm ? 1.8 : 0.46),
            root * 4 * chord[(k + bar) % 4],
            chip ? 0.17 : 0.23,
            beat * 0.45,
            chip ? "pulse" : "tone",
            calm ? 0.1 : 0.005
          );
        if (calm) continue;
        if (k === 0 || k === 5 || (groove && k % 2 === 0)) note(t, 0.22, 52, 0.65, 0.08, "kick");
        if (k % 4 === 2) note(t, 0.16, 0, 0.38, 0.052, "snare");
        if (k % 2) note(t, 0.08, 0, 0.14, 0.018, "snare");
      }
    }
  } else
    switch (id) {
      case "se-applause":
        for (let i = 0; i < 390; i++) {
          const t = (i + noise() * 0.45 + 0.5) / 170;
          note(t, 0.09, 0, 0.4 + 0.3 * noise(), 0.019, "snare", 0.001);
        }
        break;
      case "se-drumroll":
        for (let i = 0; i < 54; i++) {
          note(i / 19, 0.1, 0, 0.15 + i / 70, 0.032, "snare", 0.001);
          note(i / 19, 0.11, 185 + i, 0.24, 0.03);
        }
        note(2.85, 0.15, 70, 1, 0.1, "kick");
        break;
      case "se-whoosh": {
        let low = 0;
        for (let i = 0; i < n; i++) {
          const rise = wave(i / (2 * n));
          low += (noise() - low) * (0.02 + 0.35 * rise);
          audio[i] = low * rise * rise;
        }
        break;
      }
      case "se-buzzer":
        for (const f of [105, 111]) note(0, 0.76, f, 0.5, 2, "pulse");
        break;
      case "se-chime":
        for (const f of [659.25, 987.77, 1318.5]) note(0, 1.2, f, 0.5, 0.33);
        break;
      case "se-confirm":
        note(0, 0.09, 740, 1, 0.05);
        note(0.08, 0.17, 1109, 1, 0.06);
        break;
      case "se-correct":
        note(0, 0.28, 880, 1, 0.16);
        note(0.17, 0.43, 1318.5, 1, 0.2);
        break;
      case "se-fanfare":
        [392, 523, 659, 784, 1046].forEach((f, i) => {
          note(i * 0.22, i === 4 ? 1.12 : 0.21, f, 1, 0.62);
          note(i * 0.22, i === 4 ? 1.12 : 0.21, f / 2, 0.28, 0.6, "pulse");
        });
        break;
    }
  let peak = 0;
  for (let i = 0; i < n; i++) {
    audio[i] *= Math.max(0, Math.min(1, i / 144, (n - i - 96) / 480));
    peak = Math.max(peak, Math.abs(audio[i]));
  }
  const pcm = new Int16Array(n);
  for (let i = 0; i < n; i++) pcm[i] = Math.round((audio[i] * 22000) / peak);
  return pcm;
}
