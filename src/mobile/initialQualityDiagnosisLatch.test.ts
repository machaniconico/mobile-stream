import { beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({
  module: undefined as { claimInitialQualityDiagnosis?: () => Promise<unknown> } | undefined
}));

vi.mock("react-native", () => ({
  NativeModules: {
    get LiveCasterNative() {
      return native.module;
    }
  }
}));

const claim = async () => {
  const { claimInitialQualityDiagnosis } = await import("./initialQualityDiagnosisLatch");
  return claimInitialQualityDiagnosis();
};

describe("mobile initial diagnosis latch", () => {
  beforeEach(() => {
    vi.resetModules();
    native.module = undefined;
  });

  it("LT-01 returns false without the module or the method", async () => {
    await expect(claim()).resolves.toBe(false);

    vi.resetModules();
    native.module = {};
    await expect(claim()).resolves.toBe(false);
  });

  it("LT-01 returns false when the native call rejects", async () => {
    native.module = {
      claimInitialQualityDiagnosis: async () => {
        throw new Error("native failure");
      }
    };

    await expect(claim()).resolves.toBe(false);
  });

  it("LT-01 returns true only for a literal true", async () => {
    for (const [value, expected] of [
      [true, true],
      [false, false],
      ["true", false],
      [1, false],
      [null, false],
      [undefined, false]
    ] as Array<[unknown, boolean]>) {
      vi.resetModules();
      const method = vi.fn(async () => value);
      native.module = { claimInitialQualityDiagnosis: method };

      await expect(claim()).resolves.toBe(expected);
      expect(method).toHaveBeenCalledTimes(1);
    }
  });
});
