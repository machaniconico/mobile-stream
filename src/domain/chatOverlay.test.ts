// S7 independent acceptance tests (SPEC §7.2). Locked before implementation.
import { describe, expect, it } from "vitest";
import {
  chatMessageKinds,
  chatOverlayArrivalGraceMs,
  chatOverlayEntryAnimationIds,
  chatOverlayEntryDurationRange,
  chatOverlayLabelMaxLength,
  chatOverlayPinnedLabel,
  chatOverlayPresetTokens,
  chatOverlayRoleAccentColors,
  chatOverlaySchemaVersion,
  chatOverlayStylePresetIds,
  chatOverlayTrackingKey,
  evaluateChatOverlayEntry,
  normalizeChatOverlayStyleFields,
  observeChatOverlayArrivals,
  parseChatOverlayPayload,
  resolveChatKindLabel,
  resolveChatOverlayFrame,
  resolveChatOverlayStyle,
  resolveChatPlatformLabel,
  selectChatOverlayTargetSource
} from "./chatOverlay";
import {
  createDefaultScene,
  createSource,
  toRenderGraph,
  type ChatOverlayMessage,
  type ChatOverlaySource,
  type SceneDocument
} from "./scene";

const steady = { progress: 1, opacity: 1, translateY: 0, scale: 1 };
const defaultStyle = {
  stylePreset: "classic", showPlatformBadge: false, showBadges: false, highlightPinned: true,
  entryAnimation: "none", entryDurationMs: 280, accentColor: "#2dd4bf"
};

const vMsg: ChatOverlayMessage[] = [
  { id: "chat-mock-abc", author: "pin", body: "p", source: "youtube", pinned: true, kind: "normal", arrivedAtMs: 5000 },
  { id: "chat-1-x", author: "sc", body: "thanks", source: "twitch", kind: "highlight", amountLabel: "¥500", arrivedAtMs: 6000.4 },
  { author: "mod", body: "hi", source: "manual", kind: "moderator" },
  { author: "mem", body: "yo", source: "mock", kind: "membership", badgeLabel: "6か月" }
];

const vMsgModel = (overrides: Record<string, unknown> = {}) => {
  const base = createDefaultScene();
  const scene: SceneDocument = {
    ...base,
    sources: base.sources.map((source) => source.kind === "chat"
      ? {
        ...source,
        stylePreset: "card", showPlatformBadge: true, showBadges: true,
        entryAnimation: "pop", entryDurationMs: 300, ...overrides
      } as ChatOverlaySource
      : source)
  };
  const node = toRenderGraph(scene, { chatMessages: vMsg }).find((candidate) => candidate.kind === "chat")!;
  return parseChatOverlayPayload(node.payload);
};

const expectEntry = (
  actual: { progress: number; opacity: number; translateY: number; scale: number },
  expected: { progress: number; opacity: number; translateY: number; scale: number }
) => {
  expect(actual.progress).toBeCloseTo(expected.progress, 6);
  expect(actual.opacity).toBeCloseTo(expected.opacity, 6);
  expect(actual.translateY).toBeCloseTo(expected.translateY, 6);
  expect(actual.scale).toBeCloseTo(expected.scale, 6);
};

const trackingFirst = [
  { id: "a", pinned: false, arrivedAtMs: 9000 },
  { id: "b", pinned: false, arrivedAtMs: 1000 },
  { id: "", pinned: false, arrivedAtMs: 9900 },
  { id: "c", pinned: true, arrivedAtMs: 9500 },
  { id: "d", pinned: false, arrivedAtMs: 10500 },
  { id: "e", pinned: false, arrivedAtMs: 0 }
];
const trackingFirstResult = { a: 10000, b: 0, "c#pin": 10000, d: 0, e: 0 };

