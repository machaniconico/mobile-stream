import {
  failure,
  success,
  type SoundboardCommand,
  type SoundboardEngineConfig as Config,
  type SoundboardRuntimeState
} from "../native/SoundboardEngine";
export interface AudioClip {
  pcm: Int16Array;
  sampleRate: number;
  channels: 1 | 2;
}
export type MixerCommand =
  | Exclude<SoundboardCommand, { type: "play-bgm" | "trigger-pad" }>
  | (Extract<SoundboardCommand, { type: "play-bgm" | "trigger-pad" }> & { clip: AudioClip });
type Voice = { padId: string; clip: AudioClip; position: number; gain: number; releasing: boolean };
interface State {
  bgm: Pick<SoundboardRuntimeState["bgm"], "transport" | "trackId" | "lastStopReason"> & {
    clip?: AudioClip;
    position: number;
    fadeGain: number;
    pausing: boolean;
    resuming: boolean;
  };
  se: { voices: Voice[]; stolenVoices: number };
  bgmGain?: number;
  seGain?: number;
}
export const createSoundboardMixerState = (): State => ({
  bgm: {
    transport: "stopped",
    position: 0,
    trackId: null,
    lastStopReason: null,
    fadeGain: 0,
    pausing: false,
    resuming: false
  },
  se: { voices: [], stolenVoices: 0 }
});
const clone = (s: State) => ({
  ...s,
  bgm: { ...s.bgm },
  se: { ...s.se, voices: s.se.voices.map((v) => ({ ...v })) }
});
export const level = (bus: { volume: number; muted: boolean }) => (bus.muted ? 0 : bus.volume);
export function reduceSoundboardMixer(input: State, c: Config, cmd: MixerCommand) {
  const state = clone(input),
    { bgm: b, se } = state;
  switch (cmd.type) {
    case "panic-stop":
      state.bgm = { ...createSoundboardMixerState().bgm, lastStopReason: cmd.reason };
      state.bgmGain = state.seGain = 0;
      se.voices = [];
      break;
    case "play-bgm":
    case "resume-bgm":
      if (!level(c.bgm)) return { state, result: failure("bus-muted") };
      if (cmd.type === "play-bgm" && (b.trackId !== cmd.trackId || b.transport === "stopped")) {
        b.position = b.fadeGain = 0;
        b.trackId = cmd.trackId;
        b.clip = cmd.clip;
      }
      if (!b.clip) return { state, result: failure("clip-missing") };
      b.resuming = b.pausing || b.transport === "paused";
      b.pausing = false;
      b.transport = "playing";
      b.lastStopReason = null;
      break;
    case "pause-bgm":
    case "stop-bgm":
      if (b.transport === "stopped") break;
      if (b.transport === "paused") {
        if (cmd.type === "stop-bgm") state.bgm = { ...createSoundboardMixerState().bgm, lastStopReason: "user" };
        break;
      }
      b.pausing = cmd.type === "pause-bgm";
      b.transport = "stopping";
      break;
    case "trigger-pad": {
      if (!level(c.se)) return { state, result: failure("bus-muted") };
      const active = se.voices.filter((v) => !v.releasing);
      const same = active.find((v) => v.padId === cmd.padId);
      if (same) same.releasing = true;
      else if (active.length >= 8) {
        active[0].releasing = true;
        se.stolenVoices++;
      }
      se.voices.push({ clip: cmd.clip, padId: cmd.padId, position: 0, gain: 1, releasing: false });
      break;
    }
    case "stop-all-se":
      for (const v of se.voices) v.releasing = true;
      break;
  }
  return { state, result: success };
}
function sample({ pcm, channels }: AudioClip, p: number, ch: number, loop = false) {
  const i = Math.floor(p),
    index = i * channels + (ch % channels);
  const next = pcm[index + channels] ?? (loop ? pcm[ch % channels] : 0);
  return (pcm[index] + (next - pcm[index]) * (p - i)) / 32768;
}
function approach(value: number, target: number, step: number) {
  return Math.abs(target - value) <= step + 1e-11 ? target : value + Math.sign(target - value) * step;
}
export function renderSoundboardMix(
  input: State,
  c: Config,
  frames: number,
  streamRate: number,
  duckGains?: Float32Array
) {
  const state = clone(input),
    {
      bgm: b,
      se: { voices }
    } = state;
  const bgm = new Float32Array(frames * 2),
    se = new Float32Array(frames * 2);
  const declick = Math.round(streamRate * 0.005);
  const up = Math.max(declick, Math.round(((b.resuming ? 0 : c.bgm.fadeInMs) * streamRate) / 1000));
  const down = Math.max(declick, Math.round(((b.pausing ? 0 : c.bgm.fadeOutMs) * streamRate) / 1000));
  const bg = level(c.bgm),
    sg = level(c.se);
  for (let i = 0; i < frames; i++) {
    state.bgmGain = approach(state.bgmGain ?? bg, bg, 1 / declick);
    state.seGain = approach(state.seGain ?? sg, sg, 1 / declick);
    if (b.clip && (b.transport === "playing" || b.transport === "stopping")) {
      const play = b.transport === "playing";
      b.fadeGain = approach(b.fadeGain, play ? 1 : 0, 1 / (play ? up : down));
      const gain = b.fadeGain * state.bgmGain * (c.ducking.enabled && c.ducking.duckBgm ? (duckGains?.[i] ?? 1) : 1);
      for (let ch = 0; ch < 2; ch++) bgm[i * 2 + ch] = sample(b.clip, b.position, ch, c.bgm.loop) * gain;
      b.position += b.clip.sampleRate / streamRate;
      const length = b.clip.pcm.length / b.clip.channels;
      if (c.bgm.loop) b.position %= length;
      if (b.position >= length || (!play && !b.fadeGain)) {
        if (b.pausing && b.position < length) b.transport = "paused";
        else {
          b.transport = "stopped";
          b.lastStopReason = b.position >= length ? "ended" : "user";
          b.position = b.fadeGain = 0;
          b.clip = undefined;
        }
      }
    }
    for (let j = voices.length - 1; j >= 0; j--) {
      const v = voices[j];
      if (v.releasing) v.gain = approach(v.gain, 0, 1 / declick);
      const gain = v.gain * state.seGain * (c.se.padVolumes[v.padId] ?? 1);
      for (let ch = 0; ch < 2; ch++) se[i * 2 + ch] += sample(v.clip, v.position, ch) * gain;
      v.position += v.clip.sampleRate / streamRate;
      if (!v.gain || v.position >= v.clip.pcm.length / v.clip.channels) voices.splice(j, 1);
    }
  }
  return { bgm, se, state };
}
