import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { MAX_STREAM_MARKERS } from "../domain/streamMarkers";
import { useStreamMarkers } from "./useStreamMarkers";

type Props = Parameters<typeof useStreamMarkers>[0];
const live = { status: "live", startedAt: 1000, elapsedSeconds: 0 } as const;

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  vi.unstubAllGlobals();
});

function mountHook() {
  // The probe renders null. React only needs a host for delegated event listeners and focus checks.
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
  let result: ReturnType<typeof useStreamMarkers>;
  let key = 0;

  function Probe(props: Props) {
    result = useStreamMarkers(props);
    return null;
  }

  function render(props: Props = live) {
    act(() => mounted.render(createElement(StrictMode, null, createElement(Probe, { ...props, key }))));
    return result;
  }

  return {
    render,
    current: () => result,
    remount: () => { key++; return render(); }
  };
}

it("records only the first press in a batched integer second", () => {
  const hook = mountHook();
  const { add, canAdd } = hook.render({ ...live, elapsedSeconds: 0.75 });
  expect(canAdd).toBe(true);
  act(() => {
    add();
    add("切り抜き", "差し替え");
  });
  expect(hook.current()).toMatchObject({
    markers: [{ elapsedSeconds: 0, category: "見どころ", label: "見どころ" }],
    feedback: "同じ秒のマーカーは登録済みです。",
    chapters: "00:00 見どころ"
  });
});

it("retains markers across non-live states and ignores invalid starts", () => {
  const hook = mountHook();
  const { add } = hook.render({ ...live, elapsedSeconds: 16.8 });
  act(() => add("切り抜き", "旧マーカー"));
  const saved = hook.current();

  for (const status of ["reconnecting", "stopping", "failed", "idle", "preparing"] as const) {
    expect(hook.render({ status, startedAt: status === "idle" ? null : 2000, elapsedSeconds: 30 }).canAdd)
      .toBe(false);
    act(() => add("トラブル", "停止中の入力"));
    expect(hook.current()).toMatchObject({ sessionId: 1000, markers: saved.markers, chapters: saved.chapters });
  }

  for (const startedAt of [null, NaN, Infinity, -Infinity, 0, -1]) {
    expect(hook.render({ ...live, startedAt, elapsedSeconds: 30 }).canAdd).toBe(false);
    act(() => add("トラブル", "無効な入力"));
    expect(hook.current().markers).toBe(saved.markers);
  }

  expect(hook.render({ ...live, elapsedSeconds: 5.6 }).canAdd).toBe(true);
  act(() => add("話題切替", "\t話題\n変更　"));
  expect(hook.current().chapters).toBe("00:00 イントロ\n00:05 話題 変更\n00:16 旧マーカー");

  expect(hook.render({ ...live, startedAt: 2000, elapsedSeconds: 10 })).toMatchObject({
    canAdd: true, sessionId: 2000, markers: [], chapters: "", warnings: [], feedback: ""
  });
  act(() => add("トラブル", "stream_key=sample-private-value"));
  expect(hook.current().markers).toEqual([
    { elapsedSeconds: 10, category: "トラブル", label: "stream_key=[redacted]" }
  ]);
});

it("retains markers after reconnecting with the same start and resets after the clock steps backward", () => {
  const hook = mountHook();
  const initial = { ...live, startedAt: 2000 };
  const { add } = hook.render(initial);
  act(() => add("切り抜き"));
  const savedMarkers = hook.current().markers;

  expect(hook.render({ ...initial, status: "reconnecting" }).canAdd).toBe(false);
  expect(hook.current().markers).toBe(savedMarkers);
  expect(hook.render({ ...initial, elapsedSeconds: 20 }).canAdd).toBe(true);
  expect(hook.current().markers).toBe(savedMarkers);

  expect(hook.render({ status: "idle", startedAt: null, elapsedSeconds: 20 }).canAdd).toBe(false);
  expect(hook.current().markers).toBe(savedMarkers);
  expect(hook.render({ ...live, startedAt: 1999 })).toMatchObject({
    canAdd: true, sessionId: 1999, markers: [], chapters: "", warnings: [], feedback: ""
  });
  act(() => add("話題切替"));
  expect(hook.current().markers).toEqual([
    { elapsedSeconds: 0, category: "話題切替", label: "話題切替" }
  ]);
});

it("blocks invalid elapsed inputs while retaining the previous valid capture", () => {
  const hook = mountHook();
  const { add } = hook.render(live);
  act(() => add());
  for (const elapsedSeconds of [NaN, Infinity, -Infinity, -0.5, Number.MAX_SAFE_INTEGER + 1]) {
    expect(hook.render({ ...live, elapsedSeconds }).canAdd).toBe(false);
    act(() => add("トラブル"));
    expect(hook.current().markers).toEqual([{ elapsedSeconds: 0, category: "見どころ", label: "見どころ" }]);
  }
});

it("gives duplicate feedback at capacity and preserves the first 100 markers", () => {
  const hook = mountHook();
  for (let elapsedSeconds = 0; elapsedSeconds < MAX_STREAM_MARKERS; elapsedSeconds++) {
    const { add } = hook.render({ ...live, elapsedSeconds });
    act(() => add("話題切替"));
  }
  const full = hook.current().markers;
  expect(full.map(marker => marker.elapsedSeconds)).toEqual(Array.from({ length: 100 }, (_, second) => second));

  act(() => hook.current().add("トラブル"));
  expect(hook.current().feedback).toBe("同じ秒のマーカーは登録済みです。");
  const { add, canAdd } = hook.render({ ...live, elapsedSeconds: 100 });
  expect(canAdd).toBe(true);
  act(() => add());
  expect(hook.current().feedback).toBe("マーカーは100件までです。");
  expect(hook.current().markers).toBe(full);
});

it("does not keep markers on remount", () => {
  const hook = mountHook();
  const { add } = hook.render();
  act(() => add());
  expect(hook.current().markers).toHaveLength(1);
  expect(hook.remount()).toMatchObject({ sessionId: 1000, markers: [], chapters: "", feedback: "" });
  act(() => add());
  expect(hook.current().markers).toHaveLength(0);
});
