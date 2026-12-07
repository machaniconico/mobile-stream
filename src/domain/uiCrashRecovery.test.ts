import { describe, expect, it } from "vitest";
import { createUiCrashIncident } from "./uiCrashRecovery";

describe("UI crash recovery incidents", () => {
  it("creates unique privacy-safe incident metadata without accepting error content", () => {
    const first = createUiCrashIncident("mobile", 1, 1_725_000_000_000);
    const second = createUiCrashIncident("mobile", 2, 1_725_000_000_000);

    expect(first).toMatchObject({
      surface: "mobile",
      occurredAt: "2024-08-30T06:40:00.000Z",
      attempt: 1
    });
    expect(first.id).toMatch(/^ui-mobile-[a-z0-9]+-[a-z0-9]+$/);
    expect(second.id).not.toBe(first.id);
    expect(second.attempt).toBe(2);
  });

  it("bounds hostile clock and retry values", () => {
    expect(createUiCrashIncident("web", Number.POSITIVE_INFINITY, Number.NaN)).toMatchObject({
      surface: "web",
      occurredAt: "1970-01-01T00:00:00.000Z",
      attempt: 1
    });
    expect(createUiCrashIncident("web", 5_000, -100)).toMatchObject({
      occurredAt: "1970-01-01T00:00:00.000Z",
      attempt: 999
    });
  });
});
