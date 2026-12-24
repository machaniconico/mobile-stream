// S7 independent acceptance tests (SPEC §7.1, OB-DOM). Locked before implementation.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  applyOnboardingChatPreset,
  applyOnboardingQualityPreset,
  applyOnboardingStreamStyle,
  canOpenOnboardingWizard,
  createInitialOnboardingState,
  createOnboardingReadinessSummary,
  createOnboardingUiState,
  formatOnboardingStepIndicator,
  formatOnboardingStepIndicatorLabel,
  isCanonicalOnboardingStateJson,
  isOnboardingMixerChannelEnabled,
  normalizeOnboardingState,
  onboardingAvatarTransform,
  onboardingCopy,
  onboardingQualityPresetIds,
  onboardingStateMaxJsonLength,
  parseOnboardingState,
  reduceOnboarding,
  resolveInitialOnboardingVisibility,
  resolveOnboardingChatPreset,
  resolveOnboardingQualityPresetId,
  resolveOnboardingStreamStyle,
  selectOnboardingPresentation,
  serializeOnboardingState,
  setOnboardingCustomServerUrl,
  setOnboardingHeadphonesOnly,
  setOnboardingMixerChannelEnabled,
  setOnboardingStreamKey,
  shouldShowOnboardingBanner
} from "./onboarding";

// @ts-ignore -- 既存 domain export の定義ファイルに依存せず名前で解決する (Vite の import.meta.glob)
const domainModules = import.meta.glob(["./*.ts", "!./*.test.ts"], { eager: true }) as Record<string, Record<string, unknown>>;
const pick = <T = any>(name: string): T => {
  for (const module of Object.values(domainModules)) {
    if (name in module) return module[name] as T;
  }
  throw new Error(`domain export not found: ${name}`);
};

const createDefaultStudioProfile = pick("createDefaultStudioProfile");
const createDefaultScene = pick("createDefaultScene");
const createSource = pick("createSource");
const createSceneFromTemplate = pick("createSceneFromTemplate");
const inferAvatarIllustrationRig = pick("inferAvatarIllustrationRig");
const applyDestinationPreset = pick("applyDestinationPreset");
const applyCustomQualitySettings = pick("applyCustomQualitySettings");
const applyEmergencyBroadcastMute = pick("applyEmergencyBroadcastMute");
const createReadinessReport = pick("createReadinessReport");
const resolveChatOverlayStyle = pick("resolveChatOverlayStyle");
const chatOverlayStylePresetIds = pick<readonly string[]>("chatOverlayStylePresetIds");
const qualityProfiles = pick("qualityProfiles");

const S0: any = { version: 1, status: "pending", lastStepIndex: 0 };
const ENV0: any = { streamStatus: "idle", privacyShieldSceneActive: false, e2eActive: false };
const ISO = "2026-12-25T01:02:03.456Z";
const KEY = ["sk", "live", "fixture", "123456"].join("-");
const STATUSES = ["pending", "completed", "skipped"] as const;
const STEPS = [0, 1, 2, 3] as const;
const STREAM_STATUSES = ["idle", "preparing", "live", "reconnecting", "stopping", "failed"] as const;
const UNSAFE_STATUSES = STREAM_STATUSES.slice(1);
const COMPLETED_JSON = `{"version":1,"status":"completed","lastStepIndex":3,"completedAt":"${ISO}"}`;
const PENDING_JSON = `{"version":1,"status":"pending","lastStepIndex":0}`;

const st = (status: string, lastStepIndex: number, completedAt?: string): any =>
  completedAt === undefined ? { version: 1, status, lastStepIndex } : { version: 1, status, lastStepIndex, completedAt };
const loaded = (state: any): any => ({ status: "loaded", state });
const baseInput: any = {
  storedProfileState: "absent",
  e2eActive: false,
  persisted: { status: "absent" },
  storageAvailable: true,
  streamStatus: "idle"
};
const gate = (patch: Record<string, unknown> = {}) => resolveInitialOnboardingVisibility({ ...baseInput, ...patch });

const startupEvent = (persisted: any, patch: Record<string, unknown> = {}): any => ({
  type: "startup-resolved",
  visibility: gate({ persisted, ...patch }),
  persisted
});
const resolved = (persisted: any = null, patch: Record<string, unknown> = {}): any =>
  reduceOnboarding(
    createOnboardingUiState(),
    startupEvent(persisted === null ? { status: "absent" } : loaded(persisted), patch),
    ENV0
  ).state;
const step = (state: any, type: string, extra: Record<string, unknown> = {}, env: any = ENV0): any =>
  reduceOnboarding(state, { type, ...extra } as any, env);
const opened = (persisted: any = null): any => step(resolved(persisted), "open").state;
const expectNoop = (state: any, event: string, extra: Record<string, unknown> = {}, env: any = ENV0) => {
  const transition = step(state, event, extra, env);
  expect(transition.state).toBe(state);
  expect(transition.persist).toBeNull();
};

const deepFreeze = <T>(value: T): T => {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.values(value as object).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
};

const kinds = (scene: any) => scene.sources.map((source: any) => source.kind);
const byId = (scene: any, id: string) => scene.sources.find((source: any) => source.id === id);
const byKind = (scene: any, kind: string) => scene.sources.find((source: any) => source.kind === kind);
const withSources = (scene: any, sources: any[]) => ({ ...scene, sources });
const qualityPreset = (id: string): any => Object.values(qualityProfiles as any).find((preset: any) => preset.id === id);

