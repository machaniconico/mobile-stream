import { readFileSync } from "node:fs";
import { isValidElement, type ReactNode } from "react";
import { Share } from "react-native";
import { beforeEach, expect, it, vi } from "vitest";
import { MARKER_CATEGORIES } from "../domain/streamMarkers";
import { useStreamMarkers } from "../native/useStreamMarkers";
import { MobileStreamMarkersPanel } from "./MobileStreamMarkersPanel";

vi.mock("react", async original => ({ ...await original<typeof import("react")>(), useState: testState }));
vi.mock("react-native", () => ({
  Pressable: "Pressable", Text: "Text", TextInput: "TextInput", View: "View",
  StyleSheet: { create: (styles: unknown) => styles },
  Share: { share: vi.fn(), dismissedAction: "dismissed", sharedAction: "shared" }
}));
vi.mock("../native/useStreamMarkers", () => ({ useStreamMarkers: vi.fn() }));

const stream = { status: "live", startedAt: 10_000, elapsedSeconds: 12 } as const;
const marker = { elapsedSeconds: 12, category: "話題切替", label: "話題切替" } as const;
const chapters = "00:00 配信開始\n00:12 話題切替";
const warning = "10秒未満のチャプターがあります。";
const add = vi.fn();
const state: unknown[] = [];
let cursor = 0;

function testState(initial: unknown) {
  const index = cursor++;
  if (!(index in state)) state[index] = initial;
  return [state[index], (value: unknown) => {
    state[index] = typeof value === "function" ? value(state[index]) : value;
  }];
}

type Props = { children?: ReactNode; [key: string]: any };

function hosts(node: ReactNode): Array<{ type: string; props: Props }> {
  if (Array.isArray(node)) return node.flatMap(hosts);
  if (!isValidElement<Props>(node)) return [];
  if (typeof node.type === "function") return hosts((node.type as (props: Props) => ReactNode)(node.props));
  const nested = hosts(node.props.children);
  return typeof node.type === "string" ? [{ type: node.type, props: node.props }, ...nested] : nested;
}

function render() {
  cursor = 0;
  const elements = hosts(MobileStreamMarkersPanel(stream));
  return {
    elements,
    button: (label: string) => elements.find(({ type, props }) =>
      type === "Pressable" && props.accessibilityLabel === label)!.props,
    preview: elements.find(({ props }) => props.selectable)?.props,
    status: elements.filter(({ props }) => props.role === "status").at(-1)?.props
  };
}

function useBinding(overrides: Partial<ReturnType<typeof useStreamMarkers>> = {}) {
  vi.mocked(useStreamMarkers).mockReturnValue({
    markers: [], canAdd: true, add, feedback: "", chapters: "", warnings: [], sessionId: stream.startedAt, ...overrides
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  state.length = 0;
  useBinding();
});

it("mounts after mobile quick controls and adds no parent screen hooks", () => {
  const source = readFileSync(new URL("./MobileStudioScreen.tsx", import.meta.url), "utf8");
  expect(source).toMatch(/<MobileLiveQuickControlBar[\s\S]*?\/>\s*<MobileStreamMarkersPanel status=\{snapshot\.state\.status\} startedAt=\{snapshot\.state\.startedAt\}\s+elapsedSeconds=\{snapshot\.health\.elapsedSeconds\}/);
  expect(source.match(/^import .* from "react";$/gm)).toEqual([
    'import { useEffect, useLayoutEffect, useRef, useState, type ComponentRef, type ReactNode, type Ref } from "react";'
  ]);
  const screen = source.split("export const MobileStudioScreen =")[1].split("const MobileAvatarRigQualityPanel")[0];
  const hookCalls = (text: string) => text.match(/use(?:State|Ref|Effect|LayoutEffect)\(/g) ?? [];
  expect(hookCalls(screen)).toHaveLength(32);
  expect(hookCalls(source)).toHaveLength(47);
  render();
  expect(useStreamMarkers).toHaveBeenCalledWith(stream);
});

it("keeps details collapsed and buttons accessible, then adds with the selected preset and label", () => {
  const initial = render();
  expect(initial.button("マーカー詳細").accessibilityState.expanded).toBe(false);
  expect(initial.preview).toBeUndefined();
  const quickAdd = initial.button("見どころを追加");
  expect(quickAdd.accessibilityRole).toBe("button");
  expect(quickAdd.style({ pressed: false })[0]).toMatchObject({ minWidth: 48, minHeight: 48 });
  quickAdd.onFocus();
  expect(render().button("見どころを追加").style({ pressed: false })).toContainEqual({ borderColor: "#99f6e4" });
  quickAdd.onPress();
  expect(add).toHaveBeenCalledWith();

  initial.button("マーカー詳細").onPress();
  const expanded = render();
  expect(expanded.button("マーカー詳細").accessibilityState.expanded).toBe(true);
  expect(expanded.button("チャプターを共有").accessibilityState.disabled).toBe(true);
  for (const category of MARKER_CATEGORIES) {
    expect(expanded.button(category).accessibilityState.selected).toBe(category === "見どころ");
  }
  expanded.button("話題切替").onPress();
  expanded.elements.find(({ type }) => type === "TextInput")!.props.onChangeText("新しい話題");
  render().button("マーカーを追加").onPress();
  expect(add).toHaveBeenLastCalledWith("話題切替", "新しい話題");
  useBinding({ canAdd: false, feedback: "追加できません。" });
  const disabled = render();
  expect(disabled.button("見どころを追加").accessibilityState.disabled).toBe(true);
  expect(disabled.button("マーカーを追加").disabled).toBe(true);
  expect(disabled.status).toMatchObject({ role: "status", "aria-live": "polite", accessibilityLiveRegion: "polite",
    children: "追加できません。" });
});

it("shares chapter text and keeps the preview and warnings on dismissal or failure", async () => {
  useBinding({ markers: [marker], chapters, warnings: [warning] });
  render().button("マーカー詳細").onPress();
  vi.mocked(Share.share).mockResolvedValueOnce({ action: Share.sharedAction });
  await render().button("チャプターを共有").onPress();
  expect(Share.share).toHaveBeenCalledWith({ message: chapters });
  expect(render().status?.children).toBe("チャプターを共有しました。");

  useBinding({ markers: [marker, marker], chapters, warnings: [warning] });
  expect(render().status).toBeUndefined();
  vi.mocked(Share.share).mockResolvedValueOnce({ action: Share.dismissedAction });
  await render().button("チャプターを共有").onPress();
  expect(render().status?.children).toBe("共有をキャンセルしました。");
  expect(render().preview).toMatchObject({ selectable: true, children: chapters });

  vi.mocked(Share.share).mockRejectedValueOnce(new Error("share sheet unavailable"));
  await render().button("チャプターを共有").onPress();
  const failed = render();
  expect(failed.status?.children).toContain("テキストを選択してコピー");
  expect(failed.preview).toMatchObject({ selectable: true, children: chapters });
  expect(failed.elements.some(({ props }) => props.children === warning)).toBe(true);
});
