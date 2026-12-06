// scripts/acceptance/native-chat-speech-stop-ack.acceptance.ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const STOP_ERROR = 'Native chat speech stop not confirmed.';
const TIMEOUT_ERROR = 'Native chat speech timed out.';
const CLEANUP_BOUND_MS = 1000;
const request = { messageId: 'm1', text: 'Hello from chat', rate: 1, pitch: 1, volume: 1 };

let native: { speak: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> };
let unhandled: unknown[];
const onUnhandled = (reason: unknown) => { unhandled.push(reason); };

async function load() {
  vi.resetModules();
  vi.doMock('react-native', () => ({
    NativeModules: { LiveCasterSpeech: native },
    Platform: { OS: 'ios', select: (o: Record<string, unknown>) => o.ios ?? o.default },
    NativeEventEmitter: class { addListener() { return { remove() {} }; } removeAllListeners() {} },
  }));
  const mod = (await import('../../src/mobile/NativeChatSpeechEngine')) as Record<string, any>;
  const { getChatSpeechPlaybackTimeoutMs } = await import('../../src/native/ChatSpeechEngine');
  const Engine = mod.NativeChatSpeechEngine ?? mod.default;
  return { engine: new Engine(), timeoutMs: getChatSpeechPlaybackTimeoutMs(request.text) as number };
}

async function rejectionOf(promise: Promise<unknown>): Promise<Error> {
  try { await promise; } catch (error) { return error as Error; }
  throw new Error('expected rejection');
}

function track(promise: Promise<unknown>) {
  const state: { outcome: 'pending' | 'resolved' | Error } = { outcome: 'pending' };
  promise.then(() => { state.outcome = 'resolved'; }, (e: Error) => { state.outcome = e; });
  return state;
}

beforeEach(() => {
  native = { speak: vi.fn(() => new Promise(() => {})), stop: vi.fn() };
  unhandled = [];
  process.on('unhandledRejection', onUnhandled);
});

afterEach(() => {
  vi.useRealTimers();
  process.off('unhandledRejection', onUnhandled);
  vi.doUnmock('react-native');
});

describe('NativeChatSpeechEngine.stop acknowledgement', () => {
  it('stop resolves when acknowledged', async () => {
    native.stop.mockResolvedValue(true);
    const { engine } = await load();
    await engine.stop();
    expect(native.stop).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['stop rejects when unconfirmed', () => Promise.resolve(false)],
    ['stop rejects on non-boolean', () => Promise.resolve(undefined)],
    ['stop hides native rejection detail', () => Promise.reject(new Error('vendor X-4242'))],
  ])('%s', async (_name, nativeStop) => {
    native.stop.mockImplementation(nativeStop);
    const { engine } = await load();
    const error = await rejectionOf(engine.stop());
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe(STOP_ERROR);
    expect(`${String(error)} ${JSON.stringify({ ...error })}`).not.toMatch(/vendor|X-4242/);
    expect((error as Error & { cause?: unknown }).cause).toBeUndefined();
    expect(native.stop).toHaveBeenCalledTimes(1);
  });
});

describe('NativeChatSpeechEngine.speak timeout cleanup', () => {
  async function expectTimeoutPreserved(nativeStop: () => Promise<unknown>) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    native.stop.mockImplementation(nativeStop);
    const { engine, timeoutMs } = await load();
    const state = track(engine.speak(request));
    await vi.advanceTimersByTimeAsync(timeoutMs + CLEANUP_BOUND_MS);
    expect(state.outcome).toBeInstanceOf(Error);
    expect((state.outcome as Error).message).toBe(TIMEOUT_ERROR);
    expect(native.stop).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    expect(unhandled).toEqual([]);
  }

  it('speak timeout keeps original error when cleanup stop is unconfirmed', () =>
    expectTimeoutPreserved(() => Promise.resolve(false)));

  it('speak timeout keeps original error when cleanup stop hangs', () =>
    expectTimeoutPreserved(() => new Promise(() => {})));
});
