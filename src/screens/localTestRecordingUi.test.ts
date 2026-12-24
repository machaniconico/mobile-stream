// S7 independent acceptance tests (SPEC §4.3, §5.2, §5.3, §7.1 TR-UI). Locked before implementation.
// Fixed here where SPEC is silent:
//   named exports LocalTestRecordingPanel (./LocalTestRecordingPanel) and
//   MobileLocalTestRecordingPanel (../mobile/MobileLocalTestRecordingPanel), both taking
//   { localTestRecording: LocalTestRecordingPanelBinding, setupLocked: boolean, streamStatus }.
//   The panels read the clip and capability from binding.runtime and the URL from binding.playback.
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
import { normalizeLocalTestRecordingState, type LocalTestRecordingState } from "../domain/localTestRecording";
import { createDefaultPlatformChatSettings } from "../domain/platformChat";
import { createDefaultPlatformChatAuthSession, createPlatformChatConnectionState } from "../domain/platformChatConnection";
import { createDefaultPlatformChatOAuthSettings, createEmptyPlatformChatOAuthCredentialStore } from "../domain/platformChatOAuth";
import { createDefaultStudioProfile } from "../domain/profiles";
import { createReadinessReport } from "../domain/readiness";
import { createDefaultScene, createSource, defaultSceneTransitionSettings } from "../domain/scene";
import { initialStreamState } from "../domain/streamState";
import type { LocalTestRecordingPanelBinding } from "../native/useLocalTestRecordingController";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const START = "テスト録画を開始";
const STOP = "録画を停止";
const CANCEL = "中止して破棄";
const DISCARD = "録画を削除";
const DOWNLOAD = "ダウンロード（任意・ローカルのみ）";
const PRIVACY = "録画はこの端末内にのみ保存され、配信・送信されません。";
const PANEL_LABEL = 'aria-label="テスト録画"';

interface BindingOptions {
  status?: LocalTestRecordingState["status"];
  supported?: boolean;
  backend?: LocalTestRecordingState["backend"];
  elapsedMs?: number;
  lastError?: LocalTestRecordingState["lastError"];
  exportable?: boolean;
  audioIncluded?: boolean;
  playbackUrl?: string;
}

const runtimeState = ({
  status = "idle",
  supported = true,
  backend = "web-media-recorder",
  elapsedMs = 0,
  lastError = null,
  exportable = true,
  audioIncluded = true
}: BindingOptions): LocalTestRecordingState =>
  normalizeLocalTestRecordingState({
    schemaVersion: 1,
    backend,
    capability: {
      supported,
      reason: supported ? null : "media-recorder-unavailable",
      audio: "broadcast-mix",
      playback: "object-url",
      export: exportable
    },
    status,
    requestedDurationMs: 30000,
    elapsedMs,
    recordedBytes: elapsedMs,
    maxBytes: 67_108_864,
    clip: status === "ready"
      ? {
          clipId: "tr-a-1", durationMs: 30000, width: 1280, height: 720, fps: 30, videoBitrateKbps: 4000,
          audioBitrateKbps: 160, mimeType: "video/webm", audioIncluded, byteLength: 12_582_912, createdAt: 0
        }
      : null,
    lastError,
    epoch: 0
  });

