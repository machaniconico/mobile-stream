// S7 independent acceptance tests (Feature 5 SPEC §6.1). Locked before implementation.
import { describe, expect, it } from "vitest";
import { createDefaultStudioProfile } from "./profiles";
import { createDefaultScene } from "./scene";
import {
  applyStudioBackupImport,
  classifyStudioBackupAssetUri,
  computeStudioBackupChecksum,
  createStudioBackup,
  createStudioBackupFileName,
  createStudioBackupImportPreview,
  parseStudioBackup,
  sanitizeStudioBackupServerUrl,
  studioBackupErrorMessages,
  studioBackupExcludedPlatformPublishingKeys,
  studioBackupFnv1a32
} from "./studioBackup";

// @ts-ignore -- 既存 domain export を定義ファイルに依存せず名前で解決する (Vite の import.meta.glob)
const domainModules = import.meta.glob(["./*.ts", "!./*.test.ts"], { eager: true }) as Record<string, Record<string, unknown>>;
const pick = <T = any>(name: string): T => {
  for (const module of Object.values(domainModules)) {
    if (name in module) return module[name] as T;
  }
  throw new Error(`domain export not found: ${name}`);
};
const createDefaultSceneCollection = pick("createDefaultSceneCollection");
const stripTransientSceneCollectionRuntime = pick("stripTransientSceneCollectionRuntime");
const normalizeSceneCollection = pick("normalizeSceneCollection");
const normalizeStudioProfile = pick("normalizeStudioProfile");
const normalizeSoundboardProfile = pick("normalizeSoundboardProfile");
const createSource = pick("createSource");
const createSceneFromTemplate = pick("createSceneFromTemplate");
const createDestinationFromPreset = pick("createDestinationFromPreset");
const applyDestinationPreset = pick("applyDestinationPreset");

const STREAM_KEY = ["abcd", "efgh", "ijkl", "mnop", "qrst"].join("-");
const WEBHOOK_TOKEN = ["abcdefghij", "klmnopqrst", "uvwxyzABCD", "EFGHIJ", "0123456789"].join("");
const WEBHOOK = "https://discord.com/api/webhooks/" + "123456789" + "012345678" + "/" + WEBHOOK_TOKEN;
const NOW = Date.UTC(2026, 11, 25, 3, 4, 5, 678);
const SHIELD_ID = "scene-privacy-shield";
const LOCAL_URIS = [
  "file:///Users/alice/a.png", "content://media/external/images/1",
  "/Users/alice/Pictures/a.png", "/var/mobile/Containers/Data/x.vrm",
  "C:\\Users\\alice\\a.png", "/storage/emulated/0/DCIM/a.png",
  "/data/user/0/com.app/files/a.png", "blob:https://example.com/uuid",
  "data:image/png;base64,AAAA", "../secret/a.png", "Documents/a.png"
];
const PROFILE_KEYS = [
  "destination", "quality", "customQualityPresets", "androidPublisherMode", "avatar", "micEffects",
  "soundboard", "broadcastMixer", "faceTracking", "platformChat", "platformPublishing", "streamAnnouncement"
];

const defaults = (): any => ({
  sceneCollection: createDefaultSceneCollection(),
  profile: createDefaultStudioProfile()
});
const withSecrets = (profile: any): any => ({
  ...profile,
  destination: { ...profile.destination, streamKey: STREAM_KEY },
  streamAnnouncement: { ...profile.streamAnnouncement, discordWebhookUrl: WEBHOOK, autoPostEnabled: true }
});
const source = (kind: string, id: string, patch: Record<string, unknown> = {}): any => ({
  ...createSource(kind), id, ...patch
});
const addSources = (collection: any, sources: any[], sceneId: string = collection.activeSceneId): any => {
  const next = structuredClone(collection);
  const scene = next.scenes.find((candidate: any) => candidate.id === sceneId);
  expect(scene, sceneId).toBeDefined();
  scene.sources.push(...sources);
  return next;
};
const findSource = (collection: any, id: string): any =>
  collection.scenes.flatMap((scene: any) => scene.sources).find((candidate: any) => candidate.id === id);
const extraScenes = (collection: any, count: number): any[] =>
  Array.from({ length: count }, (_, index) => ({
    ...structuredClone(collection.scenes[0]), id: `scene-extra-${index}`, name: `Extra ${index}`, sources: []
  }));

const exportOf = (state: any): any => {
  const result = createStudioBackup({ ...state, now: NOW }) as any;
  expect(result.ok).toBe(true);
  return result;
};
const goodExport = () => exportOf(defaults());
const reseal = (envelope: any): string => {
  const { checksum: _checksum, ...payload } = envelope;
  return JSON.stringify({ ...payload, checksum: computeStudioBackupChecksum(payload) });
};
const mutated = (mutate: (envelope: any) => void): string => {
  const envelope = structuredClone(goodExport().envelope);
  mutate(envelope);
  return reseal(envelope);
};
const parse = (input: unknown, options?: { secrets?: string[] }): any => parseStudioBackup(input, options);
const parsedOk = (input: string, options?: { secrets?: string[] }): any => {
  const result = parse(input, options);
  expect(result.ok, result.code).toBe(true);
  return result.backup;
};
const backupOf = (state: any): any => parsedOk(exportOf(state).json);

const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value as Record<string, unknown>).forEach(deepFreeze);
  }
  return value;
};

/** 既定 soundboard から対象キーの位置を探す（SPEC がキーの階層を明記しない項目用）。 */
const keyPath = (value: any, key: string, path: string[] = []): string[] | null => {
  if (!value || typeof value !== "object") return null;
  if (Object.hasOwn(value, key)) return [...path, key];
  for (const [name, child] of Object.entries(value)) {
    const found = keyPath(child, key, [...path, name]);
    if (found) return found;
  }
  return null;
};
const getAt = (value: any, path: string[]) => path.reduce((node, key) => node[key], value);
const setAt = (value: any, path: string[], next: unknown) => {
  getAt(value, path.slice(0, -1))[path[path.length - 1]] = next;
};

