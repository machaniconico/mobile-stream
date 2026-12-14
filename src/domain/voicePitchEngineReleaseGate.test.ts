import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { createCommercialReleaseGate as createDomainGate } from "./commercialReleaseGate";
import type { NativeRuntimeTelemetry } from "./nativeRuntime";
import { createDefaultStudioProfile } from "./profiles";
import { createReadinessReport } from "./readiness";
import { createDefaultScene } from "./scene";
import { createStreamDiagnostics } from "./streamDiagnostics";
import { initialStreamState } from "./streamState";
import { createStreamStartPreflightReport } from "./streamStartPreflight";
import { createSupportBundle, serializeSupportBundle } from "./supportBundle";

// Acceptance tests for the experimental voice pitch engine release gate (Task 3 PR B, R3, SPEC §4 / §7.7).
// The issue `voice-pitch-engine-experimental` must be produced identically by the domain gate and the CLI bundle verifier.

type SupportBundleLike = ReturnType<typeof supportBundleOf>;
type GateIssue = { code: string; severity: string; label: string; detail: string; action: string };
type GateLike = { issues: GateIssue[]; canRelease: boolean; status: string };
type GateFn = (bundle: SupportBundleLike, options: { now: Date }) => GateLike;
type CliModule = { createCommercialReleaseGate: GateFn };
type Rec = Record<string, unknown>;

const VP_CODE = "voice-pitch-engine-experimental";
const VP_LABEL = "Experimental voice pitch engine";
const VP_ACTION =
  "Collect release evidence with the legacy voice pitch engine on a build without liveCasterVoicePitchSignalsmithEnabled, then export a new support bundle.";

const vpDetail = (parts: string): string => `Non-legacy voice pitch engine evidence found (${parts}).`;

const UNRECOGNIZED_VALUES: Array<[string, unknown]> = [
  ['"unknown"', "unknown"],
  ['"Signalsmith"', "Signalsmith"],
  ['""', ""],
  ["null", null],
  ["1", 1],
  ["{}", {}]
];

const supportBundleOf = () => {
  const scene = createDefaultScene();
  const profile = createDefaultStudioProfile();
  const report = createReadinessReport(scene, profile);
  const diagnostics = createStreamDiagnostics(scene, profile, report, {
    state: { status: "idle" },
    health: { ...initialStreamState.health }
  });
  const preflight = createStreamStartPreflightReport({ readiness: report, streamStatus: "idle" });
  return createSupportBundle({ scene, profile, readiness: report, preflight, diagnostics });
};

// A live Android runtime whose audio processing reports the given voice pitch engine telemetry.
const liveRuntimeWith = (audioProcessingOverrides: Rec): NativeRuntimeTelemetry =>
  ({
    platform: "android",
    runtimeStatus: "live",
    updatedAt: Date.parse("2026-12-14T00:00:10.000Z"),
    stale: false,
    elapsedSeconds: 10,
    videoFrames: 300,
    encodedBytes: 4_500_000,
    droppedFrames: 0,
    publisher: {
      state: "published",
      reconnectAttempts: 0,
      sentVideoFrames: 300,
      sentAudioFrames: 470,
      droppedVideoFrames: 0,
      droppedAudioFrames: 0,
      bytesWritten: 4_500_000,
      cacheSize: 120,
      itemsInCache: 0,
      congested: false,
      lastError: ""
    },
    composition: {
      status: "applied",
      appliedCount: 1,
      appliedKinds: ["text"],
      skippedCount: 0,
      skippedKinds: [],
      message: "Native overlays applied"
    },
    audioProcessing: {
      micEffectsEnabled: true,
      micEffectsPresetId: "broadcast",
      ...audioProcessingOverrides
    },
    message: "Native runtime live"
  }) as unknown as NativeRuntimeTelemetry;

let baselineJson: string | null = null;

// JSON round trip (as a bundle written to disk); every call re-parses so mutations never leak between cases.
const freshBundle = (): SupportBundleLike => {
  baselineJson ??= JSON.stringify(supportBundleOf());
  return JSON.parse(baselineJson) as SupportBundleLike;
};

const rec = (value: unknown): Rec => value as Rec;

const ensureRec = (parent: Rec, key: string): Rec => {
  if (typeof parent[key] !== "object" || parent[key] === null || Array.isArray(parent[key])) {
    parent[key] = {};
  }
  return parent[key] as Rec;
};

const manifestOf = (bundle: SupportBundleLike): unknown[] => {
  const summary = rec(bundle.summary);
  if (!Array.isArray(summary.validationEvidenceRunManifest)) {
    summary.validationEvidenceRunManifest = [];
  }
  return summary.validationEvidenceRunManifest as unknown[];
};

