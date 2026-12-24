/**
 * R3 S7 independent acceptance tests: Feature 2 Phase 2 JS bridge (SPEC 7.2, TR2-JS-01..12).
 *
 * Contract S8 must implement. Items the SPEC leaves open are fixed here.
 *
 * `src/mobile/NativeLocalTestRecordingEngine.ts`
 *
 *   export interface NativeTestRecordingContext {
 *     scene: SceneDocument; profile: StudioProfile; sceneRuntime?: RenderGraphRuntime;
 *   }
 *   export class NativeLocalTestRecordingEngine implements LocalTestRecordingEngine {
 *     constructor(options: {
 *       module: NativeLocalTestRecordingModule | undefined;
 *       platform: "android" | "ios";
 *       timeoutMs?: number;                                  // default 60000
 *       getContext?: () => NativeTestRecordingContext | null; // source of renderGraph / profile JSON
 *     });
 *   }
 *
 * - Commands sent: stop {schemaVersion, clipId, epoch, reason}; abort {schemaVersion, epoch, reason}
 *   where `epoch` is the NEW local epoch (after +1); discard {schemaVersion, clipId | null, epoch}.
 * - Native state JSON older than the local epoch is ignored.
 * - The first `subscribe` subscribes to `liveCasterTestRecordingState` and refreshes through
 *   `testRecordingGetState()`; the last unsubscribe removes the event subscription.
 * - `AndroidLiveCaster` / `IOSLiveCaster` expose the engine as `localTestRecorder` and their live
 *   `prepare()` calls `abort("stream-start")` before the native `prepare`.
 *
 * `src/mobile/NativeLocalTestRecordingPlayerView.tsx`
 *
 *   export function NativeLocalTestRecordingPlayerView(props: {
 *     clipId: string; style?: StyleProp<ViewStyle>;
 *   }): React element
 *   // requireNativeComponent("LiveCasterTestRecordingPlayerView"), forwards clipId and style only.
 */
import { existsSync, readFileSync } from "node:fs";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import {
  normalizeLocalTestRecordingState,
  resolveLocalTestRecordingSpec,
  type LocalTestRecordingState
} from "../domain/localTestRecording";
import { createDefaultStudioProfile, type StudioProfile } from "../domain/profiles";
import { createDefaultScene } from "../domain/scene";
import { initialStreamState } from "../domain/streamState";
import type { LiveCasterNative } from "../native/LiveCasterNative";
import type {
  LocalTestRecordingEngine,
  LocalTestRecordingStartRequest
} from "../native/LocalTestRecordingEngine";
import { NativeLocalTestRecordingEngine } from "./NativeLocalTestRecordingEngine";

type Listener = (payload: string) => void;

const bridge = vi.hoisted(() => ({
  os: "android" as "android" | "ios",
  module: undefined as Record<string, unknown> | undefined,
  listeners: new Map<string, Set<(payload: string) => void>>(),
  nativeViewNames: [] as string[],
  nativeViewProps: [] as Record<string, unknown>[]
}));

vi.mock("react-native", () => ({
  get NativeModules() {
    return { LiveCasterNative: bridge.module };
  },
  get Platform() {
    return { OS: bridge.os };
  },
  NativeEventEmitter: class {
    addListener(name: string, listener: (payload: string) => void) {
      const set = bridge.listeners.get(name) ?? new Set<(payload: string) => void>();
      bridge.listeners.set(name, set);
      set.add(listener);
      return {
        remove() {
          set.delete(listener);
        }
      };
    }
  },
  requireNativeComponent: (name: string) => {
    bridge.nativeViewNames.push(name);
    return (props: Record<string, unknown>) => {
      bridge.nativeViewProps.push(props);
      return null;
    };
  },
  StyleSheet: { create: <T,>(styles: T): T => styles },
  View: () => null
}));

const EVENT = "liveCasterTestRecordingState";
const CLIP_ID = "tr-abc-1";

