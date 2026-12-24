import { bounded } from "./soundboard";

export interface DuckSettings {
  enabled: boolean;
  thresholdDb: number;
  attenuationDb: number;
  attackMs: number;
  holdMs: number;
  releaseMs: number;
}
export function resolveSoundboardDuckingConfig(s: DuckSettings, fs: number) {
  const thresholdDb = bounded(s.thresholdDb, -32, -60, -10),
    attenuationDb = bounded(s.attenuationDb, 12, 0, 24);
  const attackMs = bounded(s.attackMs, 20, 5, 250),
    holdMs = bounded(s.holdMs, 180, 0, 1000),
    releaseMs = bounded(s.releaseMs, 350, 50, 2000);
  const alpha = (ms: number) => 1 - Math.exp(-1 / Math.max(1, (ms * fs) / 1000));
  return {
    enabled: s.enabled,
    thresholdDb,
    attenuationDb,
    attackMs,
    holdMs,
    releaseMs,
    threshold: 10 ** (thresholdDb / 20),
    duckGain: 10 ** (-attenuationDb / 20),
    attackAlpha: alpha(attackMs),
    releaseAlpha: alpha(releaseMs),
    holdFrames: Math.round((holdMs * fs) / 1000)
  };
}
export const createDuckingEnvelopeState = () => ({ gain: 1, hold: 0 });
type State = ReturnType<typeof createDuckingEnvelopeState>;
type Config = ReturnType<typeof resolveSoundboardDuckingConfig>;
export function advanceDuckingEnvelopeBlock(
  state: State,
  c: Config,
  { exceed, frames }: { exceed: boolean; frames: number }
) {
  if (!c.enabled || !Number.isFinite(state.gain)) return createDuckingEnvelopeState();
  const held = exceed ? frames : Math.min(state.hold, frames);
  // Closed form for a constant target. Split once at the end of hold.
  let gain = state.gain;
  if (held)
    gain = c.duckGain + (gain - c.duckGain) * (1 - (c.duckGain < gain ? c.attackAlpha : c.releaseAlpha)) ** held;
  if (frames > held) {
    gain = 1 + (gain - 1) * (1 - c.releaseAlpha) ** (frames - held);
    if (1 - gain < 1e-9) gain = 1;
  }
  return { gain: bounded(gain, 1, c.duckGain), hold: exceed ? c.holdFrames : state.hold - held };
}
export function advanceDuckingEnvelope(
  state: State,
  c: Config,
  input: { peak: number; micFrameValid: boolean; micSilent: boolean }
) {
  return input.micSilent
    ? createDuckingEnvelopeState()
    : advanceDuckingEnvelopeBlock(state, c, { exceed: input.micFrameValid && input.peak > c.threshold, frames: 1 });
}