const setCurrentRuntime = (bundle: SupportBundleLike, audioProcessing: Rec): void => {
  rec(bundle.diagnostics).nativeRuntime = JSON.parse(JSON.stringify(liveRuntimeWith(audioProcessing)));
};

const setCurrentRuntimeActive = (bundle: SupportBundleLike, active: unknown): void =>
  setCurrentRuntime(bundle, { micEffectsVoicePitchEngineActive: active });

const setLastSession = (bundle: SupportBundleLike, nativeRuntime: Rec): void => {
  ensureRec(rec(bundle.diagnostics), "session").lastSummary = { nativeRuntime };
};

const setLastSessionActive = (bundle: SupportBundleLike, active: unknown): void =>
  setLastSession(bundle, { micEffectsVoicePitchEngineActive: active });

const validationRow = (active: unknown, flags: { eligible: boolean; fresh: boolean; matchesScope: boolean }): Rec => ({
  nativeRuntimeVoicePitchEngineActive: active,
  ...flags
});

const ELIGIBLE = { eligible: true, fresh: true, matchesScope: true };
const STALE_OUT_OF_SCOPE = { eligible: false, fresh: false, matchesScope: false };

const addValidationRow = (bundle: SupportBundleLike, active: unknown, flags = ELIGIBLE): void => {
  manifestOf(bundle).push(validationRow(active, flags));
};

const legacyEverywhere = (): SupportBundleLike => {
  const bundle = freshBundle();
  setCurrentRuntimeActive(bundle, "legacy");
  setLastSessionActive(bundle, "legacy");
  addValidationRow(bundle, "legacy");
  return bundle;
};

const loadCliModule = async (): Promise<CliModule> => {
  const relative = "../../scripts/verify-commercial-release-bundle.mjs";
  // Non-literal specifiers keep `npm run typecheck` (allowJs: false) from raising TS7016 on the .mjs file.
  const href: string = new URL(relative, import.meta.url).href;
  try {
    return (await import(/* @vite-ignore */ href)) as CliModule;
  } catch {
    const absolutePath: string = fileURLToPath(new URL(relative, import.meta.url));
    return (await import(/* @vite-ignore */ absolutePath)) as CliModule;
  }
};

type Impl = "domain" | "cli";
const IMPLEMENTATIONS: readonly Impl[] = ["domain", "cli"];

// Every case below is registered so that G12 can re-evaluate it on both gate implementations.
interface GateCase {
  label: string;
  build: () => SupportBundleLike;
  expectedVpCount: 0 | 1;
}

const unrecognizedCases = (): GateCase[] =>
  UNRECOGNIZED_VALUES.flatMap(([valueLabel, value]): GateCase[] => [
    {
      label: `S1 current runtime = ${valueLabel}`,
      expectedVpCount: 1,
      build: () => {
        const bundle = freshBundle();
        setCurrentRuntimeActive(bundle, value);
        return bundle;
      }
    },
    {
      label: `S2 validation run = ${valueLabel}`,
      expectedVpCount: 1,
      build: () => {
        const bundle = freshBundle();
        addValidationRow(bundle, value);
        return bundle;
      }
    },
    {
      label: `S3 last session = ${valueLabel}`,
      expectedVpCount: 1,
      build: () => {
        const bundle = freshBundle();
        setLastSessionActive(bundle, value);
        return bundle;
      }
    }
  ]);

const MALFORMED_SHAPES: Array<[string, (bundle: SupportBundleLike) => void]> = [
  [
    "diagnostics null",
    (bundle) => {
      rec(bundle).diagnostics = null;
    }
  ],
  [
    "nativeRuntime null",
    (bundle) => {
      rec(bundle.diagnostics).nativeRuntime = null;
    }
  ],
  [
    "audioProcessing null",
    (bundle) => {
      rec(bundle.diagnostics).nativeRuntime = { audioProcessing: null };
    }
  ],
  [
    "session null",
    (bundle) => {
      rec(bundle.diagnostics).session = null;
    }
  ],
  [
    "lastSummary null",
    (bundle) => {
      ensureRec(rec(bundle.diagnostics), "session").lastSummary = null;
    }
  ],
  [
    "lastSummary.nativeRuntime null",
    (bundle) => {
      ensureRec(rec(bundle.diagnostics), "session").lastSummary = { nativeRuntime: null };
    }
  ],
  [
    "manifest is an object",
    (bundle) => {
      rec(bundle.summary).validationEvidenceRunManifest = {};
    }
  ],
  [
    "manifest is a string",
    (bundle) => {
      rec(bundle.summary).validationEvidenceRunManifest = "none";
    }
  ],
  [
    "manifest is null",
    (bundle) => {
      rec(bundle.summary).validationEvidenceRunManifest = null;
    }
  ],
  [
    "manifest row is null",
    (bundle) => {
      rec(bundle.summary).validationEvidenceRunManifest = [null];
    }
  ]
];

