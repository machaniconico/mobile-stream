import { createElement, useEffect, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { LiveQuickControlBar } from "./LiveQuickControlBar";
import { StudioScreen } from "./StudioScreen";
import { normalizeSoundboardRuntimeState } from "../native/SoundboardEngine";
import type { SoundboardPanelBinding } from "../native/useSoundboardController";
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
import { createDefaultScene, defaultSceneTransitionSettings } from "../domain/scene";
import { initialStreamState } from "../domain/streamState";

const studioProps = () => {
  const scene = createDefaultScene();
  const profile = createDefaultStudioProfile();
  const target = { ...profile.quality, profileId: profile.quality.id, profileName: profile.quality.name };
  return {
    scene, scenes: [scene], profile, onSceneChange: vi.fn(), onProfileChange: vi.fn(),
    activeSceneId: scene.id,
    selectedSourceId: scene.sources.find((source) => source.kind === "chat")!.id,
    sceneTransitionSettings: defaultSceneTransitionSettings(),
    sceneTransitionPreview: null,
    snapshot: { platform: "web" as const, state: initialStreamState, health: initialStreamState.health, nativeRuntime: null },
    readiness: createReadinessReport(scene, profile),
    streamSessionEvents: [], streamHealthSamples: [], streamSessionSummaries: [],
    streamSessionSummaryPending: false, streamSessionMicExpected: false, audioLevelSamples: [], streamValidationRuns: [],
    evidencePersistence: createUnavailableEvidencePersistenceSnapshot(),
    operationStatus: null, encoderCompatibility: createUncheckedEncoderCompatibility(profile),
    deviceQualityDiagnosis: { phase: "idle" },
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

vi.mock("react", async original => {
  const react = await original<typeof import("react")>();
  return { ...react, useEffect: vi.fn(), useState: vi.fn(react.useState) };
});
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

const micGuidance = "配信中・処理中はマイク切替できません。緊急時はプライバシー保護を使用してください。";
const hiddenStatus = '<div role="status" aria-live="polite" class="quick-control-status-sr-only">';

const props = () => ({
  profile: createDefaultStudioProfile(), scenes: ["本番", "休憩", "待機", "終了", "予備"].map(name => ({ name, id: name })),
  activeSceneId: "本番", setupLocked: true, sceneSwitchLocked: false, streamStatus: "live" as const,
  onProfileChange: vi.fn(), onSceneSwitch: vi.fn(), onPrivacyShieldActivate: vi.fn()
});

function mockBarState({ setupLocked }: Pick<ReturnType<typeof props>, "setupLocked">, controlLocked: boolean, message = "") {
  const status = { scope: { setupLocked }, message };
  const setStatus = vi.fn((update: unknown) =>
    (typeof update === "function" ? update(status) : update) as typeof status
  );
  vi.mocked(useState)
    .mockReturnValueOnce([controlLocked, vi.fn()])
    .mockReturnValueOnce([status, setStatus]);
  return setStatus;
}

it("renders the collapsed strip following transport in StudioScreen", () => {
  const html = renderToStaticMarkup(createElement(StudioScreen, studioProps() as unknown as Parameters<typeof StudioScreen>[0]));
  expect(html).toMatch(/class="transport-bar"[\s\S]*?class="live-quick-control"/);
  expect(html).toContain('<details class="quick-shortcut-help">');
  const strip = renderToStaticMarkup(createElement(LiveQuickControlBar, props()));
  expect(strip).toContain("シーン4：終了");
  expect(strip).not.toContain("予備");
  expect(strip).not.toContain('aria-keyshortcuts="Alt+B"');
  expect(strip).toContain('aria-pressed="true" aria-label="シーン1：本番"');
});

it("renders setup-lock guidance before any interaction and omits it in standby", () => {
  const live = renderToStaticMarkup(createElement(LiveQuickControlBar, props()));
  expect(live).toMatch(/<button[^>]*data-action="toggle-mic-mute"[^>]* disabled=""/);
  expect(live).toContain(`>${micGuidance}</div>`);
  expect(live).toContain(`${hiddenStatus}</div>`);
  const standby = renderToStaticMarkup(createElement(LiveQuickControlBar, {
    ...props(), setupLocked: false, streamStatus: "idle"
  }));
  expect(standby).toContain(`${hiddenStatus}</div>`);
  expect(standby).not.toContain(micGuidance);
});

it("keeps setup-lock guidance visible alongside visible scene feedback", () => {
  const p = props();
  const sceneFeedback = "シーン切替：休憩";
  mockBarState(p, false, sceneFeedback);
  const switched = renderToStaticMarkup(createElement(LiveQuickControlBar, p));
  expect(switched).toContain(`<div style="flex-basis:100%">${micGuidance}</div>`);
  expect(switched).toContain(`<div role="status" aria-live="polite">${sceneFeedback}</div>`);
});

it("blocks Alt+M during setup lock and preserves privacy shortcuts with both locks active", () => {
  const p = props();
  const addEventListener = vi.fn();
  vi.stubGlobal("window", { addEventListener });
  vi.stubGlobal("document", { querySelector: vi.fn() });

  const render = (controlLocked: boolean, message = "") => {
    const setStatus = mockBarState(p, controlLocked, message);
    const html = renderToStaticMarkup(createElement(LiveQuickControlBar, p));
    return { html, setStatus };
  };

  const { setStatus } = render(false);
  vi.mocked(useEffect).mock.calls.at(-1)![0]();
  const preventDefault = vi.fn();
  addEventListener.mock.lastCall![1]({ key: "m", altKey: true, preventDefault });
  expect(preventDefault).toHaveBeenCalledOnce();
  expect(p.onProfileChange).not.toHaveBeenCalled();
  const { message } = setStatus.mock.results.at(-1)!.value;
  expect(message).toBe(micGuidance);
  const blocked = render(false, message).html;
  expect(blocked).toContain(`${hiddenStatus}${micGuidance}</div>`);
  const visibleMarkup = blocked.replace(`${hiddenStatus}${micGuidance}</div>`, "");
  expect(visibleMarkup).toContain(`<div style="flex-basis:100%">${micGuidance}</div>`);
  expect(visibleMarkup.split(micGuidance)).toHaveLength(2);
  expect(render(true, "クイック操作：ロック中").html)
    .toContain('<div role="status" aria-live="polite">クイック操作：ロック中</div>');
  vi.mocked(useEffect).mock.calls.at(-1)![0]();
  const listener = addEventListener.mock.lastCall![1];
  listener({ key: "Escape", shiftKey: true, target: { tagName: "INPUT" }, preventDefault });
  expect(p.onPrivacyShieldActivate).toHaveBeenCalledOnce();
  listener({ key: "p", altKey: true, preventDefault });
  expect(p.onPrivacyShieldActivate).toHaveBeenCalledTimes(2);
});

it("handles live scenes and soundboard keys, respects dialogs and removes the listener", () => {
  const p = props();
  const board = {
    profile: p.profile.soundboard,
    runtime: normalizeSoundboardRuntimeState({ backend: "mock", capability: { supported: true } }),
    playBgm: vi.fn().mockResolvedValue({ ok: true }), triggerPad: vi.fn().mockResolvedValue({ ok: true })
  };
  const addEventListener = vi.fn(), removeEventListener = vi.fn(), querySelector = vi.fn();
  vi.stubGlobal("window", { addEventListener, removeEventListener });
  vi.stubGlobal("document", { querySelector });
  renderToStaticMarkup(createElement(LiveQuickControlBar, { ...p, soundboard: board as unknown as SoundboardPanelBinding }));
  const cleanup = vi.mocked(useEffect).mock.calls.at(-1)![0]();
  const listener = addEventListener.mock.calls[0][1];
  function press(key: string, tagName = "DIV") {
    const preventDefault = vi.fn();
    listener({ key, altKey: true, target: { tagName }, preventDefault });
    return preventDefault;
  }
  expect(press("m", "INPUT")).not.toHaveBeenCalled();
  press("2");
  expect(p.onSceneSwitch).toHaveBeenCalledWith("休憩");
  press("b");
  press("e");
  expect(board.playBgm).toHaveBeenCalledWith(board.profile.bgm.selectedTrackId);
  expect(board.triggerPad).toHaveBeenCalledWith(board.profile.se.pads[0].id);
  press("p");
  querySelector.mockReturnValue({});
  expect(press("p")).not.toHaveBeenCalled();
  expect(p.onPrivacyShieldActivate).toHaveBeenCalledOnce();
  if (cleanup) cleanup();
  expect(removeEventListener).toHaveBeenCalledWith("keydown", listener);
});

it("consumes refused BGM and SE shortcuts and reports why playback was refused", () => {
  const p = props();
  const playBgm = vi.fn(), triggerPad = vi.fn();
  const board = {
    profile: p.profile.soundboard,
    runtime: normalizeSoundboardRuntimeState({ capability: { supported: false } }),
    playBgm, triggerPad
  };
  const addEventListener = vi.fn();
  vi.stubGlobal("window", { addEventListener });
  vi.stubGlobal("document", { querySelector: vi.fn() });
  const setStatus = mockBarState(p, false);
  renderToStaticMarkup(createElement(LiveQuickControlBar, { ...p, soundboard: board as unknown as SoundboardPanelBinding }));
  vi.mocked(useEffect).mock.calls.at(-1)![0]();
  const listener = addEventListener.mock.lastCall![1];
  for (const key of ["b", "e"]) {
    const preventDefault = vi.fn();
    listener({ key, altKey: true, preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(setStatus.mock.results.at(-1)?.value.message).toBe("この環境では利用できません。");
    setStatus.mockClear();
  }
  expect(playBgm).not.toHaveBeenCalled();
  expect(triggerPad).not.toHaveBeenCalled();
});
