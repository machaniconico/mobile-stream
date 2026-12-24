// S7 independent acceptance tests (SPEC §7.4, Web). Locked before implementation.
import { readFileSync } from "node:fs";
import { createElement, isValidElement, type ComponentProps, type ComponentType, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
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
  type ChatOverlaySource,
  type RenderNode
} from "../domain/scene";
import { initialStreamState } from "../domain/streamState";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const newComponents = [
  "./ChatOverlayVisual.tsx",
  "./ChatOverlayEffectsPanel.tsx",
  "../mobile/MobileChatOverlayVisual.tsx",
  "../mobile/MobileChatOverlayEffectsPanel.tsx"
];

const vMsg: ChatOverlayMessage[] = [
  { id: "chat-mock-abc", author: "pin", body: "p", source: "youtube", pinned: true, kind: "normal", arrivedAtMs: 5000 },
  { id: "chat-1-x", author: "sc", body: "thanks", source: "twitch", kind: "highlight", amountLabel: "¥500", arrivedAtMs: 6000.4 },
  { author: "mod", body: "hi", source: "manual", kind: "moderator" },
  { author: "mem", body: "yo", source: "mock", kind: "membership", badgeLabel: "6か月" }
];

const chatSource = (patch: Record<string, unknown> = {}) =>
  ({ ...createSource("chat"), ...patch }) as ChatOverlaySource;
const vMsgSource = () => chatSource({
  stylePreset: "card", showPlatformBadge: true, showBadges: true, entryAnimation: "pop", entryDurationMs: 300
});
const chatNode = (source: ChatOverlaySource, chatMessages: ChatOverlayMessage[]): RenderNode =>
  toRenderGraph({ ...createDefaultScene(), sources: [source] }, { chatMessages })
    .find((node) => node.kind === "chat")!;

interface Host {
  type: string;
  props: Record<string, any>;
  children: Array<Host | string>;
}

/** Expands a React element tree into host elements. Must run during a render so hooks work. */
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
  return resolve(props.children as ReactNode);
};

/** Renders a component once, returning both static markup and the resolved host tree. */
const mount = (component: ComponentType<any>, props: Record<string, unknown>) => {
  let tree: Array<Host | string> = [];
  const Probe = () => {
    tree = resolve((component as (value: unknown) => ReactNode)(props));
    return null;
  };
  renderToStaticMarkup(createElement(Probe));
  const markup = renderToStaticMarkup(createElement(component, props));
  return { tree, markup };
};

const hosts = (nodes: Array<Host | string>): Host[] =>
  nodes.flatMap((node) => typeof node === "string" ? [] : [node, ...hosts(node.children)]);
const textOf = (node: Host | string): string =>
  typeof node === "string" ? node : node.children.map(textOf).join("");
const classes = (node: Host) => String(node.props.className ?? "").split(/\s+/);

