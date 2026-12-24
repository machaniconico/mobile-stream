import { advanceDuckingEnvelope, resolveSoundboardDuckingConfig } from "../domain/soundboardDucking";
import { renderSoundboardMix } from "../domain/soundboardMixer";
import type { SoundboardBus } from "../domain/soundboard";
import { LocalSoundboardEngine } from "./LocalSoundboardEngine";
import { failure, type SoundboardImportResult } from "./SoundboardEngine";

export class MockSoundboardEngine extends LocalSoundboardEngine {
  private peak = 0;
  constructor() {
    super("mock");
  }
  simulateMicPeak(value: number) {
    this.peak = value;
  }
  injectClip(id: string, pcm: Int16Array, sampleRate: number, channels: 1 | 2) {
    this.register(id, { pcm, sampleRate, channels });
  }
  async importClip(_kind: SoundboardBus, _id: string): Promise<SoundboardImportResult> {
    return failure("cancelled");
  }
  advance(ms: number) {
    if (!Number.isFinite(ms) || ms <= 0) return;
    const rate = 48000;
    const config = resolveSoundboardDuckingConfig(this.config.ducking, rate);
    const frame = { peak: this.peak, micSilent: this.micSilent, micFrameValid: true };
    for (let remaining = Math.round((ms * rate) / 1000); remaining > 0; remaining -= 4800) {
      const frames = Math.min(remaining, 4800),
        gains = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        this.envelope = advanceDuckingEnvelope(this.envelope, config, frame);
        gains[i] = this.envelope.gain;
      }
      this.mix = renderSoundboardMix(this.mix, this.config, frames, rate, gains).state;
    }
    this.publish();
  }
}
