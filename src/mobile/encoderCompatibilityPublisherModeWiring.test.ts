import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("MobileApp encoder compatibility publisher mode wiring", () => {
  it("MA-01 recomputes the displayed encoder check when the publisher mode changes", () => {
    const source = readFileSync(new URL("./MobileApp.tsx", import.meta.url), "utf8");

    expect(source).toContain("[encoderCompatibilityState, profile.quality, profile.androidPublisherMode]");
  });
});
