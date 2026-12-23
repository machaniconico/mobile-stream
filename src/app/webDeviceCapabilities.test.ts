import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { collectWebDeviceCapabilities } from "./webDeviceCapabilities";

const installNavigator = (values: Record<string, unknown>) => vi.stubGlobal("navigator", values);

const installCanvas = (getContext: (kind: string) => unknown) =>
  vi.stubGlobal("document", { createElement: vi.fn(() => ({ getContext })) });

const webgl2Context = () => {
  const loseContext = vi.fn();
  const getExtension = vi.fn((name: string) => (name === "WEBGL_lose_context" ? { loseContext } : null));
  return { context: { getExtension }, loseContext, getExtension };
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("collectWebDeviceCapabilities", () => {
  it("WC-01 reports cores, memory and WebGL2 and releases the context", async () => {
    const { context, loseContext, getExtension } = webgl2Context();
    installNavigator({ hardwareConcurrency: 8, deviceMemory: 8 });
    installCanvas((kind) => (kind === "webgl2" ? context : null));

    const report = await collectWebDeviceCapabilities();

    expect(report).toEqual({
      source: "web",
      sampledAt: expect.any(Number),
      memoryGb: 8,
      cpuCores: 8,
      lowRamDevice: null,
      apiLevel: null,
      osMajorVersion: null,
      webgl2: true,
      lowPowerMode: null,
      thermalState: "unknown"
    });
    expect(report.sampledAt).toBeGreaterThan(0);
    expect(loseContext).toHaveBeenCalledTimes(1);
    expect(getExtension.mock.calls.map(([name]) => name)).toEqual(["WEBGL_lose_context"]);
  });

  it("WC-02 normalizes missing, large and invalid values", async () => {
    installCanvas(() => null);
    installNavigator({ hardwareConcurrency: 4 });
    expect((await collectWebDeviceCapabilities()).memoryGb).toBeNull();
    installNavigator({ hardwareConcurrency: 4, deviceMemory: 16 });
    expect((await collectWebDeviceCapabilities()).memoryGb).toBe(8);
    for (const hardwareConcurrency of [0, Number.NaN, "8", 65, 2.5]) {
      installNavigator({ hardwareConcurrency });
      expect((await collectWebDeviceCapabilities()).cpuCores, String(hardwareConcurrency)).toBeNull();
    }
  });

  it("WC-03 distinguishes a missing WebGL2 context from an unknown one", async () => {
    installNavigator({ hardwareConcurrency: 8, deviceMemory: 8 });
    installCanvas(() => null);
    expect((await collectWebDeviceCapabilities()).webgl2).toBe(false);

    installCanvas(() => {
      throw new Error("blocked");
    });
    expect((await collectWebDeviceCapabilities()).webgl2).toBeNull();

    vi.stubGlobal("document", undefined);
    expect((await collectWebDeviceCapabilities()).webgl2).toBeNull();
  });

  it("WC-04 returns an all-null report without a navigator", async () => {
    vi.stubGlobal("navigator", undefined);
    vi.stubGlobal("document", undefined);
    expect(await collectWebDeviceCapabilities()).toMatchObject({
      source: "web",
      memoryGb: null,
      cpuCores: null,
      lowRamDevice: null,
      apiLevel: null,
      osMajorVersion: null,
      webgl2: null,
      lowPowerMode: null,
      thermalState: "unknown"
    });
  });

  it("WC-05 never reads identifying sources", () => {
    const source = readFileSync(new URL("./webDeviceCapabilities.ts", import.meta.url), "utf8");
    for (const forbidden of ["WEBGL_debug_renderer_info", "userAgent", "userAgentData", "navigator.platform"]) {
      expect(source).not.toContain(forbidden);
    }
  });
});
