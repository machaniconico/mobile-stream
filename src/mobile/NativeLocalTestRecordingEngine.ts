import { NativeEventEmitter } from "react-native";
import { createDefaultScene, toAndroidRenderGraph, toRenderGraph, type RenderGraphRuntime, type SceneDocument } from "../domain/scene";
import { createDefaultStudioProfile, type StudioProfile } from "../domain/profiles";
import {
  normalizeLocalTestRecordingState as normalize, reduceLocalTestRecording, safeLocalTestRecordingErrorCode,
  localTestRecordingLimits, localTestRecordingStartTimeoutMs, type LocalTestRecordingState as State,
  type LocalTestRecordingAbortReason, type LocalTestRecordingStopReason
} from "../domain/localTestRecording";
import {
  createLocalTestRecordingNativeProfile, validateRecordingStart, success, failure,
  type LocalTestRecordingEngine, type LocalTestRecordingStartRequest, type NativeLocalTestRecordingModule
} from "../native/LocalTestRecordingEngine";

export interface NativeTestRecordingContext {
  scene: SceneDocument;
  profile: StudioProfile;
  sceneRuntime?: RenderGraphRuntime;
}

interface Options {
  module: NativeLocalTestRecordingModule | undefined;
  platform: "android" | "ios";
  timeoutMs?: number;
  getContext?: () => NativeTestRecordingContext | null;
}

export class NativeLocalTestRecordingEngine implements LocalTestRecordingEngine {
  private state: State;
  private listeners = new Set<(state: State) => void>();
  private subscription?: { remove(): void };
  private clipId?: string;
  private latched = false;
  private revision = 0;

  constructor(private options: Options) {
    this.state = this.initial(false, 0);
  }

  private initial(unsupported: boolean, epoch: number) {
    const linked = this.options.module?.testRecordingEnabled === true;
    const supported = linked && !unsupported;
    return normalize({
      epoch,
      backend: supported ? (this.options.platform === "android" ? "android-mediamuxer" : "ios-assetwriter") : "unavailable",
      capability: supported ? { supported, audio: "broadcast-mix", playback: "native-player" }
        : { supported, reason: linked ? "backend-unsupported" : "native-not-linked" }
    });
  }

  setPublisherMode(mode: StudioProfile["androidPublisherMode"]) {
    const unsupported = this.options.platform === "android" && mode === "rootencoder";
    const next = this.initial(unsupported, this.state.epoch);
    if (next.backend === this.state.backend) return;
    if (unsupported && this.state.status !== "idle") void this.abort("user");
    this.publish({ ...next, epoch: this.state.epoch });
    this.observe();
  }

  getState() { return this.state; }

  getPlaybackSource() {
    return this.state.clip ? { kind: "native-player" as const, clipId: this.state.clip.clipId } : null;
  }

  private publish(state: State) {
    this.state = state;
    for (const listener of this.listeners) {
      if (this.state !== state) break;
      try { listener(state); } catch { /* A listener must never interrupt cleanup. */ }
    }
  }

  private decode(json: string) {
    const next = normalize(JSON.parse(json));
    if (next.backend !== this.state.backend || !next.capability.supported) throw new Error();
    return { ...next, capability: this.state.capability };
  }

  private observe() {
    const module = this.options.module;
    if (!module || !this.state.capability.supported || !this.listeners.size) {
      this.subscription?.remove();
      this.subscription = undefined;
      return;
    }
    if (this.subscription) return;
    const emitter = new NativeEventEmitter(module as never);
    this.subscription = emitter.addListener("liveCasterTestRecordingState", (json: string) => {
      try {
        const next = this.decode(json);
        if (!this.latched && next.epoch >= this.state.epoch) this.publish(next);
      } catch { /* Ignore malformed events. */ }
    });
    const revision = this.revision;
    void module.testRecordingGetState().then(json => {
      if (revision !== this.revision || !this.subscription) return;
      const next = this.decode(json);
      if (next.epoch < this.state.epoch || (this.latched && next.status !== "idle")) return;
      this.latched = false;
      this.publish(next);
    }).catch(() => {});
  }

  subscribe(listener: (state: State) => void) {
    this.listeners.add(listener);
    this.observe();
    return () => { this.listeners.delete(listener); this.observe(); };
  }

