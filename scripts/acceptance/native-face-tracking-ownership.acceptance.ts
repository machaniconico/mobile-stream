import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFaceTrackingRuntimeState,
  defaultFaceTrackingProfile,
  updateFaceTrackingRuntime,
  type FaceTrackingProfile
} from "../../src/domain/faceTracking";

// Opt-in acceptance: MobileLiveCaster R3 native face-tracking camera ownership contract.
type D<T> = { promise: Promise<T>; resolve(v: T): void; reject(e: unknown): void };
type Tracker = import("../../src/mobile/NativeFaceTrackingInput").NativeFaceTrackingInput;
type How = "true" | "false" | "reject";

const native = vi.hoisted(() => ({ start: vi.fn(), stop: vi.fn(), getLatestFrame: vi.fn() }));
vi.mock("react-native", () => ({
  NativeModules: { LiveCasterFaceTracker: native },
  Platform: { OS: "ios", select: (o: Record<string, unknown>) => o.ios ?? o.default },
}));

function deferred<T>(): D<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}
const q = { start: [] as D<boolean>[], stop: [] as D<boolean>[], poll: [] as D<unknown>[] };
function push<T>(list: D<T>[]): Promise<T> { const d = deferred<T>(); list.push(d); return d.promise; }

const T0 = 1_750_000_000_000;
const SECRET = "raw-native-secret";
const RIG_A = "still-image-2d";
const RIG_B = "layered-2d";
const prof = (enabled: boolean, rigMode: FaceTrackingProfile["rigMode"] = RIG_A): FaceTrackingProfile => ({
  ...defaultFaceTrackingProfile, enabled, inputMode: "native-camera", rigMode
});
const ON = prof(true);
const OFF = prof(false);
const frame = (timestamp = Date.now()) => ({
  yaw: 0.1, pitch: -0.1, roll: 0.05, mouthOpen: 0.4, leftBlink: 0.1, rightBlink: 0.1,
  smile: 0.3, browRaise: 0.2, confidence: 0.95, timestamp,
});
const flush = () => vi.advanceTimersByTimeAsync(0);
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const lastRig = () => JSON.parse(String(native.start.mock.calls.at(-1)![0])).rigMode;
const settle = (d: D<boolean>, how: How) => (how === "reject" ? d.reject(new Error(SECRET)) : d.resolve(how === "true"));
async function tick(t: Tracker, p: FaceTrackingProfile = ON, ms = 0) { await wait(ms); t.refresh(p, Date.now()); await flush(); }

let Cls: new () => Tracker;
let warns: { at: number; args: unknown[] }[];
const noRaw = () =>
  expect(warns.flatMap((w) => w.args).some((x) => x instanceof Error || String(x).includes(SECRET))).toBe(false);

async function activate(t: Tracker, p: FaceTrackingProfile = ON, resolvePoll = true) {
  await tick(t, p);
  q.start.at(-1)!.resolve(true);
  await flush();
  await tick(t, p);
  expect(native.getLatestFrame).toHaveBeenCalled();
  if (!resolvePoll) return;
  q.poll.at(-1)!.resolve(frame());
  await flush();
  expect(t.readFrame(Date.now())).not.toBeNull();
}

