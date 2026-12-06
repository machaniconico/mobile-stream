import { beforeEach, describe, expect, it, vi } from "vitest";
import { initialStreamState, type StreamStatus } from "../domain/streamState";
import type { NativeEngineSnapshot } from "../native/LiveCasterNative";

const bridge = vi.hoisted(() => ({
  getSnapshot: vi.fn<() => Promise<NativeEngineSnapshot>>(),
  reconnect: vi.fn<() => Promise<NativeEngineSnapshot>>(),
  listeners: new Set<(snapshot: NativeEngineSnapshot) => void>()
}));

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  NativeModules: { LiveCasterNative: { getSnapshot: bridge.getSnapshot, reconnect: bridge.reconnect } },
  NativeEventEmitter: class {
    addListener(_name: string, listener: (snapshot: NativeEngineSnapshot) => void) {
      bridge.listeners.add(listener);
      return { remove: () => bridge.listeners.delete(listener) };
    }
  }
}));

import { AndroidLiveCaster } from "./AndroidLiveCaster";
import { IOSLiveCaster } from "./IOSLiveCaster";
import { isConfirmedAndroidIdle } from "./nativeSnapshotSequence";

const snapshot = (status: StreamStatus, snapshotSequence?: number): NativeEngineSnapshot => ({
  platform: "android",
  snapshotSequence,
  state: { ...initialStreamState, status },
  health: initialStreamState.health,
  nativeRuntime: null
});

const emit = (status: StreamStatus, sequence?: number) => {
  bridge.listeners.forEach((listener) => listener(snapshot(status, sequence)));
};

describe("Android credential setup access", () => {
  it("requires a confirmed native idle snapshot rather than the initial idle placeholder", () => {
    expect(isConfirmedAndroidIdle(snapshot("idle"))).toBe(false);
    expect(isConfirmedAndroidIdle(snapshot("idle", 0))).toBe(false);
    expect(isConfirmedAndroidIdle(snapshot("idle", 1.5))).toBe(false);
    expect(isConfirmedAndroidIdle({ ...snapshot("idle", 2), platform: "ios" })).toBe(false);
    expect(isConfirmedAndroidIdle(snapshot("idle", 2))).toBe(true);
  });

  it.each(["preparing", "live", "reconnecting", "stopping", "failed"] as const)(
    "blocks setup for native %s",
    (status) => expect(isConfirmedAndroidIdle(snapshot(status, 2))).toBe(false)
  );
});

describe.each([AndroidLiveCaster, IOSLiveCaster])("%s snapshot refresh", (LiveCaster) => {
  beforeEach(() => {
    bridge.getSnapshot.mockReset();
    bridge.reconnect.mockReset();
    bridge.listeners.clear();
  });

  it("keeps a state event that arrived while the initial read was pending", async () => {
    let resolveRead!: (value: NativeEngineSnapshot) => void;
    bridge.getSnapshot.mockImplementationOnce(() => new Promise((resolve) => {
      resolveRead = resolve;
    }));
    const engine = new LiveCaster();
    const observed: StreamStatus[] = [];
    const unsubscribe = engine.subscribe((value) => observed.push(value.state.status));
    emit("live");
    resolveRead(snapshot("idle"));
    await Promise.resolve();

    expect(observed).toEqual(["idle", "live"]);
    expect(engine.getSnapshot().state.status).toBe("live");
    unsubscribe();
  });

  it("ignores older command responses and events, and applies a newer read", async () => {
    let resolveRead!: (value: NativeEngineSnapshot) => void;
    let resolveReconnect!: (value: NativeEngineSnapshot) => void;
    bridge.getSnapshot.mockImplementationOnce(() => new Promise((resolve) => {
      resolveRead = resolve;
    }));
    bridge.reconnect.mockImplementationOnce(() => new Promise((resolve) => {
      resolveReconnect = resolve;
    }));
    const engine = new LiveCaster();
    const observed: StreamStatus[] = [];
    const unsubscribe = engine.subscribe((value) => observed.push(value.state.status));
    const reconnect = engine.reconnect();
    emit("live", 3);
    resolveReconnect(snapshot("reconnecting", 2));
    await reconnect;
    emit("reconnecting", 1);
    emit("reconnecting", 3);
    resolveRead(snapshot("stopping", 4));
    await Promise.resolve();

    expect(observed).toEqual(["idle", "live", "stopping"]);
    unsubscribe();
  });

  it("applies a successful read and keeps receiving events after a failed read", async () => {
    bridge.getSnapshot.mockResolvedValueOnce(snapshot("live")).mockRejectedValueOnce(new Error("read failed"));
    const engine = new LiveCaster();
    const unsubscribe = engine.subscribe(() => undefined);
    await Promise.resolve();
    expect(engine.getSnapshot().state.status).toBe("live");

    const unsubscribeSecond = engine.subscribe(() => undefined);
    await Promise.resolve();
    emit("stopping");
    expect(engine.getSnapshot().state.status).toBe("stopping");
    unsubscribeSecond();
    unsubscribe();
  });
});
