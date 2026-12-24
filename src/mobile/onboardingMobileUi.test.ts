// S7 independent acceptance tests (SPEC §7.3, Mobile UI). Locked before implementation.
import { readFileSync } from "node:fs";
import { isValidElement, type ReactElement } from "react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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

// @ts-ignore -- 既存 domain export の定義ファイルに依存せず名前で解決する (Vite の import.meta.glob)
const domainModules = import.meta.glob(["../domain/*.ts", "!../domain/*.test.ts"], { eager: true }) as Record<string, Record<string, unknown>>;
const pick = <T = any>(name: string): T => {
  for (const module of Object.values(domainModules)) {
    if (name in module) return module[name] as T;
  }
  throw new Error(`domain export not found: ${name}`);
};
const applyDestinationPreset = pick("applyDestinationPreset");

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const SECRET = ["sk", "live", "fixture", "123456"].join("-");

type AnyElement = ReactElement<Record<string, any>>;
interface Host {
  type: string;
  props: Record<string, any>;
  children: Array<Host | string>;
}

/** Expands a React element tree into host elements. Must run inside the hook harness. */
const resolve = (node: unknown): Array<Host | string> => {
  if (typeof node === "string" || typeof node === "number") return [String(node)];
  if (Array.isArray(node)) return node.flatMap(resolve);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  const type = node.type as any;
  const props = node.props as Record<string, any>;
  if (typeof type === "string") return [{ type, props, children: resolve(props.children) }];
  if (typeof type === "function") return resolve(type(props));
  if (typeof type?.type === "function") return resolve(type.type(props));
  if (typeof type?.render === "function") return resolve(type.render(props, null));
  return resolve(props.children);
};
const hosts = (nodes: Array<Host | string>): Host[] =>
  nodes.flatMap((node) => typeof node === "string" ? [] : [node, ...hosts(node.children)]);
const textOf = (node: Host | string): string =>
  typeof node === "string" ? node : node.children.map(textOf).join("");

/** Visits every element reachable through props without expanding components. */
const visit = (node: unknown, found: AnyElement[]): void => {
  if (Array.isArray(node)) {
    node.forEach((child) => visit(child, found));
    return;
  }
  if (!isValidElement<Record<string, unknown>>(node)) return;
  found.push(node as AnyElement);
  Object.values(node.props).forEach((value) => visit(value, found));
};

const flattenStyle = (style: unknown): Record<string, any> => {
  if (typeof style === "function") return flattenStyle(style({ pressed: false }));
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flattenStyle));
  return (style ?? {}) as Record<string, any>;
};

const screenProps = () => {
  const scene = createDefaultScene();
  const profile = createDefaultStudioProfile();
  return {
    scene, scenes: [scene], profile, onSceneChange: vi.fn(), onProfileChange: vi.fn(),
    activeSceneId: scene.id,
    selectedSourceId: scene.sources.find((source) => source.kind === "chat")!.id,
    sceneTransitionSettings: defaultSceneTransitionSettings(),
    sceneTransitionPreview: null,
    snapshot: { platform: "ios" as const, state: initialStreamState, health: initialStreamState.health, nativeRuntime: null },
    readiness: createReadinessReport(scene, profile),
    streamSessionEvents: [], streamHealthSamples: [], streamSessionSummaries: [],
    streamSessionSummaryPending: false, streamSessionMicExpected: false, audioLevelSamples: [], streamValidationRuns: [],
    evidencePersistence: createUnavailableEvidencePersistenceSnapshot(),
    operationStatus: null, encoderCompatibility: createUncheckedEncoderCompatibility(profile),
    streamAnnouncementPromptNonce: 0, streamAnnouncementAutoPostStatus: "", streamAnnouncementWebhookStorageNotice: "",
    chatReader: createDefaultChatReaderState(), chatReadoutStopStatus: "idle" as const,
    liveCaption: createDefaultLiveCaptionState(), liveCaptionCues: [],
    platformChat: createDefaultPlatformChatSettings(), platformChatAuth: createDefaultPlatformChatAuthSession(),
    platformChatOAuth: createDefaultPlatformChatOAuthSettings(),
    platformChatOAuthCredentials: createEmptyPlatformChatOAuthCredentialStore(),
    platformChatOAuthFlow: null, twitchDeviceOAuthFlow: null,
    platformChatOAuthStatus: "", platformStreamKeyStatus: "", platformPublishingStatus: "", platformApiOperationLabel: null,
    platformChatConnection: createPlatformChatConnectionState(), audioRoute: createDefaultAudioRouteState(),
    avatarRuntime: createAvatarRuntimeState(), faceTrackingRuntime: createFaceTrackingRuntimeState()
  };
};

