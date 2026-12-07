import { describe, expect, it } from "vitest";
import { createDefaultStudioProfile } from "../../src/domain/profiles";
import {
  createQualityProfileOwnerState,
  reduceQualityProfileOwner,
} from "../../src/domain/streamQualityProfileOwner";

type State = ReturnType<typeof createQualityProfileOwnerState>;
type Action = Parameters<typeof reduceQualityProfileOwner>[1];
type Profile = State["profile"];
type Deferred = Extract<Action, { type: "apply-deferred" }>;
type Decision = Deferred["decision"];
type Owner = Deferred["owner"];

const SECRET_KEY = "sentinel-stream-key-must-not-leak";
const SECRET_URL = "rtmp://sentinel-ingest.example.invalid/live";
const QUALITY = ["width", "height", "fps", "videoBitrateKbps", "audioBitrateKbps"] as const;
const DESTINATION = ["platform", "presetId", "protocol", "serverUrl", "streamKey"] as const;

function baseProfile(): Profile {
  const p = createDefaultStudioProfile();
  return { ...p, destination: { ...p.destination, serverUrl: SECRET_URL, streamKey: SECRET_KEY } };
}
const run = (s: State, ...actions: Action[]) =>
  actions.reduce((acc, a) => reduceQualityProfileOwner(acc, a), s);
const alt = (n: number, a: number, b: number) => (n === a ? b : a);
const nextFps = (fps: Profile["quality"]["fps"]) => fps === 24 ? 30 : 24;
const numeric = (q: Record<(typeof QUALITY)[number], number> | null) =>
  q && Object.fromEntries(QUALITY.map((k) => [k, q[k]]));

function decisionFor(p: Profile): Decision {
  const q = p.quality;
  const target = (o: { width: number; height: number; fps: number; v: number; a: number }, name: string) => ({
    profileId: null, profileName: name, width: o.width, height: o.height, fps: o.fps,
    videoBitrateKbps: o.v, audioBitrateKbps: o.a, estimatedUploadKbps: o.v + o.a,
  });
  return {
    command: "apply-next-target", key: "acceptance-step-down", severity: "warn",
    title: "Reduce quality", summary: "Upload constrained", reason: "sustained dropped frames",
    action: "Apply next target",
    currentTarget: target({ width: q.width, height: q.height, fps: q.fps, v: q.videoBitrateKbps, a: q.audioBitrateKbps }, q.name),
    suggestedTarget: target({
      width: alt(q.width, 960, 854), height: alt(q.height, 540, 480), fps: alt(q.fps, 24, 30),
      v: alt(q.videoBitrateKbps, 1800, 1500), a: alt(q.audioBitrateKbps, 96, 64),
    }, "Step down"),
  };
}
function started(s: State = createQualityProfileOwnerState(baseProfile())) {
  const state = run(s, { type: "begin-session", operatorRevision: s.operatorRevision });
  expect(state.owner).not.toBeNull();
  return { state, owner: { ...(state.owner as Owner) } };
}
const apply = (s: State, owner: Owner, decision: Decision = decisionFor(s.profile)) =>
  run(s, { type: "apply-deferred", owner, decision });

