export const SOUNDBOARD_SCHEMA_VERSION = 1;
export const bgmPresets = {
  "bgm-lofi-drift": "Lo-fi Drift",
  "bgm-chip-hop": "Chip Hop",
  "bgm-ambient-calm": "Ambient Calm",
  "bgm-standby-groove": "Standby Groove"
};
export const sePresets = {
  "se-applause": "拍手",
  "se-chime": "チャイム",
  "se-confirm": "決定",
  "se-drumroll": "ドラムロール",
  "se-fanfare": "ファンファーレ",
  "se-buzzer": "ブザー",
  "se-correct": "正解",
  "se-whoosh": "風切り音"
};
export type SoundboardBuiltInBgmId = keyof typeof bgmPresets;
export type SoundboardBuiltInSeId = keyof typeof sePresets;
export type SoundboardBus = "bgm" | "se";
export interface SoundboardChannelProfile {
  volume: number;
  muted: boolean;
}
export interface SoundboardUserClip {
  id: string;
  label: string;
  durationMs: number;
  sampleRate: number;
  channels: 1 | 2;
  byteLength: number;
  checksum: string;
}
export interface SoundboardBgmProfile extends SoundboardChannelProfile {
  selectedTrackId: string;
  loop: boolean;
  fadeInMs: number;
  fadeOutMs: number;
  userTracks: SoundboardUserClip[];
}
export type SoundboardPadSource =
  { kind: "builtin"; presetId: SoundboardBuiltInSeId } | { kind: "user"; clip: SoundboardUserClip };
export interface SoundboardPadProfile {
  id: string;
  label: string;
  volume: number;
  source: SoundboardPadSource;
}
export interface SoundboardSeProfile extends SoundboardChannelProfile {
  pads: SoundboardPadProfile[];
}
export interface SoundboardProfile {
  schemaVersion: 1;
  bgm: SoundboardBgmProfile;
  se: SoundboardSeProfile;
  duckBgm: boolean;
}

export const soundboardLimits = {
  bgm: { count: 3, minMs: 1000, maxMs: 180000, bytes: 64 * 1024 * 1024 },
  se: { count: 8, minMs: 50, maxMs: 10000, bytes: 8 * 1024 * 1024 }
};
export const soundboardRates = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000];
const defaultVolumes = { bgm: 0.3, se: 0.8 };
const seIds = Object.keys(sePresets) as SoundboardBuiltInSeId[];
export const isBuiltin = (id: string): id is SoundboardBuiltInBgmId | SoundboardBuiltInSeId =>
  Object.prototype.hasOwnProperty.call(bgmPresets, id) || Object.prototype.hasOwnProperty.call(sePresets, id);
export const isUserClipId = (id: string) => /^sb-(bgm|se)-[a-z0-9-]{1,48}$/.test(id);
export const padClipId = (padId: string) => padId.replace(/^pad-user-/, "sb-se-").replace(/^pad-/, "");
export const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
export const bounded = (value: unknown, fallback: number, min = 0, max = 1) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

function label(value: unknown, index: number) {
  const text = typeof value === "string" ? value.split(/[\\/]/).pop()! : "";
  // Keep a normalized label stable when a persisted profile is loaded again.
  const clean = text
    .replace(/\.[^.]*$/, "")
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\u200e\u200f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\./g, "·");
  return [...clean].slice(0, 24).join("").trim() || `カスタム音声 ${index}`;
}

function userClip(input: unknown, kind: SoundboardBus, index: number): SoundboardUserClip | null {
  const { id, label: name, durationMs, sampleRate, channels, byteLength, checksum } = asRecord(input);
  const { minMs, maxMs } = soundboardLimits[kind];
  if (
    typeof id !== "string" ||
    !isUserClipId(id) ||
    !id.startsWith(`sb-${kind}-`) ||
    (channels !== 1 && channels !== 2) ||
    typeof sampleRate !== "number" ||
    !soundboardRates.includes(sampleRate) ||
    typeof durationMs !== "number" ||
    !(durationMs >= minMs && durationMs <= maxMs) ||
    typeof byteLength !== "number" ||
    !Number.isSafeInteger(byteLength) ||
    byteLength <= 0 ||
    byteLength % 2 ||
    typeof checksum !== "string" ||
    !/^[0-9a-f]{8}$/.test(checksum)
  )
    return null;
  return { id, label: label(name, index), durationMs, sampleRate, channels, byteLength, checksum };
}

