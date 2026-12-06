import { describe, expect, it } from "vitest";
import {
  clearChatReaderSession,
  clearChatReaderQueue,
  createChatMessage,
  createDefaultChatReaderState,
  createSpeechText,
  enqueueChatMessage,
  markChatMessageSpeaking,
  markChatMessageSpoken,
  normalizeMutedWordsInput,
  pinChatMessage,
  selectChatOverlayMessages,
  selectNextReadableMessage,
  unpinChatMessage,
  updateChatReaderSettings
} from "./chatReader";
import { createDefaultScene, toAndroidRenderGraph, toRenderGraph } from "./scene";

describe("chatReader", () => {
  it("queues readable comments and keeps latest history", () => {
    const state = createDefaultChatReaderState();
    const message = createChatMessage({
      author: "  macha  ",
      body: "  hello   stream  ",
      receivedAt: 1
    });

    const next = enqueueChatMessage(state, message);

    expect(next.queue).toHaveLength(1);
    expect(next.history).toHaveLength(1);
    expect(next.queue[0].author).toBe("macha");
    expect(next.queue[0].body).toBe("hello stream");
  });

  it("keeps comments received with readout off in the overlay without adding a speech backlog", () => {
    const disabled = updateChatReaderSettings(createDefaultChatReaderState(), { enabled: false });
    const received = createChatMessage({ source: "twitch", author: "viewer", body: "while off", receivedAt: 2000 });
    const state = enqueueChatMessage(disabled, received);

    expect(state.queue).toEqual([]);
    expect(state.skippedCount).toBe(0);
    expect(selectChatOverlayMessages(state)).toContainEqual({ source: "twitch", author: "viewer", body: "while off" });

    const enabled = updateChatReaderSettings(state, { enabled: true });
    expect(selectNextReadableMessage(enabled)).toBeNull();
    const fresh = createChatMessage({ source: "twitch", author: "viewer", body: "after enabling", receivedAt: 3000 });
    expect(selectNextReadableMessage(enqueueChatMessage(enabled, fresh))).toEqual(fresh);
  });

  it("drops pending readout on disable without clearing the pinned comment or active utterance state", () => {
    const first = createChatMessage({ author: "first", body: "speaking", receivedAt: 1000 });
    const second = createChatMessage({ author: "second", body: "waiting", receivedAt: 2000 });
    const state = [first, second].reduce(enqueueChatMessage, createDefaultChatReaderState());
    const starting = markChatMessageSpeaking(pinChatMessage(state, second.id), first.id);

    const disabled = updateChatReaderSettings(starting, { enabled: false });
    expect(disabled.queue).toEqual([]);
    expect(disabled.speakingMessageId).toBe(first.id);
    expect(disabled.history).toEqual(starting.history);
    expect(disabled.pinnedMessage).toEqual(starting.pinnedMessage);
    const settled = markChatMessageSpoken(disabled, first);
    expect(settled.speakingMessageId).toBeNull();
    expect(selectNextReadableMessage(updateChatReaderSettings(settled, { enabled: true }))).toBeNull();
  });

  it("filters muted words before queuing speech", () => {
    const state = updateChatReaderSettings(createDefaultChatReaderState(), {
      mutedWords: ["spoiler"]
    });
    const message = createChatMessage({
      author: "viewer",
      body: "big spoiler here",
      receivedAt: 2
    });

    const next = enqueueChatMessage(state, message);

    expect(next.queue).toHaveLength(0);
    expect(next.history).toHaveLength(1);
    expect(next.skippedCount).toBe(1);
  });

  it.each(["https://example.com/channel", "example.org/room"])("redacts URLs in spoken and pinned author names: %s", (author) => {
    const initial = createDefaultChatReaderState();
    const message = createChatMessage({ author, body: "Hello!", source: "youtube" });
    const pinned = pinChatMessage(enqueueChatMessage(initial, message), message.id);

    expect(createSpeechText(message, initial.settings)).toBe("link omitted says Hello!");
    expect(selectChatOverlayMessages(pinned)).toMatchObject([{ author: "link omitted", pinned: true, body: "Hello!" }]);
    expect(pinned.history[0].author).toBe(author);
    expect(createSpeechText(message, { ...initial.settings, readAuthorName: false })).toBe("Hello!");

    const allowed = updateChatReaderSettings(pinned, { redactUrls: false });
    expect(createSpeechText(message, allowed.settings)).toBe(`${author} says Hello!`);
    expect(selectChatOverlayMessages(allowed)).toMatchObject([{ author, pinned: true }]);
  });

  it("uses a short author label when URL placeholders would exceed the author limit", () => {
    const state = createDefaultChatReaderState();
    const author = Array(9).fill("a.io").join(" ");
    const message = createChatMessage({ author, body: "Hello!" });
    const queued = enqueueChatMessage(state, message);

    expect(queued.history[0].author).toBe(author);
    expect(createSpeechText(message, state.settings)).toBe("viewer says Hello!");
    expect(selectChatOverlayMessages(queued)).toMatchObject([{ author: "viewer", body: "Hello!" }]);
  });

  it("selects recent overlay comments without muted history", () => {
    const state = updateChatReaderSettings(createDefaultChatReaderState(), {
      mutedWords: ["spoiler"]
    });
    const first = createChatMessage({
      source: "youtube",
      author: "viewer",
      body: "first comment",
      receivedAt: 1
    });
    const muted = createChatMessage({
      source: "twitch",
      author: "viewer",
      body: "spoiler comment",
      receivedAt: 2
    });
    const next = enqueueChatMessage(enqueueChatMessage(state, first), muted);

    expect(next.history).toHaveLength(2);
    expect(selectChatOverlayMessages(next)).toEqual([
      {
        author: "viewer",
        body: "first comment",
        source: "youtube"
      }
    ]);
  });

  it("redacts urls from chat overlay messages when url redaction is enabled", () => {
    const state = createDefaultChatReaderState();
    const message = createChatMessage({
      source: "youtube",
      author: "viewer@example.com",
      body: "open https://example.com/private, then www.example.org/room and example.tv/show",
      receivedAt: 2
    });
    const next = enqueueChatMessage(state, message);

    expect(selectChatOverlayMessages(next)).toEqual([
      {
        author: "[email redacted]",
        body: "open link omitted, then link omitted and link omitted",
        source: "youtube"
      }
    ]);
    expect(JSON.stringify(selectChatOverlayMessages(next))).not.toContain("example.com");
    expect(JSON.stringify(selectChatOverlayMessages(next))).not.toContain("example.org");
    expect(JSON.stringify(selectChatOverlayMessages(next))).not.toContain("example.tv");
  });

  it("pins a recent comment at the top of the chat overlay and unpins it", () => {
    const first = createChatMessage({ source: "youtube", author: "first", body: "older", receivedAt: 1 });
    const second = createChatMessage({ source: "twitch", author: "second", body: "newer", receivedAt: 2 });
    const state = [first, second].reduce(enqueueChatMessage, createDefaultChatReaderState());
    const pinned = pinChatMessage(state, first.id);

    expect(selectChatOverlayMessages(pinned)).toEqual([
      {
        author: "first",
        body: "older",
        source: "youtube",
        pinned: true,
        receivedAt: 1
      },
      {
        author: "second",
        body: "newer",
        source: "twitch"
      }
    ]);
    expect(selectChatOverlayMessages(unpinChatMessage(pinned))).toEqual([
      {
        author: "second",
        body: "newer",
        source: "twitch"
      },
      {
        author: "first",
        body: "older",
        source: "youtube"
      }
    ]);
  });

  it("clears pinned comments with the chat reader session", () => {
    const message = createChatMessage({
      source: "youtube",
      author: "viewer",
      body: "private pinned comment",
      receivedAt: 20
    });
    const pinned = pinChatMessage(enqueueChatMessage(createDefaultChatReaderState(), message), message.id);
    const cleared = clearChatReaderSession(pinned);

    expect(pinned.pinnedMessage?.body).toBe("private pinned comment");
    expect(cleared.pinnedMessage).toBeNull();
    expect(selectChatOverlayMessages(cleared)).toHaveLength(0);
    expect(JSON.stringify(cleared)).not.toContain("private pinned comment");
  });

  it("redacts pinned comment urls through the same overlay selector", () => {
    const message = createChatMessage({
      source: "twitch",
      author: "viewer",
      body: "pin https://example.com/private and example.tv/room",
      receivedAt: 21
    });
    const pinned = pinChatMessage(enqueueChatMessage(createDefaultChatReaderState(), message), message.id);
    const overlay = selectChatOverlayMessages(pinned);

    expect(overlay[0]).toMatchObject({
      author: "viewer",
      body: "pin link omitted and link omitted",
      source: "twitch",
      pinned: true
    });
    expect(JSON.stringify(overlay)).not.toContain("example.com");
    expect(JSON.stringify(overlay)).not.toContain("example.tv");
  });

  it("redacts OAuth and authorization secrets before storing, overlaying, or reading chat", () => {
    const state = updateChatReaderSettings(createDefaultChatReaderState(), {
      redactUrls: false
    });
    const message = createChatMessage({
      source: "twitch",
      author: "Bearer author-secret-token-12345",
      body:
        "Authorization: Bearer body-secret-token-12345 mobilelivecaster://oauth/youtube?code=oauth-code-secret&access_token=access-token-secret",
      receivedAt: 3
    });
    const next = enqueueChatMessage(state, message);

    expect(JSON.stringify(next)).not.toContain("author-secret-token-12345");
    expect(JSON.stringify(next)).not.toContain("body-secret-token-12345");
    expect(JSON.stringify(next)).not.toContain("oauth-code-secret");
    expect(JSON.stringify(next)).not.toContain("access-token-secret");
    expect(JSON.stringify(next)).not.toContain("mobilelivecaster://oauth");
    expect(next.history[0]).toMatchObject({
      author: "Bearer [redacted]",
      body: "Authorization: Bearer [redacted] [oauth callback redacted]"
    });
    expect(selectChatOverlayMessages(next)[0]).toMatchObject({
      author: "Bearer [redacted]",
      body: "Authorization: Bearer [redacted] [oauth callback redacted]",
      source: "twitch"
    });
    expect(createSpeechText(next.queue[0], next.settings)).toBe(
      "Bearer [redacted] says Authorization: Bearer [redacted] [oauth callback redacted]"
    );
  });

  it("redacts personal contact details before storing, overlaying, or reading chat", () => {
    const state = updateChatReaderSettings(createDefaultChatReaderState(), {
      redactUrls: false
    });
    const message = createChatMessage({
      source: "youtube",
      author: "viewer@example.com",
      body: "call 090-1234-5678 or join discord.gg/privateRoom",
      receivedAt: 4
    });
    const next = enqueueChatMessage(state, message);
    const serialized = JSON.stringify(next);

    expect(serialized).not.toContain("viewer@example.com");
    expect(serialized).not.toContain("090-1234-5678");
    expect(serialized).not.toContain("discord.gg/privateRoom");
    expect(next.history[0]).toMatchObject({
      author: "[email redacted]",
      body: "call [phone redacted] or join [invite redacted]"
    });
    expect(selectChatOverlayMessages(next)[0]).toMatchObject({
      author: "[email redacted]",
      body: "call [phone redacted] or join [invite redacted]",
      source: "youtube"
    });
    expect(createSpeechText(next.queue[0], next.settings)).toBe(
      "[email redacted] says call [phone redacted] or join [invite redacted]"
    );
  });

  it("blocks link comments from speech and overlay when link blocking is enabled", () => {
    const state = updateChatReaderSettings(createDefaultChatReaderState(), {
      blockLinkMessages: true
    });
    const message = createChatMessage({
      source: "twitch",
      author: "viewer",
      body: "watch https://example.com now",
      receivedAt: 2
    });

    const next = enqueueChatMessage(state, message);

    expect(next.queue).toHaveLength(0);
    expect(next.history).toHaveLength(0);
    expect(next.skippedCount).toBe(1);
    expect(selectChatOverlayMessages(next)).toHaveLength(0);
  });

  it("blocks protocol-less link comments when link blocking is enabled", () => {
    const state = updateChatReaderSettings(createDefaultChatReaderState(), {
      blockLinkMessages: true
    });
    const message = createChatMessage({
      source: "youtube",
      author: "viewer",
      body: "watch www.example.com now",
      receivedAt: 2
    });

    const next = enqueueChatMessage(state, message);

    expect(next.queue).toHaveLength(0);
    expect(next.history).toHaveLength(0);
    expect(next.skippedCount).toBe(1);
    expect(selectChatOverlayMessages(next)).toHaveLength(0);
  });

  it("applies content moderation to existing speech and overlay selections", () => {
    const accepted = enqueueChatMessage(
      updateChatReaderSettings(createDefaultChatReaderState(), {
        blockLinkMessages: false
      }),
      createChatMessage({
        source: "youtube",
        author: "viewer",
        body: "open https://example.com/private",
        receivedAt: 2
      })
    );
    const blocked = updateChatReaderSettings(accepted, {
      blockLinkMessages: true
    });

    expect(blocked.queue).toHaveLength(1);
    expect(createSpeechText(blocked.queue[0], blocked.settings)).toBeNull();
    expect(selectChatOverlayMessages(blocked)).toHaveLength(0);
  });

  it.each([true, false])("hides an existing command when Skip Commands is enabled (pinned=%s)", (pinned) => {
    const initial = updateChatReaderSettings(createDefaultChatReaderState(), {
      skipCommandMessages: false,
      moderationEnabled: false
    });
    const regular = createChatMessage({ author: "viewer", body: "Hello chat", receivedAt: 1 });
    const command = createChatMessage({ author: "mod", body: "!join raffle", receivedAt: 2 });
    const added = enqueueChatMessage(enqueueChatMessage(initial, regular), command);
    const before = pinned ? pinChatMessage(added, command.id) : added;
    expect(selectChatOverlayMessages(before, 1)).toMatchObject([{ body: command.body }]);

    const filtered = updateChatReaderSettings(before, { skipCommandMessages: true });
    expect(selectChatOverlayMessages(filtered, 1)).toMatchObject([{ body: regular.body }]);
    expect(filtered.history).toBe(before.history);
    expect(filtered.pinnedMessage).toBe(before.pinnedMessage);
    expect(filtered.queue).toEqual(before.queue);
    expect(createSpeechText(command, filtered.settings)).toBeNull();

    const scene = createDefaultScene();
    const runtime = { chatMessages: selectChatOverlayMessages(filtered) };
    for (const graph of [toRenderGraph(scene, runtime), toAndroidRenderGraph(scene, runtime)]) {
      const payload = graph.find((node) => node.kind === "chat")?.payload;
      expect(payload).toMatchObject({ text: "viewer: Hello chat", backgroundOpacity: 0 });
    }

    const restored = updateChatReaderSettings(filtered, { skipCommandMessages: false });
    expect(selectChatOverlayMessages(restored)).toEqual(selectChatOverlayMessages(before));
  });

  it("blocks excessive caps comments by default", () => {
    const state = createDefaultChatReaderState();
    const message = createChatMessage({
      source: "youtube",
      author: "viewer",
      body: "THIS STREAM IS AMAZINGGGG",
      receivedAt: 2
    });

    const next = enqueueChatMessage(state, message);

    expect(next.queue).toHaveLength(0);
    expect(next.history).toHaveLength(0);
    expect(next.skippedCount).toBe(1);
  });

  it("rate limits repeated comments from the same author", () => {
    const state = updateChatReaderSettings(createDefaultChatReaderState(), {
      maxMessagesPerAuthorPerMinute: 2
    });
    const first = createChatMessage({ author: "viewer", body: "one", receivedAt: 1000 });
    const second = createChatMessage({ author: "viewer", body: "two", receivedAt: 2000 });
    const third = createChatMessage({ author: "viewer", body: "three", receivedAt: 3000 });
    const other = createChatMessage({ author: "other", body: "four", receivedAt: 4000 });
    const later = createChatMessage({ author: "viewer", body: "five", receivedAt: 65000 });

    const limited = [first, second, third, other, later].reduce(enqueueChatMessage, state);

    expect(limited.queue.map((message) => message.body)).toEqual(["one", "two", "four", "five"]);
    expect(limited.history.map((message) => message.body)).toEqual(["five", "four", "two", "one"]);
    expect(limited.skippedCount).toBe(1);
  });

  it("rate limits an author even after busy chat pushes their messages out of display history", () => {
    const stateWithSpammer = Array.from({ length: 6 }, (_, index) =>
      createChatMessage({
        author: "spammer",
        body: `spam message ${index}`,
        receivedAt: 1000 + index * 1000
      })
    ).reduce(enqueueChatMessage, createDefaultChatReaderState());
    const crowded = Array.from({ length: 17 }, (_, index) =>
      createChatMessage({
        author: `viewer-${index}`,
        body: `busy chat ${index}`,
        receivedAt: 8000 + index * 1000
      })
    ).reduce(enqueueChatMessage, stateWithSpammer);
    const seventh = createChatMessage({
      author: "spammer",
      body: "spam message 7",
      receivedAt: 26000
    });

    expect(crowded.history).toHaveLength(16);
    expect(crowded.history.some((message) => message.author === "spammer")).toBe(false);

    const blocked = enqueueChatMessage(crowded, seventh);

    expect(blocked.queue.some((message) => message.id === seventh.id)).toBe(false);
    expect(blocked.history.some((message) => message.id === seventh.id)).toBe(false);
    expect(blocked.skippedCount).toBe(crowded.skippedCount + 1);
  });

  it("uses external message ids for stable queue dedupe", () => {
    const state = createDefaultChatReaderState();
    const first = createChatMessage({
      id: "platform-message-1",
      source: "youtube",
      author: "viewer",
      body: "first body",
      receivedAt: 10
    });
    const second = createChatMessage({
      id: "platform-message-1",
      source: "youtube",
      author: "viewer",
      body: "edited body",
      receivedAt: 11
    });

    const next = enqueueChatMessage(enqueueChatMessage(state, first), second);

    expect(first.id).toBe(second.id);
    expect(next.queue).toHaveLength(1);
    expect(next.queue[0].body).toBe("edited body");
  });

  it("skips repeated comments inside the duplicate window", () => {
    const state = updateChatReaderSettings(createDefaultChatReaderState(), {
      duplicateWindowSeconds: 30
    });
    const first = createChatMessage({
      source: "twitch",
      author: "viewer",
      body: "same message",
      receivedAt: 1000
    });
    const duplicate = createChatMessage({
      source: "twitch",
      author: "viewer",
      body: "same   message",
      receivedAt: 1200
    });
    const later = createChatMessage({
      source: "twitch",
      author: "viewer",
      body: "same message",
      receivedAt: 32000
    });

    const skipped = enqueueChatMessage(enqueueChatMessage(state, first), duplicate);
    const acceptedLater = enqueueChatMessage(skipped, later);

    expect(skipped.queue).toHaveLength(1);
    expect(skipped.history).toHaveLength(1);
    expect(skipped.skippedCount).toBe(1);
    expect(acceptedLater.queue).toHaveLength(2);
  });

  it("keeps the readable queue within the configured limit", () => {
    const state = updateChatReaderSettings(createDefaultChatReaderState(), {
      maxQueueLength: 4
    });
    const queued = Array.from({ length: 6 }, (_, index) =>
      createChatMessage({
        author: `viewer-${index}`,
        body: `message-${index}`,
        receivedAt: index + 1
      })
    ).reduce(enqueueChatMessage, state);

    expect(queued.queue.map((message) => message.body)).toEqual(["message-2", "message-3", "message-4", "message-5"]);
  });

  it("trims existing backlog when the queue limit is lowered", () => {
    const queued = Array.from({ length: 6 }, (_, index) =>
      createChatMessage({
        author: `viewer-${index}`,
        body: `message-${index}`,
        receivedAt: index + 1
      })
    ).reduce(enqueueChatMessage, createDefaultChatReaderState());

    const limited = updateChatReaderSettings(queued, { maxQueueLength: 4 });

    expect(limited.queue.map((message) => message.body)).toEqual(["message-2", "message-3", "message-4", "message-5"]);
  });

  it("selects and clears the next spoken message", () => {
    const message = createChatMessage({
      author: "viewer",
      body: "nice avatar",
      receivedAt: 3
    });
    const queued = enqueueChatMessage(createDefaultChatReaderState(), message);
    const selected = selectNextReadableMessage(queued);
    const speaking = markChatMessageSpeaking(queued, message.id);
    const spoken = markChatMessageSpoken(speaking, message);

    expect(selected?.id).toBe(message.id);
    expect(selectNextReadableMessage(speaking)).toBeNull();
    expect(spoken.queue).toHaveLength(0);
    expect(spoken.speakingMessageId).toBeNull();
  });

  it("leaves a queued replacement with the same ID in FIFO order when the active comment settles", () => {
    const first = createChatMessage({ id: "same", author: "viewer", body: "first", receivedAt: 10 });
    const middle = createChatMessage({ id: "middle", author: "other", body: "middle", receivedAt: 20 });
    const replacement = createChatMessage({ id: "same", author: "viewer", body: "replacement", receivedAt: 30 });
    const started = markChatMessageSpeaking(enqueueChatMessage(createDefaultChatReaderState(), first), first.id);
    const waiting = [middle, replacement].reduce(enqueueChatMessage, started);
    expect(waiting.queue).toEqual([middle, replacement]);

    const settled = markChatMessageSpoken(waiting, first);

    expect(settled.queue).toEqual([middle, replacement]);
    expect(settled.speakingMessageId).toBeNull();
    expect(selectNextReadableMessage(settled)).toBe(middle);
  });

  it("clears chat session comments while preserving speech settings", () => {
    const state = updateChatReaderSettings(createDefaultChatReaderState(), {
      readAuthorName: false,
      volume: 0.5
    });
    const message = createChatMessage({
      author: "private-viewer",
      body: "private comment",
      receivedAt: 5
    });
    const queued = markChatMessageSpeaking(enqueueChatMessage(state, message), message.id);
    const cleared = clearChatReaderSession({ ...queued, skippedCount: 3 });

    expect(cleared.queue).toHaveLength(0);
    expect(cleared.history).toHaveLength(0);
    expect(cleared.speakingMessageId).toBeNull();
    expect(cleared.skippedCount).toBe(0);
    expect(cleared.settings.readAuthorName).toBe(false);
    expect(cleared.settings.volume).toBe(0.5);
  });

  it("builds safe speech text", () => {
    const state = updateChatReaderSettings(createDefaultChatReaderState(), {
      maxMessageLength: 40
    });
    const message = createChatMessage({
      author: "viewer",
      body: "please open www.example.com/secret and read this long text",
      receivedAt: 4
    });

    expect(createSpeechText(message, state.settings)).toBe("viewer says please open link omitted and read thi...");
  });

  it("includes the ellipsis in the body limit while keeping the optional author separate", () => {
    const { settings } = updateChatReaderSettings(createDefaultChatReaderState(), { maxMessageLength: 40 });
    const fitting = createChatMessage({ author: "viewer", body: "a".repeat(40) });
    const long = createChatMessage({ author: "viewer", body: "a".repeat(41) });

    expect(createSpeechText(fitting, { ...settings, readAuthorName: false })).toBe(fitting.body);
    const spokenBody = "a".repeat(37) + "...";
    expect(createSpeechText(long, { ...settings, readAuthorName: false })).toBe(spokenBody);
    expect(createSpeechText(long, settings)).toBe(`viewer says ${spokenBody}`);
  });

  it.each(["\u{20bb7}", "\u304b\u3099", "\u{1f469}\u200d\u{1f4bb}"])("does not split %s at the speech limit", (cluster) => {
    const { settings } = updateChatReaderSettings(createDefaultChatReaderState(), { maxMessageLength: 40, readAuthorName: false });
    const prefix = "\u3042".repeat(36);
    const message = createChatMessage({ author: "viewer", body: prefix + cluster + "tail" });

    expect(createSpeechText(message, settings)).toBe(prefix + "...");
  });

  it("keeps whitespace that belongs to a grapheme before the ellipsis", () => {
    const { settings } = updateChatReaderSettings(createDefaultChatReaderState(), { maxMessageLength: 40, readAuthorName: false });
    const prefix = "a".repeat(35) + "\u0600 ";
    const message = createChatMessage({ author: "viewer", body: prefix + "tail" });

    expect(createSpeechText(message, settings)).toBe(prefix + "...");
  });

  it("skips readout when the first complete grapheme cannot fit", () => {
    const { settings } = updateChatReaderSettings(createDefaultChatReaderState(), { maxMessageLength: 40 });
    const message = createChatMessage({ author: "viewer", body: "a" + "\u0301".repeat(45) });

    expect(createSpeechText(message, settings)).toBeNull();
  });

  it("skips command-style chat by default and can preserve URLs when requested", () => {
    const state = createDefaultChatReaderState();
    const command = createChatMessage({
      source: "twitch",
      author: "viewer",
      body: "!join raffle",
      receivedAt: 6
    });

    const skipped = enqueueChatMessage(state, command);
    const urlReadable = updateChatReaderSettings(state, {
      redactUrls: false,
      skipCommandMessages: false
    });

    expect(skipped.queue).toHaveLength(0);
    expect(skipped.history).toHaveLength(0);
    expect(skipped.skippedCount).toBe(1);
    expect(createSpeechText(command, state.settings)).toBeNull();
    expect(createSpeechText(createChatMessage({ author: "viewer", body: "open https://example.com" }), urlReadable.settings)).toBe(
      "viewer says open https://example.com"
    );
  });

  it("normalizes controls and muted word input", () => {
    const state = updateChatReaderSettings(createDefaultChatReaderState(), {
      rate: 4,
      pitch: -1,
      volume: 2,
      redactUrls: false,
      skipCommandMessages: false,
      moderationEnabled: false,
      blockLinkMessages: true,
      blockExcessiveCaps: false,
      maxMessageLength: 999,
      maxQueueLength: 999,
      duplicateWindowSeconds: 999,
      maxMessagesPerAuthorPerMinute: 999,
      mutedWords: normalizeMutedWordsInput(" spam, Spoiler,  ")
    });

    expect(state.settings.rate).toBe(1.5);
    expect(state.settings.pitch).toBe(0.5);
    expect(state.settings.volume).toBe(1);
    expect(state.settings.redactUrls).toBe(false);
    expect(state.settings.skipCommandMessages).toBe(false);
    expect(state.settings.moderationEnabled).toBe(false);
    expect(state.settings.blockLinkMessages).toBe(true);
    expect(state.settings.blockExcessiveCaps).toBe(false);
    expect(state.settings.maxMessageLength).toBe(240);
    expect(state.settings.maxQueueLength).toBe(24);
    expect(state.settings.duplicateWindowSeconds).toBe(120);
    expect(state.settings.maxMessagesPerAuthorPerMinute).toBe(30);
    expect(state.settings.mutedWords).toEqual(["spam", "spoiler"]);
    expect(clearChatReaderQueue(enqueueChatMessage(state, createChatMessage({ author: "a", body: "b" }))).queue).toHaveLength(0);
  });
});
