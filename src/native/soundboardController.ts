import type { StudioProfile } from "../domain/profiles";
import type { StreamStatus } from "../domain/streamState";
import {
  addSoundboardUserPad,
  addSoundboardUserTrack,
  isBuiltin,
  padClipId,
  removeSoundboardUserPad,
  removeSoundboardUserTrack,
  renameSoundboardPad,
  selectSoundboardBgmTrack,
  unmuteSoundboardChannel,
  updateSoundboardBgm,
  updateSoundboardSe,
  updateSoundboardPadVolume,
  type SoundboardProfile,
  type SoundboardBus
} from "../domain/soundboard";
import { level } from "../domain/soundboardMixer";
import {
  createSoundboardEngineConfig,
  normalizeSoundboardRuntimeState,
  safeCode,
  success,
  failure,
  type PanicReason,
  type SoundboardCommandResult as Result,
  type SoundboardEngine,
  type SoundboardRuntimeState
} from "./SoundboardEngine";

type Options = {
  engine?: SoundboardEngine;
  getProfile: () => StudioProfile;
  onProfileChange: (p: StudioProfile) => void;
  now: () => number;
};
export function createSoundboardController({ engine, getProfile, onProfileChange, now }: Options) {
  const board = () => getProfile().soundboard;
  let status: StreamStatus = "idle",
    locked = false,
    busy = false,
    revision = 0,
    serial = 0;
  let error: SoundboardRuntimeState["lastError"] = null;
  const triggers = new Map<string, number>();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((f) => f());
  function getState() {
    const state = normalizeSoundboardRuntimeState(engine?.getState());
    if (!state.capability.supported) return state;
    for (const track of board().bgm.userTracks) state.clips[track.id] ??= "missing";
    for (const { source } of board().se.pads) if (source.kind === "user") state.clips[source.clip.id] ??= "missing";
    return { ...state, lastError: error ?? state.lastError };
  }
  const unsupported = failure("not-supported"),
    cancelled = failure("cancelled");
  async function run(action: (e: SoundboardEngine) => Promise<Result>): Promise<Result> {
    if (!engine?.getState().capability.supported) return unsupported;
    let result: Result;
    try {
      const r = await action(engine);
      result = r.ok ? success : failure(safeCode(r.code));
    } catch {
      result = failure("engine-failed");
    }
    if (result.ok || (result.code !== "cancelled" && result.code !== "stale-config")) {
      error = result.ok ? null : result.code;
      notify();
    }
    return result;
  }
  let pending: ReturnType<typeof createSoundboardEngineConfig> | undefined;
  let syncing: Promise<Result> | undefined;
  async function drain() {
    let result: Result = success;
    try {
      while (pending) {
        const config = pending;
        pending = undefined;
        result = await run((e) => e.configure(config));
      }
      return result;
    } finally {
      syncing = undefined;
    }
  }
  function sync() {
    const p = getProfile(),
      mic = p.broadcastMixer.mic;
    engine?.setMicSilent?.(!level(mic));
    pending = createSoundboardEngineConfig(p, ++revision, getState().panicEpoch);
    // Restoring volume before a silent switch finishes must not expose the outgoing fade.
    if (silentSwitch) pending.bgm.muted = true;
    return (syncing ??= drain());
  }
  const change = (soundboard: SoundboardProfile) => onProfileChange({ ...getProfile(), soundboard });
  let silentSwitch = false;
  let pendingSwitchTrackId: string | null = null;
  let cancelSwitch: (() => void) | undefined;
  let sequence = 0,
    seSequence = 0;
  function releaseSilentSwitch() {
    if (!silentSwitch) return;
    silentSwitch = false;
    if (level(board().bgm)) void sync();
  }
  function interrupt(keepSilent = false) {
    sequence++;
    pendingSwitchTrackId = null;
    cancelSwitch?.();
    if (!keepSilent) releaseSilentSwitch();
    cancelSwitch = undefined;
  }
  function panicStop(reason: PanicReason) {
    silentSwitch = false;
    interrupt();
    seSequence++;
    pending = undefined;
    triggers.clear();
    return run((e) => e.panicStop(reason));
  }
  function play(bus: SoundboardBus, id: string, resume = false) {
    const token = bus === "bgm" ? sequence : seSequence;
    return run(async (e) => {
      const { capability, panicEpoch } = e.getState();
      if (!capability.auditionWhenIdle && status !== "live") return failure("not-live");
      if (!level(board()[bus])) return failure("bus-muted");
      if (bus === "se") {
        const time = now();
        const elapsed = time - (triggers.get(id) ?? -Infinity);
        if (elapsed >= 0 && elapsed < 80) return success;
        triggers.set(id, time);
      }
      const clipId = bus === "bgm" ? id : padClipId(id);
      if (isBuiltin(clipId) && e.getState().clips[clipId] !== "ready") {
        const result = await e.prepareClip({ clipId, kind: "builtin" });
        if (!result.ok) return result;
      }
      if (e.getState().panicEpoch !== panicEpoch || token !== (bus === "bgm" ? sequence : seSequence))
        return cancelled;
      if (bus === "se") return e.triggerPad(id);
      return resume ? e.resumeBgm() : e.playBgm(id);
    });
  }
  async function selectBgmTrack(id: string) {
    if (!engine?.getState().capability.supported) return unsupported;
    const next = selectSoundboardBgmTrack(board(), id);
    change(next);
    return syncBgmTrack(next.bgm.selectedTrackId);
  }
  async function syncBgmTrack(id: string) {
    if (!engine?.getState().capability.supported) return unsupported;
    const initial = getState();
    const { transport, trackId } = initial.bgm;
    const switching = transport === "stopping" && pendingSwitchTrackId !== null;
    interrupt(switching);
    const token = sequence;
    if (!switching && (transport !== "playing" || trackId === id)) return success;
    pendingSwitchTrackId = id;
    silentSwitch ||= !level(board().bgm);
    if (!switching) {
      const result = await run((e) => e.stopBgm());
      if (token !== sequence) return cancelled;
      if (!result.ok) {
        pendingSwitchTrackId = null;
        releaseSilentSwitch();
        return result;
      }
    }
    if (engine.getState().bgm.transport === "stopping") {
      await new Promise<void>((resolve) => {
        const finish = () => {
          unsubscribe();
          cancelSwitch = undefined;
          resolve();
        };
        const unsubscribe = engine.subscribe((s) => {
          if (s.bgm.transport !== "stopping") finish();
        });
        cancelSwitch = finish;
      });
    }
    if (token !== sequence) return cancelled;
    pendingSwitchTrackId = null;
    const silent = silentSwitch;
    releaseSilentSwitch();
    if (initial.panicEpoch !== getState().panicEpoch) return cancelled;
    if (silent || !level(board().bgm)) return success;
    return play("bgm", id);
  }
  function importClip(kind: SoundboardBus) {
    return run(async (e) => {
      if (locked) return failure("live-locked");
      if (busy) return failure("import-busy");
      if (!e.importClip || !e.getState().capability.userImport) return unsupported;
      if (kind === "bgm" ? board().bgm.userTracks.length >= 3 : board().se.pads.length >= 16)
        return failure("slot-limit-reached");
      busy = true;
      try {
        let id: string;
        do {
          id = "sb-" + kind + "-" + Math.floor(Math.abs(now())).toString(36) + "-" + (++serial).toString(36);
        } while (id in getState().clips);
        const result = await e.importClip(kind, id);
        if (!result.ok) return result;
        const added = (kind === "bgm" ? addSoundboardUserTrack : addSoundboardUserPad)(board(), result.clip);
        if (locked || result.clip.id !== id || !added.ok) {
          await e.deleteClip?.(id);
          return locked ? failure("live-locked") : !added.ok ? added : failure("invalid-clip");
        }
        change(added.profile);
        return success;
      } finally {
        busy = false;
      }
    });
  }
  function remove(bus: SoundboardBus, id: string) {
    return run(async (e) => {
      if (locked) return failure("live-locked");
      const clipId = bus === "bgm" ? id : padClipId(id);
      if (
        bus === "bgm"
          ? !board().bgm.userTracks.some((t) => t.id === id)
          : !board().se.pads.some((p) => p.id === id && p.source.kind === "user")
      )
        return success;
      const removingActiveBgm = bus === "bgm" && getState().bgm.trackId === id;
      if (removingActiveBgm || (bus === "bgm" && pendingSwitchTrackId === id)) interrupt();
      if (removingActiveBgm) await e.stopBgm();
      const result = await e.deleteClip?.(clipId);
      if (result && !result.ok) return result;
      change((bus === "bgm" ? removeSoundboardUserTrack : removeSoundboardUserPad)(board(), id));
      return success;
    });
  }
  return {
    getState,
    sync,
    panicStop,
    selectBgmTrack,
    syncBgmTrack,
    importClip,
    subscribe(listener: () => void) {
      listeners.add(listener);
      const off = engine?.subscribe(listener);
      return () => {
        off?.();
        listeners.delete(listener);
      };
    },
    setSetupLocked(value: boolean) {
      locked = value;
    },
    setStreamStatus(value: StreamStatus) {
      const wasRunning = status !== "idle" && status !== "failed";
      status = value;
      if (wasRunning && (value === "idle" || value === "failed")) void panicStop("stream-stop");
    },
    playBgm(id: string) {
      interrupt();
      return play("bgm", id);
    },
    pauseBgm() {
      interrupt();
      return run((e) => e.pauseBgm());
    },
    resumeBgm() {
      interrupt();
      const id = board().bgm.selectedTrackId;
      const bgm = getState().bgm;
      return play("bgm", id, bgm.transport !== "paused" || bgm.trackId === id);
    },
    stopBgm() {
      interrupt();
      return run((e) => e.stopBgm());
    },
    triggerPad: (id: string) => play("se", id),
    stopAllSe() {
      seSequence++;
      return run((e) => e.stopAllSe());
    },
    enableMicSidechain: () => run(async (e) => e.enableMicSidechain?.() ?? unsupported),
    disableMicSidechain: () => engine?.disableMicSidechain?.(),
    removeUserPad: (id: string) => remove("se", id),
    removeUserTrack: (id: string) => remove("bgm", id),
    renamePad: (id: string, label: string) =>
      run(async () => {
        if (locked) return failure("live-locked");
        change(renameSoundboardPad(board(), id, label));
        return success;
      }),
    setVolume: (bus: SoundboardBus, volume: number) =>
      change(bus === "bgm" ? updateSoundboardBgm(board(), { volume }) : updateSoundboardSe(board(), { volume })),
    toggleMute(bus: SoundboardBus) {
      const p = board();
      change(p[bus].muted ? unmuteSoundboardChannel(p, bus) : { ...p, [bus]: { ...p[bus], muted: true } });
    },
    toggleLoop: () => change(updateSoundboardBgm(board(), { loop: !board().bgm.loop })),
    toggleDuck: () => change({ ...board(), duckBgm: !board().duckBgm }),
    setFade(key: "fadeInMs" | "fadeOutMs", ms: number) {
      if (!locked) change(updateSoundboardBgm(board(), { [key]: ms }));
    },
    setPadVolume: (id: string, v: number) => change(updateSoundboardPadVolume(board(), id, v)),
    dispose() {
      silentSwitch = false;
      interrupt();
      pending = undefined;
      listeners.clear();
      engine?.dispose();
    }
  };
}
