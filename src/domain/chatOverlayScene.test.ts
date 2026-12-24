// S7 independent acceptance tests (SPEC §7.3). Locked before implementation.
import { describe, expect, it } from "vitest";
import { resolveChatOverlayStyle } from "./chatOverlay";
import { createNativeCompositionReport } from "./nativeComposition";
import { createDefaultStudioProfile } from "./profiles";
import { createReadinessReport } from "./readiness";
import {
  createDefaultScene,
  createDefaultSceneCollection,
  createSceneFromTemplate,
  createSource,
  defaultSceneTransitionSettings,
  normalizeSceneCollection,
  stripTransientSceneCollectionRuntime,
  toAndroidRenderGraph,
  toRenderGraph,
  type ChatOverlayMessage,
  type ChatOverlaySource,
  type RenderGraphRuntime,
  type SceneDocument
} from "./scene";

const chatKeys = [
  "backgroundColor", "backgroundOpacity", "blendMode", "color", "fontSize", "id", "kind", "locked",
  "maxMessageLength", "maxMessages", "name", "redactUrls", "showAuthor", "transform", "visible"
];
const styleKeys = [
  "stylePreset", "showPlatformBadge", "showBadges", "highlightPinned", "entryAnimation",
  "entryDurationMs", "accentColor"
];
const payloadKeys = [
  "text", "messagesJson", "maxMessages", "maxMessageLength", "showAuthor", "redactUrls", "color",
  "fontSize", "backgroundColor", "backgroundOpacity", "chatSchemaVersion", "stylePreset",
  "showPlatformBadge", "showBadges", "highlightPinned", "entryAnimation", "entryDurationMs", "accentColor"
].sort();
const maxSafe = Number.MAX_SAFE_INTEGER;

const vMsg: ChatOverlayMessage[] = [
  { id: "chat-mock-abc", author: "pin", body: "p", source: "youtube", pinned: true, kind: "normal", arrivedAtMs: 5000 },
  { id: "chat-1-x", author: "sc", body: "thanks", source: "twitch", kind: "highlight", amountLabel: "¥500", arrivedAtMs: 6000.4 },
  { author: "mod", body: "hi", source: "manual", kind: "moderator" },
  { author: "mem", body: "yo", source: "mock", kind: "membership", badgeLabel: "6か月" }
];
const vMsgStyle = {
  stylePreset: "card", showPlatformBadge: true, showBadges: true, entryAnimation: "pop", entryDurationMs: 300
} as const;

const withChat = (patch: Record<string, unknown>): SceneDocument => {
  const scene = createDefaultScene();
  return {
    ...scene,
    sources: scene.sources.map((source) =>
      source.kind === "chat" ? { ...source, ...patch } as ChatOverlaySource : source)
  };
};

const chatPayload = (scene: SceneDocument, runtime: RenderGraphRuntime = {}, graph = toRenderGraph) =>
  graph(scene, runtime).find((node) => node.kind === "chat")!.payload;

const messagesOf = (payload: Record<string, unknown>) =>
  JSON.parse(String(payload.messagesJson)) as Array<Record<string, unknown>>;

const chatSources = (scene: SceneDocument) =>
  scene.sources.filter((source): source is ChatOverlaySource => source.kind === "chat");

/** A persisted pre-feature collection, matching the legacy chat shape in scene.test.ts. */
const legacyChat = () => ({
  id: "chat-overlay", kind: "chat", name: "Comments", visible: true, locked: false, blendMode: "normal",
  maxMessages: 99, maxMessageLength: 999, showAuthor: false, redactUrls: false, color: "#fff", fontSize: 999,
  backgroundColor: "#000000", backgroundOpacity: 2,
  transform: { x: 0.1, y: 0.6, width: 0.5, height: 0.2, rotation: 0, opacity: 1 }
});

const persisted = (chat: Record<string, unknown>) => ({
  version: 1,
  activeSceneId: "saved",
  scenes: [{
    version: 1, id: "saved", name: "Saved Scene",
    canvas: { width: 1280, height: 720, fps: 30 }, sources: [chat]
  }]
});

const normalizedChat = (chat: Record<string, unknown>) =>
  chatSources(normalizeSceneCollection(persisted(chat)).scenes[0])[0];

const validStyle = {
  stylePreset: "neon", showPlatformBadge: true, showBadges: true, highlightPinned: false,
  entryAnimation: "slide-up", entryDurationMs: 5000, accentColor: "#00ff88"
};

