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
import { createDefaultStudioProfile, qualityFrameRateOptions } from "../domain/profiles";
import { createReadinessReport } from "../domain/readiness";
import { createDefaultScene, createSource, defaultSceneTransitionSettings } from "../domain/scene";
import { initialStreamState } from "../domain/streamState";
import type { LayeredRigImportPanel } from "./LayeredRigImportPanel";
import { createLayeredRigImportError } from "./layeredRigAssetWorkflow";
import type { runSingleImageLayeredRigAssetWorkflow } from "./singleImageLayeredRigAssetWorkflow";

describe("MobileStudioScreen layered rig operations", () => {
  type Screen = typeof import("./MobileStudioScreen").MobileStudioScreen;
  type Props = ComponentProps<Screen>;
  type PanelProps = ComponentProps<typeof LayeredRigImportPanel>;
  let Screen: Screen;
  let RigPanel: typeof LayeredRigImportPanel;
  const pickFolder = vi.fn();
  const pickZip = vi.fn();
  const alert = vi.fn();
  const generate = vi.fn<typeof runSingleImageLayeredRigAssetWorkflow>();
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
      Alert: { alert },
      BackHandler: {},
      Image: "Image",
      NativeModules: {
        LiveCasterNative: { layeredRigEnabled: true },
        LiveCasterSceneStore: {
          pickLayeredRigPackage: pickFolder,
          pickLayeredRigZipPackage: pickZip,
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
    vi.doMock("./singleImageLayeredRigAssetWorkflow", () => ({ runSingleImageLayeredRigAssetWorkflow: generate }));
    ({ MobileStudioScreen: Screen } = await import("./MobileStudioScreen"));
    ({ LayeredRigImportPanel: RigPanel } = await import("./LayeredRigImportPanel"));
  });

  afterAll(() => {
    vi.doUnmock("react");
    vi.doUnmock("react-native");
    vi.doUnmock("react-native-safe-area-context");
    vi.doUnmock("./singleImageLayeredRigAssetWorkflow");
  });

  beforeEach(() => {
    hooks = createScreenHooks();
    vi.resetAllMocks();
  });

  function fixture() {
    const source = createSource("layered-rig");
    const scene = { ...createDefaultScene(), sources: [source] };
    const profile = createDefaultStudioProfile();
    const onSceneChange = vi.fn<Props["onSceneChange"]>();
    const props = {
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
    const render = (overrides: Partial<Props> = {}) => {
      const tree = hooks.render(() => Screen({ ...props, ...overrides } as Props));
      const panel = findRigPanel(tree);
      if (!panel) throw new Error("Layered Rig panel is missing");
      return panel;
    };
    return { scene, source, onSceneChange, render };
  }

  function findRigPanel(node: unknown): PanelProps | undefined {
    if (Array.isArray(node)) {
      for (const child of node) {
        const panel = findRigPanel(child);
        if (panel) return panel;
      }
    }
    if (isValidElement<{ children?: unknown }>(node)) {
      if (node.type === RigPanel) return node.props as PanelProps;
      return findRigPanel(node.props.children);
    }
  }

  const lockMessage = "配信設定がロックされたため、シーン素材の更新を中止しました。";

  it("aborts illustration regeneration, discards its editor and retains the lock reason", async () => {
    const { render, onSceneChange } = fixture();
    const error = createLayeredRigImportError("io");
    const size = { width: 100, height: 100 };
    generate.mockResolvedValueOnce({ status: "failed", error, editor: {
      sourceSize: size, preview: { ...size, uri: "preview" }, picked: { ...size, rgbaBase64: "" },
      issues: [], automaticAnchors: {}, reasonCodes: ["E_PART_EVIDENCE"]
    } });
    let finish!: (value: Awaited<ReturnType<typeof generate>>) => void;
    generate.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));

    render().onImportIllustration?.();
    await vi.waitFor(() => expect(render().model.editor?.canRegenerate).toBe(true));
    render().editorHandlers?.onRegenerate();
    expect(render().model.editor?.toggleState.busy).toBe(true);
    const [deps] = generate.mock.calls[1];
    const locked = render({ platformApiOperationLabel: "locked" }).model;
    expect(deps.signal?.aborted).toBe(true);
    expect(locked).toMatchObject({ editor: null, statusText: lockMessage, statusRole: "alert" });
    expect(locked.actions.every(action => action.disabled && !action.accessibilityState.busy)).toBe(true);

    finish({ status: "failed", error });
    await Promise.resolve();
    expect(render().model).toMatchObject({ editor: null, statusText: lockMessage });
    expect(onSceneChange).not.toHaveBeenCalled();
  });

  it.each(["folder", "zip"] as const)("retains the lock reason during a pending %s import", (method) => {
    const { render } = fixture();
    const picker = method === "folder" ? pickFolder : pickZip;
    picker.mockReturnValueOnce(new Promise(() => {}));
    const panel = render();
    (method === "folder" ? panel.onImport : panel.onImportZip)?.();
    expect(picker).toHaveBeenCalledOnce();
    expect(render().model.statusTone).toBe("pending");
    expect(render({ platformApiOperationLabel: "locked" }).model).toMatchObject({ statusText: lockMessage, statusRole: "alert" });
  });

  it("imports into and removes the package from the first source when the selected ID is missing", async () => {
    const { scene, source, render, onSceneChange } = fixture();
    const packageHash = "a".repeat(64);
    const packageId = `rig-${packageHash}`;
    pickZip.mockResolvedValueOnce({ packageId, packageHash });
    const selectedSourceId = "missing-source";
    render({ selectedSourceId }).onImportZip?.();
    await vi.waitFor(() => expect(onSceneChange).toHaveBeenCalledOnce());
    const imported = onSceneChange.mock.calls[0][0];
    expect(imported.sources[0]).toMatchObject({ id: source.id, packageId });
    const panel = render({ scene: imported, scenes: [imported], selectedSourceId });
    expect(panel.model.statusText).toBe("パッケージを取り込みました。配信に使用できます。");
    panel.onRemove();
    expect(alert).toHaveBeenCalledOnce();
    const [, , buttons] = alert.mock.calls[0];
    buttons.find((button: { style: string }) => button.style === "destructive").onPress();
    expect(onSceneChange).toHaveBeenLastCalledWith({
      ...scene, sources: [expect.objectContaining({ id: source.id, packageId: "" })]
    });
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

describe("MobileStudioScreen scene publication", () => {
  it("publishes local edits through the synchronous latest-scene coordinator", () => {
    const source = readFileSync(new URL("./MobileStudioScreen.tsx", import.meta.url), "utf8");

    expect(source).toContain("onSceneChange: publishSceneChangeToParent");
    expect(source).toContain("latestSceneCoordinator.observeSceneProp(scene)");
    expect(source).toContain("latestSceneCoordinator.publish(nextScene)");
    expect(source).toContain("publishSceneChangeToParent(nextScene)");
    expect(source).toContain("latestSceneCoordinator.current(),");
    expect(source).not.toContain("latestSceneRef.current");
  });
});

describe("MobileStudioScreen start cancellation", () => {
  it("keeps Stop available while native publishing is still preparing", () => {
    const source = readFileSync(new URL("./MobileStudioScreen.tsx", import.meta.url), "utf8");

    expect(source).toContain("const canCancelPendingStart =");
    expect(source).toContain('operationStatus.action === "start"');
    expect(source).toContain("const canPreemptPendingReconnect =");
    expect(source).toContain('operationStatus.action === "reconnect"');
    expect(source).toContain("const canRetryUnconfirmedStop =");
    expect(source).toContain('operationStatus.action === "stop"');
    expect(source).toContain('snapshot.state.status === "stopping"');
    expect(source).toContain("canCancelPendingStart ||");
    expect(source).toContain("canPreemptPendingReconnect ||");
    expect(source).toContain("canRetryUnconfirmedStop;");
    expect(source).toContain("operationBusy && !canCancelPendingStart && !canPreemptPendingReconnect");
    expect(source).toContain('snapshot.state.status === "stopping" && !canRetryUnconfirmedStop');
  });
});

describe("MobileStudioScreen pinned broadcast controls", () => {
  it("renders start and stop once, outside the studio scroller on both platforms", () => {
    const source = readFileSync(new URL("./MobileStudioScreen.tsx", import.meta.url), "utf8");
    const layout = source.slice(source.indexOf("<SafeAreaView style={styles.safeArea}>"));
    const pinned = layout.slice(0, layout.indexOf("<ScrollView"));

    expect(pinned).toMatch(/<SafeAreaView style=\{styles\.safeArea\}>\s*<View/);
    expect(pinned).toContain("{startStopControls}");
    expect(pinned).toContain('label="スタジオに戻る"');
    expect(pinned).toContain('label="配信設定"');
    expect(layout.match(/\{[^{}\n]*\bstartStopControls\b[^{}\n]*\}/g)).toHaveLength(1);
  });

  it("keeps the iOS Live Setup shortcut pinned and targets the existing setup panel", () => {
    const source = readFileSync(new URL("./MobileStudioScreen.tsx", import.meta.url), "utf8");
    const layout = source.slice(source.indexOf("<SafeAreaView style={styles.safeArea}>"));
    const pinned = layout.slice(0, layout.indexOf("<ScrollView"));

    expect(source).toContain('<ActionButton label="配信設定" onPress={jumpToIosLiveSetup} />');
    expect(pinned).toMatch(/!stackIosSetupShortcut \? iosSetupShortcut : null/);
    expect(pinned).toMatch(/stackIosSetupShortcut \? <View[^>]+>\{iosSetupShortcut\}/);
    expect(source).toMatch(/<Panel\s+title="配信設定"\s+onLayout=/);
    expect(source).toMatch(/\.scrollTo\(\{[^}]*animated: false\s*\}\)/);
    expect(pinned).toContain("setAndroidSetupRequested(true)");
  });

  it("offers the iOS Mixer shortcut from the Studio start without adding to the pinned controls", () => {
    const source = readFileSync(new URL("./MobileStudioScreen.tsx", import.meta.url), "utf8");
    const layout = source.slice(source.indexOf("<SafeAreaView style={styles.safeArea}>"));
    const scrollStart = layout.indexOf("<ScrollView");
    const scenesStart = layout.indexOf('<Panel title="シーン">');

    expect(layout.slice(0, scrollStart)).not.toContain('label="音声ミキサー"');
    expect(layout.slice(scrollStart, scenesStart)).toMatch(/\{isIosStudio \? \([\s\S]*label="音声ミキサー"[\s\S]*onPress=\{jumpToIosMixer\}/);
    expect(source).toMatch(/<Panel\s+title="音声ミキサー"\s+onLayout=[^\n]+studioLayout\.current\.mixerY[^\n]+\s+titleRef=\{isIosStudio \? mixerTitleRef/);
    expect(source).toContain("jumpToIosStudioSection(studioLayout.current.mixerY, mixerTitleRef)");
  });
});

describe("MobileStudioScreen Android publisher selection", () => {
  it("switches the existing profile mode only from unlocked Android settings", () => {
    const source = readFileSync(new URL("./MobileStudioScreen.tsx", import.meta.url), "utf8");
    const setup = source.slice(source.search(/<Panel\s+title="配信設定"/), source.indexOf('<Label text="配信タイトル" />'));

    expect(setup).toMatch(/Platform\.OS === "android"[\s\S]*?accessibilityRole="radiogroup"/);
    expect(setup).toContain('{ mode: "mediacodec", label: "MediaCodec" }');
    expect(setup).toContain('{ mode: "rootencoder", label: "RootEncoder" }');
    expect(setup).toContain('accessibilityRole="radio"');
    expect(setup).toContain("const checked = profile.androidPublisherMode === mode");
    expect(setup).toContain("accessibilityState={{ checked, disabled: setupLocked }}");
    expect(setup).toMatch(/if \(!setupLockedRef\.current && !checked\)\s*\{\s*onProfileChange\(\{ \.\.\.profile, androidPublisherMode: mode \}\)/);
  });
});

describe("shared microphone DSP controls", () => {
  const mobileSource = readFileSync(new URL("./MobileStudioScreen.tsx", import.meta.url), "utf8");
  const webSource = readFileSync(new URL("../screens/StudioScreen.tsx", import.meta.url), "utf8");

  it("exposes EQ, voice pitch, and reverb controls on mobile and web", () => {
    for (const source of [mobileSource, webSource]) {
      expect(source).toContain("profile.micEffects.eqLowDb");
      expect(source).toContain("profile.micEffects.eqMidDb");
      expect(source).toContain("profile.micEffects.eqHighDb");
      expect(source).toContain("profile.micEffects.voicePitchSemitones");
      expect(source).toContain("profile.micEffects.reverbMix");
      expect(source).toContain("updateMicEffects({ voicePitchSemitones })");
      expect(source).toContain("updateMicEffects({ reverbMix })");
    }
  });

  it("exposes the same advanced compressor controls on mobile and web", () => {
    for (const source of [mobileSource, webSource]) {
      expect(source).toContain("profile.micEffects.compressorAdvancedEnabled");
      expect(source).toContain("profile.micEffects.compressorThresholdDb");
      expect(source).toContain("profile.micEffects.compressorRatio");
      expect(source).toContain("profile.micEffects.compressorKneeDb");
      expect(source).toContain("profile.micEffects.compressorAttackMs");
      expect(source).toContain("profile.micEffects.compressorReleaseMs");
      expect(source).toContain("profile.micEffects.compressorMakeupGainDb");
      expect(source).toContain("updateMicEffects({ compressorAdvancedEnabled: true })");
      expect(source).toContain("updateMicEffects({ compressorAdvancedEnabled: false })");
    }
  });

  it("exposes the same sidechain ducking controls on mobile and web", () => {
    for (const source of [mobileSource, webSource]) {
      expect(source).toContain("profile.micEffects.duckingEnabled");
      expect(source).toContain("profile.micEffects.duckingThresholdDb");
      expect(source).toContain("profile.micEffects.duckingAttenuationDb");
      expect(source).toContain("profile.micEffects.duckingAttackMs");
      expect(source).toContain("profile.micEffects.duckingHoldMs");
      expect(source).toContain("profile.micEffects.duckingReleaseMs");
      expect(source).toContain("updateMicEffects({ duckingEnabled: true })");
      expect(source).toContain("updateMicEffects({ duckingEnabled: false })");
    }
  });
});

describe("MobileStudioScreen subtitle and text controls", () => {
  const source = readFileSync(new URL("./MobileStudioScreen.tsx", import.meta.url), "utf8");
  const liveSetupSource = readFileSync(new URL("../screens/LiveSetupScreen.tsx", import.meta.url), "utf8");

  it("exposes live-operation controls for manual subtitle and text display", () => {
    expect(source).toContain('placeholder="配信に表示する字幕・テキスト"');
    expect(source).toContain('label="字幕を表示"');
    expect(source).toContain('label="次に予約"');
    expect(source).toContain('label="固定表示"');
    expect(source).toContain('label="字幕を隠す"');
    expect(source).toContain("showTimedTextOverlay(scene, {");
    expect(source).toContain("queueTimedTextOverlay(scene, {");
    expect(source).toContain("showPersistentTextOverlay(scene, {");
    expect(source).toContain("hideTextOverlays(scene, { sourceId: targetSourceId })");
    expect(source).toContain("status.queuedPreviewText");
    expect(source).toContain("次: {queuedPreviewText || \"待機なし\"}");
    expect(source).toContain("createQuickTextOverlayDeck(quickTextDeckInput");
    expect(source).toContain("applyQuickTextOverlayDeckCue(scene, cue, quickTextPresetAction");
    expect(source).toContain("updateQuickTextOverlayDeckInput(scene, input)");
    expect(source).toContain('text="字幕デッキ"');
    expect(source).toContain("quickTextDeck.map");
  });

  it("keeps preset decks and selected text-source editing available on mobile", () => {
    expect(source).toContain("quickTextOverlayPresetGroups.map");
    expect(source).toContain("<TextOverlayStatusStrip status={textOverlayRuntimeStatus} />");
    expect(source).toContain("createTextOverlayPresetSource(presetId)");
    expect(source).toContain('text="プリセットスタイル"');
    expect(source).toContain('text="タイマー"');
    expect(source).toContain('label="今すぐ表示"');
    expect(source).toContain('label="秒数で表示"');
  });

  it("surfaces announcement redaction and truncation warnings on mobile", () => {
    expect(source).toContain("streamAnnouncementPreview.sensitiveValueRemoved");
    expect(source).toContain("streamAnnouncementPreview.truncated");
    expect(source).toContain("Discord文字数上限に合わせて短縮済み");
  });

  it("exposes preset and custom stream quality controls with accessible selection state", () => {
    expect(source).toContain('text="画質プリセット"');
    expect(source).toContain("orientedQualityResolutionOptions.map");
    expect(source).toContain('label="映像ビットレート (kbps)"');
    expect(source).toContain('label="音声ビットレート (kbps)"');
    expect(source).toContain("applyCustomQualitySettings(profile, update)");
    expect(source).toContain("selectQualityPresetPreservingOrientation(profile.quality, quality)");
    expect(source).toContain("const selected = matchesQualityPreset(profile.quality, quality)");
    expect(source).toContain("selected && styles.qualityChipActive");
    expect(source).toContain("${appliedQuality.width}×${appliedQuality.height}");
    expect(source).toContain("{appliedQuality.width}x{appliedQuality.height}");
    expect(source).toContain('accessibilityRole="radio"');
    expect(source).toContain("accessibilityState={{ selected, disabled: setupLocked }}");
    expect(source).toContain("encoderCompatibility.status");
    expect(source).toContain('label={encoderCheckBusy ? "エンコーダー確認中..." : "この端末で確認"}');
    expect(source).toContain("onPress={onEncoderCompatibilityCheck}");
    expect(source).toContain("端末のエンコーダー確認 ${encoderCompatibility.status}");
    expect(source).toContain("selectEffectiveEncoderOutput(");
    expect(source).toContain(">目標</Text>");
    expect(source).toContain(">実効出力</Text>");
    expect(source).toContain("formatEffectiveEncoderOutput(effectiveEncoderOutput)");
    expect(source).toContain("effectiveEncoderOutput.status.toUpperCase()");
    expect(source).toContain("probe.videoMeasuredFps");
    expect(source).toContain("probe.videoMeasuredFrameIntervalSampleCount");
    expect(source).toContain("format ${output}");
  });

  it("shows and selects every shared frame rate on mobile and web", () => {
    expect(qualityFrameRateOptions).toEqual([24, 25, 30, 50, 60]);

    expect(source).toContain("qualityFrameRateOptions.map((fps) => {");
    expect(source).toContain('accessibilityLabel={`${fps} フレーム毎秒`}');
    expect(source).toContain("accessibilityState={{ selected, disabled: setupLocked }}");
    expect(source).toContain("onPress={() => updateQuality({ fps })}");
    expect(source).toContain("{fps} fps");

    expect(liveSetupSource).toContain('<fieldset className="quality-custom-settings" disabled={locked}>');
    expect(liveSetupSource).toContain("qualityFrameRateOptions.map((fps) => (");
    expect(liveSetupSource).toContain("updateQuality({ fps: Number(event.target.value)");
    expect(liveSetupSource).toContain("<option key={fps} value={fps}>");
    expect(liveSetupSource).toContain("{fps} fps");
  });

  it("switches between accessible landscape and portrait stream output", () => {
    expect(source).toContain("getQualityOrientation(profile.quality)");
    expect(source).toContain("getQualityResolutionOptions(qualityOrientation)");
    expect(source).toContain("applyQualityOrientation(profile, orientation)");
    expect(source).toContain('accessibilityLabel={`${orientation === "landscape" ? "横向き" : "縦向き"}の配信`}');
    expect(source).toContain('orientation === "landscape" ? "16:9" : "9:16"');
    expect(source).toContain("quality={profile.quality}");
    expect(source).toContain("portrait && styles.previewStagePortrait");
    expect(source).toContain("aspectRatio: quality.width / quality.height");
  });

  it("exposes localized mesh controls with an explicit legacy fallback", () => {
    expect(source).toContain('updateSelectedIllustrationRig("deformationMode", "mesh-v1")');
    expect(source).toContain('updateSelectedIllustrationRig("deformationMode", "slices-v1")');
    expect(source).toContain('label="メッシュ列数"');
    expect(source).toContain('label="メッシュ行数"');
    expect(source).toContain('label="リグ分割数"');
    expect(source).toContain('label={rig.deformationMode === "mesh-v1" ? "メッシュ" : "分割"}');
  });

  it("automatically analyzes newly prepared PNGTuber art without allowing stale async results to overwrite edits", () => {
    expect(source).toContain("const assetOperationGenerationRef = useRef(0)");
    expect(source).toContain("latestSceneCoordinator.current()");
    expect(source).toContain("setupLockedRef.current");
    expect(source).toContain("completePreparedStillImageAsset({");
    expect(source).toContain("resolveNativeAvatarRigInferenceInput(preparedUri)");
    expect(source).toContain("applyPreparedStillImageAssetIfCurrent(");
    expect(source).toContain("applyStillImageAutoRigIfCurrent(");
    expect(source).toContain("古い結果は破棄しました");
    expect(source).toContain('disabled={setupLocked || assetPrepareStatus?.kind === "pending"}');
  });

  it("applies VRM picker results to the latest matching source without displaying raw native errors", () => {
    expect(source).toContain("completePreparedVrmAsset({");
    expect(source).toContain("applyPreparedVrmAssetIfCurrent(");
    expect(source).toContain("モデルの処理中にシーンまたは VRM ソースが変更されたため");
    expect(source).toContain('const message = "VRM モデル素材を準備できませんでした。"');
    expect(source).toContain('const message = "静止画素材を準備できませんでした。"');
    expect(source).toContain('const message = "自動リグの解析に失敗しました。"');
    expect(source).not.toContain("error instanceof Error ? error.message");
  });

  it("imports an entire Live2D model package through the native folder workflow", () => {
    expect(source).toContain("pickLive2DModelAsset(");
    expect(source).toContain("prepareLive2DModelAsset(");
    expect(source).toContain("completePreparedLive2DAsset({");
    expect(source).toContain("applyPreparedLive2DAssetIfCurrent(");
    expect(source).toContain('label="モデルフォルダを選択"');
    expect(source).toContain('label="パッケージを準備"');
    expect(source).toContain('placeholder="Live2D モデルフォルダ URI"');
    expect(source).not.toContain('model folder or .model3.json file URI');
    expect(source).toContain("Live2D パッケージを選択して検証しました");
    expect(source).toContain("パッケージの処理中にシーンまたは Live2D ソースが変更されたため");
    expect(source).toContain('const message = "Live2D モデルパッケージを選択できませんでした。"');
    expect(source).toContain('const message = "Live2D モデルパッケージを準備できませんでした。"');
  });

  it("shows native device resource telemetry in diagnostics", () => {
    expect(source).toContain("deviceResourceMetricLabel");
    expect(source).toContain('label="端末リソース"');
    expect(source).toContain("batteryLevelPercent");
    expect(source).toContain("lowPowerMode");
  });

  it("shows encrypted evidence persistence failures and retry controls", () => {
    expect(source).toContain("暗号化証跡ストレージ");
    expect(source).toContain('label="保存を再試行"');
    expect(source).toContain("evidencePersistence.validationRuns.pendingCount");
    expect(source).toContain("evidencePersistence.sessionSummaries.pendingCount");
    expect(source).toContain("createSupportBundle({ scene, profile, readiness, preflight, diagnostics, evidencePersistence })");
  });

  it("shows VRM render operation telemetry in current and retained diagnostics", () => {
    expect(source).toContain("vrmRenderTelemetryMetricLabel(diagnostics.nativeRuntime.composition)");
    expect(source).toContain("vrmRenderTelemetryMetricLabel(summary.nativeRuntime)");
    expect(source).toContain("vrmRenderTelemetryMetricLabel(run.nativeRuntime)");
    expect(source).toContain("render attempts ${metrics.vrmRenderAttemptCount ?? 0}");
    expect(source).toContain("success ${metrics.vrmRenderSuccessCount ?? 0}");
    expect(source).toContain("failed ${metrics.vrmRenderFailureAttemptCount ?? 0}");
    expect(source).toContain("coalesced ${metrics.vrmRenderCoalescedRequestCount ?? 0}");
    expect(source).toContain("last ${metrics.vrmLastRenderDurationMs ?? 0}ms");
    expect(source).toContain("max ${metrics.vrmMaxRenderDurationMs ?? 0}ms");
    expect(source).toContain('last failure ${metrics.vrmLastRenderFailureCode || "none"}');
  });

  it("labels real PCM evidence in mobile audio diagnostics", () => {
    expect(source).toContain("audioSilenceGuard.evidenceSource");
    expect(source).toContain("formatBroadcastPcmMeter(diagnostics.audio.audioGuard)");
    expect(source).toContain('label="音声無音ガード"');
  });

  it("shows current and retained native media continuity evidence", () => {
    expect(source).toContain("nativeRuntimeContinuityMetricLabel");
    expect(source).toContain("continuity ${continuity.status} incidents");
    expect(source).toContain("continuity ${summary.nativeRuntime.continuityStatus} incidents");
    expect(source).toContain("continuity ${run.nativeRuntime.continuityStatus} incidents");
  });

  it("shows and applies the active platform quality recommendation", () => {
    expect(source).toContain("createPlatformQualityRecommendation(profile)");
    expect(source).toContain("platformQualityRecommendation.platformLabel} の目標");
    expect(source).toContain("platformQualityRecommendation.status === \"matched\"");
    expect(source).toContain("applyPlatformQualityRecommendation(profile)");
    expect(source).toContain("platformQualityRecommendation.changes.map");
    expect(source).toContain('accessibilityRole="summary"');
  });
});

describe("MobileStudioScreen still-image mesh preview", () => {
  const source = readFileSync(new URL("./MobileStudioScreen.tsx", import.meta.url), "utf8");

  it("renders the still image through the stateful mesh preview with the tracked channels", () => {
    expect(source).toMatch(
      /<MobileStillImageAvatarPreview\s+imageUri=\{source\.imageUri\}\s+rig=\{rig\}\s+motion=\{motion\}\s+blink=\{source\.blink\}\s+mouthOpen=\{source\.mouthOpen\}/
    );
    expect(source).not.toContain("source={{ uri: source.imageUri }}");
  });

  it("puts the rig map inside the rig quality panel with the live pose", () => {
    const panel = source.slice(
      source.indexOf("const MobileAvatarRigQualityPanel"),
      source.indexOf("const MobileRigScoreRow")
    );
    expect(panel).toContain(
      "<MobileStillImageRigMapCard rig={rig} motion={motion} blink={blink} mouthOpen={mouthOpen} />"
    );
    expect(source).toMatch(
      /<MobileAvatarRigQualityPanel\s+rig=\{selectedSource\.illustrationRig\}\s+motion=\{rigPreviewSource\s*\?\s*rigPreviewSource\.motion\s*:\s*selectedSource\.motion\}/
    );
  });

  it("keeps still-image sources selectable by screen readers on the stage", () => {
    const layer = source.slice(source.indexOf("const ScenePreviewLayer"), source.indexOf("const useSceneTransitionOpacity"));
    expect(layer).toContain("onPress={() => onSelectSource?.(source.id)}");
    expect(layer).not.toMatch(/\baccessible=/);
  });

  it("renders still-image recovery outside the clipped stage and feeds the retry back into it", () => {
    const preview = source.slice(source.indexOf("const ProgramPreview"), source.indexOf("const ScenePreviewLayer"));
    const stageEnd = preview.lastIndexOf("</View>");
    expect(preview.indexOf("<MobileStillImageRecoveryList")).toBeGreaterThan(stageEnd);
    expect(preview).toContain("retryMobileStillImageSourceLoad(loads, sourceId)");
    expect(preview).toContain("reportMobileStillImageSourceLoad(loads, sourceId, imageUri, status)");
    expect(preview).toContain("imageLoads={imageLoads}");
    expect(source).toContain("imageRetryCount={imageLoads[source.id]?.retryCount}");
    expect(source).toContain("retryCount={imageRetryCount}");
    expect(source).toContain("onLoadStatusChange={onImageLoadStatusChange}");
  });
});