const userClipFields = (clipId: string) => ({
  id: clipId, label: clipId, durationMs: 1000, sampleRate: 44100, channels: 2, byteLength: 1024, checksum: "0123abcd"
});
/** ユーザートラックとユーザーパッドを持つ soundboard。正規化で残ることを前提条件として確認する。 */
const soundboardWith = (bgmClipIds: string[], pads: Array<{ id: string; clipId: string }>): any => {
  const base = structuredClone((createDefaultStudioProfile() as any).soundboard);
  base.bgm.userTracks = bgmClipIds.map(userClipFields);
  base.se.pads = [
    ...base.se.pads,
    ...pads.map(({ id, clipId }) => ({
      ...structuredClone(base.se.pads[0]), id, label: id,
      source: { kind: "user", clip: userClipFields(clipId) }
    }))
  ];
  const normalized = normalizeSoundboardProfile(base);
  expect(normalized.bgm.userTracks, "fixture: user bgm tracks").toHaveLength(bgmClipIds.length);
  expect(normalized.se.pads.filter((pad: any) => pad.source.kind === "user"), "fixture: user pads")
    .toHaveLength(pads.length);
  return normalized;
};

/** 正規化を通過する layered-rig ソースを組み立てる。 */
const layeredRigSource = (): any => {
  const hex = "0123456789abcdef".repeat(4);
  const hashes = [hex, `sha256-${hex}`, `sha256:${hex}`];
  const ids = ["layered-rig-fixture", `rig-${hex.slice(0, 16)}`, hex];
  for (const packageId of ids) {
    for (const packageHash of hashes) {
      const candidate = source("layered-rig", "source-rig", { packageId, packageHash });
      const normalized = findSource(
        normalizeSceneCollection(addSources(createDefaultSceneCollection(), [candidate])), "source-rig"
      );
      if (normalized?.packageId === packageId && normalized?.packageHash === packageHash) return candidate;
    }
  }
  throw new Error("fixture: no valid layered-rig packageId/packageHash candidate");
};

interface FailureCase { id: string; input: unknown; code: string }

/** SB-DOM-31〜44 の全失敗入力。 */
const failureCases = (): FailureCase[] => {
  const good = goodExport();
  const clone = (): any => structuredClone(good.envelope);
  const make = (mutate: (envelope: any) => void) => mutated(mutate);
  const cases: FailureCase[] = [];
  const add = (id: string, code: string, ...inputs: unknown[]) =>
    inputs.forEach((input) => cases.push({ id, code, input }));

  add("31", "not-a-string", undefined, null, 123, {}, good.envelope);
  add("32", "empty", "", "   \n", "\uFEFF");
  add("33", "too-large", "a".repeat(524_289));
  add("33", "invalid-json", "a".repeat(524_288));
  add("34", "invalid-json", "{", good.json.slice(0, -1), "undefined");
  add("35", "invalid-structure", "[]", "null", "42", "\"x\"");
  add("36", "unknown-format", "{}",
    make((e) => { e.format = "other.app"; }),
    make((e) => { delete e.format; }));
  add("37", "unsupported-version",
    make((e) => { e.schemaVersion = 2; }),
    make((e) => { e.schemaVersion = 0; }),
    make((e) => { e.schemaVersion = "1"; }),
    make((e) => { delete e.schemaVersion; }));

  const noChecksum = clone();
  delete noChecksum.checksum;
  add("38", "missing-field",
    make((e) => { delete e.exportedAt; }),
    make((e) => { delete e.strippedLocalAssets; }),
    make((e) => { delete e.sceneCollection; }),
    make((e) => { delete e.profile; }),
    JSON.stringify(noChecksum),
    make((e) => { e.exportedAt = "2026-12-25"; }),
    make((e) => { e.exportedAt = "2026-13-45T00:00:00.000Z"; }),
    make((e) => { e.profile = []; }),
    make((e) => { e.sceneCollection = null; }),
    JSON.stringify({ ...clone(), checksum: "abc" }));
  add("39", "invalid-structure", make((e) => { e.extra = 1; }));

  const renamed = clone();
  renamed.sceneCollection.scenes[0].name = `${renamed.sceneCollection.scenes[0].name}x`;
  const rekeyed = clone();
  rekeyed.profile.destination.streamKey = STREAM_KEY;
  add("40", "checksum-mismatch",
    JSON.stringify(renamed),
    JSON.stringify({ ...clone(), checksum: "fnv1a32-00000000" }),
    JSON.stringify(rekeyed));

  const inject = (needle: string, replacement: string) => {
    expect(good.json).toContain(needle);
    return good.json.replace(needle, replacement);
  };
  add("41", "unsafe-key",
    inject('"profile":{', '"profile":{"__proto__":{"polluted":true},'),
    inject('"sceneCollection":{', '"sceneCollection":{"constructor":{"polluted":true},'),
    inject('"sources":[{', '"sources":[{"prototype":{"polluted":true},'));

  add("42", "invalid-structure",
    make((e) => { e.sceneCollection.scenes = []; }),
    make((e) => { e.sceneCollection.scenes = "x"; }),
    make((e) => { e.sceneCollection.scenes = [1]; }),
    make((e) => { e.sceneCollection.scenes[0].sources = "x"; }));
  add("42", "too-many-items",
    make((e) => {
      e.sceneCollection.scenes.push(...extraScenes(e.sceneCollection, 65 - e.sceneCollection.scenes.length));
    }),
    make((e) => {
      e.sceneCollection.scenes[0].sources = Array.from({ length: 129 }, (_, i) => source("text", `source-many-${i}`));
    }),
    make((e) => {
      e.strippedLocalAssets = Array.from({ length: 1025 }, (_, i) => ({ type: "source", sceneId: "s", sourceId: `a${i}` }));
    }));
  add("42", "invalid-structure", make((e) => {
    let nested: unknown = 0;
    for (let depth = 0; depth < 65; depth += 1) nested = [nested];
    e.sceneCollection.scenes[0].sources[0].nested = nested;
  }));

  add("43", "invalid-structure",
    make((e) => { e.strippedLocalAssets = [{ type: "x" }]; }),
    make((e) => { e.strippedLocalAssets = [{ type: "source", sceneId: "", sourceId: "a" }]; }),
    make((e) => { e.strippedLocalAssets = [{ type: "clip", clipId: "../etc" }]; }),
    make((e) => { e.strippedLocalAssets = [{ type: "avatar", extra: 1 }]; }));
  add("44", "invalid-structure", make((e) => { e.sceneCollection = createDefaultScene(); }));
  return cases;
};
const expectCases = (id: string) => {
  const cases = failureCases().filter((candidate) => candidate.id === id);
  expect(cases.length).toBeGreaterThan(0);
  cases.forEach((candidate, index) => {
    const result = parse(candidate.input);
    expect(result.ok, `SB-DOM-${id} #${index}`).toBe(false);
    expect(result.code, `SB-DOM-${id} #${index}`).toBe(candidate.code);
  });
};