export function normalizeSoundboardProfile(input: unknown): SoundboardProfile {
  const raw = asRecord(input);
  const bgm = asRecord(raw.bgm);
  const se = asRecord(raw.se);
  const userTracks: SoundboardUserClip[] = [];
  for (const value of list(bgm.userTracks)) {
    const clip = userClip(value, "bgm", userTracks.length + 1);
    if (clip && !userTracks.some((t) => t.id === clip.id)) userTracks.push(clip);
    if (userTracks.length === soundboardLimits.bgm.count) break;
  }
  const selected = bgm.selectedTrackId;
  const selectedTrackId =
    typeof selected === "string" &&
    (Object.prototype.hasOwnProperty.call(bgmPresets, selected) || userTracks.some((t) => t.id === selected))
      ? selected
      : "bgm-lofi-drift";
  const volumes = new Map<string, number>();
  const users: SoundboardPadProfile[] = [];
  for (const value of list(se.pads)) {
    const pad = asRecord(value);
    const source = asRecord(pad.source);
    const volume = bounded(pad.volume, 1);
    if (source.kind === "builtin" && typeof source.presetId === "string" && !volumes.has(source.presetId)) {
      volumes.set(source.presetId, volume);
    }
    if (source.kind !== "user" || users.length >= soundboardLimits.se.count) continue;
    const index = users.length + 1;
    const clip = userClip(source.clip, "se", index);
    if (!clip || typeof pad.id !== "string" || padClipId(pad.id) !== clip.id || !pad.id.startsWith("pad-user-"))
      continue;
    if (!users.some((p) => p.id === pad.id)) {
      users.push({ id: pad.id, label: label(pad.label, index), volume, source: { kind: "user", clip } });
    }
  }
  const pads = seIds.map<SoundboardPadProfile>((presetId) => ({
    id: `pad-${presetId}`,
    label: sePresets[presetId],
    source: { kind: "builtin", presetId },
    volume: volumes.get(presetId) ?? 1
  }));
  return {
    schemaVersion: SOUNDBOARD_SCHEMA_VERSION,
    bgm: {
      selectedTrackId,
      userTracks,
      volume: bounded(bgm.volume, defaultVolumes.bgm),
      muted: bgm.muted === true,
      loop: bgm.loop !== false,
      fadeInMs: Math.round(bounded(bgm.fadeInMs, 800, 0, 5000)),
      fadeOutMs: Math.round(bounded(bgm.fadeOutMs, 1200, 0, 5000))
    },
    se: { volume: bounded(se.volume, defaultVolumes.se), muted: se.muted === true, pads: pads.concat(users) },
    duckBgm: raw.duckBgm !== false
  };
}

export const updateSoundboardBgm = (p: SoundboardProfile, patch: Partial<SoundboardBgmProfile>) =>
  normalizeSoundboardProfile({ ...p, bgm: { ...p.bgm, ...patch } });
export const selectSoundboardBgmTrack = (p: SoundboardProfile, selectedTrackId: string) =>
  updateSoundboardBgm(p, { selectedTrackId });
export const updateSoundboardSe = (p: SoundboardProfile, patch: Partial<SoundboardSeProfile>) =>
  normalizeSoundboardProfile({ ...p, se: { ...p.se, ...patch } });
export const updateSoundboardPadVolume = (p: SoundboardProfile, id: string, volume: number) =>
  updateSoundboardSe(p, { pads: p.se.pads.map((pad) => (pad.id === id ? { ...pad, volume } : pad)) });
export const renameSoundboardPad = (p: SoundboardProfile, id: string, label: string) =>
  updateSoundboardSe(p, { pads: p.se.pads.map((pad) => (pad.id === id ? { ...pad, label } : pad)) });
export const removeSoundboardUserPad = (p: SoundboardProfile, id: string) =>
  updateSoundboardSe(p, { pads: p.se.pads.filter((pad) => pad.source.kind !== "user" || pad.id !== id) });
export const removeSoundboardUserTrack = (p: SoundboardProfile, id: string) =>
  updateSoundboardBgm(p, { userTracks: p.bgm.userTracks.filter((track) => track.id !== id) });
export const unmuteSoundboardChannel = (p: SoundboardProfile, bus: SoundboardBus): SoundboardProfile => ({
  ...p,
  [bus]: { ...p[bus], muted: false, volume: p[bus].volume || defaultVolumes[bus] }
});

type AddResult =
  { ok: true; profile: SoundboardProfile } | { ok: false; code: "slot-limit-reached" | "invalid-clip" };
export function addSoundboardUserPad(p: SoundboardProfile, clip: SoundboardUserClip): AddResult {
  const pads = p.se.pads;
  if (pads.length >= seIds.length + soundboardLimits.se.count) return { ok: false, code: "slot-limit-reached" };
  if (!userClip(clip, "se", 1)) return { ok: false, code: "invalid-clip" };
  const id = clip.id.replace(/^sb-se-/, "pad-user-");
  const profile = updateSoundboardSe(p, {
    pads: [...pads, { id, label: clip.label, volume: 1, source: { kind: "user", clip } }]
  });
  return profile.se.pads.length > pads.length ? { ok: true, profile } : { ok: false, code: "invalid-clip" };
}
export function addSoundboardUserTrack(p: SoundboardProfile, clip: SoundboardUserClip): AddResult {
  const tracks = p.bgm.userTracks;
  if (tracks.length >= soundboardLimits.bgm.count) return { ok: false, code: "slot-limit-reached" };
  const profile = updateSoundboardBgm(p, { userTracks: [...tracks, clip] });
  return profile.bgm.userTracks.length > tracks.length ? { ok: true, profile } : { ok: false, code: "invalid-clip" };
}