describe("chatOverlay style", () => {
  it("CO1-STY-01 constants match the specification", () => {
    expect(chatOverlaySchemaVersion).toBe(2);
    expect(chatOverlayStylePresetIds).toEqual(["classic", "card", "bubble", "neon"]);
    expect(chatOverlayEntryAnimationIds).toEqual(["none", "fade", "slide-up", "pop"]);
    expect(chatMessageKinds).toEqual(["normal", "highlight", "membership", "moderator"]);
    expect(chatOverlayEntryDurationRange).toEqual({ min: 80, max: 1200, defaultValue: 280 });
    expect(chatOverlayArrivalGraceMs).toBe(3000);
    expect(chatOverlayLabelMaxLength).toBe(16);
    expect(chatOverlayPinnedLabel).toBe("固定");
    expect(chatOverlayRoleAccentColors).toEqual({
      pinned: "#2dd4bf", highlight: "#f59e0b", membership: "#22c55e", moderator: "#3b82f6"
    });
    expect(chatOverlayPresetTokens).toEqual({
      classic: {
        label: "クラシック", defaultAccentColor: "#2dd4bf", rowBackgroundColor: "#000000",
        rowBackgroundOpacity: 0, rowHeightRatio: 1.22, rowGapRatio: 0, rowRadiusRatio: 0.18, accentBar: false
      },
      card: {
        label: "カード", defaultAccentColor: "#38bdf8", rowBackgroundColor: "#0f172a",
        rowBackgroundOpacity: 0.72, rowHeightRatio: 1.5, rowGapRatio: 0.16, rowRadiusRatio: 0.28, accentBar: true
      },
      bubble: {
        label: "バブル", defaultAccentColor: "#a78bfa", rowBackgroundColor: "#1e293b",
        rowBackgroundOpacity: 0.86, rowHeightRatio: 1.6, rowGapRatio: 0.2, rowRadiusRatio: 0.8, accentBar: false
      },
      neon: {
        label: "ネオン", defaultAccentColor: "#22d3ee", rowBackgroundColor: "#0b1020",
        rowBackgroundOpacity: 0.55, rowHeightRatio: 1.5, rowGapRatio: 0.16, rowRadiusRatio: 0.2, accentBar: true
      }
    });
  });

  it("CO1-STY-02 unset fields resolve to the classic defaults", () => {
    expect(resolveChatOverlayStyle(undefined)).toEqual(defaultStyle);
    expect(resolveChatOverlayStyle({})).toEqual(defaultStyle);
    expect(resolveChatOverlayStyle(createSource("chat") as ChatOverlaySource)).toEqual(defaultStyle);
  });

  it("CO1-STY-03 resolve validates fields and derives the accent color", () => {
    expect(resolveChatOverlayStyle({ stylePreset: "neon" }).accentColor).toBe("#22d3ee");
    expect(resolveChatOverlayStyle({ stylePreset: "card", accentColor: "#ABCDEF" }).accentColor).toBe("#ABCDEF");
    expect(resolveChatOverlayStyle({
      stylePreset: "x", entryDurationMs: 5, accentColor: "red", showBadges: "yes"
    } as never)).toEqual({ ...defaultStyle, entryDurationMs: 80 });
    expect(resolveChatOverlayStyle({ entryDurationMs: Number.NaN })).toEqual(defaultStyle);
  });

  it("CO1-STY-04 normalize drops invalid values and keeps valid ones", () => {
    expect(normalizeChatOverlayStyleFields(null)).toEqual({});
    expect(normalizeChatOverlayStyleFields("x")).toEqual({});
    expect(normalizeChatOverlayStyleFields({})).toEqual({});
    const valid = {
      stylePreset: "bubble", showBadges: true, entryAnimation: "pop", entryDurationMs: 99999,
      accentColor: "#12ab9F", highlightPinned: false, showPlatformBadge: true
    };
    expect(normalizeChatOverlayStyleFields(valid)).toEqual({ ...valid, entryDurationMs: 1200 });
    expect(normalizeChatOverlayStyleFields({
      stylePreset: "BUBBLE", showBadges: 1, entryAnimation: "zoom", entryDurationMs: "300", accentColor: "#fff"
    })).toEqual({});
  });

  it("CO1-STY-05 duration is clamped, rounded and normalize is idempotent", () => {
    expect(normalizeChatOverlayStyleFields({ entryDurationMs: 79.6 })).toEqual({ entryDurationMs: 80 });
    expect(normalizeChatOverlayStyleFields({ entryDurationMs: 80.4 })).toEqual({ entryDurationMs: 80 });
    expect(normalizeChatOverlayStyleFields({ entryDurationMs: -Infinity })).not.toHaveProperty("entryDurationMs");
    expect(normalizeChatOverlayStyleFields({ entryDurationMs: Number.NaN })).not.toHaveProperty("entryDurationMs");
    const inputs = [
      { stylePreset: "classic", highlightPinned: true, entryAnimation: "none", entryDurationMs: 280 },
      { stylePreset: "neon", entryDurationMs: 99999.7, accentColor: "#AbCdEf", showBadges: false }
    ];
    for (const input of inputs) {
      const once = normalizeChatOverlayStyleFields(input);
      expect(normalizeChatOverlayStyleFields(once)).toEqual(once);
    }
    expect(normalizeChatOverlayStyleFields(inputs[0])).toEqual(inputs[0]);
  });

  it("CO1-STY-06 platform and kind labels", () => {
    expect(resolveChatPlatformLabel(" YouTube ")).toBe("YouTube");
    expect(resolveChatPlatformLabel("twitch")).toBe("Twitch");
    expect(resolveChatPlatformLabel("mock")).toBe("テスト");
    expect(resolveChatPlatformLabel("manual")).toBe("");
    expect(resolveChatPlatformLabel("")).toBe("");
    expect(resolveChatKindLabel("normal")).toBe("");
    expect(resolveChatKindLabel("highlight")).toBe("ハイライト");
    expect(resolveChatKindLabel("membership")).toBe("メンバー");
    expect(resolveChatKindLabel("moderator")).toBe("モデレーター");
    expect(resolveChatKindLabel("bogus" as never)).toBe("");
  });

  it("CO1-STY-07 target source selection priority", () => {
    const chat = (id: string, visible: boolean) => ({ ...createSource("chat"), id, visible });
    const text = { ...createSource("text"), id: "text-1" };
    const scene = (...sources: SceneDocument["sources"]): SceneDocument => ({ ...createDefaultScene(), sources });

    expect(selectChatOverlayTargetSource(scene(chat("c1", true), chat("c2", false)), "c2")?.id).toBe("c2");
    expect(selectChatOverlayTargetSource(scene(text, chat("c1", false), chat("c2", true)), "text-1")?.id).toBe("c2");
    expect(selectChatOverlayTargetSource(scene(text, chat("c1", false), chat("c2", false)), "text-1")?.id).toBe("c1");
    expect(selectChatOverlayTargetSource(scene(text), "text-1")).toBeNull();
  });
});

