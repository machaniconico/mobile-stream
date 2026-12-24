// S7 independent acceptance tests (SPEC §3.4, §7.1 TR-CAP). Locked before implementation.
// Fixed here where SPEC is silent:
//   src/domain/programCaptureDrawList.ts exports createProgramCaptureDrawList and
//   isProgramCaptureDrawableUri.
//   src/app/programCaptureSurface.ts exports createProgramCaptureSurface({ getFrame, createCanvas?,
//   requestFrame?, cancelFrame? }) where
//     getFrame: () => { scene, runtime }
//     createCanvas: () => HTMLCanvasElement   (the surface assigns width/height itself)
//     requestFrame: (callback: (time: number) => void) => number
//     cancelFrame: (handle: number) => void
//   Images, if painted, are obtained through `new Image()` or `document.createElement("img")`.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createProgramCaptureDrawList, isProgramCaptureDrawableUri } from "../domain/programCaptureDrawList";
import {
  createDefaultScene,
  createSource,
  toRenderGraph,
  type RenderGraphRuntime,
  type SceneDocument,
  type SceneSource,
  type SourceKind,
  type Transform
} from "../domain/scene";
import { createProgramCaptureSurface } from "./programCaptureSurface";

type SurfaceOptions = Parameters<typeof createProgramCaptureSurface>[0];
type Spec = Parameters<ReturnType<typeof createProgramCaptureSurface>["open"]>[0];

const runtime: RenderGraphRuntime = { nowMs: 1000 };
const size = { width: 1280, height: 720 };
const spec: Spec = {
  width: 1280, height: 720, fps: 30, videoBitrateKbps: 4000, audioBitrateKbps: 160, maxBytes: 67_108_864
};

const source = (kind: SourceKind, id: string, extra: Record<string, unknown> = {}): SceneSource =>
  ({ ...createSource(kind), id, visible: true, ...extra }) as SceneSource;

const sceneOf = (sources: SceneSource[]): SceneDocument => ({ ...createDefaultScene(), sources });

class FakeTrack {
  stopCalls = 0;
  readonly kind = "video";
  stop(): void { this.stopCalls++; }
}

class FakeImage {
  static instances: FakeImage[] = [];
  complete = false;
  width = 16;
  height = 16;
  naturalWidth = 16;
  naturalHeight = 16;
  crossOrigin: string | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private value = "";
  private loadListeners: Array<() => void> = [];
  constructor() { FakeImage.instances.push(this); }
  get src(): string { return this.value; }
  set src(next: string) {
    this.value = next;
    this.complete = true;
    void Promise.resolve().then(() => {
      this.onload?.();
      this.loadListeners.forEach((listener) => listener());
    });
  }
  addEventListener(type: string, listener: () => void): void {
    if (type === "load") this.loadListeners.push(listener);
  }
  removeEventListener(): void {}
  decode(): Promise<void> { return Promise.resolve(); }
}

class FakeCanvas {
  width = 0;
  height = 0;
  readonly drawn: unknown[] = [];
  readonly calls: string[] = [];
  readonly tracks: FakeTrack[] = [];
  readonly captured: number[] = [];
  captureStream: ((fps: number) => unknown) | undefined = (fps: number) => {
    this.captured.push(fps);
    const track = new FakeTrack();
    this.tracks.push(track);
    return { getTracks: () => [track], getVideoTracks: () => [track], getAudioTracks: () => [] };
  };
  contextAvailable = true;
  private context: unknown = null;

  getContext(kind: string): unknown {
    if (kind !== "2d" || !this.contextAvailable) return null;
    this.context ??= new Proxy({ canvas: this } as Record<string | symbol, unknown>, {
      get: (target, key) => {
        if (key in target) return target[key];
        return (...args: unknown[]) => {
          this.calls.push(String(key));
          if (key === "drawImage") this.drawn.push(args[0]);
          if (key === "measureText") return { width: 0 };
          return { addColorStop: () => {} };
        };
      }
    });
    return this.context;
  }
}

const frames = () => {
  let next = 0;
  const pending = new Map<number, (time: number) => void>();
  const all: Array<(time: number) => void> = [];
  const requestFrame = vi.fn((callback: (time: number) => void) => {
    pending.set(++next, callback);
    all.push(callback);
    return next;
  });
  const cancelFrame = vi.fn((handle: number) => { pending.delete(handle); });
  const step = (time: number) => {
    const due = [...pending.values()];
    pending.clear();
    due.forEach((callback) => callback(time));
  };
  return { pending, all, requestFrame, cancelFrame, step };
};

const harness = (scene: SceneDocument = createDefaultScene()) => {
  const canvases: FakeCanvas[] = [];
  const clock = frames();
  const options: SurfaceOptions = {
    getFrame: () => ({ scene, runtime }),
    createCanvas: () => {
      const canvas = new FakeCanvas();
      canvases.push(canvas);
      return canvas as unknown as HTMLCanvasElement;
    },
    requestFrame: clock.requestFrame,
    cancelFrame: clock.cancelFrame
  };
  const opened = () => canvases.filter((canvas) => canvas.captured.length > 0);
  return { surface: createProgramCaptureSurface(options), canvases, opened, clock };
};

