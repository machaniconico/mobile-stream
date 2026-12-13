import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { createCommercialReleaseGate as createDomainGate } from "./commercialReleaseGate";
import { createDefaultStudioProfile } from "./profiles";
import { createReadinessReport } from "./readiness";
import { createDefaultScene, createSource, type SceneDocument, type SceneSource } from "./scene";
import { createStreamDiagnostics } from "./streamDiagnostics";
import { initialStreamState } from "./streamState";
import { createStreamStartPreflightReport } from "./streamStartPreflight";
import { createSupportBundle } from "./supportBundle";

// Acceptance tests for the layered-rig `sourceCounts` release gate rules (PR 5, R3, SPEC addendum AMEND-U7 §7.11).
// Rules under test: R-U7-1 .. R-U7-5 (§12.2) on both the domain gate and the CLI bundle verifier.

type SupportBundleLike = ReturnType<typeof supportBundleOf>;
type GateLike = { issues: Array<{ code: string; severity: string }> };
type GateFn = (bundle: SupportBundleLike, options: { now: Date }) => GateLike;
type CliModule = { createCommercialReleaseGate: GateFn };
type Counts = Record<string, unknown>;
type RigCase = "NO_RIG" | "ONE_RIG" | "TWO_RIGS";

const SOURCE_KINDS_NINE = ["screen", "pngtuber", "live2d", "vrm", "image", "solid", "text", "chat", "layered-rig"];
const SOURCE_KINDS_LEGACY = SOURCE_KINDS_NINE.filter((kind) => kind !== "layered-rig");
const UNKNOWN_KEYS = ["layered_rig", "LAYERED-RIG", "rig", ""];
const INVALID_COUNT_VALUES: Array<[string, unknown]> = [
  ["NaN", Number.NaN],
  ["0.5", 0.5],
  ["-1", -1],
  ['"1"', "1"],
  ["null", null],
  ["Infinity", Number.POSITIVE_INFINITY],
  ["MAX_SAFE_INTEGER + 1", Number.MAX_SAFE_INTEGER + 1]
];

const supportBundleOf = (scene: SceneDocument) => {
  const profile = createDefaultStudioProfile();
  const report = createReadinessReport(scene, profile);
  const diagnostics = createStreamDiagnostics(scene, profile, report, {
    state: { status: "idle" },
    health: { ...initialStreamState.health }
  });
  const preflight = createStreamStartPreflightReport({ readiness: report, streamStatus: "idle" });
  return createSupportBundle({ scene, profile, readiness: report, preflight, diagnostics });
};

const withId = (source: SceneSource, id: string): SceneSource => ({ ...source, id });

const sceneWith = (sources: SceneSource[]): SceneDocument => ({ ...createDefaultScene(), sources });

const SCENES: Record<RigCase, SceneDocument> = {
  NO_RIG: sceneWith([withId(createSource("screen"), "gate-screen-1"), withId(createSource("pngtuber"), "gate-pngtuber-1")]),
  ONE_RIG: sceneWith([withId(createSource("screen"), "gate-screen-1"), withId(createSource("layered-rig"), "gate-rig-1")]),
  TWO_RIGS: sceneWith([
    withId(createSource("screen"), "gate-screen-1"),
    withId(createSource("layered-rig"), "gate-rig-1"),
    withId(createSource("layered-rig"), "gate-rig-2")
  ])
};

// Serialized once per scene; every call re-parses so mutations never leak between cases.
const SERIALIZED: Partial<Record<RigCase, string>> = {};

const countsOf = (bundle: SupportBundleLike): Counts => bundle.scene.sourceCounts as unknown as Counts;

// JSON round trip first (as a bundle written to disk), then in-memory mutation of sourceCounts only.
const freshBundle = (rigCase: RigCase): SupportBundleLike => {
  SERIALIZED[rigCase] ??= JSON.stringify(supportBundleOf(SCENES[rigCase]));
  return JSON.parse(SERIALIZED[rigCase] as string) as SupportBundleLike;
};

