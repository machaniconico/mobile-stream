import { MockLocalTestRecordingEngine } from "./MockLocalTestRecordingEngine";
import type { LocalTestRecordingEngine } from "./LocalTestRecordingEngine";
import type { SoundboardEngine } from "./SoundboardEngine";
import { MockSoundboardEngine } from "./MockSoundboardEngine";
import { type DeviceCapabilityReport } from "../domain/deviceQualityDiagnosis";
import type { RenderGraphRuntime, SceneDocument } from "../domain/scene";
import type { NativeSceneTransitionRequest } from "../domain/nativeSceneTransition";
import { resolveQualityEncoderSettings, type StudioProfile } from "../domain/profiles";
import type { LiveCasterNative, NativeEngineSnapshot } from "./LiveCasterNative";
import {
  normalizeNativeEncoderCompatibilityReport,
  type NativeEncoderCompatibilityReport
} from "../domain/encoderCompatibility";
import { initialStreamState, streamReducer, type StreamState } from "../domain/streamState";
import { createReadinessReport } from "../domain/readiness";

type Listener = (snapshot: NativeEngineSnapshot) => void;

export class MockLiveCaster implements LiveCasterNative {
  private state: StreamState = initialStreamState;
  private listeners = new Set<Listener>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private transitionTimer: ReturnType<typeof setTimeout> | undefined;
  private preparedScene: SceneDocument | null = null;
  private preparedProfile: StudioProfile | null = null;
  private preparationId: string | null = null;

  readonly localTestRecorder: LocalTestRecordingEngine;
  readonly soundboard: SoundboardEngine;

  constructor(private readonly options: {
    deviceCapabilities?: DeviceCapabilityReport | null;
    soundboard?: SoundboardEngine;
    localTestRecorder?: LocalTestRecordingEngine;
  } = {}) {
    this.localTestRecorder = options.localTestRecorder ?? new MockLocalTestRecordingEngine();
    this.soundboard = options.soundboard ?? new MockSoundboardEngine();
  }

  async getDeviceCapabilities(): Promise<DeviceCapabilityReport | null> {
    if (this.options.deviceCapabilities !== undefined) return this.options.deviceCapabilities;
    return {
      source: "mock", sampledAt: Date.now(), memoryGb: 4, cpuCores: 8, lowRamDevice: false,
      apiLevel: null, osMajorVersion: null, webgl2: null, lowPowerMode: false, thermalState: "nominal"
    };
  }

  getSnapshot(): NativeEngineSnapshot {
    return {
      state: this.state,
      platform: "mock",
      health: this.state.health
    };
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => this.listeners.delete(listener);
  }

  async inspectEncoder(profile: StudioProfile): Promise<NativeEncoderCompatibilityReport> {
    const appliedEncoderSettings = resolveQualityEncoderSettings(profile.quality);
    return normalizeNativeEncoderCompatibilityReport(profile, {
      appliedEncoderSettings,
      schemaVersion: 1,
      evidenceKind: "compatibility-preflight",
      status: "pass",
      failureKind: "none",
      checkedAt: Date.now(),
      activeEncoderInstancesVerified: true,
      videoEncodedOutputCount: 1,
      audioEncodedOutputCount: 1,
      videoBackend: "mock-h264",
      audioBackend: "mock-aac",
      videoCodecName: "Mock H.264 encoder",
      audioCodecName: "Mock AAC encoder",
      videoMime: "video/avc",
      audioMime: "audio/mp4a-latm",
      videoConfigured: true,
      audioConfigured: true,
      videoColorFormat: "mock-surface",
      videoBitrateMode: "mock-cbr",
      videoWidth: profile.quality.width,
      videoHeight: profile.quality.height,
      videoFps: profile.quality.fps,
      videoBitrateKbps: profile.quality.videoBitrateKbps,
      audioBitrateKbps: profile.quality.audioBitrateKbps,
      audioSampleRate: appliedEncoderSettings.audioSampleRateHz,
      audioChannelCount: appliedEncoderSettings.audioChannels,
      hardwareVideoEncoderRequired: false,
      hardwareVideoEncoderVerified: false,
      videoHardwareAccelerated: null,
      videoSoftwareOnly: null,
      videoProfileLevels: ["mock-baseline"],
      failedStage: "",
      nativeStatusCode: 0,
      message: "Mock H.264/AAC encoder compatibility check passed."
    });
  }

