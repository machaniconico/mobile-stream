/**
 * Independent pre-implementation acceptance tests: MobileLiveCaster deferred
 * stream-quality automation ownership.
 * Clauses: R3-H01, H02, H04, H09, H10a, H11, H12, H13.
 *
 * Written only against the public hook contract. The implementation and prior
 * tests were not read, and nothing is mocked.
 *
 * Host model:
 *  - A committed quality change is shown by the currentTarget passed on later renders.
 *  - The host's next-start quality is `configured`. It changes through
 *    commit() or through onApplyNextTarget(target).
 *  - Decision keys depend on decision content plus status. Repeating the same
 *    decision keeps the same key; any change produces a new key.
 *
 * Labels:
 *  - "control": an unedited session, where B is expected to apply.
 *  - "characterization": depends on React dev-mode behaviour such as StrictMode.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createDefaultStudioProfile } from "../../src/domain/profiles";
import { applyStreamQualityAdvisorTarget } from "../../src/domain/streamQualityAdvisor";
import { createStreamQualityAutomationDecision } from "../../src/domain/streamQualityAutomation";
import { createQualityProfileOwnerState, reduceQualityProfileOwner } from "../../src/domain/streamQualityProfileOwner";
import { useQualityProfileOwner } from "../../src/native/useQualityProfileOwner";

type HookArgs = Parameters<typeof import("../../src/native/useStreamQualityAutomation").useStreamQualityAutomation>[0];
type StreamStatus = HookArgs["streamStatus"];
type Command = "none" | "alert" | "apply-live-target" | "apply-next-target";

interface Target {
  profileId: null;
  profileName: string;
  width: number;
  height: number;
  fps: number;
  videoBitrateKbps: number;
  audioBitrateKbps: number;
  estimatedUploadKbps: number;
}

interface Decision {
  command: Command;
  key: string | null;
  severity: "info" | "warn" | "fail";
  title: string;
  summary: string;
  reason: string;
  action: string;
  currentTarget: Target;
  suggestedTarget: Target | null;
}

// Arming shape confirmed on the baseline: a live "alert" whose suggestedTarget
// is the candidate. If the contract arms through "apply-next-target", change
// this one constant.
const ARM_COMMAND: Command = "alert";

const target = (
  profileName: string,
  width: number,
  height: number,
  fps: number,
  videoBitrateKbps: number,
  audioBitrateKbps: number,
): Target => ({
  profileId: null,
  profileName,
  width,
  height,
  fps,
  videoBitrateKbps,
  audioBitrateKbps,
  estimatedUploadKbps: videoBitrateKbps + audioBitrateKbps,
});

const A = target("A", 1920, 1080, 60, 6000, 160);
const B = target("B", 1280, 720, 30, 3500, 128);
const C = target("C", 960, 540, 24, 900, 64);
const E = target("E", 640, 360, 30, 600, 64);

function decision(
  command: Command,
  status: StreamStatus,
  current: Target,
  suggested: Target | null,
  tag = "",
): Decision {
  const label = `${current.profileName}->${suggested?.profileName ?? "-"}`;
  return {
    command,
    key: command === "none" ? null : [command, status, label, tag].join("|"),
    severity: command === "none" ? "info" : "warn",
    title: `${command} ${label}`,
    summary: `${status} ${label}`,
    reason: "acceptance fixture",
    action: suggested ? `use ${suggested.profileName}` : "none",
    currentTarget: { ...current },
    suggestedTarget: suggested ? { ...suggested } : null,
  };
}

// Minimal DOM stub, then dynamic imports so React loads after the globals exist.
const g = globalThis as Record<string, unknown>;
const saved = { window: g.window, document: g.document };

let React: typeof import("react");
let ReactDOM: typeof import("react-dom");
let ReactDOMClient: typeof import("react-dom/client");
let useStreamQualityAutomation: typeof import("../../src/native/useStreamQualityAutomation").useStreamQualityAutomation;

beforeAll(async () => {
  const win = {
    event: undefined,
    HTMLIFrameElement: class {},
    location: { protocol: "http:" },
  };
  g.window = win;
  g.document = {
    nodeType: 9,
    addEventListener() {},
    defaultView: win,
    activeElement: null,
  };

  React = await import("react");
  ReactDOM = await import("react-dom");
  ReactDOMClient = await import("react-dom/client");

  const mod = await import("../../src/native/useStreamQualityAutomation");
  useStreamQualityAutomation = mod.useStreamQualityAutomation;
});

afterAll(() => {
  for (const name of ["window", "document"] as const) {
    if (saved[name] === undefined) delete g[name];
    else g[name] = saved[name];
  }
});

function Probe({ onPresentation, ...props }: HookArgs & { onPresentation(d: HookArgs["decision"]): void }): null {
  const shown = useStreamQualityAutomation(props);
  React.useEffect(() => onPresentation(shown), [onPresentation, shown]);
  return null;
}

const cleanups: Array<() => void> = [];

afterEach(async () => {
  while (cleanups.length) cleanups.pop()!();
  // React DOM's queued work can still read window after the root unmounts.
  await new Promise<void>((resolve) => setImmediate(resolve));
});

function session(opts: { strict?: boolean } = {}) {
  const container = {
    nodeType: 1,
    tagName: "DIV",
    ownerDocument: g.document,
    addEventListener() {},
    namespaceURI: "http://www.w3.org/1999/xhtml",
  };
  const root = ReactDOMClient.createRoot(container as unknown as Element);
  cleanups.push(() => ReactDOM.flushSync(() => root.unmount()));

  let configured: Target = { ...A };
  let ownership = createQualityProfileOwnerState(applyStreamQualityAdvisorTarget(createDefaultStudioProfile(), A));
  let previousStatus: StreamStatus | null = null;
  const next: Array<HookArgs["decision"]["suggestedTarget"]> = [];
  const live: Array<HookArgs["decision"]["suggestedTarget"]> = [];
  const decisions: HookArgs["decision"][] = [];
  let presented: HookArgs["decision"] | null = null;
  const onPresentation = (d: HookArgs["decision"]) => { presented = d; };

  // Stable handler identities across renders, as a real host would provide.
  const handlers: Pick<HookArgs, "onDecision" | "onApplyNextTarget" | "onApplyLiveTarget"> = {
    onDecision: (d) => decisions.push(d),
    onApplyNextTarget: (write) => {
      const t = write.decision.suggestedTarget;
      if (!t || t.profileId !== null) throw new Error("Expected a custom quality test target");
      next.push({ ...t });
      const nextOwnership = reduceQualityProfileOwner(ownership, { type: "apply-deferred", ...write });
      if (nextOwnership !== ownership) configured = { ...t, profileId: null };
      ownership = nextOwnership;
    },
    onApplyLiveTarget: (t) => {
      live.push({ ...t });
    },
  };

  const s = {
    next,
    live,
    decisions,
    get presented() {
      return presented;
    },
    get configured() {
      return configured;
    },
    commit(t: Target) {
      configured = { ...t };
      ownership = reduceQualityProfileOwner(ownership, {
        type: "operator-update",
        update: (profile) => applyStreamQualityAdvisorTarget(profile, t),
      });
    },
    arm: (status: StreamStatus, t: Target, tag = "") => ({
      ...decision(ARM_COMMAND, status, configured, t, tag),
      deferredArm: { advisorySummary: "Acceptance fixture", advisoryAction: "Review the next target" },
    }),
    noTarget: (status: StreamStatus, tag = "") =>
      decision("alert", status, configured, null, tag),
    healthy: (status: StreamStatus) => decision("none", status, configured, null),
    render(streamStatus: StreamStatus, d: Decision) {
      if (streamStatus === "preparing" && previousStatus !== "preparing") {
        ownership = reduceQualityProfileOwner(ownership, { type: "begin-session", operatorRevision: ownership.operatorRevision });
      }
      previousStatus = streamStatus;
      const el = React.createElement(Probe, {
        decision: d,
        decisionOwner: ownership.owner && { session: ownership.owner.session, operatorRevision: ownership.operatorRevision },
        owner: ownership.owner,
        operatorRevision: ownership.operatorRevision,
        receipt: ownership.receipt,
        streamStatus,
        onPresentation,
        ...handlers,
      });
      ReactDOM.flushSync(() =>
        root.render(opts.strict ? React.createElement(React.StrictMode, null, el) : el),
      );
    },
    start() {
      s.render("preparing", s.healthy("preparing"));
      s.render("live", s.healthy("live"));
    },
  };
  return s;
}

describe("R3-H01 a committed quality change cancels the deferred target", () => {
  it("arm B live under A, commit C, then no-target alerts live and idle: zero applies", () => {
    const s = session();
    s.start();
    s.render("live", s.arm("live", B));

    s.commit(C);
    s.render("live", s.noTarget("live"));
    const idle = s.noTarget("idle");
    s.render("idle", idle);
    s.render("idle", idle);

    expect(s.next).toEqual([]);
    expect(s.configured).toEqual(C);
    expect(s.live).toEqual([]);
  });

  it("direct stop: C commits in the same idle render that ends the session: zero applies", () => {
    const s = session();
    s.start();
    s.render("live", s.arm("live", B));
    s.render("live", s.noTarget("live"));

    s.commit(C);
    s.render("idle", s.noTarget("idle"));

    expect(s.next).toEqual([]);
    expect(s.configured).toEqual(C);
    expect(s.live).toEqual([]);
  });
});

describe("R3-H02 control: an unedited session applies B once, only after live ends", () => {
  const scenario = (strict: boolean) => {
    const s = session({ strict });
    s.start();
    const arm = s.arm("live", B);
    s.render("live", arm);
    s.render("live", arm);
    expect(s.next).toEqual([]);

    s.render("live", s.noTarget("live"));
    expect(s.next).toEqual([]); // never applied while live

    const idle = s.noTarget("idle");
    s.render("idle", idle);
    expect(s.next).toEqual([B]);
    expect(s.configured).toEqual(B);

    s.render("idle", idle);
    s.render("idle", idle);
    s.render("failed", idle);
    s.render("failed", s.noTarget("failed"));
    expect(s.next).toEqual([B]); // no repeats
    expect(s.live).toEqual([]);
  };

  it("control: plain root", () => scenario(false));

  it("characterization: under StrictMode (dev double-invoke)", () => scenario(true));
});

describe("R3-H04 a committed A->C->A round trip still cancels", () => {
  it("separate live renders under C then A, then idle: zero applies", () => {
    const s = session();
    s.start();
    s.render("live", s.arm("live", B));

    s.commit(C);
    s.render("live", s.noTarget("live"));
    s.commit(A);
    s.render("live", s.noTarget("live", "back"));
    s.render("idle", s.noTarget("idle"));

    expect(s.next).toEqual([]);
    expect(s.configured).toEqual(A);
    expect(s.live).toEqual([]);
  });
});

describe("R3-H09 after a commit, the same session cannot re-arm", () => {
  it("further live targets with currentTarget=C do not re-arm", () => {
    const s = session();
    s.start();
    s.render("live", s.arm("live", B));

    s.commit(C);
    s.render("live", s.noTarget("live"));
    s.render("live", s.arm("live", E));
    s.render("live", s.arm("live", B, "again"));
    s.render("idle", s.noTarget("idle"));
    s.render("failed", s.noTarget("failed"));

    expect(s.next).toEqual([]);
    expect(s.configured).toEqual(C);
    expect(s.live).toEqual([]);
  });

  it("fresh terminal decisions carrying a target do not apply", () => {
    const s = session();
    s.start();
    s.render("live", s.arm("live", B));

    s.commit(C);
    s.render("live", s.noTarget("live"));
    s.render("idle", s.arm("idle", E));
    s.render("failed", s.arm("failed", E));

    expect(s.next).toEqual([]);
    expect(s.configured).toEqual(C);
    expect(s.live).toEqual([]);
  });

  it.each(["idle", "failed"] as const)("a direct %s apply cannot override C without a pending target", (status) => {
    const s = session();
    s.start();
    s.render("live", s.arm("live", B, "pre-edit"));
    s.commit(C);
    s.render("live", s.healthy("live"));
    expect(s.next).toEqual([]);
    expect(s.live).toEqual([]);

    s.render(status, decision("apply-next-target", status, C, E, `direct-${status}`));

    expect(s.next).toEqual([]);
    expect(s.configured).toEqual(C);
    expect(s.live).toEqual([]);
  });
});

describe("R3-H10a/H11 the next explicit preparing starts a new ownership session", () => {
  it("H10a: preparing clears the latch, and the old B is not resurrected", () => {
    const s = session();
    s.start();
    s.render("live", s.arm("live", B));

    s.commit(C);
    s.render("live", s.noTarget("live"));
    s.render("idle", s.noTarget("idle"));

    s.render("preparing", s.healthy("preparing"));
    s.render("live", s.healthy("live"));
    s.render("live", s.noTarget("live", "s2"));
    s.render("idle", s.noTarget("idle", "s2"));

    expect(s.next).toEqual([]);
    expect(s.configured).toEqual(C);
    expect(s.live).toEqual([]);
  });

  it("H11: a new session under C may arm a novel E, which applies once after idle", () => {
    const s = session();
    s.start();
    s.render("live", s.arm("live", B));

    s.commit(C);
    s.render("live", s.noTarget("live"));
    s.render("idle", s.noTarget("idle"));
    expect(s.next).toEqual([]);

    s.render("preparing", s.healthy("preparing"));
    s.render("live", s.healthy("live"));
    s.render("live", s.arm("live", E, "s2"));
    expect(s.next).toEqual([]);

    const idle = s.noTarget("idle", "s2");
    s.render("idle", idle);
    s.render("idle", idle);

    expect(s.next).toEqual([E]);
    expect(s.configured).toEqual(E);
    expect(s.live).toEqual([]);
  });
});

describe("R3-H12 a healthy 'none' decision clears the pending target", () => {
  it("arm B, healthy none while live, then idle no-target: zero applies", () => {
    const s = session();
    s.start();
    s.render("live", s.arm("live", B));

    s.render("live", s.healthy("live"));
    s.render("idle", s.noTarget("idle"));

    expect(s.next).toEqual([]);
    expect(s.configured).toEqual(A);
    expect(s.live).toEqual([]);
  });
});

describe("R3-H13 reconnecting", () => {
  it("control: an unchanged reconnect keeps B but still defers it until idle", () => {
    const s = session();
    s.start();
    const arm = s.arm("live", B);
    s.render("live", arm);

    s.render("reconnecting", arm);
    s.render("reconnecting", s.noTarget("reconnecting"));
    expect(s.next).toEqual([]);

    s.render("live", s.noTarget("live"));
    expect(s.next).toEqual([]);

    s.render("idle", s.noTarget("idle"));
    expect(s.next).toEqual([B]);
    expect(s.configured).toEqual(B);
    expect(s.live).toEqual([]);
  });

  it("a quality commit during reconnecting cancels B", () => {
    const s = session();
    s.start();
    s.render("live", s.arm("live", B));

    s.commit(C);
    s.render("reconnecting", s.noTarget("reconnecting"));
    s.render("live", s.noTarget("live"));
    s.render("idle", s.noTarget("idle"));

    expect(s.next).toEqual([]);
    expect(s.configured).toEqual(C);
    expect(s.live).toEqual([]);
  });
});

describe("normal stop and committed diagnostics", () => {
  it.each(["monitor", "stop", "reconnect"] as const)(
    "does not defer a target offered as %s advice",
    (action) => {
      const s = session();
      s.start();
      s.render("live", createStreamQualityAutomationDecision({
        streamStatus: "live", elapsedSeconds: 30,
        advisor: {
          action, severity: "warn", currentTarget: A, suggestedTarget: B,
          reason: "Advisory test", summary: "Keep observing", recommendation: "Review before changing quality",
        },
      }) as Decision);
      s.render("stopping", s.healthy("stopping"));
      s.render("idle", s.healthy("idle"));
      s.render("idle", s.healthy("idle"));

      expect(s.next).toEqual([]);
      expect(s.configured).toEqual(A);
      expect(s.decisions.filter((d) => d.command === "apply-next-target")).toEqual([]);
    },
  );

  it("does not replace an armed target with a later monitor-only suggestion", () => {
    const s = session();
    s.start();
    s.render("live", createStreamQualityAutomationDecision({
      streamStatus: "live", elapsedSeconds: 30,
      advisor: {
        action: "lower-quality", severity: "fail", currentTarget: A, suggestedTarget: B,
        reason: "Sustained failure", summary: "Weak stream", recommendation: "Lower quality",
      },
    }) as Decision);
    s.render("live", createStreamQualityAutomationDecision({
      streamStatus: "live", elapsedSeconds: 30,
      advisor: {
        action: "monitor", severity: "warn", currentTarget: A, suggestedTarget: E,
        reason: "Observation only", summary: "Keep observing", recommendation: "Review before changing quality",
      },
    }) as Decision);
    expect(s.presented?.summary).toBe("Keep observing");
    expect(s.presented?.action).toContain("Review before changing quality");
    expect(s.presented?.action).toContain("Still queued for the next stream: B (3500 kbps / 30fps)");
    expect(s.presented?.action).not.toContain("E (600 kbps");
    expect(s.decisions.some((entry) => entry.action.includes("Still queued"))).toBe(false);
    s.render("stopping", s.healthy("stopping"));
    s.render("idle", s.healthy("idle"));
    expect(s.next).toEqual([B]);
  });

  it.each(["healthy telemetry", "manual edit", "new session"] as const)(
    "does not show a prior queue after %s",
    (reason) => {
      const s = session();
      s.start();
      s.render("live", s.arm("live", B));
      s.render("reconnecting", s.noTarget("reconnecting"));
      expect(s.presented?.action).toContain("Still queued");

      if (reason === "healthy telemetry") s.render("live", s.healthy("live"));
      if (reason === "manual edit") s.commit(C);
      if (reason === "new session") s.start();
      s.render("live", s.noTarget("live"));

      expect(s.presented?.action).not.toContain("Still queued");
      s.render("idle", s.healthy("idle"));
      expect(s.next).toEqual([]);
    },
  );

  it("holds the queued target through stopping and reports only the committed write", () => {
    const s = session({ strict: true });
    s.start();
    s.render("live", s.arm("live", B));
    s.render("stopping", createStreamQualityAutomationDecision({
      streamStatus: "stopping", elapsedSeconds: 30, allowDeferredTarget: false,
      advisor: {
        action: "lower-quality", severity: "fail", currentTarget: A, suggestedTarget: B,
        reason: "Acceptance stopping fixture", summary: "Weak network", recommendation: "Review settings",
      },
    }) as Decision);
    expect(s.next).toEqual([]);

    const idle = s.noTarget("idle");
    s.render("idle", idle);
    expect(s.next).toEqual([B]);
    expect(s.decisions.filter((d) => d.command === "apply-next-target")).toEqual([]);
    s.render("idle", idle);
    s.render("idle", idle);
    expect(s.decisions.filter((d) => d.command === "apply-next-target")).toHaveLength(1);
  });

  it("does not infer a fresh target at cold idle or from stale terminal telemetry", () => {
    const s = session();
    s.render("idle", decision("apply-next-target", "idle", A, B));
    s.start();
    s.render("live", s.arm("live", B));
    s.render("live", s.healthy("live"));
    s.render("stopping", s.healthy("stopping"));
    s.render("idle", decision("apply-next-target", "idle", A, E));
    expect(s.next).toEqual([]);
    expect(s.configured).toEqual(A);
    expect(s.decisions.filter((d) => d.command === "apply-next-target")).toEqual([]);
  });

  it("holds a valid candidate if the first idle snapshot has no active-stream telemetry", () => {
    const s = session();
    s.start();
    s.render("live", s.arm("live", B));
    s.render("stopping", s.healthy("stopping"));
    s.render("idle", s.healthy("idle"));
    expect(s.next).toEqual([B]);
  });

  it("does not announce a deferred target after live adjustment used the session's opportunity", () => {
    const s = session();
    s.start();
    const liveTarget = { ...A, videoBitrateKbps: 4900 };
    s.render("live", decision("apply-live-target", "live", A, liveTarget));
    expect(s.live).toEqual([liveTarget]);
    const offered = createStreamQualityAutomationDecision({
      streamStatus: "live", elapsedSeconds: 30,
      advisor: {
        action: "lower-quality", severity: "fail", currentTarget: A, suggestedTarget: B,
        reason: "Resolution pressure", summary: "Quality needs attention", recommendation: "Review the next target",
      },
    }) as Decision;
    s.render("live", offered);
    expect(s.presented?.title).not.toBe("Quality downgrade armed");
    expect(s.decisions.some((d) => d.title === "Quality downgrade armed")).toBe(false);
    s.render("idle", s.noTarget("idle"));
    expect(s.next).toEqual([]);
  });
});

describe("the React profile owner setter", () => {
  it("rejects a queued write after mixed quality and destination ABA in one React batch", () => {
    const container = {
      nodeType: 1, tagName: "DIV", ownerDocument: g.document, addEventListener() {},
      namespaceURI: "http://www.w3.org/1999/xhtml",
    };
    const root = ReactDOMClient.createRoot(container as unknown as Element);
    cleanups.push(() => ReactDOM.flushSync(() => root.unmount()));
    const initialProfile = () => applyStreamQualityAdvisorTarget(createDefaultStudioProfile(), A);
    let state!: ReturnType<typeof useQualityProfileOwner>;
    function OwnerProbe() {
      state = useQualityProfileOwner(initialProfile);
      return null;
    }
    ReactDOM.flushSync(() => root.render(React.createElement(React.StrictMode, null, React.createElement(OwnerProbe))));
    ReactDOM.flushSync(() => state.beginQualitySession(state.operatorRevision));
    const { owner, profile: original } = state;
    if (!owner) throw new Error("Expected an owned session");

    ReactDOM.flushSync(() => {
      state.setProfile((latest) => applyStreamQualityAdvisorTarget(latest, C));
      state.setProfile((latest) => ({ ...latest, destination: { ...latest.destination, serverUrl: "rtmp://test.invalid/live" } }));
      state.setProfile(original);
      state.commitDeferredQuality({ owner, decision: decision("apply-next-target", "idle", A, B) });
    });

    expect(state.profile).toBe(original);
    expect(state.operatorRevision - owner.operatorRevision).toBe(3);
    expect(state.receipt).toBeNull();
  });
});
