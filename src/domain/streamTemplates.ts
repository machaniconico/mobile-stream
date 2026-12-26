import { normalizeCaptionDisplayWhitespace, truncateDisplayText } from "./captionDisplayText";
import type { StudioProfile } from "./profiles";
import type { SceneCollection, TextSource } from "./scene";
import { redactSensitiveText } from "./sensitiveText";
import { bgmPresets } from "./soundboard";

export interface StreamTemplate {
  id: string;
  name: string;
  title: string;
  description: string;
  twitchCategory?: string;
  bgmTrackId?: string;
  preferredSceneId?: string;
  countdownText?: string;
  countdownMinutes?: number;
}

const mainSceneId = "scene-main";
const countdownSceneId = "scene-starting-soon";
const minuteMs = 60_000;
const countdownMaxMinutes = 60;
const templateLimit = 8;
const nameMaxLength = 32;

export const builtInStreamTemplates: readonly StreamTemplate[] = [
  {
    id: "stream-template-chat",
    name: "雑談配信",
    title: "雑談配信",
    description: "コメントを読みながら、ゆっくりお話しします。",
    twitchCategory: "Just Chatting",
    bgmTrackId: "bgm-lofi-drift",
    preferredSceneId: countdownSceneId,
    countdownText: "雑談開始まで",
    countdownMinutes: 5
  },
  {
    id: "stream-template-game",
    name: "ゲーム配信",
    title: "ゲーム配信",
    description: "ゲームを遊びながら、コメントにも答えます。 #ゲーム配信",
    bgmTrackId: "bgm-chip-hop",
    preferredSceneId: mainSceneId,
    countdownText: "ゲーム開始まで",
    countdownMinutes: 3
  },
  {
    id: "stream-template-music",
    name: "歌枠",
    title: "歌枠",
    description: "リクエストを交えながら歌います。",
    twitchCategory: "Music",
    bgmTrackId: "bgm-ambient-calm",
    preferredSceneId: countdownSceneId,
    countdownText: "歌枠開始まで",
    countdownMinutes: 5
  }
];

const isTemplateSceneId = (id: string): boolean => id === mainSceneId || id === countdownSceneId;
const isBuiltInBgm = (id: string): boolean => Object.prototype.hasOwnProperty.call(bgmPresets, id);

const findCountdowns = (collection: SceneCollection) => {
  const scenes = collection.scenes.filter((scene) => scene.id === countdownSceneId);
  const scene = scenes.length === 1 ? scenes[0] : undefined;
  const sources = scene?.sources.filter(
    (source): source is TextSource =>
      source.kind === "text" && source.contentSource === "manual" && source.timerMode === "countdown"
  ) ?? [];
  return { scene, sources, ambiguousScene: scenes.length > 1 };
};

const normalizeName = (name: string): string =>
  truncateDisplayText(normalizeCaptionDisplayWhitespace(name), nameMaxLength, "").toLowerCase();

export function saveStreamTemplate(
  custom: readonly StreamTemplate[],
  name: string,
  profile: StudioProfile,
  sceneCollection: SceneCollection,
  secrets: readonly string[],
  now: number,
  id: string
): { ok: boolean; custom: readonly StreamTemplate[]; message: string } {
  const { title, description, twitchCategory } = profile.platformPublishing;
  const { sources } = findCountdowns(sceneCollection);
  const source = sources.length === 1 ? sources[0] : undefined;
  const remainingMinutes = Math.ceil(((source?.countdownTargetMs ?? now) - now) / minuteMs);
  const countdown = source && Number.isFinite(remainingMinutes) && remainingMinutes > 0 ? source : undefined;
  const raw = [name, title, description, twitchCategory, countdown?.text ?? ""];
  const normalized = raw.map(normalizeCaptionDisplayWhitespace);
  const isSensitive = (value: string) =>
    redactSensitiveText(value) !== value || secrets.some((secret) => secret !== "" && value.includes(secret));
  if (raw.some(isSensitive) || normalized.some(isSensitive)) {
    return { ok: false, custom, message: "機密情報が含まれるため、配信テンプレートを保存できません。" };
  }

  const limits = [nameMaxLength, 100, 5000, 140, 120];
  const [safeName, safeTitle, safeDescription, safeCategory, safeCountdown] = normalized.map(
    (value, index) => truncateDisplayText(value, limits[index], "")
  );
  if (!safeName || !safeTitle) {
    return { ok: false, custom, message: "テンプレート名と配信タイトルを入力してください。" };
  }
  if ([...builtInStreamTemplates, ...custom].some((template) => normalizeName(template.name) === safeName.toLowerCase())) {
    return { ok: false, custom, message: "同じ名前の配信テンプレートがあります。" };
  }
  if (custom.length >= templateLimit) {
    return { ok: false, custom, message: "配信テンプレートは8件まで保存できます。" };
  }

  const template: StreamTemplate = { id, name: safeName, title: safeTitle, description: safeDescription };
  const trackId = profile.soundboard.bgm.selectedTrackId;
  const { activeSceneId } = sceneCollection;
  if (safeCategory) {
    template.twitchCategory = safeCategory;
  }
  if (isBuiltInBgm(trackId)) {
    template.bgmTrackId = trackId;
  }
  if (isTemplateSceneId(activeSceneId) && sceneCollection.scenes.some((scene) => scene.id === activeSceneId)) {
    template.preferredSceneId = activeSceneId;
  }
  if (countdown) {
    template.countdownText = safeCountdown;
    template.countdownMinutes = Math.min(remainingMinutes, countdownMaxMinutes);
  }
  return { ok: true, custom: [...custom, template], message: "配信テンプレートを保存しました。" };
}