const readinessScene = (patch: Record<string, unknown> = {}, height = 0.28): SceneDocument => {
  const scene = createDefaultScene();
  const chat = createSource("chat") as ChatOverlaySource;
  return {
    ...scene,
    canvas: { width: 1280, height: 720, fps: 30 },
    sources: [
      ...scene.sources.filter((source) => source.kind !== "chat"),
      {
        ...chat,
        fontSize: 34,
        maxMessages: 4,
        transform: { ...chat.transform, width: 0.48, height },
        ...patch
      } as ChatOverlaySource
    ]
  };
};
const issuesOf = (scene: SceneDocument) => createReadinessReport(scene, createDefaultStudioProfile()).issues;
const codesOf = (scene: SceneDocument) => issuesOf(scene).map((issue) => issue.code);

describe("chat overlay scene persistence", () => {
  it("CO1-SCN-01 default and template chat sources keep the current key set", () => {
    const templates = (["main", "starting-soon", "break", "privacy-shield"] as const)
      .map((id) => createSceneFromTemplate(id));
    const sources = [
      createSource("chat") as ChatOverlaySource,
      ...chatSources(createDefaultScene()),
      ...templates.flatMap(chatSources),
      ...createDefaultSceneCollection().scenes.flatMap(chatSources)
    ];
    expect(sources.length).toBeGreaterThan(1);
    for (const source of sources) expect(Object.keys(source).sort()).toEqual(chatKeys);
  });

  it("CO1-SCN-02 legacy documents gain no style keys and keep clamps", () => {
    const chat = normalizedChat(legacyChat());
    for (const key of styleKeys) expect(chat).not.toHaveProperty(key);
    expect(chat).toMatchObject({
      maxMessages: 8, maxMessageLength: 240, fontSize: 120, backgroundOpacity: 1
    });
    expect(resolveChatOverlayStyle(chat)).toEqual({
      stylePreset: "classic", showPlatformBadge: false, showBadges: false, highlightPinned: true,
      entryAnimation: "none", entryDurationMs: 280, accentColor: "#2dd4bf"
    });
  });

  it("CO1-SCN-03 valid style fields persist and renormalize stably", () => {
    const result = normalizeSceneCollection(persisted({ ...legacyChat(), ...validStyle }));
    expect(chatSources(result.scenes[0])[0]).toMatchObject({ ...validStyle, entryDurationMs: 1200 });
    expect(normalizeSceneCollection(JSON.parse(JSON.stringify(result)))).toEqual(result);
  });

  it("CO1-SCN-04 invalid style fields are dropped without throwing", () => {
    const chat = normalizedChat({
      ...legacyChat(), stylePreset: "x", showBadges: "true", entryAnimation: 7, entryDurationMs: null,
      accentColor: "javascript:alert(1)"
    });
    for (const key of ["stylePreset", "showBadges", "entryAnimation", "entryDurationMs", "accentColor"]) {
      expect(chat).not.toHaveProperty(key);
    }
  });

  it("CO1-SCN-05 legacy single scene, null and empty collections still load", () => {
    const single = normalizeSceneCollection(persisted(legacyChat()).scenes[0]);
    expect(single.scenes).toHaveLength(1);
    expect(single.scenes[0].id).toBe("saved");
    expect(single.activeSceneId).toBe("saved");
    expect(chatSources(single.scenes[0])).toHaveLength(1);

    const defaults = createDefaultSceneCollection().scenes.map((scene) => scene.name);
    for (const input of [null, { scenes: [] }]) {
      expect(normalizeSceneCollection(input).scenes.map((scene) => scene.name)).toEqual(defaults);
    }
  });

  it("CO1-SCN-06 stripping runtime keeps style and persists no messages", () => {
    const normalized = normalizeSceneCollection(persisted({ ...legacyChat(), ...validStyle }));
    toRenderGraph(normalized.scenes[0], { chatMessages: vMsg });
    const stripped = stripTransientSceneCollectionRuntime({
      ...normalized,
      transition: defaultSceneTransitionSettings()
    });
    expect(chatSources(stripped.scenes[0])[0]).toMatchObject({ ...validStyle, entryDurationMs: 1200 });
    const serialized = JSON.stringify(stripped);
    for (const text of ["thanks", "¥500", "6か月"]) expect(serialized).not.toContain(text);
  });
});

