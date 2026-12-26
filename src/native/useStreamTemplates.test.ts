import { act, createElement, StrictMode, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { createDiagnosticRedactionSecrets } from "../domain/diagnosticSecrets";
import { createDefaultStudioProfile } from "../domain/profiles";
import { createDefaultSceneCollection, privacyShieldSceneId } from "../domain/scene";
import { builtInStreamTemplates } from "../domain/streamTemplates";
import { MockSoundboardEngine } from "./MockSoundboardEngine";
import { createSoundboardController } from "./soundboardController";
import { syncStreamTemplateBgm, useStreamTemplates, type StreamTemplatesBinding } from "./useStreamTemplates";

type Options = Parameters<typeof useStreamTemplates>[0];
type Setup = Pick<Options, "profile" | "sceneCollection">;
type Environment = Pick<Options, "streamStatus" | "operationBusy" | "platformApiBusy" | "getSecrets">;

const [chat, game] = builtInStreamTemplates;
let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mountHook() {
  const host = {
    nodeType: 1,
    nodeName: "DIV",
    tagName: "DIV",
    addEventListener() {},
    ownerDocument: { nodeType: 9, addEventListener() {} }
  };
  vi.stubGlobal("window", { HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const mounted = root = createRoot(host as unknown as HTMLElement);
  const initial = { profile: createDefaultStudioProfile(), sceneCollection: createDefaultSceneCollection() };
  let setup: Setup;
  let binding: StreamTemplatesBinding;
  let replaceSetup: (next: Setup) => void;
  let key = 0;
  let environment: Environment = {
    streamStatus: "idle", operationBusy: false, platformApiBusy: false, getSecrets: () => []
  };
  let nativeStatus: Options["streamStatus"] = "idle";
  let operationPending = false;
  const onCommit = vi.fn<Options["commit"]>();

  function Probe(props: Environment) {
    const [configured, setConfigured] = useState(initial);
    setup = configured;
    replaceSetup = setConfigured;
    binding = useStreamTemplates({
      ...configured, ...props,
      getStreamStatus: () => nativeStatus,
      hasPendingOperation: () => operationPending,
      commit(next, previous) {
        onCommit(next, previous);
        setConfigured(next);
      }
    });
    return null;
  }

  function render(changes: Partial<Environment> = {}) {
    environment = { ...environment, ...changes };
    nativeStatus = environment.streamStatus;
    act(() => mounted.render(createElement(StrictMode, null, createElement(Probe, { ...environment, key }))));
    return binding;
  }

  render();
  return {
    render, initial, onCommit,
    binding: () => binding,
    setup: () => setup,
    edit: (changes: Partial<Setup>) => act(() => replaceSetup({ ...setup, ...changes })),
    setNativeStatus: (status: Options["streamStatus"]) => { nativeStatus = status; },
    setOperationPending: (pending: boolean) => { operationPending = pending; },
    remount: () => { key += 1; return render(); }
  };
}

it("undoes only the most recent successful application and restores exact profile and scene references", () => {
  const hook = mountHook();
  const { apply, undo } = hook.binding();
  act(() => apply(chat.id));
  const first = hook.setup();
  expect(first.profile.platformPublishing.title).toBe(chat.title);
  expect(first.sceneCollection.activeSceneId).toBe(chat.preferredSceneId);
  expect(hook.binding().canUndo).toBe(true);

  act(() => apply(game.id));
  expect(hook.setup().profile.platformPublishing.title).toBe(game.title);
  expect(hook.setup().sceneCollection.activeSceneId).toBe(game.preferredSceneId);
  act(() => undo());
  expect(hook.setup().profile).toBe(first.profile);
  expect(hook.setup().sceneCollection).toBe(first.sceneCollection);
  expect(hook.binding().canUndo).toBe(false);
  act(() => undo());
  expect(hook.onCommit).toHaveBeenCalledTimes(3);
});

async function mountPlayingBgm() {
  const hook = mountHook();
  const engine = new MockSoundboardEngine();
  const onProfileChange = vi.fn((profile: Setup["profile"]) => hook.edit({ profile }));
  const soundboard = createSoundboardController({
    engine, getProfile: () => hook.setup().profile, onProfileChange, now: Date.now
  });
  const { profile: original } = hook.initial;
  const originalTrack = original.soundboard.bgm.selectedTrackId;
  expect(game.bgmTrackId).not.toBe(originalTrack);
  expect(await soundboard.sync()).toEqual({ ok: true });
  expect(await soundboard.playBgm(originalTrack)).toEqual({ ok: true });
  hook.onCommit.mockImplementation((next, previous) => syncStreamTemplateBgm(soundboard, next.profile, previous.profile));

  engine.advance(1000);
  return { hook, engine, soundboard, original, originalTrack, onProfileChange };
}

it("switches active BGM on Apply and Undo while preserving the applied profile for Undo", async () => {
  const { hook, engine, soundboard, original, originalTrack, onProfileChange } = await mountPlayingBgm();
  await act(async () => hook.binding().apply(game.id));
  await act(async () => { engine.advance(2000); });
  expect(engine.getState().bgm).toMatchObject({ transport: "playing", trackId: game.bgmTrackId });
  expect(hook.setup().profile).toBe(hook.onCommit.mock.calls[0][0].profile);
  expect(hook.binding().canUndo).toBe(true);

  await act(async () => hook.binding().undo());
  await act(async () => { engine.advance(2000); });
  expect(engine.getState().bgm).toMatchObject({ transport: "playing", trackId: originalTrack });
  expect(hook.setup().profile).toBe(original);
  expect(hook.binding().canUndo).toBe(false);
  expect(onProfileChange).not.toHaveBeenCalled();
  soundboard.dispose();
});

it.each(["mute", "zero volume"])("stops the old BGM on Apply under %s even if restored during fade", async (mode) => {
  const { hook, engine, soundboard } = await mountPlayingBgm();
  const setSilent = (silent: boolean) => {
    if (mode === "mute") soundboard.toggleMute("bgm");
    else soundboard.setVolume("bgm", silent ? 0 : 0.5);
  };
  setSilent(true);
  await soundboard.sync();
  const configure = vi.spyOn(engine, "configure");
  await act(async () => hook.binding().apply(game.id));
  expect(hook.binding().canUndo).toBe(true);
  expect(hook.setup().profile).toBe(hook.onCommit.mock.calls[0][0].profile);
  expect(engine.getState().bgm.transport).toBe("stopping");
  setSilent(false);
  await soundboard.sync();
  expect(configure.mock.calls.at(-1)?.[0].bgm.muted).toBe(true);
  await act(async () => { engine.advance(2000); });
  expect(engine.getState()).toMatchObject({ bgm: { transport: "stopped" }, lastError: null });
  expect(configure.mock.calls.at(-1)?.[0].bgm.muted).toBe(false);
  soundboard.dispose();
});

it("keeps a muted switch stopped through Undo and later unmute", async () => {
  const { hook, engine, soundboard } = await mountPlayingBgm();
  soundboard.toggleMute("bgm");
  await soundboard.sync();
  const before = hook.setup().profile;
  await act(async () => hook.binding().apply(game.id));
  expect(hook.binding().canUndo).toBe(true);
  await act(async () => hook.binding().undo());
  await act(async () => { engine.advance(2000); });
  expect(hook.setup().profile).toBe(before);
  expect(soundboard.getState()).toMatchObject({ bgm: { transport: "stopped" }, lastError: null });
  soundboard.toggleMute("bgm");
  await soundboard.sync();
  expect(engine.getState().bgm.transport).toBe("stopped");
  soundboard.dispose();
});

it.each([false, true])("supersedes a pending track during fade on Apply (immediate Undo: %s)", async (undo) => {
  const { hook, engine, soundboard } = await mountPlayingBgm();
  const play = vi.spyOn(engine, "playBgm");
  const pendingTrack = "bgm-ambient-calm";
  const pending = soundboard.selectBgmTrack(pendingTrack);
  const before = hook.setup().profile;
  expect(engine.getState().bgm.transport).toBe("stopping");
  await act(async () => hook.binding().apply(game.id));
  expect(hook.binding().canUndo).toBe(true);
  expect(hook.setup().profile.soundboard.bgm.selectedTrackId).toBe(game.bgmTrackId);
  if (undo) {
    await act(async () => hook.binding().undo());
    expect(hook.setup().profile).toBe(before);
  }
  await act(async () => {
    engine.advance(2000);
    expect(await pending).toEqual({ ok: false, code: "cancelled" });
  });
  const winner = undo ? pendingTrack : game.bgmTrackId;
  expect(play.mock.calls).toEqual([[winner]]);
  expect(engine.getState().bgm).toMatchObject({ transport: "playing", trackId: winner });
  expect(hook.binding().canUndo).toBe(!undo);
  soundboard.dispose();
});

it("keeps the rollback from a successful apply through an unknown ID and a no-op in the same batch", () => {
  vi.spyOn(Date, "now").mockReturnValue(1_000);
  const hook = mountHook();
  const { apply, undo } = hook.binding();
  act(() => {
    apply(chat.id);
    apply(chat.id);
    apply("missing-template");
  });
  expect(hook.onCommit).toHaveBeenCalledTimes(1);
  expect(hook.binding().canUndo).toBe(true);
  act(() => undo());
  expect(hook.setup().profile).toBe(hook.initial.profile);
  expect(hook.setup().sceneCollection).toBe(hook.initial.sceneCollection);
});

it.each(["profile", "sceneCollection"] as const)("invalidates undo when %s changes independently", (field) => {
  const hook = mountHook();
  const { apply, undo } = hook.binding();
  act(() => apply(chat.id));
  const beforeEdit = hook.setup();
  hook.edit({ [field]: { ...beforeEdit[field] } });
  const edited = hook.setup();
  expect(hook.binding().canUndo).toBe(false);
  act(() => undo());
  expect(hook.setup()).toBe(edited);
  expect(hook.onCommit).toHaveBeenCalledTimes(1);
  hook.edit(beforeEdit);
  expect(hook.binding().canUndo).toBe(false);
});

it("blocks stale apply and undo callbacks with live status and pending operations", () => {
  const hook = mountHook();
  const { apply, undo } = hook.binding();
  act(() => apply(chat.id));
  const applied = hook.setup();
  const tryMutations = () => act(() => { apply(game.id); undo(); });

  for (const status of ["preparing", "live", "reconnecting", "stopping"] as const) {
    hook.setNativeStatus(status);
    tryMutations();
    expect(hook.render({ streamStatus: status }).locked).toBe(true);
    hook.setNativeStatus("idle");
    tryMutations();
    hook.render({ streamStatus: "idle" });
  }
  hook.setOperationPending(true);
  tryMutations();
  hook.setOperationPending(false);
  expect(hook.render({ operationBusy: true }).locked).toBe(true);
  tryMutations();
  expect(hook.render({ operationBusy: false, platformApiBusy: true }).locked).toBe(true);
  tryMutations();
  expect(hook.setup()).toBe(applied);
  expect(hook.onCommit).toHaveBeenCalledTimes(1);

  expect(hook.render({ platformApiBusy: false, streamStatus: "failed" }).locked).toBe(false);
  act(() => undo());
  expect(hook.setup().profile).toBe(hook.initial.profile);
  expect(hook.setup().sceneCollection).toBe(hook.initial.sceneCollection);
});

it.each([
  { id: privacyShieldSceneId, name: "Renamed" },
  { id: "legacy-shield", name: "  pRiVaCy ShIeLd " }
])("locks application for an active Privacy Shield scene identified by $id", ({ id, name }) => {
  const hook = mountHook();
  const { apply } = hook.binding();
  const { sceneCollection } = hook.setup();
  const shield = { ...sceneCollection.scenes[0], id, name };
  hook.edit({ sceneCollection: { ...sceneCollection, scenes: [shield], activeSceneId: id } });
  expect(hook.binding().locked).toBe(true);
  act(() => apply(chat.id));
  expect(hook.onCommit).not.toHaveBeenCalled();
});

it("keeps eight custom templates in memory with unique IDs and only removes custom templates", () => {
  const hook = mountHook();
  const { apply, save, remove } = hook.binding();
  act(() => apply(chat.id));
  act(() => {
    for (let index = 0; index < 8; index += 1) expect(save(`カスタム ${index}`)).toBe(true);
    expect(save("あふれたテンプレート")).toBe(false);
    remove(chat.id);
  });
  const custom = hook.binding().custom;
  expect(custom).toHaveLength(8);
  expect(new Set(custom.map((template) => template.id)).size).toBe(8);
  act(() => {
    remove(custom[0].id);
    expect(save("空いた枠に保存")).toBe(true);
    apply(game.id);
    apply(custom[1].id);
  });
  expect(hook.setup().profile.platformPublishing.title).toBe(chat.title);
  expect(hook.binding().custom).toHaveLength(8);
  expect(hook.binding().custom.some((item) => item.id === custom[0].id)).toBe(false);
  expect(hook.remount()).toMatchObject({ custom: [], canUndo: false });
});

it("reads the latest OAuth diagnostic secrets even from a stale save callback", () => {
  const hook = mountHook();
  const { apply, save } = hook.binding();
  act(() => apply(chat.id));
  let deviceCode = "dummy-fixture-device-original";
  hook.render({ getSecrets: () => createDiagnosticRedactionSecrets({ twitchDeviceOAuthFlow: { deviceCode } }) });
  deviceCode = "dummy-fixture-device-replacement";
  act(() => expect(save(`カスタム ${deviceCode}`)).toBe(false));
  expect(hook.binding().custom).toEqual([]);
  expect(hook.binding().message).not.toContain(deviceCode);
  act(() => expect(save("公開用テンプレート")).toBe(true));
});