describe("quality profile owner state (R3 acceptance)", () => {
  it.each(DESTINATION)("H03 destination %s edit bumps operator revision and stales the earlier stamp", (field) => {
    const { state, owner } = started();
    const d = state.profile.destination;
    const alternatives = {
      platform: d.platform === "custom" ? "twitch" : "custom",
      presetId: d.presetId === "custom-rtmps" ? "custom-rtmp" : "custom-rtmps",
      protocol: d.protocol === "rtmp" ? "rtmps" : "rtmp",
      serverUrl: "rtmps://updated-ingest.example.invalid/live",
      streamKey: "alternate-placeholder-key",
    } satisfies Pick<Profile["destination"], (typeof DESTINATION)[number]>;
    const changed = { ...d, [field]: alternatives[field] };
    const s1 = run(state, { type: "operator-update", update: { ...state.profile, destination: changed } });
    expect(s1.operatorRevision).toBeGreaterThan(state.operatorRevision);
    expect(s1.owner).toEqual(owner);
    expect(apply(s1, owner)).toEqual(s1);
  });

  it.each(QUALITY)("H03 quality %s edit bumps operator revision and stales the earlier stamp", (field) => {
    const { state, owner } = started();
    const s1 = run(state, { type: "operator-update", update: (c) => ({ ...c, quality: { ...c.quality, [field]: field === "fps" ? nextFps(c.quality.fps) : c.quality[field] + 2 } }) });
    expect(s1.operatorRevision).toBeGreaterThan(state.operatorRevision);
    expect(apply(s1, owner)).toEqual(s1);
  });

  it("H05 batched quality/destination ABA queued ahead of the writer still rejects the stamp", () => {
    const { state, owner } = started();
    const s1 = run(state,
      { type: "operator-update", update: (c) => ({ ...c, quality: { ...c.quality, width: c.quality.width + 2 } }) },
      { type: "operator-update", update: (c) => ({ ...c, destination: { ...c.destination, streamKey: "aba-other.invalid" } }) },
      { type: "operator-update", update: (c) => ({ ...c, quality: { ...c.quality, width: c.quality.width - 2 }, destination: { ...c.destination, streamKey: SECRET_KEY } }) });
    expect(s1.profile).toEqual(state.profile);
    expect(s1.operatorRevision).toBeGreaterThan(state.operatorRevision);
    expect(s1.owner).toEqual(owner);
    expect(apply(s1, owner)).toEqual(s1);
  });

  it("H08 numerically equal quality, copied destination and display-only edits do not bump", () => {
    const { state, owner } = started();
    const s1 = run(state,
      { type: "operator-update", update: { ...state.profile, quality: { ...state.profile.quality }, destination: structuredClone(state.profile.destination) } },
      { type: "operator-update", update: (c) => ({ ...c, quality: { ...c.quality, fps: c.quality.fps, width: Number(String(c.quality.width)) } }) },
      { type: "operator-update", update: (c) => ({ ...c, quality: { ...c.quality, name: "Renamed" }, destination: { ...c.destination, id: "dest-renamed", name: "Renamed dest" } }) });
    expect(s1.operatorRevision).toBe(state.operatorRevision);
    expect(s1.profile.destination.name).toBe("Renamed dest");
    const decision = decisionFor(s1.profile);
    expect(numeric(apply(s1, owner, decision).profile.quality)).toEqual(numeric(decision.suggestedTarget));
  });

  it("H06 cold state and forged/stale stamps are rejected without receipt or change", () => {
    const cold = createQualityProfileOwnerState(baseProfile());
    expect(cold.owner).toBeNull();
    expect(cold.receipt).toBeNull();
    for (const session of [0, 1, 2]) expect(apply(cold, { session, operatorRevision: cold.operatorRevision })).toEqual(cold);
    const { state, owner } = started(cold);
    expect(apply(state, { ...owner, session: owner.session + 1 })).toEqual(state);
    expect(apply(state, { ...owner, session: owner.session - 1 })).toEqual(state);
    expect(apply(state, { ...owner, operatorRevision: owner.operatorRevision + 1 })).toEqual(state);
  });

  it("H10b restart invalidates the old epoch even with unchanged revision and clears the receipt", () => {
    const { state, owner: first } = started();
    const committed = apply(state, first);
    expect(committed.receipt).not.toBeNull();
    const restarted = run(committed, { type: "begin-session", operatorRevision: committed.operatorRevision });
    const second = restarted.owner as Owner;
    expect(second.session).toBeGreaterThan(first.session);
    expect(second.operatorRevision).toBe(first.operatorRevision);
    expect(restarted.receipt).toBeNull();
    const back = run(restarted, { type: "live-automation-update", update: (c) => ({ ...c, quality: { ...state.profile.quality } }) });
    expect(apply(back, first)).toEqual(back);
    expect(apply(back, second).receipt?.owner).toEqual(second);
  });

  it("H14 unrelated fields, copies and an actual mix change survive the deferred write", () => {
    const { state, owner } = started();
    const s1 = run(state,
      { type: "operator-update", update: (c) => ({ ...c, broadcastMixer: { ...c.broadcastMixer, mic: { volume: 0.37, muted: true } } }) },
      { type: "live-automation-update", update: (c) => ({ ...c, broadcastMixer: { ...c.broadcastMixer, chatReadout: { ...c.broadcastMixer.chatReadout, muted: !c.broadcastMixer.chatReadout.muted } } }) },
      { type: "operator-update", update: (c) => ({ ...c, destination: { ...c.destination } }) });
    expect(s1.operatorRevision).toBe(state.operatorRevision);
    const decision = decisionFor(s1.profile);
    const after = apply(s1, owner, decision);
    expect(numeric(after.profile.quality)).toEqual(numeric(decision.suggestedTarget));
    expect(after.profile.broadcastMixer.mic).toEqual({ volume: 0.37, muted: true });
    for (const key of Object.keys(s1.profile) as (keyof Profile)[]) {
      if (key !== "quality") expect(after.profile[key]).toEqual(s1.profile[key]);
    }
  });

  it("H15 live automated writes do not bump operator revision and preserve the owner", () => {
    const { state, owner } = started();
    const s1 = run(state, { type: "live-automation-update", update: (c) => ({ ...c, quality: { ...c.quality, videoBitrateKbps: c.quality.videoBitrateKbps + 100 } }) });
    expect(s1.operatorRevision).toBe(state.operatorRevision);
    expect(s1.owner).toEqual(owner);
    expect(s1.receipt).toBeNull();
    expect(s1.profile.quality.videoBitrateKbps).toBe(state.profile.quality.videoBitrateKbps + 100);
    const after = apply(s1, owner);
    expect(after.receipt).not.toBeNull();
    expect(after.operatorRevision).toBe(state.operatorRevision);
  });

  it("H16 stamp and receipt carry only safe metadata; receipt committed exactly once", () => {
    const { state, owner } = started();
    expect(Object.keys(state.owner as Owner).sort()).toEqual(["operatorRevision", "session"]);
    const decision = decisionFor(state.profile);
    const committed = apply(state, owner, decision);
    expect(committed.receipt).toEqual({ owner, decision });
    expect(Object.keys(committed.receipt as object).sort()).toEqual(["decision", "owner"]);
    for (const blob of [state.owner, committed.owner, committed.receipt]) {
      expect(JSON.stringify(blob)).not.toContain(SECRET_KEY);
      expect(JSON.stringify(blob)).not.toContain("sentinel");
    }
    expect(apply(committed, owner, decision)).toEqual(committed);
    const reverted = run(committed, { type: "live-automation-update", update: (c) => ({ ...c, quality: { ...state.profile.quality } }) });
    expect(apply(reverted, owner, decision)).toEqual(reverted);
    const edited = run(committed, { type: "operator-update", update: (c) => ({ ...c, quality: { ...c.quality, fps: nextFps(c.quality.fps) } }) });
    expect(edited.receipt).toEqual(committed.receipt);
  });

  it("no-op deferred write produces no receipt or state change and keeps the stamp usable", () => {
    const { state, owner } = started();
    const d = decisionFor(state.profile);
    expect(apply(state, owner, { ...d, suggestedTarget: { ...d.currentTarget } })).toEqual(state);
    expect(apply(state, owner, d).receipt).toEqual({ owner, decision: d });
  });

  it("stale prepare revision never authorizes later updates", () => {
    const cold = createQualityProfileOwnerState(baseProfile());
    const preparedAt = cold.operatorRevision;
    const edited = run(cold, { type: "operator-update", update: (c) => ({ ...c, quality: { ...c.quality, height: c.quality.height + 2 } }) });
    const s = run(edited, { type: "begin-session", operatorRevision: preparedAt });
    const stamp = { ...(s.owner as Owner) };
    expect(stamp.operatorRevision).toBe(preparedAt);
    expect(apply(s, stamp)).toEqual(s);
    const later = run(s,
      { type: "live-automation-update", update: (c) => ({ ...c, quality: { ...c.quality, fps: nextFps(c.quality.fps) } }) },
      { type: "operator-update", update: (c) => ({ ...c, destination: { ...c.destination } }) },
      { type: "operator-update", update: (c) => ({ ...c, broadcastMixer: { ...c.broadcastMixer, appAudio: { volume: 0.5, muted: true } } }) });
    expect(later.owner).toEqual(stamp);
    expect(apply(later, stamp)).toEqual(later);
  });
});