describe("chatOverlay entry animation", () => {
  it("CO1-ANI-01 matches the shared animation vectors", () => {
    const rows: Array<[string, number, number, number, number, number]> = [
      ["fade", 0, 0, 0, 0, 1],
      ["fade", 150, 0.5, 0.875, 0, 1],
      ["slide-up", 0, 0, 0, 1, 1],
      ["slide-up", 75, 0.25, 0.578125, 0.421875, 1],
      ["slide-up", 150, 0.5, 0.875, 0.125, 1],
      ["pop", 0, 0, 0, 0, 0.8],
      ["pop", 75, 0.25, 0.578125, 0, 0.9634819375],
      ["pop", 150, 0.5, 0.875, 0, 1.0175395]
    ];
    for (const animation of ["fade", "slide-up", "pop"]) {
      rows.push([animation, 300, 1, 1, 0, 1], [animation, 301, 1, 1, 0, 1]);
    }
    for (const [animation, elapsed, progress, opacity, translateY, scale] of rows) {
      expectEntry(evaluateChatOverlayEntry(animation, elapsed, 300), { progress, opacity, translateY, scale });
    }
  });

  it("CO1-ANI-02 invalid inputs return the steady state", () => {
    const inputs: Array<[string, number, number]> = [
      ["none", 50, 300], ["zoom", 50, 300], ["fade", -1, 300], ["fade", Number.NaN, 300],
      ["fade", 50, 0], ["fade", 50, -10], ["fade", 50, Number.NaN], ["pop", Infinity, 300]
    ];
    for (const input of inputs) {
      expect(evaluateChatOverlayEntry(...input), String(input)).toEqual(steady);
    }
  });

  it("CO1-ANI-03 sampled values stay monotonic and bounded", () => {
    for (const animation of ["fade", "slide-up", "pop"]) {
      let previousOpacity = 0;
      for (let elapsed = 0; elapsed <= 300; elapsed += 10) {
        const state = evaluateChatOverlayEntry(animation, elapsed, 300);
        for (const value of Object.values(state)) expect(Number.isFinite(value)).toBe(true);
        expect(state.opacity).toBeGreaterThanOrEqual(previousOpacity);
        expect(state.opacity).toBeGreaterThanOrEqual(0);
        expect(state.opacity).toBeLessThanOrEqual(1);
        expect(state.translateY).toBeGreaterThanOrEqual(0);
        expect(state.translateY).toBeLessThanOrEqual(1);
        expect(state.scale).toBeGreaterThanOrEqual(0.8);
        expect(state.scale).toBeLessThanOrEqual(1.03);
        previousOpacity = state.opacity;
      }
    }
  });
});