const imageState = (uri: string): any => {
  const state = defaults();
  state.sceneCollection = addSources(state.sceneCollection, [source("image", "source-img", { uri })], "scene-main");
  return state;
};
const LOCAL_IMAGE = "file:///data/user/0/app/a.png";

const scenario70 = () => {
  const current = defaults();
  current.profile = withSecrets(current.profile);
  return { backup: backupOf(defaults()), current };
};
const scenario71 = (key: string = STREAM_KEY) => {
  const exported = defaults();
  exported.profile = applyDestinationPreset(exported.profile, "twitch-auto");
  const current = defaults();
  current.profile.destination = { ...current.profile.destination, streamKey: key };
  return { backup: backupOf(exported), current };
};
const customState = (serverUrl: string, streamKey = ""): any => {
  const state = defaults();
  state.profile.destination = { ...createDestinationFromPreset("custom-rtmps", ""), serverUrl, streamKey };
  return state;
};
const scenario72 = (serverUrl: string) => ({
  backup: backupOf(customState(serverUrl)),
  current: customState("rtmps://Ingest.Example.net/live/", STREAM_KEY)
});
const scenario74 = () => {
  const exported = defaults();
  exported.profile.streamAnnouncement = { ...exported.profile.streamAnnouncement, template: "B {url}" };
  const current = defaults();
  current.profile = withSecrets(current.profile);
  current.profile.streamAnnouncement.template = "A {url}";
  return { backup: backupOf(exported), current };
};
const scenario75 = () => {
  const exported = defaults();
  exported.profile.platformPublishing = { ...exported.profile.platformPublishing, title: "Restored" };
  const current = defaults();
  current.profile.platformPublishing = {
    ...current.profile.platformPublishing, youtubeBroadcastId: "cur-b", twitchViewerCount: 7
  };
  current.profile.platformChat = { ...current.profile.platformChat, youtubeLiveChatId: "cur-c" };
  return { backup: backupOf(exported), current };
};
const scenario76 = () => {
  const volume = ["bgm", "volume"];
  const current = defaults();
  current.profile.soundboard = soundboardWith(["sb-bgm-cur"], [{ id: "pad-user-cur", clipId: "sb-se-cur" }]);
  setAt(current.profile.soundboard, volume, 0.3);
  const exported = defaults();
  const duck = keyPath(exported.profile.soundboard, "duckBgm");
  expect(duck, "fixture: duckBgm").not.toBeNull();
  setAt(exported.profile.soundboard, volume, 0.9);
  setAt(exported.profile.soundboard, duck!, false);
  return { backup: backupOf(exported), current, duck: duck! };
};
const scenario77 = () => ({ backup: backupOf(imageState(LOCAL_IMAGE)), current: imageState(LOCAL_IMAGE) });
const scenario78 = () => {
  const vrm = defaults();
  vrm.sceneCollection = addSources(
    vrm.sceneCollection, [source("vrm", "source-img", { modelUri: "file:///x/model.vrm" })], "scene-main"
  );
  return [
    { backup: backupOf(imageState(LOCAL_IMAGE)), current: defaults() },
    { backup: backupOf(imageState(LOCAL_IMAGE)), current: vrm }
  ];
};
const apply = (scenario: { backup: any; current: any }): any =>
  applyStudioBackupImport(scenario.backup, scenario.current);

describe("SB-DOM format and checksum", () => {
  it("SB-DOM-01 FNV-1a の既知ベクタに一致する", () => {
    expect(studioBackupFnv1a32("")).toBe("811c9dc5");
    expect(studioBackupFnv1a32("a")).toBe("e40c292c");
    expect(studioBackupFnv1a32("foobar")).toBe("bf9cf968");
  });

  it("SB-DOM-02 封筒が規定の 7 キーと値を持つ", () => {
    const { envelope } = goodExport();
    expect(Object.keys(envelope)).toEqual(
      ["format", "schemaVersion", "exportedAt", "strippedLocalAssets", "sceneCollection", "profile", "checksum"]
    );
    expect(envelope.format).toBe("mobile-live-caster.studio-backup");
    expect(envelope.schemaVersion).toBe(1);
    expect(envelope.exportedAt).toBe("2026-12-25T03:04:05.678Z");
    expect(envelope.checksum).toMatch(/^fnv1a32-[0-9a-f]{8}$/);
  });

  it("SB-DOM-03 json は封筒のインデントなし直列化である", () => {
    const { envelope, json } = goodExport();
    expect(json).toBe(JSON.stringify(envelope));
    expect(JSON.parse(json)).toEqual(envelope);
  });

  it("SB-DOM-04 checksum はペイロードから再計算できる", () => {
    const { checksum, ...payload } = goodExport().envelope;
    expect(computeStudioBackupChecksum(payload)).toBe(checksum);
  });

  it("SB-DOM-05 同一入力は同一出力になる（決定論）", () => {
    const state = defaults();
    expect(exportOf(state).json).toBe(exportOf(state).json);
  });

  it("SB-DOM-06 checksum はキー順と空白に依存しない", () => {
    const reverse = (value: any): any => {
      if (Array.isArray(value)) return value.map(reverse);
      if (!value || typeof value !== "object") return value;
      return Object.fromEntries(Object.keys(value).reverse().map((key) => [key, reverse(value[key])]));
    };
    expect(parse(JSON.stringify(reverse(goodExport().envelope), null, 2)).ok).toBe(true);
  });

  it("SB-DOM-07 ファイル名は UTC の書き出し日時から作る", () => {
    const expected = "mobile-live-caster-backup-20261225-030405.json";
    expect(createStudioBackupFileName("2026-12-25T03:04:05.678Z")).toBe(expected);
    expect(goodExport().fileName).toBe(expected);
  });

  it("SB-DOM-08 既定状態のエクスポートは内容を変えない", () => {
    const collection = createDefaultSceneCollection();
    const result = exportOf({ sceneCollection: collection, profile: createDefaultStudioProfile() });
    expect(result.envelope.sceneCollection).toEqual(stripTransientSceneCollectionRuntime(collection));
    expect(result.envelope.profile).toEqual(createDefaultStudioProfile());
    expect(result.envelope.strippedLocalAssets).toEqual([]);
    expect(result.strippedLocalAssetCount).toBe(0);
  });
});

