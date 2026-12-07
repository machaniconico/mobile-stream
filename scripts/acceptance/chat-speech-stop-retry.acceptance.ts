// scripts/acceptance/chat-speech-stop-retry.acceptance.ts
// R3 acceptance: operator retry of failed readout stop (authored blind to implementation).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useChatSpeechQueue } from '../../src/native/ChatSpeechEngine';
import {
  clearChatReaderSession,
  createChatMessage,
  createDefaultChatReaderState,
  enqueueChatMessage,
  updateChatReaderSettings,
} from '../../src/domain/chatReader';

// Minimal explicit-render hooks harness: updates only mark dirty; render/commit happen when the test says so.
const R = vi.hoisted(() => {
  type Fn = (...a: any[]) => any;
  const r = { slots: [] as any[], i: 0, dirty: false, fx: [] as any[] };
  const same = (a?: unknown[], b?: unknown[]) =>
    !!a && !!b && a.length === b.length && a.every((v, k) => Object.is(v, b[k]));
  const effect = (layout: boolean) => (fn: Fn, deps?: unknown[]) => {
    const slot = r.i++;
    if (!same(r.slots[slot]?.deps, deps)) r.fx.push({ layout, slot, fn, deps });
  };
  const hooks = {
    useRef: (current: unknown) => {
      const s = r.i++;
      return (r.slots[s] ??= { current });
    },
    useState: (init: unknown) => {
      const s = r.i++;
      if (!r.slots[s]) {
        const box: any = { v: typeof init === 'function' ? (init as Fn)() : init };
        box.set = (u: unknown) => {
          box.v = typeof u === 'function' ? (u as Fn)(box.v) : u;
          r.dirty = true;
        };
        r.slots[s] = box;
      }
      return [r.slots[s].v, r.slots[s].set];
    },
    useCallback: (fn: Fn, deps?: unknown[]) => {
      const s = r.i++;
      if (!same(r.slots[s]?.deps, deps)) r.slots[s] = { fn, deps };
      return r.slots[s].fn;
    },
    useLayoutEffect: effect(true),
    useEffect: effect(false),
  };
  // Commit: all layout cleanups, layout mounts, then passive cleanups, passive mounts (declaration order).
  const commit = () => {
    const fx = r.fx.splice(0);
    for (const layout of [true, false]) {
      const batch = fx.filter((e) => e.layout === layout);
      for (const e of batch) {
        const c = r.slots[e.slot]?.cleanup;
        if (typeof c === 'function') c();
      }
      for (const e of batch) r.slots[e.slot] = { deps: e.deps, cleanup: e.fn() };
    }
  };
  return { r, hooks, commit };
});
vi.mock('react', () => ({ ...R.hooks, default: R.hooks }));

type State = ReturnType<typeof createDefaultChatReaderState>;
type D = { promise: Promise<void>; resolve: () => void; reject: (e: unknown) => void };
const deferred = (): D => {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((a, b) => ((resolve = a), (reject = b)));
  return { promise, resolve, reject };
};
const msg = (id: string, author: string, body: string) => ({
  ...createChatMessage({ id, author, body, receivedAt: 1_700_000_000_000 }),
  id,
});
const A = msg('a', 'ana', 'secret alpha');
const B = msg('b', 'bo', 'secret bravo');
const C = msg('c', 'cy', 'secret charlie');
const D_ = msg('d', 'di', 'secret delta');

function mount() {
  R.r.slots = [];
  R.r.fx = [];
  R.r.dirty = false;
  const playing = new Set<string>(); // audio the fake engine still considers active
  const speaks: Array<{ req: any; d: D }> = [];
  const stops: D[] = [];
  const events: any[] = [];
  const engine = {
    speak: (req: any) => {
      const d = deferred();
      speaks.push({ req, d });
      playing.add(req.messageId);
      return d.promise;
    },
    stop: () => {
      const d = deferred();
      stops.push(d);
      return d.promise.then(() => playing.clear());
    },
  };
  const opts = { onSpeechEvent: (e: unknown) => void events.push(e) };
  const setState = (u: State | ((s: State) => State)) => {
    h.state = typeof u === 'function' ? u(h.state) : u;
    R.r.dirty = true;
  };
  const h = {
    state: createDefaultChatReaderState() as State,
    api: undefined as unknown as ReturnType<typeof useChatSpeechQueue>,
    speaks, stops, events, playing,
    ids: () => speaks.map((s) => s.req.messageId),
    render() {
      R.r.i = 0;
      R.r.dirty = false;
      h.api = useChatSpeechQueue(h.state, setState, engine as any, opts);
      R.commit();
    },
    async flush() {
      for (let n = 0; n < 30; n++) {
        await Promise.resolve();
        if (R.r.dirty) h.render();
      }
    },
    async set(f: (s: State) => State) {
      h.state = f(h.state);
      h.render();
      await h.flush();
    },
    unmount() {
      for (const slot of R.r.slots) slot?.cleanup?.();
      R.r.dirty = false;
    },
  };
  h.render();
  return h;
}
type H = ReturnType<typeof mount>;

