/**
 * R3 acceptance tests: chat speech cancellation in useChatSpeechQueue.
 *
 * Black-box suite. React is replaced by a tiny deterministic hook harness:
 *  - every state setter (hook-internal and the parent's setState) only *schedules* an update;
 *  - nothing re-renders until the test renders explicitly (render / flush / settle);
 *  - microtasks and zero-delay timers are drained before every explicit render;
 *  - layout and passive effects (cleanups first) run after the render that scheduled them.
 * The speech engine is a fake whose speak()/stop() return test-controlled deferreds, and the
 * real chatReader reducers drive state. The engine, setState and options objects keep a stable
 * identity across renders.
 *
 * "R3-red: ..." tests form the gate subset; "R3-keep: ..." tests guard preserved behaviour.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Dispatch, SetStateAction } from 'react';

import {
  clearChatReaderSession,
  createChatMessage,
  createDefaultChatReaderState,
  enqueueChatMessage,
  updateChatReaderSettings,
} from '../../src/domain/chatReader';
import type { ChatReaderState } from '../../src/domain/chatReader';
import type { ChatSpeechEngine } from '../../src/native/ChatSpeechEngine';

// ---------------------------------------------------------------------------
// Deterministic React hook harness
// ---------------------------------------------------------------------------

const harness = vi.hoisted(() => {
  type Deps = ReadonlyArray<unknown> | undefined;
  type Slot = { kind: string } & Record<string, any>;
  type QueuedEffect = { slot: Slot; create: () => unknown };

  const h = {
    slots: [] as Slot[],
    cursor: 0,
    rendering: false,
    mounted: false,
    updates: [] as Array<() => boolean>,
    layoutQueue: [] as QueuedEffect[],
    passiveQueue: [] as QueuedEffect[],
  };

  const depsChanged = (prev: Deps, next: Deps): boolean =>
    prev === undefined ||
    next === undefined ||
    prev.length !== next.length ||
    next.some((dep, i) => !Object.is(dep, prev[i]));

  function slot(kind: string, init: () => Record<string, any>): Slot {
    if (!h.rendering) throw new Error(`React.${kind} called outside a harness render`);
    const index = h.cursor++;
    const existing = h.slots[index];
    if (existing === undefined) {
      const created: Slot = { ...init(), kind };
      h.slots[index] = created;
      return created;
    }
    if (existing.kind !== kind) {
      throw new Error(`hook order changed at slot ${index}: ${existing.kind} -> ${kind}`);
    }
    return existing;
  }

  function schedule(apply: () => boolean): void {
    if (h.mounted) h.updates.push(apply);
  }

  function useState(initial: unknown) {
    const s = slot('useState', () => ({
      value: typeof initial === 'function' ? (initial as () => unknown)() : initial,
    }));
    s.setter ??= (action: unknown) =>
      schedule(() => {
        const prev = s.value;
        s.value = typeof action === 'function' ? (action as (p: unknown) => unknown)(prev) : action;
        return !Object.is(prev, s.value);
      });
    return [s.value, s.setter];
  }

  function useReducer(
    reducer: (state: unknown, action: unknown) => unknown,
    initialArg: unknown,
    init?: (arg: unknown) => unknown,
  ) {
    const s = slot('useReducer', () => ({ value: init ? init(initialArg) : initialArg }));
    s.reducer = reducer;
    s.dispatch ??= (action: unknown) =>
      schedule(() => {
        const prev = s.value;
        s.value = s.reducer(prev, action);
        return !Object.is(prev, s.value);
      });
    return [s.value, s.dispatch];
  }

  function useRef(initial: unknown) {
    return slot('useRef', () => ({ ref: { current: initial } })).ref;
  }

  function useMemo(factory: () => unknown, deps: Deps) {
    const s = slot('useMemo', () => ({ ready: false }));
    if (!s.ready || depsChanged(s.deps, deps)) {
      s.value = factory();
      s.deps = deps;
      s.ready = true;
    }
    return s.value;
  }

  function useCallback(fn: unknown, deps: Deps) {
    const s = slot('useCallback', () => ({ ready: false }));
    if (!s.ready || depsChanged(s.deps, deps)) {
      s.value = fn;
      s.deps = deps;
      s.ready = true;
    }
    return s.value;
  }

  function effectHook(kind: string, queue: QueuedEffect[]) {
    return (create: () => unknown, deps?: Deps) => {
      const s = slot(kind, () => ({ ran: false, effect: true }));
      if (!s.ran || depsChanged(s.deps, deps)) {
        s.ran = true;
        s.deps = deps;
        queue.push({ slot: s, create });
      }
    };
  }

  function useSyncExternalStore(_subscribe: unknown, getSnapshot: () => unknown) {
    return getSnapshot();
  }
  function useTransition() {
    return [false, (callback: () => void) => callback()];
  }
  function useDeferredValue(value: unknown) {
    return value;
  }
  function useId() {
    return slot('useId', () => ({ id: `harness-id-${h.cursor}` })).id;
  }
  function useDebugValue() {
    return undefined;
  }

  function runQueue(queue: QueuedEffect[]): void {
    const batch = queue.splice(0);
    for (const { slot: s } of batch) {
      const cleanup = s.cleanup;
      s.cleanup = undefined;
      if (typeof cleanup === 'function') cleanup();
    }
    for (const effect of batch) {
      const out = effect.create();
      effect.slot.cleanup = typeof out === 'function' ? out : undefined;
    }
  }

  function render<T>(fn: () => T): T {
    h.cursor = 0;
    h.mounted = true;
    h.rendering = true;
    let out: T;
    try {
      out = fn();
    } finally {
      h.rendering = false;
    }
    runQueue(h.layoutQueue);
    runQueue(h.passiveQueue);
    return out;
  }

  function applyPending(): boolean {
    let changed = false;
    for (const update of h.updates.splice(0)) changed = update() || changed;
    return changed;
  }

  function hasPending(): boolean {
    return h.updates.length > 0;
  }

  function unmount(): void {
    if (!h.mounted) return;
    h.mounted = false;
    h.updates.length = 0;
    for (const s of h.slots) {
      if (s?.effect && typeof s.cleanup === 'function') {
        const cleanup = s.cleanup;
        s.cleanup = undefined;
        cleanup();
      }
    }
  }

  function reset(): void {
    unmount();
    h.slots = [];
    h.cursor = 0;
    h.updates.length = 0;
    h.layoutQueue.length = 0;
    h.passiveQueue.length = 0;
  }

  return {
    hooks: {
      useState,
      useReducer,
      useRef,
      useMemo,
      useCallback,
      useEffect: effectHook('useEffect', h.passiveQueue),
      useLayoutEffect: effectHook('useLayoutEffect', h.layoutQueue),
      useInsertionEffect: effectHook('useInsertionEffect', h.layoutQueue),
      useSyncExternalStore,
      useTransition,
      useDeferredValue,
      useId,
      useDebugValue,
    },
    render,
    applyPending,
    hasPending,
    unmount,
    reset,
  };
});

vi.mock('react', async (importOriginal) => {
  let actual: Record<string, unknown> = {};
  try {
    actual = (await importOriginal()) as Record<string, unknown>;
  } catch {
    actual = {};
  }
  const base =
    actual.default && typeof actual.default === 'object'
      ? (actual.default as Record<string, unknown>)
      : actual;
  return { ...actual, ...harness.hooks, default: { ...base, ...harness.hooks } };
});

// ---------------------------------------------------------------------------
// Contract types (as specified; implementation is not inspected)
// ---------------------------------------------------------------------------

type AnyRecord = Record<string, unknown>;
type SpeechPhase = 'started' | 'spoken' | 'failed';
interface SpeechEvent {
  phase: SpeechPhase;
  message: { id: string };
  textLength: number;
}
interface SpeakRequest {
  messageId: string;
  text: string;
  rate: number;
  pitch: number;
  volume: number;
}
interface HookOptions {
  onSpeechEvent?: (event: SpeechEvent) => void;
}
interface HookResult {
  cancelSpeech(): Promise<void>;
}
type UseChatSpeechQueue = (
  state: ChatReaderState,
  setState: Dispatch<SetStateAction<ChatReaderState>>,
  engine: ChatSpeechEngine,
  options?: HookOptions,
) => HookResult;

let useChatSpeechQueue: UseChatSpeechQueue;

async function loadHook(): Promise<UseChatSpeechQueue> {
  const failures: string[] = [];
  const candidates: Array<[string, () => Promise<unknown>]> = [
    ['../../src/native/ChatSpeechEngine', () => import('../../src/native/ChatSpeechEngine')],
  ];
  for (const [path, load] of candidates) {
    try {
      const mod = (await load()) as AnyRecord;
      if (typeof mod.useChatSpeechQueue === 'function') {
        return mod.useChatSpeechQueue as UseChatSpeechQueue;
      }
      failures.push(`${path}: no useChatSpeechQueue export`);
    } catch (error) {
      failures.push(`${path}: ${describeValue(error)}`);
    }
  }
  throw new Error(`useChatSpeechQueue could not be loaded:\n${failures.join('\n')}`);
}

// ---------------------------------------------------------------------------
// Generic helpers
// ---------------------------------------------------------------------------

async function drain(): Promise<void> {
  for (let i = 0; i < 3; i += 1) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

interface Deferred<T = void> {
  promise: Promise<T>;
  settled: boolean;
  resolve(value: T): void;
  reject(reason: unknown): void;
}

function deferred<T = void>(): Deferred<T> {
  let resolvePromise!: (value: T) => void;
  let rejectPromise!: (reason: unknown) => void;
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  const d: Deferred<T> = {
    promise,
    settled: false,
    resolve(value) {
      if (d.settled) return;
      d.settled = true;
      resolvePromise(value);
    },
    reject(reason) {
      if (d.settled) return;
      d.settled = true;
      rejectPromise(reason);
    },
  };
  return d;
}

function track(promise: Promise<unknown>) {
  const t = { status: 'pending' as 'pending' | 'resolved' | 'rejected', reason: undefined as unknown };
  promise.then(
    () => {
      t.status = 'resolved';
    },
    (reason) => {
      t.status = 'rejected';
      t.reason = reason;
    },
  );
  return t;
}

function describeValue(value: unknown, seen = new WeakSet<object>()): string {
  if (value instanceof Error) {
    return `${value.name}: ${value.message} ${value.stack ?? ''} ${describeValue(
      (value as { cause?: unknown }).cause,
      seen,
    )}`;
  }
  if (value === null || typeof value !== 'object') return String(value);
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  if (Array.isArray(value)) return `[${value.map((v) => describeValue(v, seen)).join(', ')}]`;
  return `{${Object.entries(value)
    .map(([key, v]) => `${key}: ${describeValue(v, seen)}`)
    .join(', ')}}`;
}

// ---------------------------------------------------------------------------
// State inspection (field names discovered from the real reducer output)
// ---------------------------------------------------------------------------

function findPath(
  root: unknown,
  patterns: RegExp[],
  accept: (key: string, value: unknown) => boolean,
): string[] | undefined {
  const visit = (node: unknown, depth: number, pattern: RegExp): string[] | undefined => {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return undefined;
    const record = node as AnyRecord;
    for (const key of Object.keys(record)) {
      if (pattern.test(key) && accept(key, record[key])) return [key];
    }
    if (depth <= 1) return undefined;
    for (const key of Object.keys(record)) {
      const sub = visit(record[key], depth - 1, pattern);
      if (sub) return [key, ...sub];
    }
    return undefined;
  };
  for (const pattern of patterns) {
    const hit = visit(root, 2, pattern);
    if (hit) return hit;
  }
  return undefined;
}

function readPath(root: unknown, path: string[]): unknown {
  return path.reduce<unknown>(
    (node, key) => (node && typeof node === 'object' ? (node as AnyRecord)[key] : undefined),
    root,
  );
}

function idOf(entry: unknown): string | undefined {
  if (typeof entry === 'string') return entry;
  if (entry && typeof entry === 'object') {
    const record = entry as AnyRecord;
    if (typeof record.id === 'string') return record.id;
    if (typeof record.messageId === 'string') return record.messageId;
  }
  return undefined;
}

let enabledPathCache: string[] | undefined;
function enabledPath(): string[] {
  if (enabledPathCache) return enabledPathCache;
  const sample = createDefaultChatReaderState();
  const path = findPath(
    sample,
    [/^(is)?enabled$/i, /enabl/i, /^(is)?(on|active)$/i],
    (_key, value) => typeof value === 'boolean',
  );
  if (!path) {
    throw new Error(`test setup: no boolean on/off setting found in ${describeValue(sample)}`);
  }
  enabledPathCache = path;
  return path;
}

function isEnabled(state: ChatReaderState): boolean {
  return readPath(state, enabledPath()) === true;
}

function setEnabled(state: ChatReaderState, on: boolean): ChatReaderState {
  const path = enabledPath();
  const key = path[path.length - 1];
  const next = (updateChatReaderSettings as (...args: unknown[]) => ChatReaderState)(state, {
    [key]: on,
  });
  if (readPath(next, path) !== on) {
    throw new Error(`test setup: updateChatReaderSettings did not set ${path.join('.')} to ${on}`);
  }
  return next;
}

const ensureOn = (state: ChatReaderState): ChatReaderState =>
  isEnabled(state) ? state : setEnabled(state, true);

function queueIds(state: ChatReaderState): string[] {
  const path = findPath(state, [/queue/i, /pending/i], (_key, value) => Array.isArray(value));
  if (!path) throw new Error(`no queue array found in state ${describeValue(state)}`);
  return (readPath(state, path) as unknown[]).map(idOf) as string[];
}

function historyIds(state: ChatReaderState): string[] {
  const path = findPath(
    state,
    [/history/i, /spoken/i, /recent/i, /transcript/i, /log/i],
    (key, value) => Array.isArray(value) && !/queue|pending/i.test(key),
  );
  if (!path) throw new Error(`no history array found in state ${describeValue(state)}`);
  return (readPath(state, path) as unknown[]).map(idOf) as string[];
}

function speakingId(state: ChatReaderState): string | undefined {
  const path = findPath(
    state,
    [/speaking/i, /current/i, /playing/i, /active/i],
    (_key, value) =>
      value === null ||
      value === undefined ||
      typeof value === 'string' ||
      (typeof value === 'object' && !Array.isArray(value) && idOf(value) !== undefined),
  );
  return path ? idOf(readPath(state, path)) : undefined;
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

let clock = 0;
function message(id: string, body = `Hello from ${id}`) {
  clock += 1;
  return { ...createChatMessage({
    id,
    author: `viewer ${id}`,
    body,
    receivedAt: 1_700_000_000_000 + clock,
  }), id };
}

const enqueue =
  (id: string, body?: string) =>
  (state: ChatReaderState): ChatReaderState =>
    (enqueueChatMessage as (...args: unknown[]) => ChatReaderState)(state, message(id, body));

const onState = (): ChatReaderState => setEnabled(createDefaultChatReaderState(), true);

function createFakeEngine() {
  const speakCalls: Array<{ request: SpeakRequest; d: Deferred }> = [];
  const stopCalls: Deferred[] = [];
  let onStop: ((stop: Deferred) => void) | undefined;

  const raw = {
    speak: vi.fn((request: SpeakRequest) => {
      const d = deferred();
      speakCalls.push({ request: { ...request }, d });
      return d.promise;
    }),
    stop: vi.fn(() => {
      const d = deferred();
      stopCalls.push(d);
      onStop?.(d);
      return d.promise;
    }),
  };

  return {
    engine: raw as unknown as ChatSpeechEngine,
    raw,
    speakCalls,
    stopCalls,
    speaksFor: (id: string) => speakCalls.filter((call) => call.request.messageId === id),
    pendingStops: () => stopCalls.filter((d) => !d.settled),
    resolveStops: () => stopCalls.forEach((d) => d.resolve()),
    rejectStops: (reason: unknown) => stopCalls.forEach((d) => d.reject(reason)),
    setOnStop: (fn: ((stop: Deferred) => void) | undefined) => {
      onStop = fn;
    },
    settleEverything: () => {
      onStop = undefined;
      speakCalls.forEach((call) => call.d.resolve());
      stopCalls.forEach((d) => d.resolve());
    },
  };
}

type FakeEngine = ReturnType<typeof createFakeEngine>;

interface TestApp {
  fake: FakeEngine;
  events: SpeechEvent[];
  state(): ChatReaderState;
  api(): HookResult;
  render(): Promise<void>;
  flush(): Promise<void>;
  settle(): Promise<void>;
  act(update: (state: ChatReaderState) => ChatReaderState): Promise<void>;
  dispose(): Promise<void>;
}

const live: TestApp[] = [];

async function mountQueue(initial: ChatReaderState = onState()): Promise<TestApp> {
  harness.reset();
  const fake = createFakeEngine();
  const events: SpeechEvent[] = [];
  const pendingApp: Array<SetStateAction<ChatReaderState>> = [];
  let state = initial;
  let alive = true;
  let disposed = false;
  let result: HookResult | undefined;

  const setState: Dispatch<SetStateAction<ChatReaderState>> = (action) => {
    if (alive) pendingApp.push(action);
  };
  const options: HookOptions = {
    onSpeechEvent: (event) => {
      events.push(event);
    },
  };

  const applyApp = (): boolean => {
    let changed = false;
    for (const action of pendingApp.splice(0)) {
      const next =
        typeof action === 'function'
          ? (action as (prev: ChatReaderState) => ChatReaderState)(state)
          : action;
      if (!Object.is(next, state)) changed = true;
      state = next;
    }
    return changed;
  };
  const renderNow = () => {
    result = harness.render(() => useChatSpeechQueue(state, setState, fake.engine, options));
  };

  const app: TestApp = {
    fake,
    events,
    state: () => state,
    api: () => {
      if (typeof result?.cancelSpeech !== 'function') {
        throw new Error('useChatSpeechQueue did not expose cancelSpeech()');
      }
      return result;
    },
    async render() {
      await drain();
      applyApp();
      harness.applyPending();
      renderNow();
    },
    async flush() {
      for (let i = 0; i < 200; i += 1) {
        await drain();
        if (pendingApp.length === 0 && !harness.hasPending()) return;
        const appChanged = applyApp();
        const hookChanged = harness.applyPending();
        if (appChanged || hookChanged) renderNow();
      }
      throw new Error('hook state did not settle after 200 render passes');
    },
    async settle() {
      await app.flush();
      await app.render();
      await app.flush();
    },
    async act(update) {
      setState(update);
      await app.flush();
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      alive = false;
      harness.unmount();
      fake.settleEverything();
      await drain();
    },
  };

  live.push(app);
  renderNow();
  await app.flush();
  return app;
}

const eventsFor = (app: TestApp, id: string, phase?: SpeechPhase) =>
  app.events.filter((e) => e.message?.id === id && (phase === undefined || e.phase === phase));
const phasesFor = (app: TestApp, id: string) => eventsFor(app, id).map((e) => e.phase);
const terminalFor = (app: TestApp, id: string) =>
  eventsFor(app, id).filter((e) => e.phase === 'spoken' || e.phase === 'failed');

function startCancel(app: TestApp) {
  const cancelSpeech = app.api().cancelSpeech;
  expect(typeof cancelSpeech).toBe('function');
  const returned = cancelSpeech();
  expect(typeof (returned as Promise<void> | undefined)?.then).toBe('function');
  return track(returned);
}

// ---------------------------------------------------------------------------
// Global observation: console output and unhandled rejections
// ---------------------------------------------------------------------------

const logs: Array<{ level: string; args: unknown[] }> = [];
const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => {
  unhandled.push(reason);
};
const logText = () =>
  logs.map(({ level, args }) => `${level} ${args.map((a) => describeValue(a)).join(' ')}`).join('\n');

const STOP_SECRET = 'stop-detail-91c7e';
const SPEAK_SECRET = 'speak-detail-3b8d0';
const LATE_SECRET = 'late-detail-55af2';
const SYNC_SECRET = 'sync-detail-c40e9';
const OLD_SECRET = 'old-owner-detail-7d21';
const PLAYBACK_SECRET = 'playback-detail-e06b4';

beforeAll(async () => {
  useChatSpeechQueue = await loadHook();
});

beforeEach(() => {
  logs.length = 0;
  unhandled.length = 0;
  clock = 0;
  for (const level of ['error', 'warn', 'log', 'info', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logs.push({ level, args });
    });
  }
  process.on('unhandledRejection', onUnhandled);
});

afterEach(async () => {
  try {
    for (const app of live.splice(0)) await app.dispose();
    harness.reset();
    await drain();
    expect(unhandled.map((reason) => describeValue(reason))).toEqual([]);
  } finally {
    process.off('unhandledRejection', onUnhandled);
    vi.restoreAllMocks();
  }
});

// ---------------------------------------------------------------------------
// R3 red gate subset
// ---------------------------------------------------------------------------

describe('useChatSpeechQueue cancellation (R3 red gate)', () => {
  it('R3-red: OFF late success - a late successful settle of the cancelled utterance emits nothing', async () => {
    const app = await mountQueue();
    await app.act(enqueue('a'));
    await app.act(enqueue('b'));
    expect(app.fake.speaksFor('a')).toHaveLength(1);
    expect(app.fake.speaksFor('b')).toHaveLength(0);
    const [aCall] = app.fake.speaksFor('a');

    await app.act((s) => setEnabled(s, false));
    app.fake.resolveStops();
    await app.settle();

    aCall.d.resolve();
    await app.settle();

    expect(terminalFor(app, 'a')).toEqual([]);
    expect(queueIds(app.state())).toEqual([]);
    expect(speakingId(app.state()) ?? null).toBeNull();
    expect(app.fake.speaksFor('b')).toHaveLength(0);
    expect(app.fake.raw.speak).toHaveBeenCalledTimes(1);
  });

  it('R3-red: OFF->ON late end - the cancelled utterance ending late cannot end or advance the new session', async () => {
    const app = await mountQueue();
    await app.act(enqueue('a'));
    const [aCall] = app.fake.speaksFor('a');

    await app.act((s) => setEnabled(s, false));
    app.fake.resolveStops();
    await app.settle();
    await app.act((s) => setEnabled(s, true));
    await app.act(enqueue('b'));
    await app.act(enqueue('c'));
    await app.settle();

    aCall.d.resolve();
    await app.settle();

    expect(terminalFor(app, 'a')).toEqual([]);
    expect(app.fake.speaksFor('a')).toHaveLength(1);
    expect(app.fake.speaksFor('b')).toHaveLength(1);
    expect(app.fake.speaksFor('c')).toHaveLength(0);
    expect(speakingId(app.state())).toBe('b');
    expect(terminalFor(app, 'b')).toEqual([]);

    app.fake.speaksFor('b')[0].d.resolve();
    await app.settle();
    expect(eventsFor(app, 'b', 'spoken')).toHaveLength(1);
    expect(eventsFor(app, 'b', 'failed')).toHaveLength(0);
    expect(app.fake.speaksFor('c')).toHaveLength(1);
  });

  it('R3-red: held stop - no new playback starts until the pending stop settles', async () => {
    const app = await mountQueue();
    await app.act(enqueue('a'));
    const [aCall] = app.fake.speaksFor('a');

    await app.act((s) => setEnabled(s, false));
    expect(app.fake.pendingStops().length).toBeGreaterThan(0);

    await app.act((s) => setEnabled(s, true));
    await app.act(enqueue('c'));
    await app.settle();
    expect(app.fake.speaksFor('c')).toHaveLength(0);

    // The cancelled utterance settling does not open the gate while stop is still pending.
    aCall.d.resolve();
    await app.settle();
    await app.settle();
    expect(app.fake.speaksFor('c')).toHaveLength(0);
    expect(terminalFor(app, 'a')).toEqual([]);

    app.fake.resolveStops();
    await app.settle();
    expect(app.fake.speaksFor('c')).toHaveLength(1);
    expect(app.fake.speaksFor('a')).toHaveLength(1);

    app.fake.speaksFor('c')[0].d.resolve();
    await app.settle();
    expect(eventsFor(app, 'c', 'spoken')).toHaveLength(1);
  });

  it('R3-red: rejected stop - logged without details, cancelSpeech resolves, gate released', async () => {
    const app = await mountQueue();
    await app.act(enqueue('a'));
    const [aCall] = app.fake.speaksFor('a');

    const cancel = startCancel(app);
    await app.settle();
    expect(app.fake.pendingStops().length).toBeGreaterThan(0);

    app.fake.rejectStops(new Error(STOP_SECRET));
    await app.settle();

    expect(cancel.status).toBe('resolved');
    expect(logText()).toMatch(/Chat speech stop failed|Playback failed/i);
    expect(logText()).not.toContain(STOP_SECRET);

    aCall.d.reject(new Error(SPEAK_SECRET));
    await app.settle();
    expect(terminalFor(app, 'a')).toEqual([]);
    expect(logText()).not.toContain(SPEAK_SECRET);
    expect(describeValue(app.events)).not.toContain(SPEAK_SECRET);

    await app.act(ensureOn);
    await app.act(enqueue('c'));
    await app.settle();
    expect(app.fake.speaksFor('c')).toHaveLength(1);
    expect(app.fake.speaksFor('a')).toHaveLength(1);

    app.fake.speaksFor('c')[0].d.resolve();
    await app.settle();
    expect(eventsFor(app, 'c', 'spoken')).toHaveLength(1);
  });

  it('R3-red: late cancelled failure - a cancelled utterance rejecting late emits no failed event', async () => {
    for (const timing of ['before stop settles', 'after stop settles'] as const) {
      const app = await mountQueue();
      await app.act(enqueue('a'));
      const [aCall] = app.fake.speaksFor('a');

      const cancel = startCancel(app);
      await app.settle();
      if (timing === 'before stop settles') {
        aCall.d.reject(new Error(LATE_SECRET));
        await app.settle();
        app.fake.resolveStops();
      } else {
        app.fake.resolveStops();
        await app.settle();
        aCall.d.reject(new Error(LATE_SECRET));
      }
      await app.settle();

      expect(terminalFor(app, 'a'), timing).toEqual([]);
      expect(cancel.status, timing).toBe('resolved');
      expect(logText(), timing).not.toContain(LATE_SECRET);
      expect(describeValue(app.events), timing).not.toContain(LATE_SECRET);

      await app.act(ensureOn);
      await app.act(enqueue('b'));
      await app.settle();
      expect(app.fake.speaksFor('b'), timing).toHaveLength(1);
      app.fake.speaksFor('b')[0].d.resolve();
      await app.settle();
      expect(eventsFor(app, 'b', 'spoken'), timing).toHaveLength(1);
      expect(app.fake.speaksFor('a'), timing).toHaveLength(1);

      await app.dispose();
    }
  });

  it('R3-red: cancelSpeech beats synchronous stop-settlement of the in-flight utterance', async () => {
    const modes = [
      'speak resolves synchronously inside stop()',
      'speak rejects synchronously inside stop()',
      'speak resolves synchronously right after cancelSpeech() returns',
    ] as const;

    for (const mode of modes) {
      const app = await mountQueue();
      await app.act(enqueue('a'));
      const [aCall] = app.fake.speaksFor('a');

      if (mode !== 'speak resolves synchronously right after cancelSpeech() returns') {
        app.fake.setOnStop((stop) => {
          if (mode === 'speak rejects synchronously inside stop()') {
            aCall.d.reject(new Error(SYNC_SECRET));
          } else {
            aCall.d.resolve();
          }
          stop.resolve();
        });
      }

      const cancel = startCancel(app);
      if (mode === 'speak resolves synchronously right after cancelSpeech() returns') {
        aCall.d.resolve();
      }
      await app.settle();
      app.fake.resolveStops();
      await app.settle();
      app.fake.setOnStop(undefined);

      expect(terminalFor(app, 'a'), mode).toEqual([]);
      expect(cancel.status, mode).toBe('resolved');
      expect(logText(), mode).not.toContain(SYNC_SECRET);

      await app.act(ensureOn);
      await app.act(enqueue('b'));
      await app.settle();
      expect(app.fake.speaksFor('b'), mode).toHaveLength(1);
      app.fake.speaksFor('b')[0].d.resolve();
      await app.settle();
      expect(eventsFor(app, 'b', 'spoken'), mode).toHaveLength(1);
      expect(app.fake.speaksFor('a'), mode).toHaveLength(1);

      await app.dispose();
    }
  });

  it('R3-red: newer owner protected - the old utterance settling cannot release the newer playback', async () => {
    for (const outcome of ['success', 'failure'] as const) {
      const app = await mountQueue();
      await app.act(enqueue('a'));
      const [aCall] = app.fake.speaksFor('a');

      const cancel = startCancel(app);
      await app.settle();
      app.fake.resolveStops();
      await app.settle();

      await app.act(ensureOn);
      await app.act(enqueue('b'));
      await app.act(enqueue('c'));
      await app.settle();

      if (outcome === 'success') aCall.d.resolve();
      else aCall.d.reject(new Error(OLD_SECRET));
      await app.settle();

      expect(app.fake.speaksFor('b'), outcome).toHaveLength(1);
      expect(app.fake.speaksFor('c'), outcome).toHaveLength(0);
      expect(speakingId(app.state()), outcome).toBe('b');
      expect(terminalFor(app, 'a'), outcome).toEqual([]);
      expect(terminalFor(app, 'b'), outcome).toEqual([]);
      expect(logText(), outcome).not.toContain(OLD_SECRET);
      expect(cancel.status, outcome).toBe('resolved');

      app.fake.speaksFor('b')[0].d.resolve();
      await app.settle();
      expect(eventsFor(app, 'b', 'spoken'), outcome).toHaveLength(1);
      expect(app.fake.speaksFor('c'), outcome).toHaveLength(1);

      await app.dispose();
    }
  });

  it('R3-red: same id reuse - the stale utterance cannot complete a new message with the same id', async () => {
    const app = await mountQueue();
    await app.act(enqueue('dup', 'first utterance'));
    const [first] = app.fake.speaksFor('dup');
    expect(first).toBeDefined();

    const cancel = startCancel(app);
    await app.settle();
    app.fake.resolveStops();
    await app.settle();

    await app.act((s) => ensureOn(clearChatReaderSession(s)));
    await app.act(enqueue('dup', 'second utterance'));
    await app.act(enqueue('next'));
    await app.settle();

    first.d.resolve();
    await app.settle();

    const dupCalls = app.fake.speaksFor('dup');
    expect(dupCalls).toHaveLength(2);
    expect(dupCalls[1].request.text).toContain('second utterance');
    expect(eventsFor(app, 'dup', 'spoken')).toHaveLength(0);
    expect(eventsFor(app, 'dup', 'failed')).toHaveLength(0);
    expect(speakingId(app.state())).toBe('dup');
    expect(app.fake.speaksFor('next')).toHaveLength(0);
    expect(cancel.status).toBe('resolved');

    dupCalls[1].d.resolve();
    await app.settle();
    expect(eventsFor(app, 'dup', 'spoken')).toHaveLength(1);
    expect(app.fake.speaksFor('next')).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Preservation
// ---------------------------------------------------------------------------

describe('useChatSpeechQueue preserved behaviour (R3 keep)', () => {
  it('R3-keep: normal success plays messages serially with started/spoken events', async () => {
    const app = await mountQueue();
    await app.act(enqueue('a', 'Hello first'));
    await app.act(enqueue('b', 'Hello second'));

    expect(app.fake.raw.speak).toHaveBeenCalledTimes(1);
    const [aCall] = app.fake.speaksFor('a');
    expect(aCall.request.messageId).toBe('a');
    expect(aCall.request.text).toContain('Hello first');
    for (const key of ['rate', 'pitch', 'volume'] as const) {
      expect(typeof aCall.request[key]).toBe('number');
    }
    expect(phasesFor(app, 'a')).toEqual(['started']);
    expect(speakingId(app.state())).toBe('a');

    aCall.d.resolve();
    await app.settle();
    expect(phasesFor(app, 'a')).toEqual(['started', 'spoken']);
    expect(app.fake.speaksFor('b')).toHaveLength(1);
    expect(app.fake.speaksFor('b')[0].request.text).toContain('Hello second');

    app.fake.speaksFor('b')[0].d.resolve();
    await app.settle();
    expect(phasesFor(app, 'b')).toEqual(['started', 'spoken']);
    for (const event of app.events) expect(typeof event.textLength).toBe('number');
    expect(queueIds(app.state())).toEqual([]);
    expect(speakingId(app.state()) ?? null).toBeNull();
    expect(app.fake.raw.speak).toHaveBeenCalledTimes(2);
  });

  it('R3-keep: an actual playback failure emits one redacted failed event and playback continues', async () => {
    const app = await mountQueue();
    await app.act(enqueue('a'));
    await app.act(enqueue('b'));
    const [aCall] = app.fake.speaksFor('a');

    aCall.d.reject(new Error(PLAYBACK_SECRET));
    await app.settle();

    expect(eventsFor(app, 'a', 'failed')).toHaveLength(1);
    expect(eventsFor(app, 'a', 'spoken')).toHaveLength(0);
    expect(describeValue(app.events)).not.toContain(PLAYBACK_SECRET);
    expect(logText()).not.toContain(PLAYBACK_SECRET);

    expect(app.fake.speaksFor('b')).toHaveLength(1);
    app.fake.speaksFor('b')[0].d.resolve();
    await app.settle();
    expect(eventsFor(app, 'b', 'spoken')).toHaveLength(1);
    expect(app.fake.speaksFor('a')).toHaveLength(1);
  });

  it('R3-red: OFF clears queue and speaking id, retains history, and builds no backlog while off', async () => {
    const app = await mountQueue();
    await app.act(enqueue('a'));
    app.fake.speaksFor('a')[0].d.resolve();
    await app.settle();
    await app.act(enqueue('b'));
    await app.act(enqueue('c'));

    expect(speakingId(app.state())).toBe('b');
    expect(queueIds(app.state())).toContain('c');
    const historyBefore = historyIds(app.state());
    expect(historyBefore).toContain('a');

    await app.act((s) => setEnabled(s, false));
    app.fake.resolveStops();
    await app.settle();

    expect(queueIds(app.state())).toEqual([]);
    expect(speakingId(app.state()) ?? null).toBeNull();
    expect(historyIds(app.state())).toEqual(historyBefore);

    app.fake.speaksFor('b')[0].d.resolve();
    await app.settle();
    expect(terminalFor(app, 'b')).toEqual([]);
    expect(historyIds(app.state())).toEqual(historyBefore);

    await app.act(enqueue('d'));
    await app.act(enqueue('e'));
    await app.settle();
    expect(queueIds(app.state())).toEqual([]);
    expect(app.fake.speaksFor('d')).toHaveLength(0);
    expect(app.fake.speaksFor('e')).toHaveLength(0);

    await app.act((s) => setEnabled(s, true));
    await app.settle();
    expect(queueIds(app.state())).toEqual([]);
    expect(app.fake.speaksFor('c')).toHaveLength(0);
    expect(app.fake.speaksFor('d')).toHaveLength(0);
    expect(app.fake.speaksFor('e')).toHaveLength(0);

    await app.act(enqueue('f'));
    await app.settle();
    expect(app.fake.speaksFor('f')).toHaveLength(1);
    app.fake.speaksFor('f')[0].d.resolve();
    await app.settle();
    expect(eventsFor(app, 'f', 'spoken')).toHaveLength(1);
  });

  it('R3-keep: re-rendering with unchanged inputs neither restarts nor stops playback', async () => {
    const app = await mountQueue();
    await app.act(enqueue('a'));
    const stopsBefore = app.fake.stopCalls.length;

    for (let i = 0; i < 3; i += 1) await app.render();
    await app.settle();

    expect(app.fake.raw.speak).toHaveBeenCalledTimes(1);
    expect(app.fake.stopCalls).toHaveLength(stopsBefore);
    expect(eventsFor(app, 'a', 'started')).toHaveLength(1);

    app.fake.speaksFor('a')[0].d.resolve();
    await app.settle();
    expect(eventsFor(app, 'a', 'spoken')).toHaveLength(1);
  });
});
