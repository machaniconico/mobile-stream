import { expect, it } from "vitest";
import { canExecuteQuickControlAction, formatQuickControlFeedback, resolveStudioShortcutAction } from "./liveQuickControl";

const state = { controlLocked: false, sceneSwitchLocked: false, setupLocked: true, hasSoundboard: true, sceneCount: 4 };
const locked = { ...state, controlLocked: true };
const alt = { key: "m", altKey: true };
const shield = { type: "activate-privacy-shield" } as const;

it.each([
  ["1", "¡", { type: "switch-scene", index: 0 }],
  ["2", "™", { type: "switch-scene", index: 1 }],
  ["3", "£", { type: "switch-scene", index: 2 }],
  ["4", "¢", { type: "switch-scene", index: 3 }],
  ["M", "µ", { type: "toggle-mic-mute" }],
  ["B", "∫", { type: "toggle-bgm" }],
  ["E", "´", { type: "trigger-se", padIndex: 0 }],
  ["E", "Dead", { type: "trigger-se", padIndex: 0 }],
  ["L", "¬", { type: "toggle-control-lock" }],
  ["P", "π", shield]
] as const)("resolves Alt+%s with key or Option symbol %s", (key, symbol, action) => {
  const code = (Number(key) ? "Digit" : "Key") + key;
  expect(resolveStudioShortcutAction({ ...alt, key }, state)).toEqual(action);
  expect(resolveStudioShortcutAction({ ...alt, key: symbol, code }, locked)).toEqual(action);
  expect(canExecuteQuickControlAction(action, { ...state, setupLocked: false }).allowed).toBe(true);
  expect(canExecuteQuickControlAction(action, { ...locked, setupLocked: false })).toEqual(["L", "P"].includes(key)
    ? { allowed: true }
    : { allowed: false, reason: "誤操作ロック中です。解除してから操作してください。" });
  expect(formatQuickControlFeedback(action)).toBeTruthy();
});

const escape = { key: "Escape", shiftKey: true };
it.each([state, locked])("blocks mic changes during setup lock and keeps lock and privacy controls available", context => {
  expect(canExecuteQuickControlAction({ type: "toggle-mic-mute" }, context)).toEqual({
    allowed: false,
    reason: "配信中・処理中はマイク切替できません。緊急時はプライバシー保護を使用してください。"
  });
  expect(canExecuteQuickControlAction({ type: "toggle-control-lock" }, context)).toEqual({ allowed: true });
  for (const event of [escape, { key: "p", altKey: true }]) {
    const action = resolveStudioShortcutAction(event, context);
    expect(action).toEqual(shield);
    expect(canExecuteQuickControlAction(action!, context)).toEqual({ allowed: true });
  }
});

it.each([{ repeat: true }, { isComposing: true }, { ctrlKey: true }, { metaKey: true }])("ignores %o", guard => {
  for (const event of [alt, escape]) expect(resolveStudioShortcutAction({ ...event, ...guard }, state)).toBeNull();
});

it("reserves Shift+Escape in editors, and leaves dialogs alone", () => {
  for (const target of [{ targetTagName: "InPut" }, { targetTagName: "TEXTAREA" },
    { targetTagName: "select" }, { targetIsContentEditable: true }]) {
    for (const key of ["p", "m", "l", "1"]) expect(resolveStudioShortcutAction({ ...alt, key, ...target }, locked)).toBeNull();
    expect(resolveStudioShortcutAction({ ...escape, ...target }, locked)).toEqual(shield);
  }
  expect(resolveStudioShortcutAction({ key: "", code: "Escape", shiftKey: true }, locked)).toEqual(shield);
  for (const event of [alt, escape]) expect(resolveStudioShortcutAction(event, { ...state, modalOpen: true })).toBeNull();
  for (const event of [{ key: "m" }, { ...alt, key: "5" }, { ...alt, shiftKey: true }]) {
    expect(resolveStudioShortcutAction(event, state)).toBeNull();
  }
});

it("checks scene and sound availability independently of live setup", () => {
  const scene = { type: "switch-scene", index: 2 } as const;
  expect(canExecuteQuickControlAction(scene, { ...state, sceneCount: 2 }).allowed).toBe(false);
  expect(canExecuteQuickControlAction(scene, { ...state, sceneSwitchLocked: true }).allowed).toBe(false);
  for (const key of ["b", "e"]) {
    expect(canExecuteQuickControlAction(resolveStudioShortcutAction({ ...alt, key }, state)!, { ...state, hasSoundboard: false }).allowed).toBe(false);
  }
  expect(formatQuickControlFeedback(scene, "休憩")).toBe("シーン切替：休憩");
  expect(formatQuickControlFeedback({ type: "toggle-mic-mute" }, "ON")).toBe("マイク：ON");
});