const binding = (patch: Record<string, unknown> = {}) => ({
  presentation: {
    bannerVisible: false, wizardOpen: false, canOpen: true, stepIndex: 0, bannerMode: "start", ...patch
  },
  onOpen: vi.fn(), onNext: vi.fn(), onBack: vi.fn(), onSkip: vi.fn(),
  onClose: vi.fn(), onComplete: vi.fn(), onDismissBanner: vi.fn()
});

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

const platform = { OS: "ios" };
const backRemove = vi.fn();
const backAddEventListener = vi.fn((_event: string, _handler: () => boolean) => ({ remove: backRemove }));

describe("OB-UI mobile", () => {
  let hooks: ReturnType<typeof createScreenHooks>;
  let Screen: any;
  let Banner: any;
  let Wizard: any;
  let StepContent: any;
  let Footer: any;

  beforeAll(async () => {
    vi.resetModules();
    vi.doMock("react", async (importOriginal) => ({
      ...await importOriginal<typeof import("react")>(),
      useState: <T>(initial: T | (() => T)) => hooks.useState(initial),
      useRef: <T>(initial: T) => hooks.useRef(initial),
      useEffect: (...args: Parameters<typeof hooks.useEffect>) => hooks.useEffect(...args),
      useLayoutEffect: (...args: Parameters<typeof hooks.useLayoutEffect>) => hooks.useLayoutEffect(...args),
      useMemo: <T>(create: () => T) => create(),
      useCallback: <T>(callback: T) => callback,
      useId: () => "onboarding-test-id"
    }));
    const absoluteFill = { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 };
    // Modal は意図的にモックしない (OB-UI-33 / INV-09)
    vi.doMock("react-native", () => ({
      AccessibilityInfo: {
        isReduceMotionEnabled: () => Promise.resolve(false),
        addEventListener: () => ({ remove: () => {} }),
        announceForAccessibility: () => {}
      },
      ActivityIndicator: "ActivityIndicator",
      Alert: { alert: vi.fn() },
      BackHandler: { addEventListener: backAddEventListener },
      Image: "Image",
      NativeModules: {
        LiveCasterNative: { layeredRigEnabled: true },
        LiveCasterSceneStore: {
          pickLayeredRigPackage: vi.fn(),
          pickLayeredRigZipPackage: vi.fn(),
          pickLayeredRigIllustration: vi.fn(),
          stageGeneratedLayeredRigZip: vi.fn(),
          discardLayeredRigPackage: vi.fn()
        }
      },
      Platform: platform,
      Pressable: "Pressable",
      ScrollView: "ScrollView",
      Share: {},
      StyleSheet: { create: <T>(styles: T) => styles, hairlineWidth: 1, absoluteFill, absoluteFillObject: absoluteFill },
      Switch: "Switch",
      Text: "Text",
      TextInput: "TextInput",
      View: "View",
      useWindowDimensions: () => ({ width: 400, height: 800, fontScale: 1 })
    }));
    vi.doMock("react-native-safe-area-context", () => ({ SafeAreaView: "SafeAreaView" }));
    vi.doMock("./singleImageLayeredRigAssetWorkflow", () => ({ runSingleImageLayeredRigAssetWorkflow: vi.fn() }));
    hooks = createScreenHooks();
    Screen = (await import("./MobileStudioScreen")).MobileStudioScreen;
    Banner = (await import("./MobileOnboardingBanner")).MobileOnboardingBanner;
    const wizardModule = await import("./MobileOnboardingWizardModal") as any;
    Wizard = wizardModule.MobileOnboardingWizardModal;
    StepContent = wizardModule.MobileOnboardingWizardStepContent;
    Footer = wizardModule.MobileOnboardingWizardFooter;
  }, 30_000);

  afterAll(() => {
    vi.doUnmock("react");
    vi.doUnmock("react-native");
    vi.doUnmock("react-native-safe-area-context");
    vi.doUnmock("./singleImageLayeredRigAssetWorkflow");
  });

  beforeEach(() => {
    hooks = createScreenHooks();
    platform.OS = "ios";
    backAddEventListener.mockClear();
  });

  const screenElements = (onboarding?: unknown) => {
    hooks = createScreenHooks();
    const props = { ...screenProps(), ...(onboarding ? { onboarding } : {}) };
    const found: AnyElement[] = [];
    visit(hooks.render(() => Screen(props)), found);
    return found;
  };
  const screenHosts = (onboarding: unknown) => {
    hooks = createScreenHooks();
    const props = { ...screenProps(), onboarding };
    return hosts(hooks.render(() => resolve(Screen(props))));
  };
  const render = (component: any, props: any) => {
    hooks = createScreenHooks();
    return hosts(hooks.render(() => resolve(component(props))));
  };
  const content = (patch: Record<string, unknown> = {}) => render(StepContent, wizardProps(patch));
  const withTestId = (all: Host[]) =>
    all.filter((element) => String(element.props.testID ?? "").startsWith("onboarding-"));
  const testIds = (all: Host[]) => new Set(withTestId(all).map((element) => element.props.testID as string));
  const byTestId = (all: Host[], id: string) => {
    const found = all.filter((element) => element.props.testID === `onboarding-${id}`);
    expect(found.length, id).toBeGreaterThan(0);
    return found[0];
  };
  const press = (all: Host[], id: string) => byTestId(all, id).props.onPress();
  const strings = (all: Host[]) => all
    .flatMap((element) => [textOf(element), element.props.accessibilityLabel, element.props.placeholder])
    .filter((value) => typeof value === "string")
    .join("\n");

  it("OB-UI-30 mobile studio without the binding renders no onboarding elements", () => {
    const found = screenElements();
    expect(found.filter((element) => (element.type as unknown) === Banner)).toHaveLength(0);
    expect(found.filter((element) => (element.type as unknown) === Wizard)).toHaveLength(0);
    expect(found.filter((element) => String(element.props.testID ?? "").startsWith("onboarding-"))).toHaveLength(0);
  }, 30_000);

  it("OB-UI-31 mobile banner and re-entry render from the binding", () => {
    const onboarding = binding({ bannerVisible: true });
    const found = screenElements(onboarding);
    expect(found.filter((element) => (element.type as unknown) === Banner)).toHaveLength(1);
    const all = screenHosts(onboarding);
    for (const id of ["banner-start", "banner-dismiss", "reentry-open"]) {
      expect(byTestId(all, id).type).toBe("Pressable");
    }
    press(all, "banner-start");
    expect(onboarding.onOpen).toHaveBeenCalledTimes(1);
    press(all, "banner-dismiss");
    expect(onboarding.onDismissBanner).toHaveBeenCalledTimes(1);
    onboarding.onOpen.mockClear();
    press(all, "reentry-open");
    expect(onboarding.onOpen).toHaveBeenCalledTimes(1);
  }, 30_000);

  it("OB-UI-32 mobile re-entry is disabled when it cannot open", () => {
    const reentry = byTestId(screenHosts(binding({ canOpen: false })), "reentry-open");
    expect(reentry.props.disabled).toBe(true);
    expect(reentry.props.accessibilityState?.disabled).toBe(true);
  }, 30_000);

  it("OB-UI-33 mobile wizard is an in-tree modal overlay", () => {
    const wizards = screenElements(binding({ wizardOpen: true }))
      .filter((element) => (element.type as unknown) === Wizard);
    expect(wizards).toHaveLength(1);
    expect(wizards[0].props.open).toBe(true);
    const all = render(Wizard, wizards[0].props);
    expect(all[0].props.accessibilityViewIsModal).toBe(true);
    expect(textOf(all[0])).toContain("1 / 4");
  }, 30_000);

  it("OB-UI-34 mobile wizard meets touch target and role requirements", () => {
    for (const stepIndex of [0, 1, 2, 3]) {
      const all = [
        ...content({ stepIndex }),
        ...render(Footer, wizardProps({ stepIndex, canOpenLocalTestRecording: true }))
      ];
      const pressables = all.filter((element) => element.type === "Pressable");
      expect(pressables.length).toBeGreaterThan(0);
      for (const pressable of pressables) {
        expect(Number(flattenStyle(pressable.props.style).minHeight), textOf(pressable)).toBeGreaterThanOrEqual(44);
      }
      for (const element of withTestId(all)) {
        const id = String(element.props.testID);
        if (/^onboarding-(destination-preset|quality-preset|stream-style|chat-preset):/.test(id)) {
          expect(element.props.accessibilityRole, id).toBe("radio");
          expect(typeof element.props.accessibilityState?.checked, id).toBe("boolean");
        }
        if (/^onboarding-audio-/.test(id)) {
          expect(element.props.accessibilityRole, id).toBe("switch");
          expect(typeof element.props.accessibilityState?.checked, id).toBe("boolean");
        }
      }
    }
  });

  it("OB-UI-35 mobile stream key input is secure", () => {
    const base = createDefaultStudioProfile();
    const all = content({ profile: { ...base, destination: { ...base.destination, streamKey: SECRET } } });
    const input = byTestId(all, "stream-key-input");
    expect(input.type).toBe("TextInput");
    expect(input.props.secureTextEntry).toBe(true);
    expect(input.props.autoCorrect).toBe(false);
    expect(input.props.autoCapitalize).toBe("none");
    for (const element of all.filter((candidate) => candidate.type === "Text")) {
      expect(textOf(element)).not.toContain(SECRET);
    }
  });

  it("OB-UI-36 mobile steps mirror the web options", async () => {
    const web = await import("../screens/OnboardingWizardModal") as any;
    const webActions = (node: unknown) => new Set(hosts(resolve(node))
      .map((element) => element.props["data-onboarding-action"])
      .filter((value) => typeof value === "string")
      .map((value) => `onboarding-${value}`));
    const expected = [
      [
        ...pick<Array<{ id: string }>>("destinationPresets").map((preset) => `destination-preset:${preset.id}`),
        "stream-key-input"
      ],
      [
        "diagnosis-run",
        ...["quality-lightweight", "quality-balanced", "quality-motion", "quality-sharp", "quality-ultra"]
          .map((id) => `quality-preset:${id}`)
      ],
      [
        ...["screen-pngtuber", "screen-model", "screen-only"].map((id) => `stream-style:${id}`),
        ...["classic", "card", "bubble", "neon"].map((id) => `chat-preset:${id}`)
      ],
      ["audio-mic", "audio-app", "audio-headphones-only"]
    ];
    const copy = [
      [onboardingCopy.streamKeyHint],
      [onboardingCopy.diagnosisTitle, onboardingCopy.diagnosisRun, onboardingCopy.diagnosisIdle],
      [
        onboardingCopy.chatPresetTitle, ...Object.values(onboardingCopy.streamStyleLabels),
        "クラシック", "カード", "バブル", "ネオン"
      ],
      [
        onboardingCopy.micLabel, onboardingCopy.appAudioLabel,
        onboardingCopy.headphonesOnlyLabel, onboardingCopy.headphonesGuide
      ]
    ];
    for (const stepIndex of [0, 1, 2, 3]) {
      const props = wizardProps({ stepIndex, canOpenLocalTestRecording: true });
      const all = render(StepContent, props);
      const ids = testIds(all);
      expect(ids).toEqual(webActions(web.OnboardingWizardStepContent(props)));
      for (const id of expected[stepIndex]) expect(ids).toContain(`onboarding-${id}`);
      // Step 1 は destinationPresets 5 件 + ストリームキー入力
      if (stepIndex === 0) expect(expected[0]).toHaveLength(6);
      expect(ids.size).toBe(expected[stepIndex].length);
      for (const text of copy[stepIndex]) expect(strings(all)).toContain(text);
      expect(strings(all)).not.toContain("コンパクト");

      const footer = render(Footer, props);
      expect(testIds(footer)).toEqual(webActions(web.OnboardingWizardFooter(props)));
      const footerCopy = stepIndex < 3
        ? [onboardingCopy.back, onboardingCopy.next, onboardingCopy.skip]
        : [onboardingCopy.back, onboardingCopy.skip, onboardingCopy.complete, onboardingCopy.completeToRecording];
      for (const text of footerCopy) expect(strings(footer)).toContain(text);
    }
  });

  it("OB-UI-37 mobile controls apply the same domain edits", () => {
    const run = (stepIndex: number, id: string) => {
      const props = wizardProps({ stepIndex });
      press(render(StepContent, props), id);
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

  it("OB-UI-38 mobile back button closes the wizard only while open", () => {
    platform.OS = "android";
    render(Wizard, { open: false, ...wizardProps() });
    expect(backAddEventListener).not.toHaveBeenCalled();
    const props = wizardProps();
    render(Wizard, { open: true, ...props });
    expect(backAddEventListener).toHaveBeenCalledTimes(1);
    const [event, handler] = backAddEventListener.mock.calls[0];
    expect(event).toBe("hardwareBackPress");
    expect(handler()).toBe(true);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("OB-UI-39 mobile sources respect the import guards", () => {
    const valueImports = (source: string, module: string) =>
      [...source.matchAll(new RegExp(`^import\\s+([^;]*?)\\s+from\\s+["']${module}["']`, "gm"))]
        .map((match) => match[1])
        .filter((clause) => !clause.startsWith("type "))
        .flatMap((clause) => {
          expect(clause.startsWith("{"), clause).toBe(true);
          return clause.slice(1, clause.lastIndexOf("}")).split(",")
            .map((name) => name.trim())
            .filter((name) => name && !name.startsWith("type "));
        });
    const allowedNative = [
      "AccessibilityInfo", "BackHandler", "Platform", "Pressable", "ScrollView",
      "StyleSheet", "Text", "TextInput", "View", "useWindowDimensions"
    ];
    const allowedReact = ["useEffect", "useLayoutEffect", "useRef", "useState"];
    for (const file of ["./MobileOnboardingBanner.tsx", "./MobileOnboardingWizardModal.tsx"]) {
      const source = read(file);
      for (const name of valueImports(source, "react-native")) expect(allowedNative, file).toContain(name);
      for (const name of valueImports(source, "react")) expect(allowedReact, file).toContain(name);
    }
    expect(read("./MobileStudioScreen.tsx")).toContain(
      'import { useEffect, useLayoutEffect, useRef, useState, type ComponentRef, type ReactNode, type Ref } from "react";'
    );
  });

  it("OB-UI-40 mobile studio adds no hooks", () => {
    const source = read("./MobileStudioScreen.tsx");
    const start = source.indexOf("export const MobileStudioScreen");
    const end = source.indexOf("const MobileAvatarRigQualityPanel");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const hookCalls = (text: string) => text.match(/use(?:State|Ref|Effect|LayoutEffect)\(/g)?.length ?? 0;
    // 基点コミット b87492e のロック値
    expect(hookCalls(source.slice(start, end))).toBe(32);
    expect(hookCalls(source)).toBe(47);
  });
});

// Commit layout effects before passive effects, matching the existing mobile screen harness.
function createScreenHooks() {
  const slots: unknown[] = [];
  const layoutEffects: Array<() => void> = [];
  const effects: Array<() => void> = [];
  let index = 0;
  let changed = false;
  function useEffect(queue: Array<() => void>, effect: () => void, deps?: readonly unknown[]) {
    const slot = index++;
    const previous = slots[slot] as readonly unknown[] | undefined;
    if (deps && previous && deps.every((dep, i) => Object.is(dep, previous[i]))) return;
    slots[slot] = deps;
    queue.push(effect);
  }
  return {
    useState<T>(initial: T | (() => T)) {
      const slot = index++;
      if (!(slot in slots)) slots[slot] = typeof initial === "function" ? (initial as () => T)() : initial;
      return [slots[slot] as T, (update: T | ((value: T) => T)) => {
        const value = typeof update === "function" ? (update as (value: T) => T)(slots[slot] as T) : update;
        changed ||= !Object.is(slots[slot], value);
        slots[slot] = value;
      }] as const;
    },
    useRef<T>(initial: T) {
      const slot = index++;
      return (slots[slot] ??= { current: initial }) as { current: T };
    },
    useEffect: (effect: () => void, deps?: readonly unknown[]) => useEffect(effects, effect, deps),
    useLayoutEffect: (effect: () => void, deps?: readonly unknown[]) => useEffect(layoutEffects, effect, deps),
    render<T>(component: () => T): T {
      for (let pass = 0; pass < 10; pass++) {
        index = 0;
        changed = false;
        const tree = component();
        layoutEffects.splice(0).forEach((effect) => effect());
        effects.splice(0).forEach((effect) => effect());
        if (!changed) return tree;
      }
      throw new Error("Screen did not settle");
    }
  };
}