describe("OB-DOM state, normalization and parsing", () => {
  it("OB-DOM-01 initial state is pending at step zero", () => {
    const first = createInitialOnboardingState();
    expect(first).toEqual(S0);
    expect(Object.keys(first)).toHaveLength(3);
    expect(createInitialOnboardingState()).not.toBe(first);
  });

  it("OB-DOM-02 normalize keeps every valid status and step", () => {
    for (const status of STATUSES) {
      for (const index of STEPS) {
        const result = normalizeOnboardingState(st(status, index));
        expect(result).toEqual(st(status, index));
        expect(Object.keys(result!)).toEqual(["version", "status", "lastStepIndex"]);
      }
    }
  });

  it("OB-DOM-03 normalize rejects non objects and unknown versions or statuses", () => {
    const inputs: unknown[] = [
      null, undefined, "x", 1, [], {}, { ...S0, version: 2 }, { ...S0, version: "1" },
      { ...S0, status: "done" }, { version: 1, lastStepIndex: 0 }
    ];
    for (const input of inputs) expect(normalizeOnboardingState(input), JSON.stringify(input)).toBeNull();
  });

  it("OB-DOM-04 normalize falls back to step zero for invalid step indexes", () => {
    for (const lastStepIndex of [-1, 4, 1.5, "2", Number.NaN, null]) {
      expect(normalizeOnboardingState({ version: 1, status: "skipped", lastStepIndex }), String(lastStepIndex))
        .toEqual(st("skipped", 0));
    }
    expect(normalizeOnboardingState({ version: 1, status: "skipped" })).toEqual(st("skipped", 0));
  });

  it("OB-DOM-05 completedAt survives only on completed states with a valid date", () => {
    expect(normalizeOnboardingState(st("completed", 3, ISO))!.completedAt).toBe(ISO);
    expect(normalizeOnboardingState(st("completed", 3, "2026-12-25T01:02:03Z"))!.completedAt)
      .toBe("2026-12-25T01:02:03.000Z");
    const tooLong = `2026-12-25T01:02:03.${"4".repeat(15)}+00:00`;
    expect(tooLong).toHaveLength(41);
    for (const completedAt of ["not-a-date", tooLong, 123, "+275760-09-13T00:00:00.000Z"]) {
      const result = normalizeOnboardingState({ ...st("completed", 3), completedAt })!;
      expect("completedAt" in result, String(completedAt)).toBe(false);
    }
    for (const status of ["pending", "skipped"]) {
      expect("completedAt" in normalizeOnboardingState(st(status, 1, ISO))!).toBe(false);
    }
  });

  it("OB-DOM-06 normalize whitelists own keys and drops secrets", () => {
    const result = normalizeOnboardingState({
      ...S0, streamKey: KEY, serverUrl: "rtmps://x/y", token: "t", email: "a@b.c"
    })!;
    expect(Object.keys(result)).toHaveLength(3);
    for (const secret of [KEY, "rtmps", "a@b.c"]) expect(JSON.stringify(result)).not.toContain(secret);
    expect(normalizeOnboardingState(Object.create({ version: 1, status: "completed", lastStepIndex: 2 }))).toBeNull();
  });

  it("OB-DOM-07 serialize emits canonical JSON or null", () => {
    const outputs = [
      serializeOnboardingState(S0),
      serializeOnboardingState(st("completed", 3, ISO)),
      serializeOnboardingState({ ...S0, streamKey: KEY }),
      serializeOnboardingState({ version: 2 }),
      serializeOnboardingState(null)
    ];
    expect(outputs).toEqual([PENDING_JSON, COMPLETED_JSON, PENDING_JSON, null, null]);
    for (const output of outputs.filter((value) => value !== null)) {
      expect(isCanonicalOnboardingStateJson(output)).toBe(true);
    }
  });

  it("OB-DOM-08 parse classifies absent corrupt and loaded inputs", () => {
    for (const input of [null, undefined, ""]) expect(parseOnboardingState(input)).toEqual({ status: "absent" });
    for (const input of [42, {}, "{", "null", "[]", '{"version":3,"status":"pending","lastStepIndex":0}']) {
      expect(parseOnboardingState(input), JSON.stringify(input)).toEqual({ status: "corrupt" });
    }
    expect(parseOnboardingState(' {"lastStepIndex":9,"status":"skipped","version":1,"streamKey":"x"} '))
      .toEqual(loaded(st("skipped", 0)));
  });

  it("OB-DOM-09 parse enforces the 256 code unit limit", () => {
    expect(onboardingStateMaxJsonLength).toBe(256);
    expect(parseOnboardingState(PENDING_JSON.padEnd(256, " ")).status).toBe("loaded");
    expect(parseOnboardingState(PENDING_JSON.padEnd(257, " ")).status).toBe("corrupt");
  });

  it("OB-DOM-10 serialize then parse round trips every state", () => {
    for (const status of STATUSES) {
      for (const index of STEPS) {
        const state = status === "completed" ? st(status, index, ISO) : st(status, index);
        expect(parseOnboardingState(serializeOnboardingState(state))).toEqual(loaded(state));
      }
    }
  });

  it("OB-DOM-11 canonical pattern accepts only the exact wire format", () => {
    for (const json of [PENDING_JSON, COMPLETED_JSON, '{"version":1,"status":"completed","lastStepIndex":0}']) {
      expect(isCanonicalOnboardingStateJson(json), json).toBe(true);
    }
    const rejected: unknown[] = [
      `${PENDING_JSON}\n`,
      ` ${PENDING_JSON}`,
      '{"status":"pending","version":1,"lastStepIndex":0}',
      '{"version":1,"status":"pending","lastStepIndex":4}',
      `{"version":1,"status":"pending","lastStepIndex":0,"completedAt":"${ISO}"}`,
      '{"version":1,"status":"pending","lastStepIndex":0,"extra":1}',
      '{"version":"1","status":"pending","lastStepIndex":0}',
      '{"version":1,"status":"completed","lastStepIndex":3,"completedAt":"2026-12-25T01:02:03Z"}',
      PENDING_JSON.padEnd(257, " "),
      42,
      null,
      {}
    ];
    for (const json of rejected) expect(isCanonicalOnboardingStateJson(json), JSON.stringify(json)).toBe(false);
  });
});

