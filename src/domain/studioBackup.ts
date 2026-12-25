import {
  createDestinationFromPreset, defaultAvatarProfile, defaultDestinationPreset, defaultPlatformPublishingSettings,
  getCustomDestinationPreset, getDestinationPreset, inferStreamProtocol, normalizeStudioProfile,
  type PlatformPublishingSettings, type StudioProfile
} from "./profiles";
import {
  normalizeSceneCollection, privacyShieldSceneId, selectActiveScene, stripTransientSceneCollectionRuntime,
  type SceneCollection, type SceneSource
} from "./scene";
import { isUserClipId, normalizeSoundboardProfile } from "./soundboard";
import { redactSensitiveText } from "./sensitiveText";
import { redactSecretsFromPersistedValue } from "./persistencePrivacy";

export const studioBackupFormat = "mobile-live-caster.studio-backup";
export const studioBackupSchemaVersion = 1;
export const studioBackupLimits = {
  maxChars: 524_288,
  maxScenes: 64,
  maxSourcesPerScene: 128,
  maxStrippedAssetRefs: 1024,
  maxDepth: 64
} as const;
export const studioBackupSecretMinLength = 8;
export const studioBackupChecksumPattern = /^fnv1a32-[0-9a-f]{8}$/;
export const studioBackupLocalPathMarker = "[local path removed]";

export type StudioBackupStrippedAssetRef =
  | { type: "source"; sceneId: string; sourceId: string }
  | { type: "avatar" }
  | { type: "clip"; clipId: string };

export interface StudioBackupEnvelope {
  format: typeof studioBackupFormat;
  schemaVersion: 1;
  exportedAt: string;
  strippedLocalAssets: StudioBackupStrippedAssetRef[];
  sceneCollection: SceneCollection;
  profile: StudioProfile;
  checksum: string;
}

export type StudioBackupErrorCode =
  | "not-a-string" | "empty" | "too-large" | "invalid-json" | "invalid-structure"
  | "unsafe-key" | "unknown-format" | "unsupported-version" | "missing-field"
  | "checksum-mismatch" | "too-many-items" | "no-usable-scene" | "export-too-large";

export type StudioBackupExportResult =
  | { ok: true; envelope: StudioBackupEnvelope; json: string; fileName: string; strippedLocalAssetCount: number }
  | { ok: false; code: "export-too-large" | "too-many-items"; message: string };

export interface ParsedStudioBackup {
  exportedAt: string;
  sceneCollection: SceneCollection;
  profile: StudioProfile;
  strippedLocalAssets: StudioBackupStrippedAssetRef[];
}

export type StudioBackupParseResult =
  | { ok: true; backup: ParsedStudioBackup }
  | { ok: false; code: StudioBackupErrorCode; message: string };

export type StudioBackupImportWarning =
  | "destination-changed" | "stream-key-cleared" | "auto-post-disabled" | "local-assets-unresolved";

export interface StudioBackupImportPreview {
  exportedAt: string;
  sceneCount: number;
  sourceCount: number;
  activeSceneName: string;
  destinationName: string;
  destinationServerHost: string;
  qualityName: string;
  qualityResolution: string;
  qualityFps: number;
  strippedLocalAssetCount: number;
  relinkedLocalAssetCount: number;
  unresolvedLocalAssetCount: number;
  streamKeyPreserved: boolean;
  warnings: StudioBackupImportWarning[];
}

export interface StudioBackupState { sceneCollection: SceneCollection; profile: StudioProfile; }

export interface StudioBackupApplyResult {
  sceneCollection: SceneCollection;
  profile: StudioProfile;
  undoSnapshot: StudioBackupState;
  preview: StudioBackupImportPreview;
}

export const studioBackupErrorMessages: Record<StudioBackupErrorCode, string> = {
  "not-a-string": "バックアップのデータ形式が正しくありません。",
  "empty": "バックアップ JSON が入力されていません。",
  "too-large": "バックアップが大きすぎます（上限 512 KiB）。",
  "invalid-json": "JSON として読み取れません。バックアップ全体を貼り付けたか確認してください。",
  "invalid-structure": "バックアップの構造が正しくありません。",
  "unsafe-key": "安全でないキーが含まれているため読み込めません。",
  "unknown-format": "MobileLiveCaster のスタジオ設定バックアップではありません。",
  "unsupported-version": "このバージョンのバックアップには対応していません。アプリを更新してください。",
  "missing-field": "バックアップに必要な項目が不足しています。",
  "checksum-mismatch": "バックアップが破損しているか編集されています（チェックサム不一致）。",
  "too-many-items": "シーンまたはソースの数が上限を超えています。",
  "no-usable-scene": "復元できるシーンがありません。",
  "export-too-large": "バックアップが大きすぎるため書き出せません（上限 512 KiB）。"
};

