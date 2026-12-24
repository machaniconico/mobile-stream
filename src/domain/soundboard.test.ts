// S7 independent acceptance tests (SPEC §2). Locked before implementation.
// Contract fixed here where SPEC §2.4 gives no signature: every operation takes the
// SoundboardProfile first; add-operations take a SoundboardUserClip.
import { describe, expect, it } from "vitest";
import {
  addSoundboardUserPad,
  addSoundboardUserTrack,
  normalizeSoundboardProfile,
  removeSoundboardUserPad,
  removeSoundboardUserTrack,
  renameSoundboardPad,
  selectSoundboardBgmTrack,
  unmuteSoundboardChannel,
  type SoundboardProfile,
  type SoundboardUserClip
} from "./soundboard";
import { applyEmergencyBroadcastMute, createDefaultStudioProfile, normalizeStudioProfile } from "./profiles";

const PRESET_IDS = [
  "se-applause", "se-chime", "se-confirm", "se-drumroll",
  "se-fanfare", "se-buzzer", "se-correct", "se-whoosh"
] as const;
const DEFAULT_PAD_IDS = PRESET_IDS.map((id) => `pad-${id}`);

const clip = (kind: "bgm" | "se", suffix: string, extra: Partial<SoundboardUserClip> = {}): SoundboardUserClip => ({
  id: `sb-${kind}-${suffix}`,
  label: `clip ${suffix}`,
  durationMs: kind === "bgm" ? 5000 : 500,
  sampleRate: 48000,
  channels: 1,
  byteLength: 48000,
  checksum: "0123abcd",
  ...extra
});

const userPad = (suffix: string, extra: Partial<SoundboardUserClip> = {}, label = `pad ${suffix}`) => ({
  id: `pad-user-${suffix}`,
  label,
  volume: 1,
  source: { kind: "user" as const, clip: clip("se", suffix, extra) }
});

const builtinPad = (presetId: string, volume = 1, label = "x") => ({
  id: `pad-${presetId}`,
  label,
  volume,
  source: { kind: "builtin" as const, presetId }
});

const defaults = () => createDefaultStudioProfile().soundboard;
const userPads = (profile: SoundboardProfile) => profile.se.pads.filter((pad) => pad.source.kind === "user");

const arbitraryInputs: unknown[] = [
  null, undefined, 0, "x", true, [], {}, { bgm: 1 }, { bgm: null, se: null },
  { se: { pads: "a" } }, { se: { pads: [null, 1, {}, { source: null }] } },
  { bgm: { userTracks: [null, 1, {}] } }
];
const numericInputs: unknown[] = [-1, 2, NaN, "0.5"].map((volume) => ({ bgm: { volume }, se: { volume } }));
const fadeInputs: unknown[] = [-10, 5001, 12.6, Infinity].map((fade) => ({ bgm: { fadeInMs: fade, fadeOutMs: fade } }));
const mutedInputs: unknown[] = ["true", 1, true].map((muted) => ({ bgm: { muted }, se: { muted } }));
const rebuildInput: unknown = {
  se: {
    pads: [
      builtinPad("se-whoosh", 0.2, "renamed"),
      userPad("keep"),
      builtinPad("se-applause", 0.4, "改名"),
      builtinPad("se-applause", 0.9),
      builtinPad("se-unknown", 0.1)
    ]
  }
};
const capInput: unknown = {
  bgm: { userTracks: Array.from({ length: 5 }, (_, i) => clip("bgm", `t${i}`)) },
  se: { pads: Array.from({ length: 12 }, (_, i) => userPad(`p${i}`)) }
};
const invalidClipInput: unknown = {
  bgm: {
    userTracks: [
      clip("bgm", "a", { id: "../x" }),
      clip("bgm", "a", { id: "sb-se-A" }),
      clip("bgm", "bad-ch", { channels: 3 as 1 }),
      clip("bgm", "bad-rate", { sampleRate: 96000 }),
      clip("bgm", "bad-sum", { checksum: "XYZ" }),
      clip("bgm", "dup", { label: "first" }),
      clip("bgm", "dup", { label: "second" })
    ]
  },
  se: {
    pads: [
      userPad("x", { id: "../x" }),
      userPad("upper", { id: "sb-se-A" }),
      userPad("ch", { channels: 3 as 1 }),
      userPad("rate", { sampleRate: 96000 }),
      userPad("sum", { checksum: "XYZ" }),
      userPad("dup", {}, "first"),
      userPad("dup", {}, "second")
    ]
  }
};
const unknownTrackInput: unknown = { bgm: { selectedTrackId: "sb-bgm-gone" } };