beforeEach(async () => {
  vi.useFakeTimers({ now: T0 });
  vi.resetModules();
  q.start.length = q.stop.length = q.poll.length = 0;
  native.start.mockReset().mockImplementation(() => push(q.start));
  native.stop.mockReset().mockImplementation(() => push(q.stop));
  native.getLatestFrame.mockReset().mockImplementation(() => push(q.poll));
  warns = [];
  const record = (...args: unknown[]) => { warns.push({ at: Date.now(), args }); };
  vi.spyOn(console, "warn").mockImplementation(record);
  vi.spyOn(console, "error").mockImplementation(record);
  Cls = (await import("../../src/mobile/NativeFaceTrackingInput")).NativeFaceTrackingInput;
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe("1. start gates polling", () => {
  it("pending start never polls; confirmed start polls; sync disable hides returned pose", async () => {
    const a = new Cls();
    await tick(a); await tick(a, ON, 250); await tick(a, ON, 250);
    expect(native.start).toHaveBeenCalledTimes(1);
    expect(lastRig()).toBe(RIG_A);
    expect(native.getLatestFrame).not.toHaveBeenCalled();
    expect(a.readFrame(Date.now())).toBeNull();
    q.start[0].resolve(true); await flush(); await tick(a);
    expect(native.getLatestFrame).toHaveBeenCalled();
    q.poll.at(-1)!.resolve(frame()); await flush();
    expect(a.readFrame(Date.now())).not.toBeNull();
    a.refresh(OFF, Date.now());
    expect(a.readFrame(Date.now())).toBeNull();
  });

  it.each(["resolve", "reject"] as const)("retired poll %s cannot delay stop/start nor touch the new owner", async (how) => {
    const a = new Cls(), b = new Cls();
    await activate(a, ON, false);
    const retired = q.poll[0];
    a.refresh(OFF, Date.now()); await flush();
    expect(native.stop).toHaveBeenCalledTimes(1);
    q.stop[0].resolve(true); await flush();
    await tick(b, prof(true, RIG_B));
    expect(native.start).toHaveBeenCalledTimes(2);
    expect(lastRig()).toBe(RIG_B);
    q.start[1].resolve(true); await flush(); await tick(b, prof(true, RIG_B), 500);
    expect(native.getLatestFrame).toHaveBeenCalledTimes(1); // new poll awaits the retired one
    how === "resolve" ? retired.resolve(frame()) : retired.reject(new Error(SECRET));
    await flush();
    expect(b.readFrame(Date.now())).toBeNull();
    expect(a.readFrame(Date.now())).toBeNull();
    expect(native.start).toHaveBeenCalledTimes(2);
    expect(native.stop).toHaveBeenCalledTimes(1);
    await tick(b, prof(true, RIG_B));
    expect(native.getLatestFrame.mock.calls.length).toBeGreaterThan(1);
    q.poll.at(-1)!.resolve(frame()); await flush();
    expect(b.readFrame(Date.now())).not.toBeNull();
    noRaw();
  });
});

describe("2. cancelling a pending start", () => {
  const cases = (["disable", "unmount"] as const).flatMap((c) =>
    (["true", "false", "reject"] as const).flatMap((s) => (["startFirst", "stopFirst"] as const).map((o) => [c, s, o] as const)));
  it.each(cases)("cancel via %s, start settles %s, %s", async (cancel, startHow, order) => {
    const a = new Cls(), b = new Cls();
    await tick(a);
    cancel === "disable" ? a.refresh(OFF, Date.now()) : a.stop();
    await flush();
    expect(native.stop).toHaveBeenCalledTimes(1);
    if (cancel === "disable") a.refresh(OFF, Date.now());
    a.stop(); a.stop(); b.stop(); b.refresh(OFF, Date.now()); b.refresh(ON, Date.now());
    await flush();
    expect(native.start).toHaveBeenCalledTimes(1);
    expect(native.stop).toHaveBeenCalledTimes(1);
    const first = () => (order === "startFirst" ? settle(q.start[0], startHow) : q.stop[0].resolve(true));
    const second = () => (order === "startFirst" ? q.stop[0].resolve(true) : settle(q.start[0], startHow));
    first(); await flush();
    expect(native.stop).toHaveBeenCalledTimes(1); // no overlapping stop
    expect(native.start).toHaveBeenCalledTimes(1);
    second(); await flush();
    expect(native.stop).toHaveBeenCalledTimes(2); // mandatory fresh trailing stop, no refresh needed
    expect(native.getLatestFrame).not.toHaveBeenCalled();
    await tick(b, prof(true, RIG_A));
    expect(native.start).toHaveBeenCalledTimes(1);
    q.stop[1].resolve(true); await flush();
    expect(native.start).toHaveBeenCalledTimes(1); // no true-based restart from the cancelled start
    await tick(b, prof(true, RIG_B));
    expect(native.start).toHaveBeenCalledTimes(2);
    expect(lastRig()).toBe(RIG_B);
    expect(native.stop).toHaveBeenCalledTimes(2);
    expect(a.readFrame(Date.now())).toBeNull();
    noRaw();
  });
});

describe("3. failed and hung native operations", () => {
  it.each([["false", "reject"], ["reject", "false"]] as const)("stop %s then %s keeps the gate and self-retries at 5000ms", async (f1, f2) => {
    const a = new Cls(), b = new Cls();
    await activate(a);
    const polls = native.getLatestFrame.mock.calls.length;
    a.stop(); await flush();
    expect(native.stop).toHaveBeenCalledTimes(1);
    settle(q.stop[0], f1); await flush();
    await wait(4999); expect(native.stop).toHaveBeenCalledTimes(1);
    await wait(1); expect(native.stop).toHaveBeenCalledTimes(2);
    settle(q.stop[1], f2); await flush();
    await tick(b, ON, 10);
    expect(native.start).toHaveBeenCalledTimes(1);
    await wait(4989); expect(native.stop).toHaveBeenCalledTimes(2);
    await wait(1); expect(native.stop).toHaveBeenCalledTimes(3);
    expect(native.getLatestFrame).toHaveBeenCalledTimes(polls);
    q.stop[2].resolve(true); await flush();
    expect(native.start).toHaveBeenCalledTimes(1);
    await tick(b, prof(true, RIG_B));
    expect(native.start).toHaveBeenCalledTimes(2);
    expect(lastRig()).toBe(RIG_B);
    expect(native.getLatestFrame).toHaveBeenCalledTimes(polls);
    noRaw();
  });

  it.each(["start", "earlyStop", "finalStop"] as const)("hung %s: no new start, no stacked stops, bounded fixed diagnostics", async (hung) => {
    const a = new Cls(), b = new Cls();
    if (hung === "finalStop") {
      await activate(a);
      native.getLatestFrame.mockResolvedValue(null);
      a.stop();
    } else {
      await tick(a);
      a.refresh(OFF, Date.now()); await flush();
      hung === "start" ? q.stop[0].resolve(true) : q.start[0].resolve(true);
    }
    await flush();
    warns.length = 0;
    const starts = native.start.mock.calls.length, stops = native.stop.mock.calls.length;
    await wait(9_999); expect(warns).toHaveLength(0);
    await wait(1); expect(warns.length).toBeGreaterThanOrEqual(1);
    for (let i = 0; i < 30; i++) { await tick(b, ON, 60_000); a.stop(); b.stop(); await flush(); }
    expect(native.start).toHaveBeenCalledTimes(starts);
    expect(native.stop).toHaveBeenCalledTimes(stops);
    expect(warns.length).toBeLessThanOrEqual(5);
    warns.slice(1).forEach((w, i) => expect(w.at - warns[i].at).toBeGreaterThanOrEqual(60_000));
    expect(new Set(warns.map((w) => JSON.stringify(w.args))).size).toBe(1);
    noRaw();
  });
});

describe("4. active start failures and non-owners", () => {
  it("start false sends no stop; retries only on a refresh >=5000ms later with the freshest rigMode", async () => {
    const a = new Cls();
    await tick(a);
    q.start[0].resolve(false); await flush();
    expect(native.stop).not.toHaveBeenCalled();
    await tick(a, ON, 4999);
    expect(native.start).toHaveBeenCalledTimes(1);
    await wait(2000);
    expect(native.start).toHaveBeenCalledTimes(1); // refresh-driven only
    await tick(a, prof(true, RIG_B));
    expect(native.start).toHaveBeenCalledTimes(2);
    expect(lastRig()).toBe(RIG_B);
    expect(native.getLatestFrame).not.toHaveBeenCalled();
  });

  it("start reject requires a stop and a 5000ms start cooldown", async () => {
    const a = new Cls();
    await tick(a);
    q.start[0].reject(new Error(SECRET)); await flush(); await tick(a);
    expect(native.stop).toHaveBeenCalledTimes(1);
    expect(native.getLatestFrame).not.toHaveBeenCalled();
    q.stop[0].resolve(true); await flush();
    await tick(a, ON, 4999);
    expect(native.start).toHaveBeenCalledTimes(1);
    await tick(a, ON, 1);
    expect(native.start).toHaveBeenCalledTimes(2);
    noRaw();
  });

  it("non-owner stop/disable cannot clear the owner's valid frame", async () => {
    const a = new Cls(), b = new Cls();
    await activate(a);
    b.stop(); b.refresh(OFF, Date.now()); await flush();
    expect(native.stop).not.toHaveBeenCalled();
    expect(a.readFrame(Date.now())).not.toBeNull();
  });
});

describe("5. global poll and rigMode", () => {
  it("poll timeout only warns; no extra poll/stop/start until the outstanding poll settles", async () => {
    const a = new Cls();
    await activate(a, ON, false);
    for (let i = 0; i < 30; i++) await tick(a, ON, 1000);
    expect(native.getLatestFrame).toHaveBeenCalledTimes(1);
    expect(native.start).toHaveBeenCalledTimes(1);
    expect(native.stop).not.toHaveBeenCalled();
    expect(warns.length).toBeGreaterThan(0);
    noRaw();
    q.poll[0].resolve(null); await flush(); await tick(a);
    expect(native.getLatestFrame.mock.calls.length).toBeGreaterThan(1);
    q.poll.at(-1)!.resolve(frame()); await flush();
    expect(a.readFrame(Date.now())).not.toBeNull();
  });

  it("rigMode change while active does not restart; next allowed start carries the freshest mode", async () => {
    const a = new Cls();
    await activate(a);
    await tick(a, prof(true, RIG_B)); await tick(a, prof(true, RIG_B), 1000);
    expect(native.start).toHaveBeenCalledTimes(1);
    expect(native.stop).not.toHaveBeenCalled();
    a.refresh(OFF, Date.now()); await flush();
    a.refresh(prof(true, RIG_A), Date.now()); await flush();
    expect(native.start).toHaveBeenCalledTimes(1);
    q.stop[0].resolve(true); await flush();
    await tick(a, prof(true, RIG_B));
    expect(native.start).toHaveBeenCalledTimes(2);
    expect(lastRig()).toBe(RIG_B);
  });
});

describe("native sample freshness", () => {
  it.each([undefined, Number.NaN, Number.POSITIVE_INFINITY, "1750000000000"])(
    "does not replace unusable native timestamp %s with poll time",
    async (timestamp) => {
      const a = new Cls();
      await activate(a, ON, false);
      q.poll[0].resolve({ ...frame(), timestamp });
      await flush();
      expect(a.readFrame()).toBeNull();
    }
  );

  it("does not expose a sample from the future", async () => {
    const a = new Cls();
    await activate(a, ON, false);
    q.poll[0].resolve(frame(Date.now() + 1));
    await flush();
    expect(a.readFrame()).toBeNull();
    await wait(1);
    expect(a.readFrame()).toBeNull();
  });

  it("accepts samples newer than dispatch when their timestamp is valid at settlement", async () => {
    const a = new Cls();
    await activate(a, ON, false);
    const timestamp = Date.now() + 25;
    await wait(50);
    q.poll[0].resolve(frame(timestamp));
    await flush();
    expect(a.readFrame()?.timestamp).toBe(timestamp);
  });

  it.each([[600, "tracking"], [601, "lost"]] as const)(
    "uses sample time, not arrival time, for pose admission at %dms",
    async (delay, status) => {
      const a = new Cls();
      await activate(a, ON, false);
      const timestamp = Date.now();
      await wait(delay);
      q.poll[0].resolve(frame(timestamp));
      await flush();
      const sample = a.readFrame();
      expect(sample?.timestamp).toBe(timestamp);
      const runtime = updateFaceTrackingRuntime(createFaceTrackingRuntimeState(), sample!, ON, Date.now());
      expect(runtime.status).toBe(status);
      if (status === "lost") expect(runtime.yaw).toBe(0);
      await wait(800 - delay);
      expect(a.readFrame()?.timestamp).toBe(timestamp);
      await wait(1);
      expect(a.readFrame()).toBeNull();
    }
  );
});