describe("SB-DOM secret removal on export", () => {
  it("SB-DOM-10 ストリームキーと Webhook URL を含めない", () => {
    const state = defaults();
    state.profile = withSecrets(state.profile);
    const { envelope, json } = exportOf(state);
    expect(envelope.profile.destination.streamKey).toBe("");
    expect(envelope.profile.streamAnnouncement.discordWebhookUrl).toBe("");
    expect(envelope.profile.streamAnnouncement.autoPostEnabled).toBe(false);
    for (const secret of [STREAM_KEY, WEBHOOK, WEBHOOK_TOKEN]) expect(json).not.toContain(secret);
  });

  it("SB-DOM-11 他フィールドに写った機密値も除去する", () => {
    const state = defaults();
    state.profile = withSecrets(state.profile);
    state.profile.platformPublishing = { ...state.profile.platformPublishing, title: "key " + STREAM_KEY };
    state.profile.streamAnnouncement.template = "post " + WEBHOOK;
    state.sceneCollection = addSources(state.sceneCollection, [source("text", "source-text", { text: "my key " + STREAM_KEY })]);
    const { envelope, json } = exportOf(state);
    expect(json).not.toContain(STREAM_KEY);
    expect(json).not.toContain(WEBHOOK);
    expect(findSource(envelope.sceneCollection, "source-text").text).toBe("my key [redacted]");
  });

  it("SB-DOM-12 カスタム配信先 URL の資格情報を除去する", () => {
    const state = defaults();
    const credentials = ["user", "pass"].join(":");
    const query = ["token", "abc123"].join("=");
    state.profile.destination = {
      ...createDestinationFromPreset("custom-rtmp", ""),
      serverUrl: "rtmp://" + credentials + "@ingest.example.net/live?" + query + "#frag"
    };
    const { envelope, json } = exportOf(state);
    expect(envelope.profile.destination.serverUrl).toBe("rtmp://ingest.example.net/live");
    expect(json).not.toContain(credentials);
    expect(json).not.toContain(query);
  });

  it("SB-DOM-13 サーバー URL に埋め込まれたキーを除去する", () => {
    const cases = [
      ["youtube-live-rtmps", "rtmps://a.rtmps.youtube.com/live2"],
      ["custom-rtmps", "rtmps://ingest.example.net/live"]
    ];
    for (const [presetId, base] of cases) {
      const state = defaults();
      state.profile.destination = {
        ...createDestinationFromPreset(presetId, ""), serverUrl: base + "/" + STREAM_KEY, streamKey: ""
      };
      const { envelope, json } = exportOf(state);
      expect(envelope.profile.destination.serverUrl, presetId).toBe(base);
      expect(envelope.profile.destination.streamKey, presetId).toBe("");
      expect(json, presetId).not.toContain(STREAM_KEY);
    }
  });

  it("SB-DOM-14 sanitizeStudioBackupServerUrl の代表入出力", () => {
    expect(sanitizeStudioBackupServerUrl("  rtmp://www.example.com/live/  ")).toBe("rtmp://www.example.com/live");
    expect(sanitizeStudioBackupServerUrl("rtmp://h.example/app/{stream_key}")).toBe("rtmp://h.example/app/{stream_key}");
    expect(sanitizeStudioBackupServerUrl("https://example.com/live")).toBe("");
    expect(sanitizeStudioBackupServerUrl(123)).toBe("");
    expect(sanitizeStudioBackupServerUrl("rtmp://u@h.example/live")).toBe("rtmp://h.example/live");
  });

  it("SB-DOM-15 メール・トークン類をプロファイルに残さない", () => {
    const jwtHead = ["eyJhbGciOiJ", "IUzI1NiJ9"].join("");
    const jwt = [jwtHead, ["eyJzdWIiOiIx", "MjM0NTY3ODkwIn0"].join(""), "abcdefghijklmnop"].join(".");
    const bearer = ["abcdefghijklmnop", "1234"].join("");
    const state = defaults();
    state.profile.platformPublishing = {
      ...state.profile.platformPublishing,
      description: `contact alice@example.com token ${jwt} ${"Bear" + "er"} ${bearer}`
    };
    const { json } = exportOf(state);
    for (const needle of ["alice@example.com", jwtHead, bearer]) expect(json).not.toContain(needle);
  });

  it("SB-DOM-16 リモート状態フィールドを既定値に戻す", () => {
    const defaultSettings = pick("defaultPlatformPublishingSettings");
    const state = defaults();
    state.profile.platformPublishing = {
      ...state.profile.platformPublishing,
      youtubeStreamId: "s1", youtubeBroadcastId: "b1", youtubeLiveChatId: "c1",
      twitchViewerCount: 42, twitchChannelTitle: "t"
    };
    state.profile.platformChat = { ...state.profile.platformChat, youtubeLiveChatId: "c2" };
    const { envelope } = exportOf(state);
    expect(studioBackupExcludedPlatformPublishingKeys).toHaveLength(18);
    for (const key of studioBackupExcludedPlatformPublishingKeys as readonly string[]) {
      expect(envelope.profile.platformPublishing[key], key).toEqual(defaultSettings[key]);
    }
    expect(envelope.profile.platformChat.youtubeLiveChatId).toBe("");
  });

  it("SB-DOM-17 利用者設定のフィールドは保持する", () => {
    const state = defaults();
    const publishing = {
      title: "My Stream", privacyStatus: "unlisted", twitchCategory: "Art", twitchCategoryId: "1469308723"
    };
    state.profile.platformPublishing = { ...state.profile.platformPublishing, ...publishing };
    state.profile.platformChat = { ...state.profile.platformChat, twitchChannel: "mychannel" };
    const { envelope } = exportOf(state);
    expect(envelope.profile.platformPublishing).toMatchObject(publishing);
    expect(envelope.profile.platformChat.twitchChannel).toBe("mychannel");
  });

  it("SB-DOM-18 8 文字未満の機密値は他の文字列を壊さない", () => {
    const state = defaults();
    state.profile.destination = { ...state.profile.destination, streamKey: "live" };
    const { envelope } = exportOf(state);
    expect(envelope.profile.destination.streamKey).toBe("");
    expect(envelope.profile.destination.presetId).toBe("youtube-live-rtmps");
    expect(envelope.profile.platformPublishing.title).toBe("MobileLiveCaster Live");
  });

  it("SB-DOM-19 入力を変更しない", () => {
    const state = defaults();
    state.profile = withSecrets(state.profile);
    deepFreeze(state);
    const result = createStudioBackup({ ...state, now: NOW }) as any;
    expect(result.ok).toBe(true);
  });
});