  async prepare(
    scene: SceneDocument,
    profile: StudioProfile,
    preparationId: string,
    _runtime: RenderGraphRuntime = {}
  ): Promise<void> {
    void this.localTestRecorder.abort("stream-start");
    const readiness = createReadinessReport(scene, profile);
    if (!readiness.canStart) {
      this.preparedScene = null;
      this.preparedProfile = null;
      this.preparationId = null;
      this.reduce({ type: "fail", error: readiness.issues.find((issue) => issue.severity === "error")?.message ?? "Stream is not ready" });
      return;
    }

    this.preparedScene = scene;
    this.preparedProfile = readiness.sanitizedProfile;
    this.preparationId = preparationId;
    this.reduce({ type: "prepare", now: Date.now() });
  }

  async cancelPrepare(preparationId: string): Promise<void> {
    if (this.state.status === "live" || this.state.status === "reconnecting" || this.state.status === "stopping") {
      return;
    }
    if (this.preparationId !== preparationId) {
      return;
    }
    this.preparedScene = null;
    this.preparedProfile = null;
    this.preparationId = null;
    this.reduce({ type: "stopped" });
  }

  async start(): Promise<void> {
    if (this.state.status === "failed") {
      return;
    }
    if (!this.preparedScene || !this.preparedProfile) {
      this.reduce({ type: "fail", error: "Scene or profile is missing" });
      return;
    }
    this.reduce({ type: "start", now: Date.now() });
    this.startHealthLoop();
  }

  async stop(): Promise<void> {
    void this.soundboard.panicStop("stream-stop");
    if (this.state.status === "idle" || this.state.status === "stopping") return;
    clearTimeout(this.transitionTimer);
    clearInterval(this.timer);
    this.timer = undefined;
    this.transitionTimer = setTimeout(() => {
      this.transitionTimer = undefined;
      if (this.state.status === "stopping") {
        this.reduce({ type: "stopped" });
      }
    }, 450);
    this.reduce({ type: "stop", now: Date.now() });
  }

  async reconnect(): Promise<void> {
    if (this.state.status !== "live" && this.state.status !== "failed") return;
    clearTimeout(this.transitionTimer);
    clearInterval(this.timer);
    this.timer = undefined;
    this.transitionTimer = setTimeout(() => {
      this.transitionTimer = undefined;
      if (this.state.status !== "reconnecting") return;
      this.reduce({ type: "start", now: Date.now() });
      if (this.getSnapshot().state.status === "live") {
        this.startHealthLoop();
      }
    }, 900);
    this.reduce({ type: "reconnect", now: Date.now() });
  }

  async updateScene(
    scene: SceneDocument,
    _runtime: RenderGraphRuntime = {},
    _transition?: NativeSceneTransitionRequest | null
  ): Promise<void> {
    this.preparedScene = scene;
  }

  async updateQuality(profile: StudioProfile): Promise<void> {
    this.preparedProfile = profile;
    if (this.state.status === "live" || this.state.status === "reconnecting") {
      this.reduce({
        type: "health",
        now: Date.now(),
        bitrateKbps: this.preparedProfile.quality.videoBitrateKbps,
        droppedFrames: this.state.health.droppedFrames,
        fps: this.preparedProfile.quality.fps,
        message: `Live quality updated to ${this.preparedProfile.quality.videoBitrateKbps} kbps / ${this.preparedProfile.quality.fps}fps`
      });
    }
  }

  private startHealthLoop() {
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      const jitter = Math.round(Math.random() * 340 - 120);
      const dropChance = Math.random() > 0.82 ? 1 : 0;
      const targetBitrate = this.preparedProfile?.quality.videoBitrateKbps ?? 3500;
      this.reduce({
        type: "health",
        now: Date.now(),
        bitrateKbps: Math.max(900, targetBitrate + jitter),
        droppedFrames: this.state.health.droppedFrames + dropChance,
        fps: this.preparedProfile?.quality.fps ?? 30,
        message: dropChance ? "Network jitter" : "Live"
      });
    }, 1000);
  }

  private reduce(event: Parameters<typeof streamReducer>[1]) {
    this.state = streamReducer(this.state, event);
    this.emit();
  }

  private emit() {
    const snapshot = this.getSnapshot();
    this.listeners.forEach((listener) => listener(snapshot));
  }
}
