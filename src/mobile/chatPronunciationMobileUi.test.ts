import { readFileSync } from "node:fs";
import { createElement, useRef, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { createDefaultChatReaderSettings, type ChatReaderSettings } from "../domain/chatReader";
import { MobileChatAuthorMuteButton, MobileChatPronunciationControls } from "./MobileChatPronunciationControls";

vi.mock("react", { spy: true });

vi.mock("react-native", () => ({
  View: "div", Text: "span", StyleSheet: { create: (styles: unknown) => styles },
  Pressable: ({ children }: { children: string }) => children,
  TextInput: ({ accessibilityLabel, multiline }: { accessibilityLabel: string; multiline?: boolean }) =>
    createElement(multiline ? "textarea" : "input", { "aria-label": accessibilityLabel })
}));

it("starts with just the author input and dictionary disclosure", () => {
  const html = renderToStaticMarkup(createElement(MobileChatPronunciationControls, {
    settings: createDefaultChatReaderSettings(), onSettingsChange: vi.fn()
  }));
  expect(html).toContain('<textarea aria-label="ミュートユーザー（1行1名）"');
  expect(html).toContain("読み仮名辞書（0件）");
  expect(html.match(/<textarea/g)).toHaveLength(1);
});

function renderAuthorEditor() {
  let settings = createDefaultChatReaderSettings();
  let draft: string | undefined;
  const pending = { current: undefined };
  const onSettingsChange = vi.fn((update: Partial<ChatReaderSettings>) => {
    settings = { ...settings, ...update };
  });

  function render() {
    let input!: { value: string; onChangeText(value: string): void; onBlur(): void };
    let apply!: { disabled: boolean; onPress(): void };
    function Editor() {
      vi.mocked(useRef).mockReturnValueOnce(pending);
      vi.mocked(useState)
        .mockReturnValueOnce([false, vi.fn()])
        .mockReturnValueOnce([draft, value => { draft = value as typeof draft; }]);
      const controls = MobileChatPronunciationControls({ settings, onSettingsChange });
      input = controls.props.children[1].props;
      apply = controls.props.children[2].props;
      return controls;
    }
    renderToStaticMarkup(createElement(Editor));
    return { input, apply };
  }

  return {
    render, onSettingsChange,
    toggle(author: string) {
      MobileChatAuthorMuteButton({ settings, author, onSettingsChange }).props.onPress();
    }
  };
}

it("commits only Anna when the author input loses focus on mobile", () => {
  const { render, onSettingsChange } = renderAuthorEditor();
  for (const value of ["A", "An", "Ann", "Anna"]) {
    render().input.onChangeText(value);
    expect(render().input.value).toBe(value);
    expect(onSettingsChange).not.toHaveBeenCalled();
  }
  render().input.onBlur();
  expect(onSettingsChange.mock.calls).toEqual([[{ mutedAuthors: ["anna"] }]]);
  expect(render().input.value).toBe("anna");
});

it("keeps comma-containing names when applying on mobile and commits only once", () => {
  const { render, onSettingsChange, toggle } = renderAuthorEditor();
  toggle("Smith, John");
  toggle("山田、太郎");
  onSettingsChange.mockClear();
  const { input } = render();
  expect(input.value).toBe("smith, john\n山田、太郎");
  input.onChangeText(input.value + "\nx");
  const { apply } = render();
  expect(apply.disabled).toBe(false);
  expect(onSettingsChange).not.toHaveBeenCalled();
  apply.onPress();
  input.onBlur();
  expect(onSettingsChange.mock.calls).toEqual([[{ mutedAuthors: ["smith, john", "山田、太郎", "x"] }]]);
  expect(render().apply.disabled).toBe(true);
});

it("toggles the author in one press", () => {
  const onSettingsChange = vi.fn();
  for (const mutedAuthors of [[], ["hana"]]) {
    const button = MobileChatAuthorMuteButton({
      author: "Hana", settings: { ...createDefaultChatReaderSettings(), mutedAuthors }, onSettingsChange
    });
    expect(button.props.accessibilityState.selected).toBe(!!mutedAuthors.length);
    button.props.onPress();
    expect(onSettingsChange).toHaveBeenLastCalledWith({ mutedAuthors: mutedAuthors.length ? [] : ["hana"] });
  }
});

it("keeps the screen React import and hook count unchanged and wires the child components", () => {
  const source = readFileSync(new URL("./MobileStudioScreen.tsx", import.meta.url), "utf8");
  expect(source).toContain('import { useEffect, useLayoutEffect, useRef, useState, type ComponentRef, type ReactNode, type Ref } from "react";');
  const screen = source.slice(source.indexOf("export const MobileStudioScreen ="), source.indexOf("const MobileAvatarRigQualityPanel ="));
  expect(screen.match(/\buse[A-Z]\w*(?=[<(])/g)).toHaveLength(52);
  expect(source).toMatch(/ミュートする語[\s\S]*?<MobileChatPronunciationControls [\s\S]*?history.slice[\s\S]*?<MobileChatAuthorMuteButton author={message.author}/);
});