const listenerCount = (): number => bridge.listeners.get(EVENT)?.size ?? 0;
const emit = (payload: string): void => {
  bridge.listeners.get(EVENT)?.forEach((listener: Listener) => listener(payload));
};

const backendFor = (os: "android" | "ios"): "android-mediamuxer" | "ios-assetwriter" =>
  os === "android" ? "android-mediamuxer" : "ios-assetwriter";

const clipFixture = (patch: Record<string, unknown> = {}): Record<string, unknown> => ({
  clipId: CLIP_ID,
  durationMs: 5000,
  width: 1280,
  height: 720,
  fps: 30,
  videoBitrateKbps: 3500,
  audioBitrateKbps: 128,
  mimeType: "video/mp4",
  audioIncluded: true,
  byteLength: 1024,
  createdAt: 1000,
  ...patch
});

const stateJson = (patch: Record<string, unknown> = {}): string =>
  JSON.stringify({
    schemaVersion: 1,
    backend: backendFor(bridge.os),
    capability: { supported: true, reason: null, audio: "broadcast-mix", playback: "native-player", export: false },
    status: "idle",
    requestedDurationMs: 15000,
    elapsedMs: 0,
    recordedBytes: 0,
    maxBytes: 209715200,
    clip: null,
    stopReason: null,
    lastAbortReason: null,
    audioNotice: null,
    lastError: null,
    epoch: 0,
    ...patch
  });

interface Command {
  epoch: number;
  reason?: string;
  clipId?: string | null;
}

interface ModuleMock {
  testRecordingEnabled?: boolean;
  testRecordingStart: Mock<(request: string, graph: string, profile: string) => Promise<string>>;
  testRecordingStop: Mock<(command: string) => Promise<string>>;
  testRecordingAbort: Mock<(command: string) => Promise<string>>;
  testRecordingDiscard: Mock<(command: string) => Promise<string>>;
  testRecordingGetState: Mock<() => Promise<string>>;
  getSnapshot: Mock<() => Promise<unknown>>;
  prepare: Mock<(graph: string, profile: string, id: string) => Promise<unknown>>;
  start: Mock<() => Promise<unknown>>;
  addListener: Mock<() => void>;
  removeListeners: Mock<() => void>;
}

function createModule(): ModuleMock {
  let nativeEpoch = 0;
  const snapshot = (sequence: number) => ({
    snapshotSequence: sequence,
    platform: bridge.os,
    state: initialStreamState,
    health: initialStreamState.health,
    nativeRuntime: null
  });
  const epochOf = (json: string): number => (JSON.parse(json) as Command).epoch;
  return {
    testRecordingEnabled: true,
    testRecordingStart: vi.fn(async (request: string, _graph: string, _profile: string) => {
      nativeEpoch = epochOf(request);
      return stateJson({ status: "recording", epoch: nativeEpoch });
    }),
    testRecordingStop: vi.fn(async (command: string) =>
      stateJson({ status: "ready", stopReason: "user", clip: clipFixture(), epoch: epochOf(command) })
    ),
    testRecordingAbort: vi.fn(async (command: string) => {
      nativeEpoch = epochOf(command);
      return stateJson({ epoch: nativeEpoch });
    }),
    testRecordingDiscard: vi.fn(async (command: string) => stateJson({ epoch: epochOf(command) })),
    testRecordingGetState: vi.fn(async () => stateJson({ epoch: nativeEpoch })),
    getSnapshot: vi.fn(async () => snapshot(1)),
    prepare: vi.fn(async (_graph: string, _profile: string, _id: string) => snapshot(2)),
    start: vi.fn(async () => snapshot(3)),
    addListener: vi.fn(),
    removeListeners: vi.fn()
  };
}

const nativeCallCount = (module: ModuleMock): number =>
  [
    module.testRecordingStart,
    module.testRecordingStop,
    module.testRecordingAbort,
    module.testRecordingDiscard,
    module.testRecordingGetState
  ].reduce((total: number, fn) => total + fn.mock.calls.length, 0);