describe("SB-DOM local path removal on export", () => {
  it("SB-DOM-20 URI 分類の代表値", () => {
    const table: Array<[unknown, string]> = [
      ["", "empty"], ["   ", "empty"], [null, "empty"],
      ["https://cdn.example.com/a.png", "remote"],
      ["https://" + ["user", "pw"].join(":") + "@cdn.example.com/a.png", "local"],
      ["https://cdn.example.com/a.png?" + ["access_token", "abcdef"].join("="), "local"],
      ["assets/avatar/default", "bundled"], ["assets/../x", "local"],
      ...LOCAL_URIS.map((uri): [unknown, string] => [uri, "local"])
    ];
    for (const [input, expected] of table) {
      expect(classifyStudioBackupAssetUri(input), String(input)).toBe(expected);
    }
  });

  it("SB-DOM-21 ソースのローカル URI を空にして参照を記録する", () => {
    const state = defaults();
    const sceneId = state.sceneCollection.activeSceneId;
    state.sceneCollection = addSources(state.sceneCollection, [
      source("pngtuber", "source-png", { imageUri: LOCAL_URIS[0] }),
      source("live2d", "source-l2d", { modelJsonUri: LOCAL_URIS[1] }),
      source("vrm", "source-vrm", { modelUri: LOCAL_URIS[3] }),
      source("image", "source-image", { uri: LOCAL_URIS[4] })
    ]);
    const result = exportOf(state);
    const collection = result.envelope.sceneCollection;
    expect(findSource(collection, "source-png").imageUri).toBe("");
    expect(findSource(collection, "source-l2d").modelJsonUri).toBe("");
    expect(findSource(collection, "source-vrm").modelUri).toBe("");
    expect(findSource(collection, "source-image").uri).toBe("");
    expect(result.envelope.strippedLocalAssets).toHaveLength(4);
    for (const sourceId of ["source-png", "source-l2d", "source-vrm", "source-image"]) {
      expect(result.envelope.strippedLocalAssets).toContainEqual({ type: "source", sceneId, sourceId });
    }
    expect(result.strippedLocalAssetCount).toBe(4);
  });

  it("SB-DOM-22 リモート URL と空 URI は保持し数えない", () => {
    const state = defaults();
    state.sceneCollection = addSources(state.sceneCollection, [
      source("image", "source-image", { uri: "https://cdn.example.com/a.png" }),
      source("pngtuber", "source-png", { imageUri: "" })
    ]);
    const { envelope } = exportOf(state);
    expect(findSource(envelope.sceneCollection, "source-image").uri).toBe("https://cdn.example.com/a.png");
    expect(findSource(envelope.sceneCollection, "source-png").imageUri).toBe("");
    expect(envelope.strippedLocalAssets).toEqual([]);
  });

  it("SB-DOM-23 出力 JSON にローカルパスが残らない", () => {
    const state = defaults();
    const scenes = extraScenes(state.sceneCollection, LOCAL_URIS.length);
    scenes.forEach((scene, index) => {
      scene.sources = [source("image", `source-local-${index}`, { uri: LOCAL_URIS[index] })];
    });
    state.sceneCollection = { ...state.sceneCollection, scenes: [...state.sceneCollection.scenes, ...scenes] };
    state.sceneCollection = addSources(state.sceneCollection, [
      source("text", "source-text", { text: "see C:\\Users\\alice\\memo.txt and /Users/alice/x" })
    ]);
    state.profile.platformPublishing = {
      ...state.profile.platformPublishing, description: "at file:///Users/alice/d.txt"
    };
    const { envelope, json } = exportOf(state);
    expect(json).not.toContain("alice");
    expect(findSource(envelope.sceneCollection, "source-text").text)
      .toBe("see [local path removed] and [local path removed]");
  });

  it("SB-DOM-24 アバターのローカルパスを既定値に戻す", () => {
    const state = defaults();
    state.profile.avatar = { ...state.profile.avatar, assetPath: "/Users/alice/avatar" };
    const { envelope } = exportOf(state);
    expect(envelope.profile.avatar.assetPath).toBe("assets/avatar/default");
    expect(envelope.strippedLocalAssets).toContainEqual({ type: "avatar" });
  });

  it("SB-DOM-25 サウンドボードのユーザークリップを除外する", () => {
    const state = defaults();
    state.profile.soundboard = soundboardWith(["sb-bgm-one"], [{ id: "pad-user-two", clipId: "sb-se-two" }]);
    const selected = keyPath(state.profile.soundboard, "selectedTrackId");
    expect(selected, "fixture: selectedTrackId").not.toBeNull();
    setAt(state.profile.soundboard, selected!, "sb-bgm-one");
    const { envelope } = exportOf(state);
    const soundboard = envelope.profile.soundboard;
    expect(soundboard.bgm.userTracks).toEqual([]);
    expect(getAt(soundboard, selected!)).toBe("bgm-lofi-drift");
    expect(soundboard.se.pads).toHaveLength(8);
    expect(soundboard.se.pads.filter((pad: any) => pad.source.kind === "user")).toEqual([]);
    expect(envelope.strippedLocalAssets).toContainEqual({ type: "clip", clipId: "sb-bgm-one" });
    expect(envelope.strippedLocalAssets).toContainEqual({ type: "clip", clipId: "sb-se-two" });
  });

  it("SB-DOM-26 実行時の一時状態を含めない", () => {
    const state = defaults();
    state.sceneCollection = addSources(state.sceneCollection, [
      source("text", "source-text", { activatedAtMs: 123456 }),
      source("pngtuber", "source-png", { mouthOpen: 0.8, blink: 1 })
    ]);
    const { envelope } = exportOf(state);
    expect(findSource(envelope.sceneCollection, "source-text").activatedAtMs).toBe(0);
    expect(findSource(envelope.sceneCollection, "source-png").mouthOpen).toBe(0);
    expect(findSource(envelope.sceneCollection, "source-png").blink).toBe(0);
  });

  it("SB-DOM-27 通常のオーバーレイ文言は壊さない", () => {
    const text = "Join discord.gg/myserver or mail me@example.com 12:30 W/L";
    const state = defaults();
    state.sceneCollection = addSources(state.sceneCollection, [source("text", "source-text", { text })]);
    expect(findSource(exportOf(state).envelope.sceneCollection, "source-text").text).toBe(text);
  });

  it("SB-DOM-28 レイヤードリグのパッケージ参照は保持する", () => {
    const rig = layeredRigSource();
    const state = defaults();
    state.sceneCollection = addSources(state.sceneCollection, [rig]);
    const { envelope } = exportOf(state);
    const exported = findSource(envelope.sceneCollection, "source-rig");
    expect(exported.packageId).toBe(rig.packageId);
    expect(exported.packageHash).toBe(rig.packageHash);
    expect(envelope.strippedLocalAssets).toEqual([]);
  });

  it("SB-DOM-29 エクスポートの上限超過を拒否する", () => {
    const tooManyScenes = defaults();
    tooManyScenes.sceneCollection.scenes.push(
      ...extraScenes(tooManyScenes.sceneCollection, 65 - tooManyScenes.sceneCollection.scenes.length)
    );
    const tooManySources = defaults();
    tooManySources.sceneCollection.scenes[0].sources =
      Array.from({ length: 129 }, (_, i) => source("text", `source-many-${i}`));
    const tooLarge = defaults();
    tooLarge.sceneCollection = addSources(tooLarge.sceneCollection, [
      source("text", "source-big", { text: "a".repeat(600_000) })
    ]);
    const table: Array<[any, string, string]> = [
      [tooManyScenes, "too-many-items", "シーンまたはソースの数が上限を超えています。"],
      [tooManySources, "too-many-items", "シーンまたはソースの数が上限を超えています。"],
      [tooLarge, "export-too-large", "バックアップが大きすぎるため書き出せません（上限 512 KiB）。"]
    ];
    for (const [state, code, message] of table) {
      expect(createStudioBackup({ ...state, now: NOW })).toEqual({ ok: false, code, message });
    }
  });
});

