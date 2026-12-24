import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { WebSoundboardEngine } from "../app/WebSoundboardEngine";
import { createDefaultStudioProfile } from "../domain/profiles";
import { normalizeSoundboardProfile } from "../domain/soundboard";
import { SoundboardPanel } from "../screens/SoundboardPanel";
import { MockSoundboardEngine } from "./MockSoundboardEngine";
import { createSoundboardEngineConfig } from "./SoundboardEngine";
import { createSoundboardController } from "./soundboardController";
import type { SoundboardPanelBinding } from "./useSoundboardController";

const A = "bgm-lofi-drift", B = "bgm-chip-hop", C = "bgm-ambient-calm";
const pad = "pad-se-applause";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function fakeWebAudio() {
  vi.useFakeTimers();
  let time = 0;
  const source = { loop: false, connect() {}, start() {}, stop: vi.fn() };
  vi.stubGlobal("AudioContext", class {
    state = "running";
    get currentTime() { return time; }
    createBufferSource() { return source; }
    createBuffer(_: number, length: number, rate: number) {
      return { duration: length / rate, getChannelData: () => new Float32Array(length) };
    }
    createGain() {
      return { connect() {}, gain: { value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} } };
    }
    async close() {}
  });
  return { source, setTime: (value: number) => { time = value; } };
}

it.each([false, true])("loop off finishes at the second lap boundary (tick before configure: %s)", async (tick) => {
  const { source, setTime } = fakeWebAudio();
  const engine = new WebSoundboardEngine();
  const config = createSoundboardEngineConfig(createDefaultStudioProfile(), 1, 0);
  await engine.configure(config);
  await engine.prepareClip({ kind: "builtin", clipId: A });
  expect(await engine.playBgm(A)).toEqual({ ok: true });
  setTime(26);
  if (tick) vi.advanceTimersByTime(32);
  await engine.configure({ ...config, revision: 2, bgm: { ...config.bgm, loop: false } });
  expect(source.loop).toBe(false);
  setTime(27);
  vi.advanceTimersByTime(32);
  expect(engine.getState().bgm).toMatchObject({ transport: "playing", positionMs: 3000 });
  expect(source.stop).not.toHaveBeenCalled();
  setTime(48);
  vi.advanceTimersByTime(32);
  expect(engine.getState().bgm).toMatchObject({ transport: "stopped", lastStopReason: "ended" });
  engine.dispose();
});

it("loop playback survives rounding at the lap boundary", async () => {
  const { source, setTime } = fakeWebAudio();
  class TestEngine extends WebSoundboardEngine {
    constructor() {
      super();
      this.register(A, { pcm: new Int16Array(72003), sampleRate: 48000, channels: 1 });
    }
  }
  const engine = new TestEngine();
  try {
    const config = createSoundboardEngineConfig(createDefaultStudioProfile(), 1, 0);
    await engine.configure({ ...config, bgm: { ...config.bgm, loop: true } });
    expect(await engine.playBgm(A)).toEqual({ ok: true });
    expect(source.loop).toBe(true);
    setTime(72003 / 48000 - Number.EPSILON);
    vi.advanceTimersByTime(32);
    expect(engine.getState().bgm).toMatchObject({ transport: "playing", positionMs: 0, lastStopReason: null });
    expect(source.stop).not.toHaveBeenCalled();
  } finally {
    engine.dispose();
  }
});

async function rig(profile = createDefaultStudioProfile()) {
  const engine = new MockSoundboardEngine();
  const now = vi.fn(() => 1000);
  const controller = createSoundboardController({
    engine, now, getProfile: () => profile, onProfileChange: (next) => { profile = next; }
  });
  await controller.sync();
  for (const id of [A, B, C]) engine.injectClip(id, new Int16Array(48000), 48000, 1);
  await controller.playBgm(A);
  engine.advance(1000);
  return { engine, controller, now, selected: () => profile.soundboard.bgm.selectedTrackId };
}

it.each([false, true])("user stop prevents autoplay during fade (pending switch: %s)", async (switching) => {
  const { engine, controller, selected } = await rig();
  const pending = switching && controller.selectBgmTrack(B);
  await controller.stopBgm();
  expect(engine.getState().bgm.transport).toBe("stopping");
  const selection = controller.selectBgmTrack(C);
  engine.advance(1300);
  await Promise.all([pending, selection]);
  expect(selected()).toBe(C);
  expect(engine.getState().bgm.transport).toBe("stopped");
});

it("A → B → C only starts C after the fade", async () => {
  const { engine, controller } = await rig();
  const play = vi.spyOn(engine, "playBgm");
  const b = controller.selectBgmTrack(B);
  const c = controller.selectBgmTrack(C);
  expect(play).not.toHaveBeenCalled();
  engine.advance(1300);
  await Promise.all([b, c]);
  expect(play.mock.calls).toEqual([[C]]);
  expect(engine.getState().bgm).toMatchObject({ transport: "playing", trackId: C });
});

it("deleting the pending user track cancels the switch during fade-out", async () => {
  const id = "sb-bgm-u1";
  const profile = createDefaultStudioProfile();
  profile.soundboard.bgm.userTracks.push({
    id, label: "User track", durationMs: 1000, sampleRate: 48000, channels: 1, byteLength: 96000, checksum: "0123abcd"
  });
  const { engine, controller } = await rig(profile);
  engine.injectClip(id, new Int16Array(48000), 48000, 1);
  const selection = controller.selectBgmTrack(id);
  expect(controller.getState().bgm).toMatchObject({ transport: "stopping", trackId: A });
  expect(await controller.removeUserTrack(id)).toEqual({ ok: true });
  engine.advance(1300);
  await selection;
  expect(controller.getState()).toMatchObject({ bgm: { transport: "stopped" }, lastError: null });
});

