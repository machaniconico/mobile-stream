// S7 independent acceptance tests (SPEC §7.1). Locked before implementation.
import { describe, expect, it } from "vitest";
import {
  chatMessageKinds,
  createChatMessage,
  createDefaultChatReaderState,
  createSpeechText,
  createTestChatMessage,
  enqueueChatMessage,
  pinChatMessage,
  pinLatestChatMessage,
  selectChatOverlayMessages,
  selectRichChatOverlayMessages,
  stampChatMessageArrival,
  triggerChatTestEffect,
  updateChatReaderSettings
} from "./chatReader";

const legacyKeys = ["author", "body", "id", "receivedAt", "source"];
const t = 1_700_000_000_000;

const legacyMessage = () => createChatMessage({ source: "twitch", author: "v", body: "hi", receivedAt: 10 });

const membershipState = () => {
  const message = createChatMessage({
    source: "youtube", author: "member", body: "joined", receivedAt: 500,
    kind: "membership", badgeLabel: "6か月", arrivedAt: 700
  });
  const state = enqueueChatMessage(createDefaultChatReaderState(), message);
  return { message, state, pinned: pinChatMessage(state, message.id, 9000.2) };
};

const orderedPair = () => {
  const m1 = createChatMessage({ source: "youtube", author: "first", body: "older", receivedAt: 1000 });
  const m2 = createChatMessage({
    source: "twitch", author: "second", body: "newer", receivedAt: 2000,
    kind: "highlight", amountLabel: "¥1,000", arrivedAt: 2500
  });
  return { m1, m2, state: [m1, m2].reduce(enqueueChatMessage, createDefaultChatReaderState()) };
};