export const studioBackupExcludedPlatformPublishingKeys: readonly (keyof PlatformPublishingSettings)[] = [
  "youtubeStreamId",
  "youtubeBroadcastId",
  "youtubeBroadcastBoundStreamId",
  "youtubeLiveChatId",
  "youtubeBroadcastStatus",
  "youtubeBroadcastPrivacyStatus",
  "youtubeStreamStatus",
  "youtubeStreamHealthStatus",
  "youtubeStreamHealthIssues",
  "youtubeStatusCheckedAt",
  "twitchChannelTitle",
  "twitchChannelCategory",
  "twitchChannelCategoryId",
  "twitchChannelLanguage",
  "twitchLiveStatus",
  "twitchViewerCount",
  "twitchStartedAt",
  "twitchStatusCheckedAt"
];

const limits = studioBackupLimits;
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const failure = <C extends StudioBackupErrorCode>(code: C) =>
  ({ ok: false, code, message: studioBackupErrorMessages[code] } as const);

export function studioBackupFnv1a32(text: string) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return hash.toString(16).padStart(8, "0");
}

export function computeStudioBackupChecksum(payload: unknown) {
  const canonical = JSON.stringify(payload, (_, v) =>
    record(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
  return "fnv1a32-" + studioBackupFnv1a32(canonical);
}

export function createStudioBackupFileName(at: string) {
  return "mobile-live-caster-backup-" + at.slice(0, 19).replace(/[-:]/g, "").replace("T", "-") + ".json";
}

export function classifyStudioBackupAssetUri(value: unknown) {
  if (typeof value !== "string" || !value.trim()) return "empty";
  if (/^https?:\/\//i.test(value) && value.length <= 2048 && !/[\s\x00-\x1f\x7f-\x9f]/.test(value)
    && !/^https?:\/\/[^/?#]*@/i.test(value) && redactSensitiveText(value) === value) return "remote";
  return /^assets\/[A-Za-z0-9._/-]+$/.test(value) && !value.includes("..") ? "bundled" : "local";
}

function replaceSecrets(text: string, secrets: string[]) {
  for (const raw of secrets) {
    const secret = raw.trim();
    if (secret.length >= studioBackupSecretMinLength) text = text.split(secret).join("[redacted]");
  }
  return text;
}

function isIpv4(host: string) {
  return /^(?:\d{1,3}\.){3}\d{1,3}$/.test(host) && host.split(".").every(part => Number(part) <= 255);
}

function isIpv6(host: string) {
  let address = host.slice(1, -1);
  if (address.includes(".")) {
    const tail = address.lastIndexOf(":") + 1;
    if (!isIpv4(address.slice(tail))) return false;
    address = address.slice(0, tail) + "0:0";
  }
  const groups = address.split("::");
  const parts = groups.flatMap(group => group ? group.split(":") : []);
  return parts.every(part => /^[a-f0-9]{1,4}$/i.test(part))
    && (groups.length === 1 ? parts.length === 8 : groups.length === 2 && parts.length < 8);
}

function isBackupServerHost(host: string) {
  if (host.startsWith("[")) return isIpv6(host);
  const name = host.replace(/\.$/, "");
  if (/^[\d.]+$/.test(name)) return isIpv4(name);
  return name.length <= 253 && name.split(".").every(label =>
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
}

const unsafeBackupPath = /[\s\x00-\x1f\x7f-\x9f\\[\]<>"'\uD800-\uDFFF]/u;

export function sanitizeStudioBackupServerUrl(value: unknown, secrets: string[] = []) {
  if (typeof value !== "string" || value.length > 2048) return "";
  const input = value.trim();
  const parts = /^(rtmps?:\/\/)([^/?#]*)([^?#]*)/i.exec(input);
  if (!parts || /[\x00-\x1f\x7f-\x9f]/.test(input)) return "";
  const [, scheme, authority, pathname] = parts;
  const address = authority.slice(authority.lastIndexOf("@") + 1);
  const hostPort = /^(\[[a-f0-9:.]+\]|[a-z0-9.-]+)(?::(\d+))?$/i.exec(address);
  if (!hostPort) return "";
  const [, host, port] = hostPort;
  if (!isBackupServerHost(host) || (port !== undefined && Number(port) > 65535)) return "";
  const origin = scheme.toLowerCase() + host + (port === undefined ? "" : ":" + Number(port));
  const path = pathname.replace(/%7Bstream_key%7D/gi, "{stream_key}").replace(/\/+$/, "");
  const url = origin + path;
  const rawUrl = scheme + address + pathname;
  if (url.length > 512 || unsafeBackupPath.test(pathname) || replaceSecrets(rawUrl, secrets) !== rawUrl
    || replaceSecrets(url, secrets) !== url) return "";
  try {
    const decodedPath = decodeURIComponent(pathname);
    const decodedUrl = origin + decodedPath;
    if (unsafeBackupPath.test(decodedPath) || replaceSecrets(decodedUrl, secrets) !== decodedUrl) return "";
    // Keep RTMP publish-key detection without treating the real host as a phone number.
    const probe = "rtmp://host" + decodedPath.replace(/\/+$/, "");
    const safe = redactSensitiveText(probe);
    if (safe === probe) return url;
    // A publish URL can still supply a clean endpoint without its trailing key.
    const endpoint = path.match(/^(.*\/(?:app|live|live2))\//i)?.[1];
    return endpoint && safe === "rtmp://host" + decodeURIComponent(endpoint) + "/[redacted]"
      ? origin + endpoint : "";
  } catch {
    return "";
  }
}

const maxProfileRedactionLength = 8192;

function scrub(text: string, secrets: string[]) {
  const clean = replaceSecrets(text, secrets)
    .replace(/\b(?:(?:file|content|ph|assets-library):\/\/|blob:https?:\/\/|data:[a-z]+\/[a-z0-9.+-]+[;,])[^\s"'<>]*/gi,
      studioBackupLocalPathMarker)
    .replace(/(^|[\s"'(\[{=,;>])(?:\/(?:Users|home|var|private|data|storage|sdcard|mnt|Volumes|tmp)\/|[A-Za-z]:[\\/]|\\\\[^\s"'<>\\]+\\)[^\s"'<>]*/g,
      "$1" + studioBackupLocalPathMarker);
  let result = "";
  for (const char of clean) {
    const code = char.codePointAt(0)!;
    result += code >= 0xd800 && code <= 0xdfff ? "\ufffd" : char;
  }
  return result;
}

function mapStrings<T>(input: T, transform: (text: string) => string): T {
  function visit(v: unknown): unknown {
    if (typeof v === "string") return transform(v);
    if (Array.isArray(v)) return v.map(visit);
    if (record(v)) return Object.fromEntries(Object.entries(v).map(([k, value]) => [k, visit(value)]));
    return v;
  }
  return visit(input) as T;
}

function asset(source: SceneSource) {
  switch (source.kind) {
    case "pngtuber": return { key: "imageUri", uri: source.imageUri };
    case "live2d": return { key: "modelJsonUri", uri: source.modelJsonUri };
    case "vrm": return { key: "modelUri", uri: source.modelUri };
    case "image": return { key: "uri", uri: source.uri };
  }
}

function publishing(base: PlatformPublishingSettings, device: PlatformPublishingSettings) {
  return { ...base, ...Object.fromEntries(studioBackupExcludedPlatformPublishingKeys.map(k => [k, device[k]])) };
}

function destination(d: StudioProfile["destination"], secrets: string[]) {
  const preset = getDestinationPreset(d.presetId) ?? defaultDestinationPreset;
  if (preset.platform !== "custom") return createDestinationFromPreset(preset.id, "");
  const serverUrl = sanitizeStudioBackupServerUrl(d.serverUrl, secrets) || preset.serverUrl;
  const custom = getCustomDestinationPreset(inferStreamProtocol(serverUrl) ?? preset.protocol);
  return { ...createDestinationFromPreset(custom.id, ""), serverUrl };
}

function clipIds(board: StudioProfile["soundboard"]) {
  return [
    ...board.bgm.userTracks.map(t => t.id),
    ...board.se.pads.flatMap(p => p.source.kind === "user" ? [p.source.clip.id] : [])
  ];
}

type Ref = StudioBackupStrippedAssetRef;

function cleanProfile(raw: unknown, secrets: string[], refs: Ref[]) {
  const { destination: rawRoute, avatar: rawAvatar, ...rawSettings }: Partial<StudioProfile> = record(raw) ? raw : {};
  // Replace complete secrets before the profile normalizer can truncate a field.
  const settings = mapStrings(rawSettings, text => replaceSecrets(text, secrets));
  const { destination: route, avatar, ...p } = normalizeStudioProfile({
    ...settings, destination: rawRoute, avatar: rawAvatar
  });
  p.streamAnnouncement = { ...p.streamAnnouncement, discordWebhookUrl: "", autoPostEnabled: false };
  p.platformChat = { ...p.platformChat, youtubeLiveChatId: "" };
  p.platformPublishing = publishing(p.platformPublishing, defaultPlatformPublishingSettings);
  for (const clipId of clipIds(p.soundboard)) refs.push({ type: "clip", clipId });
  const { bgm, se } = p.soundboard;
  p.soundboard = normalizeSoundboardProfile({
    ...p.soundboard, bgm: { ...bgm, userTracks: [] },
    se: { ...se, pads: se.pads.filter(pad => pad.source.kind !== "user") }
  });
  const prepared = mapStrings(p, text =>
    text.length > maxProfileRedactionLength ? "[redacted]" : replaceSecrets(text, secrets));
  const safe = mapStrings(redactSecretsFromPersistedValue(prepared, []), text => scrub(text, secrets));
  const id = p.platformPublishing.twitchCategoryId;
  if (/^\d{1,20}$/.test(id)) safe.platformPublishing.twitchCategoryId = id;
  const profile = normalizeStudioProfile(safe);
  profile.destination = destination(route, secrets);
  const fallback = defaultAvatarProfile;
  const field = (key: "id" | "name" | "defaultExpression") => {
    const value = (typeof avatar[key] === "string" && avatar[key].trim()) || fallback[key];
    if (value.length > maxProfileRedactionLength) return "[redacted]";
    const redacted = redactSecretsFromPersistedValue(replaceSecrets(value, secrets));
    const normalized = scrub(redacted, secrets).trim().slice(0, 80).trimEnd().replace(/[\uD800-\uDBFF]$/u, "\ufffd");
    // Truncation can turn a partial token into a match, such as an email ending at the new boundary.
    return scrub(redactSecretsFromPersistedValue(normalized), []) === normalized ? normalized : "[redacted]";
  };
  const assetPath = typeof avatar.assetPath === "string" ? avatar.assetPath : fallback.assetPath;
  const assetKind = classifyStudioBackupAssetUri(assetPath);
  // Check the original URI for secrets before accepting it, then keep it out of free-text redaction.
  const stripAsset = assetKind === "local" || assetPath.length > maxProfileRedactionLength
    || scrub(assetPath, secrets) !== assetPath
    || (assetKind === "bundled" && redactSensitiveText(assetPath) !== assetPath);
  if (stripAsset) refs.push({ type: "avatar" });
  profile.avatar = {
    id: field("id"), name: field("name"), defaultExpression: field("defaultExpression"),
    mode: avatar.mode === "pngtuber" || avatar.mode === "live2d" ? avatar.mode : fallback.mode,
    scale: Number.isFinite(avatar.scale) ? avatar.scale : 1,
    assetPath: stripAsset ? fallback.assetPath : assetPath
  };
  profile.platformPublishing = publishing(profile.platformPublishing, defaultPlatformPublishingSettings);
  return profile;
}

function sanitize(collection: SceneCollection, raw: unknown, secrets: string[], refs: Ref[]) {
  const original = stripTransientSceneCollectionRuntime(collection);
  const clean = mapStrings(original, text => scrub(text, secrets));
  clean.scenes.forEach((scene, i) => {
    scene.sources.forEach((source, j) => {
      const link = asset(original.scenes[i].sources[j]);
      if (!link) return;
      const local = classifyStudioBackupAssetUri(link.uri) === "local" || replaceSecrets(link.uri, secrets) !== link.uri;
      if (local) refs.push({ type: "source", sceneId: scene.id, sourceId: source.id });
      Object.assign(source, { [link.key]: local ? "" : link.uri });
    });
  });
  const sceneCollection = normalizeSceneCollection(clean);
  const profile = cleanProfile(raw, secrets, refs);
  const unique = new Map(refs.map(ref => [JSON.stringify(ref, Object.keys(ref).sort()), ref]));
  return { strippedLocalAssets: [...unique.values()], sceneCollection, profile };
}

const tooMany = (scenes: { sources: unknown[] }[]) =>
  scenes.length > limits.maxScenes || scenes.some(s => s.sources.length > limits.maxSourcesPerScene);

export function createStudioBackup({ sceneCollection, profile, now }: StudioBackupState & { now: number }): StudioBackupExportResult {
  if (tooMany(sceneCollection.scenes)) return failure("too-many-items");
  if (sceneCollection.scenes.some(scene => scene.sources.some(source =>
    source.kind === "text" && source.text.length > limits.maxChars))) return failure("export-too-large");
  const clean = sanitize(sceneCollection, profile, [profile.destination.streamKey, profile.streamAnnouncement.discordWebhookUrl], []);
  if (clean.strippedLocalAssets.length > limits.maxStrippedAssetRefs) return failure("too-many-items");
  const exportedAt = new Date(now).toISOString();
  const payload = { format: studioBackupFormat, schemaVersion: studioBackupSchemaVersion, exportedAt, ...clean } as const;
  const envelope = { ...payload, checksum: computeStudioBackupChecksum(payload) };
  const json = JSON.stringify(envelope);
  if (json.length > limits.maxChars) return failure("export-too-large");
  return { ok: true, envelope, json, fileName: createStudioBackupFileName(exportedAt),
    strippedLocalAssetCount: clean.strippedLocalAssets.length };
}

// Inspect iteratively before recursive canonicalization, even for deeply nested untrusted JSON.
function checkTree(root: object) {
  const stack = [{ value: root, depth: 1 }];
  let deep = false;
  while (stack.length) {
    const { value, depth } = stack.pop()!;
    if (depth > limits.maxDepth) deep = true;
    for (const [key, child] of Object.entries(value)) {
      if (key === "__proto__" || key === "prototype" || key === "constructor") return "unsafe-key";
      if (child && typeof child === "object") stack.push({ value: child, depth: depth + 1 });
    }
  }
  return deep ? "invalid-structure" : null;
}

function validRef(v: unknown): v is Ref {
  if (!record(v)) return false;
  const count = Object.keys(v).length;
  const id = (s: unknown) => typeof s === "string" && s.length > 0 && s.length <= 200;
  if (v.type === "avatar") return count === 1;
  if (v.type === "clip") return count === 2 && typeof v.clipId === "string" && isUserClipId(v.clipId);
  return v.type === "source" && count === 3 && id(v.sceneId) && id(v.sourceId);
}

function validTime(v: unknown): v is string {
  return typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)
    && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
}

export function parseStudioBackup(input: unknown, options?: { secrets?: string[] }): StudioBackupParseResult {
  if (typeof input !== "string") return failure("not-a-string");
  if (input.length > limits.maxChars) return failure("too-large");
  const text = input.trim();
  if (!text) return failure("empty");
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return failure("invalid-json");
  }
  if (!record(data)) return failure("invalid-structure");
  const issue = checkTree(data);
  if (issue) return failure(issue);
  if (data.format !== studioBackupFormat) return failure("unknown-format");
  if (data.schemaVersion !== studioBackupSchemaVersion) return failure("unsupported-version");
  const { checksum, ...payload } = data;
  const { exportedAt, strippedLocalAssets: refs, sceneCollection: collection, profile } = payload;
  if (!validTime(exportedAt) || !Array.isArray(refs) || !record(collection) || !record(profile)
    || typeof checksum !== "string" || !studioBackupChecksumPattern.test(checksum)) return failure("missing-field");
  if (Object.keys(data).length !== 7) return failure("invalid-structure");
  if (computeStudioBackupChecksum(payload) !== checksum) return failure("checksum-mismatch");
  const scenes = collection.scenes;
  if (!Array.isArray(scenes) || !scenes.length || scenes.some(s => !record(s) || !Array.isArray(s.sources)))
    return failure("invalid-structure");
  if (tooMany(scenes) || refs.length > limits.maxStrippedAssetRefs) return failure("too-many-items");
  if (!refs.every(validRef)) return failure("invalid-structure");
  try {
    const clean = sanitize(normalizeSceneCollection(collection), profile, options?.secrets ?? [], refs);
    if (clean.strippedLocalAssets.length > limits.maxStrippedAssetRefs) return failure("too-many-items");
    const usable = clean.sceneCollection.scenes.filter(s =>
      s.id !== privacyShieldSceneId && s.name.trim().toLowerCase() !== "privacy shield");
    if (!usable.length) return failure("no-usable-scene");
    if (!usable.some(s => s.id === clean.sceneCollection.activeSceneId)) clean.sceneCollection.activeSceneId = usable[0].id;
    return { ok: true, backup: { exportedAt, ...clean } };
  } catch {
    return failure("invalid-structure");
  }
}

export function applyStudioBackupImport(backup: ParsedStudioBackup, current: StudioBackupState): StudioBackupApplyResult {
  const { profile: base, strippedLocalAssets: refs } = backup;
  const { profile: cur } = current;
  const route = base.destination;
  const backupUrl = sanitizeStudioBackupServerUrl(route.serverUrl).toLowerCase();
  const currentUrl = sanitizeStudioBackupServerUrl(cur.destination.serverUrl).toLowerCase();
  const sameRoute = route.platform !== "custom" ? route.presetId === cur.destination.presetId :
    cur.destination.platform === "custom" && route.protocol === cur.destination.protocol &&
    backupUrl.length > 0 && currentUrl.length > 0 && backupUrl === currentUrl;
  const announcement = cur.streamAnnouncement;
  const changedTemplate = announcement.template !== base.streamAnnouncement.template;
  const useAvatar = refs.some(r => r.type === "avatar") && classifyStudioBackupAssetUri(cur.avatar.assetPath) === "local";
  const { bgm, se } = base.soundboard;
  const profile: StudioProfile = {
    ...base,
    destination: { ...route, streamKey: sameRoute ? cur.destination.streamKey : "" },
    streamAnnouncement: {
      ...base.streamAnnouncement, discordWebhookUrl: announcement.discordWebhookUrl,
      autoPostEnabled: announcement.autoPostEnabled && !changedTemplate
    },
    platformPublishing: publishing(base.platformPublishing, cur.platformPublishing),
    platformChat: { ...base.platformChat, youtubeLiveChatId: cur.platformChat.youtubeLiveChatId },
    avatar: useAvatar ? { ...base.avatar, assetPath: cur.avatar.assetPath } : base.avatar,
    soundboard: normalizeSoundboardProfile({
      ...base.soundboard, bgm: { ...bgm, userTracks: cur.soundboard.bgm.userTracks },
      se: { ...se, pads: [...se.pads, ...cur.soundboard.se.pads.filter(p => p.source.kind === "user")] }
    })
  };
  const clips = new Set(clipIds(cur.soundboard));
  let resolved = Number(useAvatar) + refs.filter(r => r.type === "clip" && clips.has(r.clipId)).length;
  const scenes = backup.sceneCollection.scenes.map(scene => {
    const previous = current.sceneCollection.scenes.find(s => s.id === scene.id);
    if (!previous) return scene;
    const sources = scene.sources.map(source => {
      const link = asset(source);
      if (!link || link.uri || !refs.some(r => r.type === "source" && r.sceneId === scene.id && r.sourceId === source.id))
        return source;
      const match = previous.sources.find(s => s.id === source.id && s.kind === source.kind);
      const uri = match && asset(match)?.uri;
      if (!uri) return source;
      resolved++;
      return { ...source, [link.key]: uri };
    });
    return { ...scene, sources };
  });
  const sceneCollection = { ...backup.sceneCollection, scenes };
  const unresolved = refs.length - resolved;
  const warnings: StudioBackupImportWarning[] = [];
  if (!sameRoute) warnings.push("destination-changed");
  if (!sameRoute && cur.destination.streamKey) warnings.push("stream-key-cleared");
  if (announcement.autoPostEnabled && changedTemplate) warnings.push("auto-post-disabled");
  if (unresolved) warnings.push("local-assets-unresolved");
  const q = profile.quality;
  return {
    sceneCollection, profile, undoSnapshot: current,
    preview: {
      exportedAt: backup.exportedAt, sceneCount: scenes.length,
      sourceCount: scenes.reduce((sum, scene) => sum + scene.sources.length, 0),
      activeSceneName: selectActiveScene(sceneCollection).name, destinationName: route.name,
      destinationServerHost: route.platform === "custom" ? (route.serverUrl.split("/")[2] ?? "") : "",
      qualityName: q.name, qualityResolution: q.width + "x" + q.height, qualityFps: q.fps,
      strippedLocalAssetCount: refs.length, relinkedLocalAssetCount: resolved, unresolvedLocalAssetCount: unresolved,
      streamKeyPreserved: !!profile.destination.streamKey, warnings
    }
  };
}

export function createStudioBackupImportPreview(backup: ParsedStudioBackup, current: StudioBackupState) {
  return applyStudioBackupImport(backup, current).preview;
}
