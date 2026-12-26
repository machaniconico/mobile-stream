import { readFileSync } from "node:fs";
import { isValidElement, type ComponentProps, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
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
import { createDefaultScene, createSource, defaultAvatarMotion, defaultSceneTransitionSettings } from "../domain/scene";
import { initialStreamState } from "../domain/streamState";
import type { AvatarExpressionControls } from "../native/useAvatarExpressionOverride";
import { MobileAvatarExpressionShortcutsPanel } from "./MobileAvatarExpressionShortcutsPanel";

vi.mock("react-native", () => ({
  Image: "Image", NativeModules: {}, Platform: { OS: "ios" },
  Pressable: "Pressable", ScrollView: "ScrollView", Text: "Text", TextInput: "TextInput", View: "View",
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  useWindowDimensions: () => ({ width: 400, height: 800, fontScale: 1 })
}));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: "SafeAreaView" }));
vi.mock("./singleImageLayeredRigAssetWorkflow", () => ({ runSingleImageLayeredRigAssetWorkflow: vi.fn() }));
vi.mock("react", async original => ({
  ...await original<typeof import("react")>(),
  useState: testState,
  useRef: <T>(current: T) => ({ current }),
  useEffect: vi.fn(),
  useLayoutEffect: vi.fn(),
  useMemo: <T>(create: () => T) => create(),
  useCallback: <T>(callback: T) => callback
}));

const state: unknown[] = [];
let cursor = 0;

function testState<T>(initial: T | (() => T)) {
  const index = cursor++;
  if (!(index in state)) state[index] = typeof initial === "function" ? (initial as () => T)() : initial;
  return [state[index] as T, (value: T | ((current: T) => T)) => {
    state[index] = typeof value === "function" ? (value as (current: T) => T)(state[index] as T) : value;
  }] as const;
}

type TestProps = {
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityState?: { disabled?: boolean; expanded?: boolean; selected?: boolean };
  role?: string;
  onPress?(): void;
  onFocus?(): void;
  style?: (state: { pressed: boolean }) => ReactNode[];
};

function hosts(node: ReactNode): Array<{ type: string; props: TestProps }> {
  if (Array.isArray(node)) return node.flatMap(hosts);
  if (!isValidElement<TestProps>(node)) return [];
  if (typeof node.type === "function") return hosts((node.type as (props: TestProps) => ReactNode)(node.props));
  const children = hosts(node.props.children);
  return typeof node.type === "string" ? [{ type: node.type, props: node.props }, ...children] : children;
}

function render(overrides: Partial<AvatarExpressionControls> = {}) {
  const controls: AvatarExpressionControls = {
    enabled: true, active: null, activeMode: null, mode: "timed-3s",
    press: vi.fn(), clear: vi.fn(), setMode: vi.fn(), ...overrides
  };
  cursor = 0;
  const elements = hosts(MobileAvatarExpressionShortcutsPanel({ controls }));
  const buttons = elements.filter(({ type }) => type === "Pressable").map(({ props }) => props);
  return {
    controls, buttons,
    button: (label: string) => buttons.find(props => props.accessibilityLabel === label)!,
    status: elements.find(({ props }) => props.role === "status")?.props
  };
}

beforeEach(() => { state.length = 0; });

