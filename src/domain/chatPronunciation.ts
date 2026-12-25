import { truncateDisplayText } from "./captionDisplayText";

export interface ChatPronunciationEntry {
  from: string;
  to: string;
}

export const MAX_PRONUNCIATION_ENTRIES = 32;
export const MAX_PRONUNCIATION_FROM_LENGTH = 40;
export const MAX_PRONUNCIATION_TO_LENGTH = 60;
export const MAX_MUTED_AUTHORS = 48;

const clean = (value: string) => value.replace(/\s+/g, " ").trim();
const authorKey = (value: string) => clean(value).toLowerCase();
// Fold each character separately so final sigma also matches the Unicode /iu pattern.
const ruleKey = (value: string) => Array.from(value, c => c.toLowerCase().replace("ς", "σ").replace("ſ", "s")).join("");

export function normalizePronunciationEntries(entries: readonly ChatPronunciationEntry[] | undefined): ChatPronunciationEntry[] {
  // The first occurrence wins, including duplicates created by truncation.
  const result = new Map<string, ChatPronunciationEntry>();
  for (const entry of entries ?? []) {
    const from = truncateDisplayText(clean(entry.from), MAX_PRONUNCIATION_FROM_LENGTH);
    const key = ruleKey(from);
    if (!from || result.has(key)) continue;
    result.set(key, { from, to: truncateDisplayText(clean(entry.to), MAX_PRONUNCIATION_TO_LENGTH) });
    if (result.size === MAX_PRONUNCIATION_ENTRIES) break;
  }
  return [...result.values()];
}

export function parsePronunciationDictionaryInput(raw: string): ChatPronunciationEntry[] {
  const entries: ChatPronunciationEntry[] = [];
  for (const line of raw.split(/[\r\n]/)) {
    const index = line.search(/[=＝]/);
    if (index >= 0) entries.push({ from: line.slice(0, index), to: line.slice(index + 1) });
  }
  return normalizePronunciationEntries(entries);
}

export const formatPronunciationDictionaryInput = (entries: readonly ChatPronunciationEntry[] | undefined): string =>
  normalizePronunciationEntries(entries).map(({ from, to }) => `${from}=${to}`).join("\n");

export function applyPronunciationDictionary(text: string, entries: readonly ChatPronunciationEntry[] | undefined): string {
  const rules = normalizePronunciationEntries(entries).sort((a, b) => b.from.length - a.from.length);
  if (!rules.length) return text;
  const readings = new Map(rules.map(({ from, to }) => [ruleKey(from), to]));
  const pattern = rules.map(({ from }) => from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  let removed = false;
  const result = text.replace(new RegExp(pattern, "giu"), match => {
    const reading = readings.get(ruleKey(match)) ?? match;
    if (!reading) removed = true;
    return reading;
  });
  return removed ? clean(result) : result;
}

export function normalizeMutedAuthors(authors: readonly string[] | undefined): string[] {
  const names = new Set<string>();
  for (const author of authors ?? []) {
    const name = authorKey(author);
    if (name) names.add(name);
    if (names.size === MAX_MUTED_AUTHORS) break;
  }
  return [...names];
}

export const normalizeMutedAuthorsInput = (raw: string): string[] =>
  normalizeMutedAuthors(raw.split(/\r?\n/));

export const formatMutedAuthorsInput = (authors: readonly string[] | undefined): string =>
  normalizeMutedAuthors(authors).join("\n");

export function toggleMutedAuthor(authors: readonly string[] | undefined, author: string): string[] {
  const names = normalizeMutedAuthors(authors);
  const key = authorKey(author);
  if (names.includes(key)) return names.filter(name => name !== key);
  return key && names.length < MAX_MUTED_AUTHORS ? [...names, key] : names;
}

export const isAuthorMuted = (author: string, mutedAuthors: readonly string[] | undefined): boolean =>
  !!mutedAuthors?.length && normalizeMutedAuthors(mutedAuthors).includes(authorKey(author));
