// S7 independent acceptance tests (SPEC §7.3, Web UI). Locked before implementation.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement, isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createDefaultAudioRouteState } from "../domain/audioRoute";
import { createAvatarRuntimeState } from "../domain/avatar";
import { createDefaultChatReaderState } from "../domain/chatReader";
import { createUncheckedEncoderCompatibility } from "../domain/encoderCompatibility";
import { createUnavailableEvidencePersistenceSnapshot } from "../domain/evidencePersistence";
import { createFaceTrackingRuntimeState } from "../domain/faceTracking";
import { createDefaultLiveCaptionState } from "../domain/liveCaption";
import {
  applyOnboardingChatPreset,
  applyOnboardingQualityPreset,
  applyOnboardingStreamStyle,
  createOnboardingReadinessSummary,
  onboardingCopy,
  setOnboardingMixerChannelEnabled
} from "../domain/onboarding";
import { createDefaultPlatformChatSettings } from "../domain/platformChat";
import { createDefaultPlatformChatAuthSession, createPlatformChatConnectionState } from "../domain/platformChatConnection";
import { createDefaultPlatformChatOAuthSettings, createEmptyPlatformChatOAuthCredentialStore } from "../domain/platformChatOAuth";
import { createDefaultStudioProfile } from "../domain/profiles";
import { createReadinessReport } from "../domain/readiness";
import { createDefaultScene, defaultSceneTransitionSettings } from "../domain/scene";
import { initialStreamState } from "../domain/streamState";
import { OnboardingWizardFooter, OnboardingWizardModal, OnboardingWizardStepContent } from "./OnboardingWizardModal";
import { StudioScreen } from "./StudioScreen";

// @ts-ignore -- 既存 domain export の定義ファイルに依存せず名前で解決する (Vite の import.meta.glob)
const domainModules = import.meta.glob(["../domain/*.ts", "!../domain/*.test.ts"], { eager: true }) as Record<string, Record<string, unknown>>;
const pick = <T = any>(name: string): T => {
  for (const module of Object.values(domainModules)) {
    if (name in module) return module[name] as T;
    for (const value of Object.values(module)) {
      if (value && typeof value === "object" && Object.hasOwn(value, name)) return (value as any)[name] as T;
    }
  }
  throw new Error(`domain export not found: ${name}`);
};
const applyDestinationPreset = pick("applyDestinationPreset");
const createSceneFromTemplate = pick("createSceneFromTemplate");

const SECRET = ["sk", "live", "fixture", "123456"].join("-");
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const presentation = (patch: Record<string, unknown> = {}) => ({
  bannerVisible: false, wizardOpen: false, canOpen: true, stepIndex: 0, bannerMode: "start", ...patch
});
const binding = (patch: Record<string, unknown> = {}) => ({
  presentation: presentation(patch),
  onOpen: vi.fn(), onNext: vi.fn(), onBack: vi.fn(), onSkip: vi.fn(),
  onClose: vi.fn(), onComplete: vi.fn(), onDismissBanner: vi.fn()
});

const studioProps = () => {
  const scene = createDefaultScene();
  const profile = createDefaultStudioProfile();
  const target = { ...profile.quality, profileId: profile.quality.id, profileName: profile.quality.name };
  return {
    scene, scenes: [scene], profile, onSceneChange: vi.fn(), onProfileChange: vi.fn(),
    activeSceneId: scene.id,
    selectedSourceId: scene.sources.find((source) => source.kind === "chat")!.id,
    sceneTransitionSettings: defaultSceneTransitionSettings(),
    sceneTransitionPreview: null,
    snapshot: { platform: "web" as const, state: initialStreamState, health: initialStreamState.health, nativeRuntime: null },
    readiness: createReadinessReport(scene, profile),
    streamSessionEvents: [], streamHealthSamples: [], streamSessionSummaries: [],
    streamSessionSummaryPending: false, streamSessionMicExpected: false, audioLevelSamples: [], streamValidationRuns: [],
    evidencePersistence: createUnavailableEvidencePersistenceSnapshot(),
    operationStatus: null, encoderCompatibility: createUncheckedEncoderCompatibility(profile),
    deviceQualityDiagnosis: { phase: "idle" },
    streamAnnouncementPromptNonce: 0, streamAnnouncementAutoPostStatus: "", streamAnnouncementWebhookStorageNotice: "",
    chatReader: createDefaultChatReaderState(), chatReadoutStopStatus: "idle" as const,
    liveCaption: createDefaultLiveCaptionState(), liveCaptionCues: [],
    platformChat: createDefaultPlatformChatSettings(), platformChatAuth: createDefaultPlatformChatAuthSession(),
    platformChatOAuth: createDefaultPlatformChatOAuthSettings(),
    platformChatOAuthCredentials: createEmptyPlatformChatOAuthCredentialStore(),
    platformChatOAuthFlow: null, twitchDeviceOAuthFlow: null,
    platformChatOAuthStatus: "", platformStreamKeyStatus: "", platformPublishingStatus: "", platformApiOperationLabel: null,
    platformChatConnection: createPlatformChatConnectionState(), audioRoute: createDefaultAudioRouteState(),
    avatarRuntime: createAvatarRuntimeState(), faceTrackingRuntime: createFaceTrackingRuntimeState(),
    qualityAutomationDecision: {
      command: "none", key: null, severity: "info", title: "", summary: "", reason: "", action: "",
      currentTarget: target, suggestedTarget: null
    }
  };
};
const renderStudio = (onboarding?: unknown) =>
  renderToStaticMarkup(createElement(StudioScreen as any, { ...studioProps(), ...(onboarding ? { onboarding } : {}) }));

