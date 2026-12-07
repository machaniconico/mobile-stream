import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// R3 acceptance: stale Twitch transport callbacks after identity invalidation.
// Hook-level boundary: onMessages (history/speech are covered by the parent's Playwright run).
// Harness: minimal explicit React hook runtime (no jsdom / renderer), adversarial fake WebSocket.

type Fn = (...args: any[]) => any;

const R = vi.hoisted(() => {
  const same = (a: unknown[] | undefined, b: unknown[] | undefined) =>
    !!a && !!b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const s = { slots: [] as any[], i: 0, dirty: false, dead: true, warnings: [] as string[], render: (() => {}) as () => void };
  const slot = (init: () => any) => {
    const k = s.i++;
    if (!(k in s.slots)) s.slots[k] = init();
    return s.slots[k];
  };
  const update = (st: { v: unknown }, next: unknown) => {
    if (s.dead) return void s.warnings.push("state update after unmount");
    if (!Object.is(next, st.v)) {
      st.v = next;
      s.dirty = true; // queue a render; flushed by act()
    }
  };
  const useReducer = (reducer: Fn, arg: unknown, init?: Fn) => {
    const st = slot(() => {
      const o: any = { v: init ? init(arg) : arg };
      o.dispatch = (a: unknown) => update(o, o.reducer(o.v, a));
      return o;
    });
    st.reducer = reducer;
    return [st.v, st.dispatch];
  };
  const useState = (init: unknown) =>
    useReducer((v: unknown, a: unknown) => (typeof a === "function" ? (a as Fn)(v) : a), undefined, () =>
      typeof init === "function" ? (init as Fn)() : init,
    );
  const effect = (layout: boolean) => (fn: Fn, deps?: unknown[]) => {
    const e = slot(() => ({ kind: "effect", layout, first: true }));
    if (e.first || !deps || !same(e.deps, deps)) Object.assign(e, { fn, deps, first: false, pending: true });
  };
  const useMemo = (f: Fn, deps?: unknown[]) => {
    const m = slot(() => ({ first: true }));
    if (m.first || !deps || !same(m.deps, deps)) Object.assign(m, { v: f(), deps, first: false });
    return m.v;
  };
  const runCleanup = (e: any) => {
    const c = e.cleanup;
    e.cleanup = undefined;
    if (typeof c === "function") c();
  };
  const effectsOf = (layout: boolean) => s.slots.filter((e) => e?.kind === "effect" && e.layout === layout);
  const commit = () => {
    for (const layout of [true, false]) {
      const es = effectsOf(layout).filter((e) => e.pending);
      es.forEach(runCleanup); // all cleanups before any setup, like React
      es.forEach((e) => {
        e.pending = false;
        e.cleanup = e.fn();
      });
    }
  };
  const flush = () => {
    let n = 0;
    while (s.dirty && !s.dead) {
      if (++n > 50) throw new Error("harness: renders did not reach quiescence");
      s.dirty = false;
      s.i = 0;
      s.render();
      commit();
    }
  };
  const react: Record<string, unknown> = {
    useState, useReducer, useMemo,
    useEffect: effect(false), useLayoutEffect: effect(true), useInsertionEffect: effect(true),
    useCallback: (f: Fn, d?: unknown[]) => useMemo(() => f, d),
    useRef: (v: unknown) => slot(() => ({ current: v })),
    useEffectEvent: (f: Fn) => {
      const r = slot(() => {
        const o: any = {};
        o.call = (...a: unknown[]) => o.f(...a);
        return o;
      });
      r.f = f;
      return r.call;
    },
    useId: () => slot(() => `:r${s.i}:`),
    useSyncExternalStore: (sub: Fn, get: Fn) => {
      effect(false)(() => sub(() => { if (!s.dead) s.dirty = true; }), [sub]);
      return get();
    },
    useContext: (c: any) => c?._currentValue,
    createContext: (v: unknown) => ({ _currentValue: v }),
    useTransition: () => [false, (f: Fn) => f()],
    startTransition: (f: Fn) => f(),
    useDeferredValue: (v: unknown) => v,
    useDebugValue: () => {},
    memo: (c: unknown) => c,
    forwardRef: (c: unknown) => c,
    Fragment: "Fragment",
  };
  return {
    react, s, flush,
    mount(render: () => void) {
      Object.assign(s, { slots: [], i: 0, dirty: true, dead: false, warnings: [], render });
      flush();
    },
    invalidate() { s.dirty = true; },
    unmount() {
      if (s.dead) return;
      for (const layout of [true, false]) effectsOf(layout).forEach(runCleanup);
      s.dead = true;
    },
  };
});

vi.mock("react", () => ({ ...R.react, default: R.react }));

