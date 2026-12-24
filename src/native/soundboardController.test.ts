// S7 independent acceptance tests (SPEC §4.5). Locked before implementation.
// SPEC only fixes the factory arguments. The controller surface is fixed here:
//   getState(), sync(), setSetupLocked(boolean), setStreamStatus(status), dispose(),
//   playBgm(trackId), pauseBgm(), resumeBgm(), stopBgm(), selectBgmTrack(trackId),
//   triggerPad(padId), stopAllSe(), panicStop(reason),
//   importClip(kind), removeUserPad(padId), removeUserTrack(trackId), renamePad(padId, label)
//   SoundboardImportResult = { ok: true; clip: SoundboardUserClip } | { ok: false; code }
//   (picker cancellation: code "cancelled")
// MockSoundboardEngine.injectClip(clipId, pcm, sampleRate, channels) registers user media.
import { describe, expect, it, vi } from "vitest";
import { applyEmergencyBroadcastMute, createDefaultStudioProfile, type StudioProfile } from "../domain/profiles";
import { normalizeSoundboardProfile, unmuteSoundboardChannel } from "../domain/soundboard";
import { encodeWavPcm16, parseSoundboardWav } from "../domain/soundboardWav";
import { MockSoundboardEngine } from "./MockSoundboardEngine";
import { createSoundboardController } from "./soundboardController";

const LOFI = "bgm-lofi-drift";
const CHIP = "bgm-chip-hop";
const PAD = "pad-se-applause";
const TIMEOUT = 30_000;

type Engine = MockSoundboardEngine;
type ImportResult = Awaited<ReturnType<NonNullable<Engine["importClip"]>>>;
type Command = Awaited<ReturnType<Engine["configure"]>>;

