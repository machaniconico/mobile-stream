import { useState, type KeyboardEvent } from "react";
import {
  chatEffectLabels,
  chatAnimationLabels,
  chatOverlayToggles,
  chatOutputNote,
  chatSourceHint,
  chatMessageKinds,
  chatOverlayStylePresetIds,
  chatOverlayPresetTokens,
  chatOverlayEntryAnimationIds,
  resolveChatOverlayStyle,
  type ChatOverlayEffectsPanelProps
} from "../domain/chatOverlay";

export function ChatOverlayEffectsPanel({
  source,
  pinned,
  canPinLatest,
  setupLocked,
  effects,
  onStyleChange
}: ChatOverlayEffectsPanelProps) {
  const [status, setStatus] = useState("");
  const style = resolveChatOverlayStyle(source);
  function handleRadioKey(event: KeyboardEvent<HTMLDivElement>) {
    if (setupLocked) return;
    const radios = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    const index = radios.findIndex((button) => button === event.target);
    if (index < 0) return;
    let next: number;
    switch (event.key) {
      case "ArrowRight":
      case "ArrowDown":
        next = (index + 1) % radios.length;
        break;
      case "ArrowLeft":
      case "ArrowUp":
        next = (index + radios.length - 1) % radios.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = radios.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    radios[next].focus();
    radios[next].click();
  }
  function radio(label: string, checked: boolean, change: () => void) {
    return (
      <button
        type="button"
        key={label}
        className="segmented-button"
        role="radio"
        aria-checked={checked}
        tabIndex={checked ? 0 : -1}
        disabled={setupLocked}
        onClick={() => {
          if (!checked && !setupLocked) change();
        }}
      >
        {label}
      </button>
    );
  }
  return (
    <section className="chat-effects" aria-label="コメント演出">
      <h3>コメント演出</h3>
      <strong>テスト演出</strong>
      <div className="chat-effects-grid">
        {chatMessageKinds.map((id) => (
          <button
            key={id}
            type="button"
            className="secondary-action"
            aria-label={"テスト演出「" + chatEffectLabels[id] + "」を表示"}
            onClick={() => {
              effects.onTestEffect(id);
              setStatus("テスト演出を表示しました");
            }}
          >
            {chatEffectLabels[id]}
          </button>
        ))}
        <button
          type="button"
          className="secondary-action"
          disabled={!canPinLatest}
          onClick={() => {
            effects.onPinLatest();
            setStatus("最新コメントを固定しました");
          }}
        >
          最新コメントを固定
        </button>
        <button
          type="button"
          className="secondary-action"
          disabled={!pinned}
          onClick={() => {
            effects.onUnpin();
            setStatus("固定を解除しました");
          }}
        >
          固定を解除
        </button>
      </div>
      <div role="status" aria-live="polite">
        {status}
      </div>
      {!effects.programOutputSupported && <small>{chatOutputNote}</small>}
      {source ? (
        <>
          <strong>コメントの見た目</strong>
          <div role="radiogroup" onKeyDown={handleRadioKey} aria-label="コメントの見た目" className="chat-effects-grid">
            {chatOverlayStylePresetIds.map((stylePreset) =>
              radio(chatOverlayPresetTokens[stylePreset].label, stylePreset === style.stylePreset, () =>
                onStyleChange({ stylePreset })
              )
            )}
          </div>
          <div className="chat-effects-group">
          {chatOverlayToggles.map(([key, label]) => (
            <button
              key={key}
              type="button"
              className="segmented-button"
              aria-pressed={style[key]}
              disabled={setupLocked}
              onClick={() => onStyleChange({ [key]: !style[key] })}
            >
              {label}
            </button>
          ))}
          </div>
          <div className="chat-effects-group">
          <strong>登場アニメーション</strong>
          <div role="radiogroup" onKeyDown={handleRadioKey} aria-label="登場アニメーション" className="chat-effects-grid">
            {chatOverlayEntryAnimationIds.map((entryAnimation) =>
              radio(chatAnimationLabels[entryAnimation], entryAnimation === style.entryAnimation, () =>
                onStyleChange({ entryAnimation })
              )
            )}
          </div>
          </div>
        </>
      ) : (
        <small>{chatSourceHint}</small>
      )}
    </section>
  );
}
