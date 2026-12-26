import { isValidElement, type ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
import { createDefaultScene, defaultSceneTransitionSettings } from "../domain/scene";
import { initialStreamState } from "../domain/streamState";

import { MobileCollapsibleSection } from "./MobileCollapsibleSection";
import { MobileStudioScreen } from "./MobileStudioScreen";
import { MobileStudioTemplatesPanel } from "./MobileStudioTemplatesPanel";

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

const { platform, focus, back, dismissKeyboard } = vi.hoisted(() => ({
  platform: { OS: "ios" }, focus: vi.fn(), back: vi.fn(() => ({ remove: vi.fn() })),
  dismissKeyboard: vi.fn()
}));
vi.mock("react-native", () => ({
  Platform: platform, AccessibilityInfo: { sendAccessibilityEvent: focus, announceForAccessibilityWithOptions: vi.fn() },
  ActivityIndicator: "ActivityIndicator", Alert: {}, BackHandler: { addEventListener: back }, Image: "Image",
  Keyboard: { dismiss: dismissKeyboard },
  NativeModules: {}, Pressable: "Pressable", ScrollView: "ScrollView", Share: {}, Text: "Text",
  TextInput: "TextInput", View: "View", StyleSheet: { create: (s: unknown) => s },
  useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2 })
}));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: "SafeAreaView" }));
vi.mock("react", async original => ({
  ...await original<typeof import("react")>(), useState: state,
  useRef: (current: unknown) => state({ current })[0],
  useLayoutEffect: () => {}, useEffect: (effect: () => void) => { effects.push(effect); }
}));

// Keep shallow renders of the screen and each disclosure in separate hook slots.
const instances = new Map<string, unknown[]>();
let slots: unknown[], cursor: number;
const effects: Array<() => void> = [];
function state(initial: unknown) {
  const own = slots, index = cursor++;
  if (!(index in own)) own[index] = typeof initial === "function" ? initial() : initial;
  return [own[index], (value: unknown) => {
    own[index] = typeof value === "function" ? value(own[index]) : value;
  }];
}
type Element = ReactElement<Record<string, any>>;
function elements(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, any>>(node)) return [];
  return [node, ...elements(node.props.children)];
}
function render(id: string, component: () => unknown) {
  slots = instances.get(id) ?? [];
  instances.set(id, slots);
  cursor = 0;
  effects.length = 0;
  const tree = elements(component());
  return {
    tree,
    find: (key: string, value: unknown) => tree.find(e => e.props[key] === value)!.props,
    child: (name: string) => tree.find(e => typeof e.type === "function" && e.type.name === name)!
  };
}
const scrollTo = vi.fn();
const layout = (y: number) => ({ nativeEvent: { layout: { y, height: 640 } } });
function studio(extra = {}) {
  const props = screenProps();
  const result = render("screen", () => MobileStudioScreen({
    ...props, onboarding: binding(), localTestRecording: { runtime: { capability: { supported: true } } },
    snapshot: { ...props.snapshot, platform: platform.OS, snapshotSequence: 1 }, ...extra
  } as any));
  result.find("keyboardShouldPersistTaps", "handled").ref.current = { scrollTo };
  return result;
}
function panel(element: Element) {
  return render(String(element.type), () => (element.type as Function)(element.props)).tree[0].props.disclosure;
}
beforeEach(() => {
  instances.clear();
  platform.OS = "ios";
  vi.clearAllMocks();
  vi.stubGlobal("requestAnimationFrame", (fn: () => void) => { fn(); return 1; });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
});
afterEach(() => vi.unstubAllGlobals());

it("toggles independently, keeps recovery visible and hides retained drafts from touch and accessibility", () => {
  const section = (id: string, summary = "オフ") => render(id, () => MobileCollapsibleSection({
    title: id, testID: id, summary, retainBody: id === "editor", children: "draft", alwaysVisible: "retry"
  }));
  const header = (id: string) => section(id).find("testID", id);
  expect(header("editor")).toMatchObject({ accessibilityRole: "button", accessibilityState: { expanded: false } });
  expect(header("editor").style({ pressed: false })[0]).toMatchObject({ minHeight: 48, minWidth: 48 });
  expect(section("editor").tree.some(e => e.props.children === "draft")).toBe(false);
  header("editor").onPress();
  expect(header("other").accessibilityState.expanded).toBe(false);
  expect(section("editor", "オン").find("testID", "editor")).toMatchObject({
    accessibilityValue: { text: "オン" }, accessibilityState: { expanded: true }
  });
  header("other").onPress();
  expect(dismissKeyboard).not.toHaveBeenCalled();
  header("editor").onPress();
  expect(dismissKeyboard).toHaveBeenCalledOnce();
  expect(section("editor").tree[0].props.children).toContain("retry");
  expect(section("editor").find("children", "draft")).toMatchObject({
    pointerEvents: "none", style: { display: "none" }, accessibilityElementsHidden: true,
    importantForAccessibility: "no-hide-descendants"
  });
  header("editor").onPress();
  expect(dismissKeyboard).toHaveBeenCalledOnce();
  expect(section("editor").find("children", "draft").pointerEvents).toBe("auto");
  header("other").onPress();
  expect(section("other").tree.some(e => e.props.children === "draft")).toBe(false);
});

