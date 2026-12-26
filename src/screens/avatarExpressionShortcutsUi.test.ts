import { readFileSync } from "node:fs";
import { createElement, isValidElement, useEffect, useState, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import type { AvatarExpressionControls } from "../native/useAvatarExpressionOverride";
import { AvatarExpressionShortcutsPanel } from "./AvatarExpressionShortcutsPanel";

vi.mock("react", async original => {
  const react = await original<typeof import("react")>();
  return { ...react, useEffect: vi.fn(), useState: vi.fn(react.useState), useId: () => "expression-details" };
});

afterEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals(); });

const makeControls = () => ({
  enabled: true, active: null, activeMode: null, mode: "timed-3s",
  press: vi.fn(), clear: vi.fn(), setMode: vi.fn()
}) satisfies AvatarExpressionControls;

type ButtonProps = { children: ReactNode; onClick(): void; "aria-pressed"?: boolean };

function getButtons(node: ReactNode): ButtonProps[] {
  if (Array.isArray(node)) return node.flatMap(getButtons);
  if (!isValidElement<ButtonProps>(node)) return [];
  return node.type === "button" ? [node.props] : getButtons(node.props.children);
}

it("places shortcuts after stream markers and sends the program scene to the preview", () => {
  const source = readFileSync(new URL("./StudioScreen.tsx", import.meta.url), "utf8");
  expect(source).toMatch(/<StreamMarkersPanel[^>]*\/>\s*\{expressionShortcuts && \(\s*<AvatarExpressionShortcutsPanel controls=\{expressionShortcuts\} modalOpen=\{onboarding\?\.presentation\.wizardOpen\}/);
  expect(source).toMatch(/<ProgramPreview\s+scene=\{programScene\}/);
});

it("shows the quick commands and polite status, with mode choices and key hints initially hidden", () => {
  const controls = makeControls();
  const render = (overrides: Partial<AvatarExpressionControls> = {}) => renderToStaticMarkup(createElement(
    AvatarExpressionShortcutsPanel, { controls: { ...controls, ...overrides } }
  ));
  const markup = render();
  expect(markup).toMatch(/>通常<.*>笑顔<.*>怒り<.*>驚き<.*>自動へ戻す</);
  expect(markup).toContain('aria-expanded="false" aria-controls="expression-details"');
  expect(markup).toContain('role="status" aria-live="polite">表情：自動');
  expect(markup).not.toContain("<kbd>");
  expect(markup).not.toContain("3秒");
  expect(render({ active: "happy", activeMode: "hold" })).toMatch(/aria-pressed="true"[^>]*>笑顔<.*表情：笑顔（固定）/);
  const unavailable = render({ enabled: false });
  expect(unavailable.match(/disabled=""/g)).toHaveLength(5);
  expect(unavailable).toContain("表情：利用できません");
});

it("dispatches expression, clear and mode button interactions", () => {
  const controls = makeControls();
  const setExpanded = vi.fn();
  vi.mocked(useState).mockReturnValueOnce([false, setExpanded]);
  const buttons = getButtons(AvatarExpressionShortcutsPanel({ controls }));
  for (const button of buttons) button.onClick();
  expect(controls.press.mock.calls).toEqual([["neutral"], ["happy"], ["angry"], ["surprised"]]);
  expect(controls.clear).toHaveBeenCalledOnce();
  const toggle = setExpanded.mock.calls[0][0];
  vi.mocked(useState).mockReturnValueOnce([toggle(false), setExpanded]);
  const expanded = getButtons(AvatarExpressionShortcutsPanel({ controls })).slice(-3);
  expect(expanded.map(button => [button.children, button["aria-pressed"]])).toEqual([
    ["3秒", true], ["5秒", false], ["固定", false]
  ]);
  expanded[1].onClick();
  expect(controls.setMode).toHaveBeenCalledWith("timed-5s");
});

it("uses physical Alt digit keys, falls back only when code is unavailable and removes its listener", () => {
  const controls = makeControls();
  const addEventListener = vi.fn();
  const removeEventListener = vi.fn();
  const querySelector = vi.fn();
  vi.stubGlobal("window", { addEventListener, removeEventListener });
  vi.stubGlobal("document", { querySelector });
  const bind = (overrides: Partial<AvatarExpressionControls> = {}, modalOpen?: boolean) => {
    renderToStaticMarkup(createElement(AvatarExpressionShortcutsPanel, { controls: { ...controls, ...overrides }, modalOpen }));
    return vi.mocked(useEffect).mock.lastCall![0]();
  };
  const cleanup = bind();
  expect(addEventListener).toHaveBeenCalledOnce();
  const listener = addEventListener.mock.lastCall![1];
  const keydown = (overrides: Record<string, unknown> = {}) => {
    const preventDefault = vi.fn();
    listener({ key: "6", altKey: true, preventDefault, ...overrides });
    return preventDefault;
  };

  for (const code of ["Digit5", "Digit6", "Digit7", "Digit8", "Digit0"]) {
    expect(keydown({ key: "Dead", code })).toHaveBeenCalledOnce();
  }
  expect(keydown({ key: "8", code: "" })).toHaveBeenCalledOnce();
  expect(keydown({ key: "5", code: "Unidentified" })).toHaveBeenCalledOnce();
  expect(keydown({ key: "0" })).toHaveBeenCalledOnce();
  expect(controls.press.mock.calls).toEqual([["neutral"], ["happy"], ["angry"], ["surprised"], ["surprised"], ["neutral"]]);
  expect(controls.clear).toHaveBeenCalledTimes(2);

  for (const overrides of [
    { altKey: false }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { repeat: true }, { isComposing: true },
    { defaultPrevented: true }, { code: "Digit1" }, { code: "Digit4" }, { code: "Digit9" }, { code: "Numpad6" },
    { code: "KeyK" }, { target: { isContentEditable: true } },
    ...["input", "textarea", "select", "[contenteditable=\"true\" i]", "[contenteditable=\"plaintext-only\" i]"].map(
      token => ({ target: { closest: (selector: string) => selector.split(", ").includes(token) ? {} : null } })
    )
  ]) expect(keydown(overrides)).not.toHaveBeenCalled();
  querySelector.mockReturnValue({});
  expect(keydown()).not.toHaveBeenCalled();
  expect(querySelector).toHaveBeenLastCalledWith('[role="dialog"][aria-modal="true"]');
  expect(controls.press).toHaveBeenCalledTimes(6);
  expect(controls.clear).toHaveBeenCalledTimes(2);
  cleanup?.();
  expect(removeEventListener).toHaveBeenCalledWith("keydown", listener);

  addEventListener.mockClear();
  bind({}, true);
  bind({ enabled: false });
  expect(addEventListener).not.toHaveBeenCalled();
});