const binding = (options: BindingOptions = {}): LocalTestRecordingPanelBinding => {
  const ok = async () => ({ ok: true as const });
  return {
    runtime: runtimeState(options),
    durationMs: 30000,
    includeMic: false,
    micMuted: false,
    playback: options.playbackUrl ? { kind: "object-url", url: options.playbackUrl } : null,
    setDurationMs: vi.fn(),
    setIncludeMic: vi.fn(),
    start: vi.fn(ok),
    stop: vi.fn(ok),
    discard: vi.fn(ok),
    exportClip: vi.fn(ok),
    abort: vi.fn(ok)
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
const elementWith = (html: string, attribute: string): string => {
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
    if (depth === 0) return html.slice(start, tags.lastIndex);
  }
  throw new Error(`unclosed <${tag}>`);
};

const openingTag = (markup: string) => markup.slice(0, markup.indexOf(">") + 1);
const count = (html: string, needle: string) => html.split(needle).length - 1;
const buttonsWith = (html: string, text: string): string[] =>
  (html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? []).filter((button) =>
    button.replace(/<[^>]*>/g, "").includes(text)
  );

describe("web local test recording panel", () => {
  let Panel: ComponentType<Record<string, unknown>>;

  beforeAll(async () => {
    const module = await import("./LocalTestRecordingPanel");
    Panel = module.LocalTestRecordingPanel as unknown as ComponentType<Record<string, unknown>>;
  });

  const render = (options: BindingOptions = {}, streamStatus = "idle") =>
    renderToStaticMarkup(
      createElement(Panel, { localTestRecording: binding(options), setupLocked: false, streamStatus })
    );

  it("TR-UI-01 renders a labelled section with a start button and duration radios", () => {
    const html = render();
    expect(html.startsWith("<section")).toBe(true);
    expect(openingTag(html)).toContain(PANEL_LABEL);
    const start = buttonsWith(html, START);
    expect(start).toHaveLength(1);
    expect(openingTag(start[0])).toContain('type="button"');
    const fieldset = elementWith(html, "<fieldset");
    expect(fieldset).toMatch(/<legend\b[^>]*>録画時間<\/legend>/);
    const radios = fieldset.match(/<input\b[^>]*type="radio"[^>]*>/g) ?? [];
    expect(radios).toHaveLength(3);
    expect(new Set(radios.map((radio) => /\sname="([^"]+)"/.exec(radio)?.[1])).size).toBe(1);
    expect(radios[0]).toMatch(/\sname="[^"]+"/);
    expect(radios.filter((radio) => /\schecked=/.test(radio))).toHaveLength(1);
  });

  it("TR-UI-02 marks the start button aria-disabled with a described reason while live", () => {
    const html = render({}, "live");
    const tag = openingTag(buttonsWith(html, START)[0]);
    expect(tag).toContain('aria-disabled="true"');
    expect(tag).not.toMatch(/\sdisabled(?=[\s=/>])/);
    const ids = /aria-describedby="([^"]+)"/.exec(tag)?.[1].split(/\s+/) ?? [];
    expect(ids.length).toBeGreaterThan(0);
    const reasons = ids.map((id) => elementWith(html, `id="${id}"`));
    expect(reasons.some((reason) => reason.includes("配信中はテスト録画できません。"))).toBe(true);
  });

  it("TR-UI-03 keeps one status region and shows alerts only for errors", () => {
    for (const status of ["idle", "preparing", "recording", "stopping", "ready", "error"] as const) {
      const html = render({ status, lastError: status === "error" ? "encoder-failed" : null });
      expect(count(html, 'role="status"'), status).toBe(1);
    }
    const failed = render({ status: "error", lastError: "encoder-failed" });
    expect(elementWith(failed, 'role="alert"')).toContain("映像の記録に失敗しました。");
    expect(render()).not.toContain('role="alert"');
  });

  it("TR-UI-04 shows progress while recording", () => {
    const html = render({ status: "recording", elapsedMs: 7000 });
    const bar = openingTag(elementWith(html, 'role="progressbar"'));
    for (const attribute of [
      'aria-label="録画の経過"', 'aria-valuemin="0"', 'aria-valuemax="30"', 'aria-valuenow="7"'
    ]) {
      expect(bar).toContain(attribute);
    }
    expect(html).toContain("0:07 / 0:30");
    expect(html).toContain("残り 23 秒");
    expect(buttonsWith(html, STOP)).toHaveLength(1);
    expect(buttonsWith(html, CANCEL)).toHaveLength(1);
  });

  it("TR-UI-05 previews a ready blob clip with controls only", () => {
    const url = "blob:http://localhost/abc";
    const html = render({ status: "ready", playbackUrl: url });
    const videos = html.match(/<video\b[^>]*>/g) ?? [];
    expect(videos).toHaveLength(1);
    expect(videos[0]).toMatch(/\scontrols(?=[\s=/>])/);
    expect(videos[0]).toContain('aria-label="テスト録画のプレビュー"');
    expect(videos[0]).toContain(`src="${url}"`);
    expect(videos[0]).not.toMatch(/\s(autoplay|loop)(?=[\s=/>])/i);
    expect(buttonsWith(html, DISCARD)).toHaveLength(1);
    expect(buttonsWith(html, DOWNLOAD)).toHaveLength(1);
    expect(html).toContain("映像あり");
    expect(html).toContain("音声あり");
    expect(render({ status: "ready", playbackUrl: url, audioIncluded: false })).toContain("音声なし");
  });

  it("TR-UI-06 never renders a non-blob playback URL", () => {
    for (const url of ["https://evil.example/x.webm", "file:///x.mp4", "javascript:alert(1)"]) {
      const html = render({ status: "ready", playbackUrl: url });
      expect(html).not.toContain("<video");
      expect(html).not.toContain(url);
    }
  });

  it("TR-UI-07 explains unsupported environments and always states privacy", () => {
    const html = render({ supported: false });
    const tag = openingTag(buttonsWith(html, START)[0]);
    expect(tag).toContain('aria-disabled="true"');
    expect(html).toContain("この環境ではテスト録画を利用できません。");
    expect(html).toContain(PRIVACY);
    expect(html).toContain("Web 版の録画は簡易合成です。実機の配信映像とは異なります。");
    for (const status of ["idle", "recording", "ready"] as const) {
      expect(render({ status })).toContain(PRIVACY);
    }
  });
});