describe("chatOverlay arrival tracker", () => {
  it("CO1-TRK-01 first observation classifies fresh and stale arrivals", () => {
    expect(observeChatOverlayArrivals({}, trackingFirst, 10000)).toEqual(trackingFirstResult);
  });

  it("CO1-TRK-02 keeps known keys and drops absent ones", () => {
    const next = observeChatOverlayArrivals(trackingFirstResult, [
      { id: "a", pinned: false, arrivedAtMs: 9000 },
      { id: "f", pinned: false, arrivedAtMs: 10400 }
    ], 10500);
    expect(next).toEqual({ a: 10000, f: 10500 });
  });

  it("CO1-TRK-03 grace window boundary is inclusive", () => {
    const observe = (arrivedAtMs: number) =>
      observeChatOverlayArrivals({}, [{ id: "g", pinned: false, arrivedAtMs }], 10000);
    expect(observe(7000)).toEqual({ g: 10000 });
    expect(observe(6999)).toEqual({ g: 0 });
  });

  it("CO1-TRK-04 is idempotent and does not mutate the input", () => {
    const previous = Object.freeze({ a: 10000 });
    const first = observeChatOverlayArrivals(previous, trackingFirst, 10000);
    const second = observeChatOverlayArrivals(previous, trackingFirst, 10000);
    expect(second).toEqual(first);
    expect(previous).toEqual({ a: 10000 });
  });

  it("CO1-TRK-05 tracking keys", () => {
    expect(chatOverlayTrackingKey({ id: "", pinned: true })).toBe("");
    expect(chatOverlayTrackingKey({ id: "x", pinned: true })).toBe("x#pin");
    expect(chatOverlayTrackingKey({ id: "x", pinned: false })).toBe("x");
  });
});

