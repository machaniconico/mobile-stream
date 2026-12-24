// S7 independent acceptance tests (SPEC §3.3, §7.1 TR-WEB). Locked before implementation.
// Fixed here where SPEC is silent:
//   named export WebLocalTestRecordingEngine from src/app/WebLocalTestRecordingEngine.ts.
//   Browser globals (MediaRecorder, MediaStream, navigator, URL, document) are read at call time,
//   so they can be stubbed per test. Recorder events may be consumed through either on* handlers
//   or addEventListener; the fake supports both and emits "stop" in a microtask after stop().
//   Elapsed time comes only from the injected now().
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebLocalTestRecordingEngine } from "./WebLocalTestRecordingEngine";

type StartRequest = Parameters<WebLocalTestRecordingEngine["start"]>[0];
type CaptureSource = ConstructorParameters<typeof WebLocalTestRecordingEngine>[0]["captureSource"];
type Spec = StartRequest["spec"];
type CaptureHandle = { stream: MediaStream; close(): void };

const SOURCE = readFileSync(new URL("./WebLocalTestRecordingEngine.ts", import.meta.url), "utf8");

class FakeTrack {
  stopCalls = 0;
  readyState: "live" | "ended" = "live";
  enabled = true;
  constructor(readonly kind: "audio" | "video") {}
  stop(): void {
    this.stopCalls++;
    this.readyState = "ended";
  }
}

class FakeStream {
  private readonly tracks: FakeTrack[];
  constructor(input: FakeTrack[] | FakeStream = []) {
    this.tracks = input instanceof FakeStream ? [...input.getTracks()] : [...input];
  }
  getTracks(): FakeTrack[] { return [...this.tracks]; }
  getVideoTracks(): FakeTrack[] { return this.tracks.filter((track) => track.kind === "video"); }
  getAudioTracks(): FakeTrack[] { return this.tracks.filter((track) => track.kind === "audio"); }
  addTrack(track: FakeTrack): void { this.tracks.push(track); }
  removeTrack(track: FakeTrack): void {
    const at = this.tracks.indexOf(track);
    if (at >= 0) this.tracks.splice(at, 1);
  }
}

class FakeRecorder extends EventTarget {
  static instances: FakeRecorder[] = [];
  static supported: string[] = [];
  static isTypeSupported(type: string): boolean { return FakeRecorder.supported.includes(type); }

  ondataavailable: ((event: Event) => void) | null = null;
  onstop: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  state: "inactive" | "recording" = "inactive";
  readonly mimeType: string;
  readonly startArgs: unknown[] = [];
  stopCalls = 0;
  /** Every track handed to the recorder, captured before any later release. */
  readonly initialTracks: FakeTrack[];

  constructor(readonly stream: FakeStream, readonly options: MediaRecorderOptions = {}) {
    super();
    this.mimeType = options.mimeType ?? "video/webm";
    this.initialTracks = stream.getTracks();
    FakeRecorder.instances.push(this);
  }

  start(timeslice?: number): void {
    this.startArgs.push(timeslice);
    this.state = "recording";
  }

  requestData(): void {}

  stop(): void {
    this.stopCalls++;
    if (this.state === "inactive") return;
    this.state = "inactive";
    void Promise.resolve().then(() => this.emit("stop"));
  }

  emit(type: "dataavailable" | "stop" | "error", extra: Record<string, unknown> = {}): void {
    const event = Object.assign(new Event(type), extra);
    this.dispatchEvent(event);
    this[`on${type}`]?.(event);
  }

  chunk(size: number): void {
    this.emit("dataavailable", { data: new Blob([new Uint8Array(size)], { type: this.mimeType }) });
  }
}

class FakeCaptureSource {
  isSupported = true;
  openReturnsNull = false;
  readonly openSpecs: Spec[] = [];
  readonly handles: Array<{ track: FakeTrack; closeCalls: number }> = [];

  supported(): boolean { return this.isSupported; }

  open(spec: Spec): CaptureHandle | null {
    this.openSpecs.push(spec);
    if (this.openReturnsNull) return null;
    const handle = { track: new FakeTrack("video"), closeCalls: 0 };
    this.handles.push(handle);
    return {
      stream: new FakeStream([handle.track]) as unknown as MediaStream,
      close: () => { handle.closeCalls++; }
    };
  }
}

