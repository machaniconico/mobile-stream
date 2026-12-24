/**
 * R3 S7 independent acceptance tests: Phase 2 JS bridge (SPEC 7.2, SB2-JS-01..09).
 *
 * Contract expected from `src/mobile/NativeSoundboardEngine.ts`:
 *
 *   export interface NativeSoundboardModule {
 *     soundboardEnabled?: boolean;
 *     soundboardConfigure(configJson: string): Promise<string>;            // runtime state JSON
 *     soundboardCommand(commandJson: string): Promise<string>;             // runtime state JSON
 *     soundboardStageClipBegin(clipId: string, metaJson: string): Promise<unknown>; // meta: sampleRate, channels
 *     soundboardStageClipAppend(clipId: string, base64: string): Promise<unknown>;
 *     soundboardStageClipCommit(clipId: string, byteLength: number, checksum: string): Promise<unknown>;
 *     soundboardImportClip(kind: string, clipId: string): Promise<string>;
 *     soundboardDeleteClip(clipId: string): Promise<unknown>;
 *     soundboardListClips(): Promise<string>;   // JSON: [{ clipId, byteLength, checksum }]
 *   }
 *   export class NativeSoundboardEngine implements SoundboardEngine {
 *     constructor(options: {
 *       module: NativeSoundboardModule | undefined;
 *       platform: "android" | "ios";
 *       timeoutMs?: number;
 *     });
 *   }
 *
 * Built-in clips are staged under the native id `sb-builtin-<presetId>`.
 * `AndroidLiveCaster` and `IOSLiveCaster` expose the engine as `soundboard`.
 */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultStudioProfile, type StudioProfile } from "../domain/profiles";
import { createDefaultScene } from "../domain/scene";
import { synthesizeSoundboardClip } from "../domain/soundboardSynth";
import { soundboardChecksum } from "../domain/soundboardWav";
import { initialStreamState } from "../domain/streamState";
import type { LiveCasterNative } from "../native/LiveCasterNative";
import {
  createSoundboardEngineConfig,
  normalizeSoundboardRuntimeState,
  type SoundboardEngine
} from "../native/SoundboardEngine";
import { createSoundboardController } from "../native/soundboardController";
import { NativeSoundboardEngine } from "./NativeSoundboardEngine";

const bridge = vi.hoisted(() => ({
  os: "android" as "android" | "ios",
  module: undefined as Record<string, unknown> | undefined
}));

vi.mock("react-native", () => ({
  get NativeModules() {
    return { LiveCasterNative: bridge.module };
  },
  get Platform() {
    return { OS: bridge.os };
  },
  NativeEventEmitter: class {
    addListener() {
      return { remove() {} };
    }
  }
}));

const stateJson = (patch: Record<string, unknown> = {}): string =>
  JSON.stringify({
    backend: "android-direct-mediacodec",
    capability: {
      supported: true,
      reason: null,
      auditionWhenIdle: false,
      userImport: true,
      sidechain: "native-sidechain"
    },
    bgm: { transport: "stopped", trackId: null, positionMs: 0, durationMs: 0, lastStopReason: null },
    se: { activeVoices: 0, activePadIds: [], stolenVoices: 0 },
    ducking: { enabled: false, duckBgm: true, active: false, currentGain: 1, sidechainStatus: "ok" },
    clips: {},
    panicEpoch: 0,
    lastError: null,
    ...patch
  });

const nativeSnapshot = (nativeRuntime: unknown = null, sequence = 1) => ({
  snapshotSequence: sequence,
  platform: bridge.os,
  state: initialStreamState,
  health: initialStreamState.health,
  nativeRuntime
});

function createModule(overrides: Record<string, unknown> = {}) {
  return {
    soundboardEnabled: true as boolean | undefined,
    soundboardConfigure: vi.fn(async (_json: string) => stateJson()),
    soundboardCommand: vi.fn(async (_json: string) => stateJson()),
    soundboardStageClipBegin: vi.fn(async (_id: string, _meta: string) => undefined),
    soundboardStageClipAppend: vi.fn(async (_id: string, _base64: string) => undefined),
    soundboardStageClipCommit: vi.fn(async (_id: string, _length: number, _checksum: string) => undefined),
    soundboardImportClip: vi.fn(async (_kind: string, _id: string) => "{}"),
    soundboardDeleteClip: vi.fn(async (_id: string) => undefined),
    soundboardListClips: vi.fn(async () => "[]"),
    getSnapshot: vi.fn(async () => nativeSnapshot()),
    prepare: vi.fn(async (_graph: string, _profile: string, _id: string) => nativeSnapshot(null, 2)),
    addListener: vi.fn(),
    removeListeners: vi.fn(),
    ...overrides
  };
}

