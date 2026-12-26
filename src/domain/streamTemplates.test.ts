import { describe, expect, it } from "vitest";
import { createDefaultStudioProfile } from "./profiles";
import { createDefaultSceneCollection, createTextOverlayPresetSource, type TextSource } from "./scene";
import { applyStreamTemplate, builtInStreamTemplates, saveStreamTemplate, type StreamTemplate } from "./streamTemplates";

const now = 1_000_000;
const minute = 60_000;
const startingSoonId = "scene-starting-soon";

const makeCountdown = (overrides: Partial<TextSource> = {}): TextSource => ({
  ...createTextOverlayPresetSource("starting-soon-countdown"),
  countdownTargetMs: now + 2 * minute + 1,
  ...overrides
});

const makeCollection = (...sources: TextSource[]) => {
  const collection = createDefaultSceneCollection();
  return {
    ...collection,
    scenes: collection.scenes.map((scene) =>
      scene.id === startingSoonId ? { ...scene, sources: [...scene.sources, ...sources] } : scene
    )
  };
};

describe("built-in stream templates", () => {
  it("provides the preset metadata and scene choices", () => {
    expect(builtInStreamTemplates).toMatchObject([
      {
        name: "雑談配信", title: "雑談配信", description: "コメントを読みながら、ゆっくりお話しします。",
        twitchCategory: "Just Chatting", bgmTrackId: "bgm-lofi-drift", preferredSceneId: startingSoonId,
        countdownText: "雑談開始まで", countdownMinutes: 5
      },
      {
        name: "ゲーム配信", title: "ゲーム配信", description: "ゲームを遊びながら、コメントにも答えます。 #ゲーム配信",
        bgmTrackId: "bgm-chip-hop", preferredSceneId: "scene-main", countdownText: "ゲーム開始まで", countdownMinutes: 3
      },
      {
        name: "歌枠", title: "歌枠", description: "リクエストを交えながら歌います。",
        twitchCategory: "Music", bgmTrackId: "bgm-ambient-calm", preferredSceneId: startingSoonId,
        countdownText: "歌枠開始まで", countdownMinutes: 5
      }
    ]);
    expect(builtInStreamTemplates[1]).not.toHaveProperty("twitchCategory");
    expect(new Set(builtInStreamTemplates.map(({ id }) => id)).size).toBe(3);
  });
});

