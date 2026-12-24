import { isUserClipId, soundboardLimits, type SoundboardBus } from "../domain/soundboard";
import { level, reduceSoundboardMixer, type MixerCommand, type AudioClip } from "../domain/soundboardMixer";
import { createDuckingEnvelopeState } from "../domain/soundboardDucking";
import { parseSoundboardWav } from "../domain/soundboardWav";
import { LocalSoundboardEngine } from "../native/LocalSoundboardEngine";
import {
  failure,
  success,
  type SoundboardEngineConfig,
  type PanicReason,
  type SoundboardCommandResult,
  type SoundboardImportResult
} from "../native/SoundboardEngine";

function graph(ctx: AudioContext) {
  const bgm = ctx.createGain(),
    se = ctx.createGain(),
    duck = ctx.createGain();
  bgm.connect(ctx.destination);
  se.connect(ctx.destination);
  duck.connect(bgm);
  return { ctx, bgm, se, duck };
}
type Playing = { source: AudioBufferSourceNode; gain: GainNode; start: number; padId?: string; releasing?: boolean };
function ramp(node: GainNode, target: number, time: number, duration = 0.005) {
  const p = node.gain;
  const current = p.value;
  p.cancelScheduledValues(time);
  p.setValueAtTime(current, time);
  p.linearRampToValueAtTime(target, time + duration);
}
function silence(node: GainNode, t: number) {
  node.gain.cancelScheduledValues(t);
  node.gain.setValueAtTime(0, t);
}
export class WebSoundboardEngine extends LocalSoundboardEngine {
  private audio?: ReturnType<typeof graph>;
  private music?: Playing;
  private pads = new Set<Playing>();
  private buffers = new WeakMap<AudioClip, AudioBuffer>();
  private stopAt = Infinity;
  private lastDisplayTime = -Infinity;
  private timer?: ReturnType<typeof setInterval>;
  private mic?: { stream: MediaStream; analyser: AnalyserNode; data: Float32Array<ArrayBuffer>; last: number };
  get micConnected() {
    return !!this.mic;
  }
  private micRequest = 0;
  private bgmRequest = 0;
  private seRequest = 0;
  constructor() {
    super("web-audio");
  }
  private async unlock() {
    try {
      if (!this.audio) {
        this.audio = graph(new AudioContext());
        this.levels(true);
      }
      const { ctx } = this.audio;
      if (ctx.state !== "running") await ctx.resume();
      return ctx.state === "running" && this.audio?.ctx === ctx;
    } catch {
      return false;
    }
  }
  private levels(initial = false) {
    if (!this.audio) return;
    const { bgm, se, duck, ctx } = this.audio;
    const set = (node: GainNode, value: number) => {
      if (initial) node.gain.value = value;
      else ramp(node, value, ctx.currentTime);
    };
    set(bgm, level(this.config.bgm));
    set(se, level(this.config.se));
    set(duck, this.config.ducking.duckBgm ? this.state.ducking.currentGain : 1);
    if (this.music) {
      if (this.music.source.loop && !this.config.bgm.loop) this.advanceLoopStart(ctx.currentTime);
      this.music.source.loop = this.config.bgm.loop;
    }
    for (const pad of this.pads) if (!pad.releasing) set(pad.gain, this.config.se.padVolumes[pad.padId!] ?? 1);
  }
  override async configure(c: SoundboardEngineConfig) {
    const result = await super.configure(c);
    if (result.ok) this.levels();
    return result;
  }
  override setMicSilent(value: boolean) {
    super.setMicSilent(value);
    this.levels();
  }
  private start(clip: AudioClip, offset: number, padId?: string): Playing {
    const { ctx, se, duck } = this.audio!;
    const source = ctx.createBufferSource(),
      gain = ctx.createGain();
    let buffer = this.buffers.get(clip);
    if (!buffer) {
      const { pcm, channels, sampleRate } = clip;
      buffer = ctx.createBuffer(channels, pcm.length / channels, sampleRate);
      for (let ch = 0; ch < channels; ch++) {
        const out = buffer.getChannelData(ch);
        for (let i = 0; i < out.length; i++) out[i] = pcm[i * channels + ch] / 32768;
      }
      this.buffers.set(clip, buffer);
    }
    source.buffer = buffer;
    source.loop = !padId && this.config.bgm.loop;
    gain.gain.value = padId ? (this.config.se.padVolumes[padId] ?? 1) : 0;
    source.connect(gain);
    gain.connect(padId ? se : duck);
    const time = ctx.currentTime;
    source.start(time, offset);
    return { source, gain, padId, start: time - offset };
  }
  private release(p: Playing) {
    if (p.releasing) return;
    p.releasing = true;
    const t = this.audio!.ctx.currentTime;
    ramp(p.gain, 0, t);
    p.source.stop(t + 0.005);
  }
  private finishMusic(ended: boolean) {
    const b = this.mix.bgm;
    if (this.music) {
      this.music.source.onended = null;
      this.music.source.stop();
      this.music = undefined;
    }
    if (b.pausing && !ended) {
      b.transport = "paused";
      b.fadeGain = 0;
    } else
      this.mix.bgm = {
        transport: "stopped",
        trackId: null,
        position: 0,
        lastStopReason: ended ? "ended" : "user",
        pausing: false,
        resuming: false,
        fadeGain: 0
      };
    this.stopAt = Infinity;
    this.publish();
  }
  private advanceLoopStart(time: number) {
    const music = this.music, clip = this.mix.bgm.clip;
    if (!music || !clip) return;
    const duration = clip.pcm.length / clip.channels / clip.sampleRate;
    const wraps = Math.floor((Math.min(time, this.stopAt) - music.start) / duration);
    if (wraps > 0) music.start += wraps * duration;
  }
  private tick = () => {
    if (!this.audio) return;
    const { ctx, duck } = this.audio,
      t = ctx.currentTime;
    const b = this.mix.bgm;
    if (this.music && b.clip) {
      const length = b.clip.pcm.length / b.clip.channels;
      const { loop } = this.config.bgm;
      if (loop) this.advanceLoopStart(t);
      b.position = (Math.min(t, this.stopAt) - this.music.start) * b.clip.sampleRate;
      if (b.position < 0) b.position = 0;
      if (loop) b.position %= length;
      const ended = !loop && b.position >= length;
      if (ended || t >= this.stopAt) this.finishMusic(ended);
    }
    const m = this.mic;
    if (m && m.last < t) {
      m.analyser.getFloatTimeDomainData(m.data);
      let peak = 0;
      for (const v of m.data) peak = Math.max(peak, Math.abs(v));
      this.duck(peak, Math.round((t - m.last) * ctx.sampleRate), ctx.sampleRate);
      m.last = t;
      ramp(duck, this.config.ducking.duckBgm ? this.envelope.gain : 1, t);
    }
    if (!this.music && !m) {
      clearInterval(this.timer);
      this.timer = undefined;
    } else if (t - this.lastDisplayTime >= 0.125) {
      // Audio automation runs faster than the studio display.
      this.lastDisplayTime = t;
      this.publish();
    }
  };
  private watch() {
    this.timer ??= setInterval(this.tick, 32);
  }
  protected override async send(cmd: MixerCommand): Promise<SoundboardCommandResult> {
    const se = cmd.type === "trigger-pad" || cmd.type === "stop-all-se";
    const token = se ? this.seRequest : ++this.bgmRequest;
    if (cmd.type === "stop-all-se") this.seRequest++;
    if (cmd.type === "play-bgm" || cmd.type === "resume-bgm" || cmd.type === "trigger-pad") {
      if (!(await this.unlock())) {
        this.publish({ lastError: "audio-context-blocked" });
        return failure("audio-context-blocked");
      }
      if (token !== (se ? this.seRequest : this.bgmRequest)) return failure("cancelled");
    }
    const { state, result } = reduceSoundboardMixer(this.mix, this.config, cmd);
    if (!result.ok) return result;
    try {
      const b = state.bgm;
      if (cmd.type === "trigger-pad") {
        const active = [...this.pads].filter((p) => !p.releasing);
        const replaced = active.find((p) => p.padId === cmd.padId) ?? (active.length >= 8 ? active[0] : null);
        const pad = this.start(cmd.clip, 0, cmd.padId);
        if (replaced) this.release(replaced);
        this.pads.add(pad);
        pad.source.onended = () => {
          this.pads.delete(pad);
          if (!pad.releasing) {
            this.mix.se.voices = this.mix.se.voices.filter((v) => v.padId !== cmd.padId);
            this.publish();
          }
        };
      } else if (cmd.type === "stop-all-se") {
        this.pads.forEach((p) => this.release(p));
      } else if (b.transport === "playing" && b.clip) {
        if (this.music && this.mix.bgm.trackId !== b.trackId) {
          this.music.source.onended = null;
          this.music.source.stop();
          this.music = undefined;
        }
        this.music ??= this.start(b.clip, b.position / b.clip.sampleRate);
        this.music.source.onended = () => this.finishMusic(true);
        this.stopAt = Infinity;
        ramp(
          this.music.gain,
          1,
          this.audio!.ctx.currentTime,
          b.resuming ? 0.005 : Math.max(0.005, this.config.bgm.fadeInMs / 1000)
        );
        this.watch();
      } else if (this.music && b.transport === "stopping") {
        const t = this.audio!.ctx.currentTime,
          duration = b.pausing ? 0.005 : Math.max(0.005, this.config.bgm.fadeOutMs / 1000);
        this.stopAt = t + duration;
        ramp(this.music.gain, 0, t, duration);
      }
      state.se.voices = state.se.voices.filter((v) => !v.releasing);
      this.mix = state;
      this.publish({ lastError: null });
      return success;
    } catch {
      return failure("engine-failed");
    }
  }
  override panicStop(reason: PanicReason) {
    this.bgmRequest++;
    this.seRequest++;
    const audio = this.audio;
    if (audio) {
      const t = audio.ctx.currentTime;
      for (const bus of [audio.bgm, audio.se, audio.duck]) silence(bus, t);
      for (const p of [...this.pads, ...(this.music ? [this.music] : [])]) {
        p.source.onended = null;
        silence(p.gain, t);
        p.source.stop();
      }
    }
    this.pads.clear();
    this.music = undefined;
    this.stopAt = Infinity;
    clearInterval(this.timer);
    this.timer = undefined;
    this.releaseMic();
    const result = super.panicStop(reason);
    if (reason !== "privacy-shield") this.levels();
    return result;
  }
  protected override micStatus() {
    return this.mic ? ("ok" as const) : ("mic-unavailable" as const);
  }
  private releaseMic() {
    this.micRequest++;
    this.mic?.stream.getTracks().forEach((track) => track.stop());
    this.mic = undefined;
    this.envelope = createDuckingEnvelopeState();
  }
  disableMicSidechain() {
    this.releaseMic();
    this.publish();
    this.levels();
  }
  async enableMicSidechain(): Promise<SoundboardCommandResult> {
    this.disableMicSidechain();
    const request = this.micRequest;
    if (!(await this.unlock())) {
      this.publish({ lastError: "audio-context-blocked" });
      return failure("audio-context-blocked");
    }
    if (request !== this.micRequest) return failure("cancelled");
    let stream: MediaStream | undefined;
    try {
      const { ctx } = this.audio!;
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (request !== this.micRequest) {
        stream.getTracks().forEach((t) => t.stop());
        return failure("cancelled");
      }
      const analyser = ctx.createAnalyser();
      ctx.createMediaStreamSource(stream).connect(analyser);
      this.mic = { stream, analyser, data: new Float32Array(analyser.fftSize), last: ctx.currentTime };
      for (const track of stream.getTracks())
        track.onended = () => {
          if (request === this.micRequest) this.disableMicSidechain();
        };
      this.watch();
      this.publish();
      return success;
    } catch {
      stream?.getTracks().forEach((t) => t.stop());
      if (request === this.micRequest) this.disableMicSidechain();
      return failure("engine-failed");
    }
  }
  async importClip(kind: SoundboardBus, id: string): Promise<SoundboardImportResult> {
    if (!isUserClipId(id) || !id.startsWith("sb-" + kind + "-")) return failure("invalid-clip");
    try {
      const epoch = this.state.panicEpoch;
      const file = await new Promise<File | undefined>((resolve) => {
        const picker = document.createElement("input");
        picker.type = "file";
        picker.accept = ".wav,audio/wav";
        picker.onchange = () => resolve(picker.files?.[0]);
        picker.oncancel = () => resolve(undefined);
        picker.click();
      });
      if (!file || epoch !== this.state.panicEpoch) return failure("cancelled");
      if (file.size > soundboardLimits[kind].bytes) return failure("file-too-large");
      const result = parseSoundboardWav(new Uint8Array(await file.arrayBuffer()), kind);
      if (epoch !== this.state.panicEpoch) return failure("cancelled");
      if (!result.ok) return result;
      const { pcm, ok, ...meta } = result;
      this.register(id, { pcm, sampleRate: meta.sampleRate, channels: meta.channels });
      return { ok, clip: { ...meta, id, label: file.name } };
    } catch {
      return failure("read-failed");
    }
  }
  override dispose() {
    super.dispose();
    void this.audio?.ctx.close().catch(() => undefined);
    this.audio = undefined;
  }
}