describe("chatOverlay payload and frame", () => {
  it("CO1-FRM-01 parses the v2 render graph payload", () => {
    const model = vMsgModel();
    expect(model.schemaVersion).toBe(2);
    expect(model.style.stylePreset).toBe("card");
    expect(model.style.entryAnimation).toBe("pop");
    expect(model.style.entryDurationMs).toBe(300);
    expect(model.style.accentColor).toBe("#38bdf8");
    expect(model.messages).toHaveLength(4);
    expect(model.messages[1].amountLabel).toBe("¥500");
    expect(model.fallbackLines).toHaveLength(4);
  });

  it("CO1-FRM-02 parses legacy and malformed payloads defensively", () => {
    const legacy = parseChatOverlayPayload({ text: "a: 1\n\n b: 2 ", maxMessages: 1 });
    expect(legacy.schemaVersion).toBe(1);
    expect(legacy.messages).toEqual([]);
    expect(legacy.fallbackLines).toEqual(["a: 1"]);
    expect(legacy.style).toEqual(defaultStyle);

    const broken = parseChatOverlayPayload({ text: "x", messagesJson: "{oops" });
    expect(broken.messages).toEqual([]);
    expect(broken.fallbackLines).toEqual(["x"]);

    const empty = parseChatOverlayPayload(null);
    expect(empty.messages).toEqual([]);
    expect(empty.fallbackLines).toEqual([]);

    const mixed = parseChatOverlayPayload({
      messagesJson: "[1,null,{\"author\":1,\"body\":\"b\"},{\"author\":\"a\",\"body\":\"b\"}]",
      chatSchemaVersion: 2
    });
    expect(mixed.messages).toHaveLength(1);
    expect(mixed.messages[0]).toMatchObject({
      id: "", kind: "normal", arrivedAtMs: 0, pinned: false,
      amountLabel: "", badgeLabel: "", platformLabel: ""
    });
    expect(mixed.messages[0].pinnedLabel).toBe("");
  });

  it("CO1-FRM-03 clamps counts and string lengths", () => {
    const messagesJson = JSON.stringify(Array.from({ length: 12 }, () => ({
      author: "a".repeat(100), body: "😀".repeat(1000), kind: "x", arrivedAtMs: -5
    })));
    for (const [maxMessages, expected] of [[99, 8], [0, 1], ["4", 4]] as const) {
      const model = parseChatOverlayPayload({ chatSchemaVersion: 2, maxMessages, messagesJson });
      expect(model.maxMessages).toBe(expected);
      expect(model.messages.length).toBeGreaterThan(0);
      expect(model.messages.length).toBeLessThanOrEqual(model.maxMessages);
      for (const message of model.messages) {
        expect(Array.from(message.author).length).toBeLessThanOrEqual(48);
        expect(Array.from(message.body).length).toBeLessThanOrEqual(240);
        expect(message.kind).toBe("normal");
        expect(message.arrivedAtMs).toBe(0);
      }
    }
  });

  it("CO1-FRM-04 resolves entry state and accent roles per row", () => {
    const frame = resolveChatOverlayFrame(vMsgModel(), 6150);
    expectEntry(frame.rows[1].entry, { progress: 0.5, opacity: 0.875, translateY: 0, scale: 1.0175395 });
    for (const index of [0, 2, 3]) expect(frame.rows[index].entry).toEqual(steady);
    expect(frame.animating).toBe(true);
    expect(frame.nextChangeAtMs).toBe(6300);
    expect(frame.rows.map((row) => row.accentRole)).toEqual(["pinned", "highlight", "moderator", "membership"]);
    expect(frame.rows.map((row) => row.accentColor)).toEqual(["#2dd4bf", "#f59e0b", "#3b82f6", "#22c55e"]);
  });

  it("CO1-FRM-05 honours tracker start times and reduced motion", () => {
    const model = vMsgModel();
    const tracked = resolveChatOverlayFrame(model, 6150, { startAtMsByKey: { "chat-1-x": 6150 } });
    expectEntry(tracked.rows[1].entry, { progress: 0, opacity: 0, translateY: 0, scale: 0.8 });
    expect(tracked.nextChangeAtMs).toBe(6450);

    for (const frame of [
      resolveChatOverlayFrame(model, 6150, { reduceMotion: true }),
      resolveChatOverlayFrame(model, 99999)
    ]) {
      expect(frame.rows).toHaveLength(4);
      for (const row of frame.rows) expect(row.entry).toEqual(steady);
      expect(frame.animating).toBe(false);
      expect(frame.nextChangeAtMs).toBeNull();
    }
  });

  it("CO1-FRM-06 disabled badges and pin highlight remove accents", () => {
    const frame = resolveChatOverlayFrame(vMsgModel({ showBadges: false, highlightPinned: false }), 99999);
    expect(frame.rows).toHaveLength(4);
    for (const row of frame.rows) {
      expect(row.accentRole).toBe("none");
      expect(row.accentColor).toBeNull();
    }
    expect(frame.rows[0].pinned).toBe(true);
  });
});
