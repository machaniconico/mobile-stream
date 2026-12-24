import { readFileSync } from "node:fs";
import { Children, createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createDefaultScene, createSource, toRenderGraph, type ChatOverlaySource } from "../domain/scene";
import { MobileChatOverlayVisual } from "../mobile/MobileChatOverlayVisual";
import { ChatOverlayVisual } from "./ChatOverlayVisual";
import { ChatOverlayEffectsPanel } from "./ChatOverlayEffectsPanel";

vi.mock("react-native", () => ({
  View: "View",
  Text: "Text",
  StyleSheet: { create: <T,>(styles: T) => styles }
}));

const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const classic = '.chat-overlay-visual[data-style-preset="classic"]';
const rich = '.chat-overlay-visual:not([data-style-preset="classic"])';
function rule(selector: string) {
  const start = css.indexOf("\n" + selector + " {");
  expect(start, selector).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf("}", start));
}

function render(stylePreset: ChatOverlaySource["stylePreset"], kind = "normal", count = 1) {
  const source = { ...createSource("chat"), stylePreset, showBadges: true } as ChatOverlaySource;
  const [node] = toRenderGraph({ ...createDefaultScene(), sources: [source] }, { chatMessages: [] });
  const message = { author: "a", body: "本文", pinned: true, kind };
  const messages = Array.from({ length: count }, () => count === 1 ? message : {
    ...message, badgeLabel: "全".repeat(16), amountLabel: "額".repeat(16)
  });
  const payload = { ...node.payload, messagesJson: JSON.stringify(messages) };
  return renderToStaticMarkup(createElement(ChatOverlayVisual, { source, node: { ...node, payload }, nowMs: 0 }));
}

describe("S9 chat preview", () => {
  it("keeps classic pinned rows at 22% without a bar or outline", () => {
    const html = render("classic");
    expect(html).toContain('class="pinned"');
    expect(html).toContain("rgba(45, 212, 191, 0.22)");
    expect(html).not.toMatch(/border-left|box-shadow/);
    expect(css).not.toContain('.chat-overlay-visual > span[data-emphasis="pinned"]');
  });

  it("keeps the release config's pinned selector and classic row geometry", () => {
    const pinned = rule(".chat-overlay-visual span.pinned");
    expect(pinned).toContain("border-radius: 6px;");
    expect(pinned).toContain("padding: 2px 6px;");
    expect(pinned).not.toMatch(/box-shadow|border-left|background/);
  });

  it.each(["card", "bubble", "neon"] as const)("keeps the %s pinned outline", (preset) => {
    const html = render(preset);
    expect(html).toContain('data-emphasis="pinned"');
    expect(html).toContain("rgba(45, 212, 191, 0.22)");
    expect(rule(rich + ' > span[data-emphasis="pinned"]')).toContain("inset 0 0 0 1px rgba(45, 212, 191, 0.7)");
  });

  it.each([
    ["highlight", "#f59e0b", "245, 158, 11"],
    ["membership", "#22c55e", "34, 197, 94"],
    ["moderator", "#3b82f6", "59, 130, 246"]
  ])("preserves pinned %s role color", (kind, hex, rgb) => {
    const html = render("card", kind);
    expect(html).toContain('data-pinned="true"');
    expect(html).toContain("border-left:0.18em solid " + hex);
    expect(html).toContain("rgba(" + rgb + ", 0.22)");
  });

  it("keeps legacy type and spacing and limits responsive cards to rich presets", () => {
    expect(render("classic")).toContain("font-size:17px");
    expect(rule(classic)).toContain("padding: 8px 10px");
    expect(rule(classic)).toContain("gap: 4px");
    expect(rule(classic)).toContain("text-shadow: 0 2px 8px");
    expect(rule(".chat-overlay-visual")).toContain("line-height: 1.15");
    expect(rule(classic + " > span")).toContain("font-size: inherit");
    expect(rule(rich + " > span")).toContain("5cqw");
    expect(css).toContain(rich + ":not([data-dense]) > span[data-chips] {\n    flex-wrap: wrap");
  });

  it("reserves body space even with four rows of two full-length labels", () => {
    const html = render("card", "highlight", 4);
    expect(html).toContain('data-dense="true"');
    expect(html.match(/全{16}|額{16}/g)).toHaveLength(8);
    expect(html.match(/chat-overlay-body/g)).toHaveLength(4);
    const chip = rule(".chat-overlay-visual .chat-overlay-chip");
    expect(chip).toContain("max-width: 32%");
    expect(chip).toContain("overflow: hidden");
    expect(chip).toContain("text-overflow: ellipsis");
    expect(chip).not.toContain("flex-shrink: 0");
    expect(rule(".chat-overlay-visual .chat-overlay-body")).toContain("min-width: 35%");
  });

  it("reserves mobile body space beside two full-length highlight chips", () => {
    const source = {
      ...createSource("chat"), stylePreset: "card", showBadges: true, showPlatformBadge: false, showAuthor: false
    } as ChatOverlaySource;
    const message = {
      author: "a", body: "本文", kind: "highlight" as const,
      badgeLabel: "全".repeat(16), amountLabel: "額".repeat(16)
    };
    const [node] = toRenderGraph({ ...createDefaultScene(), sources: [source] }, { chatMessages: [message] });

    function Probe() {
      const visual = MobileChatOverlayVisual({ source, node, nowMs: 0 });
      const [row] = Children.toArray(visual.props.children);
      expect(isValidElement<{ children: ReactNode }>(row)).toBe(true);
      if (!isValidElement<{ children: ReactNode }>(row)) return null;

      type TextProps = {
        testID?: string;
        children: ReactNode;
        style: Array<Record<string, unknown>>;
        numberOfLines?: number;
        ellipsizeMode?: string;
      };
      const texts = Children.toArray(row.props.children)
        .flatMap((child) => isValidElement<TextProps>(child) && child.type === "Text" ? [child] : []);
      expect(texts).toHaveLength(3);
      const body = texts.find(({ props }) => props.children === message.body);
      expect(Object.assign({}, ...body!.props.style)).toMatchObject({ minWidth: "35%", flexShrink: 0 });
      for (const [type, label] of [["badge", message.badgeLabel], ["amount", message.amountLabel]]) {
        const chip = texts.find(({ props }) => props.testID === `chat-overlay-chip-${type}`);
        expect(chip?.props).toMatchObject({ children: label, numberOfLines: 1, ellipsizeMode: "tail" });
        expect(Object.assign({}, ...chip!.props.style)).toMatchObject({ maxWidth: "32%", flexShrink: 1 });
      }
      return null;
    }

    renderToStaticMarkup(createElement(Probe));
  });
});

