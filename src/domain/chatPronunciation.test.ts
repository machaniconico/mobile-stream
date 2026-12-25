import { expect, it } from "vitest";
import {
  applyPronunciationDictionary, formatMutedAuthorsInput, formatPronunciationDictionaryInput, isAuthorMuted,
  normalizeMutedAuthors, normalizeMutedAuthorsInput, normalizePronunciationEntries,
  parsePronunciationDictionaryInput, toggleMutedAuthor
} from "./chatPronunciation";
import {
  createChatMessage, createDefaultChatReaderSettings, createDefaultChatReaderState, createSpeechText,
  enqueueChatMessage, pinChatMessage, selectChatOverlayMessages, selectRichChatOverlayMessages, updateChatReaderSettings
} from "./chatReader";
import { createDefaultStudioProfile } from "./profiles";
import { createSource } from "./scene";

it("keeps the first normalized rule and only splits at the first equals sign", () => {
  const entries = parsePronunciationDictionaryInput("  Ab   c ＝ え  び=し\r\naB c=あと\ninvalid\n=なし\n\nw=");
  expect(formatPronunciationDictionaryInput(entries)).toBe("Ab c=え び=し\nw=");
  expect(applyPronunciationDictionary("a W b w", entries)).toBe("a b");
});

it("matches the longest literal once, including Unicode, regex syntax and literal dollars", () => {
  const rules = parsePronunciationDictionaryInput("a=b\nab=a\nb=c\n.*[x](+)?|^$=$&\n猫🐈=ねこ");
  expect(applyPronunciationDictionary("AB a B .*[x](+)?|^$ 猫🐈", rules)).toBe("a b c $& ねこ");
  expect(applyPronunciationDictionary("x", undefined)).toBe("x");
});

it("bounds rules and normalized authors without splitting emoji or evicting existing mutes", () => {
  const names = Array.from({ length: 55 }, (_, i) => String(i));
  const rules = normalizePronunciationEntries(names.map(name => ({ from: name + "🐈".repeat(30), to: "あ".repeat(80) })));
  expect(rules).toHaveLength(32);
  expect(rules[0]).toEqual({ from: "0" + "🐈".repeat(19), to: "あ".repeat(60) });
  expect(rules[10].from).toHaveLength(40);
  expect(normalizeMutedAuthors(names)).toEqual(names.slice(0, 48));
  expect(toggleMutedAuthor(names, "new")).toEqual(names.slice(0, 48));
});

it("matches exact normalized author names only", () => {
  const names = normalizeMutedAuthorsInput(" A  b\r\n猫\n a B\n\n犬");
  expect(names).toEqual(["a b", "猫", "犬"]);
  expect(isAuthorMuted(" A B ", names)).toBe(true);
  expect(isAuthorMuted("A", names)).toBe(false);
  expect(toggleMutedAuthor(names, " a   B")).toEqual(["猫", "犬"]);
  expect(toggleMutedAuthor(undefined, " ME ")).toEqual(["me"]);
});

it("round-trips muted author names containing commas when another line is appended", () => {
  const muted = toggleMutedAuthor(toggleMutedAuthor(undefined, "Smith, John"), "山田、太郎");
  const input = formatMutedAuthorsInput(muted);
  expect(input).toBe("smith, john\n山田、太郎");
  const updated = normalizeMutedAuthorsInput(input + "\nx");
  expect(updated).toEqual(["smith, john", "山田、太郎", "x"]);
  expect(isAuthorMuted("Smith, John", updated)).toBe(true);
  expect(isAuthorMuted("山田、太郎", updated)).toBe(true);
  expect(isAuthorMuted("Smith", updated)).toBe(false);
  expect(isAuthorMuted("John", updated)).toBe(false);
});

it("purges queue and pin, keeps history and filters both overlays and future speech", () => {
  const a = createChatMessage({ author: "Ann", body: "hello" });
  const b = createChatMessage({ author: "Anna", body: "Ann" });
  const before = pinChatMessage(enqueueChatMessage(enqueueChatMessage(createDefaultChatReaderState(), a), b), a.id);
  const muted = updateChatReaderSettings(before, { mutedAuthors: [" ANN "] });
  expect(muted.queue).toEqual([b]);
  expect(muted.pinnedMessage).toBeNull();
  expect(muted.history).toEqual([b, a]);
  expect(pinChatMessage(muted, a.id)).toBe(muted);
  expect(selectChatOverlayMessages(muted).map(m => m.author)).toEqual(["Anna"]);
  expect(selectRichChatOverlayMessages(muted).map(m => m.author)).toEqual(["Anna"]);
  expect(createSpeechText(a, muted.settings)).toBeNull();
  expect(enqueueChatMessage(muted, createChatMessage({ author: "ann", body: "again" })).queue).toEqual([b]);
  expect(createSpeechText(b, { ...muted.settings, mutedWords: ["ann"] })).toBeNull();
});

it("redacts before dictionary matching and after substitution, before truncating", () => {
  const settings = { ...createDefaultChatReaderSettings(), maxMessageLength: 40,
    pronunciationDictionary: parsePronunciationDictionaryInput("猫=ねこ\nexample=bad\n合言葉=access_token=" + "z".repeat(42)) };
  const message = createChatMessage({ author: "猫", body: "https://example.com 合言葉" });
  expect(createSpeechText(message, settings)).toBe("ねこ says link omitted access_token=[redacted]");
  expect(createSpeechText(message, { ...settings, readAuthorName: false })).toBe("link omitted access_token=[redacted]");
});

it("preserves defaults, arity and profile shapes after clearing optional fields", () => {
  const defaults = createDefaultChatReaderSettings();
  expect(Object.keys(defaults)).toHaveLength(15);
  expect(defaults).not.toHaveProperty("mutedAuthors");
  expect(defaults).not.toHaveProperty("pronunciationDictionary");
  const state = updateChatReaderSettings(createDefaultChatReaderState(), {
    mutedAuthors: [" A "], pronunciationDictionary: [{ from: " w ", to: " わら " }]
  });
  expect(state.settings).toEqual({ ...defaults, mutedAuthors: ["a"], pronunciationDictionary: [{ from: "w", to: "わら" }] });
  expect(updateChatReaderSettings(state, { mutedAuthors: [], pronunciationDictionary: [] }).settings).toStrictEqual(defaults);
  expect(enqueueChatMessage.length).toBe(2);
  const profile = createDefaultStudioProfile();
  expect(Object.keys(profile)).toHaveLength(12);
  expect(Object.keys(profile.broadcastMixer)).toHaveLength(3);
  expect(Object.keys(createSource("chat"))).toHaveLength(15);
});