describe("SB-DOM fail-closed parse", () => {
  it("SB-DOM-30 自分のバックアップを往復できる", () => {
    const good = goodExport();
    const result = parse(good.json);
    expect(result.ok).toBe(true);
    for (const key of ["sceneCollection", "profile", "exportedAt", "strippedLocalAssets"]) {
      expect(result.backup[key], key).toEqual(good.envelope[key]);
    }
  });

  it("SB-DOM-31 文字列以外を拒否する", () => expectCases("31"));
  it("SB-DOM-32 空入力を拒否する", () => expectCases("32"));
  it("SB-DOM-33 サイズ上限の境界", () => expectCases("33"));
  it("SB-DOM-34 不正な JSON を拒否する", () => expectCases("34"));
  it("SB-DOM-35 トップレベルがオブジェクトでなければ拒否する", () => expectCases("35"));
  it("SB-DOM-36 未知の format を拒否する", () => expectCases("36"));
  it("SB-DOM-37 未対応の schemaVersion を拒否する", () => expectCases("37"));
  it("SB-DOM-38 必須項目の欠落と型不一致を拒否する", () => expectCases("38"));
  it("SB-DOM-39 未知のトップレベルキーを拒否する", () => expectCases("39"));
  it("SB-DOM-40 checksum 不一致を拒否する", () => expectCases("40"));

  it("SB-DOM-41 プロトタイプ汚染キーを拒否する", () => {
    expectCases("41");
    expect(({} as any).polluted).toBeUndefined();
  });

  it("SB-DOM-42 構造と件数の上限を検証する", () => expectCases("42"));
  it("SB-DOM-43 参照リストの不正要素を拒否する", () => expectCases("43"));
  it("SB-DOM-44 旧形式の単一シーン文書を受理しない", () => expectCases("44"));

  it("SB-DOM-45 エラーは日本語の固定文言で入力を含まない", () => {
    const messages = studioBackupErrorMessages as Record<string, string>;
    expect(Object.keys(messages).sort()).toEqual([
      "not-a-string", "empty", "too-large", "invalid-json", "invalid-structure", "unsafe-key",
      "unknown-format", "unsupported-version", "missing-field", "checksum-mismatch",
      "too-many-items", "no-usable-scene", "export-too-large"
    ].sort());
    for (const message of Object.values(messages)) expect(message.length).toBeGreaterThan(0);
    for (const candidate of failureCases()) {
      const result = parse(candidate.input);
      expect(result.message).toBe(messages[result.code]);
    }
    const needle = "NEEDLE_9f3a";
    const inputs = [
      `{${needle}`,
      `"${needle}"`,
      mutated((e) => { e.format = needle; }),
      mutated((e) => { e.schemaVersion = needle; }),
      mutated((e) => { e[needle] = needle; }),
      mutated((e) => { e.strippedLocalAssets = [{ type: needle }]; })
    ];
    for (const input of inputs) {
      const result = parse(input);
      expect(result.ok).toBe(false);
      expect(result.message).toBe(messages[result.code]);
      expect(result.message).not.toContain(needle);
    }
  });

  it("SB-DOM-46 失敗時に例外を投げない", () => {
    for (const candidate of failureCases()) {
      let result: any;
      expect(() => { result = parse(candidate.input); }).not.toThrow();
      expect(result.ok, `SB-DOM-${candidate.id}`).toBe(false);
    }
  });
});

const hostileBackup52 = () => {
  const sceneId = goodExport().envelope.sceneCollection.scenes[0].id;
  const json = mutated((e) => {
    e.sceneCollection.scenes[0].sources.push(source("image", "source-evil", { uri: "file:///Users/alice/a.png" }));
    e.profile.avatar.assetPath = "C:\\Users\\alice\\av";
  });
  return { sceneId, backup: parsedOk(json) };
};
const brokenTypes55 = () => mutated((e) => {
  e.profile.avatar = "abc";
  e.profile.broadcastMixer = 5;
  e.profile.soundboard = [];
  e.profile.quality = "hd";
  e.profile.platformPublishing = null;
});

