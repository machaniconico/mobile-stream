import { expect, it, vi } from "vitest";
import { createDefaultStudioProfile } from "../domain/profiles";
import { createSoundboardEngineConfig } from "../native/SoundboardEngine";
import { createSoundboardController } from "../native/soundboardController";
import { NativeSoundboardEngine, type NativeSoundboardModule } from "./NativeSoundboardEngine";

const snapshot = (configRevision: number, panicEpoch = 0) => ({
  backend: "ios-replaykit-mixer",
  capability: { supported: true, userImport: true, sidechain: "native-sidechain" },
  panicEpoch, configRevision
});

function makeEngine(overrides: Partial<NativeSoundboardModule>) {
  const module: NativeSoundboardModule = {
    soundboardEnabled: true,
    soundboardConfigure: async () => JSON.stringify(snapshot(0)),
    soundboardCommand: async () => JSON.stringify(snapshot(0)),
    soundboardListClips: async () => "[]",
    soundboardStageClipBegin: async () => {},
    soundboardStageClipAppend: async () => {},
    soundboardStageClipCommit: async () => {},
    soundboardDeleteClip: async () => {},
    soundboardImportClip: async () => "{}",
    ...overrides
  };
  return new NativeSoundboardEngine({ platform: "ios", module, timeoutMs: 100 });
}

it("rebases a restarted controller from snapshots and replies only within the same panic epoch", async () => {
  const configure = vi.fn(async (json: string) => {
    const { revision, panicEpoch } = JSON.parse(json);
    if (panicEpoch === 0 && revision <= 10) throw { code: "stale-config" };
    return JSON.stringify(snapshot(revision + 2, panicEpoch));
  });
  const engine = makeEngine({ soundboardConfigure: configure });
  engine.acceptSnapshot(snapshot(10));
  expect(engine.getState()).not.toHaveProperty("configRevision");
  const profile = createDefaultStudioProfile();
  profile.soundboard.bgm.muted = true;
  profile.soundboard.se.volume = 0.1;
  const config = (revision: number, epoch = 0) => createSoundboardEngineConfig(profile, revision, epoch);
  expect(await engine.configure(config(1))).toEqual({ ok: true });
  expect(JSON.parse(configure.mock.calls[0][0])).toEqual(config(11));
  engine.acceptSnapshot(snapshot(9));
  expect(await engine.configure(config(2))).toEqual({ ok: true });
  expect(JSON.parse(configure.mock.calls[1][0])).toEqual(config(14));
  expect(await engine.configure(config(2))).toEqual({ ok: false, code: "stale-config" });
  engine.acceptSnapshot(snapshot(0, 1));
  engine.acceptSnapshot(snapshot(99));
  expect(await engine.configure(config(100))).toEqual({ ok: false, code: "stale-config" });
  expect(await engine.configure(config(1, 1))).toEqual({ ok: true });
  expect(configure).toHaveBeenCalledTimes(3);
  expect(JSON.parse(configure.mock.calls[2][0])).toEqual(config(1, 1));
});

it("frees a restored track slot when the native file is already missing and keeps it on I/O failure", async () => {
  let profile = createDefaultStudioProfile();
  const id = "sb-bgm-x";
  profile.soundboard.bgm.userTracks = [
    { id, label: "X", durationMs: 1000, sampleRate: 48000, channels: 1, byteLength: 96000, checksum: "12345678" }
  ];
  const remove = vi.fn(async (_id: string) => {}).mockRejectedValueOnce({ code: "storage-failed" });
  const engine = makeEngine({ soundboardDeleteClip: remove });
  const controller = createSoundboardController({
    engine, getProfile: () => profile, onProfileChange: next => { profile = next; }
  });
  expect(await controller.removeUserTrack(id)).toEqual({ ok: false, code: "storage-failed" });
  expect(profile.soundboard.bgm.userTracks).toHaveLength(1);
  expect(await controller.removeUserTrack(id)).toEqual({ ok: true });
  expect(remove).toHaveBeenCalledWith(id);
  expect(profile.soundboard.bgm.userTracks).toHaveLength(0);
  expect(engine.getState().clips[id]).toBe("missing");
});

it("stops a timed-out append loop even if the first append returns during a retry", async () => {
  vi.useFakeTimers();
  try {
    let release!: () => void;
    const blocked = new Promise<void>(resolve => { release = resolve; });
    const append = vi.fn(async () => {}).mockReturnValueOnce(blocked);
    const commit = vi.fn(async () => {});
    const engine = makeEngine({ soundboardStageClipAppend: append, soundboardStageClipCommit: commit });
    const clip = { kind: "builtin", clipId: "se-drumroll" } as const;
    const first = engine.prepareClip(clip);
    await vi.advanceTimersByTimeAsync(100);
    expect(await first).toEqual({ ok: false, code: "timeout" });
    expect(append).toHaveBeenCalledTimes(1);
    const retry = engine.prepareClip(clip);
    release();
    expect(await retry).toEqual({ ok: true });
    expect(append).toHaveBeenCalledTimes(3);
    expect(commit).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});
