import { describe, expect, it, vi } from "vitest";
import {
  shouldRunInitialDeviceQualityDiagnosis,
  type StoredProfileState
} from "./initialDeviceQualityDiagnosis";

describe("initial device quality diagnosis gate", () => {
  it("IG-01 never claims unless the stored profile is absent", async () => {
    const states: StoredProfileState[] = ["present", "corrupt", "unavailable"];
    for (const storedProfileState of states) {
      const claim = vi.fn(() => true);
      await expect(
        shouldRunInitialDeviceQualityDiagnosis({ storedProfileState, e2eActive: false, claim })
      ).resolves.toBe(false);
      expect(claim, storedProfileState).not.toHaveBeenCalled();
    }
  });

  it("IG-02 never claims while E2E is active", async () => {
    const claim = vi.fn(() => true);

    await expect(
      shouldRunInitialDeviceQualityDiagnosis({ storedProfileState: "absent", e2eActive: true, claim })
    ).resolves.toBe(false);
    expect(claim).not.toHaveBeenCalled();
  });

  it("IG-03 follows the claim result for an absent profile", async () => {
    for (const claimed of [true, false]) {
      for (const claim of [vi.fn(() => claimed), vi.fn(async () => claimed)]) {
        await expect(
          shouldRunInitialDeviceQualityDiagnosis({ storedProfileState: "absent", e2eActive: false, claim })
        ).resolves.toBe(claimed);
        expect(claim).toHaveBeenCalledTimes(1);
      }
    }
  });

  it("IG-04 treats a throwing, rejecting or non-boolean claim as false", async () => {
    const claims: Array<() => boolean | Promise<boolean>> = [
      () => {
        throw new Error("sync failure");
      },
      async () => {
        throw new Error("async failure");
      },
      () => "true" as unknown as boolean,
      () => 1 as unknown as boolean,
      async () => "true" as unknown as boolean,
      async () => 1 as unknown as boolean
    ];
    for (const claim of claims) {
      await expect(
        shouldRunInitialDeviceQualityDiagnosis({ storedProfileState: "absent", e2eActive: false, claim })
      ).resolves.toBe(false);
    }
  });
});
