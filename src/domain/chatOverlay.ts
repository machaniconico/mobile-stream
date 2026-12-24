import type { ChatOverlaySource, SceneDocument } from "./scene";
export type ChatOverlayStylePreset = "classic" | "card" | "bubble" | "neon";
export type ChatOverlayEntryAnimation = "none" | "fade" | "slide-up" | "pop";
export type ChatMessageKind = "normal" | "highlight" | "membership" | "moderator";
export type ChatTestEffectId = ChatMessageKind;

export const chatOverlaySchemaVersion = 2;
export const chatOverlayStylePresetIds: readonly ChatOverlayStylePreset[] = ["classic", "card", "bubble", "neon"];
export const chatOverlayEntryAnimationIds: readonly ChatOverlayEntryAnimation[] = ["none", "fade", "slide-up", "pop"];
export const chatMessageKinds: readonly ChatMessageKind[] = ["normal", "highlight", "membership", "moderator"];
export const chatOverlayEntryDurationRange = { min: 80, max: 1200, defaultValue: 280 } as const;
export const chatOverlayArrivalGraceMs = 3000;
export const chatOverlayLabelMaxLength = 16;
export const chatOverlayPinnedLabel = "固定";
export const chatOverlayRoleAccentColors = {
  pinned: "#2dd4bf",
  highlight: "#f59e0b",
  membership: "#22c55e",
  moderator: "#3b82f6"
} as const;

export interface ChatOverlayPresetTokens {
  label: string;
  defaultAccentColor: string;
  rowBackgroundColor: string;
  rowBackgroundOpacity: number;
  rowHeightRatio: number;
  rowGapRatio: number;
  rowRadiusRatio: number;
  accentBar: boolean;
}
export const chatOverlayPresetTokens: Record<ChatOverlayStylePreset, ChatOverlayPresetTokens> = {
  classic: {
    label: "クラシック",
    defaultAccentColor: "#2dd4bf",
    rowBackgroundColor: "#000000",
    rowBackgroundOpacity: 0,
    rowHeightRatio: 1.22,
    rowGapRatio: 0,
    rowRadiusRatio: 0.18,
    accentBar: false
  },
  card: {
    label: "カード",
    defaultAccentColor: "#38bdf8",
    rowBackgroundColor: "#0f172a",
    rowBackgroundOpacity: 0.72,
    rowHeightRatio: 1.5,
    rowGapRatio: 0.16,
    rowRadiusRatio: 0.28,
    accentBar: true
  },
  bubble: {
    label: "バブル",
    defaultAccentColor: "#a78bfa",
    rowBackgroundColor: "#1e293b",
    rowBackgroundOpacity: 0.86,
    rowHeightRatio: 1.6,
    rowGapRatio: 0.2,
    rowRadiusRatio: 0.8,
    accentBar: false
  },
  neon: {
    label: "ネオン",
    defaultAccentColor: "#22d3ee",
    rowBackgroundColor: "#0b1020",
    rowBackgroundOpacity: 0.55,
    rowHeightRatio: 1.5,
    rowGapRatio: 0.16,
    rowRadiusRatio: 0.2,
    accentBar: true
  }
};

export interface ChatOverlayStyleFields {
  stylePreset?: ChatOverlayStylePreset;
  showPlatformBadge?: boolean;
  showBadges?: boolean;
  highlightPinned?: boolean;
  entryAnimation?: ChatOverlayEntryAnimation;
  entryDurationMs?: number;
  accentColor?: string;
}
export type ResolvedChatOverlayStyle = Required<ChatOverlayStyleFields>;

export interface ChatOverlayEntryState {
  progress: number;
  opacity: number;
  translateY: number;
  scale: number;
}

export interface ChatOverlayRenderMessage {
  id: string;
  author: string;
  body: string;
  source: string;
  pinned: boolean;
  kind: ChatMessageKind;
  arrivedAtMs: number;
  amountLabel: string;
  badgeLabel: string;
  platformLabel: string;
  pinnedLabel: string;
}
export interface ChatOverlayRenderModel {
  schemaVersion: 1 | 2;
  style: ResolvedChatOverlayStyle;
  showAuthor: boolean;
  maxMessages: number;
  messages: ChatOverlayRenderMessage[];
  fallbackLines: string[];
}

export type ChatOverlayAccentRole = "none" | "pinned" | "highlight" | "membership" | "moderator";
export interface ChatOverlayFrameRow extends ChatOverlayRenderMessage {
  entry: ChatOverlayEntryState;
  accentRole: ChatOverlayAccentRole;
  accentColor: string | null;
}
export interface ChatOverlayFrame {
  rows: ChatOverlayFrameRow[];
  animating: boolean;
  nextChangeAtMs: number | null;
}