describe("chatReader rich metadata", () => {
  it("CO1-DOM-01 legacy input keeps exactly the five legacy keys", () => {
    expect(Object.keys(legacyMessage()).sort()).toEqual(legacyKeys);
  });

  it("CO1-DOM-02 rich fields are sanitized, truncated and rounded", () => {
    const message = createChatMessage({
      source: "twitch", author: "v", body: "hi", receivedAt: 10,
      kind: "highlight", amountLabel: "  ¥1,000 ", badgeLabel: "a".repeat(20), arrivedAt: 12.6
    });
    expect(message.kind).toBe("highlight");
    expect(message.amountLabel).toBe("¥1,000");
    expect(message.badgeLabel).toBe("a".repeat(16));
    expect(message.arrivedAt).toBe(13);
  });

  it("CO1-DOM-03 invalid or default rich values add no key", () => {
    const base = { source: "twitch" as const, author: "v", body: "hi", receivedAt: 10 };
    expect(createChatMessage({ ...base, kind: "normal" })).not.toHaveProperty("kind");
    expect(createChatMessage({ ...base, kind: "bogus" as never })).not.toHaveProperty("kind");
    expect(createChatMessage({ ...base, amountLabel: "   " })).not.toHaveProperty("amountLabel");
    expect(createChatMessage({ ...base, arrivedAt: Number.NaN })).not.toHaveProperty("arrivedAt");
    expect(createChatMessage({ ...base, arrivedAt: -1 })).not.toHaveProperty("arrivedAt");
  });

  it("CO1-DOM-04 badge truncation does not split graphemes", () => {
    const message = createChatMessage({
      source: "twitch", author: "v", body: "hi", receivedAt: 10, badgeLabel: "👨‍👩‍👧‍👦👨‍👩‍👧‍👦"
    });
    expect(message.badgeLabel).toBe("👨‍👩‍👧‍👦");
  });

  it("CO1-DOM-05 rich fields never change the message id", () => {
    const base = { source: "twitch" as const, author: "v", body: "hi", receivedAt: 10 };
    const rich = { kind: "highlight" as const, amountLabel: "¥1", badgeLabel: "b", arrivedAt: 20 };
    expect(createChatMessage({ ...base, ...rich }).id).toBe(createChatMessage(base).id);
    expect(createChatMessage({ ...base, ...rich, id: "same" }).id).toBe(createChatMessage({ ...base, id: "same" }).id);
  });

  it("CO1-DOM-06 enqueue keeps arity two and stores the rich object itself", () => {
    expect(enqueueChatMessage.length).toBe(2);
    const m1 = createChatMessage({ source: "youtube", author: "one", body: "first", receivedAt: 1000 });
    const m2Rich = createChatMessage({
      source: "twitch", author: "two", body: "second", receivedAt: 2000, kind: "highlight", amountLabel: "¥1"
    });
    const state = [m1, m2Rich].reduce(enqueueChatMessage, createDefaultChatReaderState());
    expect(state.history[0]).toBe(m2Rich);
    expect(state.queue).toHaveLength(2);
  });

  it("CO1-DOM-07 rich messages still pass moderation", () => {
    const state = updateChatReaderSettings(createDefaultChatReaderState(), { mutedWords: ["spoiler"] });
    const muted = createChatMessage({
      source: "twitch", author: "a", body: "spoiler!", receivedAt: 1000, kind: "highlight"
    });
    const afterMuted = enqueueChatMessage(state, muted);
    expect(afterMuted.queue.map((message) => message.id)).not.toContain(muted.id);
    expect(selectRichChatOverlayMessages(afterMuted).map((message) => message.id)).not.toContain(muted.id);

    const command = createChatMessage({
      source: "twitch", author: "b", body: "!cmd", receivedAt: 2000, kind: "highlight"
    });
    const afterCommand = enqueueChatMessage(afterMuted, command);
    expect(afterCommand.skippedCount).toBe(afterMuted.skippedCount + 1);
  });

  it("CO1-DOM-08 stampChatMessageArrival stamps only valid times", () => {
    const message = legacyMessage();
    const snapshot = { ...message };
    const stamped = stampChatMessageArrival(message, 5000.4);
    expect(stamped).not.toBe(message);
    expect(stamped).toEqual({ ...snapshot, arrivedAt: 5000 });
    expect(message).toEqual(snapshot);
    expect(message).not.toHaveProperty("arrivedAt");
    expect(stampChatMessageArrival(message, Number.NaN)).toBe(message);
    expect(stampChatMessageArrival(message, -1)).toBe(message);
  });

  it("CO1-DOM-09 pinning a legacy message keeps five keys", () => {
    const message = legacyMessage();
    const state = enqueueChatMessage(createDefaultChatReaderState(), message);
    const pinned = pinChatMessage(state, message.id);
    expect(Object.keys(pinned.pinnedMessage!).sort()).toEqual(legacyKeys);
  });

  it("CO1-DOM-10 pinning copies rich fields and records pinnedAt", () => {
    const { pinned } = membershipState();
    expect(pinned.pinnedMessage).toMatchObject({
      kind: "membership", badgeLabel: "6か月", arrivedAt: 700, pinnedAt: 9000
    });
    expect(pinChatMessage(pinned, "missing-id", 9100)).toBe(pinned);
  });

  it("CO1-DOM-11 pinLatestChatMessage skips filtered history", () => {
    const ok = createChatMessage({ source: "youtube", author: "ok", body: "fine", receivedAt: 1000 });
    const bad = createChatMessage({ source: "twitch", author: "muted", body: "bad word", receivedAt: 2000 });
    const enqueued = [ok, bad].reduce(enqueueChatMessage, createDefaultChatReaderState());
    expect(enqueued.history[0].body).toBe("bad word");
    const state = updateChatReaderSettings(enqueued, { mutedWords: ["bad"] });
    const pinned = pinLatestChatMessage(state, 100);
    expect(pinned.pinnedMessage?.body).toBe("fine");
    expect(pinned.pinnedMessage?.pinnedAt).toBe(100);

    const empty = createDefaultChatReaderState();
    expect(pinLatestChatMessage(empty, 100)).toBe(empty);
  });

  it("CO1-DOM-12 legacy selector and speech text ignore rich fields", () => {
    const { pinned } = membershipState();
    const state = enqueueChatMessage(pinned, createChatMessage({
      source: "twitch", author: "sc", body: "thanks", receivedAt: 30_000,
      kind: "highlight", amountLabel: "¥500", badgeLabel: "VIPBADGE", arrivedAt: 30_000
    }));
    const overlay = selectChatOverlayMessages(state);
    expect(overlay).toHaveLength(2);
    for (const element of overlay) {
      const expected = (element as { pinned?: boolean }).pinned
        ? ["author", "body", "pinned", "receivedAt", "source"]
        : ["author", "body", "source"];
      expect(Object.keys(element).sort()).toEqual(expected);
    }
    for (const message of state.history) {
      const speech = createSpeechText(message, state.settings);
      expect(speech).not.toContain("¥500");
      expect(speech).not.toContain("VIPBADGE");
      expect(speech).not.toContain("6か月");
    }
  });

  it("CO1-DOM-13 rich selector returns ordered rich display messages", () => {
    const { m1, m2, state } = orderedPair();
    expect(selectRichChatOverlayMessages(state)).toEqual([
      {
        id: m2.id, author: "second", body: "newer", source: "twitch", kind: "highlight",
        pinned: false, arrivedAtMs: 2500, amountLabel: "¥1,000"
      },
      {
        id: m1.id, author: "first", body: "older", source: "youtube", kind: "normal",
        pinned: false, arrivedAtMs: 1000
      }
    ]);
  });

  it("CO1-DOM-14 pinned row leads and uses pinnedAt for arrival", () => {
    const { m1, m2, state } = orderedPair();
    const pinned = selectRichChatOverlayMessages(pinChatMessage(state, m1.id, 9000));
    expect(pinned[0]).toMatchObject({ id: m1.id, pinned: true, arrivedAtMs: 9000 });
    expect(pinned[1]).toMatchObject({ id: m2.id, pinned: false });

    const withoutTime = selectRichChatOverlayMessages(pinChatMessage(state, m1.id));
    expect(withoutTime[0]).toMatchObject({ id: m1.id, pinned: true, arrivedAtMs: 1000 });
  });

  it("CO1-DOM-15 rich labels honour URL redaction", () => {
    const message = createChatMessage({
      source: "twitch", author: "v", body: "hi", receivedAt: 1000, badgeLabel: "see example.com"
    });
    const state = enqueueChatMessage(createDefaultChatReaderState(), message);
    const redacted = selectRichChatOverlayMessages(updateChatReaderSettings(state, { redactUrls: true }))[0];
    expect(redacted.badgeLabel ?? "").not.toContain("example.com");
    expect((redacted.badgeLabel ?? "").length).toBeLessThanOrEqual(16);
    const raw = selectRichChatOverlayMessages(updateChatReaderSettings(state, { redactUrls: false }))[0];
    expect(raw.badgeLabel).toBe("see example.com");
  });

  it("CO1-DOM-16 rich selector clamps the limit and matches the legacy order", () => {
    const messages = Array.from({ length: 9 }, (_, index) => createChatMessage({
      source: "youtube", author: `viewer${index}`, body: `comment ${index} example.com`, receivedAt: 1000 * (index + 1)
    }));
    const state = messages.reduce(enqueueChatMessage, createDefaultChatReaderState());
    expect(selectRichChatOverlayMessages(state, 99)).toHaveLength(8);
    expect(selectRichChatOverlayMessages(state, 0)).toHaveLength(1);

    const project = ({ author, body, source }: { author: string; body: string; source?: string }) =>
      ({ author, body, source });
    for (const candidate of [state, pinChatMessage(state, messages[2].id, 50_000)]) {
      for (const limit of [99, 0, 4]) {
        expect(selectRichChatOverlayMessages(candidate, limit).map(project))
          .toEqual(selectChatOverlayMessages(candidate, limit).map(project));
      }
    }
  });

  it("CO1-DOM-17 createTestChatMessage follows the effect table", () => {
    const highlight = createTestChatMessage("highlight", t, 0);
    expect(highlight).toMatchObject({
      source: "mock", author: "テスト視聴者1", body: "応援しています！ #1",
      kind: "highlight", amountLabel: "¥1,000", receivedAt: t, arrivedAt: t
    });

    const normal = createTestChatMessage("normal", t, 0);
    expect(normal.body).toBe("テストコメントです #1");
    expect(normal).not.toHaveProperty("kind");

    const membership = createTestChatMessage("membership", t, 24);
    expect(membership).toMatchObject({
      author: "テスト視聴者5", body: "メンバーになりました！ #25", kind: "membership", badgeLabel: "新規メンバー"
    });

    const moderator = createTestChatMessage("moderator", t, 1.9);
    expect(moderator).toMatchObject({ body: "配信ルールの確認をお願いします #2", kind: "moderator" });

    const bogus = createTestChatMessage("bogus" as never, t, -3);
    expect(bogus).toMatchObject({ author: "テスト視聴者1", body: "テストコメントです #1" });
    expect(bogus).not.toHaveProperty("kind");
  });

  it("CO1-DOM-18 test effects reach history without entering the speech queue", () => {
    const q = createChatMessage({ source: "youtube", author: "waiting", body: "read me", receivedAt: t - 1000 });
    const state = enqueueChatMessage(createDefaultChatReaderState(), q);
    expect(state.queue).toEqual([q]);
    const next = triggerChatTestEffect(state, "highlight", t, 0);
    expect(next.history[0]).toEqual(createTestChatMessage("highlight", t, 0));
    expect(next.queue).toEqual([q]);
    expect(next.skippedCount).toBe(state.skippedCount);
  });

  it("CO1-DOM-19 repeated test effects are never skipped by moderation", () => {
    let state = createDefaultChatReaderState();
    for (let i = 0; i <= 24; i += 1) {
      state = triggerChatTestEffect(state, chatMessageKinds[i % 4], t + i * 100, i);
    }
    expect(state.skippedCount).toBe(0);
    expect(state.history).toHaveLength(16);
    expect(state.history[0].body.endsWith("#25")).toBe(true);
    expect(state.queue).toHaveLength(0);
  });
});