const wizardProps = (patch: Record<string, unknown> = {}): any => {
  const scene = createDefaultScene();
  const profile = createDefaultStudioProfile();
  return {
    stepIndex: 0, scene, profile,
    selectedSourceId: scene.sources.find((source) => source.kind === "chat")!.id,
    readiness: createReadinessReport(scene, profile),
    deviceQualityDiagnosis: { phase: "idle" },
    setupLocked: false, chatProgramOutputSupported: true, canOpenLocalTestRecording: false,
    onProfileChange: vi.fn(), onSceneChange: vi.fn(), onDeviceQualityDiagnosisRun: vi.fn(),
    onBack: vi.fn(), onNext: vi.fn(), onSkip: vi.fn(), onClose: vi.fn(),
    onComplete: vi.fn(), onCompleteToLocalTestRecording: vi.fn(),
    ...patch
  };
};
const renderWizard = (patch: Record<string, unknown> = {}) =>
  renderToStaticMarkup(createElement(OnboardingWizardModal as any, { open: true, ...wizardProps(patch) }));

const tagsFor = (markup: string, prefix: string) =>
  [...markup.matchAll(/<[a-z][a-z0-9]*\b[^>]*>/gi)]
    .map((match) => match[0])
    .filter((tag) => tag.includes(`data-onboarding-action="${prefix}`));
const tagFor = (markup: string, id: string) => {
  const tags = tagsFor(markup, `${id}"`);
  expect(tags, id).toHaveLength(1);
  return tags[0];
};
const has = (markup: string, id: string) => markup.includes(`data-onboarding-action="${id}"`);
const idsFor = (markup: string, prefix: string) =>
  tagsFor(markup, prefix).map((tag) => /data-onboarding-action="([^"]*)"/.exec(tag)![1]);
const isDisabled = (tag: string) => /\sdisabled(?:=""|[\s/>])/.test(tag);
const count = (markup: string, needle: string) => markup.split(needle).length - 1;

interface Host { props: Record<string, any> }
/** Expands a hook-free element tree into its host elements. */
const hosts = (node: unknown): Host[] => {
  if (Array.isArray(node)) return node.flatMap(hosts);
  if (!isValidElement<Record<string, any>>(node)) return [];
  const type = node.type as any;
  const props = node.props as Record<string, any>;
  if (typeof type === "function") return hosts(type(props));
  if (typeof type?.type === "function") return hosts(type.type(props));
  if (typeof type === "string") return [{ props }, ...hosts(props.children)];
  return hosts(props.children);
};
const actions = (tree: Host[]) => tree.filter((host) => typeof host.props["data-onboarding-action"] === "string");
const content = (props: any) => hosts((OnboardingWizardStepContent as any)(props));
const footer = (props: any) => hosts((OnboardingWizardFooter as any)(props));
const fire = (tree: Host[], id: string, handlerRequired = true) => {
  const host = tree.find((candidate) => candidate.props["data-onboarding-action"] === id);
  expect(host, id).toBeDefined();
  const target = { value: "changed-value", checked: !host!.props["aria-checked"] };
  const event = { target, currentTarget: target, preventDefault: () => {}, stopPropagation: () => {} };
  const handler = host!.props.onClick ?? host!.props.onChange ?? host!.props.onInput;
  if (handlerRequired) expect(handler, id).toBeTypeOf("function");
  handler?.(event);
};