const malformedCases = (): GateCase[] =>
  MALFORMED_SHAPES.map(([label, mutate]) => ({
    label: `malformed: ${label}`,
    expectedVpCount: 0,
    build: () => {
      const bundle = freshBundle();
      mutate(bundle);
      return bundle;
    }
  }));

const serializedLiveBundle = (): SupportBundleLike => {
  const scene = createDefaultScene();
  const profile = createDefaultStudioProfile();
  const report = createReadinessReport(scene, profile);
  const diagnostics = createStreamDiagnostics(scene, profile, report, {
    state: { status: "live" },
    health: { ...initialStreamState.health, bitrateKbps: 3_500, fps: 30, message: "Live" },
    nativeRuntime: liveRuntimeWith({
      micEffectsVoicePitchEngineRequested: "signalsmith",
      micEffectsVoicePitchEngineActive: "signalsmith",
      micEffectsVoicePitchEngineFallbackReason: "",
      micEffectsVoicePitchEngineFailureCount: 0
    })
  });
  const preflight = createStreamStartPreflightReport({ readiness: report, streamStatus: "live" });
  const bundle = createSupportBundle({ scene, profile, readiness: report, preflight, diagnostics });
  return JSON.parse(serializeSupportBundle(bundle)) as SupportBundleLike;
};

const requestedSignalsmithFellBack = (): SupportBundleLike => {
  const bundle = freshBundle();
  ensureRec(rec(bundle), "profile");
  ensureRec(rec(bundle.profile), "micEffects").voicePitchEngine = "signalsmith";
  setCurrentRuntime(bundle, {
    micEffectsVoicePitchEngineRequested: "signalsmith",
    micEffectsVoicePitchEngineActive: "legacy",
    micEffectsVoicePitchEngineFallbackReason: "build-flag-disabled",
    micEffectsVoicePitchEngineFailureCount: 2
  });
  setLastSession(bundle, {
    micEffectsVoicePitchEngineRequested: "signalsmith",
    micEffectsVoicePitchEngineActive: "legacy",
    micEffectsVoicePitchEngineFallbackReason: "build-flag-disabled",
    micEffectsVoicePitchEngineFailureCount: 2
  });
  addValidationRow(bundle, "legacy");
  return bundle;
};

const multiSourceBundle = (): SupportBundleLike => {
  const bundle = freshBundle();
  setCurrentRuntimeActive(bundle, "signalsmith");
  setLastSessionActive(bundle, "signalsmith");
  addValidationRow(bundle, "legacy");
  addValidationRow(bundle, "signalsmith");
  addValidationRow(bundle, "signalsmith", STALE_OUT_OF_SCOPE);
  return bundle;
};

const ALL_CASES = (): GateCase[] => [
  { label: "G1 no voice pitch fields", expectedVpCount: 0, build: freshBundle },
  { label: "G2 explicit legacy everywhere", expectedVpCount: 0, build: legacyEverywhere },
  {
    label: "G3 S1 signalsmith",
    expectedVpCount: 1,
    build: () => {
      const bundle = freshBundle();
      setCurrentRuntimeActive(bundle, "signalsmith");
      return bundle;
    }
  },
  {
    label: "G4 S2 signalsmith",
    expectedVpCount: 1,
    build: () => {
      const bundle = freshBundle();
      addValidationRow(bundle, "legacy");
      addValidationRow(bundle, "signalsmith");
      return bundle;
    }
  },
  {
    label: "G5 S2 signalsmith stale and out of scope",
    expectedVpCount: 1,
    build: () => {
      const bundle = freshBundle();
      addValidationRow(bundle, "signalsmith", STALE_OUT_OF_SCOPE);
      return bundle;
    }
  },
  {
    label: "G6 S3 signalsmith",
    expectedVpCount: 1,
    build: () => {
      const bundle = freshBundle();
      setLastSessionActive(bundle, "signalsmith");
      return bundle;
    }
  },
  ...unrecognizedCases(),
  { label: "G8 requested signalsmith fell back", expectedVpCount: 0, build: requestedSignalsmithFellBack },
  { label: "G9 several sources", expectedVpCount: 1, build: multiSourceBundle },
  ...malformedCases(),
  { label: "G11 serialized live telemetry", expectedVpCount: 1, build: serializedLiveBundle }
];