import { usePlatformChatConnection } from "../../src/native/usePlatformChatConnection";

const sockets: FakeSocket[] = [];

// Adversarial: close() never emits "close"; handlers remain callable unless the hook detaches them.
class FakeSocket {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
  readonly CONNECTING = 0; readonly OPEN = 1; readonly CLOSING = 2; readonly CLOSED = 3;
  url: string;
  readyState = 0;
  sent: string[] = [];
  closeCalls = 0;
  binaryType = "blob";
  onopen: Fn | null = null; onmessage: Fn | null = null; onerror: Fn | null = null; onclose: Fn | null = null;
  private listeners = new Map<string, Set<Fn>>();
  constructor(url: string) { this.url = String(url); sockets.push(this); }
  send(data: unknown) { this.sent.push(String(data)); }
  close() { this.closeCalls += 1; if (this.readyState < 2) this.readyState = 2; }
  addEventListener(t: string, f: Fn) {
    if (!this.listeners.has(t)) this.listeners.set(t, new Set());
    this.listeners.get(t)!.add(f);
  }
  removeEventListener(t: string, f: Fn) { this.listeners.get(t)?.delete(f); }
  private emit(type: string, extra: object = {}) {
    const ev = { type, target: this, currentTarget: this, ...extra };
    (this as any)[`on${type}`]?.call(this, ev);
    for (const f of [...(this.listeners.get(type) ?? [])]) f.call(this, ev);
  }
  fireOpen() { if (this.readyState === 0) this.readyState = 1; this.emit("open"); }
  fireLines(...lines: string[]) { this.emit("message", { data: lines.map((l) => `${l}\r\n`).join("") }); }
  fireError() { this.emit("error"); }
  fireClose(code = 1006) { this.readyState = 3; this.emit("close", { code, reason: "", wasClean: code === 1000 }); }
}

const AUTH = { youtubeAccessToken: "", twitchOauthToken: "fixture-local", twitchLogin: "fixture" };
const WELCOME = ":tmi.twitch.tv 001 fixture :Welcome";
const PING = "PING :tmi.twitch.tv";
const privmsg = (ch: string, text = "hello") => `:u!u@u.tmi.twitch.tv PRIVMSG #${ch} :${text}`;
const ingested: unknown[] = [];
const onMessages = vi.fn((m: unknown) => { ingested.push(...(Array.isArray(m) ? m : [m])); });
const onDecision = vi.fn();
type Opts = { channel?: string; streamActive?: boolean; maxAttempts?: number };
let current: unknown;
let out: any;

const props = (o: Opts = {}) => ({
  settings: { enabled: true, platform: "twitch", youtubeLiveChatId: "", twitchChannel: o.channel ?? "a" },
  auth: AUTH,
  onMessages,
  autoReconnect: {
    enabled: true, streamActive: o.streamActive ?? true, chatReaderEnabled: true,
    policy: { baseDelayMs: 1000, maxDelayMs: 1000, maxAttempts: o.maxAttempts ?? 1 }, onDecision,
  },
});
const act = async (fn?: () => unknown) => {
  const r = fn?.();
  if (r && typeof (r as Promise<unknown>).then === "function") (r as Promise<unknown>).catch(() => {});
  for (let k = 0; k < 20; k++) { R.flush(); await Promise.resolve(); }
  R.flush();
};
const render = async (o: Opts = {}) => {
  current = props(o);
  R.mount(() => { out = usePlatformChatConnection(current as never); });
  await act();
};
const rerender = async (o: Opts) => { current = props(o); await act(() => R.invalidate()); };
const advance = (ms = 5000) => act(() => vi.advanceTimersByTime(ms)); // timer callbacks, then drain renders
const status = () => JSON.parse(JSON.stringify(out.connection));
const speaks = () => onMessages.mock.calls.filter(([m]) => !Array.isArray(m) || m.length > 0).length;
const pongs = (ws: FakeSocket) => ws.sent.filter((f) => f.trim() === "PONG :tmi.twitch.tv").length;
const adoptNext = async (before: number) => {
  if (sockets.length === before) await act(() => out.connect());
  expect(sockets.length, "exactly one adopted socket").toBe(before + 1);
  return sockets[before];
};
const startA = async (o: Opts = {}) => { await render(o); return adoptNext(0); };
const healthy = async (ws: FakeSocket) => {
  await act(() => ws.fireOpen());
  await act(() => ws.fireLines(WELCOME));
  expect(out.connection.phase).toBe("connected");
};
const snapshot = (ws: FakeSocket) => ({ status: status(), sockets: sockets.length, sent: ws.sent.length, entries: ingested.length, speaks: speaks() });
const expectInert = (ws: FakeSocket, snap: ReturnType<typeof snapshot>) => {
  expect(ingested.length - snap.entries, "history delta").toBe(0);
  expect(speaks() - snap.speaks, "speak delta").toBe(0);
  expect(status(), "status unchanged").toEqual(snap.status);
  expect(sockets.length, "socket count").toBe(snap.sockets);
  expect(ws.sent.slice(snap.sent), "frames on invalidated socket").toEqual([]);
};
const failThenSwitch = async () => {
  const ws0 = await startA();
  await healthy(ws0);
  await act(() => ws0.fireError()); // error, no close
  expect(String(out.connection.phase)).toMatch(/fail|error/i);
  await rerender({ channel: "b" });
  return ws0;
};

