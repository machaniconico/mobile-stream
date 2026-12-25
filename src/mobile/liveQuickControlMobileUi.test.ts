import { readFileSync } from "node:fs";
import { Children, isValidElement, type ReactElement } from "react";
import { expect, it, vi } from "vitest";
import { createDefaultStudioProfile } from "../domain/profiles";
import { MobileLiveQuickControlBar } from "./MobileLiveQuickControlBar";

vi.mock("react-native", () => ({
  Pressable: "Pressable", Text: "Text", View: "View", StyleSheet: { create: (styles: unknown) => styles }
}));
type Status = { scope: { setupLocked: boolean }; message: string };
const state = vi.hoisted(() => ({ locked: false, status: undefined as Status | undefined }));
vi.mock("react", async original => ({
  ...await original<typeof import("react")>(),
  useRef: (current: unknown) => ({ current }),
  useState: (initial: boolean | Status) => typeof initial === "boolean"
    ? [state.locked, (value: boolean) => { state.locked = value; }]
    : [state.status ?? initial, (value: Status | ((current: Status) => Status)) => {
      state.status = typeof value === "function" ? value(state.status ?? initial) : value;
    }]
}));

it("keeps the parent React import and hook count unchanged", () => {
  const source = readFileSync(new URL("./MobileStudioScreen.tsx", import.meta.url), "utf8");
  expect(source.match(/^import .* from "react";$/gm)).toEqual([
    'import { useEffect, useLayoutEffect, useRef, useState, type ComponentRef, type ReactNode, type Ref } from "react";'
  ]);
  const body = source.split("export const MobileStudioScreen =")[1].split("const MobileAvatarRigQualityPanel")[0];
  expect(body.match(/\buse[A-Z]\w*/g)).toHaveLength(52);
  expect(body).toMatch(/styles\.transport\}[\s\S]*?<MobileLiveQuickControlBar/);
});

it("keeps setup-lock guidance visible and unique as feedback changes while live", () => {
  const micGuidance = "配信中・処理中はマイク切替できません。緊急時はプライバシー保護を使用してください。";
  const props = {
    profile: createDefaultStudioProfile(), scenes: ["本番", "休憩", "待機", "終了", "予備"].map(id => ({ id, name: id })),
    activeSceneId: "本番", setupLocked: true, sceneSwitchLocked: false, streamStatus: "live" as const,
    onProfileChange: vi.fn(), onSceneSwitch: vi.fn(), onPrivacyShieldActivate: vi.fn()
  };
  type Button = ReactElement<{ accessibilityLabel: string; disabled: boolean; onPress(): void }>;
  type TextLine = ReactElement<{ role?: string; "aria-live"?: string; children: string }>;
  function render(setupLocked = true) {
    const nodes = Children.toArray(MobileLiveQuickControlBar({
      ...props, setupLocked, streamStatus: setupLocked ? "live" : "idle"
    }).props.children);
    const buttons = nodes.filter((node): node is Button => isValidElement(node) && node.type === "Pressable");
    const lines = nodes.filter((node): node is TextLine => isValidElement(node) && node.type === "Text");
    return { buttons, lines: lines.map(line => line.props) };
  }
  const { buttons: initial, lines } = render();
  expect(initial.map(button => button.props.accessibilityLabel)).toEqual([
    "操作ロック", "シーン1：本番", "シーン2：休憩", "シーン3：待機", "シーン4：終了", "マイク ON"
  ]);
  expect(lines.map(line => line.children)).toEqual([micGuidance]);
  expect(initial[5].props.disabled).toBe(true);
  initial[0].props.onPress();
  const { buttons: locked, lines: lockedLines } = render();
  expect(locked[0].props.accessibilityLabel).toBe("ロック中");
  expect(locked.slice(1).every(button => button.props.disabled)).toBe(true);
  expect(lockedLines.map(line => line.children)).toEqual([micGuidance, "クイック操作：ロック中"]);
  locked[0].props.onPress();
  const { buttons: unlocked } = render();
  unlocked[2].props.onPress();
  expect(unlocked[5].props.disabled).toBe(true);
  expect(props.onSceneSwitch).toHaveBeenCalledWith("休憩");
  expect(props.onProfileChange).not.toHaveBeenCalled();
  const { lines: switchedLines } = render();
  expect(switchedLines.map(line => line.children)).toEqual([micGuidance, "シーン切替：休憩"]);
  expect(switchedLines[1]).toMatchObject({ role: "status", "aria-live": "polite" });

  state.status = { scope: { setupLocked: true }, message: micGuidance };
  const { lines: blockedLines } = render();
  expect(blockedLines.map(line => line.children)).toEqual([micGuidance]);
  expect(blockedLines[0].role).toBeUndefined();

  expect(render(false).lines).toEqual([]);
  const micReady = render(false).buttons[5];
  expect(micReady.props.disabled).toBe(false);
  micReady.props.onPress();
  expect(props.onProfileChange.mock.calls[0][0].broadcastMixer.mic.muted).toBe(true);
});