describe("web studio screen local test recording", () => {
  it("TR-UI-08 studio screen renders the panel only when the binding is given", async () => {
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
    const render = (extra: Record<string, unknown>) =>
      renderToStaticMarkup(
        createElement(StudioScreen, { ...props, ...extra } as unknown as ComponentProps<typeof StudioScreen>)
      );
    expect(render({})).not.toContain("テスト録画");
    expect(count(render({ localTestRecording: binding() }), PANEL_LABEL)).toBe(1);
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

describe("mobile local test recording", () => {
  let Screen: typeof import("../mobile/MobileStudioScreen").MobileStudioScreen;
  let Panel: ComponentType<Record<string, unknown>>;
  let hooks: ReturnType<typeof createScreenHooks>;

  beforeAll(async () => {
    vi.resetModules();
    vi.doMock("react", async (importOriginal) => ({
      ...await importOriginal<typeof import("react")>(),
      useState: <T>(initial: T | (() => T)) => hooks.useState(initial),
      useRef: <T>(initial: T) => hooks.useRef(initial),
      useEffect: (effect: () => void, deps?: readonly unknown[]) => hooks.useEffect(effect, deps),
      useLayoutEffect: (effect: () => void, deps?: readonly unknown[]) => hooks.useLayoutEffect(effect, deps),
      useMemo: <T>(create: () => T) => create(),
      useCallback: <T>(callback: T) => callback,
      useId: () => "local-test-recording-test-id"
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
    const module = await import("../mobile/MobileLocalTestRecordingPanel");
    Panel = module.MobileLocalTestRecordingPanel as unknown as ComponentType<Record<string, unknown>>;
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

  const hosts = (options: BindingOptions = {}) => {
    hooks = createScreenHooks();
    const tree = hooks.render(() => {
      const found: AnyElement[] = [];
      visit(
        createElement(Panel, { localTestRecording: binding(options), setupLocked: false, streamStatus: "idle" }),
        found,
        true
      );
      return found;
    });
    return tree.filter((element) => typeof element.type === "string");
  };

  const labelled = (elements: AnyElement[], label: string) =>
    elements.filter((element) => element.props.accessibilityLabel === label);

  it("TR-UI-09 mobile studio screen renders the panel only when supported", () => {
    const panels = (localTestRecording: unknown) => {
      hooks = createScreenHooks();
      const props = { ...screenProps(), localTestRecording } as unknown as ComponentProps<typeof Screen>;
      const found: AnyElement[] = [];
      visit(hooks.render(() => Screen(props)), found, false);
      return found.filter((element) => (element.type as unknown) === Panel);
    };
    expect(panels(binding())).toHaveLength(1);
    expect(panels(undefined)).toHaveLength(0);
    expect(panels(binding({ supported: false }))).toHaveLength(0);
  });

  it("TR-UI-10 mobile studio screen adds no new hook kinds", () => {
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
    expect(source.match(/<MobileLocalTestRecordingPanel/g)).toHaveLength(1);
    expect(source.match(/<MobileSoundboardPanel/g)).toHaveLength(1);
  });

  it("TR-UI-11 mobile panel meets role and touch target requirements", () => {
    const elements = hosts();
    const start = labelled(elements, START);
    expect(start).toHaveLength(1);
    expect(start[0].props.accessibilityRole).toBe("button");
    expect(start[0].props.accessibilityState).toBeDefined();
    const height = (element: AnyElement) => {
      const style = flattenStyle(element.props.style);
      return Number(style.minHeight ?? style.height);
    };
    expect(height(start[0])).toBeGreaterThanOrEqual(56);
    const radios = elements.filter((element) => element.props.accessibilityRole === "radio");
    expect(radios).toHaveLength(3);
    const checked = radios.filter(
      (radio) => (radio.props.accessibilityState as { checked?: boolean } | undefined)?.checked === true
    );
    expect(checked).toHaveLength(1);
    const operable = elements.filter(
      (element) =>
        (element.type as string) === "Pressable" ||
        element.props.accessibilityRole === "button" ||
        element.props.accessibilityRole === "radio"
    );
    for (const element of operable) expect(height(element)).toBeGreaterThanOrEqual(48);
    const stop = labelled(hosts({ status: "recording" }), STOP);
    expect(stop).toHaveLength(1);
    expect(height(stop[0])).toBeGreaterThanOrEqual(56);
  });

  it("TR-UI-12 mobile panel announces status, errors and progress", () => {
    expect(hosts().some((element) => element.props.accessibilityLiveRegion === "polite")).toBe(true);
    expect(hosts().some((element) => element.props.accessibilityRole === "alert")).toBe(false);
    expect(
      hosts({ status: "error", lastError: "encoder-failed" }).some(
        (element) => element.props.accessibilityRole === "alert"
      )
    ).toBe(true);
    const bars = hosts({ status: "recording", elapsedMs: 7000 }).filter(
      (element) => element.props.accessibilityRole === "progressbar"
    );
    expect(bars).toHaveLength(1);
    expect(bars[0].props.accessibilityValue).toMatchObject({ min: 0, max: 30, now: 7 });
    expect(read("../mobile/MobileLocalTestRecordingPanel.tsx")).not.toContain("Animated");
    expect(labelled(hosts({ status: "ready", exportable: true }), DOWNLOAD)).toHaveLength(1);
    expect(labelled(hosts({ status: "ready", exportable: false }), DOWNLOAD)).toHaveLength(0);
  });
});

describe("local test recording app wiring", () => {
  const between = (source: string, from: string, to: string) => {
    const start = source.indexOf(from);
    expect(start, from).toBeGreaterThanOrEqual(0);
    const end = source.indexOf(to, start + from.length);
    expect(end, to).toBeGreaterThan(start);
    return source.slice(start, end);
  };
  const ABORT_SHIELD = /localTestRecording\??\.abort\("privacy-shield"\)/;
  const ABORT_START = /localTestRecording\??\.abort\("stream-start"\)/;

  it("TR-UI-13 web shield aborts the recording after the soundboard stop", () => {
    const source = read("../app/App.tsx");
    const start = source.indexOf("const activatePrivacyShield =");
    expect(start).toBeGreaterThanOrEqual(0);
    const next = source.slice(start + 1).search(/\n {2}(?:const|useEffect|return)\b/);
    const shield = source.slice(start, next < 0 ? undefined : start + 1 + next);
    const panic = shield.indexOf('panicStop("privacy-shield")');
    const abort = shield.search(ABORT_SHIELD);
    expect(panic).toBeGreaterThanOrEqual(0);
    expect(abort).toBeGreaterThan(panic);
    const firstAwait = shield.search(/\bawait\s/);
    expect(firstAwait < 0 || abort < firstAwait).toBe(true);
    expect(shield).toContain('{ kind: "privacy-shield-scene" }');
    expect(shield).toContain('"privacy-shield-armed"');
    expect(shield.match(/panicStop\("privacy-shield"\)/g)).toHaveLength(1);
  });

  it("TR-UI-14 mobile shield keeps the guarded prelude and aborts the recording", () => {
    const shield = between(
      read("../mobile/MobileApp.tsx"),
      "const activatePrivacyShield = useCallback(async () => {",
      "const updatePlatformChatSettings ="
    );
    expect(shield).toMatch(
      /useCallback\(async \(\) => \{\s*clearChatReadout\(\);\s*if \(privacyShieldInFlight\.current\) \{\s*return;/
    );
    expect(shield).toMatch(
      /if \(privacyShieldInFlight\.current\) \{\s*return;\s*\}\s*(?:\/\/[^\n]*\s*)*(?:const \w+ = |void )?[\w.?]*panicStop\("privacy-shield"\)/
    );
    const panic = shield.indexOf('panicStop("privacy-shield")');
    const abort = shield.search(ABORT_SHIELD);
    const pending = shield.indexOf("const pendingStart");
    expect(abort).toBeGreaterThan(panic);
    expect(pending).toBeGreaterThan(abort);
    const firstAwait = shield.search(/\bawait\s/);
    expect(firstAwait < 0 || abort < firstAwait).toBe(true);
    expect(shield.match(/clearChatReadout\(\)/g)).toHaveLength(1);
  });

  it("TR-UI-15 both apps abort the recording before preparing a stream", () => {
    for (const file of ["../app/App.tsx", "../mobile/MobileApp.tsx"]) {
      const source = read(file);
      const start = source.indexOf("const startStream =");
      expect(start, file).toBeGreaterThanOrEqual(0);
      const ends = ["const stopStream =", "const runStreamOperation ="]
        .map((marker) => source.indexOf(marker, start))
        .filter((at) => at > start);
      expect(ends.length, file).toBeGreaterThan(0);
      const slice = source.slice(start, Math.min(...ends));
      const abort = slice.search(ABORT_START);
      const prepare = slice.indexOf("engine.prepare(");
      expect(abort, file).toBeGreaterThanOrEqual(0);
      expect(prepare, file).toBeGreaterThan(abort);
    }
  });

  it("TR-UI-16 styles the panel and disables its motion when reduced", () => {
    const css = read("../styles.css").replace(/\/\*[\s\S]*?\*\//g, "");
    const rule = /\.local-test-recording[^{}]*\{/;
    expect(css).toMatch(rule);
    const reduced: string[] = [];
    const header = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{/g;
    for (let match = header.exec(css); match; match = header.exec(css)) {
      let depth = 1;
      let end = header.lastIndex;
      for (; end < css.length && depth > 0; end++) {
        if (css[end] === "{") depth++;
        if (css[end] === "}") depth--;
      }
      reduced.push(css.slice(header.lastIndex, end - 1));
    }
    expect(reduced.some((block) => rule.test(block))).toBe(true);
  });

  it("TR-UI-17 panels never log, fetch, create URLs or persist", () => {
    for (const file of ["./LocalTestRecordingPanel.tsx", "../mobile/MobileLocalTestRecordingPanel.tsx"]) {
      const source = read(file);
      for (const banned of ["console.", "fetch(", "createObjectURL", "localStorage"]) {
        expect(source, `${file} ${banned}`).not.toContain(banned);
      }
    }
  });
});

// Commit layout effects before passive effects, matching the existing mobile screen harness.
function createScreenHooks() {
  const slots: unknown[] = [];
  const layoutEffects: Array<() => void> = [];
  const effects: Array<() => void> = [];
  let index = 0;
  let changed = false;
  function schedule(queue: Array<() => void>, effect: () => void, deps?: readonly unknown[]) {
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
    useEffect: (effect: () => void, deps?: readonly unknown[]) => schedule(effects, effect, deps),
    useLayoutEffect: (effect: () => void, deps?: readonly unknown[]) => schedule(layoutEffects, effect, deps),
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