describe("saveStreamTemplate", () => {
  it("captures the normalized allowlist without other profile or scene data", () => {
    const profile = createDefaultStudioProfile();
    profile.destination.streamKey = "local-key-fixture";
    profile.platformPublishing = {
      ...profile.platformPublishing,
      title: "  配信\tタイトル ",
      description: "テスト\n\n説明",
      twitchCategory: "  Live   Music ",
      twitchCategoryId: "123",
      youtubeBroadcastId: "broadcast-fixture"
    };
    profile.soundboard.bgm.selectedTrackId = "bgm-ambient-calm";
    const scene = makeCollection(makeCountdown({ text: "  開始  まで ", timerCompleteText: "完了しました" }));
    const result = saveStreamTemplate([], "  テスト\u200b配信 ", profile, scene, ["local-key-fixture"], now, "custom-test");
    expect(result).toMatchObject({
      ok: true,
      custom: [{
        id: "custom-test", name: "テスト 配信", title: "配信 タイトル", description: "テスト 説明",
        twitchCategory: "Live Music", bgmTrackId: "bgm-ambient-calm", preferredSceneId: "scene-main",
        countdownText: "開始 まで", countdownMinutes: 3
      }]
    });
    expect(Object.keys(result.custom[0])).toHaveLength(9);
  });

  it("truncates every field at whole graphemes", () => {
    const padded = (limit: number) => `${"x".repeat(limit - 1)}👩‍🚀z`;
    const profile = createDefaultStudioProfile();
    profile.platformPublishing.title = padded(100);
    profile.platformPublishing.description = padded(5000);
    profile.platformPublishing.twitchCategory = padded(140);
    const result = saveStreamTemplate([], padded(32), profile, makeCollection(makeCountdown({ text: padded(120) })), [], now, "custom-test");
    expect(result.custom[0]).toMatchObject({
      name: "x".repeat(31),
      title: "x".repeat(99),
      description: "x".repeat(4999),
      twitchCategory: "x".repeat(139),
      countdownText: "x".repeat(119)
    });
  });

  it.each(["name", "title", "description", "twitchCategory", "countdownText"] as const)(
    "rejects known secrets in %s before truncation",
    (field) => {
      const profile = createDefaultStudioProfile();
      const secret = "local-key-fixture";
      const sensitive = `${"x".repeat(5100)} ${secret}`;
      let name = "Custom";
      const countdown = makeCountdown();
      if (field === "name") name = sensitive;
      else if (field === "countdownText") countdown.text = sensitive;
      else profile.platformPublishing[field] = sensitive;
      const custom = [builtInStreamTemplates[0]];
      const result = saveStreamTemplate(custom, name, profile, makeCollection(countdown), [secret], now, "custom-test");
      expect(result.ok).toBe(false);
      expect(result.custom).toBe(custom);
      expect(result.message).toBe("機密情報が含まれるため、配信テンプレートを保存できません。");
      expect(result.message).not.toContain(secret);
    }
  );

  it.each([
    ["token\nfragment", ["token\nfragment"]],
    ["token\u200bfragment", ["token fragment"]],
    ["Authorization:\u200bBearer fixture_payload_123", []]
  ] as const)("rejects sensitive raw or normalized text", (text, secrets) => {
    const profile = createDefaultStudioProfile();
    profile.platformPublishing.description = text;
    const result = saveStreamTemplate([], "Custom", profile, makeCollection(), secrets, now, "custom-test");
    expect(result.ok).toBe(false);
    expect(result.custom).toEqual([]);
    expect(result.message).toBe("機密情報が含まれるため、配信テンプレートを保存できません。");
  });

  it("omits user BGM, noncanonical scenes, blank categories and ambiguous countdowns", () => {
    const profile = createDefaultStudioProfile();
    profile.soundboard.bgm.selectedTrackId = "sb-bgm-local-clip";
    profile.platformPublishing.twitchCategory = " \n ";
    const scene = { ...makeCollection(makeCountdown(), makeCountdown()), activeSceneId: "scene-break" };
    const result = saveStreamTemplate([], "Custom", profile, scene, [], now, "custom-test");
    expect(result.custom).toEqual([{
      id: "custom-test", name: "Custom", title: profile.platformPublishing.title, description: ""
    }]);
  });

  it.each([
    [undefined, undefined],
    [now, undefined],
    [now - minute, undefined],
    [now + 1, 1],
    [now + 61 * minute, 60]
  ])("bounds a remaining countdown target of %s", (countdownTargetMs, countdownMinutes) => {
    const runtimeCaption = makeCountdown({ contentSource: "runtime-caption" });
    const collection = makeCollection(runtimeCaption, makeCountdown({ countdownTargetMs }));
    const result = saveStreamTemplate([], "Custom", createDefaultStudioProfile(), collection, [], now, "custom-test");
    expect(result.custom[0].countdownMinutes).toBe(countdownMinutes);
    expect(result.custom[0].countdownText !== undefined).toBe(countdownMinutes !== undefined);
  });

  it("rejects empty names and titles, normalized duplicates and a ninth custom template", () => {
    const profile = createDefaultStudioProfile();
    const save = (name: string, custom: readonly StreamTemplate[] = []) =>
      saveStreamTemplate(custom, name, profile, makeCollection(), [], now, "custom-test");
    expect(save("\n\u200b").ok).toBe(false);
    expect(save(" 雑談配信 ").ok).toBe(false);
    const initial = save("  First\tStream ");
    expect(initial.ok).toBe(true);
    expect(save("FIRST STREAM", initial.custom).ok).toBe(false);
    const full = Array.from({ length: 8 }, (_, index) => ({ ...initial.custom[0], name: `Template ${index}` }));
    expect(save("Ninth", full)).toMatchObject({ ok: false, custom: full });
    expect(save("Eighth", full.slice(1)).ok).toBe(true);
    profile.platformPublishing.title = "\n \t";
    expect(save("Custom").ok).toBe(false);
  });
});

