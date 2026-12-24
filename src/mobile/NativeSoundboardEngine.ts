import { fromByteArray } from "base64-js";
import { asRecord, isBuiltin, isUserClipId, normalizeSoundboardProfile, type SoundboardBus } from "../domain/soundboard";
import { synthesizeSoundboardClip, SOUNDBOARD_SYNTH_SAMPLE_RATE } from "../domain/soundboardSynth";
import { soundboardChecksum } from "../domain/soundboardWav";
import {
  failure, success, safeCode, normalizeSoundboardRuntimeState as normalize,
  type SoundboardEngine, type SoundboardEngineConfig, type SoundboardRuntimeState,
  type SoundboardCommand, type SoundboardClipRef, type SoundboardImportResult, type PanicReason
} from "../native/SoundboardEngine";

export interface NativeSoundboardModule {
  soundboardEnabled?: boolean;
  soundboardConfigure(json: string): Promise<string>;
  soundboardCommand(json: string): Promise<string>;
  soundboardStageClipBegin(id: string, meta: string): Promise<unknown>;
  soundboardStageClipAppend(id: string, base64: string): Promise<unknown>;
  soundboardStageClipCommit(id: string, length: number, checksum: string): Promise<unknown>;
  soundboardImportClip(kind: string, id: string): Promise<string>;
  soundboardDeleteClip(id: string): Promise<unknown>;
  soundboardListClips(): Promise<string>;
}

interface Options {
  module: NativeSoundboardModule | undefined;
  platform: "android" | "ios";
  timeoutMs?: number;
}

export class NativeSoundboardEngine implements SoundboardEngine {
  private state = normalize(null);
  private listeners = new Set<(state: SoundboardRuntimeState) => void>();
  private revision = -1;
  private observedEpoch = -1;
  private observedNativeRevision = -1;
  private generation = 0;
  private staging = new Map<string, ReturnType<SoundboardEngine["prepareClip"]>>();

  constructor(private options: Options) {
    this.prepared(false);
  }

  prepared(unsupported: boolean) {
    this.generation++;
    this.revision = -1;
    this.observedEpoch = -1;
    this.observedNativeRevision = -1;
    const supported = this.options.module?.soundboardEnabled === true && !unsupported;
    this.publish(normalize({
      backend: supported ? (this.options.platform === "ios" ? "ios-replaykit-mixer" : "android-direct-mediacodec") : "unavailable",
      capability: { supported, userImport: supported, sidechain: supported ? "native-sidechain" : "none",
        reason: unsupported ? "backend-unsupported" : null },
      clips: this.state.clips
    }));
    if (supported) void this.restoreUserClips();
  }

  private async restoreUserClips() {
    const listed = await this.call(async m => {
      const values: unknown[] = JSON.parse(await m.soundboardListClips());
      return values.map(asRecord).map(item => item.clipId)
        .filter((id): id is string => typeof id === "string" && isUserClipId(id));
    });
    if (!Array.isArray(listed)) return;
    const clips = { ...this.state.clips };
    for (const id of listed) clips[id] ??= "ready";
    if (listed.length) this.publish({ ...this.state, clips });
  }

