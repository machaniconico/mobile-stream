export type QuickShortcutAction =
  | { type: "switch-scene"; index: 0 | 1 | 2 | 3 }
  | { type: "toggle-mic-mute" }
  | { type: "toggle-bgm" }
  | { type: "trigger-se"; padIndex: 0 }
  | { type: "toggle-control-lock" }
  | { type: "activate-privacy-shield" };

type ShortcutEvent = {
  key: string;
  code?: string;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  targetTagName?: string;
  targetIsContentEditable?: boolean;
};

export const quickSceneIndices = [0, 1, 2, 3] as const;
const shortcuts = new Map<string, QuickShortcutAction>([
  ["m", { type: "toggle-mic-mute" }],
  ["b", { type: "toggle-bgm" }],
  ["e", { type: "trigger-se", padIndex: 0 }],
  ["l", { type: "toggle-control-lock" }],
  ["p", { type: "activate-privacy-shield" }]
]);
for (const index of quickSceneIndices) shortcuts.set(String(index + 1), { type: "switch-scene", index });

// Resolve locked shortcuts too, so the caller can announce why they were blocked.
export function resolveStudioShortcutAction(
  event: ShortcutEvent,
  context: { modalOpen?: boolean; controlLocked: boolean }
): QuickShortcutAction | null {
  if (event.repeat || event.isComposing || context.modalOpen || event.ctrlKey || event.metaKey) return null;
  if (event.shiftKey && !event.altKey && (event.code === "Escape" || event.key === "Escape")) {
    return { type: "activate-privacy-shield" };
  }
  if (!event.altKey || event.shiftKey || event.targetIsContentEditable ||
      /^(input|textarea|select)$/i.test(event.targetTagName ?? "")) return null;
  // Option may produce a symbol or a dead key on macOS.
  const physical = event.code?.match(/^(?:Digit([1-4])|Key([MBELP]))$/);
  const key = physical ? physical[1] ?? physical[2] : event.key;
  return shortcuts.get(key.toLowerCase()) ?? null;
}

export function canExecuteQuickControlAction(action: QuickShortcutAction, state: {
  controlLocked: boolean;
  sceneSwitchLocked: boolean;
  setupLocked: boolean;
  hasSoundboard: boolean;
  sceneCount: number;
}): { allowed: boolean; reason?: string } {
  if (action.type === "toggle-control-lock" || action.type === "activate-privacy-shield") return { allowed: true };
  if (action.type === "toggle-mic-mute" && state.setupLocked) {
    return { allowed: false, reason: "配信中・処理中はマイク切替できません。緊急時はプライバシー保護を使用してください。" };
  }
  if (state.controlLocked) return { allowed: false, reason: "誤操作ロック中です。解除してから操作してください。" };
  if (action.type === "switch-scene") {
    if (state.sceneSwitchLocked) return { allowed: false, reason: "操作中はシーンを切り替えられません。" };
    if (action.index >= state.sceneCount) return { allowed: false, reason: "シーンがありません。" };
  }
  if ((action.type === "toggle-bgm" || action.type === "trigger-se") && !state.hasSoundboard) {
    return { allowed: false, reason: "サウンドボードを利用できません。" };
  }
  return { allowed: true };
}

export const STUDIO_SHORTCUT_GUIDE = [
  ["Alt+1〜4", "シーン切替"],
  ["Alt+M", "マイクのミュート切替"],
  ["Alt+B", "BGMの再生・一時停止"],
  ["Alt+E", "最初の効果音を再生"],
  ["Alt+L", "クイック操作のロック・解除"],
  ["Alt+P / Shift+Escape", "プライバシー保護（Shift+Escape は入力中も有効）"]
] as const;

export function formatQuickControlFeedback(action: QuickShortcutAction, detail?: string): string {
  switch (action.type) {
    case "switch-scene": return `シーン切替：${detail || action.index + 1}`;
    case "toggle-mic-mute": return `マイク：${detail || "ミュート切替"}`;
    case "toggle-bgm": return `BGM：${detail || "再生切替"}`;
    case "trigger-se": return `効果音：${detail || "再生"}`;
    case "toggle-control-lock": return `クイック操作：${detail || "ロック切替"}`;
    case "activate-privacy-shield": return "プライバシー保護を要求しました。";
  }
}
