// S7 independent acceptance tests (SPEC §5). Locked before implementation.
// Fixed here where SPEC is silent:
//   named exports SoundboardPanel / MobileSoundboardPanel, both taking
//   { soundboard: SoundboardPanelBinding, setupLocked: boolean, streamStatus }
//   SoundboardPanelBinding carries `profile` (SoundboardProfile) and `runtime`
//   (SoundboardRuntimeState) next to its callbacks.
import { readFileSync } from "node:fs";
import { createElement, isValidElement, type ComponentProps, type ComponentType, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultAudioRouteState } from "../domain/audioRoute";
import { createAvatarRuntimeState } from "../domain/avatar";
import { createDefaultChatReaderState } from "../domain/chatReader";
import { createUncheckedEncoderCompatibility } from "../domain/encoderCompatibility";
import { createUnavailableEvidencePersistenceSnapshot } from "../domain/evidencePersistence";
import { createFaceTrackingRuntimeState } from "../domain/faceTracking";
import { createDefaultLiveCaptionState } from "../domain/liveCaption";
import { createDefaultPlatformChatSettings } from "../domain/platformChat";
import { createDefaultPlatformChatAuthSession, createPlatformChatConnectionState } from "../domain/platformChatConnection";
import { createDefaultPlatformChatOAuthSettings, createEmptyPlatformChatOAuthCredentialStore } from "../domain/platformChatOAuth";
import { createDefaultStudioProfile } from "../domain/profiles";
import { createReadinessReport } from "../domain/readiness";
import { createDefaultScene, createSource, defaultSceneTransitionSettings } from "../domain/scene";
import { initialStreamState } from "../domain/streamState";
import { MockSoundboardEngine } from "../native/MockSoundboardEngine";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const PAD_LABEL = /^効果音「.+」を再生$/;
const STOP_ALL = "すべての効果音を停止";

const binding = ({ supported = true, lastError = null as string | null } = {}) => {
  const state = new MockSoundboardEngine().getState();
  return {
    profile: createDefaultStudioProfile().soundboard,
    runtime: { ...state, capability: { ...state.capability, supported }, lastError }
  };
};

const screenProps = () => {
  const source = createSource("layered-rig");
  const scene = { ...createDefaultScene(), sources: [source] };
  const profile = createDefaultStudioProfile();
  return {
    scene, scenes: [scene], profile, onSceneChange: vi.fn(),
    activeSceneId: scene.id,
    selectedSourceId: source.id,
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

/** Returns the markup of the element whose opening tag contains `attribute`. */
const elementWith = (html: string, attribute: string): { start: number; end: number; markup: string } => {
  const at = html.indexOf(attribute);
  expect(at, attribute).toBeGreaterThanOrEqual(0);
  const start = html.lastIndexOf("<", at);
  const tag = /^<([a-z0-9]+)/i.exec(html.slice(start))![1];
  const tags = new RegExp(`<(/?)${tag}(?=[\\s/>])[^>]*?(/?)>`, "g");
  tags.lastIndex = start;
  let depth = 0;
  for (let match = tags.exec(html); match; match = tags.exec(html)) {
    if (match[1]) depth--;
    else if (!match[2]) depth++;
    if (depth === 0) return { start, end: tags.lastIndex, markup: html.slice(start, tags.lastIndex) };
  }
  throw new Error(`unclosed <${tag}>`);
};

describe("web soundboard panel", () => {
  let SoundboardPanel: ComponentType<Record<string, unknown>>;

  beforeAll(async () => {
    const module = await import("./SoundboardPanel");
    SoundboardPanel = module.SoundboardPanel as unknown as ComponentType<Record<string, unknown>>;
  });

  const render = ({ setupLocked = false, streamStatus = "idle", lastError = null as string | null } = {}) =>
    renderToStaticMarkup(
      createElement(SoundboardPanel, { soundboard: binding({ lastError }), setupLocked, streamStatus })
    );

  it("SB-UI-01 web panel renders pads as buttons inside a labelled group", () => {
    const group = elementWith(render(), 'aria-label="効果音パッド"').markup;
    expect(group.slice(0, group.indexOf(">"))).toContain('role="group"');
    const buttons = group.match(/<button\b[^>]*>/g) ?? [];
    expect(buttons).toHaveLength(8);
    for (const button of buttons) {
      expect(button).toContain('type="button"');
      expect(button).toMatch(/aria-label="効果音「[^"]+」を再生"/);
    }
    expect(group).toContain('aria-label="効果音「拍手」を再生"');
  });

  it("SB-UI-02 web panel exposes disabled reasons accessibly", () => {
    const html = render({ setupLocked: true, streamStatus: "live" });
    const disabled = (html.match(/<[a-z]+\b[^>]*aria-disabled="true"[^>]*>/g) ?? []);
    expect(disabled.length).toBeGreaterThan(0);
    const reasons = disabled.flatMap((tag) => {
      const ids = /aria-describedby="([^"]+)"/.exec(tag)?.[1].split(/\s+/) ?? [];
      expect(ids.length, tag).toBeGreaterThan(0);
      return ids.map((id) => elementWith(html, `id="${id}"`).markup);
    });
    expect(reasons.some((reason) => reason.includes("配信中は編集できません"))).toBe(true);
  });

  it("SB-UI-03 web panel has status and alert regions", () => {
    expect(render()).toContain('role="status"');
    const failed = render({ lastError: "engine-failed" });
    expect(elementWith(failed, 'role="alert"').markup).toContain("音声の操作に失敗しました。");
    expect(failed).toContain('role="status"');
  });

  it("SB-UI-04 web panel separates the stop-all control", () => {
    const html = render();
    const group = elementWith(html, 'aria-label="効果音パッド"');
    const outside = html.slice(0, group.start) + html.slice(group.end);
    expect(group.markup).not.toContain(STOP_ALL);
    expect(outside).toContain(STOP_ALL);
  });
});