const secretProfile = (): StudioProfile => {
  const profile: StudioProfile = createDefaultStudioProfile();
  return {
    ...profile,
    destination: { ...profile.destination, streamKey: "SECRET-KEY-123", serverUrl: "rtmps://secret.example/app" }
  };
};

function engineFor(
  module: ModuleMock | undefined,
  options: { platform?: "android" | "ios"; timeoutMs?: number } = {}
): LocalTestRecordingEngine {
  return new NativeLocalTestRecordingEngine({
    module,
    platform: options.platform ?? "android",
    timeoutMs: options.timeoutMs,
    getContext: () => ({ scene: createDefaultScene(), profile: secretProfile() })
  });
}

const requestFor = (
  engine: LocalTestRecordingEngine,
  clipId: string = CLIP_ID
): LocalTestRecordingStartRequest => ({
  schemaVersion: 1,
  clipId,
  durationMs: 15000,
  epoch: engine.getState().epoch,
  spec: resolveLocalTestRecordingSpec(createDefaultStudioProfile().quality, backendFor(bridge.os)),
  includeMic: false
});

async function toReady(engine: LocalTestRecordingEngine): Promise<void> {
  await expect(engine.start(requestFor(engine))).resolves.toEqual({ ok: true });
  await expect(engine.stop("user")).resolves.toEqual({ ok: true });
  expect(engine.getState().status).toBe("ready");
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

async function loadCaster(os: "android" | "ios", module: ModuleMock): Promise<LiveCasterNative> {
  bridge.os = os;
  bridge.module = module as unknown as Record<string, unknown>;
  vi.resetModules();
  if (os === "android") {
    const { AndroidLiveCaster } = await import("./AndroidLiveCaster");
    return new AndroidLiveCaster();
  }
  const { IOSLiveCaster } = await import("./IOSLiveCaster");
  return new IOSLiveCaster();
}

const recorderOf = (caster: LiveCasterNative): LocalTestRecordingEngine => {
  expect(caster.localTestRecorder).toBeDefined();
  return caster.localTestRecorder as LocalTestRecordingEngine;
};

const readSource = (relative: string): string => readFileSync(new URL(relative, import.meta.url), "utf8");

beforeEach(() => {
  bridge.os = "android";
  bridge.module = undefined;
  bridge.listeners.clear();
  bridge.nativeViewProps.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Phase 2 JS test recording bridge", () => {
  it("TR2-JS-01 reports unavailable and never calls native without the flag", async () => {
    const absent = createModule();
    delete absent.testRecordingEnabled;
    const disabled = createModule();
    disabled.testRecordingEnabled = false;

    for (const module of [undefined, absent, disabled]) {
      const engine = engineFor(module);
      const state: LocalTestRecordingState = engine.getState();
      expect(state.backend).toBe("unavailable");
      expect(state.capability.supported).toBe(false);
      expect(state.capability.reason).toBe("native-not-linked");

      const notSupported = { ok: false, code: "not-supported" };
      await expect(engine.start(requestFor(engine))).resolves.toEqual(notSupported);
      await expect(engine.stop("user")).resolves.toEqual(notSupported);
      await expect(engine.abort("privacy-shield")).resolves.toEqual(notSupported);
      await expect(engine.discard()).resolves.toEqual(notSupported);
      const unsubscribe = engine.subscribe(() => {});
      await flush();
      unsubscribe();
      if (module) expect(nativeCallCount(module)).toBe(0);
    }
  });

  it("TR2-JS-02 sends the frozen start payload without destination secrets", async () => {
    for (const os of ["android", "ios"] as const) {
      bridge.os = os;
      const module = createModule();
      const engine = engineFor(module, { platform: os });
      const request = requestFor(engine);
      await expect(engine.start(request)).resolves.toEqual({ ok: true });

      expect(module.testRecordingStart).toHaveBeenCalledTimes(1);
      const [requestJson, graphJson, profileJson] = module.testRecordingStart.mock.calls[0];
      const sent = JSON.parse(requestJson) as Record<string, unknown>;
      expect(Object.keys(sent).sort()).toEqual(
        ["clipId", "durationMs", "epoch", "includeMic", "schemaVersion", "spec"]
      );
      expect(Object.keys(sent.spec as Record<string, unknown>).sort()).toEqual(
        ["audioBitrateKbps", "fps", "height", "maxBytes", "videoBitrateKbps", "width"]
      );
      expect(sent).toEqual(request);
      expect(typeof JSON.parse(graphJson)).toBe("object");
      expect(Object.keys(JSON.parse(profileJson) as Record<string, unknown>).sort()).toEqual(
        ["androidPublisherMode", "avatar", "broadcastMixer", "faceTracking", "micEffects", "quality", "soundboard"]
      );
      for (const payload of [requestJson, graphJson, profileJson]) {
        expect(payload).not.toContain("SECRET-KEY-123");
        expect(payload).not.toContain("secret.example");
      }
      expect(module.prepare).not.toHaveBeenCalled();
      expect(module.start).not.toHaveBeenCalled();
    }
  });

  it("TR2-JS-03 sends stop, abort and discard commands in the frozen shape", async () => {
    const module = createModule();
    const engine = engineFor(module);
    await toReady(engine);
    expect(JSON.parse(module.testRecordingStop.mock.calls[0][0])).toEqual({
      schemaVersion: 1,
      clipId: CLIP_ID,
      epoch: 0,
      reason: "user"
    });

    await expect(engine.discard()).resolves.toEqual({ ok: true });
    expect(JSON.parse(module.testRecordingDiscard.mock.calls[0][0])).toEqual({
      schemaVersion: 1,
      clipId: CLIP_ID,
      epoch: 0
    });

    await expect(engine.abort("privacy-shield")).resolves.toEqual({ ok: true });
    expect(JSON.parse(module.testRecordingAbort.mock.calls[0][0])).toEqual({
      schemaVersion: 1,
      epoch: 1,
      reason: "privacy-shield"
    });

    // A failed recording has no clip, so discard carries a null id.
    module.testRecordingStart.mockImplementationOnce(async () =>
      stateJson({ status: "error", lastError: "muxer-failed", epoch: 1 })
    );
    await engine.start(requestFor(engine));
    expect(engine.getState().status).toBe("error");
    module.testRecordingDiscard.mockClear();
    await expect(engine.discard()).resolves.toEqual({ ok: true });
    expect(JSON.parse(module.testRecordingDiscard.mock.calls[0][0])).toEqual({
      schemaVersion: 1,
      clipId: null,
      epoch: 1
    });
  });

  it("TR2-JS-04 normalizes hostile native state JSON", async () => {
    const hostile: string[] = [
      "not json {",
      "null",
      "[]",
      stateJson({
        status: "ready",
        clip: clipFixture({ path: "file:///x", uri: "content://media/1", label: "/data/user/0/x" }),
        debugPath: "/var/mobile/x.mp4",
        elapsedMs: 1e308,
        recordedBytes: 1e308,
        maxBytes: 1e308
      }),
      stateJson({ status: "ready", clip: clipFixture({ clipId: "content://x" }) }),
      stateJson({ status: "error", lastError: "/data/user/0/x.mp4", capability: "file:///x" })
    ];

    for (const payload of hostile) {
      const module = createModule();
      module.testRecordingStart.mockImplementation(async () => payload);
      const engine = engineFor(module);
      const published: string[] = [];
      engine.subscribe((state) => published.push(JSON.stringify(state)));
      await flush();

      const result = await engine.start(requestFor(engine));
      emit(payload);
      const state = engine.getState();
      expect(state).toEqual(normalizeLocalTestRecordingState(state));
      const everything = [JSON.stringify(result), JSON.stringify(state), ...published].join("");
      for (const secret of ["file:", "content:", "/data", "/var"]) expect(everything).not.toContain(secret);
      engine.dispose();
      bridge.listeners.clear();
    }
  });

  it("TR2-JS-05 maps native rejections to fixed codes", async () => {
    const cases: { rejection: unknown; code: string }[] = [
      { rejection: new Error("/private/var/x.mp4"), code: "engine-failed" },
      { rejection: { code: "storage-full" }, code: "storage-full" },
      { rejection: { code: "E_NATIVE_/private/var" }, code: "unknown" }
    ];
    for (const { rejection, code } of cases) {
      const module = createModule();
      module.testRecordingStart.mockImplementation(async () => {
        throw rejection;
      });
      const engine = engineFor(module);
      const result = await engine.start(requestFor(engine));
      expect(result).toEqual({ ok: false, code });
      expect(engine.getState().status).toBe("error");
      expect(engine.getState().lastError).toBe(code);
      expect(JSON.stringify([result, engine.getState()])).not.toContain("/private");
    }
  });

  it("TR2-JS-06 times out a stuck start and then aborts natively", async () => {
    vi.useFakeTimers();
    for (const [timeoutMs, deadline] of [[undefined, 60000], [25, 25]] as const) {
      const module = createModule();
      module.testRecordingStart.mockImplementation(() => new Promise<string>(() => {}));
      const engine = engineFor(module, { timeoutMs });
      let settled: unknown;
      void engine.start(requestFor(engine)).then((result) => {
        settled = result;
      });

      await vi.advanceTimersByTimeAsync(deadline - 1);
      expect(settled).toBeUndefined();
      expect(module.testRecordingAbort).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toEqual({ ok: false, code: "timeout" });
      expect(module.testRecordingAbort).toHaveBeenCalledTimes(1);
      expect((JSON.parse(module.testRecordingAbort.mock.calls[0][0]) as Command).reason).toBe("timeout");
      expect(engine.getState().status).toBe("idle");
      expect(engine.getState().clip).toBeNull();
    }
  });

  it("TR2-JS-07 commits abort synchronously and latches until native confirms", async () => {
    const failures: (() => Promise<string>)[] = [
      async () => {
        throw new Error("native abort failed");
      },
      () => new Promise<string>(() => {})
    ];
    for (const failure of failures) {
      for (const release of ["abort", "discard", "getState"] as const) {
        const module = createModule();
        const engine = engineFor(module, { timeoutMs: 25 });
        await toReady(engine);
        module.testRecordingAbort.mockImplementationOnce(failure);

        const pending = engine.abort("privacy-shield");
        expect(engine.getState().status).toBe("idle");
        expect(engine.getState().clip).toBeNull();
        expect(engine.getState().epoch).toBe(1);
        await pending;
        expect(engine.getState().status).toBe("idle");

        const startsBefore = module.testRecordingStart.mock.calls.length;
        await expect(engine.start(requestFor(engine, "tr-abc-2"))).resolves.toEqual({
          ok: false,
          code: "engine-failed"
        });
        expect(module.testRecordingStart.mock.calls.length).toBe(startsBefore);

        let unsubscribe: () => void = () => {};
        if (release === "abort") await engine.abort("user");
        if (release === "discard") await engine.discard();
        if (release === "getState") {
          module.testRecordingGetState.mockImplementation(async () => stateJson({ epoch: 1 }));
          unsubscribe = engine.subscribe(() => {});
          await flush();
          expect(module.testRecordingGetState).toHaveBeenCalled();
        }
        await expect(engine.start(requestFor(engine, "tr-abc-3"))).resolves.toEqual({ ok: true });
        unsubscribe();
      }
    }
  });

  it("TR2-JS-08 gates support on the Android publisher mode", async () => {
    const prepareWith = async (androidPublisherMode: StudioProfile["androidPublisherMode"]) => {
      const module = createModule();
      const caster = await loadCaster("android", module);
      await caster.prepare(
        createDefaultScene(),
        { ...createDefaultStudioProfile(), androidPublisherMode },
        `preparation-${androidPublisherMode}`
      );
      await flush();
      return { module, engine: recorderOf(caster) };
    };

    const compatibility = await prepareWith("rootencoder");
    expect(compatibility.engine.getState().capability.supported).toBe(false);
    expect(compatibility.engine.getState().capability.reason).toBe("backend-unsupported");
    for (const fn of Object.values(compatibility.module)) if (typeof fn === "function") (fn as Mock).mockClear();
    const notSupported = { ok: false, code: "not-supported" };
    await expect(compatibility.engine.start(requestFor(compatibility.engine))).resolves.toEqual(notSupported);
    await expect(compatibility.engine.stop("user")).resolves.toEqual(notSupported);
    await expect(compatibility.engine.abort("user")).resolves.toEqual(notSupported);
    await expect(compatibility.engine.discard()).resolves.toEqual(notSupported);
    expect(nativeCallCount(compatibility.module)).toBe(0);

    const direct = await prepareWith("mediacodec");
    const state = direct.engine.getState();
    expect(state.backend).toBe("android-mediamuxer");
    expect(state.capability).toEqual({
      supported: true,
      reason: null,
      audio: "broadcast-mix",
      playback: "native-player",
      export: false
    });
  });

  it("TR2-JS-09 exposes the recorder and aborts it before live prepare", async () => {
    for (const os of ["android", "ios"] as const) {
      const module = createModule();
      const caster = await loadCaster(os, module);
      recorderOf(caster);

      let releaseAbort: () => void = () => {};
      module.testRecordingAbort.mockImplementationOnce(
        (command: string) =>
          new Promise<string>((resolve) => {
            releaseAbort = () => resolve(stateJson({ epoch: (JSON.parse(command) as Command).epoch }));
          })
      );
      const preparing = caster.prepare(createDefaultScene(), createDefaultStudioProfile(), "preparation-1");
      await flush();
      expect(module.testRecordingAbort).toHaveBeenCalledTimes(1);
      expect((JSON.parse(module.testRecordingAbort.mock.calls[0][0]) as Command).reason).toBe("stream-start");
      // iOS must finish the extension abort before the live pipeline is prepared (TR2-IOS-09).
      if (os === "ios") expect(module.prepare).not.toHaveBeenCalled();
      releaseAbort();
      await preparing;
      expect(module.prepare).toHaveBeenCalledTimes(1);
      expect(module.testRecordingAbort.mock.invocationCallOrder[0]).toBeLessThan(
        module.prepare.mock.invocationCallOrder[0]
      );

      const unlinked = createModule();
      delete unlinked.testRecordingEnabled;
      const legacy = await loadCaster(os, unlinked);
      await legacy.prepare(createDefaultScene(), createDefaultStudioProfile(), "preparation-2");
      expect(unlinked.prepare).toHaveBeenCalledTimes(1);
      expect(nativeCallCount(unlinked)).toBe(0);
    }
  });

  it("TR2-JS-10 manages the state event subscription and drops stale epochs", async () => {
    const module = createModule();
    const engine = engineFor(module);
    expect(listenerCount()).toBe(0);
    const first: LocalTestRecordingState[] = [];
    const unsubscribeFirst = engine.subscribe((state) => first.push(state));
    expect(listenerCount()).toBe(1);
    const unsubscribeSecond = engine.subscribe(() => {});
    expect(listenerCount()).toBe(1);
    await flush();

    await engine.abort("user");
    await expect(engine.start(requestFor(engine))).resolves.toEqual({ ok: true });
    expect(engine.getState().epoch).toBe(1);

    emit(stateJson({ status: "idle", epoch: 0 }));
    expect(engine.getState().status).toBe("recording");
    emit(stateJson({ status: "ready", clip: clipFixture(), stopReason: "max-duration", epoch: 1 }));
    expect(engine.getState().status).toBe("ready");
    expect(engine.getState().stopReason).toBe("max-duration");
    expect(first[first.length - 1]?.status).toBe("ready");

    unsubscribeFirst();
    expect(listenerCount()).toBe(1);
    unsubscribeSecond();
    expect(listenerCount()).toBe(0);
  });

  it("TR2-JS-11 passes only the clip id to the native player", async () => {
    const engine = engineFor(createModule());
    expect(engine.getPlaybackSource?.() ?? null).toBeNull();
    await toReady(engine);
    expect(engine.getPlaybackSource?.()).toEqual({ kind: "native-player", clipId: CLIP_ID });

    vi.resetModules();
    const specifier: string = "./NativeLocalTestRecordingPlayerView";
    const wrapper = (await import(/* @vite-ignore */ specifier)) as {
      NativeLocalTestRecordingPlayerView: ComponentType<Record<string, unknown>>;
    };
    const style = { height: 200 };
    renderToStaticMarkup(
      createElement(wrapper.NativeLocalTestRecordingPlayerView, {
        clipId: CLIP_ID,
        style,
        uri: "file:///x.mp4",
        source: { uri: "file:///x.mp4" },
        path: "/data/x.mp4"
      })
    );
    expect(bridge.nativeViewNames).toContain("LiveCasterTestRecordingPlayerView");
    expect(bridge.nativeViewProps).toHaveLength(1);
    expect(bridge.nativeViewProps[0]).toEqual({ clipId: CLIP_ID, style });

    const panel = readSource("./MobileLocalTestRecordingPanel.tsx");
    expect(panel).toContain("<NativeLocalTestRecordingPlayerView");
    expect(panel).toContain("native-player");
  });

  it("TR2-JS-12 keeps the MobileApp Shield contract and Phase 1 tests", () => {
    const source = readSource("./MobileApp.tsx");
    const start = source.indexOf("const activatePrivacyShield = useCallback(async () => {");
    expect(start).toBeGreaterThanOrEqual(0);
    const shield = source.slice(start, source.indexOf("const updatePlatformChatSettings =", start));
    expect(shield).toMatch(
      /useCallback\(async \(\) => \{\s*clearChatReadout\(\);\s*if \(privacyShieldInFlight\.current\) \{\s*return;/
    );
    expect(shield.match(/clearChatReadout\(\)/g)).toHaveLength(1);
    expect(shield).toMatch(
      /const pendingStart = activeStreamStartAbortController\.current;\s*pendingStart\?\.abort\(\)/
    );
    const panic = shield.indexOf('panicStop("privacy-shield")');
    const abort = shield.indexOf('localTestRecording.abort("privacy-shield")');
    expect(panic).toBeGreaterThanOrEqual(0);
    expect(abort).toBeGreaterThan(panic);
    expect(abort).toBeLessThan(shield.indexOf("const pendingStart"));
    const firstAwait = shield.indexOf("await ");
    if (firstAwait >= 0) expect(abort).toBeLessThan(firstAwait);

    const startFrom = source.indexOf("const startStream =");
    const ends = ["const stopStream =", "const runStreamOperation ="]
      .map((marker) => source.indexOf(marker, startFrom + 1))
      .filter((index) => index > startFrom);
    const startStream = source.slice(startFrom, Math.min(...ends));
    const recordingAbort = startStream.indexOf('localTestRecording.abort("stream-start")');
    expect(recordingAbort).toBeGreaterThanOrEqual(0);
    expect(recordingAbort).toBeLessThan(startStream.indexOf("engine.prepare("));

    // The Phase 1 suites are run unedited by `npm test`; here they must still exist and stay enabled.
    for (const path of [
      "../domain/localTestRecording.test.ts",
      "../domain/localTestRecordingView.test.ts",
      "../domain/localTestRecordingBackwardCompat.test.ts",
      "../native/localTestRecordingEngine.test.ts",
      "../native/localTestRecordingController.test.ts",
      "../app/webLocalTestRecordingEngine.test.ts",
      "../app/programCaptureSurface.test.ts",
      "../screens/localTestRecordingUi.test.ts"
    ]) {
      expect(existsSync(new URL(path, import.meta.url)), path).toBe(true);
      expect(readSource(path)).not.toMatch(/\b(?:test|it|describe)\.(?:skip|only)\b/);
    }
  });
});