describe("program capture surface", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("TR-CAP-01 lists a black fill then renderable sources in scene order", () => {
    const scene = sceneOf([
      source("solid", "a"),
      source("solid", "hidden", { visible: false }),
      source("image", "b", { uri: "data:image/png;base64,AA" })
    ]);
    const list = createProgramCaptureDrawList({ scene, runtime }, size);
    expect(list[0]).toEqual({ op: "fill", color: "#000000" });
    const rendered = new Set(toRenderGraph(scene, runtime).map((node) => node.id));
    const expected = scene.sources.filter((item) => rendered.has(item.id));
    expect(expected.map((item) => item.id)).toEqual(["a", "b"]);
    expect(list.slice(1)).toMatchObject(
      expected.map((item) => ({ op: "source", sourceId: item.id, kind: item.kind }))
    );
    expect(list).toHaveLength(expected.length + 1);
  });

  it("TR-CAP-02 converts normalized transforms into pixels", () => {
    const transform: Transform = { x: 0.25, y: 0.5, width: 0.5, height: 0.25, opacity: 1.5, rotation: 90 };
    const scene = sceneOf([
      source("solid", "a", { transform }),
      source("solid", "b", { transform: { ...transform, opacity: -1 } })
    ]);
    const list = createProgramCaptureDrawList({ scene, runtime }, size);
    expect(list[1]).toEqual({
      op: "source", sourceId: "a", kind: "solid",
      rect: { x: 320, y: 360, width: 640, height: 180 }, opacity: 1, rotationDeg: 90
    });
    expect(list[2]).toMatchObject({ sourceId: "b", opacity: 0 });
  });

  it("TR-CAP-03 only allows data image and blob URIs", () => {
    for (const uri of ["data:image/png;base64,AA", "blob:http://x/1"]) {
      expect(isProgramCaptureDrawableUri(uri), uri).toBe(true);
    }
    for (const uri of [
      "https://x/a.png", "http://x", "file:///a.png", "content://a", "data:text/html,x", "", null, 42
    ]) {
      expect(isProgramCaptureDrawableUri(uri as string), String(uri)).toBe(false);
    }
  });

  it("TR-CAP-04 reports support from the canvas features", () => {
    const supportedWith = (mutate: (canvas: FakeCanvas) => void) =>
      createProgramCaptureSurface({
        getFrame: () => ({ scene: createDefaultScene(), runtime }),
        createCanvas: () => {
          const canvas = new FakeCanvas();
          mutate(canvas);
          return canvas as unknown as HTMLCanvasElement;
        }
      }).supported();
    expect(supportedWith(() => {})).toBe(true);
    expect(supportedWith((canvas) => { canvas.captureStream = undefined; })).toBe(false);
    expect(supportedWith((canvas) => { canvas.contextAvailable = false; })).toBe(false);

    vi.stubGlobal("document", undefined);
    const bare = createProgramCaptureSurface({ getFrame: () => ({ scene: createDefaultScene(), runtime }) });
    expect(bare.supported()).toBe(false);
  });

  it("TR-CAP-05 drives frames while open and releases on close", () => {
    const { surface, opened, clock } = harness();
    const first = surface.open(spec);
    expect(first).not.toBeNull();
    const [canvas] = opened();
    expect(canvas.width).toBe(1280);
    expect(canvas.height).toBe(720);
    expect(canvas.captured).toEqual([30]);
    expect(clock.requestFrame).toHaveBeenCalled();
    clock.step(33);

    first!.close();
    expect(clock.cancelFrame).toHaveBeenCalled();
    expect(clock.pending.size).toBe(0);
    expect(canvas.tracks[0].stopCalls).toBeGreaterThanOrEqual(1);
    const requests = clock.requestFrame.mock.calls.length;
    clock.all.forEach((callback) => callback(66));
    expect(clock.requestFrame).toHaveBeenCalledTimes(requests);

    surface.open(spec);
    const second = opened().at(-1)!;
    const track = second.tracks.at(-1)!;
    expect(track.stopCalls).toBe(0);
    surface.open(spec);
    expect(track.stopCalls).toBeGreaterThanOrEqual(1);
    expect(clock.pending.size).toBe(1);
  });

  it("TR-CAP-06 only hands drawable URIs to drawImage", async () => {
    FakeImage.instances = [];
    vi.stubGlobal("Image", FakeImage);
    vi.stubGlobal("document", {
      createElement: (tag: string) => (tag === "img" ? new FakeImage() : new FakeCanvas())
    });
    const scene = sceneOf([
      source("image", "data", { uri: "data:image/png;base64,AA" }),
      source("image", "blob", { uri: "blob:http://x/1" }),
      source("image", "https", { uri: "https://x/a.png" }),
      source("image", "file", { uri: "file:///a.png" }),
      source("image", "content", { uri: "content://a" }),
      source("pngtuber", "avatar", { imageUri: "https://x/avatar.png" })
    ]);
    const { surface, opened, clock } = harness(scene);
    const handle = surface.open(spec);
    for (let frame = 0; frame < 5; frame++) {
      for (let i = 0; i < 10; i++) await Promise.resolve();
      clock.step(frame * 33);
    }
    const [canvas] = opened();
    expect(canvas.calls.length).toBeGreaterThan(0);
    for (const image of canvas.drawn) {
      expect(isProgramCaptureDrawableUri((image as FakeImage).src)).toBe(true);
    }
    // Loading a remote or local URI at all would already break the zero-network rule (S-01).
    for (const image of FakeImage.instances) {
      if (image.src) expect(isProgramCaptureDrawableUri(image.src), image.src).toBe(true);
    }
    handle!.close();
  });
});