const flush = async () => {
  for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

const createRig = (initial: StudioProfile = createDefaultStudioProfile(), engine = new MockSoundboardEngine()) => {
  const rig = {
    engine,
    profile: initial,
    time: 1000,
    onProfileChange: vi.fn((next: StudioProfile) => {
      rig.profile = next;
    })
  };
  const controller = createSoundboardController({
    engine,
    getProfile: () => rig.profile,
    onProfileChange: rig.onProfileChange,
    now: () => rig.time
  });
  return Object.assign(rig, { controller });
};

const prepare = async (engine: Engine, ...clipIds: string[]) => {
  for (const clipId of clipIds) await engine.prepareClip({ clipId, kind: "builtin" });
};

const userProfile = (): StudioProfile => {
  const base = createDefaultStudioProfile();
  const clip = (kind: "bgm" | "se") => ({
    id: `sb-${kind}-gone`, label: `gone ${kind}`, durationMs: kind === "bgm" ? 5000 : 500,
    sampleRate: 48000, channels: 1, byteLength: 48000, checksum: "0123abcd"
  });
  return {
    ...base,
    soundboard: normalizeSoundboardProfile({
      bgm: { userTracks: [clip("bgm")] },
      se: { pads: [{ id: "pad-user-gone", label: "gone", volume: 1, source: { kind: "user", clip: clip("se") } }] }
    })
  };
};

const importFrom = (engine: Engine, bytes: Uint8Array, label: string) =>
  vi.fn(async (kind: "bgm" | "se", clipId: string): Promise<ImportResult> => {
    const parsed = parseSoundboardWav(bytes, kind);
    if (!parsed.ok) return { ok: false, code: parsed.code } as ImportResult;
    engine.injectClip(clipId, parsed.pcm, parsed.sampleRate, parsed.channels);
    const { pcm: _pcm, ok: _ok, ...meta } = parsed;
    return { ok: true, clip: { ...meta, id: clipId, label } } as ImportResult;
  });

describe("soundboard controller", () => {
  it("SB-CTL-01 syncs profile changes to the engine with latest-wins", async () => {
    const engine = new MockSoundboardEngine();
    const received: { revision: number; volume: number }[] = [];
    const pending: ((result: Command) => void)[] = [];
    engine.configure = vi.fn((config) => {
      received.push({ revision: config.revision, volume: config.bgm.volume });
      return new Promise<Command>((resolve) => pending.push(resolve));
    });
    const rig = createRig(createDefaultStudioProfile(), engine);
    const syncs: unknown[] = [];
    for (const volume of [0.1, 0.2, 0.4, 0.45, 0.5]) {
      const soundboard = rig.profile.soundboard;
      rig.profile = { ...rig.profile, soundboard: { ...soundboard, bgm: { ...soundboard.bgm, volume } } };
      syncs.push(rig.controller.sync());
    }
    for (let i = 0; i < 10; i++) {
      await flush();
      expect(pending.length).toBeLessThanOrEqual(1);
      pending.shift()?.({ ok: true });
    }
    await Promise.all(syncs);
    expect(received).toHaveLength(2);
    // The first call is either the initial profile or the first change, depending on when sync starts.
    expect([0.3, 0.1]).toContain(received[0].volume);
    expect(received[1].volume).toBe(0.5);
    expect(received[1].revision).toBeGreaterThan(received[0].revision);
  });

  it("SB-CTL-02 guards retriggers within 80 ms", async () => {
    const rig = createRig();
    await prepare(rig.engine, "se-applause");
    await rig.controller.sync();
    const trigger = vi.spyOn(rig.engine, "triggerPad");
    for (const [time, expected] of [[0, 1], [79, 1], [80, 2]]) {
      rig.time = time;
      await rig.controller.triggerPad(PAD);
      expect(trigger, `now=${time}`).toHaveBeenCalledTimes(expected);
    }
  }, TIMEOUT);

  it("SB-CTL-03 stops playback when the stream leaves a running state", async () => {
    for (const end of ["idle", "failed"] as const) {
      const rig = createRig();
      const panic = vi.spyOn(rig.engine, "panicStop");
      rig.controller.setStreamStatus("idle");
      await flush();
      expect(panic).not.toHaveBeenCalled();
      rig.controller.setStreamStatus("live");
      rig.controller.setStreamStatus(end);
      await flush();
      expect(panic, end).toHaveBeenCalledTimes(1);
      expect(panic).toHaveBeenCalledWith("stream-stop");
    }
  });

  it("SB-CTL-04 rejects structural edits while setup is locked", async () => {
    const rig = createRig(userProfile());
    const importClip = vi.fn();
    rig.engine.importClip = importClip;
    const before = JSON.stringify(rig.profile);
    rig.controller.setSetupLocked(true);
    const locked = { ok: false, code: "live-locked" };
    expect(await rig.controller.importClip("se")).toEqual(locked);
    expect(await rig.controller.removeUserPad("pad-user-gone")).toEqual(locked);
    expect(await rig.controller.removeUserTrack("sb-bgm-gone")).toEqual(locked);
    expect(await rig.controller.renamePad("pad-user-gone", "new")).toEqual(locked);
    expect(importClip).not.toHaveBeenCalled();
    expect(rig.onProfileChange).not.toHaveBeenCalled();
    expect(JSON.stringify(rig.profile)).toBe(before);
  });

  it("SB-CTL-05 allows transport and level controls while live", async () => {
    const rig = createRig();
    await prepare(rig.engine, LOFI, "se-applause");
    const configure = vi.spyOn(rig.engine, "configure");
    rig.controller.setStreamStatus("live");
    rig.controller.setSetupLocked(true);
    await rig.controller.sync();
    const ok = { ok: true };
    expect(await rig.controller.playBgm(LOFI)).toEqual(ok);
    expect(await rig.controller.pauseBgm()).toEqual(ok);
    expect(await rig.controller.resumeBgm()).toEqual(ok);
    expect(await rig.controller.triggerPad(PAD)).toEqual(ok);
    expect(await rig.controller.stopAllSe()).toEqual(ok);
    expect(await rig.controller.stopBgm()).toEqual(ok);
    const soundboard = rig.profile.soundboard;
    rig.profile = { ...rig.profile, soundboard: { ...soundboard, se: { ...soundboard.se, volume: 0.25 } } };
    await rig.controller.sync();
    expect(configure.mock.calls.at(-1)?.[0].se.volume).toBe(0.25);
  }, TIMEOUT);

  it("SB-CTL-06 switches tracks by stopping then playing", async () => {
    const rig = createRig();
    await prepare(rig.engine, LOFI, CHIP);
    await rig.controller.sync();
    await rig.controller.playBgm(LOFI);
    rig.engine.advance(1000);
    const switching = rig.controller.selectBgmTrack(CHIP);
    await flush();
    expect(rig.engine.getState().bgm).toMatchObject({ transport: "stopping", trackId: LOFI });
    rig.engine.advance(1300);
    await flush();
    await switching;
    expect(rig.engine.getState().bgm).toMatchObject({ transport: "playing", trackId: CHIP });
    expect(rig.profile.soundboard.bgm.selectedTrackId).toBe(CHIP);
  }, TIMEOUT);

  it("SB-CTL-07 imports a user pad end to end", async () => {
    const rig = createRig();
    const pcm = Int16Array.from({ length: 4800 }, (_, i) => ((i % 100) - 50) * 200);
    const importClip = importFrom(rig.engine, encodeWavPcm16(pcm, 48000, 1), "../../dir/my\u202Eclip.wav");
    rig.engine.importClip = importClip;
    expect(await rig.controller.importClip("se")).toMatchObject({ ok: true });
    expect(importClip.mock.calls[0][1]).toMatch(/^sb-se-[a-z0-9-]{1,48}$/);
    const pad = rig.profile.soundboard.se.pads[8];
    expect(rig.profile.soundboard.se.pads).toHaveLength(9);
    expect(pad.label).toBe("myclip");
    if (pad.source.kind !== "user") throw new Error("expected a user pad");
    await rig.controller.sync();
    expect(rig.controller.getState().clips[pad.source.clip.id]).toBe("ready");
    expect(await rig.controller.triggerPad(pad.id)).toEqual({ ok: true });
    expect(rig.engine.getState().se.activeVoices).toBe(1);
  });

  it("SB-CTL-08 surfaces fixed import error codes without raw details", async () => {
    const raw = "/Users/someone/Music/private-take.wav: decoder exploded";
    const expectClean = (value: unknown) => {
      const text = JSON.stringify(value);
      expect(text).not.toContain("private-take");
      expect(text).not.toContain("exploded");
    };

    const invalid = createRig();
    invalid.engine.importClip = importFrom(invalid.engine, new Uint8Array(64), "x");
    expect(await invalid.controller.importClip("se")).toEqual({ ok: false, code: "unsupported-format" });
    expect(invalid.onProfileChange).not.toHaveBeenCalled();

    const thrown = createRig();
    thrown.engine.importClip = async () => {
      throw new Error(raw);
    };
    const rejected = await thrown.controller.importClip("se");
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(["read-failed", "storage-failed", "engine-failed", "unknown"]).toContain(rejected.code);
    expectClean(rejected);
    expectClean(thrown.controller.getState());
    expect(thrown.onProfileChange).not.toHaveBeenCalled();

    const chatty = createRig();
    chatty.engine.importClip = async () => ({ ok: false, code: "engine-failed", message: raw }) as ImportResult;
    const result = await chatty.controller.importClip("bgm");
    expect(result).toEqual({ ok: false, code: "engine-failed" });
    expectClean(chatty.controller.getState());
  });

  it("SB-CTL-09 blocks all playback after a shield until the user unmutes", async () => {
    const rig = createRig();
    await prepare(rig.engine, LOFI, "se-applause");
    await rig.controller.sync();
    await rig.controller.playBgm(LOFI);
    await rig.controller.triggerPad(PAD);

    rig.profile = applyEmergencyBroadcastMute(rig.profile);
    await rig.controller.panicStop("privacy-shield");
    await rig.controller.sync();
    rig.time += 1000;
    const blocked = { ok: false, code: "bus-muted" };
    expect(await rig.controller.triggerPad(PAD)).toEqual(blocked);
    expect(await rig.controller.playBgm(LOFI)).toEqual(blocked);
    expect(rig.engine.getState().bgm.transport).toBe("stopped");
    expect(rig.engine.getState().se.activeVoices).toBe(0);

    rig.profile = {
      ...rig.profile,
      soundboard: unmuteSoundboardChannel(unmuteSoundboardChannel(rig.profile.soundboard, "bgm"), "se")
    };
    await rig.controller.sync();
    rig.time += 1000;
    expect(await rig.controller.triggerPad(PAD)).toEqual({ ok: true });
    expect(await rig.controller.playBgm(LOFI)).toEqual({ ok: true });
  }, TIMEOUT);

  it("SB-CTL-10 marks user clips without media as missing", async () => {
    const rig = createRig(userProfile());
    const before = JSON.stringify(rig.profile);
    await rig.controller.sync();
    await flush();
    expect(rig.controller.getState().clips["sb-se-gone"]).toBe("missing");
    expect(rig.controller.getState().clips["sb-bgm-gone"]).toBe("missing");
    expect(rig.onProfileChange).not.toHaveBeenCalled();
    expect(JSON.stringify(rig.profile)).toBe(before);
    expect(await rig.controller.triggerPad("pad-user-gone")).toEqual({ ok: false, code: "clip-missing" });
    expect(await rig.controller.playBgm("sb-bgm-gone")).toEqual({ ok: false, code: "clip-missing" });
  });

  it("SB-CTL-11 treats picker cancellation as a no-op", async () => {
    const rig = createRig();
    await rig.controller.sync();
    await flush();
    rig.engine.importClip = async () => ({ ok: false, code: "cancelled" }) as ImportResult;
    const before = JSON.stringify(rig.controller.getState());
    await rig.controller.importClip("se");
    await flush();
    expect(JSON.stringify(rig.controller.getState())).toBe(before);
    expect(rig.onProfileChange).not.toHaveBeenCalled();
  });

  it("SB-CTL-12 serialises imports", async () => {
    const rig = createRig();
    let finish: (result: ImportResult) => void = () => undefined;
    const importClip = vi.fn(() => new Promise<ImportResult>((resolve) => { finish = resolve; }));
    rig.engine.importClip = importClip;
    const first = rig.controller.importClip("se");
    expect(await rig.controller.importClip("bgm")).toEqual({ ok: false, code: "import-busy" });
    expect(importClip).toHaveBeenCalledTimes(1);
    finish({ ok: false, code: "cancelled" } as ImportResult);
    await first;
    const third = rig.controller.importClip("se");
    await flush();
    expect(importClip).toHaveBeenCalledTimes(2);
    finish({ ok: false, code: "cancelled" } as ImportResult);
    await third;
  });
});
