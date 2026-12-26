import { readFileSync } from "node:fs";
import { isValidElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StreamTemplatesBinding } from "../native/useStreamTemplates";
import { MobileStudioTemplatesPanel } from "./MobileStudioTemplatesPanel";

vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useState: (initial: unknown) => {
    const index = cursor++;
    if (!(index in values)) values[index] = initial;
    return [values[index], (value: unknown) => { values[index] = value; }];
  }
}));
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
  StyleSheet: { create: (styles: unknown) => styles }
}));

const values: unknown[] = [];
let cursor = 0;

type Props = { children?: ReactNode; [key: string]: any };
const hosts = (node: ReactNode): Array<{ type: string; props: Props }> => {
  if (Array.isArray(node)) return node.flatMap(hosts);
  if (!isValidElement<Props>(node)) return [];
  const children = hosts(node.props.children);
  return typeof node.type === "string" ? [{ type: node.type, props: node.props }, ...children] : children;
};

const binding = (overrides: Partial<StreamTemplatesBinding> = {}): StreamTemplatesBinding => ({
  custom: [{ id: "custom", name: "カスタム", title: "配信", description: "" }],
  locked: false,
  canUndo: true,
  message: "",
  apply: vi.fn(),
  undo: vi.fn(),
  save: vi.fn(() => true),
  remove: vi.fn(),
  ...overrides
});

const render = (streamTemplates: StreamTemplatesBinding) => {
  cursor = 0;
  const elements = hosts(MobileStudioTemplatesPanel({ streamTemplates }));
  return {
    elements,
    input: elements.find(({ type }) => type === "TextInput")?.props,
    button: (label: string) => elements.find(({ type, props }) =>
      type === "Pressable" && props.accessibilityLabel === label
    )?.props
  };
};

beforeEach(() => { values.length = 0; });

describe("mobile stream template panel", () => {
  it("mounts beside backup and adds no parent screen hooks", () => {
    const source = readFileSync(new URL("./MobileStudioScreen.tsx", import.meta.url), "utf8");
    expect(source).toMatch(/<MobileStudioBackupPanel [^>]+\/>\}\s+\{streamTemplates && <MobileStudioTemplatesPanel streamTemplates=\{streamTemplates\} \/>\}/);
    expect(source.match(/^import .* from "react";$/gm)).toEqual([
      'import { useEffect, useLayoutEffect, useRef, useState, type ComponentRef, type ReactNode, type Ref } from "react";'
    ]);
    const hookCalls = source.match(/use(?:State|Ref|Effect|LayoutEffect)\(/g);
    expect(hookCalls).toHaveLength(47);
  });

  it("expands with accessible controls for Apply, Delete and Undo", () => {
    const streamTemplates = binding();
    const collapsed = render(streamTemplates);
    expect(collapsed.input).toBeUndefined();
    expect(collapsed.button("配信テンプレート")?.accessibilityState.expanded).toBe(false);
    collapsed.button("配信テンプレート")?.onPress();

    const open = render(streamTemplates);
    expect(open.button("配信テンプレート")?.accessibilityState.expanded).toBe(true);
    expect(open.button("雑談配信を削除")).toBeUndefined();
    open.button("歌枠を適用")?.onPress();
    open.button("カスタムを適用")?.onPress();
    open.button("カスタムを削除")?.onPress();
    open.button("テンプレートの適用を取り消す")?.onPress();
    expect(vi.mocked(streamTemplates.apply).mock.calls).toEqual([["stream-template-music"], ["custom"]]);
    expect(streamTemplates.remove).toHaveBeenCalledExactlyOnceWith("custom");
    expect(streamTemplates.undo).toHaveBeenCalledOnce();

    for (const { props } of open.elements.filter(({ type }) => type === "Pressable")) {
      expect(props.accessibilityRole).toBe("button");
      expect(props.style({ pressed: false })[0]).toMatchObject({ minWidth: 48, minHeight: 48 });
    }
    open.button("歌枠を適用")?.onFocus();
    expect(render(streamTemplates).button("歌枠を適用")?.style({ pressed: false })).toContainEqual({
      borderColor: "#99f6e4"
    });
  });

  it("locks Apply and Undo, enables Save for a nonblank name, and announces the result", () => {
    const streamTemplates = binding({ locked: true, message: "保存しました。" });
    render(streamTemplates).button("配信テンプレート")?.onPress();
    const open = render(streamTemplates);
    const apply = open.button("カスタムを適用");
    const undo = open.button("テンプレートの適用を取り消す");
    expect(apply?.accessibilityState.disabled).toBe(true);
    expect(undo?.accessibilityState.disabled).toBe(true);
    apply?.onPress();
    undo?.onPress();
    expect(streamTemplates.apply).not.toHaveBeenCalled();
    expect(streamTemplates.undo).not.toHaveBeenCalled();
    expect(open.button("カスタムを削除")?.disabled).toBe(false);
    expect(open.input).toMatchObject({ accessibilityLabel: "テンプレート名", placeholder: "例：週末雑談枠", value: "" });
    expect(open.input?.maxLength).toBeUndefined();
    expect(open.button("保存")?.disabled).toBe(true);
    open.input?.onChangeText(" 　");
    const blank = render(streamTemplates);
    expect(blank.button("保存")?.accessibilityState.disabled).toBe(true);
    blank.button("保存")?.onPress();
    blank.input?.onSubmitEditing();
    expect(streamTemplates.save).not.toHaveBeenCalled();

    const name = "x".repeat(60);
    blank.input?.onChangeText(name);
    expect(render(streamTemplates).button("保存")?.disabled).toBe(false);
    render(streamTemplates).button("保存")?.onPress();
    expect(streamTemplates.save).toHaveBeenCalledExactlyOnceWith(name);
    expect(render(streamTemplates).input?.value).toBe("");
    expect(render(streamTemplates).button("保存")?.disabled).toBe(true);
    expect(open.elements.find(({ props }) => props.role === "status")?.props).toMatchObject({
      "aria-live": "polite", accessibilityLiveRegion: "polite", children: "保存しました。"
    });
  });
});