async function speaking(m: typeof A) {
  const h = mount();
  await h.set((s) => enqueueChatMessage(s, m));
  expect(h.ids()).toEqual([m.id]);
  return h;
}
async function stopAndReject(h: H) {
  const n = h.stops.length;
  const p = h.api.cancelSpeech();
  await h.flush();
  expect(h.stops).toHaveLength(n + 1);
  h.stops[n].reject(new Error('native stop failed'));
  await h.flush();
  await p;
}

let warn: ReturnType<typeof vi.spyOn>;
const unhandled: unknown[] = [];
const onUnhandled = (e: unknown) => void unhandled.push(e);
beforeEach(() => {
  unhandled.length = 0;
  process.on('unhandledRejection', onUnhandled);
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  process.off('unhandledRejection', onUnhandled);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('R3 operator retry of failed readout stop', () => {
  const ops: Record<string, (s: State) => State> = {
    Clear: clearChatReaderSession,
    Shield: (s) => s,
    OFF: (s) => updateChatReaderSettings(s, { enabled: false }),
  };

  it('surfaces a stalled initial stop without starting queued readout', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const h = await speaking(A);
    const stop = h.api.cancelSpeech();
    await h.set((s) => enqueueChatMessage(s, B));

    try {
      await vi.advanceTimersByTimeAsync(10_000);
      await h.flush();
      expect(h.stops).toHaveLength(1);
      expect(h.ids()).toEqual(['a']);
      expect(h.api.stopStatus).not.toBe('idle');
    } finally {
      h.stops[0].resolve();
      await stop;
      await h.flush();
    }
  });

  it('exposes operator status only after a rejection and during its retry', async () => {
    const h = await speaking(A);
    expect(h.api.stopStatus).toBe('idle');
    await stopAndReject(h);
    expect(h.api.stopStatus).toBe('unconfirmed');

    const retry = h.api.cancelSpeech();
    await h.flush();
    expect(h.api.stopStatus).toBe('retrying');
    h.stops[1].resolve();
    await retry;
    await h.flush();
    expect(h.api.stopStatus).toBe('idle');
    expect(h.state.history).toContain(A);
  });

  it.each(['Clear', 'Shield', 'OFF'])('retries engine stop on explicit operator stop after rejection (%s)', async (op) => {
    const h = await speaking(A);
    await stopAndReject(h);
    expect(h.playing.has('a')).toBe(true);
    const retry = h.api.cancelSpeech(); // no active invocation: debt alone must drive the retry
    await h.flush();
    expect(h.stops).toHaveLength(2);
    await h.set(ops[op]); // OFF: resulting layout fallback must coalesce
    await h.set((s) => enqueueChatMessage(updateChatReaderSettings(s, { enabled: true }), B));
    expect(h.stops).toHaveLength(2);
    expect(h.ids()).toEqual(['a']); // gate held
    h.stops[1].resolve();
    await h.flush();
    await retry;
    expect(h.playing.has('a')).toBe(false);
    expect(h.ids()).toEqual(['a', 'b']); // gate released
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('does not repeat stop automatically or when idle after success', async () => {
    const a = await speaking(A);
    await stopAndReject(a);
    await a.set((s) => updateChatReaderSettings(s, { enabled: false }));
    await a.set(clearChatReaderSession);
    a.render();
    await a.flush();
    expect(a.stops).toHaveLength(1);

    const b = await speaking(A);
    const p = b.api.cancelSpeech();
    await b.flush();
    b.stops[0].resolve();
    await b.flush();
    await p;
    await b.api.cancelSpeech(); // Shield
    const clear = b.api.cancelSpeech();
    await b.set(clearChatReaderSession);
    await clear;
    expect(b.stops).toHaveLength(1);
    expect(b.ids()).toEqual(['a']);
  });

  it('coalesces stops onto a pending stop', async () => {
    const h = await speaking(A);
    const calls = [h.api.cancelSpeech(), h.api.cancelSpeech(), h.api.cancelSpeech()];
    await h.set((s) => updateChatReaderSettings(s, { enabled: false })); // layout fallback while pending
    expect(h.stops).toHaveLength(1);
    const settled = [false, false, false];
    calls.forEach((p, i) => void p.then(() => (settled[i] = true)));
    await h.flush();
    expect(settled).toEqual([false, false, false]);
    h.stops[0].reject(new Error('native stop failed'));
    await h.flush();
    expect(settled).toEqual([true, true, true]);
    await Promise.all(calls);
    expect(h.stops).toHaveLength(1); // no automatic follow-up
    expect(warn).toHaveBeenCalledTimes(1);
    const last = h.api.cancelSpeech();
    await h.flush();
    expect(h.stops).toHaveLength(2);
    h.stops[1].resolve();
    await last;
  });

  it('retry rejection stays recoverable', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval'] });
    const h = await speaking(A);
    await stopAndReject(h); // stop #1
    await h.set((s) => enqueueChatMessage(s, B));
    expect(h.ids()).toEqual(['a', 'b']); // gate released after #1
    const clear = h.api.cancelSpeech();
    await h.flush();
    expect(h.stops).toHaveLength(2);
    await h.set(clearChatReaderSession);
    h.stops[1].reject(new Error('native stop failed')); // stop #2
    await h.flush();
    await clear;
    await h.set((s) => enqueueChatMessage(s, C));
    expect(h.ids()).toEqual(['a', 'b', 'c']); // gate released after #2
    const shield = h.api.cancelSpeech();
    await h.flush();
    expect(h.stops).toHaveLength(3);
    h.stops[2].resolve(); // stop #3
    await h.flush();
    await shield;
    expect(h.playing.size).toBe(0);
    await h.set((s) => enqueueChatMessage(s, D_));
    expect(h.ids()).toEqual(['a', 'b', 'c', 'd']); // gate released after #3
    expect(h.stops).toHaveLength(3);
    expect(warn).toHaveBeenCalledTimes(2);
    const logged = warn.mock.calls
      .flat()
      .map((x) => (x instanceof Error ? x.message : typeof x === 'string' ? x : JSON.stringify(x)))
      .join('\n');
    for (const body of ['secret alpha', 'secret bravo', 'secret charlie']) expect(logged).not.toContain(body);
    expect(vi.getTimerCount()).toBe(0);
    await new Promise((r) => setImmediate(r));
    expect(unhandled).toEqual([]);
  });

  it('explicit stop with newer token active stops once', async () => {
    const h = await speaking(A);
    await stopAndReject(h);
    await h.set((s) => enqueueChatMessage(s, B));
    expect(h.ids()).toEqual(['a', 'b']);
    const before = h.events.length;
    const p = h.api.cancelSpeech();
    await h.flush();
    expect(h.stops).toHaveLength(2); // one engine call
    h.speaks[0].d.resolve(); // late results arrive while the stop is pending
    h.speaks[1].d.resolve();
    await h.flush();
    h.stops[1].resolve();
    await h.flush();
    await p;
    expect(h.events.slice(before)).toEqual([]);
    expect(h.state.speakingMessageId ?? null).toBeNull();
    expect(h.state.queue).not.toContain(B);
    expect(h.state.history).toContain(B);
    await h.api.cancelSpeech(); // debt cleared: no-op
    await h.flush();
    expect(h.stops).toHaveLength(2);
    expect(h.ids()).toEqual(['a', 'b']);
  });

  it('same-ID resubmission during retry is FIFO-safe', async () => {
    const x = msg('x', 'ana', 'first x');
    const h = await speaking(x);
    await stopAndReject(h);
    const retry = h.api.cancelSpeech();
    await h.flush();
    expect(h.stops).toHaveLength(2);
    const x2 = msg('x', 'ana', 'second x');
    const y = msg('y', 'bo', 'why');
    await h.set((s) => enqueueChatMessage(enqueueChatMessage(s, x2), y));
    expect(h.state.queue).toContain(x2);
    expect(h.state.queue).toContain(y);
    expect(h.ids()).toEqual(['x']); // nothing starts while pending
    const before = h.events.length;
    h.speaks[0].d.resolve(); // original x's late result
    await h.flush();
    expect(h.events.slice(before)).toEqual([]);
    expect(h.state.queue).toContain(x2);
    expect(h.state.history).toContain(x2);
    h.stops[1].resolve();
    await h.flush();
    await retry;
    expect(h.ids()).toEqual(['x', 'x']);
    expect(h.speaks[1].req.text).toContain('second x');
    h.speaks[1].d.resolve();
    await h.flush();
    expect(h.ids()).toEqual(['x', 'x', 'y']);
    expect(h.state.history).toContain(x2);
    expect(h.stops).toHaveLength(2);
  });
});

describe('cancelSpeech hung native stop watchdog (5000ms)', () => {
  const SECRET = 'private-native-stop-payload';
  const STALL_MS = 5000;
  let h: H;
  let elapsed = 0;

  const secretError = () => new Error(`native stop failed auth=${SECRET}`);
  const warnCount = () => warn.mock.calls.length;
  const warnText = () => warn.mock.calls.flat().map((a) =>
    a instanceof Error ? `${a.message}\n${a.stack}` : typeof a === 'string' ? a : JSON.stringify(a)).join('\n');
  // Absolute virtual time since first dispatch; state is flushed after every advance.
  const to = async (t: number) => { vi.advanceTimersByTime(t - elapsed); elapsed = t; await h.flush(); };
  const track = (p: Promise<void>) => {
    const s = { settled: false };
    p.then(() => { s.settled = true; }, () => { s.settled = true; });
    return s;
  };
  // Wrapped in an object so awaiting the helper never awaits the pending stop Promise itself.
  const dispatch = async () => { const p = h.api.cancelSpeech(); await h.flush(); return { p }; };

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    elapsed = 0;
    h = await speaking(A);
  });

  afterEach(async () => {
    await new Promise<void>((r) => setImmediate(r)); // real: setImmediate is not faked
    expect(unhandled).toEqual([]);
  });

  it('fast native success settles, leaves no reserved timer, never warns', async () => {
    const { p } = await dispatch(); const s = track(p);
    expect(h.stops).toHaveLength(1);
    await to(100);
    h.stops[0].resolve(); await h.flush();
    expect(s.settled).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(h.api.stopStatus).toBe('idle');
    await to(60_000);
    expect(h.api.stopStatus).toBe('idle');
    expect(warnCount()).toBe(0);
  });

  it('coalesces, stays idle through 4999ms, stalls at exactly 5000ms with one redacted warning', async () => {
    const { p } = await dispatch();
    expect(h.api.cancelSpeech()).toBe(p); await h.flush();
    expect(h.stops).toHaveLength(1);
    await to(STALL_MS - 1);
    expect(h.api.stopStatus).toBe('idle');
    expect(warnCount()).toBe(0);
    await to(STALL_MS);
    expect(h.api.stopStatus).toBe('stalled');
    expect(warnCount()).toBe(1);
    expect(warnText()).not.toContain(SECRET);
    expect(h.api.cancelSpeech()).toBe(p); await h.flush();
    expect(h.stops).toHaveLength(1);
  });

  it('stalled stop stays pending a further minute: no re-stop, no queued speak, no re-warn', async () => {
    await h.set((s) => enqueueChatMessage(s, B));
    const speaks = h.speaks.length; const ids = h.ids();
    const { p } = await dispatch(); const s = track(p);
    await to(STALL_MS);
    await to(STALL_MS + 61_000);
    expect(s.settled).toBe(false);
    expect(h.api.stopStatus).toBe('stalled');
    expect(warnCount()).toBe(1);
    expect(h.stops).toHaveLength(1);
    expect(h.speaks).toHaveLength(speaks);
    expect(h.ids()).toEqual(ids);
  });

  it('late native success goes idle, speaks next queued once; stale A completion emits nothing', async () => {
    await h.set((s) => enqueueChatMessage(s, B));
    const { p } = await dispatch(); const s = track(p);
    await to(STALL_MS + 1000);
    h.stops[0].resolve(); await h.flush();
    expect(s.settled).toBe(true);
    expect(h.api.stopStatus).toBe('idle');
    expect(h.ids()).toEqual(['a', 'b']);
    const events = h.events.length;
    h.speaks[0].d.resolve(); await h.flush();
    await to(STALL_MS * 4);
    expect(h.events).toHaveLength(events);
    expect(h.ids()).toEqual(['a', 'b']);
    expect(h.stops).toHaveLength(1);
    expect(warnCount()).toBe(1);
  });

  it('late native rejection: unconfirmed, rejection warning once (redacted), explicit retry allowed', async () => {
    await h.set((s) => enqueueChatMessage(s, B));
    const { p } = await dispatch(); const s = track(p);
    await to(STALL_MS + 2000);
    h.stops[0].reject(secretError()); await h.flush();
    expect(s.settled).toBe(true);
    expect(h.api.stopStatus).toBe('unconfirmed');
    expect(warnCount()).toBe(2); // stall warning + existing rejection warning
    expect(warnText()).not.toContain(SECRET);
    expect(h.ids()).toEqual(['a', 'b']); // A settled rejection preserves existing queue admission.
    await to(STALL_MS * 6);
    expect(warnCount()).toBe(2);
    expect(h.stops).toHaveLength(1);
    const retry = h.api.cancelSpeech(); track(retry); await h.flush();
    expect(retry).not.toBe(p);
    expect(h.stops).toHaveLength(2);
    expect(h.api.stopStatus).toBe('retrying');
  });

  it('confirmed rejection before deadline keeps base behavior: no stall, timer cleared, one warning', async () => {
    await h.set((s) => enqueueChatMessage(s, B));
    const { p } = await dispatch(); const s = track(p);
    await to(1000);
    h.stops[0].reject(secretError()); await h.flush();
    expect(s.settled).toBe(true);
    expect(h.api.stopStatus).toBe('unconfirmed');
    expect(vi.getTimerCount()).toBe(0);
    expect(warnCount()).toBe(1);
    expect(warnText()).not.toContain(SECRET);
    expect(h.ids()).toEqual(['a', 'b']); // A settled rejection preserves existing queue admission.
    await to(60_000);
    expect(h.api.stopStatus).toBe('unconfirmed');
    expect(warnCount()).toBe(1);
  });

  it('retry stays retrying through 4999ms, coalesces, stalls once at 5000ms and stays pending', async () => {
    track((await dispatch()).p);
    await to(500);
    h.stops[0].reject(secretError()); await h.flush();
    const base = warnCount(); const t0 = elapsed;
    const retry = h.api.cancelSpeech(); const s = track(retry); await h.flush();
    expect(h.api.cancelSpeech()).toBe(retry); await h.flush();
    expect(h.stops).toHaveLength(2);
    await to(t0 + STALL_MS - 1);
    expect(h.api.stopStatus).toBe('retrying');
    expect(warnCount()).toBe(base);
    await to(t0 + STALL_MS);
    expect(h.api.stopStatus).toBe('stalled');
    expect(warnCount()).toBe(base + 1);
    expect(h.api.cancelSpeech()).toBe(retry);
    await to(t0 + STALL_MS + 60_000);
    expect(s.settled).toBe(false);
    expect(h.stops).toHaveLength(2);
    expect(warnCount()).toBe(base + 1);
    expect(warnText()).not.toContain(SECRET);
  });

  it('stale timer from stop rejected at t1000 cannot stall retry from t2000 before t7000', async () => {
    track((await dispatch()).p);
    await to(1000);
    h.stops[0].reject(secretError()); await h.flush();
    await to(2000);
    const s = track(h.api.cancelSpeech()); await h.flush();
    const base = warnCount();
    await to(STALL_MS);
    expect(h.api.stopStatus).toBe('retrying');
    await to(6999);
    expect(h.api.stopStatus).toBe('retrying');
    expect(warnCount()).toBe(base);
    await to(7000);
    expect(h.api.stopStatus).toBe('stalled');
    expect(warnCount()).toBe(base + 1);
    expect(s.settled).toBe(false);
  });

  it('unmount kills the watchdog; late rejection causes no log or state update', async () => {
    track((await dispatch()).p);
    await to(1000);
    const status = h.api.stopStatus; const events = h.events.length;
    await h.unmount();
    expect(vi.getTimerCount()).toBe(0);
    await to(STALL_MS * 3);
    h.stops[0].reject(secretError()); await h.flush();
    expect(warnCount()).toBe(0);
    expect(h.events).toHaveLength(events);
    expect(h.api.stopStatus).toBe(status);
    expect(h.stops).toHaveLength(1);
  });
});

it('ignores resumed speech completion after the queue owner unmounts', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const h = await speaking(A);
  const stop = h.api.cancelSpeech();
  await h.set((s) => enqueueChatMessage(s, B));
  await vi.advanceTimersByTimeAsync(5_000);
  await h.flush();
  expect(h.api.stopStatus).toBe('stalled');

  h.stops[0].reject(new Error('native stop failed'));
  await stop;
  await h.flush();
  expect(h.ids()).toEqual(['a', 'b']);
  const eventCount = h.events.length;
  const warnCount = warn.mock.calls.length;
  const lastState = h.state;
  h.unmount();
  h.speaks[1].d.resolve();
  await h.flush();
  expect(h.events).toHaveLength(eventCount);
  expect(warn).toHaveBeenCalledTimes(warnCount);
  expect(h.state).toBe(lastState);
});