describe("web chat overlay visual", () => {
  let Visual: ComponentType<any>;

  beforeAll(async () => {
    const module = await import("./ChatOverlayVisual");
    Visual = module.ChatOverlayVisual as unknown as ComponentType<any>;
  });

  const render = (source: ChatOverlaySource, messages: ChatOverlayMessage[] | null, extra: Record<string, unknown> = {}) => {
    const node = messages ? chatNode(source, messages) : undefined;
    const result = mount(Visual, { source, node, nowMs: 0, ...extra });
    const root = result.tree.find((child): child is Host => typeof child !== "string")!;
    const rows = root.children.filter((child): child is Host => typeof child !== "string" && child.type === "span");
    return { ...result, root, rows };
  };
  const chips = (row: Host) =>
    hosts(row.children).filter((element) => classes(element).includes("chat-overlay-chip"));
  const chip = (row: Host, type: string) => chips(row).find((element) => element.props["data-chip"] === type);

  it("CO1-UI-01 legacy-equivalent markup stays plain", () => {
    const { root, rows } = render(chatSource(), [{ author: "a", body: "hello" }]);
    expect(root.type).toBe("div");
    expect(classes(root)).toContain("chat-overlay-visual");
    expect(root.props["data-style-preset"]).toBe("classic");
    expect(rows).toHaveLength(1);
    expect(textOf(rows[0])).toBe("a: hello");
    expect(rows[0].props.style?.opacity).toBeUndefined();
    expect(rows[0].props.style?.transform).toBeUndefined();
    expect(chips(rows[0])).toHaveLength(0);
    expect(classes(rows[0])).not.toContain("pinned");
  });

  it("CO1-UI-02 empty state shows the placeholder", () => {
    for (const messages of [null, []]) {
      const { root } = render(chatSource(), messages);
      expect(classes(root)).toContain("chat-overlay-visual");
      expect(classes(root)).toContain("empty");
      expect(textOf(root)).toBe("コメントオーバーレイ");
    }
  });

  it("CO1-UI-03 rich rows expose data attributes, chips and entry style", () => {
    const { root, rows } = render(vMsgSource(), vMsg, { nowMs: 6150 });
    expect(root.props["data-style-preset"]).toBe("card");
    expect(rows).toHaveLength(4);

    expect(classes(rows[0])).toContain("pinned");
    expect(rows[0].props["data-accent-role"]).toBe("pinned");
    expect(textOf(chip(rows[0], "platform")!)).toBe("YouTube");
    expect(textOf(chip(rows[0], "pinned")!)).toBe("固定");

    expect(rows[1].props["data-kind"]).toBe("highlight");
    expect(textOf(chip(rows[1], "badge")!)).toBe("ハイライト");
    expect(textOf(chip(rows[1], "amount")!)).toBe("¥500");
    expect(Number(rows[1].props.style.opacity)).toBeCloseTo(0.875, 6);
    const scale = /scale\(([\d.]+)\)/.exec(String(rows[1].props.style.transform));
    expect(scale).not.toBeNull();
    expect(Number(scale![1])).toBeCloseTo(1.0175395, 6);

    expect(rows[2].props.style?.opacity).toBeUndefined();
    expect(rows[3].props.style?.opacity).toBeUndefined();
  });

  it("CO1-UI-04 reduced motion removes entry styles", () => {
    const { rows } = render(vMsgSource(), vMsg, { nowMs: 6150, reduceMotion: true });
    expect(rows).toHaveLength(4);
    for (const row of rows) {
      expect(row.props.style?.opacity).toBeUndefined();
      expect(row.props.style?.transform).toBeUndefined();
    }
  });

  it("CO1-UI-05 comment text is escaped and never injected as HTML", () => {
    const { markup } = render(chatSource(), [{ author: "<b>x</b>", body: "<script>alert(1)</script>" }]);
    expect(markup).toContain("&lt;script&gt;");
    expect(markup).not.toContain("<script>");
    for (const path of newComponents) {
      const source = read(path);
      expect(source, path).not.toContain("dangerouslySetInnerHTML");
      expect(source, path).not.toContain("innerHTML");
    }
  });

  it("CO1-UI-06 hidden author leaves only the body", () => {
    const { rows } = render(chatSource({ showAuthor: false }), [{ author: "a", body: "hello" }]);
    expect(rows).toHaveLength(1);
    expect(textOf(rows[0])).toBe("hello");
  });
});

