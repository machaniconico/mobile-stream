import { useEffect } from "react";
import { resolveStudioShortcutAction, STUDIO_SHORTCUT_GUIDE } from "../domain/liveQuickControl";
import { useLiveQuickControl, type LiveQuickControlProps } from "../native/useLiveQuickControl";

export function LiveQuickControlBar(props: LiveQuickControlProps & { modalOpen?: boolean }) {
  const { controls, controlLocked, execute, feedback, setupLockGuidance } = useLiveQuickControl(props);
  const hideFeedback = !feedback || (props.setupLocked && feedback === setupLockGuidance);
  useEffect(() => {
    if (typeof window === "undefined") return;
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const action = resolveStudioShortcutAction({
        key: event.key, code: event.code, altKey: event.altKey, shiftKey: event.shiftKey,
        ctrlKey: event.ctrlKey, metaKey: event.metaKey, repeat: event.repeat, isComposing: event.isComposing,
        targetTagName: target?.tagName, targetIsContentEditable: target?.isContentEditable
      }, {
        controlLocked,
        modalOpen: props.modalOpen || !!document.querySelector('[role="dialog"][aria-modal="true"]')
      });
      if (action && execute(action)) event.preventDefault();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [controlLocked, execute, props.modalOpen]);

  return (
    <section className="live-quick-control" aria-label="配信用クイック操作">
      {controls.map(({ action, label, shortcut, name, pressed, disabled }) => (
        <button key={shortcut} type="button" data-action={action.type} aria-pressed={pressed}
          aria-label={name} aria-keyshortcuts={shortcut} title={`${name}（${shortcut}）`}
          disabled={disabled} onClick={() => execute(action)}>
          {label}
          {(action.type === "toggle-control-lock" || action.type === "toggle-mic-mute") && <kbd>{shortcut}</kbd>}
        </button>
      ))}
      <details className="quick-shortcut-help">
        <summary>キー操作</summary>
        {STUDIO_SHORTCUT_GUIDE.map(([keys, text]) => <div key={keys}><kbd>{keys}</kbd> {text}</div>)}
      </details>
      {props.setupLocked && <div style={{ flexBasis: "100%" }}>{setupLockGuidance}</div>}
      <div role="status" aria-live="polite" className={hideFeedback ? "quick-control-status-sr-only" : undefined}>
        {feedback}
      </div>
    </section>
  );
}