describe("web studio screen without the soundboard prop", () => {
  it("SB-UI-05 studio screen renders without the soundboard prop", async () => {
    const { StudioScreen } = await import("./StudioScreen");
    const base = screenProps();
    const target = { ...base.profile.quality, profileId: base.profile.quality.id, profileName: base.profile.quality.name };
    const props = {
      ...base,
      qualityAutomationDecision: {
        command: "none", key: null, severity: "info", title: "", summary: "", reason: "", action: "",
        currentTarget: target, suggestedTarget: null
      }
    };
    const html = renderToStaticMarkup(
      createElement(StudioScreen, props as unknown as ComponentProps<typeof StudioScreen>)
    );
    expect(html.length).toBeGreaterThan(0);
    expect(html).not.toContain("効果音パッド");
    expect(html).not.toContain(STOP_ALL);
  }, 30_000);
});

type AnyElement = ReactElement<Record<string, unknown>>;

/** Visits every element reachable through props, optionally expanding function components. */
const visit = (node: unknown, found: AnyElement[], expand: boolean): void => {
  if (Array.isArray(node)) {
    node.forEach((child) => visit(child, found, expand));
    return;
  }
  if (!isValidElement<Record<string, unknown>>(node)) return;
  found.push(node);
  const type = node.type as unknown;
  const component = typeof type === "function" ? type : (type as { type?: unknown } | null)?.type;
  if (expand && typeof component === "function") {
    visit((component as (props: unknown) => unknown)(node.props), found, expand);
    return;
  }
  Object.values(node.props).forEach((value) => visit(value, found, expand));
};

const flattenStyle = (style: unknown): Record<string, unknown> => {
  if (typeof style === "function") return flattenStyle(style({ pressed: false }));
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flattenStyle));
  return (style ?? {}) as Record<string, unknown>;
};

