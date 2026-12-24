import type { ReactNode } from "react";
import { onboardingCopy as copy, type OnboardingBannerProps, type OnboardingScreenBinding } from "../domain/onboarding";

export function OnboardingBanner({ mode, onStart, onDismiss }: OnboardingBannerProps) {
  return (
    <section className="onboarding-banner" role="region" aria-label={copy.bannerRegionLabel}>
      <div>
        <h2>{copy.bannerTitle}</h2>
        <p>{copy.bannerBody}</p>
      </div>
      <button type="button" className="onboarding-primary" data-onboarding-action="banner-start" onClick={onStart}>
        {mode === "resume" ? copy.bannerResume : copy.bannerStart}
      </button>
      <button type="button" data-onboarding-action="banner-dismiss" onClick={onDismiss}>{copy.bannerDismiss}</button>
    </section>
  );
}

export function OnboardingSetupPanel({ binding, children }: { binding?: OnboardingScreenBinding; children: ReactNode }) {
  if (!binding) return <>{children}</>;
  return (
    <section className="onboarding-setup" aria-label="配信設定">
      <button className="onboarding-reentry-button" type="button" data-onboarding-action="reentry-open"
        disabled={!binding.presentation.canOpen} onClick={binding.onOpen}>
        {copy.reentry}
      </button>
      {children}
    </section>
  );
}
