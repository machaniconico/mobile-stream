import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const androidSpeech = readFileSync(
  new URL("../android/app/src/main/java/com/mobilelivecaster/streaming/LiveCasterSpeechModule.kt", import.meta.url),
  "utf8"
);
const iosSpeech = readFileSync(new URL("../ios/MobileLiveCaster/LiveCasterSpeech.swift", import.meta.url), "utf8");

describe("native chat speech backpressure", () => {
  it("bounds Android speech ownership and rejects overflow", () => {
    expect(androidSpeech).toContain("MAX_PENDING_UTTERANCES = 24");
    expect(androidSpeech).toContain("pendingRequests.size + pendingPromises.size");
    expect(androidSpeech).toContain("performOnMain {");
    expect(androidSpeech).toContain("initializationFinished");
    expect(androidSpeech.match(/setOnUtteranceProgressListener\(utteranceProgressListener\)/g)).toHaveLength(2);
    expect(androidSpeech).toContain('"speech_queue_full"');
    expect(androidSpeech).toContain("Text-to-speech queue is full");
    expect(androidSpeech).toContain("pendingPromises.values.forEach");
    expect(androidSpeech).toContain("pendingPromises.clear()");
  });

  it("bounds iOS speech ownership and rejects overflow", () => {
    expect(iosSpeech).toContain("maximumPendingUtterances = 24");
    expect(iosSpeech).toMatch(/requestQueue\.count \+ \((?:self\.)?activeRequest == nil \? 0 : 1\)/);
    expect(iosSpeech).toContain("performOnMain { [weak self] in");
    expect(iosSpeech).toContain('reject("speech_queue_full", "Text-to-speech queue is full", nil)');
    expect(iosSpeech).toContain("requestQueue.forEach { request in request.resolve(false) }");
    expect(iosSpeech).toContain("activeRequest?.resolve(false)");
  });
});