  private async command(kind: "start" | "stop" | "abort" | "discard", call: (m: NativeLocalTestRecordingModule) => Promise<string>) {
    const revision = ++this.revision;
    const epoch = this.state.epoch;
    const timeout = this.options.timeoutMs ?? (kind === "start"
      ? localTestRecordingStartTimeoutMs(this.state.backend) : localTestRecordingLimits.stopTimeoutMs);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const json = await Promise.race([
        call(this.options.module!),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject({ code: "timeout" }), timeout); })
      ]);
      if (revision !== this.revision) return failure("cancelled");
      const next = this.decode(json);
      if (next.epoch < this.state.epoch) return failure("stale-request");
      if (kind === "abort" || kind === "discard") {
        if (next.status !== "idle") return failure("engine-failed");
        this.latched = false;
      }
      this.publish(next);
      return next.status === "error" ? failure(next.lastError ?? "unknown") : success;
    } catch (error) {
      if (revision !== this.revision) return failure("cancelled");
      const code = error && typeof error === "object" && "code" in error
        ? safeLocalTestRecordingErrorCode(error.code) : "engine-failed";
      // Native auto-stop can publish the completed clip before this stop settles.
      if (kind === "stop" && this.state.epoch === epoch && this.state.status === "ready" && this.state.clip) {
        return failure("not-recording");
      }
      if (kind === "start" || kind === "stop") {
        if (code === "timeout") void this.abort("timeout");
        else this.publish(normalize({ ...this.state, status: "error", lastError: code }));
      }
      return failure(code);
    } finally { clearTimeout(timer); }
  }

  async start(request: LocalTestRecordingStartRequest) {
    const invalid = validateRecordingStart(this.state, request);
    if (invalid) return invalid;
    if (this.latched) return failure("engine-failed");
    const { schemaVersion, clipId, durationMs, epoch, includeMic } = request;
    const { width, height, fps, videoBitrateKbps, audioBitrateKbps, maxBytes } = request.spec;
    const spec = { width, height, fps, videoBitrateKbps, audioBitrateKbps, maxBytes };
    this.clipId = clipId;
    this.publish(reduceLocalTestRecording(this.state, { type: "start", durationMs, maxBytes }));
    if (epoch !== this.state.epoch) return failure("cancelled");
    return this.command("start", m => {
      const { scene, profile, sceneRuntime } = this.options.getContext?.() ??
        { scene: createDefaultScene(), profile: createDefaultStudioProfile(), sceneRuntime: undefined };
      const graph = this.options.platform === "android" ? toAndroidRenderGraph : toRenderGraph;
      return m.testRecordingStart(JSON.stringify({ schemaVersion, clipId, durationMs, epoch, includeMic, spec }),
        JSON.stringify(graph(scene, sceneRuntime)), JSON.stringify(createLocalTestRecordingNativeProfile(profile)));
    });
  }

  async stop(reason: LocalTestRecordingStopReason) {
    if (!this.state.capability.supported) return failure("not-supported");
    if (this.state.status !== "recording") return failure("not-recording");
    const { epoch } = this.state;
    this.publish(reduceLocalTestRecording(this.state, { type: "stop", reason }));
    if (epoch !== this.state.epoch) return failure("cancelled");
    return this.command("stop", m => m.testRecordingStop(JSON.stringify({ schemaVersion: 1, clipId: this.clipId, epoch, reason })));
  }

  async abort(reason: LocalTestRecordingAbortReason) {
    if (!this.state.capability.supported) return failure("not-supported");
    this.latched = true;
    this.clipId = undefined;
    const next = reduceLocalTestRecording(this.state, { type: "abort", reason });
    this.publish(next);
    return this.command("abort", m => m.testRecordingAbort(JSON.stringify({ schemaVersion: 1, epoch: next.epoch, reason })));
  }

  async discard() {
    if (!this.state.capability.supported) return failure("not-supported");
    const { clip, epoch } = this.state;
    return this.command("discard", m => m.testRecordingDiscard(JSON.stringify({ schemaVersion: 1, clipId: clip?.clipId ?? null, epoch })));
  }

  dispose() {
    this.listeners.clear();
    this.observe();
    void this.abort("dispose");
  }
}
