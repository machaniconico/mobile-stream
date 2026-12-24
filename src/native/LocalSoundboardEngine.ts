import { createDefaultStudioProfile } from "../domain/profiles";
import { isBuiltin, isUserClipId, padClipId, type SoundboardBus } from "../domain/soundboard";
import { synthesizeSoundboardClip, SOUNDBOARD_SYNTH_SAMPLE_RATE } from "../domain/soundboardSynth";
import {
  createSoundboardMixerState,
  reduceSoundboardMixer,
  type AudioClip,
  type MixerCommand
} from "../domain/soundboardMixer";
import {
  advanceDuckingEnvelopeBlock,
  createDuckingEnvelopeState,
  resolveSoundboardDuckingConfig
} from "../domain/soundboardDucking";
import {
  createSoundboardEngineConfig,
  normalizeSoundboardRuntimeState,
  success,
  failure,
  type PanicReason,
  type SoundboardClipRef,
  type SoundboardCommandResult,
  type SoundboardEngine,
  type SoundboardEngineConfig,
  type SoundboardImportResult,
  type SoundboardRuntimeState
} from "./SoundboardEngine";

export abstract class LocalSoundboardEngine implements SoundboardEngine {
  protected state: SoundboardRuntimeState;
  protected config = createSoundboardEngineConfig(createDefaultStudioProfile(), -1, 0);
  protected mix = createSoundboardMixerState();
  protected media = new Map<string, AudioClip>();
  protected envelope = createDuckingEnvelopeState();
  protected micSilent = false;
  private listeners = new Set<(s: SoundboardRuntimeState) => void>();
  constructor(backend: "mock" | "web-audio") {
    const web = backend === "web-audio";
    this.state = normalizeSoundboardRuntimeState({
      backend,
      capability: {
        supported: true,
        auditionWhenIdle: true,
        userImport: true,
        sidechain: web ? "mic-analyser" : "simulated"
      },
      ducking: { sidechainStatus: web ? "mic-unavailable" : "ok" }
    });
  }
  getState() {
    return this.state;
  }
  subscribe(listener: (s: SoundboardRuntimeState) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  protected publish(patch: Partial<SoundboardRuntimeState> = {}) {
    const { bgm: b, se } = this.mix,
      activePadIds = se.voices.filter((v) => !v.releasing).map((v) => v.padId);
    const { enabled, duckBgm } = this.config.ducking;
    const currentGain = enabled && !this.micSilent ? this.envelope.gain : 1;
    this.state = {
      ...this.state,
      bgm: {
        trackId: b.trackId,
        transport: b.transport,
        lastStopReason: b.lastStopReason,
        positionMs: b.clip ? Math.round((b.position * 1000) / b.clip.sampleRate) : 0,
        durationMs: b.clip ? Math.round((b.clip.pcm.length * 1000) / b.clip.channels / b.clip.sampleRate) : 0
      },
      se: { activePadIds, activeVoices: activePadIds.length, stolenVoices: se.stolenVoices },
      ducking: {
        enabled,
        duckBgm,
        currentGain,
        active: currentGain < 1,
        sidechainStatus: this.micSilent ? "mic-muted" : this.micStatus()
      },
      ...patch
    };
    this.listeners.forEach((f) => f(this.state));
  }
  protected micStatus(): SoundboardRuntimeState["ducking"]["sidechainStatus"] {
    return "ok";
  }
  setMicSilent(silent: boolean) {
    this.micSilent = silent;
    if (silent) this.envelope = createDuckingEnvelopeState();
    this.publish();
  }
  protected duck(peak: number, frames: number, rate: number) {
    const c = resolveSoundboardDuckingConfig(this.config.ducking, rate);
    this.envelope = this.micSilent
      ? createDuckingEnvelopeState()
      : advanceDuckingEnvelopeBlock(this.envelope, c, { frames, exceed: peak > c.threshold });
  }
  async configure(config: SoundboardEngineConfig): Promise<SoundboardCommandResult> {
    if (
      config.panicEpoch < this.state.panicEpoch ||
      (config.panicEpoch === this.config.panicEpoch && config.revision <= this.config.revision)
    )
      return failure("stale-config");
    this.config = config;
    if (!config.ducking.enabled) this.envelope = createDuckingEnvelopeState();
    this.publish({ panicEpoch: config.panicEpoch });
    return success;
  }
  protected register(id: string, clip: AudioClip) {
    this.media.set(id, clip);
    this.publish({ clips: { ...this.state.clips, [id]: "ready" } });
  }
  async prepareClip({ clipId, kind }: SoundboardClipRef): Promise<SoundboardCommandResult> {
    if (this.media.has(clipId)) return success;
    if (kind !== "builtin" || !isBuiltin(clipId)) return failure("clip-missing");
    this.publish({ clips: { ...this.state.clips, [clipId]: "loading" } });
    try {
      this.register(clipId, {
        pcm: synthesizeSoundboardClip(clipId),
        channels: 1,
        sampleRate: SOUNDBOARD_SYNTH_SAMPLE_RATE
      });
      return success;
    } catch {
      this.publish({ clips: { ...this.state.clips, [clipId]: "error" } });
      return failure("engine-failed");
    }
  }
  async deleteClip(id: string): Promise<SoundboardCommandResult> {
    if (!isUserClipId(id)) return failure("invalid-clip");
    this.media.delete(id);
    const clips = { ...this.state.clips };
    delete clips[id];
    this.publish({ clips });
    return success;
  }
  abstract importClip(kind: SoundboardBus, id: string): Promise<SoundboardImportResult>;
  protected async send(command: MixerCommand): Promise<SoundboardCommandResult> {
    const { state, result } = reduceSoundboardMixer(this.mix, this.config, command);
    this.mix = state;
    this.publish({ lastError: result.ok ? null : result.code });
    return result;
  }
  async playBgm(trackId: string) {
    const clip = this.media.get(trackId);
    return clip ? this.send({ type: "play-bgm", trackId, clip }) : failure("clip-missing");
  }
  pauseBgm() {
    return this.send({ type: "pause-bgm" });
  }
  resumeBgm() {
    return this.send({ type: "resume-bgm" });
  }
  stopBgm() {
    return this.send({ type: "stop-bgm" });
  }
  async triggerPad(padId: string) {
    const clip = this.media.get(padClipId(padId));
    return clip ? this.send({ type: "trigger-pad", padId, clip }) : failure("clip-missing");
  }
  stopAllSe() {
    return this.send({ type: "stop-all-se" });
  }
  async panicStop(reason: PanicReason): Promise<SoundboardCommandResult> {
    const panicEpoch = this.state.panicEpoch + 1;
    this.mix = reduceSoundboardMixer(this.mix, this.config, { type: "panic-stop", reason }).state;
    this.envelope = createDuckingEnvelopeState();
    const c = this.config;
    this.config = { ...c, panicEpoch, revision: -1 };
    if (reason === "privacy-shield") {
      this.config.bgm = { ...c.bgm, muted: true, volume: 0 };
      this.config.se = { ...c.se, muted: true, volume: 0 };
    }
    this.publish({ panicEpoch, lastError: null });
    return success;
  }
  dispose() {
    this.listeners.clear();
    this.media.clear();
    void this.panicStop("user");
    this.publish({ clips: {} });
  }
}
