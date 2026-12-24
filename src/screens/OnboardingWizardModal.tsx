import { useEffect, useRef, type KeyboardEvent } from "react";
import {
  onboardingCopy as copy, createOnboardingReadinessSummary, formatOnboardingStepIndicator, formatOnboardingStepIndicatorLabel,
  type OnboardingWizardModalProps
} from "../domain/onboarding";
import { onboardingStepBlocks, onboardingNavigation, type StepProps, type WizardAction } from "../native/useOnboardingController";

function button(action: WizardAction, role?: "radio" | "switch") {
  return (
    <button key={action.id} type="button" role={role} aria-checked={action.checked}
      className={action.primary ? "onboarding-primary" : undefined}
      data-onboarding-action={action.id} disabled={action.disabled} onClick={action.run}>
      {action.label}
    </button>
  );
}

function ReadinessCard({ title, readiness }: { title: string; readiness: StepProps["readiness"] }) {
  const summary = createOnboardingReadinessSummary(readiness);
  return (
    <section className="onboarding-readiness">
      <strong>{title}</strong>
      <p className="onboarding-readiness-headline">{summary.headline}</p>
      {summary.issues.length > 0 && <ul className="onboarding-issues">
        {summary.issues.map((issue, index) => (
          <li key={`${issue.code}-${index}`} className={`onboarding-issue onboarding-issue-${issue.severity}`}>
            <span className="onboarding-issue-pill">{issue.severity === "error" ? "エラー" : "注意"}</span>
            <span>{issue.message}</span>
          </li>
        ))}
      </ul>}
    </section>
  );
}

export function OnboardingWizardStepContent(props: StepProps) {
  const blocks = onboardingStepBlocks(props);
  // The last step ends with the titled readiness note followed by its issue notes; the card replaces both.
  const readinessIndex = props.stepIndex === 3 ? blocks.findIndex(block => block.kind === "note" && Boolean(block.title)) : -1;
  const readinessBlock = blocks[readinessIndex];
  return <div className="onboarding-fields">{(readinessIndex < 0 ? blocks : blocks.slice(0, readinessIndex)).map((block, index) => {
    switch (block.kind) {
      case "choices": return (
        <div key={block.label} role="radiogroup" aria-label={block.label} className="onboarding-options">
          <strong>{block.label}</strong>
          {block.options.map(option => button(option, "radio"))}
        </div>
      );
      case "field": return (
        <label key={block.id}>{block.label}
          <input data-onboarding-action={block.id} type={block.secure ? "password" : "url"}
            autoComplete="off" spellCheck={false} maxLength={block.secure ? 512 : undefined}
            placeholder={block.id === "stream-key-input" ? "配信サイトのキー（あとから設定可）" : undefined}
            value={block.value} disabled={props.setupLocked} onChange={event => block.change(event.target.value)} />
        </label>
      );
      case "note": return (
        <p key={index} className={block.warning ? "onboarding-warning" : undefined}>
          {block.title && <strong>{block.title}</strong>}{block.label}
        </p>
      );
      default: return button(block.action, block.kind === "switch" ? "switch" : undefined);
    }
  })}
    {readinessBlock?.kind === "note" && <ReadinessCard title={readinessBlock.title!} readiness={props.readiness} />}
  </div>;
}

export function OnboardingWizardFooter(props: StepProps) {
  // The recording shortcut sits on its own row above the main navigation, so it also comes first in focus order.
  const actions = onboardingNavigation(props)
    .sort((a, b) => Number(b.id === "nav-complete-recording") - Number(a.id === "nav-complete-recording"));
  return (
    <footer className={props.stepIndex === 3 ? "onboarding-footer onboarding-footer-final" : "onboarding-footer"}>
      {actions.map(action => button(action))}
    </footer>
  );
}

export function OnboardingWizardModal(props: OnboardingWizardModalProps) {
  const { open, stepIndex, onClose } = props;
  const dialog = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const previous = useRef(stepIndex);
  const launcher = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const element = dialog.current;
    const active = document.activeElement;
    if (!element?.contains(active)) launcher.current = active instanceof HTMLElement ? active : null;
    const trigger = launcher.current;
    element?.focus();
    return () => {
      // StrictMode replays effects while the dialog is still mounted.
      queueMicrotask(() => {
        if (element?.isConnected) return;
        const origin = trigger?.isConnected && trigger !== document.body
          ? trigger
          : document.querySelector<HTMLElement>('[data-onboarding-action="banner-start"], [data-onboarding-action="reentry-open"]');
        origin?.focus({ preventScroll: true });
      });
    };
  }, [open]);
  useEffect(() => {
    if (open && previous.current !== stepIndex) heading.current?.focus();
    previous.current = stepIndex;
  }, [open, stepIndex]);

  useEffect(() => {
    if (!open) return;
    function handleDocumentKey(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      const element = dialog.current;
      if (event.key !== "Tab" || !element) return;
      const controls = Array.from(element.querySelectorAll<HTMLElement>("button:enabled, input:enabled"));
      const first = controls[0];
      const last = controls[controls.length - 1];
      const index = controls.indexOf(document.activeElement as HTMLElement);
      if (index < 0 || index === (event.shiftKey ? 0 : controls.length - 1)) {
        event.preventDefault();
        ((event.shiftKey ? last : first) ?? element).focus();
      }
    }
    document.addEventListener("keydown", handleDocumentKey);
    return () => document.removeEventListener("keydown", handleDocumentKey);
  }, [open, onClose]);

  if (!open) return null;
  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key.startsWith("Arrow") && event.target instanceof HTMLButtonElement && event.target.role === "radio") {
      const options = Array.from(event.target.parentElement!.querySelectorAll<HTMLButtonElement>("button:enabled"));
      const delta = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
      const next = options[(options.indexOf(event.target) + delta + options.length) % options.length];
      event.preventDefault();
      next.focus();
      next.click();
    }
  }
  return (
    <div className="onboarding-wizard-backdrop" onMouseDown={event => {
      if (event.target === event.currentTarget) event.preventDefault();
    }}>
      <div className="onboarding-wizard" role="dialog" aria-modal="true" aria-labelledby="onboarding-wizard-title"
        tabIndex={-1} ref={dialog} onKeyDown={handleKey}>
        <header>
          <h2 id="onboarding-wizard-title">{copy.wizardTitle}</h2>
          <span aria-live="polite" aria-label={formatOnboardingStepIndicatorLabel(stepIndex)}>{formatOnboardingStepIndicator(stepIndex)}</span>
          <button type="button" data-onboarding-action="wizard-close" aria-label={copy.closeLabel} onClick={onClose}>×</button>
        </header>
        <progress max={4} value={stepIndex + 1} aria-label="進捗" />
        <h3 id="onboarding-wizard-step-title" ref={heading} tabIndex={-1}>{copy.stepTitles[stepIndex]}</h3>
        <OnboardingWizardStepContent {...props} />
        <OnboardingWizardFooter {...props} />
      </div>
    </div>
  );
}