it("paused selection leaves playback paused until explicit resume", async () => {
  const { engine, controller, selected } = await rig();
  await controller.pauseBgm();
  engine.advance(20);
  await controller.selectBgmTrack(B);
  expect(selected()).toBe(B);
  expect(engine.getState().bgm.transport).toBe("paused");
  await controller.resumeBgm();
  expect(engine.getState().bgm.trackId).toBe(B);
});

it("accepts a clock rollback and guards the next 79 ms", async () => {
  const { engine, controller, now } = await rig();
  const trigger = vi.spyOn(engine, "triggerPad");
  for (const t of [1000, 900, 979, 980]) {
    now.mockReturnValue(t);
    await controller.triggerPad(pad);
  }
  expect(trigger).toHaveBeenCalledTimes(3);
});

// Inspect the actual handlers and attach a focus spy to the summary ref without a browser DOM.
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useId: () => "s9",
  useState: (initial: number) => [initial, vi.fn()],
  useRef: () => ({ current: null })
}));

function panel() {
  const runtime = new MockSoundboardEngine().getState();
  const profile = createDefaultStudioProfile().soundboard;
  const actions = { resumeBgm: vi.fn(), removeUserTrack: vi.fn(), removeUserPad: vi.fn() };
  const render = () => SoundboardPanel({
    soundboard: { profile, runtime, ...actions } as unknown as SoundboardPanelBinding,
    streamStatus: "idle", setupLocked: false
  });
  return { profile, runtime, render, actions };
}

type Props = {
  children?: ReactNode; className?: string; disabled?: boolean; "aria-disabled"?: boolean;
  "aria-describedby"?: string; onClick?: () => void; ref?: { current: { focus(): void } | null };
};
function elements(node: ReactNode, tag: string): Props[] {
  const result: Props[] = [];
  Children.forEach(node, (child) => {
    if (!isValidElement<Props>(child)) return;
    if (child.type === tag) result.push(child.props);
    result.push(...elements(child.props.children, tag));
  });
  return result;
}

it("muted pause keeps the resume button focusable and inert", () => {
  const { profile, runtime, render, actions } = panel();
  profile.bgm.muted = true;
  const play = () => elements(render(), "button").find((p) => p.className === "sb-play")!;
  runtime.bgm.transport = "playing";
  expect(play()["aria-disabled"]).toBeFalsy();
  runtime.bgm.transport = "paused";
  const resume = play();
  expect(resume["aria-disabled"]).toBe(true);
  expect(resume["aria-describedby"]).toBeTruthy();
  expect(resume.disabled).toBeFalsy();
  resume.onClick!();
  expect(actions.resumeBgm).not.toHaveBeenCalled();
  runtime.capability.auditionWhenIdle = false;
  const buttons = elements(render(), "button").filter((p) => p["aria-disabled"]);
  expect(buttons.length).toBeGreaterThanOrEqual(12);
  for (const button of buttons) {
    expect(button.disabled).toBeFalsy();
    expect(button["aria-describedby"]).toBeTruthy();
    button.onClick!();
  }
});

it("confirmed track and pad deletion return focus to the edit summary", async () => {
  const { profile, render, actions } = panel();
  const clip = (id: string) => ({
    id, label: "sample", durationMs: id.startsWith("sb-bgm") ? 5000 : 500, sampleRate: 48000, channels: 1, byteLength: 48000, checksum: "0123abcd"
  });
  Object.assign(profile, normalizeSoundboardProfile({
    bgm: { userTracks: [clip("sb-bgm-demo")] },
    se: { pads: [{ id: "pad-user-demo", label: "demo", volume: 1, source: { kind: "user", clip: clip("sb-se-demo") } }] }
  }));
  vi.stubGlobal("window", { confirm: () => true });
  const tree = render(), focus = vi.fn();
  const summary = elements(tree, "summary")[0];
  expect(summary.ref).toBeDefined();
  summary.ref!.current = { focus };
  const deletes = elements(tree, "button").filter((p) => Children.toArray(p.children).join("").endsWith("削除"));
  expect(deletes).toHaveLength(2);
  for (const button of deletes) await button.onClick!();
  expect(actions.removeUserTrack).toHaveBeenCalledWith("sb-bgm-demo");
  expect(actions.removeUserPad).toHaveBeenCalledWith("pad-user-demo");
  expect(focus).toHaveBeenCalledTimes(2);
});

it("status announces active SE alongside BGM unless a notice takes priority", () => {
  const { profile, runtime, render } = panel();
  const status = () => renderToStaticMarkup(render()).match(/role="status"[^>]*>([^<]*)</)?.[1];
  runtime.se.activePadIds = [pad];
  expect(status()).toMatch(/BGM.*SE 再生中: 拍手/);
  profile.bgm.muted = profile.se.muted = true;
  runtime.bgm.lastStopReason = "privacy-shield";
  expect(status()).toContain("Privacy Shield");
  expect(status()).not.toContain("SE 再生中");
});