describe("chat overlay render graph payload", () => {
  it("CO1-RG-01 default scene emits the eighteen payload keys", () => {
    const payload = chatPayload(createDefaultScene(), {
      chatMessages: [{ author: "macha", body: "hello", source: "youtube" }]
    });
    expect(Object.keys(payload).sort()).toEqual(payloadKeys);
    expect(payload).toMatchObject({
      text: "macha: hello", maxMessages: 4, maxMessageLength: 160, showAuthor: true, redactUrls: true,
      color: "#f8fafc", fontSize: 34, backgroundColor: "#000000", backgroundOpacity: 0, chatSchemaVersion: 2,
      stylePreset: "classic", showPlatformBadge: false, showBadges: false, highlightPinned: true,
      entryAnimation: "none", entryDurationMs: 280, accentColor: "#2dd4bf"
    });
    expect(messagesOf(payload)).toEqual([{
      author: "macha", body: "hello", source: "youtube", pinned: false, id: "", kind: "normal",
      arrivedAtMs: 0, amountLabel: "", badgeLabel: "", platformLabel: "", pinnedLabel: ""
    }]);
  });

  it("CO1-RG-02 rich messages serialize with labels", () => {
    const payload = chatPayload(withChat(vMsgStyle), { chatMessages: vMsg });
    expect(payload.text).toBe("pin: p\nsc: thanks\nmod: hi\nmem: yo");
    expect(messagesOf(payload)).toEqual([
      {
        author: "pin", body: "p", source: "youtube", pinned: true, id: "chat-mock-abc", kind: "normal",
        arrivedAtMs: 5000, amountLabel: "", badgeLabel: "", platformLabel: "YouTube", pinnedLabel: "固定"
      },
      {
        author: "sc", body: "thanks", source: "twitch", pinned: false, id: "chat-1-x", kind: "highlight",
        arrivedAtMs: 6000, amountLabel: "¥500", badgeLabel: "ハイライト", platformLabel: "Twitch", pinnedLabel: ""
      },
      {
        author: "mod", body: "hi", source: "manual", pinned: false, id: "", kind: "moderator",
        arrivedAtMs: 0, amountLabel: "", badgeLabel: "モデレーター", platformLabel: "", pinnedLabel: ""
      },
      {
        author: "mem", body: "yo", source: "mock", pinned: false, id: "", kind: "membership",
        arrivedAtMs: 0, amountLabel: "", badgeLabel: "6か月", platformLabel: "テスト", pinnedLabel: ""
      }
    ]);
    expect(payload).toMatchObject({
      stylePreset: "card", accentColor: "#38bdf8", entryAnimation: "pop", entryDurationMs: 300
    });
  });

  it("CO1-RG-03 disabled badges blank kinds and labels only", () => {
    const enabled = chatPayload(withChat(vMsgStyle), { chatMessages: vMsg });
    const payload = chatPayload(
      withChat({ ...vMsgStyle, showBadges: false, showPlatformBadge: false }),
      { chatMessages: vMsg }
    );
    const messages = messagesOf(payload);
    expect(messages).toHaveLength(4);
    for (const message of messages) {
      expect(message).toMatchObject({
        kind: "normal", amountLabel: "", badgeLabel: "", platformLabel: "", pinnedLabel: ""
      });
    }
    expect(messages[0].pinned).toBe(true);
    expect(payload.text).toBe(enabled.text);
  });

  const hostile = [
    {
      author: "a", body: "b", id: "bad id<script>", kind: "bogus", arrivedAtMs: Number.NaN,
      badgeLabel: "MOD\u202e https://evil.example.com/x \u0000"
    },
    {
      author: "c", body: "d", kind: "highlight", amountLabel: "<img src=x onerror=alert(1)>",
      badgeLabel: "access_token=abc123secretvalue", arrivedAtMs: -9
    }
  ] as unknown as ChatOverlayMessage[];

  it("CO1-RG-04 hostile fields are sanitized", () => {
    const payload = chatPayload(withChat({ showBadges: true }), { chatMessages: hostile });
    const [first, second] = messagesOf(payload);
    expect(first).toMatchObject({ id: "", kind: "normal", arrivedAtMs: 0, badgeLabel: "MOD [link]" });
    expect(second.arrivedAtMs).toBe(0);
    const amount = String(second.amountLabel);
    expect(amount.length).toBeGreaterThan(0);
    expect(amount.length).toBeLessThanOrEqual(16);
    expect("<img src=x onerror=alert(1)>".startsWith(amount)).toBe(true);
    expect(String(second.badgeLabel).length).toBeLessThanOrEqual(16);
    expect(String(second.badgeLabel)).not.toContain("abc123secretvalue");
    const json = String(payload.messagesJson);
    for (const forbidden of ["\u202e", "\u0000", "\\u202e", "\\u0000", "evil.example.com"]) {
      expect(json).not.toContain(forbidden);
    }
  });

  it("CO1-RG-05 disabled URL redaction still strips control characters", () => {
    const payload = chatPayload(withChat({ showBadges: true, redactUrls: false }), { chatMessages: hostile });
    const badge = String(messagesOf(payload)[0].badgeLabel);
    expect(badge.startsWith("MOD https://evil")).toBe(true);
    expect(badge.length).toBeLessThanOrEqual(16);
    expect(badge).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/);
  });

  it("CO1-RG-06 id, arrival and amount type boundaries", () => {
    const payload = chatPayload(withChat({ showBadges: true }), {
      chatMessages: [
        { author: "a", body: "1", id: "a".repeat(65) },
        { author: "b", body: "2", id: "ok_ID-1" },
        { author: "c", body: "3", arrivedAtMs: 1e300 },
        { author: "d", body: "4", kind: "highlight", amountLabel: 123 as unknown as string }
      ]
    });
    const messages = messagesOf(payload);
    expect(messages[0].id).toBe("");
    expect(messages[1].id).toBe("ok_ID-1");
    expect(messages[2].arrivedAtMs).toBe(maxSafe);
    expect(messages[3].amountLabel).toBe("");
  });

  it("CO1-RG-07 payload does not depend on the current time", () => {
    const scene = withChat(vMsgStyle);
    expect(chatPayload(scene, { chatMessages: vMsg, nowMs: 1 }))
      .toEqual(chatPayload(scene, { chatMessages: vMsg, nowMs: 9_999_999_999_999 }));
  });

  it("CO1-RG-08 both render graphs share the chat payload", () => {
    const scene = withChat(vMsgStyle);
    const runtime = { chatMessages: vMsg };
    expect(chatPayload(scene, runtime, toRenderGraph)).toEqual(chatPayload(scene, runtime, toAndroidRenderGraph));
  });

  it("CO1-RG-09 missing and empty messages still emit all keys", () => {
    for (const runtime of [{}, { chatMessages: [] }]) {
      const payload = chatPayload(createDefaultScene(), runtime);
      expect(payload.text).toBe("");
      expect(payload.messagesJson).toBe("[]");
      expect(Object.keys(payload).sort()).toEqual(payloadKeys);
    }
  });

  it("CO1-RG-10 blank bodies are dropped before the message limit", () => {
    const payload = chatPayload(withChat({ maxMessages: 2 }), {
      chatMessages: [
        { author: "a", body: "1" },
        { author: "b", body: "   " },
        { author: "c", body: "3" },
        { author: "d", body: "4" },
        { author: "e", body: "5" }
      ]
    });
    expect(messagesOf(payload).map((message) => message.body)).toEqual(["1", "3"]);
    expect(String(payload.text).split("\n")).toHaveLength(2);
  });
});