export function applyStreamTemplate(
  profile: StudioProfile,
  sceneCollection: SceneCollection,
  template: StreamTemplate,
  now: number
): { profile: StudioProfile; sceneCollection: SceneCollection; notes: string[] } {
  const notes: string[] = [];
  const publishing = profile.platformPublishing;
  const { title, description, twitchCategory = publishing.twitchCategory } = template;
  const categoryChanged = twitchCategory !== publishing.twitchCategory;
  if (categoryChanged && publishing.twitchCategoryId.trim()) {
    notes.push("配信には保存済みの Twitch カテゴリ ID が優先されます。");
  }
  if (title !== publishing.title || description !== publishing.description || categoryChanged) {
    profile = { ...profile, platformPublishing: { ...publishing, title, description, twitchCategory } };
  }

  const { bgmTrackId, preferredSceneId, countdownText, countdownMinutes } = template;
  if (bgmTrackId !== undefined) {
    if (!isBuiltInBgm(bgmTrackId)) {
      notes.push("指定の内蔵 BGM が見つかりません。");
    } else if (bgmTrackId !== profile.soundboard.bgm.selectedTrackId) {
      profile = {
        ...profile,
        soundboard: { ...profile.soundboard, bgm: { ...profile.soundboard.bgm, selectedTrackId: bgmTrackId } }
      };
    }
  }

  if (preferredSceneId !== undefined) {
    if (!isTemplateSceneId(preferredSceneId) || !sceneCollection.scenes.some((scene) => scene.id === preferredSceneId)) {
      notes.push("指定のシーンが見つかりません。");
    } else if (sceneCollection.activeSceneId !== preferredSceneId) {
      sceneCollection = { ...sceneCollection, activeSceneId: preferredSceneId };
    }
  }

  if (countdownText !== undefined || countdownMinutes !== undefined) {
    const { scene, sources, ambiguousScene } = findCountdowns(sceneCollection);
    if (ambiguousScene || sources.length > 1) {
      notes.push("開始待ちシーンまたは手動カウントダウンが複数あり、対象を特定できません。");
    } else if (!scene || sources.length === 0) {
      notes.push("開始待ちシーンに手動カウントダウンが見つかりません。");
    } else if (
      countdownText === undefined || countdownMinutes === undefined ||
      !Number.isInteger(countdownMinutes) || countdownMinutes < 1 || countdownMinutes > countdownMaxMinutes ||
      !Number.isFinite(now + countdownMinutes * minuteMs)
    ) {
      notes.push("カウントダウンの設定が無効です。");
    } else {
      const [source] = sources;
      const countdownTargetMs = now + countdownMinutes * minuteMs;
      if (source.text !== countdownText || source.countdownTargetMs !== countdownTargetMs) {
        const updated = {
          ...scene,
          sources: scene.sources.map((item) => item === source ? { ...source, text: countdownText, countdownTargetMs } : item)
        };
        sceneCollection = { ...sceneCollection, scenes: sceneCollection.scenes.map((item) => item === scene ? updated : item) };
      }
    }
  }

  return { profile, sceneCollection, notes };
}
