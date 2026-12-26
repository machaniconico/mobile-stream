import { useEffect, useId, useState } from "react";
import type { AvatarExpression } from "../domain/avatar";
import type { ReactionMode } from "../domain/avatarExpressionShortcuts";
import type { AvatarExpressionControls } from "../native/useAvatarExpressionOverride";

const expressions = [
  { value: "neutral", label: "通常", key: "5" },
  { value: "happy", label: "笑顔", key: "6" },
  { value: "angry", label: "怒り", key: "7" },
  { value: "surprised", label: "驚き", key: "8" }
] as const satisfies readonly { value: AvatarExpression; label: string; key: string }[];

const modeLabels: Record<ReactionMode, string> = {
  "timed-3s": "3秒",
  "timed-5s": "5秒",
  hold: "固定"
};
const modes: readonly ReactionMode[] = ["timed-3s", "timed-5s", "hold"];
const clearKey = "0";
const clearLabel = "自動へ戻す";
const editableSelector = 'input, textarea, select, [contenteditable=""], [contenteditable="true" i], [contenteditable="plaintext-only" i]';

export function AvatarExpressionShortcutsPanel({ controls, modalOpen }: {
  controls: AvatarExpressionControls;
  modalOpen?: boolean;
}) {
  const { active, activeMode, clear, enabled, mode, press, setMode } = controls;
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();

  useEffect(() => {
    if (!enabled || modalOpen || typeof window === "undefined") return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.isComposing || !event.altKey ||
          event.ctrlKey || event.metaKey || event.shiftKey) return;
      const key = event.code && event.code !== "Unidentified"
        ? /^Digit([0-9])$/.exec(event.code)?.[1]
        : event.key;
      const expression = expressions.find(item => item.key === key);
      if (!expression && key !== clearKey) return;
      const target = (event.composedPath?.()[0] ?? event.target) as HTMLElement | null;
      if (target?.isContentEditable || target?.closest?.(editableSelector) ||
          document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      event.preventDefault();
      if (expression) press(expression.value);
      else clear();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [clear, enabled, modalOpen, press]);

  const activeLabel = expressions.find(item => item.value === active)?.label;
  const status = enabled ? activeLabel ?? "自動" : "利用できません";
  const duration = enabled && activeLabel && activeMode ? `（${modeLabels[activeMode]}）` : "";

  return (
    <section className="avatar-expression-shortcuts" aria-label="表情ショートカット">
      <div className="avatar-expression-row">
        {expressions.map(({ value, label, key }) => (
          <button key={value} type="button" disabled={!enabled} aria-pressed={enabled && active === value}
            aria-keyshortcuts={`Alt+${key}`} onClick={() => press(value)}>{label}</button>
        ))}
        <button type="button" disabled={!enabled} aria-keyshortcuts={`Alt+${clearKey}`}
          onClick={clear}>{clearLabel}</button>
        <button type="button" aria-expanded={expanded} aria-controls={detailsId}
          onClick={() => setExpanded(value => !value)}>表情設定</button>
        <div role="status" aria-live="polite">表情：{status}{duration}</div>
      </div>
      <div id={detailsId} className="avatar-expression-details" hidden={!expanded}>
        {expanded && (
          <>
            <div className="avatar-expression-row" role="group" aria-label="表情の持続時間">
              {modes.map(value => (
                <button key={value} type="button" aria-pressed={mode === value}
                  onClick={() => setMode(value)}>{modeLabels[value]}</button>
              ))}
            </div>
            <ul className="avatar-expression-keys" aria-label="キーボードショートカット">
              {expressions.map(({ label, key }) => <li key={key}>{label} <kbd>Alt+{key}</kbd></li>)}
              <li>{clearLabel} <kbd>Alt+{clearKey}</kbd></li>
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