describe.each([
  ["stylePreset", ["classic", "card", "bubble", "neon"]],
  ["entryAnimation", ["none", "fade", "slide-up", "pop"]]
] as const)("S9 %s keyboard navigation", (field, values) => {
  function mount(selected: number, setupLocked = false) {
    const onStyleChange = vi.fn();
    const groups: Record<string, any>[] = [];
    function visit(node: unknown) {
      if (Array.isArray(node)) node.forEach(visit);
      if (!isValidElement<Record<string, any>>(node)) return;
      if (node.props.role === "radiogroup") groups.push(node.props);
      visit(node.props.children);
    }
    function Probe() {
      visit(ChatOverlayEffectsPanel({
        source: { ...createSource("chat"), [field]: values[selected] } as ChatOverlaySource,
        pinned: false, canPinLatest: false,
        setupLocked, onStyleChange,
        effects: { programOutputSupported: true, onTestEffect: vi.fn(), onPinLatest: vi.fn(), onUnpin: vi.fn() }
      }));
      return null;
    }
    renderToStaticMarkup(createElement(Probe));
    const group = groups[field === "stylePreset" ? 0 : 1];
    const buttons = group.children.map(({ props }: { props: Record<string, any> }) => ({
      tabIndex: props.tabIndex, focus: vi.fn(), click: props.onClick
    }));
    function press(key: string, from: number) {
      const preventDefault = vi.fn();
      group.onKeyDown({ key, target: buttons[from], currentTarget: { querySelectorAll: () => buttons }, preventDefault });
      return preventDefault;
    }
    return { buttons, press, onStyleChange };
  }

  it.each([
    ["ArrowRight", 0, 1], ["ArrowDown", 3, 0], ["ArrowLeft", 0, 3],
    ["ArrowUp", 2, 1], ["Home", 2, 0], ["End", 0, 3]
  ] as const)("%s moves focus and activates the destination", (key, from, to) => {
    const { buttons, press, onStyleChange } = mount(from);
    expect(buttons.map((b: { tabIndex: number }) => b.tabIndex)).toEqual(values.map((_, i) => i === from ? 0 : -1));
    expect(press(key, from)).toHaveBeenCalledOnce();
    expect(buttons[to].focus).toHaveBeenCalledOnce();
    expect(onStyleChange.mock.calls).toEqual([[{ [field]: values[to] }]]);
  });

  it("ignores locked navigation", () => {
    const { buttons, press, onStyleChange } = mount(0, true);
    expect(press("ArrowRight", 0)).not.toHaveBeenCalled();
    expect(buttons[1].focus).not.toHaveBeenCalled();
    expect(onStyleChange).not.toHaveBeenCalled();
  });
});
