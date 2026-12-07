import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultStudioProfile } from "../domain/profiles";
import { createSceneFromTemplate } from "../domain/scene";
import { MockLiveCaster } from "./MockLiveCaster";

const prepare = (engine: MockLiveCaster, id: string) => {
  const profile = createDefaultStudioProfile();
  return engine.prepare(createSceneFromTemplate("main"), {
    ...profile,
    destination: { ...profile.destination, streamKey: "mock-only-0123456789" }
  }, id);
};

describe("MockLiveCaster transport", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("cannot start the next preparation from a previous reconnect timer", async () => {
    const engine = new MockLiveCaster();
    await prepare(engine, "first");
    await engine.start();
    await engine.reconnect();
    expect(engine.getSnapshot().state.status).toBe("reconnecting");
    await engine.stop();
    await vi.advanceTimersByTimeAsync(450);
    expect(engine.getSnapshot().state.status).toBe("idle");

    await prepare(engine, "second");
    await vi.advanceTimersByTimeAsync(450);
    expect(engine.getSnapshot().state.status).toBe("preparing");
  });

  it("keeps the first stop completion when stop is requested twice", async () => {
    const engine = new MockLiveCaster();
    await prepare(engine, "first");
    await engine.start();
    await engine.stop();
    await vi.advanceTimersByTimeAsync(200);
    await engine.stop();
    await vi.advanceTimersByTimeAsync(250);
    expect(engine.getSnapshot().state.status).toBe("idle");

    await prepare(engine, "second");
    await engine.start();
    await vi.advanceTimersByTimeAsync(200);
    expect(engine.getSnapshot().state.status).toBe("live");
  });
});
