import { readFileSync } from "node:fs";
import { isValidElement, type ComponentProps } from "react";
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

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const mobileScreen = () => read("./MobileStudioScreen.tsx");
const webScreen = () => read("../screens/LiveSetupScreen.tsx");
const screens = () => [mobileScreen(), webScreen()];

const expectAll = (sources: string[], fragments: string[]) => {
  for (const source of sources) {
    for (const fragment of fragments) {
      expect(source).toContain(fragment);
    }
  }
};

describe("device quality diagnosis screens", () => {
  it("UI-01 builds both screens from the shared view model", () => {
    expectAll(screens(), ["createDeviceQualityDiagnosisViewModel("]);
  });

  it("UI-02 renders the button and reasons from the view model", () => {
    expectAll(screens(), [
      "diagnosisView.buttonLabel",
      "diagnosisView.buttonDisabled",
      "diagnosisView.reasons.map"
    ]);
  });

  it("UI-03 marks up the web section as a polite live region", () => {
    expectAll([webScreen()], ['className="device-quality-diagnosis"', 'aria-live="polite"', "aria-busy="]);
  });

  it("UI-04 announces the mobile result politely", () => {
    expectAll([mobileScreen()], ['accessibilityLiveRegion="polite"', 'accessibilityRole="summary"']);
  });

  it("UI-05 adds no new hook import to the mobile screen", () => {
    const imports = [...mobileScreen().matchAll(/^import\s+([^;]*?)\s+from\s+["']react["']/gm)]
      .map((match) => match[1])
      .filter((clause) => !clause.startsWith("type "));
    const values = imports.flatMap((clause) => {
      expect(clause.startsWith("{"), clause).toBe(true);
      return clause
        .slice(1, clause.lastIndexOf("}"))
        .split(",")
        .map((name) => name.trim())
        .filter((name) => name && !name.startsWith("type "));
    });
    expect(values.sort()).toEqual(["useEffect", "useLayoutEffect", "useRef", "useState"]);
  });

  it("UI-06 declares the three new props as optional on both screens", () => {
    for (const source of screens()) {
      expect(source).toMatch(/\bdeviceQualityDiagnosis\?\s*:/);
      expect(source).toMatch(/\bonDeviceQualityDiagnosisRun\?\s*[:(]/);
      expect(source).toMatch(/\bonDeviceQualityDiagnosisUndo\?\s*[:(]/);
    }
  });

  it("UI-07 wires the hook from both apps through to the screens", () => {
    expectAll(
      [read("../app/App.tsx"), read("./MobileApp.tsx")],
      ["useDeviceQualityDiagnosis(", "deviceQualityDiagnosis={"]
    );
    expectAll(
      [read("../screens/StudioScreen.tsx")],
      ["deviceQualityDiagnosis={", "onDeviceQualityDiagnosisRun={", "onDeviceQualityDiagnosisUndo={"]
    );
  });

  it("UI-08 styles the web section with a 44px touch target", () => {
    const css = read("../styles.css");
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((rule) =>
      rule[1].includes(".device-quality-diagnosis")
    );
    expect(rules.length).toBeGreaterThan(0);
    expect(rules.some((rule) => rule[2].includes("min-height: 44px"))).toBe(true);
  });

  it("UI-09 keeps the view model out of the web entry chunk", () => {
    expect(read("../app/App.tsx")).not.toContain("deviceQualityDiagnosisView");
  });

  it("UI-10 never logs from the new TypeScript files", () => {
    for (const path of [
      "../domain/deviceQualityDiagnosis.ts",
      "../domain/deviceQualityDiagnosisView.ts",
      "../native/deviceQualityDiagnosisRunner.ts",
      "../native/useDeviceQualityDiagnosis.ts",
      "../app/webDeviceCapabilities.ts"
    ]) {
      expect(read(path), path).not.toContain("console.");
    }
  });
});

describe("MobileStudioScreen without diagnosis props", () => {
  type Screen = typeof import("./MobileStudioScreen").MobileStudioScreen;
  type Props = ComponentProps<Screen>;
  let Screen: Screen;
  let hooks: ReturnType<typeof createScreenHooks>;

  beforeAll(async () => {
    vi.doMock("react", async (importOriginal) => ({
      ...await importOriginal<typeof import("react")>(),
      useState: <T>(initial: T | (() => T)) => hooks.useState(initial),
      useRef: <T>(initial: T) => hooks.useRef(initial),
      useEffect: (...args: Parameters<typeof hooks.useEffect>) => hooks.useEffect(...args),
      useLayoutEffect: (...args: Parameters<typeof hooks.useLayoutEffect>) => hooks.useLayoutEffect(...args)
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
      Text: "Text",
      TextInput: "TextInput",
      View: "View",
      useWindowDimensions: () => ({ width: 400, height: 800, fontScale: 1 })
    }));
    vi.doMock("react-native-safe-area-context", () => ({ SafeAreaView: "SafeAreaView" }));
    vi.doMock("./singleImageLayeredRigAssetWorkflow", () => ({ runSingleImageLayeredRigAssetWorkflow: vi.fn() }));
    ({ MobileStudioScreen: Screen } = await import("./MobileStudioScreen"));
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

  function fixtureProps() {
    const source = createSource("layered-rig");
    const scene = { ...createDefaultScene(), sources: [source] };
    const profile = createDefaultStudioProfile();
    const onSceneChange = vi.fn<Props["onSceneChange"]>();
    return {
      scene, scenes: [scene], profile, onSceneChange,
      activeSceneId: scene.id,
      selectedSourceId: source.id,
      sceneTransitionSettings: defaultSceneTransitionSettings(),
      sceneTransitionPreview: null,
      snapshot: { platform: "ios", state: initialStreamState, health: initialStreamState.health, nativeRuntime: null },
      readiness: createReadinessReport(scene, profile),
      streamSessionEvents: [], streamHealthSamples: [], streamSessionSummaries: [],
      streamSessionSummaryPending: false, streamSessionMicExpected: false, audioLevelSamples: [], streamValidationRuns: [],
      evidencePersistence: createUnavailableEvidencePersistenceSnapshot(),
      operationStatus: null, encoderCompatibility: createUncheckedEncoderCompatibility(profile),
      streamAnnouncementPromptNonce: 0, streamAnnouncementAutoPostStatus: "", streamAnnouncementWebhookStorageNotice: "",
      chatReader: createDefaultChatReaderState(), chatReadoutStopStatus: "idle",
      liveCaption: createDefaultLiveCaptionState(), liveCaptionCues: [],
      platformChat: createDefaultPlatformChatSettings(), platformChatAuth: createDefaultPlatformChatAuthSession(),
      platformChatOAuth: createDefaultPlatformChatOAuthSettings(),
      platformChatOAuthCredentials: createEmptyPlatformChatOAuthCredentialStore(),
      platformChatOAuthFlow: null, twitchDeviceOAuthFlow: null,
      platformChatOAuthStatus: "", platformStreamKeyStatus: "", platformPublishingStatus: "", platformApiOperationLabel: null,
      platformChatConnection: createPlatformChatConnectionState(), audioRoute: createDefaultAudioRouteState(),
      avatarRuntime: createAvatarRuntimeState(), faceTrackingRuntime: createFaceTrackingRuntimeState()
    } satisfies Omit<Props, `on${string}` | "qualityAutomationDecision"> & Pick<Props, "onSceneChange">;
  }

  function findByLabel(node: unknown, label: string): { disabled?: boolean } | undefined {
    if (Array.isArray(node)) {
      for (const child of node) {
        const found = findByLabel(child, label);
        if (found) return found;
      }
    }
    if (isValidElement<{ children?: unknown; label?: unknown; disabled?: boolean }>(node)) {
      if (node.props.label === label) return node.props;
      return findByLabel(node.props.children, label);
    }
  }

  it("UI-11 renders the existing fixture with a disabled diagnosis button", () => {
    const props = fixtureProps();
    const tree = hooks.render(() => Screen(props as unknown as Props));
    const button = findByLabel(tree, "端末スペックを診断して最適設定を適用");
    expect(button).toBeDefined();
    expect(button?.disabled).toBe(true);
  });
});

// Commit layout effects before passive effects so tests exercise the screen's invalidation order.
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
        layoutEffects.splice(0).forEach(effect => effect());
        effects.splice(0).forEach(effect => effect());
        if (!changed) return tree;
      }
      throw new Error("Screen did not settle");
    }
  };
}