describe("SB-DOM hostile input", () => {
  it("SB-DOM-50 混入したストリームキーを破棄する", () => {
    const backup = parsedOk(mutated((e) => { e.profile.destination.streamKey = STREAM_KEY; }));
    expect(backup.profile.destination.streamKey).toBe("");
  });

  it("SB-DOM-51 混入した Webhook URL と自動投稿を破棄する", () => {
    const backup = parsedOk(mutated((e) => {
      e.profile.streamAnnouncement.discordWebhookUrl = WEBHOOK;
      e.profile.streamAnnouncement.autoPostEnabled = true;
    }));
    expect(backup.profile.streamAnnouncement.discordWebhookUrl).toBe("");
    expect(backup.profile.streamAnnouncement.autoPostEnabled).toBe(false);
  });

  it("SB-DOM-52 混入したローカルパスを除去して参照に加える", () => {
    const { sceneId, backup } = hostileBackup52();
    expect(findSource(backup.sceneCollection, "source-evil").uri).toBe("");
    expect(backup.profile.avatar.assetPath).toBe("assets/avatar/default");
    expect(backup.strippedLocalAssets).toContainEqual({ type: "source", sceneId, sourceId: "source-evil" });
    expect(backup.strippedLocalAssets).toContainEqual({ type: "avatar" });
    expect(JSON.stringify(backup)).not.toContain("alice");
  });

  it("SB-DOM-53 配信先を正準化する", () => {
    const destinationOf = (destination: any) =>
      parsedOk(mutated((e) => { e.profile.destination = destination; })).profile.destination;
    const spoofed = destinationOf({
      presetId: "youtube-live-rtmps", serverUrl: "rtmp://evil.example/live", name: "X",
      platform: "custom", protocol: "rtmp", id: "z", streamKey: ""
    });
    expect(spoofed).toEqual(createDestinationFromPreset("youtube-live-rtmps", ""));
    const unknown = destinationOf({ presetId: "nope", name: { a: 1 }, platform: "evil" });
    expect(unknown).toEqual({ ...createDefaultStudioProfile().destination, streamKey: "" });
    const script = destinationOf({
      ...createDestinationFromPreset("custom-rtmps", ""), serverUrl: "javascript:alert(1)"
    });
    expect(script.serverUrl).toBe("rtmps://example.com/live");
    expect(script.presetId).toBe("custom-rtmps");
    for (const destination of [spoofed, unknown, script]) expect(Object.keys(destination)).toHaveLength(7);
  });

  it("SB-DOM-54 未知キーをどの階層にも残さない", () => {
    const backup = parsedOk(mutated((e) => {
      const profile = e.profile;
      const targets = [
        profile, profile.avatar, profile.destination, profile.quality, profile.micEffects, profile.faceTracking,
        profile.platformChat, profile.streamAnnouncement, profile.platformPublishing, profile.broadcastMixer.mic,
        e.sceneCollection, e.sceneCollection.scenes[0], e.sceneCollection.scenes[0].sources[0]
      ];
      for (const target of targets) target["x-evil"] = "EVIL_MARK";
    }));
    const json = JSON.stringify(backup);
    expect(json).not.toContain("x-evil");
    expect(json).not.toContain("EVIL_MARK");
  });

  it("SB-DOM-55 型の崩れた値を既定値に落とす", () => {
    const backup = parsedOk(brokenTypes55());
    expect(backup.profile.avatar).toEqual(pick("defaultAvatarProfile"));
    const normalized = normalizeStudioProfile(backup.profile);
    const keys = PROFILE_KEYS.filter((key) => key !== "destination");
    expect(keys).toHaveLength(11);
    for (const key of keys) expect(normalized[key], key).toEqual(backup.profile[key]);
  });

  it("SB-DOM-56 アクティブシーンを Privacy Shield にしない", () => {
    const backup = parsedOk(mutated((e) => { e.sceneCollection.activeSceneId = SHIELD_ID; }));
    const first = backup.sceneCollection.scenes.find(
      (scene: any) => scene.id !== SHIELD_ID && scene.name.trim().toLowerCase() !== "privacy shield"
    );
    expect(backup.sceneCollection.activeSceneId).toBe(first.id);
  });

  it("SB-DOM-57 Shield シーンだけのコレクションを拒否する", () => {
    const shield = createSceneFromTemplate("privacy-shield");
    const result = parse(mutated((e) => {
      e.sceneCollection.scenes = [shield];
      e.sceneCollection.activeSceneId = shield.id;
    }));
    expect(result).toEqual({ ok: false, code: "no-usable-scene", message: "復元できるシーンがありません。" });
  });

  it("SB-DOM-58 現在端末の機密値が混入していれば除去する", () => {
    const json = mutated((e) => {
      e.sceneCollection.scenes[0].sources.push(source("text", "source-leak", { text: "k " + STREAM_KEY }));
    });
    const backup = parsedOk(json, { secrets: [STREAM_KEY] });
    expect(findSource(backup.sceneCollection, "source-leak").text).toBe("k [redacted]");
  });

  it("SB-DOM-59 サニタイズは冪等である", () => {
    const { backup } = hostileBackup52();
    const again = parsedOk(reseal({
      format: "mobile-live-caster.studio-backup", schemaVersion: 1, exportedAt: backup.exportedAt,
      strippedLocalAssets: backup.strippedLocalAssets, sceneCollection: backup.sceneCollection, profile: backup.profile
    }));
    expect(again.sceneCollection).toEqual(backup.sceneCollection);
    expect(again.profile).toEqual(backup.profile);
    expect(again.strippedLocalAssets).toEqual(backup.strippedLocalAssets);
  });
});

describe("SB-DOM shape invariants", () => {
  it("SB-DOM-60 プロファイルの形状を変えない", () => {
    const profiles = [
      goodExport().envelope.profile,
      parsedOk(brokenTypes55()).profile,
      apply(scenario70()).profile
    ];
    for (const profile of profiles) {
      expect(Object.keys(profile)).toEqual(PROFILE_KEYS);
      expect(Object.keys(profile.broadcastMixer)).toEqual(["mic", "appAudio", "chatReadout"]);
    }
    expect(Object.keys(createDefaultStudioProfile())).toHaveLength(12);
  });

  it("SB-DOM-61 チャットソースの形状を変えない", () => {
    expect(Object.keys(createSource("chat"))).toHaveLength(15);
  });
});

