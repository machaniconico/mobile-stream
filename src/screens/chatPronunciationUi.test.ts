import { readFileSync } from "node:fs";
import { createElement, useRef, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { createDefaultChatReaderSettings, type ChatReaderSettings } from "../domain/chatReader";
import { ChatAuthorMuteButton, ChatPronunciationControls } from "./ChatPronunciationControls";

vi.mock("react", { spy: true });

function renderAuthorEditor(settings = createDefaultChatReaderSettings()) {
  let draft: string | undefined;
  const pending = { current: undefined };
  const onSettingsChange = vi.fn((update: Partial<ChatReaderSettings>) => {
    settings = { ...settings, ...update };
  });

  function render() {
    let input!: { value: string; onChange(event: { target: { value: string } }): void; onBlur(): void };
    function Editor() {
      vi.mocked(useRef).mockReturnValueOnce(pending);
      vi.mocked(useState).mockReturnValueOnce([draft, value => { draft = value as typeof draft; }]);
      const controls = ChatPronunciationControls({ settings, onSettingsChange });
      const [field] = controls.props.children;
      input = field.props.children[1].props;
      return controls;
    }
    renderToStaticMarkup(createElement(Editor));
    return input;
  }

  return {
    render, onSettingsChange,
    toggle(author: string) {
      ChatAuthorMuteButton({ settings, author, onSettingsChange }).props.onClick();
    }
  };
}

it("renders a collapsed dictionary after muted words in Studio", () => {
  const settings = { ...createDefaultChatReaderSettings(), mutedAuthors: ["hana"], pronunciationDictionary: [{ from: "w", to: "わら" }] };
  const html = renderToStaticMarkup(createElement(ChatPronunciationControls, { settings, onSettingsChange: vi.fn() }));
  expect(html).toMatch(/^<div class="chat-pronunciation-controls">[\s\S]*<textarea[\s\S]*<details/);
  expect(html).toContain('<textarea aria-label="ミュートユーザー（1行1名）" rows="2"');
  expect(html).toContain(">hana</textarea>");
  expect(html).toContain('<details class="chat-pronunciation-details"><summary>読み仮名辞書（1件）</summary>');
  expect(html).toContain("w=わら</textarea>");
  const source = readFileSync(new URL("./StudioScreen.tsx", import.meta.url), "utf8");
  expect(source.match(/<ChatPronunciationControls /g)).toHaveLength(1);
  expect(source).toMatch(/ミュートワード[\s\S]*?<ChatPronunciationControls [\s\S]*?history.slice[\s\S]*?<ChatAuthorMuteButton author={message.author}/);
});

it("commits only Anna when the author input loses focus", () => {
  const { render, onSettingsChange } = renderAuthorEditor();
  for (const value of ["A", "An", "Ann", "Anna"]) {
    render().onChange({ target: { value } });
    expect(render().value).toBe(value);
    expect(onSettingsChange).not.toHaveBeenCalled();
  }
  render().onBlur();
  expect(onSettingsChange.mock.calls).toEqual([[{ mutedAuthors: ["anna"] }]]);
  expect(render().value).toBe("anna");
});

it("keeps comma-containing names and syncs history toggles around an unsaved draft", () => {
  const { render, onSettingsChange, toggle } = renderAuthorEditor();
  toggle("Smith, John");
  toggle("山田、太郎");
  const input = render();
  expect(input.value).toBe("smith, john\n山田、太郎");
  const value = input.value + "\nAnna";
  input.onChange({ target: { value } });
  toggle("Smith, John");
  toggle("Hana");
  expect(render().value).toBe(value);
  onSettingsChange.mockClear();
  render().onBlur();
  expect(onSettingsChange.mock.calls).toEqual([[{ mutedAuthors: ["山田、太郎", "anna", "hana"] }]]);
  expect(render().value).toBe("山田、太郎\nanna\nhana");
});

it("provides an accessible, reversible one-tap action", () => {
  const onSettingsChange = vi.fn();
  const props = { settings: createDefaultChatReaderSettings(), author: "Hana", onSettingsChange };
  const button = ChatAuthorMuteButton(props);
  expect(button.props["aria-label"]).toBe("Hanaをミュート");
  button.props.onClick();
  expect(onSettingsChange).toHaveBeenCalledWith({ mutedAuthors: ["hana"] });
  const active = ChatAuthorMuteButton({ ...props, settings: { ...props.settings, mutedAuthors: ["hana"] } });
  expect(active.props["aria-pressed"]).toBe(true);
  active.props.onClick();
  expect(onSettingsChange).toHaveBeenLastCalledWith({ mutedAuthors: [] });
});