describe("OB-DOM initial visibility gate", () => {
  it("OB-DOM-12 gate shows the banner only when all five conditions hold", () => {
    expect(gate()).toEqual({ bannerVisible: true, wizardOpen: false, resumeStepIndex: 0, reason: "eligible" });
    expect(gate({ persisted: loaded(st("pending", 2)) }))
      .toEqual({ bannerVisible: true, wizardOpen: false, resumeStepIndex: 2, reason: "eligible" });
  });

  it("OB-DOM-13 gate hides the banner for each single violated condition", () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ e2eActive: true }, "e2e-active"],
      [{ storageAvailable: false }, "storage-unavailable"],
      [{ persisted: { status: "unavailable" } }, "storage-unavailable"],
      ...UNSAFE_STATUSES.map((streamStatus): [Record<string, unknown>, string] => [{ streamStatus }, "stream-active"]),
      ...["present", "corrupt", "unavailable"].map(
        (storedProfileState): [Record<string, unknown>, string] => [{ storedProfileState }, "profile-not-absent"]
      ),
      [{ persisted: { status: "corrupt" } }, "state-corrupt"],
      [{ persisted: loaded(st("completed", 3)) }, "already-finished"],
      [{ persisted: loaded(st("skipped", 1)) }, "already-finished"]
    ];
    for (const [patch, reason] of cases) {
      expect(gate(patch), JSON.stringify(patch)).toMatchObject({ bannerVisible: false, wizardOpen: false, reason });
    }
  });

  it("OB-DOM-14 gate reports the highest priority reason", () => {
    const all = {
      e2eActive: true, storageAvailable: false, streamStatus: "live",
      storedProfileState: "present", persisted: { status: "corrupt" }
    };
    expect(gate(all).reason).toBe("e2e-active");
    expect(gate({ ...all, e2eActive: false }).reason).toBe("storage-unavailable");
    expect(gate({ streamStatus: "live", storedProfileState: "present" }).reason).toBe("stream-active");
    expect(gate({ storedProfileState: "present", persisted: { status: "corrupt" } }).reason).toBe("profile-not-absent");
  });

  it("OB-DOM-15 gate treats non boolean flags as unsafe", () => {
    for (const e2eActive of [undefined, "false", 0]) expect(gate({ e2eActive }).reason).toBe("e2e-active");
    for (const storageAvailable of ["true", 1, undefined]) {
      expect(gate({ storageAvailable }).reason).toBe("storage-unavailable");
    }
  });

  it("OB-DOM-16 resume step comes only from a pending state", () => {
    for (const persisted of [loaded(st("completed", 3)), loaded(st("skipped", 2)), { status: "corrupt" }]) {
      expect(gate({ persisted }).resumeStepIndex).toBe(0);
    }
  });

  it("OB-DOM-17 shouldShowOnboardingBanner equals the resolved visibility", () => {
    const persistedCases: any[] = [
      { status: "absent" }, { status: "unavailable" }, { status: "corrupt" },
      loaded(st("pending", 1)), loaded(st("completed", 3)), loaded(st("skipped", 0))
    ];
    let visible = 0;
    for (const storedProfileState of ["absent", "present", "corrupt", "unavailable"]) {
      for (const e2eActive of [false, true]) {
        for (const persisted of persistedCases) {
          for (const storageAvailable of [true, false]) {
            for (const streamStatus of STREAM_STATUSES) {
              const input: any = { storedProfileState, e2eActive, persisted, storageAvailable, streamStatus };
              const show = shouldShowOnboardingBanner(input);
              expect(show).toBe(resolveInitialOnboardingVisibility(input).bannerVisible);
              if (show) {
                visible += 1;
                expect(storedProfileState).toBe("absent");
                expect(e2eActive).toBe(false);
                expect(storageAvailable).toBe(true);
                expect(streamStatus).toBe("idle");
                expect(persisted.status === "absent" || persisted.state?.status === "pending").toBe(true);
              }
            }
          }
        }
      }
    }
    expect(visible).toBe(2);
  });
});