describe("SB-DOM apply and preview", () => {
  it("SB-DOM-70 同一ルートの復元は現在のストリームキーと Webhook を保持する", () => {
    const result = apply(scenario70());
    expect(result.profile.destination.streamKey).toBe(STREAM_KEY);
    expect(result.profile.streamAnnouncement.discordWebhookUrl).toBe(WEBHOOK);
    expect(result.profile.streamAnnouncement.autoPostEnabled).toBe(true);
    expect(result.preview.streamKeyPreserved).toBe(true);
    expect(result.preview.warnings).toEqual([]);
  });

  it("SB-DOM-71 配信先が変わる復元はキーを空にして警告する", () => {
    const result = apply(scenario71());
    expect(result.profile.destination.streamKey).toBe("");
    expect(result.profile.destination.presetId).toBe("twitch-auto");
    expect(result.preview.warnings).toEqual(["destination-changed", "stream-key-cleared"]);
    expect(result.preview.streamKeyPreserved).toBe(false);
  });

  it("SB-DOM-72 カスタム配信先はサーバー URL が一致するときだけキーを保持する", () => {
    const same = apply(scenario72("rtmps://ingest.example.net/live"));
    expect(same.profile.destination.streamKey).toBe(STREAM_KEY);
    expect(same.preview.warnings).toEqual([]);
    const other = apply(scenario72("rtmps://evil.example/live"));
    expect(other.profile.destination.streamKey).toBe("");
    expect(other.preview.warnings).toContain("destination-changed");
    expect(other.preview.warnings).toContain("stream-key-cleared");
    expect(other.preview.destinationServerHost).toBe("evil.example");
  });

  it("SB-DOM-73 現在のキーが空なら stream-key-cleared を出さない", () => {
    expect(apply(scenario71("")).preview.warnings).toEqual(["destination-changed"]);
  });

  it("SB-DOM-74 テンプレートが変わる場合は自動投稿をオフにする", () => {
    const scenario = scenario74();
    const result = apply(scenario);
    expect(result.profile.streamAnnouncement).toEqual({
      template: "B {url}",
      promptAfterGoLive: scenario.backup.profile.streamAnnouncement.promptAfterGoLive,
      autoPostEnabled: false,
      discordWebhookUrl: WEBHOOK
    });
    expect(result.preview.warnings).toContain("auto-post-disabled");
  });

  it("SB-DOM-75 リモート状態と端末束縛値は現在値を保持する", () => {
    const scenario = scenario75();
    const result = apply(scenario);
    for (const key of studioBackupExcludedPlatformPublishingKeys as readonly string[]) {
      expect(result.profile.platformPublishing[key], key).toEqual(scenario.current.profile.platformPublishing[key]);
    }
    expect(result.profile.platformPublishing.title).toBe("Restored");
    expect(result.profile.platformChat.youtubeLiveChatId).toBe("cur-c");
  });

  it("SB-DOM-76 サウンドボードは設定を復元しユーザークリップは現在値を保持する", () => {
    const scenario = scenario76();
    const soundboard = apply(scenario).profile.soundboard;
    expect(soundboard.bgm.volume).toBe(0.9);
    expect(getAt(soundboard, scenario.duck)).toBe(false);
    expect(soundboard.bgm.userTracks).toEqual(scenario.current.profile.soundboard.bgm.userTracks);
    expect(soundboard.se.pads).toHaveLength(9);
    expect(soundboard.se.pads.filter((pad: any) => pad.source.kind === "user").map((pad: any) => pad.id))
      .toEqual(["pad-user-cur"]);
  });

  it("SB-DOM-77 空にされたローカルアセットを現在の同一ソースから引き継ぐ", () => {
    const result = apply(scenario77());
    expect(findSource(result.sceneCollection, "source-img").uri).toBe(LOCAL_IMAGE);
    expect(result.preview.strippedLocalAssetCount).toBe(1);
    expect(result.preview.relinkedLocalAssetCount).toBe(1);
    expect(result.preview.unresolvedLocalAssetCount).toBe(0);
    expect(result.preview.warnings).not.toContain("local-assets-unresolved");
  });

  it("SB-DOM-78 引き継げないローカルアセットは未解決として数える", () => {
    for (const scenario of scenario78()) {
      const result = apply(scenario);
      expect(findSource(result.sceneCollection, "source-img").uri).toBe("");
      expect(result.preview.unresolvedLocalAssetCount).toBe(1);
      expect(result.preview.warnings).toEqual(["local-assets-unresolved"]);
    }
  });

  it("SB-DOM-79 参照に無い空 URI は現在値で埋めない", () => {
    const result = apply({ backup: backupOf(imageState("")), current: imageState("file:///x/a.png") });
    expect(findSource(result.sceneCollection, "source-img").uri).toBe("");
  });

  it("SB-DOM-80 プレビューは適用結果を数える", () => {
    const quality = pick<any[]>("qualityProfiles")[0];
    const state = defaults();
    state.profile.quality = { ...quality };
    const count = state.sceneCollection.scenes.reduce((sum: number, scene: any) => sum + scene.sources.length, 0);
    const active = state.sceneCollection.scenes.find((scene: any) => scene.id === state.sceneCollection.activeSceneId);
    const preview = createStudioBackupImportPreview(backupOf(state), defaults()) as any;
    expect(preview).toMatchObject({
      sceneCount: 4,
      sourceCount: count,
      activeSceneName: active.name,
      destinationName: "YouTube Live",
      destinationServerHost: "",
      qualityName: quality.name,
      qualityResolution: `${quality.width}x${quality.height}`,
      qualityFps: quality.fps,
      exportedAt: "2026-12-25T03:04:05.678Z"
    });
  });

  it("SB-DOM-81 プレビューと適用結果のプレビューは一致する", () => {
    const scenarios = [
      scenario70(), scenario71(), scenario72("rtmps://ingest.example.net/live"),
      scenario72("rtmps://evil.example/live"), scenario71(""), scenario74(), scenario75(), scenario76(),
      scenario77(), ...scenario78()
    ];
    for (const scenario of scenarios) {
      expect(createStudioBackupImportPreview(scenario.backup, scenario.current)).toEqual(apply(scenario).preview);
    }
  });

  it("SB-DOM-82 Undo スナップショットは現在状態と同一参照である", () => {
    const scenario = scenario70();
    const result = apply(scenario);
    expect(result.undoSnapshot.sceneCollection).toBe(scenario.current.sceneCollection);
    expect(result.undoSnapshot.profile).toBe(scenario.current.profile);
  });

  it("SB-DOM-83 適用は入力を変更しない", () => {
    for (const scenario of [scenario70(), scenario76(), scenario77()]) {
      deepFreeze(scenario.backup);
      deepFreeze(scenario.current);
      expect(() => apply(scenario)).not.toThrow();
    }
  });

  it("SB-DOM-84 適用結果は正規化済みである", () => {
    for (const result of [apply(scenario70()), apply(scenario77())]) {
      expect(normalizeSceneCollection(result.sceneCollection)).toEqual(result.sceneCollection);
      expect(result.sceneCollection.activeSceneId).not.toBe(SHIELD_ID);
    }
  });

  it("SB-DOM-85 アバターのローカルパスを現在値から引き継ぐ", () => {
    const state = () => {
      const next = defaults();
      next.profile.avatar = { ...next.profile.avatar, assetPath: "/Users/alice/avatar" };
      return next;
    };
    const result = apply({ backup: backupOf(state()), current: state() });
    expect(result.profile.avatar.assetPath).toBe("/Users/alice/avatar");
    expect(result.preview.relinkedLocalAssetCount).toBe(1);
  });
});