it("mounts after mobile stream markers and sends the program scene to the preview", () => {
  const source = readFileSync(new URL("./MobileStudioScreen.tsx", import.meta.url), "utf8");
  expect(source).toMatch(/<MobileStreamMarkersPanel[^>]*\/>\s*\{expressionShortcuts && <MobileAvatarExpressionShortcutsPanel controls=\{expressionShortcuts\}/);
  expect(source).toMatch(/<ProgramPreview\s+scene=\{programScene\}/);
});

it("passes the selected avatar's live pose to the rig panel and falls back to the authored pose", async () => {
  const { MobileStudioScreen } = await import("./MobileStudioScreen");
  const authored = createSource("pngtuber");
  if (authored.kind !== "pngtuber") throw new Error("Expected a PNGTuber source");
  const scene = { ...createDefaultScene(), sources: [authored] };
  const profile = createDefaultStudioProfile();
  const props = {
    scene, profile, scenes: [scene], activeSceneId: scene.id, selectedSourceId: authored.id,
    sceneTransitionSettings: defaultSceneTransitionSettings(), sceneTransitionPreview: null,
    snapshot: { platform: "ios", state: initialStreamState, health: initialStreamState.health, nativeRuntime: null },
    readiness: createReadinessReport(scene, profile),
    streamSessionEvents: [], streamHealthSamples: [], streamSessionSummaries: [], audioLevelSamples: [],
    streamValidationRuns: [], evidencePersistence: createUnavailableEvidencePersistenceSnapshot(),
    encoderCompatibility: createUncheckedEncoderCompatibility(profile),
    chatReader: createDefaultChatReaderState(), liveCaption: createDefaultLiveCaptionState(), liveCaptionCues: [],
    platformChat: createDefaultPlatformChatSettings(), platformChatAuth: createDefaultPlatformChatAuthSession(),
    platformChatOAuth: createDefaultPlatformChatOAuthSettings(),
    platformChatOAuthCredentials: createEmptyPlatformChatOAuthCredentialStore(),
    platformChatConnection: createPlatformChatConnectionState(), audioRoute: createDefaultAudioRouteState(),
    platformPublishingStatus: "",
    avatarRuntime: createAvatarRuntimeState(), faceTrackingRuntime: createFaceTrackingRuntimeState()
  } as ComponentProps<typeof MobileStudioScreen>;

  function rigPanels(node: ReactNode): TestProps[] {
    if (Array.isArray(node)) return node.flatMap(rigPanels);
    if (!isValidElement<TestProps>(node)) return [];
    if (typeof node.type === "function" && node.type.name === "MobileAvatarRigQualityPanel") return [node.props];
    return rigPanels(node.props.children);
  }

  const livePose = { mouthOpen: 0.8, blink: 0.65, motion: defaultAvatarMotion({ headYaw: 0.4 }) };
  const otherAvatar = { ...authored, id: "other-avatar", mouthOpen: 0.3 };
  const renderPanels = (sources: typeof scene.sources) => {
    cursor = 0;
    return rigPanels(MobileStudioScreen({ ...props, programScene: { ...scene, sources } }));
  };
  expect(renderPanels([otherAvatar, { ...authored, ...livePose }])).toEqual([
    expect.objectContaining({ rig: authored.illustrationRig, ...livePose })
  ]);
  expect(renderPanels([otherAvatar])).toEqual([
    expect.objectContaining({ mouthOpen: 0, blink: 0, motion: authored.motion })
  ]);
});

it("provides visible expression actions with large targets, selection and visible focus", () => {
  const initial = render({ active: "happy", activeMode: "timed-5s" });
  expect(initial.buttons.map(button => button.accessibilityLabel)).toEqual([
    "通常", "笑顔", "怒り", "驚き", "自動へ戻す", "表情設定"
  ]);
  expect(initial.buttons.every(button => button.accessibilityRole === "button")).toBe(true);
  for (const button of initial.buttons) {
    expect(button.style!({ pressed: false })[0]).toMatchObject({ minWidth: 48, minHeight: 48 });
  }
  const smile = initial.button("笑顔");
  expect(smile.accessibilityState?.selected).toBe(true);
  smile.onFocus!();
  expect(render().button("笑顔").style!({ pressed: false })).toContainEqual({ borderColor: "#99f6e4" });
  smile.onPress!();
  initial.button("自動へ戻す").onPress!();
  expect(initial.controls.press).toHaveBeenCalledWith("happy");
  expect(initial.controls.clear).toHaveBeenCalledOnce();
  expect(initial.status).toMatchObject({
    role: "status", "aria-live": "polite", accessibilityLiveRegion: "polite", children: "表情：笑顔（5秒）"
  });
  expect(render().status?.children).toBe("表情：自動");
  const disabled = render({ enabled: false });
  expect(disabled.buttons.slice(0, 5).every(button => button.accessibilityState?.disabled)).toBe(true);
  expect(disabled.status?.children).toBe("表情：利用できません");
});

it("discloses duration settings and dispatches mode changes", () => {
  const disclosure = render().button("表情設定");
  expect(disclosure.accessibilityState?.expanded).toBe(false);
  disclosure.onPress!();
  const expanded = render();
  expect(expanded.button("表情設定").accessibilityState?.expanded).toBe(true);
  expect(expanded.buttons.slice(-3).map(button => button.accessibilityLabel)).toEqual(["3秒", "5秒", "固定"]);
  expect(expanded.button("3秒").accessibilityState?.selected).toBe(true);
  expanded.button("固定").onPress!();
  expect(expanded.controls.setMode).toHaveBeenCalledWith("hold");
});
