// S7 independent acceptance tests (SPEC §7.4, Mobile). Locked before implementation.
import { readFileSync } from "node:fs";
import { createElement, isValidElement, type ComponentProps, type ComponentType, type ReactElement } from "react";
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
import {
  createDefaultScene,
  createSource,
  defaultSceneTransitionSettings,
  toRenderGraph,
  type ChatOverlayMessage,
  type ChatOverlaySource
} from "../domain/scene";
import { initialStreamState } from "../domain/streamState";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const vMsg: ChatOverlayMessage[] = [
  { id: "chat-mock-abc", author: "pin", body: "p", source: "youtube", pinned: true, kind: "normal", arrivedAtMs: 5000 },
  { id: "chat-1-x", author: "sc", body: "thanks", source: "twitch", kind: "highlight", amountLabel: "¥500", arrivedAtMs: 6000.4 },
  { author: "mod", body: "hi", source: "manual", kind: "moderator" },
  { author: "mem", body: "yo", source: "mock", kind: "membership", badgeLabel: "6か月" }
];

const testLabels = ["通常", "ハイライト", "メンバーシップ", "モデレーター"]
  .map((name) => `テスト演出「${name}」を表示`);
const noSource = "コメントオーバーレイがありません。ソースに「コメント」を追加してください。";

const chatSource = (patch: Record<string, unknown> = {}) =>
  ({ ...createSource("chat"), ...patch }) as ChatOverlaySource;
const effects = () => ({
  programOutputSupported: true, onTestEffect: vi.fn(), onPinLatest: vi.fn(), onUnpin: vi.fn()
});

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
    scene, scenes: [scene], profile, onSceneChange: vi.fn(),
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