describe("OB-DOM runtime state machine", () => {
  it("OB-DOM-18 startup resolution applies once", () => {
    const first = reduceOnboarding(createOnboardingUiState(), startupEvent({ status: "absent" }), ENV0);
    expect(first.state).toMatchObject({ startupResolved: true, autoEligible: true });
    expect(first.persist).toBeNull();
    const second = reduceOnboarding(first.state, startupEvent(loaded(st("completed", 3))), ENV0);
    expect(second.state).toBe(first.state);
    expect(second.persist).toBeNull();
    const e2e = reduceOnboarding(createOnboardingUiState(), startupEvent({ status: "absent" }, { e2eActive: true }), ENV0);
    expect(e2e.state.e2eSuppressed).toBe(true);
  });

  it("OB-DOM-19 open requires a resolved idle unsuppressed environment", () => {
    expectNoop(createOnboardingUiState(), "open");
    const ready = resolved();
    expect(canOpenOnboardingWizard(ready, ENV0)).toBe(true);
    for (const patch of [{ streamStatus: "live" }, { privacyShieldSceneActive: true }, { e2eActive: true }]) {
      expectNoop(ready, "open", {}, { ...ENV0, ...patch });
    }
    expectNoop({ ...ready, e2eSuppressed: true }, "open");
    expectNoop(opened(), "open");
  });

  it("OB-DOM-20 open resumes a pending step and restarts finished states", () => {
    const cases: Array<[any, number]> = [
      [st("pending", 2), 2], [st("completed", 3), 0], [st("skipped", 1), 0], [null, 0]
    ];
    for (const [persisted, expected] of cases) {
      const transition = step(resolved(persisted), "open");
      expect(transition.state).toMatchObject({ wizardOpen: true, stepIndex: expected });
      expect(transition.persist).toBeNull();
    }
  });

  it("OB-DOM-21 next and back move within bounds and persist the step", () => {
    const start = opened();
    const one = step(start, "next");
    const two = step(one.state, "next");
    const back = step(two.state, "back");
    expect([one.persist, two.persist, back.persist]).toEqual([st("pending", 1), st("pending", 2), st("pending", 1)]);
    expectNoop({ ...start, stepIndex: 3 }, "next");
    expectNoop(start, "back");
  });

  it("OB-DOM-22 close keeps the status and writes only on change", () => {
    const unchanged = step(opened(st("pending", 1)), "close");
    expect(unchanged.state.wizardOpen).toBe(false);
    expect(unchanged.persist).toBeNull();
    expect(step(opened(), "close").persist).toEqual(st("pending", 0));
    expect(step(opened(st("completed", 3, ISO)), "close").persist).toEqual(st("completed", 0, ISO));
  });

  it("OB-DOM-23 skip marks skipped unless already completed", () => {
    const pending = step(step(opened(), "next").state, "skip");
    expect(pending.state.persisted).toEqual(st("skipped", 1));
    expect(pending.state.wizardOpen).toBe(false);
    const completed = step(opened(st("completed", 3, ISO)), "skip");
    expect(completed.state.persisted).toMatchObject({ status: "completed", completedAt: ISO });
    expect(completed.state.wizardOpen).toBe(false);
  });

  it("OB-DOM-24 complete works only on the last step and stamps the time", () => {
    const nowMs = Date.parse(ISO);
    expectNoop({ ...opened(), stepIndex: 2 }, "complete", { nowMs });
    const done = step({ ...opened(), stepIndex: 3 }, "complete", { nowMs });
    expect(done.persist).toEqual(st("completed", 3, ISO));
    expect(done.state.wizardOpen).toBe(false);
    const invalidClock = step({ ...opened(), stepIndex: 3 }, "complete", { nowMs: Number.NaN });
    expect(invalidClock.persist).toEqual(st("completed", 3));
    expect("completedAt" in invalidClock.persist).toBe(false);
    const again = step({ ...opened(st("completed", 1, ISO)), stepIndex: 3 }, "complete", { nowMs: nowMs + 60_000 });
    expect(again.state.persisted.completedAt).toBe(ISO);
  });

  it("OB-DOM-25 dismissing the banner persists skipped without opening", () => {
    const dismissed = step(resolved(), "dismiss-banner");
    expect(dismissed.persist).toEqual(st("skipped", 0));
    expect(dismissed.state.wizardOpen).toBe(false);
    expectNoop({ ...resolved(), autoEligible: false }, "dismiss-banner");
    expectNoop(opened(), "dismiss-banner");
    expectNoop({ ...resolved(), persisted: st("skipped", 0) }, "dismiss-banner");
  });

  it("OB-DOM-26 interrupt closes the wizard and never persists", () => {
    const open = { ...opened(), stepIndex: 2 };
    for (const reason of ["stream-active", "privacy-shield", "e2e"]) {
      const transition = step(open, "interrupt", { reason });
      expect(transition.persist).toBeNull();
      expect(transition.state).toMatchObject({ wizardOpen: false, stepIndex: 2, e2eSuppressed: reason === "e2e" });
    }
    expectNoop(resolved(), "interrupt", { reason: "stream-active" });
  });

  it("OB-DOM-27 presentation hides everything the moment the environment is unsafe", () => {
    const open = opened();
    expect(selectOnboardingPresentation(open, ENV0))
      .toMatchObject({ bannerVisible: false, wizardOpen: true, canOpen: true });
    const unsafe = [
      ...UNSAFE_STATUSES.map((streamStatus) => ({ streamStatus })),
      { privacyShieldSceneActive: true },
      { e2eActive: true }
    ];
    for (const patch of unsafe) {
      expect(selectOnboardingPresentation(open, { ...ENV0, ...patch }), JSON.stringify(patch))
        .toMatchObject({ bannerVisible: false, wizardOpen: false, canOpen: false });
    }
  });

  it("OB-DOM-28 presentation shows the banner only for eligible pending idle states", () => {
    const ready = resolved();
    expect(selectOnboardingPresentation(ready, ENV0).bannerVisible).toBe(true);
    const hidden = [
      { ...ready, e2eSuppressed: true },
      { ...ready, persisted: st("skipped", 0) },
      { ...ready, persisted: st("completed", 3) },
      { ...ready, autoEligible: false },
      createOnboardingUiState()
    ];
    for (const state of hidden) expect(selectOnboardingPresentation(state, ENV0).bannerVisible).toBe(false);
  });

  it("OB-DOM-29 banner mode is resume only after progress", () => {
    const modes = [null, st("pending", 0), st("pending", 2), st("skipped", 2)]
      .map((persisted) => selectOnboardingPresentation({ ...resolved(), persisted }, ENV0).bannerMode);
    expect(modes).toEqual(["start", "start", "resume", "start"]);
  });

  it("OB-DOM-30 banner returns after a stream ends while still pending", () => {
    const interrupted = step(opened(), "interrupt", { reason: "stream-active" }).state;
    expect(selectOnboardingPresentation(interrupted, ENV0))
      .toMatchObject({ wizardOpen: false, bannerVisible: true });
  });

  it("OB-DOM-31 reducer and selectors never mutate their inputs", () => {
    const env = deepFreeze({ ...ENV0 });
    const ready = deepFreeze(resolved(st("pending", 1)));
    const open = deepFreeze(opened(st("pending", 1)));
    const last = deepFreeze({ ...opened(), stepIndex: 3 });
    const cases: Array<[any, any]> = [
      [deepFreeze(createOnboardingUiState()), startupEvent(loaded(st("pending", 1)))],
      [ready, { type: "open" }],
      [open, { type: "next" }],
      [open, { type: "back" }],
      [open, { type: "skip" }],
      [open, { type: "close" }],
      [ready, { type: "dismiss-banner" }],
      [last, { type: "complete", nowMs: Date.parse(ISO) }],
      [open, { type: "interrupt", reason: "e2e" }]
    ];
    for (const [state, event] of cases) {
      const snapshot = JSON.stringify([state, event, env]);
      expect(() => {
        reduceOnboarding(state, deepFreeze(event), env);
        selectOnboardingPresentation(state, env);
        canOpenOnboardingWizard(state, env);
      }).not.toThrow();
      expect(JSON.stringify([state, event, env])).toBe(snapshot);
    }
  });
});