describe("web chat overlay effects panel", () => {
  let Panel: ComponentType<any>;
  const testLabels = ["通常", "ハイライト", "メンバーシップ", "モデレーター"]
    .map((name) => `テスト演出「${name}」を表示`);
  const noSource = "コメントオーバーレイがありません。ソースに「コメント」を追加してください。";
  const outputNote = "配信映像ではクラシック表示になります（プレビューのみ反映）";

  beforeAll(async () => {
    const module = await import("./ChatOverlayEffectsPanel");
    Panel = module.ChatOverlayEffectsPanel as unknown as ComponentType<any>;
  });

  const render = (overrides: Record<string, unknown> = {}, programOutputSupported = true) => {
    const onStyleChange = vi.fn();
    const effects = { programOutputSupported, onTestEffect: vi.fn(), onPinLatest: vi.fn(), onUnpin: vi.fn() };
    const result = mount(Panel, {
      source: chatSource(), pinned: false, canPinLatest: true, setupLocked: false,
      effects, onStyleChange, ...overrides
    });
    const all = hosts(result.tree);
    const byRole = (role: string, within: Host[] = all) => within.filter((element) => element.props.role === role);
    const buttons = all.filter((element) => element.type === "button");
    const testButtons = testLabels.map((label) => buttons.find((button) => button.props["aria-label"] === label));
    const toggles = buttons.filter((button) => button.props["aria-pressed"] !== undefined);
    const buttonWithText = (text: string) => buttons.find((button) => textOf(button).includes(text))!;
    const radio = (text: string) => byRole("radio").find((element) => textOf(element).includes(text))!;
    return { ...result, all, byRole, buttons, testButtons, toggles, buttonWithText, radio, effects, onStyleChange };
  };
  const click = (element: Host) => element.props.onClick({
    preventDefault: () => {}, stopPropagation: () => {}, currentTarget: {}, target: {}
  });

  it("CO1-UI-07 default panel exposes groups, toggles and actions", () => {
    const { tree, markup, byRole, testButtons, toggles } = render();
    const root = tree.find((child): child is Host => typeof child !== "string")!;
    expect(root.type).toBe("section");
    expect(root.props["aria-label"]).toBe("コメント演出");

    const groups = byRole("radiogroup");
    expect(groups.map((group) => group.props["aria-label"]).sort())
      .toEqual(["コメントの見た目", "登場アニメーション"].sort());
    const radiosOf = (label: string) =>
      byRole("radio", hosts(groups.find((group) => group.props["aria-label"] === label)!.children));
    const checked = (radios: Host[]) =>
      radios.filter((element) => String(element.props["aria-checked"]) === "true").map(textOf);
    const presets = radiosOf("コメントの見た目");
    expect(presets).toHaveLength(4);
    expect(checked(presets)).toHaveLength(1);
    expect(checked(presets)[0]).toContain("クラシック");
    const animations = radiosOf("登場アニメーション");
    expect(animations).toHaveLength(4);
    expect(checked(animations)).toHaveLength(1);
    expect(checked(animations)[0]).toContain("なし");

    expect(toggles).toHaveLength(3);
    const pressed = toggles.filter((toggle) => String(toggle.props["aria-pressed"]) === "true");
    expect(pressed).toHaveLength(1);
    expect(textOf(pressed[0])).toContain("固定コメントを強調");

    expect(testButtons.every(Boolean)).toBe(true);
    expect(markup.match(/role="status"/g)).toHaveLength(1);
    expect(markup).not.toContain(outputNote);
    expect(markup).not.toContain(noSource);
  });

  it("CO1-UI-08 setup lock disables style controls only", () => {
    const { byRole, toggles, testButtons, buttonWithText } = render({ setupLocked: true });
    const radios = byRole("radio");
    expect(radios).toHaveLength(8);
    expect(toggles).toHaveLength(3);
    for (const control of [...radios, ...toggles]) expect(control.props.disabled).toBe(true);
    for (const button of [...testButtons, buttonWithText("最新コメントを固定")]) {
      expect(button).toBeDefined();
      expect(button!.props.disabled).toBeFalsy();
    }
  });

  it("CO1-UI-09 conditional notes and disabled pin actions", () => {
    const orphan = render({ source: null });
    expect(orphan.markup).toContain(noSource);
    expect(orphan.byRole("radiogroup")).toHaveLength(0);
    expect(orphan.testButtons.every(Boolean)).toBe(true);

    expect(render({}, false).markup).toContain(outputNote);
    expect(render({ pinned: false }).buttonWithText("固定を解除").props.disabled).toBe(true);
    expect(render({ canPinLatest: false }).buttonWithText("最新コメントを固定").props.disabled).toBe(true);
  });

  it("CO1-UI-10 clicks call the bindings exactly once", () => {
    const { radio, toggles, testButtons, buttonWithText, effects, onStyleChange } = render({ pinned: true });

    click(radio("クラシック"));
    expect(onStyleChange).not.toHaveBeenCalled();

    click(radio("カード"));
    expect(onStyleChange.mock.calls).toEqual([[{ stylePreset: "card" }]]);

    onStyleChange.mockClear();
    click(toggles.find((toggle) => textOf(toggle).includes("ロール・ハイライトバッジ"))!);
    expect(onStyleChange.mock.calls).toEqual([[{ showBadges: true }]]);

    click(testButtons[1]!);
    expect(effects.onTestEffect.mock.calls).toEqual([["highlight"]]);

    click(buttonWithText("最新コメントを固定"));
    expect(effects.onPinLatest).toHaveBeenCalledTimes(1);

    click(buttonWithText("固定を解除"));
    expect(effects.onUnpin).toHaveBeenCalledTimes(1);
  });
});