async function loadCaster(os: "android" | "ios", module: ReturnType<typeof createModule>): Promise<LiveCasterNative> {
  bridge.os = os;
  bridge.module = module;
  vi.resetModules();
  if (os === "android") {
    const { AndroidLiveCaster } = await import("./AndroidLiveCaster");
    return new AndroidLiveCaster();
  }
  const { IOSLiveCaster } = await import("./IOSLiveCaster");
  return new IOSLiveCaster();
}

function soundboardOf(caster: LiveCasterNative): SoundboardEngine {
  expect(caster.soundboard).toBeDefined();
  return caster.soundboard as SoundboardEngine;
}

const engineFor = (module: ReturnType<typeof createModule> | undefined, timeoutMs?: number): SoundboardEngine =>
  new NativeSoundboardEngine({ module, platform: "android", timeoutMs });

const sentCommands = (module: ReturnType<typeof createModule>): unknown[] =>
  module.soundboardCommand.mock.calls.map(([json]) => JSON.parse(json) as unknown);

beforeEach(() => {
  bridge.os = "android";
  bridge.module = undefined;
});

describe("Phase 2 JS soundboard bridge", () => {
  it("SB2-JS-01 reports unavailable when the native flag is absent", async () => {
    const absent = createModule();
    delete absent.soundboardEnabled;
    const disabled = createModule({ soundboardEnabled: false });

    for (const module of [undefined, absent, disabled]) {
      const engine = engineFor(module);
      const state = engine.getState();
      expect(state.backend).toBe("unavailable");
      expect(state.capability.supported).toBe(false);
      expect(state.capability.reason).toBe("native-not-linked");
      await expect(engine.playBgm("bgm-lofi-drift")).resolves.toEqual({ ok: false, code: "not-supported" });
      await expect(engine.triggerPad("pad-se-chime")).resolves.toEqual({ ok: false, code: "not-supported" });
      await expect(engine.panicStop("user")).resolves.toEqual({ ok: false, code: "not-supported" });
      if (module) {
        expect(module.soundboardCommand).not.toHaveBeenCalled();
        expect(module.soundboardConfigure).not.toHaveBeenCalled();
      }
    }
  });

  it("SB2-JS-02 sends configure and command payloads in the frozen schema", async () => {
    const module = createModule();
    const engine = engineFor(module);
    expect(engine.getState().capability.supported).toBe(true);
    expect(engine.getState().backend).toBe("android-direct-mediacodec");
    expect(engine.getState().capability.auditionWhenIdle).toBe(false);

    const config = createSoundboardEngineConfig(createDefaultStudioProfile(), 1, 0);
    await expect(engine.configure(config)).resolves.toEqual({ ok: true });
    const sent = JSON.parse(module.soundboardConfigure.mock.calls[0][0]) as Record<string, unknown>;
    expect(sent).toEqual(config);
    expect(sent.schemaVersion).toBe(1);

    await engine.playBgm("bgm-lofi-drift");
    await engine.pauseBgm();
    await engine.resumeBgm();
    await engine.stopBgm();
    await engine.triggerPad("pad-se-chime");
    await engine.stopAllSe();
    await engine.panicStop("privacy-shield");

    expect(sentCommands(module)).toMatchObject([
      { type: "play-bgm", trackId: "bgm-lofi-drift" },
      { type: "pause-bgm" },
      { type: "resume-bgm" },
      { type: "stop-bgm" },
      { type: "trigger-pad", padId: "pad-se-chime" },
      { type: "stop-all-se" },
      { type: "panic-stop", reason: "privacy-shield" }
    ]);
  });

  it(
    "SB2-JS-03 stages built-in clips in bounded chunks",
    async () => {
      const module = createModule();
      const engine = engineFor(module);
      // The longest built-in BGM: 32 s of 48 kHz mono PCM16.
      await expect(engine.prepareClip({ clipId: "bgm-ambient-calm", kind: "builtin" })).resolves.toEqual({ ok: true });

      expect(module.soundboardStageClipBegin).toHaveBeenCalledTimes(1);
      const [clipId, metaJson] = module.soundboardStageClipBegin.mock.calls[0];
      expect(clipId).toBe("sb-builtin-bgm-ambient-calm");
      expect(JSON.parse(metaJson)).toMatchObject({ sampleRate: 48000, channels: 1 });

      const chunks = module.soundboardStageClipAppend.mock.calls.map(([id, base64]) => {
        expect(id).toBe(clipId);
        return Buffer.from(base64, "base64");
      });
      expect(chunks.length).toBeGreaterThanOrEqual(12);
      for (const chunk of chunks) {
        expect(chunk.byteLength).toBeGreaterThan(0);
        expect(chunk.byteLength).toBeLessThanOrEqual(256 * 1024);
      }

      const expected = synthesizeSoundboardClip("bgm-ambient-calm");
      const joined = Buffer.concat(chunks);
      expect(joined.byteLength).toBe(3_072_000);
      expect(joined.equals(Buffer.from(expected.buffer, expected.byteOffset, expected.byteLength))).toBe(true);
      expect(module.soundboardStageClipCommit).toHaveBeenCalledTimes(1);
      expect(module.soundboardStageClipCommit).toHaveBeenCalledWith(clipId, 3_072_000, soundboardChecksum(expected));

      const appendOrder = module.soundboardStageClipAppend.mock.invocationCallOrder;
      expect(module.soundboardStageClipBegin.mock.invocationCallOrder[0]).toBeLessThan(Math.min(...appendOrder));
      expect(module.soundboardStageClipCommit.mock.invocationCallOrder[0]).toBeGreaterThan(Math.max(...appendOrder));
      expect(engine.getState().clips["bgm-ambient-calm"]).toBe("ready");
    },
    30_000
  );

  it("SB2-JS-04 skips staging when the clip is already present", async () => {
    const pcm = synthesizeSoundboardClip("se-chime");
    const module = createModule({
      soundboardListClips: vi.fn(async () =>
        JSON.stringify([
          { clipId: "sb-builtin-se-chime", byteLength: pcm.byteLength, checksum: soundboardChecksum(pcm) }
        ])
      )
    });
    const engine = engineFor(module);

    await expect(engine.prepareClip({ clipId: "se-chime", kind: "builtin" })).resolves.toEqual({ ok: true });
    expect(module.soundboardStageClipBegin).not.toHaveBeenCalled();
    expect(module.soundboardStageClipAppend).not.toHaveBeenCalled();
    expect(module.soundboardStageClipCommit).not.toHaveBeenCalled();
    expect(engine.getState().clips["se-chime"]).toBe("ready");
  });

  it("SB2-JS-05 maps native rejections to fixed codes", async () => {
    const secret = "/data/user/0/com.mobilelivecaster/files/soundboard/secret-name.pcm";
    const rejecting = () =>
      vi.fn(async () => {
        throw new Error(`ENOENT ${secret}`);
      });
    const module = createModule({ soundboardCommand: rejecting(), soundboardConfigure: rejecting() });
    const engine = engineFor(module);
    const published: string[] = [];
    engine.subscribe((state) => published.push(JSON.stringify(state)));

    const results = [
      await engine.playBgm("bgm-lofi-drift"),
      await engine.triggerPad("pad-se-chime"),
      await engine.configure(createSoundboardEngineConfig(createDefaultStudioProfile(), 1, 0))
    ];

    for (const result of results) expect(result).toEqual({ ok: false, code: "engine-failed" });
    expect(engine.getState().lastError).toBe("engine-failed");
    expect([JSON.stringify(results), JSON.stringify(engine.getState()), ...published].join("")).not.toContain(
      "secret-name"
    );
  });

  it("SB2-JS-06 converts a missed deadline into timeout", async () => {
    const never = () => vi.fn(() => new Promise<string>(() => {}));
    const module = createModule({ soundboardCommand: never(), soundboardConfigure: never() });
    const engine = engineFor(module, 25);

    await expect(engine.playBgm("bgm-lofi-drift")).resolves.toEqual({ ok: false, code: "timeout" });
    await expect(
      engine.configure(createSoundboardEngineConfig(createDefaultStudioProfile(), 1, 0))
    ).resolves.toEqual({ ok: false, code: "timeout" });
  });

  it("SB2-JS-07 android rootencoder mode is unsupported", async () => {
    const prepareWith = async (androidPublisherMode: StudioProfile["androidPublisherMode"]) => {
      const module = createModule();
      const caster = await loadCaster("android", module);
      await caster.prepare(
        createDefaultScene(),
        { ...createDefaultStudioProfile(), androidPublisherMode },
        `preparation-${androidPublisherMode}`
      );
      return { module, engine: soundboardOf(caster) };
    };

    const compatibility = await prepareWith("rootencoder");
    expect(compatibility.engine.getState().capability.supported).toBe(false);
    expect(compatibility.engine.getState().capability.reason).toBe("backend-unsupported");
    await expect(compatibility.engine.playBgm("bgm-lofi-drift")).resolves.toEqual({
      ok: false,
      code: "not-supported"
    });
    await expect(compatibility.engine.triggerPad("pad-se-chime")).resolves.toEqual({
      ok: false,
      code: "not-supported"
    });
    expect(compatibility.module.soundboardCommand).not.toHaveBeenCalled();

    const direct = await prepareWith("mediacodec");
    expect(direct.engine.getState().capability.supported).toBe(true);
    expect(direct.engine.getState().capability.reason).toBeNull();
  });

  it("SB2-JS-08 shield failure follows the fail-closed stop", async () => {
    const failures = [
      {
        code: "engine-failed",
        command: vi.fn(async (_json: string): Promise<string> => {
          throw new Error("native failure");
        })
      },
      { code: "timeout", command: vi.fn((_json: string) => new Promise<string>(() => {})) }
    ];

    for (const { code, command } of failures) {
      const engine = engineFor(createModule({ soundboardCommand: command }), 25);
      const profile = createDefaultStudioProfile();

      // Local state is committed and published before the first await.
      const pending = engine.panicStop("privacy-shield");
      expect(engine.getState().panicEpoch).toBe(1);
      expect(engine.getState().bgm.transport).toBe("stopped");
      expect(engine.getState().se.activeVoices).toBe(0);
      await expect(pending).resolves.toEqual({ ok: false, code });
      // The app only fails closed while the backend still reports itself supported.
      expect(engine.getState().capability.supported).toBe(true);
      await expect(engine.configure(createSoundboardEngineConfig(profile, 1, 0))).resolves.toEqual({
        ok: false,
        code: "stale-config"
      });

      const controller = createSoundboardController({
        engine,
        getProfile: () => profile,
        onProfileChange: () => {},
        now: () => 0
      });
      await expect(controller.panicStop("privacy-shield")).resolves.toEqual({ ok: false, code });
      expect(controller.getState().capability.supported).toBe(true);
    }

    const source = readFileSync(new URL("./MobileApp.tsx", import.meta.url), "utf8");
    const start = source.indexOf("const activatePrivacyShield = useCallback(async () => {");
    const shield = source.slice(start, source.indexOf("const updatePlatformChatSettings =", start));
    expect(shield).toContain('soundboard.panicStop("privacy-shield")');
    expect(shield).toMatch(/!result\.ok && soundboard\.runtime\.capability\.supported\)\s*\{\s*throw /);
    const failurePath = shield.slice(shield.indexOf('kind: "privacy-shield-soundboard"'));
    expect(failurePath).toMatch(/catch[\s\S]*stopNativeStreamWithConfirmation\(engine/);
  });

  it("SB2-JS-09 native snapshot soundboard state is normalised", async () => {
    const hostile: unknown[] = [
      undefined,
      null,
      "garbage",
      42,
      [],
      {
        backend: "evil",
        capability: { supported: "yes" },
        bgm: { transport: 5, trackId: "../../x", positionMs: -1 },
        se: { activeVoices: 999, activePadIds: "pad" },
        ducking: { currentGain: Number.NaN },
        panicEpoch: -3,
        lastError: "/private/path"
      }
    ];

    for (const os of ["android", "ios"] as const) {
      for (const soundboard of hostile) {
        const module = createModule({
          getSnapshot: vi.fn(async () => nativeSnapshot({ runtimeStatus: "live", soundboard }))
        });
        const caster = await loadCaster(os, module);
        const unsubscribe = caster.subscribe(() => {});
        await vi.waitFor(() => expect(caster.getSnapshot().nativeRuntime?.runtimeStatus).toBe("live"));

        const state = soundboardOf(caster).getState();
        expect(state).toEqual(normalizeSoundboardRuntimeState(state));
        expect(state.bgm.transport).toBe("stopped");
        expect(state.bgm.trackId).toBeNull();
        expect(state.se.activeVoices).toBeLessThanOrEqual(8);
        expect(state.ducking.currentGain).toBe(1);
        expect(JSON.stringify(state)).not.toContain("/private/path");
        unsubscribe();
      }

      // A well-formed native state is delivered to the engine.
      const playing = JSON.parse(
        stateJson({
          backend: os === "android" ? "android-direct-mediacodec" : "ios-replaykit-mixer",
          bgm: {
            transport: "playing",
            trackId: "bgm-chip-hop",
            positionMs: 1200,
            durationMs: 16000,
            lastStopReason: null
          }
        })
      ) as unknown;
      const caster = await loadCaster(
        os,
        createModule({
          getSnapshot: vi.fn(async () => nativeSnapshot({ runtimeStatus: "live", soundboard: playing }))
        })
      );
      const unsubscribe = caster.subscribe(() => {});
      await vi.waitFor(() => expect(soundboardOf(caster).getState().bgm.transport).toBe("playing"));
      expect(soundboardOf(caster).getState().bgm.trackId).toBe("bgm-chip-hop");
      unsubscribe();
    }
  });
});