it("keeps Program and transport first and uses fresh iOS heading offsets and recording measurements", () => {
  const { tree, find, child } = studio();
  const titles = tree.map(e => e.props.title).filter(Boolean);
  expect(titles.slice(0, 5)).toEqual(["プログラム", "シーン", "ソース", "配置・調整", "音声ミキサー"]);
  for (const label of ["配信開始", "配信停止"]) {
    expect(tree.filter(e => e.props.label === label)).toHaveLength(1);
    expect(tree.findIndex(e => e.props.label === label)).toBeLessThan(tree.findIndex(e => e.type === "ScrollView"));
  }
  expect(find("title", "配置・調整").disclosure.retainBody).toBe(true);
  const scroll = find("keyboardShouldPersistTaps", "handled");
  scroll.onLayout(layout(0));
  scroll.onContentSizeChange(320, 1640);
  for (const [title, offset] of [["音声ミキサー", 820], ["配信設定", 1200]] as const) {
    const target = find("title", title);
    expect(target.disclosure).toBeUndefined();
    target.titleRef.current = title;
    target.onLayout(layout(100));
    target.onLayout(layout(offset));
    find("label", title).onPress();
    expect(scrollTo).toHaveBeenLastCalledWith({ y: Math.min(offset, 1000), animated: false });
    expect(focus).toHaveBeenLastCalledWith(title, "focus");
  }
  const tuning = tree.filter(e => e.type === MobileCollapsibleSection);
  expect(tuning.map(e => e.props.testID)).toEqual(["studio-dsp", "studio-tracking", "studio-publishing", "studio-quality"]);
  expect(find("testID", "studio-quality").retainBody).toBe(true);
  for (const section of tuning) {
    const id = section.props.testID;
    const closed = render(id, () => MobileCollapsibleSection(section.props as any));
    expect(closed.find("testID", id).accessibilityState.expanded).toBe(false);
    expect(closed.tree.some(e => e.props.children === section.props.children)).toBe(false);
  }
  const recording = child("MobileLocalTestRecordingPanel");
  expect(tree.indexOf(recording)).toBeLessThan(tree.indexOf(child("MobileCollapsibleSection")));
  child("MobileOnboardingWizardModal").props.onCompleteToLocalTestRecording();
  expect(scrollTo).toHaveBeenCalledTimes(2);
  find("children", recording).onLayout(layout(0));
  expect(scrollTo).toHaveBeenLastCalledWith({ y: 820, animated: false });
  const dsp = tuning[0].props;
  render(dsp.testID, () => MobileCollapsibleSection(dsp as any)).find("testID", dsp.testID).onPress();
  find("children", recording).onLayout(layout(60));
  child("MobileOnboardingWizardModal").props.onCompleteToLocalTestRecording();
  expect(scrollTo).toHaveBeenLastCalledWith({ y: 880, animated: false });
  studio({ localTestRecording: undefined }).child("MobileOnboardingWizardModal").props.onCompleteToLocalTestRecording();
  expect(scrollTo).toHaveBeenCalledTimes(4);
});