describe("OB-DOM stream style and chat preset", () => {
  it("OB-DOM-32 default scene resolves to screen plus pngtuber and applying it is a no-op", () => {
    const scene = createDefaultScene();
    expect(resolveOnboardingStreamStyle(scene)).toBe("screen-pngtuber");
    expect(applyOnboardingStreamStyle(scene, "screen-pngtuber")).toBe(scene);
  });

  it("OB-DOM-33 screen only hides every avatar without removing sources", () => {
    const scene = createDefaultScene();
    const next: any = applyOnboardingStreamStyle(scene, "screen-only");
    expect(next.sources.map((source: any) => source.id)).toEqual(scene.sources.map((source: any) => source.id));
    expect(kinds(next)).toEqual(kinds(scene));
    expect(byId(next, "source-avatar").visible).toBe(false);
    next.sources.forEach((source: any, index: number) => {
      if (source.id !== "source-avatar") expect(source).toBe(scene.sources[index]);
    });
    expect(resolveOnboardingStreamStyle(next)).toBe("screen-only");
  });

  it("OB-DOM-34 screen model inserts a live2d source below the first overlay", () => {
    const scene = createDefaultScene();
    const next: any = applyOnboardingStreamStyle(scene, "screen-model");
    expect(kinds(next)).toEqual(["solid", "screen", "pngtuber", "live2d", "text", "text", "chat"]);
    expect(byId(next, "source-avatar").visible).toBe(false);
    const live2d = byKind(next, "live2d");
    expect(live2d).toMatchObject({ visible: true, modelJsonUri: "" });
    expect(live2d.transform).toEqual(onboardingAvatarTransform());
    expect(typeof live2d.id).toBe("string");
    expect(live2d.id.length).toBeGreaterThan(0);
    expect(scene.sources.map((source: any) => source.id)).not.toContain(live2d.id);
    const untouched = scene.sources.filter((source: any) => source.id !== "source-avatar");
    expect(untouched).toHaveLength(5);
    for (const source of untouched) expect(byId(next, source.id)).toBe(source);
    expect(resolveOnboardingStreamStyle(next)).toBe("screen-model");
  });

  it("OB-DOM-35 screen model reuses an existing hidden model", () => {
    const base = createDefaultScene();
    const scene = withSources(base, [...base.sources, { ...createSource("vrm"), visible: false }]);
    const next: any = applyOnboardingStreamStyle(scene, "screen-model");
    expect(next.sources).toHaveLength(scene.sources.length);
    expect(byKind(next, "vrm").visible).toBe(true);
    expect(byKind(next, "pngtuber").visible).toBe(false);
  });

  it("OB-DOM-36 switching back to pngtuber hides models and reuses the avatar", () => {
    const model = applyOnboardingStreamStyle(createDefaultScene(), "screen-model");
    const next: any = applyOnboardingStreamStyle(model, "screen-pngtuber");
    expect(next.sources).toHaveLength(7);
    expect(byKind(next, "live2d").visible).toBe(false);
    expect(byId(next, "source-avatar").visible).toBe(true);
    expect(resolveOnboardingStreamStyle(next)).toBe("screen-pngtuber");
  });

  it("OB-DOM-37 pngtuber style inserts an avatar when none exists", () => {
    const base = createDefaultScene();
    const scene = withSources(base, base.sources.filter((source: any) => source.kind !== "pngtuber"));
    const next: any = applyOnboardingStreamStyle(scene, "screen-pngtuber");
    expect(kinds(next)).toEqual(["solid", "screen", "pngtuber", "text", "text", "chat"]);
    const avatar = byKind(next, "pngtuber");
    expect(avatar).toMatchObject({ avatarId: "default-pngtuber", imageUri: "" });
    expect(avatar.transform).toEqual(onboardingAvatarTransform());
    expect(avatar.illustrationRig)
      .toEqual(inferAvatarIllustrationRig({ canvas: scene.canvas, transform: onboardingAvatarTransform() }));
  });

  it("OB-DOM-38 a visible layered rig counts as an illustration avatar", () => {
    const base = createDefaultScene();
    const scene = withSources(base, [
      ...base.sources.map((source: any) => source.kind === "pngtuber" ? { ...source, visible: false } : source),
      { ...createSource("layered-rig"), visible: true }
    ]);
    expect(applyOnboardingStreamStyle(scene, "screen-pngtuber")).toBe(scene);
    expect(resolveOnboardingStreamStyle(scene)).toBe("screen-pngtuber");
  });

  it("OB-DOM-39 styles restore a hidden screen but never add one", () => {
    const base = createDefaultScene();
    const hidden = withSources(base, base.sources.map((source: any) =>
      source.kind === "screen" ? { ...source, visible: false } : source));
    expect(byKind(applyOnboardingStreamStyle(hidden, "screen-only"), "screen").visible).toBe(true);
    const without = withSources(base, base.sources.filter((source: any) => source.kind !== "screen"));
    expect(kinds(applyOnboardingStreamStyle(without, "screen-only"))).not.toContain("screen");
  });

  it("OB-DOM-40 privacy shield scenes and unknown styles are untouched", () => {
    const shield = createSceneFromTemplate("privacy-shield");
    for (const style of ["screen-pngtuber", "screen-model", "screen-only"]) {
      expect(applyOnboardingStreamStyle(shield, style)).toBe(shield);
    }
    const scene = createDefaultScene();
    for (const style of ["x", null, undefined]) expect(applyOnboardingStreamStyle(scene, style)).toBe(scene);
  });

  it("OB-DOM-41 style application is idempotent and non mutating", () => {
    const scene = deepFreeze(createDefaultScene());
    for (const style of ["screen-pngtuber", "screen-model", "screen-only"]) {
      const once = applyOnboardingStreamStyle(scene, style);
      expect(applyOnboardingStreamStyle(once, style)).toBe(once);
    }
  });

  it("OB-DOM-42 mixed avatar visibility resolves to custom", () => {
    const base = createDefaultScene();
    const scene = withSources(base, [...base.sources, { ...createSource("live2d"), visible: true }]);
    expect(resolveOnboardingStreamStyle(scene)).toBe("custom");
  });

  it("OB-DOM-43 style changes keep the chat source contract", () => {
    const scene = createDefaultScene();
    const expected = Object.keys(createSource("chat")).sort();
    expect(expected).toHaveLength(15);
    for (const style of ["screen-pngtuber", "screen-model", "screen-only"]) {
      const chat = byId(applyOnboardingStreamStyle(scene, style), "source-chat");
      expect(chat).toBe(byId(scene, "source-chat"));
      expect(Object.keys(chat).sort()).toEqual(expected);
    }
  });

  it("OB-DOM-44 classic on a default chat source adds no key", () => {
    const scene = createDefaultScene();
    expect(applyOnboardingChatPreset(scene, "source-chat", "classic")).toBe(scene);
    expect(resolveOnboardingChatPreset(scene, "source-chat")).toBe("classic");
  });

  it("OB-DOM-45 a chat preset writes only stylePreset on the target", () => {
    const scene = createDefaultScene();
    const neon: any = applyOnboardingChatPreset(scene, "source-chat", "neon");
    const chat = byId(neon, "source-chat");
    expect(Object.keys(chat).sort()).toEqual([...Object.keys(byId(scene, "source-chat")), "stylePreset"].sort());
    expect(chat.stylePreset).toBe("neon");
    expect(resolveChatOverlayStyle(chat).accentColor).toBe("#22d3ee");
    neon.sources.forEach((source: any, index: number) => {
      if (source.id !== "source-chat") expect(source).toBe(scene.sources[index]);
    });
    const classic = applyOnboardingChatPreset(neon, "source-chat", "classic");
    expect(byId(classic, "source-chat").stylePreset).toBe("classic");
  });

  it("OB-DOM-46 chat presets cover exactly the existing four ids", () => {
    expect([...chatOverlayStylePresetIds].sort()).toEqual(["bubble", "card", "classic", "neon"]);
    const scene = createDefaultScene();
    for (const id of chatOverlayStylePresetIds) {
      expect(resolveOnboardingChatPreset(applyOnboardingChatPreset(scene, "source-chat", id), "source-chat")).toBe(id);
    }
    for (const id of ["compact", "x", null]) {
      expect(applyOnboardingChatPreset(scene, "source-chat", id)).toBe(scene);
    }
  });

  it("OB-DOM-47 chat preset without a chat source is a no-op", () => {
    const base = createDefaultScene();
    const without = withSources(base, base.sources.filter((source: any) => source.kind !== "chat"));
    for (const scene of [without, createSceneFromTemplate("privacy-shield")]) {
      const count = scene.sources.length;
      expect(applyOnboardingChatPreset(scene, "source-chat", "neon")).toBe(scene);
      expect(resolveOnboardingChatPreset(scene, "source-chat")).toBeNull();
      expect(scene.sources).toHaveLength(count);
    }
  });

  it("OB-DOM-48 chat preset follows the existing target selection", () => {
    const base = createDefaultScene();
    const a = { ...createSource("chat"), id: "chat-a", visible: false };
    const b = { ...createSource("chat"), id: "chat-b", visible: true };
    const scene = withSources(base, [...base.sources.filter((source: any) => source.kind !== "chat"), a, b]);
    const next: any = applyOnboardingChatPreset(scene, "source-avatar", "neon");
    expect(byId(next, "chat-b").stylePreset).toBe("neon");
    expect(byId(next, "chat-a")).toBe(a);
  });
});