const mutatedBundle = (rigCase: RigCase, mutate: (counts: Counts) => void): SupportBundleLike => {
  const bundle = freshBundle(rigCase);
  mutate(countsOf(bundle));
  return bundle;
};

const legacyBundle = (rigCase: RigCase, mutate: (counts: Counts) => void = () => undefined): SupportBundleLike =>
  mutatedBundle(rigCase, (counts) => {
    delete counts["layered-rig"];
    mutate(counts);
  });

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

describe("layered-rig release gate source counts", () => {
  let cliGate: GateFn;

  beforeAll(async () => {
    const cli = await loadCliModule();
    cliGate = cli.createCommercialReleaseGate;
  });

  const integrityIssues = (implementation: "domain" | "cli", bundle: SupportBundleLike) => {
    const now = new Date(bundle.generatedAt);
    const gate = implementation === "domain" ? createDomainGate(bundle, { now }) : cliGate(bundle, { now });
    return gate.issues.filter((issue) => issue.code === "scene-source-integrity");
  };

  const expectAccepted = (bundle: SupportBundleLike, label: string) => {
    for (const implementation of ["domain", "cli"] as const) {
      expect(integrityIssues(implementation, bundle), `${implementation} must accept: ${label}`).toHaveLength(0);
    }
  };

  const expectRejected = (bundle: SupportBundleLike, label: string) => {
    for (const implementation of ["domain", "cli"] as const) {
      const issues = integrityIssues(implementation, bundle);
      expect(issues, `${implementation} must reject: ${label}`).toHaveLength(1);
      expect(issues[0]?.severity, `${implementation} severity: ${label}`).toBe("fail");
    }
  };

  const describeCounts = (bundle: SupportBundleLike): string => JSON.stringify(countsOf(bundle));

  it("accepts nine-key source counts when no layered-rig source exists", () => {
    const bundle = freshBundle("NO_RIG");
    const counts = countsOf(bundle);

    expect([...Object.keys(counts)].sort()).toEqual([...SOURCE_KINDS_NINE].sort());
    expect(counts["layered-rig"]).toBe(0);
    expect(bundle.app.bundleVersion).toBe(64);
    expect(bundle.summary).toBeDefined();
    expect(bundle.summary).not.toBeNull();

    expectAccepted(bundle, describeCounts(bundle));
  });

  it("accepts nine-key source counts that count layered-rig sources", () => {
    const expectedRigCounts: Array<[RigCase, number]> = [
      ["ONE_RIG", 1],
      ["TWO_RIGS", 2]
    ];
    for (const [rigCase, expectedCount] of expectedRigCounts) {
      const bundle = freshBundle(rigCase);
      expect(countsOf(bundle)["layered-rig"], rigCase).toBe(expectedCount);
      expectAccepted(bundle, `${rigCase} ${describeCounts(bundle)}`);
    }
  });

  it("accepts legacy eight-key source counts when no layered-rig source exists", () => {
    const bundle = legacyBundle("NO_RIG");

    expect([...Object.keys(countsOf(bundle))].sort()).toEqual([...SOURCE_KINDS_LEGACY].sort());
    expect("layered-rig" in countsOf(bundle)).toBe(false);

    expectAccepted(bundle, describeCounts(bundle));
  });

  it("rejects legacy eight-key source counts when a layered-rig source exists", () => {
    for (const rigCase of ["ONE_RIG", "TWO_RIGS"] as const) {
      expectAccepted(freshBundle(rigCase), `baseline ${rigCase}`);

      const bundle = legacyBundle(rigCase);
      expect("layered-rig" in countsOf(bundle)).toBe(false);
      expectRejected(bundle, `${rigCase} legacy ${describeCounts(bundle)}`);
    }
  });

  it("rejects unknown source count keys", () => {
    const shapes: Array<[string, RigCase, boolean]> = [
      ["nine-key NO_RIG", "NO_RIG", false],
      ["legacy NO_RIG", "NO_RIG", true],
      ["nine-key ONE_RIG", "ONE_RIG", false]
    ];
    for (const [shapeLabel, rigCase, legacy] of shapes) {
      expectAccepted(legacy ? legacyBundle(rigCase) : freshBundle(rigCase), `baseline ${shapeLabel}`);

      for (const unknownKey of UNKNOWN_KEYS) {
        const mutate = (counts: Counts) => {
          counts[unknownKey] = 0;
        };
        const bundle = legacy ? legacyBundle(rigCase, mutate) : mutatedBundle(rigCase, mutate);
        expect(Object.keys(countsOf(bundle))).toContain(unknownKey);
        expectRejected(bundle, `${shapeLabel} + unknown key ${JSON.stringify(unknownKey)}`);
      }
    }
  });

  it("rejects source counts that disagree with the scene sources", () => {
    expectAccepted(freshBundle("NO_RIG"), "baseline nine-key NO_RIG");
    expectAccepted(legacyBundle("NO_RIG"), "baseline legacy NO_RIG");
    expectAccepted(freshBundle("ONE_RIG"), "baseline nine-key ONE_RIG");

    expectRejected(
      mutatedBundle("NO_RIG", (counts) => {
        counts["layered-rig"] = 1;
      }),
      "NO_RIG with layered-rig: 1"
    );
    for (const wrongCount of [0, 2]) {
      expectRejected(
        mutatedBundle("ONE_RIG", (counts) => {
          counts["layered-rig"] = wrongCount;
        }),
        `ONE_RIG with layered-rig: ${wrongCount}`
      );
    }
    expectRejected(
      mutatedBundle("NO_RIG", (counts) => {
        counts.screen = 2;
      }),
      "nine-key NO_RIG with screen: 2"
    );
    expectRejected(
      legacyBundle("NO_RIG", (counts) => {
        counts.screen = 2;
      }),
      "legacy NO_RIG with screen: 2"
    );
  });

  it("rejects non-integer source counts", () => {
    expectAccepted(freshBundle("ONE_RIG"), "baseline nine-key ONE_RIG");
    expectAccepted(legacyBundle("NO_RIG"), "baseline legacy NO_RIG");
    expectAccepted(freshBundle("NO_RIG"), "baseline nine-key NO_RIG");

    for (const [valueLabel, value] of INVALID_COUNT_VALUES) {
      expectRejected(
        mutatedBundle("ONE_RIG", (counts) => {
          counts["layered-rig"] = value;
        }),
        `ONE_RIG layered-rig = ${valueLabel}`
      );
      expectRejected(
        legacyBundle("NO_RIG", (counts) => {
          counts.screen = value;
        }),
        `legacy NO_RIG screen = ${valueLabel}`
      );
    }

    // A present-but-invalid "layered-rig" key must not fall back to legacy handling (§12.3-2).
    for (const [valueLabel, value] of [
      ["null", null],
      ['"0"', "0"]
    ] as Array<[string, unknown]>) {
      const bundle = mutatedBundle("NO_RIG", (counts) => {
        counts["layered-rig"] = value;
      });
      expect("layered-rig" in countsOf(bundle)).toBe(true);
      expectRejected(bundle, `nine-key NO_RIG layered-rig = ${valueLabel}`);
    }
  });

  it("rejects source counts with a missing legacy key", () => {
    expectAccepted(legacyBundle("NO_RIG"), "baseline legacy NO_RIG");
    expectAccepted(freshBundle("NO_RIG"), "baseline nine-key NO_RIG");

    expectRejected(
      legacyBundle("NO_RIG", (counts) => {
        delete counts.chat;
      }),
      "legacy NO_RIG without chat (7 keys)"
    );
    expectRejected(
      mutatedBundle("NO_RIG", (counts) => {
        delete counts.chat;
      }),
      "nine-key NO_RIG without chat (8 keys incl. layered-rig)"
    );
    expectRejected(
      mutatedBundle("NO_RIG", (counts) => {
        for (const key of Object.keys(counts)) {
          delete counts[key];
        }
      }),
      "empty sourceCounts"
    );
  });
});