describe("mobile chat overlay", () => {
  let hooks: ReturnType<typeof createScreenHooks>;

  beforeAll(() => {
    vi.resetModules();
    vi.doMock("react", async (importOriginal) => ({
      ...await importOriginal<typeof import("react")>(),
      useState: <T>(initial: T | (() => T)) => hooks.useState(initial),
      useRef: <T>(initial: T) => hooks.useRef(initial),
      useEffect: (...args: Parameters<typeof hooks.useEffect>) => hooks.useEffect(...args),
      useLayoutEffect: (...args: Parameters<typeof hooks.useLayoutEffect>) => hooks.useLayoutEffect(...args),
      useMemo: <T>(create: () => T) => create(),
      useCallback: <T>(callback: T) => callback,
      useId: () => "chat-overlay-test-id"
    }));
    vi.doMock("react-native", () => ({
      AccessibilityInfo: {
        isReduceMotionEnabled: () => Promise.resolve(false),
        addEventListener: () => ({ remove: () => {} }),
        announceForAccessibility: () => {}
      },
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
      StyleSheet: { create: <T>(styles: T) => styles, hairlineWidth: 1 },
      Switch: "Switch",
      Text: "Text",
      TextInput: "TextInput",
      View: "View",
      useWindowDimensions: () => ({ width: 400, height: 800, fontScale: 1 })
    }));
    vi.doMock("react-native-safe-area-context", () => ({ SafeAreaView: "SafeAreaView" }));
    vi.doMock("./singleImageLayeredRigAssetWorkflow", () => ({ runSingleImageLayeredRigAssetWorkflow: vi.fn() }));
  });

  afterAll(() => {
    vi.doUnmock("react");
    vi.doUnmock("react-native");
    vi.doUnmock("react-native-safe-area-context");
    vi.doUnmock("./singleImageLayeredRigAssetWorkflow");
  });

  beforeEach(() => {
    hooks = createScreenHooks();
  });

  const loadPanel = async () =>
    (await import("./MobileChatOverlayEffectsPanel")).MobileChatOverlayEffectsPanel as unknown as ComponentType<any>;

  const renderPanel = async (overrides: Record<string, unknown> = {}) => {
    const Panel = await loadPanel();
    hooks = createScreenHooks();
    const all = hosts(hooks.render(() => resolve(createElement(Panel, {
      source: chatSource(), pinned: false, canPinLatest: true, setupLocked: false,
      effects: effects(), onStyleChange: vi.fn(), ...overrides
    }))));
    const byRole = (role: string) => all.filter((element) => element.props.accessibilityRole === role);
    const testControls = testLabels.map((label) => all.find((element) => element.props.accessibilityLabel === label));
    return { all, byRole, testControls };
  };

  it("CO1-UI-13 panel meets touch target and role requirements", async () => {
    const { all, byRole, testControls } = await renderPanel();
    const pressables = all.filter((element) => element.type === "Pressable");
    expect(pressables.length).toBeGreaterThan(0);
    for (const pressable of pressables) {
      expect(Number(flattenStyle(pressable.props.style).minHeight), textOf(pressable)).toBeGreaterThanOrEqual(48);
    }
    expect(byRole("radiogroup")).toHaveLength(2);
    const radios = byRole("radio");
    expect(radios).toHaveLength(8);
    const checked = radios
      .filter((element) => element.props.accessibilityState?.checked === true)
      .map((element) => `${element.props.accessibilityLabel ?? ""}${textOf(element)}`);
    expect(checked).toHaveLength(2);
    expect(checked.some((label) => label.includes("クラシック"))).toBe(true);
    expect(checked.some((label) => label.includes("なし"))).toBe(true);
    expect(byRole("switch")).toHaveLength(3);
    for (const control of testControls) {
      expect(control).toBeDefined();
      expect(control!.props.accessibilityRole).toBe("button");
    }
    expect(all.filter((element) => element.props.accessibilityLiveRegion === "polite")).toHaveLength(1);
  });

  it("CO1-UI-14 setup lock and missing source states", async () => {
    const locked = await renderPanel({ setupLocked: true });
    const styleControls = [...locked.byRole("radio"), ...locked.byRole("switch")];
    expect(styleControls).toHaveLength(11);
    for (const control of styleControls) expect(control.props.accessibilityState?.disabled).toBe(true);
    for (const control of locked.testControls) {
      expect(control).toBeDefined();
      expect(control!.props.accessibilityState?.disabled).not.toBe(true);
      expect(control!.props.disabled).not.toBe(true);
    }

    const orphan = await renderPanel({ source: null });
    expect(orphan.all.some((element) => textOf(element).includes(noSource))).toBe(true);
    expect(orphan.byRole("radiogroup")).toHaveLength(0);
  });

  it("CO1-UI-15 visual renders rows, chips and entry transform", async () => {
    const module = await import("./MobileChatOverlayVisual");
    const Visual = module.MobileChatOverlayVisual as unknown as ComponentType<any>;
    const source = chatSource({
      stylePreset: "card", showPlatformBadge: true, showBadges: true, entryAnimation: "pop", entryDurationMs: 300
    });
    const node = toRenderGraph({ ...createDefaultScene(), sources: [source] }, { chatMessages: vMsg })
      .find((candidate) => candidate.kind === "chat")!;
    const all = hosts(hooks.render(() => resolve(createElement(Visual, { source, node, nowMs: 6150 }))));
    const byTestId = (testID: string) => all.filter((element) => element.props.testID === testID);

    for (let index = 0; index < 4; index += 1) expect(byTestId(`chat-overlay-row-${index}`)).toHaveLength(1);
    const style = flattenStyle(byTestId("chat-overlay-row-1")[0].props.style);
    expect(Number(style.opacity)).toBeCloseTo(0.875, 6);
    const transform = style.transform as Array<Record<string, number>>;
    expect(Number(transform.find((entry) => "scale" in entry)?.scale)).toBeCloseTo(1.0175395, 6);
    for (const type of ["platform", "pinned", "badge", "amount"]) {
      expect(byTestId(`chat-overlay-chip-${type}`).length, type).toBeGreaterThan(0);
    }
  });

  it("CO1-UI-16 studio screen source keeps hook imports and uses new components", () => {
    const source = read("./MobileStudioScreen.tsx");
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
    expect(source.match(/<MobileChatOverlayEffectsPanel/g)).toHaveLength(1);
    expect(source.match(/<MobileSoundboardPanel/g)).toHaveLength(1);
    expect(source).toContain("<MobileChatOverlayVisual");
    expect(source).toContain("selectRichChatOverlayMessages(chatReader)");
    expect(source).not.toContain("parseChatOverlayPayloadMessages");
  });

  it("CO1-UI-17 studio screen renders the panel only with the binding", async () => {
    const Panel = await loadPanel();
    const { MobileStudioScreen: Screen } = await import("./MobileStudioScreen");
    const panels = (chatOverlayEffects: unknown) => {
      hooks = createScreenHooks();
      const props = { ...screenProps(), chatOverlayEffects } as unknown as ComponentProps<typeof Screen>;
      const found: AnyElement[] = [];
      visit(hooks.render(() => Screen(props)), found);
      return found.filter((element) => (element.type as unknown) === Panel);
    };
    expect(panels(undefined)).toHaveLength(0);
    expect(panels(effects())).toHaveLength(1);
  }, 30_000);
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