describe("voice pitch engine release gate", () => {
  let cliGate: GateFn;

  beforeAll(async () => {
    const cli = await loadCliModule();
    cliGate = cli.createCommercialReleaseGate;
  });

  const gateOf = (implementation: Impl, bundle: SupportBundleLike): GateLike => {
    const now = new Date(bundle.generatedAt);
    return implementation === "domain" ? createDomainGate(bundle, { now }) : cliGate(bundle, { now });
  };

  const vpIssuesOf = (implementation: Impl, bundle: SupportBundleLike): GateIssue[] =>
    gateOf(implementation, bundle).issues.filter((issue) => issue.code === VP_CODE);

  // Runs both gate implementations on the same bundle and requires the VP issue to match (I-11, G12).
  const evaluate = (bundle: SupportBundleLike, label: string): { domain: GateIssue[]; cli: GateIssue[] } => {
    const domain = vpIssuesOf("domain", bundle);
    const cli = vpIssuesOf("cli", bundle);
    expect(cli, `cli VP issue must equal domain VP issue: ${label}`).toEqual(domain);
    return { domain, cli };
  };

  const expectBlockedWith = (bundle: SupportBundleLike, label: string, detail: string): void => {
    for (const implementation of IMPLEMENTATIONS) {
      const gate = gateOf(implementation, bundle);
      const issues = gate.issues.filter((issue) => issue.code === VP_CODE);
      expect(issues, `${implementation} must report exactly one VP issue: ${label}`).toHaveLength(1);
      expect(issues[0], `${implementation} VP issue shape: ${label}`).toEqual({
        code: VP_CODE,
        severity: "fail",
        label: VP_LABEL,
        detail,
        action: VP_ACTION
      });
      expect(gate.canRelease, `${implementation} canRelease: ${label}`).toBe(false);
      expect(gate.status, `${implementation} status: ${label}`).toBe("blocked");
    }
    evaluate(bundle, label);
  };

  const expectNoVp = (bundle: SupportBundleLike, label: string): void => {
    for (const implementation of IMPLEMENTATIONS) {
      expect(vpIssuesOf(implementation, bundle), `${implementation} must not report VP: ${label}`).toHaveLength(0);
    }
    evaluate(bundle, label);
  };

  it("accepts bundles without any voice pitch engine fields", () => {
    expectNoVp(freshBundle(), "baseline bundle");
  });

  it("accepts explicit legacy values with an unchanged gate result", () => {
    const withLegacy = legacyEverywhere();
    expect(rec(rec(withLegacy.diagnostics).nativeRuntime).audioProcessing).toMatchObject({
      micEffectsVoicePitchEngineActive: "legacy"
    });
    expectNoVp(withLegacy, "explicit legacy values");
    expectNoVp(freshBundle(), "baseline bundle");

    // Legacy values on a bundle that already has the carriers must yield the same gate output as the same
    // bundle with the voice pitch fields absent.
    for (const implementation of IMPLEMENTATIONS) {
      const absent = freshBundle();
      setCurrentRuntime(absent, {});
      setLastSession(absent, {});
      manifestOf(absent).push({ ...ELIGIBLE });
      const explicit = freshBundle();
      setCurrentRuntimeActive(explicit, "legacy");
      setLastSessionActive(explicit, "legacy");
      addValidationRow(explicit, "legacy");

      const stripVoicePitch = (gate: GateLike): GateLike => ({
        ...gate,
        issues: gate.issues.filter((issue) => issue.code !== VP_CODE)
      });
      expect(
        stripVoicePitch(gateOf(implementation, explicit)),
        `${implementation} legacy values must not change the gate result`
      ).toEqual(stripVoicePitch(gateOf(implementation, absent)));
    }
  });

  it("blocks a bundle whose current runtime runs signalsmith", () => {
    const bundle = freshBundle();
    setCurrentRuntimeActive(bundle, "signalsmith");
    expectBlockedWith(bundle, "S1 signalsmith", vpDetail("current runtime: signalsmith"));
  });

  it("blocks a bundle with a signalsmith validation run", () => {
    const bundle = freshBundle();
    addValidationRow(bundle, "legacy");
    addValidationRow(bundle, "signalsmith");
    expectBlockedWith(bundle, "S2 one signalsmith row", vpDetail("validation runs: 1"));
  });

  it("blocks signalsmith runs even when they are stale or out of scope", () => {
    const bundle = freshBundle();
    addValidationRow(bundle, "signalsmith", STALE_OUT_OF_SCOPE);
    const row = manifestOf(bundle)[0] as Rec;
    expect(row.eligible).toBe(false);
    expect(row.fresh).toBe(false);
    expect(row.matchesScope).toBe(false);
    expectBlockedWith(bundle, "S2 stale and out of scope", vpDetail("validation runs: 1"));
  });

  it("blocks a bundle whose last session ran signalsmith", () => {
    const bundle = freshBundle();
    setLastSessionActive(bundle, "signalsmith");
    expectBlockedWith(bundle, "S3 signalsmith", vpDetail("last session: signalsmith"));
  });

  it("blocks unrecognized engine values without echoing them", () => {
    for (const [valueLabel, value] of UNRECOGNIZED_VALUES) {
      const sources: Array<[string, (bundle: SupportBundleLike) => void, string]> = [
        ["S1", (bundle) => setCurrentRuntimeActive(bundle, value), "current runtime: unrecognized"],
        ["S2", (bundle) => addValidationRow(bundle, value), "validation runs: 1"],
        ["S3", (bundle) => setLastSessionActive(bundle, value), "last session: unrecognized"]
      ];
      for (const [source, apply, expectedPart] of sources) {
        const bundle = freshBundle();
        apply(bundle);
        const label = `${source} = ${valueLabel}`;
        expectBlockedWith(bundle, label, vpDetail(expectedPart));
        for (const implementation of IMPLEMENTATIONS) {
          const detail = vpIssuesOf(implementation, bundle)[0]?.detail ?? "";
          expect(detail, `${implementation} detail must not echo "Signalsmith": ${label}`).not.toContain("Signalsmith");
          if (typeof value === "string" && value.length > 0) {
            expect(detail, `${implementation} detail must not echo ${valueLabel}: ${label}`).not.toContain(value);
          }
          if (source !== "S2") {
            expect(detail, `${implementation} detail must say unrecognized: ${label}`).toContain("unrecognized");
          }
        }
      }
    }
  });

  it("does not block a requested signalsmith that fell back to legacy", () => {
    const bundle = requestedSignalsmithFellBack();
    expect(rec(rec(bundle.profile).micEffects).voicePitchEngine).toBe("signalsmith");
    expect(rec(rec(bundle.diagnostics).nativeRuntime).audioProcessing).toMatchObject({
      micEffectsVoicePitchEngineRequested: "signalsmith",
      micEffectsVoicePitchEngineActive: "legacy",
      micEffectsVoicePitchEngineFallbackReason: "build-flag-disabled"
    });
    expectNoVp(bundle, "requested signalsmith, active legacy");
  });

  it("reports one issue when several sources are experimental", () => {
    const bundle = multiSourceBundle();
    expectBlockedWith(
      bundle,
      "S1 + S3 + two S2 rows",
      vpDetail("current runtime: signalsmith, last session: signalsmith, validation runs: 2")
    );
  });

  it("tolerates malformed bundle shapes", () => {
    for (const [label, mutate] of MALFORMED_SHAPES) {
      for (const implementation of IMPLEMENTATIONS) {
        const bundle = freshBundle();
        mutate(bundle);
        let issues: GateIssue[] = [];
        expect(() => {
          issues = vpIssuesOf(implementation, bundle);
        }, `${implementation} must not throw: ${label}`).not.toThrow();
        expect(issues, `${implementation} must not report VP: ${label}`).toHaveLength(0);
      }
    }
  });

  it("blocks a serialized bundle built from live signalsmith telemetry", () => {
    const bundle = serializedLiveBundle();
    expect(rec(rec(bundle.diagnostics).nativeRuntime).audioProcessing).toMatchObject({
      micEffectsVoicePitchEngineActive: "signalsmith"
    });
    expectBlockedWith(bundle, "serialized live bundle", vpDetail("current runtime: signalsmith"));
  });

  it("returns the same issue from the domain gate and the cli gate", () => {
    const cases = ALL_CASES();
    expect(cases.length).toBeGreaterThan(30);
    for (const gateCase of cases) {
      const { domain, cli } = evaluate(gateCase.build(), gateCase.label);
      expect(domain, `domain VP count: ${gateCase.label}`).toHaveLength(gateCase.expectedVpCount);
      expect(cli, `cli VP count: ${gateCase.label}`).toHaveLength(gateCase.expectedVpCount);
      if (gateCase.expectedVpCount === 1) {
        expect(Object.keys(domain[0] ?? {}).sort(), `VP issue keys: ${gateCase.label}`).toEqual([
          "action",
          "code",
          "detail",
          "label",
          "severity"
        ]);
      }
    }
  });
});