interface FakeUrls {
  created: Array<{ url: string; blob: Blob }>;
  revoked: string[];
  maxLive: number;
}

const RealURL = URL;

/** Keeps `new URL()` working while replacing only the object-URL statics. */
const stubUrlStatics = (create: unknown, revoke: (url: string) => void) => {
  class StubURL extends RealURL {}
  Object.defineProperty(StubURL, "createObjectURL", { configurable: true, value: create });
  Object.defineProperty(StubURL, "revokeObjectURL", { configurable: true, value: revoke });
  vi.stubGlobal("URL", StubURL);
};

const installUrl = (): FakeUrls => {
  const urls: FakeUrls = { created: [], revoked: [], maxLive: 0 };
  stubUrlStatics(
    (blob: Blob) => {
      const url = `blob:fake/${urls.created.length + 1}`;
      urls.created.push({ url, blob });
      urls.maxLive = Math.max(urls.maxLive, urls.created.length - urls.revoked.length);
      return url;
    },
    (url) => { urls.revoked.push(url); }
  );
  return urls;
};

let clock = 0;
let urls: FakeUrls;
let capture: FakeCaptureSource;
let micTracks: FakeTrack[];
let getUserMedia: ReturnType<typeof vi.fn>;

const flush = async () => {
  await vi.advanceTimersByTimeAsync(0);
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

const tick = async (ms: number) => {
  for (let left = ms; left > 0; left -= 250) {
    const step = Math.min(250, left);
    clock += step;
    await vi.advanceTimersByTimeAsync(step);
  }
  await flush();
};

const makeEngine = () =>
  new WebLocalTestRecordingEngine({
    captureSource: capture as unknown as CaptureSource,
    now: () => clock
  });

const request = (
  engine: WebLocalTestRecordingEngine,
  overrides: Partial<StartRequest> = {},
  maxBytes = 67_108_864
): StartRequest => ({
  schemaVersion: 1,
  clipId: "tr-web-1",
  durationMs: 15000,
  epoch: engine.getState().epoch,
  spec: { width: 1280, height: 720, fps: 30, videoBitrateKbps: 4000, audioBitrateKbps: 160, maxBytes },
  includeMic: false,
  ...overrides
});

const recorder = (): FakeRecorder => {
  const latest = FakeRecorder.instances.at(-1);
  expect(latest).toBeDefined();
  return latest!;
};

const startRecording = async (overrides: Partial<StartRequest> = {}, maxBytes?: number) => {
  const engine = makeEngine();
  await expect(engine.start(request(engine, overrides, maxBytes))).resolves.toEqual({ ok: true });
  expect(engine.getState().status).toBe("recording");
  return engine;
};

const finish = async (engine: WebLocalTestRecordingEngine, sizes: number[] = [100]) => {
  sizes.forEach((size) => recorder().chunk(size));
  await engine.stop("user");
  await flush();
};

const readyEngine = async (overrides: Partial<StartRequest> = {}) => {
  const engine = await startRecording(overrides);
  await finish(engine);
  expect(engine.getState().status).toBe("ready");
  return engine;
};

const expectReleased = () => {
  for (const handle of capture.handles) {
    expect(handle.closeCalls).toBeGreaterThanOrEqual(1);
    expect(handle.track.stopCalls).toBeGreaterThanOrEqual(1);
  }
  for (const track of micTracks) expect(track.stopCalls).toBeGreaterThanOrEqual(1);
  expect(vi.getTimerCount()).toBe(0);
};

beforeEach(() => {
  vi.useFakeTimers();
  clock = 0;
  FakeRecorder.instances = [];
  FakeRecorder.supported = [
    "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"
  ];
  capture = new FakeCaptureSource();
  micTracks = [];
  getUserMedia = vi.fn(async () => {
    const track = new FakeTrack("audio");
    micTracks.push(track);
    return new FakeStream([track]);
  });
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  vi.stubGlobal("MediaStream", FakeStream);
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  urls = installUrl();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("web local test recording engine", () => {
  it("TR-WEB-01 imports and constructs without browser globals", async () => {
    for (const name of ["MediaRecorder", "MediaStream", "navigator", "document", "window"]) {
      vi.stubGlobal(name, undefined);
    }
    vi.resetModules();
    const module = await import("./WebLocalTestRecordingEngine");
    const engine = new module.WebLocalTestRecordingEngine({ captureSource: capture as unknown as CaptureSource });
    const state = engine.getState();
    expect(state.backend).toBe("web-media-recorder");
    expect(state.capability.supported).toBe(false);
    expect(state.capability.reason).toBe("media-recorder-unavailable");
    await expect(engine.start(request(engine))).resolves.toEqual({ ok: false, code: "not-supported" });
  });

  it("TR-WEB-02 reports capability from the environment", () => {
    capture.isSupported = false;
    expect(makeEngine().getState().capability).toMatchObject({ supported: false, reason: "capture-unavailable" });
    capture.isSupported = true;
    expect(makeEngine().getState().capability).toEqual({
      supported: true, reason: null, audio: "mic-opt-in", playback: "object-url", export: true
    });
    stubUrlStatics(undefined, () => {});
    expect(makeEngine().getState().capability).toMatchObject({ supported: false, reason: "backend-unsupported" });
  });

  it("TR-WEB-03 picks the MIME type and configures the recorder", async () => {
    for (const [supported, expected] of [
      ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp9,opus"],
      ["video/mp4", "video/mp4"]
    ]) {
      FakeRecorder.supported = [supported];
      capture = new FakeCaptureSource();
      const engine = await startRecording();
      expect(recorder().options.mimeType).toBe(expected);
      expect(recorder().options.videoBitsPerSecond).toBe(4_000_000);
      expect(recorder().options.audioBitsPerSecond).toBe(160_000);
      expect(recorder().startArgs).toEqual([1000]);
      expect(capture.openSpecs).toEqual([request(engine).spec]);
      await engine.abort("user");
    }
  });

  it("TR-WEB-04 never asks for the microphone without opt-in", async () => {
    const engine = await startRecording({ includeMic: false });
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(recorder().initialTracks.map((track) => track.kind)).toEqual(["video"]);
    await finish(engine);
    expect(engine.getState().clip?.audioIncluded).toBe(false);
    expect(engine.getState().audioNotice).toBeNull();
  });

  it("TR-WEB-05 records the microphone on opt-in and falls back to video only", async () => {
    const forbidden = class {
      constructor() { throw new Error("AudioContext must not be used"); }
    };
    vi.stubGlobal("AudioContext", forbidden);
    vi.stubGlobal("webkitAudioContext", forbidden);

    const granted = await startRecording({ includeMic: true });
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true, video: false });
    expect(recorder().initialTracks.map((track) => track.kind).sort()).toEqual(["audio", "video"]);
    await finish(granted);
    expect(granted.getState().clip?.audioIncluded).toBe(true);
    await granted.discard();

    getUserMedia.mockRejectedValueOnce(new Error("NotAllowedError"));
    const denied = await startRecording({ includeMic: true });
    await finish(denied);
    expect(denied.getState().status).toBe("ready");
    expect(denied.getState().clip?.audioIncluded).toBe(false);
    expect(denied.getState().audioNotice).toBe("mic-unavailable");
    expect(SOURCE).not.toContain("AudioContext");
  });

  it("TR-WEB-06 builds one blob URL per clip without putting it in state", async () => {
    const engine = await startRecording();
    await finish(engine, [100, 200, 300]);
    const state = engine.getState();
    expect(state.status).toBe("ready");
    expect(urls.created).toHaveLength(1);
    expect(urls.created[0].blob.size).toBe(600);
    expect(urls.created[0].blob.type).toBe("video/webm");
    expect(state.clip?.byteLength).toBe(600);
    expect(state.clip?.mimeType).toBe("video/webm");
    expect(engine.getPlaybackSource()).toEqual({ kind: "object-url", url: urls.created[0].url });
    engine.getPlaybackSource();
    expect(urls.created).toHaveLength(1);
    expect(JSON.stringify(engine.getState())).not.toContain("blob:");
  });

  it("TR-WEB-07 stops at the requested duration", async () => {
    const engine = await startRecording({ durationMs: 15000 });
    recorder().chunk(100);
    await tick(15000);
    expect(recorder().stopCalls).toBe(1);
    expect(engine.getState().status).toBe("ready");
    expect(engine.getState().stopReason).toBe("max-duration");
    expect(engine.getState().clip?.durationMs).toBe(15000);
  });

  it("TR-WEB-08 stops at the byte limit", async () => {
    const engine = await startRecording({}, 500);
    recorder().chunk(300);
    recorder().chunk(300);
    await flush();
    expect(engine.getState().status).toBe("ready");
    expect(engine.getState().stopReason).toBe("byte-limit");
  });

  it("TR-WEB-09 revokes the URL exactly once on discard", async () => {
    const engine = await readyEngine();
    await engine.discard();
    expect(urls.revoked).toEqual([urls.created[0].url]);
    expect(engine.getPlaybackSource()).toBeNull();
    expect(engine.getState().status).toBe("idle");
    await engine.discard();
    expect(urls.revoked).toHaveLength(1);
  });

  it("TR-WEB-10 aborts synchronously and ignores late recorder events", async () => {
    const engine = await startRecording({ includeMic: true });
    recorder().chunk(100);
    const target = recorder();
    const pending = engine.abort("privacy-shield");
    expect(engine.getState().status).toBe("idle");
    await pending;
    expect(target.stopCalls).toBeGreaterThanOrEqual(1);
    expect(micTracks).toHaveLength(1);
    expect(capture.handles[0].closeCalls).toBe(1);
    expectReleased();
    target.chunk(100);
    target.emit("stop");
    await flush();
    expect(urls.created).toHaveLength(0);
    expect(engine.getState().status).toBe("idle");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("TR-WEB-11 releases a microphone granted after abort", async () => {
    const track = new FakeTrack("audio");
    let grant: (stream: FakeStream) => void = () => {};
    getUserMedia.mockImplementationOnce(
      () => new Promise<FakeStream>((resolve) => { grant = resolve; })
    );
    const engine = makeEngine();
    const pending = engine.start(request(engine, { includeMic: true }));
    await flush();
    await engine.abort("privacy-shield");
    grant(new FakeStream([track]));
    await expect(pending).resolves.toEqual({ ok: false, code: "cancelled" });
    expect(track.stopCalls).toBeGreaterThanOrEqual(1);
    expect(FakeRecorder.instances).toHaveLength(0);
    expect(engine.getState().status).toBe("idle");
    for (const handle of capture.handles) expect(handle.closeCalls).toBeGreaterThanOrEqual(1);
  });

  it("TR-WEB-12 fails on recorder errors and empty recordings", async () => {
    const broken = await startRecording({ includeMic: true });
    recorder().emit("error", { error: new Error("/private/x") });
    await flush();
    expect(broken.getState().status).toBe("error");
    expect(broken.getState().lastError).toBe("encoder-failed");
    expect(urls.created).toHaveLength(0);
    expectReleased();

    const empty = await startRecording();
    await finish(empty, []);
    expect(empty.getState().status).toBe("error");
    expect(empty.getState().lastError).toBe("empty-recording");
    expect(urls.created).toHaveLength(0);
  });

  it("TR-WEB-13 keeps at most one live URL across restarts", async () => {
    const engine = await readyEngine();
    await expect(engine.start(request(engine, { clipId: "tr-web-2" }))).resolves.toEqual({ ok: true });
    expect(urls.revoked).toEqual([urls.created[0].url]);
    await finish(engine);
    expect(urls.created).toHaveLength(2);
    await engine.discard();
    expect(urls.revoked).toEqual(urls.created.map((entry) => entry.url));
    expect(urls.maxLive).toBeLessThanOrEqual(1);
  });

  it("TR-WEB-14 can be reused after dispose", async () => {
    const engine = await readyEngine({ includeMic: true });
    engine.dispose();
    expect(urls.revoked).toEqual([urls.created[0].url]);
    expectReleased();
    await expect(engine.start(request(engine, { clipId: "tr-web-2" }))).resolves.toEqual({ ok: true });
    await engine.abort("user");
  });

  it("TR-WEB-15 never touches the network", async () => {
    const spy = () => vi.fn(function () { throw new Error("network is forbidden"); });
    const spies = {
      fetch: spy(), XMLHttpRequest: spy(), WebSocket: spy(), RTCPeerConnection: spy(), EventSource: spy()
    };
    const sendBeacon = spy();
    for (const [name, value] of Object.entries(spies)) vi.stubGlobal(name, value);
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia }, sendBeacon });
    installDocument();

    const engine = await readyEngine();
    await expect(engine.exportClip()).resolves.toEqual({ ok: true });
    await engine.discard();
    for (const value of [...Object.values(spies), sendBeacon]) expect(value).not.toHaveBeenCalled();
    for (const banned of [
      "fetch(", "XMLHttpRequest", "WebSocket", "sendBeacon", "RTCPeerConnection", "EventSource", "rtmp",
      "console.", "localStorage", "sessionStorage", "indexedDB"
    ]) {
      expect(SOURCE).not.toContain(banned);
    }
  });

  it("TR-WEB-16 exports the ready clip through a temporary anchor", async () => {
    const anchors = installDocument();
    const idle = makeEngine();
    await expect(idle.exportClip()).resolves.toEqual({ ok: false, code: "clip-missing" });

    const engine = await readyEngine();
    expect(anchors).toHaveLength(0);
    await expect(engine.exportClip()).resolves.toEqual({ ok: true });
    expect(anchors).toHaveLength(1);
    const [anchor] = anchors;
    expect(anchor.href).toBe(urls.created[0].url);
    expect(anchor.download).toBe("test-recording-tr-web-1.webm");
    expect(anchor.rel).toBe("noopener");
    expect(anchor.click).toHaveBeenCalledTimes(1);
    expect(anchor.attached).toBe(false);
    expect(urls.created).toHaveLength(1);

    vi.stubGlobal("document", undefined);
    await expect(engine.exportClip()).resolves.toEqual({ ok: false, code: "export-failed" });
  });

  it("TR-WEB-17 holds no timers outside recording", async () => {
    const engine = makeEngine();
    expect(vi.getTimerCount()).toBe(0);
    engine.getState();
    expect(vi.getTimerCount()).toBe(0);
    await expect(engine.start(request(engine, { durationMs: 1 }))).resolves.toEqual({
      ok: false, code: "invalid-duration"
    });
    expect(vi.getTimerCount()).toBe(0);
    capture.openReturnsNull = true;
    await engine.start(request(engine));
    expect(vi.getTimerCount()).toBe(0);
  });

  it("TR-WEB-18 fails when the capture surface cannot open", async () => {
    capture.openReturnsNull = true;
    const engine = makeEngine();
    await expect(engine.start(request(engine))).resolves.toEqual({ ok: false, code: "capture-unavailable" });
    expect(engine.getState().status).toBe("error");
    expect(engine.getState().lastError).toBe("capture-unavailable");
    expect(FakeRecorder.instances).toHaveLength(0);
  });
});

interface FakeAnchor {
  href: string;
  download: string;
  rel: string;
  attached: boolean;
  click: ReturnType<typeof vi.fn>;
  remove(): void;
  setAttribute(name: "href" | "download" | "rel", value: string): void;
}

/** Stubs `document` and returns every anchor it creates. */
function installDocument(): FakeAnchor[] {
  const anchors: FakeAnchor[] = [];
  const attach = (node: FakeAnchor) => { node.attached = true; return node; };
  const detach = (node: FakeAnchor) => { node.attached = false; return node; };
  vi.stubGlobal("document", {
    createElement: (tag: string) => {
      expect(tag).toBe("a");
      const anchor: FakeAnchor = {
        href: "", download: "", rel: "", attached: false,
        click: vi.fn(),
        remove: () => { anchor.attached = false; },
        setAttribute: (name, value) => { anchor[name] = value; }
      };
      anchors.push(anchor);
      return anchor;
    },
    body: { appendChild: attach, append: attach, removeChild: detach }
  });
  return anchors;
}