describe("OB-DOM quality, audio, destination and summary", () => {
  it("OB-DOM-49 quality presets are the five built in tiers in ladder order", () => {
    expect(onboardingQualityPresetIds).toEqual([
      "quality-lightweight", "quality-balanced", "quality-motion", "quality-sharp", "quality-ultra"
    ]);
    for (const id of onboardingQualityPresetIds) expect(qualityPreset(id), id).toBeDefined();
  });

  it("OB-DOM-50 applying a quality preset preserves orientation", () => {
    const profile = createDefaultStudioProfile();
    const ultra: any = applyOnboardingQualityPreset(profile, "quality-ultra");
    expect(ultra.quality).toBe(qualityPreset("quality-ultra"));
    expect(ultra.customQualityPresets).toBe(profile.customQualityPresets);
    const portrait = { ...profile, quality: { ...profile.quality, width: 720, height: 1280 } };
    const sharp: any = applyOnboardingQualityPreset(portrait, "quality-sharp");
    expect(sharp.quality).toMatchObject({
      width: 1080, height: 1920, fps: 30, videoBitrateKbps: 6000, audioBitrateKbps: 160
    });
    expect(sharp.customQualityPresets).toBe(portrait.customQualityPresets);
  });

  it("OB-DOM-51 quality no-ops return the same profile", () => {
    const profile = createDefaultStudioProfile();
    for (const id of ["quality-balanced", "quality-custom", "x", null]) {
      expect(applyOnboardingQualityPreset(profile, id), String(id)).toBe(profile);
    }
  });

  it("OB-DOM-52 quality resolution reports null for custom settings", () => {
    const profile = createDefaultStudioProfile();
    expect(resolveOnboardingQualityPresetId(profile)).toBe("quality-balanced");
    expect(resolveOnboardingQualityPresetId(applyCustomQualitySettings(profile, { videoBitrateKbps: 5000 }))).toBeNull();
  });

  it("OB-DOM-53 disabling a mixer channel mutes only that channel", () => {
    const profile = createDefaultStudioProfile();
    const next: any = setOnboardingMixerChannelEnabled(profile, "mic", false);
    expect(next.broadcastMixer.mic).toEqual({ volume: 1, muted: true });
    expect(next.broadcastMixer.appAudio).toBe(profile.broadcastMixer.appAudio);
    expect(next.broadcastMixer.chatReadout).toBe(profile.broadcastMixer.chatReadout);
    expect(Object.keys(next.broadcastMixer).sort()).toEqual(["appAudio", "chatReadout", "mic"]);
    expect(isOnboardingMixerChannelEnabled(next, "mic")).toBe(false);
  });

  it("OB-DOM-54 enabling after an emergency mute restores the default volume", () => {
    const muted = applyEmergencyBroadcastMute(createDefaultStudioProfile());
    const mic: any = setOnboardingMixerChannelEnabled(muted, "mic", true);
    const both: any = setOnboardingMixerChannelEnabled(mic, "appAudio", true);
    expect(both.broadcastMixer.mic).toEqual({ volume: 1, muted: false });
    expect(both.broadcastMixer.appAudio).toEqual({ volume: 0.85, muted: false });
    expect(both.broadcastMixer.chatReadout).toEqual(muted.broadcastMixer.chatReadout);
  });

  it("OB-DOM-55 mixer no-ops and invalid channels return the same profile", () => {
    const profile = createDefaultStudioProfile();
    expect(setOnboardingMixerChannelEnabled(profile, "mic", true)).toBe(profile);
    expect(setOnboardingMixerChannelEnabled(profile, "chatReadout", false)).toBe(profile);
    expect(setOnboardingMixerChannelEnabled(profile, "x", false)).toBe(profile);
  });

  it("OB-DOM-56 headphones only toggle touches one field", () => {
    const profile = createDefaultStudioProfile();
    const next: any = setOnboardingHeadphonesOnly(profile, false);
    expect(next.micEffects).toEqual({ ...profile.micEffects, monitorHeadphonesOnly: false });
    expect(setOnboardingHeadphonesOnly(profile, true)).toBe(profile);
  });

  it("OB-DOM-57 stream key setter changes only the key", () => {
    const profile = createDefaultStudioProfile();
    const next: any = setOnboardingStreamKey(profile, KEY);
    expect(next.destination).toEqual({ ...profile.destination, streamKey: KEY });
    expect(setOnboardingStreamKey(profile, "")).toBe(profile);
    expect(setOnboardingStreamKey(profile, 42)).toBe(profile);
  });

  it("OB-DOM-58 custom server url applies only to custom destinations", () => {
    const profile = createDefaultStudioProfile();
    expect(setOnboardingCustomServerUrl(profile, "rtmp://my.host/live")).toBe(profile);
    const custom = applyDestinationPreset(profile, "custom-rtmps");
    const next: any = setOnboardingCustomServerUrl(custom, "rtmp://my.host/live");
    expect(next.destination).toMatchObject({
      presetId: "custom-rtmp", protocol: "rtmp", serverUrl: "rtmp://my.host/live",
      streamKey: custom.destination.streamKey
    });
    expect(setOnboardingCustomServerUrl(next, "rtmp://my.host/live")).toBe(next);
  });

  it("OB-DOM-59 readiness summary lists errors first and caps at three", () => {
    const summary = createOnboardingReadinessSummary(
      createReadinessReport(createDefaultScene(), createDefaultStudioProfile())
    );
    expect(summary.canStart).toBe(false);
    expect(summary.issues[0].code).toBe("stream-key-required");
    expect(summary.issues.length).toBeLessThanOrEqual(3);
    const severities = summary.issues.map((issue) => issue.severity);
    expect(severities).toEqual([...severities].sort());
    expect(Object.keys(summary).sort()).toEqual(["canStart", "errorCount", "headline", "issues", "warningCount"]);
    expect(summary.headline)
      .toBe(`配信開始前に確認が必要です（エラー ${summary.errorCount} 件 / 注意 ${summary.warningCount} 件）`);
  });

  it("OB-DOM-60 readiness headline reflects a startable profile", () => {
    const report = (issues: any[]): any => ({
      canStart: true, errorCount: 0, warningCount: issues.length, issues,
      sanitizedProfile: createDefaultStudioProfile()
    });
    const warning = (code: string) => ({ code, severity: "warning", message: code });
    expect(createOnboardingReadinessSummary(report([])).headline).toBe("配信を開始できます");
    expect(createOnboardingReadinessSummary(report([warning("a"), warning("b")])).headline)
      .toBe("配信を開始できます（注意 2 件）");
  });

  it("OB-DOM-61 readiness summary never carries the stream key", () => {
    const base = createDefaultStudioProfile();
    const profile = { ...base, destination: { ...base.destination, streamKey: KEY } };
    const summary = createOnboardingReadinessSummary(createReadinessReport(createDefaultScene(), profile));
    expect(JSON.stringify(summary)).not.toContain(KEY);
  });

  it("OB-DOM-62 onboarding edits keep the profile and mixer shapes", () => {
    const expected = Object.keys(createDefaultStudioProfile());
    const edits: Array<(profile: any) => any> = [
      (profile) => applyDestinationPreset(profile, "custom-rtmps"),
      (profile) => setOnboardingStreamKey(profile, KEY),
      (profile) => setOnboardingCustomServerUrl(profile, "rtmp://my.host/live"),
      (profile) => applyOnboardingQualityPreset(profile, "quality-ultra"),
      (profile) => setOnboardingMixerChannelEnabled(profile, "mic", false),
      (profile) => setOnboardingMixerChannelEnabled(profile, "appAudio", false),
      (profile) => setOnboardingHeadphonesOnly(profile, false)
    ];
    let profile: any = createDefaultStudioProfile();
    for (const edit of edits) {
      profile = edit(profile);
      expect(Object.keys(profile)).toEqual(expected);
      expect(Object.keys(profile.broadcastMixer)).toHaveLength(3);
      expect(Object.keys(profile).filter((key) => /onboard|wizard|firstRun/i.test(key))).toEqual([]);
    }
  });

  it("OB-DOM-63 step indicator and copy are stable", () => {
    expect(STEPS.map((index) => formatOnboardingStepIndicator(index))).toEqual(["1 / 4", "2 / 4", "3 / 4", "4 / 4"]);
    expect(STEPS.map((index) => formatOnboardingStepIndicatorLabel(index)))
      .toEqual(["ステップ 1 / 4", "ステップ 2 / 4", "ステップ 3 / 4", "ステップ 4 / 4"]);
    expect(onboardingCopy.stepTitles).toHaveLength(4);
    expect(onboardingCopy.bannerStart).toBe("セットアップを開始");
    expect(onboardingCopy.skip).toBe("スキップ（後で設定）");
    expect(onboardingCopy.reentry).toBe("初回セットアップ");
    const copy = JSON.stringify(onboardingCopy);
    for (const word of ["字幕を表示", "字幕OFF", "言語を適用", "メッシュ", "従来方式", "ライブ字幕"]) {
      expect(copy).not.toContain(word);
    }
  });

  it("OB-DOM-64 domain module stays pure", () => {
    const source = readFileSync(new URL("./onboarding.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/from\s+["']react(?:-native)?["']/);
    for (const word of ["localStorage", "Date.now", "console."]) expect(source).not.toContain(word);
  });
});