  getState() { return this.state; }
  subscribe(listener: (state: SoundboardRuntimeState) => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  dispose() {
    this.listeners.clear();
    this.generation++;
  }
  private publish(state: SoundboardRuntimeState) {
    this.state = state;
    this.listeners.forEach(listener => listener(state));
  }
  acceptSnapshot(value: unknown) {
    const next = normalize(value);
    if (!this.state.capability.supported || next.backend !== this.state.backend ||
        !next.capability.supported || next.panicEpoch < this.state.panicEpoch) return;
    if (next.panicEpoch > this.state.panicEpoch) this.revision = -1;
    const revision = asRecord(value).configRevision;
    if (typeof revision === "number" && Number.isSafeInteger(revision) && revision >= 0) {
      if (this.observedEpoch !== next.panicEpoch) this.observedNativeRevision = -1;
      this.observedEpoch = next.panicEpoch;
      this.observedNativeRevision = Math.max(this.observedNativeRevision, revision);
    }
    this.publish({ ...next, clips: { ...this.state.clips, ...next.clips } });
  }

  private async call<T>(work: (module: NativeSoundboardModule, aborted: () => boolean) => Promise<T>, timeout = this.options.timeoutMs ?? 3000) {
    const module = this.options.module;
    if (!module || !this.state.capability.supported) return failure("not-supported");
    let timer: ReturnType<typeof setTimeout> | undefined;
    const generation = this.generation;
    let expired = false;
    try {
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          expired = true;
          reject({ code: "timeout" });
        }, timeout);
      });
      const result = await Promise.race([work(module, () => expired || generation !== this.generation), deadline]);
      return generation === this.generation ? result : failure("cancelled");
    } catch (error) {
      const code = safeCode(asRecord(error).code);
      const result = failure(code === "unknown" ? "engine-failed" : code);
      if (generation === this.generation) this.publish({ ...this.state, lastError: result.code });
      return result;
    } finally {
      clearTimeout(timer);
    }
  }

  private async send(payload: SoundboardEngineConfig | SoundboardCommand) {
    const reply = await this.call(async m => JSON.parse(await ("type" in payload
      ? m.soundboardCommand(JSON.stringify(payload))
      : m.soundboardConfigure(JSON.stringify(payload)))) as unknown);
    const raw = asRecord(reply);
    if (raw.ok === false) return failure(safeCode(raw.code));
    const next = normalize(raw);
    if (next.backend !== this.state.backend || !next.capability.supported ||
        ("type" in payload && payload.type === "panic-stop" &&
          (next.bgm.transport !== "stopped" || next.se.activeVoices !== 0))) return failure("engine-failed");
    this.acceptSnapshot(raw);
    return raw.lastError ? failure(safeCode(raw.lastError)) : success;
  }
  async configure(config: SoundboardEngineConfig) {
    if (!this.state.capability.supported) return failure("not-supported");
    if (config.panicEpoch < this.state.panicEpoch ||
        (config.panicEpoch === this.state.panicEpoch && config.revision <= this.revision)) return failure("stale-config");
    this.revision = config.revision;
    // Keep controller ordering separate from the native sequence across JS restarts.
    const revision = config.panicEpoch === this.observedEpoch
      ? Math.max(config.revision, this.observedNativeRevision + 1) : config.revision;
    if (config.panicEpoch === this.observedEpoch) this.observedNativeRevision = revision;
    return this.send({ ...config, revision });
  }
  playBgm(trackId: string) { return this.send({ type: "play-bgm", trackId }); }
  pauseBgm() { return this.send({ type: "pause-bgm" }); }
  resumeBgm() { return this.send({ type: "resume-bgm" }); }
  stopBgm() { return this.send({ type: "stop-bgm" }); }
  triggerPad(padId: string) { return this.send({ type: "trigger-pad", padId }); }
  stopAllSe() { return this.send({ type: "stop-all-se" }); }
  async panicStop(reason: PanicReason) {
    if (!this.state.capability.supported) return failure("not-supported");
    this.generation++;
    this.revision = -1;
    this.publish(normalize({ ...this.state, panicEpoch: this.state.panicEpoch + 1,
      bgm: { lastStopReason: reason }, se: { stolenVoices: this.state.se.stolenVoices } }));
    return this.send({ type: "panic-stop", reason });
  }

  private mark(id: string, status: SoundboardRuntimeState["clips"][string]) {
    this.publish(normalize({ ...this.state, clips: { ...this.state.clips, [id]: status } }));
  }
  prepareClip(ref: SoundboardClipRef) {
    const pending = this.staging.get(ref.clipId);
    if (pending) return pending;
    const work = this.stage(ref).finally(() => this.staging.delete(ref.clipId));
    this.staging.set(ref.clipId, work);
    return work;
  }
  private async stage({ clipId, kind }: SoundboardClipRef) {
    if (!this.state.capability.supported) return failure("not-supported");
    if (!(kind === "builtin" ? isBuiltin(clipId) : isUserClipId(clipId))) return failure("invalid-clip");
    this.mark(clipId, "loading");
    const result = await this.call(async (m, aborted) => {
      const list: unknown[] = JSON.parse(await m.soundboardListClips());
      if (aborted()) return failure("cancelled");
      const id = kind === "builtin" ? "sb-builtin-" + clipId : clipId;
      const existing = list.map(asRecord).find(item => item.clipId === id);
      if (!isBuiltin(clipId)) return existing ? success : failure("clip-missing");
      const pcm = synthesizeSoundboardClip(clipId);
      const checksum = soundboardChecksum(pcm);
      if (existing?.checksum === checksum && existing.byteLength === pcm.byteLength) return success;
      await m.soundboardStageClipBegin(id, JSON.stringify({ sampleRate: SOUNDBOARD_SYNTH_SAMPLE_RATE, channels: 1 }));
      const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
      const chunk = 256 * 1024;
      for (let i = 0; i < bytes.length; i += chunk) {
        if (aborted()) return failure("cancelled");
        await m.soundboardStageClipAppend(id, fromByteArray(bytes.subarray(i, i + chunk)));
      }
      if (aborted()) return failure("cancelled");
      await m.soundboardStageClipCommit(id, bytes.length, checksum);
      return success;
    }, this.options.timeoutMs ?? 30000);
    this.mark(clipId, result.ok ? "ready" : "error");
    return result;
  }
  async importClip(kind: SoundboardBus, id: string): Promise<SoundboardImportResult> {
    const result = await this.call<SoundboardImportResult>(async m => {
      const metadata = asRecord(JSON.parse(await m.soundboardImportClip(kind, id)));
      const candidate = { ...metadata, label: "" };
      const profile = normalizeSoundboardProfile({
        bgm: { userTracks: [candidate] },
        se: { pads: [{ id: "pad-user-" + id.slice(6), source: { kind: "user", clip: candidate } }] }
      });
      const source = profile.se.pads.find(p => p.source.kind === "user")?.source;
      const clip = kind === "bgm" ? profile.bgm.userTracks[0] : source?.kind === "user" ? source.clip : undefined;
      return clip?.id === id ? { ok: true, clip } : failure("invalid-clip");
    }, this.options.timeoutMs ?? 300000);
    if (result.ok) this.mark(id, "ready");
    return result;
  }
  async deleteClip(id: string) {
    const result = await this.call(async m => { await m.soundboardDeleteClip(id); return success; });
    if (result.ok) this.mark(id, "missing");
    return result;
  }
}
