import { describe, expect, it } from "vitest";
import { LatestSceneCoordinator } from "./latestSceneCoordinator";

describe("LatestSceneCoordinator", () => {
  it("does not replace an optimistic child update during a rerender with the same stale parent prop", () => {
    const initial = { revision: 1, rig: "initial" };
    const manualEdit = { revision: 2, rig: "manual" };
    const coordinator = new LatestSceneCoordinator(initial);

    coordinator.publish(manualEdit);

    expect(coordinator.observeSceneProp(initial)).toBe(manualEdit);
    expect(coordinator.current()).toBe(manualEdit);
  });

  it("accepts a genuinely newer parent scene after an optimistic update", () => {
    const initial = { revision: 1 };
    const optimistic = { revision: 2 };
    const normalizedByParent = { revision: 3 };
    const coordinator = new LatestSceneCoordinator(initial);

    coordinator.publish(optimistic);

    expect(coordinator.observeSceneProp(normalizedByParent)).toBe(normalizedByParent);
    expect(coordinator.current()).toBe(normalizedByParent);
  });
});