describe("chat overlay readiness", () => {
  it("CO1-RDY-01 classic defaults carry no layout risk", () => {
    expect(codesOf(readinessScene())).not.toContain("scene-chat-overlay-layout-risk");
  });

  it("CO1-RDY-02 card preset needs a taller box", () => {
    expect(codesOf(readinessScene({ stylePreset: "card" }))).toContain("scene-chat-overlay-layout-risk");
    expect(codesOf(readinessScene({ stylePreset: "card" }, 0.34))).not.toContain("scene-chat-overlay-layout-risk");
  });

  it("CO1-RDY-03 no new chat issue codes and default scene is unchanged", () => {
    const known = [
      "scene-chat-overlay-background-opaque",
      "scene-chat-overlay-url-redaction-disabled",
      "scene-chat-overlay-layout-risk",
      "scene-chat-overlay-safe-area-risk",
      "scene-chat-overlay-avatar-overlap-risk"
    ];
    const chatCodes = codesOf(readinessScene({ stylePreset: "card" }))
      .filter((code) => code.startsWith("scene-chat-overlay-"));
    expect(chatCodes.length).toBeGreaterThan(0);
    for (const code of chatCodes) expect(known).toContain(code);

    const chatIssues = (scene: SceneDocument) =>
      issuesOf(scene).filter((issue) => issue.code.startsWith("scene-chat-overlay-"));
    const explicitDefaults = withChat({
      stylePreset: "classic", showPlatformBadge: false, showBadges: false, highlightPinned: true,
      entryAnimation: "none", entryDurationMs: 280, accentColor: "#2dd4bf"
    });
    expect(chatIssues(createDefaultScene())).toEqual(chatIssues(explicitDefaults));
  });
});

describe("chat overlay backward compatibility", () => {
  it("CO1-BC-01 studio profile shape is unchanged", () => {
    const profile = createDefaultStudioProfile();
    expect(Object.keys(profile.broadcastMixer).sort()).toEqual(["appAudio", "chatReadout", "mic"]);
    expect(Object.keys(profile).filter((key) => /chatOverlay|commentEffect|chatEffect/i.test(key))).toEqual([]);
  });

  it("CO1-BC-02 native composition counts ignore chat style", () => {
    const baseline = createNativeCompositionReport(createDefaultScene()).chatOverlayCount;
    const styled = createNativeCompositionReport(withChat({ ...validStyle, entryDurationMs: 1200 })).chatOverlayCount;
    expect(baseline).toBeGreaterThan(0);
    expect(styled).toBe(baseline);
  });
});
