import { describe, expect, it } from "vitest";
import {
  clearLiveCaptionCues,
  clearLiveCaptionDisplay,
  createDefaultLiveCaptionState,
  formatLiveCaptionFailureLogMessage,
  ingestLiveCaptionCue,
  insertLiveCaptionTestCue,
  parseLiveCaptionLanguage,
  selectLiveCaptionCues,
  setLiveCaptionStatus,
  updateLiveCaptionSettings
} from "./liveCaption";
import { addSource, createDefaultScene, createLiveCaptionTextSource, toAndroidRenderGraph, toRenderGraph } from "./scene";

describe("liveCaption", () => {
  it("keeps captions disabled by default", () => {
    const state = createDefaultLiveCaptionState();
    const next = ingestLiveCaptionCue(state, { text: "hello", timestampMs: 1000 }, 1000);

    expect(state.settings.enabled).toBe(false);
    expect(next.cues).toHaveLength(0);
    expect(selectLiveCaptionCues(next, 1000)).toHaveLength(0);
  });

  it.each([
    ["EN-US", "en-US"],
    [" EN_GB ", "en-GB"],
    ["es-419", "es-419"],
    [" zh_hANT_tw ", "zh-Hant-TW"],
    ["sr-latn-rs", "sr-Latn-RS"],
    ["SL-ROZAJ", "sl-rozaj"],
    ["not a language", "ja-JP"]
  ])("normalizes caption language %s to %s", (language, expected) => {
    const state = updateLiveCaptionSettings(createDefaultLiveCaptionState(), { language });
    expect(state.settings.language).toBe(expected);
  });

  it.each([
    "", "e", "en-", "en-1", "not a language", "en-US-GB", "zh-Hant-Hans", "en--US", "en-u",
    "en-x-" + "private-".repeat(16) + "last"
  ])("rejects the uncommittable language draft %j", (draft) => {
    expect(parseLiveCaptionLanguage(draft)).toBeNull();
  });

  it.each(["en-x-202-555-0100", "en_x_202_555_0100"])("does not accept a phone-like value in %s", (input) => {
    expect(parseLiveCaptionLanguage(input)).toBeNull();
  });

  it("rejects sensitive values even if only one spelling triggers the privacy filter", () => {
    const parts = ["aaaaaaaa", "bbbbbbbb", "cccccccc", "dddddddd"];
    const tokenBeforeSeparatorNormalization = `en-x-${["ghp", ...parts].join("_")}`;
    const tokenAfterCaseNormalization = `SK-x-${parts.join("-")}`;
    expect(parseLiveCaptionLanguage(tokenBeforeSeparatorNormalization)).toBeNull();
    expect(parseLiveCaptionLanguage(tokenAfterCaseNormalization)).toBeNull();
    const canonical = parseLiveCaptionLanguage("ZH_hant_tw-u-ca-chinese");
    expect(canonical).toBe("zh-Hant-TW-u-ca-chinese");
    expect(parseLiveCaptionLanguage(canonical!)).toBe(canonical);
  });

  it("parses a language draft using the same canonical form as settings", () => {
    expect(parseLiveCaptionLanguage(" EN_GB ")).toBe("en-GB");
  });

  it("keeps caption cues when a script-and-region tag is reapplied in another spelling", () => {
    const settings = updateLiveCaptionSettings(createDefaultLiveCaptionState(), {
      enabled: true,
      language: "zh-Hant-TW"
    });
    const active = ingestLiveCaptionCue(settings, { text: "Caption test", timestampMs: 1000 }, 1000);
    const reapplied = updateLiveCaptionSettings(active, { language: "ZH_hant_tw" });
    expect(reapplied.settings.language).toBe("zh-Hant-TW");
    expect(reapplied.cues).toEqual(active.cues);
    expect(reapplied.transcriptCount).toBe(1);
  });

  it("preserves a complete accepted locale when a cue is sent to the renderers", () => {
    const language = "zh-Hant-TW-u-ca-chinese";
    const settings = updateLiveCaptionSettings(createDefaultLiveCaptionState(), { enabled: true, language });
    const active = ingestLiveCaptionCue(settings, { text: "Caption test", timestampMs: 1000 }, 1000);
    const caption = createLiveCaptionTextSource();
    const scene = addSource(createDefaultScene(), caption);
    const runtime = { captions: selectLiveCaptionCues(active, 1000) };
    for (const graph of [toRenderGraph(scene, runtime), toAndroidRenderGraph(scene, runtime)]) {
      const node = graph.find((item) => item.id === caption.id);
      expect(JSON.parse(String(node?.payload.captionCuesJson))).toMatchObject([{ language }]);
    }
  });

  it.each(["\u{20bb7}", "\u304b\u3099"])("truncates captions before an indivisible character %s", (character) => {
    const state = updateLiveCaptionSettings(createDefaultLiveCaptionState(), { enabled: true, maxCueLength: 40 });
    const prefix = "a".repeat(36);
    const cue = ingestLiveCaptionCue(state, { text: prefix + character + "tail" }, 1000).cues[0];
    expect(cue.text).toBe(prefix + "...");
    expect(cue.text.length).toBeLessThanOrEqual(40);
  });

  it("keeps whitespace that is part of a caption grapheme before the ellipsis", () => {
    const state = updateLiveCaptionSettings(createDefaultLiveCaptionState(), { enabled: true, maxCueLength: 40 });
    const prefix = "a".repeat(35) + "\u0600 ";
    const cue = ingestLiveCaptionCue(state, { text: prefix + "tail" }, 1000).cues[0];
    expect(cue.text).toBe(prefix + "...");
  });

  it("keeps caption joiners in stored cues and renderer payloads while filtering bidi controls", () => {
    const joined = "\u{1f469}\u200d\u{1f4bb} \u0645\u06cc\u200c\u0631\u0648\u0645";
    const text = joined + " hello world";
    const speaker = "\u{1f468}\u200d\u{1f4bb}";
    const state = updateLiveCaptionSettings(createDefaultLiveCaptionState(), { enabled: true });
    const active = ingestLiveCaptionCue(state, { text: joined + " hello\u200dworld\u202e", speaker }, 1000);
    expect(active.cues[0]).toMatchObject({ text, speaker });

    const caption = createLiveCaptionTextSource();
    const scene = addSource(createDefaultScene(), caption);
    const runtime = { captions: selectLiveCaptionCues(active, 1000) };
    for (const graph of [toRenderGraph(scene, runtime), toAndroidRenderGraph(scene, runtime)]) {
      const payload = graph.find((item) => item.id === caption.id)?.payload;
      expect(JSON.parse(String(payload?.captionCuesJson))).toMatchObject([{ text, speaker }]);
      expect(payload?.text).toContain(text);
    }
  });

  it("does not split a caption grapheme at the renderer's token or line limits", () => {
    const caption = createLiveCaptionTextSource();
    const scene = addSource(createDefaultScene(), caption);
    const tokenPrefix = "a".repeat(47);
    const linePrefix = "word ".repeat(43) + "a";
    const cluster = "e\u0301";
    for (const [text, expected] of [
      [tokenPrefix + cluster + "b", tokenPrefix + " " + cluster + "b"],
      [linePrefix + cluster + "tail", linePrefix + "..."]
    ]) {
      const runtime = { captions: [{ text, timestampMs: 1000 }] };
      for (const graph of [toRenderGraph(scene, runtime), toAndroidRenderGraph(scene, runtime)]) {
        expect(graph.find((item) => item.id === caption.id)?.payload.text).toBe(expected);
      }
    }
  });

  it("drops an entire grapheme when a caption speaker reaches the label limit", () => {
    const prefix = "a".repeat(47);
    const speaker = prefix + "\u{20bb7}";
    const state = updateLiveCaptionSettings(createDefaultLiveCaptionState(), { enabled: true });
    const active = ingestLiveCaptionCue(state, { text: "Hello", speaker }, 1000);
    expect(active.cues[0].speaker).toBe(prefix);

    const caption = createLiveCaptionTextSource();
    const scene = addSource(createDefaultScene(), caption);
    const runtime = { captions: [{ text: "Hello", speaker, timestampMs: 1000 }] };
    for (const graph of [toRenderGraph(scene, runtime), toAndroidRenderGraph(scene, runtime)]) {
      const payload = graph.find((item) => item.id === caption.id)?.payload;
      expect(JSON.parse(String(payload?.captionCuesJson))).toMatchObject([{ speaker: prefix }]);
    }
  });

  it("keeps a clipped speaker's last grapheme through renderer normalization", () => {
    const speaker = "a".repeat(46) + "\u0600 ";
    const text = "Hello\u0600 ";
    const state = updateLiveCaptionSettings(createDefaultLiveCaptionState(), { enabled: true });
    const active = ingestLiveCaptionCue(state, { text, speaker: speaker + "tail" }, 1000);
    expect(active.cues[0]).toMatchObject({ text, speaker });

    const caption = createLiveCaptionTextSource();
    const scene = addSource(createDefaultScene(), caption);
    const runtime = { captions: selectLiveCaptionCues(active, 1000) };
    for (const graph of [toRenderGraph(scene, runtime), toAndroidRenderGraph(scene, runtime)]) {
      const payload = graph.find((item) => item.id === caption.id)?.payload;
      expect(JSON.parse(String(payload?.captionCuesJson))).toMatchObject([{ text, speaker }]);
      expect(payload?.text).toContain(text);
    }
  });

  it("displays a test cue without asserting speech recognition or adding a transcript", () => {
    const enabled = updateLiveCaptionSettings(createDefaultLiveCaptionState(), { enabled: true });
    const unavailable = setLiveCaptionStatus(enabled, "unsupported", "Speech recognition is not available for live captions.");
    const tested = insertLiveCaptionTestCue(unavailable, 1000);

    expect(tested.status).toBe("unsupported");
    expect(tested.errorMessage).toBe(unavailable.errorMessage);
    expect(tested.transcriptCount).toBe(0);
    expect(tested.cues).toEqual([]);
    expect(selectLiveCaptionCues(tested, 1000)).toEqual([tested.testCue]);
    expect(selectLiveCaptionCues(tested, 9001)).toEqual([]);
    expect(selectLiveCaptionCues(clearLiveCaptionCues(tested), 1100)).toEqual([]);
    expect(selectLiveCaptionCues(updateLiveCaptionSettings(tested, { enabled: false }), 1100)).toEqual([]);
    expect(insertLiveCaptionTestCue(createDefaultLiveCaptionState(), 1000).testCue).toBeNull();
  });

  it("replaces earlier test cues without disturbing real interim and final captions", () => {
    const enabled = updateLiveCaptionSettings(createDefaultLiveCaptionState(), { enabled: true });
    const withFinal = ingestLiveCaptionCue(enabled, { text: "spoken", timestampMs: 1000 }, 1000);
    const first = insertLiveCaptionTestCue(withFinal, 1500);
    const interim = ingestLiveCaptionCue(first, { text: "draft", timestampMs: 2000, isFinal: false }, 2000);
    const second = insertLiveCaptionTestCue(interim, 2500);

    expect(first.testCue?.timestampMs).toBe(1500);
    expect(second.testCue?.timestampMs).toBe(2500);
    expect(second.transcriptCount).toBe(1);
    expect(selectLiveCaptionCues(second, 2600).map((cue) => cue.timestampMs)).toEqual([1000, 2000, 2500]);
  });

  it("ingests sanitized final caption cues while redacting secrets and urls", () => {
    const state = updateLiveCaptionSettings(createDefaultLiveCaptionState(), {
      enabled: true,
      language: "ja-JP"
    });
    const next = ingestLiveCaptionCue(
      state,
      {
        speaker: "Bearer speaker-secret-token-12345",
        text:
          "Authorization: Bearer caption-secret-token-12345 open https://example.com/private",
        confidence: 2,
        timestampMs: 2000
      },
      2000
    );

    expect(next.status).toBe("listening");
    expect(next.transcriptCount).toBe(1);
    expect(next.cues[0]).toMatchObject({
      speaker: "Bearer [redacted]",
      text: "Authorization: Bearer [redacted] open [link]",
      language: "ja-JP",
      confidence: 1,
      isFinal: true,
      timestampMs: 2000
    });
    expect(JSON.stringify(next)).not.toContain("speaker-secret-token-12345");
    expect(JSON.stringify(next)).not.toContain("caption-secret-token-12345");
    expect(JSON.stringify(next)).not.toContain("example.com");
  });

  it("keeps only the latest interim cue until a final cue arrives", () => {
    const state = updateLiveCaptionSettings(createDefaultLiveCaptionState(), {
      enabled: true,
      interimResults: true
    });
    const first = ingestLiveCaptionCue(state, { text: "hello wor", isFinal: false, timestampMs: 1000 }, 1000);
    const second = ingestLiveCaptionCue(first, { text: "hello world", isFinal: false, timestampMs: 1200 }, 1200);
    const final = ingestLiveCaptionCue(second, { text: "hello world", isFinal: true, timestampMs: 1400 }, 1400);

    expect(first.cues.map((cue) => cue.text)).toEqual(["hello wor"]);
    expect(second.cues.map((cue) => cue.text)).toEqual(["hello world"]);
    expect(second.transcriptCount).toBe(0);
    expect(final.cues.map((cue) => cue.text)).toEqual(["hello world"]);
    expect(final.transcriptCount).toBe(1);
  });

  it("drops interim cues when interim results are disabled", () => {
    const state = updateLiveCaptionSettings(createDefaultLiveCaptionState(), {
      enabled: true,
      interimResults: false
    });
    const next = ingestLiveCaptionCue(state, { text: "draft", isFinal: false, timestampMs: 1000 }, 1000);

    expect(next.cues).toHaveLength(0);
  });

  it("removes visible interim text immediately without dropping finalized captions", () => {
    const enabled = updateLiveCaptionSettings(createDefaultLiveCaptionState(), { enabled: true });
    const finalText = "確定字幕";
    const draftText = "認識途中";
    const final = ingestLiveCaptionCue(enabled, { text: finalText }, 1000);
    const active = ingestLiveCaptionCue(final, { text: draftText, isFinal: false }, 1100);
    const next = updateLiveCaptionSettings(active, { interimResults: false });

    expect(next.cues.map((cue) => cue.text)).toEqual([finalText]);
    expect(next.transcriptCount).toBe(1);
    const caption = createLiveCaptionTextSource();
    const scene = addSource(createDefaultScene(), caption);
    const runtime = { captions: selectLiveCaptionCues(next, 1200) };
    for (const graph of [toRenderGraph(scene, runtime), toAndroidRenderGraph(scene, runtime)]) {
      const payload = graph.find((node) => node.id === caption.id)?.payload;
      expect(JSON.parse(String(payload?.captionCuesJson))).toMatchObject([{ text: finalText, isFinal: true }]);
      expect(payload?.text).not.toContain(draftText);
    }
    expect(selectLiveCaptionCues(updateLiveCaptionSettings(next, { interimResults: true }), 1200))
      .toEqual(next.cues);
  });

  it("removes interim cues before applying the final-only cue limit", () => {
    const enabled = updateLiveCaptionSettings(createDefaultLiveCaptionState(), { enabled: true });
    const final = ingestLiveCaptionCue(enabled, { text: "Confirmed" }, 1000);
    const active = ingestLiveCaptionCue(final, { text: "Draft", isFinal: false }, 1100);
    const next = updateLiveCaptionSettings(active, { interimResults: false, maxCueCount: 1 });
    expect(next.cues.map((cue) => cue.text)).toEqual(["Confirmed"]);
  });

  it("filters stale cues from render selection", () => {
    const state = ingestLiveCaptionCue(
      updateLiveCaptionSettings(createDefaultLiveCaptionState(), {
        enabled: true,
        staleCueMillis: 1500
      }),
      { text: "fresh enough", timestampMs: 1000 },
      1000
    );

    expect(selectLiveCaptionCues(state, 2400)).toHaveLength(1);
    expect(selectLiveCaptionCues(state, 2600)).toHaveLength(0);
  });

  it("clears cues and normalizes disabled state", () => {
    const state = ingestLiveCaptionCue(
      updateLiveCaptionSettings(createDefaultLiveCaptionState(), { enabled: true }),
      { text: "caption", timestampMs: 1000 },
      1000
    );
    const cleared = clearLiveCaptionCues(state);
    const disabled = updateLiveCaptionSettings(setLiveCaptionStatus(cleared, "error", "failed"), { enabled: false });

    expect(cleared.cues).toHaveLength(0);
    expect(cleared.transcriptCount).toBe(0);
    expect(disabled.status).toBe("idle");
    expect(disabled.errorMessage).toBe("");
  });

  it("clears displayed cues without resetting recognition or session transcript evidence", () => {
    const enabled = updateLiveCaptionSettings(createDefaultLiveCaptionState(), { enabled: true });
    const spoken = ingestLiveCaptionCue(enabled, { text: "first" }, 1000);
    const cleared = clearLiveCaptionDisplay(insertLiveCaptionTestCue(spoken, 1200));
    expect(selectLiveCaptionCues(cleared, 1300)).toEqual([]);
    expect(cleared).toMatchObject({ status: "listening", transcriptCount: 1, updatedAt: 1000 });

    const next = ingestLiveCaptionCue(cleared, { text: "second" }, 1400);
    expect(selectLiveCaptionCues(next, 1500).map((cue) => cue.text)).toEqual(["second"]);
    expect(next.transcriptCount).toBe(2);

    const unavailable = setLiveCaptionStatus(enabled, "unsupported", "Speech recognition is not available for live captions.");
    expect(clearLiveCaptionDisplay(insertLiveCaptionTestCue(unavailable, 1000))).toEqual(unavailable);
  });

  it("clears previous language display and errors when a different language is applied", () => {
    const enabled = updateLiveCaptionSettings(createDefaultLiveCaptionState(), { enabled: true });
    const spoken = ingestLiveCaptionCue(enabled, { text: "previous language" }, 1000);
    const withTestCue = insertLiveCaptionTestCue(spoken, 1100);
    const failed = setLiveCaptionStatus(withTestCue, "error", "Requested caption language is not supported on this device.");

    expect(updateLiveCaptionSettings(failed, { language: "JA-jp" })).toMatchObject({
      status: "error", cues: failed.cues, testCue: failed.testCue
    });
    const switched = updateLiveCaptionSettings(failed, { language: "en-GB" });
    expect(switched).toMatchObject({
      status: "idle", errorMessage: "", transcriptCount: 1, updatedAt: 1000, testCue: null
    });
    expect(selectLiveCaptionCues(switched, 1200)).toEqual([]);

    const next = ingestLiveCaptionCue(switched, { text: "new language" }, 1300);
    expect(next.cues).toEqual([expect.objectContaining({ language: "en-GB", text: "new language" })]);
    expect(next.transcriptCount).toBe(2);
  });

  it("keeps known caption errors while dropping arbitrary recognition details", () => {
    const enabled = updateLiveCaptionSettings(createDefaultLiveCaptionState(), { enabled: true });
    const known = setLiveCaptionStatus(enabled, "error", "Microphone permission is required for live captions.");
    const unsafe = setLiveCaptionStatus(
      enabled,
      "error",
      "recognizer failed after hearing private caption Authorization: Bearer caption-secret-token-12345"
    );

    expect(known.errorMessage).toBe("Microphone permission is required for live captions.");
    expect(unsafe.errorMessage).toBe("Speech recognition failed. Details omitted.");
    expect(unsafe.errorMessage).not.toContain("private caption");
    expect(unsafe.errorMessage).not.toContain("caption-secret-token");
  });

  it("formats live caption stop failures without retaining raw error text", () => {
    const safe = formatLiveCaptionFailureLogMessage(new Error("Speech recognition network request timed out."));
    const unsafe = formatLiveCaptionFailureLogMessage(new Error("caption leaked my private phrase"));

    expect(safe).toBe("Speech recognition network request timed out.");
    expect(unsafe).toBe("Speech recognition failed. Details omitted.");
    expect(unsafe).not.toContain("private phrase");
  });
});