describe("applyStreamTemplate", () => {
  it("changes only the allowlisted fields and reuses unchanged objects on subsequent application", () => {
    const profile = createDefaultStudioProfile();
    profile.platformPublishing.twitchCategoryId = "123";
    profile.platformPublishing.youtubeBroadcastId = "current-broadcast";
    profile.soundboard.bgm.muted = true;
    profile.soundboard.bgm.loop = false;
    const countdown = makeCountdown({ text: "Before", visible: false, locked: true });
    const caption = makeCountdown({ contentSource: "runtime-caption" });
    const collection = makeCollection(countdown, caption);
    const template = builtInStreamTemplates[2];
    const result = applyStreamTemplate(profile, collection, template, now);
    expect(result.profile).toEqual({
      ...profile,
      platformPublishing: {
        ...profile.platformPublishing, title: template.title, description: template.description, twitchCategory: "Music"
      },
      soundboard: { ...profile.soundboard, bgm: { ...profile.soundboard.bgm, selectedTrackId: "bgm-ambient-calm" } }
    });
    expect(result.profile.destination).toBe(profile.destination);
    expect(result.profile.soundboard.se).toBe(profile.soundboard.se);
    expect(result.notes).toEqual(["配信には保存済みの Twitch カテゴリ ID が優先されます。"]);
    expect(result.sceneCollection.activeSceneId).toBe(startingSoonId);
    expect(result.sceneCollection.transition).toBe(collection.transition);
    expect(result.sceneCollection.scenes[0]).toBe(collection.scenes[0]);
    const updated = result.sceneCollection.scenes[1];
    expect(updated.sources).toEqual([
      ...collection.scenes[1].sources.slice(0, -2),
      { ...countdown, text: "歌枠開始まで", countdownTargetMs: now + 5 * minute },
      caption
    ]);
    expect(updated.sources.at(-1)).toBe(caption);
    const repeated = applyStreamTemplate(result.profile, result.sceneCollection, template, now);
    expect(repeated.profile).toBe(result.profile);
    expect(repeated.sceneCollection).toBe(result.sceneCollection);
    expect(repeated.notes).toEqual([]);
  });

  it("keeps the existing category and updates the countdown in Starting Soon even when Main is active", () => {
    const profile = createDefaultStudioProfile();
    profile.platformPublishing.twitchCategory = "Science & Technology";
    profile.platformPublishing.twitchCategoryId = "42";
    const result = applyStreamTemplate(profile, makeCollection(makeCountdown()), builtInStreamTemplates[1], now);
    expect(result.profile.platformPublishing).toMatchObject({
      twitchCategory: "Science & Technology", twitchCategoryId: "42"
    });
    expect(result.sceneCollection.activeSceneId).toBe("scene-main");
    expect(result.sceneCollection.scenes[1].sources.at(-1)).toMatchObject({
      text: "ゲーム開始まで", countdownTargetMs: now + 3 * minute
    });
    expect(result.notes).toEqual([]);
  });

  it("reports absent options without creating sources or mutating unrelated scenes", () => {
    const profile = createDefaultStudioProfile();
    const collection = makeCollection();
    collection.scenes = collection.scenes.filter(({ id }) => id !== startingSoonId);
    const template = { ...builtInStreamTemplates[0], bgmTrackId: "se-chime" };
    const result = applyStreamTemplate(profile, collection, template, now);
    expect(result.profile.platformPublishing.title).toBe(template.title);
    expect(result.profile.soundboard).toBe(profile.soundboard);
    expect(result.sceneCollection).toBe(collection);
    expect(result.notes).toHaveLength(3);
  });

  it("skips ambiguous and invalid countdowns", () => {
    const profile = createDefaultStudioProfile();
    const template = builtInStreamTemplates[1];
    const ambiguous = makeCollection(makeCountdown(), makeCountdown());
    const result = applyStreamTemplate(profile, ambiguous, template, now);
    expect(result.sceneCollection).toBe(ambiguous);
    expect(result.notes).toHaveLength(1);
    const invalid = makeCollection(makeCountdown());
    const invalidResult = applyStreamTemplate(profile, invalid, { ...template, countdownMinutes: 0 }, now);
    expect(invalidResult.sceneCollection).toBe(invalid);
    expect(invalidResult.notes).toHaveLength(1);
  });
});