it("gates Android Setup, registers Back and waits for both fresh Studio offsets on return", () => {
  platform.OS = "android";
  const first = studio();
  first.find("title", "音声ミキサー").onLayout(layout(900));
  first.find("children", first.child("MobileLocalTestRecordingPanel")).onLayout(layout(200));
  first.find("label", "配信設定").onPress();
  const setup = studio();
  expect(setup.tree.some(e => e.props.label === "配信開始")).toBe(false);
  expect(setup.find("title", "配信設定").disclosure).toBeUndefined();
  expect(panel(setup.child("ChatReaderPanel")).testID).toBe("studio-platform");
  studio();
  effects.forEach(effect => effect());
  expect(back).toHaveBeenCalledWith("hardwareBackPress", expect.any(Function));
  expect((back.mock.calls.at(-1) as any)[1]()).toBe(true);
  studio().find("label", "配信設定").onPress();
  studio().child("MobileOnboardingWizardModal").props.onCompleteToLocalTestRecording();
  const next = studio();
  next.find("children", next.child("MobileLocalTestRecordingPanel")).onLayout(layout(48));
  expect(scrollTo).not.toHaveBeenCalled();
  next.find("title", "音声ミキサー").onLayout(layout(0));
  next.find("title", "音声ミキサー").onLayout(layout(100));
  expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ y: 48, animated: false });
  next.find("label", "配信設定").onPress();
  expect(studio({ snapshot: screenProps().snapshot }).find("label", "配信設定").disabled).toBe(true);
});

it("preserves ordinary source names and redacts credentials in the collapsed source summary", () => {
  const props = screenProps();
  const streamKey = "fixture-stream-key";
  const deviceCode = "fixture-device-code";
  props.profile.destination.serverUrl = "rtmps://example.com/app";
  props.profile.destination.streamKey = streamKey;
  const source = props.scene.sources[0];
  const summary = () => studio({
    ...props, selectedSourceId: source.id,
    twitchDeviceOAuthFlow: {
      platform: "twitch", deviceCode, userCode: "TESTCODE", verificationUri: "",
      expiresAt: 60_000, intervalMs: 5_000, createdAt: 0, lastPollAt: null
    }
  }).find("title", "ソース").disclosure.summary;

  source.name = "Happy cam";
  expect(summary()).toMatch(/選択中 Happy cam$/);
  source.name = `Happy cam ${streamKey} ${deviceCode}`;
  expect(summary()).toMatch(/選択中 Happy cam \[redacted\] \[redacted\]$/);
});

it("updates closed summaries, redacts secrets and exposes recovery independently of details", () => {
  const props = screenProps();
  const retry = vi.fn(), settings = vi.fn();
  props.profile.destination.streamKey = "private-stream-secret";
  props.scene.sources[0].name = "rtmps://example.com/live/private-stream-secret";
  const view = studio({
    ...props, selectedSourceId: "missing", onEvidencePersistenceRetry: retry, onChatReaderSettingsChange: settings,
    chatReadoutStopStatus: "unconfirmed", chatReader: { ...props.chatReader, queue: [{}] },
    liveCaption: { ...props.liveCaption, status: "error", errorMessage: props.scene.sources[0].name }
  });
  expect(view.find("title", "ソース").disclosure.summary).not.toMatch(/example.com|private-stream-secret/);
  const caption = panel(view.child("LiveCaptionPanel"));
  expect(caption.summary).toContain("エラー");
  expect(caption.alwaysVisible.props.children).not.toMatch(/example.com|private-stream-secret/);
  const diagnostics = panel(view.child("StreamDiagnosticsPanel"));
  expect(diagnostics.tone).toBe("error");
  expect(view.tree.some(e => e.props.accessibilityLiveRegion === "polite" &&
    Array.isArray(e.props.children) && e.props.children.includes(diagnostics.summary))).toBe(true);
  expect(diagnostics.summary).toContain("証跡を保存できません");
  diagnostics.alwaysVisible.props.onPress();
  expect(retry).toHaveBeenCalledOnce();
  const reader = panel(view.child("ChatReaderPanel"));
  expect(reader.retainBody).toBe(true);
  expect(reader.summary).toContain("待機 1件");
  const stop = (options: any) => elements(options.alwaysVisible).find(e => e.props.label === "停止を再試行")!.props;
  expect(stop(reader).disabled).toBe(false);
  stop(reader).onPress();
  expect(settings).toHaveBeenCalledWith({ enabled: false });
  const stalled = panel(studio({ chatReadoutStopStatus: "stalled" }).child("ChatReaderPanel"));
  expect(stalled.summary).toContain("待機 0件");
  expect(stop(stalled).disabled).toBe(true);
});

it("keeps the template label and reports count and lock while closed", () => {
  const templates = render("templates", () => MobileStudioTemplatesPanel({
    streamTemplates: { custom: [{}], locked: true } as any
  }));
  expect(templates.find("accessibilityLabel", "配信テンプレート").accessibilityValue.text).toBe("カスタム 1件 ・ 適用ロック中");
});
