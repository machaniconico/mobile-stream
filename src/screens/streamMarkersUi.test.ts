import { readFileSync } from "node:fs";
import { isValidElement, useEffect, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MARKER_CATEGORIES } from "../domain/streamMarkers";
import { useStreamMarkers } from "../native/useStreamMarkers";
import { StreamMarkersPanel } from "./StreamMarkersPanel";

vi.mock("../native/useStreamMarkers", () => ({ useStreamMarkers: vi.fn() }));
vi.mock("react", async original => ({
  ...await original<typeof import("react")>(), useState: testState, useEffect: vi.fn(), useId: () => "marker-details"
}));

const stream = { status: "live", startedAt: 10_000, elapsedSeconds: 12 } as const;
const chapters = "00:00 配信開始\n00:12 話題切替";
const warning = "10秒未満のチャプターがあります。";
const marker = { elapsedSeconds: 12, category: "話題切替", label: "話題切替" } as const;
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

function render(overrides: Partial<Parameters<typeof StreamMarkersPanel>[0]> = {}) {
  cursor = 0;
  const elements = hosts(StreamMarkersPanel({ ...stream, ...overrides }));
  return {
    elements,
    button: (label: string) => elements.find(({ type, props }) => type === "button" &&
      (props["aria-label"] === label || props.children === label))!.props,
    element: (type: string) => elements.find(element => element.type === type)!.props
  };
}

function useBinding(overrides: Partial<ReturnType<typeof useStreamMarkers>> = {}) {
  vi.mocked(useStreamMarkers).mockReturnValue({
    markers: [], canAdd: true, add, feedback: "", chapters: "", warnings: [], sessionId: stream.startedAt, ...overrides
  });
}

beforeEach(() => {
  state.length = 0;
  useBinding();
});
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("mounts after quick controls and forwards the current stream and modal state", () => {
  const source = readFileSync(new URL("./StudioScreen.tsx", import.meta.url), "utf8");
  expect(source).toMatch(/<LiveQuickControlBar[\s\S]*?\/>\s*<StreamMarkersPanel status=\{snapshot\.state\.status\} startedAt=\{snapshot\.state\.startedAt\}\s+elapsedSeconds=\{snapshot\.health\.elapsedSeconds\} modalOpen=\{onboarding\?\.presentation\.wizardOpen\}/);
  render({ modalOpen: true });
  expect(useStreamMarkers).toHaveBeenCalledWith(stream);
});

it("keeps details collapsed, adds the default, then uses the selected category and optional label", () => {
  const initial = render();
  const disclosure = initial.button("マーカー詳細");
  const quickAdd = initial.button("見どころを追加");
  expect(disclosure["aria-expanded"]).toBe(false);
  expect(initial.elements.some(({ type }) => type === "textarea")).toBe(false);
  expect(quickAdd["aria-keyshortcuts"]).toBe("Alt+K");
  expect(initial.elements.some(({ type, props }) => type === "span" &&
    Array.isArray(props.children) && props.children.join("") === "マーカー 0件")).toBe(true);
  quickAdd.onClick();
  expect(add).toHaveBeenCalledWith();

  disclosure.onClick();
  const expanded = render();
  expect(expanded.button("マーカー詳細")["aria-expanded"]).toBe(true);
  expect(expanded.button("チャプターをコピー").disabled).toBe(true);
  expect(expanded.element("textarea")).toMatchObject({ readOnly: true, value: "" });
  for (const category of MARKER_CATEGORIES) {
    expect(expanded.button(category)["aria-pressed"]).toBe(category === "見どころ");
  }
  expanded.button("話題切替").onClick();
  expanded.element("input").onChange({ target: { value: "新しい話題" } });
  render().button("マーカーを追加").onClick();
  expect(add).toHaveBeenLastCalledWith("話題切替", "新しい話題");
  useBinding({ canAdd: false, feedback: "追加できません。" });
  expect(render().button("見どころを追加").disabled).toBe(true);
  expect(render().button("マーカーを追加").disabled).toBe(true);
  expect(render().elements.some(({ props }) => props.role === "status" && props["aria-live"] === "polite" &&
    props.children === "追加できません。")).toBe(true);
});

it("adds with physical Option+K and logical Alt+K only outside inputs, edits and dialogs", () => {
  const addEventListener = vi.fn();
  const removeEventListener = vi.fn();
  const querySelector = vi.fn();
  vi.stubGlobal("window", { addEventListener, removeEventListener });
  vi.stubGlobal("document", { querySelector });
  const bind = (modalOpen?: boolean) => {
    render({ modalOpen });
    return vi.mocked(useEffect).mock.lastCall![0]();
  };
  const cleanup = bind();
  const listener = addEventListener.mock.lastCall![1];
  const press = (overrides: Record<string, unknown> = {}) => {
    const preventDefault = vi.fn();
    addEventListener.mock.lastCall![1]({ key: "k", altKey: true, preventDefault, ...overrides });
    return preventDefault;
  };
  expect(press({ key: "˚", code: "KeyK" })).toHaveBeenCalledOnce();
  expect(press({ key: "K" })).toHaveBeenCalledOnce();
  for (const overrides of [
    { altKey: false }, { key: "m", code: "KeyM" }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true },
    { repeat: true }, { isComposing: true }, { defaultPrevented: true }, { target: { isContentEditable: true } },
    ...["input", "textarea", "select"].map(tag => ({ target: { closest: (selector: string) =>
      selector.split(", ").includes(tag) ? {} : null } }))
  ]) expect(press(overrides)).not.toHaveBeenCalled();
  querySelector.mockReturnValue({});
  expect(press()).not.toHaveBeenCalled();
  expect(querySelector).toHaveBeenLastCalledWith('[role="dialog"][aria-modal="true"]');
  cleanup?.();
  expect(removeEventListener).toHaveBeenCalledWith("keydown", listener);
  querySelector.mockReturnValue(null);
  bind(true);
  expect(press()).not.toHaveBeenCalled();
  expect(add.mock.calls).toEqual([[], []]);
  expect(render().button("マーカー詳細")["aria-expanded"]).toBe(false);

  useBinding({ canAdd: false });
  addEventListener.mockClear();
  bind();
  expect(addEventListener).not.toHaveBeenCalled();
});

it("copies plain chapter text and leaves a selectable preview on missing or rejected clipboard", async () => {
  useBinding({ markers: [marker], chapters, warnings: [warning] });
  render().button("マーカー詳細").onClick();
  const writeText = vi.fn().mockResolvedValue(undefined);
  const status = () => render().elements.filter(({ props }) => props.role === "status").at(-1)!.props;

  vi.stubGlobal("navigator", { clipboard: { writeText } });
  await render().button("チャプターをコピー").onClick();
  expect(writeText).toHaveBeenCalledWith(chapters);
  expect(status()).toMatchObject({ "aria-live": "polite", children: "チャプターをコピーしました。" });

  useBinding({ markers: [marker, marker], chapters, warnings: [warning] });
  expect(status().children).toBeUndefined();
  for (const clipboard of [undefined, {}, { writeText: vi.fn().mockRejectedValue(new Error("denied")) }]) {
    vi.stubGlobal("navigator", { clipboard });
    await render().button("チャプターをコピー").onClick();
    expect(status().children).toContain("テキストを選択してコピー");
    expect(render().element("textarea")).toMatchObject({ readOnly: true, value: chapters });
    expect(render().element("li").children).toBe(warning);
  }
});