export interface ChatOverlayEffectsBinding {
  programOutputSupported: boolean;
  onTestEffect(effectId: ChatTestEffectId): void;
  onPinLatest(): void;
  onUnpin(): void;
}

export interface ChatOverlayEffectsPanelProps {
  source: ChatOverlaySource | null; // selectChatOverlayTargetSource の結果
  pinned: boolean; // chatReader.pinnedMessage !== null
  canPinLatest: boolean; // pinLatestChatMessage が状態を変えうる
  setupLocked: boolean;
  effects: ChatOverlayEffectsBinding;
  onStyleChange(fields: ChatOverlayStyleFields): void;
}
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export function normalizeChatOverlayStyleFields(value: unknown): ChatOverlayStyleFields {
  if (!record(value)) return {};
  const result: ChatOverlayStyleFields = {};
  const { entryDurationMs, accentColor } = value;
  const preset = chatOverlayStylePresetIds.find((id) => id === value.stylePreset);
  const animation = chatOverlayEntryAnimationIds.find((id) => id === value.entryAnimation);
  if (preset) result.stylePreset = preset;
  if (animation) result.entryAnimation = animation;
  for (const key of ["showPlatformBadge", "showBadges", "highlightPinned"] as const) {
    if (typeof value[key] === "boolean") result[key] = value[key];
  }
  const { min, max } = chatOverlayEntryDurationRange;
  if (finite(entryDurationMs)) result.entryDurationMs = Math.round(Math.min(max, Math.max(min, entryDurationMs)));
  if (typeof accentColor === "string" && /^#[0-9a-fA-F]{6}$/.test(accentColor)) result.accentColor = accentColor;
  return result;
}

export function resolveChatOverlayStyle(fields: unknown): ResolvedChatOverlayStyle {
  const valid = normalizeChatOverlayStyleFields(fields);
  return {
    stylePreset: "classic",
    showPlatformBadge: false,
    showBadges: false,
    highlightPinned: true,
    entryAnimation: "none",
    entryDurationMs: chatOverlayEntryDurationRange.defaultValue,
    accentColor: chatOverlayPresetTokens[valid.stylePreset ?? "classic"].defaultAccentColor,
    ...valid
  };
}

export function resolveChatPlatformLabel(source: string) {
  switch (source.trim().toLowerCase()) {
    case "youtube":
      return "YouTube";
    case "twitch":
      return "Twitch";
    case "mock":
      return "テスト";
    default:
      return "";
  }
}
export function resolveChatKindLabel(kind: ChatMessageKind) {
  switch (kind) {
    case "highlight":
      return "ハイライト";
    case "membership":
      return "メンバー";
    case "moderator":
      return "モデレーター";
    default:
      return "";
  }
}
export function selectChatOverlayTargetSource(scene: SceneDocument, selectedSourceId: string) {
  const chats = scene.sources.filter((s): s is ChatOverlaySource => s.kind === "chat");
  return chats.find((s) => s.id === selectedSourceId) ?? chats.find((s) => s.visible) ?? chats[0] ?? null;
}

export function evaluateChatOverlayEntry(
  animation: string,
  elapsedMs: number,
  durationMs: number
): ChatOverlayEntryState {
  if (
    !["fade", "slide-up", "pop"].includes(animation) ||
    !finite(elapsedMs) ||
    elapsedMs < 0 ||
    !finite(durationMs) ||
    durationMs <= elapsedMs
  )
    return { progress: 1, opacity: 1, translateY: 0, scale: 1 };
  const p = elapsedMs / durationMs;
  const opacity = 1 - (1 - p) ** 3;
  const bounce = 1 + 2.70158 * (p - 1) ** 3 + 1.70158 * (p - 1) ** 2;
  return {
    progress: p,
    opacity,
    translateY: animation === "slide-up" ? 1 - opacity : 0,
    scale: animation === "pop" ? 0.8 + 0.2 * bounce : 1
  };
}

type Starts = Readonly<Record<string, number>>;
export const chatOverlayTrackingKey = ({ id, pinned }: { id: string; pinned: boolean }) =>
  id && pinned ? id + "#pin" : id;

export function observeChatOverlayArrivals(
  previous: Starts,
  messages: readonly { id: string; pinned: boolean; arrivedAtMs: number }[],
  nowMs: number
): Starts {
  const starts: Record<string, number> = Object.create(null);
  for (const message of messages) {
    const key = chatOverlayTrackingKey(message);
    if (!key) continue;
    const age = nowMs - message.arrivedAtMs;
    starts[key] = Object.hasOwn(previous, key)
      ? previous[key]
      : message.arrivedAtMs > 0 && age >= 0 && age <= chatOverlayArrivalGraceMs
        ? nowMs
        : 0;
  }
  return starts;
}

const bounded = (value: unknown, max = chatOverlayLabelMaxLength) =>
  typeof value === "string" ? Array.from(value).slice(0, max).join("") : "";
function parseRows(json: unknown, max: number): ChatOverlayRenderMessage[] {
  if (typeof json !== "string") return [];
  let rows: unknown;
  try {
    rows = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(rows)) return [];
  const messages: ChatOverlayRenderMessage[] = [];
  for (const row of rows) {
    if (!record(row) || typeof row.author !== "string" || typeof row.body !== "string") continue;
    messages.push({
      author: bounded(row.author, 48),
      body: bounded(row.body, 240),
      source: bounded(row.source, 24),
      id: bounded(row.id, 64),
      kind: chatMessageKinds.find((k) => k === row.kind) ?? "normal",
      pinned: row.pinned === true,
      arrivedAtMs: finite(row.arrivedAtMs) && row.arrivedAtMs >= 0 ? row.arrivedAtMs : 0,
      platformLabel: bounded(row.platformLabel),
      badgeLabel: bounded(row.badgeLabel),
      amountLabel: bounded(row.amountLabel),
      pinnedLabel: bounded(row.pinnedLabel)
    });
    if (messages.length === max) break;
  }
  return messages;
}
export function parseChatOverlayPayload(payload: Record<string, unknown> | null | undefined): ChatOverlayRenderModel {
  const schemaVersion = payload?.chatSchemaVersion === chatOverlaySchemaVersion ? 2 : 1;
  const maxMessages = finite(payload?.maxMessages) ? Math.round(Math.max(1, Math.min(8, payload.maxMessages))) : 4;
  return {
    schemaVersion,
    style: resolveChatOverlayStyle(schemaVersion === 2 ? payload : null),
    showAuthor: typeof payload?.showAuthor === "boolean" ? payload.showAuthor : true,
    maxMessages,
    messages: parseRows(payload?.messagesJson, maxMessages),
    fallbackLines:
      typeof payload?.text === "string"
        ? payload.text
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean)
            .slice(0, maxMessages)
        : []
  };
}
export function resolveChatOverlayFrame(
  model: ChatOverlayRenderModel,
  nowMs: number,
  { startAtMsByKey, reduceMotion }: { startAtMsByKey?: Starts; reduceMotion?: boolean } = {}
): ChatOverlayFrame {
  const { style } = model;
  let nextChangeAtMs: number | null = null;
  const rows = model.messages.slice(0, model.maxMessages).map((row): ChatOverlayFrameRow => {
    const key = chatOverlayTrackingKey(row);
    const start =
      key && startAtMsByKey && Object.hasOwn(startAtMsByKey, key)
        ? (startAtMsByKey[key] ?? row.arrivedAtMs)
        : row.arrivedAtMs;
    const entry = evaluateChatOverlayEntry(
      reduceMotion || start <= 0 ? "none" : style.entryAnimation,
      nowMs - start,
      style.entryDurationMs
    );
    if (entry.progress < 1) nextChangeAtMs = Math.min(nextChangeAtMs ?? Infinity, start + style.entryDurationMs);
    const accentRole = row.kind !== "normal" ? row.kind : row.pinned && style.highlightPinned ? "pinned" : "none";
    return {
      ...row,
      entry,
      accentRole,
      accentColor: accentRole === "none" ? null : chatOverlayRoleAccentColors[accentRole]
    };
  });
  return { rows, animating: nextChangeAtMs !== null, nextChangeAtMs };
}

export const rgbaFromHex = (hex: string, alpha: number): string => {
  const normalized = hex.trim().replace(/^#/, "");
  const color = /^[0-9a-fA-F]{6}$/.test(normalized) ? normalized : "000000";
  const red = Number.parseInt(color.slice(0, 2), 16);
  const green = Number.parseInt(color.slice(2, 4), 16);
  const blue = Number.parseInt(color.slice(4, 6), 16);
  return `rgba(${red}, ${green}, ${blue}, ${Math.max(0, Math.min(1, alpha))})`;
};

export const chatEffectLabels = {
  normal: "通常",
  highlight: "ハイライト",
  membership: "メンバーシップ",
  moderator: "モデレーター"
};
export const chatAnimationLabels = { none: "なし", fade: "フェード", "slide-up": "スライド", pop: "ポップ" };
export const chatOverlayToggles = [
  ["showPlatformBadge", "配信先バッジ"],
  ["showBadges", "ロール・ハイライトバッジ"],
  ["highlightPinned", "固定コメントを強調"]
] as const;
export const chatOutputNote = "配信映像ではクラシック表示になります（プレビューのみ反映）";
export const chatSourceHint = "コメントオーバーレイがありません。ソースに「コメント」を追加してください。";