describe("mobile soundboard", () => {
  let Screen: typeof import("../mobile/MobileStudioScreen").MobileStudioScreen;
  let Panel: ComponentType<Record<string, unknown>>;
  let hooks: ReturnType<typeof createScreenHooks>;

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
      useId: () => "soundboard-test-id"
    }));
    vi.doMock("react-native", () => ({
      AccessibilityInfo: undefined,
      ActivityIndicator: "ActivityIndicator",
      Alert: { alert: vi.fn() },
      BackHandler: {},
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
      Platform: { OS: "ios" },
      Pressable: "Pressable",
      ScrollView: "ScrollView",
      Share: {},
      StyleSheet: { create: <T>(styles: T) => styles },
      Switch: "Switch",
      Text: "Text",
      TextInput: "TextInput",
      View: "View",
      useWindowDimensions: () => ({ width: 400, height: 800, fontScale: 1 })
    }));
    vi.doMock("react-native-safe-area-context", () => ({ SafeAreaView: "SafeAreaView" }));
    vi.doMock("../mobile/singleImageLayeredRigAssetWorkflow", () => ({ runSingleImageLayeredRigAssetWorkflow: vi.fn() }));
    ({ MobileStudioScreen: Screen } = await import("../mobile/MobileStudioScreen"));
    const module = await import("../mobile/MobileSoundboardPanel");
    Panel = module.MobileSoundboardPanel as unknown as ComponentType<Record<string, unknown>>;
  });

  afterAll(() => {
    vi.doUnmock("react");
    vi.doUnmock("react-native");
    vi.doUnmock("react-native-safe-area-context");
    vi.doUnmock("../mobile/singleImageLayeredRigAssetWorkflow");
  });

  beforeEach(() => {
    hooks = createScreenHooks();
  });

  it("SB-UI-06 mobile studio screen renders the panel only when supported", () => {
    const panels = (soundboard: unknown) => {
      hooks = createScreenHooks();
      const props = { ...screenProps(), soundboard } as unknown as ComponentProps<typeof Screen>;
      const found: AnyElement[] = [];
      visit(hooks.render(() => Screen(props)), found, false);
      return found.filter((element) => (element.type as unknown) === Panel);
    };
    expect(panels(binding())).toHaveLength(1);
    expect(panels(undefined)).toHaveLength(0);
    expect(panels(binding({ supported: false }))).toHaveLength(0);
  });

  it("SB-UI-07 mobile studio screen adds no new hook kinds", () => {
    const source = read("../mobile/MobileStudioScreen.tsx");
    const values = [...source.matchAll(/^import\s+([^;]*?)\s+from\s+["']react["']/gm)]
      .map((match) => match[1])
      .filter((clause) => !clause.startsWith("type "))
      .flatMap((clause) => {
        expect(clause.startsWith("{"), clause).toBe(true);
        return clause
          .slice(1, clause.lastIndexOf("}"))
          .split(",")
          .map((name) => name.trim())
          .filter((name) => name && !name.startsWith("type "));
      });
    expect(values.sort()).toEqual(["useEffect", "useLayoutEffect", "useRef", "useState"]);
    expect(source).not.toMatch(/\bReact\.use[A-Z]/);
    expect(source).toContain("<MobileSoundboardPanel");
    expect(source.match(/<MobileSoundboardPanel/g)).toHaveLength(1);
  });

  it("SB-UI-08 mobile panel meets touch target and role requirements", () => {
    const tree = hooks.render(() => {
      const found: AnyElement[] = [];
      visit(createElement(Panel, { soundboard: binding(), setupLocked: false, streamStatus: "idle" }), found, true);
      return found;
    });
    const hosts = tree.filter((element) => typeof element.type === "string");
    const pads = hosts.filter((element) => PAD_LABEL.test(String(element.props.accessibilityLabel ?? "")));
    expect(pads).toHaveLength(8);
    for (const pad of pads) {
      const style = flattenStyle(pad.props.style);
      expect(pad.props.accessibilityRole).toBe("button");
      expect(pad.props.accessibilityState).toBeDefined();
      expect(Number(style.minHeight ?? style.height)).toBeGreaterThanOrEqual(64);
      expect(Number(style.minWidth ?? style.width)).toBeGreaterThanOrEqual(64);
    }
    const stopAll = hosts.filter((element) => element.props.accessibilityLabel === STOP_ALL);
    expect(stopAll).toHaveLength(1);
    const style = flattenStyle(stopAll[0].props.style);
    expect(stopAll[0].props.accessibilityRole).toBe("button");
    expect(stopAll[0].props.accessibilityState).toBeDefined();
    expect(Number(style.minHeight ?? style.height)).toBeGreaterThanOrEqual(56);
  });
});

describe("privacy shield wiring", () => {
  const between = (source: string, from: string, to: string) => {
    const start = source.indexOf(from);
    expect(start, from).toBeGreaterThanOrEqual(0);
    const end = source.indexOf(to, start + from.length);
    expect(end, to).toBeGreaterThan(start);
    return source.slice(start, end);
  };

  it("SB-UI-09 web shield stops the soundboard first", () => {
    const source = read("../app/App.tsx");
    const start = source.indexOf("const activatePrivacyShield =");
    expect(start).toBeGreaterThanOrEqual(0);
    // The handler ends at the next declaration with the same two-space indentation.
    const next = source.slice(start + 1).search(/\n {2}(?:const|useEffect|return)\b/);
    const shield = source.slice(start, next < 0 ? undefined : start + 1 + next);
    const panic = shield.indexOf('panicStop("privacy-shield")');
    const mute = shield.indexOf("applyEmergencyBroadcastMute(");
    expect(panic).toBeGreaterThanOrEqual(0);
    expect(mute).toBeGreaterThan(panic);
    const firstAwait = shield.search(/\bawait\s/);
    expect(firstAwait < 0 || panic < firstAwait).toBe(true);
    expect(shield).toContain('{ kind: "privacy-shield-scene" }');
    expect(shield).toContain('{ kind: "privacy-shield-quality" }');
    expect(shield).toContain("withNativeControlDeadline");
  });

  it("SB-UI-10 mobile shield keeps the guarded prelude and stops the soundboard", () => {
    const shield = between(
      read("../mobile/MobileApp.tsx"),
      "const activatePrivacyShield = useCallback(async () => {",
      "const updatePlatformChatSettings ="
    );
    expect(shield).toMatch(
      /useCallback\(async \(\) => \{\s*clearChatReadout\(\);\s*if \(privacyShieldInFlight\.current\) \{\s*return;/
    );
    expect(shield.match(/clearChatReadout\(\)/g)).toHaveLength(1);
    expect(shield).toMatch(
      /if \(privacyShieldInFlight\.current\) \{\s*return;\s*\}\s*(?:\/\/[^\n]*\s*)*(?:const \w+ = |void )?[\w.?]*panicStop\("privacy-shield"\)/
    );
    expect(shield.indexOf("pendingStart")).toBeGreaterThan(shield.indexOf('panicStop("privacy-shield")'));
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