const fillPads = (start: SoundboardProfile, count: number): SoundboardProfile => {
  let current = start;
  for (let i = 0; i < count; i++) {
    const result = addSoundboardUserPad(current, clip("se", `f${i}`));
    if (!result.ok) throw new Error(`add failed: ${result.code}`);
    current = result.profile;
  }
  return current;
};

const sanitize = (label: string): string =>
  userPads(normalizeSoundboardProfile({ se: { pads: [userPad("s", {}, label)] } }))[0].label;

describe("soundboard domain", () => {
  it("SB-DOM-01 creates the default soundboard profile", () => {
    const first = createDefaultStudioProfile().soundboard;
    const second = createDefaultStudioProfile().soundboard;
    expect(first).toMatchObject({
      schemaVersion: 1,
      bgm: {
        volume: 0.3, muted: false, selectedTrackId: "bgm-lofi-drift", loop: true,
        fadeInMs: 800, fadeOutMs: 1200, userTracks: []
      },
      se: { volume: 0.8, muted: false },
      duckBgm: true
    });
    expect(first.se.pads.map((pad) => pad.id)).toEqual(DEFAULT_PAD_IDS);
    expect(first.se.pads.map((pad) => pad.source)).toEqual(
      PRESET_IDS.map((presetId) => ({ kind: "builtin", presetId }))
    );
    expect(first.se.pads.every((pad) => pad.volume === 1)).toBe(true);
    for (const pad of first.se.pads) {
      expect([...pad.label].length).toBeGreaterThanOrEqual(1);
      expect([...pad.label].length).toBeLessThanOrEqual(24);
    }
    expect(first.se.pads[0].label).toBe("拍手");
    expect(second).toEqual(first);
    expect(second).not.toBe(first);
    expect(second.bgm).not.toBe(first.bgm);
    expect(second.se.pads).not.toBe(first.se.pads);
  });

  it("SB-DOM-02 fills soundboard for legacy profiles without the key", () => {
    const legacy = JSON.parse(JSON.stringify(createDefaultStudioProfile()));
    delete legacy.soundboard;
    const normalized = normalizeStudioProfile(legacy);
    expect(normalized.soundboard).toEqual(defaults());
    const { soundboard: _soundboard, ...rest } = normalized;
    const full = normalizeStudioProfile({ ...legacy, soundboard: { bgm: { volume: 0.9 } } });
    const { soundboard: _other, ...otherRest } = full;
    expect(rest).toEqual(otherRest);
    expect(Object.keys(rest).sort()).toEqual(Object.keys(legacy).sort());
  });

  it("SB-DOM-03 never throws for arbitrary JSON values", () => {
    for (const input of arbitraryInputs) {
      const profile = normalizeSoundboardProfile(input);
      expect(profile.schemaVersion).toBe(1);
      expect(profile.se.pads.map((pad) => pad.id).slice(0, 8)).toEqual(DEFAULT_PAD_IDS);
      expect(profile.bgm.userTracks).toEqual([]);
      expect(profile.bgm.selectedTrackId).toBe("bgm-lofi-drift");
    }
  });

  it("SB-DOM-04 clamps and repairs numeric fields", () => {
    const volumes = numericInputs.map((input) => normalizeSoundboardProfile(input));
    expect(volumes.map((p) => p.bgm.volume)).toEqual([0, 1, 0.3, 0.3]);
    expect(volumes.map((p) => p.se.volume)).toEqual([0, 1, 0.8, 0.8]);
    const fades = fadeInputs.map((input) => normalizeSoundboardProfile(input).bgm);
    expect(fades.map((bgm) => bgm.fadeInMs)).toEqual([0, 5000, 13, 800]);
    expect(fades.map((bgm) => bgm.fadeOutMs)).toEqual([0, 5000, 13, 1200]);
  });

  it("SB-DOM-05 treats only literal true as muted", () => {
    const profiles = mutedInputs.map((input) => normalizeSoundboardProfile(input));
    expect(profiles.map((p) => p.bgm.muted)).toEqual([false, false, true]);
    expect(profiles.map((p) => p.se.muted)).toEqual([false, false, true]);
    expect(normalizeSoundboardProfile({ bgm: { loop: 0 }, duckBgm: 0 })).toMatchObject({
      bgm: { loop: true }, duckBgm: true
    });
    expect(normalizeSoundboardProfile({ bgm: { loop: false }, duckBgm: false })).toMatchObject({
      bgm: { loop: false }, duckBgm: false
    });
  });

  it("SB-DOM-06 rebuilds built-in pads in canonical order", () => {
    const pads = normalizeSoundboardProfile(rebuildInput).se.pads;
    expect(pads.map((pad) => pad.id)).toEqual([...DEFAULT_PAD_IDS, "pad-user-keep"]);
    const canonical = defaults().se.pads;
    expect(pads.slice(0, 8).map((pad) => pad.label)).toEqual(canonical.map((pad) => pad.label));
    expect(pads.slice(0, 8).map((pad) => pad.source)).toEqual(canonical.map((pad) => pad.source));
    expect(pads[0].volume).toBe(0.4);
    expect(pads[7].volume).toBe(0.2);
    expect(pads.slice(1, 7).map((pad) => pad.volume)).toEqual([1, 1, 1, 1, 1, 1]);
  });

  it("SB-DOM-07 caps user pads at eight and user tracks at three", () => {
    const profile = normalizeSoundboardProfile(capInput);
    expect(userPads(profile).map((pad) => pad.id)).toEqual(Array.from({ length: 8 }, (_, i) => `pad-user-p${i}`));
    expect(profile.se.pads).toHaveLength(16);
    expect(profile.bgm.userTracks.map((track) => track.id)).toEqual(["sb-bgm-t0", "sb-bgm-t1", "sb-bgm-t2"]);
  });

  it("SB-DOM-08 drops invalid and duplicate user clips", () => {
    const profile = normalizeSoundboardProfile(invalidClipInput);
    expect(profile.bgm.userTracks.map((track) => [track.id, track.label])).toEqual([["sb-bgm-dup", "first"]]);
    expect(userPads(profile).map((pad) => [pad.id, pad.label])).toEqual([["pad-user-dup", "first"]]);
  });

  it("SB-DOM-09 falls back when the selected track is unknown", () => {
    expect(normalizeSoundboardProfile(unknownTrackInput).bgm.selectedTrackId).toBe("bgm-lofi-drift");
    const known = normalizeSoundboardProfile({
      bgm: { selectedTrackId: "sb-bgm-mine", userTracks: [clip("bgm", "mine")] }
    });
    expect(known.bgm.selectedTrackId).toBe("sb-bgm-mine");
  });

  it("SB-DOM-10 normalization is idempotent", () => {
    const inputs = [
      ...arbitraryInputs, ...numericInputs, ...fadeInputs, ...mutedInputs,
      rebuildInput, capInput, invalidClipInput, unknownTrackInput
    ];
    for (const input of inputs) {
      const once = normalizeSoundboardProfile(input);
      expect(normalizeSoundboardProfile(once)).toEqual(once);
    }
    const source = normalizeSoundboardProfile(capInput);
    const copy = normalizeSoundboardProfile(source);
    expect(copy.bgm.userTracks[0]).not.toBe(source.bgm.userTracks[0]);
    expect(copy.se.pads[8]).not.toBe(source.se.pads[8]);
    expect(copy.se.pads[8].source).not.toBe(source.se.pads[8].source);
  });

  it("SB-DOM-11 sanitizes labels", () => {
    expect(sanitize("../../etc/passwd.wav")).toBe("passwd");
    expect(sanitize("C:\\secret\\dir\\name.wav")).toBe("name");
    expect(sanitize("a\u202Eb\u0000c")).toBe("abc");
    expect([...sanitize("a".repeat(30))]).toHaveLength(24);
    const emoji = sanitize("🎉".repeat(30));
    expect([...emoji]).toEqual(Array.from({ length: 24 }, () => "🎉"));
    // N is the 1-based position of the item; the pad is the first user pad / ninth pad.
    expect(sanitize("   ")).toMatch(/^カスタム音声 [1-9]$/);
  });

  it("SB-DOM-12 adds and removes user pads immutably", () => {
    const base = defaults();
    const before = JSON.stringify(base);
    const full = fillPads(base, 8);
    expect(JSON.stringify(base)).toBe(before);
    expect(userPads(full)).toHaveLength(8);
    expect(userPads(full).every((pad) => pad.id.startsWith("pad-user-"))).toBe(true);
    expect(new Set(full.se.pads.map((pad) => pad.id)).size).toBe(16);
    const fullBefore = JSON.stringify(full);
    expect(addSoundboardUserPad(full, clip("se", "ninth"))).toEqual({ ok: false, code: "slot-limit-reached" });
    expect(addSoundboardUserPad(base, clip("se", "bad", { checksum: "XYZ" }))).toEqual({
      ok: false, code: "invalid-clip"
    });
    const removed = removeSoundboardUserPad(full, userPads(full)[0].id);
    expect(userPads(removed)).toHaveLength(7);
    expect(JSON.stringify(full)).toBe(fullBefore);
  });

  it("SB-DOM-13 resets selection when the selected user track is removed", () => {
    const added = addSoundboardUserTrack(defaults(), clip("bgm", "mine"));
    if (!added.ok) throw new Error(added.code);
    const selected = selectSoundboardBgmTrack(added.profile, "sb-bgm-mine");
    expect(selected.bgm.selectedTrackId).toBe("sb-bgm-mine");
    const removed = removeSoundboardUserTrack(selected, "sb-bgm-mine");
    expect(removed.bgm.userTracks).toEqual([]);
    expect(removed.bgm.selectedTrackId).toBe("bgm-lofi-drift");
    expect(selected.bgm.userTracks).toHaveLength(1);
  });

  it("SB-DOM-14 ignores delete and rename on built-in pads", () => {
    const base = defaults();
    expect(removeSoundboardUserPad(base, "pad-se-applause")).toEqual(base);
    expect(renameSoundboardPad(base, "pad-se-applause", "changed")).toEqual(base);
  });

  it("SB-DOM-15 unmute restores the default volume when volume is zero", () => {
    const at = (volume: number): SoundboardProfile => {
      const base = defaults();
      return { ...base, bgm: { ...base.bgm, muted: true, volume }, se: { ...base.se, muted: true, volume } };
    };
    expect(unmuteSoundboardChannel(at(0), "bgm").bgm).toMatchObject({ muted: false, volume: 0.3 });
    expect(unmuteSoundboardChannel(at(0), "se").se).toMatchObject({ muted: false, volume: 0.8 });
    expect(unmuteSoundboardChannel(at(0.6), "bgm").bgm).toMatchObject({ muted: false, volume: 0.6 });
    expect(unmuteSoundboardChannel(at(0.6), "se").se).toMatchObject({ muted: false, volume: 0.6 });
    expect(unmuteSoundboardChannel(at(0), "bgm").se.muted).toBe(true);
  });

  it("SB-DOM-16 emergency mute silences bgm and se", () => {
    const profile = { ...createDefaultStudioProfile() };
    profile.soundboard = normalizeSoundboardProfile({
      ...(capInput as object), duckBgm: false
    });
    const before = JSON.stringify(profile);
    const muted = applyEmergencyBroadcastMute(profile);
    expect(muted.soundboard.bgm).toEqual({ ...profile.soundboard.bgm, muted: true, volume: 0 });
    expect(muted.soundboard.se).toEqual({ ...profile.soundboard.se, muted: true, volume: 0 });
    expect(muted.soundboard.duckBgm).toBe(false);
    expect(applyEmergencyBroadcastMute(muted)).toEqual(muted);
    expect(JSON.stringify(profile)).toBe(before);
  });

  it("SB-DOM-17 emergency mute keeps the existing mixer contract", () => {
    const muted = applyEmergencyBroadcastMute(createDefaultStudioProfile());
    expect(muted.broadcastMixer).toEqual({
      mic: { muted: true, volume: 0 },
      appAudio: { muted: true, volume: 0 },
      chatReadout: { muted: true, volume: 0 }
    });
    expect(muted.micEffects).toMatchObject({ monitorEnabled: false, monitorVolume: 0 });
    expect(muted.soundboard.bgm.muted).toBe(true);
  });

  it("SB-DOM-18 survives a JSON round trip", () => {
    const tracked = ["a", "b", "c"].reduce((current, suffix) => {
      const result = addSoundboardUserTrack(current, clip("bgm", suffix));
      if (!result.ok) throw new Error(result.code);
      return result.profile;
    }, defaults());
    expect(addSoundboardUserTrack(tracked, clip("bgm", "d"))).toEqual({ ok: false, code: "slot-limit-reached" });
    const full = selectSoundboardBgmTrack(fillPads(tracked, 8), "sb-bgm-c");
    expect(normalizeSoundboardProfile(JSON.parse(JSON.stringify(full)))).toEqual(full);
  });

  it("SB-DOM-19 top-level profile keys stay clear of diagnosis names", () => {
    const keys = Object.keys(createDefaultStudioProfile());
    expect(keys).toContain("soundboard");
    for (const key of keys) {
      expect(key).not.toMatch(/diagnos|capabilit|deviceTier|benchmark|initialQuality/i);
    }
  });
});
