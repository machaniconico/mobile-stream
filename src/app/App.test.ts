import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("App OAuth credential state", () => {
  it("remembers OAuth credentials with a functional state update", () => {
    const source = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");

    expect(source).toContain("const platformChatOAuthCredentialsRef = useRef(platformChatOAuthCredentials);");
    expect(source).toContain("const optimisticCredentials = upsertPlatformChatOAuthCredential(platformChatOAuthCredentialsRef.current, credential)");
    expect(source).toContain("setPlatformChatOAuthCredentials((current) => {");
    expect(source).toContain("upsertPlatformChatOAuthCredential(current, credential)");
    expect(source).toContain("createPlatformChatAuthFromCredentialStore(optimisticCredentials)");
    expect(source).not.toContain("upsertPlatformChatOAuthCredential(platformChatOAuthCredentials, credential)");
  });

  it("hooks Discord announcement autopost to platform-visible live success signals", () => {
    const source = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");

    expect(source).toContain("runStreamAnnouncementAutoPost(result.profile, \"youtube-live-transition\")");
    expect(source).toContain("runStreamAnnouncementAutoPost(result.profile, \"twitch-status-refresh\")");
    expect(source).toContain("createStreamAnnouncementAutoPostDecision({");
    expect(source).toContain("enginePlatform: engineSnapshot.platform");
    expect(source).toContain("const activeSessionKeys = new Set([");
    expect(source).toContain("...streamAnnouncementAutoPostedSessionKeys.current");
    expect(source).toContain("...streamAnnouncementAutoPostPendingSessionKeys.current");
    expect(source).toContain("postedSessionKeys: activeSessionKeys");
    expect(source.indexOf("streamAnnouncementAutoPostPendingSessionKeys.current.add(decision.sessionKey)")).toBeLessThan(
      source.indexOf("const result = await postDiscordStreamAnnouncement({")
    );
    expect(source.indexOf("streamAnnouncementAutoPostedSessionKeys.current.add(decision.sessionKey)")).toBeGreaterThan(
      source.indexOf("const result = await postDiscordStreamAnnouncement({")
    );
    expect(source).toContain("streamAnnouncementAutoPostPendingSessionKeys.current.delete(decision.sessionKey)");
    expect(source).toContain("formatStreamAnnouncementAuditMessage(preview, result.message)");
    expect(source).not.toContain("Content: ${preview.text}");
  });

  it("does not send raw chat speech failures to console logs", () => {
    const source = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
    const chatSpeechSource = readFileSync(new URL("../native/ChatSpeechEngine.ts", import.meta.url), "utf8");

    expect(source).toContain("void cancelSpeech();");
    expect(source).not.toContain("chatSpeechEngine.stop()");
    expect(source).toContain("formatLiveCaptionFailureLogMessage(error)");
    expect(source).not.toContain('console.warn("Chat speech stop failed", error)');
    expect(source).not.toContain('console.warn("Live caption stop failed", error)');
    expect(chatSpeechSource).toContain('console.warn("Chat speech stop failed", formatChatSpeechFailureLogMessage(error))');
    expect(chatSpeechSource).toContain('console.warn("Chat speech failed", formatChatSpeechFailureLogMessage(error))');
    expect(chatSpeechSource).not.toContain('console.warn("Chat speech stop failed", error)');
    expect(chatSpeechSource).not.toContain('console.warn("Chat speech failed", error)');
  });

  it("declares the browser mock encoder as fully live-updatable", () => {
    const source = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");

    expect(source).toContain("{ videoBitrate: true, audioBitrate: true, fps: true }");
  });

  it("bounds both Privacy Shield updates and confirms emergency stop before reopening the scene queue", () => {
    const source = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
    const shield = source.slice(
      source.indexOf("const activatePrivacyShield ="),
      source.indexOf("const updatePlatformChatSettings =")
    );

    expect(shield).toMatch(/await Promise\.all\(\[\s*withNativeControlDeadline\(/);
    expect(shield).toContain('{ kind: "privacy-shield-scene" }');
    expect(shield).toContain('{ kind: "privacy-shield-quality" }');
    expect(shield).toMatch(
      /await stopNativeStreamWithConfirmation\(engine, \{ forceCommand: true \}\);\s*sceneUpdateQueue\.resetAfterNativeIdleConfirmation\(\)/
    );
  });

  it("waits for reconnect confirmation and lets Stop preempt it", () => {
    const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
    const studio = readFileSync(new URL("../screens/StudioScreen.tsx", import.meta.url), "utf8");
    expect(app).toContain("await reconnectNativeStreamFailClosed(engine, {");
    expect(app).toMatch(/reconnect\.controller\.abort\(\);\s*await reconnect\.operation;\s*\}\s*await runStreamOperation\("stop"/);
    expect(studio).toContain("disabled={(operationBusy && !canInterruptReconnect) || isBusy || !canStop}");
  });

  it("routes public launch preparation, start, and confirmation through the tested transaction", () => {
    const source = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");

    expect(source).toContain("await completePublicLaunchStart({");
    expect(source).toContain("start: () => engine.start()");
    expect(source).toContain("onConfirmedStart: (confirmation) => {");
  });
});