const forbiddenBannerWords = [
  "字幕を表示", "字幕OFF", "言語を適用", "メッシュ", "従来方式", "ライブ字幕", "RTMPS", "配信設定", "PNGTuber"
];
const bannerMarkup = (markup: string) => {
  const match = /<section\b[^>]*class="onboarding-banner"[\s\S]*?<\/section>/.exec(markup);
  expect(match).not.toBeNull();
  return match![0];
};

describe("OB-UI web", () => {
  it("OB-UI-01 studio without the onboarding binding renders nothing new", () => {
    const markup = renderStudio();
    expect(markup).not.toContain("onboarding-");
    expect(markup).not.toContain("初回セットアップ");
  });

  it("OB-UI-02 banner renders between the top bar and the studio grid without blocking", () => {
    const markup = renderStudio(binding({ bannerVisible: true }));
    for (const text of ['class="onboarding-banner"', 'role="region"', "はじめての配信セットアップ", "セットアップを開始", "あとで"]) {
      expect(markup).toContain(text);
    }
    const banner = markup.indexOf('class="onboarding-banner"');
    expect(banner).toBeGreaterThan(markup.indexOf("top-bar"));
    expect(banner).toBeLessThan(markup.indexOf("studio-grid"));
    expect(markup).not.toContain('role="dialog"');
    expect(count(markup, "source-row")).toBe(count(renderStudio(), "source-row"));
  });

  it("OB-UI-03 resume mode changes the banner action label", () => {
    const markup = renderStudio(binding({ bannerVisible: true, bannerMode: "resume" }));
    expect(markup).toContain("セットアップを再開");
    expect(markup).not.toContain("セットアップを開始");
  });

  it("OB-UI-04 re-entry button follows canOpen", () => {
    for (const canOpen of [true, false]) {
      const markup = renderStudio(binding({ canOpen }));
      expect(markup).toContain("初回セットアップ");
      expect(isDisabled(tagFor(markup, "reentry-open"))).toBe(!canOpen);
    }
  });

  it("OB-UI-05 open wizard is an accessible modal dialog", () => {
    const markup = renderWizard();
    for (const text of [
      'role="dialog"', 'aria-modal="true"', 'aria-labelledby="onboarding-wizard-title"',
      'id="onboarding-wizard-title"', "1 / 4", "配信先を選ぶ"
    ]) {
      expect(markup).toContain(text);
    }
    expect(renderStudio(binding({ wizardOpen: true }))).not.toContain('class="onboarding-banner"');
  });

  it("OB-UI-06 closed wizard renders nothing", () => {
    expect(renderWizard({ open: false })).toBe("");
  });

  it("OB-UI-07 step one lists every destination preset and masks the key", () => {
    const base = createDefaultStudioProfile();
    const profile = { ...base, destination: { ...base.destination, streamKey: SECRET } };
    const markup = renderWizard({ profile });
    expect(new Set(idsFor(markup, "destination-preset:")).size).toBe(5);
    const checked = tagsFor(markup, "destination-preset:").filter((tag) => tag.includes('aria-checked="true"'));
    expect(checked).toHaveLength(1);
    const input = tagFor(markup, "stream-key-input");
    expect(input).toContain('type="password"');
    expect(input).toMatch(/autocomplete="off"/i);
    expect(markup.replace(input, "")).not.toContain(SECRET);
    expect(has(markup, "server-url-input")).toBe(false);
  });

  it("OB-UI-08 custom destinations expose the server url field", () => {
    const profile = applyDestinationPreset(createDefaultStudioProfile(), "custom-rtmps");
    expect(has(renderWizard({ profile }), "server-url-input")).toBe(true);
  });

  it("OB-UI-09 step two shows diagnosis and five quality tiers", () => {
    const phases = [
      ["idle", "まだ診断していません。"], ["running", "診断中…"], ["failed", "診断できませんでした。"]
    ];
    for (const [phase, text] of phases) {
      const markup = renderWizard({ stepIndex: 1, deviceQualityDiagnosis: { phase } });
      expect(new Set(idsFor(markup, "quality-preset:")).size).toBe(5);
      for (const label of ["Lightweight 480p", "Ultra 1080p60", "スペックを再診断", text]) expect(markup).toContain(label);
      expect(isDisabled(tagFor(markup, "diagnosis-run"))).toBe(phase === "running");
    }
  });

  it("OB-UI-10 step three offers three styles and the four existing chat presets", () => {
    const markup = renderWizard({ stepIndex: 2 });
    expect(idsFor(markup, "stream-style:")).toHaveLength(3);
    expect(idsFor(markup, "chat-preset:")).toEqual(
      ["classic", "card", "bubble", "neon"].map((id) => `chat-preset:${id}`)
    );
    for (const label of ["クラシック", "カード", "バブル", "ネオン"]) expect(markup).toContain(label);
    expect(markup).not.toContain("compact");
    expect(markup).not.toContain("コンパクト");
    expect(tagFor(markup, "stream-style:screen-pngtuber")).toContain('aria-checked="true"');
  });

  it("OB-UI-11 step three explains a missing chat source and preview only output", () => {
    const base = createDefaultScene();
    const scene = { ...base, sources: base.sources.filter((source) => source.kind !== "chat") };
    expect(renderWizard({ stepIndex: 2, scene })).toContain(pick<string>("chatSourceHint"));
    expect(renderWizard({ stepIndex: 2, chatProgramOutputSupported: false }))
      .toContain(pick<string>("chatOutputNote"));
  });

  it("OB-UI-12 step three is locked on the privacy shield scene", () => {
    const markup = renderWizard({ stepIndex: 2, scene: createSceneFromTemplate("privacy-shield") });
    expect(markup).toContain("Privacy Shield シーンでは変更できません。");
    const styles = tagsFor(markup, "stream-style:");
    expect(styles).toHaveLength(3);
    for (const tag of styles) expect(isDisabled(tag)).toBe(true);
  });

  it("OB-UI-13 step four shows audio switches safety guide and readiness", () => {
    const props = wizardProps({ stepIndex: 3 });
    const markup = renderWizard(props);
    expect(count(markup, 'role="switch"')).toBe(3);
    for (const id of ["audio-mic", "audio-app", "audio-headphones-only"]) {
      expect(tagFor(markup, id)).toContain('role="switch"');
    }
    expect(markup).toContain(onboardingCopy.headphonesGuide);
    expect(markup).toContain(createOnboardingReadinessSummary(props.readiness).headline);
    expect(has(markup, "nav-complete")).toBe(true);
    expect(has(markup, "nav-next")).toBe(false);
  });

  it("OB-UI-14 recording shortcut appears only when recording is available", () => {
    for (const available of [true, false]) {
      const markup = renderWizard({ stepIndex: 3, canOpenLocalTestRecording: available });
      expect(has(markup, "nav-complete-recording")).toBe(available);
      expect(markup.includes("ローカルテスト録画へ")).toBe(available);
    }
  });

  it("OB-UI-15 footer navigation matches the step", () => {
    for (const stepIndex of [0, 1, 2, 3]) {
      const markup = renderWizard({ stepIndex });
      expect(isDisabled(tagFor(markup, "nav-back"))).toBe(stepIndex === 0);
      expect(has(markup, "nav-next")).toBe(stepIndex < 3);
      expect(has(markup, "nav-skip")).toBe(true);
      expect(markup).toContain("戻る");
      expect(markup).toContain("スキップ（後で設定）");
      expect(markup).toContain(`${stepIndex + 1} / 4`);
    }
  });

  it("OB-UI-16 step controls apply edits through the domain functions", () => {
    const run = (stepIndex: number, id: string) => {
      const props = wizardProps({ stepIndex });
      fire(content(props), id);
      return props;
    };
    const style = run(2, "stream-style:screen-only");
    expect(style.onSceneChange).toHaveBeenCalledTimes(1);
    expect(style.onSceneChange).toHaveBeenCalledWith(applyOnboardingStreamStyle(style.scene, "screen-only"));
    const chat = run(2, "chat-preset:neon");
    expect(chat.onSceneChange).toHaveBeenCalledTimes(1);
    expect(chat.onSceneChange).toHaveBeenCalledWith(
      applyOnboardingChatPreset(chat.scene, chat.selectedSourceId, "neon")
    );
    const quality = run(1, "quality-preset:quality-ultra");
    expect(quality.onProfileChange).toHaveBeenCalledTimes(1);
    expect(quality.onProfileChange).toHaveBeenCalledWith(
      applyOnboardingQualityPreset(quality.profile, "quality-ultra")
    );
    const mic = run(3, "audio-mic");
    expect(mic.onProfileChange).toHaveBeenCalledTimes(1);
    expect(mic.onProfileChange).toHaveBeenCalledWith(setOnboardingMixerChannelEnabled(mic.profile, "mic", false));
    const destination = run(0, "destination-preset:twitch-auto");
    expect(destination.onProfileChange).toHaveBeenCalledTimes(1);
    expect(destination.onProfileChange).toHaveBeenCalledWith(
      applyDestinationPreset(destination.profile, "twitch-auto")
    );
  });

  it("OB-UI-17 no-op selections and locked setup call no handlers", () => {
    const selected = wizardProps({ stepIndex: 2 });
    fire(content(selected), "stream-style:screen-pngtuber");
    fire(content(selected), "chat-preset:classic");
    expect(selected.onSceneChange).not.toHaveBeenCalled();
    expect(selected.onProfileChange).not.toHaveBeenCalled();

    const custom = applyDestinationPreset(createDefaultStudioProfile(), "custom-rtmps");
    for (const stepIndex of [0, 1, 2, 3]) {
      const props = wizardProps({ stepIndex, profile: custom, setupLocked: true });
      const tree = content(props);
      const controls = actions(tree);
      expect(controls.length).toBeGreaterThan(0);
      for (const control of controls) {
        const id = control.props["data-onboarding-action"] as string;
        expect(control.props.disabled, id).toBe(true);
        fire(tree, id, false);
      }
      expect(props.onSceneChange).not.toHaveBeenCalled();
      expect(props.onProfileChange).not.toHaveBeenCalled();
    }
  });

  it("OB-UI-18 footer buttons call their navigation handlers once", () => {
    const props = wizardProps({ canOpenLocalTestRecording: true });
    const middle = footer({ ...props, stepIndex: 1 });
    fire(middle, "nav-back");
    fire(middle, "nav-next");
    fire(middle, "nav-skip");
    const last = footer({ ...props, stepIndex: 3 });
    fire(last, "nav-complete");
    fire(last, "nav-complete-recording");
    for (const name of ["onBack", "onNext", "onSkip", "onComplete", "onCompleteToLocalTestRecording"]) {
      expect(props[name], name).toHaveBeenCalledTimes(1);
    }
  });

  it("OB-UI-19 web wizard source handles escape focus and never reuses studio classes", () => {
    const modal = read("./OnboardingWizardModal.tsx");
    const banner = read("./OnboardingBanner.tsx");
    expect(modal).toContain('"Escape"');
    expect(modal).toMatch(/onClose\(\)/);
    for (const source of [modal, banner]) {
      const classes = [...source.matchAll(/className=(?:"([^"]*)"|\{([^}]*)\})/g)]
        .flatMap((match) => (match[1] ?? match[2]).split(/[\s"'`?:]+/));
      for (const name of ["control-panel", "source-row", "quick-subtitle-field", "quality-readout"]) {
        expect(classes).not.toContain(name);
      }
      expect(source).not.toContain("console.");
    }
  });

  it("OB-UI-20 stylesheet defines responsive onboarding rules", () => {
    const root = fileURLToPath(new URL("..", import.meta.url));
    const files = (readdirSync(root, { recursive: true }) as string[]).filter((file) => file.endsWith("styles.css"));
    expect(files.length).toBeGreaterThan(0);
    const css = files.map((file) => readFileSync(join(root, file), "utf8")).join("\n");
    for (const selector of [".onboarding-banner", ".onboarding-wizard", ".onboarding-reentry-button"]) {
      expect(css).toMatch(new RegExp(`\\${selector}(?![\\w-])[^{}]*\\{`));
    }
    const wizardRules = [...css.matchAll(/\.onboarding-wizard(?![\w-])[^{}]*\{([^}]*)\}/g)].map((match) => match[1]);
    expect(wizardRules.some((body) => /width\s*:\s*min\([^;]*100vw/.test(body))).toBe(true);
    const reduced = [...css.matchAll(/@media[^{]*prefers-reduced-motion[^{]*\{/g)].map((match) => {
      let depth = 1;
      let index = match.index! + match[0].length;
      for (; index < css.length && depth > 0; index += 1) {
        if (css[index] === "{") depth += 1;
        if (css[index] === "}") depth -= 1;
      }
      return css.slice(match.index!, index);
    });
    expect(reduced.some((block) => block.includes(".onboarding"))).toBe(true);
  });

  it("OB-UI-21 studio anchors the local test recording panel", () => {
    const source = read("./StudioScreen.tsx");
    expect(source).toContain('id="local-test-recording-panel"');
    expect(source).toContain("scrollIntoView");
  });

  it("OB-UI-22 verify-ui locators stay unambiguous", () => {
    const banner = bannerMarkup(renderStudio(binding({ bannerVisible: true })));
    for (const word of forbiddenBannerWords) expect(banner).not.toContain(word);
  });
});