const screenProps = () => {
  const scene = createDefaultScene();
  const profile = createDefaultStudioProfile();
  const target = { ...profile.quality, profileId: profile.quality.id, profileName: profile.quality.name };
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
    avatarRuntime: createAvatarRuntimeState(), faceTrackingRuntime: createFaceTrackingRuntimeState(),
    qualityAutomationDecision: {
      command: "none", key: null, severity: "info", title: "", summary: "", reason: "", action: "",
      currentTarget: target, suggestedTarget: null
    }
  };
};

describe("web wiring", () => {
  it("CO1-UI-11 studio screen renders the panel only with the binding", async () => {
    const { StudioScreen } = await import("./StudioScreen");
    const count = (extra: Record<string, unknown>) => {
      const html = renderToStaticMarkup(createElement(
        StudioScreen,
        { ...screenProps(), ...extra } as unknown as ComponentProps<typeof StudioScreen>
      ));
      return html.split('aria-label="コメント演出"').length - 1;
    };
    expect(count({})).toBe(0);
    expect(count({
      chatOverlayEffects: {
        programOutputSupported: true, onTestEffect: vi.fn(), onPinLatest: vi.fn(), onUnpin: vi.fn()
      }
    })).toBe(1);
  }, 30_000);

  it("CO1-UI-12 studio screen source uses the new components", () => {
    const source = read("./StudioScreen.tsx");
    expect(source).toContain("<ChatOverlayVisual");
    expect(source).toContain("<ChatOverlayEffectsPanel");
    expect(source).toContain("selectRichChatOverlayMessages(chatReader)");
    expect(source).not.toContain("parseChatOverlayPayloadMessages");
  });

  it("CO1-UI-18 apps wire rich messages and effect actions", () => {
    for (const path of ["../app/App.tsx", "../mobile/MobileApp.tsx"]) {
      const source = read(path);
      for (const token of [
        "selectRichChatOverlayMessages(", "stampChatMessageArrival(", "triggerChatTestEffect(",
        "pinLatestChatMessage(", "chatOverlayEffects="
      ]) {
        expect(source.includes(token), `${path} ${token}`).toBe(true);
      }
    }
    expect(read("../mobile/MobileApp.tsx").includes("chatOverlayRichEnabled")).toBe(true);
  });

  it("CO1-UI-19 new modules import no binary assets", () => {
    const asset = /(?:\bimport\b|\bfrom\b|\brequire\s*\()[^\n]*\.(png|jpe?g|gif|webp|svg|mp3|wav|ogg|ttf|otf)["']/i;
    for (const path of [...newComponents, "../domain/chatOverlay.ts"]) {
      expect(read(path), path).not.toMatch(asset);
    }
  });
});