beforeEach(() => {
  sockets.length = 0;
  ingested.length = 0;
  onMessages.mockClear();
  onDecision.mockReset();
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("network disabled in test"); }));
  if (!("window" in globalThis)) vi.stubGlobal("window", globalThis);
});
afterEach(() => {
  R.unmount();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("R3 confirmed red fixture", () => {
  it("R3-R1 stale_privmsg_after_error_then_channel_switch_is_dropped", async () => {
    const ws0 = await failThenSwitch();
    const snap = snapshot(ws0);
    await act(() => ws0.fireLines(privmsg("a")));
    expectInert(ws0, snap);
  });
});

describe("R3 speculative cases (classify on baseline)", () => {
  it("R3-S1 stale_close_after_switch_does_not_change_status_or_schedule_retry", async () => {
    const ws0 = await failThenSwitch();
    await advance(); // isolate: timers from the original failure belong to S4, not to the stale close
    const snap = snapshot(ws0);
    await act(() => ws0.fireClose(1006));
    await advance();
    expectInert(ws0, snap);
  });

  it("R3-S2 stale_error_does_not_fail_healthy_successor", async () => {
    const ws0 = await startA();
    await healthy(ws0);
    await rerender({ channel: "b" });
    const ws1 = await adoptNext(1);
    await healthy(ws1);
    const snap = snapshot(ws0);
    await act(() => ws0.fireError());
    await act(() => ws0.fireClose(1006));
    await advance();
    expect(out.connection.phase).toBe("connected");
    expect(ws1.closeCalls).toBe(0);
    expectInert(ws0, snap);
  });

  it("R3-S3 stale_open_while_connecting_does_not_join_or_mark_connected", async () => {
    const ws0 = await startA();
    await rerender({ channel: "b" });
    const snap = snapshot(ws0);
    await act(() => ws0.fireOpen());
    expect(ws0.sent, "no PASS/NICK/JOIN on invalidated socket").toEqual([]);
    expectInert(ws0, snap);
  });

  it("R3-S4 pending_retry_timer_for_old_identity_is_cancelled_on_switch", async () => {
    const ws0 = await startA();
    await healthy(ws0);
    await act(() => ws0.fireError());
    await act(() => ws0.fireClose(1006)); // eligible failure: retry pending (see G5)
    expect(sockets.length).toBe(1);
    await rerender({ channel: "b" });
    await advance();
    expect(sockets.length, "zero new sockets (neither A retry nor B) until explicit connect").toBe(1);
  });

  it("R3-S5 stale_ping_gets_no_pong", async () => {
    const ws0 = await failThenSwitch();
    const snap = snapshot(ws0);
    await act(() => ws0.fireLines(PING));
    expect(pongs(ws0)).toBe(0);
    expectInert(ws0, snap);
  });

  it("R3-S6 same_channel_readopted_rejects_previous_attempt_socket", async () => {
    const ws0 = await startA();
    await healthy(ws0);
    await act(() => ws0.fireError());
    await rerender({ channel: "b" });
    await rerender({ channel: "a" });
    const wsN = await adoptNext(1);
    await healthy(wsN);
    const base = ingested.length;
    const sp = speaks();
    await act(() => ws0.fireLines(privmsg("a", "stale-from-ws0")));
    await act(() => wsN.fireLines(privmsg("a", "fresh-from-wsN")));
    const fresh = JSON.stringify(ingested.slice(base));
    expect(ingested.length - base).toBe(1);
    expect(speaks() - sp).toBe(1);
    expect(fresh).toContain("fresh-from-wsN");
    expect(fresh).not.toContain("stale-from-ws0");
  });

  it("R3-S7 stale_privmsg_after_error_then_explicit_disconnect_is_dropped", async () => {
    const ws0 = await startA();
    await healthy(ws0);
    await act(() => ws0.fireError());
    await act(() => out.disconnect());
    expect(out.connection.phase).not.toBe("connected");
    const snap = snapshot(ws0);
    await act(() => ws0.fireLines(privmsg("a")));
    expectInert(ws0, snap);
  });

  it("R3-S8 stale_events_after_unmount_are_inert", async () => {
    const ws0 = await startA();
    await healthy(ws0);
    await act(() => ws0.fireError());
    R.unmount();
    const snap = { sockets: sockets.length, entries: ingested.length, speaks: speaks() };
    await act(() => { ws0.fireLines(privmsg("a")); ws0.fireError(); ws0.fireClose(1006); });
    await advance();
    expect(ingested.length - snap.entries).toBe(0);
    expect(speaks() - snap.speaks).toBe(0);
    expect(sockets.length).toBe(snap.sockets);
    expect(R.s.warnings).toEqual([]);
  });

  it("R3-S9 queued_burst_from_stale_socket_is_dropped", async () => {
    const ws0 = await failThenSwitch();
    await advance(); // isolate pre-existing timers (S4)
    const snap = snapshot(ws0);
    await act(() => {
      ws0.fireLines(privmsg("a"));
      ws0.fireLines(PING);
      ws0.fireLines(privmsg("a"));
      ws0.fireClose(1006);
    });
    await advance();
    expect(pongs(ws0)).toBe(0);
    expectInert(ws0, snap);
  });

  it("R3-S10 superseded_attempt_cannot_trigger_second_retry", async () => {
    const ws0 = await startA({ maxAttempts: 3 });
    await healthy(ws0);
    await act(() => ws0.fireError());
    await act(() => ws0.fireClose(1006));
    await advance(1500);
    expect(sockets.length).toBe(2);
    const ws1 = sockets[1];
    await healthy(ws1);
    const snap = snapshot(ws0);
    await act(() => ws0.fireError());
    await act(() => ws0.fireClose(1006));
    await advance();
    expectInert(ws0, snap);
    expect(ws1.closeCalls).toBe(0);
    await act(() => ws1.fireLines(privmsg("a")));
    expect(ingested.length - snap.entries).toBe(1);
  });
});

describe("R3 preserved-green controls", () => {
  it("R3-G1 healthy_privmsg_ingested_and_spoken_once", async () => {
    const ws0 = await startA();
    await healthy(ws0);
    await act(() => ws0.fireLines(privmsg("a")));
    expect(ingested.length).toBe(1);
    expect(speaks()).toBe(1);
  });

  it("R3-G2 healthy_ping_answered_with_single_pong_on_current_socket", async () => {
    const ws0 = await startA();
    await healthy(ws0);
    await act(() => ws0.fireLines(PING));
    expect(pongs(ws0)).toBe(1);
    expect(ingested.length).toBe(0);
  });

  it("R3-G3 explicit_disconnect_closes_and_does_not_retry", async () => {
    const ws0 = await startA();
    await healthy(ws0);
    await act(() => out.disconnect());
    await advance();
    expect(ws0.closeCalls).toBe(1);
    expect(sockets.length).toBe(1);
  });

  it("R3-G4 explicit_connect_after_failure_opens_exactly_one_socket", async () => {
    const ws0 = await startA();
    await healthy(ws0);
    await act(() => ws0.fireError());
    await act(() => out.connect());
    expect(sockets.length).toBe(2);
    await healthy(sockets[1]);
    await act(() => sockets[1].fireLines(privmsg("a")));
    expect(ingested.length).toBe(1);
  });

  it("R3-G5 eligible_failure_auto_reconnects_same_identity_once", async () => {
    const ws0 = await startA();
    await healthy(ws0);
    await act(() => ws0.fireError());
    await act(() => ws0.fireClose(1006));
    await advance(1500);
    expect(sockets.length).toBe(2);
    await healthy(sockets[1]);
    await act(() => sockets[1].fireLines(privmsg("a")));
    expect(ingested.length).toBe(1);
  });

  it("R3-G6 successor_channel_ingests_after_switch", async () => {
    await failThenSwitch();
    const wsB = await adoptNext(1);
    await healthy(wsB);
    await act(() => wsB.fireLines(privmsg("b")));
    await act(() => wsB.fireLines(PING));
    expect(ingested.length).toBe(1);
    expect(speaks()).toBe(1);
    expect(pongs(wsB)).toBe(1);
  });

  it("R3-C1 errored_current_attempt_message_behavior_is_pinned (non-gating characterization)", async () => {
    const ws0 = await startA();
    await healthy(ws0);
    await act(() => ws0.fireError());
    await act(() => ws0.fireLines(privmsg("a")));
    expect([0, 1]).toContain(ingested.length);
    console.info(`[R3-C1] errored current attempt ingested ${ingested.length} entries`);
  });
});
